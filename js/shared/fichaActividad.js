// Ficha de una actividad al abrirla desde el calendario (admin y
// director): datos, responsable y la descripción con el procedimiento
// (lo que escribió quien la creó o el calendario IA) ya desplegada.
//
// mostrarFichaActividad(supabase, id, { acciones }) abre un modal y
// resuelve con la clave de la acción elegida, o null al cerrar.
// acciones: [[clave, etiqueta, estiloExtra?], ...]
import { sHtml as s } from '../ui.js';

const ESTADOS = { pendiente: 'Pendiente', en_progreso: 'En progreso', completada: 'Completada' };

// Texto plano seguro (la descripción se muestra tal cual, con saltos).
const texto = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function mostrarFichaActividad(supabase, activityId, { acciones = [] } = {}) {
  const { data: a, error } = await supabase.from('actividades')
    .select('id, titulo, canal, fecha, status, progress_pct, descripcion, assigned_to, completed_by, campaign_id')
    .eq('id', activityId).maybeSingle();
  if (error || !a) return abrirModal(`<p>No se pudo cargar la actividad${error ? ': ' + s(error.message) : ''}.</p>`, []);

  const ids = [a.assigned_to, a.completed_by].filter(Boolean);
  const [perfiles, campania] = await Promise.all([
    ids.length ? supabase.from('profiles').select('id, full_name').in('id', ids) : Promise.resolve({ data: [] }),
    a.campaign_id ? supabase.from('campaigns').select('name').eq('id', a.campaign_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const nombre = id => (perfiles.data ?? []).find(p => p.id === id)?.full_name || 'Sin nombre';

  const fecha = a.fecha
    ? new Date(a.fecha + 'T12:00').toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    : '—';
  const fila = (etiqueta, valor) => `<div><span style="color:var(--text-muted); font-size:12px;">${etiqueta}</span><div>${valor}</div></div>`;

  const html = `
    <h3 style="margin:0 0 10px;">${s(a.titulo)}</h3>
    <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(140px, 1fr)); gap:8px 14px; font-size:13px; margin-bottom:12px;">
      ${fila('Fecha', s(fecha))}
      ${fila('Canal', s(a.canal || '—'))}
      ${fila('Estado', `${s(ESTADOS[a.status] ?? a.status)} · ${a.progress_pct ?? 0}%`)}
      ${fila('Responsable', a.assigned_to ? s(nombre(a.assigned_to)) : '👥 Todo el equipo')}
      ${a.campaign_id ? fila('Campaña', s(campania.data?.name ?? '—')) : ''}
      ${a.completed_by ? fila('Completada por', s(nombre(a.completed_by))) : ''}
    </div>
    <div style="font-size:12px; font-weight:600; margin-bottom:4px;">📝 Especificaciones y procedimiento</div>
    ${a.descripcion
      ? `<div style="white-space:pre-wrap; font-size:13px; line-height:1.5; padding:10px 12px; border:1px solid var(--border); border-radius:10px; background:var(--surface-1, #f8fafc); max-height:45vh; overflow-y:auto;">${texto(a.descripcion)}</div>`
      : '<p style="color:var(--text-muted); font-size:13px;">Esta actividad no tiene descripción.</p>'}`;

  return abrirModal(html, acciones);
}

function abrirModal(html, acciones) {
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-caja" role="dialog" aria-modal="true" style="max-width:640px; max-height:90vh; overflow-y:auto;">
        ${html}
        <div class="modal-botones" style="flex-wrap:wrap;">
          ${acciones.map(([clave, etiqueta, estilo]) =>
            `<button type="button" data-accion="${s(clave)}" style="flex:1 1 auto; ${estilo ?? ''}">${etiqueta}</button>`).join('')}
          <button type="button" class="modal-btn-cancelar" data-accion="" style="flex:1 1 auto;">Cerrar</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const cerrar = valor => { overlay.remove(); document.removeEventListener('keydown', esc); resolve(valor); };
    const esc = ev => { if (ev.key === 'Escape') cerrar(null); };
    document.addEventListener('keydown', esc);
    overlay.addEventListener('click', ev => {
      if (ev.target === overlay) return cerrar(null);
      const btn = ev.target.closest('button[data-accion]');
      if (btn) cerrar(btn.dataset.accion || null);
    });
  });
}
