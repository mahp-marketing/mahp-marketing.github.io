import { supabaseClient, requireSession, logout, mensajeInvitacionCreada } from './supabaseClient.js';
import { showToast, configurarNotificaciones, configurarTabs, sHtml } from './ui.js';
import { renderConsumoGlobal } from './shared/consumoIA.js';
import { montarGuiasSecciones } from './shared/guiaSecciones.js';

window.cerrarSesion = logout;
let empresasCache = [];

configurarTabs();

async function cargarEmpresas() {
  let { data, error } = await supabaseClient.from('companies').select('*').order('created_at', { ascending: false });
  if (error) { showToast('Error al cargar empresas: ' + error.message, 'error'); return; }
  empresasCache = data;

  document.getElementById('tablaEmpresas').innerHTML = data.map(e =>
    `<tr><td>${e.name}</td><td>${e.active ? 'Sí' : 'No'}</td><td>${new Date(e.created_at).toLocaleDateString()}</td>
     <td><a href="empresa.html?company_id=${e.id}">Ver panel operativo</a></td></tr>`
  ).join('');

  document.getElementById('empresaInvite').innerHTML = data.map(e =>
    `<option value="${e.id}">${e.name}</option>`
  ).join('');
}

async function cargarInvites() {
  let { data, error } = await supabaseClient.from('invites').select('*').order('created_at', { ascending: false });
  if (error) { showToast('Error al cargar invitaciones: ' + error.message, 'error'); return; }

  document.getElementById('tablaInvites').innerHTML = data.map(inv => {
    let empresa = empresasCache.find(e => e.id === inv.company_id);
    return `<tr><td>${inv.email}</td><td>${inv.role}</td><td>${empresa ? empresa.name : inv.company_id}</td><td>${inv.used ? '✅' : '⏳'}</td></tr>`;
  }).join('');
}

function enlaceVerPanel(usuario) {
  if (usuario.role === 'company_admin') return `<a href="empresa.html?company_id=${usuario.company_id}">Ver panel operativo</a>`;
  if (usuario.role === 'director') return `<a href="directivo.html?company_id=${usuario.company_id}">Ver dashboard</a>`;
  if (usuario.role === 'collaborator') return `<a href="colaborador.html?user_id=${usuario.id}">Ver tareas</a>`;
  return '';
}

// Una fila por cuenta; Rol/Empresa listan todas sus membresías
// (ADR-021). La empresa activa va en negritas.
async function cargarUsuarios() {
  let [{ data, error }, { data: membresias, error: errMembresias }] = await Promise.all([
    supabaseClient.from('profiles').select('*').order('created_at', { ascending: false }),
    supabaseClient.from('company_memberships').select('*')
  ]);
  if (error) { showToast('Error al cargar usuarios: ' + error.message, 'error'); return; }
  if (errMembresias) { showToast('Error al cargar membresías: ' + errMembresias.message, 'error'); return; }

  document.getElementById('tablaUsuarios').innerHTML = data.map(u => {
    let suyas = membresias.filter(m => m.user_id === u.id);
    let nombreEmpresa = id => empresasCache.find(e => e.id === id)?.name ?? id;
    let roles = u.role === 'super_admin' ? 'super_admin' :
      suyas.map(m => `${m.role}${m.active ? '' : ' 🚫'}`).join('<br>') || '—';
    let empresas = suyas.map(m => m.company_id === u.company_id
      ? `<strong>${nombreEmpresa(m.company_id)}</strong>` : nombreEmpresa(m.company_id)).join('<br>') || '—';
    let botonAcceso = u.role === 'super_admin' ? '' :
      `<button onclick="toggleAcceso('${u.id}', ${!u.active})" style="width:auto; background:${u.active ? '#e74c3c' : '#28A745'};">
        ${u.active ? 'Revocar' : 'Restaurar'}
      </button>`;
    return `<tr><td>${u.full_name || u.id}</td><td>${roles}</td><td>${empresas}</td>
      <td>${u.active ? '✅ Activo' : '🚫 Revocado'}</td><td>${enlaceVerPanel(u)}</td><td>${botonAcceso}</td></tr>`;
  }).join('') || '<tr class="fila-vacia"><td colspan="6">Sin usuarios todavía.</td></tr>';
}

// Revocar aquí bloquea la cuenta en TODAS sus empresas; para quitarla
// de una sola empresa se usa la pestaña Equipo de esa empresa.
window.toggleAcceso = async function(userId, nuevoEstado) {
  let { error } = await supabaseClient.from('profiles').update({ active: nuevoEstado }).eq('id', userId);
  if (error) { showToast('Error al actualizar acceso: ' + error.message, 'error'); return; }
  showToast(nuevoEstado ? 'Acceso restaurado' : 'Acceso revocado');
  await cargarUsuarios();
};

const ETIQUETAS_EVENTO = {
  company_created: 'Empresa creada',
  invite_created: 'Invitación creada',
  invite_cancelled: 'Invitación cancelada',
  access_revoked: 'Acceso revocado',
  access_restored: 'Acceso restaurado',
  ai_limites_cambiados: 'Límites de IA cambiados',
  ai_suspendida: 'IA suspendida',
  ai_reanudada: 'IA reanudada',
  ai_modo_cambiado: 'Modo del asistente cambiado',
  ai_pausa_emergencia: 'Respuestas automáticas en pausa',
  ai_reanudado: 'Respuestas automáticas reanudadas',
  ai_respuesta_enviada_auto: 'Respuesta automática enviada',
  ai_escalada: 'Conversación transferida a una persona',
  terminos_aceptados: 'Términos de la comunidad aceptados',
  terminos_publicados: 'Términos de la comunidad publicados',
  comunidad_abandonada: 'Empresa dejó la comunidad MAHP',
  promocion_enviada: 'Promoción enviada (24 h)',
  contenido_guardado: 'Contenido guardado en la biblioteca',
  contenido_quitado: 'Contenido quitado de la biblioteca',
  contenido_editado: 'Contenido de la biblioteca editado',
  contenido_analizado: 'Contenido analizado con IA',
  contenido_nota: 'Nota en contenido',
  contenido_nota_borrada: 'Nota de contenido borrada',
  contenido_indice_cambiado: 'Índice de rendimiento cambiado'
};

// Los cambios de límites de IA guardan la fila completa antes/después;
// se muestran solo los campos que cambiaron.
function detalleEvento(ev) {
  let d = ev.details;
  if (!d) return '';
  if (d.antes && d.despues && typeof d.despues === 'object') {
    return Object.keys(d.despues)
      .filter(k => !['updated_at', 'updated_by'].includes(k) && JSON.stringify(d.antes[k]) !== JSON.stringify(d.despues[k]))
      .map(k => `${sHtml(k)}: ${sHtml(d.antes[k] ?? '—')} → ${sHtml(d.despues[k] ?? '—')}`).join('<br>');
  }
  return Object.entries(d).map(([k, v]) => `${sHtml(k)}: ${sHtml(typeof v === 'object' ? JSON.stringify(v) : v)}`).join(', ');
}

async function cargarAuditoria() {
  let { data, error } = await supabaseClient.from('audit_log').select('*').order('created_at', { ascending: false }).limit(100);
  if (error) { showToast('Error al cargar actividad: ' + error.message, 'error'); return; }

  document.getElementById('tablaAuditoria').innerHTML = data.map(ev => {
    let empresa = empresasCache.find(e => e.id === ev.company_id);
    let detalle = detalleEvento(ev);
    return `<tr><td>${new Date(ev.created_at).toLocaleString()}</td><td>${empresa ? empresa.name : '—'}</td>
      <td>${ETIQUETAS_EVENTO[ev.action] || ev.action}</td><td>${detalle}</td></tr>`;
  }).join('') || '<tr class="fila-vacia"><td colspan="4">Sin actividad todavía.</td></tr>';
}

window.crearEmpresa = async function() {
  let name = document.getElementById('nombreEmpresa').value.trim();
  if (!name) { document.getElementById('mensajeEmpresa').textContent = 'Escribe un nombre.'; return; }

  let { error } = await supabaseClient.from('companies').insert({ name });
  if (error) {
    document.getElementById('mensajeEmpresa').textContent = 'Error: ' + error.message;
    return;
  }

  document.getElementById('nombreEmpresa').value = '';
  document.getElementById('mensajeEmpresa').textContent = '✅ Empresa creada.';
  await cargarEmpresas();
  await cargarInvites();
};

window.invitarAdminEmpresa = async function() {
  let email = document.getElementById('emailInvite').value.trim();
  let company_id = document.getElementById('empresaInvite').value;

  if (!email || !company_id) {
    document.getElementById('mensajeInvite').textContent = 'Completa correo y empresa.';
    return;
  }

  let { data: { session } } = await supabaseClient.auth.getSession();
  let { data: invite, error } = await supabaseClient.from('invites').insert({
    email, role: 'company_admin', company_id, invited_by: session.user.id
  }).select('id').single();

  if (error) {
    document.getElementById('mensajeInvite').textContent = 'Error: ' + error.message;
    return;
  }

  document.getElementById('emailInvite').value = '';
  document.getElementById('mensajeInvite').textContent = await mensajeInvitacionCreada(invite.id);
  await Promise.all([cargarInvites(), cargarUsuarios()]);
};

// ── Términos de la comunidad (v47) ───────────────────────────────
// El texto legal lo aporta MAHP; aquí solo se publica. Cada versión es
// inmutable: publicar otra obliga a las empresas a aceptarla de nuevo.
async function cargarTerminos() {
  const cont = document.getElementById('terminosActuales');
  if (!cont) return;
  const [{ data: t }, { data: acept }] = await Promise.all([
    supabaseClient.from('platform_terms').select('id, version, title, published_at').order('published_at', { ascending: false }).limit(1).maybeSingle(),
    supabaseClient.from('company_terms_acceptance').select('company_id, terms_id'),
  ]);
  cont.innerHTML = t
    ? `<p>Vigente: <strong>${sHtml(t.title)}</strong> · versión ${sHtml(t.version)} · publicada ${new Date(t.published_at).toLocaleDateString('es-MX')} · aceptada por <strong>${(acept ?? []).filter(a => a.terms_id === t.id).length}</strong> empresa(s).</p>`
    : '<p class="mi-aviso">Aún no hay términos publicados: ninguna empresa comparte contenido.</p>';
}

window.publicarTerminos = async function() {
  const version = document.getElementById('terminosVersion').value.trim();
  const title = document.getElementById('terminosTitulo').value.trim();
  const body = document.getElementById('terminosTexto').value.trim();
  const msg = document.getElementById('mensajeTerminos');
  if (!version || !title || body.length < 20) { msg.textContent = 'Completa versión, título y el texto.'; return; }
  const { data: { user } } = await supabaseClient.auth.getUser();
  const { error } = await supabaseClient.from('platform_terms').insert({ version, title, body, created_by: user?.id ?? null });
  if (error) { msg.textContent = 'Error: ' + error.message; return; }
  ['terminosVersion', 'terminosTitulo', 'terminosTexto'].forEach(id => { document.getElementById(id).value = ''; });
  msg.textContent = '✅ Términos publicados. Los administradores de cada empresa verán el aviso para aceptarlos.';
  await cargarTerminos();
};

(async function() {
  let resultado = await requireSession(['super_admin']);
  if (!resultado) return;
  montarGuiasSecciones('admin', resultado.profile.id);
  await cargarEmpresas();
  cargarTerminos();
  await cargarInvites();
  await cargarUsuarios();
  await cargarAuditoria();
  await renderConsumoGlobal(supabaseClient, 'consumoIAGlobal');
  await configurarNotificaciones(supabaseClient, resultado.profile.id);
})();
