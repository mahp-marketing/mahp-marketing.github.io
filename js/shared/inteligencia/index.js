// 🧠 Inteligencia (RFC-006, v77): el cerebro estratégico de la empresa.
// Vistas: 🎯 Asesor · 📊 Qué funciona · ✨ Marca · 🧠 Auditoría · 🚀 Competencia.
// Solo administrador y director (la pestaña vive en empresa.html y RLS
// lo exige). Las cifras las calcula la Edge Function "inteligencia" con
// código; la IA explica y recomienda, con nivel de evidencia (PO 2026-12-13).
// Recibe el cliente de Supabase de la página (patrón de js/shared/).
import { showToast } from '../../ui.js';
import { ctx as cxCtx, esc, fechaHora, mdSeguro } from '../contenidoIA/comun.js';
import { PREGUNTAS, SECCION, evidencia, barra, tarjetaScore, sparkline, mapaPosicionamiento } from './piezas.js';

let sb = null, companyId = null, perfil = null, raiz = null, vista = 'asesor', tipoPlan = 'semanal', sondeo = null;

const VISTAS = {
  asesor: { nombre: 'Asesor', icono: '🎯' },
  memoria: { nombre: 'Qué funciona', icono: '📊' },
  marca: { nombre: 'Marca', icono: '✨' },
  auditoria: { nombre: 'Auditoría', icono: '🧠' },
  competencia: { nombre: 'Competencia', icono: '🚀' },
};

// 📸 Perfil de Instagram: se lee en vivo; 5 min en memoria para no repetir la consulta en cada repintado.
let perfilIG = null;   // { cid, t, datos }

export async function renderInteligencia(supabase, cid, p, idCont) {
  sb = supabase; companyId = Number(cid); perfil = p;
  raiz = document.getElementById(idCont);
  if (!raiz) return;
  if (!raiz.dataset.montado) {
    raiz.dataset.montado = '1';
    raiz.innerHTML = `
      <div class="ig">
        <div class="ig-top"><div><h2>🧠 Inteligencia</h2><span class="cx-mute">Tu consultor de marketing: entiende tu marca, tu mercado y tu competencia, y te dice qué hacer.</span></div></div>
        <nav class="cx-nav" role="tablist">${Object.entries(VISTAS).map(([k, v]) => `<button type="button" role="tab" data-ig-vista="${k}">${v.icono} ${v.nombre}</button>`).join('')}</nav>
        <div id="ig-cuerpo"></div>
      </div>`;
    raiz.addEventListener('click', e => { const b = e.target.closest('[data-ig-vista]'); if (b) irA(b.dataset.igVista); });
  }
  irA(vista);
}

async function invocar(body) {
  const { data, error } = await sb.functions.invoke('inteligencia', { body: { ...body, company_id: companyId } });
  if (!error) return data;
  let msg = 'No se pudo conectar con la IA. Intenta de nuevo.';
  try { const r = await error.context?.json?.(); if (r?.error) msg = r.error; } catch { /* sin cuerpo */ }
  throw new Error(msg);
}

async function irA(v) {
  if (!VISTAS[v]) v = 'asesor';
  vista = v;
  clearTimeout(sondeo);
  raiz.querySelectorAll('[data-ig-vista]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.igVista === v)));
  const cuerpo = raiz.querySelector('#ig-cuerpo');
  cuerpo.innerHTML = '<div class="skeleton skeleton-line mid"></div><div class="skeleton skeleton-line"></div>';
  const el = document.createElement('div');
  el.className = `ig-vista ig-vista-${v}`;
  try {
    if (v === 'marca') {
      Object.assign(cxCtx, { sb, companyId, perfil, rol: perfil?.role ?? null });
      const m = await import('../contenidoIA/marca.js');
      cuerpo.replaceChildren(el);
      await m.render(el);
      return;
    }
    cuerpo.replaceChildren(el);
    await ({ asesor, memoria, auditoria, competencia })[v](el);
  } catch (e) {
    console.error('[inteligencia]', v, e);
    cuerpo.innerHTML = `<p class="mi-aviso">No se pudo abrir ${esc(VISTAS[v].nombre)}. Recarga la página.</p>`;
  }
}

/** Vuelve a pintar la vista en 5 s mientras algo se esté generando. */
function sondear(v, el) {
  clearTimeout(sondeo);
  sondeo = setTimeout(() => { if (vista === v && el.isConnected) irA(v); }, 5000);
}
const generandoVivo = f => f?.status === 'generando' && Date.now() - Date.parse(f.updated_at ?? f.created_at) < 6 * 60_000;

async function cerebro(forzar = false) {
  try { return (await invocar({ action: 'cerebro', forzar })).cerebro; } catch (e) { showToast(e.message, 'error'); return null; }
}

// ── 🎯 Asesor ───────────────────────────────────────────────────────
async function asesor(el) {
  const [c, { data: hist }, { data: planes }, { data: preguntas }] = await Promise.all([
    cerebro(),
    sb.from('growth_scores').select('fecha, score').eq('company_id', companyId).order('fecha', { ascending: false }).limit(30),
    sb.from('growth_plans').select('*').eq('company_id', companyId).order('created_at', { ascending: false }).limit(15),
    sb.from('growth_questions').select('*').eq('company_id', companyId).order('created_at', { ascending: false }).limit(6),
  ]);
  const plan = (planes ?? []).find(p => p.tipo === tipoPlan) ?? null;
  const { data: tareas } = plan?.status === 'lista'
    ? await sb.from('growth_tasks').select('*').eq('plan_id', plan.id).order('orden')
    : { data: [] };
  const g = c?.growth;
  el.innerHTML = `
    <div class="ig-grid2">
      ${tarjetaScore('📈 Growth Score', g, 'Crecimiento, engagement, consistencia, posicionamiento, autoridad e innovación. Lo calcula MAHP con tus datos reales.',
        sparkline((hist ?? []).slice().reverse()), c?.computed_at)}
      <div class="ig-card">
        <h3>💬 Pregúntale al Asesor</h3>
        <form class="ig-preg" data-ig="preguntar"><input type="text" maxlength="500" placeholder="Ej. ¿Qué debo publicar esta semana?" required><button type="submit" class="cx-primario">Preguntar</button></form>
        <div class="ig-chips">${PREGUNTAS.map(p => `<button type="button" class="cx-chip" data-ig-preg="${esc(p)}">${esc(p)}</button>`).join('')}</div>
        <div class="ig-respuestas">${(preguntas ?? []).map(q => `
          <details class="ig-qa" ${q === preguntas[0] ? 'open' : ''}><summary>${esc(q.pregunta)} <small class="cx-mute">${esc(fechaHora(q.created_at))}</small></summary>
            <div class="ig-md">${mdSeguro(q.respuesta)}</div>${basadoEn(q.basado_en)}</details>`).join('') || '<p class="cx-mute">Aún no hay preguntas.</p>'}</div>
      </div>
    </div>
    <div class="ig-card">
      <div class="ig-cab">
        <h3>🗓️ Plan de acción</h3>
        <div class="ig-seg">${['semanal', 'mensual', 'trimestral'].map(t => `<button type="button" class="${t === tipoPlan ? 'on' : ''}" data-ig-tipo="${t}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}</div>
      </div>
      ${pintarPlan(plan, tareas ?? [])}
    </div>`;
  if (generandoVivo(plan)) sondear('asesor', el);

  el.addEventListener('click', async e => {
    const t = e.target.closest('[data-ig-tipo]');
    if (t) { tipoPlan = t.dataset.igTipo; irA('asesor'); return; }
    const pr = e.target.closest('[data-ig-preg]');
    if (pr) { el.querySelector('.ig-preg input').value = pr.dataset.igPreg; el.querySelector('.ig-preg button').click(); return; }
    const b = e.target.closest('[data-ig]');
    if (!b) return;
    if (b.dataset.ig === 'plan') return accion(b, { action: 'plan', tipo: tipoPlan }, 'Generando tu plan…');
    if (b.dataset.ig === 'refrescar') { b.disabled = true; await cerebro(true); irA('asesor'); return; }
    if (b.dataset.igTarea) {
      b.disabled = true;
      try {
        await invocar({ action: 'tarea', id: Number(b.dataset.igTarea), decision: b.dataset.ig });
        showToast(b.dataset.ig === 'aceptar' ? 'Agregada al calendario' : 'Listo');
        if (b.dataset.ig === 'aceptar') window._recargarActividades?.();
        irA('asesor');
      } catch (err) { showToast(err.message, 'error'); b.disabled = false; }
    }
  });
  el.querySelector('.ig-preg').addEventListener('submit', async e => {
    e.preventDefault();
    const input = e.target.querySelector('input'), boton = e.target.querySelector('button');
    boton.disabled = true; boton.textContent = 'Pensando…';
    try { await invocar({ action: 'preguntar', pregunta: input.value }); irA('asesor'); }
    catch (err) { showToast(err.message, 'error'); boton.disabled = false; boton.textContent = 'Preguntar'; }
  });
}

async function accion(boton, body, aviso) {
  boton.disabled = true;
  try { await invocar(body); showToast(aviso); irA(vista); }
  catch (err) { showToast(err.message, 'error'); boton.disabled = false; }
}

const basadoEn = l => (l ?? []).length ? `<div class="ig-basado">Basado en: ${l.map(s => `<span>${esc(SECCION[s] ?? s)}</span>`).join('')}</div>` : '';

function pintarPlan(plan, tareas) {
  const boton = `<button type="button" class="cx-primario" data-ig="plan">✨ ${plan ? 'Generar otro' : 'Generar'} plan ${tipoPlan}</button>`;
  if (!plan) return `<p class="cx-mute">Todavía no hay plan ${tipoPlan}. El Asesor junta tu marca, lo que te funciona, fechas, oportunidades, hashtags y competencia, y te dice qué hacer.</p>${boton}`;
  if (generandoVivo(plan)) return '<p><i class="fa-solid fa-spinner fa-spin"></i> <b>Armando tu plan…</b> Tarda 1 o 2 minutos.</p>';
  if (plan.status !== 'lista') return `<p class="mk-an-error">⚠️ ${esc(plan.error ?? 'El plan no se completó.')}</p>${boton}`;
  const NIV = { alta: 'Alta prioridad', media: 'Media prioridad', baja: 'Baja prioridad' };
  return `
    <p class="cx-mute">Del ${esc(plan.desde)} al ${esc(plan.hasta)} · ${plan.origen === 'automatico' ? 'automático del lunes' : esc(fechaHora(plan.created_at))}</p>
    <p>${esc(plan.resumen ?? '')}</p>
    ${(plan.enfoque ?? []).length ? `<div class="ig-chips">${plan.enfoque.map(x => `<span class="mk-an-chip">🎯 ${esc(x)}</span>`).join('')}</div>` : ''}
    <div class="ig-tareas">${tareas.map(t => `
      <div class="ig-tarea pri-${t.prioridad} ${t.estado}">
        <div class="ig-tarea-cab"><b>${NIV[t.prioridad]}</b>${evidencia(t.evidencia)}<span class="ig-imp">Impacto esperado: ${esc(t.impacto)}</span>
          <span class="cx-mute">${esc(t.fecha ?? '')} · ${esc(t.canal)}</span></div>
        <h4>${esc(t.titulo)}</h4>
        ${t.detalle ? `<p>${esc(t.detalle)}</p>` : ''}
        <p class="mk-an-porque">Por qué: ${esc(t.por_que ?? '')}</p>
        ${basadoEn(t.basado_en)}
        <div class="ig-acc">${t.estado === 'pendiente'
          ? `<button type="button" class="btn-sm cx-primario" data-ig="aceptar" data-ig-tarea="${t.id}">📅 Llevar al calendario</button>
             <button type="button" class="btn-sm cx-sec" data-ig="hecha" data-ig-tarea="${t.id}">✔ Ya lo hice</button>
             <button type="button" class="btn-sm cx-sec" data-ig="descartar" data-ig-tarea="${t.id}">Descartar</button>`
          : `<span class="ig-estado">${{ aceptada: '📅 En el calendario', hecha: '✔ Hecha', descartada: 'Descartada' }[t.estado]}</span>
             ${t.estado === 'descartada' ? `<button type="button" class="btn-sm cx-sec" data-ig="pendiente" data-ig-tarea="${t.id}">Recuperar</button>` : ''}
             ${t.estado === 'aceptada' ? `<button type="button" class="btn-sm cx-sec" data-ig="hecha" data-ig-tarea="${t.id}">✔ Ya lo hice</button>` : ''}`}</div>
      </div>`).join('')}</div>
    ${boton}`;
}

// ── 📊 Qué funciona (memoria + giro) ────────────────────────────────
async function memoria(el) {
  const c = await cerebro();
  const m = c?.memoria;
  if (!m || !m.total) {
    el.innerHTML = `<div class="ig-card"><h3>📊 Qué te funciona</h3><p class="cx-mute">${m?.hay_redes === false ? 'Conecta Facebook o Instagram en Redes sociales para que MAHP aprenda de tus publicaciones.' : 'Aún no hay publicaciones medidas de los últimos 90 días.'}</p></div>`;
    return;
  }
  const tabla = (titulo, grupos, nota = '') => `
    <div class="ig-card"><h3>${titulo}</h3>${nota}
      ${grupos.length ? `<div class="ig-barras">${grupos.map(gr => barra(gr.nombre, gr.mediana, Math.max(...grupos.map(x => x.mediana), 1), `n=${gr.n}`, gr.evidencia)).join('')}</div>`
        : '<p class="cx-mute">Sin datos suficientes (se necesitan 2 publicaciones por grupo).</p>'}</div>`;
  const giro = m.giro;
  el.innerHTML = `
    <p class="cx-mute">Con tus ${m.total} publicaciones de los últimos 90 días (mediana: ${m.mediana_general} interacciones por publicación) · evidencia ${evidencia(m.evidencia)} · actualizado ${esc(fechaHora(c.computed_at))}</p>
    <div class="ig-grid2">
      ${tabla('🎞️ Mejores formatos', m.formatos)}
      ${tabla('📅 Mejores días', m.dias)}
      ${tabla('🕐 Mejores horarios', m.franjas, '<p class="cx-mute">Hora del centro de México.</p>')}
      <div class="ig-card"><h3>#️⃣ Tus hashtags que más rinden</h3>
        ${m.hashtags.length ? `<ul class="ig-lista">${m.hashtags.map((h, i) => `<li><b${i < 5 && h.mejora_pct >= 0 ? ' class="hash-verde"' : ''}>#${esc(h.nombre)}</b> ${h.mejora_pct >= 0 ? '+' : ''}${h.mejora_pct}% contra tu mediana · n=${h.n} ${evidencia(h.evidencia)}</li>`).join('')}</ul>`
          : '<p class="cx-mute">Se necesitan 3 publicaciones con el mismo hashtag.</p>'}</div>
      <div class="ig-card"><h3>📆 Constancia</h3><p class="cx-mute">Publicaciones por semana (últimas 8; promedio ${m.por_semana}).</p>
        <div class="ig-semanas">${m.semanas.map((n, i) => `<span title="${n} publicaciones" style="height:${Math.max(4, Math.min(100, n * 15))}%"><small>${n}</small></span>`).join('')}</div></div>
      <div class="ig-card"><h3>🏘️ Tu giro en MAHP</h3>
        ${giro ? `<p>Agregado anónimo de <b>${giro.empresas}</b> empresas de tu giro que comparten en la comunidad MAHP: mediana de <b>${Math.round(giro.mediana)}</b> interacciones por publicación (tú: ${m.mediana_general}).</p>
          ${(giro.formatos ?? []).length ? `<div class="ig-barras">${giro.formatos.map(f => barra(f.nombre, Math.round(f.mediana), Math.max(...giro.formatos.map(x => x.mediana), 1), '', null)).join('')}</div>` : ''}`
          : '<p class="cx-mute">Aparece cuando haya al menos 5 empresas de tu giro que aceptaron los términos de la comunidad MAHP. Nunca se muestran empresas ni publicaciones de otros.</p>'}</div>
    </div>
    <div class="ig-card"><h3>🏆 Tus publicaciones destacadas</h3>
      <ul class="ig-lista">${m.destacadas.map(d => `<li><b>${d.interacciones}</b> interacciones · ${esc(d.formato)} · ${esc(d.fecha)}<br><span class="cx-mute">${esc(d.texto)}</span></li>`).join('')}</ul></div>`;
}

// ── 🧠 Auditoría ────────────────────────────────────────────────────
async function auditoria(el) {
  const [c, { data: a }] = await Promise.all([
    cerebro(),
    sb.from('brand_audits').select('*').eq('company_id', companyId).order('created_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  const boton = `<button type="button" class="cx-primario" data-ig="auditar">🧠 ${a?.status === 'lista' ? 'Repetir auditoría' : 'Auditoría completa'}</button>`;
  const i = a?.status === 'lista' ? a.informe : null;
  const lista = xs => (xs ?? []).length ? `<ul class="ig-lista">${xs.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="cx-mute">—</p>';
  el.innerHTML = `
    <div class="ig-grid2">
      ${tarjetaScore('🏷️ Brand Score', c?.brand, 'Manual de marca, consistencia, atención a mensajes, engagement contra tu giro e identidad visual. Lo calcula MAHP con datos reales.', '', c?.computed_at)}
      <div class="ig-card"><h3>🧠 Auditoría estratégica</h3>
        <p class="cx-mute">Propuesta de valor, diferenciadores, FODA, arquetipo, buyer personas, pilares de contenido y plan de mejora a 90 días. Claude usa tus datos de MAHP y busca tu sitio, tu ficha y negocios parecidos de tu ciudad. Una vez por semana.</p>
        ${generandoVivo(a) ? '<p><i class="fa-solid fa-spinner fa-spin"></i> <b>Auditando tu marca…</b> Tarda 1 o 2 minutos.</p>'
          : a?.status === 'error' ? `<p class="mk-an-error">⚠️ ${esc(a.error)}</p>${boton}` : boton}
        ${a?.status === 'lista' ? `<p class="cx-mute">Última: ${esc(fechaHora(a.created_at))}</p>` : ''}
      </div>
    </div>
    <div data-ig-perfil></div>
    ${i ? `
      <div class="ig-card"><h3>Resumen</h3><p>${esc(i.resumen)}</p>
        ${i.propuesta_valor ? `<p><b>Propuesta de valor:</b> ${esc(i.propuesta_valor)}</p>` : ''}
        ${(i.diferenciadores ?? []).length ? `<p><b>Diferenciadores</b></p>${lista(i.diferenciadores)}` : ''}
        ${i.arquetipo?.nombre ? `<p><b>Arquetipo:</b> ${esc(i.arquetipo.nombre)} — <span class="cx-mute">${esc(i.arquetipo.por_que)}</span></p>` : ''}</div>
      <div class="ig-foda">
        <div class="f"><h4>💪 Fortalezas</h4>${lista(i.foda.fortalezas)}</div><div class="o"><h4>🌱 Oportunidades</h4>${lista(i.foda.oportunidades)}</div>
        <div class="d"><h4>⚠️ Debilidades</h4>${lista(i.foda.debilidades)}</div><div class="a"><h4>🌩️ Amenazas</h4>${lista(i.foda.amenazas)}</div>
      </div>
      <div class="ig-card"><h3>👥 Buyer personas</h3><div class="ig-grid3">${(i.personas ?? []).map(p => `
        <div class="ig-persona"><h4>${esc(p.nombre)}</h4><p>${esc(p.perfil)}</p><p><b>Necesita:</b> ${esc(p.necesidades)}</p><p><b>Cómo llegarle:</b> ${esc(p.como_llegarle)}</p></div>`).join('')}</div></div>
      <div class="ig-card"><h3>🧱 Pilares de contenido</h3><div class="ig-grid3">${(i.pilares ?? []).map(p => `
        <div class="ig-persona"><h4>${esc(p.nombre)}</h4><p>${esc(p.descripcion)}</p>${lista(p.ejemplos)}</div>`).join('')}</div></div>
      <div class="ig-card"><h3>🛠️ Plan de mejora</h3><table class="ig-tabla"><thead><tr><th>Acción</th><th>Plazo</th><th>Impacto</th></tr></thead>
        <tbody>${(i.plan_mejora ?? []).map(p => `<tr><td>${esc(p.accion)}</td><td>${esc(p.plazo)}</td><td>${esc(p.impacto)}</td></tr>`).join('')}</tbody></table></div>
      ${(a.fuentes ?? []).length ? `<p class="cx-mute mk-an-fuentes">Fuentes: ${a.fuentes.map(f => `<a href="${esc(f.url)}" target="_blank" rel="noopener noreferrer">${esc(f.title || f.url)}</a>`).join(' · ')}</p>` : '<p class="cx-mute">Sin fuentes web: lo que no viene de tus datos es estimación de la IA.</p>'}` : ''}`;
  if (generandoVivo(a)) sondear('auditoria', el);
  const caja = el.querySelector('[data-ig-perfil]');
  pintarPerfil(caja);
  el.addEventListener('click', e => {
    if (e.target.closest('[data-ig="perfil"]')) { pintarPerfil(caja, true); return; }
    const b = e.target.closest('[data-ig="auditar"]'); if (b) accion(b, { action: 'auditar' }, 'Auditoría en curso…');
  });
}

/** 📸 Calificación del perfil de Instagram (la calcula el servidor por reglas, sin IA). */
async function pintarPerfil(caja, forzar = false) {
  const CAB = '<h3>📸 Tu perfil de Instagram</h3>';
  let d = !forzar && perfilIG?.cid === companyId && Date.now() - perfilIG.t < 5 * 60_000 ? perfilIG.datos : null;
  if (!d) {
    caja.innerHTML = `<div class="ig-card">${CAB}<p class="cx-mute"><i class="fa-solid fa-spinner fa-spin"></i> Leyendo tu perfil…</p></div>`;
    const cid = companyId;
    try { d = await invocar({ action: 'perfil_instagram' }); perfilIG = { cid, t: Date.now(), datos: d }; }
    catch (e) { caja.innerHTML = `<div class="ig-card">${CAB}<p class="mk-an-error">⚠️ ${esc(e.message)}</p><button type="button" class="btn-sm cx-sec" data-ig="perfil">↻ Volver a intentar</button></div>`; return; }
  }
  if (!d.conectado) { caja.innerHTML = `<div class="ig-card">${CAB}<p class="cx-mute">Conecta tu Instagram en Redes sociales para calificar tu perfil.</p></div>`; return; }
  const p = d.perfil ?? {};
  caja.innerHTML = `<div class="ig-grid2">
    ${tarjetaScore('📸 Tu perfil de Instagram', d, 'Qué tan claro es tu perfil para quien llega por primera vez. Lo calcula MAHP con reglas, sin IA.')}
    <div class="ig-card">
      <div class="ig-cab"><h3>Qué mejorar${p.usuario ? ` en @${esc(p.usuario)}` : ''}</h3><button type="button" class="btn-sm cx-sec" data-ig="perfil" title="Leer otra vez tu perfil">↻ Actualizar</button></div>
      ${d.consejos?.length ? `<ol class="ig-lista">${d.consejos.map(x => `<li>${esc(x)}</li>`).join('')}</ol>` : '<p>✅ Tu perfil cumple todo lo que revisamos.</p>'}
      ${p.biografia ? `<p class="cx-mute"><b>Tu biografía de hoy:</b><br>${esc(p.biografia).replace(/\n/g, '<br>')}</p>` : ''}
      <p class="cx-mute">Los cambios se hacen en la app de Instagram. Las historias destacadas, las publicaciones fijadas y los botones de contacto no se califican: Instagram no los comparte con MAHP.</p>
    </div></div>`;
}

// ── 🚀 Competencia y posicionamiento ────────────────────────────────
async function competencia(el) {
  const [{ data: comps }, { data: r }] = await Promise.all([
    sb.from('competitors').select('*').eq('company_id', companyId).order('created_at'),
    sb.from('positioning_reports').select('*').eq('company_id', companyId).order('created_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  const TIPOS = { directo: 'Directo', indirecto: 'Indirecto', aspiracional: 'Aspiracional', propia: 'Tú' };
  const met = r?.metricas ?? [];
  const inf = r?.status === 'lista' ? r.informe : null;
  const pct = v => (v == null ? '—' : `${Math.round(v * 100)}%`);
  const lista = xs => (xs ?? []).length ? `<ul class="ig-lista">${xs.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="cx-mute">—</p>';
  el.innerHTML = `
    <div class="ig-grid2">
      <div class="ig-card"><h3>🏁 Tus competidores</h3>
        <p class="cx-mute">Hasta 10 cuentas de Instagram de empresa o creador. Directos: venden lo mismo en tu zona. Indirectos: resuelven la misma necesidad de otra forma. Aspiracionales: a quienes quieres parecerte.</p>
        <ul class="ig-comps">${(comps ?? []).map(c => `<li><b>@${esc(c.username)}</b> <span class="mk-an-chip">${TIPOS[c.tipo]}</span>${c.nota ? ` <span class="cx-mute">${esc(c.nota)}</span>` : ''}
          <button type="button" class="cx-ico" data-ig-quitar="${c.id}" title="Quitar"><i class="fa-solid fa-xmark"></i></button></li>`).join('') || '<li class="cx-mute">Aún no registras competidores.</li>'}</ul>
        <form class="ig-comp-form" data-ig="agregar">
          <input type="text" name="u" placeholder="@usuario_de_instagram" maxlength="60" required>
          <select name="t"><option value="directo">Directo</option><option value="indirecto">Indirecto</option><option value="aspiracional">Aspiracional</option></select>
          <button type="submit" class="btn-sm cx-sec">+ Agregar</button>
        </form>
      </div>
      <div class="ig-card"><h3>🚀 Posicionamiento de mercado</h3>
        <p class="cx-mute">MAHP lee las cuentas públicas en Instagram y calcula seguidores, frecuencia, engagement, share de engagement y share de atención (seguidores). Claude analiza diferenciación, oportunidades, nichos y segmentos poco atendidos. Una vez por semana.</p>
        ${generandoVivo(r) ? '<p><i class="fa-solid fa-spinner fa-spin"></i> <b>Analizando a tu competencia…</b> Tarda 1 o 2 minutos.</p>'
          : `${r?.status === 'error' ? `<p class="mk-an-error">⚠️ ${esc(r.error)}</p>` : ''}<button type="button" class="cx-primario" data-ig="posicionar" ${(comps ?? []).length ? '' : 'disabled'}>🚀 ${inf ? 'Actualizar análisis' : 'Analizar posicionamiento'}</button>`}
        ${inf ? `<p class="cx-mute">Último: ${esc(fechaHora(r.created_at))}</p>` : ''}
        <p class="cx-mute">Facebook de otros negocios no está disponible en la API de Meta; solo Instagram.</p>
      </div>
    </div>
    ${met.length && r?.status !== 'generando' ? `
      <div class="ig-card"><h3>📏 Comparativa (datos reales de Instagram, últimos 30 días)</h3>
        <div class="ig-tabla-wrap"><table class="ig-tabla"><thead><tr><th>Cuenta</th><th>Tipo</th><th>Seguidores</th><th>Publicaciones</th><th>Interacciones prom.</th><th>Tasa</th><th>Share de engagement</th><th>Share de atención</th><th>% Reels</th></tr></thead>
        <tbody>${met.map(m => `<tr class="${m.tipo === 'propia' ? 'ig-propia' : ''}"><td>@${esc(m.usuario)}</td><td>${TIPOS[m.tipo] ?? esc(m.tipo)}</td>${m.error
          ? `<td colspan="7" class="cx-mute">${esc(m.error)}</td>`
          : `<td>${m.seguidores ?? '—'}</td><td>${m.posts_30}</td><td>${m.engagement_promedio}</td><td>${m.tasa_engagement ?? '—'}%</td><td>${barra('', Math.round(m.share_engagement * 100), 100, pct(m.share_engagement), null)}</td><td>${pct(m.share_atencion)}</td><td>${m.reels_pct}%</td>`}</tr>`).join('')}</tbody></table></div>
      </div>` : ''}
    ${inf ? `
      <div class="ig-grid2">
        <div class="ig-card"><h3>🗺️ Mapa de posicionamiento</h3>${inf.mapa ? mapaPosicionamiento(inf.mapa, met.find(m => m.tipo === 'propia')?.usuario) + '<p class="cx-mute">Mapa cualitativo: Claude ubica cada cuenta según lo que comunica. No es una medición.</p>' : '<p class="cx-mute">Sin mapa.</p>'}</div>
        <div class="ig-card"><h3>Resumen</h3><p>${esc(inf.resumen)}</p><p><b>Diferenciación:</b> ${esc(inf.diferenciacion)}</p><p><b>Posicionamiento comparativo:</b> ${esc(inf.posicionamiento)}</p></div>
      </div>
      <div class="ig-grid3">
        <div class="ig-card"><h3>🌱 Oportunidades de mercado</h3>${lista(inf.oportunidades)}</div>
        <div class="ig-card"><h3>🎯 Nichos disponibles</h3>${lista(inf.nichos)}</div>
        <div class="ig-card"><h3>👀 Segmentos poco atendidos</h3>${lista(inf.segmentos)}</div>
      </div>
      ${(inf.por_competidor ?? []).length ? `<div class="ig-card"><h3>🔍 Competidor por competidor</h3><div class="ig-tabla-wrap"><table class="ig-tabla"><thead><tr><th>Cuenta</th><th>Fortaleza</th><th>Debilidad</th><th>Qué aprender</th></tr></thead>
        <tbody>${inf.por_competidor.map(p => `<tr><td>@${esc(p.usuario)}</td><td>${esc(p.fortaleza)}</td><td>${esc(p.debilidad)}</td><td>${esc(p.que_aprender)}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
      ${(r.fuentes ?? []).length ? `<p class="cx-mute mk-an-fuentes">Fuentes: ${r.fuentes.map(f => `<a href="${esc(f.url)}" target="_blank" rel="noopener noreferrer">${esc(f.title || f.url)}</a>`).join(' · ')}</p>` : ''}` : ''}`;
  if (generandoVivo(r)) sondear('competencia', el);
  el.addEventListener('click', async e => {
    const q = e.target.closest('[data-ig-quitar]');
    if (q) { q.disabled = true; try { await invocar({ action: 'competidor', op: 'quitar', id: Number(q.dataset.igQuitar) }); irA('competencia'); } catch (err) { showToast(err.message, 'error'); } return; }
    const b = e.target.closest('[data-ig="posicionar"]');
    if (b) accion(b, { action: 'posicionar' }, 'Análisis en curso…');
  });
  el.querySelector('.ig-comp-form').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target, boton = f.querySelector('button');
    boton.disabled = true;
    try { await invocar({ action: 'competidor', op: 'agregar', username: f.u.value, tipo: f.t.value }); irA('competencia'); }
    catch (err) { showToast(err.message, 'error'); boton.disabled = false; }
  });
}
