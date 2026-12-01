// Tarjeta "⏱️ Seguimiento de respuestas" (Social Hub, v43).
//
// Parecida al indicador de Instagram ("Normalmente responde en menos de
// una hora"; nivel alto = más del 90 % en menos de 10 min), pero
// calculada por MAHP con los mensajes que guarda (función
// message_response_stats, con el RLS del usuario). Puede diferir un
// poco del número de Meta: Meta usa su propio cálculo y no lo publica
// por API. Muestra además cuánto aporta la IA de MAHP.
import { sHtml as s } from '../ui.js';

const est = { supabase: null, companyId: null, cont: null, dias: 30, red: 'total', datos: null };
const RED = { total: 'Todas', instagram: '📸 Instagram', facebook: '📘 Facebook' };

export async function renderSeguimientoRespuestas(supabase, companyId, idCont) {
  Object.assign(est, { supabase, companyId, cont: document.getElementById(idCont) });
  if (!est.cont) return;
  if (!est.cont.dataset.enlazado) {
    est.cont.addEventListener('click', async e => {
      const b = e.target.closest('button[data-dias], button[data-red]');
      if (!b) return;
      if (b.dataset.dias) { est.dias = Number(b.dataset.dias); await cargar(); }
      else { est.red = b.dataset.red; pintar(); }
    });
    est.cont.dataset.enlazado = '1';
  }
  await cargar();
}

async function cargar() {
  est.cont.innerHTML = '<div class="skeleton skeleton-line mid"></div>';
  const { data, error } = await est.supabase.rpc('message_response_stats', { p_company_id: Number(est.companyId), p_days: est.dias });
  if (error) { est.cont.innerHTML = `<p class="mi-vacio">No se pudo calcular: ${s(error.message)}</p>`; return; }
  est.datos = data;
  pintar();
}

const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);
function minutos(m) {
  if (m == null) return '—';
  if (m < 1) return 'menos de 1 min';
  if (m < 60) return `${Math.round(m)} min`;
  if (m < 1440) return `${(m / 60).toLocaleString('es-MX', { maximumFractionDigits: 1 })} h`;
  return `${(m / 1440).toLocaleString('es-MX', { maximumFractionDigits: 1 })} días`;
}

// Niveles al estilo Instagram.
function nivel(r) {
  const p10 = pct(r.en_10min, r.recibidos), p1h = pct(r.en_1h, r.recibidos), p24 = pct(r.en_24h, r.recibidos);
  if (p10 >= 90) return { titulo: 'Nivel alto de respuesta', detalle: `Respondes el ${p10}% de los mensajes en menos de 10 minutos.`, color: '#0f7a3d', siguiente: null };
  if (p1h >= 75) return { titulo: 'Normalmente respondes en menos de una hora', detalle: `Respondes el ${p1h}% de los mensajes en menos de una hora.`, color: '#2563eb',
    siguiente: { nombre: 'Nivel alto de respuesta', regla: 'responder más del 90% de los mensajes en menos de 10 minutos', actual: p10, meta: 90, faltan: Math.max(0, Math.ceil(0.9 * r.recibidos) - r.en_10min) } };
  if (p24 >= 75) return { titulo: 'Normalmente respondes en unas horas', detalle: `Respondes el ${p24}% de los mensajes el mismo día.`, color: '#b45309',
    siguiente: { nombre: 'Responder en menos de una hora', regla: 'responder más del 75% de los mensajes en menos de una hora', actual: p1h, meta: 75, faltan: Math.max(0, Math.ceil(0.75 * r.recibidos) - r.en_1h) } };
  return { titulo: 'Normalmente respondes en un día o más', detalle: `Respondes el ${p24 ?? 0}% de los mensajes el mismo día.`, color: '#c2410c',
    siguiente: { nombre: 'Responder en unas horas', regla: 'responder más del 75% de los mensajes el mismo día', actual: p24, meta: 75, faltan: Math.max(0, Math.ceil(0.75 * r.recibidos) - r.en_24h) } };
}

function barra(valor, meta) {
  return `<div class="rs-barra"><div class="rs-barra-valor" style="width:${Math.min(100, valor ?? 0)}%"></div><div class="rs-barra-meta" style="left:${meta}%" title="Meta: ${meta}%"></div></div>`;
}

function pintar() {
  const d = est.datos;
  const r = (d?.redes ?? []).find(x => x.red === est.red);
  const redes = ['total', ...(d?.redes ?? []).map(x => x.red).filter(x => x !== 'total')];
  const controles = `
    <div class="mi-filtros" style="justify-content:space-between;">
      <div class="mi-seg-ctrl" role="group" aria-label="Red">${redes.map(k => `<button data-red="${k}" aria-pressed="${est.red === k}">${RED[k] ?? k}</button>`).join('')}</div>
      <div class="mi-seg-ctrl" role="group" aria-label="Periodo">${[7, 30, 90].map(n => `<button data-dias="${n}" aria-pressed="${est.dias === n}">${n} días</button>`).join('')}</div>
    </div>`;
  if (!r || !r.recibidos) {
    est.cont.innerHTML = controles + `<p class="mi-rango">Aún no hay mensajes de clientes en los últimos ${est.dias} días para calcular.</p>`;
    return;
  }
  const n = nivel(r);
  const p10 = pct(r.en_10min, r.recibidos), p1h = pct(r.en_1h, r.recibidos);
  const sinResp = r.recibidos - r.respondidos;
  const pIA = pct(r.por_ia, r.respondidos);
  const iaPorMensaje = r.mensajes_entrantes ? r.respuestas_ia / r.mensajes_entrantes : 0;
  // Horas lentas (solo con suficientes mensajes): las 2 con menor % en < 10 min.
  const lentas = (d.horas ?? []).filter(h => h.recibidos >= 3).map(h => ({ ...h, p: pct(h.en_10min, h.recibidos) }))
    .sort((a, b) => a.p - b.p).slice(0, 2).filter(h => h.p < 90);

  const consejos = [];
  if (n.siguiente) consejos.push(`Para llegar a <strong>${s(n.siguiente.nombre)}</strong> necesitas ${s(n.siguiente.regla)}. Hoy vas en ${n.siguiente.actual ?? 0}%: con estos mismos mensajes, te faltaron <strong>${n.siguiente.faltan}</strong> respuestas a tiempo.`);
  if (pIA === 0 || pIA == null) consejos.push('Activa el <strong>modo automático</strong> del asistente (Asistente de IA → Modo) para que la IA conteste al momento lo que ya sabe; tú atiendes solo lo que transfiere.');
  consejos.push('Guarda tus respuestas frecuentes en <strong>Información para la IA → Pregunta frecuente</strong>: la IA las envía tal cual, con sus imágenes (es el equivalente a los "métodos abreviados" de Instagram).');
  if (lentas.length) consejos.push(`Tus horas más lentas: ${lentas.map(h => `<strong>${h.hora}:00–${h.hora + 1}:00</strong> (${h.p}% en < 10 min)`).join(' y ')}. Refuerza quién atiende a esa hora o deja que la IA conteste.`);
  if (sinResp) consejos.push(`${sinResp} mensaje(s) se quedaron <strong>sin respuesta</strong>. Revisa la bandeja: después de 24 h Meta ya no permite contestar.`);
  if (d.conversaciones_sin_respuesta_registrada) consejos.push(`${d.conversaciones_sin_respuesta_registrada} conversación(es) no tienen <strong>ninguna respuesta registrada en MAHP</strong> (no cuentan en el cálculo): pudieron contestarse desde la app de Meta antes de que MAHP guardara esas respuestas, o no pedían respuesta. Revísalas en la bandeja.`);
  consejos.push('En la app de Instagram, configura un <strong>mensaje de bienvenida</strong> y <strong>preguntas frecuentes</strong> al iniciar un chat (Configuración → Herramientas para empresas).');

  est.cont.innerHTML = `
    ${controles}
    <div class="rs-cabecera" style="border-left-color:${n.color};">
      <div class="rs-titulo" style="color:${n.color};">${s(n.titulo)}</div>
      <div class="mi-tile-nota">${s(n.detalle)} Calculado por MAHP con ${r.recibidos.toLocaleString('es-MX')} mensajes recibidos en ${est.dias} días${d.despedidas_sin_respuesta ? ` (sin contar ${d.despedidas_sin_respuesta} despedidas como "gracias" u "ok", que no piden respuesta)` : ''}; puede variar un poco del indicador de Instagram.</div>
    </div>
    <div class="mi-tiles" style="margin-top:10px;">
      <div class="mi-tile"><div class="mi-tile-titulo">Respondidos en menos de 10 min</div><div class="mi-tile-valor">${p10}%</div>${barra(p10, 90)}<div class="mi-tile-nota">Meta de nivel alto: 90%</div></div>
      <div class="mi-tile"><div class="mi-tile-titulo">Respondidos en menos de 1 hora</div><div class="mi-tile-valor">${p1h}%</div>${barra(p1h, 75)}<div class="mi-tile-nota">Meta "menos de una hora": 75%</div></div>
      <div class="mi-tile"><div class="mi-tile-titulo">Tiempo típico de respuesta</div><div class="mi-tile-valor">${s(minutos(r.mediana_min))}</div><div class="mi-tile-nota">mediana · ${sinResp} sin respuesta</div></div>
    </div>
    <div class="mi-bloque">
      <h3>🤖 Respuestas con la IA de MAHP</h3>
      <div class="mi-tiles">
        <div class="mi-tile"><div class="mi-tile-titulo">Mensajes que contestó la IA</div><div class="mi-tile-valor">${pIA ?? 0}%</div><div class="mi-tile-nota">${r.por_ia} de ${r.respondidos} respondidos · el equipo contestó ${r.por_equipo}</div></div>
        <div class="mi-tile"><div class="mi-tile-titulo">Respuestas de IA por mensaje recibido</div><div class="mi-tile-valor">${iaPorMensaje.toLocaleString('es-MX', { maximumFractionDigits: 2 })}</div><div class="mi-tile-nota">${r.respuestas_ia} respuestas de IA / ${r.mensajes_entrantes} mensajes del cliente</div></div>
        <div class="mi-tile"><div class="mi-tile-titulo">Tiempo típico: IA vs. equipo</div><div class="mi-tile-valor" style="font-size:18px;">${s(minutos(r.mediana_ia_min))} <span class="mi-sub">vs.</span> ${s(minutos(r.mediana_equipo_min))}</div><div class="mi-tile-nota">mediana de cada uno</div></div>
      </div>
    </div>
    <div class="mi-bloque">
      <h3>Cómo mejorar el nivel de respuesta</h3>
      <ul class="cm-ul">${consejos.map(c => `<li>${c}</li>`).join('')}</ul>
    </div>`;
}
