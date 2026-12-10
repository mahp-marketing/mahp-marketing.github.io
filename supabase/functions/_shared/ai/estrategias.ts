// Motor de estrategias para restaurantes (v62) — "Restaurant Strategic
// Intelligence System" (RSIS, investigación del PO 2026-12-09).
// Lógica pura y probada: biblioteca de 30 estrategias (RS-01…RS-30), matriz
// objetivo × presupuesto, modificadores por tipo de restaurante y por
// contexto, candados y puntuación 0–100. La IA solo redacta las ideas: qué
// estrategia se recomienda y con qué puntuación lo decide este código.
// ROI, tiempos, pesos y puntuaciones son ESTIMACIONES del RSIS; se
// recalibrarán con los resultados reales de cada negocio.

export type Objetivo =
  | 'ventas' | 'trafico' | 'reservas' | 'pedidos' | 'posicionamiento'
  | 'seguidores' | 'fidelizar' | 'ticket' | 'recomendaciones' | 'frecuencia';
export type Nivel = 'bajo' | 'medio' | 'alto';
export type Tipo = 'restaurante' | 'cafeteria' | 'comida_rapida' | 'casual' | 'autor' | 'bar' | 'delivery' | 'mariscos';

export const OBJETIVOS: Record<Objetivo, string> = {
  ventas: 'Aumentar ventas', trafico: 'Más visitas al restaurante', reservas: 'Generar reservas', pedidos: 'Incrementar pedidos',
  posicionamiento: 'Posicionamiento local', seguidores: 'Ganar seguidores', fidelizar: 'Fidelizar clientes',
  ticket: 'Subir el ticket promedio', recomendaciones: 'Generar recomendaciones', frecuencia: 'Que vuelvan más seguido',
};
export const PRESUPUESTOS: Record<Nivel, string> = {
  bajo: 'Bajo (menos de $3,000 al mes)', medio: 'Medio ($3,000 a $15,000 al mes)', alto: 'Alto (más de $15,000 al mes)',
};

export interface Estrategia {
  id: string; nombre: string; descripcion: string; objetivo: Objetivo; secundarios: Objetivo[];
  inversion: Nivel; riesgo: Nivel; dias: number; psicologia: string[]; canales: string[]; kpi: string;
  framework: string | null; ideales: Tipo[] | 'todos'; excluidos: Tipo[];
}

const E = (
  id: string, nombre: string, descripcion: string, objetivo: Objetivo, secundarios: Objetivo[], inversion: Nivel, riesgo: Nivel,
  dias: number, psicologia: string[], canales: string[], kpi: string, framework: string | null, ideales: Tipo[] | 'todos', excluidos: Tipo[] = [],
): Estrategia => ({ id, nombre, descripcion, objetivo, secundarios, inversion, riesgo, dias, psicologia, canales, kpi, framework, ideales, excluidos });

export const BIBLIOTECA: Estrategia[] = [
  E('RS-01', 'Combo de quincena', 'Combo de mayor valor con precio cerrado los días de quincena', 'ventas', ['trafico', 'ticket'], 'bajo', 'bajo', 14, ['urgencia'], ['WhatsApp', 'Instagram', 'Google Business Profile'], 'Unidades del combo y ventas de quincena', 'FW-05', ['casual', 'comida_rapida'], ['autor']),
  E('RS-02', 'Ingeniería de menú', 'Reordenar y destacar platillos de alto margen con anclaje de precio', 'ventas', ['ticket'], 'bajo', 'bajo', 30, ['autoridad'], ['Menú', 'Tienda'], 'Margen y ticket promedio', 'FW-02', 'todos'),
  E('RS-03', 'Lanzamiento con escasez', 'Producto nuevo en cantidad diaria limitada', 'ventas', ['seguidores', 'recomendaciones'], 'medio', 'medio', 10, ['curiosidad', 'escasez', 'autoridad'], ['Instagram', 'TikTok', 'Google Business Profile'], 'Unidades vendidas y agotados', 'FW-01', ['casual', 'autor', 'comida_rapida'], ['delivery']),
  E('RS-04', 'Oferta para seguidores', '"Muestra este reel" con beneficio en el restaurante', 'trafico', ['seguidores'], 'bajo', 'bajo', 7, ['reciprocidad', 'exclusividad'], ['Instagram', 'TikTok', 'Facebook'], 'Canjes del código de redes', 'FW-05', 'todos', ['delivery']),
  E('RS-05', 'Pauta de radio corto', 'Anuncios a 3–5 km con video de comida y ruta', 'trafico', ['seguidores', 'posicionamiento'], 'medio', 'bajo', 14, ['prueba social'], ['Meta Ads'], 'Rutas solicitadas y mensajes', 'FW-03', 'todos'),
  E('RS-06', 'Día ancla temático', 'Convertir un día flojo en un evento fijo semanal', 'trafico', ['ventas', 'frecuencia'], 'medio', 'medio', 42, ['comunidad', 'FOMO'], ['Instagram', 'Facebook', 'WhatsApp'], 'Ventas del día vs. promedio', 'FW-02', ['casual', 'bar', 'comida_rapida'], ['delivery']),
  E('RS-07', 'Reserva en un toque', 'Botón de reserva en Google, Instagram y WhatsApp con recordatorio 24 h', 'reservas', [], 'bajo', 'bajo', 7, ['urgencia'], ['Google Business Profile', 'Instagram', 'WhatsApp'], 'Reservas por semana y no-show', null, ['casual', 'autor', 'mariscos'], ['delivery', 'comida_rapida']),
  E('RS-08', 'Preventa de fechas clave', 'Mesas con anticipo para fechas de alta demanda', 'reservas', ['ventas'], 'bajo', 'bajo', 21, ['FOMO', 'exclusividad', 'escasez'], ['WhatsApp', 'Instagram', 'Facebook'], 'Reservas con anticipo', 'FW-04', ['autor', 'bar', 'casual', 'mariscos'], ['delivery']),
  E('RS-09', 'Paquetes de grupo', 'Menú cerrado para cumpleaños, empresas y despedidas', 'reservas', ['ticket', 'ventas'], 'bajo', 'bajo', 21, ['comunidad'], ['WhatsApp', 'Facebook'], 'Grupos reservados', null, ['casual', 'mariscos', 'bar'], ['delivery', 'cafeteria']),
  E('RS-10', 'Pedido directo por WhatsApp', 'Catálogo y beneficio por pedir directo y no por agregador', 'pedidos', ['fidelizar'], 'bajo', 'bajo', 14, ['reciprocidad'], ['WhatsApp'], 'Pedidos directos por semana', 'FW-02', ['delivery', 'comida_rapida']),
  E('RS-11', 'Horario de antojo', 'Pauta y Stories de 18 a 21 h con combo de pedido', 'pedidos', ['ventas'], 'medio', 'bajo', 7, ['urgencia', 'curiosidad'], ['Instagram', 'Meta Ads'], 'Pedidos en horario de cena', 'FW-05', ['delivery', 'comida_rapida']),
  E('RS-12', 'Reactivación de pedidos', 'Mensaje a quien no pide en 30 días con beneficio', 'pedidos', ['frecuencia'], 'bajo', 'bajo', 7, ['reciprocidad'], ['WhatsApp'], 'Clientes reactivados', null, ['delivery', 'comida_rapida']),
  E('RS-13', 'Ficha de Google al 100 %', 'Categoría precisa, fotos semanales, menú, publicaciones y respuestas', 'posicionamiento', ['trafico', 'reservas'], 'bajo', 'bajo', 42, ['prueba social'], ['Google Business Profile'], 'Llamadas, rutas y clics en la ficha', 'FW-10', 'todos'),
  E('RS-14', 'Motor de reseñas', 'QR en mesa y mensaje post-visita para pedir reseñas (sin regalos a cambio) y responder todas en 24 h', 'posicionamiento', ['recomendaciones', 'trafico'], 'bajo', 'bajo', 28, ['prueba social', 'reciprocidad'], ['Google Business Profile', 'WhatsApp'], 'Reseñas nuevas y calificación', 'FW-10', 'todos'),
  E('RS-15', 'Colaboración con marca local', 'Platillo o evento conjunto con una marca querida de la ciudad', 'posicionamiento', ['seguidores'], 'bajo', 'bajo', 28, ['comunidad', 'autoridad'], ['Instagram', 'Facebook'], 'Alcance cruzado y ventas de la colaboración', 'FW-10', 'todos'),
  E('RS-16', 'Serie con formato fijo', 'Mismo formato y misma persona cada semana', 'seguidores', ['posicionamiento'], 'bajo', 'bajo', 49, ['storytelling'], ['Instagram', 'TikTok'], 'Seguidores locales e interacción', null, 'todos'),
  E('RS-17', 'Microcreadores locales', '3 a 5 creadores de la ciudad con código propio', 'seguidores', ['trafico'], 'medio', 'medio', 14, ['autoridad', 'prueba social'], ['Instagram', 'TikTok'], 'Canjes por código y seguidores locales', 'FW-03', ['casual', 'comida_rapida', 'bar', 'cafeteria']),
  E('RS-18', 'Reto UGC con premio', 'Video con hashtag a cambio de un regalo', 'seguidores', ['recomendaciones'], 'bajo', 'medio', 10, ['comunidad', 'gamificación'], ['TikTok', 'Instagram'], 'Videos de clientes', null, ['comida_rapida', 'bar', 'cafeteria'], ['autor']),
  E('RS-19', 'Beneficio de segunda visita', 'Regalo con vigencia de 14 días tras la primera visita', 'fidelizar', ['frecuencia', 'recomendaciones'], 'bajo', 'bajo', 14, ['reciprocidad', 'urgencia'], ['WhatsApp', 'Tienda'], 'Retorno a 30 días', 'FW-03', 'todos'),
  E('RS-20', 'Sellos o puntos digitales', 'Recompensa por frecuencia de visita', 'fidelizar', ['frecuencia'], 'bajo', 'bajo', 45, ['gamificación'], ['WhatsApp', 'Tienda'], 'Frecuencia mensual', null, ['cafeteria', 'comida_rapida', 'casual']),
  E('RS-21', 'Club VIP', 'Invitación a los mejores clientes: preventas y menú secreto', 'fidelizar', ['recomendaciones'], 'bajo', 'bajo', 30, ['exclusividad', 'comunidad'], ['WhatsApp', 'Instagram'], 'Visitas de miembros VIP', null, ['autor', 'bar', 'casual']),
  E('RS-22', 'Upselling guiado', 'Sugerencia fija de complemento por platillo', 'ticket', ['ventas'], 'bajo', 'bajo', 14, ['autoridad'], ['Tienda'], 'Ticket promedio', 'FW-02', 'todos', ['delivery']),
  E('RS-23', 'Combo con postre y bebida', 'Combo que agrega, no que descuenta', 'ticket', ['ventas'], 'bajo', 'bajo', 7, ['reciprocidad'], ['Menú', 'Instagram'], 'Ticket promedio y % de mesas con postre', null, ['casual', 'comida_rapida', 'delivery'], ['autor']),
  E('RS-24', 'Experiencia premium', 'Menú degustación, maridaje o mesa del chef', 'ticket', ['posicionamiento'], 'medio', 'medio', 30, ['autoridad', 'exclusividad'], ['Instagram', 'WhatsApp'], 'Ventas de la experiencia', 'FW-04', ['autor', 'mariscos'], ['comida_rapida', 'cafeteria', 'delivery']),
  E('RS-25', 'Programa de referidos', '"Trae a un amigo": ganan los dos', 'recomendaciones', ['trafico'], 'bajo', 'bajo', 30, ['reciprocidad', 'comunidad'], ['WhatsApp'], 'Clientes nuevos por referido', null, 'todos'),
  E('RS-26', 'Platillo de firma compartible', 'Un platillo diseñado para grabarse', 'recomendaciones', ['seguidores', 'ventas'], 'medio', 'medio', 45, ['curiosidad', 'prueba social'], ['Instagram', 'TikTok'], 'Menciones y unidades vendidas', 'FW-01', ['casual', 'bar', 'comida_rapida', 'cafeteria'], ['delivery']),
  E('RS-27', 'Ritual de servicio memorable', 'Un gesto repetible que la gente cuenta', 'recomendaciones', ['fidelizar'], 'bajo', 'bajo', 45, ['storytelling'], ['Tienda', 'Instagram'], 'Reseñas que mencionan la experiencia', null, ['autor', 'casual'], ['delivery']),
  E('RS-28', 'Menú rotativo semanal', 'Platillo de la semana que invita a volver', 'frecuencia', ['ventas'], 'bajo', 'bajo', 30, ['curiosidad', 'escasez'], ['Instagram', 'WhatsApp'], 'Visitas repetidas por mes', null, ['cafeteria', 'casual', 'comida_rapida']),
  E('RS-29', 'Membresía de pago', 'Cuota mensual con beneficio diario o semanal', 'frecuencia', ['fidelizar'], 'bajo', 'medio', 45, ['exclusividad', 'gamificación'], ['WhatsApp', 'Tienda'], 'Miembros activos', null, ['cafeteria'], ['bar', 'delivery']),
  E('RS-30', 'Reactivación a 45 días', 'Mensaje "te extrañamos" con incentivo', 'frecuencia', ['fidelizar'], 'bajo', 'bajo', 7, ['reciprocidad'], ['WhatsApp'], 'Clientes reactivados', 'FW-07', 'todos'),
];

const POR_ID = new Map(BIBLIOTECA.map((e) => [e.id, e]));
export const estrategia = (id: string) => POR_ID.get(String(id ?? '').trim().toUpperCase()) ?? null;

export const FRAMEWORKS: Record<string, string> = {
  'FW-01': 'Lanzamiento de producto', 'FW-02': 'Incremento de ventas', 'FW-03': 'Captación de clientes', 'FW-04': 'Evento especial',
  'FW-05': 'Promoción', 'FW-06': 'Temporada alta', 'FW-07': 'Temporada baja', 'FW-08': 'Apertura', 'FW-09': 'Reapertura', 'FW-10': 'Campaña local',
};

// Matriz base (Fase 6 del RSIS): objetivo × presupuesto → 3 estrategias.
export const MATRIZ: Record<Objetivo, Record<Nivel, string[]>> = {
  ventas: { bajo: ['RS-02', 'RS-01', 'RS-22'], medio: ['RS-02', 'RS-03', 'RS-05'], alto: ['RS-03', 'RS-05', 'RS-24'] },
  trafico: { bajo: ['RS-04', 'RS-13', 'RS-06'], medio: ['RS-05', 'RS-04', 'RS-17'], alto: ['RS-05', 'RS-17', 'RS-06'] },
  reservas: { bajo: ['RS-07', 'RS-08', 'RS-09'], medio: ['RS-07', 'RS-08', 'RS-05'], alto: ['RS-08', 'RS-09', 'RS-05'] },
  pedidos: { bajo: ['RS-10', 'RS-12', 'RS-23'], medio: ['RS-10', 'RS-11', 'RS-12'], alto: ['RS-11', 'RS-10', 'RS-17'] },
  posicionamiento: { bajo: ['RS-13', 'RS-14', 'RS-15'], medio: ['RS-13', 'RS-14', 'RS-17'], alto: ['RS-14', 'RS-17', 'RS-05'] },
  seguidores: { bajo: ['RS-16', 'RS-18', 'RS-04'], medio: ['RS-17', 'RS-16', 'RS-18'], alto: ['RS-17', 'RS-26', 'RS-05'] },
  fidelizar: { bajo: ['RS-19', 'RS-30', 'RS-20'], medio: ['RS-19', 'RS-20', 'RS-21'], alto: ['RS-20', 'RS-21', 'RS-29'] },
  ticket: { bajo: ['RS-22', 'RS-23', 'RS-02'], medio: ['RS-22', 'RS-02', 'RS-24'], alto: ['RS-24', 'RS-22', 'RS-09'] },
  recomendaciones: { bajo: ['RS-25', 'RS-27', 'RS-14'], medio: ['RS-25', 'RS-26', 'RS-27'], alto: ['RS-26', 'RS-17', 'RS-25'] },
  frecuencia: { bajo: ['RS-30', 'RS-28', 'RS-20'], medio: ['RS-20', 'RS-28', 'RS-30'], alto: ['RS-29', 'RS-20', 'RS-21'] },
};

// Modificadores por tipo de restaurante (subir = entra como candidata con ajuste máximo).
export const MOD_TIPO: Partial<Record<Tipo, { subir: string[]; bajar: string[]; excluir: string[] }>> = {
  cafeteria: { subir: ['RS-20', 'RS-29', 'RS-28'], bajar: ['RS-09'], excluir: ['RS-24'] },
  comida_rapida: { subir: ['RS-20', 'RS-18', 'RS-01'], bajar: ['RS-08'], excluir: ['RS-24'] },
  casual: { subir: ['RS-09', 'RS-19', 'RS-23'], bajar: ['RS-29'], excluir: [] },
  autor: { subir: ['RS-21', 'RS-24', 'RS-08', 'RS-27'], bajar: ['RS-04'], excluir: ['RS-01', 'RS-18', 'RS-23'] },
  bar: { subir: ['RS-06', 'RS-08', 'RS-21'], bajar: ['RS-28'], excluir: ['RS-29'] },
  delivery: { subir: ['RS-10', 'RS-11', 'RS-12'], bajar: ['RS-17'], excluir: ['RS-07', 'RS-09', 'RS-22', 'RS-27'] },
  mariscos: { subir: ['RS-09', 'RS-07', 'RS-08'], bajar: ['RS-29'], excluir: [] },
};

/** Tipo de restaurante a partir del giro de la empresa; null si el giro no es de alimentos y bebidas (el motor no aplica). */
export function tipoDeGiro(industry: string | null | undefined, otro?: string | null): Tipo | null {
  if (industry === 'cafeteria') return 'cafeteria';
  if (industry === 'bar') return 'bar';
  const t = `${industry === 'otro' ? otro ?? '' : ''}`.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (industry === 'restaurante' && !t) return 'restaurante';
  if (!t) return null;
  if (/dark kitchen|cocina fantasma|delivery|a domicilio/.test(t)) return 'delivery';
  if (/cafe|panader|pasteler|reposter/.test(t)) return 'cafeteria';
  if (/mariscos|marisquer|cortes|asador|parrilla|brunch|steak/.test(t)) return 'mariscos';
  if (/autor|gourmet|alta cocina|fine dining|degustacion/.test(t)) return 'autor';
  if (/taco|taquer|hamburgues|pizz|hot ?dog|alitas|torta|comida rapida|food ?truck|antojit/.test(t)) return 'comida_rapida';
  if (/\bbar\b|cantina|cerveceria|mezcaler|coctel|pub/.test(t)) return 'bar';
  if (/restaur|comida|cocina|fonda|loncher|sushi|buffet|gastro/.test(t)) return 'casual';
  return null;
}

export interface Contexto {
  hoy: string;                               // AAAA-MM-DD (hora de México)
  eventos?: { titulo: string; inicia: string }[];
  // Reseñas de Google Maps, cuando estén conectadas: activan el candado de reputación.
  google?: { calificacion: number; resenas: number } | null;
}
export interface Recomendacion {
  id: string; nombre: string; descripcion: string; puntuacion: number; razones: string[];
  framework: string | null; psicologia: string[]; canales: string[]; kpi: string;
}

const NIVEL: Record<Nivel, number> = { bajo: 0, medio: 1, alto: 2 };
const RIESGO: Record<Nivel, number> = { bajo: 0, medio: 10, alto: 25 };
// Meses de temporada baja típica en México (estimación): cuesta de enero y septiembre.
export const MESES_BAJOS = [1, 9];

const dias = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** Días hasta la próxima quincena (día 15 o último día del mes); 0 si hoy es quincena. */
export function diasAQuincena(hoy: string): number {
  const [y, m, d] = hoy.split('-').map(Number);
  const ultimo = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d <= 15) return 15 - d;
  return ultimo - d;
}

/**
 * Recomienda las 3 mejores estrategias del RSIS para un restaurante.
 * Capas en orden: candados → calendario → tipo → matriz base; luego la
 * puntuación S = 0.30·O + 0.15·T + 0.15·F + 0.15·M + 0.15·E + 0.10·N − R.
 */
export function recomendar(o: { objetivo: Objetivo; presupuesto: Nivel; tipo: Tipo; contexto: Contexto }, max = 3): Recomendacion[] {
  const { objetivo, presupuesto, tipo, contexto } = o;
  const mod = MOD_TIPO[tipo] ?? { subir: [], bajar: [], excluir: [] };
  const razones = new Map<string, string[]>();
  const nota = (id: string, r: string) => razones.set(id, [...(razones.get(id) ?? []), r]);
  const candidatas = new Set<string>(MATRIZ[objetivo][presupuesto]);
  MATRIZ[objetivo][presupuesto].forEach((id) => nota(id, `encaja con "${OBJETIVOS[objetivo]}" y presupuesto ${presupuesto}`));
  mod.subir.forEach((id) => {
    const e = estrategia(id)!;
    if (e.objetivo === objetivo || e.secundarios.includes(objetivo)) { candidatas.add(id); nota(id, 'funciona especialmente en este tipo de negocio'); }
  });

  // Calendario
  const mes = Number(contexto.hoy.slice(5, 7));
  const q = diasAQuincena(contexto.hoy);
  const fecha = (contexto.eventos ?? []).map((x) => ({ ...x, faltan: dias(contexto.hoy, x.inicia) }))
    .filter((x) => x.faltan >= 7 && x.faltan <= 42).sort((a, b) => a.faltan - b.faltan)[0] ?? null;
  const bajo = MESES_BAJOS.includes(mes);
  const momento = new Map<string, number>();
  const sumar = (id: string, pts: number, r: string) => { momento.set(id, Math.min(100, (momento.get(id) ?? 0) + pts)); nota(id, r); };
  if (q <= 5) { candidatas.add('RS-01'); sumar('RS-01', 30, q === 0 ? 'hoy es quincena' : `la quincena es en ${q} día(s)`); }
  if (fecha) for (const id of ['RS-08', 'RS-09', 'RS-24', 'RS-03']) {
    if (id === 'RS-08') candidatas.add(id);
    sumar(id, 40, `"${fecha.titulo}" es en ${fecha.faltan} días`);
  }
  if (bajo) {
    candidatas.add('RS-06');
    for (const id of ['RS-06', 'RS-28', 'RS-30', 'RS-19']) sumar(id, 30, 'es temporada baja: conviene mover a los clientes que ya tienes');
  }

  // Candado de reputación (cuando haya datos de Google Maps)
  const g = contexto.google;
  const candado = !!g && (g.calificacion < 4.3 || g.resenas < 100);
  const bloqueadas = new Set<string>(mod.excluir);
  if (candado) {
    candidatas.add('RS-14');
    nota('RS-14', `primero la reputación: ${g!.calificacion} estrellas y ${g!.resenas} reseñas en Google Maps`);
    bloqueadas.add('RS-05'); bloqueadas.add('RS-17');
  }

  const out: Recomendacion[] = [];
  for (const id of candidatas) {
    const e = estrategia(id);
    if (!e || bloqueadas.has(id) || e.excluidos.includes(tipo)) continue;
    const exceso = NIVEL[e.inversion] - NIVEL[presupuesto];
    if (exceso > 1) continue;
    const O = e.objetivo === objetivo ? 100 : e.secundarios.includes(objetivo) ? 60 : 0;
    const T = mod.subir.includes(id) || (e.ideales !== 'todos' && e.ideales.includes(tipo)) ? 100 : mod.bajar.includes(id) ? 25 : 50;
    const F = exceso <= 0 ? 100 : 50;
    const M = momento.get(id) ?? 0;
    const Ev = 50;      // sin historial propio todavía (se llenará con los resultados de cada campaña)
    const N = 100;      // novedad: aún no se registra qué estrategia usó cada campaña
    let S = Math.round(0.30 * O + 0.15 * T + 0.15 * F + 0.15 * M + 0.15 * Ev + 0.10 * N - RIESGO[e.riesgo]);
    if (candado && id === 'RS-14') S = Math.max(S, 101);   // el candado la pone primero
    out.push({
      id, nombre: e.nombre, descripcion: e.descripcion, puntuacion: Math.min(100, Math.max(0, S)), razones: razones.get(id) ?? [],
      framework: e.framework, psicologia: e.psicologia, canales: e.canales, kpi: e.kpi, _orden: S,
    } as Recomendacion & { _orden: number });
  }
  return (out as (Recomendacion & { _orden: number })[])
    .sort((a, b) => b._orden - a._orden || NIVEL[estrategia(a.id)!.inversion] - NIVEL[estrategia(b.id)!.inversion] || a.id.localeCompare(b.id))
    .slice(0, max)
    .map(({ _orden: _, ...r }) => r);
}

/** Bloque de datos para el prompt de sugerencias. */
export function textoRecomendaciones(recs: Recomendacion[], objetivo: Objetivo, presupuesto: Nivel): string {
  if (!recs.length) return '';
  return `<estrategias_recomendadas>\nObjetivo del negocio: ${OBJETIVOS[objetivo]}. Presupuesto: ${PRESUPUESTOS[presupuesto]}.\n${recs.map((r) =>
    `- ${r.id} | ${r.nombre} | puntuación ${r.puntuacion}/100 | ${r.descripcion} | psicología: ${r.psicologia.join(', ')} | canales: ${r.canales.join(', ')} | KPI: ${r.kpi}${r.framework ? ` | framework: ${FRAMEWORKS[r.framework]}` : ''} | por qué: ${r.razones.join('; ')}`,
  ).join('\n')}\n</estrategias_recomendadas>`;
}

/** Ficha de la estrategia para el prompt estratégico de una campaña. */
export function textoEstrategia(id: string): string {
  const e = estrategia(id);
  if (!e) return '';
  return `Estrategia (RSIS): ${e.id} ${e.nombre}: ${e.descripcion}\nPsicología: ${e.psicologia.join(', ')}\nCanales: ${e.canales.join(', ')}\nKPI principal: ${e.kpi}${e.framework ? `\nFramework: ${FRAMEWORKS[e.framework]}` : ''}`;
}

export const esObjetivo = (v: unknown): v is Objetivo => typeof v === 'string' && v in OBJETIVOS;
export const esNivel = (v: unknown): v is Nivel => v === 'bajo' || v === 'medio' || v === 'alto';

// ── Objetivo escrito por el negocio (PO 2026-12-09) ─────────────────
/** Objetivo libre limpio (3–200 caracteres, una línea, sin < > { }) o null. */
export function normalizarObjetivoTexto(t: unknown): string | null {
  const x = typeof t === 'string' ? t.replace(/\s+/g, ' ').trim() : '';
  return x.length >= 3 && x.length <= 200 && !/[<>{}]/.test(x) ? x : null;
}

// Palabras clave → objetivo del motor (el primero que coincide gana; si ninguno, ventas).
const CLAVES_OBJETIVO: [Objetivo, RegExp][] = [
  ['reservas', /reserva|reservacion|mesa[s]? apartad/],
  ['pedidos', /pedido|domicilio|delivery|para llevar|rappi|uber ?eats|didi/],
  ['recomendaciones', /recomend|resen|opinion|calificacion|estrellas|boca a boca|google maps|referid/],
  ['frecuencia', /vuelvan|regres|frecuen|recurren|repit|cada semana|mas seguido/],
  ['fidelizar', /fideli|lealtad|leal|membres|programa de puntos|tarjeta de cliente|clientes fijos/],
  ['ticket', /ticket|consumo promedio|gasto promedio|venta cruzada|upsell|combo|postre|bebida adicional/],
  ['seguidores', /seguidor|followers|redes sociales|instagram|tiktok|facebook|comunidad|engagement|alcance/],
  ['trafico', /visita|trafico|afluencia|clientes nuevos|nuevos clientes|que vengan|llenar|entre semana|horas? (bajas|muertas)/],
  ['posicionamiento', /posicion|a conocer|conocid|conozcan|sucursal|reconoc|marca|imagen|presencia|lanzamiento|apertura|inaugur/],
  ['ventas', /venta|vender|ingreso|factur/],
];

/** Objetivo del motor más cercano a lo que escribió el negocio. */
export function objetivoDeTexto(texto: string): Objetivo {
  const t = texto.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return CLAVES_OBJETIVO.find(([, re]) => re.test(t))?.[0] ?? 'ventas';
}
