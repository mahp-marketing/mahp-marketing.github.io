// Panel "Estadísticas de Meta" (pestaña Seguidores).
//
// Lee meta_insights_daily y meta_content_insights (v29), que llena la
// Edge Function meta-insights cada noche. Solo lectura: el RLS limita
// a la empresa activa. Las gráficas son SVG propio (sin librerías).
//
// Reglas de lectura de cifras:
//   * Las métricas aditivas (visualizaciones, interacciones, nuevos
//     seguidores) se suman en el periodo.
//   * El alcance diario NO se suma (la misma persona contaría varias
//     veces): se muestra como promedio por día.
//   * Seguidores actuales = la foto más reciente.
//   * El % compara contra el periodo anterior de igual duración, y solo
//     si ese periodo tiene datos casi completos.
import { sHtml as s, showToast } from '../ui.js';
import { crearContexto, fraseObservada, queProbar, resultadoDestacado } from './contextoMetricas.js';
import { ayuda } from './ayuda.js';

const CANALES = {
  facebook: {
    nombre: 'Facebook', color: '#2a78d6', icono: '📘',
    vistas: 'page_media_view',
    alcance: 'page_total_media_view_unique',
    interacciones: 'page_post_engagements',
    nuevos: 'page_daily_follows_unique',
    video: 'page_video_views',
  },
  instagram: {
    nombre: 'Instagram', color: '#eb6834', icono: '📸',
    vistas: 'views',
    alcance: 'reach',
    interacciones: 'total_interactions',
    nuevos: 'follower_count',
    perfil: 'profile_views',
  },
};

const METRICAS = [...new Set(Object.values(CANALES).flatMap(c =>
  [c.vistas, c.alcance, c.interacciones, c.nuevos, c.video, c.perfil].filter(Boolean)
)), 'followers_count'];

const AYUDA = {
  'Visualizaciones': 'Veces que se mostró tu contenido. Una misma persona puede contar varias veces.',
  'Interacciones': 'Suma de me gusta, comentarios, compartidos, guardados y demás acciones que reporta Meta.',
  'Nuevos seguidores': 'Personas que empezaron a seguirte en el periodo. No descuenta a quienes dejaron de seguirte.',
  'Visitas al perfil': 'Veces que alguien abrió tu perfil de Instagram.',
};

const TIPOS_CONTENIDO = { REEL: 'Reels', REELS: 'Reels', FEED: 'Publicaciones', POST: 'Publicaciones', STORY: 'Historias', AD: 'Anuncios', CAROUSEL_CONTAINER: 'Carruseles' };

const estado = {
  canal: 'ambos', dias: 30, datos: null, contenido: [], companyId: null, supabase: null, idCont: null,
  tabla: { tipo: 'todo', orden: 'recientes', abierta: false, periodo: 'd30', desde: '', hasta: '' }, vista: 'panel',
  mejor: { periodo: 'todo', desde: '', hasta: '' },
};

// ── Utilidades ─────────────────────────────────────────────────
const fmt = n => n == null || Number.isNaN(n) ? '—' : Math.round(n).toLocaleString('es-MX');
const fmtCorto = n => {
  if (n == null) return '—';
  const a = Math.abs(n);
  if (a >= 1e6) return (n / 1e6).toLocaleString('es-MX', { maximumFractionDigits: 1 }) + ' M';
  if (a >= 1e4) return (n / 1e3).toLocaleString('es-MX', { maximumFractionDigits: 0 }) + ' mil';
  return Math.round(n).toLocaleString('es-MX');
};
function hoyLocal() {
  // Mismo corte que la Edge Function: UTC-6 (Aguascalientes).
  return new Date(Date.now() - 6 * 3600e3).toISOString().slice(0, 10);
}
function sumarDias(fecha, n) {
  return new Date(Date.parse(`${fecha}T00:00:00Z`) + n * 86400e3).toISOString().slice(0, 10);
}
function fechaCorta(fecha) {
  return new Date(`${fecha}T12:00:00Z`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

// ── Carga ──────────────────────────────────────────────────────
async function cargarDatos(supabase, companyId) {
  const desde = sumarDias(hoyLocal(), -181);
  const filas = [];
  // PostgREST devuelve como máximo 1000 filas por consulta.
  for (let ini = 0; ; ini += 1000) {
    const { data, error } = await supabase
      .from('meta_insights_daily')
      .select('channel, metric, breakdown, date, value')
      .eq('company_id', companyId)
      .gte('date', desde)
      .or(`metric.in.(${METRICAS.join(',')}),and(metric.eq.views,breakdown.like.media_product_type*)`)
      .order('date')
      .range(ini, ini + 999);
    if (error) throw error;
    filas.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  // indice[canal][metric|breakdown][fecha] = valor
  const indice = {};
  for (const f of filas) {
    const clave = f.breakdown ? `${f.metric}|${f.breakdown}` : f.metric;
    ((indice[f.channel] ??= {})[clave] ??= {})[f.date] = Number(f.value);
  }
  return indice;
}

async function cargarContenido(supabase, companyId) {
  const campos = 'channel, media_id, media_type, caption, permalink, thumbnail_url, published_at, metrics, archived_path';
  const base = () => supabase.from('meta_content_insights').select(campos)
    .eq('company_id', companyId).order('published_at', { ascending: false });
  // Publicaciones y archivo de historias (v39) por separado, para que
  // las historias acumuladas no desplacen a las publicaciones.
  const [{ data: posts }, { data: historias }] = await Promise.all([
    base().neq('media_type', 'STORY').limit(250),
    base().eq('media_type', 'STORY').limit(1000),
  ]);
  // La imagen de Meta caduca a las 24 h: se usa la copia archivada.
  const conCopia = (historias ?? []).filter(h => h.archived_path);
  for (let i = 0; i < conCopia.length; i += 100) {
    const lote = conCopia.slice(i, i + 100);
    const { data: urls } = await supabase.storage.from('historias').createSignedUrls(lote.map(h => h.archived_path), 3600);
    (urls ?? []).forEach((u, j) => { if (u?.signedUrl) lote[j].thumbnail_url = u.signedUrl; });
  }
  return [...(posts ?? []), ...(historias ?? [])];
}

// ── Cálculos ───────────────────────────────────────────────────
function rangoActual(dias) {
  const hasta = sumarDias(hoyLocal(), -1);
  return { desde: sumarDias(hasta, -(dias - 1)), hasta };
}

function serie(datos, canal, metric, desde, hasta) {
  const m = datos?.[canal]?.[metric] ?? {};
  const out = [];
  for (let d = desde; d <= hasta; d = sumarDias(d, 1)) out.push({ fecha: d, valor: m[d] ?? null });
  return out;
}

function resumen(datos, canal, metric, dias, modo = 'suma') {
  const { desde, hasta } = rangoActual(dias);
  const act = serie(datos, canal, metric, desde, hasta).filter(p => p.valor != null);
  const ant = serie(datos, canal, metric, sumarDias(desde, -dias), sumarDias(desde, -1)).filter(p => p.valor != null);
  if (!act.length) return null;
  const agg = arr => {
    const t = arr.reduce((a, p) => a + p.valor, 0);
    return modo === 'promedio' ? t / arr.length : t;
  };
  const valor = agg(act);
  // Solo se compara si el periodo anterior está (casi) completo.
  const comparable = ant.length >= Math.floor(dias * 0.9);
  const previo = comparable ? agg(ant) : null;
  const cambio = comparable && previo ? (valor - previo) / previo * 100 : null;
  return { valor, cambio, diasConDato: act.length };
}

function seguidoresActuales(datos, canal) {
  const m = datos?.[canal]?.followers_count ?? {};
  const fechas = Object.keys(m).sort();
  if (!fechas.length) return null;
  const ultima = fechas[fechas.length - 1];
  return { valor: m[ultima], fecha: ultima };
}

function primerDia(datos, canal, metric) {
  const fechas = Object.keys(datos?.[canal]?.[metric] ?? {}).sort();
  return fechas[0] ?? null;
}

// ── Render: tarjetas ───────────────────────────────────────────
function deltaHtml(cambio) {
  if (cambio == null) return '<div class="mi-delta mi-delta-nd">sin periodo anterior completo</div>';
  const sube = cambio >= 0;
  return `<div class="mi-delta ${sube ? 'mi-sube' : 'mi-baja'}">
    <span aria-hidden="true">${sube ? '▲' : '▼'}</span><span class="sr-only">${sube ? 'subió' : 'bajó'}</span>
    ${Math.abs(cambio).toLocaleString('es-MX', { maximumFractionDigits: 1 })}%
    <span class="mi-delta-ref">vs. ${estado.dias} días anteriores</span></div>`;
}

function tarjeta(titulo, r, nota = '') {
  return `<div class="mi-tile">
    <div class="mi-tile-titulo">${s(titulo)}${AYUDA[titulo] ? ` ${ayuda(titulo, AYUDA[titulo])}` : ''}</div>
    <div class="mi-tile-valor">${r ? fmt(r.valor) : '—'}</div>
    ${r ? deltaHtml(r.cambio) : '<div class="mi-delta mi-delta-nd">sin datos</div>'}
    ${nota ? `<div class="mi-tile-nota">${s(nota)}</div>` : ''}
  </div>`;
}

function tarjetasCanal(datos, canal) {
  const c = CANALES[canal];
  const d = estado.dias;
  const seg = seguidoresActuales(datos, canal);
  const filas = [
    tarjeta('Visualizaciones', resumen(datos, canal, c.vistas, d)),
    tarjeta('Alcance promedio por día', resumen(datos, canal, c.alcance, d, 'promedio'),
      'Personas distintas por día; Meta no permite sumarlas sin contar dos veces a la misma persona.'),
    tarjeta('Interacciones', resumen(datos, canal, c.interacciones, d)),
    tarjeta('Nuevos seguidores', resumen(datos, canal, c.nuevos, d)),
  ];
  if (c.video) filas.push(tarjeta('Reproducciones de video', resumen(datos, canal, c.video, d),
    'Cálculo de la API de Meta; puede variar unas decenas respecto a "reproducciones de 3 s" en Meta Business Suite.'));
  if (c.perfil) filas.push(tarjeta('Visitas al perfil', resumen(datos, canal, c.perfil, d)));
  const desde = primerDia(datos, canal, c.vistas);
  const aviso = desde && desde > rangoActual(d).desde
    ? `<p class="mi-aviso">${c.nombre} solo tiene datos desde el ${fechaCorta(desde)}${canal === 'instagram' ? ' (Meta guarda ~30 días de Instagram; MAHP los acumula desde ahora)' : ''}.</p>`
    : '';
  return `
    <div class="mi-canal">
      <div class="mi-canal-cab">
        <span class="mi-punto" style="background:${c.color}"></span>
        <strong>${c.icono} ${c.nombre}</strong>
        ${seg ? `<span class="mi-seg">${fmt(seg.valor)} seguidores</span>` : ''}
      </div>
      ${aviso}
      <div class="mi-tiles">${filas.join('')}</div>
    </div>`;
}

// ── Render: gráfica de líneas (SVG) ────────────────────────────
const G = { w: 720, h: 240, izq: 52, der: 16, arr: 16, abj: 28 };

function graficaLineas(datos, canales) {
  const { desde, hasta } = rangoActual(estado.dias);
  const series = canales.map(canal => ({
    canal, ...CANALES[canal],
    puntos: serie(datos, canal, CANALES[canal].vistas, desde, hasta),
  })).filter(x => x.puntos.some(p => p.valor != null));
  if (!series.length) return '<p class="mi-vacio">Todavía no hay datos de visualizaciones para este periodo.</p>';

  const n = series[0].puntos.length;
  const max = Math.max(1, ...series.flatMap(x => x.puntos.map(p => p.valor ?? 0)));
  const paso = Math.pow(10, Math.floor(Math.log10(max)));
  const tope = Math.ceil(max / paso) * paso;
  const X = i => G.izq + (n === 1 ? 0 : i * (G.w - G.izq - G.der) / (n - 1));
  const Y = v => G.arr + (1 - v / tope) * (G.h - G.arr - G.abj);

  const grid = [0, 0.5, 1].map(f => {
    const v = tope * f;
    return `<line x1="${G.izq}" x2="${G.w - G.der}" y1="${Y(v)}" y2="${Y(v)}" class="mi-grid"/>
      <text x="${G.izq - 8}" y="${Y(v) + 4}" class="mi-eje" text-anchor="end">${fmtCorto(v)}</text>`;
  }).join('');

  const marcas = [0, Math.floor((n - 1) / 2), n - 1].map(i =>
    `<text x="${X(i)}" y="${G.h - 8}" class="mi-eje" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}">${fechaCorta(series[0].puntos[i].fecha)}</text>`
  ).join('');

  const lineas = series.map(x => {
    let d = '';
    x.puntos.forEach((p, i) => {
      if (p.valor == null) return;
      const prev = x.puntos[i - 1];
      d += `${d && prev?.valor != null ? 'L' : 'M'}${X(i).toFixed(1)},${Y(p.valor).toFixed(1)}`;
    });
    return `<path d="${d}" fill="none" stroke="${x.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  }).join('');

  const leyenda = series.length > 1
    ? `<div class="mi-leyenda">${series.map(x => `<span><i style="background:${x.color}"></i>${x.nombre}</span>`).join('')}</div>`
    : '';

  return `
    ${leyenda}
    <div class="mi-grafica" data-n="${n}">
      <svg viewBox="0 0 ${G.w} ${G.h}" role="img" aria-label="Visualizaciones por día, ${series.map(x => x.nombre).join(' y ')}, últimos ${estado.dias} días">
        ${grid}${marcas}${lineas}
        <line class="mi-cruz" x1="0" x2="0" y1="${G.arr}" y2="${G.h - G.abj}" visibility="hidden"/>
        ${series.map((x, k) => `<circle class="mi-cruz-punto" data-k="${k}" r="4" fill="${x.color}" stroke="var(--surface)" stroke-width="2" visibility="hidden"/>`).join('')}
        <rect class="mi-hit" x="${G.izq}" y="${G.arr}" width="${G.w - G.izq - G.der}" height="${G.h - G.arr - G.abj}" fill="transparent"/>
      </svg>
      <div class="mi-tooltip" hidden></div>
    </div>
    ${tablaAccesible(series)}`;
}

function tablaAccesible(series) {
  const n = series[0].puntos.length;
  const filas = [];
  for (let i = n - 1; i >= 0; i--) {
    filas.push(`<tr><td>${fechaCorta(series[0].puntos[i].fecha)}</td>${series.map(x => `<td>${fmt(x.puntos[i].valor)}</td>`).join('')}</tr>`);
  }
  return `<details class="mi-tabla-det"><summary>Ver como tabla</summary>
    <div style="overflow-x:auto;"><table class="mi-tabla"><thead><tr><th>Día</th>${series.map(x => `<th>${x.nombre}</th>`).join('')}</tr></thead>
    <tbody>${filas.join('')}</tbody></table></div></details>`;
}

function activarCruz(cont, datos, canales) {
  const g = cont.querySelector('.mi-grafica');
  if (!g) return;
  const svg = g.querySelector('svg');
  const tip = g.querySelector('.mi-tooltip');
  const cruz = svg.querySelector('.mi-cruz');
  const hit = svg.querySelector('.mi-hit');
  const { desde, hasta } = rangoActual(estado.dias);
  const series = canales.map(canal => ({ ...CANALES[canal], puntos: serie(datos, canal, CANALES[canal].vistas, desde, hasta) }))
    .filter(x => x.puntos.some(p => p.valor != null));
  const n = series[0]?.puntos.length ?? 0;
  if (!n) return;
  const max = Math.max(1, ...series.flatMap(x => x.puntos.map(p => p.valor ?? 0)));
  const paso = Math.pow(10, Math.floor(Math.log10(max)));
  const tope = Math.ceil(max / paso) * paso;
  const X = i => G.izq + (n === 1 ? 0 : i * (G.w - G.izq - G.der) / (n - 1));
  const Y = v => G.arr + (1 - v / tope) * (G.h - G.arr - G.abj);

  const mover = (ev) => {
    const r = svg.getBoundingClientRect();
    const xv = (ev.clientX - r.left) / r.width * G.w;
    const i = Math.max(0, Math.min(n - 1, Math.round((xv - G.izq) / ((G.w - G.izq - G.der) / Math.max(1, n - 1)))));
    cruz.setAttribute('x1', X(i)); cruz.setAttribute('x2', X(i)); cruz.setAttribute('visibility', 'visible');
    svg.querySelectorAll('.mi-cruz-punto').forEach(c => {
      const p = series[Number(c.dataset.k)].puntos[i];
      if (p.valor == null) { c.setAttribute('visibility', 'hidden'); return; }
      c.setAttribute('cx', X(i)); c.setAttribute('cy', Y(p.valor)); c.setAttribute('visibility', 'visible');
    });
    tip.innerHTML = `<div class="mi-tip-fecha">${fechaCorta(series[0].puntos[i].fecha)}</div>` +
      series.map(x => `<div><i style="background:${x.color}"></i>${x.nombre} <strong>${fmt(x.puntos[i].valor)}</strong></div>`).join('');
    tip.hidden = false;
    const px = X(i) / G.w * r.width;
    tip.style.left = `${Math.min(Math.max(px + 12, 0), r.width - tip.offsetWidth)}px`;
    if (px + 12 + tip.offsetWidth > r.width) tip.style.left = `${Math.max(px - tip.offsetWidth - 12, 0)}px`;
  };
  const salir = () => {
    tip.hidden = true; cruz.setAttribute('visibility', 'hidden');
    svg.querySelectorAll('.mi-cruz-punto').forEach(c => c.setAttribute('visibility', 'hidden'));
  };
  hit.addEventListener('pointermove', mover);
  hit.addEventListener('pointerdown', mover);
  hit.addEventListener('pointerleave', salir);
}

// ── Render: por tipo de contenido (Instagram) ─────────────────
function barrasTipo(datos) {
  const { desde, hasta } = rangoActual(estado.dias);
  const ig = datos?.instagram ?? {};
  const totales = {};
  for (const [clave, porFecha] of Object.entries(ig)) {
    if (!clave.startsWith('views|media_product_type:')) continue;
    const tipo = clave.split(':')[1];
    const etiqueta = TIPOS_CONTENIDO[tipo.toUpperCase()] ?? tipo.toLowerCase();
    for (const [f, v] of Object.entries(porFecha)) {
      if (f >= desde && f <= hasta) totales[etiqueta] = (totales[etiqueta] ?? 0) + v;
    }
  }
  const lista = Object.entries(totales).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  if (!lista.length) return '';
  const total = lista.reduce((a, [, v]) => a + v, 0);
  return `
    <div class="mi-bloque">
      <h3>Visualizaciones de Instagram por tipo de contenido</h3>
      <div class="mi-barras">
        ${lista.map(([k, v]) => `
          <div class="mi-barra-fila" title="${s(k)}: ${fmt(v)} visualizaciones">
            <span class="mi-barra-et">${s(k)}</span>
            <span class="mi-barra-pista"><span class="mi-barra" style="width:${Math.max(1, v / lista[0][1] * 100)}%"></span></span>
            <span class="mi-barra-val">${(v / total * 100).toLocaleString('es-MX', { maximumFractionDigits: 1 })}%</span>
          </div>`).join('')}
      </div>
    </div>`;
}

// ── Render: mejor contenido ────────────────────────────────────
function vistasDe(p) {
  const m = p.metrics ?? {};
  return Number(m.views ?? m.post_media_view ?? m.post_video_views ?? m.reach ?? 0);
}

function mejorContenido(canales) {
  const f = estado.mejor;
  const rango = rangoTabla(f);
  const candidatas = estado.contenido.filter(p => canales.includes(p.channel) && p.media_type !== 'STORY');
  if (!candidatas.length) return '';
  const lista = candidatas
    .filter(p => enRango(p, rango))
    .map(p => ({ ...p, vistas: vistasDe(p) }))
    .sort((a, b) => b.vistas - a.vistas)
    .slice(0, 8);
  const ctx = crearContexto(estado.contenido);
  const lider = lista.length ? resultadoDestacado(ctx, lista[0]) : null;
  return `
    <div class="mi-bloque">
      <h3>Mejor contenido <span class="mi-sub">(las más vistas ${s(textoRango(f, rango))})</span> ${ayuda('Mejor contenido', 'Ordenado por visualizaciones. La comparación usa el promedio de tus otras publicaciones de la misma red y formato de los últimos 90 días (mínimo 5). No cuenta las de menos de 48 horas.')}</h3>
      ${filtroPeriodo('mejor', f)}
      ${lider ? `<div class="ctx ctx-lider"><p class="ctx-obs ctx-${lider.nivel}"><span class="origen">Observado</span> Tu publicación más vista: <strong>${s(fraseObservada(lider))}</strong></p>
        <p class="ctx-sug"><span class="origen origen-sug">Para probar</span> ${s(queProbar(lider))}</p></div>` : ''}
      ${lista.length ? `<div class="mi-contenido">
        ${lista.map(p => {
          const m = p.metrics ?? {};
          const inter = m.total_interactions ?? ((m.likes ?? 0) + (m.comments ?? 0) + (m.shares ?? 0) + (m.saved ?? 0));
          const fecha = !p.published_at ? '' : f.periodo === 'rango' ? fechaHoraLarga(minutoLocal(p.published_at))
            : new Date(p.published_at).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
          const r = resultadoDestacado(ctx, p);
          return `
            <a class="mi-post" href="${s(p.permalink ?? '#')}" target="_blank" rel="noopener noreferrer">
              <div class="mi-post-img" data-src="${s(p.thumbnail_url ?? '')}">
                <span class="mi-post-canal" style="background:${CANALES[p.channel].color}">${CANALES[p.channel].icono}</span>
              </div>
              <div class="mi-post-info">
                <div class="mi-post-vistas">${fmt(p.vistas)} <span>visualizaciones</span></div>
                <div class="mi-post-meta">${s(fecha)}${inter ? ` · ${fmt(inter)} interacciones` : ''}</div>
                ${r ? `<div class="ctx-mini ctx-${r.nivel}">${s(fraseObservada(r))}</div>` : ''}
                <div class="mi-post-texto">${s((p.caption ?? '').slice(0, 90))}</div>
              </div>
            </a>`;
        }).join('')}
      </div>` : '<p class="mi-rango">No hay publicaciones en este periodo. Prueba con otro periodo o con «Todo el historial guardado».</p>'}
    </div>`;
}

// ── Render: tabla de contenido de Instagram ────────────────────
// Como el panel "Contenido" de Instagram: cada publicación, reel e
// historia del periodo, con sus cifras. Desplegable; se filtra por tipo
// y se ordena por fecha o por cifra.
const TIPOS_TABLA = {
  todo: ['Todo', () => true],
  publicaciones: ['Publicaciones', p => !['REELS', 'STORY'].includes(p.media_type)],
  reels: ['Reels', p => p.media_type === 'REELS'],
  historias: ['Historias', p => p.media_type === 'STORY'],
};
const ORDENES_TABLA = {
  recientes: ['Más recientes', p => Date.parse(p.published_at ?? 0)],
  vistas: ['Reproducciones', p => vistasDe(p)],
  alcance: ['Alcance', p => Number(p.metrics?.reach ?? 0)],
  interacciones: ['Interacciones', p => interaccionesDe(p)],
  // "Ver todo": las tres cifras a la vez, de lo más reciente a lo más
  // viejo, dentro del periodo elegido (se combina con los demás filtros).
  todo: ['Ver todo', p => Date.parse(p.published_at ?? 0)],
};
// Órdenes que son un ranking (se numeran #1, #2…); los de fecha no.
const RANKING_TABLA = { vistas: 'reproducciones', alcance: 'alcance', interacciones: 'interacciones' };

// Filtro de periodo de la tabla: por días, por fechas de calendario o
// entre dos fechas con hora (hora de Aguascalientes, igual que el resto
// del panel). Los rangos son 'AAAA-MM-DDTHH:MM', inclusivos al minuto.
const PERIODOS_TABLA = {
  hoy: 'Hoy', ayer: 'Ayer', d7: 'Últimos 7 días', d30: 'Últimos 30 días', d90: 'Últimos 90 días',
  semana: 'Esta semana', mes: 'Este mes', mes_pasado: 'Mes pasado', todo: 'Todo el historial guardado', rango: 'Elegir fechas y horas…',
};
const minutoLocal = fecha => new Date(Date.parse(fecha) - 6 * 3600e3).toISOString().slice(0, 16);
const ahoraLocal = () => minutoLocal(new Date().toISOString());
const fechaLarga = d => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const fechaHoraLarga = m => `${fechaLarga(m)}, ${m.slice(11, 16)}`;
const dias = (a, b) => [`${a}T00:00`, `${b}T23:59`];

/** Rango [desde, hasta] del periodo elegido; null = sin límite. */
function rangoTabla(t) {
  const hoy = hoyLocal();
  const mes = hoy.slice(0, 8) + '01';
  switch (t.periodo) {
    case 'hoy': return dias(hoy, hoy);
    case 'ayer': { const a = sumarDias(hoy, -1); return dias(a, a); }
    case 'd7': return dias(sumarDias(hoy, -6), hoy);
    case 'd30': return dias(sumarDias(hoy, -29), hoy);
    case 'd90': return dias(sumarDias(hoy, -89), hoy);
    case 'semana': { const dow = (new Date(`${hoy}T00:00:00Z`).getUTCDay() + 6) % 7; return dias(sumarDias(hoy, -dow), hoy); }
    case 'mes': return dias(mes, hoy);
    case 'mes_pasado': { const fin = sumarDias(mes, -1); return dias(fin.slice(0, 8) + '01', fin); }
    case 'rango': {
      const [a, b] = [t.desde || '0000-01-01T00:00', t.hasta || ahoraLocal()];
      return a <= b ? [a, b] : [b, a];
    }
    default: return null;
  }
}

/** Al pasar a "Elegir fechas y horas", arranca con el periodo que estaba elegido (sin pasar de ahora). */
function prellenarRango(t, anterior) {
  if (t.desde && t.hasta) return;
  const r = rangoTabla({ periodo: anterior === 'todo' || anterior === 'rango' ? 'd30' : anterior });
  const ahora = ahoraLocal();
  t.desde ||= r[0];
  t.hasta ||= r[1] > ahora ? ahora : r[1];
}

function textoRango(t, r) {
  if (!r) return 'en todo el historial guardado';
  if (t.periodo === 'rango') {
    return r[0].startsWith('0000') ? `hasta el ${fechaHoraLarga(r[1])}` : `del ${fechaHoraLarga(r[0])} al ${fechaHoraLarga(r[1])}`;
  }
  return r[0].slice(0, 10) === r[1].slice(0, 10) ? `del ${fechaLarga(r[0])}` : `del ${fechaLarga(r[0])} al ${fechaLarga(r[1])}`;
}

/** ¿Se publicó dentro del rango? (null = sin límite). */
function enRango(p, rango) {
  if (!p.published_at) return false;
  if (!rango) return true;
  const m = minutoLocal(p.published_at);
  return m >= rango[0] && m <= rango[1];
}

// Periodo por defecto de cada filtro ("Quitar filtro" vuelve a él).
const PERIODO_INICIAL = { tabla: 'd30', mejor: 'todo' };

/** Fila "📅 Periodo" (lista de periodos + fecha y hora en "Elegir fechas y horas"). */
function filtroPeriodo(clave, f) {
  return `
      <div class="mi-filtros mi-periodo">
        <label class="mi-periodo-sel">📅 Periodo
          <select data-periodo="${clave}" aria-label="Periodo de publicación">
            ${Object.entries(PERIODOS_TABLA).map(([k, txt]) => `<option value="${k}" ${f.periodo === k ? 'selected' : ''}>${txt}</option>`).join('')}
          </select>
        </label>
        ${f.periodo === 'rango' ? `
          <label>Desde <input type="datetime-local" data-periodo-fecha="${clave}" data-campo="desde" value="${s(f.desde)}" max="${ahoraLocal()}"></label>
          <label>Hasta <input type="datetime-local" data-periodo-fecha="${clave}" data-campo="hasta" value="${s(f.hasta)}" max="${ahoraLocal()}"></label>
          <span class="mi-periodo-nota">Hora de Aguascalientes</span>` : ''}
        ${f.periodo !== PERIODO_INICIAL[clave] ? `<button type="button" class="mi-periodo-quitar" data-periodo-reset="${clave}">Quitar filtro</button>` : ''}
      </div>`;
}

function interaccionesDe(p) {
  const m = p.metrics ?? {};
  return Number(m.total_interactions ?? ((m.likes ?? 0) + (m.comments ?? 0) + (m.shares ?? 0) + (m.saved ?? 0) + (m.replies ?? 0)));
}

function hace(fecha) {
  const min = (Date.now() - Date.parse(fecha)) / 60000;
  if (min < 60) return `${Math.max(1, Math.round(min))} min`;
  if (min < 1440) return `${Math.round(min / 60)} h`;
  if (min < 10080) return `${Math.round(min / 1440)} d`;
  return new Date(fecha).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
}

// Archivo de historias: promedio por historia para comparar rendimiento.
function resumenHistorias(lista) {
  const n = lista.length;
  const suma = f => lista.reduce((a, p) => a + f(p), 0);
  const prom = f => fmt(suma(f) / n);
  return `<div class="mi-tiles" style="margin:8px 0;">
    <div class="mi-tile"><div class="mi-tile-titulo">Historias</div><div class="mi-tile-valor">${fmt(n)}</div></div>
    <div class="mi-tile"><div class="mi-tile-titulo">Reproducciones por historia</div><div class="mi-tile-valor">${prom(vistasDe)}</div></div>
    <div class="mi-tile"><div class="mi-tile-titulo">Alcance por historia</div><div class="mi-tile-valor">${prom(p => Number(p.metrics?.reach ?? 0))}</div></div>
    <div class="mi-tile"><div class="mi-tile-titulo">Respuestas en total</div><div class="mi-tile-valor">${fmt(suma(p => Number(p.metrics?.replies ?? 0)))}</div></div>
  </div>`;
}

function tablaContenido(canales) {
  if (!canales.includes('instagram')) return '';
  const t = estado.tabla;
  const rango = rangoTabla(t);
  const delPeriodo = estado.contenido.filter(p => p.channel === 'instagram' && enRango(p, rango));
  if (!estado.contenido.some(p => p.channel === 'instagram')) return '';
  const lista = delPeriodo.filter(TIPOS_TABLA[t.tipo][1])
    .sort((a, b) => ORDENES_TABLA[t.orden][1](b) - ORDENES_TABLA[t.orden][1](a));
  const cifra = (icono, titulo, v) => v == null ? '' : `<span title="${titulo}">${icono} ${fmt(Number(v))}</span>`;

  return `
    <details class="mi-bloque mi-tabla-cont" ${t.abierta ? 'open' : ''}>
      <summary class="mi-tabla-sum"><h3 style="display:inline;">Contenido de Instagram <span class="mi-sub">(${delPeriodo.length} ${s(textoRango(t, rango))})</span></h3>
        <button type="button" class="btn-auto mi-maestro" id="mi-maestro">🏆 Contenido maestro</button></summary>
      <div class="mi-filtros" style="margin-top:8px;">
        <div class="mi-seg-ctrl" role="group" aria-label="Tipo de contenido">
          ${Object.entries(TIPOS_TABLA).map(([k, [txt]]) => `<button data-ctab-tipo="${k}" aria-pressed="${t.tipo === k}">${txt}</button>`).join('')}
        </div>
        <div class="mi-seg-ctrl" role="group" aria-label="Ordenar por">
          ${Object.entries(ORDENES_TABLA).map(([k, [txt]]) => `<button data-ctab-orden="${k}" aria-pressed="${t.orden === k}">${txt}</button>`).join('')}
        </div>
      </div>
      ${filtroPeriodo('tabla', t)}
      ${t.tipo === 'historias' && lista.length ? resumenHistorias(lista) : ''}
      ${lista.length && RANKING_TABLA[t.orden] ? `<p class="mi-ctab-ranking">🏅 Ranking de ${lista.length} ${lista.length === 1 ? 'pieza' : 'piezas'} por ${RANKING_TABLA[t.orden]}, de más a menos</p>` : ''}
      ${lista.length ? `<div class="mi-ctab">${lista.map((p, i) => {
        const m = p.metrics ?? {};
        const historia = p.media_type === 'STORY';
        const tipo = historia ? 'Historia' : p.media_type === 'REELS' ? 'Reel' : p.media_type === 'CAROUSEL_ALBUM' ? 'Carrusel' : 'Publicación';
        const valor = t.orden === 'alcance' ? [Number(m.reach ?? 0), 'Alcance']
          : t.orden === 'interacciones' ? [interaccionesDe(p), 'Interacciones'] : [vistasDe(p), 'Reproducciones'];
        return `
          <a class="mi-ctab-fila" href="${s((historia && p.archived_path ? p.thumbnail_url : p.permalink) ?? '#')}" target="_blank" rel="noopener noreferrer">
            <div class="mi-post-img mi-ctab-img" data-src="${s(p.thumbnail_url ?? '')}">${RANKING_TABLA[t.orden] ? `<span class="mi-ctab-rank${i < 3 ? ' top' : ''}">#${i + 1}</span>` : ''}</div>
            <div class="mi-ctab-centro">
              <div class="mi-ctab-texto"><span class="mi-ctab-tipo">${tipo}</span> ${s((p.caption ?? '').slice(0, 70))} <span class="mi-ctab-hace" title="${s(fechaHoraLarga(minutoLocal(p.published_at)))}">${s(t.periodo === 'rango' ? fechaHoraLarga(minutoLocal(p.published_at)) : hace(p.published_at))}</span></div>
              <div class="mi-ctab-cifras">
                ${historia ? '' : cifra('♡', 'Me gusta', m.likes)}
                ${historia ? '' : cifra('💬', 'Comentarios', m.comments)}
                ${cifra('➤', 'Compartidos', m.shares)}
                ${historia ? cifra('↩', 'Respuestas', m.replies) : cifra('🔖', 'Guardados', m.saved)}
              </div>
            </div>
            ${t.orden === 'todo'
              ? `<div class="mi-ctab-todo">${[[vistasDe(p), 'Reproducciones'], [Number(m.reach ?? 0), 'Alcance'], [interaccionesDe(p), 'Interacciones']]
                  .map(([v, txt]) => `<div class="mi-ctab-valor"><strong>${fmtCorto(v)}</strong><span>${txt}</span></div>`).join('')}</div>`
              : `<div class="mi-ctab-valor"><strong>${fmtCorto(valor[0])}</strong><span>${valor[1]}</span></div>`}
          </a>`;
      }).join('')}</div>` : '<p class="mi-rango">No hay contenido de este tipo en este periodo. Prueba con otro periodo o con «Todo el historial guardado».</p>'}
      <p class="mi-tile-nota" style="margin-top:6px;">Archivo de historias: MAHP revisa cada 2 horas, guarda una copia de la imagen y actualiza sus cifras mientras está publicada (24 h); después queda con la última cifra. En una historia, el clic abre la copia guardada. Fuente: Meta.</p>
    </details>`;
}

// Las miniaturas son URLs de Meta (dato externo): se asignan como
// propiedad del DOM, nunca interpoladas en un atributo src.
function cargarMiniaturas(cont) {
  cont.querySelectorAll('.mi-post-img[data-src]').forEach(div => {
    const url = div.dataset.src;
    if (!/^https:\/\//.test(url)) return;
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.onerror = () => img.remove();
    img.src = url;
    div.prepend(img);
  });
}

// ── Panel ──────────────────────────────────────────────────────
function enfoqueMaestro(cont, activo) {
  const tarjeta = cont.closest('.card');
  const pestana = cont.closest('.tab-panel');
  tarjeta?.classList.toggle('cm-card-activa', activo);
  pestana?.classList.toggle('cm-enfoque', activo);
}

function pintar() {
  const cont = document.getElementById(estado.idCont);
  if (!cont) return;
  // Escritorio "Contenido maestro" (v40): reemplaza el panel hasta "← Volver".
  // En modo enfoque se ocultan las demás tarjetas de la pestaña (canales,
  // campañas, seguidores…) y el título de esta: solo se ve el escritorio.
  enfoqueMaestro(cont, estado.vista === 'maestro');
  if (estado.vista === 'maestro') {
    cont.innerHTML = '<div id="cm-raiz"></div>';
    import('./contenidoMaestro.js')
      .then(m => m.renderContenidoMaestro(estado.supabase, Number(estado.companyId), cont.querySelector('#cm-raiz'), () => {
        estado.vista = 'panel';
        pintar();
        cont.querySelector('.mi-tabla-cont')?.scrollIntoView({ block: 'start' });
      }))
      .catch(e => { console.error('[contenidoMaestro]', e); estado.vista = 'panel'; pintar(); showToast('No se pudo abrir Contenido maestro', 'error'); });
    return;
  }
  const datos = estado.datos;
  const disponibles = Object.keys(CANALES).filter(c => datos?.[c] && Object.keys(datos[c]).length);
  if (!disponibles.length) {
    cont.innerHTML = `<div class="mi-vacio">
      <p>Todavía no hay estadísticas de Meta para esta empresa.</p>
      <p>Conecta la página en <strong>Social Hub → Conexiones sociales</strong> aceptando los permisos de estadísticas. Las cifras se cargan cada noche; también puedes pulsar <strong>Actualizar ahora</strong>.</p>
      <button class="mi-actualizar" id="mi-actualizar">↻ Actualizar ahora</button></div>`;
    cont.querySelector('#mi-actualizar')?.addEventListener('click', actualizarAhora);
    return;
  }
  const canales = estado.canal === 'ambos' ? disponibles : [estado.canal].filter(c => disponibles.includes(c));

  const ultima = Object.values(datos).flatMap(m => Object.values(m).flatMap(o => Object.keys(o))).sort().pop();
  cont.innerHTML = `
    <div class="mi-filtros">
      <div class="mi-seg-ctrl" role="group" aria-label="Red social">
        ${[['ambos', 'Ambas'], ...disponibles.map(c => [c, CANALES[c].nombre])].map(([v, t]) =>
          `<button data-canal="${v}" aria-pressed="${estado.canal === v}">${t}</button>`).join('')}
      </div>
      <div class="mi-seg-ctrl" role="group" aria-label="Periodo">
        ${[7, 30, 90].map(d => `<button data-dias="${d}" aria-pressed="${estado.dias === d}">${d} días</button>`).join('')}
      </div>
      <button class="mi-actualizar" id="mi-actualizar" title="Pedir a Meta las cifras más recientes">↻ Actualizar</button>
    </div>
    <p class="mi-rango">Del ${fechaCorta(rangoActual(estado.dias).desde)} al ${fechaCorta(rangoActual(estado.dias).hasta)} · datos hasta el ${ultima ? fechaCorta(ultima) : '—'} · fuente: Meta</p>
    ${canales.map(c => tarjetasCanal(datos, c)).join('')}
    <div class="mi-bloque">
      <h3>Visualizaciones por día</h3>
      ${graficaLineas(datos, canales)}
    </div>
    ${canales.includes('instagram') ? barrasTipo(datos) : ''}
    ${mejorContenido(canales)}
    ${tablaContenido(canales)}`;

  cont.querySelectorAll('[data-canal]').forEach(b => b.addEventListener('click', () => { estado.canal = b.dataset.canal; pintar(); }));
  cont.querySelectorAll('[data-dias]').forEach(b => b.addEventListener('click', () => { estado.dias = Number(b.dataset.dias); pintar(); }));
  cont.querySelector('#mi-actualizar')?.addEventListener('click', actualizarAhora);
  cont.querySelector('.mi-tabla-cont')?.addEventListener('toggle', e => { estado.tabla.abierta = e.target.open; });
  cont.querySelector('#mi-maestro')?.addEventListener('click', e => {
    e.preventDefault();   // está dentro del <summary>: que no despliegue la tabla
    estado.vista = 'maestro';
    pintar();
    cont.scrollIntoView({ block: 'start' });
  });
  cont.querySelectorAll('[data-ctab-tipo]').forEach(b => b.addEventListener('click', () => { estado.tabla.tipo = b.dataset.ctabTipo; pintar(); }));
  cont.querySelectorAll('[data-ctab-orden]').forEach(b => b.addEventListener('click', () => {
    estado.tabla.orden = b.dataset.ctabOrden;
    pintar();
  }));
  // Filtros de periodo (tabla de contenido y Mejor contenido), cada uno con su estado.
  cont.querySelectorAll('[data-periodo]').forEach(sel => sel.addEventListener('change', () => {
    const f = estado[sel.dataset.periodo];
    const anterior = f.periodo;
    f.periodo = sel.value;
    if (sel.value === 'rango') prellenarRango(f, anterior);
    pintar();
  }));
  cont.querySelectorAll('[data-periodo-fecha]').forEach(i => i.addEventListener('change', () => { estado[i.dataset.periodoFecha][i.dataset.campo] = i.value; pintar(); }));
  cont.querySelectorAll('[data-periodo-reset]').forEach(b => b.addEventListener('click', () => {
    Object.assign(estado[b.dataset.periodoReset], { periodo: PERIODO_INICIAL[b.dataset.periodoReset], desde: '', hasta: '' });
    pintar();
  }));
  activarCruz(cont, datos, canales);
  cargarMiniaturas(cont);
}

async function actualizarAhora() {
  const btn = document.getElementById('mi-actualizar');
  if (btn) { btn.disabled = true; btn.textContent = '↻ Actualizando…'; }
  const { data, error } = await estado.supabase.functions.invoke('meta-insights', {
    body: { company_id: Number(estado.companyId) },
  });
  if (error || data?.error) {
    let detalle = data?.error;
    if (!detalle && error?.context?.json) { try { detalle = (await error.context.json())?.error; } catch { /* sin cuerpo */ } }
    showToast(detalle || 'No se pudieron actualizar las estadísticas', 'error');
    if (btn) { btn.disabled = false; btn.textContent = '↻ Actualizar'; }
    return;
  }
  const errores = (data?.resultados ?? []).flatMap(r => r.errores ?? []);
  showToast(errores.length ? 'Actualizado con avisos de Meta (revisa la conexión)' : 'Estadísticas actualizadas', errores.length ? 'error' : 'ok');
  await recargar();
}

async function recargar() {
  try {
    [estado.datos, estado.contenido] = await Promise.all([
      cargarDatos(estado.supabase, estado.companyId),
      cargarContenido(estado.supabase, estado.companyId),
    ]);
    pintar();
  } catch (e) {
    console.error('[metaInsights]', e);
    const cont = document.getElementById(estado.idCont);
    if (cont) cont.innerHTML = '<p class="mi-vacio">No se pudieron cargar las estadísticas de Meta.</p>';
  }
}

export async function renderPanelMetaInsights(supabase, companyId, idContenedor) {
  Object.assign(estado, { supabase, companyId, idCont: idContenedor });
  const cont = document.getElementById(idContenedor);
  if (!cont) return;
  cont.innerHTML = '<div class="skeleton skeleton-line mid"></div>';
  await recargar();
}
