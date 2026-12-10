// Motor de Oportunidades IA — Fase 5: memoria y prompts históricos (dominio puro).
// RFC-004 §12. Decisión 4a del PO: búsqueda de texto completo de Postgres
// (content_generations.fts, v67), sin embeddings ni pgvector. La "similitud
// contextual" se mide con el rango de la búsqueda + coincidencia de palabras;
// el ranking pondera el rendimiento real de lo que se publicó con ese prompt
// (generation_outcomes: alcance, interacción, clics, CTR, conversiones).
import { calcularIndices, type Pieza, valor } from './contenido.ts';
import { escaparDatos } from './context.ts';
import { normalizarTexto } from './oportunidades.ts';
import { similitud, tokens } from './oportunidadesDeteccion.ts';

/** Consulta para textSearch(type 'websearch', config 'spanish'): palabras del evento unidas con "or". */
export function consultaMemoria(titulo: string, extra: string[] = []): string | null {
  const ws = [...new Set([...tokens(titulo), ...extra.flatMap((x) => [...tokens(x)])])]
    .filter((w) => /^[a-z0-9ñ]+$/.test(w)).slice(0, 8);
  return ws.length ? ws.join(' or ') : null;
}

export interface PromptHistorico {
  id: number;
  action: string;
  inputs: Record<string, unknown> | null;
  output: Record<string, unknown> | null;
  created_at: string;
  opportunity_id?: number | null;
  aprobada?: boolean | null;        // la propuesta generada se aprobó (true), rechazó (false) o sin decidir (null)
  indice?: number | null;           // rendimiento real (generation_outcomes.indice)
  metricas?: Record<string, number | null> | null;
}

export interface PromptRankeado extends PromptHistorico { puntaje: number; explicacion: string }

/**
 * Ranking de prompts históricos para un evento.
 * puntaje = 0.55 · rendimiento + 0.30 · similitud + 0.15 · recencia
 *   rendimiento: índice real si se midió; si no, 62 aprobada / 35 rechazada / 45 sin decidir.
 *   similitud: Jaccard del tema/título del prompt contra el evento (0–100).
 *   recencia: 100 hoy → 0 a los 365 días.
 */
export function rankearPrompts(cands: PromptHistorico[], evento: string, ahora = Date.now(), n = 5): PromptRankeado[] {
  return cands.filter((c) => c.output).map((c) => {
    const tema = `${String(c.inputs?.tema ?? '')} ${String(c.output?.titulo ?? '')}`;
    const sim = Math.round(Math.min(1, similitud(tema, evento) * 2) * 100);
    const dias = Math.max(0, (ahora - Date.parse(c.created_at)) / 86_400_000);
    const rec = Math.max(0, Math.round(100 - (dias / 365) * 100));
    const rend = c.indice != null ? c.indice : c.aprobada === true ? 62 : c.aprobada === false ? 35 : 45;
    const puntaje = Math.round(0.55 * rend + 0.30 * sim + 0.15 * rec);
    const explicacion = [
      c.indice != null ? `rindió índice ${c.indice}` : c.aprobada === true ? 'se aprobó' : c.aprobada === false ? 'se rechazó' : 'sin resultado medido',
      `similitud ${sim}%`, `hace ${Math.round(dias)} días`,
    ].join(' · ');
    return { ...c, puntaje, explicacion };
  }).sort((a, b) => b.puntaje - a.puntaje || Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, n);
}

/** Bloque para la IA: qué funcionó antes (solo los que rindieron o se aprobaron) y qué evitar. */
export function textoMemoria(ps: PromptRankeado[]): string {
  const buenos = ps.filter((p) => (p.indice ?? 0) >= 55 || (p.indice == null && p.aprobada === true));
  const malos = ps.filter((p) => p.aprobada === false || (p.indice != null && p.indice < 40));
  if (!buenos.length && !malos.length) return '<memoria>\n(Sin prompts anteriores con resultado: es la primera vez con este tema.)\n</memoria>';
  const linea = (p: PromptRankeado) =>
    `- «${escaparDatos(String(p.output?.titulo ?? p.inputs?.tema ?? '').slice(0, 120))}» (${p.explicacion}): ${escaparDatos(String(p.output?.resumen ?? '').replace(/\s+/g, ' ').slice(0, 240))}`;
  return `<memoria>\n${buenos.length ? `Funcionó antes:\n${buenos.map(linea).join('\n')}\n` : ''}${malos.length ? `No funcionó (no repetir ese enfoque):\n${malos.map(linea).join('\n')}\n` : ''}</memoria>`;
}

// ── Resultado real de un prompt (generation_outcomes) ──────────────
export interface MetricasResultado { alcance: number | null; interacciones: number | null; clics: number | null; ctr: number | null; conversiones: number | null; tasa: number | null }

/** Variables que pide el PO (engagement, alcance, conversiones, clics, CTR, interacción) a partir de las métricas de Meta. */
export function metricasDe(p: Pieza): MetricasResultado {
  const m = (p.metrics ?? {}) as Record<string, unknown>;
  const num = (v: unknown) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
  const alcance = valor(p, 'reach');
  const clics = num(m.clicks ?? m.post_clicks ?? m.link_clicks ?? m.profile_visits);
  return {
    alcance,
    interacciones: valor(p, 'interacciones'),
    clics,
    ctr: clics != null && alcance ? Math.round((clics / alcance) * 1000) / 10 : null,
    conversiones: num(m.conversions ?? m.website_purchases ?? m.messages),
    tasa: valor(p, 'tasa'),
  };
}

/** Índice de rendimiento (v40) de la pieza publicada, comparada con las de su grupo. */
export function indiceResultado(publicada: Pieza, todas: Pieza[], ahora = Date.now()): number | null {
  const conjunto = todas.some((x) => x.media_id === publicada.media_id) ? todas : [...todas, publicada];
  return calcularIndices(conjunto, undefined, ahora).get(publicada.media_id)?.indice ?? null;
}

/** ¿Ya se puede medir? (48 h, igual que Contenido maestro). */
export const listaParaMedir = (publishedAt: string | null, ahora = Date.now()) =>
  !!publishedAt && ahora - Date.parse(publishedAt) >= 48 * 3_600_000;

/** Clave estable para deduplicar prompts casi iguales en la memoria. */
export const huellaPrompt = (p: PromptHistorico) => normalizarTexto(String(p.output?.titulo ?? p.inputs?.tema ?? '')).slice(0, 80);
