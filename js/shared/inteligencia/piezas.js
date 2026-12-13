// Piezas visuales de 🧠 Inteligencia (RFC-006, v77): insignias de evidencia,
// barras, tarjeta de puntuación, sparkline y mapa de posicionamiento (SVG).
import { esc, fechaHora } from '../contenidoIA/comun.js';

export const PREGUNTAS = [
  '¿Qué debo publicar esta semana?', '¿Qué campaña debo lanzar este mes?', '¿Qué tendencia debo aprovechar?',
  '¿Qué tipo de contenido está creciendo?', '¿Qué hashtags tienen mejor oportunidad?', '¿Qué segmento estoy ignorando?',
  '¿Cómo puedo aumentar mi engagement?', '¿Cómo puedo generar más alcance?',
];

/** Nombres de las secciones del cerebro (supabase/functions/_shared/ai/cerebro.ts). */
export const SECCION = {
  marca: '✨ Marca', memoria: '📊 Lo que te funciona', hashtags: '#️⃣ Hashtags', emergentes: '🚨 Tendencias emergentes', feed: '🔥 Feed de oportunidades',
  oportunidades: '💡 Oportunidades IA', ideas: '🔮 Predictivo', fechas: '📅 Fechas próximas', competencia: '🚀 Competencia', auditoria: '🧠 Auditoría',
  campanias: '📣 Campañas', calendario: '🗓️ Calendario', investigacion: '🔎 Investigación de mercado', giro: '🏘️ Tu giro en MAHP',
};

const EVID = { alta: ['Evidencia alta', 'alta'], media: ['Evidencia media', 'media'], baja: ['Evidencia baja', 'baja'] };
export function evidencia(nivel) {
  if (!nivel || !EVID[nivel]) return '';
  return `<span class="ig-ev ig-ev-${EVID[nivel][1]}" title="Qué tantos datos reales respaldan esto">${EVID[nivel][0]}</span>`;
}

export function barra(etiqueta, valor, max, sufijo = '', ev = null) {
  const pct = Math.max(2, Math.min(100, Math.round((valor / (max || 1)) * 100)));
  return `<div class="ig-barra">${etiqueta ? `<span class="ig-barra-et">${esc(etiqueta)}</span>` : ''}
    <span class="ig-barra-pista"><span style="width:${pct}%"></span></span>
    <span class="ig-barra-val">${esc(String(valor))}${sufijo ? ` <small>${esc(sufijo)}</small>` : ''}${ev ? ` ${evidencia(ev)}` : ''}</span></div>`;
}

const colorScore = s => (s >= 70 ? 'bueno' : s >= 45 ? 'medio' : 'bajo');

/** Tarjeta de Growth Score / Brand Score con sus componentes. */
export function tarjetaScore(titulo, p, descripcion, extra = '', calculado = null) {
  const s = p?.score;
  return `<div class="ig-card ig-score">
    <div class="ig-cab"><h3>${titulo}</h3>${calculado ? `<button type="button" class="btn-sm cx-sec" data-ig="refrescar" title="Recalcular con los datos más nuevos">↻ Actualizar</button>` : ''}</div>
    <div class="ig-score-top">
      <div class="ig-score-num ${s == null ? 'nulo' : colorScore(s)}">${s ?? '—'}<small>/100</small></div>
      <div><p class="cx-mute">${esc(descripcion)}</p>${s == null ? `<p class="cx-mute">Faltan datos: se necesitan al menos ${p?.minimo ?? 3} componentes con información.</p>` : ''}${extra}</div>
    </div>
    <div class="ig-comp">${(p?.componentes ?? []).map(c => `
      <div class="ig-comp-fila" title="${esc(c.detalle)}">
        <span class="ig-comp-nom">${esc(c.nombre)}</span>
        ${c.valor == null ? '<span class="ig-comp-sin">sin datos</span>' : `<span class="ig-barra-pista"><span class="${colorScore(c.valor)}" style="width:${Math.max(2, c.valor)}%"></span></span><b>${c.valor}</b>`}
        <small class="cx-mute">${esc(c.detalle)} ${evidencia(c.evidencia)}</small>
      </div>`).join('')}</div>
    ${calculado ? `<p class="cx-mute ig-pie">Calculado ${esc(fechaHora(calculado))}</p>` : ''}
  </div>`;
}

/** Línea del historial del Growth Score (más viejo → más nuevo). */
export function sparkline(hist) {
  const pts = (hist ?? []).filter(h => h.score != null);
  if (pts.length < 2) return '';
  const w = 220, h = 44;
  const xy = pts.map((p, i) => `${Math.round(i / (pts.length - 1) * w)},${Math.round(h - (p.score / 100) * h)}`).join(' ');
  return `<svg class="ig-spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="Historial del Growth Score">
    <polyline points="${xy}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>
    <small class="cx-mute">${pts.length} días: ${pts[0].score} → ${pts.at(-1).score}</small>`;
}

/** Mapa de posicionamiento (cualitativo) en SVG. */
export function mapaSvg(mapa, propio = null) {
  const W = 320, H = 260, m = 34;
  const x = v => m + (v / 100) * (W - 2 * m), y = v => H - m - (v / 100) * (H - 2 * m);
  const puntos = mapa.puntos.map(p => `
    <circle cx="${x(p.x)}" cy="${y(p.y)}" r="${p.usuario === propio ? 7 : 5}" class="${p.usuario === propio ? 'propio' : ''}"></circle>
    <text x="${x(p.x) + 8}" y="${y(p.y) + 4}">@${esc(p.usuario)}</text>`).join('');
  return `<svg class="ig-mapa" viewBox="0 0 ${W} ${H}" role="img" aria-label="Mapa de posicionamiento">
    <line x1="${m}" y1="${H / 2}" x2="${W - m}" y2="${H / 2}"/><line x1="${W / 2}" y1="${m}" x2="${W / 2}" y2="${H - m}"/>
    <text x="${m}" y="${H - 8}" class="eje">${esc(mapa.eje_x.bajo || '')}</text>
    <text x="${W - m}" y="${H - 8}" class="eje" text-anchor="end">${esc(mapa.eje_x.alto || '')}</text>
    <text x="${W / 2}" y="${H - 8}" class="eje" text-anchor="middle">${esc(mapa.eje_x.nombre)}</text>
    <text x="8" y="${m - 12}" class="eje">${esc(mapa.eje_y.nombre)}: ${esc(mapa.eje_y.alto || '')} ↑</text>
    <text x="8" y="${H - m + 16}" class="eje">↓ ${esc(mapa.eje_y.bajo || '')}</text>
    ${puntos}</svg>`;
}
