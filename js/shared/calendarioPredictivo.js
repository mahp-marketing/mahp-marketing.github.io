// ============================================================
// 🔮 Calendario predictivo (v54, RFC-001 fase B)
// Planeación de 7, 15 o 30 días en la pestaña Calendario. La función
// `predictivo` solo encola; un worker avanza por pasos y aquí se
// consulta el avance. Mientras el modelo no le gane a adivinar, el
// score solo desempata: el plan se arma por fechas, objetivos, variedad
// y un experimento de una sola variable por semana.
// ============================================================
import { sHtml as s, showToast, showConfirm } from '../ui.js';
import { nivel, detalle } from './predictivo.js';
import { cargarVerdes } from './hashtagsVerdes.js';

const est = {
  sb: null, companyId: null, el: null, rol: null, onAceptar: null,
  ajustes: null, run: null, ideas: [], equipo: [], abiertas: new Set(), seleccion: new Set(), vistas: new Set(), asignacion: {},
  horizonte: null, inicio: null, sondeo: null, ocupado: false,
};
const decide = () => ['company_admin', 'director', 'super_admin'].includes(est.rol);
// Agregar al calendario: también el colaborador (PO 2026-12-20); generar, cambiar, descartar y asignar siguen siendo de admin y director.
const agrega = () => decide() || est.rol === 'collaborator';
const HORIZONTES = [[7, 'Semana'], [15, 'Quincena'], [30, 'Mes']];
const CONF_ICONO = { muy_alta: '🟢 Muy alta', alta: '🟡 Alta', media: '🟠 Media', experimental: '🔴 Experimental' };
const OBJETIVO = {
  engagement: '❤️ Engagement', mensajes: '💬 Mensajes', alcance: '📣 Alcance', comunidad: '🤝 Comunidad',
  comentarios: '💭 Comentarios', compartidos: '🔁 Compartidos', conversion: '🛒 Conversión', crecimiento: '📈 Crecimiento',
};
const RED = { instagram: '📸 Instagram', facebook: '📘 Facebook', tiktok: '🎵 TikTok' };
const DIA = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const PASO = { candidatos: 'Buscando ideas', asignar: 'Acomodando ideas en los días', detalle: 'Escribiendo los guiones de la primera semana' };

function hoyMx() { return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' }); }
function sumarDias(f, n) { const d = new Date(`${f}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function lunesSiguiente(f) { const d = new Date(`${f}T12:00:00Z`).getUTCDay(); return sumarDias(f, ((8 - d) % 7) || 7); }
function fechaLarga(f) {
  const d = new Date(`${f}T12:00:00Z`);
  return `${DIA[d.getUTCDay()]} ${d.getUTCDate()} ${d.toLocaleDateString('es-MX', { month: 'short', timeZone: 'UTC' })}`;
}

export async function renderCalendarioPredictivo(supabase, companyId, idCont, onAceptar) {
  const el = document.getElementById(idCont);
  if (!el) return;
  Object.assign(est, { sb: supabase, companyId: Number(companyId), el, onAceptar });
  if (!el.dataset.enlazado) {
    el.addEventListener('click', clic);
    el.addEventListener('change', cambio);
    el.dataset.enlazado = '1';
  }
  el.innerHTML = '<p class="mi-rango">Cargando calendario predictivo…</p>';
  await cargarVerdes(supabase, companyId);
  await cargar();
}

async function cargar() {
  const sb = est.sb;
  const [{ data: rol }, { data: ajustes }, { data: runs, error }, { data: equipo }] = await Promise.all([
    sb.rpc('my_role'),
    sb.from('predictive_settings').select('*').eq('company_id', est.companyId).maybeSingle(),
    sb.from('predictive_runs').select('id, status, step, progress, summary, error, horizon_days, period_start, period_end, created_at, finished_at')
      .eq('company_id', est.companyId).eq('kind', 'calendario').order('created_at', { ascending: false }).limit(1),
    sb.from('company_members').select('id, full_name').eq('company_id', est.companyId).eq('role', 'collaborator'),
  ]);
  if (error) { est.el.innerHTML = `<p class="insp-proximo">No se pudo cargar el calendario predictivo. ${s(error.message)}</p>`; return; }
  est.rol = rol;
  est.ajustes = ajustes ?? { auto_semanal: false, piezas_por_dia: 1, horizonte_default: 7 };
  est.horizonte ??= est.ajustes.horizonte_default ?? 7;
  est.inicio ??= lunesSiguiente(hoyMx());
  est.equipo = equipo ?? [];
  const previo = est.run?.id;
  est.run = (runs ?? [])[0] ?? null;
  est.ideas = [];
  if (est.run?.status === 'lista') {
    const { data } = await sb.from('predictive_ideas')
      .select('id, title, formato, red, tema, gancho, cta, dificultad, apoyo, resumen, score, confianza, exploracion, fecha, hora, objetivo, reasons, detail, recursos, status, activity_id')
      .eq('run_id', est.run.id).order('fecha').order('hora');
    est.ideas = data ?? [];
    const nuevas = est.ideas.filter(i => i.status === 'nueva').map(i => i.id);
    // Todo seleccionado al abrir un calendario; después se respeta lo que marcó la persona.
    est.seleccion = previo === est.run.id ? new Set(nuevas.filter(x => est.seleccion.has(x) || !est.vistas.has(x))) : new Set(nuevas);
    est.vistas = new Set(nuevas);
  }
  pintar();
  vigilar();
}

function vigilar() {
  clearTimeout(est.sondeo);
  if (['en_cola', 'generando'].includes(est.run?.status)) est.sondeo = setTimeout(cargar, 5000);
}

// ── Pintado ─────────────────────────────────────────────────────────
function pintar() {
  est.el.innerHTML = `
    <div class="cal-pred">
      <p class="mi-tile-nota">Un plan de publicaciones con fechas, horario, objetivo y guion. Cada semana incluye un pequeño experimento para aprender qué le funciona a tu audiencia.</p>
      ${decide() ? controles() : '<p class="mi-tile-nota">El administrador o el director generan el calendario. Tú puedes agregar las publicaciones que vayas a hacer: quedan a tu nombre.</p>'}
      ${cuerpo()}
    </div>`;
}

function controles() {
  const a = est.ajustes;
  return `<div class="cal-pred-controles">
    <div class="cal-pred-horizonte" role="group" aria-label="Periodo">
      ${HORIZONTES.map(([n, t]) => `<button type="button" class="cal-pred-tab${est.horizonte === n ? ' activo' : ''}" data-horizonte="${n}" aria-pressed="${est.horizonte === n}">${t}</button>`).join('')}
    </div>
    <label class="cal-pred-campo">Desde <input type="date" data-campo="inicio" value="${s(est.inicio)}" min="${hoyMx()}" max="${sumarDias(hoyMx(), 60)}"></label>
    <button type="button" class="btn-auto cal-pred-generar" data-accion="generar" ${est.ocupado || ['en_cola', 'generando'].includes(est.run?.status) ? 'disabled' : ''}>🔮 Generar calendario</button>
    <details class="cal-pred-ajustes">
      <summary>Ajustes</summary>
      <label class="cal-pred-campo">Publicaciones por día
        <select data-campo="piezas_por_dia">${[1, 2].map(n => `<option value="${n}"${a.piezas_por_dia === n ? ' selected' : ''}>${n}</option>`).join('')}</select>
      </label>
      <label class="cal-pred-campo"><input type="checkbox" data-campo="auto_semanal"${a.auto_semanal ? ' checked' : ''}> Generar la semana siguiente cada domingo a las 6 am (te llega una notificación para revisarla)</label>
    </details>
  </div>`;
}

function cuerpo() {
  const r = est.run;
  if (!r) return '<p class="insp-proximo">Aún no has generado un calendario predictivo.</p>';
  if (['en_cola', 'generando'].includes(r.status)) {
    const p = r.progress ?? {};
    const total = Math.ceil((r.horizon_days ?? 7) / 7);
    const paso = r.step === 'candidatos' ? `${PASO.candidatos} (bloque ${Math.min((p.bloque ?? 0) + 1, total)} de ${total})` : PASO[r.step] ?? 'En cola';
    return `<div class="cal-pred-progreso" role="status"><span class="cal-pred-giro" aria-hidden="true"></span>
      Generando el calendario del ${fechaLarga(r.period_start)} al ${fechaLarga(r.period_end)}: ${s(paso)}… Puede tardar unos minutos; puedes salir de la página.</div>`;
  }
  if (r.status === 'fallida') return `<p class="insp-proximo">⚠️ No se pudo generar el calendario: ${s(r.error ?? 'error desconocido')}. Intenta de nuevo.</p>`;
  const sum = r.summary ?? {};
  const nuevas = est.ideas.filter(i => i.status === 'nueva');
  const porFecha = new Map();
  for (const i of est.ideas) { if (!porFecha.has(i.fecha)) porFecha.set(i.fecha, []); porFecha.get(i.fecha).push(i); }
  return `
    <div class="cal-pred-cab">
      <strong>Del ${fechaLarga(r.period_start)} al ${fechaLarga(r.period_end)}</strong>
      <span class="mi-tile-nota">${est.ideas.length} publicaciones · ${resumenObjetivos(sum.objetivos)}</span>
    </div>
    ${sum.senal && !sum.senal.con_senal ? `<div class="pred-aviso" role="note">⚠️ <strong>El score es orientativo.</strong> Con tus datos aún no predice mejor que adivinar, así que el plan se armó por fechas, objetivos y variedad. Por eso la confianza aparece como 🔴 experimental.</div>` : ''}
    ${(sum.experimentos ?? []).map(x => `<div class="cal-pred-exp" role="note">🧪 <strong>Experimento del ${fechaLarga(x.inicio)} al ${fechaLarga(x.fin)}:</strong> ${s(x.pregunta)} Las ${x.piezas} piezas marcadas con 🧪 solo cambian eso; publícalas tal cual para poder comparar.</div>`).join('')}
    <ol class="cal-pred-dias">
      ${[...porFecha.entries()].map(([f, xs]) => `<li class="cal-pred-dia"><div class="cal-pred-fecha">${fechaLarga(f)}</div><div class="cal-pred-piezas">${xs.map(pieza).join('')}</div></li>`).join('')}
    </ol>
    ${agrega() && nuevas.length ? `<div class="cal-pred-pie">
      <label class="cal-pred-sel-todas"><input type="checkbox" data-sel-todas${est.seleccion.size === nuevas.length ? ' checked' : ''}> Seleccionar todas</label>
      <span class="mi-tile-nota">${est.seleccion.size} de ${nuevas.length} seleccionadas</span>
      <button type="button" class="btn-auto cal-pred-sec" data-accion="aceptar-sel" ${est.seleccion.size && !est.ocupado ? '' : 'disabled'}>📅 Agregar seleccionadas</button>
      <button type="button" class="btn-auto" data-accion="aceptar-todo" ${est.ocupado ? 'disabled' : ''}>📅 Agregar todas (${nuevas.length})</button>
    </div>` : ''}`;
}

function resumenObjetivos(o) {
  if (!o) return '';
  return Object.entries(o).filter(([, n]) => n).map(([k, n]) => `${OBJETIVO[k] ?? k} ${n}`).join(' · ');
}

function pieza(i) {
  const n = nivel(i.score);
  const abierta = est.abiertas.has(i.id);
  const estado = i.status === 'publicar' ? '<span class="badge badge-green">✓ En el calendario</span>'
    : i.status === 'descartada' ? '<span class="badge">Descartada</span>' : '';
  const editable = decide() && i.status === 'nueva';
  const agregable = agrega() && i.status === 'nueva';
  return `<article class="cal-pred-pieza${i.status !== 'nueva' ? ' decidida' : ''}" data-id="${i.id}">
    <div class="cal-pred-pieza-cab">
      ${agregable ? `<label class="cal-pred-sel${est.seleccion.has(i.id) ? ' marcada' : ''}" title="Seleccionar para agregar varias a la vez"><input type="checkbox" data-sel="${i.id}" aria-label="Seleccionar ${s(i.title)}"${est.seleccion.has(i.id) ? ' checked' : ''}><span>Seleccionar</span></label>` : ''}
      <div class="pred-fila-titulo">
        <strong>${i.exploracion ? '🧪 ' : ''}${s(i.title)}</strong>
        <span class="pred-etiquetas">
          ${i.hora ? `<span class="pred-chip">🕒 ${s(String(i.hora).slice(0, 5))}</span>` : ''}
          <span class="pred-chip">${s(RED[i.red] ?? i.red)} · ${s(i.formato)}</span>
          ${i.objetivo ? `<span class="pred-chip">${s(OBJETIVO[i.objetivo] ?? i.objetivo)}</span>` : ''}
          <span class="pred-score pred-${n.clave}" title="Score predictivo">${i.score} · ${n.texto}</span>
          <span class="badge" title="Cuántos datos respaldan el score">Confianza ${s(CONF_ICONO[i.confianza] ?? i.confianza)}</span>
          ${estado}
        </span>
      </div>
    </div>
    ${i.resumen ? `<p class="mi-tile-nota">${s(i.resumen)}</p>` : ''}
    <div class="pred-acciones">
      <button type="button" class="pred-link" data-accion="ver" data-id="${i.id}" aria-expanded="${abierta}">${abierta ? 'Ocultar' : 'Ver guion y por qué'}</button>
      ${agregable ? `<button type="button" class="cs-btn-pri" data-accion="aceptar-una" data-id="${i.id}">📅 Agregar al calendario</button>` : ''}
      ${editable ? `<button type="button" class="pred-link" data-accion="otra" data-id="${i.id}">↻ Otra idea</button>
        <button type="button" class="pred-link" data-accion="descartar" data-id="${i.id}">Descartar</button>
        <label class="cal-pred-asignar">Responsable
          <select data-asignar="${i.id}"><option value="">Sin asignar</option>${est.equipo.map(c => `<option value="${s(c.id)}"${est.asignacion[i.id] === c.id ? ' selected' : ''}>${s(c.full_name || 'Colaborador')}</option>`).join('')}</select>
        </label>` : ''}
    </div>
    ${abierta ? `<div class="cal-pred-detalle">
      ${i.detail ? detalle({ ...i.detail, recursos: i.detail.recursos ?? i.recursos }, i.red) : '<p class="mi-rango">Escribiendo el guion…</p>'}
      ${(i.reasons ?? []).length ? `<div class="pred-porque"><strong>Por qué este día</strong><ul>${i.reasons.map(x => `<li>${s(x)}</li>`).join('')}</ul></div>` : ''}
    </div>` : ''}
  </article>`;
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

async function guardarAjuste(campo, valor) {
  const fila = { company_id: est.companyId, [campo]: valor, updated_at: new Date().toISOString() };
  const { error } = await est.sb.from('predictive_settings').upsert(fila, { onConflict: 'company_id' });
  if (error) { showToast('No se pudo guardar el ajuste: ' + error.message, 'error'); pintar(); return; }
  est.ajustes = { ...est.ajustes, [campo]: valor };
  showToast(campo === 'auto_semanal' ? (valor ? 'Listo: cada domingo se generará la semana siguiente.' : 'Generación automática apagada.') : 'Ajuste guardado.', 'success');
}

async function cambio(e) {
  const t = e.target;
  if (t.hasAttribute('data-sel-todas')) {
    const nuevas = est.ideas.filter(i => i.status === 'nueva').map(i => i.id);
    est.seleccion = t.checked ? new Set(nuevas) : new Set();
    pintar();
  } else if (t.dataset.sel) {
    const id = Number(t.dataset.sel);
    t.checked ? est.seleccion.add(id) : est.seleccion.delete(id);
    pintar();
  } else if (t.dataset.asignar) {
    est.asignacion[t.dataset.asignar] = t.value || undefined;
  } else if (t.dataset.campo === 'inicio') {
    est.inicio = t.value || lunesSiguiente(hoyMx());
  } else if (t.dataset.campo === 'piezas_por_dia') {
    await guardarAjuste('piezas_por_dia', Number(t.value));
  } else if (t.dataset.campo === 'auto_semanal') {
    await guardarAjuste('auto_semanal', t.checked);
  }
}

async function clic(e) {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  if (b.dataset.horizonte) { est.horizonte = Number(b.dataset.horizonte); pintar(); return; }
  const id = Number(b.dataset.id);
  const accion = b.dataset.accion;
  if (accion === 'ver') return ver(id);
  if (!accion || est.ocupado) return;
  est.ocupado = true;
  b.disabled = true;
  try {
    if (accion === 'generar') {
      if (est.run?.status === 'lista' && est.ideas.some(i => i.status === 'nueva')
        && !(await showConfirm('El calendario actual tiene publicaciones sin agregar. Si generas otro, este dejará de mostrarse. ¿Continuar?'))) return;
      await invocar({ action: 'calendario', horizon_days: est.horizonte, start_date: est.inicio });
      showToast('Generando el calendario. Te avisamos aquí cuando esté listo.', 'success');
      est.abiertas.clear(); est.asignacion = {};
    } else if (accion === 'otra') {
      await invocar({ action: 'regenerar_dia', idea_id: id });
      est.abiertas.delete(id);
    } else if (accion === 'descartar') {
      await invocar({ action: 'descartar', idea_id: id });
    } else if (['aceptar-una', 'aceptar-sel', 'aceptar-todo'].includes(accion)) {
      const ids = accion === 'aceptar-una' ? [id] : accion === 'aceptar-todo' ? est.ideas.filter(i => i.status === 'nueva').map(i => i.id) : [...est.seleccion];
      if (!ids.length) return;
      const asignaciones = Object.fromEntries(ids.filter(x => est.asignacion[x]).map(x => [x, est.asignacion[x]]));
      const r = await invocar({ action: 'aceptar', idea_ids: ids, asignaciones });
      showToast(r.creadas === 1 ? 'Publicación agregada al calendario.' : `${r.creadas} publicaciones agregadas al calendario.`, 'success');
      await est.onAceptar?.();
    }
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    est.ocupado = false;
  }
  await cargar();
}

async function ver(id) {
  if (est.abiertas.has(id)) { est.abiertas.delete(id); pintar(); return; }
  est.abiertas.add(id);
  pintar();
  const i = est.ideas.find(x => x.id === id);
  if (!i || i.detail) return;
  try {
    const r = await invocar({ action: 'detalle', idea_id: id });
    i.detail = r.detail;
  } catch (err) {
    showToast(err.message, 'error');
    est.abiertas.delete(id);
  }
  pintar();
}
