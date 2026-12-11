// 🎨 Contenido IA genera imágenes y videos reales (v69–v70).
//   - Imagen: FLUX.1 Kontext [pro] (fal.ai) — Edge Function generate-image.
//   - Video realista: Kling 2.6 Pro (fal.ai) — generate-video.
//   - Video animado: guion de Claude (video-animado) + render en el navegador (animacionRender.js).
// La llave de fal.ai nunca llega al navegador: aquí solo se llaman las funciones y se lee con RLS
// (media_generations, get_cuota_media, content_assets). Los resultados llegan por Realtime.
// Lo usan: las propuestas de Oportunidades IA (pestañas Imagen IA y Reel) y la vista "Imágenes y videos".
import { sHtml as s, showToast, showConfirm } from '../ui.js';
import { duracionDe, formatoGrabacion, grabar, prepararRecursos, previsualizar } from './animacionRender.js';

const BUCKET = 'contenido-ia';
const MAX_INSPIRACION = 10 * 1024 * 1024;
const MIMES_INSPIRACION = ['image/png', 'image/jpeg', 'image/webp'];
export const TAMANOS = {
  feed: { ancho: 1080, alto: 1080, etiqueta: '1080×1080', uso: 'Feed' },
  vertical: { ancho: 1080, alto: 1350, etiqueta: '1080×1350', uso: 'Instagram vertical' },
  story: { ancho: 1080, alto: 1920, etiqueta: '1080×1920', uso: 'Story / Reel' },
};
const COSTO = { imagen: 0.04, video5: 0.35, video10: 0.7 };
const a = v => s(v ?? '').replace(/"/g, '&quot;');

const m = {
  sb: null, companyId: null, rol: null, userId: null,
  gens: new Map(), assets: new Map(), urls: new Map(), cuota: null,
  insp: new Map(),          // clave (propuesta o 'libre') → [{ id, title, purpose, url }]
  tam: new Map(),           // propuesta → tamaño elegido en Imagen IA
  prompts: new Map(),       // 'propuesta:tamaño' → prompt editado por el usuario
  cargadas: new Set(),      // propuestas cuyas generaciones ya se leyeron (Realtime mantiene el resto)
  canal: null, raices: new Set(), campanias: null,
};
const puedeCrear = () => ['company_admin', 'director', 'collaborator', 'super_admin'].includes(m.rol);

/** Configura el módulo (una vez por empresa) y se suscribe a Realtime. */
export async function configurarMedia({ sb, companyId, rol }) {
  const cambia = m.companyId !== Number(companyId);
  Object.assign(m, { sb, companyId: Number(companyId), rol });
  if (!m.userId) { const { data } = await sb.auth.getUser().catch(() => ({ data: {} })); m.userId = data?.user?.id ?? null; }
  if (cambia) {
    m.gens.clear(); m.assets.clear(); m.cargadas.clear(); m.cuota = null;
    m.canal?.unsubscribe?.();
    m.canal = sb.channel(`media-${m.companyId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'media_generations', filter: `company_id=eq.${m.companyId}` }, async p => {
        const g = p.new;
        if (!g?.id) return;
        const antes = m.gens.get(g.id);
        m.gens.set(g.id, g);
        if (g.asset_id && !m.assets.has(g.asset_id)) await cargarAssets([g.asset_id]);
        if (antes?.estado !== g.estado && ['lista', 'error'].includes(g.estado) && g.created_by === m.userId) {
          if (g.estado === 'lista' && g.tipo !== 'animacion') showToast(g.tipo === 'video' ? '🎬 Tu video está listo' : '🖼️ Tu imagen está lista');
          if (g.estado === 'error') showToast(g.error || 'No se pudo generar', 'error');
          m.cuota = null;
        }
        repintar();
      })
      .subscribe();
  }
}

// ── Datos ────────────────────────────────────────────────────────────
async function invocar(fn, body) {
  const { data, error } = await m.sb.functions.invoke(fn, { body: { ...body, company_id: m.companyId } });
  if (error) {
    let msg = 'No se pudo completar. Intenta de nuevo.';
    try { msg = (await error.context?.json())?.error || msg; } catch { /* sin cuerpo */ }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

export async function cuotaMedia(forzar = false) {
  if (!m.cuota || forzar) {
    const { data } = await m.sb.rpc('get_cuota_media', { p_company_id: m.companyId });
    m.cuota = data ?? null;
  }
  return m.cuota;
}

async function firmar(rutas) {
  const faltan = [...new Set(rutas.filter(r => r && !(m.urls.has(r) && Date.now() - m.urls.get(r).t < 50 * 60_000)))];
  if (faltan.length) {
    const { data } = await m.sb.storage.from(BUCKET).createSignedUrls(faltan, 3600);
    (data ?? []).forEach((d, i) => { if (d?.signedUrl) m.urls.set(faltan[i], { url: d.signedUrl, t: Date.now() }); });
  }
}
const urlDe = ruta => m.urls.get(ruta)?.url ?? null;

async function cargarAssets(ids) {
  const faltan = [...new Set(ids.filter(i => i && !m.assets.has(i)))];
  if (!faltan.length) return;
  const { data } = await m.sb.from('content_assets').select('id, kind, title, storage_path, mime_type, purpose, campaign_id, body, deleted_at').in('id', faltan);
  (data ?? []).forEach(x => m.assets.set(x.id, x));
  await firmar((data ?? []).map(x => x.storage_path));
}

/** Generaciones de una o varias propuestas (o de la empresa si no se pasan). */
export async function cargarGeneraciones({ propuestas = null, tipo = null, limite = 60 } = {}) {
  let q = m.sb.from('media_generations').select('*').eq('company_id', m.companyId).order('created_at', { ascending: false }).limit(limite);
  if (propuestas?.length) q = q.in('proposal_id', propuestas);
  if (tipo) q = q.eq('tipo', tipo);
  const { data, error } = await q;
  if (error) throw error;
  (data ?? []).forEach(g => m.gens.set(g.id, g));
  await cargarAssets((data ?? []).flatMap(g => [g.asset_id, ...(g.tipo === 'animacion' ? (g.referencias ?? []) : [])]));
  return data ?? [];
}

// ── Inspiración ──────────────────────────────────────────────────────
export async function bibliotecaMarca() {
  const { data } = await m.sb.from('content_assets').select('id, kind, title, storage_path, mime_type, purpose, tags')
    .eq('company_id', m.companyId).eq('purpose', 'marca').eq('kind', 'imagen').is('deleted_at', null).order('updated_at', { ascending: false }).limit(60);
  (data ?? []).forEach(x => m.assets.set(x.id, x));
  await firmar((data ?? []).map(x => x.storage_path));
  return data ?? [];
}

/** Sube una imagen (PNG/JPG/WEBP ≤10 MB) a la biblioteca como inspiración o como parte de la marca. */
export async function subirImagen(file, purpose = 'inspiracion') {
  if (!MIMES_INSPIRACION.includes(file.type)) throw new Error('Solo PNG, JPG o WEBP.');
  if (file.size > MAX_INSPIRACION) throw new Error('La imagen pesa más de 10 MB.');
  const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
  const ruta = `${m.companyId}/${crypto.randomUUID()}.${ext}`;
  const { error: eUp } = await m.sb.storage.from(BUCKET).upload(ruta, file, { contentType: file.type });
  if (eUp) throw new Error(`No se pudo subir: ${eUp.message}`);
  const { data, error } = await m.sb.from('content_assets').insert({
    company_id: m.companyId, kind: 'imagen', origin: 'subido', title: (file.name || 'Imagen').replace(/\.[^.]+$/, '').slice(0, 200),
    tags: [purpose === 'marca' ? 'marca' : 'inspiracion'], storage_path: ruta, mime_type: file.type, size_bytes: file.size,
    created_by: m.userId, purpose,
  }).select('id, kind, title, storage_path, mime_type, purpose').single();
  if (error) { await m.sb.storage.from(BUCKET).remove([ruta]); throw new Error(`No se pudo guardar: ${error.message}`); }
  m.assets.set(data.id, data);
  await firmar([ruta]);
  return data;
}

export async function marcarComoMarca(id, enMarca) {
  const { error } = await m.sb.from('content_assets').update({ purpose: enMarca ? 'marca' : 'material', updated_at: new Date().toISOString() }).eq('id', id);
  if (error) throw new Error(error.message);
  const x = m.assets.get(id); if (x) x.purpose = enMarca ? 'marca' : 'material';
}

function elegirArchivo(accept = 'image/png,image/jpeg,image/webp') {
  return new Promise(resolve => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept;
    i.onchange = () => resolve(i.files?.[0] ?? null);
    i.click();
  });
}

/** Toma un fotograma de un video (al 30 %, máx. 3 s) como JPEG para usarlo de inspiración. */
async function fotogramaDeVideo(file) {
  if (file.size > 500 * 1024 * 1024) throw new Error('El video pesa más de 500 MB.');
  const url = URL.createObjectURL(file);
  try {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
    await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('No se pudo leer el video. Prueba con MP4.')); });
    await new Promise(res => { v.onseeked = res; v.currentTime = Math.min((v.duration || 0) * 0.3, 3); });
    const k = Math.min(1, 1600 / Math.max(v.videoWidth, v.videoHeight));
    const c = document.createElement('canvas'); c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.9));
    if (!blob) throw new Error('No se pudo tomar el fotograma.');
    return new File([blob], `${(file.name || 'video').replace(/\.[^.]+$/, '')} (fotograma).jpg`, { type: 'image/jpeg' });
  } finally { URL.revokeObjectURL(url); }
}

/** Modal para elegir imágenes: primero la Biblioteca de marca, luego todas. */
export async function elegirImagenes({ max = 4, titulo = 'Elegir de la Biblioteca MAHP', preseleccion = [] } = {}) {
  const [{ data: todas }, marca] = await Promise.all([
    m.sb.from('content_assets').select('id, kind, title, storage_path, mime_type, purpose').eq('company_id', m.companyId).eq('kind', 'imagen')
      .is('deleted_at', null).order('updated_at', { ascending: false }).limit(80),
    bibliotecaMarca(),
  ]);
  const ids = new Set(marca.map(x => x.id));
  const lista = [...marca, ...(todas ?? []).filter(x => !ids.has(x.id))];
  lista.forEach(x => m.assets.set(x.id, x));
  await firmar(lista.map(x => x.storage_path));
  return new Promise(resolve => {
    const sel = new Set(preseleccion);
    const ov = modal(`<h3>${s(titulo)} <span class="cx-mute">(hasta ${max})</span></h3>
      ${lista.length ? `<div class="cx-picker">${lista.map(x => `
        <button type="button" class="cx-pick ${sel.has(x.id) ? 'on' : ''}" data-id="${x.id}">
          ${urlDe(x.storage_path) ? `<img src="${a(urlDe(x.storage_path))}" alt="" loading="lazy">` : '<span class="cx-pick-ic">🖼️</span>'}
          <span class="cx-pick-t">${x.purpose === 'marca' ? '⭐ ' : ''}${s(x.title)}</span></button>`).join('')}</div>
        <p class="cx-mute">⭐ = Biblioteca de marca (se reproduce fiel). Lo demás se usa solo como inspiración de estilo.</p>`
        : '<p class="cx-mute">Aún no tienes imágenes. Sube una con «Subir archivo».</p>'}
      <div class="modal-botones"><button type="button" class="modal-btn-cancelar">Cancelar</button><button type="button" class="modal-btn-aceptar">Usar</button></div>`);
    ov.addEventListener('click', e => {
      const b = e.target.closest('.cx-pick');
      if (b) {
        const id = Number(b.dataset.id);
        if (sel.has(id)) sel.delete(id); else if (sel.size < max) sel.add(id); else showToast(`Máximo ${max}`, 'error');
        b.classList.toggle('on', sel.has(id));
      }
      if (e.target.closest('.modal-btn-cancelar') || e.target === ov) { ov.remove(); resolve(null); }
      if (e.target.closest('.modal-btn-aceptar')) { ov.remove(); resolve(lista.filter(x => sel.has(x.id))); }
    });
  });
}

function modal(html, clase = '') {
  const ov = document.createElement('div');
  ov.className = 'modal-overlay cx-modal-ov';
  ov.innerHTML = `<div class="modal-caja cx-modal med-modal ${clase}" role="dialog" aria-modal="true">${html}</div>`;
  document.body.appendChild(ov);
  return ov;
}

// ── Generar ──────────────────────────────────────────────────────────
export async function generarImagen(o) {
  const r = await invocar('generate-image', o);
  m.gens.set(r.generacion.id, r.generacion); m.cuota = null;
  return r.generacion;
}
export async function generarVideo(o) {
  const r = await invocar('generate-video', o);
  m.gens.set(r.generacion.id, r.generacion); m.cuota = null;
  return r.generacion;
}

// ── Descargar (imágenes recortadas al tamaño exacto) ─────────────────
async function descargar(g) {
  const x = m.assets.get(g.asset_id);
  if (!x) return;
  await firmar([x.storage_path]);
  const url = urlDe(x.storage_path);
  const r = await fetch(url);
  let blob = await r.blob();
  let ext = (x.mime_type ?? '').includes('png') ? 'png' : (x.mime_type ?? '').startsWith('video/') ? ((x.mime_type ?? '').includes('webm') ? 'webm' : 'mp4') : 'jpg';
  const t = TAMANOS[g.tamano];
  if (x.kind === 'imagen' && t) {
    // Kontext entrega ~1 MP en la proporción más cercana: se recorta y escala al tamaño exacto de la red.
    const img = await createImageBitmap(blob);
    const c = document.createElement('canvas'); c.width = t.ancho; c.height = t.alto;
    const k = Math.max(t.ancho / img.width, t.alto / img.height);
    c.getContext('2d').drawImage(img, (t.ancho - img.width * k) / 2, (t.alto - img.height * k) / 2, img.width * k, img.height * k);
    blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.92)); ext = 'jpg';
  }
  const enlace = document.createElement('a');
  enlace.href = URL.createObjectURL(blob);
  enlace.download = `mahp-${g.tipo}-${t ? t.etiqueta.replace('×', 'x') + '-' : ''}${g.id}.${ext}`;
  document.body.appendChild(enlace); enlace.click(); enlace.remove();
  setTimeout(() => URL.revokeObjectURL(enlace.href), 30_000);
}

// ── Pintado ──────────────────────────────────────────────────────────
export function htmlCuota(c) {
  if (!c) return '<span class="med-cuota">Cuota del mes…</span>';
  const r = (x, l) => `${Math.max(0, x.limite - x.usados)} de ${x.limite} ${l}`;
  return `<span class="med-cuota" title="Cuota mensual de tu empresa">Te quedan 🖼️ ${r(c.imagenes, 'imágenes')} · 🎬 ${r(c.videos, 'videos')} este mes</span>`;
}

function tarjeta(g, { enPropuesta = false } = {}) {
  const x = g.asset_id ? m.assets.get(g.asset_id) : null;
  const url = x ? urlDe(x.storage_path) : null;
  const t = TAMANOS[g.tamano];
  const etiqueta = g.tipo === 'imagen' ? `🖼️ ${t?.etiqueta ?? ''}` : g.tipo === 'video' ? `🎬 Kling ${g.duracion}s` : `🎞️ Animado ${g.guion?.segundos ?? ''}s`;
  let vista;
  if (g.estado === 'en_cola' || g.estado === 'procesando') {
    vista = `<div class="med-espera"><span class="med-spin" aria-hidden="true"></span>${g.tipo === 'video' ? 'Generando video… (1 a 5 min)' : 'Generando imagen… (10 a 40 s)'}</div>`;
  } else if (g.estado === 'error') {
    vista = `<div class="med-espera med-err">❌ ${s(g.error || 'No se pudo generar')}</div>`;
  } else if (g.tipo === 'animacion' && !x) {
    vista = '<div class="med-espera">Guion listo, falta grabar el video.</div>';
  } else if (x?.kind === 'video') {
    vista = url ? `<video src="${a(url)}" controls playsinline preload="metadata"></video>` : '<div class="med-espera">Video</div>';
  } else {
    vista = url ? `<img src="${a(url)}" alt="${a(g.prompt)}" loading="lazy">` : '<div class="med-espera">Imagen</div>';
  }
  const listo = g.estado === 'lista' && x && !x.deleted_at;
  const acc = [];
  if (listo) acc.push(`<button type="button" data-med="descargar" data-gen="${g.id}" title="Descargar">⬇️ Descargar</button>`);
  if (puedeCrear() && g.tipo === 'imagen') {
    acc.push(`<button type="button" data-med="regenerar" data-gen="${g.id}">🔄 Regenerar</button>`);
    if (listo) acc.push(`<button type="button" data-med="ajustar" data-gen="${g.id}">✏️ Ajustar</button>`, `<button type="button" data-med="usar-video" data-gen="${g.id}">🎬 Usar para video</button>`);
  }
  if (puedeCrear() && g.tipo === 'animacion' && !x) acc.push(`<button type="button" data-med="grabar" data-gen="${g.id}">⏺️ Grabar video</button>`);
  if (listo && g.proposal_id) acc.push(`<button type="button" data-med="calendario" data-gen="${g.id}">📅 Enviar a Calendario</button>`);
  if (listo) acc.push(`<button type="button" data-med="campana" data-gen="${g.id}">📣 Agregar a Campaña</button>`);
  return `<figure class="med-card" data-gen-card="${g.id}">
    <div class="med-vista">${vista}</div>
    <figcaption><span class="med-tag">${etiqueta}</span>${enPropuesta ? '' : ` <span class="cx-mute">${new Date(g.created_at).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>`}
      <details><summary>Ver detalles</summary><p class="med-prompt">${s(g.prompt)}</p>${g.costo_usd != null ? `<p class="cx-mute">Costo aprox. US$${Number(g.costo_usd).toFixed(2)}</p>` : ''}</details>
    </figcaption>
    ${acc.length ? `<div class="med-acc">${acc.join('')}</div>` : ''}
  </figure>`;
}

const gensDe = (filtro) => [...m.gens.values()].filter(filtro).sort((x, y) => y.id - x.id);

/** Repinta todas las galerías montadas. */
function repintar() {
  for (const raiz of [...m.raices]) {
    if (!raiz.isConnected) { m.raices.delete(raiz); continue; }
    raiz.querySelectorAll('[data-med-gal]').forEach(el => {
      const prop = Number(el.dataset.prop), t = el.dataset.medGal;
      const xs = gensDe(g => g.proposal_id === prop && g.tipo === 'imagen' && (t === 'todas' || g.tamano === t)).slice(0, t === 'todas' ? 12 : 6);
      el.innerHTML = xs.length ? xs.map(g => tarjeta(g, { enPropuesta: true })).join('') : '';
    });
    raiz.querySelectorAll('[data-med-vgal]').forEach(el => {
      const prop = Number(el.dataset.medVgal);
      const xs = gensDe(g => g.proposal_id === prop && g.tipo !== 'imagen').slice(0, 6);
      el.innerHTML = xs.length ? xs.map(g => tarjeta(g, { enPropuesta: true })).join('') : '<p class="cx-mute">Aún no hay videos para este Reel.</p>';
    });
    raiz.querySelectorAll('[data-med-cuota]').forEach(el => { el.innerHTML = htmlCuota(m.cuota); });
    raiz.querySelectorAll('[data-med-insp]').forEach(el => { el.innerHTML = htmlInspiracion(el.dataset.medInsp); });
    raiz.querySelectorAll('[data-med-historial]').forEach(el => pintarHistorial(el));
  }
  if (!m.cuota) cuotaMedia().then(c => { for (const r of m.raices) r.querySelectorAll('[data-med-cuota]').forEach(el => { el.innerHTML = htmlCuota(c); }); });
}

function htmlInspiracion(clave) {
  const xs = m.insp.get(clave) ?? [];
  return `<span class="med-insp-t">Inspiración:</span>
    <button type="button" class="med-chip ${xs.length ? '' : 'on'}" data-med="insp-ninguna" data-clave="${a(clave)}">Ninguna</button>
    <button type="button" class="med-chip" data-med="insp-biblioteca" data-clave="${a(clave)}">📚 Biblioteca MAHP</button>
    <button type="button" class="med-chip" data-med="insp-subir" data-clave="${a(clave)}">⬆️ Subir imagen o video</button>
    ${xs.map(x => `<span class="med-ref">${urlDe(x.storage_path) ? `<img src="${a(urlDe(x.storage_path))}" alt="">` : ''}${x.purpose === 'marca' ? '⭐ ' : ''}${s(x.title)}
      <button type="button" data-med="insp-quitar" data-clave="${a(clave)}" data-id="${x.id}" aria-label="Quitar">×</button></span>`).join('')}
    <span class="cx-mute med-insp-n">${xs.length ? (xs.some(x => x.purpose === 'marca') ? 'Lo de ⭐ marca se reproduce fiel; lo demás es solo estilo.' : 'Se usa solo como estilo; nunca se copia.') : 'Hasta 4: imágenes PNG, JPG o WEBP (máx. 10 MB) o un video (se toma un fotograma).'}</span>`;
}

// ── Montaje en una propuesta de Oportunidades IA ──────────────────────
/** Pestaña Imagen IA: panel de creación (tamaño, prompt editable, inspiración y botón visible). */
const detallesPrompt = (prop, t) => {
  const x = prop.content?.[t] ?? {};
  return `<p class="mi-rango">${s(x.explicacion)}</p>
    <p class="opi-evid">Estilo: ${s(x.estilo)} · Composición: ${s(x.composicion)} · Iluminación: ${s(x.iluminacion)}${x.colores?.length ? ` · Colores: ${s(x.colores.join(', '))}` : ''}</p>
    <button type="button" class="cx-link-btn" data-med="copiar-prompt" data-prop="${prop.id}">Copiar prompt</button>`;
};
const promptDe = (prop, t) => m.prompts.get(`${prop.id}:${t}`) ?? prop.content?.[t]?.prompt ?? '';
export function htmlImagenIA(prop) {
  const t = m.tam.get(prop.id) ?? 'feed';
  return `<div class="med-img" data-med-img="${prop.id}">
    <div class="med-barra"><div data-med-cuota>${htmlCuota(m.cuota)}</div></div>
    <div class="med-paso"><strong>1. Tamaño</strong>
      <div class="med-tams" role="group" aria-label="Tamaño">${Object.entries(TAMANOS).map(([k, x]) => `<button type="button" class="med-chip ${k === t ? 'on' : ''}" aria-pressed="${k === t}" data-med="tam" data-prop="${prop.id}" data-t="${k}">${x.etiqueta} <small>${s(x.uso)}</small></button>`).join('')}</div></div>
    <label class="med-paso"><strong>2. Prompt</strong> <span class="cx-mute">Lo escribió la IA para esta oportunidad; cámbialo como quieras.</span>
      <textarea class="med-txt" data-med-prompt="${prop.id}" rows="5" maxlength="4000">${s(promptDe(prop, t))}</textarea></label>
    <div class="med-paso"><strong>3. Inspiración <span class="cx-mute">(opcional)</span></strong>
      <div class="med-insp" data-med-insp="${prop.id}">${htmlInspiracion(String(prop.id))}</div></div>
    ${puedeCrear() ? `<button type="button" class="cs-btn-pri med-generar" data-med="gen-img" data-prop="${prop.id}">✨ Generar imagen · ${TAMANOS[t].etiqueta}</button>` : ''}
    <details class="med-det"><summary>¿Por qué este prompt?</summary><div data-med-det>${detallesPrompt(prop, t)}</div></details>
    <div class="med-gal" data-med-gal="todas" data-prop="${prop.id}"></div>
  </div>`;
}
export function htmlVideoReel(prop, oppId) {
  return `<div class="med-reel">
    <div class="cx-sec-h"><h4>🎬 Video del Reel</h4><div data-med-cuota>${htmlCuota(m.cuota)}</div></div>
    ${puedeCrear() ? `<div class="med-reel-acc">
      <button type="button" class="cs-btn-pri" data-med="animado" data-prop="${prop.id}" data-opp="${oppId}">🎞️ Video animado con Claude <small>(~US$0.15)</small></button>
      <button type="button" class="cs-btn-sec" data-med="kling" data-prop="${prop.id}" data-opp="${oppId}">🎬 Video realista con Kling <small>(US$0.35 / 5 s)</small></button>
    </div>
    <p class="cx-mute">Animado: textos, fecha, logo y fotos exactos (ideal para promos y partidos). Realista: movimiento natural a partir de una imagen; no sirve para textos exactos.</p>` : ''}
    <div class="med-gal" data-med-vgal="${prop.id}"></div>
  </div>`;
}

/** Hidrata las galerías de las propuestas abiertas y conecta los eventos (una sola vez por raíz). */
export async function hidratarPropuestas(raiz, { propuestas = [], oportunidad = null } = {}) {
  if (!raiz) return;
  if (!m.raices.has(raiz)) {
    m.raices.add(raiz);
    raiz.addEventListener('click', e => clic(e, raiz));
    raiz.addEventListener('input', e => {
      const ta = e.target.closest?.('[data-med-prompt]');
      if (ta) { const prop = Number(ta.dataset.medPrompt); m.prompts.set(`${prop}:${m.tam.get(prop) ?? 'feed'}`, ta.value); }
    });
  }
  raiz.__medCtx = { propuestas, oportunidad };
  const nuevas = propuestas.map(p => p.id).filter(id => !m.cargadas.has(id));
  repintar();
  if (nuevas.length) {
    nuevas.forEach(id => m.cargadas.add(id));
    await cargarGeneraciones({ propuestas: nuevas }).catch(() => nuevas.forEach(id => m.cargadas.delete(id)));
    repintar();
  }
}

// ── Eventos ──────────────────────────────────────────────────────────
const ocupado = new Set();
async function conOcupado(clave, boton, fn) {
  if (ocupado.has(clave)) return;
  ocupado.add(clave);
  const txt = boton?.innerHTML;
  if (boton) { boton.disabled = true; boton.innerHTML = '⏳ Enviando…'; }
  try { await fn(); } catch (e) { showToast(e.message || 'No se pudo completar', 'error'); } finally {
    ocupado.delete(clave);
    if (boton?.isConnected) { boton.disabled = false; boton.innerHTML = txt; }
  }
}

function propuestaDe(raiz, id) { return (raiz.__medCtx?.propuestas ?? []).find(p => p.id === id) ?? null; }

async function clic(e, raiz) {
  const b = e.target.closest('[data-med]');
  if (!b) return;
  const acc = b.dataset.med;
  const prop = Number(b.dataset.prop) || null;
  const gen = m.gens.get(Number(b.dataset.gen)) ?? null;
  const clave = b.dataset.clave;
  switch (acc) {
    case 'copiar-prompt': {
      const t = raiz.querySelector(`[data-med-prompt="${prop}"]`)?.value ?? propuestaDe(raiz, prop)?.content?.[b.dataset.t]?.prompt;
      if (t) { await navigator.clipboard?.writeText(t); showToast('Prompt copiado'); }
      return;
    }
    case 'insp-ninguna': m.insp.set(clave, []); return repintar();
    case 'insp-quitar': m.insp.set(clave, (m.insp.get(clave) ?? []).filter(x => x.id !== Number(b.dataset.id))); return repintar();
    case 'insp-biblioteca': {
      const elegidas = await elegirImagenes({ max: 4, preseleccion: (m.insp.get(clave) ?? []).map(x => x.id) });
      if (elegidas) { m.insp.set(clave, elegidas.slice(0, 4)); repintar(); }
      return;
    }
    case 'insp-subir': {
      const actuales = m.insp.get(clave) ?? [];
      if (actuales.length >= 4) { showToast('Máximo 4 imágenes de inspiración', 'error'); return; }
      const f = await elegirArchivo('image/png,image/jpeg,image/webp,video/mp4,video/quicktime,video/webm');
      if (!f) return;
      return conOcupado(`subir-${clave}`, b, async () => {
        const esVideo = f.type.startsWith('video/');
        const x = await subirImagen(esVideo ? await fotogramaDeVideo(f) : f, 'inspiracion');
        m.insp.set(clave, [...actuales, x]); repintar();
        showToast(esVideo ? 'Tomamos un fotograma del video como inspiración' : 'Imagen subida a tu biblioteca');
      });
    }
    case 'tam': {
      const p = propuestaDe(raiz, prop);
      if (!p) return;
      const t = b.dataset.t;
      m.tam.set(prop, t);
      const panel = raiz.querySelector(`[data-med-img="${prop}"]`);
      panel?.querySelectorAll('[data-med="tam"]').forEach(x => { const on = x.dataset.t === t; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
      const ta = panel?.querySelector('[data-med-prompt]'); if (ta) ta.value = promptDe(p, t);
      const det = panel?.querySelector('[data-med-det]'); if (det) det.innerHTML = detallesPrompt(p, t);
      const gen = panel?.querySelector('.med-generar'); if (gen) gen.innerHTML = `✨ Generar imagen · ${TAMANOS[t].etiqueta}`;
      return;
    }
    case 'gen-img': {
      const t = m.tam.get(prop) ?? 'feed';
      const prompt = (raiz.querySelector(`[data-med-prompt="${prop}"]`)?.value ?? '').trim();
      if (!prompt) { showToast('Escribe el prompt de la imagen', 'error'); return; }
      const refs = (m.insp.get(String(prop)) ?? []).map(x => x.id);
      return conOcupado(`gi-${prop}-${t}`, b, async () => {
        await generarImagen({ tamano: t, prompt, referencias: refs, proposal_id: prop });
        showToast(`Generando imagen (US$${COSTO.imagen.toFixed(2)}). Te avisamos al terminar.`);
        repintar();
      });
    }
    case 'regenerar': {
      if (!gen) return;
      return conOcupado(`rg-${gen.id}`, b, async () => {
        await generarImagen({ tamano: gen.tamano, prompt: gen.prompt, referencias: gen.referencias ?? [], proposal_id: gen.proposal_id, opportunity_id: gen.opportunity_id });
        showToast('Generando otra versión…'); repintar();
      });
    }
    case 'ajustar': return ajustar(gen);
    case 'usar-video': return dialogoKling({ fuente: gen, prop: gen?.proposal_id, opp: gen?.opportunity_id, raiz });
    case 'kling': return dialogoKling({ prop, opp: Number(b.dataset.opp) || null, raiz });
    case 'animado': return dialogoAnimado({ prop, opp: Number(b.dataset.opp) || null });
    case 'grabar': return grabarGuion(gen);
    case 'descargar': return conOcupado(`d-${gen?.id}`, b, () => descargar(gen));
    case 'campana': return agregarACampana(gen);
    case 'calendario': {
      // La imagen o video ya está ligado a la propuesta: se programa la propuesta (queda en la actividad).
      const campo = document.querySelector(`[data-ofecha="${gen?.proposal_id}"]`);
      if (campo) { campo.scrollIntoView({ behavior: 'smooth', block: 'center' }); campo.focus(); showToast('Elige la fecha y pulsa «Programar». El archivo queda ligado a la actividad.'); }
      else showToast('Abre la propuesta en Oportunidades y pulsa «Programar»: el archivo queda ligado a la actividad.');
      return;
    }
  }
}

async function ajustar(g) {
  if (!g) return;
  const ov = modal(`<h3>✏️ Ajustar imagen</h3>
    <p class="cx-mute">Describe el cambio. Se parte de esta imagen y se conserva lo demás (cuesta 1 imagen de tu cuota).</p>
    <textarea class="med-txt" rows="4" maxlength="1500" placeholder="Ej.: cambia el fondo a atardecer y agrega más luz cálida"></textarea>
    <div class="modal-botones"><button type="button" class="modal-btn-cancelar">Cancelar</button><button type="button" class="modal-btn-aceptar">Generar ajuste</button></div>`);
  ov.querySelector('textarea').focus();
  ov.addEventListener('click', async e => {
    if (e.target.closest('.modal-btn-cancelar') || e.target === ov) ov.remove();
    const ok = e.target.closest('.modal-btn-aceptar');
    if (!ok) return;
    const cambio = ov.querySelector('textarea').value.trim();
    if (!cambio) { showToast('Escribe el cambio', 'error'); return; }
    await conOcupado(`aj-${g.id}`, ok, async () => {
      await generarImagen({ tamano: g.tamano, prompt: `Edit the image: ${cambio}`, base_asset_id: g.asset_id, proposal_id: g.proposal_id, opportunity_id: g.opportunity_id });
      ov.remove(); showToast('Generando el ajuste…'); repintar();
    });
  });
}

async function dialogoKling({ fuente = null, prop = null, opp = null, raiz = null }) {
  // Imagen de partida: la elegida, o la última story generada de la oportunidad.
  let inicio = fuente;
  if (!inicio && opp) inicio = gensDe(g => g.opportunity_id === opp && g.tipo === 'imagen' && g.estado === 'lista' && g.tamano === 'story')[0] ?? null;
  let assetId = inicio?.asset_id ?? null;
  const reel = raiz ? propuestaDe(raiz, prop) : null;
  const sugerido = reel?.content?.hook ? `${reel.content.hook}. Slow cinematic camera push-in, natural motion.` : 'Slow cinematic camera push-in, steam and natural motion, warm lighting.';
  const c = await cuotaMedia();
  const pintarFuente = () => {
    const x = assetId ? m.assets.get(assetId) : null;
    return x ? `<img class="med-fuente" src="${a(urlDe(x.storage_path))}" alt="">` : '<p class="cx-mute">Elige la imagen de partida (para Reel conviene una de 1080×1920).</p>';
  };
  const ov = modal(`<h3>🎬 Video realista con Kling</h3>
    <div data-fuente>${pintarFuente()}</div>
    <button type="button" class="cs-btn-sec" data-k="elegir">Elegir otra imagen</button>
    <label>Movimiento (en inglés funciona mejor)<textarea class="med-txt" rows="3" maxlength="1500">${s(sugerido)}</textarea></label>
    <label>Duración <select data-k="dur"><option value="5">5 segundos · US$0.35</option><option value="10">10 segundos · US$0.70</option></select></label>
    <p class="cx-mute">${c ? `Te quedan ${Math.max(0, c.videos.limite - c.videos.usados)} de ${c.videos.limite} videos este mes. ` : ''}Tarda de 1 a 5 minutos; te avisamos al terminar. Kling no escribe textos exactos: para fechas y precios usa el video animado.</p>
    <div class="modal-botones"><button type="button" class="modal-btn-cancelar">Cancelar</button><button type="button" class="modal-btn-aceptar">Generar video</button></div>`);
  ov.addEventListener('click', async e => {
    if (e.target.closest('.modal-btn-cancelar') || e.target === ov) { ov.remove(); return; }
    if (e.target.closest('[data-k="elegir"]')) {
      const xs = await elegirImagenes({ max: 1, titulo: 'Imagen de partida del video' });
      if (xs?.[0]) { assetId = xs[0].id; ov.querySelector('[data-fuente]').innerHTML = pintarFuente(); }
      return;
    }
    const ok = e.target.closest('.modal-btn-aceptar');
    if (!ok) return;
    if (!assetId) { showToast('Elige la imagen de partida', 'error'); return; }
    const dur = Number(ov.querySelector('[data-k="dur"]').value);
    if (!(await showConfirm(`¿Generar un video de ${dur} s? Cuesta aprox. US$${dur === 10 ? COSTO.video10.toFixed(2) : COSTO.video5.toFixed(2)} y usa 1 video de tu cuota.`))) return;
    await conOcupado(`k-${assetId}`, ok, async () => {
      await generarVideo({ fuente_id: assetId, prompt: ov.querySelector('textarea').value, duracion: dur, proposal_id: prop, opportunity_id: opp });
      ov.remove(); showToast('Generando video… te avisamos al terminar.'); repintar();
    });
  });
}

// ── Video animado ─────────────────────────────────────────────────────
async function dialogoAnimado({ prop = null, opp = null, instruccionesIniciales = '' }) {
  if (!formatoGrabacion()) { showToast('Tu navegador no puede grabar video. Usa Chrome, Edge o Safari actualizados.', 'error'); return; }
  const marca = await bibliotecaMarca();
  let logo = marca.find(x => /logo/i.test(`${x.title} ${(x.tags ?? []).join(' ')}`)) ?? null;
  let fotos = marca.filter(x => x.id !== logo?.id).slice(0, 2);
  const miniatura = x => x ? `<span class="med-ref"><img src="${a(urlDe(x.storage_path))}" alt="">${s(x.title)}</span>` : '<span class="cx-mute">Ninguno</span>';
  const ov = modal(`<h3>🎞️ Video animado con Claude</h3>
    <p class="cx-mute">Claude escribe el guion (escenas, textos y colores) y tu navegador dibuja el video con tu logo y tus fotos. Costo aprox. US$0.15; no usa la cuota de videos de Kling.</p>
    <div class="med-campo"><strong>Logo</strong> <span data-a="logo">${miniatura(logo)}</span> <button type="button" class="cx-link-btn" data-a="elegir-logo">Cambiar</button></div>
    <div class="med-campo"><strong>Fotos</strong> <span data-a="fotos">${fotos.map(miniatura).join('') || '<span class="cx-mute">Ninguna</span>'}</span> <button type="button" class="cx-link-btn" data-a="elegir-fotos">Cambiar</button></div>
    <label>Instrucciones (opcional)<textarea class="med-txt" rows="3" maxlength="1000" placeholder="Ej.: promo de botanas de mariscos y precios especiales durante el partido">${s(instruccionesIniciales)}</textarea></label>
    <div class="modal-botones"><button type="button" class="modal-btn-cancelar">Cancelar</button><button type="button" class="modal-btn-aceptar">Crear guion</button></div>`);
  ov.addEventListener('click', async e => {
    if (e.target.closest('.modal-btn-cancelar') || e.target === ov) { ov.remove(); return; }
    if (e.target.closest('[data-a="elegir-logo"]')) {
      const xs = await elegirImagenes({ max: 1, titulo: 'Logo del negocio' });
      if (xs) { logo = xs[0] ?? null; ov.querySelector('[data-a="logo"]').innerHTML = miniatura(logo); }
      return;
    }
    if (e.target.closest('[data-a="elegir-fotos"]')) {
      const xs = await elegirImagenes({ max: 4, titulo: 'Fotos del negocio', preseleccion: fotos.map(x => x.id) });
      if (xs) { fotos = xs; ov.querySelector('[data-a="fotos"]').innerHTML = fotos.map(miniatura).join('') || '<span class="cx-mute">Ninguna</span>'; }
      return;
    }
    const ok = e.target.closest('.modal-btn-aceptar');
    if (!ok) return;
    await conOcupado('guion', ok, async () => {
      ok.innerHTML = '⏳ Claude escribe el guion…';
      const r = await invocar('video-animado', {
        action: 'guion', proposal_id: prop, opportunity_id: opp, instrucciones: ov.querySelector('textarea').value,
        logo_id: logo?.id ?? null, foto_ids: fotos.map(x => x.id),
      });
      m.gens.set(r.generacion.id, r.generacion);
      ov.remove();
      repintar();
      await grabarGuion(r.generacion);
    });
  });
}

async function grabarGuion(g) {
  if (!g?.guion) return;
  const guion = g.guion;
  await cargarAssets([guion.logo_id, ...(guion.foto_ids ?? [])]);
  const url = id => { const x = m.assets.get(id); return x ? urlDe(x.storage_path) : null; };
  const rec = await prepararRecursos({ logoUrl: url(guion.logo_id), fotoUrls: (guion.foto_ids ?? []).map(url) });
  const ov = modal(`<h3>🎞️ ${s(guion.titulo)}</h3>
    <div class="med-lienzo"><canvas width="1080" height="1920" aria-label="Vista previa del video"></canvas></div>
    <p class="cx-mute">${guion.escenas.length} escenas · ${Math.round(duracionDe(guion))} s · 1080×1920. Mantén esta pestaña visible mientras se graba.</p>
    ${guion.texto_publicacion ? `<details open><summary>Texto sugerido para publicar</summary><p class="med-prompt">${s(guion.texto_publicacion)}</p>
      <button type="button" class="cx-link-btn" data-a="copiar-texto">Copiar texto</button></details>` : ''}
    <div class="med-progreso" hidden><span></span></div>
    <div class="modal-botones"><button type="button" class="modal-btn-cancelar">Cerrar</button><button type="button" class="modal-btn-aceptar">⏺️ Grabar y guardar</button></div>`, 'med-modal-ancho');
  const canvas = ov.querySelector('canvas');
  let detener = previsualizar(canvas, guion, rec);
  ov.addEventListener('click', async e => {
    if (e.target.closest('[data-a="copiar-texto"]')) { await navigator.clipboard?.writeText(guion.texto_publicacion); showToast('Texto copiado'); return; }
    if (e.target.closest('.modal-btn-cancelar') || e.target === ov) { detener(); ov.remove(); return; }
    const ok = e.target.closest('.modal-btn-aceptar');
    if (!ok) return;
    await conOcupado(`grabar-${g.id}`, ok, async () => {
      detener(); detener = () => {};
      const barra = ov.querySelector('.med-progreso'); barra.hidden = false;
      ok.innerHTML = '⏺️ Grabando…';
      const { blob, mime } = await grabar(canvas, guion, rec, { alProgreso: p => { barra.firstElementChild.style.width = `${Math.round(p * 100)}%`; } });
      ok.innerHTML = '⏳ Guardando…';
      const ruta = `${m.companyId}/${crypto.randomUUID()}.${mime.includes('mp4') ? 'mp4' : 'webm'}`;
      const { error } = await m.sb.storage.from(BUCKET).upload(ruta, blob, { contentType: mime });
      if (error) throw new Error(`No se pudo subir el video: ${error.message}`);
      const r = await invocar('video-animado', { action: 'guardar', generation_id: g.id, storage_path: ruta, size_bytes: blob.size, mime_type: mime });
      m.gens.set(g.id, { ...g, asset_id: r.asset_id });
      await cargarAssets([r.asset_id]);
      ov.remove(); repintar();
      showToast(mime.includes('mp4') ? '🎞️ Video guardado en tu biblioteca' : '🎞️ Video guardado (WebM). Si tu red no lo acepta, conviértelo a MP4 o grábalo desde Safari/Chrome reciente.');
    });
  });
}

async function agregarACampana(g) {
  const x = g ? m.assets.get(g.asset_id) : null;
  if (!x) return;
  if (!m.campanias) {
    const { data } = await m.sb.from('campaigns').select('id, name, status').eq('company_id', m.companyId).order('created_at', { ascending: false }).limit(50);
    m.campanias = data ?? [];
  }
  if (!m.campanias.length) { showToast('Aún no tienes campañas. Créala en Contenido IA › Campañas.', 'error'); return; }
  const ov = modal(`<h3>📣 Agregar a campaña</h3>
    <select class="med-sel"><option value="">Sin campaña</option>${m.campanias.map(c => `<option value="${c.id}" ${x.campaign_id === c.id ? 'selected' : ''}>${s(c.name)}</option>`).join('')}</select>
    <div class="modal-botones"><button type="button" class="modal-btn-cancelar">Cancelar</button><button type="button" class="modal-btn-aceptar">Guardar</button></div>`);
  ov.addEventListener('click', async e => {
    if (e.target.closest('.modal-btn-cancelar') || e.target === ov) { ov.remove(); return; }
    if (!e.target.closest('.modal-btn-aceptar')) return;
    const id = Number(ov.querySelector('select').value) || null;
    const { error } = await m.sb.from('content_assets').update({ campaign_id: id, updated_at: new Date().toISOString() }).eq('id', x.id);
    if (error) { showToast(`No se pudo guardar: ${error.message}`, 'error'); return; }
    x.campaign_id = id; ov.remove(); showToast(id ? 'Agregado a la campaña' : 'Quitado de la campaña');
  });
}

// ── Vista "Imágenes y videos" (Mis generaciones + Biblioteca de marca + Crear) ──
const hist = { tipo: '', estado: '' };
function pintarHistorial(el) {
  const xs = gensDe(g => (!hist.tipo || g.tipo === hist.tipo) && (!hist.estado || g.estado === hist.estado));
  el.innerHTML = xs.length ? `<div class="med-grid">${xs.map(g => tarjeta(g)).join('')}</div>` : '<p class="cx-mute">Aún no has generado imágenes ni videos. Empieza en una propuesta de Oportunidades o con «Crear» arriba.</p>';
}

export async function renderImagenesVideos(el, { sb, companyId, rol }) {
  await configurarMedia({ sb, companyId, rol });
  if (!m.raices.has(el)) { m.raices.add(el); el.addEventListener('click', e => clic(e, el)); el.addEventListener('click', e => clicVista(e, el)); el.addEventListener('change', e => cambioVista(e, el)); }
  el.__medCtx = { propuestas: [] };
  el.innerHTML = `<section class="med-vista-raiz">
    <div class="cx-sec-h"><h3>🎨 Imágenes y videos</h3><div data-med-cuota>${htmlCuota(m.cuota)}</div></div>
    ${puedeCrear() ? `<div class="med-crear">
      <h4>Crear</h4>
      <div class="med-crear-fila">
        <select data-mv="tamano" aria-label="Tamaño">${Object.entries(TAMANOS).map(([k, t]) => `<option value="${k}">${t.etiqueta} · ${t.uso}</option>`).join('')}</select>
        <input data-mv="prompt" maxlength="1500" placeholder="Describe la imagen (ej.: botana de mariscos en mesa de madera, luz cálida)">
        <button type="button" class="cs-btn-pri" data-mv="gen-img">✨ Generar imagen</button>
      </div>
      <div class="med-insp" data-med-insp="libre">${htmlInspiracion('libre')}</div>
      <div class="med-crear-fila">
        <button type="button" class="cs-btn-sec" data-mv="animado">🎞️ Video animado con Claude</button>
        <button type="button" class="cs-btn-sec" data-med="kling">🎬 Video realista con Kling</button>
      </div>
    </div>` : ''}
    <div class="med-marca">
      <div class="cx-sec-h"><h4>⭐ Biblioteca de marca</h4>
        ${puedeCrear() ? `<span><button type="button" class="cs-btn-sec" data-mv="marca-subir">⬆️ Subir logo o foto</button> <button type="button" class="cs-btn-sec" data-mv="marca-agregar">📚 Agregar desde la biblioteca</button></span>` : ''}</div>
      <p class="cx-mute">Tu logo, productos y fotos del local. Se usan como referencia fiel en imágenes y en los videos animados. Nombra «logo» a tu logo para que se elija solo.</p>
      <div data-mv-marca class="med-marca-lista">Cargando…</div>
    </div>
    <div class="med-hist">
      <div class="cx-sec-h"><h4>🕘 Mis generaciones</h4>
        <span><select data-mv="f-tipo" aria-label="Tipo"><option value="">Todo</option><option value="imagen">Imágenes</option><option value="video">Videos Kling</option><option value="animacion">Videos animados</option></select>
        <select data-mv="f-estado" aria-label="Estado"><option value="">Cualquier estado</option><option value="lista">Listas</option><option value="en_cola">En proceso</option><option value="error">Con error</option></select></span></div>
      <div data-med-historial>Cargando…</div>
    </div>
  </section>`;
  await Promise.all([cargarGeneraciones({ limite: 80 }).catch(() => {}), cuotaMedia().catch(() => {}), pintarMarca(el)]);
  repintar();
}

async function pintarMarca(el) {
  const cont = el.querySelector('[data-mv-marca]');
  if (!cont) return;
  const xs = await bibliotecaMarca();
  cont.innerHTML = xs.length ? xs.map(x => `<figure class="med-marca-it">${urlDe(x.storage_path) ? `<img src="${a(urlDe(x.storage_path))}" alt="">` : ''}
    <figcaption>${s(x.title)}${puedeCrear() ? ` <button type="button" class="cx-link-btn" data-mv="marca-quitar" data-id="${x.id}">Quitar</button>` : ''}</figcaption></figure>`).join('')
    : '<p class="cx-mute">Aún no hay nada en tu biblioteca de marca.</p>';
}

async function clicVista(e, el) {
  const b = e.target.closest('[data-mv]');
  if (!b) return;
  switch (b.dataset.mv) {
    case 'gen-img': {
      const prompt = el.querySelector('[data-mv="prompt"]').value.trim();
      if (!prompt) { showToast('Describe la imagen', 'error'); return; }
      const tamano = el.querySelector('[data-mv="tamano"]').value;
      return conOcupado('gen-libre', b, async () => {
        await generarImagen({ tamano, prompt, referencias: (m.insp.get('libre') ?? []).map(x => x.id) });
        showToast('Generando imagen… te avisamos al terminar.'); repintar();
      });
    }
    case 'animado': return dialogoAnimado({ instruccionesIniciales: el.querySelector('[data-mv="prompt"]')?.value ?? '' });
    case 'marca-subir': {
      const f = await elegirArchivo();
      if (!f) return;
      return conOcupado('marca-subir', b, async () => { await subirImagen(f, 'marca'); await pintarMarca(el); showToast('Agregado a tu biblioteca de marca'); });
    }
    case 'marca-agregar': {
      const xs = await elegirImagenes({ max: 8, titulo: 'Agregar a la biblioteca de marca' });
      if (!xs?.length) return;
      for (const x of xs) await marcarComoMarca(x.id, true).catch(err => showToast(err.message, 'error'));
      await pintarMarca(el); showToast('Biblioteca de marca actualizada');
      return;
    }
    case 'marca-quitar':
      await marcarComoMarca(Number(b.dataset.id), false).catch(err => showToast(err.message, 'error'));
      return pintarMarca(el);
  }
}
function cambioVista(e, el) {
  if (e.target.matches('[data-mv="f-tipo"]')) { hist.tipo = e.target.value; pintarHistorial(el.querySelector('[data-med-historial]')); }
  if (e.target.matches('[data-mv="f-estado"]')) { hist.estado = e.target.value; pintarHistorial(el.querySelector('[data-med-historial]')); }
}
