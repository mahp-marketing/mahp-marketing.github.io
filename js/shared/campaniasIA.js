// ✨ Campañas con IA (v60 → v61): investigación de mercado, sugerencias y
// prompt estratégico para "Nueva campaña". Usa la Edge Function
// campanas-ia (Claude, mismo motor y presupuesto que el resto de la IA).
// v61 (PO 2026-12-09): las sugerencias salen de una investigación de
// mercado con búsqueda web y fuentes verificadas; se genera por pasos en
// segundo plano y aquí se muestra su avance y el informe completo.
// No guarda campañas: "Usar este prompt" copia el texto al campo Objetivo y
// la campaña se crea, como siempre, con "Crear campaña".
import { sHtml as s, showToast, showConfirm } from '../ui.js';

const PASOS = ['Panorama general', 'Campañas más exitosas', 'Comparativa por canal', 'Campañas con mejor ROI', 'Estrategias por objetivo',
  'Tendencias', 'Aplicación local', 'Conclusiones ejecutivas', 'Resumen para las sugerencias'];
const RENOVAR_CADA_DIAS = 30;   // PO 2026-12-09: no vence; se renueva una vez cada 30 días
const ATORADA_MS = 6 * 60_000;
const SONDEO_MS = 6000;

// v62: motor de estrategias del RSIS (restaurantes, cafeterías y bares). Mismas claves que
// supabase/functions/_shared/ai/estrategias.ts; vacío = el servidor usa ventas / bajo.
const OBJETIVOS = {
  ventas: 'Aumentar ventas', trafico: 'Más visitas al restaurante', reservas: 'Generar reservas', pedidos: 'Incrementar pedidos',
  posicionamiento: 'Posicionamiento local', seguidores: 'Ganar seguidores', fidelizar: 'Fidelizar clientes',
  ticket: 'Subir el ticket promedio', recomendaciones: 'Generar recomendaciones', frecuencia: 'Que vuelvan más seguido',
};
const PRESUPUESTOS = { bajo: 'Bajo (menos de $3,000/mes)', medio: 'Medio ($3,000–$15,000/mes)', alto: 'Alto (más de $15,000/mes)' };

const est = {
  sb: null, companyId: null, el: null,
  ultima: null, lista: null, pidiendoInv: false, informeAbierto: false, secAbiertas: new Set(), sondeo: null,
  sugerencias: [], elegida: null, prompt: '', cargandoSug: false, cargandoPrompt: false, turno: 0,
  objetivo: '', objetivoTexto: '', presupuesto: '', motor: null,   // objetivo 'otro' = lo escribe el negocio
    // motor: null = aún no se sabe; false = el giro no es de alimentos
};

export async function renderCampaniasIA(supabase, companyId, contenedorId) {
  const el = document.getElementById(contenedorId);
  if (!el) return;
  Object.assign(est, { sb: supabase, companyId: Number(companyId), el });
  if (!el.dataset.enlazado) {
    el.addEventListener('click', clic);
    el.addEventListener('change', cambio);
    el.addEventListener('input', e => {
      if (e.target.id === 'ciaPrompt') est.prompt = e.target.value;
      if (e.target.id === 'ciaObjetivoTexto') est.objetivoTexto = e.target.value;
    });
    // "toggle" no burbujea: se escucha en captura para recordar si el informe está abierto.
    el.addEventListener('toggle', e => { if (e.target.id === 'ciaInforme') est.informeAbierto = e.target.open;
      const n = e.target.dataset?.sec;
      if (n != null) { e.target.open ? est.secAbiertas.add(n) : est.secAbiertas.delete(n); }
    }, true);
    el.dataset.enlazado = '1';
  }
  pintar();
  await cargarInvestigacion();
}

async function invocar(cuerpo) {
  const { data, error } = await est.sb.functions.invoke('campanas-ia', { body: { ...cuerpo, company_id: est.companyId } });
  if (!error) return data;
  let msg = 'No se pudo conectar con la IA. Intenta de nuevo.';
  try { const r = await error.context?.json?.(); if (r?.error) msg = r.error; } catch { /* sin cuerpo */ }
  throw new Error(msg);
}

// ── Investigación ────────────────────────────────────────────────
const diasDesde = iso => (Date.now() - Date.parse(iso)) / 86_400_000;
const fecha = iso => new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' });

async function cargarInvestigacion() {
  const { data, error } = await est.sb.from('campaign_research')
    .select('id, status, paso, total, trabajando, secciones, resumen, giro, ciudad, error, created_at, updated_at, completed_at')
    .eq('company_id', est.companyId).order('created_at', { ascending: false }).limit(5);
  if (error) { console.warn('[campaniasIA]', error.message); return; }
  const antes = est.ultima;
  est.ultima = data?.[0] ?? null;
  est.lista = (data ?? []).find(r => r.status === 'lista') ?? null;
  if (antes?.status === 'generando' && est.ultima?.id === antes.id) {
    if (est.ultima.status === 'lista') showToast('Investigación de mercado lista: ya puedes generar sugerencias');
    else if (est.ultima.status === 'error') showToast(`La investigación se detuvo: ${est.ultima.error ?? 'error'}`, 'error');
  }
  programarSondeo();
  // Mientras solo avanza el porcentaje se repinta únicamente su cuadro (no se toca el prompt que se esté editando).
  const cambioEstado = !antes || antes.id !== est.ultima?.id || antes.status !== est.ultima?.status;
  if (cambioEstado || !pintarInvestigacion()) pintar();
}

function pintarInvestigacion() {
  const parte = est.el?.querySelector('[data-parte="inv"]');
  if (!parte) return false;
  parte.innerHTML = cuadroInvestigacion();
  return true;
}

function programarSondeo() {
  clearTimeout(est.sondeo);
  if (est.ultima?.status === 'generando' || traduciendo()) est.sondeo = setTimeout(cargarInvestigacion, SONDEO_MS);
}

async function investigar() {
  if (est.lista && !(await showConfirm('Se hará una investigación nueva con búsqueda web (tarda unos minutos y usa presupuesto de IA). ¿Continuar?'))) return;
  est.pidiendoInv = true;
  pintar();
  try {
    await invocar({ action: 'investigar' });
    showToast('Investigación iniciada: puedes seguir trabajando, aquí verás el avance');
  } catch (e) {
    showToast(e.message, 'error');
  }
  est.pidiendoInv = false;
  await cargarInvestigacion();
}

// ── Idioma: informes hechos antes de la regla del idioma (PO 2026-12-09) ──
// Una sección sin "traducida" (true/false) aún no se revisó; -1 = traduciendo.
const sinRevisar = l => (Array.isArray(l?.secciones) ? l.secciones : []).some(x => typeof x.traducida !== 'boolean');
const traduciendo = () => est.lista?.trabajando === -1 && Date.now() - Date.parse(est.lista.updated_at) < ATORADA_MS;

async function traducir() {
  try {
    await invocar({ action: 'traducir', id: est.lista.id });
    showToast('Traduciendo el informe: tarda uno o dos minutos');
  } catch (e) {
    showToast(e.message, 'error');
  }
  await cargarInvestigacion();
}

async function reanudar() {
  try {
    await invocar({ action: 'continuar', id: est.ultima.id });
    showToast('Continuando la investigación…');
  } catch (e) {
    showToast(e.message, 'error');
  }
  await cargarInvestigacion();
}

function cuadroInvestigacion() {
  const u = est.ultima, l = est.lista;
  const generando = u?.status === 'generando';
  const atorada = generando && Date.now() - Date.parse(u.updated_at) > ATORADA_MS;
  const puedeRenovar = !l || diasDesde(l.created_at) >= RENOVAR_CADA_DIAS;
  const cuandoRenovar = l ? fecha(new Date(Date.parse(l.created_at) + RENOVAR_CADA_DIAS * 86_400_000).toISOString()) : '';
  let estado = '';
  if (generando) {
    const pct = Math.round(100 * (u.paso ?? 0) / (u.total || PASOS.length));
    estado = `<div class="cia-progreso" role="status">
      <p class="mi-rango" style="margin:0;">⏳ Investigando: <strong>${s(PASOS[u.paso] ?? 'terminando')}</strong> (${(u.paso ?? 0) + 1} de ${u.total || PASOS.length}). Tarda unos minutos; puedes salir y volver.</p>
      <div class="cia-barra"><span style="width:${pct}%"></span></div>
      ${atorada ? '<p class="mi-tile-nota hash-aviso">Parece detenida. <button type="button" class="pred-link" data-cia="reanudar">Reanudar</button></p>' : ''}
    </div>`;
  } else if (u?.status === 'error') {
    estado = `<p class="mi-tile-nota hash-aviso">⚠️ La última investigación se detuvo en «${s(PASOS[u.paso] ?? 'el final')}»: ${s(u.error ?? 'error')}
      <button type="button" class="pred-link" data-cia="reanudar">Reintentar desde ahí</button> (lo ya investigado no se vuelve a cobrar)</p>`;
  }
  const boton = generando ? '' : (puedeRenovar
    ? `<button type="button" class="btn-auto cia-btn" data-cia="investigar" ${est.pidiendoInv ? 'disabled' : ''}>${est.pidiendoInv ? '⏳ Iniciando…' : l ? '↻ Renovar investigación' : '📊 Generar investigación'}</button>`
    : '');
  return `<section class="cia-cuadro" aria-labelledby="cia-t0">
    <div class="cia-cab"><h2 id="cia-t0">📊 Investigación de mercado</h2>${boton}</div>
    <p class="mi-tile-nota">Investigación con búsqueda web de las campañas que mejor funcionan para tu giro y tu ciudad: casos reales, canales, ROI, tendencias y un plan de 90 días. Cada dato lleva su fuente; lo que no la tiene se marca "(estimación)". Las sugerencias salen de aquí.</p>
    ${estado}
    ${l ? informe(l, puedeRenovar, cuandoRenovar) : !generando ? '<p class="mi-rango">Aún no hay investigación. Genérala para recibir sugerencias de campaña (tarda unos minutos y usa presupuesto de IA).</p>' : ''}
  </section>`;
}

function informe(l, puedeRenovar, cuandoRenovar) {
  const secciones = Array.isArray(l.secciones) ? l.secciones : [];
  const fuentes = new Set(secciones.flatMap(x => (x.fuentes ?? []).map(f => f.url)));
  const quitadas = secciones.reduce((a, x) => a + (x.quitadas ?? 0), 0);
  return `<p class="mi-tile-nota">
      ${s(l.giro ?? '')}${l.ciudad ? ` · ${s(l.ciudad)}` : ''} · ${s(fecha(l.completed_at ?? l.created_at))} · ${fuentes.size} fuentes verificadas
      ${!puedeRenovar ? ` · se puede renovar el ${s(cuandoRenovar)}` : ''}
    </p>
    ${resumenInforme(l, secciones)}
    ${indiceInforme(secciones)}
    <details class="cia-informe" id="ciaInforme" ${est.informeAbierto ? 'open' : ''}>
      <summary>Ver informe completo</summary>
      <p class="cia-leyenda"><span><a class="cia-muestra">Enlace ✓</a> dato con fuente verificada</span> <span><mark class="cia-estim">(estimación)</mark> sin fuente: tómalo como referencia</span>
        <button type="button" class="pred-link" data-cia="abrir-todo">Abrir todo</button> <button type="button" class="pred-link" data-cia="cerrar-todo">Cerrar todo</button></p>
      ${traduciendo() ? '<p class="mi-rango" role="status">⏳ Traduciendo el informe al español…</p>'
        : sinRevisar(l) ? `<p class="mi-tile-nota hash-aviso">Este informe tiene fragmentos en inglés citados de sus fuentes.
          <button type="button" class="pred-link" data-cia="traducir">🌐 Traducir al español</button></p>` : ''}
      <p class="mi-tile-nota">Los términos en inglés sin traducción habitual se dejan igual y se ven <u>subrayados</u>.</p>
      ${quitadas ? `<p class="mi-tile-nota">${quitadas} dato(s) sin fuente verificable se marcaron como "(estimación)".</p>` : ''}
      ${secciones.map((x, i) => `<details class="cia-seccion" id="cia-sec-${i}" data-sec="${i}" ${est.secAbiertas.has(String(i)) ? 'open' : ''}>
        <summary><span class="cia-sec-t">${esc(tituloSeccion(x, i))}</span>${conteo(x)}</summary>
        ${marcarEstimaciones(mdAHtml(sinTitulo(x.markdown)))}
        ${(x.fuentes ?? []).length ? `<details class="cia-fuentes"><summary>Fuentes (${x.fuentes.length})</summary><ol>${x.fuentes.map(f =>
          `<li>${enlace(f.url, f.title || f.url)}</li>`).join('')}</ol></details>` : ''}
      </details>`).join('')}
    </details>`;
}

// ── Recorrido del informe (rediseño 2026-12-15) ──────────────────
// Solo cambia cómo se muestra: el texto y las fuentes son los guardados.
// El servidor quita los enlaces que la búsqueda no devolvió, así que un
// enlace = fuente verificada; "(estimación)" = dato sin fuente.
const RE_ESTIM = /\((?:estimaci[oó]n|estimaciones|estimad[oa]s?|fuente no verificada)[^()<>]{0,80}\)/gi;
const RE_TITULO = /^\s*#{1,4}\s+(.+?)\s*(?:\n|$)/;

const tituloSeccion = (x, i) => String(x.titulo || RE_TITULO.exec(x.markdown ?? '')?.[1] || `Sección ${i + 1}`).replace(/\*\*|\+\+/g, '');
const sinTitulo = md => String(md ?? '').replace(/\r\n/g, '\n').replace(RE_TITULO, '');
/** Resalta las estimaciones solo en el texto, nunca dentro de una etiqueta HTML. */
const marcarEstimaciones = html => html.split(/(<[^>]+>)/).map((t, i) => (i % 2 ? t : t.replace(RE_ESTIM, '<mark class="cia-estim">$&</mark>'))).join('');

function conteo(x) {
  const f = (x.fuentes ?? []).length, e = (String(x.markdown ?? '').match(RE_ESTIM) ?? []).length;
  return `<span class="cia-conteo">${f ? `<span class="badge badge-green">✓ ${f} ${f === 1 ? 'fuente' : 'fuentes'}</span>` : ''}${e ? `<span class="badge badge-amber">${e} ${e === 1 ? 'estimación' : 'estimaciones'}</span>` : ''}</span>`;
}

/** Puntos de la lista que sigue al título "Recomendaciones…" (texto literal del informe). */
export function recomendacionesDe(secciones, max = 5) {
  for (const x of [...secciones].reverse()) {
    const lineas = String(x.markdown ?? '').replace(/\r\n/g, '\n').split('\n');
    const ini = lineas.findIndex(l => /^\s*(#{2,6}\s|\*\*).*recomendaci/i.test(l));
    if (ini < 0) continue;
    const out = [];
    for (const l of lineas.slice(ini + 1)) {
      if (/^#{1,6}\s/.test(l)) { if (out.length) break; continue; }
      const m = /^(?:[-*]|\d+[.)])\s+(.+)$/.exec(l);   // solo primer nivel
      if (m) out.push(m[1]);
      if (out.length === max) break;
    }
    if (out.length) return out;
  }
  return [];
}

function resumenInforme(l, secciones) {
  const top = (Array.isArray(l.resumen) ? l.resumen : []).filter(c => c?.nombre)
    .sort((a, b) => (a.efectividad_rank || 99) - (b.efectividad_rank || 99)).slice(0, 3);
  const recs = recomendacionesDe(secciones);
  if (!top.length && !recs.length) return '';
  return `<div class="cia-resumen">
    ${top.length ? `<div><h3>Hallazgos clave: lo que mejor funciona</h3><ol class="cia-top">${top.map(c => `<li>
      <strong>${esc(c.nombre)}</strong>${c.canal ? ` <span class="badge">${esc(c.canal)}</span>` : ''}
      <p>${esc(c.descripcion ?? '')}</p>
      <small>${/^https?:/i.test(c.fuente_url ?? '') ? `<span class="cia-verif">✓ ${enlace(c.fuente_url, 'Fuente verificada')}</span>` : '<mark class="cia-estim">Sin fuente enlazada</mark>'}${c.roi_rank ? ` · ROI #${Number(c.roi_rank)}` : ''}</small></li>`).join('')}</ol></div>` : ''}
    ${recs.length ? `<div><h3>Recomendaciones principales</h3><ul class="cia-recs">${recs.map(t => `<li>${marcarEstimaciones(enLinea(t))}</li>`).join('')}</ul></div>` : ''}
  </div>`;
}

const indiceInforme = secciones => (secciones.length < 2 ? '' : `<nav class="cia-indice" aria-label="Secciones del informe"><span>Ir a:</span>${
  secciones.map((x, i) => `<button type="button" data-cia="ir-seccion" data-n="${i}">${esc(tituloSeccion(x, i))}</button>`).join('')}</nav>`);

function irASeccion(n) {
  const informe = est.el.querySelector('#ciaInforme'), sec = est.el.querySelector(`#cia-sec-${n}`);
  if (!sec) return;
  informe.open = true;
  sec.open = true;
  sec.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  sec.querySelector('summary').focus({ preventScroll: true });
}

// ── Markdown mínimo y seguro (el texto se escapa antes de dar formato) ──
const esc = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function enlace(url, texto) {
  const u = String(url ?? '');
  if (!/^https?:\/\//i.test(u)) return esc(texto);
  return `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(texto)}</a>`;
}
function enLinea(t) {
  // Se separan los enlaces antes de escapar para no romper sus URLs.
  const partes = [];
  let resto = String(t ?? ''), m;
  const re = /\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)/;
  while ((m = re.exec(resto))) {
    partes.push(formato(esc(resto.slice(0, m.index))), enlace(m[2], m[1]));
    resto = resto.slice(m.index + m[0].length);
  }
  partes.push(formato(esc(resto)));
  return partes.join('');
}
// ++término++ = término en inglés sin traducción habitual: se muestra subrayado.
const formato = h => h.replace(/\+\+([^+\n]{1,60})\+\+/g, '<u class="cia-en" lang="en">$1</u>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');

export function mdAHtml(md) {
  const lineas = String(md ?? '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;
  const celdas = l => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
  while (i < lineas.length) {
    const l = lineas[i];
    if (!l.trim()) { i++; continue; }
    if (/^\s*\|/.test(l) && i + 1 < lineas.length && /^\s*\|?\s*:?-{2,}/.test(lineas[i + 1])) {
      const cab = celdas(l);
      i += 2;
      const filas = [];
      while (i < lineas.length && /^\s*\|/.test(lineas[i])) filas.push(celdas(lineas[i++]));
      out.push(`<div class="cia-tabla"><table class="tabla"><thead><tr>${cab.map(c => `<th>${enLinea(c)}</th>`).join('')}</tr></thead><tbody>${
        filas.map(f => `<tr>${f.map(c => `<td>${enLinea(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(l);
    if (h) { const n = Math.min(6, h[1].length + 2); out.push(`<h${n}>${enLinea(h[2])}</h${n}>`); i++; continue; }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(l)) { out.push('<hr>'); i++; continue; }
    if (/^\s*[-*]\s+/.test(l)) {
      const items = [];
      while (i < lineas.length && /^\s*[-*]\s+/.test(lineas[i])) items.push(lineas[i++].replace(/^\s*[-*]\s+/, ''));
      out.push(`<ul>${items.map(x => `<li>${enLinea(x)}</li>`).join('')}</ul>`);
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(l)) {
      const items = [];
      while (i < lineas.length && /^\s*\d+[.)]\s+/.test(lineas[i])) items.push(lineas[i++].replace(/^\s*\d+[.)]\s+/, ''));
      out.push(`<ol>${items.map(x => `<li>${enLinea(x)}</li>`).join('')}</ol>`);
      continue;
    }
    const parrafo = [];
    while (i < lineas.length && lineas[i].trim() && !/^(#{1,4}\s|\s*\||\s*[-*]\s+|\s*\d+[.)]\s+|\s*-{3,}\s*$)/.test(lineas[i])) parrafo.push(lineas[i++]);
    if (!parrafo.length) parrafo.push(lineas[i++]);
    out.push(`<p>${parrafo.map(enLinea).join('<br>')}</p>`);
  }
  return out.join('');
}

// ── Sugerencias y prompt ─────────────────────────────────────────
function pintar() {
  if (!est.el) return;
  const sug = est.sugerencias;
  const lista = Boolean(est.lista);
  const cuadro1 = `<section class="cia-cuadro" aria-labelledby="cia-t1">
    <div class="cia-cab">
      <h2 id="cia-t1">✨ Sugerencias de campañas con IA</h2>
      ${lista ? `<button type="button" class="btn-auto cia-btn" data-cia="sugerir" ${est.cargandoSug ? 'disabled' : ''}>
        ${est.cargandoSug ? '⏳ Generando…' : sug.length ? '↻ Otras ideas' : '✨ Generar sugerencias'}</button>` : ''}
    </div>
    <p class="mi-tile-nota">${lista
      ? 'Ideas basadas en tu investigación de mercado (efectividad y ROI), tu ciudad, la temporada y tu "Información para la IA". Elige una para preparar su prompt estratégico.'
      : 'Las sugerencias salen de la investigación de mercado: genérala primero (arriba).'}</p>
    ${lista && est.motor === false ? `<div class="cia-motor">${campoObjetivoTexto('Objetivo específico (opcional)')}</div>` : ''}
    ${lista && est.motor !== false ? `<div class="cia-motor">
      <label>Objetivo
        <select id="ciaObjetivo" ${est.cargandoSug ? 'disabled' : ''}>
          <option value="">Aumentar ventas (predeterminado)</option>
          ${Object.entries(OBJETIVOS).filter(([k]) => k !== 'ventas').map(([k, v]) => `<option value="${k}" ${est.objetivo === k ? 'selected' : ''}>${s(v)}</option>`).join('')}
          <option value="otro" ${est.objetivo === 'otro' ? 'selected' : ''}>✍️ Escribir mi objetivo…</option>
        </select></label>
      <label>Presupuesto
        <select id="ciaPresupuesto" ${est.cargandoSug ? 'disabled' : ''}>
          <option value="">Bajo (predeterminado)</option>
          ${Object.entries(PRESUPUESTOS).filter(([k]) => k !== 'bajo').map(([k, v]) => `<option value="${k}" ${est.presupuesto === k ? 'selected' : ''}>${s(v)}</option>`).join('')}
        </select></label>
      ${est.objetivo === 'otro' ? campoObjetivoTexto('Tu objetivo') : ''}
      <p class="mi-tile-nota">Para restaurantes, cafeterías y bares, el motor de estrategias elige las 3 mejores para tu objetivo, presupuesto y temporada, y las ideas se construyen sobre ellas. Las puntuaciones son estimaciones.</p>
    </div>` : ''}
    ${est.cargandoSug ? '<p class="mi-rango">⏳ Pensando ideas para tu negocio…</p>' : ''}
    ${!est.cargandoSug && sug.length ? `<div class="cia-opciones" role="radiogroup" aria-label="Sugerencias de campaña">
      ${sug.map((x, i) => `<label class="cia-opcion${est.elegida === i ? ' cia-elegida' : ''}">
        <input type="radio" name="cia-sugerencia" value="${i}" ${est.elegida === i ? 'checked' : ''} ${est.cargandoPrompt ? 'disabled' : ''}>
        <span class="cia-texto">
          <strong>${s(x.nombre)}</strong>
          <span class="cia-insignias">
            ${x.temporada ? `<span class="badge badge-amber">${s(x.temporada)}</span>` : ''}
            ${x.canal ? `<span class="badge">${s(x.canal)}</span>` : ''}
            ${x.efectividad_rank ? `<span class="badge badge-green" title="Lugar en el ranking de efectividad de tu investigación">📈 Efectividad #${Number(x.efectividad_rank)}</span>` : ''}
            ${x.roi_rank ? `<span class="badge badge-green" title="Lugar en el ranking de ROI de tu investigación">💰 ROI #${Number(x.roi_rank)}</span>` : ''}
            ${x.estrategia_id ? `<span class="badge badge-blue" title="${esc((x.estrategia_razones ?? []).join(' · ') || 'Estrategia recomendada por el motor')}">🧭 ${s(x.estrategia_nombre)} · ${Number(x.estrategia_puntuacion)} pts</span>` : ''}
          </span>
          <span class="cia-obj">🎯 ${s(x.objetivo)}</span>
          <span class="cia-porque">💡 ${s(x.por_que)}</span>
          ${x.basada_en ? `<span class="cia-base">Basada en: ${s(x.basada_en)}${x.fuente_url ? ` · ${enlace(x.fuente_url, 'Fuente ↗')}` : ''}</span>` : ''}
        </span>
      </label>`).join('')}
    </div>` : ''}
  </section>`;

  const elegida = est.elegida != null ? sug[est.elegida] : null;
  const cuadro2 = !elegida ? '' : `<section class="cia-cuadro" aria-labelledby="cia-t2">
    <div class="cia-cab">
      <h2 id="cia-t2">📝 Prompt estratégico de la campaña</h2>
      ${est.prompt && !est.cargandoPrompt ? '<button type="button" class="mi-actualizar" data-cia="regenerar" title="Escribirlo de nuevo">↻ De nuevo</button>' : ''}
    </div>
    <p class="mi-tile-nota">Para: <strong>${s(elegida.nombre)}</strong></p>
    ${est.cargandoPrompt
      ? '<p class="mi-rango">⏳ Generando el prompt estratégico… puede tardar hasta un minuto.</p>'
      : est.prompt ? `
        <textarea id="ciaPrompt" rows="14" maxlength="10000" style="resize:vertical;" aria-label="Prompt estratégico (editable)"></textarea>
        <div class="cia-acciones">
          <button type="button" class="btn-auto cia-btn" data-cia="usar">📋 Usar este prompt</button>
        </div>
        <p class="mi-tile-nota">Puedes editarlo. Lo que esté entre [corchetes] complétalo tú. No se guarda nada hasta que des "Crear campaña".</p>`
      : '<p class="mi-rango">No se generó el prompt. <button type="button" class="pred-link" data-cia="regenerar">Reintentar</button></p>'}
  </section>`;

  est.el.innerHTML = `<div data-parte="inv">${cuadroInvestigacion()}</div>${cuadro1}${cuadro2}`;
  const area = est.el.querySelector('#ciaPrompt');
  if (area) area.value = est.prompt;   // por .value: el texto nunca se interpreta como HTML
  const obj = est.el.querySelector('#ciaObjetivoTexto');
  if (obj) obj.value = est.objetivoTexto;
}

// Objetivo escrito por el negocio (PO 2026-12-09).
function campoObjetivoTexto(etiqueta) {
  return `<label class="cia-objetivo-texto">${s(etiqueta)}
      <input id="ciaObjetivoTexto" type="text" maxlength="200"
        placeholder="Ej. llenar el local los martes, más reseñas en Google, vender el nuevo aguachile" ${est.cargandoSug ? 'disabled' : ''}>
    </label>`;
}

async function sugerir() {
  const texto = est.objetivoTexto.replace(/\s+/g, ' ').trim();
  const escrito = est.objetivo === 'otro' || (est.motor === false && texto);
  if (escrito && (texto.length < 3 || /[<>{}]/.test(texto))) {
    showToast('Escribe tu objetivo (de 3 a 200 caracteres)', 'error');
    est.el.querySelector('#ciaObjetivoTexto')?.focus();
    return;
  }
  est.cargandoSug = true;
  est.cargandoPrompt = false;
  est.elegida = null;
  est.prompt = '';
  est.turno++;
  pintar();
  try {
    const r = await invocar({ action: 'sugerir', objetivo: escrito ? 'otro' : (est.objetivo || undefined),
      objetivo_texto: escrito ? texto : undefined, presupuesto: est.presupuesto || undefined });
    est.sugerencias = r?.sugerencias ?? [];
    if (typeof r?.motor === 'boolean') est.motor = r.motor;
    if (!est.sugerencias.length) showToast('La IA no dio sugerencias. Intenta de nuevo.', 'error');
  } catch (e) {
    showToast(e.message, 'error');
  }
  est.cargandoSug = false;
  pintar();
}

async function generarPrompt() {
  const x = est.sugerencias[est.elegida];
  if (!x) return;
  const turno = ++est.turno;
  est.cargandoPrompt = true;
  est.prompt = '';
  pintar();
  try {
    const r = await invocar({ action: 'prompt', sugerencia: x });
    if (turno !== est.turno) return;   // el usuario pidió otra cosa mientras tanto
    est.prompt = r?.prompt ?? '';
  } catch (e) {
    if (turno !== est.turno) return;
    showToast(e.message, 'error');
  }
  est.cargandoPrompt = false;
  pintar();
}

async function usarPrompt() {
  const texto = (est.el.querySelector('#ciaPrompt')?.value ?? est.prompt).trim();
  if (!texto) { showToast('El prompt está vacío', 'error'); return; }
  const objetivo = document.getElementById('objetivoCampania');
  const nombre = document.getElementById('nombreCampania');
  if (!objetivo) return;
  if (objetivo.value.trim() && objetivo.value.trim() !== texto
      && !(await showConfirm('El campo Objetivo ya tiene texto. ¿Reemplazarlo por este prompt?'))) return;
  objetivo.value = texto.slice(0, 10000);
  const sug = est.sugerencias[est.elegida];
  if (nombre && !nombre.value.trim() && sug) nombre.value = sug.nombre;
  showToast('Prompt copiado en Objetivo: ajusta nombre y fechas y da "Crear campaña"');
  (nombre ?? objetivo).scrollIntoView({ behavior: 'smooth', block: 'center' });
  (nombre ?? objetivo).focus({ preventScroll: true });
}

async function clic(e) {
  const b = e.target.closest('[data-cia]');
  if (!b || b.disabled) return;
  if (b.dataset.cia === 'investigar') await investigar();
  else if (b.dataset.cia === 'reanudar') await reanudar();
  else if (b.dataset.cia === 'traducir') await traducir();
  else if (b.dataset.cia === 'sugerir') await sugerir();
  else if (b.dataset.cia === 'regenerar') await generarPrompt();
  else if (b.dataset.cia === 'usar') await usarPrompt();
  else if (b.dataset.cia === 'ir-seccion') irASeccion(Number(b.dataset.n));
  else if (b.dataset.cia === 'abrir-todo' || b.dataset.cia === 'cerrar-todo') {
    est.el.querySelectorAll('details[data-sec]').forEach(d => { d.open = b.dataset.cia === 'abrir-todo'; });
  }
}

async function cambio(e) {
  if (e.target.id === 'ciaObjetivo') {
    est.objetivo = e.target.value;
    pintar();   // muestra u oculta el campo para escribir el objetivo
    if (est.objetivo === 'otro') est.el.querySelector('#ciaObjetivoTexto')?.focus();
    return;
  }
  if (e.target.id === 'ciaPresupuesto') { est.presupuesto = e.target.value; return; }
  if (e.target.name !== 'cia-sugerencia') return;
  est.elegida = Number(e.target.value);
  await generarPrompt();
}
