// Motor de Oportunidades IA — Fase 8: ranking de propuestas y Top 3 (dominio puro).
// RFC-004 §15. Prioridades del PO, en orden: conversión, interacción
// (engagement), afinidad de marca, rendimiento histórico y tendencia.
// Se traducen a pesos decrecientes sobre los factores ya calculados en la
// Fase 4; un factor sin datos no cuenta y su peso se reparte (no se inventa).
import { type CalculoScore, type Categoria, type Factor, type Formato, NOMBRE_CATEGORIA, VIVOS, type Estado } from './oportunidades.ts';

export const PRIORIDADES: [Factor, number][] = [
  ['conversion', 0.30], ['engagement', 0.25], ['afinidad_marca', 0.20], ['rendimiento_historico', 0.15], ['tendencia', 0.10],
];

/** Puntaje de ranking (0–100) de una oportunidad a partir de su cálculo de score. */
export function puntajeRanking(c: Pick<CalculoScore, 'score' | 'factors'>): number {
  let suma = 0, pesos = 0;
  for (const [f, w] of PRIORIDADES) {
    const v = c.factors?.[f]?.valor;
    if (v == null) continue;
    suma += v * w;
    pesos += w;
  }
  // Mezcla con el score general para que la urgencia y las campañas también cuenten.
  return pesos ? Math.round(0.6 * (suma / pesos) + 0.4 * c.score) : c.score;
}

export interface Candidata {
  id: number; title: string; category: Categoria; status: Estado; starts_on: string; ends_on: string;
  score: number | null; calculo: Pick<CalculoScore, 'score' | 'factors' | 'reasons'> | null;
}

/** Estados en los que todavía hay que decidir algo (lo aprobado o programado ya no compite). */
export const POR_DECIDIR: Estado[] = VIVOS.filter((s) => s !== 'aprobada' && s !== 'programada');

export interface Recomendacion { rank: number; opportunity_id: number; score: number; reason: string }

/**
 * Top 3 del día: oportunidades vivas que no han terminado, ordenadas por el
 * puntaje de ranking, con variedad (máx. 2 de la misma categoría).
 */
export function top3(cands: Candidata[], hoy: string, maxPorCategoria = 2): Recomendacion[] {
  const elegibles = cands
    .filter((c) => c.score != null && c.calculo && c.ends_on >= hoy && POR_DECIDIR.includes(c.status))
    .map((c) => ({ c, r: puntajeRanking(c.calculo!) }))
    .sort((a, b) => b.r - a.r || a.c.starts_on.localeCompare(b.c.starts_on));
  const porCat = new Map<Categoria, number>();
  const salida: Recomendacion[] = [];
  for (const { c, r } of elegibles) {
    if ((porCat.get(c.category) ?? 0) >= maxPorCategoria) continue;
    porCat.set(c.category, (porCat.get(c.category) ?? 0) + 1);
    const motivos = (c.calculo!.reasons ?? []).filter((x) => !x.startsWith('Sin datos')).slice(0, 2);
    salida.push({
      rank: salida.length + 1, opportunity_id: c.id, score: r,
      reason: (motivos.length ? motivos.join('. ') : `${NOMBRE_CATEGORIA[c.category]} próxima`).slice(0, 500),
    });
    if (salida.length === 3) break;
  }
  return salida;
}

// ── Ranking de formatos dentro de una oportunidad ──────────────────
/** Grupo de Contenido maestro (v40) al que pertenece cada formato. */
export const GRUPO_FORMATO: Record<Formato, { canal: 'facebook' | 'instagram'; grupo: 'publicacion' | 'reel' | 'historia' }> = {
  facebook: { canal: 'facebook', grupo: 'publicacion' },
  instagram: { canal: 'instagram', grupo: 'publicacion' },
  story: { canal: 'instagram', grupo: 'historia' },
  reel: { canal: 'instagram', grupo: 'reel' },
  imagen_ia: { canal: 'instagram', grupo: 'publicacion' },
};

/**
 * rank_score de cada formato: el puntaje de la oportunidad ajustado por cómo le
 * va a la empresa en ese canal y grupo (índice medio; 50 = su promedio).
 * Sin historial del grupo, el formato queda igual que la oportunidad.
 */
export function rankFormatos(base: number, indicePorGrupo: Map<string, { media: number; n: number }>): Record<Formato, number> {
  const out = {} as Record<Formato, number>;
  for (const [f, g] of Object.entries(GRUPO_FORMATO) as [Formato, typeof GRUPO_FORMATO[Formato]][]) {
    const h = indicePorGrupo.get(`${g.canal}|${g.grupo}`);
    const ajuste = h && h.n >= 3 ? ((h.media - 50) * Math.min(1, h.n / 10)) * 0.4 : 0;
    out[f] = Math.max(0, Math.min(100, Math.round(base + ajuste)));
  }
  return out;
}
