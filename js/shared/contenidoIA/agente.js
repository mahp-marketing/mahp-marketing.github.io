// Contenido IA — Agente de contenido (v65). Chat con Claude que usa
// herramientas sobre la biblioteca, las campañas y las métricas de Meta
// (en el servidor: contenido-ia 'agente'). El agente nunca guarda por su
// cuenta: propone borradores y el usuario decide si van a la biblioteca.
import { ctx, est, fijar, esc, mdSeguro, toast, invocar, guardarTexto, copiar, elegirActivos, fechaHora, TIPOS, opcionesCampana, puedeAdministrar } from './comun.js';
import { showConfirm } from '../../ui.js';

let cont = null, hilos = [], mensajes = [], adjuntos = [], enviando = false;

const SUGERENCIAS = [
  'Revisa mi mejor contenido de Instagram y dime qué repetir este mes',
  'Arma 3 posts para esta semana con las fotos de mi biblioteca',
  'Escribe el guion de un reel de 30 segundos para mi platillo estrella',
  'Propón una campaña para llenar los días flojos',
];

export async function render(el, params = {}) {
  cont = el;
  cont.addEventListener('click', clic);
  cont.addEventListener('keydown', e => {
    if (e.target.id === 'cx-msg' && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviar(); }
  });
  if ('hilo' in params) fijar({ hilo: params.hilo });
  if (params.adjuntos?.length) {
    const { data } = await ctx.sb.from('content_assets').select('id, kind, title').in('id', params.adjuntos).eq('company_id', ctx.companyId);
    adjuntos = data ?? [];
  } else adjuntos = [];
  await cargarHilos();
  await abrirHilo(est().hilo, params.borradorInicial ?? '');
}

async function cargarHilos() {
  const { data } = await ctx.sb.from('content_agent_threads').select('id, title, campaign_id, created_by, updated_at')
    .eq('company_id', ctx.companyId).order('updated_at', { ascending: false }).limit(40);
  hilos = data ?? [];
}

async function abrirHilo(id, borrador = '') {
  fijar({ hilo: id ?? null });
  mensajes = [];
  if (id) {
    const { data } = await ctx.sb.from('content_agent_messages').select('id, role, content, tools_used, asset_ids, created_at')
      .eq('thread_id', id).order('id').limit(200);
    mensajes = data ?? [];
  }
  pintar(borrador);
}

function pintar(borrador = null) {
  const actual = hilos.find(h => h.id === est().hilo);
  const previo = borrador ?? cont.querySelector('#cx-msg')?.value ?? '';
  cont.innerHTML = `
    <div class="cx-chat">
      <aside class="cx-hilos">
        <button type="button" class="btn-sm" data-nuevo><i class="fa-solid fa-plus"></i> Nueva conversación</button>
        <div class="cx-hilos-l">${hilos.map(h => `
          <div class="cx-hilo ${h.id === est().hilo ? 'on' : ''}" data-hilo="${h.id}"><span>${esc(h.title)}</span><small>${fechaHora(h.updated_at)}</small>
          ${puedeAdministrar() || h.created_by === ctx.perfil.id ? `<button type="button" class="cx-ico" data-borrar-hilo="${h.id}" title="Borrar"><i class="fa-solid fa-trash-can"></i></button>` : ''}</div>`).join('') || '<p class="cx-mute">Sin conversaciones.</p>'}</div>
      </aside>
      <section class="cx-conv">
        <div class="cx-conv-top">
          <b>${actual ? esc(actual.title) : 'Agente de contenido'}</b>
          ${!actual ? `<label class="cx-inline">Campaña <select id="cx-chat-camp">${opcionesCampana(est().campanaActual ?? '')}</select></label>` : ''}
        </div>
        <div class="cx-msgs" id="cx-msgs">
          ${mensajes.length ? mensajes.map(pintarMensaje).join('') : `
            <div class="cx-bienvenida">
              <div class="cx-bot-ic">🤖</div>
              <h3>¿Qué creamos hoy?</h3>
              <p class="cx-mute">Conozco tu marca, tu información del negocio, tu biblioteca, tus campañas y tu mejor contenido de Meta.</p>
              <div class="cx-sugs">${SUGERENCIAS.map(s => `<button type="button" class="cx-sug" data-sug="${esc(s)}">${esc(s)}</button>`).join('')}</div>
            </div>`}
          ${enviando ? '<div class="cx-msg bot"><div class="cx-burbuja"><span class="cx-spin"></span> Pensando… (busca y revisa tus archivos si hace falta)</div></div>' : ''}
        </div>
        <div class="cx-compose">
          ${adjuntos.length ? `<div class="cx-adj">${adjuntos.map(a => `<span class="cx-tag">${TIPOS[a.kind]?.icono ?? '📁'} ${esc(a.title)} <button type="button" data-quitar-adj="${a.id}">×</button></span>`).join('')}</div>` : ''}
          <div class="cx-compose-f">
            <button type="button" class="cx-ico" data-adjuntar title="Adjuntar de la biblioteca"><i class="fa-solid fa-paperclip"></i></button>
            <textarea id="cx-msg" rows="2" maxlength="4000" placeholder="Escribe… (Enter envía, Shift+Enter salto de línea)" ${enviando ? 'disabled' : ''}>${esc(previo)}</textarea>
            <button type="button" class="cx-enviar" data-enviar ${enviando ? 'disabled' : ''} title="Enviar"><i class="fa-solid fa-paper-plane"></i></button>
          </div>
        </div>
      </section>
    </div>`;
  const box = cont.querySelector('#cx-msgs');
  box.scrollTop = box.scrollHeight;
  if (!enviando) cont.querySelector('#cx-msg')?.focus();
}

function pintarMensaje(m) {
  if (m.role === 'user') return `<div class="cx-msg yo"><div class="cx-burbuja">${esc(m.content).replace(/\n/g, '<br>')}${m.asset_ids?.length ? `<small class="cx-mute"> · 📎 ${m.asset_ids.length}</small>` : ''}</div></div>`;
  const tools = Array.isArray(m.tools_used) ? m.tools_used : [];
  const pasos = tools.filter(t => t.tipo === 'herramienta').map(t => t.detalle);
  const borradores = tools.filter(t => t.tipo === 'borrador');
  return `<div class="cx-msg bot">
    <div class="cx-burbuja">
      ${pasos.length ? `<details class="cx-pasos"><summary>🔧 ${pasos.length} paso${pasos.length > 1 ? 's' : ''}</summary><ul>${pasos.map(p => `<li>${esc(p)}</li>`).join('')}</ul></details>` : ''}
      ${mdSeguro(m.content)}
      ${borradores.map((b, i) => `<div class="cx-borrador"><div class="cx-sec-h"><b>📝 ${esc(b.titulo)}</b><small class="cx-mute">${esc(b.tipo)}</small></div>
        <div class="cx-sec-c">${mdSeguro(b.contenido)}</div>
        <div class="cx-borr-acc"><button type="button" class="btn-sm" data-guardar-borr="${m.id}:${i}"><i class="fa-solid fa-floppy-disk"></i> Guardar en biblioteca</button>
        <button type="button" class="btn-sm cx-sec" data-copiar-borr="${m.id}:${i}"><i class="fa-regular fa-copy"></i> Copiar</button></div></div>`).join('')}
    </div></div>`;
}

async function enviar() {
  const ta = cont.querySelector('#cx-msg');
  const texto = ta?.value.trim();
  if (!texto || enviando) return;
  enviando = true;
  const camp = Number(cont.querySelector('#cx-chat-camp')?.value) || null;
  mensajes.push({ id: `tmp${Date.now()}`, role: 'user', content: texto, asset_ids: adjuntos.map(a => a.id) });
  const ids = adjuntos.map(a => a.id);
  adjuntos = [];
  pintar('');
  try {
    const r = await invocar({ action: 'agente', thread_id: est().hilo, mensaje: texto, asset_ids: ids, campaign_id: camp });
    enviando = false;
    const nuevo = !est().hilo;
    fijar({ hilo: r.thread_id });
    if (nuevo) await cargarHilos();
    mensajes.push(r.mensaje);
    pintar('');
  } catch (e) {
    enviando = false;
    toast(e.message, 'error');
    mensajes.pop();
    pintar(texto);
  }
}

function borrador(ref) {
  const [mid, i] = ref.split(':');
  const m = mensajes.find(x => String(x.id) === mid);
  return (m?.tools_used ?? []).filter(t => t.tipo === 'borrador')[Number(i)] ?? null;
}

async function clic(e) {
  const t = e.target;
  if (t.closest('[data-nuevo]')) { adjuntos = []; return abrirHilo(null); }
  const bh = t.closest('[data-borrar-hilo]');
  if (bh) {
    e.stopPropagation();
    if (!await showConfirm('¿Borrar esta conversación? Los borradores que ya guardaste se quedan en la biblioteca.')) return;
    const { error } = await ctx.sb.from('content_agent_threads').delete().eq('id', Number(bh.dataset.borrarHilo));
    if (error) { toast(error.message, 'error'); return; }
    if (est().hilo === Number(bh.dataset.borrarHilo)) fijar({ hilo: null });
    await cargarHilos();
    return abrirHilo(est().hilo);
  }
  const h = t.closest('[data-hilo]');
  if (h) return abrirHilo(Number(h.dataset.hilo));
  const sug = t.closest('[data-sug]');
  if (sug) { cont.querySelector('#cx-msg').value = sug.dataset.sug; return enviar(); }
  if (t.closest('[data-enviar]')) return enviar();
  if (t.closest('[data-adjuntar]')) {
    const borr = cont.querySelector('#cx-msg').value;
    const r = await elegirActivos({ max: 4, preseleccion: adjuntos.map(a => a.id) });
    if (r) adjuntos = r;
    return pintar(borr);
  }
  const qa = t.closest('[data-quitar-adj]');
  if (qa) { adjuntos = adjuntos.filter(a => a.id !== Number(qa.dataset.quitarAdj)); return pintar(cont.querySelector('#cx-msg').value); }
  const gb = t.closest('[data-guardar-borr]');
  if (gb) {
    const b = borrador(gb.dataset.guardarBorr);
    if (!b) return;
    gb.disabled = true;
    try {
      const hilo = hilos.find(x => x.id === est().hilo);
      await guardarTexto({ titulo: b.titulo, body: { texto: b.contenido }, campaign_id: hilo?.campaign_id ?? null, tags: ['agente', b.tipo].filter(Boolean) });
      toast('Guardado en la biblioteca');
      gb.innerHTML = '✅ Guardado';
    } catch (err) { toast(`No se pudo guardar: ${err.message}`, 'error'); gb.disabled = false; }
    return;
  }
  const cb = t.closest('[data-copiar-borr]');
  if (cb) { const b = borrador(cb.dataset.copiarBorr); if (b) copiar(b.contenido); }
}
