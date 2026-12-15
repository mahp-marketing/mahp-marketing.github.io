// Cálculos del tablero de Resumen (rediseño 2026-12-15). Sin DOM ni red:
// recibe filas ya leídas y devuelve cifras, para poder probarlo con Node
// (tests/unit/rediseno.test.mjs).
//
// Reglas:
//   * Periodo = últimos N días, incluido hoy. El anterior dura lo mismo.
//   * Sin datos suficientes no hay tendencia (null), nunca un 0 % inventado.
//   * Las publicaciones de Meta no guardan campaña: con una campaña elegida
//     solo se calcula la actividad.

export const PERIODOS = { 7: '7 días', 28: '4 semanas', 84: '12 semanas' };

/** Fecha de hoy en México central (mismo corte que el resto de MAHP). */
export const hoyMx = (ahora = Date.now()) => new Date(ahora - 6 * 3600e3).toISOString().slice(0, 10);
export const sumarDias = (f, n) => new Date(Date.parse(`${f}T00:00:00Z`) + n * 86400e3).toISOString().slice(0, 10);
const diaDe = iso => hoyMx(Date.parse(iso));
const entre = (f, a, b) => f >= a && f <= b;
const esPieza = p => p.published_at && String(p.media_type ?? '').toUpperCase() !== 'STORY';

export function rangos(dias, hoy) {
  const desde = sumarDias(hoy, -(dias - 1));
  return { desde, hasta: hoy, antesDesde: sumarDias(desde, -dias), antesHasta: sumarDias(desde, -1) };
}

/** Cambio porcentual; null si no hay con qué comparar. */
export const cambio = (actual, previo) => (previo > 0 ? Math.round((actual - previo) / previo * 100) : null);

export function resumirActividad(actividades, dias, hoy, campania = null) {
  const r = rangos(dias, hoy);
  const lista = campania ? actividades.filter(a => a.campaign_id === campania) : actividades;
  const act = lista.filter(a => entre(a.fecha, r.desde, r.hasta));
  const ant = lista.filter(a => entre(a.fecha, r.antesDesde, r.antesHasta));
  const hechas = xs => xs.filter(a => a.status === 'completada').length;
  return { programadas: act.length, completadas: hechas(act), previas: hechas(ant), cambio: cambio(hechas(act), hechas(ant)) };
}

export function resumirContenido(posts, dias, hoy) {
  const r = rangos(dias, hoy);
  const ps = posts.filter(esPieza).map(p => diaDe(p.published_at));
  const n = ps.filter(d => entre(d, r.desde, r.hasta)).length;
  const previas = ps.filter(d => entre(d, r.antesDesde, r.antesHasta)).length;
  // Solo se compara si MAHP ya guardaba publicaciones desde el inicio del periodo anterior.
  const completo = ps.some(d => d <= r.antesDesde);
  return { publicadas: n, previas: completo ? previas : null, cambio: completo ? cambio(n, previas) : null, hayDatos: ps.length > 0 };
}

/** Barras: por día en 7 días; por semana en 4 y 12 semanas. */
export function serieGrafica(actividades, posts, dias, hoy, campania = null) {
  const paso = dias === 7 ? 1 : 7;
  const { desde } = rangos(dias, hoy);
  const barras = Array.from({ length: dias / paso }, (_, i) => {
    const a = sumarDias(desde, i * paso);
    return { desde: a, hasta: sumarDias(a, paso - 1), actividades: 0, contenido: 0 };
  });
  const sumar = (f, clave) => { const b = barras.find(x => entre(f, x.desde, x.hasta)); if (b) b[clave]++; };
  actividades.filter(x => x.status === 'completada' && (!campania || x.campaign_id === campania)).forEach(x => sumar(x.fecha, 'actividades'));
  if (!campania) posts.filter(esPieza).forEach(p => sumar(diaDe(p.published_at), 'contenido'));
  return barras;
}

export function resumirCampanias(campanias, actividades, hoy) {
  const activas = campanias.filter(c => c.status === 'activa');
  const en14 = sumarDias(hoy, 14);
  return {
    activas: activas.length,
    porTerminar: activas.filter(c => c.end_date && entre(c.end_date, hoy, en14)).length,
    vencidas: activas.filter(c => c.end_date && c.end_date < hoy),
    sinPlan: activas.filter(c => (!c.end_date || c.end_date >= hoy) && !actividades.some(a => a.campaign_id === c.id && a.fecha >= hoy)),
  };
}

const s = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

/**
 * Siguientes acciones, de más a menos urgente. Todas salen de datos reales
 * (origen 'dato'), salvo la tarea del Asesor, que escribió la IA ('ia').
 * Un valor null significa "no se pudo leer": esa regla se omite.
 */
export function siguientesAcciones({ conexiones, sinResponder, actividades, campanias, oportunidades, tareaIA }, hoy) {
  const out = [];
  const dato = (titulo, porque, boton, tab, vista = '') => out.push({ titulo, porque, boton, tab, vista, origen: 'dato' });
  const caidas = conexiones?.filter(c => c.status !== 'conectada') ?? [];
  if (caidas.length) dato('Reconecta tus redes', `${s(caidas.length, 'cuenta de Meta no está conectada', 'cuentas de Meta no están conectadas')}: no llegan sus mensajes ni sus estadísticas.`, 'Ir a conexiones', 'social-hub');
  if (sinResponder > 0) dato('Responde a tus clientes', `${s(sinResponder, 'conversación nueva espera', 'conversaciones nuevas esperan')} atención. Meta solo deja contestar durante un tiempo limitado.`, 'Abrir bandeja', 'social-hub');
  const atrasadas = actividades.filter(a => a.status !== 'completada' && a.fecha < hoy && a.fecha >= sumarDias(hoy, -30));
  if (atrasadas.length) dato('Ponte al día con lo atrasado', `${s(atrasadas.length, 'actividad de los últimos 30 días sigue', 'actividades de los últimos 30 días siguen')} sin completar.`, 'Ver calendario', 'calendario');
  if (conexiones && !conexiones.length) dato('Conecta Facebook e Instagram', 'Sin conexión no hay mensajes ni estadísticas de tus publicaciones.', 'Conectar', 'social-hub');
  const en7 = actividades.filter(a => a.fecha >= hoy && a.fecha <= sumarDias(hoy, 6) && a.status !== 'completada');
  if (!en7.length) dato('Planea tu próxima semana', 'No hay actividades pendientes programadas para los próximos 7 días.', 'Programar', 'calendario');
  const sinDueno = en7.filter(a => !a.assigned_to);
  if (sinDueno.length) dato('Asigna responsables', `${s(sinDueno.length, 'actividad de esta semana no tiene', 'actividades de esta semana no tienen')} a una persona a cargo.`, 'Asignar', 'calendario');
  const camp = resumirCampanias(campanias, actividades, hoy);
  if (camp.sinPlan.length) dato(`Dale actividades a «${camp.sinPlan[0].name}»`, 'La campaña está activa, pero no tiene nada programado de hoy en adelante.', 'Programar', 'calendario');
  if (camp.vencidas.length) dato(`Revisa la campaña «${camp.vencidas[0].name}»`, 'Ya pasó su fecha de fin y sigue marcada como activa.', 'Ver campañas', 'campanias');
  if (tareaIA) out.push({ titulo: tareaIA.titulo, porque: tareaIA.por_que || 'Tarea pendiente de tu plan de crecimiento.', boton: 'Ver en el Asesor', tab: 'inteligencia', vista: '', origen: 'ia' });
  const o = oportunidades?.[0];
  if (o) dato(`Aprovecha «${o.title}»`, `Es la oportunidad vigente con mayor prioridad${o.score != null ? ` (${o.score}/100)` : ''}.`, 'Ver oportunidad', 'contenido', 'oportunidades');
  return out;
}
