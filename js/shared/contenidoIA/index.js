// Pestaña "Contenido IA" (v65) — Centro de Operaciones de Contenido.
// Diseño: docs/MODULO-CONTENIDO-IA.md. Monta la navegación interna
// (Biblioteca, Oportunidades, Acciones, Agente, Campañas, Marca), el menú de comandos
// (Ctrl+K) y carga cada vista al abrirla (import dinámico).
import { ctx, est, fijar, esc, cargarCampanias, cargarCarpetas, catalogo, TIPOS } from './comun.js';

const VISTAS = {
  biblioteca: { nombre: 'Biblioteca', icono: 'fa-photo-film', modulo: () => import('./biblioteca.js') },
  oportunidades: { nombre: 'Oportunidades', icono: 'fa-fire', modulo: () => import('./oportunidades.js') },
  medios:     { nombre: 'Imágenes y videos', icono: 'fa-images', modulo: () => import('./medios.js') },
  acciones:   { nombre: 'Acciones',   icono: 'fa-wand-magic-sparkles', modulo: () => import('./acciones.js') },
  agente:     { nombre: 'Agente',     icono: 'fa-robot', modulo: () => import('./agente.js') },
  campanias:  { nombre: 'Campañas',   icono: 'fa-bullhorn', modulo: () => import('./campanias.js') },
  marca:      { nombre: 'Marca',      icono: 'fa-palette', modulo: () => import('./marca.js') },
};

let raiz = null, montado = false;

export async function renderContenidoIA(supabase, companyId, perfil, idCont) {
  raiz = document.getElementById(idCont);
  if (!raiz) return;
  Object.assign(ctx, { sb: supabase, companyId: Number(companyId), perfil, rol: perfil?.role ?? null });
  if (!montado) {
    montado = true;
    raiz.innerHTML = `
      <div class="cx">
        <div class="cx-top">
          <div class="cx-titulo"><h2>Contenido IA</h2><span class="cx-mute">Tu centro de contenido con Claude</span></div>
          <button type="button" class="cx-cmd-btn" data-cx="cmd" title="Buscar o crear (Ctrl+K)"><i class="fa-solid fa-magnifying-glass"></i> Buscar o crear <kbd>Ctrl K</kbd></button>
        </div>
        <nav class="cx-nav" role="tablist">
          ${Object.entries(VISTAS).map(([k, v]) => `<button type="button" role="tab" data-vista="${k}"><i class="fa-solid ${v.icono}"></i> ${v.nombre}</button>`).join('')}
        </nav>
        <div class="cx-cuerpo" id="cx-cuerpo"></div>
      </div>`;
    raiz.addEventListener('click', e => {
      const v = e.target.closest('[data-vista]');
      if (v) irA(v.dataset.vista);
      if (e.target.closest('[data-cx="cmd"]')) abrirComandos();
    });
    document.addEventListener('keydown', e => {
      if (!raiz.closest('.tab-panel')?.classList.contains('activo')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); abrirComandos(); }
    });
    ctx.irA = irA;
    await Promise.all([cargarCampanias(), cargarCarpetas()]);
    irA(est().vista);
  } else {
    // Volver a la pestaña: refresca campañas (pudieron crearse en Campañas) y la vista actual.
    await cargarCampanias();
    irA(est().vista);
  }
}

async function irA(vista, params = {}) {
  if (!VISTAS[vista]) vista = 'biblioteca';
  fijar({ vista, ...params });
  raiz.querySelectorAll('.cx-nav [data-vista]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.vista === vista)));
  const cuerpo = raiz.querySelector('#cx-cuerpo');
  cuerpo.innerHTML = '<div class="skeleton skeleton-line mid"></div><div class="skeleton skeleton-line"></div>';
  try {
    const m = await VISTAS[vista].modulo();
    if (est().vista !== vista) return;   // cambió mientras cargaba
    // Cada vista recibe un elemento nuevo: sus escuchas se van con él al cambiar de vista.
    const el = document.createElement('div');
    el.className = `cx-vista cx-vista-${vista}`;
    cuerpo.replaceChildren(el);
    await m.render(el, params);
  } catch (e) {
    console.error('[contenidoIA]', vista, e);
    cuerpo.innerHTML = `<p class="mi-aviso">No se pudo abrir ${esc(VISTAS[vista].nombre)}. Recarga la página.</p>`;
  }
}

// ── Menú de comandos (Ctrl+K) ──────────────────────────────────────
async function abrirComandos() {
  if (document.querySelector('.cx-cmd-ov')) return;
  const ov = document.createElement('div');
  ov.className = 'cx-cmd-ov';
  ov.innerHTML = `<div class="cx-cmd" role="dialog" aria-label="Buscar o crear">
    <input type="text" class="cx-cmd-in" placeholder="Busca archivos o escribe una acción: video, copy, email…" autocomplete="off">
    <div class="cx-cmd-lista"></div></div>`;
  document.body.appendChild(ov);
  const input = ov.querySelector('input'), lista = ov.querySelector('.cx-cmd-lista');
  let items = [], activo = 0, temporizador = null;
  const cerrar = () => ov.remove();
  let acciones = [];
  try { acciones = (await catalogo()).acciones; } catch { /* sin catálogo: solo vistas y archivos */ }
  const base = [
    ...Object.entries(VISTAS).map(([k, v]) => ({ t: `Ir a ${v.nombre}`, ic: '↪', run: () => irA(k) })),
    ...acciones.map(a => ({ t: a.nombre, sub: a.descripcion, ic: a.icono, run: () => irA('acciones', { accion: a.id }) })),
    { t: 'Nueva conversación con el agente', ic: '🤖', run: () => irA('agente', { hilo: null }) },
  ];
  const pintar = () => {
    lista.innerHTML = items.length
      ? items.map((x, i) => `<button type="button" class="cx-cmd-it ${i === activo ? 'on' : ''}" data-i="${i}"><span>${esc(x.ic)}</span><span><b>${esc(x.t)}</b>${x.sub ? `<small>${esc(x.sub)}</small>` : ''}</span></button>`).join('')
      : '<p class="cx-mute" style="padding:12px;">Sin resultados</p>';
  };
  const filtrar = async () => {
    const q = input.value.trim().toLowerCase();
    const norm = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    items = base.filter(x => !q || norm(x.t + ' ' + (x.sub ?? '')).includes(norm(q))).slice(0, 8);
    activo = 0;
    pintar();
    if (q.length >= 2) {
      const { data } = await ctx.sb.from('content_assets').select('id, kind, title').eq('company_id', ctx.companyId)
        .is('deleted_at', null).ilike('title', `%${q.replace(/[%_,()]/g, ' ')}%`).limit(6);
      if (input.value.trim().toLowerCase() !== q) return;
      items = [...items, ...(data ?? []).map(a => ({ t: a.title, sub: TIPOS[a.kind]?.nombre, ic: TIPOS[a.kind]?.icono ?? '📁', run: () => irA('biblioteca', { seleccion: a.id, carpeta: null }) }))];
      pintar();
    }
  };
  input.addEventListener('input', () => { clearTimeout(temporizador); temporizador = setTimeout(filtrar, 150); });
  input.addEventListener('keydown', e => {
    if (e.key === 'Escape') cerrar();
    if (e.key === 'ArrowDown') { activo = Math.min(items.length - 1, activo + 1); pintar(); e.preventDefault(); }
    if (e.key === 'ArrowUp') { activo = Math.max(0, activo - 1); pintar(); e.preventDefault(); }
    if (e.key === 'Enter' && items[activo]) { cerrar(); items[activo].run(); }
  });
  ov.addEventListener('click', e => {
    const b = e.target.closest('.cx-cmd-it');
    if (b) { cerrar(); items[Number(b.dataset.i)].run(); }
    else if (e.target === ov) cerrar();
  });
  filtrar();
  input.focus();
}
