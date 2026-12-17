// Pestaña "🔮 Contenido Predictivo" de Inspiración (v52, RFC-002 fases 0+1).
//
// Lee la corrida diaria (predictive_runs) y sus ideas (predictive_ideas);
// todas las cifras (score, probabilidades, confianza, razones) las calcula
// la Edge Function "predictivo" por código — aquí solo se muestran.
// Acciones: generar de nuevo, ver detalle, mandar al calendario y descartar
// (admin/director, la función lo valida otra vez); ciudad y búsqueda de
// eventos locales (solo admin, RPC set_company_location + acción contexto);
// ocultar un evento (company_event_hidden, RLS admin/director).
// 🔎 Fechas por tema (v63): el usuario escribe un tema y la acción buscar_tema
// (búsqueda web) guarda fechas en company_topic_events; se mezclan en
// "Próximas fechas" y se ocultan con la RPC hide_topic_event.
// 🎯 Seguimiento (v53): cada idea enviada al calendario se empareja con la
// publicación real (automático o confirmado aquí) y se mide a 48 h y 7 días;
// precisión real y estimada con el historial (RPC get_predictive_accuracy).
import { sHtml as s, showToast, showConfirm } from '../ui.js';
import { avisoGancho } from './ganchoInstagram.js';
import { cargarVerdes, hashtagsHtml } from './hashtagsVerdes.js';

const ESTADOS = ['Aguascalientes', 'Baja California', 'Baja California Sur', 'Campeche', 'Chiapas', 'Chihuahua', 'Ciudad de México',
  'Coahuila', 'Colima', 'Durango', 'Estado de México', 'Guanajuato', 'Guerrero', 'Hidalgo', 'Jalisco', 'Michoacán', 'Morelos', 'Nayarit',
  'Nuevo León', 'Oaxaca', 'Puebla', 'Querétaro', 'Quintana Roo', 'San Luis Potosí', 'Sinaloa', 'Sonora', 'Tabasco', 'Tamaulipas',
  'Tlaxcala', 'Veracruz', 'Yucatán', 'Zacatecas'];
const GIROS = {
  restaurante: 'Restaurante', cafeteria: 'Cafetería', retail: 'Retail', belleza: 'Belleza', servicios: 'Servicios',
  salud: 'Salud', educacion: 'Educación', inmobiliaria: 'Inmobiliaria', automotriz: 'Automotriz', bar: 'Bar', hotel: 'Hotel', otro: 'Otro',
};
const FORMATOS = { reel: '🎬 Reel', carrusel: '🗂️ Carrusel', imagen: '🖼️ Imagen', historia: '⏱️ Historia', video: '🎥 Video' };
const REDES = { instagram: 'Instagram', facebook: 'Facebook' };
const COMPONENTES = [
  ['industria', 'Industria (red MAHP)', 0.30], ['empresa', 'Tu historial', 0.20], ['tendencias', 'Tendencias externas', 0.20],
  ['temporalidad', 'Temporada', 0.15], ['geografico', 'Local', 0.10], ['aceleracion', 'Aceleración', 0.05],
];
const METRICAS = [['engagement', 'Engagement', false], ['compartidos', 'Compartidos', false], ['comentarios', 'Comentarios', false],
  ['mensajes', 'Mensajes', true], ['conversion', 'Conversión', true]];
const CONFIANZA = { muy_alta: 'Confianza ●●●● muy alta', alta: 'Confianza ●●●○ alta', media: 'Confianza ●●○○ media', experimental: 'Confianza ●○○○ experimental' };
const DIFICULTAD = { baja: '⚡ Fácil de hacer', media: '🛠️ Esfuerzo medio', alta: '🎬 Producción elaborada' };
const TIPO_EVENTO = { festivo: '🎉', temporada: '🍂', comercial: '🛍️', escolar: '🎒', deportivo: '⚽', cultural: '🎭', gastronomico: '🍽️', turistico: '🧳', otro: '📌' };

// Escala del PO: 80+ muy alto, 60+ alto, 40+ medio, <40 bajo (icono + texto, nunca solo color).
// ⚪ para "bajo" (C6): 🔴 queda solo para la confianza experimental del calendario.
export function nivel(score) {
  if (score >= 80) return { clave: 'muy-alto', texto: '🟢 Muy alto' };
  if (score >= 60) return { clave: 'alto', texto: '🟡 Alto' };
  if (score >= 40) return { clave: 'medio', texto: '🟠 Medio' };
  return { clave: 'bajo', texto: '⚪ Bajo' };
}
// Escape para atributos (sHtml solo cubre texto).
const a = v => String(v ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const fechaCorta = f => (f ? new Date(`${f}T12:00:00`).toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short' }) : '');
const hoyMx = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
const mananaMx = () => { const d = new Date(`${hoyMx()}T12:00:00`); d.setDate(d.getDate() + 1); return d.toISOString().slice(0, 10); };

const est = {
  sb: null, companyId: null, rol: null, el: null,
  empresa: null, runs: [], run: null, ideas: [], ocultos: new Set(),
  filtroRed: '', filtroFormato: '', abiertas: new Set(), ocupado: new Set(), editandoCiudad: false, editandoGiro: false, giroBorrador: null,
  seguimiento: [], precision: null, selector: null,
  temas: [], temaBorrador: '', porQueTema: new Set(), porQueEvento: new Set(), verNoAplican: false, horasPedidas: false,
};
const decide = () => ['company_admin', 'director', 'super_admin'].includes(est.rol);
const esAdmin = () => ['company_admin', 'director', 'super_admin'].includes(est.rol);   // v71: ciudad y giro también los cambia el director

export async function renderPredictivo(supabase, companyId, rol, el) {
  if (!el) return;
  Object.assign(est, { sb: supabase, companyId: Number(companyId), rol, el });
  el.addEventListener('click', clic);
  el.addEventListener('change', cambio);
  el.addEventListener('keydown', ev => {
    if (ev.key === 'Enter' && ev.target.id === 'pred-giro-otro') { ev.preventDefault(); guardarGiroOtro(); }
    if (ev.key === 'Enter' && ev.target.id === 'pred-tema') { ev.preventDefault(); buscarTema(); }
  });
  el.addEventListener('input', ev => { if (ev.target.id === 'pred-tema') est.temaBorrador = ev.target.value; });
  el.innerHTML = '<p class="mi-rango">Cargando ideas…</p>';
  await cargarVerdes(supabase, companyId);
  await cargar();
}

async function cargar() {
  const sb = est.sb;
  const [{ data: empresa }, { data: runs, error: errRuns }, { data: ocultos }] = await Promise.all([
    sb.from('companies').select('city, state, industry, industry_other').eq('id', est.companyId).maybeSingle(),
    sb.from('predictive_runs').select('id, run_date, status, summary, missing, weights, error, created_at, finished_at')
      .eq('company_id', est.companyId).eq('kind', 'diario').order('run_date', { ascending: false }).limit(14),
    sb.from('company_event_hidden').select('event_id').eq('company_id', est.companyId),
  ]);
  if (errRuns) {
    est.el.innerHTML = `<p class="insp-proximo">No se pudo cargar el Contenido Predictivo. ${s(errRuns.message)}</p>`;
    return;
  }
  est.empresa = empresa ?? {};
  est.runs = runs ?? [];
  est.ocultos = new Set((ocultos ?? []).map(o => o.event_id));
  est.run = est.runs.find(r => r.status === 'lista') ?? null;
  est.ideas = [];
  if (est.run) {
    const { data: ideas } = await sb.from('predictive_ideas')
      .select('id, rank, title, formato, red, tema, gancho, cta, dificultad, apoyo, resumen, subscores, score, confianza, probs, reasons, exploracion, detail, status, activity_id')
      .eq('run_id', est.run.id).neq('status', 'descartada').order('score', { ascending: false });
    est.ideas = ideas ?? [];
  }
  await Promise.all([cargarSeguimiento(), cargarTemas()]);
  pintar();
}

// Fechas por tema vigentes (no ocultas y que no han pasado).
async function cargarTemas() {
  const { data, error } = await est.sb.from('company_topic_events')
    .select('id, topic, title, kind, starts_on, ends_on, starts_time, hora_revisada, source_url, status, reason, alcance, relevancia')
    .eq('company_id', est.companyId).is('hidden_at', null).gte('ends_on', hoyMx()).order('starts_on').limit(60);
  if (error) console.warn('[predictivo] fechas por tema', error.message);
  est.temas = data ?? [];
  completarHoras();
}

// v66: las fechas guardadas antes de que se pidiera la hora la buscan una vez, en segundo plano.
async function completarHoras() {
  if (est.horasPedidas || !decide() || !est.temas.some(x => !x.hora_revisada)) return;
  est.horasPedidas = true;
  try {
    const r = await invocar({ action: 'completar_horas' });
    if (!r?.revisadas) return;
    const { data } = await est.sb.from('company_topic_events')
      .select('id, topic, title, kind, starts_on, ends_on, starts_time, hora_revisada, source_url, status, reason, alcance, relevancia')
      .eq('company_id', est.companyId).is('hidden_at', null).gte('ends_on', hoyMx()).order('starts_on').limit(60);
    if (data) { est.temas = data; pintar(); }
  } catch (e) {
    console.warn('[predictivo] horas', e.message);
  }
}

async function buscarTema() {
  const tema = (est.el.querySelector('#pred-tema')?.value ?? est.temaBorrador).replace(/\s+/g, ' ').trim();
  if (tema.length < 2 || tema.length > 60) { showToast('Escribe un tema de 2 a 60 caracteres', 'error'); return; }
  est.temaBorrador = tema;
  await conOcupado('tema', async () => {
    const r = await invocar({ action: 'buscar_tema', tema });
    await cargarTemas();
    if (!r.encontrados) { showToast(`No se encontraron fechas próximas de «${tema}» que le sirvan a tu negocio`, 'error'); return; }
    est.temaBorrador = '';
    showToast(r.cache ? `Ya habías buscado «${tema}» hoy: se muestran esas fechas` : `${r.encontrados} fecha(s) de «${tema}» agregadas a Próximas fechas`);
  });
}

// Ideas en el calendario + su resultado + precisión (v53).
async function cargarSeguimiento() {
  const sb = est.sb;
  const [{ data: ideas }, { data: precision, error: errPrec }] = await Promise.all([
    sb.from('predictive_ideas').select('id, title, formato, red, score, status, activity_id, created_at')
      .eq('company_id', est.companyId).not('activity_id', 'is', null).order('created_at', { ascending: false }).limit(12),
    sb.rpc('get_predictive_accuracy', { p_company_id: est.companyId, p_days: 30 }),
  ]);
  est.precision = errPrec ? null : precision;
  const lista = ideas ?? [];
  if (!lista.length) { est.seguimiento = []; return; }
  const [{ data: outs }, { data: acts }] = await Promise.all([
    sb.from('predictive_outcomes').select('idea_id, estado, media_id, similitud, candidatos, indice_48h, indice_7d, precision_pct, predicted_score, published_at, match_method')
      .in('idea_id', lista.map(i => i.id)),
    sb.from('actividades').select('id, fecha, deleted_at').in('id', lista.map(i => i.activity_id)),
  ]);
  const outPor = new Map((outs ?? []).map(o => [o.idea_id, o]));
  const actPor = new Map((acts ?? []).map(x => [x.id, x]));
  est.seguimiento = lista.map(i => ({ ...i, out: outPor.get(i.id) ?? null, act: actPor.get(i.activity_id) ?? null }))
    .filter(i => i.act && !i.act.deleted_at);
}

// ── Pintado ─────────────────────────────────────────────────────────
function pintar() {
  const r = est.run;
  const enCurso = est.runs[0]?.status === 'generando' && Date.now() - Date.parse(est.runs[0].created_at) < 5 * 60_000;
  const fallida = est.runs[0]?.status === 'fallida' ? est.runs[0] : null;
  const sum = r?.summary ?? {};
  const visibles = est.ideas.filter(i => (!est.filtroRed || i.red === est.filtroRed) && (!est.filtroFormato || i.formato === est.filtroFormato));
  const estrella = est.ideas.find(i => i.status === 'nueva') ?? null;
  const sn = senalUI(sum);
  est.sinSenal = !!sn && !sn.con_senal;

  est.el.innerHTML = `
    <div class="pred">
      <div class="pred-cab">
        <div>
          <h3>🔮 Contenido Predictivo</h3>
          <p class="mi-rango">${r ? `Ideas para el <strong>${s(fechaCorta(sum.fecha_objetivo))}</strong> · calculadas el ${s(fechaCorta(r.run_date))}` : 'Ideas de contenido con probabilidad de funcionar, calculadas cada mañana.'}</p>
        </div>
        ${decide() ? `<button type="button" class="cs-btn-sec" data-pa="generar" ${enCurso || est.ocupado.has('generar') ? 'disabled' : ''}>${enCurso || est.ocupado.has('generar') ? '⏳ Generando…' : (r ? '🔄 Generar de nuevo' : '✨ Generar ideas')}</button>` : ''}
      </div>
      ${tarjetaContexto()}
      ${fallida && !enCurso ? `<p class="insp-proximo">⚠️ La última generación no terminó: ${s(fallida.error || 'error desconocido')}</p>` : ''}
      ${!r ? `<div class="insp-proximo">${enCurso ? '⏳ Se están generando las ideas (tarda 1–2 minutos)…' : 'Aún no hay ideas. Se generan solas cada día a las 5:30 am (hora del centro)' + (decide() ? ', o puedes generarlas ahora.' : '.')}</div>` : `
        ${avisoSenal(sum)}
        ${estrella ? bloqueEstrella(estrella, sum) : ''}
        <div class="pred-dos">
          ${bloqueEmergentes(sum)}
          ${bloqueAlertas(sum)}
        </div>
        <section class="pred-bloque">
          <div class="pred-cab">
            <h3>🏆 Top ${est.ideas.length} ideas</h3>
            <div class="mi-filtros" style="margin:0;">
              <select data-pc="red" aria-label="Red" style="margin:0; width:auto;"><option value="">Todas las redes</option>${Object.entries(REDES).map(([k, t]) => `<option value="${k}" ${est.filtroRed === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
              <select data-pc="formato" aria-label="Formato" style="margin:0; width:auto;"><option value="">Todos los formatos</option>${Object.entries(FORMATOS).map(([k, t]) => `<option value="${k}" ${est.filtroFormato === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
            </div>
          </div>
          ${visibles.length ? `<ol class="pred-lista">${visibles.map(fila).join('')}</ol>` : '<p class="mi-rango">No hay ideas con esos filtros.</p>'}
          <p class="mi-tile-nota">El <strong>Score MAHP Predictivo</strong> (0–100) combina: industria 30%, tu historial 20%, tendencias 20%, temporada 15%, local 10% y aceleración 5%. Si falta un dato, su peso se reparte entre los demás. Las probabilidades comparan contra <em>tu</em> publicación típica (la mediana): 50% = igual que siempre. *Mensajes y conversión son aproximaciones con las conversaciones que llegan después de publicar.</p>
        </section>
        ${bloqueEvolucion(sum)}`}
      ${bloqueSeguimiento()}
    </div>`;
}

function tarjetaContexto() {
  const e = est.empresa ?? {};
  const partes = [];
  if (!e.city || !e.state || est.editandoCiudad) {
    if (esAdmin()) {
      partes.push(`<div class="pred-contexto">
        <strong>📍 ¿En qué ciudad está tu negocio?</strong>
        <span class="mi-rango" style="margin:0;">Con la ciudad buscamos ferias, festivales y eventos locales (siempre con su fuente).</span>
        <div class="pred-form">
          <input type="text" id="pred-ciudad" maxlength="80" placeholder="Ciudad (ej. Aguascalientes)" value="${a(e.city)}" aria-label="Ciudad">
          <select id="pred-estado" aria-label="Estado"><option value="">Estado…</option>${ESTADOS.map(x => `<option ${e.state === x ? 'selected' : ''}>${x}</option>`).join('')}</select>
          <button type="button" class="cs-btn-pri" data-pa="guardar-ciudad" ${est.ocupado.has('ciudad') ? 'disabled' : ''}>Guardar</button>
          ${est.editandoCiudad ? '<button type="button" class="cs-btn-sec" data-pa="cancelar-ciudad">Cancelar</button>' : ''}
        </div>
      </div>`);
    } else {
      partes.push('<p class="mi-rango">📍 Sin ciudad registrada: el componente local no cuenta todavía. El administrador puede agregarla aquí.</p>');
    }
  } else {
    partes.push(`<div class="pred-ubicacion">📍 ${s(e.city)}, ${s(e.state)}
      ${esAdmin() ? `<button type="button" class="pred-link" data-pa="editar-ciudad">Cambiar</button>
      <button type="button" class="pred-link" data-pa="contexto" ${est.ocupado.has('contexto') ? 'disabled' : ''}>${est.ocupado.has('contexto') ? '⏳ Buscando eventos…' : '🔎 Buscar eventos de mi ciudad'}</button>` : ''}</div>`);
  }
  if (!e.industry || (est.editandoGiro && esAdmin())) {
    const sel = est.giroBorrador ?? e.industry ?? '';
    partes.push(esAdmin()
      ? `<div class="pred-contexto"><strong>🏷️ ¿Cuál es el giro de tu negocio?</strong>
          <span class="mi-rango" style="margin:0;">Así comparamos con negocios parecidos de la red MAHP. Si no está en la lista, elige "Otro" y escríbelo.</span>
          <div class="pred-form">
            <select data-pc="giro" aria-label="Giro" style="width:auto;"><option value="">Elige…</option>${Object.entries(GIROS).map(([k, t]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${t}</option>`).join('')}</select>
            ${sel === 'otro' ? `<input type="text" id="pred-giro-otro" maxlength="60" placeholder="Escribe tu giro, p. ej. Veterinaria" value="${a(e.industry_other)}" aria-label="Escribe tu giro">
              <button type="button" class="cs-btn-pri" data-pa="guardar-giro-otro">Guardar</button>` : ''}
            ${e.industry ? '<button type="button" class="cs-btn-sec" data-pa="cancelar-giro">Cancelar</button>' : ''}
          </div></div>`
      : '<p class="mi-rango">🏷️ Sin giro registrado: se compara con toda la red MAHP.</p>');
  } else {
    partes.push(`<div class="pred-ubicacion">🏷️ ${s(etiquetaGiro(e))}
      ${esAdmin() ? '<button type="button" class="pred-link" data-pa="editar-giro">Cambiar</button>' : ''}</div>`);
  }
  return partes.join('');
}

function pastilla(score) {
  const n = nivel(score);
  return `<span class="pred-score pred-${n.clave}" title="Score MAHP Predictivo: ${n.texto.slice(3)}"><b>${score}</b> ${n.texto}</span>`;
}

function etiquetas(i) {
  return `<div class="pred-etiquetas">
    <span class="badge">${s(FORMATOS[i.formato] ?? i.formato)}</span>
    <span class="badge">${s(REDES[i.red] ?? i.red)}</span>
    ${i.dificultad ? `<span class="badge">${s(DIFICULTAD[i.dificultad] ?? i.dificultad)}</span>` : ''}
    <span class="badge" title="Confianza: cuántos datos propios respaldan el score${est.sinSenal ? ' (limitada: el modelo aún no le gana a adivinar)' : ''}">${s(CONFIANZA[est.sinSenal ? 'experimental' : i.confianza] ?? i.confianza)}</span>
    ${i.exploracion ? '<span class="badge badge-amber" title="Idea para probar algo nuevo; aún no hay datos que la respalden">🧪 Exploración</span>' : ''}
    ${i.status === 'publicar' ? '<span class="badge badge-green">📅 En calendario</span>' : ''}
  </div>`;
}

// Una probabilidad solo se muestra como cifra si la validación con el
// historial dice que informa (Brier < 0.23; decir siempre 50 % da 0.25).
const BRIER_UTIL = 0.23;
function probUtil(m) {
  const b = est.precision?.retroactivo?.brier?.[m];
  return b ? Number(b.valor) < BRIER_UTIL : null;   // null = aún sin validación
}
function probabilidades(i) {
  const p = i.probs ?? {};
  if (!METRICAS.some(([k]) => p[k] != null)) return '<p class="mi-tile-nota">Probabilidades: se calculan cuando haya al menos 5 publicaciones medidas.</p>';
  const celda = (k, t, proxy) => {
    const util = probUtil(k);
    if (p[k] == null) return `<div><dt>${t}${proxy ? '*' : ''}</dt><dd>—</dd></div>`;
    if (util === false) return `<div class="pred-prob-azar" title="Con tus datos, esta probabilidad aún no acierta más que tirar una moneda (validación con tu historial). Valor calculado: ${p[k]}%."><dt>${t}${proxy ? '*' : ''}</dt><dd>≈ azar</dd></div>`;
    return `<div><dt>${t}${proxy ? '*' : ''}</dt><dd>${p[k]}%</dd></div>`;
  };
  return `<dl class="pred-probs">${METRICAS.map(([k, t, proxy]) => celda(k, t, proxy)).join('')}</dl>`;
}

// Aviso cuando la validación dice que el score aún no le gana a adivinar.
function senalUI(sum) {
  const rt = est.precision?.retroactivo;
  return sum?.senal ?? (rt?.mae != null && rt?.mae_base != null
    ? { con_senal: rt.n >= 30 && rt.mae_base - rt.mae >= 1, n: rt.n, mae: rt.mae, mae_base: rt.mae_base } : null);
}
function avisoSenal(sum) {
  const sn = senalUI(sum);
  if (!sn || sn.con_senal) return '';
  const cifras = sn.mae != null && sn.mae_base != null ? ` (se equivoca ±${sn.mae} puntos; decir siempre 50 se equivocaría ±${sn.mae_base}, en ${sn.n} publicaciones pasadas)` : '';
  return `<div class="pred-aviso" role="note">⚠️ <strong>El score todavía es orientativo.</strong> Con tus datos actuales aún no predice mejor que adivinar${cifras}. Usa las ideas por sus fechas, variedad y guion, no por el número. Mejorará conforme se midan más publicaciones; mientras tanto, la confianza de todas las ideas es <em>experimental</em>.</div>`;
}

// Barras horizontales de los 6 componentes (un solo tono; el valor va en texto).
function componentes(i) {
  const sub = i.subscores ?? {};
  const pesos = est.run?.weights && Object.keys(est.run.weights).length ? est.run.weights : null;
  return `<div class="pred-comp" role="list" aria-label="Componentes del score">${COMPONENTES.map(([k, t, w]) => {
    const v = sub[k];
    const peso = Math.round((pesos?.[k] ?? w) * 100);
    return `<div class="pred-comp-fila" role="listitem" title="${a(t)}: ${v == null ? 'sin datos' : v}/100 · peso ${peso}%">
      <span class="pred-comp-nombre">${t} <small>${peso}%</small></span>
      <span class="pred-comp-pista">${v == null ? '' : `<span class="pred-comp-barra" style="width:${Math.max(2, Math.min(100, v))}%"></span>`}</span>
      <span class="pred-comp-valor">${v == null ? 'sin datos' : v}</span>
    </div>`;
  }).join('')}</div>`;
}

function acciones(i, conFecha) {
  if (!decide() || i.status !== 'nueva') return '';
  const cargando = est.ocupado.has(`pub-${i.id}`);
  return `<div class="pred-acciones">
    ${conFecha ? `<input type="date" id="pred-fecha-${i.id}" value="${a(est.run?.summary?.fecha_objetivo || mananaMx())}" min="${a(hoyMx())}" aria-label="Fecha de publicación">` : ''}
    <button type="button" class="cs-btn-pri" data-pa="publicar" data-id="${i.id}" ${cargando ? 'disabled' : ''}>${cargando ? '⏳…' : '📅 Agregar al calendario'}</button>
    <button type="button" class="cs-btn-sec" data-pa="descartar" data-id="${i.id}">Descartar</button>
  </div>`;
}

export function detalle(d, red = null) {
  if (!d) return '';
  const lista = xs => (xs?.length ? `<ol>${xs.map(x => `<li>${s(x)}</li>`).join('')}</ol>` : '');
  return `<div class="pred-detalle">
    ${d.idea ? `<p><strong>💡 Idea:</strong> ${s(d.idea)}</p>` : ''}
    <p><strong>🎣 Gancho (primeros 3 segundos):</strong> ${s(d.gancho)}</p>
    ${d.guion?.length ? `<div><strong>🎬 Guion</strong>${lista(d.guion)}</div>` : ''}
    ${d.texto_pantalla?.length ? `<p><strong>🔤 Texto en pantalla:</strong> ${d.texto_pantalla.map(t => `<span class="pred-chip">${s(t)}</span>`).join(' ')}</p>` : ''}
    ${d.copy ? `<div><strong>✍️ Copy</strong><p class="pred-copy">${s(d.copy)}</p>${red === 'instagram' ? avisoGancho(d.copy) : ''}</div>` : ''}
    ${d.cta ? `<p><strong>👉 CTA:</strong> ${s(d.cta)}</p>` : ''}
    ${d.hashtags?.length ? `<p><strong>#️⃣</strong> ${hashtagsHtml(d.hashtags)}</p>` : ''}
    ${d.objetivo ? `<p><strong>🎯 Objetivo:</strong> ${s(d.objetivo)}</p>` : ''}
    ${d.recursos?.length ? `<div><strong>🧰 Recursos necesarios</strong><ul>${d.recursos.map(x => `<li>${s(x)}</li>`).join('')}</ul></div>` : ''}
  </div>`;
}

function porQue(i) {
  return `<div class="pred-porque">
    ${(i.reasons ?? []).length ? `<ul>${i.reasons.map(x => `<li>${s(x)}</li>`).join('')}</ul>` : ''}
    ${componentes(i)}
  </div>`;
}

function bloqueEstrella(i, sum) {
  return `<section class="pred-estrella">
    <div class="pred-estrella-cab"><span>⭐ PUBLICA ESTO ${sum.fecha_objetivo === mananaMx() ? 'MAÑANA' : `EL ${s(fechaCorta(sum.fecha_objetivo)).toUpperCase()}`}</span>${pastilla(i.score)}</div>
    <h4>${s(i.title)}</h4>
    ${etiquetas(i)}
    ${i.resumen ? `<p>${s(i.resumen)}</p>` : ''}
    ${i.apoyo ? `<p class="mi-rango" style="margin:0;">Se apoya en: ${s(i.apoyo)}</p>` : ''}
    ${i.detail ? detalle(i.detail, i.red) : `<button type="button" class="cs-btn-sec insp-btn" data-pa="detalle" data-id="${i.id}" ${est.ocupado.has(`det-${i.id}`) ? 'disabled' : ''}>${est.ocupado.has(`det-${i.id}`) ? '⏳ Preparando guion…' : '📝 Ver guion completo'}</button>`}
    ${probabilidades(i)}
    <details><summary>¿Por qué esta idea?</summary>${porQue(i)}</details>
    ${acciones(i, true)}
  </section>`;
}

function fila(i) {
  const abierta = est.abiertas.has(i.id);
  return `<li class="pred-fila">
    <div class="pred-fila-cab">
      ${pastilla(i.score)}
      <div class="pred-fila-titulo">
        <strong>${s(i.title)}</strong>
        ${etiquetas(i)}
      </div>
    </div>
    ${probabilidades(i)}
    <button type="button" class="pred-link" data-pa="abrir" data-id="${i.id}" aria-expanded="${abierta}">${abierta ? '▲ Ocultar' : '▼ Ver detalle y por qué'}</button>
    ${abierta ? `
      ${i.resumen ? `<p>${s(i.resumen)}</p>` : ''}
      ${i.apoyo ? `<p class="mi-rango" style="margin:0;">Se apoya en: ${s(i.apoyo)}</p>` : ''}
      ${i.detail ? detalle(i.detail, i.red) : `<button type="button" class="cs-btn-sec insp-btn" data-pa="detalle" data-id="${i.id}" ${est.ocupado.has(`det-${i.id}`) ? 'disabled' : ''}>${est.ocupado.has(`det-${i.id}`) ? '⏳ Preparando guion…' : '📝 Ver guion completo'}</button>`}
      ${porQue(i)}
      ${acciones(i, true)}` : ''}
  </li>`;
}

function bloqueEmergentes(sum) {
  const em = sum.emergentes ?? [];
  const ac = sum.tendencias_acelerando ?? [];
  return `<section class="pred-bloque">
    <h3>🚀 Tendencias emergentes</h3>
    ${em.length ? `<ul class="pred-mini">${em.map(e => `<li><strong>${s(e.nombre)}</strong>
      <span>${e.crecimientoPct == null ? `nuevo: ${e.reciente} publicaciones esta semana` : `+${e.crecimientoPct}% vs. su promedio semanal (${e.reciente} esta semana)`}</span>
      ${e.saturado ? '<span class="badge badge-amber" title="Ya concentra más de un tercio de lo reciente">⚠️ Saturándose</span>' : ''}</li>`).join('')}</ul>`
      : '<p class="mi-rango">Ningún tema está creciendo esta semana.</p>'}
    ${ac.length ? `<p class="mi-rango" style="margin:8px 0 4px;">Tendencias externas que aceleran:</p>
      <ul class="pred-mini">${ac.map(t => `<li>${s(t.titulo)} <span>+${t.acelPct}% de ritmo</span></li>`).join('')}</ul>` : ''}
  </section>`;
}

const diasHasta = f => Math.max(0, Math.round((Date.parse(`${f}T12:00:00Z`) - Date.parse(`${hoyMx()}T12:00:00Z`)) / 86_400_000));
const ALCANCE_TEMA = { mundial: '🌎 mundial', nacional: '🗺️ nacional', local: '📍 local' };

function itemTema(x) {
  const dias = diasHasta(x.starts_on);
  const abierto = est.porQueTema.has(x.id);
  return `<li>
      <strong>${TIPO_EVENTO[x.kind] ?? '📌'} ${s(x.title)}</strong>
      <span>${dias === 0 ? 'hoy / en curso' : `en ${dias} día${dias === 1 ? '' : 's'}`}${x.starts_time ? ` · 🕒 <strong>${s(String(x.starts_time).slice(0, 5))} h</strong>` : ''} · ${s(ALCANCE_TEMA[x.alcance] ?? x.alcance)}</span>
      <span class="badge pred-tema-badge" title="Encontrada al buscar este tema">🔎 ${s(x.topic)}</span>
      ${x.status !== 'confirmado' ? '<span class="badge badge-amber">Por confirmar</span>' : ''}
      ${/^https?:\/\//.test(x.source_url) ? `<a href="${a(x.source_url)}" target="_blank" rel="noopener noreferrer">Fuente</a>` : ''}
      ${x.reason ? `<button type="button" class="pred-link" data-pa="tema-porque" data-id="${x.id}" aria-expanded="${abierto}">¿Por qué? ${abierto ? '▴' : '▾'}</button>` : ''}
      ${decide() ? `<button type="button" class="pred-link" data-pa="ocultar-tema" data-id="${x.id}" title="No aplica a mi negocio" ${est.ocupado.has(`tema-${x.id}`) ? 'disabled' : ''}>Ocultar</button>` : ''}
      ${abierto && x.reason ? `<p class="pred-tema-pq">${s(x.reason)}</p>` : ''}
    </li>`;
}

function formTema() {
  if (!decide()) return '';
  const buscando = est.ocupado.has('tema');
  return `<div class="pred-tema">
      <label for="pred-tema" class="mi-rango">¿Buscas fechas de algún tema? (ej. deportes, moda, gastronomía)</label>
      <div class="pred-tema-fila">
        <input id="pred-tema" type="text" maxlength="60" placeholder="Escribe un tema" value="${a(est.temaBorrador)}" ${buscando ? 'disabled' : ''}>
        <button type="button" class="cs-btn-sec" data-pa="buscar-tema" ${buscando ? 'disabled' : ''}>${buscando ? '⏳ Buscando…' : '🔎 Buscar fechas de este tema'}</button>
      </div>
      ${buscando ? '<p class="mi-tile-nota" role="status">Buscando en la web fechas de los próximos 60 días (tarda hasta un minuto)…</p>' : ''}
    </div>`;
}

function bloqueAlertas(sum) {
  const todas = (sum.alertas ?? []).filter(x => !est.ocultos.has(x.evento_id));
  // v64: las automáticas vienen calificadas para el giro; las de relevancia baja se agrupan aparte.
  const al = todas.filter(x => x.relevancia !== 'baja');
  const noAplican = todas.filter(x => x.relevancia === 'baja');
  // Fechas automáticas y por tema en una sola lista, ordenadas por días.
  const items = [
    ...al.map(x => ({ dias: x.dias, html: itemAlerta(x) })),
    ...est.temas.map(x => ({ dias: diasHasta(x.starts_on), hora: x.starts_time ?? '', html: itemTema(x) })),
  ].sort((p, q) => p.dias - q.dias || String(p.hora ?? '').localeCompare(String(q.hora ?? '')));
  return `<section class="pred-bloque">
    <h3>⏰ Próximas fechas</h3>
    ${items.length ? `<ul class="pred-mini">${items.map(x => x.html).join('')}</ul>` : `<p class="mi-rango">Sin fechas importantes para tu giro en las próximas 3 semanas.</p>`}
    ${noAplican.length ? `<button type="button" class="pred-link pred-noaplican" data-pa="ver-noaplican" aria-expanded="${est.verNoAplican}">
        ${est.verNoAplican ? '▴ Ocultar' : '▾ Mostrar'} ${noAplican.length} fecha${noAplican.length === 1 ? '' : 's'} que no aplica${noAplican.length === 1 ? '' : 'n'} a tu giro</button>
      ${est.verNoAplican ? `<ul class="pred-mini pred-mini-tenue">${noAplican.map(itemAlerta).join('')}</ul>` : ''}` : ''}
    ${formTema()}
  </section>`;
}

function itemAlerta(x) {
  return `<li>
      <strong>${TIPO_EVENTO[x.tipo] ?? '📌'} ${s(x.titulo)}</strong>
      <span>${x.dias === 0 ? 'hoy / en curso' : `en ${x.dias} día${x.dias === 1 ? '' : 's'}`}${x.alcance === 'ciudad' ? ' · local' : ''}</span>
      ${x.por_confirmar ? '<span class="badge badge-amber">Por confirmar</span>' : ''}
      ${x.fuente && /^https?:\/\//.test(x.fuente) ? `<a href="${a(x.fuente)}" target="_blank" rel="noopener noreferrer">Fuente</a>` : ''}
      ${x.por_que ? `<button type="button" class="pred-link" data-pa="evento-porque" data-id="${x.evento_id}" aria-expanded="${est.porQueEvento.has(x.evento_id)}">¿Por qué? ${est.porQueEvento.has(x.evento_id) ? '▴' : '▾'}</button>` : ''}
      ${decide() ? `<button type="button" class="pred-link" data-pa="ocultar-evento" data-id="${x.evento_id}" title="No aplica a mi negocio">Ocultar</button>` : ''}
      ${x.por_que && est.porQueEvento.has(x.evento_id) ? `<p class="pred-tema-pq">${s(x.por_que)}</p>` : ''}
    </li>`;
}

// Sparkline del score medio del top 5 en las últimas corridas (una serie, sin leyenda).
function bloqueEvolucion(sum) {
  const puntos = est.runs.filter(r => r.status === 'lista' && r.summary?.top5_media != null)
    .map(r => ({ fecha: r.run_date, v: r.summary.top5_media })).reverse();
  const falt = (sum.faltantes ?? []).map(k => COMPONENTES.find(c => c[0] === k)?.[1] ?? k);
  const base = `<p class="mi-tile-nota">🧠 Aprendiendo: con ${sum.piezas_propias ?? 0} publicaciones tuyas medidas y ${sum.piezas_red ?? 0} de la red MAHP${sum.ambito_red === 'giro' ? ' de tu giro' : ''}. Cuando se publiquen las ideas, sus resultados ajustarán los pesos.${falt.length ? ` Aún sin datos: ${s(falt.join(', '))}.` : ''}</p>`;
  if (puntos.length < 2) {
    return `<section class="pred-bloque"><h3>📈 Evolución</h3><p class="mi-rango">La gráfica aparece desde el segundo día. Hoy el top 5 promedia <strong>${sum.top5_media ?? '—'}</strong>.</p>${base}</section>`;
  }
  const W = 280, H = 64, PX = 6, PY = 8;
  const x = k => PX + (k * (W - 2 * PX)) / (puntos.length - 1);
  // Eje ajustado al rango de los datos (±10) para que se note la tendencia; la referencia 50 solo si cae dentro.
  const vs = puntos.map(p => p.v);
  const lo = Math.max(0, Math.min(...vs) - 10), hi = Math.min(100, Math.max(...vs) + 10);
  const y = v => PY + ((hi - v) * (H - 2 * PY)) / (hi - lo || 1);
  const ruta = puntos.map((p, k) => `${k ? 'L' : 'M'}${x(k).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  const ult = puntos[puntos.length - 1];
  const prim = puntos[0];
  const dif = ult.v - prim.v;
  return `<section class="pred-bloque">
    <h3>📈 Evolución del score (top 5)</h3>
    <div class="pred-spark">
      <svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Score medio del top 5: de ${prim.v} a ${ult.v} en ${puntos.length} días">
        ${lo <= 50 && hi >= 50 ? `<line x1="${PX}" x2="${W - PX}" y1="${y(50)}" y2="${y(50)}" class="pred-spark-ref"/>` : ''}
        <path d="${ruta}" class="pred-spark-linea"/>
        <circle cx="${x(puntos.length - 1)}" cy="${y(ult.v)}" r="4" class="pred-spark-punto"/>
        ${puntos.map((p, k) => `<circle cx="${x(k)}" cy="${y(p.v)}" r="9" class="pred-spark-hit"><title>${s(fechaCorta(p.fecha))}: ${p.v}</title></circle>`).join('')}
      </svg>
      <div><b>${ult.v}</b><span class="mi-rango" style="margin:0;">${dif === 0 ? 'igual' : `${dif > 0 ? '▲ +' : '▼ '}${dif}`} desde el ${s(fechaCorta(prim.fecha))}</span></div>
    </div>
    <details><summary>Ver datos</summary><table class="pred-tabla"><thead><tr><th>Día</th><th>Score medio top 5</th></tr></thead>
      <tbody>${puntos.map(p => `<tr><td>${s(fechaCorta(p.fecha))}</td><td>${p.v}</td></tr>`).join('')}</tbody></table></details>
    ${base}
  </section>`;
}

// ── 🎯 Precisión y seguimiento (v53) ───────────────────────────────
const sumarDias = (f, n) => { const d = new Date(`${f}T12:00:00`); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const fechaPub = iso => (iso ? new Date(iso).toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'America/Mexico_City' }) : '');

function tarjetasPrecision() {
  const p = est.precision;
  if (!p) return '';
  const retro = p.retroactivo && p.retroactivo.origen === 'retroactivo' ? p.retroactivo : null;
  const real = p.n >= 5
    ? `<b>${p.precision}%</b><span>en ${p.n} piezas medidas (30 días)</span>`
    : `<b>${p.n}/5</b><span>Aún aprendiendo: la cifra aparece con 5 piezas medidas a 7 días.</span>`;
  const gana = retro?.mae_base != null ? Math.round((retro.mae_base - retro.mae) * 10) / 10 : null;
  const estimada = retro?.precision != null
    ? `<b>≈ ${retro.precision}%</b><span>Se equivoca ±${retro.mae} puntos en promedio${gana != null ? `; decir siempre 50 se equivocaría ±${retro.mae_base} (${gana > 0 ? `${gana} puntos mejor` : 'aún no es mejor que adivinar'})` : ''}. Base: ${retro.n} publicaciones pasadas, cada una predicha solo con las anteriores (tu historial y el día de la semana).</span>`
    : '<b>—</b><span>Se calcula cada mañana cuando haya al menos 11 publicaciones medidas.</span>';
  const dir = p.n >= 5 && p.direccional?.n ? { ...p.direccional, origen: '' } : retro?.direccional?.n ? { ...retro.direccional, origen: ' (estimado)' } : null;
  const probs = dir
    ? `<b>${dir.pct}%</b><span>Cuando dijimos 60% o más, superaste tu mediana ${dir.pct}% de las veces${dir.origen} · ${dir.n} casos. ${dir.n < 10 ? 'Muy pocos casos para concluir.' : dir.pct >= 60 ? 'Van bien encaminadas.' : 'Todavía no: con más publicaciones medidas se corrigen.'}</span>`
    : '<b>—</b><span>Aún no hay suficientes casos.</span>';
  return `<div class="pred-precision">
    <div><small>🎯 Precisión real</small>${real}</div>
    <div><small>🧪 Precisión estimada con tu historial</small>${estimada}</div>
    <div><small>🎲 ¿Las probabilidades son honestas?</small>${probs}</div>
  </div>`;
}

function estadoSeguimiento(i) {
  const o = i.out, fecha = i.act?.fecha;
  const hoy = hoyMx();
  const puede = decide();
  const cambiar = puede && (!o || o.estado !== 'medido_7d')
    ? `<button type="button" class="pred-link" data-pa="elegir-pub" data-id="${i.id}">${o?.media_id ? '¿No es esta? Cambiar' : 'Elegir la publicación'}</button>` : '';
  const noPub = puede && (!o || ['pendiente', 'sugerido', 'sin_coincidencia'].includes(o.estado))
    ? `<button type="button" class="pred-link" data-pa="no-publicada" data-id="${i.id}">No se publicó</button>` : '';
  if (!o || o.estado === 'pendiente') {
    if (fecha && fecha > hoy) return `<p>📅 Programada para el ${s(fechaCorta(fecha))}. La buscaremos entre el ${s(fechaCorta(sumarDias(fecha, -1)))} y el ${s(fechaCorta(sumarDias(fecha, 2)))}.</p>`;
    return `<p>⏳ Esperando la publicación (la buscamos cada mañana después de actualizar las cifras de Meta).</p><div class="pred-acciones">${cambiar}${noPub}</div>`;
  }
  if (o.estado === 'sugerido') {
    return `<p>❓ <strong>¿Es alguna de estas la publicación?</strong></p>
      <ul class="pred-candidatas">${(o.candidatos ?? []).map(c => `<li>
        <span>${s(fechaPub(c.published_at))} · parecido ${Math.round((c.similitud ?? 0) * 100)}%</span>
        <q>${s(c.caption || '(sin texto)')}</q>
        <span class="pred-acciones">${c.permalink && /^https:\/\//.test(c.permalink) ? `<a href="${a(c.permalink)}" target="_blank" rel="noopener noreferrer">Ver</a>` : ''}
        ${puede ? `<button type="button" class="cs-btn-sec" data-pa="confirmar" data-id="${i.id}" data-media="${a(c.media_id)}">✅ Sí, es esta</button>` : ''}</span>
      </li>`).join('')}</ul>
      <div class="pred-acciones">${cambiar}${noPub}</div>`;
  }
  if (o.estado === 'sin_coincidencia') return `<p>🔍 No encontramos una publicación parecida entre el ${s(fechaCorta(sumarDias(fecha, -1)))} y el ${s(fechaCorta(sumarDias(fecha, 2)))}.</p><div class="pred-acciones">${cambiar}${noPub}</div>`;
  if (o.estado === 'no_publicada') return `<p>🚫 Marcada como no publicada; no cuenta para la precisión.</p><div class="pred-acciones">${cambiar}</div>`;
  const vinculo = `🔗 Vinculada ${o.match_method === 'auto' ? 'automáticamente' : 'a mano'}${o.published_at ? ` (publicada ${s(fechaPub(o.published_at))})` : ''}.`;
  if (o.estado === 'confirmado') return `<p>${vinculo} Se mide a las 48 h y a los 7 días.</p><div class="pred-acciones">${cambiar}</div>`;
  if (o.estado === 'medido_48h') return `<p>${vinculo}</p><p>📏 A 48 h: índice <strong>${o.indice_48h}</strong> (predicción ${o.predicted_score}). El resultado final llega a los 7 días.</p><div class="pred-acciones">${cambiar}</div>`;
  return `<p>✅ Predicción <strong>${o.predicted_score}</strong> → real <strong>${o.indice_7d}</strong> · precisión <strong>${o.precision_pct}%</strong></p>`;
}

function selectorPublicacion(i) {
  const sel = est.selector;
  if (!sel || sel.ideaId !== i.id) return '';
  if (sel.cargando) return '<p class="mi-rango">Buscando publicaciones…</p>';
  if (!sel.opciones.length) return '<p class="mi-rango">No hay publicaciones de esa red entre 3 días antes y 5 después de la fecha.</p>';
  return `<div class="pred-acciones">
    <select id="pred-sel-${i.id}" aria-label="Publicación">${sel.opciones.map(p => `<option value="${a(p.media_id)}">${s(fechaPub(p.published_at))} — ${s(String(p.caption || '(sin texto)').replace(/\s+/g, ' ').slice(0, 70))}</option>`).join('')}</select>
    <button type="button" class="cs-btn-pri" data-pa="confirmar-sel" data-id="${i.id}">Vincular</button>
    <button type="button" class="cs-btn-sec" data-pa="cerrar-sel">Cancelar</button>
  </div>`;
}

function bloqueSeguimiento() {
  if (!est.precision && !est.seguimiento.length) return '';
  return `<section class="pred-bloque">
    <h3>🎯 Precisión y seguimiento</h3>
    ${tarjetasPrecision()}
    ${est.seguimiento.length ? `<ul class="pred-seguimiento">${est.seguimiento.map(i => `<li>
      <div class="pred-fila-cab">${pastilla(i.score)}<div class="pred-fila-titulo"><strong>${s(i.title)}</strong>
        <span class="mi-rango" style="margin:0;">${s(FORMATOS[i.formato] ?? i.formato)} · ${s(REDES[i.red] ?? i.red)} · en calendario para el ${s(fechaCorta(i.act?.fecha))}</span></div></div>
      ${estadoSeguimiento(i)}
      ${selectorPublicacion(i)}
    </li>`).join('')}</ul>` : '<p class="mi-rango">Cuando mandes ideas al calendario, aquí verás si se publicaron y qué tan cerca estuvo la predicción.</p>'}
    <p class="mi-tile-nota">Precisión de una pieza = 100 − |score predicho − índice real a 7 días|. El índice real es el mismo de Contenido maestro (0–100, contra tus publicaciones del mismo formato).</p>
  </section>`;
}

async function abrirSelector(ideaId) {
  const i = est.seguimiento.find(x => x.id === ideaId);
  if (!i?.act?.fecha) return;
  est.selector = { ideaId, cargando: true, opciones: [] };
  pintar();
  const desde = new Date(`${sumarDias(i.act.fecha, -3)}T00:00:00-06:00`).toISOString();
  const hasta = new Date(`${sumarDias(i.act.fecha, 6)}T00:00:00-06:00`).toISOString();
  const { data } = await est.sb.from('meta_content_insights').select('media_id, caption, published_at')
    .eq('company_id', est.companyId).eq('channel', i.red).gte('published_at', desde).lt('published_at', hasta).order('published_at');
  if (est.selector?.ideaId !== ideaId) return;
  est.selector = { ideaId, cargando: false, opciones: data ?? [] };
  pintar();
}

// ── Acciones ────────────────────────────────────────────────────────
async function invocar(body) {
  const { data, error } = await est.sb.functions.invoke('predictivo', { body: { ...body, company_id: est.companyId } });
  if (error) {
    let msg = 'No se pudo completar. Intenta de nuevo.';
    try { msg = (await error.context?.json())?.error || msg; } catch { /* sin cuerpo */ }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

async function conOcupado(clave, fn) {
  if (est.ocupado.has(clave)) return;
  est.ocupado.add(clave);
  pintar();
  try { await fn(); } catch (e) { showToast(e.message || 'Error', 'error'); } finally { est.ocupado.delete(clave); pintar(); }
}

async function clic(ev) {
  const b = ev.target.closest('[data-pa]');
  if (!b || !est.el.contains(b)) return;
  const id = Number(b.dataset.id);
  const idea = est.ideas.find(i => i.id === id);
  switch (b.dataset.pa) {
    case 'abrir':
      est.abiertas.has(id) ? est.abiertas.delete(id) : est.abiertas.add(id);
      pintar();
      break;
    case 'generar':
      if (est.run && !(await showConfirm('¿Generar las ideas de nuevo? Se reemplazan las que no has mandado al calendario.'))) return;
      await conOcupado('generar', async () => {
        const r = await invocar({ action: 'generar' });
        if (r?.error) throw new Error(r.error);
        showToast('Ideas actualizadas');
        await cargar();
      });
      break;
    case 'detalle':
      await conOcupado(`det-${id}`, async () => {
        const r = await invocar({ action: 'detalle', idea_id: id });
        if (idea) idea.detail = r.detail;
      });
      break;
    case 'publicar': {
      const fecha = est.el.querySelector(`#pred-fecha-${id}`)?.value || mananaMx();
      await conOcupado(`pub-${id}`, async () => {
        await invocar({ action: 'publicar', idea_id: id, fecha });
        if (idea) idea.status = 'publicar';
        showToast(`Agregada al calendario para el ${fechaCorta(fecha)}`);
      });
      break;
    }
    case 'descartar':
      await conOcupado(`des-${id}`, async () => {
        await invocar({ action: 'descartar', idea_id: id });
        est.ideas = est.ideas.filter(i => i.id !== id);
      });
      break;
    case 'ocultar-evento':
      if (!(await showConfirm('¿Ocultar esta fecha? Dejará de tomarse en cuenta para tus ideas.'))) return;
      await conOcupado(`evt-${id}`, async () => {
        const { error } = await est.sb.from('company_event_hidden').insert({ company_id: est.companyId, event_id: id });
        if (error && error.code !== '23505') throw new Error(error.message);
        est.ocultos.add(id);
      });
      break;
    case 'buscar-tema': await buscarTema(); break;
    case 'evento-porque':
      est.porQueEvento.has(id) ? est.porQueEvento.delete(id) : est.porQueEvento.add(id);
      pintar();
      break;
    case 'ver-noaplican': est.verNoAplican = !est.verNoAplican; pintar(); break;
    case 'tema-porque':
      est.porQueTema.has(id) ? est.porQueTema.delete(id) : est.porQueTema.add(id);
      pintar();
      break;
    case 'ocultar-tema':
      if (!(await showConfirm('¿Ocultar esta fecha? Ya no se mostrará.'))) return;
      await conOcupado(`tema-${id}`, async () => {
        const { error } = await est.sb.rpc('hide_topic_event', { p_id: id });
        if (error) throw new Error(error.message);
        est.temas = est.temas.filter(x => x.id !== id);
      });
      break;
    case 'editar-ciudad': est.editandoCiudad = true; pintar(); break;
    case 'editar-giro': est.editandoGiro = true; est.giroBorrador = null; pintar(); break;
    case 'cancelar-giro': est.editandoGiro = false; est.giroBorrador = null; pintar(); break;
    case 'guardar-giro-otro': await guardarGiroOtro(); break;
    case 'cancelar-ciudad': est.editandoCiudad = false; pintar(); break;
    case 'guardar-ciudad': {
      const ciudad = est.el.querySelector('#pred-ciudad')?.value.trim();
      const estado = est.el.querySelector('#pred-estado')?.value;
      if (!ciudad || !estado) { showToast('Escribe la ciudad y elige el estado', 'error'); return; }
      await conOcupado('ciudad', async () => {
        const { error } = await est.sb.rpc('set_company_location', { p_company_id: est.companyId, p_city: ciudad, p_state: estado });
        if (error) throw new Error(error.message);
        const { data } = await est.sb.from('companies').select('city, state, industry, industry_other').eq('id', est.companyId).maybeSingle();
        est.empresa = data ?? est.empresa;
        est.editandoCiudad = false;
        showToast('Ciudad guardada. Buscando eventos locales…');
      });
      if (est.empresa?.city) await buscarEventos();
      break;
    }
    case 'contexto': await buscarEventos(); break;
    case 'elegir-pub': await abrirSelector(id); break;
    case 'cerrar-sel': est.selector = null; pintar(); break;
    case 'confirmar':
    case 'confirmar-sel':
    case 'no-publicada': {
      const accion = b.dataset.pa;
      const mediaId = accion === 'confirmar' ? b.dataset.media : accion === 'confirmar-sel' ? est.el.querySelector(`#pred-sel-${id}`)?.value : null;
      if (accion !== 'no-publicada' && !mediaId) return;
      if (accion === 'no-publicada' && !(await showConfirm('¿Marcar que esta idea no se publicó? No contará para la precisión.'))) return;
      await conOcupado(`seg-${id}`, async () => {
        const r = await invocar({ action: 'confirmar_publicacion', idea_id: id, media_id: mediaId });
        est.selector = null;
        await cargarSeguimiento();
        showToast(accion === 'no-publicada' ? 'Marcada como no publicada' : (r?.medicion?.medidas_7d ? 'Vinculada y medida' : 'Publicación vinculada; se medirá a las 48 h y 7 días'));
      });
      break;
    }
  }
}

async function buscarEventos() {
  await conOcupado('contexto', async () => {
    const r = await invocar({ action: 'contexto' });
    const n = r?.encontrados ?? null;
    showToast(n == null ? 'Eventos de tu ciudad actualizados' : `Se encontraron ${n} eventos con fuente (${r.nuevos ?? 0} nuevos). Se usarán en las próximas ideas.`);
  });
}

async function cambio(ev) {
  const t = ev.target;
  if (t.dataset.pc === 'red') { est.filtroRed = t.value; pintar(); }
  else if (t.dataset.pc === 'formato') { est.filtroFormato = t.value; pintar(); }
  else if (t.dataset.pc === 'giro' && t.value) {
    if (t.value === 'otro') {
      est.giroBorrador = 'otro';
      pintar();
      est.el.querySelector('#pred-giro-otro')?.focus();
      return;
    }
    await guardarGiro(t.value);
  }
}

// Con giro "Otro" se muestra la categoría que escribió el negocio (v58).
function etiquetaGiro(e) {
  return (e.industry === 'otro' && e.industry_other) ? e.industry_other : (GIROS[e.industry] ?? e.industry);
}

async function guardarGiro(giro, otro = null) {
  const { error } = await est.sb.rpc('set_company_industry', { p_company_id: est.companyId, p_industry: giro, p_other: otro });
  if (error) { showToast(error.message, 'error'); return; }
  est.empresa = { ...(est.empresa ?? {}), industry: giro, industry_other: giro === 'otro' ? otro : null };
  est.editandoGiro = false;
  est.giroBorrador = null;
  showToast(`Giro guardado: ${etiquetaGiro(est.empresa)}`);
  pintar();
}

async function guardarGiroOtro() {
  const texto = (est.el.querySelector('#pred-giro-otro')?.value ?? '').replace(/\s+/g, ' ').trim();
  if (texto.length < 2) { showToast('Escribe la categoría de tu negocio, p. ej. Veterinaria', 'error'); return; }
  await guardarGiro('otro', texto.slice(0, 60));
}
