// ✨ Campañas con IA (v60): sugerencias y prompt estratégico para
// "Nueva campaña". Usa la Edge Function campanas-ia (Claude, mismo motor y
// presupuesto que el resto de la IA). No guarda nada: "Usar este prompt"
// copia el texto al campo Objetivo y la campaña se crea, como siempre,
// con "Crear campaña".
import { sHtml as s, showToast, showConfirm } from '../ui.js';

const est = {
  sb: null, companyId: null, el: null,
  sugerencias: [], elegida: null, prompt: '', cargandoSug: false, cargandoPrompt: false, turno: 0,
};

export function renderCampaniasIA(supabase, companyId, contenedorId) {
  const el = document.getElementById(contenedorId);
  if (!el) return;
  Object.assign(est, { sb: supabase, companyId: Number(companyId), el });
  if (!el.dataset.enlazado) {
    el.addEventListener('click', clic);
    el.addEventListener('change', cambio);
    el.addEventListener('input', e => { if (e.target.id === 'ciaPrompt') est.prompt = e.target.value; });
    el.dataset.enlazado = '1';
  }
  pintar();
}

async function invocar(cuerpo) {
  const { data, error } = await est.sb.functions.invoke('campanas-ia', { body: { ...cuerpo, company_id: est.companyId } });
  if (!error) return data;
  let msg = 'No se pudo conectar con la IA. Intenta de nuevo.';
  try { const r = await error.context?.json?.(); if (r?.error) msg = r.error; } catch { /* sin cuerpo */ }
  throw new Error(msg);
}

function pintar() {
  const sug = est.sugerencias;
  const cuadro1 = `<section class="cia-cuadro" aria-labelledby="cia-t1">
    <div class="cia-cab">
      <h2 id="cia-t1">✨ Sugerencias de campañas con IA</h2>
      <button type="button" class="btn-auto cia-btn" data-cia="sugerir" ${est.cargandoSug ? 'disabled' : ''}>
        ${est.cargandoSug ? '⏳ Generando…' : sug.length ? '↻ Otras ideas' : '✨ Generar sugerencias'}</button>
    </div>
    <p class="mi-tile-nota">Ideas según tu giro, tu ciudad, la temporada y tu "Información para la IA". Elige una para preparar su prompt estratégico.</p>
    ${est.cargandoSug ? '<p class="mi-rango">⏳ Pensando ideas para tu negocio…</p>' : ''}
    ${!est.cargandoSug && sug.length ? `<div class="cia-opciones" role="radiogroup" aria-label="Sugerencias de campaña">
      ${sug.map((x, i) => `<label class="cia-opcion${est.elegida === i ? ' cia-elegida' : ''}">
        <input type="radio" name="cia-sugerencia" value="${i}" ${est.elegida === i ? 'checked' : ''} ${est.cargandoPrompt ? 'disabled' : ''}>
        <span class="cia-texto">
          <strong>${s(x.nombre)}</strong>${x.temporada ? ` <span class="badge badge-amber">${s(x.temporada)}</span>` : ''}
          <span class="cia-obj">🎯 ${s(x.objetivo)}</span>
          <span class="cia-porque">💡 ${s(x.por_que)}</span>
        </span>
      </label>`).join('')}
    </div>` : ''}
  </section>`;

  const elegida = est.elegida != null ? sug[est.elegida] : null;
  const cuadro2 = !elegida ? '' : `<section class="cia-cuadro" aria-labelledby="cia-t2">
    <div class="cia-cab">
      <h2 id="cia-t2">📝 Prompt estratégico de la campaña</h2>
      ${est.prompt && !est.cargandoPrompt ? '<button type="button" class="mi-actualizar" data-cia="regenerar" title="Escribirlo de nuevo">↻ De nuevo</button>' : ''}
    </div>
    <p class="mi-tile-nota">Para: <strong>${s(elegida.nombre)}</strong></p>
    ${est.cargandoPrompt
      ? '<p class="mi-rango">⏳ Generando el prompt estratégico… puede tardar hasta un minuto.</p>'
      : est.prompt ? `
        <textarea id="ciaPrompt" rows="14" maxlength="10000" style="resize:vertical;" aria-label="Prompt estratégico (editable)"></textarea>
        <div class="cia-acciones">
          <button type="button" class="btn-auto cia-btn" data-cia="usar">📋 Usar este prompt</button>
        </div>
        <p class="mi-tile-nota">Puedes editarlo. Lo que esté entre [corchetes] complétalo tú. No se guarda nada hasta que des "Crear campaña".</p>`
      : '<p class="mi-rango">No se generó el prompt. <button type="button" class="pred-link" data-cia="regenerar">Reintentar</button></p>'}
  </section>`;

  est.el.innerHTML = cuadro1 + cuadro2;
  const area = est.el.querySelector('#ciaPrompt');
  if (area) area.value = est.prompt;   // por .value: el texto nunca se interpreta como HTML
}

async function sugerir() {
  est.cargandoSug = true;
  est.cargandoPrompt = false;
  est.elegida = null;
  est.prompt = '';
  est.turno++;
  pintar();
  try {
    const r = await invocar({ action: 'sugerir' });
    est.sugerencias = r?.sugerencias ?? [];
    if (!est.sugerencias.length) showToast('La IA no dio sugerencias. Intenta de nuevo.', 'error');
  } catch (e) {
    showToast(e.message, 'error');
  }
  est.cargandoSug = false;
  pintar();
}

async function generarPrompt() {
  const x = est.sugerencias[est.elegida];
  if (!x) return;
  const turno = ++est.turno;
  est.cargandoPrompt = true;
  est.prompt = '';
  pintar();
  try {
    const r = await invocar({ action: 'prompt', sugerencia: x });
    if (turno !== est.turno) return;   // el usuario pidió otra cosa mientras tanto
    est.prompt = r?.prompt ?? '';
  } catch (e) {
    if (turno !== est.turno) return;
    showToast(e.message, 'error');
  }
  est.cargandoPrompt = false;
  pintar();
}

async function usarPrompt() {
  const texto = (est.el.querySelector('#ciaPrompt')?.value ?? est.prompt).trim();
  if (!texto) { showToast('El prompt está vacío', 'error'); return; }
  const objetivo = document.getElementById('objetivoCampania');
  const nombre = document.getElementById('nombreCampania');
  if (!objetivo) return;
  if (objetivo.value.trim() && objetivo.value.trim() !== texto
      && !(await showConfirm('El campo Objetivo ya tiene texto. ¿Reemplazarlo por este prompt?'))) return;
  objetivo.value = texto.slice(0, 10000);
  const sug = est.sugerencias[est.elegida];
  if (nombre && !nombre.value.trim() && sug) nombre.value = sug.nombre;
  showToast('Prompt copiado en Objetivo: ajusta nombre y fechas y da "Crear campaña"');
  (nombre ?? objetivo).scrollIntoView({ behavior: 'smooth', block: 'center' });
  (nombre ?? objetivo).focus({ preventScroll: true });
}

async function clic(e) {
  const b = e.target.closest('[data-cia]');
  if (!b || b.disabled) return;
  if (b.dataset.cia === 'sugerir') await sugerir();
  else if (b.dataset.cia === 'regenerar') await generarPrompt();
  else if (b.dataset.cia === 'usar') await usarPrompt();
}

async function cambio(e) {
  if (e.target.name !== 'cia-sugerencia') return;
  est.elegida = Number(e.target.value);
  await generarPrompt();
}
