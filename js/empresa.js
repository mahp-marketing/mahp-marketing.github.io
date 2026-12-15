import { supabaseClient, requireSession, logout, resolveCompanyId, mensajeInvitacionCreada } from './supabaseClient.js';
import { showToast, showConfirm, showPrompt, showInfo, configurarNotificaciones, configurarTabs, sHtml } from './ui.js';
import { renderizarResumen } from './shared/dashboard.js';
import { renderTablero } from './shared/tablero.js';
import { toggleCampania, editarCampania, borrarCampania, previaObjetivo } from './shared/campanias.js';
import { renderCampaniasIA } from './shared/campaniasIA.js';
import { cargarEstrategias as cargarEstrategiasCompartido } from './shared/estrategias.js';
import {
  cargarTotalesSeguidores,
  cargarHistorialSeguidores,
  renderFormSeguidores,
  renderGestionCanales
} from './shared/seguidores.js';
import { renderFormMetas, cargarListaMetas } from './shared/metasSeguidores.js';
import { renderPanelMetaInsights } from './shared/metaInsights.js';
import { renderPanelMetaAds } from './shared/metaAds.js';
import { renderContactos } from './shared/contactos.js';
import { renderInspiracion } from './shared/inspiracion.js';
import { cargarTablaAvances } from './shared/avances.js';
import { renderFormIA } from './shared/ia.js';
import { renderCalendarioPredictivo } from './shared/calendarioPredictivo.js';
import { renderHistorialTareas } from './shared/historialTareas.js';
import { renderRanking, renderTablaPuntos } from './shared/gamificacion.js';
import { renderizarGridKpis, cargarSeguidoresParaKpis } from './shared/kpis.js';
import { renderizarAvanceColaboradores } from './shared/colaboradores.js';
import { mostrarFichaActividad } from './shared/fichaActividad.js';
import { renderSocialHub } from './shared/socialHub.js';
import { renderSeguimientoRespuestas } from './shared/respuestas.js';
import { renderConsumoEmpresa } from './shared/consumoIA.js';
import { renderAsistenteIA } from './shared/asistenteIA.js';
import { renderConexionesSociales } from './shared/conexionesSociales.js';
import { montarGuiasSecciones, renderPrimerosPasos } from './shared/guiaSecciones.js';

window.cerrarSesion = logout;
configurarTabs();

// Expuesto para el formulario multi-día del Sprint 4 (no usado por el resto de empresa.js)
window._supabase = supabaseClient;

let calendar;
let miPerfil;
let companyId;
let esAdminEmpresa = false;

// Jerarquía para invitar y dar de baja (misma regla que puede_gestionar_rol en la base, v71):
// super_admin → todos; administrador → directores y colaboradores; director → colaboradores.
function puedeGestionar(rolDestino) {
  if (miPerfil?.role === 'super_admin') return true;
  if (miPerfil?.role === 'company_admin') return ['director', 'collaborator'].includes(rolDestino);
  if (miPerfil?.role === 'director') return rolDestino === 'collaborator';
  return false;
}
let actividadIdPorEvento = new Map();

async function cargarInvites() {
  let { data, error } = await supabaseClient.from('invites').select('*').eq('company_id', companyId).order('created_at', { ascending: false });
  if (error) { showToast('Error al cargar invitaciones: ' + error.message, 'error'); return; }
  document.getElementById('tablaInvites').innerHTML = data.map(inv =>
    `<tr><td>${inv.email}</td><td>${inv.role}</td><td>${inv.used ? '✅' : '⏳'}</td></tr>`
  ).join('');
}

window.invitarUsuario = async function() {
  let email = document.getElementById('emailInvite').value.trim();
  let role = document.getElementById('rolInvite').value;

  if (!email) { document.getElementById('mensajeInvite').textContent = 'Escribe un correo.'; return; }

  let { data: invite, error } = await supabaseClient.from('invites').insert({
    email, role, company_id: companyId, invited_by: miPerfil.id
  }).select('id').single();

  if (error) {
    document.getElementById('mensajeInvite').textContent = 'Error: ' + error.message;
    return;
  }

  document.getElementById('emailInvite').value = '';
  document.getElementById('mensajeInvite').textContent = await mensajeInvitacionCreada(invite.id);
  await Promise.all([cargarInvites(), cargarEquipo()]);
};

async function cargarCampanias() {
  let { data, error } = await supabaseClient.from('campaigns').select('*').eq('company_id', companyId).order('created_at', { ascending: false });
  if (error) { showToast('Error al cargar campañas: ' + error.message, 'error'); return; }

  document.getElementById('tablaCampanias').innerHTML = data.map(c => `
    <tr style="cursor:pointer;" onclick="toggleCampania(${c.id})">
      <td><i class="fa-solid fa-chevron-right" id="flecha-${c.id}"></i> ${sHtml(c.name)}</td>
      <td>${previaObjetivo(c.objective)}</td><td>${c.start_date || ''}</td><td>${c.end_date || ''}</td><td>${sHtml(c.status)}</td>
      <td style="white-space:nowrap;"><button type="button" class="btn-auto" style="width:auto; margin:0;" onclick="event.stopPropagation(); editarCampania(${c.id})"><i class="fa-solid fa-pen"></i> Editar</button>
        <button type="button" class="btn-auto" style="width:auto; margin:0; background:#e74c3c;" onclick="event.stopPropagation(); borrarCampania(${c.id})"><i class="fa-solid fa-trash"></i> Borrar</button></td>
    </tr>
    <tr id="detalle-${c.id}" style="display:none;">
      <td colspan="6"><div id="contenido-detalle-${c.id}" style="padding:12px 0;"></div></td>
    </tr>
  `).join('') || '<tr class="fila-vacia"><td colspan="6">Sin campañas todavía.<span class="empty-ayuda">Crea la primera con el formulario de arriba: un nombre, un objetivo y las fechas.</span></td></tr>';

  document.getElementById('campaniaActividad').innerHTML = '<option value="">Sin campaña</option>' +
    data.map(c => `<option value="${c.id}">${sHtml(c.name)}</option>`).join('');
}

window.toggleCampania = (campaignId) => toggleCampania(supabaseClient, campaignId);
window.editarCampania = (campaignId) => editarCampania(supabaseClient, campaignId, async () => {
  showToast('Campaña actualizada');
  await cargarCampanias();
});

window.borrarCampania = async function(campaignId) {
  const fila = document.getElementById(`flecha-${campaignId}`)?.closest('td');
  const nombre = fila ? fila.textContent.trim() : 'esta campaña';
  const ok = await showConfirm(`¿Borrar la campaña "${sHtml(nombre)}"? Sus actividades se conservan y quedan "Sin campaña". Esta acción no se puede deshacer.`);
  if (!ok) return;
  const r = await borrarCampania(supabaseClient, campaignId);
  if (!r.ok) { showToast('No se borró: ' + r.mensaje, 'error'); return; }
  showToast('Campaña borrada');
  await cargarCampanias();
};

window.crearCampania = async function() {
  let name = document.getElementById('nombreCampania').value.trim();
  let objective = document.getElementById('objetivoCampania').value.trim();
  let start_date = document.getElementById('inicioCampania').value || null;
  let end_date = document.getElementById('finCampania').value || null;

  if (!name) { document.getElementById('mensajeCampania').textContent = 'Escribe un nombre.'; return; }

  let { error } = await supabaseClient.from('campaigns').insert({
    name, objective, start_date, end_date, company_id: companyId
  });

  if (error) {
    document.getElementById('mensajeCampania').textContent = 'Error: ' + error.message;
    return;
  }

  document.getElementById('nombreCampania').value = '';
  document.getElementById('objetivoCampania').value = '';
  document.getElementById('inicioCampania').value = '';
  document.getElementById('finCampania').value = '';
  document.getElementById('mensajeCampania').textContent = '✅ Campaña creada.';
  await cargarCampanias();
};

window.publicarEstrategia = async function() {
  let title = document.getElementById('tituloEstrategia').value.trim();
  let content = document.getElementById('contenidoEstrategia').value.trim();

  if (!title || !content) { showToast('Escribe un título y el contenido de la estrategia.', 'error'); return; }

  let { error } = await supabaseClient.from('strategies').insert({ title, content, company_id: companyId, created_by: miPerfil.id });
  if (error) { showToast('Error al publicar: ' + error.message, 'error'); return; }

  document.getElementById('tituloEstrategia').value = '';
  document.getElementById('contenidoEstrategia').value = '';
  showToast('Estrategia publicada');
  await cargarEstrategiasCompartido(supabaseClient, companyId, 'listaEstrategias');
};

async function cargarEquipo() {
  let { data, error } = await supabaseClient.from('company_members').select('*').eq('company_id', companyId).order('created_at', { ascending: false });
  if (error) { showToast('Error al cargar el equipo: ' + error.message, 'error'); return; }

  document.getElementById('tablaEquipo').innerHTML = data.map(u => `
    <tr>
      <td>${u.full_name || u.id}</td>
      <td>${u.role}</td>
      <td>${u.active ? '✅ Activo' : '🚫 Revocado'}</td>
      <td>${u.id === miPerfil.id || !puedeGestionar(u.role) ? '' : `<button onclick="toggleAcceso('${u.id}', ${!u.active})" style="width:auto; background:${u.active ? '#e74c3c' : '#28A745'};">
        ${u.active ? 'Revocar' : 'Restaurar'}
      </button>`}</td>
    </tr>
  `).join('') || '<tr class="fila-vacia"><td colspan="4">Todavía no has invitado a nadie.</td></tr>';
}

// Revoca/restaura el acceso solo a ESTA empresa (ADR-021); las demás
// empresas de esa cuenta no se ven afectadas.
window.toggleAcceso = async function(userId, nuevoEstado) {
  let { error } = await supabaseClient.from('company_memberships').update({ active: nuevoEstado }).eq('user_id', userId).eq('company_id', companyId);
  if (error) { showToast('Error al actualizar acceso: ' + error.message, 'error'); return; }
  showToast(nuevoEstado ? 'Acceso restaurado' : 'Acceso revocado');
  await cargarEquipo();
};

const ETIQUETAS_EVENTO = {
  company_created: 'Empresa creada',
  invite_created: 'Invitación creada',
  invite_cancelled: 'Invitación cancelada',
  access_revoked: 'Acceso revocado',
  access_restored: 'Acceso restaurado'
};

async function cargarAuditoria() {
  let { data, error } = await supabaseClient.from('audit_log').select('*').order('created_at', { ascending: false }).limit(50);
  if (error) { showToast('Error al cargar actividad: ' + error.message, 'error'); return; }

  document.getElementById('tablaAuditoria').innerHTML = data.map(ev => {
    let detalle = ev.details ? Object.entries(ev.details).map(([k, v]) => `${k}: ${v}`).join(', ') : '';
    return `<tr><td>${new Date(ev.created_at).toLocaleString()}</td><td>${ETIQUETAS_EVENTO[ev.action] || ev.action}</td><td>${detalle}</td></tr>`;
  }).join('') || '<tr class="fila-vacia"><td colspan="3">Sin actividad todavía.<span class="empty-ayuda">Aquí verás los cambios importantes: conexiones, invitaciones, campañas y ajustes de la IA.</span></td></tr>';
}

async function cargarColaboradores() {
  let { data, error } = await supabaseClient
    .from('company_members')
    .select('id, full_name')
    .eq('company_id', companyId)
    .eq('role', 'collaborator');

  if (error) { showToast('Error al cargar colaboradores: ' + error.message, 'error'); return; }

  document.getElementById('asignadoActividad').innerHTML = '<option value="">👥 Todo el equipo (sin asignar)</option>' +
    data.map(c => `<option value="${c.id}">${c.full_name || c.id}</option>`).join('');

  let selectPendientes = document.getElementById('asignarPendientesColaborador');
  if (selectPendientes) {
    selectPendientes.innerHTML = '<option value="">Selecciona un colaborador</option>' +
      data.map(c => `<option value="${c.id}">${c.full_name || c.id}</option>`).join('');
  }
}

window.asignarPendientes = async function() {
  let colaboradorId = document.getElementById('asignarPendientesColaborador')?.value;
  let mensaje = document.getElementById('mensajeAsignarPendientes');

  if (!colaboradorId) {
    if (mensaje) { mensaje.textContent = 'Selecciona un colaborador primero.'; mensaje.style.color = 'var(--red)'; }
    return;
  }

  let { data, error } = await supabaseClient
    .from('actividades')
    .update({ assigned_to: colaboradorId })
    .eq('company_id', companyId)
    .is('assigned_to', null)
    .neq('status', 'completada')
    .select('id');

  if (error) {
    if (mensaje) { mensaje.textContent = 'Error: ' + error.message; mensaje.style.color = 'var(--red)'; }
    return;
  }

  let cantidad = data?.length ?? 0;
  if (mensaje) {
    mensaje.textContent = cantidad
      ? `✅ ${cantidad} actividad${cantidad !== 1 ? 'es' : ''} asignada${cantidad !== 1 ? 's' : ''}.`
      : 'No había actividades pendientes de asignar.';
    mensaje.style.color = cantidad ? 'var(--green)' : 'var(--text-muted)';
  }
  showToast(cantidad ? `${cantidad} actividad${cantidad !== 1 ? 'es' : ''} asignada${cantidad !== 1 ? 's' : ''}` : 'No había pendientes');
};

// Solo para super_admin — herramienta de soporte, no visible para company_admin.
async function cargarPendientesEliminar() {
  if (!miPerfil || miPerfil.role !== 'super_admin') return;

  let contenedor = document.getElementById('listaPendientesEliminar');
  if (!contenedor) return;

  let { data, error } = await supabaseClient
    .from('actividades')
    .select('id, titulo, canal, fecha')
    .eq('company_id', companyId)
    .eq('status', 'pendiente')
    .order('fecha');

  if (error) { contenedor.innerHTML = '<p style="color:var(--red); font-size:13px;">Error al cargar.</p>'; return; }

  contenedor.innerHTML = data.length
    ? data.map(a => `
        <label style="display:flex; align-items:center; gap:8px; font-size:13px; padding:4px 0;">
          <input type="checkbox" class="chk-pendiente-eliminar" value="${a.id}">
          <span>${a.fecha} — ${sHtml(a.titulo)} <span style="color:var(--slate-400);">(${sHtml(a.canal)})</span></span>
        </label>`).join('')
    : '<p style="color:var(--slate-400); font-size:13px;">Sin actividades pendientes.</p>';
}

window.eliminarPendientesSeleccionadas = async function() {
  let seleccionadas = [...document.querySelectorAll('.chk-pendiente-eliminar:checked')].map(el => el.value);
  let mensaje = document.getElementById('mensajeEliminarPendientes');

  if (!seleccionadas.length) {
    if (mensaje) { mensaje.textContent = 'Selecciona al menos una actividad.'; mensaje.style.color = 'var(--red)'; }
    return;
  }

  if (!(await showConfirm(`¿Eliminar ${seleccionadas.length} actividad${seleccionadas.length !== 1 ? 'es' : ''} pendiente${seleccionadas.length !== 1 ? 's' : ''}? Queda marcada como eliminada, no se pierde el dato.`))) {
    return;
  }

  let { error } = await supabaseClient
    .rpc('soft_delete_actividades', { p_ids: seleccionadas });

  if (error) {
    if (mensaje) { mensaje.textContent = 'Error: ' + error.message; mensaje.style.color = 'var(--red)'; }
    return;
  }

  if (mensaje) { mensaje.textContent = `✅ ${seleccionadas.length} eliminada${seleccionadas.length !== 1 ? 's' : ''}.`; mensaje.style.color = 'var(--green)'; }
  showToast(`${seleccionadas.length} actividad${seleccionadas.length !== 1 ? 'es' : ''} eliminada${seleccionadas.length !== 1 ? 's' : ''}`);

  await cargarPendientesEliminar();
  await cargarActividades();
};

async function cargarActividades() {
  let { data, error } = await supabaseClient.from('actividades').select('*').eq('company_id', companyId).order('fecha');
  if (error) { showToast('Error al cargar actividades: ' + error.message, 'error'); return; }

  calendar.removeAllEvents();
  actividadIdPorEvento.clear();

  data.forEach(fila => {
    let evento = calendar.addEvent({
      title: `${fila.titulo} (${fila.canal})`,
      start: fila.fecha,
      color: fila.color,
      classNames: fila.status === 'en_progreso' ? ['fc-event-en-progreso'] : []
    });
    actividadIdPorEvento.set(evento.id, fila.id);
  });
}

window.agregarActividad = async function() {
  let titulo = document.getElementById('titulo').value;
  let canal = document.getElementById('canal').value;
  let descripcion = document.getElementById('descripcion').value.trim() || null;
  let fecha = document.getElementById('fecha').value;
  let color = document.getElementById('categoria').value;
  let campaign_id = document.getElementById('campaniaActividad').value || null;
  let assigned_to = document.getElementById('asignadoActividad').value || null;

  if (!titulo || !canal || !fecha) {
    showToast('Completa todos los campos del formulario.', 'error');
    return;
  }

  let { data, error } = await supabaseClient.from('actividades')
    .insert({ titulo, canal, descripcion, fecha, color, campaign_id, assigned_to, company_id: companyId })
    .select()
    .single();

  if (error) { showToast('Error al guardar: ' + error.message, 'error'); return; }

  let evento = calendar.addEvent({
    title: `${data.titulo} (${data.canal})`,
    start: data.fecha,
    color: data.color
  });
  actividadIdPorEvento.set(evento.id, data.id);
  showToast('Actividad agregada');

  document.getElementById('titulo').value = '';
  document.getElementById('canal').value = '';
  document.getElementById('descripcion').value = '';
  document.getElementById('fecha').value = '';
};

async function manejarArrastrarActividad(info) {
  let id = actividadIdPorEvento.get(info.event.id);
  let nuevaFecha = info.event.startStr;

  let { error } = await supabaseClient.from('actividades').update({ fecha: nuevaFecha }).eq('id', id);
  if (error) {
    showToast('Error al mover la actividad: ' + error.message, 'error');
    info.revert();
    return;
  }
  showToast('Actividad movida al ' + nuevaFecha);
}

async function manejarClickEvento(info) {
  let id = actividadIdPorEvento.get(info.event.id);
  // Ficha con especificaciones y procedimiento + acciones del admin.
  let accion = await mostrarFichaActividad(supabaseClient, id, { acciones: [
    ['1', '✏️ Editar título'],
    ['3', '💬 Observaciones'],
    ['4', '👤 Asignar'],
    ['2', '🗑️ Eliminar', 'background:#e74c3c;'],
  ] });

  if (accion === '1') {
    let nuevoTitulo = await showPrompt('Nuevo título de la actividad:', info.event.title);
    if (nuevoTitulo) {
      let { error } = await supabaseClient.from('actividades').update({ titulo: nuevoTitulo }).eq('id', id);
      if (error) { showToast('Error al editar: ' + error.message, 'error'); return; }
      info.event.setProp('title', nuevoTitulo);
      showToast('Actividad editada');
    }
  } else if (accion === '2') {
    if (await showConfirm('¿Seguro que deseas eliminar esta actividad?')) {
      let { error } = await supabaseClient.rpc('soft_delete_actividades', { p_ids: [id] });
      if (error) { showToast('Error al eliminar: ' + error.message, 'error'); return; }
      info.event.remove();
      showToast('Actividad eliminada');
    }
  } else if (accion === '3') {
    let { data, error } = await supabaseClient.from('activity_updates').select('*').eq('activity_id', id).order('created_at', { ascending: false });
    if (error) { showToast('Error al cargar observaciones: ' + error.message, 'error'); return; }

    let html = (data && data.length)
      ? data.map(o => `<div style="border-top:1px solid #eee; padding:6px 0;">
          <strong>${o.progress_pct}%</strong> — ${o.note ? sHtml(o.note) : '<em>(sin nota)</em>'}
          <div style="color:#999; font-size:0.85em;">${new Date(o.created_at).toLocaleString()}${o.updated_at ? ' · editado' : ''}</div>
        </div>`).join('')
      : '<p style="color:#888;">Sin observaciones todavía.</p>';

    showInfo(sHtml(info.event.title), html);
  } else if (accion === '4') {
    let { data: colaboradores, error: errColab } = await supabaseClient
      .from('company_members')
      .select('id, full_name')
      .eq('company_id', companyId)
      .eq('role', 'collaborator');

    if (errColab) { showToast('Error al cargar colaboradores: ' + errColab.message, 'error'); return; }
    if (!colaboradores?.length) { showToast('No hay colaboradores en esta empresa todavía.', 'error'); return; }

    let lista = colaboradores.map((c, i) => `${i + 1}. ${c.full_name || c.id}`).join('\n');
    let seleccion = await showPrompt(`¿A quién asignar "${info.event.title}"?\n\n${lista}\n\nEscribe el número:`);
    let idx = parseInt(seleccion, 10) - 1;

    if (isNaN(idx) || !colaboradores[idx]) { showToast('Selección inválida.', 'error'); return; }

    let { error } = await supabaseClient.from('actividades').update({ assigned_to: colaboradores[idx].id }).eq('id', id);
    if (error) { showToast('Error al asignar: ' + error.message, 'error'); return; }
    showToast('Actividad asignada a ' + (colaboradores[idx].full_name || 'colaborador'));
  }
}

async function cargarKpis() {
  const [{ data, error }, seguidores] = await Promise.all([
    supabaseClient.from('kpis').select('*').eq('company_id', companyId).is('campaign_id', null).order('created_at'),
    cargarSeguidoresParaKpis(supabaseClient, companyId)
  ]);
  if (error) { showToast('Error al cargar KPIs: ' + error.message, 'error'); return; }
  const el = document.getElementById('kpiGrid');
  if (el) el.innerHTML = renderizarGridKpis(data ?? [], seguidores);
}

window.toggleSeccionIA = function() {
  const seccion = document.getElementById('seccionIA');
  const arrow   = document.getElementById('iaArrow');
  const abierta = seccion.style.display !== 'none';
  seccion.style.display = abierta ? 'none' : 'block';
  if (arrow) arrow.textContent = abierta ? '›' : '˅';
};

(async function() {
  // v71: el director usa esta misma página con las funciones del administrador,
  // salvo metas de seguidores, conexiones de Meta, términos y envío automático.
  let resultado = await requireSession(['company_admin', 'director', 'super_admin']);
  if (!resultado) return;
  miPerfil = resultado.profile;
  esAdminEmpresa = ['company_admin', 'super_admin'].includes(miPerfil.role);
  // El director solo invita colaboradores (jerarquía del organigrama).
  if (!esAdminEmpresa) document.querySelector('#rolInvite option[value="director"]')?.remove();
  companyId = resolveCompanyId(miPerfil);
  window._empresaId = companyId; // usado por el formulario multi-día del Sprint 4

  if (miPerfil.role === 'super_admin') {
    document.getElementById('enlaceVolverAdmin').style.display = 'inline';
    document.getElementById('cardEliminarPendientes').style.display = 'block';
    if (companyId) {
      supabaseClient.rpc('log_impersonation_start', { p_company_id: companyId });
    }
  }

  if (!companyId) {
    document.getElementById('mensajeSinEmpresa').style.display = 'block';
    return;
  }
  document.getElementById('panelOperativo').style.display = 'block';
  montarGuiasSecciones('empresa', miPerfil.id);

  let { data: empresa } = await supabaseClient.from('companies').select('name').eq('id', companyId).single();
  if (empresa) document.getElementById('nombreEmpresaTitulo').textContent = empresa.name;
  document.getElementById('enlaceDashboardDesempeno').href = `directivo.html?company_id=${companyId}&vista=desempeno`;

  calendar = new FullCalendar.Calendar(document.getElementById('calendar'), {
    initialView: 'dayGridMonth',
    locale: 'es',
    events: [],
    editable: true,
    eventClick: manejarClickEvento,
    eventDrop: manejarArrastrarActividad
  });
  calendar.render();
  window._calendar = calendar; // usado por el formulario multi-día del Sprint 4
  window._recargarActividades = cargarActividades; // el calendario no usa event source dinámica, hay que repoblarlo manualmente

  let hubInicializado = false;
  let cambiarTabBase = window.cambiarTab;
  window.cambiarTab = function(nombre) {
    cambiarTabBase(nombre);
    if (nombre === 'calendario') calendar.updateSize();
    // Primeros pasos se recalcula al volver al Resumen (pudo completarse uno).
    if (nombre === 'resumen') {
      renderPrimerosPasos(supabaseClient, companyId, miPerfil.id, 'primerosPasos');
      renderTablero(supabaseClient, companyId, 'tablero');
    }
    // El Social Hub carga conversaciones + Realtime — pesado para el
    // Promise.all inicial, se inicializa solo la primera vez que se
    // abre la pestaña.
    if (nombre === 'social-hub' && !hubInicializado) {
      hubInicializado = true;
      renderConexionesSociales(supabaseClient, companyId, miPerfil, 'conexionesSocialesContenedor');
      renderSocialHub(supabaseClient, companyId, miPerfil, 'socialHubContenedor');
      renderSeguimientoRespuestas(supabaseClient, companyId, 'seguimientoRespuestas');
      renderAsistenteIA(supabaseClient, companyId, miPerfil, 'asistenteIAContenedor');
    }
    // Contenido IA (v65): se carga al abrir la pestaña (import diferido).
    if (nombre === 'contenido') {
      import('./shared/contenidoIA/index.js')
        .then(m => {
          m.renderContenidoIA(supabaseClient, companyId, miPerfil, 'contenidoIA');
          import('./shared/contenidoIA/comun.js').then(c => { c.ctx.recargarCalendario = cargarActividades; c.ctx.recargarCampanias = cargarCampanias; });
        })
        .catch(e => { console.error('[contenidoIA]', e); showToast('No se pudo abrir Contenido IA', 'error'); });
    }
    // 🧠 Inteligencia (RFC-006, v77): se carga al abrir la pestaña.
    if (nombre === 'inteligencia') {
      import('./shared/inteligencia/index.js')
        .then(m => m.renderInteligencia(supabaseClient, companyId, miPerfil, 'inteligenciaPanel'))
        .catch(e => { console.error('[inteligencia]', e); showToast('No se pudo abrir Inteligencia', 'error'); });
    }
    // El consumo se relee cada vez que se abre la pestaña (cambia con cada sugerencia).
    if (nombre === 'social-hub') renderConsumoEmpresa(supabaseClient, companyId, 'consumoIAEmpresa');
  };

  await Promise.all([
    renderTablero(supabaseClient, companyId, 'tablero'),
    // Las campañas activas ya están en el tablero.
    renderizarResumen(supabaseClient, companyId, 'resumenGrid', { sinCampanias: true }),
    renderPrimerosPasos(supabaseClient, companyId, miPerfil.id, 'primerosPasos'),
    cargarInvites(), cargarEquipo(), cargarCampanias(), renderCampaniasIA(supabaseClient, companyId, 'campaniasIA'), cargarColaboradores(), cargarActividades(), cargarAuditoria(),
    cargarEstrategiasCompartido(supabaseClient, companyId, 'listaEstrategias'),
    configurarNotificaciones(supabaseClient, miPerfil.id),
    renderGestionCanales(supabaseClient, companyId, showToast),
    renderFormMetas(supabaseClient, companyId, miPerfil.id, showToast, esAdminEmpresa),
    cargarTotalesSeguidores(supabaseClient, companyId),
    renderFormSeguidores(supabaseClient, companyId, null, async () => {
      await cargarTotalesSeguidores(supabaseClient, companyId);
      await cargarHistorialSeguidores(supabaseClient, companyId);
    }),
    cargarHistorialSeguidores(supabaseClient, companyId),
    renderPanelMetaInsights(supabaseClient, companyId, 'metaInsightsPanel'),
    renderPanelMetaAds(supabaseClient, companyId, miPerfil, 'metaAdsPanel'),
    renderContactos(supabaseClient, companyId, 'contactosPanel'),
    renderInspiracion(supabaseClient, companyId, 'inspiracionPanel'),
    renderFormIA(supabaseClient, companyId, showToast),
    renderCalendarioPredictivo(supabaseClient, companyId, 'calendarioPredictivo', cargarActividades),
    cargarKpis(),
    renderizarAvanceColaboradores(supabaseClient, companyId, 'avanceColaboradores', miPerfil),
    cargarTablaAvances(supabaseClient, companyId, 'tablaAvances'),
    renderHistorialTareas(supabaseClient, companyId, 'historialTareas'),
    renderTablaPuntos('tablaPuntos'),
    renderRanking(supabaseClient, companyId, 'rankingColaboradores'),
    cargarPendientesEliminar(),
  ]);
})();
