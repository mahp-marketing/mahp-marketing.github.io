// Bloque "💡 Inspiración" (pestaña Calendario, v47).
//
// Columna izquierda — 🏆 Lo Mejor de MAHP: ranking diario (caché
// inspiration_items, RPC get_mahp_inspiration) del contenido con mejor
// Score MAHP de las empresas que aceptaron los términos de la comunidad.
// Nunca muestra la empresa ni el texto de la publicación. Cada pieza trae
// su "patrón detectado" (IA) y el botón "✨ Generar versión adaptada".
// Columna derecha — 🔥 Tendencias externas: fase 3 (YouTube Shorts y
// cuentas de Instagram elegidas).
import { sHtml as s, showToast, showConfirm } from '../ui.js';

const GIROS = {
  restaurante: 'Restaurante', cafeteria: 'Cafetería', retail: 'Retail', belleza: 'Belleza', servicios: 'Servicios',
  salud: 'Salud', educacion: 'Educación', inmobiliaria: 'Inmobiliaria', automotriz: 'Automotriz', otro: 'Otro',
};
const FORMATO = { REELS: '🎬 Reel', IMAGE: '🖼️ Imagen', CAROUSEL_ALBUM: '🗂️ Carrusel', VIDEO: '🎥 Video' };
const METRICAS = [['reach', 'Alcance'], ['views', 'Visualizaciones'], ['likes', 'Me gusta'], ['comments', 'Comentarios'], ['shares', 'Compartidos'], ['saved', 'Guardados']];

const est = {
  supabase: null, companyId: null, cont: null, rol: null, industria: null,
  terminos: null, aceptados: false, dias: 30, giro: '', items: [], adaptaciones: {}, pidiendoPatrones: false,
};
const esAdmin = () => ['company_admin', 'super_admin'].includes(est.rol);
const fmt = n => (n == null ? '—' : Number(n).toLocaleString('es-MX', { maximumFractionDigits: 1 }));

export async function renderInspiracion(supabase, companyId, idCont) {
  Object.assign(est, { supabase, companyId: Number(companyId), cont: document.getElementById(idCont) });
  if (!est.cont) return;
  if (!est.cont.dataset.enlazado) {
    est.cont.addEventListener('click', manejarClic);
    est.cont.addEventListener('change', manejarCambio);
    est.cont.dataset.enlazado = '1';
  }
  await cargar();
}

async function cargar() {
  const sb = est.supabase;
  const [{ data: rol }, { data: empresa }, { data: terminos }, { data: aceptacion }] = await Promise.all([
    sb.rpc('my_role'),
    sb.from('companies').select('industry').eq('id', est.companyId).maybeSingle(),
    sb.from('platform_terms').select('id, version, title, body, published_at').order('published_at', { ascending: false }).limit(1).maybeSingle(),
    sb.from('company_terms_acceptance').select('terms_id, accepted_at').eq('company_id', est.companyId),
  ]);
  est.rol = rol;
  est.industria = empresa?.industry ?? null;
  est.terminos = terminos ?? null;
  est.aceptados = Boolean(terminos && (aceptacion ?? []).some(a => a.terms_id === terminos.id));
  await cargarItems();
}

async function cargarItems() {
  const { data, error } = await est.supabase.rpc('get_mahp_inspiration', { p_days: est.dias, p_industry: est.giro || null, p_limit: 10 });
  if (error) { est.cont.innerHTML = `<p class="mi-vacio">No se pudo cargar la inspiración: ${s(error.message)}</p>`; return; }
  est.items = data ?? [];
  pintar();
  // Patrones que faltan: una sola petición por carga (la IA analiza el lote).
  if (est.items.some(i => !i.pattern) && !est.pidiendoPatrones) {
    est.pidiendoPatrones = true;
    const { data: r } = await est.supabase.functions.invoke('inspiracion', { body: { action: 'patrones', days: est.dias, industry: est.giro || null, company_id: est.companyId } });
    est.pidiendoPatrones = false;
    if (r?.nuevos) {
      const { data: otra } = await est.supabase.rpc('get_mahp_inspiration', { p_days: est.dias, p_industry: est.giro || null, p_limit: 10 });
      est.items = otra ?? est.items;
      pintar();
    }
  }
}

function avisos() {
  const partes = [];
  if (!est.industria) {
    partes.push(esAdmin()
      ? `<div class="mi-aviso" style="margin:0 0 8px;">Elige el <strong>giro de tu empresa</strong> para que la inspiración y las versiones adaptadas te correspondan:
          <select data-accion-cambio="giro-empresa" style="margin:6px 0 0; width:auto;"><option value="">Elegir…</option>${Object.entries(GIROS).map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select></div>`
      : '<p class="mi-aviso" style="margin:0 0 8px;">El administrador aún no eligió el giro de la empresa.</p>');
  }
  if (!est.terminos) {
    partes.push('<p class="mi-tile-nota" style="margin:0 0 8px;">La comunidad de inspiración se activa cuando MAHP publique sus términos. Mientras tanto, ningún contenido se comparte.</p>');
  } else if (!est.aceptados) {
    partes.push(esAdmin()
      ? `<div class="mi-aviso" style="margin:0 0 8px;">Tu empresa aún no participa en la comunidad MAHP: su contenido no se comparte. Para participar, lee y acepta los términos.
          <button class="mi-actualizar" data-accion="ver-terminos" style="margin-left:6px;">Leer términos</button></div>`
      : '<p class="mi-tile-nota" style="margin:0 0 8px;">Tu empresa aún no participa en la comunidad: el administrador debe aceptar los términos.</p>');
  } else {
    // Punto 9 de los términos: salir en cualquier momento (v48).
    partes.push(`<p class="mi-tile-nota" style="margin:0 0 8px;">✅ Tu empresa participa en la comunidad MAHP (términos versión ${s(est.terminos.version)}).
      <button class="cm-link" style="color:var(--indigo,#4f46e5);" data-accion="ver-terminos">Ver términos</button>
      ${esAdmin() ? '<button class="cm-link" data-accion="salir">Dejar de participar</button>' : ''}</p>`);
  }
  return partes.join('');
}

function pintar() {
  est.cont.innerHTML = `
    ${avisos()}
    <div class="insp-cols">
      <section class="insp-col">
        <div class="insp-col-cab">
          <h3>🏆 Lo Mejor de MAHP</h3>
          <div class="mi-filtros" style="margin:0;">
            <div class="mi-seg-ctrl" role="group" aria-label="Periodo">${[7, 30, 90].map(d => `<button data-accion="dias" data-dias="${d}" aria-pressed="${est.dias === d}">${d} días</button>`).join('')}</div>
            <select data-accion-cambio="giro" style="margin:0; width:auto;" aria-label="Giro">
              <option value="">Todos los giros</option>${Object.entries(GIROS).map(([k, t]) => `<option value="${k}" ${est.giro === k ? 'selected' : ''}>${t}</option>`).join('')}
            </select>
          </div>
        </div>
        ${est.items.length ? `<div class="insp-lista">${est.items.map(tarjeta).join('')}</div>`
          : `<p class="mi-rango">${est.terminos ? 'Aún no hay contenido compartido para este periodo y giro.' : 'Sin contenido compartido todavía.'}</p>`}
        <p class="mi-tile-nota">Ranking diario con el <strong>Score MAHP</strong> (0–100): visualizaciones, me gusta, comentarios, compartidos y guardados, comparado con piezas del mismo formato. Solo de empresas que aceptaron compartir; nunca se muestra quién lo publicó ni su texto.</p>
      </section>
      <section class="insp-col">
        <div class="insp-col-cab"><h3>🔥 Tendencias externas</h3></div>
        <div class="insp-proximo">
          <p><strong>Próximamente.</strong> Aquí verás lo que funciona fuera de MAHP para tu giro:</p>
          <ul class="cm-ul"><li>YouTube Shorts con más visualizaciones de tu tema.</li><li>Las publicaciones con más interacción de las cuentas de Instagram que elijas como referencia.</li></ul>
          <p class="mi-tile-nota">TikTok y Google Trends no ofrecen un acceso oficial a sus tendencias, por eso no se incluyen.</p>
        </div>
      </section>
    </div>`;
  est.cont.querySelectorAll('[data-src]').forEach(div => {
    const url = div.dataset.src;
    if (!/^https:\/\//.test(url) || div.querySelector('img')) return;
    const img = document.createElement('img');
    img.alt = ''; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer';
    img.onerror = () => img.remove();
    img.src = url;
    div.prepend(img);
  });
}

function tarjeta(it) {
  const m = it.metrics ?? {};
  const color = it.score >= 80 ? '#0f7a3d' : it.score >= 50 ? '#b45309' : '#c2410c';
  const ad = est.adaptaciones[it.item_id];
  return `<article class="insp-card">
    <div class="mi-post-img insp-img" data-src="${s(it.thumbnail_url ?? '')}"><span class="insp-score" style="background:${color};">${it.score}</span></div>
    <div class="insp-cuerpo">
      <div class="cm-badges">
        <span class="badge badge-slate">${FORMATO[it.media_type] ?? '📝 Publicación'}</span>
        <span class="badge badge-slate">${it.channel === 'instagram' ? '📸 Instagram' : '📘 Facebook'}</span>
        ${it.industry ? `<span class="badge badge-amber">${s(GIROS[it.industry] ?? it.industry)}</span>` : ''}
        ${it.es_mia ? '<span class="badge badge-green">Tuya</span>' : ''}
      </div>
      <div class="mi-tile-nota">${it.published_at ? s(new Date(it.published_at).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' })) : ''}</div>
      <div class="cm-mets">${METRICAS.map(([k, t]) => `<div class="cm-met"><span>${t}</span><strong ${m[k] == null ? 'title="No disponible"' : ''}>${fmt(m[k])}</strong></div>`).join('')}
        <div class="cm-met"><span>Engagement</span><strong>${it.engagement_rate == null ? '—' : `${fmt(it.engagement_rate)}%`}</strong></div></div>
      <div class="insp-patron">${it.pattern ? `🔎 <strong>Patrón detectado:</strong> ${s(it.pattern)}` : '<span class="mi-tile-nota">🔎 Detectando patrón…</span>'}</div>
      <button class="btn-auto insp-btn" data-accion="adaptar" data-id="${it.item_id}">✨ Generar versión adaptada</button>
      ${ad ? vistaAdaptacion(ad) : ''}
    </div>
  </article>`;
}

function vistaAdaptacion(a) {
  const campo = (t, v) => `<div class="insp-campo"><div class="mi-tile-titulo">${t}</div><div style="white-space:pre-wrap;">${s(v)}</div></div>`;
  return `<div class="insp-adaptacion">
    <div class="mi-tile-titulo" style="margin-bottom:4px;">✨ Para tu negocio · ${s(a.formato)}</div>
    ${campo('Idea', a.idea)}${campo('Gancho', a.gancho)}${campo('Guion', a.guion)}${campo('Copy', a.copy)}${campo('CTA', a.cta)}
    ${a.hashtags?.length ? campo('Hashtags', a.hashtags.map(h => `#${h}`).join(' ')) : ''}
    <button class="mi-actualizar" data-accion="copiar" data-texto="${s(`${a.copy}\n\n${(a.hashtags ?? []).map(h => `#${h}`).join(' ')}`)}">📋 Copiar copy y hashtags</button>
    <p class="mi-tile-nota" style="margin-top:4px;">Lo que esté entre [corchetes] complétalo tú: la IA no inventa precios ni horarios que no estén en "Información para la IA".</p>
  </div>`;
}

// ── Términos ─────────────────────────────────────────────────────
function abrirTerminos() {
  const t = est.terminos;
  if (!t) return;
  const ov = document.createElement('div');
  ov.className = 'modal-overlay-bg';
  ov.innerHTML = `<div class="cm-modal" role="dialog" aria-modal="true" aria-label="Términos de la comunidad">
    <button class="mi-actualizar cm-cerrar" data-cerrar aria-label="Cerrar">✕</button>
    <h3 style="margin:0 0 4px;">${s(t.title)}</h3>
    <div class="mi-tile-nota">Versión ${s(t.version)} · publicada el ${s(new Date(t.published_at).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' }))}</div>
    <div class="insp-terminos">${s(t.body)}</div>
    <div style="display:flex; gap:8px; justify-content:flex-end; margin-top:10px;">
      <button class="mi-actualizar" data-cerrar>${est.aceptados || !esAdmin() ? 'Cerrar' : 'Ahora no'}</button>
      ${est.aceptados || !esAdmin() ? '' : '<button class="btn-auto" style="width:auto; margin:0;" data-aceptar>Acepto los términos</button>'}
    </div></div>`;
  document.body.appendChild(ov);
  ov.addEventListener('click', async e => {
    if (e.target === ov || e.target.closest('[data-cerrar]')) { ov.remove(); return; }
    const b = e.target.closest('[data-aceptar]');
    if (!b) return;
    b.disabled = true;
    const { error } = await est.supabase.rpc('accept_platform_terms', { p_terms_id: t.id });
    if (error) { showToast(error.message, 'error'); b.disabled = false; return; }
    ov.remove();
    showToast('Términos aceptados: tu contenido participará desde el próximo ranking diario');
    await cargar();
  });
}

// ── Eventos ──────────────────────────────────────────────────────
async function manejarCambio(e) {
  const t = e.target;
  if (t.dataset.accionCambio === 'giro') { est.giro = t.value; await cargarItems(); }
  else if (t.dataset.accionCambio === 'giro-empresa' && t.value) {
    const { error } = await est.supabase.rpc('set_company_industry', { p_company_id: est.companyId, p_industry: t.value });
    if (error) { showToast(error.message, 'error'); return; }
    est.industria = t.value;
    showToast('Giro guardado');
    pintar();
  }
}

async function manejarClic(e) {
  const b = e.target.closest('button[data-accion]');
  if (!b) return;
  const { accion } = b.dataset;
  if (accion === 'dias') { est.dias = Number(b.dataset.dias); await cargarItems(); return; }
  if (accion === 'ver-terminos') { abrirTerminos(); return; }
  if (accion === 'salir') {
    if (!(await showConfirm('¿Dejar de participar en la comunidad MAHP? El contenido de tu empresa deja de mostrarse a las demás de inmediato. Puedes volver a participar aceptando los términos.'))) return;
    const { error } = await est.supabase.rpc('leave_platform_terms');
    if (error) { showToast(error.message, 'error'); return; }
    showToast('Tu empresa dejó de participar en la comunidad');
    await cargar();
    return;
  }
  if (accion === 'copiar') {
    try { await navigator.clipboard.writeText(b.dataset.texto); showToast('Copiado'); } catch { showToast('No se pudo copiar', 'error'); }
    return;
  }
  if (accion === 'adaptar') {
    b.disabled = true;
    b.textContent = '⏳ Adaptando a tu negocio…';
    const { data, error } = await est.supabase.functions.invoke('inspiracion', { body: { action: 'adaptar', item_id: Number(b.dataset.id), company_id: est.companyId } });
    if (error) {
      let msg = error.message;
      try { const r = await error.context?.json?.(); if (r?.error) msg = r.error; } catch { /* sin cuerpo */ }
      showToast(msg, 'error');
      b.disabled = false;
      b.textContent = '✨ Generar versión adaptada';
      return;
    }
    est.adaptaciones[b.dataset.id] = data.adaptacion;
    pintar();
  }
}
