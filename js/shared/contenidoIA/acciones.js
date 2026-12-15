// Contenido IA — Centro de acciones y Constructor inteligente (v65).
// Las 12 acciones y el constructor comparten un flujo guiado: qué, para
// quién, cómo, material → Generar. La definición de cada acción (campos,
// secciones, guía) vive en el servidor (_shared/ai/contenidoIA.ts) y llega
// con la acción 'catalogo', así que agregar una acción no toca este archivo.
import {
  ctx, est, fijar, esc, mdSeguro, toast, catalogo, invocar, opcionesCampana, nombreCampana, guardarTexto, copiar,
  salidaATexto, elegirActivos, urlsFirmadas, TIPOS, fechaHora, puedeAdministrar,
} from './comun.js';
import { showConfirm } from '../../ui.js';
import { avisoGancho } from '../ganchoInstagram.js';
import { cargarVerdes, hashtagsHtml } from '../hashtagsVerdes.js';

// Secciones que son el texto de una publicación (las demás son guiones, prompts o notas).
const SECCIONES_TEXTO = ['copy', 'corta', 'media', 'larga'];
const esTextoInstagram = (g, i) => /^instagram$/i.test(g.inputs?.plataforma ?? '') && SECCIONES_TEXTO.includes(g.output.secciones[i]?.clave);

let cont = null, cat = null, historial = [], material = [], generando = false;

const ETIQUETAS = {
  objetivo: 'Objetivo', plataforma: 'Plataforma', formato: 'Formato', estilo: 'Estilo', tono: 'Tono', duracion: 'Duración', idioma: 'Idioma',
};
const PASOS = [
  { n: 1, t: 'Qué', campos: ['objetivo', 'plataforma', 'formato'] },
  { n: 2, t: 'Para quién', campos: ['idioma'] },
  { n: 3, t: 'Cómo', campos: ['estilo', 'tono', 'duracion'] },
];

export async function render(el, params = {}) {
  cont = el;
  cont.innerHTML = '<div class="skeleton skeleton-line mid"></div>';
  try { cat = await catalogo(); } catch (e) { cont.innerHTML = `<p class="mi-aviso">${esc(e.message)}</p>`; return; }
  cont.addEventListener('click', clic);
  cont.addEventListener('change', e => { if (e.target.matches('[data-asignar]')) asignar(e); });
  if (params.material?.length) {
    const { data } = await ctx.sb.from('content_assets').select('id, kind, title, storage_path').in('id', params.material).eq('company_id', ctx.companyId);
    material = data ?? [];
  } else if (!params.accion) material = [];
  if (params.accion) fijar({ accion: params.accion, generacion: null });
  await Promise.all([cargarHistorial(), cargarVerdes(ctx.sb, ctx.companyId)]);
  pintar();
}

async function cargarHistorial() {
  const { data } = await ctx.sb.from('content_generations').select('id, action, inputs, output, status, campaign_id, created_at, created_by')
    .eq('company_id', ctx.companyId).eq('status', 'ok').order('created_at', { ascending: false }).limit(20);
  historial = data ?? [];
}

const accionDe = id => cat.acciones.find(a => a.id === id) ?? null;

function pintar() {
  const e = est();
  if (e.generacion) return pintarResultado(e.generacion);
  if (e.accion && accionDe(e.accion)) return pintarFlujo(accionDe(e.accion));
  const [constructor, ...acciones] = cat.acciones;
  cont.innerHTML = `
    <div class="cx-acc">
      <button type="button" class="cx-constructor" data-abrir="${constructor.id}">
        <span class="cx-constructor-ic">${constructor.icono}</span>
        <span><b>${esc(constructor.nombre)}</b><small>${esc(constructor.descripcion)}</small></span>
        <i class="fa-solid fa-arrow-right"></i>
      </button>
      <h3 class="cx-h">Acciones rápidas</h3>
      <div class="cx-acc-grid">${acciones.map(a => `
        <button type="button" class="cx-acc-card" data-abrir="${a.id}"><span class="cx-acc-ic">${a.icono}</span><b>${esc(a.nombre)}</b><small>${esc(a.descripcion)}</small></button>`).join('')}
      </div>
      <h3 class="cx-h">Generado recientemente</h3>
      ${historial.length ? `<div class="cx-hist">${historial.map(g => `
        <button type="button" class="cx-hist-it" data-gen="${g.id}">
          <span>${accionDe(g.action)?.icono ?? '✨'}</span>
          <span><b>${esc(g.output?.titulo ?? accionDe(g.action)?.nombre ?? g.action)}</b><small>${esc(accionDe(g.action)?.nombre ?? '')} · ${fechaHora(g.created_at)}${g.campaign_id && nombreCampana(g.campaign_id) ? ` · ${esc(nombreCampana(g.campaign_id))}` : ''}</small></span>
        </button>`).join('')}</div>` : '<p class="cx-mute">Todavía no has generado contenido. Elige una acción para empezar.</p>'}
    </div>`;
}

function selectCampo(a, campo, valor) {
  const opciones = cat.campos[campo] ?? [];
  const v = valor ?? a.defectos?.[campo] ?? (campo === 'tono' ? 'Usar el tono de la marca' : campo === 'idioma' ? 'Español' : '');
  return `<label>${ETIQUETAS[campo]}<select data-campo="${campo}"><option value="">—</option>${opciones.map(o => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`;
}

async function pintarFlujo(a) {
  const previos = est().previos ?? {};
  const pasos = PASOS.map(p => ({ ...p, campos: p.campos.filter(c => a.campos.includes(c)) }));
  const firm = await urlsFirmadas(material.filter(m => m.kind === 'imagen' && m.storage_path).map(m => m.storage_path));
  cont.innerHTML = `
    <div class="cx-flujo">
      <button type="button" class="cx-volver" data-volver><i class="fa-solid fa-arrow-left"></i> Acciones</button>
      <div class="cx-flujo-cab"><span class="cx-acc-ic grande">${a.icono}</span><div><h3>${esc(a.nombre)}</h3><p class="cx-mute">${esc(a.descripcion)}</p></div></div>
      <div class="cx-paso"><span class="cx-paso-n">1</span><div class="cx-paso-c">
        <label>${esc(a.tema)}<textarea id="cx-tema" rows="3" maxlength="1500" placeholder="Cuéntale a Claude con tus palabras">${esc(previos.tema ?? '')}</textarea></label>
        <div class="cx-campos">${pasos[0].campos.map(c => selectCampo(a, c, previos[c])).join('')}</div>
      </div></div>
      <div class="cx-paso"><span class="cx-paso-n">2</span><div class="cx-paso-c">
        <label>Audiencia <small class="cx-mute">(opcional: si no, usa el público de tu marca)</small><input type="text" id="cx-audiencia" maxlength="300" value="${esc(previos.audiencia ?? '')}" placeholder="Ej. Parejas jóvenes que buscan dónde cenar el viernes"></label>
        <div class="cx-campos">${pasos[1].campos.map(c => selectCampo(a, c, previos[c])).join('')}
          <label>Campaña<select id="cx-campana">${opcionesCampana(previos.campaign_id ?? est().campanaActual ?? '')}</select></label></div>
      </div></div>
      ${pasos[2].campos.length ? `<div class="cx-paso"><span class="cx-paso-n">3</span><div class="cx-paso-c"><div class="cx-campos">${pasos[2].campos.map(c => selectCampo(a, c, previos[c])).join('')}</div></div></div>` : ''}
      <div class="cx-paso"><span class="cx-paso-n">${pasos[2].campos.length ? 4 : 3}</span><div class="cx-paso-c">
        ${a.material ? `<div class="cx-material">
          <div class="cx-material-l">${material.map(m => `<span class="cx-mat">${m.kind === 'imagen' && firm[m.storage_path] ? `<img src="${esc(firm[m.storage_path])}" alt="">` : `<span>${TIPOS[m.kind]?.icono ?? '📁'}</span>`}<small>${esc(m.title)}</small><button type="button" class="cx-ico" data-quitar-mat="${m.id}" title="Quitar">×</button></span>`).join('')}</div>
          <button type="button" class="btn-sm cx-sec" data-material><i class="fa-solid fa-paperclip"></i> ${material.length ? 'Cambiar material' : 'Elegir material de la biblioteca'}</button>
          <small class="cx-mute">Claude ve las imágenes y los PDF; de videos y audios usa su nombre y descripción.</small></div>` : ''}
        <label>Indicaciones adicionales <small class="cx-mute">(opcional)</small><textarea id="cx-extra" rows="2" maxlength="1000" placeholder="Ej. Menciona que abrimos los lunes; evita la palabra 'oferta'.">${esc(previos.extra ?? '')}</textarea></label>
      </div></div>
      <button type="button" class="cx-primario" data-generar ${generando ? 'disabled' : ''}>${generando ? '<span class="cx-spin"></span> Generando… puede tardar hasta un minuto' : '<i class="fa-solid fa-wand-magic-sparkles"></i> Generar'}</button>
      <p class="cx-mute cx-nota">Usa tu contexto de marca y la información del negocio. Se descuenta del presupuesto de IA de tu empresa.</p>
    </div>`;
}

function leerEntradas(a) {
  const e = { accion: a.id, tema: cont.querySelector('#cx-tema').value.trim(), audiencia: cont.querySelector('#cx-audiencia').value.trim(), extra: cont.querySelector('#cx-extra').value.trim() };
  cont.querySelectorAll('[data-campo]').forEach(s => { if (s.value) e[s.dataset.campo] = s.value; });
  const camp = cont.querySelector('#cx-campana').value;
  e.campaign_id = camp ? Number(camp) : null;
  e.asset_ids = material.map(m => m.id);
  return e;
}

async function generar(a) {
  const entradas = leerEntradas(a);
  if (entradas.tema.length < 3) { toast('Escribe de qué trata', 'error'); cont.querySelector('#cx-tema').focus(); return; }
  fijar({ previos: entradas });
  generando = true; pintarFlujo(a);
  try {
    const r = await invocar({ action: 'generar', ...entradas });
    generando = false;
    fijar({ generacion: r.generacion });
    toast(`Listo${r.costo_usd ? ` · $${r.costo_usd} USD` : ''}`);
    await cargarHistorial();
    pintar();
  } catch (e) {
    generando = false;
    toast(e.message, 'error');
    pintarFlujo(a);
  }
}

function pintarResultado(g) {
  const a = accionDe(g.action);
  const s = g.output;
  cont.innerHTML = `
    <div class="cx-res">
      <div class="cx-res-top">
        <button type="button" class="cx-volver" data-volver><i class="fa-solid fa-arrow-left"></i> Acciones</button>
        ${a ? `<button type="button" class="cx-volver" data-repetir><i class="fa-solid fa-rotate"></i> Ajustar y regenerar</button>` : ''}
      </div>
      <div class="cx-flujo-cab"><span class="cx-acc-ic grande">${a?.icono ?? '✨'}</span><div><h3>${esc(s.titulo)}</h3><p class="cx-mute">${esc(s.resumen)}</p></div></div>
      <div class="cx-res-tabs" role="tablist">${s.secciones.map((x, i) => `<button type="button" data-sec="${i}" aria-selected="${i === 0}">${esc(x.titulo)}</button>`).join('')}${s.cta || s.hashtags?.length ? `<button type="button" data-sec="cta" aria-selected="false">CTA y hashtags</button>` : ''}</div>
      <div class="cx-res-secs">${s.secciones.map((x, i) => `
        <section class="cx-sec-box" data-sec-box="${i}" ${i ? 'hidden' : ''}>
          <div class="cx-sec-h"><h4>${esc(x.titulo)}</h4><span><button type="button" class="cx-link-btn" data-copiar-sec="${i}">Copiar</button> · <button type="button" class="cx-link-btn" data-editar-sec="${i}">Editar</button></span></div>
          <div class="cx-sec-c" data-sec-c="${i}">${mdSeguro(x.contenido)}</div>
          ${esTextoInstagram(g, i) ? avisoGancho(x.contenido, `sec-${i}`) : ''}
        </section>`).join('')}
        ${s.cta || s.hashtags?.length ? `<section class="cx-sec-box" data-sec-box="cta" hidden>
          ${s.cta ? `<div class="cx-sec-h"><h4>CTA</h4><button type="button" class="cx-link-btn" data-copiar-txt="${esc(s.cta)}">Copiar</button></div><p class="cx-cta">${esc(s.cta)}</p>` : ''}
          ${s.hashtags?.length ? `<div class="cx-sec-h"><h4>Hashtags</h4><button type="button" class="cx-link-btn" data-copiar-txt="${esc(s.hashtags.join(' '))}">Copiar</button></div><div class="cx-hashtags">${hashtagsHtml(s.hashtags, 'cx-tag')}</div>` : ''}
        </section>` : ''}
      </div>
      <div class="cx-res-acc">
        <button type="button" class="btn-sm" data-guardar><i class="fa-solid fa-floppy-disk"></i> Guardar en biblioteca</button>
        <button type="button" class="btn-sm cx-sec" data-copiar-todo><i class="fa-regular fa-copy"></i> Copiar todo</button>
        <label class="cx-inline">Campaña <select data-asignar>${opcionesCampana(g.campaign_id)}</select></label>
        ${puedeAdministrar() ? '<button type="button" class="btn-sm cx-sec" data-calendario><i class="fa-solid fa-calendar-plus"></i> Llevar al calendario</button>' : ''}
        ${g.action === 'crear_campana' && ['company_admin', 'director', 'super_admin'].includes(ctx.rol) ? '<button type="button" class="btn-sm cx-sec" data-crear-campana><i class="fa-solid fa-bullhorn"></i> Crear la campaña</button>' : ''}
        <button type="button" class="btn-sm cx-sec" data-agente><i class="fa-solid fa-robot"></i> Seguir con el agente</button>
      </div>
    </div>`;
}

// ── Eventos ────────────────────────────────────────────────────────
async function clic(e) {
  const t = e.target;
  const abrir = t.closest('[data-abrir]');
  if (abrir) { fijar({ accion: abrir.dataset.abrir, generacion: null, previos: null }); return pintar(); }
  if (t.closest('[data-volver]')) { fijar({ accion: null, generacion: null }); material = []; return pintar(); }
  const gen = t.closest('[data-gen]');
  if (gen) { const g = historial.find(x => x.id === Number(gen.dataset.gen)); if (g) { fijar({ generacion: g, accion: g.action }); pintar(); } return; }
  const e2 = est();
  const a = accionDe(e2.accion);
  if (t.closest('[data-material]')) {
    const tipos = ['imagen', 'pdf', 'video', 'audio', 'texto', 'plantilla'];
    const r = await elegirActivos({ max: 4, tipos, preseleccion: material.map(m => m.id) });
    if (r) { guardarBorradorForm(a); material = r; pintarFlujo(a); }
    return;
  }
  const quitar = t.closest('[data-quitar-mat]');
  if (quitar) { guardarBorradorForm(a); material = material.filter(m => m.id !== Number(quitar.dataset.quitarMat)); return pintarFlujo(a); }
  if (t.closest('[data-generar]') && a && !generando) return generar(a);
  // Resultado
  const g = e2.generacion;
  if (!g) return;
  const sec = t.closest('[data-sec]');
  if (sec) {
    cont.querySelectorAll('[data-sec]').forEach(b => b.setAttribute('aria-selected', String(b === sec)));
    cont.querySelectorAll('[data-sec-box]').forEach(b => { b.hidden = b.dataset.secBox !== sec.dataset.sec; });
    return;
  }
  const cs = t.closest('[data-copiar-sec]');
  if (cs) return copiar(g.output.secciones[Number(cs.dataset.copiarSec)].contenido);
  const ct = t.closest('[data-copiar-txt]');
  if (ct) return copiar(ct.dataset.copiarTxt);
  const ed = t.closest('[data-editar-sec]');
  if (ed) return editarSeccion(g, Number(ed.dataset.editarSec), ed);
  if (t.closest('[data-copiar-todo]')) return copiar(salidaATexto(g.output));
  if (t.closest('[data-repetir]')) { fijar({ generacion: null, accion: g.action, previos: g.inputs }); if (g.inputs?.asset_ids?.length) { const { data } = await ctx.sb.from('content_assets').select('id, kind, title, storage_path').in('id', g.inputs.asset_ids); material = data ?? []; } return pintar(); }
  if (t.closest('[data-guardar]')) return guardar(g, t.closest('button'));
  if (t.closest('[data-calendario]')) return alCalendario(g);
  if (t.closest('[data-crear-campana]')) return crearCampana(g);
  if (t.closest('[data-agente]')) return ctx.irA('agente', { hilo: null, borradorInicial: `Sobre "${g.output.titulo}", que acabo de generar:\n\n${salidaATexto(g.output).slice(0, 3000)}\n\nAyúdame a `, adjuntos: [] });
}

function guardarBorradorForm(a) {
  if (!a || !cont.querySelector('#cx-tema')) return;
  const ent = leerEntradas(a);
  fijar({ previos: ent });
}

async function editarSeccion(g, i, boton) {
  const box = cont.querySelector(`[data-sec-c="${i}"]`);
  if (box.querySelector('textarea')) {
    g.output.secciones[i].contenido = box.querySelector('textarea').value;
    box.innerHTML = mdSeguro(g.output.secciones[i].contenido);
    boton.textContent = 'Editar';
    toast('Edición aplicada (se guarda al pulsar "Guardar en biblioteca")');
    return;
  }
  box.innerHTML = `<textarea rows="12" class="cx-edit" data-gancho="sec-${i}">${esc(g.output.secciones[i].contenido)}</textarea>`;
  boton.textContent = 'Listo';
}

async function asignar(e) {
  const g = est().generacion;
  const v = Number(e.target.value) || null;
  if (!g?.id) return;
  const { error } = await ctx.sb.from('content_generations').update({ campaign_id: v }).eq('id', g.id);
  if (error) { toast(error.message, 'error'); return; }
  g.campaign_id = v;
  toast(v ? `Asignado a ${nombreCampana(v)}` : 'Sin campaña');
}

async function guardar(g, boton) {
  boton.disabled = true;
  try {
    const campana = Number(cont.querySelector('[data-asignar]')?.value) || g.campaign_id || null;
    const a = accionDe(g.action);
    await guardarTexto({
      titulo: g.output.titulo, body: g.output, campaign_id: campana, generation_id: g.id ?? null,
      tags: [a?.nombre?.toLowerCase().replace(/\s+/g, '-') ?? 'ia'].filter(Boolean), descripcion: g.output.resumen || null,
    });
    toast('Guardado en la biblioteca');
  } catch (e) { toast(`No se pudo guardar: ${e.message}`, 'error'); }
  boton.disabled = false;
}

async function alCalendario(g) {
  const ov = document.createElement('div');
  ov.className = 'modal-overlay';
  const hoy = new Date(Date.now() - 6 * 3600_000).toISOString().slice(0, 10);
  const plataforma = g.inputs?.plataforma ?? '';
  ov.innerHTML = `<div class="modal-caja cx-modal-chico"><h3>Llevar al calendario</h3>
    <div class="cx-form">
      <label>Título<input type="text" id="cal-t" maxlength="200" value="${esc(g.output.titulo)}"></label>
      <label>Fecha<input type="date" id="cal-f" value="${hoy}" min="${hoy}"></label>
      <label>Canal<input type="text" id="cal-c" value="${esc(plataforma || 'Instagram')}"></label>
      <label>Campaña<select id="cal-camp">${opcionesCampana(g.campaign_id)}</select></label>
    </div>
    <div class="modal-botones"><button class="modal-btn-cancelar">Cancelar</button><button class="modal-btn-aceptar">Agregar</button></div></div>`;
  document.body.appendChild(ov);
  const ok = await new Promise(res => ov.addEventListener('click', e => {
    if (e.target.closest('.modal-btn-aceptar')) res(true);
    else if (e.target.closest('.modal-btn-cancelar') || e.target === ov) res(false);
  }));
  const datos = { titulo: ov.querySelector('#cal-t').value.trim(), fecha: ov.querySelector('#cal-f').value, canal: ov.querySelector('#cal-c').value.trim(), campaign_id: Number(ov.querySelector('#cal-camp').value) || null };
  ov.remove();
  if (!ok) return;
  if (!datos.titulo || !datos.fecha || !datos.canal) { toast('Completa título, fecha y canal', 'error'); return; }
  const descripcion = salidaATexto(g.output).slice(0, 4000);
  const { error } = await ctx.sb.from('actividades').insert({
    titulo: datos.titulo.slice(0, 200), canal: datos.canal.slice(0, 60), descripcion, fecha: datos.fecha, color: '#007BFF',
    campaign_id: datos.campaign_id, company_id: ctx.companyId,
  });
  if (error) { toast(`No se pudo agregar: ${error.message}`, 'error'); return; }
  toast('Agregado al calendario');
  ctx.recargarCalendario?.();
}

async function crearCampana(g) {
  if (!await showConfirm(`¿Crear la campaña "${esc(g.output.titulo)}"? Después puedes ajustar fechas en Campañas.`)) return;
  const { data, error } = await ctx.sb.from('campaigns').insert({
    company_id: ctx.companyId, name: g.output.titulo.slice(0, 120), objective: (g.output.resumen || g.inputs?.objetivo || '').slice(0, 500) || null,
  }).select('id').single();
  if (error) { toast(`No se pudo crear: ${error.message}`, 'error'); return; }
  if (g.id) await ctx.sb.from('content_generations').update({ campaign_id: data.id }).eq('id', g.id);
  g.campaign_id = data.id;
  const { cargarCampanias } = await import('./comun.js');
  await cargarCampanias();
  ctx.recargarCampanias?.();
  toast('Campaña creada');
  pintarResultado(g);
}
