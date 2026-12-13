// 🧠 Aprendizaje continuo de hashtags (v76, RFC-003 §12).
//
// Cada publicación propia madura (Meta ya dio sus métricas) se guarda por
// hashtag con sus resultados: reproducciones, me gusta, comentarios,
// compartidos, guardados, tasa de interacción e índice v40 (percentil dentro
// de la propia empresa). Con eso:
//   * el ajuste por resultados propios (±10) del score y del Opportunity
//     Score se recalcula TODOS LOS DÍAS, sin IA ni consultas a Instagram;
//   * la etiqueta "Alto rendimiento comprobado" se gana o se pierde al día;
//   * el detalle del hashtag muestra cómo le fue a la empresa con él.

import { calcularIndices, normalizarAjustes, type Pieza, valor } from './contenido.ts';
import { aprendizaje, hashtagsDe, MIN_EMPRESAS_INDUSTRIA, MIN_USOS_APRENDIZAJE } from './hashtags.ts';

export interface FilaRendimiento {
  company_id: number; media_id: string; channel: string; tag: string; published_at: string | null;
  views: number | null; likes: number | null; comments: number | null; shares: number | null; saved: number | null;
  interacciones: number | null; tasa: number | null; indice: number;
}
export interface ResumenPropio { n: number; indice: number; vistas: number | null; tasa: number | null }

const promedio = (xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => x != null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};

/** Una fila por publicación madura y hashtag, con sus métricas reales. */
export function filasRendimiento(companyId: number, piezas: Pieza[], ajustes: unknown, ahora = Date.now()): FilaRendimiento[] {
  const indices = calcularIndices(piezas, normalizarAjustes(ajustes), ahora);
  const out: FilaRendimiento[] = [];
  for (const p of piezas) {
    const i = indices.get(p.media_id);
    if (!i?.maduro || i.indice == null) continue;
    const base = {
      company_id: companyId, media_id: p.media_id, channel: p.channel, published_at: p.published_at,
      views: valor(p, 'views'), likes: valor(p, 'likes'), comments: valor(p, 'comments'), shares: valor(p, 'shares'),
      saved: valor(p, 'saved'), interacciones: valor(p, 'interacciones'), tasa: valor(p, 'tasa'), indice: i.indice,
    };
    for (const tag of hashtagsDe(p.caption)) out.push({ ...base, tag });
  }
  return out;
}

/** Por hashtag: publicaciones, índice, reproducciones y tasa de interacción promedio. */
export function resumenPropio(filas: FilaRendimiento[]): Map<string, ResumenPropio> {
  const acc = new Map<string, FilaRendimiento[]>();
  for (const f of filas) acc.set(f.tag, [...(acc.get(f.tag) ?? []), f]);
  const out = new Map<string, ResumenPropio>();
  for (const [tag, fs] of acc) {
    const vistas = promedio(fs.map((f) => f.views)), tasa = promedio(fs.map((f) => f.tasa));
    out.set(tag, {
      n: fs.length, indice: Math.round(promedio(fs.map((f) => f.indice))!),
      vistas: vistas == null ? null : Math.round(vistas), tasa: tasa == null ? null : Math.round(tasa * 10) / 10,
    });
  }
  return out;
}

const acota = (x: number) => Math.max(0, Math.min(100, Math.round(x)));

/**
 * Recalcula una recomendación guardada con los resultados propios de hoy:
 * cambia solo el ajuste por aprendizaje (se resta el anterior y se suma el
 * nuevo) y la etiqueta de rendimiento comprobado. Devuelve null si no cambia nada.
 */
export function reaprender(fila: {
  score: number; oportunidad: number | null; aprendizaje: number; etiqueta: string | null; emergente?: boolean | null; evidencia: any;
}, propio: ResumenPropio | undefined) {
  const ev = fila.evidencia ?? {};
  const propias_n = propio?.n ?? 0, propias_indice = propio?.indice ?? null;
  const nuevo = aprendizaje({ propias_n, propias_indice });
  const industria = (ev.industria_empresas ?? 0) >= MIN_EMPRESAS_INDUSTRIA && (ev.industria_indice ?? 0) >= 65;
  const comprobado = (propias_n >= MIN_USOS_APRENDIZAJE && (propias_indice ?? 0) >= 65) || industria;
  let etiqueta = fila.etiqueta;
  if (fila.oportunidad != null) {
    if (comprobado) etiqueta = 'rendimiento';
    else if (etiqueta === 'rendimiento') etiqueta = fila.emergente ? 'emergente' : null;
  }
  const mismos = nuevo === fila.aprendizaje && etiqueta === fila.etiqueta && (ev.propias_n ?? 0) === propias_n
    && (ev.propias_indice ?? null) === propias_indice && (ev.propias_vistas ?? null) === (propio?.vistas ?? null)
    && (ev.propias_tasa ?? null) === (propio?.tasa ?? null);
  if (mismos) return null;
  return {
    aprendizaje: nuevo,
    score: acota(fila.score - fila.aprendizaje + nuevo),
    oportunidad: fila.oportunidad == null ? null : acota(fila.oportunidad - fila.aprendizaje + nuevo),
    etiqueta,
    evidencia: { ...ev, propias_n, propias_indice, propias_vistas: propio?.vistas ?? null, propias_tasa: propio?.tasa ?? null },
  };
}
