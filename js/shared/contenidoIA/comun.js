// Contenido IA (v65) — piezas comunes: contexto, estado, acceso a datos y
// utilidades de pintado. Diseño: docs/MODULO-CONTENIDO-IA.md §6.
// Todos los submódulos importan de aquí; nadie crea su propio cliente de
// Supabase (recibe el de la página, patrón de js/shared/).
import { showToast } from '../../ui.js';

export const BUCKET = 'contenido-ia';
export const MAX_BYTES = 50 * 1024 * 1024;

/** Contexto de la pestaña: lo llena index.js al montar. */
export const ctx = {
  sb: null, companyId: null, perfil: null, rol: null,
  campanias: [], catalogo: null, carpetas: [],
  /** Cambia de vista: lo define index.js. */
  irA: (_vista, _params) => {},
};

// ── Estado (objeto + suscriptores) ─────────────────────────────────
const estado = {
  vista: 'biblioteca',
  // biblioteca
  carpeta: null,              // id, null = todo, 'papelera'
  filtros: { texto: '', kind: '', tag: '', campaign_id: '', origin: '', dias: '' },
  modo: localStorage.getItem('cx-modo') === 'lista' ? 'lista' : 'grid',
  orden: 'recientes',
  seleccion: null,            // id del activo abierto en el panel
  // acciones
  accion: null, generacion: null, material: [],
  // agente
  hilo: null,
  // campañas
  campana: null,
};
const subs = new Set();
export const est = () => estado;
export function fijar(parcial) {
  Object.assign(estado, parcial);
  if ('modo' in parcial) localStorage.setItem('cx-modo', estado.modo);
  subs.forEach(fn => { try { fn(estado, parcial); } catch (e) { console.error('[contenidoIA] suscriptor', e); } });
}
export function suscribir(fn) { subs.add(fn); return () => subs.delete(fn); }

// ── Caché corta (60 s) para lecturas repetidas ─────────────────────
const cache = new Map();
export async function conCache(clave, fn, ms = 60_000) {
  const c = cache.get(clave);
  if (c && Date.now() - c.t < ms) return c.v;
  const v = await fn();
  cache.set(clave, { t: Date.now(), v });
  return v;
}
export function invalidar(prefijo) { for (const k of [...cache.keys()]) if (k.startsWith(prefijo)) cache.delete(k); }

// ── Edge Function ──────────────────────────────────────────────────
export async function invocar(cuerpo, funcion = 'contenido-ia') {
  const { data, error } = await ctx.sb.functions.invoke(funcion, { body: { ...cuerpo, company_id: ctx.companyId } });
  if (!error) return data;
  let msg = 'No se pudo conectar con la IA. Intenta de nuevo.';
  try { const r = await error.context?.json?.(); if (r?.error) msg = r.error; } catch { /* sin cuerpo */ }
  throw new Error(msg);
}

export async function catalogo() {
  if (!ctx.catalogo) ctx.catalogo = await invocar({ action: 'catalogo' });
  return ctx.catalogo;
}

// ── URLs firmadas (1 h), en lote ───────────────────────────────────
const urls = new Map();   // ruta → { url, t }
export async function urlsFirmadas(rutas) {
  const faltan = [...new Set(rutas.filter(r => r && !(urls.has(r) && Date.now() - urls.get(r).t < 50 * 60_000)))];
  for (let i = 0; i < faltan.length; i += 100) {
    const lote = faltan.slice(i, i + 100);
    const { data } = await ctx.sb.storage.from(BUCKET).createSignedUrls(lote, 3600);
    (data ?? []).forEach((d, j) => { if (d?.signedUrl) urls.set(lote[j], { url: d.signedUrl, t: Date.now() }); });
  }
  return Object.fromEntries(rutas.filter(r => urls.has(r)).map(r => [r, urls.get(r).url]));
}
export const urlDe = ruta => urls.get(ruta)?.url ?? null;

// ── Utilidades ─────────────────────────────────────────────────────
export function esc(v) {
  return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Markdown mínimo y seguro: escapa todo y luego aplica negritas, listas y saltos. */
export function mdSeguro(texto) {
  const lineas = esc(texto).split('\n');
  let html = '', lista = null;
  const cerrar = () => { if (lista) { html += `</${lista}>`; lista = null; } };
  for (const l of lineas) {
    const vi = l.match(/^\s*[-•*]\s+(.*)$/), nu = l.match(/^\s*\d+[.)]\s+(.*)$/), h = l.match(/^#{1,4}\s+(.*)$/);
    if (vi || nu) {
      const tipo = vi ? 'ul' : 'ol';
      if (lista !== tipo) { cerrar(); html += `<${tipo}>`; lista = tipo; }
      html += `<li>${(vi ?? nu)[1]}</li>`;
    } else {
      cerrar();
      if (h) html += `<h4>${h[1]}</h4>`;
      else if (l.trim()) html += `<p>${l}</p>`;
    }
  }
  cerrar();
  return html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

export function fmtBytes(n) {
  if (n == null) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}
export const fecha = iso => (iso ? new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
export const fechaHora = iso => (iso ? new Date(iso).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

export const TIPOS = {
  imagen: { icono: '🖼️', nombre: 'Imagen' }, video: { icono: '🎬', nombre: 'Video' }, audio: { icono: '🎵', nombre: 'Audio' },
  pdf: { icono: '📄', nombre: 'PDF' }, plantilla: { icono: '🧩', nombre: 'Plantilla' }, texto: { icono: '✍️', nombre: 'Texto generado' },
};

export function tipoDeArchivo(file) {
  const m = file.type || '';
  if (m.startsWith('image/')) return 'imagen';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  if (m === 'application/pdf') return 'pdf';
  if (/presentation|wordprocessing|text\//.test(m)) return 'plantilla';
  return null;
}

export const puedeAdministrar = () => ['company_admin', 'director', 'super_admin'].includes(ctx.rol);
export const puedeEditar = a => puedeAdministrar() || a?.created_by === ctx.perfil?.id;

export const toast = (m, t) => showToast(m, t);

export function nombreCampana(id) {
  return ctx.campanias.find(c => c.id === Number(id))?.name ?? null;
}

export async function cargarCampanias() {
  const { data } = await ctx.sb.from('campaigns').select('id, name, objective, start_date, end_date, status')
    .eq('company_id', ctx.companyId).order('created_at', { ascending: false });
  ctx.campanias = data ?? [];
  return ctx.campanias;
}

export async function cargarCarpetas() {
  const { data } = await ctx.sb.from('content_folders').select('id, parent_id, name, created_by')
    .eq('company_id', ctx.companyId).order('name');
  ctx.carpetas = data ?? [];
  return ctx.carpetas;
}

/** Guarda un texto (salida de una generación o borrador del agente) como activo 'texto'. */
export async function guardarTexto({ titulo, body, campaign_id = null, generation_id = null, tags = [], folder_id = null, descripcion = null }) {
  const { data, error } = await ctx.sb.from('content_assets').insert({
    company_id: ctx.companyId, kind: 'texto', origin: 'generado', title: String(titulo).slice(0, 200) || 'Contenido generado',
    description: descripcion, body, campaign_id: campaign_id || null, generation_id, tags, folder_id, created_by: ctx.perfil.id,
  }).select('id').single();
  if (error) throw new Error(error.message);
  invalidar('activos');
  return data.id;
}

export function opcionesCampana(seleccion, vacio = 'Sin campaña') {
  return `<option value="">${esc(vacio)}</option>` + ctx.campanias
    .map(c => `<option value="${c.id}" ${Number(seleccion) === c.id ? 'selected' : ''}>${esc(c.name)}${c.status !== 'activa' ? ` (${esc(c.status)})` : ''}</option>`).join('');
}

/** Copiar al portapapeles con aviso. */
export async function copiar(texto) {
  try { await navigator.clipboard.writeText(texto); toast('Copiado'); } catch { toast('No se pudo copiar', 'error'); }
}

/** Texto plano de una salida estructurada (igual que salidaATexto del servidor). */
export function salidaATexto(s) {
  if (!s) return '';
  if (typeof s.texto === 'string') return s.texto;
  return [
    `# ${s.titulo}`, s.resumen,
    ...(s.secciones ?? []).map(x => `## ${x.titulo}\n${x.contenido}`),
    s.cta ? `## CTA\n${s.cta}` : '',
    s.hashtags?.length ? `## Hashtags\n${s.hashtags.join(' ')}` : '',
  ].filter(Boolean).join('\n\n');
}

/** Selector modal de activos de la biblioteca (para usarlos como material). */
export async function elegirActivos({ max = 4, tipos = null, preseleccion = [] } = {}) {
  let q = ctx.sb.from('content_assets').select('id, kind, title, storage_path, mime_type')
    .eq('company_id', ctx.companyId).is('deleted_at', null).order('updated_at', { ascending: false }).limit(60);
  if (tipos) q = q.in('kind', tipos);
  const { data } = await q;
  const lista = data ?? [];
  const firm = await urlsFirmadas(lista.filter(a => a.kind === 'imagen').map(a => a.storage_path));
  return new Promise(resolve => {
    const sel = new Set(preseleccion);
    const ov = document.createElement('div');
    ov.className = 'modal-overlay cx-modal-ov';
    ov.innerHTML = `<div class="modal-caja cx-modal">
      <h3>Elegir de la biblioteca <span class="cx-mute">(hasta ${max})</span></h3>
      ${lista.length ? `<div class="cx-picker">${lista.map(a => `
        <button type="button" class="cx-pick ${sel.has(a.id) ? 'on' : ''}" data-id="${a.id}">
          ${a.kind === 'imagen' && firm[a.storage_path] ? `<img src="${esc(firm[a.storage_path])}" alt="">` : `<span class="cx-pick-ic">${TIPOS[a.kind]?.icono ?? '📁'}</span>`}
          <span class="cx-pick-t">${esc(a.title)}</span></button>`).join('')}</div>`
        : '<p class="cx-mute">Tu biblioteca está vacía. Sube archivos en la pestaña Biblioteca.</p>'}
      <div class="modal-botones"><button class="modal-btn-cancelar">Cancelar</button><button class="modal-btn-aceptar">Usar</button></div>
    </div>`;
    document.body.appendChild(ov);
    ov.addEventListener('click', e => {
      const b = e.target.closest('.cx-pick');
      if (b) {
        const id = Number(b.dataset.id);
        if (sel.has(id)) sel.delete(id); else if (sel.size < max) sel.add(id); else toast(`Máximo ${max}`, 'error');
        b.classList.toggle('on', sel.has(id));
      }
      if (e.target.closest('.modal-btn-cancelar') || e.target === ov) { ov.remove(); resolve(null); }
      if (e.target.closest('.modal-btn-aceptar')) { ov.remove(); resolve(lista.filter(a => sel.has(a.id))); }
    });
  });
}
