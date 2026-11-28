import { renderizarGridKpis } from './kpis.js';
import { sHtml, claseBadgeEstado } from '../ui.js';

// Carga y dibuja el detalle de una campaña (sus objetivos + sus
// actividades). opciones.permitirAgregarObjetivo agrega el formulario
// para crear un objetivo nuevo (solo lo usa empresa.js; directivo.js no).
export async function cargarDetalleCampania(supabaseClient, campaignId, { permitirAgregarObjetivo = false } = {}) {
  let contenedor = document.getElementById(`contenido-detalle-${campaignId}`);
  contenedor.innerHTML = `
    <div class="skeleton skeleton-stat" style="margin-bottom:8px;"></div>
    <div class="skeleton skeleton-line mid"></div>
    <div class="skeleton skeleton-line short"></div>`;

  let [objetivos, actividadesCampania] = await Promise.all([
    supabaseClient.from('kpis').select('*').eq('campaign_id', campaignId),
    supabaseClient.from('actividades').select('titulo, fecha, status').eq('campaign_id', campaignId).order('fecha')
  ]);

  let htmlObjetivos = renderizarGridKpis(objetivos.data, { conWrapper: true, mensajeVacio: 'Sin objetivos todavía.' });

  let htmlActividades = (actividadesCampania.data && actividadesCampania.data.length)
    ? '<ul>' + actividadesCampania.data.map(a => `<li>${sHtml(a.titulo)} — ${a.fecha} <span class="${claseBadgeEstado(a.status)}">${a.status}</span></li>`).join('') + '</ul>'
    : '<div class="empty-state"><i class="fa-solid fa-list-check"></i><p>Sin actividades todavía.</p></div>';

  let htmlFormulario = permitirAgregarObjetivo ? `
    <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; max-width:600px; margin:8px 0 16px 0;">
      <input type="text" id="objNombre-${campaignId}" placeholder="Nombre del objetivo" style="width:180px;">
      <input type="number" id="objMeta-${campaignId}" placeholder="Meta" style="width:90px;">
      <input type="text" id="objUnidad-${campaignId}" placeholder="Unidad" style="width:110px;">
      <button style="width:auto;" onclick="agregarObjetivo(${campaignId})"><i class="fa-solid fa-bullseye"></i> Agregar objetivo</button>
    </div>` : '';

  contenedor.innerHTML = `
    <h4 style="margin-top:0;">Objetivos</h4>
    ${htmlObjetivos}
    ${htmlFormulario}
    <h4>Actividades</h4>
    ${htmlActividades}
  `;
}

const ESTADOS_CAMPANIA = { activa: 'Activa', pausada: 'Pausada', finalizada: 'Finalizada' };
const attr = v => String(v ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Formulario para editar una campaña (admin y director; la base lo
// permite por RLS: campaigns_write para admin, v36 para director).
// Se pinta en la fila de detalle de la campaña. alGuardar() recarga
// la tabla de quien llama.
export async function editarCampania(supabaseClient, campaignId, alGuardar) {
  const fila = document.getElementById(`detalle-${campaignId}`);
  const cont = document.getElementById(`contenido-detalle-${campaignId}`);
  const flecha = document.getElementById(`flecha-${campaignId}`);
  if (!fila || !cont) return;
  fila.style.display = 'table-row';
  if (flecha) flecha.className = 'fa-solid fa-chevron-down';
  cont.innerHTML = '<div class="skeleton skeleton-line mid"></div>';

  const { data: c, error } = await supabaseClient.from('campaigns')
    .select('id, name, objective, start_date, end_date, status').eq('id', campaignId).single();
  if (error) { cont.innerHTML = `<p class="mensaje-error">No se pudo cargar la campaña: ${sHtml(error.message)}</p>`; return; }

  const estados = { ...ESTADOS_CAMPANIA };
  if (c.status && !estados[c.status]) estados[c.status] = c.status;
  cont.innerHTML = `
    <h4 style="margin-top:0;"><i class="fa-solid fa-pen"></i> Editar campaña</h4>
    <div style="display:grid; gap:8px; grid-template-columns:repeat(auto-fit, minmax(180px, 1fr)); max-width:100%;">
      <label style="font-size:0.85em;">Nombre
        <input type="text" id="edNombre-${c.id}" maxlength="200" value="${attr(c.name)}"></label>
      <label style="font-size:0.85em; grid-column:1 / -1;">Objetivo
        <textarea id="edObjetivo-${c.id}" maxlength="10000" rows="8" style="width:100%; min-height:160px; resize:vertical;">${attr(c.objective)}</textarea></label>
      <label style="font-size:0.85em;">Inicio
        <input type="date" id="edInicio-${c.id}" value="${attr(c.start_date)}"></label>
      <label style="font-size:0.85em;">Fin
        <input type="date" id="edFin-${c.id}" value="${attr(c.end_date)}"></label>
      <label style="font-size:0.85em;">Estado
        <select id="edEstado-${c.id}">${Object.entries(estados).map(([v, t]) =>
          `<option value="${attr(v)}" ${v === c.status ? 'selected' : ''}>${sHtml(t)}</option>`).join('')}</select></label>
    </div>
    <p id="edMsg-${c.id}" class="mensaje-error" style="margin:8px 0 0; display:none;"></p>
    <div style="display:flex; gap:8px; margin-top:8px;">
      <button type="button" id="edGuardar-${c.id}" style="width:auto; margin:0;"><i class="fa-solid fa-floppy-disk"></i> Guardar cambios</button>
      <button type="button" id="edCancelar-${c.id}" style="width:auto; margin:0; background:#64748b;">Cancelar</button>
    </div>`;

  const cerrar = () => {
    fila.style.display = 'none';
    if (flecha) flecha.className = 'fa-solid fa-chevron-right';
  };
  document.getElementById(`edCancelar-${c.id}`).onclick = cerrar;
  document.getElementById(`edGuardar-${c.id}`).onclick = async (ev) => {
    const msg = document.getElementById(`edMsg-${c.id}`);
    const name = document.getElementById(`edNombre-${c.id}`).value.trim();
    const start_date = document.getElementById(`edInicio-${c.id}`).value || null;
    const end_date = document.getElementById(`edFin-${c.id}`).value || null;
    const aviso = texto => { msg.textContent = texto; msg.style.display = ''; };
    if (!name) { aviso('Escribe un nombre.'); return; }
    if (start_date && end_date && end_date < start_date) { aviso('La fecha de fin no puede ser antes del inicio.'); return; }
    ev.currentTarget.disabled = true;
    // .select() para detectar si RLS no dejó actualizar (0 filas, sin error).
    const { data, error: errGuardar } = await supabaseClient.from('campaigns').update({
      name,
      objective: document.getElementById(`edObjetivo-${c.id}`).value.trim() || null,
      start_date, end_date,
      status: document.getElementById(`edEstado-${c.id}`).value,
    }).eq('id', c.id).select('id');
    if (errGuardar || !data?.length) {
      ev.currentTarget.disabled = false;
      aviso(errGuardar ? 'No se guardó: ' + errGuardar.message : 'No tienes permiso para editar esta campaña.');
      return;
    }
    if (alGuardar) await alGuardar(c.id);
  };
}

// Abre/cierra la fila expandible de una campaña; al abrir, carga su detalle.
export async function toggleCampania(supabaseClient, campaignId, opciones = {}) {
  let fila = document.getElementById(`detalle-${campaignId}`);
  let flecha = document.getElementById(`flecha-${campaignId}`);
  let abierta = fila.style.display !== 'none';

  if (abierta) {
    fila.style.display = 'none';
    flecha.className = 'fa-solid fa-chevron-right';
    return;
  }

  fila.style.display = 'table-row';
  flecha.className = 'fa-solid fa-chevron-down';
  await cargarDetalleCampania(supabaseClient, campaignId, opciones);
}
