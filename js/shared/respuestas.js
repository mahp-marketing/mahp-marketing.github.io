// Panel "⏱️ Seguimiento de respuestas" (Social Hub, v46).
//
// Métricas conversacionales inspiradas en "Seguimiento de respuestas a
// mensajes" de Instagram, calculadas por MAHP con los mensajes que guarda
// (RPC message_response_timeseries: autorización por empresa en el
// servidor). Los cálculos de nivel, tendencias e insights están en
// respuestasCalculo.js (con pruebas).
//   1. Tiempo promedio de primera respuesta (+ tiempo típico = mediana).
//   2. % de mensajes respondidos / sin responder.
//   3. Nivel: Bajo / Medio / Bueno / Alto y qué falta para el siguiente.
//   4. Respuestas de IA por mensaje recibido y por conversación.
//   5. Automatización: % de respuestas de la IA vs. del equipo.
//   6. Conversaciones recibidas y cuántas resolvió la IA sola (v84).
//   + series por día / semana / mes e insights automáticos.
import { sHtml as s } from '../ui.js';
import { insights, metricas, NIVELES, pct, textoMinutos } from './respuestasCalculo.js';
import { aInstante, filaPeriodo, prellenarRango, rangoPeriodo, textoRango } from './periodos.js';
import { cargarTransferencias, clicTransferencias, seccionTransferencias, tarjetaTransferencias } from './transferenciasIA.js';

// Periodo (v84): mismas opciones que las listas de contenido, sin "todo el
// historial" (la base de datos calcula hasta 180 días).
const PERIODO_INICIAL = 'd30';
const OPCIONES_PERIODO = ['hoy', 'ayer', 'd7', 'd30', 'd90', 'semana', 'mes', 'mes_pasado', 'rango'];
const est = {
  supabase: null, companyId: null, cont: null, red: 'total', gran: 'semana', datos: null, cargando: false,
  periodo: { periodo: PERIODO_INICIAL, desde: '', hasta: '' }, sinRango: false,
};
/** Días que abarca el periodo elegido (para la granularidad y el cálculo anterior a v84). */
function diasPeriodo() {
  const r = rangoPeriodo(est.periodo);
  return Math.max(1, Math.ceil((Date.parse(aInstante(r[1])) - Date.parse(aInstante(r[0]))) / 86400e3));
}
const REDES = { total: 'Todas', instagram: '📸 Instagram', facebook: '📘 Facebook' };
const GRAN = { dia: 'Día', semana: 'Semana', mes: 'Mes' };

export async function renderSeguimientoRespuestas(supabase, companyId, idCont) {
  Object.assign(est, { supabase, companyId, cont: document.getElementById(idCont) });
  if (!est.cont) return;
  if (!est.cont.dataset.enlazado) {
    est.cont.addEventListener('click', async e => {
      if (await clicTransferencias(e, pintar)) return;   // v85: análisis de transferencias
      const b = e.target.closest('button[data-rs]');
      if (!b || est.cargando) return;
      const [campo, valor] = b.dataset.rs.split(':');
      est[campo] = valor;
      await cargar();
    });
    // Periodo: lista, fechas con hora y "Quitar filtro".
    est.cont.addEventListener('change', async e => {
      if (est.cargando) return;
      const f = est.periodo;
      if (e.target.matches('select[data-rs-periodo]')) {
        const anterior = f.periodo;
        f.periodo = e.target.value;
        if (f.periodo === 'rango') prellenarRango(f, anterior);
      } else if (e.target.matches('input[data-rs-periodo-fecha]')) {
        f[e.target.dataset.campo] = e.target.value;
      } else return;
      await cargar();
    });
    est.cont.addEventListener('click', async e => {
      if (!e.target.closest('[data-rs-periodo-reset]') || est.cargando) return;
      Object.assign(est.periodo, { periodo: PERIODO_INICIAL, desde: '', hasta: '' });
      await cargar();
    });
    est.cont.dataset.enlazado = '1';
  }
  await cargar();
}

async function cargar() {
  est.cargando = true;
  est.cont.querySelector('.rs-cuerpo')?.classList.add('rs-cargando');
  if (!est.datos) est.cont.innerHTML = '<div class="skeleton skeleton-line mid"></div><div class="skeleton skeleton-line"></div>';
  // Con 7 días o menos la vista por mes no aporta: se baja a día.
  if (diasPeriodo() <= 7 && est.gran === 'mes') est.gran = 'dia';
  const r = rangoPeriodo(est.periodo);
  const base = { p_company_id: Number(est.companyId), p_days: Math.min(180, diasPeriodo()), p_granularity: est.gran, p_channel: est.red === 'total' ? null : est.red };
  const [respuesta] = await Promise.all([
    est.supabase.rpc('message_response_timeseries', { ...base, p_desde: aInstante(r[0]), p_hasta: aInstante(r[1]) }),
    cargarTransferencias(est.supabase, est.companyId).catch(() => null),
  ]);
  let { data, error } = respuesta;
  // Antes de aplicar v84 la función no acepta fechas: se calcula por días.
  est.sinRango = false;
  if (error && /p_desde|PGRST202|function/i.test(`${error.code} ${error.message}`)) {
    ({ data, error } = await est.supabase.rpc('message_response_timeseries', base));
    est.sinRango = !error;
  }
  est.cargando = false;
  if (error) { est.cont.innerHTML = `${controles()}<p class="mi-vacio">No se pudo calcular: ${s(error.message)}</p>`; return; }
  est.datos = data;
  pintar();
}

function seg(campo, opciones, actual, etiqueta) {
  return `<div class="mi-seg-ctrl" role="group" aria-label="${etiqueta}">${Object.entries(opciones)
    .map(([k, t]) => `<button data-rs="${campo}:${k}" aria-pressed="${String(actual) === k}">${t}</button>`).join('')}</div>`;
}

function controles() {
  return `<div class="mi-filtros rs-controles">
    ${seg('red', REDES, est.red, 'Red')}
    ${seg('gran', GRAN, est.gran, 'Ver por')}
  </div>
  ${filaPeriodo({ clave: 'respuestas', f: est.periodo, inicial: PERIODO_INICIAL, attr: 'rs-periodo', opciones: OPCIONES_PERIODO, etiqueta: 'Periodo de los mensajes' })}
  <p class="mi-rango rs-rango">${est.sinRango
    ? `Mostrando los últimos ${Math.min(180, diasPeriodo())} días: las fechas y horas exactas se activan con el nuevo cálculo.`
    : `Mensajes ${s(textoRango(est.periodo, rangoPeriodo(est.periodo)))} · se compara con el periodo anterior de la misma duración.`}</p>`;
}

// Flecha de tendencia. `bueno`: 'baja' si bajar es bueno (tiempo), 'sube' si subir es bueno.
function tendencia(valor, unidad, bueno) {
  if (valor == null) return '<div class="mi-delta mi-delta-nd">sin periodo anterior para comparar</div>';
  if (valor === 0) return `<div class="mi-delta" style="color:var(--text-secondary);">→ igual que el periodo anterior</div>`;
  const mejor = bueno === 'baja' ? valor < 0 : valor > 0;
  const color = mejor ? '#0f7a3d' : '#c2410c';
  return `<div class="mi-delta" style="color:${color};"><span aria-hidden="true">${valor > 0 ? '↑' : '↓'}</span> ${Math.abs(valor).toLocaleString('es-MX')}${unidad} <span class="mi-delta-ref">vs. periodo anterior</span></div>`;
}

function barra(valor, meta, color = '#38bdf8') {
  return `<div class="rs-barra" role="img" aria-label="${valor ?? 0}%${meta ? `, meta ${meta}%` : ''}">
    <div class="rs-barra-valor" style="width:${Math.min(100, valor ?? 0)}%; background:${color};"></div>
    ${meta ? `<div class="rs-barra-meta" style="left:${meta}%" title="Meta: ${meta}%"></div>` : ''}</div>`;
}

function kpi(titulo, valor, extra = '') {
  return `<div class="mi-tile rs-kpi"><div class="mi-tile-titulo">${titulo}</div><div class="mi-tile-valor">${valor}</div>${extra}</div>`;
}

// Tarjeta "Conversaciones" (v84): recibidas y resueltas por la IA sola
// (la IA contestó, nadie del equipo respondió y no transfirió).
function tarjetaConversaciones(x) {
  const total = x.conversaciones;
  const conv = `${total.toLocaleString('es-MX')} ${total === 1 ? 'conversación recibida' : 'conversaciones recibidas'}`;
  if (x.resueltasIA == null) {
    return kpi('💬 Conversaciones recibidas', total.toLocaleString('es-MX'),
      `<div class="mi-tile-nota">Las resueltas por la IA aparecerán aquí cuando se active el nuevo cálculo.</div>${tendencia(x.tendencia.conversaciones, '%', 'sube')}`);
  }
  const pctIA = x.pctResueltasIA ?? 0;
  const resto = Math.max(0, total - x.resueltasIA);
  return kpi('💬 Conversaciones resueltas por IA', `${x.resueltasIA.toLocaleString('es-MX')} <span class="rs-de">de ${total.toLocaleString('es-MX')}</span>`,
    `<div class="rs-split" role="img" aria-label="Resueltas por IA ${pctIA}%, resto ${Math.round((100 - pctIA) * 10) / 10}%"><div style="width:${pctIA}%; background:#8b5cf6;"></div><div style="width:${100 - pctIA}%; background:#94a3b8;"></div></div>
     <div class="mi-tile-nota"><span style="color:#8b5cf6;">●</span> IA sola ${pctIA}% · <span style="color:#94a3b8;">●</span> con equipo o transferidas ${resto.toLocaleString('es-MX')}</div>
     <div class="mi-tile-nota">${conv}${x.transferidas ? ` · ${x.transferidas.toLocaleString('es-MX')} transferidas a una persona` : ''}</div>
     ${tendencia(x.tendencia.pctResueltasIA, ' pts', 'sube')}`);
}

function pintar() {
  const d = est.datos;
  const x = metricas(d);
  if (!x || !x.recibidos) {
    est.cont.innerHTML = `${controles()}<p class="mi-rango">Aún no hay mensajes de clientes ${s(textoRango(est.periodo, rangoPeriodo(est.periodo)))} para calcular.</p>`;
    return;
  }
  const n = x.nivel;
  const lista = insights(d);
  const ICONO = { alerta: '⚠️', mejora: '💡', bien: '✅' };

  est.cont.innerHTML = `
    ${controles()}
    <div class="rs-cuerpo">
      <div class="rs-nivel" style="--rs-color:${n.color};">
        <div class="rs-nivel-cab">
          <div>
            <div class="rs-titulo" style="color:${n.color};">${s(n.nombre)}</div>
            <div class="mi-tile-nota">Respondes el <strong>${n.p1h}%</strong> de los mensajes en menos de 1 hora y el <strong>${n.p10}%</strong> en menos de 10 minutos.</div>
          </div>
        </div>
        <div class="rs-escala" aria-label="Niveles de respuesta">
          ${NIVELES.map((v, i) => `<div class="rs-escalon ${i <= n.indice ? 'rs-on' : ''}" style="${i <= n.indice ? `background:${n.color};` : ''}"><span>${v.nombre.replace('Nivel ', '')}</span></div>`).join('')}
        </div>
        ${n.siguiente ? `<div class="rs-siguiente">
            <div><strong>Siguiente: ${s(n.siguiente.nombre)}</strong> — debes ${s(n.siguiente.regla)}.</div>
            ${barra(n.siguiente.actual, n.siguiente.meta, n.color)}
            <div class="mi-tile-nota">Vas en ${n.siguiente.actual ?? 0}% de ${n.siguiente.meta}%. Con los mensajes de este periodo te faltaron <strong>${n.siguiente.faltan}</strong> respuestas a tiempo.</div>
          </div>` : '<div class="rs-siguiente"><strong>¡Estás en el nivel más alto!</strong> Mantén más del 90% de respuestas en menos de 10 minutos.</div>'}
      </div>

      <div class="mi-tiles rs-kpis">
        ${kpi('⏱️ Tiempo promedio de primera respuesta', s(textoMinutos(x.promedio)),
          `<div class="mi-tile-nota">Tiempo típico: <strong>${s(textoMinutos(x.mediana))}</strong></div>${barra(n.p1h, 75)}<div class="mi-tile-nota">${n.p1h}% en menos de 1 h</div>${tendencia(x.tendencia.promedio, '%', 'baja')}`)}
        ${kpi('✅ Mensajes respondidos', `${x.pctRespondido}%`,
          `${barra(x.pctRespondido, null, '#22c55e')}<div class="mi-tile-nota">${x.respondidos} de ${x.recibidos} · ${x.pctSinResponder}% sin responder</div>${tendencia(x.tendencia.pctRespondido, ' pts', 'sube')}`)}
        ${kpi('🤖 Respuestas de IA por mensaje recibido', x.iaPorMensaje.toLocaleString('es-MX'),
          `<div class="mi-tile-nota">${x.iaPorConversacion.toLocaleString('es-MX')} por conversación</div>${tendencia(x.tendencia.iaPorMensaje, '', 'sube')}`)}
        ${kpi('⚙️ Automatización', `${x.automatizacion ?? 0}%`,
          `<div class="rs-split" role="img" aria-label="IA ${x.automatizacion ?? 0}%, equipo ${x.manual ?? 0}%"><div style="width:${x.automatizacion ?? 0}%; background:#8b5cf6;"></div><div style="width:${x.manual ?? 0}%; background:#94a3b8;"></div></div>
           <div class="mi-tile-nota"><span style="color:#8b5cf6;">●</span> IA ${x.automatizacion ?? 0}% · <span style="color:#94a3b8;">●</span> equipo ${x.manual ?? 0}%</div>
           <div class="mi-tile-nota">Promedio IA ${s(textoMinutos(x.promedioIA))} · equipo ${s(textoMinutos(x.promedioEquipo))}</div>${tendencia(x.tendencia.automatizacion, ' pts', 'sube')}`)}
        ${tarjetaConversaciones(x)}
        ${tarjetaTransferencias()}
      </div>
      ${seccionTransferencias()}

      <div class="rs-graficas">
        ${grafica('Tiempo de primera respuesta', d.serie, [
          { nombre: 'Promedio', color: '#38bdf8', valor: p => p.promedio_min },
          { nombre: 'Tiempo típico', color: '#0f766e', valor: p => p.mediana_min, punteada: true },
        ], v => textoMinutos(v))}
        ${grafica('Mensajes respondidos', d.serie, [
          { nombre: '% respondido', color: '#22c55e', valor: p => pct(p.respondidos, p.recibidos) },
          { nombre: '% en menos de 1 h', color: '#2563eb', valor: p => pct(p.en_1h, p.recibidos) },
        ], v => `${Math.round(v)}%`, 100)}
        ${grafica('Automatización con IA', d.serie, [
          { nombre: '% respondido por IA', color: '#8b5cf6', valor: p => pct(p.por_ia, p.respondidos) },
        ], v => `${Math.round(v)}%`, 100)}
        ${grafica('Respuestas de IA por mensaje recibido', d.serie, [
          { nombre: 'por mensaje', color: '#f59e0b', valor: p => (p.mensajes_entrantes ? p.respuestas_ia / p.mensajes_entrantes : null) },
          { nombre: 'por conversación', color: '#eb6834', valor: p => (p.conversaciones ? p.respuestas_ia / p.conversaciones : null), punteada: true },
        ], v => (Math.round(v * 100) / 100).toLocaleString('es-MX'))}
      </div>

      ${lista.length ? `<div class="mi-bloque">
        <h3>Insights y recomendaciones</h3>
        <div class="rs-insights">${lista.map(i => `<div class="rs-insight rs-${i.tipo}"><span aria-hidden="true">${ICONO[i.tipo]}</span><span>${s(i.texto)}</span></div>`).join('')}</div>
      </div>` : ''}
      <p class="mi-tile-nota" style="margin-top:8px;">Calculado por MAHP con ${x.recibidos.toLocaleString('es-MX')} mensajes recibidos ${s(est.sinRango ? `en los últimos ${Math.min(180, diasPeriodo())} días` : textoRango(est.periodo, rangoPeriodo(est.periodo)))}. Los mensajes seguidos del cliente cuentan como uno; no cuentan las despedidas sin contestar ("gracias", "ok"), las conversaciones sin ninguna respuesta registrada ni las promociones masivas. Puede variar un poco del indicador de Instagram.</p>
    </div>`;
}

// Gráfica de líneas en SVG propio (sin librerías), una o dos series.
function grafica(titulo, serie, lineas, formato, maxFijo = null) {
  const puntos = serie ?? [];
  if (puntos.length < 2) return `<div class="rs-grafica"><div class="mi-tile-titulo">${s(titulo)}</div><p class="mi-tile-nota">Se necesitan al menos 2 ${est.gran === 'dia' ? 'días' : est.gran === 'semana' ? 'semanas' : 'meses'} con datos.</p></div>`;
  const W = 340, H = 150, izq = 40, der = 8, arr = 10, abj = 22;
  const valores = lineas.map(l => puntos.map(p => { const v = l.valor(p); return v == null || Number.isNaN(v) ? null : Number(v); }));
  const max = maxFijo ?? Math.max(1, ...valores.flat().filter(v => v != null)) * 1.1;
  const X = i => izq + (i / (puntos.length - 1)) * (W - izq - der);
  const Y = v => arr + (1 - v / max) * (H - arr - abj);
  const etiqueta = f => {
    const d = new Date(`${f}T12:00`);
    return est.gran === 'mes' ? d.toLocaleDateString('es-MX', { month: 'short' }) : d.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
  };
  const camino = vs => {
    let dd = '', abierto = false;
    vs.forEach((v, i) => { if (v == null) { abierto = false; return; } dd += `${abierto ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)} `; abierto = true; });
    return dd;
  };
  const ultimo = valores[0].filter(v => v != null).at(-1);
  return `<div class="rs-grafica">
    <div class="mi-tile-titulo">${s(titulo)}${ultimo != null ? ` · <strong>${s(formato(ultimo))}</strong> ${est.gran === 'semana' ? 'la última semana' : `el último ${s(GRAN[est.gran].toLowerCase())}`}` : ''}</div>
    <svg viewBox="0 0 ${W} ${H}" class="rs-svg" role="img" aria-label="${s(titulo)} por ${s(GRAN[est.gran].toLowerCase())}">
      ${[0, 0.5, 1].map(f => `<line x1="${izq}" x2="${W - der}" y1="${Y(max * f)}" y2="${Y(max * f)}" stroke="var(--border)" stroke-width="0.5"/>
        <text x="${izq - 4}" y="${Y(max * f) + 3}" text-anchor="end" font-size="9" fill="currentColor">${s(formato(max * f))}</text>`).join('')}
      ${valores.map((vs, k) => `<path d="${camino(vs)}" fill="none" stroke="${lineas[k].color}" stroke-width="2" ${lineas[k].punteada ? 'stroke-dasharray="4 3"' : ''} stroke-linejoin="round" stroke-linecap="round"/>`).join('')}
      ${valores[0].map((v, i) => (v == null ? '' : `<circle cx="${X(i)}" cy="${Y(v)}" r="2.2" fill="${lineas[0].color}"><title>${s(etiqueta(puntos[i].periodo))}: ${s(formato(v))}</title></circle>`)).join('')}
      <text x="${izq}" y="${H - 6}" font-size="9" fill="currentColor">${s(etiqueta(puntos[0].periodo))}</text>
      <text x="${W - der}" y="${H - 6}" font-size="9" text-anchor="end" fill="currentColor">${s(etiqueta(puntos.at(-1).periodo))}</text>
    </svg>
    <div class="mi-tile-nota">${lineas.map(l => `<span style="color:${l.color};">${l.punteada ? '┄' : '●'}</span> ${s(l.nombre)}`).join(' · ')}</div>
  </div>`;
}
