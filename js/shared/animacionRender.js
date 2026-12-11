// 🎞️ Renderizador del "Video animado" (v70). Dibuja en un <canvas> el guion de escenas que escribió
// Claude (función video-animado) con el logo y las fotos de la biblioteca, y lo graba con MediaRecorder.
// Todo pasa en el navegador: sin costo de render. Formato: MP4 si el navegador lo permite, si no WebM.
// Los equipos se dibujan solo con su nombre y colores (nunca escudos oficiales: son marcas registradas).

export const FUENTE_TITULO = '"Impact", "Anton", "Arial Black", system-ui, sans-serif';
export const FUENTE_TEXTO = '"Segoe UI", system-ui, -apple-system, sans-serif';
const ENTRADA = 0.45;   // s de animación de entrada
const SALIDA = 0.3;     // s de fundido de salida

const easeOutBack = t => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
const easeOut = t => 1 - Math.pow(1 - t, 3);
const lim = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));

/** Formato de grabación que soporta este navegador. */
export function formatoGrabacion() {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const m of ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']) {
    if (MediaRecorder.isTypeSupported(m)) return m;
  }
  return null;
}

/** Carga una imagen sin "ensuciar" el canvas (fetch con CORS → ImageBitmap). */
export async function cargar(url) {
  if (!url) return null;
  try {
    const r = await fetch(url, { mode: 'cors' });
    if (!r.ok) return null;
    return await createImageBitmap(await r.blob());
  } catch { return null; }
}

/**
 * Quita el fondo blanco de un logo o escudo: vuelve transparente el blanco (o casi blanco) que toca los
 * bordes, sin tocar el blanco de adentro (letras, detalles). Si la imagen ya es transparente o no tiene
 * borde blanco (es una foto), la devuelve igual. El resultado se guarda en caché.
 */
const cacheSinFondo = new WeakMap();
export function sinFondo(img) {
  if (!img) return img;
  if (cacheSinFondo.has(img)) return cacheSinFondo.get(img);
  const k = Math.min(1, 1200 / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  let d;
  try { d = ctx.getImageData(0, 0, w, h); } catch { cacheSinFondo.set(img, img); return img; }
  const p = d.data;
  const claro = i => p[i + 3] > 200 && p[i] > 228 && p[i + 1] > 228 && p[i + 2] > 228
    && Math.max(p[i], p[i + 1], p[i + 2]) - Math.min(p[i], p[i + 1], p[i + 2]) < 28;
  // ¿El borde es blanco? (y no transparente)
  let bordeClaro = 0, bordeTransp = 0, total = 0;
  const borde = (x, y) => { const i = (y * w + x) * 4; total++; if (p[i + 3] < 60) bordeTransp++; else if (claro(i)) bordeClaro++; };
  for (let x = 0; x < w; x++) { borde(x, 0); borde(x, h - 1); }
  for (let y = 1; y < h - 1; y++) { borde(0, y); borde(w - 1, y); }
  if (bordeTransp / total > 0.3 || bordeClaro / total < 0.55) { cacheSinFondo.set(img, img); return img; }
  // Relleno desde los bordes (solo píxeles claros conectados al borde).
  const visto = new Uint8Array(w * h), pila = new Int32Array(w * h);
  let n = 0;
  const empujar = (x, y) => { const j = y * w + x; if (!visto[j] && claro(j * 4)) { visto[j] = 1; pila[n++] = j; } };
  for (let x = 0; x < w; x++) { empujar(x, 0); empujar(x, h - 1); }
  for (let y = 0; y < h; y++) { empujar(0, y); empujar(w - 1, y); }
  while (n) {
    const j = pila[--n], x = j % w, y = (j / w) | 0;
    p[j * 4 + 3] = 0;
    if (x > 0) empujar(x - 1, y); if (x < w - 1) empujar(x + 1, y);
    if (y > 0) empujar(x, y - 1); if (y < h - 1) empujar(x, y + 1);
  }
  // Borde suave: los píxeles claros junto a lo transparente se vuelven semitransparentes.
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const j = y * w + x, i = j * 4;
    if (visto[j] || p[i + 3] === 0) continue;
    if (!(visto[j - 1] || visto[j + 1] || visto[j - w] || visto[j + w])) continue;
    const prom = (p[i] + p[i + 1] + p[i + 2]) / 3;
    if (prom > 180) p[i + 3] = Math.min(p[i + 3], Math.round((255 - prom) * 3.4));
  }
  ctx.putImageData(d, 0, 0);
  cacheSinFondo.set(img, c);
  return c;
}

/** Escudo de un equipo dentro de su panel del versus (sin fondo blanco). */
export function escudoEnPanel(ctx, rec, eq, x, y, pw, ph) {
  const img = eq?.escudo >= 0 ? rec?.fotos?.[eq.escudo] : null;
  if (!img) return false;
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 18;
  contener(ctx, sinFondo(img), x + pw / 2, y + ph * 0.36, pw * 0.62, ph * 0.56);
  ctx.restore();
  return true;
}

export function cubrir(ctx, img, x, y, w, h, zoom = 1) {
  const r = Math.max(w / img.width, h / img.height) * zoom;
  const iw = img.width * r, ih = img.height * r;
  ctx.drawImage(img, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
}

export function contener(ctx, img, cx, cy, maxW, maxH, escala = 1) {
  const r = Math.min(maxW / img.width, maxH / img.height) * escala;
  const iw = img.width * r, ih = img.height * r;
  ctx.drawImage(img, cx - iw / 2, cy - ih / 2, iw, ih);
}

export function texto(ctx, t, x, y, { tam, max, color, fuente = FUENTE_TITULO, sombra = true, peso = '' }) {
  if (!t) return;
  let s = tam;
  ctx.font = `${peso} ${s}px ${fuente}`;
  while (ctx.measureText(t).width > max && s > 18) { s -= 2; ctx.font = `${peso} ${s}px ${fuente}`; }
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  if (sombra) { ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = s * 0.25; ctx.shadowOffsetY = s * 0.06; }
  ctx.fillStyle = color;
  ctx.fillText(t, x, y);
  ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
}

export function rectRedondo(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

// ── Fondos por plantilla ──────────────────────────────────────────
export function fondo(ctx, W, H, g, t) {
  const c = g.colores;
  if (g.plantilla === 'partido') {
    const cielo = ctx.createLinearGradient(0, 0, 0, H * 0.62);
    cielo.addColorStop(0, '#050a1a'); cielo.addColorStop(1, c.fondo);
    ctx.fillStyle = cielo; ctx.fillRect(0, 0, W, H);
    // luces del estadio
    for (let i = 0; i < 70; i++) {
      const x = (i * 157.3) % W, y = H * 0.36 + ((i * 89.7) % (H * 0.2));
      ctx.fillStyle = `rgba(255,255,255,${0.25 + 0.6 * Math.abs(Math.sin(t * 2 + i))})`;
      ctx.fillRect(x, y, 3, 3);
    }
    // cancha
    const top = H * 0.62;
    for (let i = 0; i < 8; i++) { ctx.fillStyle = i % 2 ? '#1f7a33' : '#238c3a'; ctx.fillRect(0, top + i * (H - top) / 8, W, (H - top) / 8 + 1); }
    ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.ellipse(W / 2, top + (H - top) * 0.45, W * 0.22, (H - top) * 0.18, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, top + (H - top) * 0.45); ctx.lineTo(W, top + (H - top) * 0.45); ctx.stroke();
    ctx.fillStyle = c.primario; ctx.fillRect(0, top - 10, W, 10);
  } else if (g.plantilla === 'basquetbol') {
    // Arena: gradas oscuras con luces y duela de madera con líneas, aro y llave pintada.
    const gr = ctx.createLinearGradient(0, 0, 0, H * 0.55);
    gr.addColorStop(0, '#05070f'); gr.addColorStop(1, c.fondo);
    ctx.fillStyle = gr; ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 60; i++) {
      const x = (i * 173.1) % W, y = H * 0.12 + ((i * 61.7) % (H * 0.3));
      ctx.fillStyle = `rgba(255,255,255,${0.2 + 0.55 * Math.abs(Math.sin(t * 2.2 + i))})`; ctx.fillRect(x, y, 3, 3);
    }
    const top = H * 0.58;
    for (let i = 0; i < 14; i++) { ctx.fillStyle = i % 2 ? '#c98b4a' : '#d39a5a'; ctx.fillRect(i * W / 14, top, W / 14 + 1, H - top); }
    ctx.fillStyle = 'rgba(0,0,0,.12)'; for (let y = top; y < H; y += 46) ctx.fillRect(0, y, W, 2);
    const cx = W / 2;
    ctx.fillStyle = c.primario + 'cc'; ctx.fillRect(cx - W * 0.16, top, W * 0.32, (H - top) * 0.55);
    ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 6;
    ctx.strokeRect(cx - W * 0.16, top, W * 0.32, (H - top) * 0.55);
    ctx.beginPath(); ctx.ellipse(cx, top + (H - top) * 0.55, W * 0.16, (H - top) * 0.16, 0, 0, Math.PI); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(cx, top, W * 0.44, (H - top) * 0.85, 0, 0, Math.PI); ctx.stroke();
    // aro y tablero
    ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.fillRect(cx - W * 0.09, top - H * 0.13, W * 0.18, H * 0.09);
    ctx.strokeStyle = c.primario; ctx.lineWidth = 5; ctx.strokeRect(cx - W * 0.04, top - H * 0.1, W * 0.08, H * 0.05);
    ctx.strokeStyle = '#f97316'; ctx.lineWidth = 7; ctx.beginPath(); ctx.ellipse(cx, top - H * 0.035, W * 0.05, H * 0.008, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 2;
    for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.moveTo(cx + i * W * 0.02, top - H * 0.035); ctx.lineTo(cx + i * W * 0.012, top + H * 0.01); ctx.stroke(); }
  } else if (g.plantilla === 'beisbol') {
    // Estadio de noche: cielo, luces, jardín con franjas y diamante de tierra con bases.
    const cielo = ctx.createLinearGradient(0, 0, 0, H * 0.5);
    cielo.addColorStop(0, '#040814'); cielo.addColorStop(1, c.fondo);
    ctx.fillStyle = cielo; ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 70; i++) {
      const x = (i * 157.3) % W, y = H * 0.3 + ((i * 89.7) % (H * 0.16));
      ctx.fillStyle = `rgba(255,255,255,${0.25 + 0.6 * Math.abs(Math.sin(t * 2 + i))})`; ctx.fillRect(x, y, 3, 3);
    }
    const top = H * 0.5;
    for (let i = 0; i < 10; i++) { ctx.fillStyle = i % 2 ? '#1f7a33' : '#27913f'; ctx.fillRect(0, top + i * (H - top) / 10, W, (H - top) / 10 + 1); }
    ctx.fillStyle = c.primario; ctx.fillRect(0, top - 12, W, 12);
    const cx = W / 2, by = H * 0.97, r = Math.min(W * 0.36, (H - top) * 0.55);
    ctx.fillStyle = '#b5703c';
    ctx.beginPath(); ctx.moveTo(cx, by); ctx.lineTo(cx + r, by - r); ctx.lineTo(cx, by - 2 * r); ctx.lineTo(cx - r, by - r); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#27913f';
    ctx.beginPath(); ctx.moveTo(cx, by - r * 0.3); ctx.lineTo(cx + r * 0.7, by - r); ctx.lineTo(cx, by - r * 1.7); ctx.lineTo(cx - r * 0.7, by - r); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ffffff';
    for (const [x, y] of [[cx, by - 6], [cx + r, by - r], [cx, by - 2 * r], [cx - r, by - r]]) { ctx.save(); ctx.translate(x, y); ctx.rotate(Math.PI / 4); ctx.fillRect(-14, -14, 28, 28); ctx.restore(); }
    ctx.fillStyle = '#b5703c'; ctx.beginPath(); ctx.arc(cx, by - r, r * 0.12, 0, Math.PI * 2); ctx.fill();
  } else if (g.plantilla === 'evento') {
    ctx.fillStyle = c.fondo; ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 24; i++) {
      const x = (i * 211 + t * 40 * (i % 3 + 1)) % (W + 200) - 100, y = (i * 337) % H, r = 40 + (i % 5) * 25;
      const gr = ctx.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, i % 2 ? c.acento + '66' : c.primario + '66'); gr.addColorStop(1, 'transparent');
      ctx.fillStyle = gr; ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
  } else if (g.plantilla === 'lanzamiento') {
    ctx.fillStyle = c.fondo; ctx.fillRect(0, 0, W, H);
    const x = W / 2 + Math.sin(t * 0.8) * W * 0.15;
    const gr = ctx.createRadialGradient(x, H * 0.45, 0, x, H * 0.45, H * 0.6);
    gr.addColorStop(0, 'rgba(255,255,255,.28)'); gr.addColorStop(1, 'transparent');
    ctx.fillStyle = gr; ctx.fillRect(0, 0, W, H);
  } else {   // promo
    const a = (t * 0.25) % 1;
    const gr = ctx.createLinearGradient(0, H * a - H, W, H * a + H);
    gr.addColorStop(0, c.fondo); gr.addColorStop(0.5, c.primario); gr.addColorStop(1, c.fondo);
    ctx.fillStyle = gr; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,.06)';
    for (let i = -2; i < 12; i++) { ctx.save(); ctx.translate(i * 160 + (t * 60) % 160, 0); ctx.rotate(0.35); ctx.fillRect(0, -200, 50, H * 1.4); ctx.restore(); }
  }
}

// ── Escenas ──────────────────────────────────────────────────────
function escena(ctx, W, H, g, e, ts, rec) {
  const c = g.colores;
  const ent = lim(ts / ENTRADA), entB = easeOutBack(ent), entE = easeOut(ent);
  switch (e.tipo) {
    case 'foto': {
      const img = rec.fotos[e.foto];
      if (img) { cubrir(ctx, img, 0, 0, W, H, 1.05 + ts * 0.03); }
      const gr = ctx.createLinearGradient(0, H * 0.5, 0, H);
      gr.addColorStop(0, 'transparent'); gr.addColorStop(1, 'rgba(0,0,0,.75)');
      ctx.fillStyle = gr; ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = entE;
      texto(ctx, e.texto, W / 2, H * 0.8 + (1 - entE) * 60, { tam: 104, max: W * 0.9, color: c.texto });
      texto(ctx, e.subtexto, W / 2, H * 0.87, { tam: 46, max: W * 0.9, color: c.texto, fuente: FUENTE_TEXTO, peso: '600' });
      ctx.globalAlpha = 1;
      break;
    }
    case 'logo': {
      if (rec.logo) {
        ctx.save(); ctx.shadowColor = c.acento; ctx.shadowBlur = 60 * entE;
        contener(ctx, rec.logo, W / 2, H * 0.42, W * 0.7, H * 0.32, Math.max(0.01, entB));
        ctx.restore();
      }
      texto(ctx, e.texto, W / 2, H * 0.66, { tam: 80, max: W * 0.88, color: c.texto });
      break;
    }
    case 'versus': {
      const ph = H * 0.2, py = H * 0.36, pw = W * 0.44;
      const equipo = (eq, x0, desde) => {
        const x = x0 + desde * (1 - entE) * W * 0.6;
        ctx.save(); rectRedondo(ctx, x, py, pw, ph, 22); ctx.clip();
        const n = 6;
        for (let i = 0; i < n; i++) { ctx.fillStyle = i % 2 ? eq.color2 : eq.color1; ctx.fillRect(x + i * pw / n, py, pw / n + 1, ph); }
        ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fillRect(x, py + ph * 0.72, pw, ph * 0.28);
        ctx.restore();
        ctx.lineWidth = 6; ctx.strokeStyle = '#ffffff'; rectRedondo(ctx, x, py, pw, ph, 22); ctx.stroke();
        escudoEnPanel(ctx, rec, eq, x, py, pw, ph);
        texto(ctx, eq.nombre.toUpperCase(), x + pw / 2, py + ph * 0.86, { tam: 48, max: pw * 0.9, color: '#ffffff' });
      };
      equipo(e.equipo_a, W * 0.04, -1);
      equipo(e.equipo_b, W * 0.52, 1);
      const r = 95 * Math.max(0.01, easeOutBack(lim((ts - 0.25) / ENTRADA)));
      ctx.beginPath(); ctx.arc(W / 2, py + ph / 2, r, 0, Math.PI * 2); ctx.fillStyle = c.acento; ctx.fill();
      ctx.lineWidth = 8; ctx.strokeStyle = '#ffffff'; ctx.stroke();
      if (r > 30) texto(ctx, 'VS', W / 2, py + ph / 2 + 4, { tam: r * 0.95, max: r * 1.7, color: '#111111', sombra: false });
      texto(ctx, e.texto, W / 2, H * 0.68, { tam: 84, max: W * 0.9, color: c.texto });
      texto(ctx, e.subtexto, W / 2, H * 0.74, { tam: 44, max: W * 0.9, color: c.texto, fuente: FUENTE_TEXTO, peso: '600' });
      break;
    }
    case 'fecha': {
      if (e.subtexto) {
        ctx.font = `700 40px ${FUENTE_TEXTO}`;
        const w = Math.min(W * 0.86, ctx.measureText(e.subtexto).width + 80);
        ctx.globalAlpha = entE; ctx.fillStyle = c.primario; rectRedondo(ctx, (W - w) / 2, H * 0.34, w, 74, 37); ctx.fill(); ctx.globalAlpha = 1;
        texto(ctx, e.subtexto, W / 2, H * 0.34 + 38, { tam: 40, max: w - 40, color: '#ffffff', fuente: FUENTE_TEXTO, peso: '700', sombra: false });
      }
      ctx.save(); ctx.translate(W / 2, H * 0.47); const k = Math.max(0.01, entB); ctx.scale(k, k);
      texto(ctx, e.texto, 0, 0, { tam: 150, max: W * 0.92, color: c.acento });
      ctx.restore();
      break;
    }
    case 'banner': {
      const bh = H * 0.2, by = H * 0.66 + (1 - entE) * H * 0.3;
      ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 40;
      ctx.fillStyle = c.primario; rectRedondo(ctx, W * 0.06, by, W * 0.88, bh, 30); ctx.fill(); ctx.restore();
      ctx.lineWidth = 6; ctx.strokeStyle = c.acento; rectRedondo(ctx, W * 0.06, by, W * 0.88, bh, 30); ctx.stroke();
      texto(ctx, e.texto, W / 2, by + bh * 0.4, { tam: 96, max: W * 0.8, color: c.texto });
      texto(ctx, e.subtexto, W / 2, by + bh * 0.75, { tam: 42, max: W * 0.8, color: c.texto, fuente: FUENTE_TEXTO, peso: '600' });
      break;
    }
    case 'cierre': {
      if (rec.logo) contener(ctx, rec.logo, W / 2, H * 0.3, W * 0.5, H * 0.2, Math.max(0.01, entB));
      ctx.globalAlpha = entE;
      texto(ctx, e.texto, W / 2, H * 0.52, { tam: 120, max: W * 0.9, color: c.texto });
      texto(ctx, e.subtexto, W / 2, H * 0.6, { tam: 50, max: W * 0.9, color: c.acento, fuente: FUENTE_TEXTO, peso: '700' });
      ctx.globalAlpha = 1;
      break;
    }
    default: {   // titulo
      ctx.save(); ctx.translate(W / 2, H * 0.45 + (1 - entE) * 80); ctx.globalAlpha = entE;
      texto(ctx, e.texto, 0, 0, { tam: 130, max: W * 0.9, color: c.texto });
      texto(ctx, e.subtexto, 0, 110, { tam: 52, max: W * 0.9, color: c.acento, fuente: FUENTE_TEXTO, peso: '700' });
      ctx.restore();
    }
  }
}

/** Dibuja el cuadro del segundo t. */
function cuadro(ctx, W, H, g, t, rec) {
  let ini = 0, e = g.escenas[g.escenas.length - 1], ts = 0;
  for (const x of g.escenas) { if (t < ini + x.duracion) { e = x; ts = t - ini; break; } ini += x.duracion; }
  ctx.clearRect(0, 0, W, H);
  fondo(ctx, W, H, g, t);
  escena(ctx, W, H, g, e, ts, rec);
  // Logo pequeño de la marca en las escenas que no lo muestran.
  if (rec.logo && !['logo', 'cierre'].includes(e.tipo)) contener(ctx, rec.logo, W - 120, 120, 170, 170);
  // Fundido entre escenas.
  const resta = e.duracion - ts;
  if (resta < SALIDA && e !== g.escenas[g.escenas.length - 1]) { ctx.fillStyle = `rgba(0,0,0,${(1 - resta / SALIDA) * 0.7})`; ctx.fillRect(0, 0, W, H); }
}

export const duracionDe = g => g.escenas.reduce((a, e) => a + e.duracion, 0);

/** Prepara recursos (logo y fotos) una sola vez. */
export async function prepararRecursos({ logoUrl, fotoUrls = [] }) {
  const [logo, ...fotos] = await Promise.all([cargar(logoUrl), ...fotoUrls.map(cargar)]);
  return { logo: sinFondo(logo), fotos };
}

/** Vista previa en bucle (no graba). Devuelve una función para detenerla. */
export function previsualizar(canvas, g, rec) {
  const ctx = canvas.getContext('2d');
  const total = duracionDe(g);
  const t0 = performance.now();
  let vivo = true;
  const paso = () => {
    if (!vivo) return;
    cuadro(ctx, canvas.width, canvas.height, g, ((performance.now() - t0) / 1000) % total, rec);
    requestAnimationFrame(paso);
  };
  requestAnimationFrame(paso);
  return () => { vivo = false; };
}

/** Graba el video completo en tiempo real. Devuelve { blob, mime }. */
export function grabar(canvas, g, rec, { fps = 30, alProgreso } = {}) {
  const mime = formatoGrabacion();
  if (!mime || !canvas.captureStream) return Promise.reject(new Error('Tu navegador no puede grabar video. Usa Chrome, Edge o Safari actualizados.'));
  const ctx = canvas.getContext('2d');
  const total = duracionDe(g);
  const flujo = canvas.captureStream(fps);
  const rec2 = new MediaRecorder(flujo, { mimeType: mime, videoBitsPerSecond: 8_000_000 });
  const partes = [];
  rec2.ondataavailable = ev => { if (ev.data?.size) partes.push(ev.data); };
  return new Promise((resolve, reject) => {
    rec2.onerror = ev => reject(ev.error ?? new Error('Falló la grabación'));
    rec2.onstop = () => resolve({ blob: new Blob(partes, { type: mime.split(';')[0] }), mime: mime.split(';')[0] });
    cuadro(ctx, canvas.width, canvas.height, g, 0, rec);
    rec2.start(250);
    const t0 = performance.now();
    const paso = () => {
      const t = (performance.now() - t0) / 1000;
      if (t >= total) { cuadro(ctx, canvas.width, canvas.height, g, total - 0.001, rec); setTimeout(() => rec2.stop(), 120); return; }
      cuadro(ctx, canvas.width, canvas.height, g, t, rec);
      alProgreso?.(t / total);
      requestAnimationFrame(paso);
    };
    requestAnimationFrame(paso);
  });
}
