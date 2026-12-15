// 🔥 Oportunidades IA (RFC-004 Fase 9–10). Vista "🔥 Oportunidades" de la
// pestaña Contenido IA (movida desde Calendario › Inspiración, PO 2026-12-10).
// Las oportunidades salen de "⏰ Próximas fechas" de Contenido Predictivo.
//
// Lee con RLS (opportunities, opportunity_scores, opportunity_proposals,
// opportunity_recommendations, media_analyses, opportunity_settings) y pide las
// acciones a la Edge Function `oportunidades`. Las cifras (prioridad 0–100,
// ranking, top 3) las calcula el servidor; aquí solo se muestran y explican.
// El score es una PRIORIDAD EXPLICADA, no una probabilidad (decisión 3a del PO).
// Publicar en Meta no es posible hoy (RFC-004 R1): "Publicar" confirma la
// publicación y la liga a su resultado real; "Programar" crea la actividad.
import { sHtml as s, showToast, showConfirm, showPrompt } from '../ui.js';
import { avisoGancho } from './ganchoInstagram.js';
import { cargarVerdes, hashtagsHtml } from './hashtagsVerdes.js';
import { configurarMedia, hidratarPropuestas, htmlImagenIA, htmlVideoReel } from './contenidoMedia.js';

const CATEGORIAS = {
  deportes: '⚽ Deportes', festividades: '🎉 Festividades', temporadas_comerciales: '🛍️ Temporadas comerciales',
  dias_internacionales: '🌐 Días internacionales', tendencias: '📈 Tendencias', eventos_locales: '📍 Eventos locales',
  eventos_nacionales: '🇲🇽 Eventos nacionales', eventos_mundiales: '🌎 Eventos mundiales',
};
const TIPOS = { contenido: 'Contenido', promocion: 'Promoción', campana: 'Campaña', engagement: 'Interacción' };
const ESTADOS = {
  detectada: 'Detectada', puntuada: 'Nueva', generando: '⏳ Generando…', propuestas_listas: '✨ Propuestas listas', guardada: '🔖 Guardada',
  aprobada: '✅ Aprobada', programada: '📅 Programada', publicada: '🚀 Publicada', descartada: 'Descartada', vencida: 'Vencida',
};
const FILTRO_ESTADO = {
  activas: ['detectada', 'puntuada', 'generando', 'propuestas_listas', 'guardada', 'aprobada', 'programada'],
  guardadas: ['guardada'], propuestas: ['propuestas_listas'], aprobadas: ['aprobada', 'programada', 'publicada'], descartadas: ['descartada'], todas: null,
};
const FORMATOS = [['facebook', 'Facebook', 'fa-brands fa-facebook'], ['instagram', 'Instagram', 'fa-brands fa-instagram'], ['story', 'Story', 'fa-solid fa-mobile-screen'], ['reel', 'Reel', 'fa-solid fa-film'], ['imagen_ia', 'Imagen IA', 'fa-solid fa-wand-magic-sparkles']];
const NOMBRE_FACTOR = {
  afinidad_marca: 'Afinidad con la marca', afinidad_campanas: 'Afinidad con campañas activas', rendimiento_historico: 'Rendimiento histórico',
  estacionalidad: 'Estacionalidad', tendencia: 'Tendencia', engagement: 'Interacción esperada', conversion: 'Conversión esperada',
  campanas_similares: 'Campañas similares', interaccion_eventos: 'Interacción con eventos similares',
};
const POR_PAGINA = 8;
const MAX_IMAGEN_ANALISIS = 4.5 * 1024 * 1024;
const MAX_ARCHIVO = 50 * 1024 * 1024;
const BUCKET = 'contenido-ia';

const est = {
  sb: null, companyId: null, rol: null, userId: null, el: null,
  opps: [], calculos: new Map(), recs: [], ajustes: { ventana_dias: 15, auto_generar: false }, metricas: null,
  filtro: { q: '', categoria: '', estado: 'activas', tipo: '', orden: 'score' }, pagina: 1,
  abierta: null, propuestas: new Map(), formato: 'facebook', porQue: new Set(), editando: null,
  verRefs: false, refs: [], verAjustes: false, verMetricas: false, publicaciones: null, ocupado: new Set(), sondeo: null,
};
const crea = () => ['company_admin', 'director', 'collaborator', 'super_admin'].includes(est.rol);
const decide = () => ['company_admin', 'director', 'super_admin'].includes(est.rol);
const esAdmin = () => ['company_admin', 'director', 'super_admin'].includes(est.rol);   // v71: el director también aprueba ajustes
const a = v => s(v ?? '').replace(/"/g, '&quot;');
const hoyMx = () => new Date(Date.now() - 6 * 3600_000).toISOString().slice(0, 10);
const dias = f => Math.round((Date.parse(`${f}T12:00:00Z`) - Date.parse(`${hoyMx()}T12:00:00Z`)) / 86_400_000);
const fechaCorta = f => new Date(`${f}T12:00:00Z`).toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

export async function renderOportunidadesIA(supabase, companyId, rol, el) {
  if (!el) return;
  Object.assign(est, { sb: supabase, companyId: Number(companyId), rol, el });
  const { data: { user } = {} } = await supabase.auth.getUser().catch(() => ({ data: {} }));
  est.userId = user?.id ?? null;
  configurarMedia({ sb: supabase, companyId, rol }).catch(e => console.error('[oportunidades] medios', e));
  el.addEventListener('click', clic);
  el.addEventListener('change', cambio);
  el.addEventListener('input', ev => { if (ev.target.matches('[data-oq]')) { est.filtro.q = ev.target.value; est.pagina = 1; pintarLista(); } });
  el.innerHTML = '<p class="mi-rango">Cargando oportunidades…</p>';
  await cargarVerdes(supabase, companyId);
  await cargar();
}

// ── Datos ────────────────────────────────────────────────────────────
async function invocar(body) {
  const { data, error } = await est.sb.functions.invoke('oportunidades', { body: { ...body, company_id: est.companyId } });
  if (error) {
    let msg = 'No se pudo completar. Intenta de nuevo.';
    try { msg = (await error.context?.json())?.error || msg; } catch { /* sin cuerpo */ }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

async function cargar() {
  const sb = est.sb;
  const [{ data: opps, error }, { data: recs }, { data: aj }] = await Promise.all([
    sb.from('opportunities').select('id, title, category, opportunity_type, starts_on, ends_on, starts_time, alcance, status, score, score_id, campaign_id, generation_error, updated_at')
      .eq('company_id', est.companyId).gte('ends_on', hoyMx()).order('starts_on').limit(300),
    sb.from('opportunity_recommendations').select('rank, opportunity_id, score, reason').eq('company_id', est.companyId).eq('run_date', hoyMx()).order('rank'),
    sb.from('opportunity_settings').select('ventana_dias, auto_generar').eq('company_id', est.companyId).maybeSingle(),
  ]);
  if (error) { est.el.innerHTML = `<p class="insp-proximo">No se pudieron cargar las oportunidades. ${s(error.message)}</p>`; return; }
  est.opps = opps ?? [];
  est.recs = recs ?? [];
  if (aj) est.ajustes = aj;
  const ids = est.opps.map(o => o.score_id).filter(Boolean);
  est.calculos = new Map();
  for (let i = 0; i < ids.length; i += 100) {
    const { data } = await sb.from('opportunity_scores').select('id, opportunity_id, score, factors, reasons, missing, formula_version').in('id', ids.slice(i, i + 100));
    (data ?? []).forEach(c => est.calculos.set(c.opportunity_id, c));
  }
  pintar();
  vigilarGeneracion();
}

async function cargarPropuestas(oppId) {
  const { data } = await est.sb.from('opportunity_proposals').select('id, format, version, content, rank_score, status, activity_id, scheduled_for, feedback, created_at')
    .eq('opportunity_id', oppId).order('version', { ascending: false });
  const ultima = data?.[0]?.version;
  est.propuestas.set(oppId, (data ?? []).filter(p => p.version === ultima));
}

async function cargarRefs() {
  const { data: activos } = await est.sb.from('content_assets').select('id, kind, title, storage_path, mime_type, size_bytes, current_version, created_at')
    .eq('company_id', est.companyId).eq('purpose', 'inspiracion').is('deleted_at', null).order('created_at', { ascending: false }).limit(24);
  const ids = (activos ?? []).map(x => x.id);
  const { data: an } = ids.length ? await est.sb.from('media_analyses').select('asset_id, asset_version, visual_style, colors, composition, mood, rhythm, frames_analyzed').in('asset_id', ids) : { data: [] };
  const anPor = new Map((an ?? []).map(x => [x.asset_id, x]));
  const imgs = (activos ?? []).filter(x => x.kind === 'imagen').map(x => x.storage_path);
  const { data: firmas } = imgs.length ? await est.sb.storage.from(BUCKET).createSignedUrls(imgs, 3600) : { data: [] };
  const url = new Map((firmas ?? []).map(f => [f.path, f.signedUrl]));
  est.refs = (activos ?? []).map(x => ({ ...x, analisis: anPor.get(x.id) ?? null, url: url.get(x.storage_path) ?? null }));
}

async function cargarMetricas() {
  const { data, error } = await est.sb.rpc('get_opportunity_metrics', { p_company_id: est.companyId });
  est.metricas = error ? { error: error.message } : data;
  if (data?.propuesta_formula) {
    const { data: f } = await est.sb.from('opportunity_formulas').select('id, version, weights, evidence, created_at').eq('id', data.propuesta_formula).maybeSingle();
    est.metricas.formula_sugerida = f ?? null;
  }
}

// Mientras alguna oportunidad está generando, se consulta cada 6 s (máx. 3 min).
function vigilarGeneracion() {
  clearTimeout(est.sondeo);
  if (!est.opps.some(o => o.status === 'generando')) return;
  const inicio = est.sondeoDesde ?? (est.sondeoDesde = Date.now());
  if (Date.now() - inicio > 180_000) { est.sondeoDesde = null; return; }
  est.sondeo = setTimeout(async () => {
    if (!est.el.isConnected) return;
    const { data } = await est.sb.from('opportunities').select('id, status, generation_error').in('id', est.opps.filter(o => o.status === 'generando').map(o => o.id));
    const cambio = (data ?? []).some(d => d.status !== 'generando');
    if (cambio) { est.sondeoDesde = null; await cargar(); if (est.abierta) { await cargarPropuestas(est.abierta); pintar(); } } else vigilarGeneracion();
  }, 6000);
}

// ── Pintado ──────────────────────────────────────────────────────────
function filtradas() {
  const f = est.filtro;
  const estados = FILTRO_ESTADO[f.estado];
  const q = f.q.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const lista = est.opps.filter(o => (!estados || estados.includes(o.status)) && (!f.categoria || o.category === f.categoria) && (!f.tipo || o.opportunity_type === f.tipo)
    && (!q || o.title.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').includes(q)));
  return lista.sort((x, y) => f.orden === 'fecha'
    ? x.starts_on.localeCompare(y.starts_on) || (y.score ?? -1) - (x.score ?? -1)
    : (y.score ?? -1) - (x.score ?? -1) || x.starts_on.localeCompare(y.starts_on));
}

function pintar() {
  est.el.innerHTML = `
    <section class="pred-bloque opi">
      <div class="pred-cab">
        <div>
          <h3>🔥 Oportunidades IA</h3>
          <p class="mi-rango">Las fechas próximas que más le convienen a tu marca, con propuestas listas para Facebook, Instagram, Story, Reel e Imagen IA.</p>
        </div>
        <div class="opi-cab-acc">
          ${crea() ? `<button type="button" class="cs-btn-sec" data-oa="buscar" ${est.ocupado.has('buscar') ? 'disabled' : ''}>${est.ocupado.has('buscar') ? '⏳ Buscando…' : '🔎 Buscar oportunidades'}</button>` : ''}
          <button type="button" class="cs-btn-sec" data-oa="refs" aria-expanded="${est.verRefs}">🖼️ Referencias</button>
          ${decide() ? `<button type="button" class="cs-btn-sec" data-oa="ajustes" aria-expanded="${est.verAjustes}" title="Configuración">⚙️</button>` : ''}
        </div>
      </div>
      ${est.verAjustes ? bloqueAjustes() : ''}
      ${est.verRefs ? bloqueRefs() : ''}
      ${bloqueTop3()}
      <div class="opi-filtros" role="search">
        <input type="search" data-oq placeholder="Buscar evento…" value="${a(est.filtro.q)}" aria-label="Buscar evento">
        <select data-of="categoria" aria-label="Categoría"><option value="">Todas las categorías</option>${Object.entries(CATEGORIAS).map(([k, t]) => `<option value="${k}" ${est.filtro.categoria === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
        <select data-of="estado" aria-label="Estado">${[['activas', 'Activas'], ['propuestas', 'Con propuestas'], ['guardadas', 'Guardadas'], ['aprobadas', 'Aprobadas y programadas'], ['descartadas', 'Descartadas'], ['todas', 'Todas']].map(([k, t]) => `<option value="${k}" ${est.filtro.estado === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
        <select data-of="tipo" aria-label="Tipo de oportunidad"><option value="">Todos los tipos</option>${Object.entries(TIPOS).map(([k, t]) => `<option value="${k}" ${est.filtro.tipo === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
        <select data-of="orden" aria-label="Ordenar"><option value="score" ${est.filtro.orden === 'score' ? 'selected' : ''}>Mayor prioridad</option><option value="fecha" ${est.filtro.orden === 'fecha' ? 'selected' : ''}>Más próximas</option></select>
      </div>
      <div data-olista></div>
      ${bloqueMetricas()}
    </section>`;
  pintarLista();
}

function pintarLista() {
  const cont = est.el.querySelector('[data-olista]');
  if (!cont) return;
  const lista = filtradas();
  const paginas = Math.max(1, Math.ceil(lista.length / POR_PAGINA));
  est.pagina = Math.min(est.pagina, paginas);
  const vis = lista.slice((est.pagina - 1) * POR_PAGINA, est.pagina * POR_PAGINA);
  if (!est.opps.length) {
    cont.innerHTML = `<div class="insp-proximo">Aún no hay oportunidades. Se detectan solas cuando se agrega una fecha, cambia una campaña o se publica contenido, y cada mañana revisan los próximos ${est.ajustes.ventana_dias} días.${crea() ? ' También puedes pulsar «Buscar oportunidades».' : ''}</div>`;
    return;
  }
  cont.innerHTML = `
    ${vis.length ? `<div class="opi-grid">${vis.map(tarjeta).join('')}</div>` : '<p class="mi-rango">No hay oportunidades con esos filtros.</p>'}
    ${paginas > 1 ? `<nav class="opi-pag" aria-label="Paginación">
      <button type="button" class="cs-btn-sec" data-oa="pag" data-p="${est.pagina - 1}" ${est.pagina <= 1 ? 'disabled' : ''}>‹ Anterior</button>
      <span>Página ${est.pagina} de ${paginas} · ${lista.length} oportunidades</span>
      <button type="button" class="cs-btn-sec" data-oa="pag" data-p="${est.pagina + 1}" ${est.pagina >= paginas ? 'disabled' : ''}>Siguiente ›</button></nav>` : ''}`;
  // Imágenes y videos reales de la propuesta abierta (contenidoMedia.js).
  const abiertas = est.abierta ? est.propuestas.get(est.abierta) : null;
  if (abiertas?.length) hidratarPropuestas(est.el, { propuestas: abiertas, oportunidad: est.abierta }).catch(e => console.error('[oportunidades] medios', e));
}

function pastilla(score) {
  if (score == null) return '<span class="opi-score opi-s-na" title="Prioridad aún sin calcular">—</span>';
  const n = score >= 80 ? 'alta' : score >= 60 ? 'media' : 'baja';
  return `<span class="opi-score opi-s-${n}" title="Prioridad ${score}/100 (orientativa, no es una probabilidad)"><b>${score}</b>/100</span>`;
}

function cuando(o) {
  const d = dias(o.starts_on);
  const txt = d < 0 ? 'en curso' : d === 0 ? 'hoy' : d === 1 ? 'mañana' : `en ${d} días`;
  return `${fechaCorta(o.starts_on)}${o.ends_on !== o.starts_on ? ` – ${fechaCorta(o.ends_on)}` : ''}${o.starts_time ? ` · ${String(o.starts_time).slice(0, 5)}` : ''} · <strong>${txt}</strong>`;
}

function tarjeta(o) {
  const c = est.calculos.get(o.id);
  const motivo = (c?.reasons ?? []).find(r => !r.startsWith('Sin datos')) ?? (o.status === 'detectada' ? 'Calculando prioridad…' : '');
  const abierta = est.abierta === o.id;
  const generando = o.status === 'generando' || est.ocupado.has(`gen-${o.id}`);
  const tienePropuestas = ['propuestas_listas', 'aprobada', 'programada', 'publicada'].includes(o.status) || o.status === 'guardada' && est.propuestas.get(o.id)?.length;
  const cerrada = ['descartada', 'vencida', 'publicada'].includes(o.status);
  return `<article class="opi-card${abierta ? ' opi-abierta' : ''}" data-opp="${o.id}">
    <div class="opi-card-top">
      <div><h4>${s(o.title)}</h4><p class="opi-fecha">${cuando(o)}</p></div>
      ${pastilla(o.score)}
    </div>
    <div class="pred-etiquetas">
      <span class="badge">${s(CATEGORIAS[o.category] ?? o.category)}</span>
      <span class="badge">${s(TIPOS[o.opportunity_type] ?? o.opportunity_type)}</span>
      <span class="badge ${o.status === 'propuestas_listas' || o.status === 'aprobada' ? 'badge-green' : o.status === 'generando' ? 'badge-amber' : ''}">${s(ESTADOS[o.status] ?? o.status)}</span>
    </div>
    ${motivo ? `<p class="opi-motivo">${s(motivo)}</p>` : ''}
    ${o.generation_error && o.status !== 'generando' ? `<p class="opi-error">⚠️ ${s(o.generation_error)}</p>` : ''}
    ${c ? `<button type="button" class="pred-link" data-oa="porque" data-id="${o.id}" aria-expanded="${est.porQue.has(o.id)}">¿Por qué esta prioridad? ${est.porQue.has(o.id) ? '▴' : '▾'}</button>` : ''}
    ${c && est.porQue.has(o.id) ? factores(c) : ''}
    <div class="opi-acc">
      ${crea() && !cerrada && !['aprobada', 'programada'].includes(o.status) ? `<button type="button" class="cs-btn-pri" data-oa="generar" data-id="${o.id}" ${generando ? 'disabled' : ''}>${generando ? '⏳ Generando…' : tienePropuestas ? '🔄 Otra versión' : '✨ Generar contenido'}</button>` : ''}
      <button type="button" class="cs-btn-sec" data-oa="ver" data-id="${o.id}" aria-expanded="${abierta}">${abierta ? 'Ocultar propuestas' : 'Ver propuestas'}</button>
      ${decide() && !cerrada ? `
        <button type="button" class="cs-btn-sec" data-oa="publicar-elige" data-id="${o.id}" title="Confirma qué propuesta se publicó">Publicar</button>
        <button type="button" class="cs-btn-sec" data-oa="programar-elige" data-id="${o.id}" title="Lleva una propuesta al calendario">Programar</button>
        ${o.status !== 'guardada' && o.status !== 'aprobada' && o.status !== 'programada' ? `<button type="button" class="pred-link" data-oa="guardar" data-id="${o.id}">Guardar</button>` : ''}
        ${o.status !== 'programada' ? `<button type="button" class="pred-link" data-oa="descartar" data-id="${o.id}">Descartar</button>` : ''}` : ''}
      ${decide() && o.status === 'descartada' ? `<button type="button" class="pred-link" data-oa="restaurar" data-id="${o.id}">Restaurar</button>` : ''}
    </div>
    <div data-panel="${o.id}">${abierta ? panelPropuestas(o) : ''}</div>
  </article>`;
}

function factores(c) {
  const filas = Object.entries(NOMBRE_FACTOR).map(([k, t]) => {
    const f = c.factors?.[k];
    if (!f) return '';
    const v = f.valor;
    return `<div class="pred-comp-fila" role="listitem" title="${a(f.evidencia)}">
      <span class="pred-comp-nombre">${t} <small>${Math.round(f.peso * 100)}%</small></span>
      <span class="pred-comp-pista">${v == null ? '' : `<span class="pred-comp-barra" style="width:${Math.max(2, Math.min(100, v))}%"></span>`}</span>
      <span class="pred-comp-valor">${v == null ? 'sin datos' : v}</span>
    </div><p class="opi-evid">${s(f.evidencia)}</p>`;
  }).join('');
  return `<div class="pred-comp" role="list" aria-label="Factores de la prioridad">${filas}</div>
    <p class="mi-tile-nota">Prioridad orientativa (fórmula v${c.formula_version}): suma ponderada de factores medidos con tus datos. Si un factor no tiene datos, no se inventa: su peso se reparte entre los demás. No es una probabilidad de conversión.</p>`;
}

// ── Propuestas ───────────────────────────────────────────────────────
function panelPropuestas(o) {
  if (!o) return '';
  const ps = est.propuestas.get(o.id);
  if (!ps) return '<p class="mi-rango">Cargando propuestas…</p>';
  if (!ps.length) return `<div class="opi-panel"><p class="mi-rango">${o.status === 'generando' ? '⏳ Generando las 5 propuestas (tarda alrededor de un minuto)…' : 'Aún no hay propuestas para esta oportunidad.'}${crea() && o.status !== 'generando' && !['descartada', 'vencida', 'publicada'].includes(o.status) ? ' Pulsa «Generar contenido».' : ''}</p></div>`;
  const orden = [...ps].sort((x, y) => (y.rank_score ?? 0) - (x.rank_score ?? 0));
  const actual = ps.find(p => p.format === est.formato) ?? orden[0];
  const recomendado = orden[0]?.format;
  return `<div class="opi-panel">
    <div class="cx-res-tabs" role="tablist">${FORMATOS.map(([k, t, ic]) => {
      const p = ps.find(x => x.format === k);
      return p ? `<button type="button" role="tab" data-oa="formato" data-f="${k}" aria-selected="${actual.format === k}"><i class="${ic}"></i> ${t}${k === recomendado ? ' ★' : ''}${p.status !== 'borrador' ? ` · ${s(estadoPropuesta(p.status))}` : ''}</button>` : '';
    }).join('')}</div>
    ${est.editando === actual.id ? formularioEdicion(actual) : contenidoPropuesta(actual)}
    <p class="mi-tile-nota">★ formato recomendado según cómo te va en cada red y formato. Versión ${actual.version}.${actual.feedback ? ` Comentario: «${s(actual.feedback)}».` : ''}</p>
    ${accionesPropuesta(o, actual)}
  </div>`;
}

const estadoPropuesta = st => ({ borrador: 'borrador', aprobada: 'aprobada', rechazada: 'rechazada', programada: 'programada', publicada: 'publicada' }[st] ?? st);
const lista = xs => (xs?.length ? `<ol>${xs.map(x => `<li>${s(x)}</li>`).join('')}</ol>` : '');
const tags = hs => (hs?.length ? `<div class="cx-hashtags">${hashtagsHtml(hs, 'cx-tag')}</div>` : '');

function contenidoPropuesta(p) {
  const c = p.content ?? {};
  let cuerpo = '';
  const irImagen = t => `<p class="med-hint">🖼️ <button type="button" class="cx-link-btn" data-oa="formato" data-f="imagen_ia">Genera la imagen ${t} en la pestaña Imagen IA</button></p>`;
  if (p.format === 'facebook') cuerpo = `<p class="opi-texto">${s(c.copy)}</p><p><strong>CTA:</strong> ${s(c.cta)}</p>${tags(c.hashtags)}${irImagen('de 1080×1080')}`;
  else if (p.format === 'instagram') cuerpo = `<p class="opi-texto">${s(c.caption)}</p>${avisoGancho(c.caption)}<p><strong>CTA:</strong> ${s(c.cta)}</p>${tags(c.hashtags)}${irImagen('de 1080×1080 o 1080×1350')}`;
  else if (p.format === 'story') cuerpo = `<div><strong>Pantallas</strong>${lista(c.textos)}</div><p><strong>CTA:</strong> ${s(c.cta)}</p><p><strong>Sticker sugerido:</strong> ${s(c.sticker)}</p>${irImagen('de 1080×1920')}`;
  else if (p.format === 'reel') {
    cuerpo = `<p><strong>🎣 Hook:</strong> ${s(c.hook)}</p><div><strong>🎬 Guion</strong>${lista(c.guion)}</div>
      <div><strong>Escenas</strong><ol>${(c.escenas ?? []).map(e => `<li>(${e.duracion_seg}s) ${s(e.descripcion)}${e.texto_pantalla ? ` — <em>«${s(e.texto_pantalla)}»</em>` : ''}</li>`).join('')}</ol></div>
      ${c.texto_pantalla?.length ? `<p><strong>Texto en pantalla:</strong> ${s(c.texto_pantalla.join(' / '))}</p>` : ''}<p><strong>🎵 Estilo musical:</strong> ${s(c.estilo_musical)}</p>
      ${htmlVideoReel(p, est.abierta)}`;
  } else {
    cuerpo = htmlImagenIA(p);
  }
  return `<div class="opi-prop" data-prop="${p.id}">${cuerpo}</div>`;
}

const CAMPOS_EDICION = {
  facebook: [['copy', 'Copy', 'area'], ['cta', 'CTA'], ['hashtags', 'Hashtags (separados por espacio)', 'tags']],
  instagram: [['caption', 'Caption', 'area'], ['cta', 'CTA'], ['hashtags', 'Hashtags (separados por espacio)', 'tags']],
  story: [['textos', 'Pantallas (una por línea)', 'lineas'], ['cta', 'CTA'], ['sticker', 'Sticker sugerido']],
  reel: [['hook', 'Hook'], ['guion', 'Guion (un paso por línea)', 'lineas'], ['estilo_musical', 'Estilo musical']],
  imagen_ia: [['feed.prompt', 'Prompt 1080×1080', 'area'], ['vertical.prompt', 'Prompt 1080×1350', 'area'], ['story.prompt', 'Prompt 1080×1920', 'area']],
};
const leer = (c, ruta) => ruta.split('.').reduce((x, k) => x?.[k], c);
function formularioEdicion(p) {
  return `<form class="opi-edicion" data-oform="${p.id}">${CAMPOS_EDICION[p.format].map(([k, t, tipo]) => {
    const v = leer(p.content, k);
    const valor = tipo === 'tags' ? (v ?? []).join(' ') : tipo === 'lineas' ? (v ?? []).join('\n') : (v ?? '');
    const gancho = k === 'caption' ? `oa-${p.id}` : '';
    return `<label>${t}${tipo === 'area' || tipo === 'lineas' ? `<textarea name="${k}" ${gancho ? `data-gancho="${gancho}"` : ''} rows="${tipo === 'area' ? 5 : 4}">${s(valor)}</textarea>` : `<input name="${k}" value="${a(valor)}">`}</label>${gancho ? avisoGancho(valor, gancho) : ''}`;
  }).join('')}
    <div class="opi-acc"><button type="submit" class="cs-btn-pri">Guardar cambios</button><button type="button" class="cs-btn-sec" data-oa="cancelar-edicion">Cancelar</button></div></form>`;
}

function accionesPropuesta(o, p) {
  const partes = [`<button type="button" class="cs-btn-sec" data-oa="copiar" data-id="${p.id}">Copiar</button>`];
  if (decide()) {
    if (['borrador', 'aprobada'].includes(p.status)) partes.push(`<button type="button" class="cs-btn-sec" data-oa="editar" data-id="${p.id}">Editar</button>`);
    if (p.status === 'borrador') partes.push(`<button type="button" class="cs-btn-pri" data-oa="aprobar" data-id="${p.id}">Aprobar</button>`, `<button type="button" class="cs-btn-sec" data-oa="rechazar" data-id="${p.id}">Rechazar</button>`);
    if (p.status === 'rechazada') partes.push('<span class="mi-rango">Rechazada: el motivo se usa para mejorar la siguiente versión.</span>');
    if (['borrador', 'aprobada'].includes(p.status) && !p.activity_id) {
      partes.push(`<span class="opi-programar"><input type="date" data-ofecha="${p.id}" min="${hoyMx()}" value="${a(o.starts_on >= hoyMx() ? o.starts_on : hoyMx())}" aria-label="Fecha de publicación">
        <input type="time" data-ohora="${p.id}" value="${a(o.starts_time ? String(o.starts_time).slice(0, 5) : '')}" aria-label="Hora sugerida">
        <button type="button" class="cs-btn-pri" data-oa="programar" data-id="${p.id}">📅 Programar</button></span>`);
    }
    if (p.activity_id) partes.push(`<span class="badge badge-green">📅 En el calendario${p.scheduled_for ? ` · ${s(fechaCorta(p.scheduled_for.slice(0, 10)))}` : ''}</span>`);
    if (['borrador', 'aprobada', 'programada'].includes(p.status)) {
      const pubs = est.publicaciones ?? [];
      partes.push(`<span class="opi-publicar"><select data-omedia="${p.id}" aria-label="Publicación real"><option value="">${est.publicaciones ? 'Sin ligar a una publicación' : 'Cargando publicaciones…'}</option>${pubs.map(x => `<option value="${a(x.media_id)}">${s(x.channel === 'instagram' ? 'IG' : 'FB')} · ${s(fechaCorta(x.published_at.slice(0, 10)))} · ${s((x.caption ?? '').slice(0, 50))}</option>`).join('')}</select>
        <button type="button" class="cs-btn-sec" data-oa="publicar" data-id="${p.id}" title="En MAHP «publicar» confirma que ya salió; liga la publicación real para medir su resultado">🚀 Marcar publicada</button></span>`);
    }
  }
  return `<div class="opi-acc opi-acc-prop">${partes.join('')}</div>`;
}

async function cargarPublicaciones() {
  if (est.publicaciones) return;
  const { data } = await est.sb.from('meta_content_insights').select('channel, media_id, caption, published_at').eq('company_id', est.companyId)
    .gte('published_at', new Date(Date.now() - 21 * 86_400_000).toISOString()).order('published_at', { ascending: false }).limit(40);
  est.publicaciones = (data ?? []).filter(x => x.published_at);
}

function textoPropuesta(p) {
  const c = p.content ?? {};
  if (p.format === 'facebook') return `${c.copy}\n\n${c.cta}\n${(c.hashtags ?? []).join(' ')}`;
  if (p.format === 'instagram') return `${c.caption}\n\n${c.cta}\n${(c.hashtags ?? []).join(' ')}`;
  if (p.format === 'story') return `${(c.textos ?? []).join('\n')}\n\nCTA: ${c.cta}\nSticker: ${c.sticker}`;
  if (p.format === 'reel') return `Hook: ${c.hook}\n\n${(c.guion ?? []).map((g, i) => `${i + 1}. ${g}`).join('\n')}\n\nEscenas:\n${(c.escenas ?? []).map((e, i) => `${i + 1}. (${e.duracion_seg}s) ${e.descripcion} — ${e.texto_pantalla}`).join('\n')}\n\nMúsica: ${c.estilo_musical}`;
  return ['feed', 'vertical', 'story'].map(t => `${c[t]?.tamano}: ${c[t]?.prompt}`).join('\n\n');
}

// ── Top 3, referencias, ajustes, métricas ───────────────────────────
function bloqueTop3() {
  const items = est.recs.map(r => ({ r, o: est.opps.find(o => o.id === r.opportunity_id) })).filter(x => x.o);
  if (!items.length) return '';
  return `<div class="opi-top" aria-label="Top 3 de hoy">${items.map(({ r, o }) => `
    <div class="opi-top-it">
      <span class="opi-rank">#${r.rank}</span>
      <div><strong>${s(o.title)}</strong><p class="opi-fecha">${cuando(o)}</p><p class="opi-motivo">${s(r.reason)}</p></div>
      ${pastilla(r.score)}
      <button type="button" class="pred-link" data-oa="ver" data-id="${o.id}">${['propuestas_listas', 'aprobada', 'programada'].includes(o.status) ? 'Ver contenido generado' : 'Ver oportunidad'}</button>
    </div>`).join('')}</div>`;
}

function bloqueRefs() {
  return `<div class="opi-refs">
    <div class="pred-cab"><strong>🖼️ Referencias de inspiración</strong>
      ${crea() ? `<label class="cs-btn-sec opi-subir">${est.ocupado.has('subir') ? '⏳ Subiendo…' : '＋ Subir imagen o video'}<input type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm" data-osubir hidden ${est.ocupado.has('subir') ? 'disabled' : ''}></label>` : ''}</div>
    <p class="mi-rango">La IA analiza estilo, colores, composición, iluminación y ritmo, y los usa como inspiración en las propuestas. Nunca copia la pieza original. Los videos se analizan con 5 fotogramas.</p>
    ${est.refs.length ? `<div class="opi-refs-grid">${est.refs.map(r => `<div class="opi-ref">
      ${r.url ? `<img src="${a(r.url)}" alt="${a(r.title)}" loading="lazy">` : `<div class="opi-ref-ph">${r.kind === 'video' ? '🎬' : '🖼️'}</div>`}
      <strong>${s(r.title)}</strong>
      ${r.analisis ? `<p class="opi-evid">${s(r.analisis.visual_style)}${r.analisis.colors?.length ? `<br>${r.analisis.colors.map(c => /^#[0-9a-f]{3,8}$/i.test(c) ? `<span class="opi-color" style="background:${c}" title="${a(c)}"></span>` : '').join('')}` : ''}</p>`
        : `<p class="opi-evid">${r.kind === 'video' ? 'Para analizar un video vuelve a subirlo: los fotogramas se toman al subirlo.' : 'Sin analizar'}</p>
           ${crea() && r.kind === 'imagen' ? `<button type="button" class="pred-link" data-oa="analizar" data-id="${r.id}" ${est.ocupado.has(`an-${r.id}`) ? 'disabled' : ''}>${est.ocupado.has(`an-${r.id}`) ? '⏳ Analizando…' : 'Analizar'}</button>` : ''}`}
      ${crea() ? `<button type="button" class="pred-link" data-oa="quitar-ref" data-id="${r.id}">Quitar de inspiración</button>` : ''}
    </div>`).join('')}</div>` : '<p class="mi-rango">Aún no hay referencias.</p>'}
  </div>`;
}

function bloqueAjustes() {
  return `<div class="pred-contexto opi-ajustes">
    <strong>⚙️ Configuración del motor</strong>
    <label>Revisar fechas de los próximos <select data-oaj="ventana_dias">${[7, 15, 21, 30].map(d => `<option value="${d}" ${est.ajustes.ventana_dias === d ? 'selected' : ''}>${d} días</option>`).join('')}</select></label>
    <p class="mi-tile-nota">Las propuestas con IA se generan solo cuando alguien pulsa «Generar contenido» (hasta 10 paquetes al día por empresa).</p>
  </div>`;
}

function bloqueMetricas() {
  const m = est.metricas;
  return `<details class="opi-metricas" ${est.verMetricas ? 'open' : ''} data-ometricas>
    <summary>📊 Cómo va el motor</summary>
    ${!m ? '<p class="mi-rango">Cargando…</p>' : m.error ? `<p class="mi-rango">${s(m.error)}</p>` : `
      <dl class="opi-dl">
        <div><dt>Oportunidades</dt><dd>${Object.entries(m.por_estado ?? {}).map(([k, n]) => `${s(ESTADOS[k] ?? k)}: ${n}`).join(' · ') || '—'}</dd></div>
        <div><dt>Propuestas (30 días)</dt><dd>${m.propuestas?.total ?? 0} generadas · ${m.propuestas?.aprobadas ?? 0} aprobadas · ${m.propuestas?.rechazadas ?? 0} rechazadas</dd></div>
        <div><dt>Análisis automáticos (7 días)</dt><dd>${m.cola?.hechos_7d ?? 0} hechos · ${m.cola?.pendientes ?? 0} en cola${m.cola?.errores_7d ? ` · ${m.cola.errores_7d} con error` : ''}</dd></div>
        <div><dt>IA (30 días)</dt><dd>${m.ia_30d?.llamadas ?? 0} llamadas · US$${Number(m.ia_30d?.costo_usd ?? 0).toFixed(2)}</dd></div>
        <div><dt>Fórmula</dt><dd>${m.formula ? `v${m.formula.version} (${m.formula.ambito === 'global' ? 'general de MAHP' : 'ajustada a tu empresa'})` : '—'}</dd></div>
      </dl>
      ${m.formula_sugerida ? formulaSugerida(m.formula_sugerida) : ''}`}
  </details>`;
}

function formulaSugerida(f) {
  const ev = f.evidence ?? {};
  const cambios = Object.entries(ev.cambios ?? {}).map(([k, d]) => `${s(NOMBRE_FACTOR[k] ?? k)} ${d > 0 ? '+' : ''}${Math.round(d * 100)} pts`).join(' · ');
  return `<div class="pred-aviso" role="note">🧠 <strong>Ajuste de pesos sugerido (v${f.version}).</strong> ${s(ev.nota ?? '')}<br>${cambios ? `Cambios: ${cambios}.` : ''}
    ${esAdmin() ? `<div class="opi-acc"><button type="button" class="cs-btn-pri" data-oa="formula" data-d="aprobar" data-id="${f.id}">Aprobar ajuste</button><button type="button" class="cs-btn-sec" data-oa="formula" data-d="rechazar" data-id="${f.id}">Rechazar</button></div>` : '<p class="mi-rango">El administrador o el director deciden si se aplica.</p>'}</div>`;
}

// ── Subida de referencias (video → fotogramas) ──────────────────────
function esperar(el, evento, ms = 8000) {
  return new Promise((ok, mal) => {
    const t = setTimeout(() => mal(new Error('El video tardó demasiado en cargar')), ms);
    el.addEventListener(evento, () => { clearTimeout(t); ok(); }, { once: true });
    el.addEventListener('error', () => { clearTimeout(t); mal(new Error('No se pudo leer el video en este navegador')); }, { once: true });
  });
}
async function fotogramasDeVideo(file, n = 5) {
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
  try {
    await esperar(v, 'loadeddata');
    const dur = Number.isFinite(v.duration) ? v.duration : 0;
    const W = Math.min(768, v.videoWidth || 768);
    const H = Math.round(W * (v.videoHeight || 432) / (v.videoWidth || 768));
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    const out = [];
    for (let i = 0; i < n; i++) {
      const t = dur ? Math.min(dur - 0.05, (dur * (i + 0.5)) / n) : 0;
      if (t > 0) { const p = esperar(v, 'seeked'); v.currentTime = t; await p; }
      g.drawImage(v, 0, 0, W, H);
      out.push(c.toDataURL('image/jpeg', 0.72));
      if (!dur) break;
    }
    return { fotogramas: out, duracion: dur };
  } finally { URL.revokeObjectURL(url); }
}

async function subirReferencia(file) {
  const esVideo = file.type.startsWith('video/');
  const esImagen = file.type.startsWith('image/');
  if (!esVideo && !esImagen) { showToast('Sube una imagen o un video', 'error'); return; }
  if (file.size > MAX_ARCHIVO) { showToast('El archivo pesa más de 50 MB', 'error'); return; }
  if (esImagen && file.size > MAX_IMAGEN_ANALISIS) { showToast('Para analizarla, la imagen debe pesar menos de 4.5 MB', 'error'); return; }
  if (!est.userId) { showToast('Tu sesión expiró; vuelve a entrar', 'error'); return; }
  est.ocupado.add('subir'); pintar();
  let marco = null;
  try {
    if (esVideo) marco = await fotogramasDeVideo(file);   // antes de subir: si el navegador no lo lee, no se sube
    const ext = (file.name.split('.').pop() || (esVideo ? 'mp4' : 'jpg')).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5);
    const ruta = `${est.companyId}/${crypto.randomUUID()}.${ext}`;
    const { error: errUp } = await est.sb.storage.from(BUCKET).upload(ruta, file, { contentType: file.type || undefined });
    if (errUp) throw new Error(errUp.message);
    const titulo = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 200) || 'Referencia';
    const { data, error } = await est.sb.from('content_assets').insert({
      company_id: est.companyId, kind: esVideo ? 'video' : 'imagen', origin: 'subido', title: titulo, tags: ['inspiracion'],
      storage_path: ruta, mime_type: file.type || null, size_bytes: file.size, created_by: est.userId, purpose: 'inspiracion',
    }).select('id').single();
    if (error) { await est.sb.storage.from(BUCKET).remove([ruta]); throw new Error(error.message); }
    await est.sb.from('content_asset_versions').insert({ asset_id: data.id, company_id: est.companyId, version: 1, storage_path: ruta, mime_type: file.type || null, size_bytes: file.size, note: 'Referencia de inspiración', created_by: est.userId });
    await invocar({ action: 'analizar_referencia', asset_id: data.id, ...(marco ? { fotogramas: marco.fotogramas, duracion_seg: marco.duracion } : {}) });
    showToast('Referencia subida y analizada');
  } catch (e) {
    showToast(e.message, 'error');
  } finally {
    est.ocupado.delete('subir');
    await cargarRefs();
    pintar();
  }
}

// ── Eventos ──────────────────────────────────────────────────────────
async function conOcupado(clave, fn) {
  if (est.ocupado.has(clave)) return;
  est.ocupado.add(clave);
  pintar();
  try { await fn(); } catch (e) { showToast(e.message, 'error'); } finally { est.ocupado.delete(clave); pintar(); }
}

async function abrir(id, formato) {
  est.abierta = id;
  if (formato) est.formato = formato;
  if (!est.propuestas.has(id)) { pintar(); await cargarPropuestas(id); }
  if (decide()) cargarPublicaciones().then(() => pintarLista());
  pintar();
  est.el.querySelector(`[data-opp="${id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

async function clic(e) {
  const b = e.target.closest('[data-oa]');
  if (!b) return;
  const acc = b.dataset.oa;
  const id = Number(b.dataset.id);
  const propuesta = () => [...est.propuestas.values()].flat().find(p => p.id === id);
  switch (acc) {
    case 'buscar':
      return conOcupado('buscar', async () => {
        const r = await invocar({ action: 'generar_ideas' });
        await cargar();
        showToast(r.detectadas ? `${r.detectadas} oportunidad(es) nueva(s); ${r.puntuadas} con prioridad actualizada` : `Sin oportunidades nuevas; ${r.puntuadas} prioridad(es) actualizada(s)`);
      });
    case 'pag': est.pagina = Number(b.dataset.p) || 1; return pintarLista();
    case 'porque': est.porQue.has(id) ? est.porQue.delete(id) : est.porQue.add(id); return pintarLista();
    case 'ver': if (est.abierta === id) { est.abierta = null; return pintar(); } return abrir(id);
    case 'formato': est.formato = b.dataset.f; est.editando = null; return pintarLista();
    case 'publicar-elige': case 'programar-elige':
      await abrir(id);
      if (!(est.propuestas.get(id) ?? []).length) showToast('Primero genera el contenido; luego elige qué propuesta programar o publicar', 'error');
      return;
    case 'generar': {
      const o = est.opps.find(x => x.id === id);
      if (['propuestas_listas', 'aprobada'].includes(o?.status) && !(await showConfirm('¿Generar otra versión? Las propuestas actuales se conservan en el historial.'))) return;
      return conOcupado(`gen-${id}`, async () => {
        if (o) o.status = 'generando';
        est.abierta = id;
        est.propuestas.set(id, []);
        pintar();
        try {
          const r = await invocar({ action: 'generar', opportunity_id: id });
          showToast(`Propuestas listas (versión ${r.version})`);
        } finally {
          await cargar();
          await cargarPropuestas(id);
        }
      });
    }
    case 'guardar': case 'descartar': case 'restaurar':
      if (acc === 'descartar' && !(await showConfirm('¿Descartar esta oportunidad? Podrás restaurarla desde el filtro «Descartadas».'))) return;
      return conOcupado(`${acc}-${id}`, async () => { await invocar({ action: acc, opportunity_id: id }); await cargar(); showToast(acc === 'guardar' ? 'Guardada' : acc === 'descartar' ? 'Descartada' : 'Restaurada'); });
    case 'aprobar':
      return conOcupado(`ap-${id}`, async () => { await invocar({ action: 'decidir_propuesta', proposal_id: id, decision: 'aprobar' }); await cargar(); await cargarPropuestas(est.abierta); showToast('Propuesta aprobada'); });
    case 'rechazar': {
      const feedback = await showPrompt('¿Por qué la rechazas? (opcional: la IA lo evitará en la siguiente versión)', '');
      if (feedback === null) return;
      return conOcupado(`re-${id}`, async () => { await invocar({ action: 'decidir_propuesta', proposal_id: id, decision: 'rechazar', feedback }); await cargarPropuestas(est.abierta); showToast('Propuesta rechazada'); });
    }
    case 'editar': est.editando = id; return pintarLista();
    case 'cancelar-edicion': est.editando = null; return pintarLista();
    case 'copiar': { const p = propuesta(); if (p) { await navigator.clipboard?.writeText(textoPropuesta(p)); showToast('Copiado'); } return; }
    case 'programar': {
      const fecha = est.el.querySelector(`[data-ofecha="${id}"]`)?.value;
      const hora = est.el.querySelector(`[data-ohora="${id}"]`)?.value || null;
      if (!fecha) { showToast('Elige la fecha', 'error'); return; }
      return conOcupado(`pr-${id}`, async () => { await invocar({ action: 'programar', proposal_id: id, fecha, hora }); await cargar(); await cargarPropuestas(est.abierta); showToast('Programada: ya está en el calendario'); });
    }
    case 'publicar': {
      const media = est.el.querySelector(`[data-omedia="${id}"]`)?.value || null;
      if (!(await showConfirm(media ? '¿Confirmas que esta propuesta se publicó con la publicación elegida? Su resultado se medirá a las 48 horas.' : '¿Confirmas que esta propuesta ya se publicó? Sin ligar una publicación no se podrá medir su resultado.'))) return;
      return conOcupado(`pu-${id}`, async () => { await invocar({ action: 'publicar', proposal_id: id, media_id: media }); await cargar(); await cargarPropuestas(est.abierta); showToast('Marcada como publicada'); });
    }
    case 'refs':
      est.verRefs = !est.verRefs;
      if (est.verRefs) { pintar(); await cargarRefs(); }
      return pintar();
    case 'analizar':
      return conOcupado(`an-${id}`, async () => { await invocar({ action: 'analizar_referencia', asset_id: id }); await cargarRefs(); showToast('Referencia analizada'); });
    case 'quitar-ref':
      return conOcupado(`qr-${id}`, async () => {
        const { error } = await est.sb.from('content_assets').update({ purpose: 'material' }).eq('id', id);
        if (error) throw new Error(error.message);
        await cargarRefs();
        showToast('Ya no se usa como inspiración (sigue en la biblioteca de Contenido IA)');
      });
    case 'ajustes': est.verAjustes = !est.verAjustes; return pintar();
    case 'formula':
      if (!(await showConfirm(b.dataset.d === 'aprobar' ? '¿Aplicar los pesos sugeridos? Las prioridades se recalcularán.' : '¿Rechazar el ajuste sugerido?'))) return;
      return conOcupado(`fo-${id}`, async () => { await invocar({ action: 'decidir_formula', formula_id: id, decision: b.dataset.d }); await cargarMetricas(); showToast(b.dataset.d === 'aprobar' ? 'Ajuste aplicado' : 'Ajuste rechazado'); });
  }
}

async function cambio(e) {
  const t = e.target;
  if (t.matches('[data-of]')) { est.filtro[t.dataset.of] = t.value; est.pagina = 1; return pintarLista(); }
  if (t.matches('[data-osubir]')) { const f = t.files?.[0]; t.value = ''; if (f) await subirReferencia(f); return; }
  if (t.matches('[data-oaj]')) {
    const campo = t.dataset.oaj;
    const valor = campo === 'auto_generar' ? t.checked : Number(t.value);
    if (campo === 'auto_generar' && valor && !(await showConfirm('Cada mañana se generarán con IA las propuestas del top 3 (hasta 3 paquetes al día, con el presupuesto de IA de la empresa). ¿Activar?'))) { t.checked = false; return; }
    const { error } = await est.sb.from('opportunity_settings').upsert({ company_id: est.companyId, ...est.ajustes, [campo]: valor, updated_by: est.userId, updated_at: new Date().toISOString() });
    if (error) { showToast(error.message, 'error'); return; }
    est.ajustes[campo] = valor;
    showToast('Configuración guardada');
    return;
  }
}

// <details> de métricas: se carga al abrir.
document.addEventListener('toggle', async ev => {
  if (!ev.target.matches?.('[data-ometricas]') || !est.el?.contains(ev.target)) return;
  est.verMetricas = ev.target.open;
  if (ev.target.open && !est.metricas) { await cargarMetricas(); pintar(); }
}, true);

// Formulario de edición de una propuesta.
document.addEventListener('submit', async ev => {
  const f = ev.target.closest?.('[data-oform]');
  if (!f || !est.el?.contains(f)) return;
  ev.preventDefault();
  const id = Number(f.dataset.oform);
  const p = [...est.propuestas.values()].flat().find(x => x.id === id);
  if (!p) return;
  const nuevo = structuredClone(p.content ?? {});
  for (const [k, , tipo] of CAMPOS_EDICION[p.format]) {
    const v = f.elements[k]?.value ?? '';
    const valor = tipo === 'tags' ? v.split(/\s+/).filter(Boolean) : tipo === 'lineas' ? v.split('\n').map(x => x.trim()).filter(Boolean) : v;
    const ruta = k.split('.');
    let x = nuevo;
    ruta.slice(0, -1).forEach(r => { x[r] = x[r] ?? {}; x = x[r]; });
    x[ruta.at(-1)] = valor;
  }
  try {
    const r = await invocar({ action: 'editar_propuesta', proposal_id: id, content: nuevo });
    p.content = r.content;
    est.editando = null;
    pintarLista();
    showToast('Cambios guardados');
  } catch (e) { showToast(e.message, 'error'); }
});
