// Escritorio "Contenido maestro" (v40) — Content Intelligence Hub.
//
// Se abre desde el botón de "Contenido de Instagram" (Redes sociales) y
// reemplaza el panel hasta que se pulsa "← Volver". Secciones:
//   Historias / Publicaciones / Reels destacados — índice de
//   rendimiento por formato (js/shared/indiceContenido.js).
//   Biblioteca — contenido guardado por la empresa, con categoría,
//   etiquetas, notas, campaña, estado, historial y análisis de IA.
//   Índice — fórmula documentada; los pesos los cambia solo el admin.
// Permisos reales en RLS (v40) y en la Edge Function contenido-maestro;
// aquí solo se ocultan botones.
import { sHtml as s, showToast, showConfirm } from '../ui.js';
import { AJUSTES_POR_DEFECTO, calcularIndices, grupoDe, NOMBRES_METRICA, normalizarAjustes, valor } from './indiceContenido.js';
import { crearContexto, fraseObservada, queProbar, resultadoDestacado } from './contextoMetricas.js';
import { ayuda } from './ayuda.js';

const SECCIONES = {
  historia: '📲 Historias destacadas',
  publicacion: '🖼️ Publicaciones destacadas',
  reel: '🎬 Reels destacados',
  biblioteca: '⭐ Biblioteca',
  indice: '⚙️ Índice',
};
const METRICAS_GRUPO = {
  historia: ['views', 'reach', 'shares', 'replies', 'interacciones'],
  reel: ['views', 'reach', 'likes', 'comments', 'shares', 'saved', 'tiempo'],
  publicacion: ['reach', 'views', 'likes', 'comments', 'shares', 'saved'],
};
const ORDENES = {
  historia: ['indice', 'views', 'reach', 'shares', 'interacciones', 'replies'],
  reel: ['indice', 'views', 'reach', 'shares', 'interacciones', 'saved', 'likes', 'comments', 'tasa'],
  publicacion: ['indice', 'reach', 'views', 'shares', 'interacciones', 'saved', 'likes', 'comments', 'tasa'],
};
const ESTADOS = { guardado: 'Guardado', para_replicar: 'Para replicar', replicado: 'Replicado', archivado: 'Archivado' };
const TIPO = { historia: 'Historia', reel: 'Reel', publicacion: 'Publicación' };

const est = {
  supabase: null, companyId: null, cont: null, onVolver: null, rol: null,
  seccion: 'historia', orden: 'indice', soloDestacados: false, dias: 90, contexto: null,
  ajustes: AJUSTES_POR_DEFECTO, piezas: [], indices: new Map(), biblioteca: [], categorias: [],
  filtro: { texto: '', categoria: '', tipo: '', estado: '', campania: '' }, abiertos: new Set(), historial: {},
  notas: new Map(), uid: null, detalle: null,
};

const puedeEditar = () => ['company_admin', 'director', 'super_admin'].includes(est.rol);
const esAdmin = () => ['company_admin', 'director', 'super_admin'].includes(est.rol);   // v71: el director también ajusta
const fmt = n => (n == null ? '—' : Number(n).toLocaleString('es-MX', { maximumFractionDigits: 1 }));
const fecha = f => (f ? new Date(f).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const nombreMetrica = m => (m === 'tiempo' ? 'Tiempo promedio' : m === 'indice' ? 'Mejor rendimiento relativo' : NOMBRES_METRICA[m] ?? m);

export async function renderContenidoMaestro(supabase, companyId, cont, onVolver) {
  Object.assign(est, { supabase, companyId, cont, onVolver });
  cont.innerHTML = '<div class="skeleton skeleton-line mid"></div>';
  if (!cont.dataset.cmEnlazado) {
    cont.addEventListener('click', manejarClic);
    cont.addEventListener('change', manejarCambio);
    // Al escribir solo se repinta la lista, para no perder el foco del buscador.
    cont.addEventListener('input', e => { if (e.target.id === 'cm-buscar') { est.filtro.texto = e.target.value; pintarItems(); } });
    cont.dataset.cmEnlazado = '1';
  }
  await cargar();
}

async function cargar() {
  const sb = est.supabase;
  const desde = new Date(Date.now() - 90 * 86400000).toISOString();
  const [{ data: rol }, { data: piezas, error }, { data: ajustes }, { data: { user } }] = await Promise.all([
    sb.rpc('my_role'),
    sb.from('meta_content_insights')
      .select('channel, media_id, media_type, caption, permalink, thumbnail_url, published_at, metrics, archived_path, updated_at, original_status, metrics_updated_at, metrics_final')
      .eq('company_id', est.companyId).gte('published_at', desde).order('published_at', { ascending: false }).limit(1500),
    sb.from('content_hub_settings').select('weights, threshold, min_age_hours').eq('company_id', est.companyId).maybeSingle(),
    sb.auth.getUser(),
  ]);
  if (error) { est.cont.innerHTML = `<p class="mi-vacio">No se pudo cargar el contenido: ${s(error.message)}</p>`; return; }
  est.rol = rol;
  est.uid = user?.id ?? null;
  est.ajustes = normalizarAjustes(ajustes);
  est.piezas = piezas ?? [];
  await firmar(est.piezas.filter(p => p.archived_path), 'historias', 'archived_path', 'thumbnail_url');
  est.indices = calcularIndices(est.piezas, est.ajustes);
  est.contexto = crearContexto(est.piezas);
  await cargarBiblioteca();
  pintar();
}

async function cargarBiblioteca() {
  const sb = est.supabase;
  let { data: cats } = await sb.from('content_library_categories').select('id, name, position').eq('company_id', est.companyId).order('position');
  if (!cats?.length && puedeEditar()) {
    await sb.rpc('content_library_seed', { p_company_id: est.companyId });
    ({ data: cats } = await sb.from('content_library_categories').select('id, name, position').eq('company_id', est.companyId).order('position'));
  }
  est.categorias = cats ?? [];
  const { data: lib } = await sb.from('content_library')
    .select('id, channel, media_id, media_type, caption, permalink, published_at, image_path, image_ref, metrics_at_save, score_at_save, category_id, tags, campaign, status, ai_analysis, ai_analysis_at, saved_at, original_status')
    .eq('company_id', est.companyId).order('saved_at', { ascending: false }).limit(500);
  est.biblioteca = lib ?? [];
  await firmar(est.biblioteca.filter(b => b.image_path), 'contenido', 'image_path', 'imagen');
  // Notas con autor y fecha (v41).
  const { data: notas } = await sb.from('content_library_notes')
    .select('id, library_id, author_id, body, created_at, author:profiles!author_id(full_name)')
    .eq('company_id', est.companyId).order('created_at').limit(2000);
  est.notas = new Map();
  for (const n of notas ?? []) (est.notas.get(n.library_id) ?? est.notas.set(n.library_id, []).get(n.library_id)).push(n);
}

const enBiblioteca = (channel, mediaId) => est.biblioteca.find(b => b.channel === channel && b.media_id === mediaId);

// URLs firmadas (1 h) de imágenes guardadas en buckets privados.
async function firmar(filas, bucket, campoRuta, campoUrl) {
  for (let i = 0; i < filas.length; i += 100) {
    const lote = filas.slice(i, i + 100);
    const { data } = await est.supabase.storage.from(bucket).createSignedUrls(lote.map(f => f[campoRuta]), 3600);
    (data ?? []).forEach((u, j) => { if (u?.signedUrl) lote[j][campoUrl] = u.signedUrl; });
  }
}

// ── Pintado ──────────────────────────────────────────────────────
function pintar() {
  const secciones = Object.entries(SECCIONES);
  est.cont.innerHTML = `
    <div class="cm-cabecera">
      <button class="mi-actualizar" data-accion="volver">← Volver a Redes sociales</button>
      <div>
        <h2 class="cm-titulo">Contenido maestro</h2>
        <p class="mi-rango" style="margin:0;">Tu contenido de mejor rendimiento, comparado con piezas del mismo formato de los últimos 90 días.</p>
      </div>
    </div>
    <div class="mi-seg-ctrl cm-secciones" role="tablist" aria-label="Secciones">
      ${secciones.map(([k, t]) => `<button data-seccion="${k}" aria-pressed="${est.seccion === k}">${t}${k === 'biblioteca' ? ` (${est.biblioteca.length})` : ''}</button>`).join('')}
    </div>
    <div id="cm-cuerpo"></div>`;
  pintarLista();
}

function pintarLista() {
  const cuerpo = est.cont.querySelector('#cm-cuerpo');
  if (!cuerpo) return;
  if (est.seccion === 'biblioteca') { cuerpo.innerHTML = vistaBiblioteca(); cargarMiniaturas(cuerpo); return; }
  if (est.seccion === 'indice') { cuerpo.innerHTML = vistaIndice(); return; }
  cuerpo.innerHTML = vistaDestacados(est.seccion);
  cargarMiniaturas(cuerpo);
}

function vistaDestacados(grupo) {
  const ordenes = ORDENES[grupo];
  if (!ordenes.includes(est.orden)) est.orden = 'indice';
  const guardados = new Set(est.biblioteca.map(b => `${b.channel}|${b.media_id}`));
  const lista = est.piezas.filter(p => grupoDe(p) === grupo && Date.now() - Date.parse(p.published_at) <= est.dias * 86400000)
    .filter(p => !est.soloDestacados || est.indices.get(p.media_id)?.destacado)
    .sort((a, b) => clave(b) - clave(a));
  const n = lista.length;
  return `
    <div class="mi-filtros" style="margin-top:10px;">
      <label class="cm-control">Ordenar por
        <select id="cm-orden">${ordenes.map(o => `<option value="${o}" ${est.orden === o ? 'selected' : ''}>${nombreMetrica(o)}</option>`).join('')}</select>
      </label>
      <label class="cm-control">Publicado
        <select id="cm-dias">${[7, 30, 90].map(d => `<option value="${d}" ${est.dias === d ? 'selected' : ''}>últimos ${d} días</option>`).join('')}</select>
      </label>
      <label class="cm-control"><input type="checkbox" id="cm-destacados" ${est.soloDestacados ? 'checked' : ''}> Solo destacados (índice ≥ ${est.ajustes.threshold})</label>
    </div>
    ${lecturaRapida(lista)}
    ${n ? `<div class="cm-grid">${lista.map(p => tarjeta(p, grupo, guardados.has(`${p.channel}|${p.media_id}`))).join('')}</div>`
      : `<p class="mi-rango">${est.soloDestacados ? 'Ninguna pieza supera el umbral todavía.' : `Aún no hay contenido de este tipo en los últimos ${est.dias} días.`}${grupo === 'historia' ? ' Las historias se archivan desde el 29 nov 2026, cada 2 horas.' : ''}</p>`}`;
}

/** Lo observado contra el promedio del negocio y, aparte, una idea para probar. */
function contextoHtml(p) {
  const r = est.contexto && resultadoDestacado(est.contexto, p);
  if (!r) return '<p class="ctx-obs ctx-nd">Aún sin promedio para comparar: se necesitan 5 piezas del mismo formato con cifras estables.</p>';
  return `<div class="ctx"><p class="ctx-obs ctx-${r.nivel}"><span class="origen">Observado</span> <strong>${s(fraseObservada(r))}</strong></p>
    <p class="ctx-sug"><span class="origen origen-sug">Para probar</span> ${s(queProbar(r))}</p></div>`;
}

function lecturaRapida(lista) {
  const xs = lista.map(p => ({ p, r: resultadoDestacado(est.contexto, p), i: est.indices.get(p.media_id)?.indice ?? -1 })).filter(x => x.r && x.i >= 0);
  if (!xs.length) return '';
  const { p, i } = xs.reduce((a, b) => (b.i > a.i ? b : a));
  return `<section class="ctx-top" aria-label="Resultado más relevante">
    <div class="mi-post-img ctx-top-img" data-src="${s(p.thumbnail_url ?? '')}"></div>
    <div><h3>Resultado más relevante ${ayuda('Resultado más relevante', 'La pieza con mayor índice de rendimiento de esta lista. El promedio es el de tus otras piezas de la misma red y formato de los últimos 90 días (mínimo 5), sin contar las recién publicadas. «Para probar» es una regla de MAHP, no un texto de la IA ni un resultado garantizado.')}</h3>
      <p class="mi-tile-nota">Índice ${i} · ${s(fecha(p.published_at))}${p.caption ? ` · ${s(p.caption.slice(0, 80))}` : ''}</p>
      ${contextoHtml(p)}
      <button class="mi-actualizar" data-accion="detalle" data-canal="${s(p.channel)}" data-media="${s(p.media_id)}">🔍 Ver detalles</button></div>
  </section>`;
}

function clave(p) {
  if (est.orden === 'indice') return est.indices.get(p.media_id)?.indice ?? -1;
  const v = est.orden === 'tiempo' ? valor(p, 'ig_reels_avg_watch_time') : valor(p, est.orden);
  return v ?? -1;
}

function celdaMetrica(p, m) {
  if (m === 'tiempo') {
    const ms = valor(p, 'ig_reels_avg_watch_time');
    return `<div class="cm-met"><span>Tiempo promedio</span><strong ${ms == null ? 'title="No disponible"' : ''}>${ms == null ? '—' : `${fmt(ms / 1000)} s`}</strong></div>`;
  }
  const v = valor(p, m);
  return `<div class="cm-met"><span>${nombreMetrica(m)}</span><strong ${v == null ? 'title="Meta no dio este dato"' : ''}>${fmt(v)}${m === 'tasa' && v != null ? '%' : ''}</strong></div>`;
}

function disponibilidad(p) {
  if (p.original_status === 'eliminado') return '<span class="badge badge-red" title="Meta ya no la encuentra: se borró o no es accesible">Original eliminado</span>';
  if (grupoDe(p) !== 'historia') return '<span class="badge badge-green">Publicada</span>';
  const viva = Date.now() - Date.parse(p.published_at) < 86400000;
  if (viva) return '<span class="badge badge-green">Publicada ahora</span>';
  return p.archived_path ? '<span class="badge badge-slate">Expirada · copia guardada</span>' : '<span class="badge badge-amber">Expirada · sin copia</span>';
}

function etiquetaIndice(pt) {
  if (!pt || pt.indice == null) return '<span class="badge badge-slate" title="Faltan piezas del mismo formato para comparar">Sin comparación</span>';
  const extra = !pt.maduro ? ' · en maduración' : pt.tamanoGrupo < 5 ? ' · pocos datos' : '';
  return `<span class="badge ${pt.destacado ? 'badge-green' : 'badge-slate'}" title="Comparado con ${pt.tamanoGrupo} piezas del mismo formato">${pt.destacado ? '🏆 ' : ''}Índice ${pt.indice}${extra}</span>`;
}

function enlaceOriginal(p) {
  if (p.original_status === 'eliminado') return null;
  if (grupoDe(p) === 'historia') return p.archived_path ? p.thumbnail_url : null;   // el enlace de Meta muere a las 24 h
  return p.permalink;
}

// Acciones de cada pieza (§10): ver detalles, guardar, analizar, nota, original.
function acciones(p, guardado) {
  const clave = `data-canal="${s(p.channel)}" data-media="${s(p.media_id)}"`;
  const original = enlaceOriginal(p);
  const editable = puedeEditar();
  return `<div class="cm-acciones">
    <button class="mi-actualizar" data-accion="detalle" ${clave}>🔍 Ver detalles</button>
    ${guardado ? '<span class="mi-tile-nota" style="align-self:center;">⭐ En la biblioteca</span>'
      : editable ? `<button class="mi-actualizar" data-accion="guardar" ${clave}>⭐ Guardar</button>` : ''}
    ${editable ? `<button class="mi-actualizar" data-accion="analizar-pieza" ${clave}>✨ Analizar</button>` : ''}
    ${editable ? `<button class="mi-actualizar" data-accion="nota-pieza" ${clave}>📝 Nota</button>` : ''}
    ${original ? `<a class="mi-actualizar" href="${s(original)}" target="_blank" rel="noopener noreferrer">${grupoDe(p) === 'historia' ? 'Ver copia ↗' : 'Ver original ↗'}</a>` : ''}
  </div>`;
}

function tarjeta(p, grupo, guardado) {
  const pt = est.indices.get(p.media_id);
  const sinSync = !Object.keys(p.metrics ?? {}).length;
  return `
    <div class="cm-card">
      <button type="button" class="mi-post-img cm-img cm-img-btn" data-accion="detalle" data-canal="${s(p.channel)}" data-media="${s(p.media_id)}" data-src="${s(p.thumbnail_url ?? '')}" aria-label="Ver detalles">
        <span class="mi-post-canal">${p.channel === 'instagram' ? '📸' : '📘'}</span>
      </button>
      <div class="cm-card-cuerpo">
        <div class="cm-badges">${etiquetaIndice(pt)} ${disponibilidad(p)}</div>
        <div class="mi-tile-nota">${TIPO[grupo]} · ${s(fecha(p.published_at))}</div>
        ${p.caption ? `<div class="mi-post-texto">${s(p.caption.slice(0, 140))}</div>` : ''}
        ${sinSync ? '<p class="mi-tile-nota">Cifras todavía no sincronizadas.</p>'
          : `<div class="cm-mets">${METRICAS_GRUPO[grupo].map(m => celdaMetrica(p, m)).join('')}${grupo !== 'historia' ? celdaMetrica(p, 'tasa') : ''}</div>${contextoHtml(p)}`}
        ${grupo === 'historia' && p.metrics_final ? '<div class="mi-tile-nota">✔ Cifras finales de Meta</div>' : ''}
        ${acciones(p, guardado)}
      </div>
    </div>`;
}

// ── Biblioteca ───────────────────────────────────────────────────
function itemsFiltrados() {
  const f = est.filtro;
  const texto = f.texto.trim().toLowerCase();
  const lista = est.biblioteca.filter(b =>
    (!f.categoria || String(b.category_id) === f.categoria) &&
    (!f.tipo || grupoDe(b) === f.tipo) &&
    (!f.estado || b.status === f.estado) &&
    (!f.campania || b.campaign === f.campania) &&
    (!texto || [b.caption, b.campaign, ...(b.tags ?? []), ...(est.notas.get(b.id) ?? []).map(n => n.body)]
      .some(x => (x ?? '').toLowerCase().includes(texto))));
  return lista.length ? `<div style="display:grid; gap:10px;">${lista.map(itemBiblioteca).join('')}</div>`
    : `<p class="mi-rango">${est.biblioteca.length ? 'Nada coincide con los filtros.' : 'Todavía no hay contenido guardado. En Historias, Publicaciones o Reels destacados pulsa ⭐ Guardar en biblioteca.'}</p>`;
}

function pintarItems() {
  const div = est.cont.querySelector('#cm-lib-lista');
  if (!div) return;
  div.innerHTML = itemsFiltrados();
  cargarMiniaturas(div);
}

const attr = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function vistaBiblioteca() {
  const f = est.filtro;
  const campanias = [...new Set(est.biblioteca.map(b => b.campaign).filter(Boolean))].sort();
  return `
    <div class="mi-filtros" style="margin-top:10px;">
      <input type="search" id="cm-buscar" placeholder="Buscar en texto, notas, etiquetas…" value="${s(f.texto)}" style="margin:0; width:auto; min-width:220px;">
      <select data-filtro="categoria" style="margin:0; width:auto;"><option value="">Todas las categorías</option>${est.categorias.map(c => `<option value="${c.id}" ${f.categoria === String(c.id) ? 'selected' : ''}>${s(c.name)}</option>`).join('')}</select>
      <select data-filtro="tipo" style="margin:0; width:auto;"><option value="">Todos los formatos</option>${Object.entries(TIPO).map(([k, t]) => `<option value="${k}" ${f.tipo === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <select data-filtro="estado" style="margin:0; width:auto;"><option value="">Todos los estados</option>${Object.entries(ESTADOS).map(([k, t]) => `<option value="${k}" ${f.estado === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
      ${campanias.length ? `<select data-filtro="campania" aria-label="Campaña" style="margin:0; width:auto;"><option value="">Todas las campañas</option>${campanias.map(c => `<option value="${attr(c)}" ${f.campania === c ? 'selected' : ''}>${attr(c)}</option>`).join('')}</select>` : ''}
    </div>
    <div id="cm-lib-lista">${itemsFiltrados()}</div>
    ${puedeEditar() ? adminCategorias() : ''}`;
}

function itemBiblioteca(b) {
  const g = grupoDe(b);
  const actual = est.piezas.find(p => p.channel === b.channel && p.media_id === b.media_id);
  const guardadaComo = { ...b, metrics: b.metrics_at_save };
  const abierto = est.abiertos.has(b.id);
  const cat = est.categorias.find(c => c.id === b.category_id);
  const editable = puedeEditar();
  return `
    <div class="cm-lib">
      <div class="mi-post-img cm-img cm-lib-img" data-src="${s(b.imagen ?? '')}"></div>
      <div style="min-width:0;">
        <div class="cm-badges">
          <span class="badge badge-slate">${TIPO[g]}</span>
          ${cat ? `<span class="badge badge-amber">${s(cat.name)}</span>` : ''}
          <span class="badge ${b.status === 'para_replicar' ? 'badge-green' : 'badge-slate'}">${ESTADOS[b.status] ?? s(b.status)}</span>
          ${b.score_at_save != null ? `<span class="badge badge-slate">Índice al guardar: ${b.score_at_save}</span>` : ''}
          ${(b.tags ?? []).map(t => `<span class="cm-tag">#${s(t)}</span>`).join('')}
        </div>
        <div class="mi-tile-nota">${b.channel === 'instagram' ? 'Instagram' : 'Facebook'} · publicado ${s(fecha(b.published_at))} · guardado ${s(fecha(b.saved_at))}${b.campaign ? ` · campaña: ${s(b.campaign)}` : ''}</div>
        ${b.caption ? `<div class="mi-post-texto" style="max-height:none;">${s(b.caption.slice(0, 300))}</div>` : ''}
        <div class="cm-mets" style="margin-top:6px;">${METRICAS_GRUPO[g].map(m => celdaMetrica(guardadaComo, m)).join('')}</div>
        <div class="mi-tile-nota">Cifras al guardarlo${actual ? ` · hoy: ${fmt(valor(actual, 'views'))} reproducciones, ${fmt(valor(actual, 'reach'))} de alcance` : ''}.</div>
        ${b.original_status === 'eliminado' ? '<p class="mi-tile-nota" style="color:#991B1B;">El original ya no está en Meta (se borró o no es accesible). Se conserva la copia y las cifras guardadas.</p>' : ''}
        ${(est.notas.get(b.id) ?? []).length ? `<p class="cm-notas">📝 ${(est.notas.get(b.id)).length} nota(s) · última: ${s(est.notas.get(b.id).at(-1).body.slice(0, 120))}</p>` : ''}
        <div class="cm-acciones">
          <button class="mi-actualizar" data-accion="detalle" data-canal="${s(b.channel)}" data-media="${s(b.media_id)}">🔍 Ver detalles y notas</button>
          ${b.permalink && g !== 'historia' && b.original_status !== 'eliminado' ? `<a class="mi-actualizar" href="${s(b.permalink)}" target="_blank" rel="noopener noreferrer">Ver original ↗</a>` : ''}
          <button class="mi-actualizar" data-accion="historial" data-id="${b.id}">📈 Historial</button>
          ${editable ? `<button class="mi-actualizar" data-accion="analizar" data-id="${b.id}">✨ ${b.ai_analysis ? 'Volver a analizar' : 'Analizar con IA'}</button>` : ''}
          ${editable ? `<button class="mi-actualizar" data-accion="editar" data-id="${b.id}">${abierto ? 'Cerrar edición' : '✏️ Editar'}</button>` : ''}
        </div>
        <div id="cm-hist-${b.id}">${est.historial[b.id] ?? ''}</div>
        ${abierto && editable ? formularioEdicion(b) : ''}
        ${b.ai_analysis ? vistaAnalisis(b) : ''}
      </div>
    </div>`;
}

function formularioEdicion(b) {
  return `
    <div class="cm-form">
      <label>Categoría<select data-campo="category_id"><option value="">Sin categoría</option>${est.categorias.map(c => `<option value="${c.id}" ${c.id === b.category_id ? 'selected' : ''}>${s(c.name)}</option>`).join('')}</select></label>
      <label>Estado<select data-campo="status">${Object.entries(ESTADOS).map(([k, t]) => `<option value="${k}" ${b.status === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label>Etiquetas (separadas por coma)<input type="text" data-campo="tags" maxlength="300" value="${s((b.tags ?? []).join(', '))}"></label>
      <label>Campaña relacionada<input type="text" data-campo="campaign" maxlength="120" value="${s(b.campaign ?? '')}"></label>
      <div style="grid-column:1/-1; display:flex; gap:8px; flex-wrap:wrap;">
        <button class="btn-auto" style="width:auto; margin:0;" data-accion="guardar-edicion" data-id="${b.id}">Guardar cambios</button>
        <button class="mi-actualizar" data-accion="quitar" data-id="${b.id}">Quitar de la biblioteca</button>
      </div>
    </div>`;
}

function vistaAnalisis(b) {
  const a = b.ai_analysis;
  const lista = (titulo, xs) => xs?.length ? `<div class="mi-tile-titulo" style="margin-top:8px;">${titulo}</div><ul class="cm-ul">${xs.map(x => `<li>${s(x)}</li>`).join('')}</ul>` : '';
  return `
    <div class="cm-analisis">
      <div class="mi-tile-titulo">✨ Análisis de la IA de MAHP <span class="origen origen-ia">Sugerencia de IA</span></div>
      ${a.por_que ? `<p style="margin:4px 0 0;">${s(a.por_que)}</p>` : ''}
      ${lista('Conviene conservar', a.conservar)}
      ${lista('Se podría mejorar', a.mejorar)}
      ${a.ideas?.length ? `<div class="mi-tile-titulo" style="margin-top:8px;">Ideas de nuevas publicaciones</div>
        <div style="display:grid; gap:6px;">${a.ideas.map(i => `<div class="cm-idea"><strong>${s(i.titulo)}</strong> <span class="badge badge-slate">${s(i.formato)}</span><div class="mi-tile-nota">${s(i.descripcion)}</div></div>`).join('')}</div>` : ''}
      ${lista('Cómo replicarlo', a.replicar)}
      ${lista('Cuándo reutilizarlo', a.momentos)}
      <p class="mi-tile-nota" style="margin-top:8px;">Análisis del ${s(fecha(b.ai_analysis_at))}. Son hipótesis a partir del texto y las cifras (la IA no ve la imagen): coincidencias, no causas comprobadas.</p>
    </div>`;
}

function adminCategorias() {
  return `
    <details class="mi-bloque"><summary style="cursor:pointer;" class="mi-tile-nota">Administrar categorías</summary>
      <div style="display:grid; gap:4px; margin-top:6px;">
        ${est.categorias.map(c => `<div class="cm-cat"><span>${s(c.name)}</span><button class="mi-actualizar" data-accion="borrar-cat" data-id="${c.id}" title="Borrar categoría">✕</button></div>`).join('')}
        <div class="mi-filtros"><input type="text" id="cm-nueva-cat" maxlength="60" placeholder="Nueva categoría" style="margin:0; width:auto;">
          <button class="mi-actualizar" data-accion="agregar-cat">Agregar</button></div>
      </div>
    </details>`;
}

// ── Índice ───────────────────────────────────────────────────────
function vistaIndice() {
  const a = est.ajustes, editable = esAdmin();
  const grupoForm = g => `
    <div class="mi-tile">
      <div class="mi-tile-titulo">${TIPO[g]}s</div>
      ${Object.entries(AJUSTES_POR_DEFECTO.weights[g]).map(([m]) => `
        <label class="cm-peso">${nombreMetrica(m)}
          <input type="number" min="0" max="100" step="5" data-peso="${g}.${m}" value="${a.weights[g][m]}" ${editable ? '' : 'disabled'}></label>`).join('')}
    </div>`;
  return `
    <div class="mi-bloque">
      <h3>¿Cómo se calcula el índice de rendimiento?</h3>
      <ol class="cm-ul" style="padding-left:18px;">
        <li>Cada pieza se compara <strong>solo con su mismo formato</strong> y red: historias con historias, reels con reels, publicaciones con publicaciones, de los últimos 90 días.</li>
        <li>Solo entran al grupo las piezas "maduras": historias ya expiradas (24 h) y publicaciones o reels con al menos ${a.min_age_hours} h; las más nuevas se marcan "en maduración".</li>
        <li>Por cada métrica se calcula en qué <strong>percentil</strong> queda la pieza (0 = la más baja, 100 = la más alta). Una métrica que Meta no dio no cuenta como cero: su peso se reparte entre las demás.</li>
        <li>El índice es el promedio de esos percentiles, con los pesos de abajo. La tasa de interacción = interacciones ÷ alcance.</li>
        <li>Es <strong>destacado</strong> si el índice es ≥ ${a.threshold} y hay al menos 5 piezas para comparar.</li>
      </ol>
      <div class="mi-tiles" style="margin-top:8px;">${['historia', 'reel', 'publicacion'].map(grupoForm).join('')}</div>
      <div class="mi-filtros" style="margin-top:8px;">
        <label class="cm-control">Umbral de destacado <input type="number" min="1" max="100" id="cm-umbral" value="${a.threshold}" ${editable ? '' : 'disabled'} style="width:80px; margin:0;"></label>
        <label class="cm-control">Edad mínima (horas) <input type="number" min="0" max="720" id="cm-edad" value="${a.min_age_hours}" ${editable ? '' : 'disabled'} style="width:80px; margin:0;"></label>
        ${editable ? '<button class="btn-auto" style="width:auto; margin:0;" data-accion="guardar-indice">Guardar ajustes</button><button class="mi-actualizar" data-accion="restablecer-indice">Restablecer</button>'
          : '<span class="mi-tile-nota">Solo el administrador de la empresa puede cambiar estos ajustes.</span>'}
      </div>
    </div>`;
}

// ── Eventos ──────────────────────────────────────────────────────
function manejarCambio(e) {
  const t = e.target;
  if (t.id === 'cm-orden') { est.orden = t.value; pintarLista(); }
  else if (t.id === 'cm-dias') { est.dias = Number(t.value); pintarLista(); }
  else if (t.id === 'cm-destacados') { est.soloDestacados = t.checked; pintarLista(); }
  else if (t.dataset.filtro) { est.filtro[t.dataset.filtro] = t.value; pintarLista(); }
}

async function manejarClic(e) {
  const sec = e.target.closest('[data-seccion]');
  if (sec) { est.seccion = sec.dataset.seccion; pintar(); return; }
  const btn = e.target.closest('button[data-accion]');
  if (!btn) return;
  const { accion } = btn.dataset;
  const id = Number(btn.dataset.id);
  if (accion === 'volver') { cerrarDetalle(); est.onVolver?.(); return; }
  if (accion === 'cerrar-detalle') { cerrarDetalle(); return; }
  if (accion === 'detalle') { await abrirDetalle(btn.dataset.canal, btn.dataset.media); return; }
  if (accion === 'nota-pieza') { await abrirDetalle(btn.dataset.canal, btn.dataset.media, true); return; }
  if (accion === 'editar') { est.abiertos.has(id) ? est.abiertos.delete(id) : est.abiertos.add(id); pintarLista(); return; }
  if (accion === 'historial') { await mostrarHistorial(id); return; }
  btn.disabled = true;
  try {
    if (accion === 'guardar') await guardarEnBiblioteca(btn.dataset.canal, btn.dataset.media);
    else if (accion === 'analizar-pieza') await analizarPieza(btn.dataset.canal, btn.dataset.media, btn);
    else if (accion === 'agregar-nota') await agregarNota();
    else if (accion === 'borrar-nota') await borrarNota(id);
    else if (accion === 'analizar') { btn.textContent = '⏳ Analizando…'; await invocar({ action: 'analizar', library_id: id }, 'Análisis listo'); }
    else if (accion === 'guardar-edicion') await guardarEdicion(id, btn.closest('.cm-form'));
    else if (accion === 'quitar') await quitar(id);
    else if (accion === 'agregar-cat') await agregarCategoria();
    else if (accion === 'borrar-cat') await borrarCategoria(id);
    else if (accion === 'guardar-indice') await guardarIndice(false);
    else if (accion === 'restablecer-indice') await guardarIndice(true);
  } finally {
    if (btn.isConnected) btn.disabled = false;
  }
}

async function invocar(body, ok) {
  const { data, error } = await est.supabase.functions.invoke('contenido-maestro', { body: { company_id: est.companyId, ...body } });
  if (error) {
    let msg = error.message;
    try { const b = await error.context?.json?.(); if (b?.error) msg = b.error; } catch { /* sin cuerpo */ }
    showToast(msg, 'error');
    return null;
  }
  showToast(ok);
  await cargarBiblioteca();
  pintar();
  if (est.detalle) pintarDetalle();
  return data;
}

async function guardarEnBiblioteca(channel, mediaId) {
  const pt = est.indices.get(mediaId);
  const p = est.piezas.find(x => x.media_id === mediaId);
  const sugerida = est.categorias.find(c => c.name === { historia: 'Historias exitosas', reel: 'Reels exitosos', publicacion: 'Publicaciones exitosas' }[grupoDe(p)]);
  await invocar({ action: 'guardar', channel, media_id: mediaId, score: pt?.indice ?? null, category_id: sugerida?.id ?? null }, 'Guardado en la biblioteca');
}

async function guardarEdicion(id, form) {
  const v = campo => form.querySelector(`[data-campo="${campo}"]`)?.value ?? '';
  const tags = [...new Set(v('tags').split(',').map(t => t.trim().replace(/^#/, '').slice(0, 40)).filter(Boolean))].slice(0, 15);
  const { error } = await est.supabase.from('content_library').update({
    category_id: v('category_id') ? Number(v('category_id')) : null,
    status: v('status'), tags, campaign: v('campaign').trim() || null,
    updated_at: new Date().toISOString(),
  }).eq('id', id).eq('company_id', est.companyId);
  if (error) { showToast(`No se pudo guardar: ${error.message}`, 'error'); return; }
  est.abiertos.delete(id);
  showToast('Cambios guardados');
  await cargarBiblioteca();
  pintar();
}

async function quitar(id) {
  if (!(await showConfirm('¿Quitar este contenido de la biblioteca? Se pierden su copia de imagen, sus notas y su análisis.'))) return;
  // Por la función: borra también la imagen del almacenamiento (v41).
  await invocar({ action: 'quitar', library_id: id }, 'Quitado de la biblioteca');
}

// ── Detalle de una pieza (§10) ───────────────────────────────────
// Ventana con imagen grande, cifras contra la mediana de su grupo,
// historial, notas y análisis. Analizar o anotar guarda la pieza en la
// biblioteca si aún no está (decisión del PO, 2026-11-30).
function piezaDe(channel, mediaId) {
  const p = est.piezas.find(x => x.channel === channel && x.media_id === mediaId);
  if (p) return p;
  const b = enBiblioteca(channel, mediaId);   // guardada pero de hace más de 90 días
  return b ? { ...b, metrics: b.metrics_at_save, thumbnail_url: b.imagen } : null;
}

async function guardarSiFalta(channel, mediaId) {
  const ya = enBiblioteca(channel, mediaId);
  if (ya) return ya;
  const p = piezaDe(channel, mediaId);
  const sugerida = est.categorias.find(c => c.name === { historia: 'Historias exitosas', reel: 'Reels exitosos', publicacion: 'Publicaciones exitosas' }[grupoDe(p)]);
  const { error } = await est.supabase.functions.invoke('contenido-maestro', {
    body: { company_id: est.companyId, action: 'guardar', channel, media_id: mediaId, score: est.indices.get(mediaId)?.indice ?? null, category_id: sugerida?.id ?? null },
  });
  if (error) {
    let msg = error.message;
    try { const b = await error.context?.json?.(); if (b?.error) msg = b.error; } catch { /* sin cuerpo */ }
    showToast(msg, 'error');
    return null;
  }
  await cargarBiblioteca();
  return enBiblioteca(channel, mediaId);
}

function mediana(xs) {
  if (!xs.length) return null;
  const o = [...xs].sort((a, b) => a - b);
  return o.length % 2 ? o[(o.length - 1) / 2] : (o[o.length / 2 - 1] + o[o.length / 2]) / 2;
}

function barrasComparacion(p) {
  const g = grupoDe(p);
  const pt = est.indices.get(p.media_id);
  const grupo = est.piezas.filter(x => x.channel === p.channel && grupoDe(x) === g && x.media_id !== p.media_id);
  const mets = [...METRICAS_GRUPO[g].filter(m => m !== 'tiempo'), ...(g === 'historia' ? [] : ['tasa'])];
  return `<div class="cm-barras">${mets.map(m => {
    const v = valor(p, m);
    const med = mediana(grupo.map(x => valor(x, m)).filter(x => x != null));
    const pr = pt?.percentiles?.[m];
    return `<div class="cm-barra">
      <div class="cm-barra-cab"><span>${nombreMetrica(m)}</span><strong>${fmt(v)}${m === 'tasa' && v != null ? '%' : ''}</strong></div>
      <div class="cm-barra-pista" role="img" aria-label="${pr == null ? 'sin comparación' : `percentil ${pr}`}"><div class="cm-barra-valor" style="width:${pr ?? 0}%"></div><div class="cm-barra-mediana" title="Mediana del grupo"></div></div>
      <div class="mi-tile-nota">${v == null ? 'Meta no dio este dato' : pr == null ? 'Sin piezas suficientes para comparar' : `Percentil ${pr}`}${med != null ? ` · mediana del grupo ${fmt(med)}${m === 'tasa' ? '%' : ''}` : ''}</div>
    </div>`;
  }).join('')}</div>
  <p class="mi-tile-nota">La línea del centro es la mediana (percentil 50) de ${pt?.tamanoGrupo ?? 0} piezas del mismo formato de los últimos 90 días.</p>`;
}

function graficaHistorial(filas) {
  if (filas.length < 2) return '<p class="mi-tile-nota">El historial se arma con cada actualización; aún hay muy pocas fotos para graficar.</p>';
  const w = 520, h = 140, pad = 26;
  const series = [['views', '#38bdf8', 'Reproducciones'], ['reach', '#8b5cf6', 'Alcance']]
    .map(([m, color, nombre]) => ({ color, nombre, pts: filas.map(f => valor({ metrics: f.metrics }, m)) }))
    .filter(sr => sr.pts.some(v => v != null));
  const max = Math.max(1, ...series.flatMap(sr => sr.pts.filter(v => v != null)));
  const x = i => pad + (i / (filas.length - 1)) * (w - pad * 2);
  const y = v => h - pad - (v / max) * (h - pad * 2);
  const linea = sr => sr.pts.map((v, i) => (v == null ? '' : `${x(i).toFixed(1)},${y(v).toFixed(1)}`)).filter(Boolean).join(' ');
  return `<svg viewBox="0 0 ${w} ${h}" class="cm-grafica" role="img" aria-label="Historial de cifras">
      <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="var(--border)"/>
      ${series.map(sr => `<polyline points="${linea(sr)}" fill="none" stroke="${sr.color}" stroke-width="2"/>`).join('')}
      <text x="${pad}" y="${h - 8}" font-size="10" fill="currentColor">${s(fecha(filas[0].captured_at))}</text>
      <text x="${w - pad}" y="${h - 8}" font-size="10" text-anchor="end" fill="currentColor">${s(fecha(filas.at(-1).captured_at))}</text>
      <text x="${pad}" y="14" font-size="10" fill="currentColor">${fmt(max)}</text>
    </svg>
    <div class="mi-tile-nota">${series.map(sr => `<span style="color:${sr.color};">●</span> ${sr.nombre}`).join(' · ')}</div>`;
}

async function abrirDetalle(channel, mediaId, enfocarNota = false) {
  const p = piezaDe(channel, mediaId);
  if (!p) return;
  const { data } = await est.supabase.from('content_metric_snapshots').select('captured_at, metrics')
    .eq('company_id', est.companyId).eq('channel', channel).eq('media_id', mediaId).order('captured_at').limit(500);
  const porDia = new Map();
  for (const f of data ?? []) porDia.set(f.captured_at.slice(0, 10), f);
  est.detalle = { channel, mediaId, historial: [...porDia.values()] };
  pintarDetalle();
  if (enfocarNota) document.querySelector('#cm-detalle textarea')?.focus();
}

function pintarDetalle() {
  document.getElementById('cm-detalle')?.remove();
  if (!est.detalle) return;
  const { channel, mediaId, historial } = est.detalle;
  const p = piezaDe(channel, mediaId);
  if (!p) return;
  const g = grupoDe(p);
  const b = enBiblioteca(channel, mediaId);
  const notas = b ? est.notas.get(b.id) ?? [] : [];
  const editable = puedeEditar();
  const ov = document.createElement('div');
  ov.id = 'cm-detalle';
  ov.className = 'modal-overlay-bg';
  ov.innerHTML = `
    <div class="cm-modal" role="dialog" aria-modal="true" aria-label="Detalle del contenido">
      <button class="mi-actualizar cm-cerrar" data-accion="cerrar-detalle" aria-label="Cerrar">✕</button>
      <div class="cm-modal-grid">
        <div class="mi-post-img cm-modal-img" data-src="${s(p.thumbnail_url ?? '')}"></div>
        <div style="min-width:0;">
          <div class="cm-badges">${etiquetaIndice(est.indices.get(mediaId))} ${disponibilidad(p)} ${b ? '<span class="badge badge-amber">⭐ En la biblioteca</span>' : ''}</div>
          <div class="mi-tile-nota">${TIPO[g]} · ${channel === 'instagram' ? 'Instagram' : 'Facebook'} · publicado ${s(fecha(p.published_at))}${p.metrics_updated_at ? ` · cifras del ${s(new Date(p.metrics_updated_at).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}` : ''}${p.metrics_final ? ' (finales)' : ''}</div>
          ${p.caption ? `<p class="cm-texto">${s(p.caption)}</p>` : ''}
          ${acciones(p, Boolean(b))}
        </div>
      </div>
      <h3 class="cm-h3">Comparado con su grupo</h3>
      ${Object.keys(p.metrics ?? {}).length ? contextoHtml(p) + barrasComparacion(p) : '<p class="mi-tile-nota">Cifras todavía no sincronizadas.</p>'}
      <h3 class="cm-h3">Historial</h3>
      ${graficaHistorial(historial)}
      <h3 class="cm-h3">Notas</h3>
      ${notas.length ? `<div class="cm-notas-lista">${notas.map(n => `
        <div class="cm-nota"><div class="mi-tile-nota">${s(n.author?.full_name ?? '—')} · ${s(new Date(n.created_at).toLocaleString('es-MX', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }))}
          ${(n.author_id === est.uid || editable) ? `<button class="cm-link" data-accion="borrar-nota" data-id="${n.id}">Borrar</button>` : ''}</div>
          <div style="white-space:pre-wrap;">${s(n.body)}</div></div>`).join('')}</div>` : '<p class="mi-tile-nota">Sin notas todavía.</p>'}
      ${editable ? `<div class="cm-nueva-nota"><textarea id="cm-nota-texto" rows="2" maxlength="2000" placeholder="Escribe una nota u observación${b ? '' : ' (se guardará la pieza en la biblioteca)'}"></textarea>
        <button class="btn-auto" style="width:auto; margin:0;" data-accion="agregar-nota">Agregar nota</button></div>` : ''}
      ${b?.ai_analysis ? vistaAnalisis(b) : ''}
    </div>`;
  document.body.appendChild(ov);
  ov.addEventListener('click', e => { if (e.target === ov) cerrarDetalle(); else manejarClic(e); });
  ov.addEventListener('keydown', e => { if (e.key === 'Escape') cerrarDetalle(); });
  cargarMiniaturas(ov);
  ov.querySelector('.cm-cerrar')?.focus();
}

function cerrarDetalle() {
  est.detalle = null;
  document.getElementById('cm-detalle')?.remove();
}

async function agregarNota() {
  const texto = (document.getElementById('cm-nota-texto')?.value ?? '').trim();
  if (!texto || !est.detalle) return;
  const b = await guardarSiFalta(est.detalle.channel, est.detalle.mediaId);
  if (!b) return;
  const { error } = await est.supabase.from('content_library_notes')
    .insert({ library_id: b.id, company_id: est.companyId, author_id: est.uid, body: texto.slice(0, 2000) });
  if (error) { showToast(`No se pudo guardar la nota: ${error.message}`, 'error'); return; }
  showToast('Nota agregada');
  await cargarBiblioteca();
  pintar();
  pintarDetalle();
}

async function borrarNota(id) {
  if (!(await showConfirm('¿Borrar esta nota?'))) return;
  const { error } = await est.supabase.from('content_library_notes').delete().eq('id', id).eq('company_id', est.companyId);
  if (error) { showToast(error.message, 'error'); return; }
  await cargarBiblioteca();
  pintar();
  pintarDetalle();
}

async function analizarPieza(channel, mediaId, btn) {
  const b = await guardarSiFalta(channel, mediaId);
  if (!b) return;
  if (btn) btn.textContent = '⏳ Analizando…';
  await invocar({ action: 'analizar', library_id: b.id }, 'Análisis listo');
  if (est.detalle) pintarDetalle();
  else { est.seccion = 'biblioteca'; est.abiertos.clear(); pintar(); }
}

async function agregarCategoria() {
  const input = est.cont.querySelector('#cm-nueva-cat');
  const nombre = (input?.value ?? '').trim();
  if (!nombre) return;
  const { error } = await est.supabase.from('content_library_categories')
    .insert({ company_id: est.companyId, name: nombre.slice(0, 60), position: est.categorias.length + 1 });
  if (error) { showToast(error.code === '23505' ? 'Esa categoría ya existe' : error.message, 'error'); return; }
  await cargarBiblioteca();
  pintar();
}

async function borrarCategoria(id) {
  if (!(await showConfirm('¿Borrar esta categoría? El contenido que la tenga queda sin categoría.'))) return;
  const { error } = await est.supabase.from('content_library_categories').delete().eq('id', id).eq('company_id', est.companyId);
  if (error) { showToast(error.message, 'error'); return; }
  await cargarBiblioteca();
  pintar();
}

async function guardarIndice(restablecer) {
  let fila;
  if (restablecer) fila = { weights: {}, threshold: 80, min_age_hours: 48 };
  else {
    const weights = { historia: {}, reel: {}, publicacion: {} };
    est.cont.querySelectorAll('[data-peso]').forEach(i => {
      const [g, m] = i.dataset.peso.split('.');
      weights[g][m] = Math.max(0, Math.min(100, Number(i.value) || 0));
    });
    fila = {
      weights,
      threshold: Math.max(1, Math.min(100, Number(est.cont.querySelector('#cm-umbral')?.value) || 80)),
      min_age_hours: Math.max(0, Math.min(720, Number(est.cont.querySelector('#cm-edad')?.value) || 0)),
    };
  }
  const { data: { user } } = await est.supabase.auth.getUser();
  const { error } = await est.supabase.from('content_hub_settings')
    .upsert({ company_id: est.companyId, ...fila, updated_by: user?.id ?? null, updated_at: new Date().toISOString() }, { onConflict: 'company_id' });
  if (error) { showToast(`No se pudo guardar: ${error.message}`, 'error'); return; }
  est.ajustes = normalizarAjustes(fila);
  est.indices = calcularIndices(est.piezas, est.ajustes);
  showToast(restablecer ? 'Ajustes restablecidos' : 'Ajustes guardados');
  pintarLista();
}

async function mostrarHistorial(id) {
  if (est.historial[id]) { delete est.historial[id]; pintarLista(); return; }
  const b = est.biblioteca.find(x => x.id === id);
  const { data } = await est.supabase.from('content_metric_snapshots').select('captured_at, metrics')
    .eq('company_id', est.companyId).eq('channel', b.channel).eq('media_id', b.media_id).order('captured_at').limit(500);
  // Una fila por día (la última captura del día).
  const porDia = new Map();
  for (const f of data ?? []) porDia.set(f.captured_at.slice(0, 10), f);
  const filas = [...porDia.values()];
  const mets = ['views', 'reach', 'interacciones'];
  est.historial[id] = filas.length
    ? `<table class="cm-hist"><thead><tr><th>Fecha</th>${mets.map(m => `<th>${nombreMetrica(m)}</th>`).join('')}</tr></thead>
        <tbody>${filas.map(f => `<tr><td>${s(fecha(f.captured_at))}</td>${mets.map(m => `<td>${fmt(valor({ metrics: f.metrics }, m))}</td>`).join('')}</tr>`).join('')}</tbody></table>`
    : '<p class="mi-tile-nota">Aún no hay historial: se guarda una foto de las cifras en cada actualización a partir de hoy.</p>';
  pintarLista();
}

// Miniaturas: URL externa asignada como propiedad, nunca interpolada en src.
function cargarMiniaturas(raiz) {
  raiz.querySelectorAll('.mi-post-img[data-src]').forEach(div => {
    const url = div.dataset.src;
    if (!/^https:\/\//.test(url) || div.querySelector('img')) return;
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.onerror = () => img.remove();
    img.src = url;
    div.prepend(img);
  });
}
