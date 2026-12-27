// Cálculos del panel "Seguimiento de respuestas" (v46). Funciones puras,
// sin DOM ni red: las prueba supabase/functions/_shared/ai/respuestas_calculo_test.ts.
//
// Niveles (decisión del PO, 2026-12-01), sobre el % de mensajes
// respondidos en menos de 1 hora; el nivel Alto pide además lo mismo que
// Instagram: más del 90 % en menos de 10 minutos.
//   Bajo  < 60 % en < 1 h
//   Medio 60–75 % en < 1 h
//   Bueno ≥ 75 % en < 1 h
//   Alto  ≥ 90 % en < 10 min

export const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);

export const NIVELES = [
  { clave: 'bajo', nombre: 'Nivel bajo', color: '#c2410c' },
  { clave: 'medio', nombre: 'Nivel medio', color: '#b45309' },
  { clave: 'bueno', nombre: 'Nivel bueno', color: '#2563eb' },
  { clave: 'alto', nombre: 'Nivel alto', color: '#0f7a3d' },
];

/** Nivel actual y qué falta para el siguiente. `r` = resumen del periodo. */
export function nivelRespuesta(r) {
  if (!r || !r.recibidos) return null;
  const p1h = pct(r.en_1h, r.recibidos), p10 = pct(r.en_10min, r.recibidos);
  const faltan = (meta, logrados) => Math.max(0, Math.ceil((meta / 100) * r.recibidos) - logrados);
  let i;
  if (p10 >= 90) i = 3;
  else if (p1h >= 75) i = 2;
  else if (p1h >= 60) i = 1;
  else i = 0;
  const siguiente = [
    { regla: 'responder el 60% de los mensajes en menos de 1 hora', actual: p1h, meta: 60, faltan: faltan(60, r.en_1h) },
    { regla: 'responder el 75% de los mensajes en menos de 1 hora', actual: p1h, meta: 75, faltan: faltan(75, r.en_1h) },
    { regla: 'responder el 90% de los mensajes en menos de 10 minutos', actual: p10, meta: 90, faltan: faltan(90, r.en_10min) },
    null,
  ][i];
  return { ...NIVELES[i], indice: i, p1h, p10, siguiente: siguiente && { ...siguiente, nombre: NIVELES[i + 1].nombre } };
}

/** Cambio % contra el periodo anterior; null si no hay con qué comparar. */
export function cambio(actual, anterior) {
  if (actual == null || anterior == null || !Number(anterior)) return null;
  return Math.round(((actual - anterior) / anterior) * 1000) / 10;
}

/** Las cifras del panel a partir del json de message_response_timeseries. */
// Con menos de 10 mensajes, el periodo anterior no sirve para comparar.
export const MIN_COMPARABLE = 10;

export function metricas(d) {
  const a = d?.actual;
  const p = d?.anterior?.recibidos >= MIN_COMPARABLE ? d.anterior : null;
  if (!a) return null;
  const automat = x => pct(x?.por_ia ?? 0, x?.respondidos ?? 0);
  const porMensaje = x => (x?.mensajes_entrantes ? Math.round((x.respuestas_ia / x.mensajes_entrantes) * 100) / 100 : 0);
  const porConv = x => (x?.conversaciones ? Math.round((x.respuestas_ia / x.conversaciones) * 100) / 100 : 0);
  // v84: conversaciones resueltas por la IA sola (null si la base aún no lo calcula).
  const pctResueltas = x => (x?.resueltas_ia == null ? null : pct(x.resueltas_ia, x.conversaciones));
  return {
    recibidos: a.recibidos, respondidos: a.respondidos,
    pctRespondido: pct(a.respondidos, a.recibidos), pctSinResponder: pct(a.recibidos - a.respondidos, a.recibidos),
    promedio: a.promedio_min, mediana: a.mediana_min,
    automatizacion: automat(a), manual: a.respondidos ? Math.round((100 - automat(a)) * 10) / 10 : null,
    iaPorMensaje: porMensaje(a), iaPorConversacion: porConv(a),
    promedioIA: a.promedio_ia_min, promedioEquipo: a.promedio_equipo_min,
    conversaciones: a.conversaciones ?? 0,
    resueltasIA: a.resueltas_ia ?? null, pctResueltasIA: pctResueltas(a),
    transferidas: a.transferidas ?? null, atendidasEquipo: a.atendidas_equipo ?? null,
    tendencia: {
      promedio: cambio(a.promedio_min, p?.promedio_min),
      pctRespondido: p ? Math.round((pct(a.respondidos, a.recibidos) - pct(p.respondidos, p.recibidos)) * 10) / 10 : null,
      automatizacion: p?.respondidos ? Math.round((automat(a) - automat(p)) * 10) / 10 : null,
      iaPorMensaje: p?.mensajes_entrantes ? Math.round((porMensaje(a) - porMensaje(p)) * 100) / 100 : null,
      conversaciones: cambio(a.conversaciones, p?.conversaciones),
      pctResueltasIA: pctResueltas(a) != null && p?.conversaciones && pctResueltas(p) != null
        ? Math.round((pctResueltas(a) - pctResueltas(p)) * 10) / 10 : null,
    },
    nivel: nivelRespuesta(a),
  };
}

export function textoMinutos(m) {
  if (m == null) return '—';
  if (m < 1) return 'menos de 1 min';
  if (m < 60) return `${Math.round(m)} min`;
  if (m < 1440) return `${(Math.round((m / 60) * 10) / 10).toLocaleString('es-MX')} h`;
  return `${(Math.round((m / 1440) * 10) / 10).toLocaleString('es-MX')} días`;
}

/**
 * Recomendaciones automáticas. Cada una: { tipo: 'alerta'|'mejora'|'bien', texto }.
 * Solo afirma lo que dicen los datos.
 */
export function insights(d) {
  const x = metricas(d);
  if (!x) return [];
  const out = [];
  const t = x.tendencia;
  if (d.pendientes_24h > 0) {
    out.push({ tipo: 'alerta', texto: `Hay ${d.pendientes_24h} conversación(es) sin respuesta desde hace más de 24 horas. Meta ya no permite contestarlas desde MAHP: revisa la bandeja.` });
  }
  if (t.promedio != null && Math.abs(t.promedio) >= 10) {
    out.push(t.promedio > 0
      ? { tipo: 'alerta', texto: `El tiempo promedio de respuesta aumentó ${t.promedio}% contra el periodo anterior.` }
      : { tipo: 'bien', texto: `El tiempo promedio de respuesta bajó ${Math.abs(t.promedio)}% contra el periodo anterior.` });
  }
  const sem = d.semana ?? [];
  const finde = sem.find(s => s.fin_de_semana), entre = sem.find(s => !s.fin_de_semana);
  if (finde && entre && finde.recibidos >= 5 && entre.recibidos >= 5) {
    const pf = pct(finde.en_1h, finde.recibidos), pe = pct(entre.en_1h, entre.recibidos);
    if (pe - pf >= 10) out.push({ tipo: 'mejora', texto: `Los fines de semana la velocidad baja: ${pf}% respondido en menos de 1 hora, contra ${pe}% entre semana.` });
  }
  const lentas = (d.horas ?? []).filter(h => h.recibidos >= 5).map(h => ({ ...h, p: pct(h.en_10min, h.recibidos) }))
    .sort((a, b) => a.p - b.p).slice(0, 2).filter(h => h.p < 50);
  if (lentas.length) out.push({ tipo: 'mejora', texto: `Horas más lentas: ${lentas.map(h => `${h.hora}:00–${h.hora + 1}:00 (${h.p}% en menos de 10 min)`).join(' y ')}.` });
  if (x.automatizacion != null && x.respondidos >= 10) {
    if (x.automatizacion >= 50) out.push({ tipo: 'bien', texto: `La IA de MAHP contestó el ${x.automatizacion}% de los mensajes respondidos, con un promedio de ${textoMinutos(x.promedioIA)}.` });
    else out.push({ tipo: 'mejora', texto: `La IA contestó el ${x.automatizacion}% de las respuestas. Agrega preguntas frecuentes en "Información para la IA" para que conteste más sola.` });
  }
  if (x.nivel?.siguiente) out.push({ tipo: 'mejora', texto: `Para alcanzar ${x.nivel.siguiente.nombre} debes ${x.nivel.siguiente.regla}. Con los mensajes de este periodo te faltaron ${x.nivel.siguiente.faltan} respuestas a tiempo.` });
  if (x.mediana != null && x.promedio != null && x.promedio > x.mediana * 3 && x.promedio - x.mediana > 30) {
    out.push({ tipo: 'mejora', texto: `El promedio (${textoMinutos(x.promedio)}) es mucho mayor que el tiempo típico (${textoMinutos(x.mediana)}): unos pocos mensajes tardaron mucho, probablemente de noche o fuera de horario.` });
  }
  return out;
}
