// Piezas visuales de 🧠 Inteligencia (RFC-006, v77): insignias de evidencia,
// barras, tarjeta de puntuación, sparkline y mapa de posicionamiento (HTML).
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

/** Dónde cae un valor 0–100 en un eje, en palabras: «Hacia Premium (fuerte)», «Al centro». */
function enPalabras(v, eje) {
  const lado = v >= 50 ? (eje.alto || 'Alto') : (eje.bajo || 'Bajo');
  const d = Math.abs(v - 50);
  if (d < 8) return 'Al centro';
  return `Hacia ${lado} (${d >= 30 ? 'fuerte' : d >= 15 ? 'moderado' : 'ligero'})`;
}

/**
 * Mapa de posicionamiento (cualitativo) en HTML: cuatro cuadrantes con nombre,
 * ejes con sus extremos fuera del plano (no se enciman), etiquetas que se voltean
 * cerca del borde derecho y se separan si dos cuentas quedan juntas, leyenda y
 * una lectura en palabras de dónde quedó cada cuenta.
 */
export function mapaPosicionamiento(mapa, propio = null) {
  const ex = mapa.eje_x ?? {}, ey = mapa.eje_y ?? {};
  const pts = mapa.puntos.map(p => ({ ...p, x: Math.min(96, Math.max(4, p.x)), y: Math.min(94, Math.max(6, p.y)), dy: 0, mio: p.usuario === propio }));
  // Separa etiquetas que quedarían encimadas (mismo lado y alturas parecidas).
  const orden = [...pts].sort((a, b) => b.y - a.y);
  orden.forEach((p, i) => {
    for (const q of orden.slice(0, i)) {
      const mismoLado = (p.x > 62) === (q.x > 62);
      if (mismoLado && Math.abs(p.x - q.x) < 35 && Math.abs((p.y - p.dy) - (q.y - q.dy)) < 9) p.dy = p.y - (q.y - q.dy) + 9;
    }
  });
  const yN = esc(ey.nombre || 'Eje vertical'), xN = esc(ex.nombre || 'Eje horizontal');
  const yA = esc(ey.alto || 'Alto'), yB = esc(ey.bajo || 'Bajo'), xA = esc(ex.alto || 'Alto'), xB = esc(ex.bajo || 'Bajo');
  // Cada cuadrante combina un extremo de cada eje, con el color de su eje.
  const cuad = (cls, y, x) => `<div class="ig-mq ${cls}"><span><b class="ig-ey">${y}</b> + <b class="ig-ex">${x}</b></span></div>`;
  const puntos = pts.map(p => `
    <i class="ig-mp${p.mio ? ' mio' : ''}" style="left:${p.x}%;bottom:${p.y}%"></i>
    <span class="ig-ml${p.mio ? ' mio' : ''}${p.x > 62 ? ' izq' : ''}" style="left:${p.x}%;bottom:${Math.max(2, p.y - p.dy)}%" title="@${esc(p.usuario)}">@${esc(p.usuario)}${p.mio ? ' (tú)' : ''}</span>`).join('');
  const lectura = [...pts].sort((a, b) => b.mio - a.mio).map(p => `
    <li${p.mio ? ' class="mio"' : ''}><i></i><b>@${esc(p.usuario)}</b>
      <span><em class="ig-ey">${yN}:</em> ${esc(enPalabras(p.y, ey))}</span>
      <span><em class="ig-ex">${xN}:</em> ${esc(enPalabras(p.x, ex))}</span></li>`).join('');
  return `<div class="ig-mapa-que">
      <p class="ig-mapa-que-t">¿Qué se evalúa?</p>
      <div class="ig-ey"><span class="ig-eje-ico">↕</span><div><b>Eje vertical: ${yN}</b><small>Abajo = ${yB} · Arriba = ${yA}</small></div></div>
      <div class="ig-ex"><span class="ig-eje-ico">↔</span><div><b>Eje horizontal: ${xN}</b><small>Izquierda = ${xB} · Derecha = ${xA}</small></div></div>
    </div>
    <div class="ig-mapa" role="img" aria-label="Mapa de posicionamiento: ${yN} (vertical) contra ${xN} (horizontal)">
      <div class="ig-eje-v">
        <span class="fin"><i>▲</i><span>${yA}</span></span>
        <span class="tit">${yN}</span>
        <span class="fin"><span>${yB}</span><i>▼</i></span>
      </div>
      <div class="ig-mapa-plano">
        ${cuad('q1', yA, xB)}${cuad('q2', yA, xA)}${cuad('q3', yB, xB)}${cuad('q4', yB, xA)}
        ${puntos}
      </div>
      <div></div>
      <div class="ig-eje-h">
        <span class="tit">${xN}</span>
        <span class="fin">◀ ${xB}</span>
        <span class="fin">${xA} ▶</span>
      </div>
    </div>
    <div class="ig-mapa-ley"><span class="mio"><i></i>Tu negocio</span><span><i></i>Competencia</span></div>
    <h4 class="ig-mapa-h">Cómo leerlo</h4>
    <ul class="ig-mapa-lect">${lectura}</ul>`;
}
