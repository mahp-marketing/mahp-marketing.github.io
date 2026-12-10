// Contenido IA — Centro de campañas (v65). Vista por campaña sobre la
// tabla campaigns que ya existe (no se duplica): objetivo y fechas,
// materiales de la biblioteca, contenido generado, actividades del
// calendario y métricas reales de Meta publicadas dentro de sus fechas.
// Las campañas se crean y editan en la pestaña Campañas.
import { ctx, est, fijar, esc, toast, fecha, fechaHora, TIPOS, urlsFirmadas, salidaATexto, copiar } from './comun.js';

let cont = null, resumen = {};

export async function render(el, params = {}) {
  cont = el;
  cont.addEventListener('click', clic);
  if (params.campana) fijar({ campana: params.campana });
  await cargarResumen();
  if (est().campana && ctx.campanias.some(c => c.id === est().campana)) return abrir(est().campana);
  pintarLista();
}

async function cargarResumen() {
  const ids = ctx.campanias.map(c => c.id);
  resumen = {};
  if (!ids.length) return;
  const [{ data: a }, { data: g }, { data: act }] = await Promise.all([
    ctx.sb.from('content_assets').select('campaign_id').eq('company_id', ctx.companyId).is('deleted_at', null).in('campaign_id', ids),
    ctx.sb.from('content_generations').select('campaign_id').eq('company_id', ctx.companyId).eq('status', 'ok').in('campaign_id', ids),
    ctx.sb.from('actividades').select('campaign_id, status').eq('company_id', ctx.companyId).is('deleted_at', null).in('campaign_id', ids),
  ]);
  for (const id of ids) resumen[id] = { materiales: 0, generados: 0, actividades: 0, hechas: 0 };
  (a ?? []).forEach(x => resumen[x.campaign_id] && resumen[x.campaign_id].materiales++);
  (g ?? []).forEach(x => resumen[x.campaign_id] && resumen[x.campaign_id].generados++);
  (act ?? []).forEach(x => { const r = resumen[x.campaign_id]; if (r) { r.actividades++; if (x.status === 'completada') r.hechas++; } });
}

const ESTADOS = { activa: 'badge-green', pausada: 'badge-amber', finalizada: 'badge-slate' };

function pintarLista() {
  fijar({ campana: null });
  if (!ctx.campanias.length) {
    cont.innerHTML = `<div class="cx-vacio"><p><b>Aún no tienes campañas.</b></p><p class="cx-mute">Créalas en la pestaña <b>Campañas</b> (también con IA) o con la acción "Crear campaña". Aquí verás su contenido, calendario y métricas en un solo lugar.</p>
      <button type="button" class="btn-sm" data-ir-acc="crear_campana">🚀 Crear campaña con IA</button></div>`;
    return;
  }
  cont.innerHTML = `<div class="cx-camps">${ctx.campanias.map(c => {
    const r = resumen[c.id] ?? {};
    return `<button type="button" class="cx-camp" data-camp="${c.id}">
      <div class="cx-camp-h"><b>${esc(c.name)}</b><span class="badge ${ESTADOS[c.status] ?? 'badge-slate'}">${esc(c.status)}</span></div>
      <small class="cx-mute">${c.start_date ? `${fecha(c.start_date)} → ${fecha(c.end_date)}` : 'Sin fechas'}</small>
      ${c.objective ? `<p>${esc(String(c.objective).slice(0, 140))}</p>` : ''}
      <div class="cx-camp-n"><span>📁 ${r.materiales ?? 0}</span><span>✨ ${r.generados ?? 0}</span><span>📅 ${r.hechas ?? 0}/${r.actividades ?? 0}</span></div>
    </button>`;
  }).join('')}</div>`;
}

async function abrir(id) {
  const c = ctx.campanias.find(x => x.id === id);
  if (!c) return pintarLista();
  fijar({ campana: id, campanaActual: id });
  cont.innerHTML = '<div class="skeleton skeleton-line mid"></div>';
  const desde = c.start_date ? `${c.start_date}T00:00:00-06:00` : null;
  const hasta = c.end_date ? `${c.end_date}T23:59:59-06:00` : null;
  const [{ data: mats }, { data: gens }, { data: acts }, meta] = await Promise.all([
    ctx.sb.from('content_assets').select('id, kind, title, storage_path, origin, updated_at').eq('company_id', ctx.companyId).eq('campaign_id', id).is('deleted_at', null).order('updated_at', { ascending: false }).limit(60),
    ctx.sb.from('content_generations').select('id, action, output, created_at').eq('company_id', ctx.companyId).eq('campaign_id', id).eq('status', 'ok').order('created_at', { ascending: false }).limit(30),
    ctx.sb.from('actividades').select('id, titulo, canal, fecha, status').eq('company_id', ctx.companyId).eq('campaign_id', id).is('deleted_at', null).order('fecha').limit(100),
    desde && hasta
      ? ctx.sb.from('meta_content_insights').select('channel, media_type, caption, permalink, published_at, metrics').eq('company_id', ctx.companyId).gte('published_at', desde).lte('published_at', hasta).limit(500)
      : Promise.resolve({ data: null }),
  ]);
  const firm = await urlsFirmadas((mats ?? []).filter(m => m.kind === 'imagen' && m.storage_path).map(m => m.storage_path));
  const posts = meta.data ?? null;
  const suma = k => (posts ?? []).reduce((n, p) => n + Number(p.metrics?.[k] ?? 0), 0);
  const interacciones = suma('likes') + suma('comments') + suma('shares') + suma('saved');
  const alcance = suma('reach');
  const hechas = (acts ?? []).filter(a => a.status === 'completada').length;
  const top = [...(posts ?? [])].sort((a, b) => Number(b.metrics?.reach ?? 0) - Number(a.metrics?.reach ?? 0)).slice(0, 3);
  cont.innerHTML = `
    <div class="cx-campd">
      <button type="button" class="cx-volver" data-lista><i class="fa-solid fa-arrow-left"></i> Campañas</button>
      <div class="cx-campd-cab">
        <div><h3>${esc(c.name)} <span class="badge ${ESTADOS[c.status] ?? 'badge-slate'}">${esc(c.status)}</span></h3>
          <p class="cx-mute">${c.start_date ? `${fecha(c.start_date)} → ${fecha(c.end_date)}` : 'Sin fechas: agrégalas en la pestaña Campañas para ver métricas.'}</p>
          ${c.objective ? `<p><b>Objetivo:</b> ${esc(c.objective)}</p>` : ''}</div>
        <div class="cx-campd-acc">
          <button type="button" class="btn-sm" data-ir-acc="constructor"><i class="fa-solid fa-wand-magic-sparkles"></i> Crear contenido</button>
          <button type="button" class="btn-sm cx-sec" data-ir-agente><i class="fa-solid fa-robot"></i> Hablar con el agente</button>
          <button type="button" class="btn-sm cx-sec" data-ir-bib><i class="fa-solid fa-cloud-arrow-up"></i> Subir material</button>
        </div>
      </div>
      <div class="cx-kpis">
        <div class="cx-kpi"><b>${(mats ?? []).length}</b><small>materiales</small></div>
        <div class="cx-kpi"><b>${(gens ?? []).length}</b><small>piezas generadas</small></div>
        <div class="cx-kpi"><b>${hechas}/${(acts ?? []).length}</b><small>actividades hechas</small></div>
        <div class="cx-kpi"><b>${posts ? posts.length : '—'}</b><small>publicaciones en Meta</small></div>
        <div class="cx-kpi"><b>${posts ? alcance.toLocaleString('es-MX') : '—'}</b><small>alcance</small></div>
        <div class="cx-kpi"><b>${posts ? interacciones.toLocaleString('es-MX') : '—'}</b><small>interacciones</small></div>
      </div>
      ${posts ? '<p class="cx-mute cx-nota">Métricas de Meta: publicaciones de Facebook e Instagram hechas entre las fechas de la campaña (cifras reales de tus cuentas conectadas).</p>' : ''}
      <div class="cx-campd-grid">
        <section><h4>📁 Materiales</h4>
          ${(mats ?? []).length ? `<div class="cx-mats">${mats.map(m => `<button type="button" class="cx-mat-it" data-ver-asset="${m.id}">${m.kind === 'imagen' && firm[m.storage_path] ? `<img src="${esc(firm[m.storage_path])}" alt="">` : `<span>${TIPOS[m.kind]?.icono ?? '📁'}</span>`}<small>${esc(m.title)}</small></button>`).join('')}</div>`
            : '<p class="cx-mute">Asigna archivos a esta campaña desde la biblioteca (panel del archivo → Campaña).</p>'}
        </section>
        <section><h4>📅 Calendario</h4>
          ${(acts ?? []).length ? `<ul class="cx-acts">${acts.map(a => `<li class="${a.status === 'completada' ? 'hecha' : ''}"><span>${fecha(a.fecha)}</span><b>${esc(a.titulo)}</b><small>${esc(a.canal)} · ${esc(a.status ?? 'pendiente')}</small></li>`).join('')}</ul>`
            : '<p class="cx-mute">Sin actividades. Lleva contenido generado al calendario con "Llevar al calendario".</p>'}
        </section>
        <section><h4>✨ Contenido generado</h4>
          ${(gens ?? []).length ? `<div class="cx-hist">${gens.map(g => `<div class="cx-hist-it"><span>✨</span><span><b>${esc(g.output?.titulo ?? g.action)}</b><small>${fechaHora(g.created_at)}</small></span><button type="button" class="cx-link-btn" data-copiar-gen="${g.id}">Copiar</button></div>`).join('')}</div>`
            : '<p class="cx-mute">Aún no hay piezas. Usa "Crear contenido".</p>'}
        </section>
        <section><h4>🏆 Mejores publicaciones del periodo</h4>
          ${top.length ? `<ul class="cx-acts">${top.map(p => `<li><span>${fecha(p.published_at)}</span><b>${esc(String(p.caption ?? '').slice(0, 80) || p.media_type || 'Publicación')}</b><small>${p.channel} · alcance ${Number(p.metrics?.reach ?? 0).toLocaleString('es-MX')}${p.permalink ? ` · <a href="${esc(p.permalink)}" target="_blank" rel="noopener">ver</a>` : ''}</small></li>`).join('')}</ul>`
            : `<p class="cx-mute">${posts ? 'Sin publicaciones en esas fechas.' : 'Disponible cuando la campaña tenga fechas y tus cuentas de Meta estén conectadas.'}</p>`}
        </section>
      </div>
    </div>`;
  cont._gens = gens ?? [];
}

function clic(e) {
  const t = e.target;
  const c = t.closest('[data-camp]');
  if (c) return abrir(Number(c.dataset.camp));
  if (t.closest('[data-lista]')) return pintarLista();
  const acc = t.closest('[data-ir-acc]');
  if (acc) return ctx.irA('acciones', { accion: acc.dataset.irAcc, generacion: null, previos: est().campana ? { campaign_id: est().campana } : null });
  if (t.closest('[data-ir-agente]')) return ctx.irA('agente', { hilo: null });
  if (t.closest('[data-ir-bib]')) { est().filtros.campaign_id = String(est().campana ?? ''); return ctx.irA('biblioteca', { carpeta: null, seleccion: null }); }
  const va = t.closest('[data-ver-asset]');
  if (va) return ctx.irA('biblioteca', { carpeta: null, seleccion: Number(va.dataset.verAsset) });
  const cg = t.closest('[data-copiar-gen]');
  if (cg) { const g = (cont._gens ?? []).find(x => x.id === Number(cg.dataset.copiarGen)); if (g) copiar(salidaATexto(g.output)); else toast('No encontrado', 'error'); }
}
