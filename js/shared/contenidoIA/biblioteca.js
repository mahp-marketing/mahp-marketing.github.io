// Contenido IA — Biblioteca (v65): subida drag & drop, carpetas, tags,
// búsqueda, filtros, grid/lista, versiones, papelera y análisis con IA.
// Archivos en el bucket privado "contenido-ia" (<company_id>/<uuid>.<ext>);
// filas en content_assets / content_asset_versions con RLS.
import {
  ctx, est, fijar, esc, mdSeguro, fmtBytes, fecha, fechaHora, TIPOS, tipoDeArchivo, puedeAdministrar, puedeEditar, toast,
  nombreCampana, opcionesCampana, urlsFirmadas, invocar, cargarCarpetas, conCache, invalidar, BUCKET, MAX_BYTES, salidaATexto, copiar,
} from './comun.js';
import { showConfirm, showPrompt } from '../../ui.js';

let cont = null, activos = [], papelera = [], subiendo = [];
const COLUMNAS = 'id, folder_id, campaign_id, kind, origin, title, description, tags, storage_path, mime_type, size_bytes, body, current_version, ai_summary, ai_summary_at, generation_id, created_by, created_at, updated_at, deleted_at';

export async function render(el, params = {}) {
  cont = el;
  if (!cont.dataset.cxBib) {
    cont.dataset.cxBib = '1';
    cont.addEventListener('click', clic);
    cont.addEventListener('change', cambio);
    cont.addEventListener('input', e => {
      if (e.target.id === 'cx-buscar') { est().filtros.texto = e.target.value; pintarItems(); }
    });
    cont.addEventListener('dragover', e => {
      if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); cont.querySelector('.cx-drop')?.classList.add('on'); }
      const f = e.target.closest('[data-carpeta-drop]');
      if (f && e.dataTransfer?.types?.includes('text/cx-asset')) { e.preventDefault(); f.classList.add('on'); }
    });
    cont.addEventListener('dragleave', e => {
      if (e.target.closest?.('.cx-drop')) cont.querySelector('.cx-drop')?.classList.remove('on');
      e.target.closest?.('[data-carpeta-drop]')?.classList.remove('on');
    });
    cont.addEventListener('drop', soltar);
    // Las tarjetas y filas se abren también con teclado.
    cont.addEventListener('keydown', e => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-asset]')) { e.preventDefault(); e.target.click(); }
    });
    cont.addEventListener('dragstart', e => {
      const it = e.target.closest('[data-asset]');
      if (it) e.dataTransfer.setData('text/cx-asset', it.dataset.asset);
    });
  }
  if (params.seleccion) fijar({ seleccion: params.seleccion });
  await cargar();
}

async function cargar(forzar = false) {
  if (forzar) invalidar('activos');
  const [lista, basura] = await Promise.all([
    conCache('activos:vivos', async () => {
      const { data, error } = await ctx.sb.from('content_assets').select(COLUMNAS).eq('company_id', ctx.companyId)
        .is('deleted_at', null).order('updated_at', { ascending: false }).limit(1000);
      if (error) throw new Error(error.message);
      return data ?? [];
    }),
    conCache('activos:papelera', async () => {
      const { data } = await ctx.sb.from('content_assets').select(COLUMNAS).eq('company_id', ctx.companyId)
        .not('deleted_at', 'is', null).order('deleted_at', { ascending: false }).limit(300);
      return data ?? [];
    }),
  ]).catch(e => { toast(`No se pudo cargar la biblioteca: ${e.message}`, 'error'); return [[], []]; });
  activos = lista; papelera = basura;
  await urlsFirmadas([...activos, ...papelera].filter(a => a.kind === 'imagen' && a.storage_path).map(a => a.storage_path));
  pintar();
}

// ── Pintado ────────────────────────────────────────────────────────
function pintar() {
  const e = est();
  cont.innerHTML = `
    <div class="cx-bib">
      <aside class="cx-carpetas">
        ${arbolCarpetas()}
        <div class="cx-uso" id="cx-uso"></div>
      </aside>
      <section class="cx-main">
        <div class="cx-toolbar">
          <div class="cx-buscar"><i class="fa-solid fa-magnifying-glass"></i><input type="text" id="cx-buscar" placeholder="Buscar por nombre, descripción o tag" value="${esc(e.filtros.texto)}"></div>
          <select data-filtro="kind" aria-label="Tipo"><option value="">Todos los tipos</option>${Object.entries(TIPOS).map(([k, v]) => `<option value="${k}" ${e.filtros.kind === k ? 'selected' : ''}>${v.icono} ${v.nombre}</option>`).join('')}</select>
          <select data-filtro="tag" aria-label="Tag"><option value="">Todos los tags</option>${tagsDisponibles().map(t => `<option ${e.filtros.tag === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>
          <select data-filtro="campaign_id" aria-label="Campaña">${opcionesCampana(e.filtros.campaign_id, 'Todas las campañas')}</select>
          <select data-filtro="origin" aria-label="Origen"><option value="">Subidos y generados</option><option value="subido" ${e.filtros.origin === 'subido' ? 'selected' : ''}>Subidos</option><option value="generado" ${e.filtros.origin === 'generado' ? 'selected' : ''}>Generados con IA</option></select>
          <select data-filtro="dias" aria-label="Fecha"><option value="">Cualquier fecha</option>${[7, 30, 90].map(n => `<option value="${n}" ${e.filtros.dias === String(n) ? 'selected' : ''}>Últimos ${n} días</option>`).join('')}</select>
          <select data-filtro="orden" aria-label="Orden"><option value="recientes">Más recientes</option><option value="nombre" ${e.orden === 'nombre' ? 'selected' : ''}>Nombre</option><option value="tamano" ${e.orden === 'tamano' ? 'selected' : ''}>Tamaño</option></select>
          <div class="cx-vista-modo" role="group" aria-label="Vista">
            <button type="button" data-modo="grid" aria-pressed="${e.modo === 'grid'}" title="Cuadrícula"><i class="fa-solid fa-table-cells-large"></i></button>
            <button type="button" data-modo="lista" aria-pressed="${e.modo === 'lista'}" title="Lista"><i class="fa-solid fa-list"></i></button>
          </div>
        </div>
        ${e.carpeta === 'papelera' ? '<p class="cx-mute cx-aviso-pap">Los archivos en la papelera no se usan en el contenido. Restáuralos o elimínalos para liberar espacio.</p>' : `
        <label class="cx-drop">
          <input type="file" multiple id="cx-archivos" hidden>
          <i class="fa-solid fa-cloud-arrow-up"></i>
          <span><b>Suelta archivos aquí</b> o haz clic para elegir</span>
          <small>Imágenes, videos, audios, PDF y plantillas · hasta 50 MB por archivo</small>
        </label>`}
        <div id="cx-subidas"></div>
        <div id="cx-items"></div>
      </section>
      <aside class="cx-panel" id="cx-panel" hidden></aside>
    </div>`;
  pintarSubidas();
  pintarItems();
  pintarUso();
  if (e.seleccion) abrirPanel(e.seleccion);
}

function arbolCarpetas() {
  const e = est();
  const hijos = p => ctx.carpetas.filter(c => (c.parent_id ?? null) === p);
  const cuenta = id => activos.filter(a => a.folder_id === id).length;
  const rama = (p, nivel) => hijos(p).map(c => `
    <div class="cx-carpeta ${e.carpeta === c.id ? 'on' : ''}" style="padding-left:${8 + nivel * 14}px" data-carpeta="${c.id}" data-carpeta-drop="${c.id}">
      <i class="fa-solid fa-folder"></i><span>${esc(c.name)}</span><small>${cuenta(c.id) || ''}</small>
      <button type="button" class="cx-ico" data-carpeta-menu="${c.id}" title="Opciones"><i class="fa-solid fa-ellipsis"></i></button>
    </div>${rama(c.id, nivel + 1)}`).join('');
  return `
    <div class="cx-carpeta ${e.carpeta === null ? 'on' : ''}" data-carpeta="" data-carpeta-drop=""><i class="fa-solid fa-layer-group"></i><span>Todo</span><small>${activos.length}</small></div>
    <div class="cx-carpeta ${e.carpeta === 'sin' ? 'on' : ''}" data-carpeta="sin"><i class="fa-regular fa-folder-open"></i><span>Sin carpeta</span><small>${activos.filter(a => !a.folder_id).length || ''}</small></div>
    ${rama(null, 0)}
    <button type="button" class="cx-nueva-carpeta" data-accion="nueva-carpeta"><i class="fa-solid fa-plus"></i> Carpeta</button>
    <div class="cx-carpeta ${e.carpeta === 'papelera' ? 'on' : ''}" data-carpeta="papelera"><i class="fa-solid fa-trash-can"></i><span>Papelera</span><small>${papelera.length || ''}</small></div>`;
}

function tagsDisponibles() {
  return [...new Set(activos.flatMap(a => a.tags ?? []))].sort((a, b) => a.localeCompare(b, 'es'));
}

const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

function filtrados() {
  const e = est(), f = e.filtros;
  let base = e.carpeta === 'papelera' ? papelera : activos;
  if (typeof e.carpeta === 'number') {
    // Una carpeta incluye sus subcarpetas.
    const ids = new Set([e.carpeta]);
    let crecio = true;
    while (crecio) { crecio = false; for (const c of ctx.carpetas) if (c.parent_id && ids.has(c.parent_id) && !ids.has(c.id)) { ids.add(c.id); crecio = true; } }
    base = base.filter(a => ids.has(a.folder_id));
  }
  if (e.carpeta === 'sin') base = base.filter(a => !a.folder_id);
  if (f.kind) base = base.filter(a => a.kind === f.kind);
  if (f.tag) base = base.filter(a => (a.tags ?? []).includes(f.tag));
  if (f.campaign_id) base = base.filter(a => a.campaign_id === Number(f.campaign_id));
  if (f.origin) base = base.filter(a => a.origin === f.origin);
  if (f.dias) base = base.filter(a => Date.now() - Date.parse(a.updated_at) <= Number(f.dias) * 86_400_000);
  const q = norm(f.texto).trim();
  if (q) {
    const ts = q.split(/\s+/);
    base = base.filter(a => { const t = norm(`${a.title} ${a.description ?? ''} ${(a.tags ?? []).join(' ')} ${a.ai_summary?.descripcion ?? ''}`); return ts.every(x => t.includes(x)); });
  }
  const orden = e.orden;
  return [...base].sort((a, b) => orden === 'nombre' ? a.title.localeCompare(b.title, 'es')
    : orden === 'tamano' ? (b.size_bytes ?? 0) - (a.size_bytes ?? 0)
    : Date.parse(b.updated_at) - Date.parse(a.updated_at));
}

function miniatura(a) {
  const url = a.kind === 'imagen' && a.storage_path ? urlFirmada(a.storage_path) : null;
  if (url) return `<img src="${esc(url)}" alt="" loading="lazy">`;
  return `<span class="cx-mini-ic">${TIPOS[a.kind]?.icono ?? '📁'}</span>`;
}
let firmas = {};
const urlFirmada = ruta => firmas[ruta] ?? null;

async function pintarItems() {
  const box = cont.querySelector('#cx-items');
  if (!box) return;
  const lista = filtrados();
  firmas = await urlsFirmadas(lista.filter(a => a.kind === 'imagen' && a.storage_path).map(a => a.storage_path));
  const e = est();
  if (!lista.length) {
    const filtrando = Object.values(e.filtros).some(Boolean);
    box.innerHTML = activos.length || e.carpeta === 'papelera'
      ? `<div class="cx-vacio"><p>${filtrando ? 'Nada coincide con los filtros.' : e.carpeta === 'papelera' ? 'La papelera está vacía.' : 'Esta carpeta está vacía.'}</p>
          ${filtrando ? '<button type="button" class="btn-sm cx-sec" data-accion="limpiar-filtros">Quitar filtros</button>' : ''}</div>`
      : `<div class="cx-vacio cx-inicio"><p><b>Empieza tu biblioteca</b></p><p class="cx-mute">Guarda aquí tus fotos, videos y documentos. Después úsalos para crear publicaciones y campañas.</p>
          <div class="cx-inicio-op">
            <button type="button" data-accion="subir"><i class="fa-solid fa-cloud-arrow-up" aria-hidden="true"></i><b>Subir fotos</b><small>También videos, PDF y plantillas</small></button>
            <button type="button" data-accion="crear-publicacion"><i class="fa-solid fa-pen-nib" aria-hidden="true"></i><b>Crear publicación</b><small>Texto, idea visual y hashtags con IA</small></button>
            <button type="button" data-accion="preparar-campana"><i class="fa-solid fa-bullhorn" aria-hidden="true"></i><b>Preparar campaña</b><small>Estrategia, piezas y calendario con IA</small></button>
          </div></div>`;
    return;
  }
  const tagsHtml = a => (a.tags ?? []).slice(0, 3).map(t => `<span class="cx-tag">${esc(t)}</span>`).join('');
  const camp = a => (a.campaign_id && nombreCampana(a.campaign_id) ? `<span class="badge badge-blue">${esc(nombreCampana(a.campaign_id))}</span>` : '');
  // content_assets no guarda un estado de publicación: se muestra lo que sí se sabe.
  const estado = a => `<span class="badge ${a.origin === 'generado' ? 'badge-indigo' : 'badge-slate'}">${a.origin === 'generado' ? 'Generado con IA' : 'Subido'}</span>${a.ai_summary ? '<span class="badge badge-green">Analizado</span>' : ''}`;
  box.innerHTML = e.modo === 'grid'
    ? `<div class="cx-grid">${lista.map(a => `
        <div class="cx-card ${e.seleccion === a.id ? 'on' : ''}" data-asset="${a.id}" draggable="true" tabindex="0" role="button" aria-label="Abrir ${esc(a.title)}">
          <div class="cx-mini">${miniatura(a)}<span class="cx-tipo">${TIPOS[a.kind]?.icono ?? '📁'} ${TIPOS[a.kind]?.nombre ?? esc(a.kind)}</span>${a.current_version > 1 ? `<span class="cx-ver">v${a.current_version}</span>` : ''}</div>
          <div class="cx-card-t" title="${esc(a.title)}">${esc(a.title)}</div>
          <div class="cx-card-m">${estado(a)}${tagsHtml(a)}</div>
          <div class="cx-card-c"><i class="fa-solid fa-bullhorn" aria-hidden="true"></i> ${a.campaign_id && nombreCampana(a.campaign_id) ? esc(nombreCampana(a.campaign_id)) : 'Sin campaña'}</div>
        </div>`).join('')}</div>`
    : `<table class="cx-tabla"><thead><tr><th></th><th>Nombre</th><th>Tipo</th><th>Estado</th><th>Tags</th><th>Campaña</th><th>Tamaño</th><th>Actualizado</th></tr></thead><tbody>
        ${lista.map(a => `<tr data-asset="${a.id}" draggable="true" tabindex="0" class="${e.seleccion === a.id ? 'on' : ''}">
          <td class="cx-tabla-mini">${miniatura(a)}</td><td><b>${esc(a.title)}</b>${a.current_version > 1 ? ` <span class="cx-mute">v${a.current_version}</span>` : ''}</td>
          <td>${TIPOS[a.kind]?.nombre ?? a.kind}</td><td>${estado(a)}</td><td>${tagsHtml(a)}</td><td>${camp(a)}</td>
          <td>${a.kind === 'texto' ? '—' : fmtBytes(a.size_bytes)}</td><td>${fecha(a.updated_at)}</td></tr>`).join('')}
      </tbody></table>`;
}

async function pintarUso() {
  const box = cont.querySelector('#cx-uso');
  if (!box) return;
  const { data } = await ctx.sb.rpc('content_storage_usage');
  const usado = Number(data ?? 0), limite = 1024 ** 3;   // referencia: 1 GB del plan gratuito
  const pct = Math.min(100, Math.round(usado / limite * 100));
  box.innerHTML = `<div class="cx-uso-t">Almacenamiento <b>${fmtBytes(usado)}</b></div>
    <div class="cx-barra"><span style="width:${pct}%;${pct > 80 ? 'background:var(--red)' : ''}"></span></div>
    <small class="cx-mute">${pct > 80 ? 'Te acercas al límite: vacía la papelera o borra versiones viejas.' : 'Referencia: 1 GB del plan gratuito de Supabase.'}</small>`;
}

function pintarSubidas() {
  const box = cont.querySelector('#cx-subidas');
  if (!box) return;
  box.innerHTML = subiendo.length ? `<div class="cx-subidas">${subiendo.map(s => `
    <div class="cx-subida ${s.estado}"><span>${s.estado === 'ok' ? '✅' : s.estado === 'error' ? '⚠️' : '<span class="cx-spin"></span>'}</span>
    <span class="cx-subida-n">${esc(s.nombre)}</span><small>${s.estado === 'error' ? esc(s.error) : fmtBytes(s.tam)}</small></div>`).join('')}</div>` : '';
}

// ── Subida ─────────────────────────────────────────────────────────
function soltar(e) {
  const carpetaDrop = e.target.closest('[data-carpeta-drop]');
  const assetId = e.dataTransfer?.getData('text/cx-asset');
  if (carpetaDrop && assetId) {
    e.preventDefault();
    carpetaDrop.classList.remove('on');
    moverACarpeta(Number(assetId), carpetaDrop.dataset.carpetaDrop ? Number(carpetaDrop.dataset.carpetaDrop) : null);
    return;
  }
  if (e.dataTransfer?.files?.length) {
    e.preventDefault();
    cont.querySelector('.cx-drop')?.classList.remove('on');
    if (est().carpeta === 'papelera') { toast('Sal de la papelera para subir archivos', 'error'); return; }
    subir([...e.dataTransfer.files]);
  }
}

const extDe = (f) => (f.name.match(/\.([a-z0-9]{1,8})$/i)?.[1] ?? 'bin').toLowerCase();

async function subir(files) {
  const carpeta = typeof est().carpeta === 'number' ? est().carpeta : null;
  const campana = est().filtros.campaign_id ? Number(est().filtros.campaign_id) : null;
  const nuevos = files.map(f => ({ f, nombre: f.name, tam: f.size, estado: 'subiendo', error: '' }));
  subiendo = [...nuevos, ...subiendo.filter(s => s.estado === 'subiendo')];
  pintarSubidas();
  // De 3 en 3 para no saturar la conexión del celular.
  for (let i = 0; i < nuevos.length; i += 3) {
    await Promise.all(nuevos.slice(i, i + 3).map(s => subirUno(s, carpeta, campana)));
    pintarSubidas();
  }
  await cargar(true);
  const ok = nuevos.filter(s => s.estado === 'ok').length;
  if (ok) toast(ok === 1 ? 'Archivo subido' : `${ok} archivos subidos`);
  setTimeout(() => { subiendo = subiendo.filter(s => s.estado === 'subiendo'); pintarSubidas(); }, 6000);
}

async function subirUno(s, carpeta, campana) {
  const kind = tipoDeArchivo(s.f);
  if (!kind) { Object.assign(s, { estado: 'error', error: 'Tipo de archivo no permitido' }); return; }
  if (s.f.size > MAX_BYTES) { Object.assign(s, { estado: 'error', error: 'Pesa más de 50 MB' }); return; }
  const ruta = `${ctx.companyId}/${crypto.randomUUID()}.${extDe(s.f)}`;
  const { error: errUp } = await ctx.sb.storage.from(BUCKET).upload(ruta, s.f, { contentType: s.f.type || undefined });
  if (errUp) { Object.assign(s, { estado: 'error', error: errUp.message }); return; }
  const titulo = s.f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 200) || 'Archivo';
  const { data, error } = await ctx.sb.from('content_assets').insert({
    company_id: ctx.companyId, folder_id: carpeta, campaign_id: campana, kind, origin: 'subido', title: titulo,
    storage_path: ruta, mime_type: s.f.type || null, size_bytes: s.f.size, created_by: ctx.perfil.id,
  }).select('id').single();
  if (error) {
    await ctx.sb.storage.from(BUCKET).remove([ruta]);
    Object.assign(s, { estado: 'error', error: error.message });
    return;
  }
  await ctx.sb.from('content_asset_versions').insert({
    asset_id: data.id, company_id: ctx.companyId, version: 1, storage_path: ruta, mime_type: s.f.type || null,
    size_bytes: s.f.size, note: 'Versión original', created_by: ctx.perfil.id,
  });
  s.estado = 'ok';
}

// ── Eventos ────────────────────────────────────────────────────────
async function clic(e) {
  const t = e.target;
  const carpetaMenu = t.closest('[data-carpeta-menu]');
  if (carpetaMenu) { e.stopPropagation(); return menuCarpeta(Number(carpetaMenu.dataset.carpetaMenu)); }
  const carpeta = t.closest('[data-carpeta]');
  if (carpeta) {
    const v = carpeta.dataset.carpeta;
    fijar({ carpeta: v === '' ? null : v === 'papelera' || v === 'sin' ? v : Number(v), seleccion: null });
    return pintar();
  }
  const modo = t.closest('[data-modo]');
  if (modo) { fijar({ modo: modo.dataset.modo }); cont.querySelectorAll('[data-modo]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.modo === est().modo))); return pintarItems(); }
  const item = t.closest('[data-asset]');
  if (item && !t.closest('#cx-panel')) { fijar({ seleccion: Number(item.dataset.asset) }); cont.querySelectorAll('[data-asset]').forEach(x => x.classList.toggle('on', Number(x.dataset.asset) === est().seleccion)); return abrirPanel(est().seleccion); }
  const acc = t.closest('[data-accion]')?.dataset.accion;
  if (!acc) return;
  const a = activoSel();
  if (acc === 'nueva-carpeta') return nuevaCarpeta(typeof est().carpeta === 'number' ? est().carpeta : null);
  if (acc === 'subir') return cont.querySelector('#cx-archivos')?.click();
  if (acc === 'crear-publicacion') return ctx.irA('acciones', { accion: 'crear_post' });
  if (acc === 'preparar-campana') return ctx.irA('acciones', { accion: 'crear_campana' });
  if (acc === 'limpiar-filtros') { for (const k of Object.keys(est().filtros)) est().filtros[k] = ''; return pintar(); }
  if (acc === 'cerrar-panel') { fijar({ seleccion: null }); cont.querySelector('#cx-panel').hidden = true; cont.querySelectorAll('[data-asset].on').forEach(x => x.classList.remove('on')); return; }
  if (!a) return;
  if (acc === 'guardar') return guardarDetalle(a);
  if (acc === 'analizar') return analizar(a, t.closest('button'));
  if (acc === 'nueva-version') return cont.querySelector('#cx-version-file')?.click();
  if (acc === 'restaurar-version') return restaurarVersion(a, Number(t.closest('[data-version]').dataset.version));
  if (acc === 'usar') return ctx.irA('acciones', { material: [a.id], previos: null, generacion: null, accion: a.kind === 'imagen' ? 'mejorar_imagen' : (a.kind === 'video' ? 'crear_video' : 'constructor') });
  if (acc === 'agente') return ctx.irA('agente', { hilo: null, adjuntos: [a.id] });
  if (acc === 'copiar-texto') return copiar(salidaATexto(a.body));
  if (acc === 'papelera') return aPapelera(a);
  if (acc === 'restaurar') return restaurar(a);
  if (acc === 'eliminar') return eliminar(a);
  if (acc === 'aplicar-tags') return aplicarTagsIA(a);
}

function cambio(e) {
  const t = e.target;
  if (t.id === 'cx-archivos' && t.files?.length) { subir([...t.files]); t.value = ''; return; }
  if (t.id === 'cx-version-file' && t.files?.[0]) { nuevaVersion(activoSel(), t.files[0]); t.value = ''; return; }
  const f = t.dataset.filtro;
  if (f === 'orden') { fijar({ orden: t.value }); return pintarItems(); }
  if (f) { est().filtros[f] = t.value; return pintarItems(); }
}

const activoSel = () => [...activos, ...papelera].find(a => a.id === est().seleccion) ?? null;

// ── Panel de detalle ───────────────────────────────────────────────
async function abrirPanel(id) {
  const a = [...activos, ...papelera].find(x => x.id === id);
  const panel = cont.querySelector('#cx-panel');
  if (!a || !panel) { if (panel) panel.hidden = true; return; }
  panel.hidden = false;
  const editable = puedeEditar(a) && !a.deleted_at;
  const firm = a.storage_path ? (await urlsFirmadas([a.storage_path]))[a.storage_path] : null;
  const vista = a.kind === 'imagen' && firm ? `<img src="${esc(firm)}" alt="">`
    : a.kind === 'video' && firm ? `<video src="${esc(firm)}" controls preload="metadata"></video>`
    : a.kind === 'audio' && firm ? `<audio src="${esc(firm)}" controls preload="none"></audio>`
    : a.kind === 'texto' ? `<div class="cx-texto">${mdSeguro(salidaATexto(a.body)).slice(0, 20000)}</div>`
    : `<div class="cx-mini-ic grande">${TIPOS[a.kind]?.icono ?? '📁'}</div>`;
  const carpetas = `<option value="">Sin carpeta</option>${ctx.carpetas.map(c => `<option value="${c.id}" ${a.folder_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}`;
  const s = a.ai_summary;
  panel.innerHTML = `
    <div class="cx-panel-top"><b>${TIPOS[a.kind]?.icono ?? ''} ${TIPOS[a.kind]?.nombre ?? a.kind}${a.origin === 'generado' ? ' · generado con IA' : ''}</b>
      <button type="button" class="cx-ico" data-accion="cerrar-panel" title="Cerrar"><i class="fa-solid fa-xmark"></i></button></div>
    <div class="cx-preview">${vista}</div>
    ${firm ? `<a class="cx-link" href="${esc(firm)}" target="_blank" rel="noopener">Abrir / descargar ↗</a>` : ''}
    <div class="cx-acciones-panel">
      ${!a.deleted_at ? `<button type="button" class="btn-sm" data-accion="usar"><i class="fa-solid fa-wand-magic-sparkles"></i> Usar en acción</button>
      <button type="button" class="btn-sm cx-sec" data-accion="agente"><i class="fa-solid fa-robot"></i> Preguntar al agente</button>` : ''}
      ${['imagen', 'pdf'].includes(a.kind) && !a.deleted_at ? `<button type="button" class="btn-sm cx-sec" data-accion="analizar"><i class="fa-solid fa-eye"></i> ${s ? 'Volver a analizar' : 'Analizar con IA'}</button>` : ''}
      ${a.kind === 'texto' ? '<button type="button" class="btn-sm cx-sec" data-accion="copiar-texto"><i class="fa-regular fa-copy"></i> Copiar texto</button>' : ''}
    </div>
    ${s ? `<div class="cx-analisis"><h4>🧠 Análisis de la IA <small class="cx-mute">${fecha(a.ai_summary_at)}</small></h4><p>${esc(s.descripcion)}</p>
      ${s.puntos_fuertes?.length ? `<b>Puntos fuertes</b><ul>${s.puntos_fuertes.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${s.mejoras?.length ? `<b>Mejoras</b><ul>${s.mejoras.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${s.usos?.length ? `<b>Usos sugeridos</b><ul>${s.usos.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${s.etiquetas?.length && editable ? `<button type="button" class="btn-sm cx-sec" data-accion="aplicar-tags">Agregar tags sugeridos: ${s.etiquetas.map(esc).join(', ')}</button>` : ''}
    </div>` : ''}
    <div class="cx-form">
      <label>Nombre<input type="text" id="cx-d-titulo" value="${esc(a.title)}" maxlength="200" ${editable ? '' : 'disabled'}></label>
      <label>Descripción<textarea id="cx-d-desc" rows="3" maxlength="2000" placeholder="Qué es, dónde se tomó, para qué sirve…" ${editable ? '' : 'disabled'}>${esc(a.description ?? '')}</textarea></label>
      <label>Tags <small class="cx-mute">(separados por coma)</small><input type="text" id="cx-d-tags" value="${esc((a.tags ?? []).join(', '))}" ${editable ? '' : 'disabled'}></label>
      <label>Carpeta<select id="cx-d-carpeta" ${editable ? '' : 'disabled'}>${carpetas}</select></label>
      <label>Campaña<select id="cx-d-campana" ${editable ? '' : 'disabled'}>${opcionesCampana(a.campaign_id)}</select></label>
      ${a.kind === 'texto' && editable ? `<label>Texto<textarea id="cx-d-body" rows="10">${esc(salidaATexto(a.body))}</textarea></label>` : ''}
      ${editable ? '<button type="button" class="btn-sm" data-accion="guardar">Guardar cambios</button>' : ''}
    </div>
    <div class="cx-versiones"><h4>Versiones</h4><div id="cx-vers"><div class="skeleton skeleton-line"></div></div>
      ${editable && a.kind !== 'texto' ? '<input type="file" id="cx-version-file" hidden><button type="button" class="btn-sm cx-sec" data-accion="nueva-version"><i class="fa-solid fa-code-branch"></i> Subir nueva versión</button>' : ''}</div>
    <div class="cx-meta cx-mute">${a.kind !== 'texto' ? `${fmtBytes(a.size_bytes)} · ` : ''}Creado ${fechaHora(a.created_at)} · Actualizado ${fechaHora(a.updated_at)}</div>
    <div class="cx-peligro">
      ${a.deleted_at
        ? `<button type="button" class="btn-sm cx-sec" data-accion="restaurar">Restaurar</button>${puedeEditar(a) ? '<button type="button" class="btn-sm btn-danger" data-accion="eliminar">Eliminar definitivamente</button>' : ''}`
        : (editable ? '<button type="button" class="btn-sm cx-sec" data-accion="papelera"><i class="fa-solid fa-trash-can"></i> Mover a la papelera</button>' : '')}
    </div>`;
  pintarVersiones(a);
}

async function pintarVersiones(a) {
  const { data } = await ctx.sb.from('content_asset_versions').select('id, version, storage_path, size_bytes, note, created_at, body')
    .eq('asset_id', a.id).order('version', { ascending: false }).limit(30);
  const box = cont.querySelector('#cx-vers');
  if (!box) return;
  const vers = data ?? [];
  if (!vers.length) { box.innerHTML = '<p class="cx-mute">Sin historial.</p>'; return; }
  const firm = await urlsFirmadas(vers.filter(v => v.storage_path).map(v => v.storage_path));
  const editable = puedeEditar(a) && !a.deleted_at;
  box.innerHTML = vers.map(v => {
    const actual = v.version === a.current_version;
    return `<div class="cx-version ${actual ? 'on' : ''}" data-version="${v.version}">
      <b>v${v.version}</b><span>${esc(v.note ?? '')}<small class="cx-mute"> · ${fechaHora(v.created_at)}${v.size_bytes ? ` · ${fmtBytes(v.size_bytes)}` : ''}</small></span>
      ${actual ? '<span class="badge badge-blue">actual</span>' : `${v.storage_path && firm[v.storage_path] ? `<a href="${esc(firm[v.storage_path])}" target="_blank" rel="noopener" class="cx-link">ver</a>` : ''}${editable ? '<button type="button" class="cx-link-btn" data-accion="restaurar-version">restaurar</button>' : ''}`}
    </div>`;
  }).join('');
}

const tagsDe = s => [...new Set(String(s).split(',').map(x => x.trim().toLowerCase().replace(/^#/, '')).filter(Boolean))].slice(0, 20).map(x => x.slice(0, 40));

async function guardarDetalle(a) {
  const titulo = cont.querySelector('#cx-d-titulo').value.trim();
  if (!titulo) { toast('El nombre no puede quedar vacío', 'error'); return; }
  const cambios = {
    title: titulo.slice(0, 200), description: cont.querySelector('#cx-d-desc').value.trim() || null,
    tags: tagsDe(cont.querySelector('#cx-d-tags').value),
    folder_id: Number(cont.querySelector('#cx-d-carpeta').value) || null,
    campaign_id: Number(cont.querySelector('#cx-d-campana').value) || null,
    updated_at: new Date().toISOString(),
  };
  const cuerpo = cont.querySelector('#cx-d-body');
  if (cuerpo && cuerpo.value.trim() !== salidaATexto(a.body).trim()) {
    const nueva = a.current_version + 1;
    const body = { texto: cuerpo.value.trim().slice(0, 30000) };
    const { error: ev } = await ctx.sb.from('content_asset_versions').insert({ asset_id: a.id, company_id: ctx.companyId, version: nueva, body, note: 'Edición del texto', created_by: ctx.perfil.id });
    if (ev) { toast(`No se guardó la versión: ${ev.message}`, 'error'); return; }
    Object.assign(cambios, { body, current_version: nueva });
  }
  const { error } = await ctx.sb.from('content_assets').update(cambios).eq('id', a.id);
  if (error) { toast(`No se pudo guardar: ${error.message}`, 'error'); return; }
  toast('Cambios guardados');
  await cargar(true);
}

async function nuevaVersion(a, file) {
  if (!a) return;
  const kind = tipoDeArchivo(file);
  if (kind !== a.kind) { toast(`La nueva versión debe ser del mismo tipo (${TIPOS[a.kind]?.nombre})`, 'error'); return; }
  if (file.size > MAX_BYTES) { toast('Pesa más de 50 MB', 'error'); return; }
  const nota = await showPrompt('¿Qué cambió en esta versión? (opcional)', '');
  if (nota === null) return;
  toast('Subiendo nueva versión…');
  const ruta = `${ctx.companyId}/${crypto.randomUUID()}.${extDe(file)}`;
  const { error: errUp } = await ctx.sb.storage.from(BUCKET).upload(ruta, file, { contentType: file.type || undefined });
  if (errUp) { toast(`No se pudo subir: ${errUp.message}`, 'error'); return; }
  const nueva = a.current_version + 1;
  const { error: ev } = await ctx.sb.from('content_asset_versions').insert({
    asset_id: a.id, company_id: ctx.companyId, version: nueva, storage_path: ruta, mime_type: file.type || null, size_bytes: file.size,
    note: (nota || '').trim().slice(0, 300) || null, created_by: ctx.perfil.id,
  });
  if (ev) { await ctx.sb.storage.from(BUCKET).remove([ruta]); toast(`No se pudo guardar la versión: ${ev.message}`, 'error'); return; }
  const { error } = await ctx.sb.from('content_assets').update({
    storage_path: ruta, mime_type: file.type || null, size_bytes: file.size, current_version: nueva, updated_at: new Date().toISOString(),
  }).eq('id', a.id);
  if (error) { toast(`No se pudo actualizar: ${error.message}`, 'error'); return; }
  toast(`Versión ${nueva} guardada`);
  await cargar(true);
}

async function restaurarVersion(a, version) {
  const { data: v } = await ctx.sb.from('content_asset_versions').select('*').eq('asset_id', a.id).eq('version', version).maybeSingle();
  if (!v) return;
  if (!await showConfirm(`¿Restaurar la versión ${version}? Se guarda como una versión nueva; no se pierde nada.`)) return;
  const nueva = a.current_version + 1;
  const { error: ev } = await ctx.sb.from('content_asset_versions').insert({
    asset_id: a.id, company_id: ctx.companyId, version: nueva, storage_path: v.storage_path, mime_type: v.mime_type, size_bytes: v.size_bytes,
    body: v.body, note: `Restaurada desde v${version}`, created_by: ctx.perfil.id,
  });
  if (ev) { toast(ev.message, 'error'); return; }
  const cambios = { current_version: nueva, updated_at: new Date().toISOString() };
  if (a.kind === 'texto') cambios.body = v.body; else Object.assign(cambios, { storage_path: v.storage_path, mime_type: v.mime_type, size_bytes: v.size_bytes });
  const { error } = await ctx.sb.from('content_assets').update(cambios).eq('id', a.id);
  if (error) { toast(error.message, 'error'); return; }
  toast(`Restaurada la versión ${version}`);
  await cargar(true);
}

async function analizar(a, boton) {
  if (boton) { boton.disabled = true; boton.innerHTML = '<span class="cx-spin"></span> Analizando…'; }
  try {
    const r = await invocar({ action: 'analizar', asset_id: a.id });
    toast(`Análisis listo${r.costo_usd ? ` · $${r.costo_usd} USD` : ''}`);
    await cargar(true);
  } catch (e) {
    toast(e.message, 'error');
    if (boton) { boton.disabled = false; boton.textContent = 'Analizar con IA'; }
  }
}

async function aplicarTagsIA(a) {
  const tags = [...new Set([...(a.tags ?? []), ...(a.ai_summary?.etiquetas ?? [])])].slice(0, 20);
  const { error } = await ctx.sb.from('content_assets').update({ tags, updated_at: new Date().toISOString() }).eq('id', a.id);
  if (error) { toast(error.message, 'error'); return; }
  toast('Tags agregados');
  await cargar(true);
}

async function aPapelera(a) {
  const { error } = await ctx.sb.from('content_assets').update({ deleted_at: new Date().toISOString() }).eq('id', a.id);
  if (error) { toast(`No se pudo mover: ${error.message}`, 'error'); return; }
  toast('Movido a la papelera');
  fijar({ seleccion: null });
  await cargar(true);
}

async function restaurar(a) {
  const { error } = await ctx.sb.from('content_assets').update({ deleted_at: null, updated_at: new Date().toISOString() }).eq('id', a.id);
  if (error) { toast(error.message, 'error'); return; }
  toast('Restaurado');
  await cargar(true);
}

async function eliminar(a) {
  if (!await showConfirm(`¿Eliminar "${esc(a.title)}" y todas sus versiones? No se puede deshacer.`)) return;
  const { data: vers } = await ctx.sb.from('content_asset_versions').select('storage_path').eq('asset_id', a.id);
  const rutas = [...new Set([a.storage_path, ...(vers ?? []).map(v => v.storage_path)].filter(Boolean))];
  const { error } = await ctx.sb.from('content_assets').delete().eq('id', a.id);
  if (error) { toast(`No se pudo eliminar: ${error.message}`, 'error'); return; }
  if (rutas.length) {
    const { error: es } = await ctx.sb.storage.from(BUCKET).remove(rutas);
    if (es) console.warn('[contenidoIA] archivos sin borrar', es.message);
  }
  toast('Eliminado');
  fijar({ seleccion: null });
  await cargar(true);
}

async function moverACarpeta(id, carpeta) {
  const a = activos.find(x => x.id === id);
  if (!a || a.folder_id === carpeta) return;
  if (!puedeEditar(a)) { toast('Solo el autor o un administrador puede moverlo', 'error'); return; }
  const { error } = await ctx.sb.from('content_assets').update({ folder_id: carpeta, updated_at: new Date().toISOString() }).eq('id', id);
  if (error) { toast(error.message, 'error'); return; }
  toast(carpeta ? `Movido a ${ctx.carpetas.find(c => c.id === carpeta)?.name ?? 'la carpeta'}` : 'Quitado de la carpeta');
  await cargar(true);
}

// ── Carpetas ───────────────────────────────────────────────────────
async function nuevaCarpeta(padre) {
  const nombre = await showPrompt(padre ? `Nombre de la subcarpeta (dentro de ${ctx.carpetas.find(c => c.id === padre)?.name ?? ''})` : 'Nombre de la carpeta', '');
  if (!nombre?.trim()) return;
  const { error } = await ctx.sb.from('content_folders').insert({ company_id: ctx.companyId, parent_id: padre, name: nombre.trim().slice(0, 80), created_by: ctx.perfil.id });
  if (error) { toast(/duplicate|unique/i.test(error.message) ? 'Ya existe una carpeta con ese nombre aquí' : error.message, 'error'); return; }
  await cargarCarpetas();
  pintar();
}

async function menuCarpeta(id) {
  const c = ctx.carpetas.find(x => x.id === id);
  if (!c) return;
  const ov = document.createElement('div');
  ov.className = 'modal-overlay';
  const puede = puedeAdministrar() || c.created_by === ctx.perfil.id;
  ov.innerHTML = `<div class="modal-caja"><p><b>📁 ${esc(c.name)}</b></p>
    <div class="cx-menu">
      <button type="button" data-m="sub">Nueva subcarpeta</button>
      ${puede ? '<button type="button" data-m="ren">Cambiar nombre</button><button type="button" data-m="del" class="btn-danger">Eliminar carpeta</button>' : ''}
      <button type="button" data-m="x" class="modal-btn-cancelar">Cerrar</button></div></div>`;
  document.body.appendChild(ov);
  const m = await new Promise(res => ov.addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (b) res(b.dataset.m); else if (e.target === ov) res('x'); }));
  ov.remove();
  if (m === 'sub') return nuevaCarpeta(id);
  if (m === 'ren') {
    const n = await showPrompt('Nuevo nombre', c.name);
    if (!n?.trim()) return;
    const { error } = await ctx.sb.from('content_folders').update({ name: n.trim().slice(0, 80) }).eq('id', id);
    if (error) { toast(error.message, 'error'); return; }
  }
  if (m === 'del') {
    if (!await showConfirm(`¿Eliminar la carpeta "${esc(c.name)}" y sus subcarpetas? Los archivos no se borran: quedan "Sin carpeta".`)) return;
    const { error } = await ctx.sb.from('content_folders').delete().eq('id', id);
    if (error) { toast(error.message, 'error'); return; }
    if (est().carpeta === id) fijar({ carpeta: null });
  }
  await cargarCarpetas();
  await cargar(true);
}
