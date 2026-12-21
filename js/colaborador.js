    import { supabaseClient, requireSession, logout, resolveUserId } from './supabaseClient.js';
    import { showToast, showPrompt, showConfirm, configurarNotificaciones, configurarTabs, sHtml, claseBadgeEstado, claseNivelAvance } from './ui.js';
    import { cargarEstrategias } from './shared/estrategias.js';
    import { renderFormSeguidores } from './shared/seguidores.js';
    import { renderZonaEvidencias, subirEvidencias } from './shared/evidencias.js';
    import { renderDetalleTarea, solicitarAutorizacion } from './shared/detalleTarea.js';
    import { renderAvanceSeguidoresColaborador } from './shared/metasSeguidores.js';
    import { renderSocialHub } from './shared/socialHub.js';
    import { renderSeguimientoRespuestas } from './shared/respuestas.js';
    import { renderAsistenteIA } from './shared/asistenteIA.js';
    import { renderInspiracion } from './shared/inspiracion.js';
    import { renderCalendarioPredictivo } from './shared/calendarioPredictivo.js';
    import { montarGuiasSecciones } from './shared/guiaSecciones.js';

    window.cerrarSesion = logout;
    configurarTabs();
    let miPerfil;
    let tareasUserId;
    let calendar;

    const COLOR_POR_ESTADO = {
      pendiente: '#95a5a6',
      en_progreso: '#f39c12',
      completada: '#27ae60'
    };

    function tarjetaTarea(t) {
      return `
        <div id="tarea-${t.id}">
          ${!t.assigned_to ? `<div class="badge badge-slate" style="margin-bottom:6px;" title="Actividad sin persona asignada: cualquiera del equipo puede avanzarla y terminarla.">👥 Actividad de equipo</div>` : ''}
          <div id="detalle-tarea-${t.id}">
            <div class="skeleton skeleton-line mid"></div>
            <div class="skeleton skeleton-line short" style="margin-top:8px;"></div>
          </div>

          ${t.status !== 'completada' ? `
          <div class="completar-section">
            <div class="completar-hint">
              <i class="fa-solid fa-circle-info"></i>
              Cuando termines todos los pasos, marca la tarea como completada. Esta acción no se puede deshacer.
            </div>
            <button
              onclick="window.completarTarea(${t.id})"
              class="btn-completar">
              <i class="fa-solid fa-circle-check"></i>
              Marcar como completada
            </button>
          </div>` : `
          <div class="completada-banner">
            <i class="fa-solid fa-circle-check"></i>
            Tarea completada — ya no puedes editarla
          </div>`}

          <div class="seg-tarea-section">
            <div id="avance-seg-${t.id}">
              <div class="skeleton skeleton-line mid"></div>
              <div class="skeleton skeleton-line short" style="margin-top:6px;"></div>
            </div>

            <button
              onclick="window.abrirFormSeguidores(${t.id})"
              class="btn-seg-tarea"
              style="margin-top:10px;">
              <i class="fa-solid fa-plus"></i>
              Reportar nuevo conteo
            </button>
            <div id="seg-form-${t.id}" style="margin-top:10px;"></div>
          </div>
        </div>`;
    }

    window.abrirFormSeguidores = async function(activityId) {
      const contenedor = document.getElementById('seg-form-' + activityId);
      if (!contenedor) return;
      if (contenedor.dataset.abierto === 'true') {
        contenedor.innerHTML = '';
        contenedor.dataset.abierto = 'false';
        return;
      }
      contenedor.dataset.abierto = 'true';
      await renderFormSeguidores(
        supabaseClient,
        miPerfil.company_id,
        activityId,
        async () => {
          contenedor.innerHTML = '';
          contenedor.dataset.abierto = 'false';
        }
      );
    };

    window.completarTarea = async function(activityId) {
      const confirmado = await showConfirm(
        '¿Marcar esta tarea como completada? Se guardará con progreso al 100% y no podrás editarla después.'
      );
      if (!confirmado) return;

      const { data: hecha, error } = await supabaseClient
        .from('actividades')
        .update({
          status: 'completada',
          progress_pct: 100
        })
        .eq('id', activityId)
        .neq('status', 'completada')
        // Seguridad extra (RLS es la regla real): la suya o una de equipo (v38).
        .or(`assigned_to.eq.${miPerfil.id},assigned_to.is.null`)
        .select('id');

      if (error) {
        showToast('Error al completar la tarea: ' + error.message, 'error');
        return;
      }
      // Actividad de equipo que otra persona ya terminó.
      if (!hecha?.length) {
        showToast('Esta actividad ya fue completada por alguien del equipo.');
        await cargarTareas();
        return;
      }

      // Registrar el avance final como 100%
      await supabaseClient.from('activity_updates').insert({
        activity_id: activityId,
        user_id: miPerfil.id,
        progress_pct: 100,
        note: 'Tarea marcada como completada'
      });

      showToast('✅ Tarea completada');

      // Recargar: la tarea desaparecerá de la lista
      await cargarTareas();
    };

    async function cargarTareas() {
      // Las suyas + las de equipo (sin asignar) de su empresa (v38).
      let consulta = supabaseClient.from('actividades').select('*')
        .or(`assigned_to.eq.${tareasUserId},assigned_to.is.null`)
        .neq('status', 'completada').order('fecha');
      if (miPerfil.company_id) consulta = consulta.eq('company_id', miPerfil.company_id);
      let { data, error } = await consulta;
      if (error) { showToast('Error al cargar tus tareas: ' + error.message, 'error'); return; }

      document.getElementById('listaTareas').innerHTML = data.length
        ? data.map(tarjetaTarea).join('')
        : '<div class="empty-state"><i class="fa-solid fa-clipboard-check"></i><p>No tienes tareas asignadas todavía.</p><span class="empty-ayuda">Cuando te asignen una actividad aparecerá aquí, y te llegará una notificación en la campanita.</span></div>';

      window.subirEvidencias = (activityId, files) =>
        subirEvidencias(supabaseClient, activityId, miPerfil.company_id, miPerfil.id, files);

      window.solicitarAutorizacion = (updateId, tareaId) =>
        solicitarAutorizacion(supabaseClient, updateId, tareaId, async () => { await cargarTareas(); });

      for (const t of data) {
        await renderDetalleTarea(supabaseClient, t, miPerfil, `detalle-tarea-${t.id}`);
      }

      for (const t of data) {
        await renderAvanceSeguidoresColaborador(
          supabaseClient,
          miPerfil.company_id,
          t.id,
          `avance-seg-${t.id}`
        );
      }

      calendar.removeAllEvents();
      data.forEach(t => {
        calendar.addEvent({
          id: String(t.id),
          title: t.titulo,
          start: t.fecha,
          color: COLOR_POR_ESTADO[t.status] || '#3498db'
        });
      });
    }

    window.actualizarProgreso = async function(activityId) {
      let progress_pct = parseInt(document.getElementById(`rango-${activityId}`).value, 10);
      let note = document.getElementById(`nota-${activityId}`).value;

      let { error } = await supabaseClient.from('activity_updates').insert({
        activity_id: activityId,
        user_id: miPerfil.id,
        progress_pct,
        note
      });

      if (error) { showToast('Error al guardar avance: ' + error.message, 'error'); return; }

      showToast('Avance guardado');
      await cargarTareas();
    };

    window.toggleObservaciones = async function(activityId) {
      let contenedor = document.getElementById(`observaciones-${activityId}`);
      let abierto = contenedor.style.display !== 'none';

      if (abierto) { contenedor.style.display = 'none'; return; }

      contenedor.style.display = 'block';
      await cargarObservaciones(activityId);
    };

    async function cargarObservaciones(activityId) {
      let contenedor = document.getElementById(`observaciones-${activityId}`);
      contenedor.innerHTML = '<div class="skeleton skeleton-line mid"></div><div class="skeleton skeleton-line short"></div>';

      let { data, error } = await supabaseClient
        .from('activity_updates')
        .select('*')
        .eq('activity_id', activityId)
        .order('created_at', { ascending: false });

      if (error) { showToast('Error al cargar observaciones: ' + error.message, 'error'); return; }

      contenedor.innerHTML = (data && data.length)
        ? data.map(o => `
            <div style="border-top:1px solid var(--border); padding:8px 0; font-size:0.85em;">
              <strong>${o.progress_pct}%</strong> — ${o.note ? sHtml(o.note) : '<em>(sin nota)</em>'}
              <span style="color:var(--slate-300);"> · ${new Date(o.created_at).toLocaleDateString()}${o.updated_at ? ' (editado)' : ''}</span>
              <button onclick="window.editarObservacion(${o.id}, ${activityId})" class="btn-auto" style="background:none; color:var(--indigo); padding:0 4px;">
                <i class="fa-solid fa-pen"></i>
              </button>
            </div>`).join('')
        : '<div class="empty-state" style="padding:16px;"><p>Sin observaciones todavía.</p></div>';
    }

    window.editarObservacion = async function(updateId, activityId) {
      let { data: actual } = await supabaseClient.from('activity_updates').select('note').eq('id', updateId).single();
      let nuevoTexto = await showPrompt('Editar observación:', actual?.note || '');
      if (nuevoTexto === null) return;

      let { error } = await supabaseClient.from('activity_updates').update({ note: nuevoTexto }).eq('id', updateId);
      if (error) { showToast('Error al editar: ' + error.message, 'error'); return; }

      showToast('Observación actualizada');
      await cargarObservaciones(activityId);
    };

    (async function() {
      let resultado = await requireSession(['collaborator', 'super_admin']);
      if (!resultado) return;
      miPerfil = resultado.profile;
      tareasUserId = resolveUserId(miPerfil);
      montarGuiasSecciones('colaborador', miPerfil.id);

      if (miPerfil.role === 'super_admin') {
        document.getElementById('enlaceVolverAdmin').style.display = 'inline';
      }

      if (!tareasUserId) {
        document.getElementById('mensajeSinUsuario').style.display = 'block';
        return;
      }
      document.getElementById('seccionCalendario').style.display = 'block';

      calendar = new FullCalendar.Calendar(document.getElementById('calendar'), {
        initialView: 'dayGridMonth',
        locale: 'es',
        events: [],
        editable: true,
        eventClick: function(info) {
          window.cambiarTab('tareas');
          document.getElementById(`tarea-${info.event.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        },
        eventDrop: async function(info) {
          let { error } = await supabaseClient.from('actividades').update({ fecha: info.event.startStr }).eq('id', info.event.id);
          if (error) {
            showToast('Error al mover la tarea: ' + error.message, 'error');
            info.revert();
            return;
          }
          showToast('Tarea movida al ' + info.event.startStr);
          await cargarTareas();
        }
      });
      calendar.render();
      // Calendario predictivo (PO 2026-12-20): el colaborador agrega publicaciones; quedan a su nombre.
      if (miPerfil.company_id) renderCalendarioPredictivo(supabaseClient, miPerfil.company_id, 'calendarioPredictivo', cargarTareas);

      // Social Hub: carga conversaciones + Realtime, así que se
      // inicializa solo la primera vez que se abre la pestaña.
      let hubInicializado = false;
      let cambiarTabBase = window.cambiarTab;
      window.cambiarTab = function(nombre) {
        cambiarTabBase(nombre);
        if (nombre === 'calendario') calendar.updateSize();
        if (nombre === 'social-hub' && !hubInicializado) {
          hubInicializado = true;
          renderSocialHub(supabaseClient, miPerfil.company_id, miPerfil, 'socialHubContenedor');
          renderSeguimientoRespuestas(supabaseClient, miPerfil.company_id, 'seguimientoRespuestas');
          renderAsistenteIA(supabaseClient, miPerfil.company_id, miPerfil, 'asistenteIAContenedor');
        }
        // Contenido IA (PO 2026-12-10): se carga al abrir la pestaña (import diferido).
        if (nombre === 'contenido') {
          import('./shared/contenidoIA/index.js')
            .then(m => {
              m.renderContenidoIA(supabaseClient, miPerfil.company_id, miPerfil, 'contenidoIA');
              import('./shared/contenidoIA/comun.js').then(c => { c.ctx.recargarCalendario = cargarTareas; });
            })
            .catch(e => { console.error('[contenidoIA]', e); showToast('No se pudo abrir Contenido IA', 'error'); });
        }
      };

      await Promise.all([
        cargarTareas(),
        cargarEstrategias(supabaseClient, miPerfil.company_id, 'listaEstrategias'),
        configurarNotificaciones(supabaseClient, miPerfil.id),
        renderInspiracion(supabaseClient, miPerfil.company_id, 'inspiracionPanel')
      ]);
    })();
