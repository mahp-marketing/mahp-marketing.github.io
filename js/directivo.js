import { supabaseClient, requireSession, logout, resolveCompanyId } from './supabaseClient.js';
import { showToast, configurarNotificaciones, configurarTabs, sHtml } from './ui.js';
import { renderizarResumen } from './shared/dashboard.js';
import { renderizarGridKpis, cargarSeguidoresParaKpis } from './shared/kpis.js';
import { toggleCampania, editarCampania } from './shared/campanias.js';
import { mostrarFichaActividad } from './shared/fichaActividad.js';
import { cargarEstrategias } from './shared/estrategias.js';
import { renderizarAvanceColaboradores } from './shared/colaboradores.js';
import { renderHistorialTareas } from './shared/historialTareas.js';
import { renderRanking, renderTablaPuntos } from './shared/gamificacion.js';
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
import { renderCalendarioPredictivo } from './shared/calendarioPredictivo.js';
import { renderSocialHub } from './shared/socialHub.js';
import { renderSeguimientoRespuestas } from './shared/respuestas.js';
import { renderAsistenteIA } from './shared/asistenteIA.js';
import { cargarTablaAvances } from './shared/avances.js';
import { montarGuiasSecciones } from './shared/guiaSecciones.js';

window.cerrarSesion = logout;
configurarTabs();
let companyId;
let calendar;

async function cargarActividadesCalendario() {
  let { data, error } = await supabaseClient.from('actividades').select('*').eq('company_id', companyId).order('fecha');
  if (error) { showToast('Error al cargar el calendario: ' + error.message, 'error'); return; }

  calendar.removeAllEvents();
  data.forEach(fila => {
    calendar.addEvent({
      id: String(fila.id),
      title: `${fila.titulo} (${fila.canal})`,
      start: fila.fecha,
      color: fila.color,
      classNames: fila.status === 'en_progreso' ? ['fc-event-en-progreso'] : []
    });
  });
}

async function cargarKpis() {
  let { data, error } = await supabaseClient.from('kpis').select('*').eq('company_id', companyId).is('campaign_id', null).order('created_at');
  if (error) { showToast('Error al cargar KPIs: ' + error.message, 'error'); return; }

  const seguidores = await cargarSeguidoresParaKpis(supabaseClient, companyId);
  document.getElementById('kpiGrid').innerHTML = renderizarGridKpis(data ?? [], seguidores);
}

async function cargarCampaniasYColaboradores() {
  let { data: campanias, error: errCampanias } = await supabaseClient.from('campaigns').select('*').eq('company_id', companyId);
  if (errCampanias) { showToast('Error al cargar campañas: ' + errCampanias.message, 'error'); return; }

  let { data: actividades, error: errActividades } = await supabaseClient
    .from('actividades')
    .select('campaign_id, assigned_to, progress_pct, status')
    .eq('company_id', companyId);
  if (errActividades) { showToast('Error al cargar actividades: ' + errActividades.message, 'error'); return; }

  // Avance promedio por campaña
  document.getElementById('tablaCampanias').innerHTML = campanias.map(c => {
    let delaCampania = actividades.filter(a => a.campaign_id === c.id);
    let promedio = delaCampania.length
      ? Math.round(delaCampania.reduce((s, a) => s + a.progress_pct, 0) / delaCampania.length)
      : 0;
    return `
      <tr style="cursor:pointer;" onclick="toggleCampania(${c.id})">
        <td><i class="fa-solid fa-chevron-right" id="flecha-${c.id}"></i> ${sHtml(c.name)}</td>
        <td>${sHtml(c.status)}</td><td>${promedio}%</td>
        <td style="white-space:nowrap;"><button type="button" class="btn-auto" style="width:auto; margin:0;" onclick="event.stopPropagation(); editarCampania(${c.id})"><i class="fa-solid fa-pen"></i> Editar</button></td>
      </tr>
      <tr id="detalle-${c.id}" style="display:none;">
        <td colspan="4"><div id="contenido-detalle-${c.id}" style="padding:12px 0;"></div></td>
      </tr>`;
  }).join('') || '<tr class="fila-vacia"><td colspan="4">Sin campañas todavía.<span class="empty-ayuda">El administrador de la empresa las crea en su panel, en Campañas.</span></td></tr>';

  // Desempeño por colaborador
  let asignadosUnicos = [...new Set(actividades.map(a => a.assigned_to).filter(Boolean))];

  let nombresPorId = {};
  if (asignadosUnicos.length) {
    let { data: perfiles } = await supabaseClient.from('profiles').select('id, full_name').in('id', asignadosUnicos);
    (perfiles || []).forEach(p => { nombresPorId[p.id] = p.full_name || p.id; });
  }

  document.getElementById('tablaColaboradores').innerHTML = asignadosUnicos.map(id => {
    let tareas = actividades.filter(a => a.assigned_to === id);
    let completadas = tareas.filter(a => a.status === 'completada').length;
    let promedio = tareas.length ? Math.round(tareas.reduce((s, a) => s + a.progress_pct, 0) / tareas.length) : 0;
    return `<tr><td>${nombresPorId[id] || id}</td><td>${tareas.length}</td><td>${completadas}</td><td>${promedio}%</td></tr>`;
  }).join('') || '<tr class="fila-vacia"><td colspan="4">Sin tareas asignadas todavía.</td></tr>';
}

window.toggleCampania = (campaignId) => toggleCampania(supabaseClient, campaignId);
window.editarCampania = (campaignId) => editarCampania(supabaseClient, campaignId, async () => {
  showToast('Campaña actualizada');
  await cargarCampaniasYColaboradores();
});

(async function() {
  let resultado = await requireSession(['director', 'company_admin', 'super_admin']);
  if (!resultado) return;
  companyId = resolveCompanyId(resultado.profile);

  // El director trabaja en el panel del administrador (empresa.html).
  // Esta página solo la abre como "Desempeño" desde ese panel; si llega
  // por un enlace viejo, marcador o sesión abierta, se le lleva al panel.
  if (resultado.profile.role === 'director' && new URLSearchParams(location.search).get('vista') !== 'desempeno') {
    location.replace('empresa.html');
    return;
  }

  // v71: el director y el administrador regresan a su panel (empresa.html).
  if (['director', 'company_admin'].includes(resultado.profile.role)) document.getElementById('enlaceVolverEmpresa').style.display = 'inline';
  if (resultado.profile.role === 'super_admin') {
    document.getElementById('enlaceVolverAdmin').style.display = 'inline';
  }

  if (!companyId) {
    document.getElementById('mensajeSinEmpresa').style.display = 'block';
    return;
  }
  document.getElementById('panelOperativo').style.display = 'block';
  montarGuiasSecciones('directivo', resultado.profile.id);

  let { data: empresa } = await supabaseClient.from('companies').select('name').eq('id', companyId).single();
  if (empresa) document.getElementById('nombreEmpresaTitulo').textContent = empresa.name;

  calendar = new FullCalendar.Calendar(document.getElementById('calendar'), {
    initialView: 'dayGridMonth',
    locale: 'es',
    events: [],
    editable: false,
    // Solo lectura: ficha con especificaciones y procedimiento.
    eventClick: (info) => mostrarFichaActividad(supabaseClient, Number(info.event.id)),
  });
  calendar.render();

  // Social Hub: conversaciones + Realtime, se inicializa la primera
  // vez que se abre la pestaña.
  let hubInicializado = false;
  let cambiarTabBase = window.cambiarTab;
  window.cambiarTab = function(nombre) {
    cambiarTabBase(nombre);
    if (nombre === 'calendario') calendar.updateSize();
    if (nombre === 'social-hub' && !hubInicializado) {
      hubInicializado = true;
      renderSocialHub(supabaseClient, companyId, resultado.profile, 'socialHubContenedor');
      renderSeguimientoRespuestas(supabaseClient, companyId, 'seguimientoRespuestas');
      renderAsistenteIA(supabaseClient, companyId, resultado.profile, 'asistenteIAContenedor');
    }
  };

  await Promise.all([
    renderizarResumen(supabaseClient, companyId, 'resumenGrid'),
    cargarActividadesCalendario(),
    renderCalendarioPredictivo(supabaseClient, companyId, 'calendarioPredictivo', cargarActividadesCalendario),
    cargarKpis(),
    cargarCampaniasYColaboradores(),
    cargarEstrategias(supabaseClient, companyId, 'listaEstrategias'),
    configurarNotificaciones(supabaseClient, resultado.profile.id),
    renderizarAvanceColaboradores(supabaseClient, companyId, 'avanceColaboradores', resultado.profile),
    cargarTablaAvances(supabaseClient, companyId, 'tablaAvances'),
    renderGestionCanales(supabaseClient, companyId, showToast),
    renderFormMetas(supabaseClient, companyId, resultado.profile.id, showToast, ['company_admin', 'super_admin'].includes(resultado.profile.role)),
    cargarTotalesSeguidores(supabaseClient, companyId),
    renderFormSeguidores(supabaseClient, companyId, null, async () => {
      await cargarTotalesSeguidores(supabaseClient, companyId);
      await cargarHistorialSeguidores(supabaseClient, companyId);
    }),
    cargarHistorialSeguidores(supabaseClient, companyId),
    renderPanelMetaInsights(supabaseClient, companyId, 'metaInsightsPanel'),
    renderPanelMetaAds(supabaseClient, companyId, resultado.profile, 'metaAdsPanel'),
    renderContactos(supabaseClient, companyId, 'contactosPanel'),
    renderInspiracion(supabaseClient, companyId, 'inspiracionPanel'),
    renderHistorialTareas(supabaseClient, companyId, 'historialTareas'),
    renderTablaPuntos('tablaPuntos'),
    renderRanking(supabaseClient, companyId, 'rankingColaboradores'),
  ]);
})();
