// Bloque "💡 Inspiración" (pestaña Calendario, v47).
//
// Columna izquierda — 🏆 Lo Mejor de MAHP: ranking diario (caché
// inspiration_items, RPC get_mahp_inspiration) del contenido con mejor
// Score MAHP de las empresas que aceptaron los términos de la comunidad.
// Nunca muestra la empresa ni el texto de la publicación. Cada pieza trae
// su "patrón detectado" (IA) y el botón "✨ Generar versión adaptada".
// Columna derecha — 🔥 Tendencias externas: fase 3 (YouTube Shorts y
// cuentas de Instagram elegidas), con el panel lateral "#️⃣ Hashtags
// recomendados" (v55, RFC-003: tres capas, score 40/30/20/10 con la
// búsqueda oficial de Instagram; nunca scraping).
import { sHtml as s, showToast, showConfirm } from '../ui.js';
import { renderPredictivo } from './predictivo.js';
import { avisoGancho } from './ganchoInstagram.js';
import { atributosVerde, cargarVerdes, hashtagsHtml, mejores } from './hashtagsVerdes.js';

const GIROS = {
  restaurante: 'Restaurante', cafeteria: 'Cafetería', retail: 'Retail', belleza: 'Belleza', servicios: 'Servicios',
  salud: 'Salud', educacion: 'Educación', inmobiliaria: 'Inmobiliaria', automotriz: 'Automotriz', bar: 'Bar', hotel: 'Hotel', otro: 'Otro',
};
const FORMATO = { REELS: '🎬 Reel', IMAGE: '🖼️ Imagen', CAROUSEL_ALBUM: '🗂️ Carrusel', VIDEO: '🎥 Video' };
const METRICAS = [['reach', 'Alcance'], ['views', 'Visualizaciones'], ['likes', 'Me gusta'], ['comments', 'Comentarios'], ['shares', 'Compartidos'], ['saved', 'Guardados']];

const est = {
  supabase: null, companyId: null, cont: null, rol: null, industria: null, giroOtro: null, editandoGiro: false, giroBorrador: null,
  terminos: null, aceptados: false, dias: 30, giro: '', items: [], adaptaciones: {}, pidiendoPatrones: false,
  fuentes: [], tendencias: [], ciudad: null,
  hashtags: [], hashtagRun: null, grupo: '', hashAbiertos: new Set(), recalculando: false, bloquesAbiertos: new Set(),
  feed: [], feedAbiertos: new Set(), verdes: new Set(),
};
// Términos de la comunidad: solo el administrador. El giro también lo cambia el director (v71).
const esAdmin = () => ['company_admin', 'super_admin'].includes(est.rol);
const editaGiro = () => ['company_admin', 'director', 'super_admin'].includes(est.rol);
const editaFuentes = () => ['company_admin', 'director', 'super_admin'].includes(est.rol);
// Con giro "Otro" se muestra la categoría que escribió el negocio (v58).
const etiquetaGiro = () => (est.industria === 'otro' && est.giroOtro) ? est.giroOtro : (GIROS[est.industria] ?? est.industria);

// Selector del giro de la empresa. Al elegir "Otro" aparece un campo para
// escribir la categoría y se guarda con el botón (o Enter).
function editorGiro() {
  const sel = est.giroBorrador ?? est.industria ?? '';
  return `<div class="giro-editor">
    <select data-accion-cambio="giro-empresa" aria-label="Giro de tu negocio"><option value="">Elegir…</option>${Object.entries(GIROS).map(([k, t]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${t}</option>`).join('')}</select>
    ${sel === 'otro' ? `<input type="text" data-giro-otro maxlength="60" placeholder="Escribe tu giro, p. ej. Veterinaria" aria-label="Escribe tu giro" value="${s(est.giroOtro ?? '')}">
      <button class="btn-auto" data-accion="guardar-giro-otro">Guardar</button>` : ''}
    ${est.industria ? '<button class="mi-actualizar" data-accion="cancelar-giro">Cancelar</button>' : ''}
  </div>`;
}

async function guardarGiro(giro, otro = null) {
  const { error } = await est.supabase.rpc('set_company_industry', { p_company_id: est.companyId, p_industry: giro, p_other: otro });
  if (error) { showToast(error.message, 'error'); return; }
  const cambio = giro !== est.industria || (otro ?? null) !== (est.giroOtro ?? null);
  est.industria = giro;
  est.giroOtro = giro === 'otro' ? otro : null;
  est.editandoGiro = false;
  est.giroBorrador = null;
  if (!cambio) { pintar(); return; }
  showToast(`Giro guardado: ${etiquetaGiro()}. Buscando hashtags para tu giro…`);
  pintar();
  if (editaFuentes()) await recalcularHashtags(true);
}

// Hashtags de Instagram sugeridos por giro (v50; el admin puede cambiarlos).
const SUGERENCIAS = {
  restaurante: ['restaurante', 'comidamexicana', 'foodiemexico'],
  cafeteria: ['cafeteria', 'cafedeespecialidad', 'coffeetime'],
  retail: ['tiendaenlinea', 'outfitdeldia', 'emprendedoresmexicanos'],
  belleza: ['salondebelleza', 'unasacrilicas', 'maquillajeprofesional'],
  servicios: ['emprendedoresmexicanos', 'negociolocal'],
  salud: ['saludybienestar', 'nutricion'],
  educacion: ['educacion', 'cursosonline'],
  inmobiliaria: ['bienesraices', 'casaenventa'],
  automotriz: ['tallermecanico', 'autosmexico'],
  bar: ['bar', 'mixologia', 'cocteles'],
  hotel: ['hotel', 'hotelboutique', 'viajesmexico'],
  otro: ['negociolocal', 'emprendedoresmexicanos'],
};
// Fuentes por empresa (v56; antes 8). La base lo valida igual.
const MAX_FUENTES = 20;
const FUENTE = { instagram_hashtag: '#', instagram_cuenta: '📸', youtube_busqueda: '▶ YouTube' };
const fmt = n => (n == null ? '—' : Number(n).toLocaleString('es-MX', { maximumFractionDigits: 1 }));
const compacto = n => (n == null ? '—' : Number(n).toLocaleString('es-MX', { notation: 'compact', maximumFractionDigits: 1 }));
const GRUPOS_HASH = [['', 'Todos'], ['industria', 'Industria'], ['micronicho', 'Micro nichos'], ['complementarios', 'Complementarios'], ['tendencias', 'Tendencias del momento'],
  ['estacionales', 'Estacionales'], ['geograficos', 'Geográficos'], ['emergentes', 'Emergentes']];
// Hashtag Opportunities (v59). "Alta Conversión" se llama "Alto rendimiento
// comprobado" por decisión del PO: no se miden ventas.
const ETIQUETAS = { rendimiento: ['🏆', 'Alto rendimiento comprobado'], emergente: ['🚀', 'Oportunidad Emergente'], acelerada: ['🔥', 'Tendencia Acelerada'],
  constante: ['📈', 'Crecimiento Constante'], saturado: ['⚠️', 'Saturado'], sobreutilizado: ['❌', 'Sobreutilizado'] };

export async function renderInspiracion(supabase, companyId, idCont) {
  Object.assign(est, { supabase, companyId: Number(companyId), cont: document.getElementById(idCont) });
  if (!est.cont) return;
  if (!est.cont.dataset.enlazado) {
    est.cont.addEventListener('click', manejarClic);
    est.cont.addEventListener('change', manejarCambio);
    est.cont.addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.target.matches?.('[data-giro-otro]')) { e.preventDefault(); guardarGiroOtro(e.target.closest('.giro-editor')); }
    });
    est.cont.dataset.enlazado = '1';
  }
  await cargar();
}

async function cargar() {
  const sb = est.supabase;
  const [{ data: rol }, { data: empresa }, { data: terminos }, { data: aceptacion }] = await Promise.all([
    sb.rpc('my_role'),
    sb.from('companies').select('industry, industry_other, city, state').eq('id', est.companyId).maybeSingle(),
    sb.from('platform_terms').select('id, version, title, body, published_at').order('published_at', { ascending: false }).limit(1).maybeSingle(),
    sb.from('company_terms_acceptance').select('terms_id, accepted_at').eq('company_id', est.companyId),
  ]);
  est.rol = rol;
  est.industria = empresa?.industry ?? null;
  est.giroOtro = empresa?.industry_other ?? null;
  est.ciudad = [empresa?.city, empresa?.state].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(', ') || null;
  est.terminos = terminos ?? null;
  est.aceptados = Boolean(terminos && (aceptacion ?? []).some(a => a.terms_id === terminos.id));
  await cargarExternas();
  await cargarItems();
}

// Tendencias externas (fase 3, v49).
async function cargarExternas() {
  const sb = est.supabase;
  await cargarVerdes(sb, est.companyId);
  const [{ data: fuentes }, { data: tendencias }, { data: hashtags }, { data: corridas }, { data: feed }] = await Promise.all([
    sb.from('trend_sources').select('id, kind, value, active, last_error, last_run_at').eq('company_id', est.companyId).order('created_at'),
    sb.from('external_trends').select('id, platform, author, title, title_es, thumbnail_url, url, published_at, metrics, engagement, per_day, score, analysis')
      .eq('company_id', est.companyId).is('hidden_at', null).order('score', { ascending: false }).limit(20),
    sb.from('hashtag_recommendations').select('tag, capa, grupo, motivo, relevancia, compatibilidad, popularidad, tendencia, crecimiento, nivel_tendencia, viral_n, geo, aprendizaje, score, categoria, medido, evidencia, computed_at, oportunidad, competencia, engagement_reciente, etiqueta, prob_crecimiento, confianza, semanas_historia, velocidad, competencia_pts, emergente, emergente_confianza, prob_7d, confianza_7d, prob_90d, confianza_90d')
      .eq('company_id', est.companyId).order('score', { ascending: false }),
    sb.from('hashtag_runs').select('created_at, trigger, propuestas, medidos, usados_semana, aviso, error')
      .eq('company_id', est.companyId).order('created_at', { ascending: false }).limit(1),
    sb.from('hashtag_opportunity_feed').select('id, semana, tema, formato, palabras_clave, hashtags, idea, posts_analizados, interacciones_promedio, crecimiento, confianza')
      .eq('company_id', est.companyId).order('semana', { ascending: false }).order('posts_analizados', { ascending: false }).limit(12),
  ]);
  // Solo el feed de la semana más reciente.
  est.feed = (feed ?? []).filter(f => f.semana === feed[0].semana);
  est.hashtags = hashtags ?? [];
  est.hashtagRun = (corridas ?? [])[0] ?? null;
  est.fuentes = fuentes ?? [];
  est.tendencias = tendencias ?? [];
  traducirSiFalta();
}

// Títulos en otro idioma (v51): si alguna de las visibles aún no tiene
// traducción, se pide a la función (una vez por sesión si falla) y se
// vuelve a pintar.
let _traduccionPedida = false;
async function traducirSiFalta() {
  if (_traduccionPedida || !est.tendencias.some(t => t.title?.trim() && !t.title_es)) return;
  _traduccionPedida = true;
  const { data, error } = await est.supabase.functions.invoke('tendencias', { body: { action: 'traducir', company_id: est.companyId } });
  if (error || !data?.traducidas) return;
  const { data: filas } = await est.supabase.from('external_trends').select('id, title_es')
    .in('id', est.tendencias.map(t => t.id));
  const porId = new Map((filas ?? []).map(f => [f.id, f.title_es]));
  est.tendencias.forEach(t => { if (porId.get(t.id)) t.title_es = porId.get(t.id); });
  // Si después de quitar o actualizar aparecen nuevas sin traducir, se vuelve a pedir.
  _traduccionPedida = false;
  if (est.tendencias.some(t => t.title?.trim() && !t.title_es)) _traduccionPedida = true;
  pintar();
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
    partes.push(editaGiro()
      ? `<div class="mi-aviso" style="margin:0 0 8px;">Elige el <strong>giro de tu empresa</strong> para que la inspiración y las versiones adaptadas te correspondan:
          ${editorGiro()}</div>`
      : '<p class="mi-aviso" style="margin:0 0 8px;">El administrador o el director aún no eligen el giro de la empresa.</p>');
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
      <button class="cm-link" style="color:var(--indigo,#6D28D9);" data-accion="ver-terminos">Ver términos</button>
      ${esAdmin() ? '<button class="cm-link" data-accion="salir">Dejar de participar</button>' : ''}</p>`);
  }
  return partes.join('');
}

// Pestañas (v52): 🏆 Lo Mejor de MAHP · 🔥 Tendencias externas · 🔮 Contenido Predictivo.
const PESTANAS = [['mahp', '🏆 Lo Mejor de MAHP'], ['externas', '🔥 Tendencias externas'], ['predictivo', '🔮 Contenido Predictivo']];
const pestanaGuardada = () => { try { return localStorage.getItem('mahp-insp-pestana'); } catch { return null; } };
function pestanaActual() {
  const p = est.pestana ?? pestanaGuardada();
  return PESTANAS.some(([k]) => k === p) ? p : 'predictivo';
}

function barraPestanas(actual) {
  return `<div class="insp-tabs" role="tablist" aria-label="Inspiración">${PESTANAS.map(([k, t]) =>
    `<button type="button" role="tab" class="insp-tab" data-accion="pestana" data-pestana="${k}" aria-selected="${actual === k}">${t}</button>`).join('')}</div>`;
}

function pintar() {
  const actual = pestanaActual();
  if (actual === 'predictivo') {
    // El panel predictivo se monta una vez; los repintados de las otras
    // pestañas no lo recargan.
    if (est.cont.querySelector('#insp-predictivo')) return;
    est.cont.innerHTML = `${barraPestanas(actual)}<div id="insp-predictivo"></div>`;
    renderPredictivo(est.supabase, est.companyId, est.rol, est.cont.querySelector('#insp-predictivo'));
    return;
  }
  est.cont.innerHTML = `
    ${barraPestanas(actual)}
    ${actual === 'mahp' ? avisos() : ''}
    <div class="insp-cols insp-una${actual === 'externas' ? ' insp-completa' : ''}">
      <section class="insp-col" ${actual === 'mahp' ? '' : 'hidden'}>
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
      <section class="insp-col" ${actual === 'externas' ? '' : 'hidden'}>
        <div class="hash-grid"><div class="hash-principal">${columnaExterna()}</div>${panelHashtags()}</div>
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

// ── 🔥 Tendencias externas (fase 3) ──────────────────────────────
function nivelTendencia(score) {
  if (score == null) return ['Sin comparar', 'badge-slate'];
  if (score >= 80) return ['🟢 Muy alta', 'badge-green'];
  if (score >= 50) return ['🟡 Media', 'badge-amber'];
  return ['🔴 Baja', 'badge-red'];
}

function columnaExterna() {
  const fuentes = est.fuentes;
  const sugeridas = (SUGERENCIAS[est.industria] ?? SUGERENCIAS.otro)
    .filter(q => !fuentes.some(f => f.kind === 'instagram_hashtag' && f.value.replace(/^#/, '').toLowerCase() === q));
  const chip = f => `<span class="insp-fuente ${f.last_error ? 'insp-fuente-error' : ''}" title="${s(f.last_error ?? (f.last_run_at ? `Actualizada ${new Date(f.last_run_at).toLocaleString('es-MX')}` : 'Aún sin consultar'))}">
      ${FUENTE[f.kind] ?? ''}${f.kind === 'instagram_hashtag' ? '' : ' '}${s(f.kind === 'instagram_hashtag' ? f.value.replace(/^#/, '') : f.value)}${f.last_error ? ' ⚠️' : ''}
      ${editaFuentes() ? `<button class="cm-link" data-accion="quitar-fuente" data-id="${f.id}" aria-label="Quitar fuente">✕</button>` : ''}</span>`;
  const errores = fuentes.filter(f => f.last_error);
  return `
    <div class="insp-col-cab"><h3>🔥 Tendencias externas</h3>
      ${editaFuentes() && fuentes.length ? '<button class="mi-actualizar" data-accion="actualizar-externas">↻ Actualizar</button>' : ''}</div>
    <div class="insp-fuentes">${fuentes.map(chip).join('') || '<span class="mi-tile-nota">Aún no sigues ninguna fuente.</span>'}</div>
    ${fuentes.length ? `<p class="mi-tile-nota">${fuentes.length} de ${MAX_FUENTES} fuentes. Instagram permite consultar 30 hashtags distintos por semana: si quitas y agregas muchos en pocos días, los nuevos pueden esperar hasta la semana siguiente.</p>` : ''}
    ${errores.length ? `<p class="mi-tile-nota" style="color:#c2410c;">⚠️ ${errores.map(f => `${s(f.value)}: ${s(f.last_error)}`).join(' · ')}</p>` : ''}
    ${editaFuentes() ? `<div class="mi-filtros" style="margin:6px 0;">
        <select id="insp-tipo-fuente" style="margin:0; width:auto;"><option value="instagram_hashtag"># Hashtag de Instagram</option><option value="instagram_cuenta">📸 Cuenta de Instagram</option><option value="youtube_busqueda">▶ Búsqueda en YouTube Shorts</option></select>
        <input type="text" id="insp-valor-fuente" maxlength="80" placeholder="p. ej. #cafeteria, @cuenta o una búsqueda" style="margin:0; width:auto; min-width:180px;">
        <button class="mi-actualizar" data-accion="agregar-fuente">Agregar</button>
      </div>
      ${sugeridas.length && fuentes.length < MAX_FUENTES && !est.hashtags.length ? `<div class="mi-tile-nota">Hashtags sugeridos para tu giro: ${sugeridas.map(q => `<button class="cm-link" style="color:var(--indigo,#6D28D9);" data-accion="sugerencia" data-q="${s(q)}">+ #${s(q)}</button>`).join(' ')}</div>` : ''}` : ''}
    ${feedOportunidades()}
    ${est.tendencias.length ? `<div class="insp-lista" style="margin-top:8px;">${est.tendencias.map(tarjetaExterna).join('')}</div>`
      : `<p class="mi-rango">${fuentes.length ? 'Sin resultados todavía: pulsa ↻ Actualizar o espera la actualización diaria.' : 'Agrega búsquedas de YouTube o cuentas de Instagram de referencia para ver qué está funcionando.'}</p>`}
    <p class="mi-tile-nota">Contenido público con más interacción de los <strong>hashtags de Instagram</strong> de tu giro (búsqueda oficial de Instagram; requiere la aprobación de Meta "Instagram Public Content Access"), de las cuentas de Instagram que elijas y, opcional, de YouTube Shorts. Instagram no da visualizaciones ni autor del contenido por hashtag; por eso la comparación con lo normal de su cuenta solo sale en las cuentas que agregues con 📸. Los buscadores de Facebook y TikTok no permiten acceso a apps.</p>`;
}

// 🚀 Opportunity Feed (v74): temas del contenido destacado de los hashtags
// medidos. Solo el resumen; los números los calcula el servidor.
function feedOportunidades() {
  if (!est.feed.length) {
    return est.hashtags.length ? `<section class="feed-op"><h4 class="hash-bloque-tit">🚀 Opportunity Feed</h4>
      <p class="mi-tile-nota">Aparece después de la siguiente medición de hashtags con Instagram (cada lunes o con ↻ en Hashtag Opportunities): la IA agrupa por tema las publicaciones destacadas.</p></section>` : '';
  }
  const semana = new Date(`${est.feed[0].semana}T12:00:00`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
  return `<section class="feed-op" aria-label="Opportunity Feed">
    <h4 class="hash-bloque-tit">🚀 Opportunity Feed <small>semana del ${s(semana)}</small></h4>
    <div class="feed-grid">${est.feed.map(tarjetaFeed).join('')}</div>
    <p class="mi-tile-nota">Temas que se repiten en las publicaciones destacadas de los hashtags de tu giro. Crecimiento = velocidad de esos hashtags contra la semana anterior. Instagram no da vistas, audio ni el engagement en % por hashtag; se muestran interacciones (me gusta + comentarios).</p>
  </section>`;
}

function tarjetaFeed(f) {
  const abierto = est.feedAbiertos.has(f.id);
  const dato = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
  return `<article class="feed-card">
    <p class="feed-kicker">🚀 Oportunidad detectada</p>
    <h5 class="feed-tema">${s(f.tema)}</h5>
    <dl class="hash-datos hash-datos-2">
      ${dato('Industria', s(etiquetaGiro()))}
      ${dato('Formato', s(f.formato))}
      ${dato('Posts analizados', f.posts_analizados)}
      ${dato('Interacciones prom.', compacto(f.interacciones_promedio))}
      ${dato('Crecimiento', f.crecimiento != null ? `<span class="${f.crecimiento >= 0 ? 'hash-sube' : 'hash-baja-txt'}">${pct(f.crecimiento)}</span>` : '<small>Sin semana anterior</small>')}
      ${dato('Confianza', s(f.confianza))}
    </dl>
    <button class="btn-auto feed-explorar" data-accion="feed-explorar" data-id="${f.id}" aria-expanded="${abierto}">${abierto ? 'Ocultar' : '🔎 Explorar tendencia'}</button>
    ${abierto ? `<div class="hash-detalle">
      ${f.idea ? `<p><strong>Idea para ti:</strong> ${s(f.idea)}</p>` : ''}
      ${f.palabras_clave?.length ? `<p><strong>Palabras clave:</strong> ${f.palabras_clave.map(s).join(' · ')}</p>` : ''}
      ${f.hashtags?.length ? `<p><strong>Hashtags:</strong> ${f.hashtags.map(h => `<a href="https://www.instagram.com/explore/tags/${encodeURIComponent(h)}/" target="_blank" rel="noopener noreferrer">#${s(h)}</a>`).join(' ')}</p>` : ''}
      <p class="mi-tile-nota">Confianza: Alta con 15 o más publicaciones del tema, Media con 6 o más, Baja con menos.</p>
    </div>` : ''}
  </article>`;
}

/** Cuántas veces lo normal de su propia cuenta (mediana de sus otras publicaciones, la calcula el servidor). */
function contraSuCuenta(t) {
  const m = t.metrics ?? {};
  if (t.platform !== 'instagram' || !String(t.author ?? '').startsWith('@')) return '';
  if (!m.account_median) return '<p class="mi-tile-nota">Sin comparación con su cuenta: hacen falta me gusta visibles y al menos 5 publicaciones más.</p>';
  const veces = ((m.likes ?? 0) + (m.comments ?? 0)) / m.account_median;
  const [clase, icono, texto] = veces >= 2 ? ['alta', '🚀', 'muy por arriba de lo normal'] : veces >= 1.2 ? ['alta', '↑', 'por arriba de lo normal'] : veces >= 0.8 ? ['media', '≈', 'lo normal'] : ['baja', '↓', 'por debajo de lo normal'];
  const nueva = t.published_at && Date.now() - Date.parse(t.published_at) < 48 * 3600_000;
  return `<div class="contra-cuenta ${clase}"><strong>${icono} ${veces.toLocaleString('es-MX', { maximumFractionDigits: 1 })}×</strong> <span>${texto} en ${s(t.author)}</span>
    <small>Lo normal: ${fmt(Math.round(m.account_median))} interacciones (mediana de otras ${fmt(m.account_posts)} publicaciones).${nueva ? ' Tiene menos de 48 h: todavía puede subir.' : ''}</small></div>`;
}

function tarjetaExterna(t) {
  const m = t.metrics ?? {};
  const [nivel, clase] = nivelTendencia(t.score);
  const a = t.analysis;
  return `<article class="insp-card">
    <div class="mi-post-img insp-img" data-src="${s(t.thumbnail_url ?? '')}">${t.thumbnail_url ? '' : `<span class="insp-sin-img">🎬 Video<br><small>Instagram no da su portada</small></span>`}<span class="insp-score" style="background:${t.score >= 80 ? '#0f7a3d' : t.score >= 50 ? '#b45309' : '#c2410c'};">${t.score ?? '—'}</span></div>
    <div class="insp-cuerpo">
      <div class="cm-badges"><span class="badge badge-slate">${t.platform === 'youtube' ? '▶ YouTube Shorts' : '📸 Instagram'}</span><span class="badge ${clase}">${nivel}</span></div>
      <div style="font-weight:600; font-size:13px;">${s((t.title_es || t.title || '').slice(0, 160) || '(sin texto)')}</div>
      ${t.title_es && t.title && t.title_es.trim() !== t.title.trim()
        ? `<details class="mi-tile-nota insp-original"><summary>Ver texto original</summary>${s(t.title.slice(0, 300))}</details>` : ''}
      <div class="mi-tile-nota">${s(t.author ?? '')}${t.published_at ? ` · ${s(new Date(t.published_at).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }))}` : ''}</div>
      <div class="cm-mets">
        <div class="cm-met"><span>Visualizaciones</span><strong ${m.views == null ? 'title="La plataforma no lo da"' : ''}>${fmt(m.views)}</strong></div>
        <div class="cm-met"><span>Me gusta</span><strong>${fmt(m.likes)}</strong></div>
        <div class="cm-met"><span>Comentarios</span><strong>${fmt(m.comments)}</strong></div>
        <div class="cm-met"><span>Engagement</span><strong>${t.engagement == null ? '—' : `${fmt(t.engagement)}%`}</strong></div>
        <div class="cm-met"><span>${t.platform === 'youtube' ? 'Visualizaciones/día' : 'Interacciones/día'}</span><strong>${fmt(t.per_day)}</strong></div>
      </div>
      ${contraSuCuenta(t)}
      <div class="cm-acciones" style="margin-top:0;">
        ${a ? '' : `<button class="btn-auto insp-btn" data-accion="analizar-externa" data-id="${t.id}">🔎 Analizar por qué funciona</button>`}
        ${t.url ? `<a class="mi-actualizar" href="${s(t.url)}" target="_blank" rel="noopener noreferrer">Ver ${t.platform === 'youtube' ? 'en YouTube' : 'en Instagram'} ↗</a>` : ''}
        ${editaFuentes() ? `<button class="mi-actualizar insp-quitar" data-accion="ocultar-externa" data-id="${t.id}" title="Quitar de la lista: no tiene que ver con lo que buscamos">🗑️ Quitar</button>` : ''}
      </div>
      ${a ? `<div class="insp-adaptacion">
        ${[['Por qué funciona', a.por_que], ['Patrón', a.patron], ['Emoción', a.emocion], ['Gatillo psicológico', a.gatillo], ['Formato', a.formato], ['Dificultad de producir', a.dificultad], ['Idea para tu negocio', a.idea]]
          .filter(([, v]) => v).map(([k, v]) => `<div class="insp-campo"><div class="mi-tile-titulo">${k}</div><div>${s(v)}</div></div>`).join('')}
      </div>` : ''}
    </div>
  </article>`;
}

// ── #️⃣ Hashtags recomendados (v55 → v57, RFC-003) ────────────────
// Clasificación del PO (2026-12-08): 95 / 80 / 65 / 50.
function claseHash(score) {
  return score >= 95 ? 'hash-excelente' : score >= 80 ? 'hash-muy-alta' : score >= 65 ? 'hash-alta' : score >= 50 ? 'hash-media' : 'hash-baja';
}
const tagFuente = v => String(v ?? '').trim().replace(/^#+/, '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '');
// Recomendaciones calculadas antes de v57 traen capa en vez de grupo.
const grupoDe = h => h.grupo ?? ({ 1: 'industria', 2: 'complementarios', 3: 'estacionales' }[h.capa] ?? 'industria');
const pct = n => `${n > 0 ? '+' : ''}${n} %`;

function accionesHashtag(h) {
  const siguiendo = est.fuentes.some(f => f.kind === 'instagram_hashtag' && tagFuente(f.value) === tagFuente(h.tag));
  const lleno = est.fuentes.length >= MAX_FUENTES;
  const abierto = est.hashAbiertos.has(h.tag);
  return `<div class="hash-acciones">
      <button class="pred-link" data-accion="hash-detalle" data-tag="${s(h.tag)}" aria-expanded="${abierto}">${abierto ? 'Ocultar' : '¿Por qué?'}</button>
      ${editaFuentes() ? (siguiendo ? '<span class="badge badge-green">✓ Siguiendo</span>'
        : `<button class="mi-actualizar hash-agregar${lleno ? ' hash-lleno' : ''}" data-accion="agregar-hashtag" data-tag="${s(h.tag)}">+ Agregar</button>`) : ''}
    </div>`;
}

// Aprendizaje continuo (v76): cómo le fue a la empresa con el hashtag.
function usoPropio(ev) {
  if (!ev.propias_n) return '';
  const extra = [ev.propias_vistas != null ? `${compacto(ev.propias_vistas)} reproducciones promedio` : null,
    ev.propias_tasa != null ? `tasa de interacción de ${fmt(ev.propias_tasa)} %` : null,
    ev.propias_indice != null ? `índice ${ev.propias_indice} de 100 frente a tus otras publicaciones` : null].filter(Boolean);
  return `<p class="mi-tile-nota">🧠 Lo usaste en ${ev.propias_n} publicación(es)${extra.length ? `: ${extra.join(', ')}` : ''}. ${ev.propias_n >= 3 ? 'Ya cuenta en tu score (±10) y se actualiza cada día.' : 'Con 3 publicaciones empieza a contar en tu score.'}</p>`;
}

// Hashtag Opportunities (v59 → v72). Clasificación del PO (2026-12-13).
const CLASE_OP = { Excelente: ['🟢', 'Oportunidad Excelente'], Alta: ['🔥', 'Oportunidad Alta'], Media: ['📈', 'Oportunidad Media'],
  Vigilar: ['⚠️', 'Vigilar'], Saturado: ['❌', 'Saturado'] };
const claseOp = n => (n >= 95 ? 'Excelente' : n >= 80 ? 'Alta' : n >= 65 ? 'Media' : n >= 50 ? 'Vigilar' : 'Saturado');
// Filas anteriores a v72 traen la competencia en 4 niveles.
const nivelComp = c => (c === 'Muy alta' ? 'Extrema' : c);
const esSaturado = h => h.oportunidad != null && (h.oportunidad < 50 || nivelComp(h.competencia) === 'Extrema');
const velocidadDe = h => h.velocidad ?? h.crecimiento;
const MAX_BLOQUE = 5;

function filaOportunidad(h) {
  const ev = h.evidencia ?? {};
  const abierto = est.hashAbiertos.has(h.tag);
  const [emoji, texto] = ETIQUETAS[h.etiqueta] ?? [];
  const compat = ev.compatibilidad_op ?? h.compatibilidad ?? h.relevancia;
  const vel = velocidadDe(h);
  const [cEmoji, cTexto] = CLASE_OP[claseOp(h.oportunidad)];
  const factores = [['Compatibilidad', compat, '35 %'], ['Crecimiento', ev.crecimiento_pts, '30 %'], ['Engagement promedio', h.engagement_reciente, '20 %'],
    ['Competencia (inversa)', ev.competencia_inv, '15 %']];
  const lista = factores.map(([k, v, w]) => `<li><span>${k} <small>(${w})</small></span><strong>${v == null ? 'sin dato' : v}</strong></li>`).join('');
  // Motor predictivo (v75): 7, 30 y 90 días.
  const horizontes = [[7, h.prob_7d, h.confianza_7d], [30, h.prob_crecimiento, h.confianza], [90, h.prob_90d, h.confianza_90d]];
  const semanas = h.semanas_historia ?? 1;
  const pred = h.prob_crecimiento != null
    ? `🔮 Probabilidad de crecimiento: ${horizontes.map(([d, p, c]) => p != null
        ? `<span title="Confianza ${s(c ?? '')}">${d} días <strong>${p} %</strong> <small>(${s(c ?? '')})</small></span>`
        : `<span title="Necesita 12 semanas de historia">${d} días <small>${Math.min(semanas, 11)}/12 sem.</small></span>`).join(' · ')}`
    : `🔮 Reuniendo historia (${Math.min(semanas, 3)} de 4 semanas) para estimar su crecimiento`;
  const partes = [ev.crec_publicaciones != null ? `publicaciones nuevas en 24 h ${pct(ev.crec_publicaciones)}` : null,
    ev.crec_interacciones != null ? `interacciones ${pct(ev.crec_interacciones)}` : null].filter(Boolean);
  return `<li class="hash-fila">
    <div class="hash-fila-cab">
      <span class="hash-tag${atributosVerde(h.tag, est.verdes)}">${emoji ? `${emoji} ` : ''}#${s(h.tag)}</span>
      <span class="hash-score ${claseHash(h.oportunidad)}" title="Opportunity Score de 0 a 100: ${cTexto}">${h.oportunidad} · ${cEmoji} ${cTexto.replace('Oportunidad ', '')}</span>
    </div>
    ${texto ? `<span class="hash-etiqueta hash-et-${h.etiqueta}">${texto}</span>` : ''}
    <dl class="hash-datos hash-datos-2">
      <div><dt>Compatibilidad</dt><dd>${compat} %</dd></div>
      <div><dt>Crecimiento</dt><dd>${vel != null ? `<span class="${vel >= 0 ? 'hash-sube' : 'hash-baja-txt'}">${pct(vel)}</span>` : '<small>Sin semana anterior</small>'}</dd></div>
      <div><dt>Competencia <small>(estimada)</small></dt><dd>${h.competencia ? s(nivelComp(h.competencia)) : '—'}</dd></div>
      <div><dt>Tendencia</dt><dd>${h.nivel_tendencia ? s(h.nivel_tendencia) : '—'}</dd></div>
    </dl>
    <p class="hash-pred">${pred}</p>
    ${accionesHashtag(h)}
    ${abierto ? `<div class="hash-detalle">
      ${h.motivo ? `<p>${s(h.motivo)}</p>` : ''}
      <p class="hash-det-tit">Opportunity Score ${h.oportunidad}</p><ul class="hash-comp">${lista}
        ${h.aprendizaje ? `<li><span>Ajuste por tus resultados</span><strong>${h.aprendizaje > 0 ? '+' : ''}${h.aprendizaje}</strong></li>` : ''}</ul>
      ${partes.length ? `<p class="mi-tile-nota">Velocidad de tendencia ${pct(vel)} = ${partes.join(' + ')}, contra la semana anterior. Instagram no da vistas por hashtag.</p>` : ''}
      ${compat > (h.compatibilidad ?? compat) ? `<p class="mi-tile-nota">Incluye +${compat - h.compatibilidad} de compatibilidad porque nombra tu ciudad o estado.</p>` : ''}
      ${ev.mediana_recientes != null ? `<p class="mi-tile-nota">Una publicación reciente con este hashtag obtiene unas ${compacto(ev.mediana_recientes)} interacciones.</p>` : ''}
      <p class="mi-tile-nota">Competencia estimada${h.competencia_pts != null ? ` (${h.competencia_pts} de 100)` : ''}: Instagram no da el total de publicaciones de un hashtag. Se calcula con las publicaciones nuevas en 24 h (${ev.nuevas_24h >= 50 ? '50 o más' : ev.nuevas_24h ?? '—'}) y las interacciones que se necesitan para entrar a las destacadas (${compacto(ev.p25_interacciones ?? ev.mediana_interacciones)}).</p>
      ${h.prob_crecimiento != null ? `<p class="mi-tile-nota">La probabilidad sale de ${h.semanas_historia} semanas de interacciones: cuánto y qué tan parejo ha crecido. A 7 y 30 días necesita 4 semanas de historia; a 90 días, 12. Cada predicción se guarda y se compara con lo que pasó. Es una estimación, no una garantía.</p>` : ''}
      ${usoPropio(ev)}
      ${ev.industria_empresas >= 3 ? `<p class="mi-tile-nota">En ${ev.industria_empresas} negocios de tu giro de la comunidad MAHP rinde un índice promedio de ${ev.industria_indice}.</p>` : ''}
    </div>` : ''}
  </li>`;
}

// Tarjeta del Early Trend Detector (v72).
function alertaEmergente(h) {
  const ev = h.evidencia ?? {};
  const vel = velocidadDe(h);
  return `<li class="hash-fila hash-alerta">
    <div class="hash-fila-cab"><span class="hash-tag${atributosVerde(h.tag, est.verdes)}">🚨 #${s(h.tag)}</span>
      <span class="hash-score ${claseHash(h.oportunidad)}" title="Opportunity Score">${h.oportunidad}</span></div>
    <dl class="hash-datos hash-datos-2">
      <div><dt>Compatibilidad</dt><dd>${ev.compatibilidad_op ?? h.compatibilidad}</dd></div>
      <div><dt>Crecimiento</dt><dd><span class="hash-sube">${pct(vel)}</span></dd></div>
      <div><dt>Competencia</dt><dd>${s(nivelComp(h.competencia) ?? '—')}</dd></div>
      <div><dt>Confianza</dt><dd>${s(h.emergente_confianza ?? '—')}</dd></div>
    </dl>
    ${accionesHashtag(h)}
    ${est.hashAbiertos.has(h.tag) ? `<div class="hash-detalle">
      ${h.motivo ? `<p>${s(h.motivo)}</p>` : ''}
      <p class="mi-tile-nota">Cumple las 4 condiciones: compatibilidad mayor a 75, crecimiento mayor a 30 %, competencia menor a 50 de 100${h.competencia_pts != null ? ` (${h.competencia_pts})` : ''} y engagement por encima del promedio de los hashtags medidos de tu giro.</p>
      <p class="mi-tile-nota">Confianza: Alta con crecimiento de publicaciones e interacciones, 20 o más destacadas y 3 semanas de historia; Media con 9 o más destacadas; Baja con menos datos.</p>
    </div>` : ''}
  </li>`;
}

// Fila corta del bloque de saturados.
function filaSaturado(h) {
  const comp = nivelComp(h.competencia);
  const motivo = comp === 'Extrema' ? 'competencia extrema: tu publicación se pierde entre muchas'
    : (h.compatibilidad ?? 0) < 60 ? 'poca relación con tu giro' : 'score de oportunidad bajo';
  return `<li class="hash-fila hash-fila-corta">
    <div class="hash-fila-cab"><span class="hash-tag">❌ #${s(h.tag)}</span><span class="hash-score hash-baja">${h.oportunidad}</span></div>
    <p class="hash-pred">Evitar: ${motivo}${comp ? ` · Competencia ${s(comp)}` : ''}</p>
  </li>`;
}

function bloque(id, titulo, ayuda, items, pintarFila, vacio) {
  const abierto = est.bloquesAbiertos.has(id);
  const visibles = abierto ? items : items.slice(0, MAX_BLOQUE);
  return `<section class="hash-bloque" aria-label="${s(titulo)}">
    <h4 class="hash-bloque-tit">${titulo} <small>${items.length}</small></h4>
    ${ayuda ? `<p class="mi-tile-nota">${ayuda}</p>` : ''}
    ${items.length ? `<ol class="hash-lista">${visibles.map(pintarFila).join('')}</ol>` : `<p class="mi-rango">${vacio}</p>`}
    ${items.length > MAX_BLOQUE ? `<button class="pred-link" data-accion="hash-bloque" data-bloque="${id}">${abierto ? 'Ver menos' : `Ver los ${items.length}`}</button>` : ''}
  </section>`;
}

function vistaBloques() {
  const conScore = est.hashtags.filter(h => h.oportunidad != null).sort((a, b) => b.oportunidad - a.oportunidad);
  const hayCrecimiento = conScore.some(h => velocidadDe(h) != null);
  const oportunidades = conScore.filter(h => !esSaturado(h) && h.oportunidad >= 65);
  const emergentes = conScore.filter(h => h.emergente).sort((a, b) => velocidadDe(b) - velocidadDe(a));
  const saturados = conScore.filter(esSaturado).sort((a, b) => a.oportunidad - b.oportunidad);
  const lista = est.hashtags.filter(h => !est.grupo || grupoDe(h) === est.grupo);
  const recomendados = [...lista.filter(h => h.medido), ...lista.filter(h => !h.medido)].filter(h => !esSaturado(h));
  const utiles = est.hashtags.filter(h => !esSaturado(h));
  const cuenta = g => utiles.filter(h => grupoDe(h) === g).length;
  const sinMedir = est.hashtags.length - conScore.length;
  est.verdes = mejores(utiles.map(h => h.tag));
  return `
    ${est.verdes.size ? `<p class="hash-verdes">${hashtagsHtml(utiles.filter(h => est.verdes.has(tagFuente(h.tag))).map(h => h.tag))}</p>` : ''}
    ${bloque('oportunidades', '🚀 Oportunidades detectadas', 'Opportunity Score de 65 o más y sin saturar, de mayor a menor.', oportunidades, filaOportunidad,
      conScore.length ? 'Ningún hashtag medido llega a 65 esta semana.' : 'Aún no hay hashtags medidos con Instagram. Se miden cada lunes o con ↻.')}
    ${bloque('emergentes', '🚨 Tendencias emergentes', '', emergentes, alertaEmergente,
      hayCrecimiento ? 'Ningún hashtag cumple hoy las 4 condiciones del detector.' : 'El detector necesita dos semanas de mediciones para calcular el crecimiento; aparecerán desde la próxima actualización semanal.')}
    <section class="hash-bloque" aria-label="Recomendados para tu industria">
      <h4 class="hash-bloque-tit">🏆 Recomendados para ${s(etiquetaGiro())} <small>${recomendados.length}</small></h4>
      <div class="hash-grupos" role="group" aria-label="Grupo">${GRUPOS_HASH.map(([g, t]) => {
        const n = g ? cuenta(g) : utiles.length;
        return `<button class="hash-grupo" data-accion="hash-grupo" data-grupo="${g}" aria-pressed="${est.grupo === g}" ${g && !n ? 'disabled' : ''}>${t} <small>${n}</small></button>`;
      }).join('')}</div>
      ${recomendados.length ? `<ol class="hash-lista">${(est.bloquesAbiertos.has('recomendados') ? recomendados : recomendados.slice(0, MAX_BLOQUE)).map(filaHashtag).join('')}</ol>` : '<p class="mi-rango">Sin hashtags en este grupo.</p>'}
      ${recomendados.length > MAX_BLOQUE ? `<button class="pred-link" data-accion="hash-bloque" data-bloque="recomendados">${est.bloquesAbiertos.has('recomendados') ? 'Ver menos' : `Ver los ${recomendados.length}`}</button>` : ''}
    </section>
    ${bloque('saturados', '⚠️ Hashtags saturados', 'Conviene evitarlos: competencia extrema o Opportunity Score menor a 50.', saturados, filaSaturado, 'Ninguno de los hashtags medidos está saturado.')}
    ${sinMedir ? `<p class="mi-tile-nota">${sinMedir} hashtag(s) sin medir esta semana no tienen score de oportunidad (Instagram permite consultar 30 por semana); aparecen solo en Recomendados.</p>` : ''}`;
}

function filaHashtag(h) {
  const ev = h.evidencia ?? {};
  const abierto = est.hashAbiertos.has(h.tag);
  const compat = h.compatibilidad ?? h.relevancia;
  const fuego = h.score >= 80 || h.nivel_tendencia === 'Muy alta';
  const factores = [['Coincidencia semántica', ev.semantica, '50 %'], ['Historia en tu industria', ev.historica, '20 %'],
    ['Uso en cuentas similares', ev.similares, '15 %'], ['Engagement observado', ev.engagement, '15 %']];
  const score = [['Compatibilidad', compat, '40 %'], ['Popularidad', h.popularidad, '30 %'], ['Tendencia actual', h.tendencia, '20 %'], ['Afinidad con tu ciudad', h.geo, '10 %']];
  const lista = xs => xs.map(([k, v, w]) => `<li><span>${k} <small>(${w})</small></span><strong>${v == null ? 'sin dato' : v}</strong></li>`).join('');
  return `<li class="hash-fila">
    <div class="hash-fila-cab">
      <span class="hash-tag${atributosVerde(h.tag, est.verdes)}">${fuego ? '🔥 ' : ''}#${s(h.tag)}</span>
      <span class="hash-score ${claseHash(h.score)}" title="Score de 0 a 100: ${s(h.categoria)}">${h.score} · ${s(h.categoria)}</span>
    </div>
    <dl class="hash-datos">
      <div><dt>Compatibilidad</dt><dd>${compat} %</dd></div>
      <div><dt>Tendencia</dt><dd>${h.nivel_tendencia ? `${s(h.nivel_tendencia)}${h.crecimiento != null ? ` <span class="${h.crecimiento >= 0 ? 'hash-sube' : 'hash-baja-txt'}">${pct(h.crecimiento)}</span>` : ''}` : 'Sin medir'}</dd></div>
      <div><dt>Interacciones</dt><dd>${h.medido ? `${compacto(ev.mediana_interacciones)} <small>por destacada</small>` : '—'}</dd></div>
    </dl>
    ${accionesHashtag(h)}
    ${abierto ? `<div class="hash-detalle">
      ${h.motivo ? `<p>${s(h.motivo)}</p>` : ''}
      <p class="hash-det-tit">Compatibilidad ${compat} %</p><ul class="hash-comp">${lista(factores)}</ul>
      <p class="hash-det-tit">Score ${h.score}</p><ul class="hash-comp">${lista(score)}
        ${h.aprendizaje ? `<li><span>Ajuste por tus resultados</span><strong>${h.aprendizaje > 0 ? '+' : ''}${h.aprendizaje}</strong></li>` : ''}</ul>
      ${h.viral_n ? `<p class="mi-tile-nota">Aparece en ${h.viral_n} publicaciones destacadas relacionadas con tu giro.</p>` : ''}
      ${ev.industria_empresas >= 3 ? `<p class="mi-tile-nota">En ${ev.industria_empresas} negocios de tu giro de la comunidad MAHP rinde un índice promedio de ${ev.industria_indice}.</p>`
        : ev.red_empresas ? `<p class="mi-tile-nota">Lo usan ${ev.red_empresas} negocios de tu giro en la comunidad MAHP.</p>` : ''}
      ${usoPropio(ev)}
      ${h.medido ? `<p class="mi-tile-nota">De ${ev.top_n} publicaciones destacadas, ${ev.recientes_7d} son de los últimos 7 días; ${ev.nuevas_24h >= 50 ? '50 o más' : ev.nuevas_24h} publicaciones nuevas en 24 h.${h.crecimiento != null ? ` Interacciones ${pct(h.crecimiento)} contra la semana anterior.` : ''}</p>` : ''}
    </div>` : ''}
  </li>`;
}

function panelHashtags() {
  const run = est.hashtagRun;
  let cuerpo;
  if (!est.industria || (est.editandoGiro && editaGiro())) {
    cuerpo = editaGiro()
      ? `<p class="mi-tile-nota">${est.industria ? 'Cambia el giro de tu negocio' : 'Elige el giro de tu negocio para recomendarte hashtags'}. Si no está en la lista, elige "Otro" y escríbelo.</p>
         ${editorGiro()}`
      : '<p class="mi-tile-nota">El administrador aún no eligió el giro de la empresa.</p>';
  } else if (est.recalculando) {
    cuerpo = '<p class="mi-rango">⏳ Analizando contenido viral, proponiendo y midiendo hashtags… puede tardar un minuto.</p>';
  } else if (!est.hashtags.length) {
    cuerpo = `<p class="mi-rango">${run?.error ? `⚠️ ${s(run.error)}` : 'Aún no hay recomendaciones. Se calculan cada lunes.'}</p>
      ${editaFuentes() ? '<button class="btn-auto" data-accion="recalcular-hashtags">#️⃣ Calcular ahora</button>' : ''}`;
  } else {
    cuerpo = vistaBloques();
  }
  return `<aside class="hash-panel" aria-label="Hashtags recomendados">
    <div class="hash-cab">
      <h3>#️⃣ Hashtag Opportunities</h3>
      ${editaFuentes() && est.industria && est.hashtags.length && !est.recalculando ? '<button class="mi-actualizar" data-accion="recalcular-hashtags" title="Recalcular ahora" aria-label="Recalcular hashtags">↻</button>' : ''}
    </div>
    ${est.industria ? `<p class="mi-tile-nota">Para ${s(etiquetaGiro())}${est.ciudad ? ` · ${s(est.ciudad)}` : ''}${run && !run.error ? ` · ${s(new Date(run.created_at).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }))}` : ''}${editaGiro() && !est.editandoGiro ? ' · <button class="hash-cambiar-giro" data-accion="cambiar-giro">✏️ Cambiar giro</button>' : ''}</p>` : ''}
    ${run?.aviso ? `<p class="mi-tile-nota hash-aviso">⚠️ ${s(run.aviso)}</p>` : ''}
    ${editaFuentes() && est.hashtags.length && est.fuentes.length >= MAX_FUENTES ? `<p class="mi-tile-nota hash-aviso">Ya sigues ${MAX_FUENTES} fuentes, el máximo. Para agregar un hashtag, primero quita una fuente con la ✕ en Tendencias externas.</p>` : ''}
    ${cuerpo}
    ${est.hashtags.length ? `<p class="mi-tile-nota">Opportunity Score = compatibilidad 35 % + crecimiento 30 % + engagement promedio 20 % + competencia inversa 15 %, más ±10 por tus propios resultados; si el hashtag nombra tu ciudad o estado suma a la compatibilidad. Crecimiento = publicaciones nuevas en 24 h + interacciones, contra la semana anterior. Clasificación: 95 Excelente · 80 Alta · 65 Media · 50 Vigilar · menos de 50 Saturado. Los datos vienen de la búsqueda oficial de hashtags de Instagram, que no da vistas ni el total de publicaciones.${run?.usados_semana != null ? ` Consultas de Instagram esta semana: ${run.usados_semana} de 30.` : ''}</p>` : ''}
  </aside>`;
}

async function recalcularHashtags(silencioso = false) {
  est.recalculando = true;
  pintar();
  const { data, error } = await est.supabase.functions.invoke('hashtags', { body: { action: 'recomendar', company_id: est.companyId } });
  est.recalculando = false;
  if (error) {
    let msg = error.message;
    try { const r = await error.context?.json?.(); if (r?.error) msg = r.error; } catch { /* sin cuerpo */ }
    if (!silencioso) showToast(msg, 'error');
  } else if (!silencioso) showToast(`Listo: ${data?.propuestas ?? 0} hashtags, ${data?.medidos ?? 0} medidos con Instagram`);
  await cargarExternas();
  pintar();
}

async function agregarFuente(tipo, valor) {
  const v = (valor ?? '').trim();
  if (v.length < 2) { showToast('Escribe una búsqueda o una cuenta', 'error'); return; }
  if (tipo === 'instagram_hashtag' && !/^#?[\p{L}0-9_ ]{2,60}$/u.test(v)) { showToast('Escribe el hashtag sin espacios raros, p. ej. #cafeteria', 'error'); return; }
  if (tipo === 'instagram_cuenta' && !/^@?[a-zA-Z0-9._]{1,30}$/.test(v.replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/\/.*$/, ''))) {
    showToast('Escribe la cuenta como @usuario', 'error'); return;
  }
  const { error } = await est.supabase.from('trend_sources').insert({ company_id: est.companyId, kind: tipo, value: v.slice(0, 80) });
  if (error) { showToast(error.code === '23505' ? 'Esa fuente ya está agregada' : error.message, 'error'); return; }
  showToast('Fuente agregada: buscando tendencias…');
  await actualizarExternas(true);
}

async function actualizarExternas(silencioso = false) {
  const { data, error } = await est.supabase.functions.invoke('tendencias', { body: { action: 'actualizar', company_id: est.companyId } });
  if (error) {
    let msg = error.message;
    try { const r = await error.context?.json?.(); if (r?.error) msg = r.error; } catch { /* sin cuerpo */ }
    if (!silencioso) showToast(msg, 'error');
  } else if (!silencioso) showToast(`Tendencias actualizadas (${data?.tendencias ?? 0})`);
  await cargarExternas();
  pintar();
}

function vistaAdaptacion(a) {
  const campo = (t, v) => `<div class="insp-campo"><div class="mi-tile-titulo">${t}</div><div style="white-space:pre-wrap;">${s(v)}</div></div>`;
  return `<div class="insp-adaptacion">
    <div class="mi-tile-titulo" style="margin-bottom:4px;">✨ Para tu negocio · ${s(a.formato)}</div>
    ${campo('Idea', a.idea)}${campo('Gancho', a.gancho)}${campo('Guion', a.guion)}${campo('Copy', a.copy)}${avisoGancho(a.copy)}${campo('CTA', a.cta)}
    ${a.hashtags?.length ? `<div class="insp-campo"><div class="mi-tile-titulo">Hashtags</div><div>${hashtagsHtml(a.hashtags)}</div></div>` : ''}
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
    if (t.value === 'otro') {
      est.giroBorrador = 'otro';
      pintar();
      est.cont.querySelector('[data-giro-otro]')?.focus();
      return;
    }
    await guardarGiro(t.value);
  }
}

async function guardarGiroOtro(editor) {
  const texto = (editor?.querySelector('[data-giro-otro]')?.value ?? '').replace(/\s+/g, ' ').trim();
  if (texto.length < 2) { showToast('Escribe la categoría de tu negocio, p. ej. Veterinaria', 'error'); return; }
  await guardarGiro('otro', texto.slice(0, 60));
}

async function manejarClic(e) {
  const b = e.target.closest('button[data-accion]');
  if (!b) return;
  const { accion } = b.dataset;
  if (accion === 'pestana') {
    est.pestana = b.dataset.pestana;
    try { localStorage.setItem('mahp-insp-pestana', est.pestana); } catch { /* modo privado */ }
    est.cont.innerHTML = '';
    pintar();
    return;
  }
  if (accion === 'dias') { est.dias = Number(b.dataset.dias); await cargarItems(); return; }
  if (accion === 'cambiar-giro') { est.editandoGiro = true; est.giroBorrador = null; pintar(); return; }
  if (accion === 'cancelar-giro') { est.editandoGiro = false; est.giroBorrador = null; pintar(); return; }
  if (accion === 'guardar-giro-otro') { await guardarGiroOtro(b.closest('.giro-editor')); return; }
  if (accion === 'feed-explorar') {
    const id = Number(b.dataset.id);
    est.feedAbiertos.has(id) ? est.feedAbiertos.delete(id) : est.feedAbiertos.add(id);
    pintar();
    return;
  }
  if (accion === 'hash-bloque') {
    est.bloquesAbiertos.has(b.dataset.bloque) ? est.bloquesAbiertos.delete(b.dataset.bloque) : est.bloquesAbiertos.add(b.dataset.bloque);
    pintar();
    return;
  }
  if (accion === 'hash-grupo') { est.grupo = b.dataset.grupo; pintar(); return; }
  if (accion === 'hash-detalle') {
    est.hashAbiertos.has(b.dataset.tag) ? est.hashAbiertos.delete(b.dataset.tag) : est.hashAbiertos.add(b.dataset.tag);
    pintar();
    return;
  }
  if (accion === 'recalcular-hashtags') { b.disabled = true; await recalcularHashtags(); return; }
  if (accion === 'agregar-hashtag') {
    if (est.fuentes.length >= MAX_FUENTES) {
      showToast('Ya sigues 20 fuentes, el máximo. Quita una con la ✕ en Tendencias externas y vuelve a intentar.', 'error');
      return;
    }
    b.disabled = true;
    await agregarFuente('instagram_hashtag', b.dataset.tag);
    return;
  }
  if (accion === 'ver-terminos') { abrirTerminos(); return; }
  if (['agregar-fuente', 'sugerencia', 'quitar-fuente', 'actualizar-externas', 'analizar-externa', 'ocultar-externa'].includes(accion)) {
    b.disabled = true;
    try {
      if (accion === 'agregar-fuente') await agregarFuente(est.cont.querySelector('#insp-tipo-fuente')?.value, est.cont.querySelector('#insp-valor-fuente')?.value);
      else if (accion === 'sugerencia') await agregarFuente('instagram_hashtag', b.dataset.q);
      else if (accion === 'actualizar-externas') { b.textContent = '⏳ Buscando…'; await actualizarExternas(); }
      else if (accion === 'quitar-fuente') {
        if (!(await showConfirm('¿Dejar de seguir esta fuente? Se quitan también sus tendencias.'))) return;
        const { error } = await est.supabase.from('trend_sources').delete().eq('id', Number(b.dataset.id)).eq('company_id', est.companyId);
        if (error) { showToast(error.message, 'error'); return; }
        await cargarExternas();
        pintar();
      } else if (accion === 'ocultar-externa') {
        if (!(await showConfirm('¿Quitar esta tendencia de la lista? No volverá a aparecer para tu empresa.'))) return;
        const { error } = await est.supabase.functions.invoke('tendencias', { body: { action: 'ocultar', trend_id: Number(b.dataset.id), company_id: est.companyId } });
        if (error) {
          let msg = error.message;
          try { const r = await error.context?.json?.(); if (r?.error) msg = r.error; } catch { /* sin cuerpo */ }
          showToast(msg, 'error');
          return;
        }
        showToast('Tendencia quitada');
        await cargarExternas();
        pintar();
      } else if (accion === 'analizar-externa') {
        b.textContent = '⏳ Analizando…';
        const { error } = await est.supabase.functions.invoke('tendencias', { body: { action: 'analizar', trend_id: Number(b.dataset.id), company_id: est.companyId } });
        if (error) {
          let msg = error.message;
          try { const r = await error.context?.json?.(); if (r?.error) msg = r.error; } catch { /* sin cuerpo */ }
          showToast(msg, 'error');
        }
        await cargarExternas();
        pintar();
      }
    } finally {
      if (b.isConnected) b.disabled = false;
    }
    return;
  }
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
