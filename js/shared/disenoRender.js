// 🎨 Imagen diseñada por Claude (RFC-005): dibuja en un canvas el diseño JSON que entrega la acción
// 'diseno' de video-animado, con el logo y las fotos reales del negocio. Sin fal.ai: el navegador pinta.
// Capas: fondo de plantilla → foto (fondo/mitad/círculo) → etiqueta → versus o foto en círculo →
// título → destacado → subtítulo → banner → botón CTA → logo.
import { cargar, contener, cubrir, escudoEnPanel, fondo, FUENTE_TEXTO, FUENTE_TITULO, rectRedondo, sinFondo, texto } from './animacionRender.js';

export const MEDIDAS = { feed: [1080, 1080], vertical: [1080, 1350], story: [1080, 1920] };

/** Carga el logo y las fotos del diseño. */
export async function recursosDiseno({ logoUrl, fotoUrls = [] }) {
  const [logo, ...fotos] = await Promise.all([cargar(logoUrl), ...fotoUrls.map(cargar)]);
  return { logo: sinFondo(logo), fotos };
}

function pildora(ctx, t, cx, y, { alto, color, fondoColor, fuente = FUENTE_TEXTO, max }) {
  ctx.font = `700 ${alto * 0.5}px ${fuente}`;
  const w = Math.min(max, ctx.measureText(t).width + alto * 1.1);
  ctx.fillStyle = fondoColor; rectRedondo(ctx, cx - w / 2, y, w, alto, alto / 2); ctx.fill();
  texto(ctx, t, cx, y + alto / 2, { tam: alto * 0.5, max: w - alto * 0.6, color, fuente, sombra: false, peso: '700' });
}

/** Dibuja el diseño d en el canvas al tamaño indicado (feed, vertical o story). */
export function dibujarDiseno(canvas, d, tamano, rec = {}) {
  const [W, H] = MEDIDAS[tamano] ?? MEDIDAS.feed;
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  const c = d.colores, u = W / 1080;
  const foto = d.foto >= 0 ? rec.fotos?.[d.foto] ?? null : null;
  const logo = d.logo !== 'ninguno' ? rec.logo ?? null : null;

  // 1. Fondo + foto de fondo o de media imagen.
  fondo(ctx, W, H, d, 1.2);
  if (foto && d.foto_modo === 'fondo') {
    cubrir(ctx, foto, 0, 0, W, H);
    ctx.fillStyle = `rgba(0,0,0,${d.oscurecer})`; ctx.fillRect(0, 0, W, H);
  } else if (foto && d.foto_modo === 'mitad') {
    const h = H * 0.5;
    cubrir(ctx, foto, 0, 0, W, h);
    const gr = ctx.createLinearGradient(0, h * 0.45, 0, h);
    gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, c.fondo);
    ctx.fillStyle = gr; ctx.fillRect(0, 0, W, h + 2);
  }
  // Viñeta suave para que se lean los textos en cualquier fondo.
  const vi = ctx.createLinearGradient(0, H * 0.55, 0, H);
  vi.addColorStop(0, 'rgba(0,0,0,0)'); vi.addColorStop(1, 'rgba(0,0,0,.45)');
  ctx.fillStyle = vi; ctx.fillRect(0, H * 0.55, W, H * 0.45);

  // 2. Bloques de arriba y de abajo.
  let arriba = 56 * u, abajo = H - 56 * u;
  if (logo && d.logo === 'arriba') { contener(ctx, logo, W / 2, arriba + 65 * u, W * 0.36, 130 * u); arriba += 150 * u; }
  if (d.etiqueta) { pildora(ctx, d.etiqueta.toUpperCase(), W / 2, arriba, { alto: 64 * u, color: c.fondo, fondoColor: c.acento, max: W * 0.9 }); arriba += 90 * u; }
  if (logo && d.logo === 'abajo') { contener(ctx, logo, W / 2, abajo - 55 * u, W * 0.3, 110 * u); abajo -= 130 * u; }
  if (d.cta) {
    const alto = 92 * u;
    ctx.font = `800 ${alto * 0.42}px ${FUENTE_TEXTO}`;
    const w = Math.min(W * 0.8, ctx.measureText(d.cta).width + alto * 1.4);
    ctx.shadowColor = 'rgba(0,0,0,.4)'; ctx.shadowBlur = 18 * u;
    ctx.fillStyle = c.primario; rectRedondo(ctx, W / 2 - w / 2, abajo - alto, w, alto, alto / 2); ctx.fill();
    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0;
    texto(ctx, d.cta, W / 2, abajo - alto / 2, { tam: alto * 0.42, max: w - alto * 0.8, color: '#ffffff', fuente: FUENTE_TEXTO, sombra: false, peso: '800' });
    abajo -= alto + 28 * u;
  }
  if (d.banner?.texto) {
    const alto = (d.banner.subtexto ? 170 : 120) * u, x = W * 0.06, w = W * 0.88, y = abajo - alto;
    ctx.fillStyle = 'rgba(0,0,0,.55)'; rectRedondo(ctx, x, y, w, alto, 26 * u); ctx.fill();
    ctx.lineWidth = 5 * u; ctx.strokeStyle = c.acento; rectRedondo(ctx, x, y, w, alto, 26 * u); ctx.stroke();
    texto(ctx, d.banner.texto.toUpperCase(), W / 2, y + (d.banner.subtexto ? 60 : 60) * u, { tam: 60 * u, max: w * 0.9, color: c.acento });
    if (d.banner.subtexto) texto(ctx, d.banner.subtexto, W / 2, y + 125 * u, { tam: 34 * u, max: w * 0.9, color: '#ffffff', fuente: FUENTE_TEXTO, sombra: false, peso: '600' });
    abajo -= alto + 28 * u;
  }

  // 3. Bloque central, centrado en el espacio libre; se encoge si no cabe.
  const bloques = [];
  if (d.versus?.activo) bloques.push({ k: 'versus', h: 300 });
  else if (foto && d.foto_modo === 'circulo') bloques.push({ k: 'circulo', h: Math.min(440, (abajo - arriba) / u * 0.45) });
  if (d.titulo) bloques.push({ k: 'titulo', h: 140 });
  if (d.destacado) bloques.push({ k: 'destacado', h: 110 });
  if (d.subtitulo) bloques.push({ k: 'subtitulo', h: 64 });
  const libre = abajo - arriba, sep = 26;
  const total = bloques.reduce((a, b) => a + b.h, 0) + sep * Math.max(0, bloques.length - 1);
  const k = Math.min(1, libre / ((total + 40) * u));
  let y = arriba + (libre - total * u * k) / 2;
  for (const b of bloques) {
    const h = b.h * u * k;
    if (b.k === 'versus') {
      const pw = W * 0.4, ph = h * 0.78;
      const equipo = (eq, x) => {
        ctx.save(); rectRedondo(ctx, x, y, pw, ph, 22 * u); ctx.clip();
        for (let i = 0; i < 6; i++) { ctx.fillStyle = i % 2 ? eq.color2 : eq.color1; ctx.fillRect(x + i * pw / 6, y, pw / 6 + 1, ph); }
        ctx.fillStyle = 'rgba(0,0,0,.4)'; ctx.fillRect(x, y + ph * 0.68, pw, ph * 0.32);
        ctx.restore();
        ctx.lineWidth = 6 * u; ctx.strokeStyle = '#ffffff'; rectRedondo(ctx, x, y, pw, ph, 22 * u); ctx.stroke();
        escudoEnPanel(ctx, rec, eq, x, y, pw, ph * 0.84);
        texto(ctx, eq.nombre.toUpperCase(), x + pw / 2, y + ph * 0.84, { tam: 50 * u * k, max: pw * 0.88, color: '#ffffff' });
      };
      equipo(d.versus.equipo_a, W * 0.06); equipo(d.versus.equipo_b, W * 0.54);
      ctx.fillStyle = c.acento; ctx.beginPath(); ctx.arc(W / 2, y + ph / 2, 70 * u * k, 0, Math.PI * 2); ctx.fill();
      texto(ctx, 'VS', W / 2, y + ph / 2 + 4 * u, { tam: 70 * u * k, max: 120 * u, color: c.fondo, sombra: false });
    } else if (b.k === 'circulo') {
      const r = h / 2;
      ctx.save(); ctx.beginPath(); ctx.arc(W / 2, y + r, r, 0, Math.PI * 2); ctx.clip();
      cubrir(ctx, foto, W / 2 - r, y, r * 2, r * 2); ctx.restore();
      ctx.lineWidth = 10 * u; ctx.strokeStyle = c.acento; ctx.beginPath(); ctx.arc(W / 2, y + r, r, 0, Math.PI * 2); ctx.stroke();
    } else if (b.k === 'titulo') {
      texto(ctx, d.titulo.toUpperCase(), W / 2, y + h / 2, { tam: 128 * u * k, max: W * 0.9, color: c.texto, fuente: FUENTE_TITULO });
    } else if (b.k === 'destacado') {
      ctx.font = `${96 * u * k}px ${FUENTE_TITULO}`;
      const w = Math.min(W * 0.92, ctx.measureText(d.destacado).width + 90 * u);
      ctx.save(); ctx.translate(W / 2, y + h / 2); ctx.rotate(-0.025);
      ctx.fillStyle = c.primario; ctx.fillRect(-w / 2, -h / 2, w, h); ctx.restore();
      texto(ctx, d.destacado.toUpperCase(), W / 2, y + h / 2, { tam: 80 * u * k, max: w - 60 * u, color: '#ffffff' });
    } else {
      texto(ctx, d.subtitulo, W / 2, y + h / 2, { tam: 44 * u * k, max: W * 0.88, color: c.texto, fuente: FUENTE_TEXTO, peso: '600' });
    }
    y += h + sep * u * k;
  }
}

/** Exporta el canvas como PNG (o JPEG si pesa demasiado). Devuelve { blob, mime }. */
export async function exportarDiseno(canvas) {
  const como = (tipo, q) => new Promise((ok, mal) => canvas.toBlob(b => (b ? ok(b) : mal(new Error('No se pudo crear la imagen.'))), tipo, q));
  const png = await como('image/png');
  if (png.size <= 4 * 1024 * 1024) return { blob: png, mime: 'image/png' };
  return { blob: await como('image/jpeg', 0.92), mime: 'image/jpeg' };
}
