// Motor de Oportunidades IA — modelo de dominio (RFC-004 Fase 2).
// Puro: sin red ni base de datos. Lo usarán la Edge Function `oportunidades`
// (fases 3+) y sus pruebas. Refleja supabase_schema_v67.sql.
//
// Aggregate root: Oportunidad (una por empresa y evento, clave `event_key`).
// Value objects: Score (0–100 entero), Pesos (suman 1), EventKey, Categoria.
// Entidades hijas: CalculoScore, Analisis, Propuesta (por formato).
// Eventos de dominio: filas de opportunity_jobs (8 disparadores).
// Decisiones del PO (2026-12-09): el score es una PRIORIDAD EXPLICADA, no una
// probabilidad; un factor sin datos se declara "sin datos" y no se inventa;
// los ajustes de pesos los aprueba una persona (ADR-015).

// ── Enumeraciones (idénticas a los CHECK de v67) ───────────────────
export const CATEGORIAS = [
  'deportes', 'festividades', 'temporadas_comerciales', 'dias_internacionales',
  'tendencias', 'eventos_locales', 'eventos_nacionales', 'eventos_mundiales',
] as const;
export type Categoria = typeof CATEGORIAS[number];

export const NOMBRE_CATEGORIA: Record<Categoria, string> = {
  deportes: 'Deportes', festividades: 'Festividades', temporadas_comerciales: 'Temporadas comerciales',
  dias_internacionales: 'Días internacionales', tendencias: 'Tendencias', eventos_locales: 'Eventos locales',
  eventos_nacionales: 'Eventos nacionales', eventos_mundiales: 'Eventos mundiales',
};

export const TIPOS_OPORTUNIDAD = ['contenido', 'promocion', 'campana', 'engagement'] as const;
export type TipoOportunidad = typeof TIPOS_OPORTUNIDAD[number];

export const ESTADOS = [
  'detectada', 'puntuada', 'generando', 'propuestas_listas', 'guardada', 'aprobada', 'programada', 'publicada', 'descartada', 'vencida',
] as const;
export type Estado = typeof ESTADOS[number];

export const DISPARADORES = [
  'fecha_nueva', 'fecha_proxima', 'campana_creada', 'campana_actualizada',
  'imagen_inspiracion', 'video_inspiracion', 'generar_ideas', 'contenido_publicado',
] as const;
export type Disparador = typeof DISPARADORES[number];

export const FORMATOS = ['facebook', 'instagram', 'story', 'reel', 'imagen_ia'] as const;
export type Formato = typeof FORMATOS[number];

export const ESTADOS_PROPUESTA = ['borrador', 'aprobada', 'rechazada', 'programada', 'publicada'] as const;
export type EstadoPropuesta = typeof ESTADOS_PROPUESTA[number];

export const FACTORES = [
  'afinidad_marca', 'afinidad_campanas', 'rendimiento_historico', 'estacionalidad', 'tendencia',
  'engagement', 'conversion', 'campanas_similares', 'interaccion_eventos',
] as const;
export type Factor = typeof FACTORES[number];

export const NOMBRE_FACTOR: Record<Factor, string> = {
  afinidad_marca: 'Afinidad con la marca', afinidad_campanas: 'Afinidad con campañas activas',
  rendimiento_historico: 'Rendimiento histórico', estacionalidad: 'Estacionalidad', tendencia: 'Tendencia',
  engagement: 'Interacción esperada', conversion: 'Conversión esperada', campanas_similares: 'Campañas similares',
  interaccion_eventos: 'Interacción con eventos similares',
};

/** Pesos iniciales (fórmula global v1 de supabase_schema_v67.sql). */
export const PESOS_INICIALES: Record<Factor, number> = {
  afinidad_marca: 0.20, afinidad_campanas: 0.15, rendimiento_historico: 0.15, estacionalidad: 0.15,
  tendencia: 0.10, engagement: 0.10, conversion: 0.05, campanas_similares: 0.05, interaccion_eventos: 0.05,
};

export const esCategoria = (v: unknown): v is Categoria => CATEGORIAS.includes(v as Categoria);
export const esEstado = (v: unknown): v is Estado => ESTADOS.includes(v as Estado);
export const esDisparador = (v: unknown): v is Disparador => DISPARADORES.includes(v as Disparador);
export const esFormato = (v: unknown): v is Formato => FORMATOS.includes(v as Formato);

// ── Value objects ──────────────────────────────────────────────────
/** Score: entero 0–100. Cualquier otro valor se acota; NaN no es un score. */
export function score(v: number): number {
  if (!Number.isFinite(v)) throw new Error('score inválido');
  return Math.max(0, Math.min(100, Math.round(v)));
}

export type Pesos = Record<Factor, number>;

/** Valida una fórmula: todos los factores conocidos, pesos entre 0 y 1, suma 1 (±0.001). */
export function validarPesos(p: unknown): { ok: true; pesos: Pesos } | { ok: false; motivo: string } {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return { ok: false, motivo: 'los pesos deben ser un objeto' };
  const extra = Object.keys(p).filter((k) => !FACTORES.includes(k as Factor));
  if (extra.length) return { ok: false, motivo: `factores desconocidos: ${extra.join(', ')}` };
  const pesos = {} as Pesos;
  for (const f of FACTORES) {
    const v = Number((p as Record<string, unknown>)[f] ?? 0);
    if (!Number.isFinite(v) || v < 0 || v > 1) return { ok: false, motivo: `peso inválido en ${f}` };
    pesos[f] = v;
  }
  const suma = FACTORES.reduce((n, f) => n + pesos[f], 0);
  if (Math.abs(suma - 1) > 0.001) return { ok: false, motivo: `los pesos suman ${suma.toFixed(3)}, deben sumar 1` };
  return { ok: true, pesos };
}

/**
 * Clave de deduplicación de una oportunidad (única por empresa en v67).
 * 'cal:<id>' para calendar_events, 'tema:<id>' para company_topic_events y
 * 'grupo:<texto normalizado>|<fecha>' para eventos agrupados (Fase 3).
 */
export function eventKey(o: { calendarEventId?: number | null; topicEventId?: number | null; grupo?: string | null; startsOn?: string }): string {
  if (o.calendarEventId) return `cal:${o.calendarEventId}`;
  if (o.topicEventId) return `tema:${o.topicEventId}`;
  const g = normalizarTexto(o.grupo ?? '').replace(/\s+/g, '-').slice(0, 90);
  if (!g || !o.startsOn || !/^\d{4}-\d{2}-\d{2}$/.test(o.startsOn)) throw new Error('evento sin origen ni grupo');
  return `grupo:${g}|${o.startsOn}`;
}

export function normalizarTexto(t: string): string {
  return t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9ñ\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

// ── Aggregate root ─────────────────────────────────────────────────
export interface Oportunidad {
  id?: number;
  company_id: number;
  event_key: string;
  calendar_event_id: number | null;
  topic_event_id: number | null;
  title: string;
  category: Categoria;
  opportunity_type: TipoOportunidad;
  starts_on: string;
  ends_on: string;
  starts_time: string | null;
  alcance: 'local' | 'nacional' | 'mundial';
  status: Estado;
  score: number | null;
  campaign_id: number | null;
  group_key: string | null;
  detected_by: Disparador | 'cron';
}

export interface FactorCalculado { valor: number | null; peso: number; aporte: number; evidencia: string }
export interface CalculoScore {
  formula_version: number;
  score: number;
  factors: Record<Factor, FactorCalculado>;
  reasons: string[];
  missing: Factor[];
}

export interface Propuesta {
  format: Formato;
  version: number;
  content: Record<string, unknown>;
  rank_score: number | null;
  status: EstadoPropuesta;
}

/** Crea una oportunidad nueva a partir de un evento de "Próximas fechas". */
export function nuevaOportunidad(e: {
  companyId: number; calendarEventId?: number | null; topicEventId?: number | null; grupo?: string | null;
  titulo: string; categoria: Categoria; tipo?: TipoOportunidad; inicia: string; termina: string; hora?: string | null;
  alcance: Oportunidad['alcance']; disparador?: Disparador | 'cron';
}): Oportunidad {
  const titulo = e.titulo.replace(/\s+/g, ' ').trim();
  if (titulo.length < 3 || titulo.length > 160) throw new Error('título de evento inválido');
  if (!esCategoria(e.categoria)) throw new Error('categoría inválida');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.inicia) || !/^\d{4}-\d{2}-\d{2}$/.test(e.termina) || e.termina < e.inicia) throw new Error('fechas inválidas');
  if (e.calendarEventId && e.topicEventId) throw new Error('una oportunidad tiene un solo origen');
  return {
    company_id: e.companyId,
    event_key: eventKey({ calendarEventId: e.calendarEventId, topicEventId: e.topicEventId, grupo: e.grupo ?? titulo, startsOn: e.inicia }),
    calendar_event_id: e.calendarEventId ?? null,
    topic_event_id: e.topicEventId ?? null,
    title: titulo,
    category: e.categoria,
    opportunity_type: e.tipo ?? 'contenido',
    starts_on: e.inicia,
    ends_on: e.termina,
    starts_time: e.hora && /^\d{2}:\d{2}/.test(e.hora) ? e.hora.slice(0, 5) : null,
    alcance: e.alcance,
    status: 'detectada',
    score: null,
    campaign_id: null,
    group_key: e.grupo ? normalizarTexto(e.grupo) : null,
    detected_by: e.disparador ?? 'cron',
  };
}

// ── Máquina de estados ─────────────────────────────────────────────
/** Transiciones permitidas de una oportunidad. */
export const TRANSICIONES: Record<Estado, Estado[]> = {
  detectada: ['puntuada', 'descartada', 'vencida'],
  puntuada: ['puntuada', 'generando', 'guardada', 'descartada', 'vencida'],
  generando: ['propuestas_listas', 'puntuada', 'vencida'],          // falla → vuelve a puntuada
  propuestas_listas: ['generando', 'guardada', 'aprobada', 'descartada', 'vencida', 'puntuada'],
  guardada: ['generando', 'aprobada', 'descartada', 'vencida', 'puntuada'],
  aprobada: ['programada', 'publicada', 'descartada', 'vencida'],
  programada: ['publicada', 'aprobada', 'vencida'],
  publicada: [],
  descartada: ['puntuada'],                                          // "restaurar"
  vencida: [],
};

export function puedeTransicionar(de: Estado, a: Estado): boolean {
  return TRANSICIONES[de]?.includes(a) ?? false;
}

export function transicionar(o: Oportunidad, a: Estado): Oportunidad {
  if (!puedeTransicionar(o.status, a)) throw new Error(`transición no permitida: ${o.status} → ${a}`);
  return { ...o, status: a };
}

/** Estados en los que la oportunidad sigue viva (se muestra y se puede re-puntuar). */
export const VIVOS: Estado[] = ['detectada', 'puntuada', 'generando', 'propuestas_listas', 'guardada', 'aprobada', 'programada'];

/** Una oportunidad vence cuando su evento terminó y no se publicó. */
export function debeVencer(o: Pick<Oportunidad, 'ends_on' | 'status'>, hoy: string): boolean {
  return o.ends_on < hoy && VIVOS.includes(o.status) && puedeTransicionar(o.status, 'vencida');
}

/** Transiciones de una propuesta. */
export const TRANSICIONES_PROPUESTA: Record<EstadoPropuesta, EstadoPropuesta[]> = {
  borrador: ['aprobada', 'rechazada'],
  aprobada: ['programada', 'publicada', 'rechazada', 'borrador'],
  rechazada: ['borrador'],
  programada: ['publicada', 'aprobada'],
  publicada: [],
};

export function puedeTransicionarPropuesta(de: EstadoPropuesta, a: EstadoPropuesta): boolean {
  return TRANSICIONES_PROPUESTA[de]?.includes(a) ?? false;
}

// ── Eventos de dominio (cola opportunity_jobs) ─────────────────────
export interface Trabajo { company_id: number; kind: Disparador; payload: Record<string, unknown>; dedupe_key: string; run_after: string }

/** Retraso por tipo de disparador (debounce): agrupa ráfagas de cambios. */
export const DEBOUNCE_MS: Record<Disparador, number> = {
  fecha_nueva: 10 * 60_000, fecha_proxima: 0, campana_creada: 10 * 60_000, campana_actualizada: 10 * 60_000,
  imagen_inspiracion: 2 * 60_000, video_inspiracion: 2 * 60_000, generar_ideas: 0, contenido_publicado: 30 * 60_000,
};

/** Construye un evento de dominio con su clave de deduplicación. */
export function trabajo(companyId: number, kind: Disparador, payload: Record<string, unknown> = {}, ahora = Date.now()): Trabajo {
  if (!esDisparador(kind)) throw new Error('disparador inválido');
  if (!Number.isInteger(companyId) || companyId <= 0) throw new Error('empresa inválida');
  const ref = payload.ref != null ? String(payload.ref) : '';
  // Los análisis de toda la empresa (generar ideas, fecha próxima, contenido publicado) se deduplican por empresa.
  const dedupe_key = `${kind}:${ref || 'empresa'}`.slice(0, 160);
  return { company_id: companyId, kind, payload, dedupe_key, run_after: new Date(ahora + DEBOUNCE_MS[kind]).toISOString() };
}

/** Reintento con espera exponencial (Fase 11): 1, 4, 16 min…; null = no reintentar más. */
export function siguienteIntento(intentos: number, ahora = Date.now(), max = 4): string | null {
  if (intentos >= max) return null;
  return new Date(ahora + 60_000 * 4 ** intentos).toISOString();
}
