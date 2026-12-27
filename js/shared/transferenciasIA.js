// Análisis de transferencias de la IA (v85) dentro de "Seguimiento de
// respuestas". Tarjeta en la fila de indicadores + sección con los
// patrones y las 3 soluciones. Administrador y director generan el
// análisis (Edge Function ia-transferencias, última semana, máximo 3 al
// día); solo el administrador elige la solución
// (aplicar_solucion_transferencias): crea borradores de información que
// la empresa completa y publica, y ajusta la confianza mínima si la
// solución lo pide. Cada empresa ve solo sus análisis (RLS).
import { sHtml as s, showConfirm, showToast } from '../ui.js';
import { fechaHoraLarga, minutoLocal } from './periodos.js';

const t = { supabase: null, companyId: null, rol: null, analisis: null, generando: false, aplicando: false };

// Sección contraída o abierta: se recuerda por empresa en este navegador.
const claveContraido = () => `mahp.tr.contraido.${t.companyId}`;
const contraido = () => { try { return localStorage.getItem(claveContraido()) === '1'; } catch { return false; } };
function fijarContraido(v) { try { localStorage.setItem(claveContraido(), v ? '1' : '0'); } catch { /* sin almacenamiento */ } }
const PUEDE_VER = ['company_admin', 'director', 'super_admin'];
const PUEDE_APLICAR = ['company_admin', 'super_admin'];
const CATEGORIAS = {
  sin_informacion: ['Falta información publicada', '#f59e0b'],
  confianza: ['Confianza por debajo del mínimo', '#8b5cf6'],
  requiere_persona: ['Requiere a una persona', '#0ea5e9'],
  tecnica: ['Falla técnica', '#ef4444'],
  otro: ['Otro', '#94a3b8'],
};
const ESFUERZO = { bajo: '🟢 Esfuerzo bajo', medio: '🟡 Esfuerzo medio', alto: '🔴 Esfuerzo alto' };
const TIPO_INFO = { negocio: 'Negocio', horario: 'Horario', producto: 'Producto', servicio: 'Servicio', promocion: 'Promoción', faq: 'Pregunta frecuente', politica: 'Política' };

const fecha = iso => fechaHoraLarga(minutoLocal(iso));
const fechaDia = iso => fecha(iso).split(',').slice(0, 1).join('');

/** Rol y último análisis de la empresa. Llamar en cada carga del panel. */
export async function cargarTransferencias(supabase, companyId) {
  Object.assign(t, { supabase, companyId: Number(companyId) });
  if (t.rol == null) {
    const { data } = await supabase.rpc('my_role');
    t.rol = data ?? '';
  }
  if (!PUEDE_VER.includes(t.rol)) { t.analisis = null; return; }
  const { data } = await supabase.from('ai_handoff_analyses').select('*')
    .eq('company_id', t.companyId).order('created_at', { ascending: false }).limit(1).maybeSingle();
  t.analisis = data ?? null;
}

const visible = () => PUEDE_VER.includes(t.rol);
const boton = (texto) => t.generando
  ? '<button type="button" class="cx-primario" disabled><i class="fa-solid fa-spinner fa-spin"></i> Analizando… (1 o 2 min)</button>'
  : `<button type="button" class="cx-primario" data-tr="analizar">🔍 ${texto}</button>`;

/** Tarjeta en la fila de indicadores. */
export function tarjetaTransferencias() {
  if (!visible()) return '';
  const a = t.analisis;
  let cuerpo;
  if (!a || (a.status === 'generando' && !t.generando)) {
    cuerpo = `<div class="mi-tile-nota">Encuentra por qué la IA pasa conversaciones a una persona en la última semana y elige entre 3 soluciones.</div>${boton('Analizar transferencias')}`;
  } else if (a.status === 'fallida') {
    cuerpo = `<div class="mi-tile-nota tr-error">⚠️ ${s(a.error ?? 'No se pudo analizar.')}</div>${boton('Intentar de nuevo')}`;
  } else if (a.status === 'generando') {
    cuerpo = boton('');
  } else {
    const r = a.resultado ?? {};
    const top = (r.patrones ?? []).slice(0, 3);
    cuerpo = `
      <div class="mi-tile-valor">${Number(a.total).toLocaleString('es-MX')} <span class="rs-de">transferencias</span></div>
      <div class="mi-tile-nota">${s(fechaDia(a.desde))} al ${s(fechaDia(a.hasta))}${a.por_categoria?.tecnica ? ` · ${a.por_categoria.tecnica} por fallas técnicas` : ''}</div>
      ${top.length ? `<ol class="tr-top">${top.map(p => `<li><span>${s(p.nombre)}</span><b>${p.transferencias}</b></li>`).join('')}</ol>` : '<div class="mi-tile-nota">Muy pocas transferencias para encontrar patrones. 🎉</div>'}
      ${(r.soluciones ?? []).length ? `<a href="#tr-analisis" class="tr-ver" data-tr-abrir>${a.aplicada_solucion != null ? '✅ Solución elegida · ver análisis ↓' : 'Ver las 3 soluciones ↓'}</a>` : ''}
      ${boton('Volver a analizar')}`;
  }
  return `<div class="mi-tile rs-kpi tr-tile"><div class="mi-tile-titulo">🔁 Por qué transfiere la IA</div>${cuerpo}</div>`;
}

/** Sección completa: resumen, categorías, patrones y las 3 soluciones. */
export function seccionTransferencias() {
  const a = t.analisis;
  if (!visible() || !a || a.status !== 'lista' || !(a.resultado?.soluciones ?? []).length) return '';
  const r = a.resultado;
  const pc = a.por_categoria ?? {};
  const total = Math.max(1, Number(a.total));
  const aplicada = a.aplicada_solucion;
  const puedeAplicar = PUEDE_APLICAR.includes(t.rol);
  const det = a.aplicada_detalle ?? {};

  const barras = Object.entries(CATEGORIAS).filter(([k]) => pc[k] > 0).map(([k, [txt, color]]) => `
    <div class="tr-cat"><span class="tr-cat-txt"><i style="background:${color}"></i>${txt}</span>
      <span class="tr-cat-barra"><span style="width:${Math.round((pc[k] / total) * 100)}%;background:${color}"></span></span><b>${pc[k]}</b></div>`).join('');

  const patrones = (r.patrones ?? []).map(p => `
    <li><div class="tr-pat-cab"><b>${s(p.nombre)}</b><span>${p.transferencias} ${p.transferencias === 1 ? 'transferencia' : 'transferencias'}</span></div>
      ${p.causa ? `<div class="tr-pat-causa">${s(p.causa)}</div>` : ''}
      ${(p.ejemplos ?? []).length ? `<div class="tr-pat-ej">${p.ejemplos.map(e => `«${s(e)}»`).join(' · ')}</div>` : ''}</li>`).join('');

  const accion = (x) => x.tipo === 'confianza'
    ? `<li>🎚️ Confianza mínima <b>${Number(a.confianza_actual).toFixed(2)} → ${Number(x.valor).toFixed(2)}</b>: la IA contestará con un poco menos de certeza.</li>`
    : `<li>📝 Borrador «<b>${s(x.titulo)}</b>» (${s(TIPO_INFO[x.kind] ?? x.kind)}): ${s(x.pregunta)}</li>`;

  const soluciones = r.soluciones.map((x, i) => {
    const elegida = aplicada === i;
    const bloqueada = aplicada != null && !elegida;
    return `
      <div class="tr-sol${elegida ? ' elegida' : ''}${bloqueada ? ' bloqueada' : ''}">
        <div class="tr-sol-num">Solución ${i + 1}</div>
        <h4>${s(x.titulo)}</h4>
        <p>${s(x.que_cambia)}</p>
        <div class="tr-sol-datos"><span>Habría evitado ~<b>${x.transferencias_evitables}</b> de ${r.analizadas ?? a.total}</span><span>${ESFUERZO[x.esfuerzo] ?? ''}</span></div>
        <ul class="tr-acciones">${x.acciones.map(accion).join('')}</ul>
        ${x.riesgo ? `<p class="tr-riesgo">⚠️ ${s(x.riesgo)}</p>` : ''}
        ${elegida
          ? `<div class="tr-aplicada">✅ Elegida el ${s(fecha(a.aplicada_at))}. ${det.borradores ? `Se crearon <b>${det.borradores}</b> borradores en «Información del negocio» del asistente: complétalos y publícalos para que la IA los use.` : ''}${det.confianza_despues != null && det.confianza_despues !== det.confianza_antes ? ` Confianza mínima: ${Number(det.confianza_antes).toFixed(2)} → ${Number(det.confianza_despues).toFixed(2)}.` : ''}</div>`
          : bloqueada ? ''
          : puedeAplicar
            ? `<button type="button" class="cx-primario" data-tr-aplicar="${i}" ${t.aplicando ? 'disabled' : ''}>Elegir esta solución</button>`
            : '<p class="mi-tile-nota">Solo el administrador de la empresa puede elegir la solución.</p>'}
      </div>`;
  }).join('');

  return `
    <div class="tr-seccion${contraido() ? ' contraida' : ''}" id="tr-analisis">
      <div class="tr-cab">
        <h3>🔁 Análisis de transferencias · ${s(fechaDia(a.desde))} al ${s(fechaDia(a.hasta))}</h3>
        <button type="button" class="tr-contraer" data-tr-contraer aria-expanded="${!contraido()}" aria-controls="tr-cuerpo">${contraido() ? 'Mostrar ▼' : 'Contraer ▲'}</button>
      </div>
      ${contraido() ? `<p class="mi-tile-nota tr-contraida-nota">${(r.patrones ?? []).length} patrones · 3 soluciones${aplicada != null ? ` · ✅ elegida la solución ${aplicada + 1}` : ''}</p>` : `<div id="tr-cuerpo">
      ${r.resumen ? `<p class="tr-resumen">${s(r.resumen)}</p>` : ''}
      <div class="tr-cats">${barras}</div>
      ${pc.tecnica ? `<p class="mi-tile-nota">🛠️ ${pc.tecnica} ${pc.tecnica === 1 ? 'fue una falla técnica' : 'fueron fallas técnicas'} (error del proveedor de IA, respuesta bloqueada o tope por hora): no dependen de la información del negocio y no entran en las soluciones.</p>` : ''}
      <h4 class="tr-sub">Patrones</h4>
      <ul class="tr-patrones">${patrones}</ul>
      <h4 class="tr-sub">Elige una solución</h4>
      <p class="mi-tile-nota">Los borradores no cambian nada hasta que alguien escribe la respuesta real y la publica: la IA nunca inventa datos del negocio.</p>
      <div class="tr-soluciones">${soluciones}</div>
      <p class="mi-tile-nota">Análisis hecho por Claude con los motivos de transferencia y las preguntas de los clientes de esta empresa, sin nombres y con teléfonos, correos y enlaces tapados.</p>
      </div>`}
    </div>`;
}

/**
 * Clics de la tarjeta y la sección. Devuelve true si lo manejó.
 * `repintar` vuelve a dibujar el panel.
 */
export async function clicTransferencias(e, repintar) {
  if (e.target.closest('[data-tr-contraer]')) {
    fijarContraido(!contraido());
    repintar();
    return true;
  }
  if (e.target.closest('[data-tr-abrir]') && contraido()) {
    // "Ver las 3 soluciones" abre la sección si estaba contraída.
    e.preventDefault();
    fijarContraido(false);
    repintar();
    document.getElementById('tr-analisis')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return true;
  }
  if (e.target.closest('[data-tr="analizar"]')) {
    if (t.generando) return true;
    t.generando = true;
    repintar();
    const { data, error } = await t.supabase.functions.invoke('ia-transferencias', { body: { company_id: t.companyId } });
    let msg = data?.error;
    if (error && !msg) { try { msg = (await error.context?.json())?.error; } catch { /* sin cuerpo */ } }
    t.generando = false;
    await cargarTransferencias(t.supabase, t.companyId);
    if (error || data?.error) showToast(msg || 'No se pudo analizar ahora.', 'error');
    else showToast('Análisis listo');
    repintar();
    return true;
  }
  const b = e.target.closest('[data-tr-aplicar]');
  if (b) {
    const i = Number(b.dataset.trAplicar);
    const sol = t.analisis?.resultado?.soluciones?.[i];
    if (!sol || t.aplicando) return true;
    const n = sol.acciones.filter(x => x.tipo === 'borrador').length;
    const conf = sol.acciones.find(x => x.tipo === 'confianza');
    const ok = await showConfirm(`<b>¿Elegir «${s(sol.titulo)}»?</b><br><br>
      ${n ? `Se crearán ${n} borradores en la información del negocio. La IA los usará cuando alguien los complete y publique.<br>` : ''}
      ${conf ? `La confianza mínima de la IA bajará de ${Number(t.analisis.confianza_actual).toFixed(2)} a ${Number(conf.valor).toFixed(2)} de inmediato.<br>` : ''}
      <br>Solo se puede elegir una solución por análisis.`);
    if (!ok) return true;
    t.aplicando = true;
    repintar();
    const { error } = await t.supabase.rpc('aplicar_solucion_transferencias', { p_analisis_id: t.analisis.id, p_indice: i });
    t.aplicando = false;
    if (error) showToast(error.message, 'error');
    else showToast('Solución aplicada');
    await cargarTransferencias(t.supabase, t.companyId);
    repintar();
    return true;
  }
  return false;
}
