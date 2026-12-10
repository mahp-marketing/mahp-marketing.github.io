// Motor de Oportunidades IA — Fase 3: OpportunityDetectionService (dominio puro).
// RFC-004 §10. Sin red ni base de datos: la Edge Function `oportunidades`
// lee "Próximas fechas" (calendar_events + company_topic_events, ya filtradas
// por empresa, ocultas y giro) y le pasa los eventos a `detectar()`.
//
// Responsabilidades:
//   - leer eventos próximos (ventana configurable, 15 días por regla de negocio;
//     se miran 30 para que una fecha nueva se detecte antes de entrar a la ventana);
//   - clasificarlos en las 8 categorías del PO;
//   - agruparlos (misma fecha y título parecido = una sola oportunidad);
//   - evitar duplicados (event_key único por empresa);
//   - calcular la relevancia temporal (0–100).
// Eventos de dominio que produce: OportunidadDetectada / OportunidadActualizada
// / OportunidadVencida (los registra la función en logs).
import {
  type Categoria, type Disparador, nuevaOportunidad, normalizarTexto, type Oportunidad, type TipoOportunidad,
} from './oportunidades.ts';

export const VENTANA_DIAS = 15;          // regla 2: "fecha próxima dentro de los siguientes 15 días"
export const HORIZONTE_DETECCION = 30;   // se detecta antes para que la regla 1 (fecha nueva) tenga efecto
export const UMBRAL_AGRUPAR = 0.6;

/** Evento tal como lo entrega "Próximas fechas" (automático o por tema). */
export interface EventoProximo {
  origen: 'calendario' | 'tema';
  id: number;
  title: string;
  kind: string;                 // festivo, temporada, comercial, escolar, deportivo, cultural, gastronomico, turistico, otro
  scope: 'nacional' | 'ciudad' | 'mundial' | 'local';   // calendar_events.scope o company_topic_events.alcance
  starts_on: string;
  ends_on: string;
  starts_time?: string | null;
  relevancia?: 'alta' | 'media' | 'baja' | null;       // v64 (por giro) o v63 (por tema)
  por_que?: string | null;
}

export const diasEntre = (desde: string, hasta: string) =>
  Math.round((Date.parse(`${hasta}T12:00:00Z`) - Date.parse(`${desde}T12:00:00Z`)) / 86_400_000);

// ── Clasificación ──────────────────────────────────────────────────
const RX_DIA_INTERNACIONAL = /\bd[ií]a (internacional|mundial)\b|\bworld .* day\b|\binternational .* day\b/i;
const RX_DEPORTES = /\b(mundial|copa|liga( mx)?|final(es)?|partido|cl[aá]sico|olimp|paral[ií]mp|f[oó]rmula ?1|\bf1\b|gran premio|nfl|nba|mlb|super ?bowl|serie mundial|box(eo)?|ufc|marat[oó]n|torneo|champions|concacaf|selecci[oó]n)\b/i;
const RX_FESTIVIDADES = /\b(navidad|nochebuena|a[nñ]o nuevo|independencia|muertos|reyes|san valent[ií]n|amor y la amistad|d[ií]a de (las )?madres|d[ií]a del padre|d[ií]a del ni[nñ]o|revoluci[oó]n|guadalupe|semana santa|pascua|halloween|carnaval|posadas?|candelaria|grito|fiestas patrias|d[ií]a del maestro)\b/i;
const RX_COMERCIAL = /\b(buen fin|black friday|cyber ?(monday|week)|hot sale|rebajas|liquidaci[oó]n|regreso a clases|venta|ofertas?|prime day|11\.11|d[ií]a del soltero)\b/i;
const RX_MUNDIAL = /\b(mundial|world|internacional|olimp|champions|super ?bowl)\b/i;

/** Alcance de la oportunidad a partir del origen y el título. */
export function alcanceDe(e: Pick<EventoProximo, 'scope' | 'title'>): Oportunidad['alcance'] {
  if (e.scope === 'ciudad' || e.scope === 'local') return 'local';
  if (e.scope === 'mundial') return 'mundial';
  return RX_MUNDIAL.test(e.title) ? 'mundial' : 'nacional';
}

/** Una de las 8 categorías. El título manda sobre el tipo cuando es explícito. */
export function clasificar(e: Pick<EventoProximo, 'kind' | 'scope' | 'title'>, tendenciaActiva = false): Categoria {
  const t = e.title;
  if (RX_DIA_INTERNACIONAL.test(t)) return 'dias_internacionales';
  if (e.kind === 'deportivo' || RX_DEPORTES.test(t)) return 'deportes';
  if (e.kind === 'comercial' || RX_COMERCIAL.test(t)) return 'temporadas_comerciales';
  if (e.kind === 'festivo' || RX_FESTIVIDADES.test(t)) return 'festividades';
  if (e.kind === 'temporada') return 'temporadas_comerciales';
  if (tendenciaActiva) return 'tendencias';
  const alcance = alcanceDe(e);
  return alcance === 'local' ? 'eventos_locales' : alcance === 'mundial' ? 'eventos_mundiales' : 'eventos_nacionales';
}

/** Tipo de oportunidad: qué conviene hacer con el evento. */
export function tipoDe(categoria: Categoria, duracionDias: number): TipoOportunidad {
  if (categoria === 'temporadas_comerciales') return 'promocion';
  if (duracionDias >= 7) return 'campana';
  if (categoria === 'deportes' || categoria === 'tendencias') return 'engagement';
  return 'contenido';
}

/**
 * Relevancia temporal (0–100): qué tan buen momento es para preparar contenido.
 * Lo ideal es tener de 3 a 10 días de anticipación; en curso todavía sirve;
 * más allá de la ventana de 15 días baja; un evento terminado vale 0.
 */
export function relevanciaTemporal(hoy: string, inicia: string, termina: string): number {
  if (termina < hoy) return 0;
  const d = diasEntre(hoy, inicia);
  if (d <= 0) return 70;                 // en curso
  if (d <= 2) return 85;
  if (d <= 10) return 100;
  if (d <= VENTANA_DIAS) return Math.round(100 - (d - 10) * 6);   // 94 … 70
  if (d <= HORIZONTE_DETECCION) return Math.round(65 - (d - VENTANA_DIAS) * 2);   // 63 … 35
  return 20;
}

// ── Similitud y agrupación ─────────────────────────────────────────
const VACIAS = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'y', 'en', 'a', 'al', 'por', 'para', 'con', 'un', 'una', 'dia', 'mx', 'the', 'of']);

/** Palabras significativas de un texto (sin acentos ni palabras vacías). */
export function tokens(t: string): Set<string> {
  return new Set(normalizarTexto(t).split(' ').filter((w) => w.length >= 3 && !VACIAS.has(w)));
}

/** Similitud de Jaccard entre dos títulos (0–1). */
export function similitud(a: string, b: string): number {
  const x = tokens(a), y = tokens(b);
  if (!x.size || !y.size) return 0;
  let comunes = 0;
  for (const w of x) if (y.has(w)) comunes++;
  return comunes / (x.size + y.size - comunes);
}

const seTraslapan = (a: EventoProximo, b: EventoProximo) => a.starts_on <= b.ends_on && b.starts_on <= a.ends_on;

/**
 * Agrupa eventos similares: mismo periodo y título parecido (o idéntico sin
 * acentos). El primero de cada grupo es el representante: se prefiere el del
 * calendario (fuente curada) y, dentro, el que empieza antes.
 */
export function agrupar(eventos: EventoProximo[], umbral = UMBRAL_AGRUPAR): EventoProximo[][] {
  const orden = [...eventos].sort((a, b) =>
    (a.origen === b.origen ? 0 : a.origen === 'calendario' ? -1 : 1) || a.starts_on.localeCompare(b.starts_on) || a.id - b.id);
  const grupos: EventoProximo[][] = [];
  for (const e of orden) {
    const g = grupos.find((gr) => gr.some((x) => seTraslapan(x, e) &&
      (normalizarTexto(x.title) === normalizarTexto(e.title) || similitud(x.title, e.title) >= umbral)));
    if (g) g.push(e); else grupos.push([e]);
  }
  return grupos;
}

// ── Detección ──────────────────────────────────────────────────────
export interface Deteccion {
  oportunidad: Oportunidad;
  relevanciaTemporal: number;
  agrupados: { origen: EventoProximo['origen']; id: number; title: string }[];
  relevancia: EventoProximo['relevancia'];
  por_que: string | null;
}

/**
 * Detecta las oportunidades de una empresa a partir de sus próximas fechas.
 * - Solo eventos que no han terminado y empiezan dentro del horizonte.
 * - Las de relevancia "baja" para el giro no son oportunidades (Próximas fechas
 *   ya las muestra como "no aplican a tu giro").
 * - Un grupo de eventos similares = una oportunidad (clave del representante).
 * - `tendencias` (títulos de tendencias vigentes) marca la categoría Tendencias
 *   cuando ninguna otra aplica.
 */
export function detectar(
  companyId: number, eventos: EventoProximo[], hoy: string,
  opciones: { horizonte?: number; disparador?: Disparador | 'cron'; tendencias?: string[] } = {},
): Deteccion[] {
  const horizonte = opciones.horizonte ?? HORIZONTE_DETECCION;
  const vigentes = eventos.filter((e) =>
    e.ends_on >= hoy && diasEntre(hoy, e.starts_on) <= horizonte && e.relevancia !== 'baja' &&
    /^\d{4}-\d{2}-\d{2}$/.test(e.starts_on) && /^\d{4}-\d{2}-\d{2}$/.test(e.ends_on) && e.ends_on >= e.starts_on);
  const salida: Deteccion[] = [];
  const claves = new Set<string>();
  for (const g of agrupar(vigentes)) {
    const rep = g[0];
    const inicia = g.reduce((m, x) => (x.starts_on < m ? x.starts_on : m), rep.starts_on);
    const termina = g.reduce((m, x) => (x.ends_on > m ? x.ends_on : m), rep.ends_on);
    const enTendencia = (opciones.tendencias ?? []).some((t) => similitud(t, rep.title) >= 0.34);
    const categoria = clasificar(rep, enTendencia);
    let o: Oportunidad;
    try {
      o = nuevaOportunidad({
        companyId,
        calendarEventId: rep.origen === 'calendario' ? rep.id : null,
        topicEventId: rep.origen === 'tema' ? rep.id : null,
        titulo: rep.title, categoria, tipo: tipoDe(categoria, diasEntre(inicia, termina) + 1),
        inicia, termina, hora: rep.starts_time ?? null, alcance: alcanceDe(rep),
        disparador: opciones.disparador ?? 'cron',
      });
    } catch {
      continue;   // título o fechas inválidas: no es una oportunidad
    }
    if (g.length > 1) o.group_key = normalizarTexto(rep.title).slice(0, 120);
    if (claves.has(o.event_key)) continue;
    claves.add(o.event_key);
    const mejor = g.find((x) => x.relevancia === 'alta') ?? g.find((x) => x.relevancia === 'media') ?? rep;
    salida.push({
      oportunidad: o,
      relevanciaTemporal: relevanciaTemporal(hoy, inicia, termina),
      agrupados: g.slice(1).map((x) => ({ origen: x.origen, id: x.id, title: x.title })),
      relevancia: mejor.relevancia ?? null,
      por_que: mejor.por_que ?? null,
    });
  }
  return salida.sort((a, b) => a.oportunidad.starts_on.localeCompare(b.oportunidad.starts_on));
}

/** Campos que se actualizan cuando la oportunidad ya existe (no tocan estado ni decisiones). */
export function cambiosDeEvento(actual: Pick<Oportunidad, 'title' | 'category' | 'starts_on' | 'ends_on' | 'starts_time' | 'alcance' | 'group_key' | 'opportunity_type'>, nueva: Oportunidad): Partial<Oportunidad> {
  const campos = ['title', 'category', 'starts_on', 'ends_on', 'starts_time', 'alcance', 'group_key', 'opportunity_type'] as const;
  const cambios: Partial<Oportunidad> = {};
  for (const c of campos) {
    const a = c === 'starts_time' ? (actual[c] ? String(actual[c]).slice(0, 5) : null) : actual[c];
    if (a !== nueva[c]) (cambios as Record<string, unknown>)[c] = nueva[c];
  }
  return cambios;
}

// ── Caché ──────────────────────────────────────────────────────────
/**
 * Caché en memoria con caducidad, por instancia de la función (las Edge
 * Functions reutilizan la instancia mientras está caliente). Se usa para el
 * contexto de una empresa (marca, campañas, publicaciones) entre trabajos
 * seguidos de la cola. La fuente de verdad sigue siendo Postgres (ADR-016).
 */
export class CacheTTL<V> {
  private datos = new Map<string, { v: V; vence: number }>();
  constructor(private ttlMs: number, private max = 200, private reloj: () => number = Date.now) {}
  get(k: string): V | undefined {
    const x = this.datos.get(k);
    if (!x) return undefined;
    if (x.vence <= this.reloj()) { this.datos.delete(k); return undefined; }
    return x.v;
  }
  set(k: string, v: V): void {
    if (this.datos.size >= this.max) this.datos.delete(this.datos.keys().next().value as string);
    this.datos.set(k, { v, vence: this.reloj() + this.ttlMs });
  }
  borrar(prefijo: string): void { for (const k of [...this.datos.keys()]) if (k.startsWith(prefijo)) this.datos.delete(k); }
  async obtener(k: string, cargar: () => Promise<V>): Promise<V> {
    const x = this.get(k);
    if (x !== undefined) return x;
    const v = await cargar();
    this.set(k, v);
    return v;
  }
}
