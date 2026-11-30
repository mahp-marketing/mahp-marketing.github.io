// Índice de rendimiento de Contenido maestro (v40), versión navegador.
// ESPEJO de supabase/functions/_shared/ai/contenido.ts (misma fórmula):
// contenido_test.ts compara ambas con los mismos datos. Si cambias una,
// cambia la otra.
//
// Fórmula: cada pieza se compara solo con su grupo (misma red y formato,
// últimos 90 días, ya madura). Por métrica con peso: percentil en el
// grupo contando solo piezas que tienen la métrica. Índice = promedio
// ponderado de percentiles. Destacado = índice ≥ umbral y grupo ≥ 5.

export const AJUSTES_POR_DEFECTO = {
  weights: {
    publicacion: { views: 25, reach: 15, interacciones: 15, tasa: 15, shares: 15, saved: 15 },
    reel: { views: 25, reach: 15, interacciones: 15, tasa: 15, shares: 15, saved: 15 },
    historia: { views: 30, reach: 20, replies: 20, shares: 15, tasa: 15 },
  },
  threshold: 80,
  min_age_hours: 48,
};

export const NOMBRES_METRICA = {
  views: 'Reproducciones', reach: 'Alcance', interacciones: 'Interacciones', tasa: 'Tasa de interacción',
  shares: 'Compartidos', saved: 'Guardados', replies: 'Respuestas', likes: 'Me gusta', comments: 'Comentarios',
};

export function grupoDe(p) {
  if (p.media_type === 'STORY') return 'historia';
  if (p.media_type === 'REELS') return 'reel';
  return 'publicacion';
}

const num = v => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

/** null = Meta no dio la métrica (no es cero). */
export function valor(p, metrica) {
  const m = p.metrics ?? {};
  if (metrica === 'views') return num(m.views ?? m.post_media_view ?? m.post_video_views);
  if (metrica === 'reach') return num(m.reach ?? m.post_impressions_unique);
  if (metrica === 'interacciones') {
    const t = num(m.total_interactions);
    if (t != null) return t;
    const partes = ['likes', 'comments', 'shares', 'saved', 'replies'].map(k => num(m[k])).filter(x => x != null);
    return partes.length ? partes.reduce((a, b) => a + b, 0) : null;
  }
  if (metrica === 'tasa') {
    const i = valor(p, 'interacciones'), r = valor(p, 'reach');
    return i == null || !r ? null : Math.round((i / r) * 1000) / 10;
  }
  return num(m[metrica]);
}

const edadHoras = (p, ahora) => (ahora - Date.parse(p.published_at ?? '')) / 3_600_000;

export function calcularIndices(piezas, ajustes = AJUSTES_POR_DEFECTO, ahora = Date.now()) {
  const salida = new Map();
  const recientes = piezas.filter(p => p.published_at && edadHoras(p, ahora) <= 90 * 24);
  const maduro = p => edadHoras(p, ahora) >= (grupoDe(p) === 'historia' ? 24 : ajustes.min_age_hours);
  for (const p of piezas) {
    const g = grupoDe(p);
    const grupo = recientes.filter(x => x.channel === p.channel && grupoDe(x) === g && maduro(x));
    const pesos = ajustes.weights[g] ?? {};
    const percentiles = {};
    let suma = 0, pesoTotal = 0;
    for (const [metrica, peso] of Object.entries(pesos)) {
      if (!(peso > 0)) continue;
      const v = valor(p, metrica);
      if (v == null) continue;
      const otros = grupo.map(x => valor(x, metrica)).filter(x => x != null);
      if (otros.length < 2) continue;
      const debajo = otros.filter(x => x < v).length, iguales = otros.filter(x => x === v).length;
      const pr = Math.round(((debajo + iguales / 2) / otros.length) * 100);
      percentiles[metrica] = pr;
      suma += pr * peso;
      pesoTotal += peso;
    }
    const indice = pesoTotal ? Math.round(suma / pesoTotal) : null;
    salida.set(p.media_id, {
      indice, percentiles, maduro: maduro(p), tamanoGrupo: grupo.length,
      destacado: indice != null && grupo.length >= 5 && indice >= ajustes.threshold,
    });
  }
  return salida;
}

export function normalizarAjustes(fila) {
  const w = fila?.weights ?? {};
  const grupo = g => {
    const base = { ...AJUSTES_POR_DEFECTO.weights[g] };
    for (const k of Object.keys(base)) if (Number.isFinite(Number(w?.[g]?.[k]))) base[k] = Math.max(0, Math.min(100, Number(w[g][k])));
    return base;
  };
  return {
    weights: { publicacion: grupo('publicacion'), reel: grupo('reel'), historia: grupo('historia') },
    threshold: Number.isFinite(Number(fila?.threshold)) ? Math.max(1, Math.min(100, Number(fila.threshold))) : 80,
    min_age_hours: Number.isFinite(Number(fila?.min_age_hours)) ? Math.max(0, Math.min(720, Number(fila.min_age_hours))) : 48,
  };
}
