// 🎯 Medición del Contenido Predictivo (v53, RFC-001 §16.6). Funciones
// puras, sin red:
//   * emparejar una idea aceptada con la publicación real (similitud de
//     trigramas + ventana de fechas + formato);
//   * precisión de una pieza y aciertos/Brier de sus probabilidades;
//   * validación retroactiva (backtest temporal): predecir cada pieza
//     pasada solo con las anteriores, para tener una precisión estimada
//     desde el primer día y elegir el encogimiento k.
import { normalizar } from './context.ts';
import {
  calcularEfectos, combinar, COMPONENTES, type Componente, K_ENCOGIMIENTO, METRICAS, type Metrica, type PiezaModelo,
  probabilidad, type SubScore, subscoreEfectos, subscoreTemporalidad,
} from './predictivo.ts';

// ── Similitud de textos (trigramas, como pg_trgm) ─────────────────
export function trigramas(texto: string): Set<string> {
  const salida = new Set<string>();
  for (const palabra of normalizar(texto ?? '').split(' ').filter(Boolean)) {
    const p = `  ${palabra} `;
    for (let i = 0; i + 3 <= p.length; i++) salida.add(p.slice(i, i + 3));
  }
  return salida;
}

/** |A∩B| / |A∪B| de trigramas (0–1). */
export function similitud(a: string, b: string): number {
  const A = trigramas(a), B = trigramas(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}

// ── Emparejamiento idea ↔ publicación ──────────────────────────────
export const UMBRAL_AUTO = 0.35;
export const MARGEN_AUTO = 0.1;
export const VENTANA_ANTES = 1;
export const VENTANA_DESPUES = 2;

/** Fecha local de México (UTC−6) de un instante ISO. */
export const fechaLocal = (iso: string) => new Date(Date.parse(iso) - 6 * 3600_000).toISOString().slice(0, 10);
const sumarDias = (fecha: string, n: number) => new Date(Date.parse(`${fecha}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const COMPATIBLES: Record<string, string[]> = { reel: ['reel', 'video'], video: ['video', 'reel'] };
export const formatoCompatible = (idea: string, pub: string) => (COMPATIBLES[idea] ?? [idea]).includes(pub);

export interface IdeaMedible { red: string; formato: string; fecha: string; texto: string }
export interface Publicacion { media_id: string; channel: string; formato: string; published_at: string | null; caption: string | null; permalink?: string | null }
export interface Candidata { media_id: string; similitud: number; published_at: string; caption: string; permalink: string | null }

/** Publicaciones de la misma red y formato compatible entre fecha−1 y fecha+2, por similitud. */
export function candidatasPara(idea: IdeaMedible, pubs: Publicacion[], usadas: Set<string> = new Set()): Candidata[] {
  const desde = sumarDias(idea.fecha, -VENTANA_ANTES), hasta = sumarDias(idea.fecha, VENTANA_DESPUES);
  return pubs
    .filter((p) => p.published_at && p.channel === idea.red && !usadas.has(p.media_id) && formatoCompatible(idea.formato, p.formato))
    .filter((p) => { const f = fechaLocal(p.published_at!); return f >= desde && f <= hasta; })
    .map((p) => ({
      media_id: p.media_id, similitud: Math.round(similitud(idea.texto, p.caption ?? '') * 100) / 100,
      published_at: p.published_at!, caption: String(p.caption ?? '').replace(/\s+/g, ' ').slice(0, 200), permalink: p.permalink ?? null,
    }))
    .sort((a, b) => b.similitud - a.similitud || a.published_at.localeCompare(b.published_at));
}

export type Decision =
  | { metodo: 'auto'; elegida: Candidata }
  | { metodo: 'sugerido'; candidatas: Candidata[] }
  | { metodo: 'ninguna' };

/**
 * Automático solo si la mejor supera el umbral Y se distingue de la
 * segunda; si hay duda, se sugiere (la persona confirma con un clic).
 */
export function decidir(cands: Candidata[]): Decision {
  if (!cands.length) return { metodo: 'ninguna' };
  const [a, b] = cands;
  if (a.similitud >= UMBRAL_AUTO && (!b || a.similitud - b.similitud >= MARGEN_AUTO)) return { metodo: 'auto', elegida: a };
  return { metodo: 'sugerido', candidatas: cands.slice(0, 3) };
}

/** ¿Ya pasó la ventana sin ninguna publicación posible? */
export const ventanaCerrada = (fecha: string, hoy: string) => hoy > sumarDias(fecha, VENTANA_DESPUES);

// ── Precisión y aciertos ───────────────────────────────────────────
/** 100 − |predicho − real| (RFC-001 §2). */
export const precisionPieza = (predicho: number, real: number) => Math.round(Math.max(0, Math.min(100, 100 - Math.abs(predicho - real))));

export interface Acierto { p: number; supero: boolean; brier: number }
/** Por métrica con probabilidad y resultado: Brier = (p − resultado)². */
export function aciertos(probs: Partial<Record<string, number | null>>, supera: Partial<Record<string, boolean | null>>): Record<string, Acierto> {
  const salida: Record<string, Acierto> = {};
  for (const m of METRICAS) {
    const p = probs?.[m], s = supera?.[m];
    if (p == null || s == null) continue;
    salida[m] = { p, supero: s, brier: Math.round((p / 100 - (s ? 1 : 0)) ** 2 * 1000) / 1000 };
  }
  return salida;
}

// ── Validación retroactiva ─────────────────────────────────────────
export interface PiezaHistorica extends PiezaModelo { published_at: string | null }

export function cuantil(xs: number[], q: number): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * q, i = Math.floor(pos);
  return s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (pos - i);
}

export interface Retroactivo {
  k: number;
  n: number;                                   // piezas evaluadas
  mae: number | null;                          // error absoluto medio (puntos de índice)
  maeBase: number | null;                      // referencia: decir siempre 50 (el índice es un percentil)
  precision: number | null;                    // 100 − mae
  residuos: { p10: number | null; p90: number | null };
  brier: Partial<Record<Metrica, { n: number; valor: number }>>;
  direccional: { n: number; pct: number | null };   // de las P ≥ 60 %, cuántas superaron la mediana
}

/**
 * Para cada pieza con índice, en orden de publicación, se predice su
 * índice SOLO con las piezas anteriores (sin mirar el futuro) usando los
 * componentes que existían en ese momento: historial propio y temporada
 * (día de la semana). Industria, tendencias, eventos locales y
 * aceleración no tienen historia y quedan fuera (sus pesos se reparten,
 * igual que en producción cuando faltan).
 */
export function validacionRetroactiva(piezas: PiezaHistorica[], k = K_ENCOGIMIENTO, minPrevias = 10): Retroactivo {
  const orden = piezas.filter((p) => p.published_at && p.indice != null).sort((a, b) => a.published_at!.localeCompare(b.published_at!));
  const errores: number[] = [], residuos: number[] = [], erroresBase: number[] = [];
  const brier: Partial<Record<Metrica, { n: number; suma: number }>> = {};
  let dirN = 0, dirSi = 0;
  for (let i = minPrevias; i < orden.length; i++) {
    const p = orden[i];
    const previas = orden.slice(0, i);
    const ef = calcularEfectos(previas, k);
    const nulo: SubScore = { valor: null, nEff: 0 };
    const subs = Object.fromEntries(COMPONENTES.map((c) => [c, nulo])) as Record<Componente, SubScore>;
    subs.empresa = subscoreEfectos(p, ef);
    subs.temporalidad = subscoreTemporalidad(p, fechaLocal(p.published_at!), ef);
    const pred = combinar(subs).score;
    errores.push(Math.abs(p.indice! - pred));
    erroresBase.push(Math.abs(p.indice! - 50));
    residuos.push(p.indice! - pred);
    for (const m of METRICAS) {
      const s = p.supera?.[m];
      if (s == null) continue;
      const prob = probabilidad(p, previas, m, k);
      if (prob == null) continue;
      const b = brier[m] ?? { n: 0, suma: 0 };
      b.n++; b.suma += (prob / 100 - (s ? 1 : 0)) ** 2;
      brier[m] = b;
      if (prob >= 60) { dirN++; if (s) dirSi++; }
    }
  }
  const media = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const mae = media(errores);
  const r1 = (x: number | null) => (x == null ? null : Math.round(x * 10) / 10);
  return {
    k, n: errores.length, mae: r1(mae), maeBase: r1(media(erroresBase)), precision: mae == null ? null : Math.round(100 - mae),
    residuos: { p10: r1(cuantil(residuos, 0.1)), p90: r1(cuantil(residuos, 0.9)) },
    brier: Object.fromEntries(Object.entries(brier).map(([m, b]) => [m, { n: b!.n, valor: Math.round((b!.suma / b!.n) * 1000) / 1000 }])),
    direccional: { n: dirN, pct: dirN ? Math.round((dirSi / dirN) * 100) : null },
  };
}

export const REJILLA_K = [3, 5, 8, 12];

// ── Compuerta de señal (RFC-001 §16.13) ────────────────────────────
/** Puntos que el modelo debe ganarle a "decir siempre 50" para contar como señal. */
export const GANANCIA_MINIMA = 1;
export const MIN_VALIDACION = 30;
/** Brier por debajo del cual una probabilidad informa (decir siempre 50 % da 0.25). */
export const BRIER_UTIL = 0.23;

export interface Senal { con_senal: boolean; ganancia: number | null; n: number; mae: number | null; mae_base: number | null }
/**
 * ¿El modelo predice mejor que adivinar? Se decide con la última
 * validación retroactiva. Sin validación suficiente: sin señal.
 */
// deno-lint-ignore no-explicit-any
export function senalModelo(metrics: any): Senal {
  const n = Number(metrics?.n ?? 0);
  const mae = metrics?.mae == null ? null : Number(metrics.mae);
  const base = metrics?.mae_base == null ? null : Number(metrics.mae_base);
  const ganancia = mae != null && base != null ? Math.round((base - mae) * 10) / 10 : null;
  return { con_senal: n >= MIN_VALIDACION && ganancia != null && ganancia >= GANANCIA_MINIMA, ganancia, n, mae, mae_base: base };
}

/** El k de menor error retroactivo (empate → el de producción). */
export function elegirK(piezas: PiezaHistorica[], rejilla = REJILLA_K): { mejor: Retroactivo; todos: Retroactivo[] } {
  const todos = rejilla.map((k) => validacionRetroactiva(piezas, k));
  const conDatos = todos.filter((r) => r.mae != null);
  const mejor = conDatos.length
    ? conDatos.reduce((a, b) => (b.mae! < a.mae! - 1e-9 || (Math.abs(b.mae! - a.mae!) < 1e-9 && b.k === K_ENCOGIMIENTO) ? b : a))
    : todos.find((r) => r.k === K_ENCOGIMIENTO) ?? todos[0];
  return { mejor, todos };
}
