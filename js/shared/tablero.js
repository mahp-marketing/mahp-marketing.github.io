// Tablero de Resumen del panel de empresa (rediseño 2026-12-15): siguiente
// acción recomendada, cuatro indicadores y gráfica por periodo.
// Solo lee (RLS decide qué); las cifras salen de tableroCalculo.js.
import { sHtml as s } from '../ui.js';
import { ayuda } from './ayuda.js';
import { PERIODOS, hoyMx, rangos, resumirActividad, resumirCampanias, resumirContenido, serieGrafica, siguientesAcciones, sumarDias } from './tableroCalculo.js';

const ACTIVAS = ['detectada', 'puntuada', 'generando', 'propuestas_listas', 'guardada', 'aprobada', 'programada'];
const SERIES = [['actividades', 'Actividades completadas', '#7C3AED'], ['contenido', 'Contenido publicado', '#0E9F6E']];
const est = { sb: null, cid: null, el: null, dias: 28, campania: null, d: null, turno: 0 };

const fmt = n => Number(n).toLocaleString('es-MX');
const corta = f => new Date(`${f}T12:00:00Z`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export async function renderTablero(supabase, companyId, idCont) {
  const el = document.getElementById(idCont);
  if (!el || !companyId) return;
  Object.assign(est, { sb: supabase, cid: Number(companyId), el });
  if (!el.dataset.enlazado) {
    el.dataset.enlazado = '1';
    el.addEventListener('click', clic);
    el.addEventListener('change', e => {
      if (e.target.id !== 'tb-campania') return;
      est.campania = Number(e.target.value) || null;
      pintar();
      el.querySelector('#tb-campania')?.focus();
    });
    el.addEventListener('pointerover', tooltip);
    el.addEventListener('focusin', tooltip);
    el.addEventListener('pointerleave', ocultarTip);
  }
  // Al volver a la pestaña se actualiza sin borrar lo que ya se ve.
  if (!est.d) el.innerHTML = `<div class="tb-tarjetas" aria-busy="true">${'<div class="tb-card"><div class="skeleton skeleton-line short"></div><div class="skeleton skeleton-line mid" style="margin-top:12px;"></div></div>'.repeat(4)}</div>`;
  await cargar();
}

async function paginas(q) {
  const filas = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await q().range(i, i + 999);
    if (error) throw error;
    filas.push(...(data ?? []));
    if ((data ?? []).length < 1000) return filas;
  }
}

async function cargar() {
  const { sb, cid } = est, hoy = hoyMx(), desde = sumarDias(hoy, -170), turno = ++est.turno;
  // Si falla un dato secundario queda en null y su tarjeta lo dice; no tumba el tablero.
  const suave = p => Promise.resolve(p).then(r => (r.error ? null : r)).catch(() => null);
  try {
    const [actividades, campanias, posts, opps, conv, tarea, con] = await Promise.all([
      paginas(() => sb.from('actividades').select('id, status, fecha, campaign_id, assigned_to').eq('company_id', cid).gte('fecha', desde).order('id')),
      paginas(() => sb.from('campaigns').select('id, name, status, start_date, end_date').eq('company_id', cid).order('created_at', { ascending: false })),
      paginas(() => sb.from('meta_content_insights').select('media_id, media_type, published_at').eq('company_id', cid).gte('published_at', `${desde}T00:00:00Z`).order('published_at').order('media_id')).catch(() => null),
      suave(sb.from('opportunities').select('id, title, score, ends_on', { count: 'exact' }).eq('company_id', cid).in('status', ACTIVAS).gte('ends_on', hoy).order('score', { ascending: false, nullsFirst: false }).limit(1)),
      suave(sb.from('conversations').select('id', { count: 'exact', head: true }).eq('company_id', cid).eq('status', 'nuevo')),
      suave(sb.from('growth_tasks').select('titulo, por_que, fecha').eq('company_id', cid).eq('estado', 'pendiente').eq('prioridad', 'alta').gte('fecha', hoy).order('fecha').limit(1)),
      suave(sb.rpc('my_meta_connections', { p_company_id: cid })),
    ]);
    if (turno !== est.turno) return;
    est.d = {
      hoy, actividades, campanias, posts, oportunidades: opps?.data ?? null, nOpps: opps ? opps.count ?? 0 : null,
      sinResponder: conv ? conv.count ?? 0 : null, tareaIA: tarea?.data?.[0] ?? null, conexiones: con ? con.data ?? [] : null,
    };
    pintar();
  } catch (e) {
    console.error('[tablero]', e);
    if (turno === est.turno && !est.d) est.el.innerHTML = '<div class="card tb-error" role="alert"><p>No se pudo cargar el tablero.</p><button type="button" class="btn-auto" data-tb="reintentar">Reintentar</button></div>';
  }
}

// ── Pintado ──────────────────────────────────────────────────────
function tendencia(c, previas, sinDato) {
  if (c == null) return `<div class="tb-tend">${s(sinDato)}</div>`;
  const [cls, ic, v] = c > 0 ? ['tb-sube', '▲', 'Subió'] : c < 0 ? ['tb-baja', '▼', 'Bajó'] : ['', '●', 'Sin cambio'];
  return `<div class="tb-tend ${cls}"><b><span aria-hidden="true">${ic}</span> ${v}${c ? ` ${Math.abs(c)}%` : ''}</b> vs. periodo anterior (${fmt(previas)})</div>`;
}

function tarjeta({ icono, titulo, ayudaTxt, valor, detalle, pie, boton, tab, vista = '' }) {
  return `<article class="tb-card">
    <header><span class="tb-ico" aria-hidden="true"><i class="fa-solid ${icono}"></i></span><h3>${titulo}</h3>${ayuda(titulo, ayudaTxt)}</header>
    <div class="tb-valor">${valor}</div>
    <p class="tb-det">${detalle}</p>
    ${pie}
    <button type="button" class="tb-ver" data-tb="ir" data-tab="${tab}" data-vista="${vista}">${boton} <span aria-hidden="true">→</span></button>
  </article>`;
}

function pintar() {
  const { d, dias, el, campania } = est;
  const act = resumirActividad(d.actividades, dias, d.hoy, campania);
  const cam = resumirCampanias(d.campanias, d.actividades, d.hoy);
  const con = d.posts ? resumirContenido(d.posts, dias, d.hoy) : null;
  const r = rangos(dias, d.hoy);
  const opp = d.oportunidades?.[0];
  const nota = t => `<div class="tb-tend">${t}</div>`;
  el.innerHTML = `
    ${recomendacion()}
    <div class="tb-filtros">
      <div class="mi-seg-ctrl" role="group" aria-label="Periodo">${Object.entries(PERIODOS).map(([k, t]) => `<button type="button" data-tb="dias" data-dias="${k}" aria-pressed="${Number(k) === dias}">${t}</button>`).join('')}</div>
      ${d.campanias.length ? `<label class="tb-filtro">Campaña <select id="tb-campania"><option value="">Todas</option>${d.campanias.map(c => `<option value="${c.id}" ${c.id === campania ? 'selected' : ''}></option>`).join('')}</select></label>` : ''}
      <span class="tb-rango">Del ${corta(r.desde)} al ${corta(r.hasta)}</span>
    </div>
    <div class="tb-tarjetas">
      ${tarjeta({ icono: 'fa-list-check', titulo: 'Actividad', tab: 'calendario', boton: 'Ver calendario',
        ayudaTxt: 'Actividades del calendario con fecha dentro del periodo que ya están completadas. Se comparan con las completadas del periodo anterior de igual duración.',
        valor: fmt(act.completadas), detalle: act.programadas ? `completadas de ${fmt(act.programadas)} programadas` : 'Sin actividades programadas en el periodo',
        pie: tendencia(act.cambio, act.previas, 'Sin periodo anterior para comparar') })}
      ${tarjeta({ icono: 'fa-bullhorn', titulo: 'Campañas', tab: 'campanias', boton: 'Ver campañas',
        ayudaTxt: 'Campañas marcadas como activas hoy. MAHP no guarda cuántas estaban activas antes; por eso esta cifra no muestra tendencia ni cambia con el periodo.',
        valor: fmt(cam.activas), detalle: cam.activas === 1 ? 'activa hoy' : 'activas hoy',
        pie: nota(cam.porTerminar ? `${cam.porTerminar} ${cam.porTerminar === 1 ? 'termina' : 'terminan'} en 14 días` : cam.activas ? 'Ninguna termina en 14 días' : 'Crea una para agrupar tu contenido') })}
      ${tarjeta({ icono: 'fa-photo-film', titulo: 'Contenido publicado', tab: 'seguidores', boton: 'Ver resultados',
        ayudaTxt: 'Publicaciones, reels y carruseles de Facebook e Instagram publicados en el periodo, según Meta. No incluye historias. Meta no indica a qué campaña pertenecen.',
        valor: con?.hayDatos && !campania ? fmt(con.publicadas) : '—',
        detalle: campania ? 'No se puede separar por campaña' : !con ? 'No se pudo leer' : con.hayDatos ? 'en Facebook e Instagram' : 'Aún no hay publicaciones guardadas',
        pie: campania ? nota('Elige «Todas» para verlo') : tendencia(con?.cambio ?? null, con?.previas ?? 0, !con ? 'Intenta de nuevo más tarde' : con.hayDatos ? 'Historial insuficiente para comparar' : 'Conecta tus redes en Social Hub') })}
      ${tarjeta({ icono: 'fa-fire', titulo: 'Oportunidades', tab: 'contenido', vista: 'oportunidades', boton: 'Ver oportunidades',
        ayudaTxt: 'Fechas y temas vigentes que MAHP detectó para tu negocio y que no has descartado. No depende del periodo.',
        valor: d.nOpps == null ? '—' : fmt(d.nOpps), detalle: d.nOpps == null ? 'No se pudo leer' : d.nOpps === 1 ? 'vigente' : 'vigentes',
        pie: nota(opp ? `Prioritaria: ${s(opp.title)}` : 'Se detectan solas cada día') })}
    </div>
    ${grafica()}`;
  // Nombres de campaña por textContent: nunca se interpretan como HTML.
  el.querySelectorAll('#tb-campania option').forEach(o => { if (o.value) o.textContent = d.campanias.find(c => c.id === Number(o.value))?.name ?? ''; });
}

function recomendacion() {
  const [p, ...resto] = siguientesAcciones(est.d, est.d.hoy);
  if (!p) return `<section class="tb-sig" aria-label="Siguiente acción recomendada"><div><p class="tb-sig-et">Siguiente acción recomendada</p><h2>Vas al día</h2><p>No hay pendientes urgentes. Buen momento para crear contenido nuevo.</p></div>
    <button type="button" class="btn-marca btn-auto" data-tb="ir" data-tab="contenido">Crear contenido</button></section>`;
  return `<section class="tb-sig" aria-label="Siguiente acción recomendada">
    <div><p class="tb-sig-et">Siguiente acción recomendada <span class="origen ${p.origen === 'ia' ? 'origen-ia' : ''}">${p.origen === 'ia' ? '✨ Sugerencia de IA' : 'Según tus datos'}</span></p><h2>${s(p.titulo)}</h2><p>${s(p.porque)}</p></div>
    <button type="button" class="btn-marca btn-auto" data-tb="ir" data-tab="${p.tab}" data-vista="${p.vista}">${p.boton}</button>
    ${resto.length ? `<ul class="tb-luego" aria-label="Después">${resto.slice(0, 2).map(x => `<li><button type="button" data-tb="ir" data-tab="${x.tab}" data-vista="${x.vista}"><span>Después: <b>${s(x.titulo)}</b>${x.origen === 'ia' ? ' · ✨ IA' : ''}</span><span aria-hidden="true">→</span></button></li>`).join('')}</ul>` : ''}
  </section>`;
}

const et = b => (b.desde === b.hasta ? corta(b.desde) : `${corta(b.desde)} – ${corta(b.hasta)}`);
const seriesVisibles = () => (est.campania || !est.d.posts ? SERIES.slice(0, 1) : SERIES);
const barrasActuales = () => serieGrafica(est.d.actividades, est.d.posts ?? [], est.dias, est.d.hoy, est.campania);

function grafica() {
  const barras = barrasActuales(), series = seriesVisibles();
  const max = Math.max(...barras.flatMap(b => series.map(([k]) => b[k])));
  const titulo = est.dias === 7 ? 'Ritmo por día' : 'Ritmo por semana';
  if (!max) return `<section class="card tb-graf"><h2>${titulo}</h2><div class="empty-state"><i class="fa-solid fa-chart-column"></i><p>Todavía no hay ${series.length > 1 ? 'actividades completadas ni publicaciones' : 'actividades completadas'} en este periodo.</p></div></section>`;
  const tope = Math.ceil(max / 4) * 4;
  const W = 720, H = 220, izq = 34, arr = 12, abj = 28, alto = H - arr - abj, paso = (W - izq - 8) / barras.length;
  const ancho = Math.min(24, (paso * 0.62 - 2 * (series.length - 1)) / series.length);
  const Y = v => arr + alto * (1 - v / tope);
  const barra = (x, v, color) => {
    if (!v) return '';
    const y = Y(v), h = arr + alto - y, rr = Math.min(4, h, ancho / 2);
    return `<path d="M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + ancho - rr}Q${x + ancho},${y} ${x + ancho},${y + rr}V${y + h}Z" fill="${color}"/>`;
  };
  const cada = Math.ceil(barras.length / 7);
  return `<section class="card tb-graf">
    <h2>${titulo}</h2>
    <div class="tb-ley">${series.length > 1 ? series.map(([, t, c]) => `<span><i style="background:${c}"></i>${t}</span>`).join('') : series[0][1]}</div>
    <div class="tb-svg">
      <svg viewBox="0 0 ${W} ${H}" role="group" aria-label="${titulo}: ${series.map(x => x[1].toLowerCase()).join(' y ')}">
        ${[0, 0.5, 1].map(f => `<line x1="${izq}" x2="${W}" y1="${Y(tope * f)}" y2="${Y(tope * f)}" class="mi-grid"/><text x="${izq - 8}" y="${Y(tope * f) + 4}" text-anchor="end" class="mi-eje">${tope * f}</text>`).join('')}
        ${barras.map((b, i) => {
          const x0 = izq + i * paso, ini = x0 + (paso - (ancho * series.length + 2 * (series.length - 1))) / 2;
          return `<g class="tb-col" tabindex="0" role="img" data-i="${i}" data-x="${(x0 + paso / 2) / W}" aria-label="${et(b)}: ${series.map(([k, t]) => `${b[k]} ${t.toLowerCase()}`).join(', ')}">
            <rect x="${x0}" y="${arr}" width="${paso}" height="${alto}" class="tb-hit"/>
            ${series.map(([k, , c], j) => barra(ini + j * (ancho + 2), b[k], c)).join('')}
          </g>${i % cada ? '' : `<text x="${x0 + paso / 2}" y="${H - 8}" text-anchor="middle" class="mi-eje">${corta(b.desde)}</text>`}`;
        }).join('')}
      </svg>
      <div class="mi-tooltip tb-tip" hidden></div>
    </div>
    <details class="mi-tabla-det"><summary>Ver como tabla</summary><div style="overflow-x:auto;"><table class="mi-tabla"><thead><tr><th>Fechas</th>${series.map(x => `<th>${x[1]}</th>`).join('')}</tr></thead>
      <tbody>${barras.map(b => `<tr><td>${et(b)}</td>${series.map(([k]) => `<td>${b[k]}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>
  </section>`;
}

// ── Interacción ──────────────────────────────────────────────────
function tooltip(e) {
  const g = e.target.closest?.('.tb-col'), tip = est.el.querySelector('.tb-tip');
  if (!tip) return;
  if (!g) { tip.hidden = true; return; }
  const b = barrasActuales()[Number(g.dataset.i)];
  tip.innerHTML = `<div class="mi-tip-fecha">${et(b)}</div>${seriesVisibles().map(([k, t, c]) => `<div><i style="background:${c}"></i><strong>${b[k]}</strong> ${t.toLowerCase()}</div>`).join('')}`;
  tip.hidden = false;
  const w = tip.parentElement.clientWidth;
  tip.style.left = `${Math.max(0, Math.min(Number(g.dataset.x) * w - tip.offsetWidth / 2, w - tip.offsetWidth))}px`;
}
function ocultarTip() { const t = est.el?.querySelector('.tb-tip'); if (t) t.hidden = true; }

async function clic(e) {
  const b = e.target.closest('[data-tb]');
  if (!b) return;
  const { tb, tab, vista } = b.dataset;
  if (tb === 'reintentar') { b.disabled = true; await cargar(); return; }
  if (tb === 'dias') { est.dias = Number(b.dataset.dias); pintar(); est.el.querySelector(`[data-dias="${est.dias}"]`)?.focus(); return; }
  if (tb === 'ir') {
    // Contenido IA recuerda su vista: se elige antes de abrir la pestaña.
    if (vista) { try { (await import('./contenidoIA/comun.js')).fijar({ vista }); } catch { /* abre en su vista normal */ } }
    window.cambiarTab?.(tab);
  }
}
