// Pruebas de las fases 3–8 y 12 del Motor de Oportunidades IA (RFC-004).
import { assert, assertEquals, assertFalse } from 'jsr:@std/assert@1';
import { FACTORES, PESOS_INICIALES, validarPesos } from './oportunidades.ts';
import {
  agrupar, alcanceDe, CacheTTL, cambiosDeEvento, clasificar, detectar, type EventoProximo, relevanciaTemporal, similitud, tipoDe,
} from './oportunidadesDeteccion.ts';
import { calcularScore, cambioRelevante, type EntradaScore, mencionaEvento } from './oportunidadesScore.ts';
import { consultaMemoria, indiceResultado, listaParaMedir, metricasDe, rankearPrompts, textoMemoria } from './oportunidadesMemoria.ts';
import { textoReferencias, validarFotogramas, validarVisual } from './oportunidadesVisual.ts';
import { limpiarHashtags, propuestaATexto, textoAprendizaje, validarFormato, validarPropuestas } from './oportunidadesPropuestas.ts';
import { puntajeRanking, rankFormatos, top3 } from './oportunidadesRanking.ts';
import { pearson, proponerAjuste, resultadoDe } from './oportunidadesAprendizaje.ts';

const HOY = '2026-12-09';
const ev = (p: Partial<EventoProximo>): EventoProximo => ({
  origen: 'calendario', id: 1, title: 'Evento', kind: 'otro', scope: 'nacional', starts_on: '2026-12-15', ends_on: '2026-12-15', ...p,
});

// ── Fase 3: detección ──────────────────────────────────────────────
Deno.test('clasificar: las 8 categorías', () => {
  assertEquals(clasificar(ev({ title: 'Final Liga MX', kind: 'otro' })), 'deportes');
  assertEquals(clasificar(ev({ title: 'Navidad', kind: 'festivo' })), 'festividades');
  assertEquals(clasificar(ev({ title: 'Buen Fin', kind: 'comercial' })), 'temporadas_comerciales');
  assertEquals(clasificar(ev({ title: 'Día Internacional del Café', kind: 'festivo' })), 'dias_internacionales');
  assertEquals(clasificar(ev({ title: 'Feria del Queso', kind: 'gastronomico', scope: 'ciudad' })), 'eventos_locales');
  assertEquals(clasificar(ev({ title: 'Festival de Cine', kind: 'cultural', scope: 'nacional' })), 'eventos_nacionales');
  assertEquals(clasificar(ev({ title: 'Cumbre climática', kind: 'otro', scope: 'mundial' })), 'eventos_mundiales');
  assertEquals(clasificar(ev({ title: 'Lanzamiento de consola', kind: 'otro' }), true), 'tendencias');
});

Deno.test('alcance y tipo', () => {
  assertEquals(alcanceDe({ scope: 'ciudad', title: 'x' }), 'local');
  assertEquals(alcanceDe({ scope: 'nacional', title: 'Mundial de futbol' }), 'mundial');
  assertEquals(tipoDe('temporadas_comerciales', 1), 'promocion');
  assertEquals(tipoDe('festividades', 10), 'campana');
  assertEquals(tipoDe('deportes', 1), 'engagement');
  assertEquals(tipoDe('festividades', 1), 'contenido');
});

Deno.test('relevancia temporal: ideal 3–10 días, en curso 70, terminado 0', () => {
  assertEquals(relevanciaTemporal(HOY, '2026-12-15', '2026-12-15'), 100);
  assertEquals(relevanciaTemporal(HOY, '2026-12-01', '2026-12-31'), 70);
  assertEquals(relevanciaTemporal(HOY, '2026-12-01', '2026-12-02'), 0);
  assert(relevanciaTemporal(HOY, '2026-12-24', '2026-12-24') < 100);
  assert(relevanciaTemporal(HOY, '2027-01-05', '2027-01-05') < relevanciaTemporal(HOY, '2026-12-24', '2026-12-24'));
});

Deno.test('agrupar: mismo periodo y título parecido = un grupo; prefiere el calendario', () => {
  const g = agrupar([
    ev({ origen: 'tema', id: 9, title: 'Final de la Liga MX', starts_on: '2026-12-13', ends_on: '2026-12-13' }),
    ev({ origen: 'calendario', id: 3, title: 'Final Liga MX', starts_on: '2026-12-13', ends_on: '2026-12-13' }),
    ev({ origen: 'calendario', id: 4, title: 'Navidad', starts_on: '2026-12-25', ends_on: '2026-12-25' }),
  ]);
  assertEquals(g.length, 2);
  assertEquals(g[0][0].id, 3);
  assertEquals(g[0].length, 2);
  assert(similitud('Final Liga MX', 'Final de la Liga MX') >= 0.6);
});

Deno.test('detectar: ventana, relevancia baja fuera, sin duplicados, clave del representante', () => {
  const d = detectar(7, [
    ev({ id: 1, title: 'Final Liga MX', starts_on: '2026-12-13', ends_on: '2026-12-13', relevancia: 'alta', por_que: 'partido' }),
    ev({ origen: 'tema', id: 2, title: 'Final de la Liga MX', starts_on: '2026-12-13', ends_on: '2026-12-13' }),
    ev({ id: 3, title: 'Día del Contador', starts_on: '2026-12-20', ends_on: '2026-12-20', relevancia: 'baja' }),
    ev({ id: 4, title: 'Año Nuevo', kind: 'festivo', starts_on: '2027-02-20', ends_on: '2027-02-20' }),   // fuera del horizonte
    ev({ id: 5, title: 'Pasado', starts_on: '2026-12-01', ends_on: '2026-12-02' }),
  ], HOY, { disparador: 'fecha_nueva' });
  assertEquals(d.length, 1);
  assertEquals(d[0].oportunidad.event_key, 'cal:1');
  assertEquals(d[0].oportunidad.category, 'deportes');
  assertEquals(d[0].oportunidad.detected_by, 'fecha_nueva');
  assertEquals(d[0].agrupados.length, 1);
  assertEquals(d[0].relevancia, 'alta');
  assert(d[0].oportunidad.group_key);
});

Deno.test('cambiosDeEvento: solo campos del evento que cambiaron', () => {
  const [d] = detectar(7, [ev({ id: 1, title: 'Navidad', kind: 'festivo', starts_on: '2026-12-25', ends_on: '2026-12-25', starts_time: '20:00' })], HOY);
  const o = d.oportunidad;
  assertEquals(cambiosDeEvento({ ...o, starts_time: '20:00:00' }, o), {});
  assertEquals(cambiosDeEvento({ ...o, title: 'Navidad 2026' }, o), { title: 'Navidad' });
});

Deno.test('CacheTTL: caduca y respeta el tamaño máximo', async () => {
  let t = 0;
  const c = new CacheTTL<number>(1000, 2, () => t);
  c.set('a', 1); c.set('b', 2); c.set('c', 3);
  assertEquals(c.get('a'), undefined);
  assertEquals(c.get('c'), 3);
  t = 2000;
  assertEquals(c.get('c'), undefined);
  let cargas = 0;
  await c.obtener('x', async () => { cargas++; return 5; });
  assertEquals(await c.obtener('x', async () => { cargas++; return 6; }), 5);
  assertEquals(cargas, 1);
});

// ── Fase 4: score ──────────────────────────────────────────────────
const entrada = (p: Partial<EntradaScore> = {}): EntradaScore => ({
  hoy: HOY,
  oportunidad: { title: 'Final Liga MX', category: 'deportes', starts_on: '2026-12-15', ends_on: '2026-12-15' },
  relevanciaTemporal: 100, relevanciaGiro: 'alta', porQueGiro: 'los clientes ven el partido', textoMarca: 'Bar deportivo con pantallas para ver la liga',
  campanas: [{ id: 3, name: 'Temporada de futbol liga', objective: 'Llenar el bar en partidos', start_date: '2026-12-01', end_date: '2026-12-31', status: 'activa' },
    { id: 1, name: 'Final de liga 2025', objective: null, start_date: '2025-12-01', end_date: '2025-12-20', status: 'terminada' }],
  piezas: [
    { caption: 'Ven a ver la final de la liga', indice: 80, tema: 'evento' }, { caption: 'Promo liga MX', indice: 70, tema: 'evento' },
    { caption: 'Nuevo menú', indice: 40, tema: 'producto' }, { caption: 'Navidad', indice: 60, tema: 'temporada' },
  ],
  tendencias: [{ titulo: 'Final Liga MX: boletos agotados', score: 90 }],
  decisiones: [{ category: 'deportes', status: 'publicada', indice: 75 }, { category: 'deportes', status: 'aprobada' }, { category: 'deportes', status: 'descartada' }],
  conversiones: null,
  ...p,
});

Deno.test('score: alto con buenos datos, explicado, conversión sin datos', () => {
  const r = calcularScore(entrada(), PESOS_INICIALES, 1);
  assert(r.score >= 70, `score ${r.score}`);
  assert(r.score <= 100);
  assertEquals(r.missing, ['conversion']);
  assertEquals(r.factors.conversion.valor, null);
  assertEquals(r.factors.conversion.aporte, 0);
  assertEquals(r.campaign_id, 3);
  assert(r.reasons.length >= 3);
  assert(r.reasons.some((x) => x.startsWith('Sin datos')));
  // Los aportes suman el score (± redondeo).
  const suma = FACTORES.reduce((n, f) => n + r.factors[f].aporte, 0);
  assert(Math.abs(suma - r.score) <= 1);
});

Deno.test('score: sin datos no se inventa y reparte el peso', () => {
  const r = calcularScore(entrada({ relevanciaGiro: null, textoMarca: '', campanas: [], piezas: [], tendencias: [], decisiones: [] }), PESOS_INICIALES, 1);
  assertEquals(r.score, 100);   // solo queda estacionalidad (100) con todo el peso
  assertEquals(r.missing.length, 8);
  const bajo = calcularScore(entrada({ relevanciaGiro: 'baja', textoMarca: '', relevanciaTemporal: 40 }), PESOS_INICIALES, 1);
  assert(bajo.score < calcularScore(entrada(), PESOS_INICIALES, 1).score);
});

Deno.test('score: fórmula configurable cambia el resultado', () => {
  const v = validarPesos({ ...Object.fromEntries(FACTORES.map((f) => [f, 0])), estacionalidad: 1 });
  assert(v.ok);
  if (v.ok) assertEquals(calcularScore(entrada({ relevanciaTemporal: 55 }), v.pesos, 2).score, 55);
});

Deno.test('mencionaEvento y cambioRelevante', () => {
  assert(mencionaEvento('Vive la final con nosotros', 'Final Liga MX'));
  assertFalse(mencionaEvento('Menú del día', 'Final Liga MX'));
  const r = calcularScore(entrada(), PESOS_INICIALES, 1);
  assertFalse(cambioRelevante({ score: r.score, formula_version: 1, missing: ['conversion'] }, r));
  assert(cambioRelevante({ score: r.score, formula_version: 2, missing: ['conversion'] }, r));
  assert(cambioRelevante(null, r));
});

// ── Fase 5: memoria ────────────────────────────────────────────────
Deno.test('memoria: consulta websearch y ranking por rendimiento', () => {
  assertEquals(consultaMemoria('Final Liga MX'), 'final or liga');
  assertEquals(consultaMemoria(''), null);
  const ahora = Date.parse('2026-12-09T12:00:00Z');
  const r = rankearPrompts([
    { id: 1, action: 'oportunidad', inputs: { tema: 'Final Liga MX' }, output: { titulo: 'Final' }, created_at: '2026-11-01T00:00:00Z', indice: 85 },
    { id: 2, action: 'oportunidad', inputs: { tema: 'Final Liga MX' }, output: { titulo: 'Final' }, created_at: '2026-12-01T00:00:00Z', aprobada: false },
    { id: 3, action: 'post', inputs: { tema: 'Navidad' }, output: null, created_at: '2026-12-01T00:00:00Z' },
  ], 'Final Liga MX', ahora);
  assertEquals(r.map((x) => x.id), [1, 2]);
  assert(r[0].explicacion.includes('índice 85'));
  const t = textoMemoria(r);
  assert(t.includes('Funcionó antes') && t.includes('No funcionó'));
});

Deno.test('memoria: métricas e índice del resultado', () => {
  const p = { channel: 'instagram', media_id: 'a', media_type: 'IMAGE', published_at: '2026-12-01T00:00:00Z', metrics: { reach: 1000, likes: 50, comments: 10, clicks: 20 } };
  const m = metricasDe(p);
  assertEquals(m.alcance, 1000);
  assertEquals(m.interacciones, 60);
  assertEquals(m.ctr, 2);
  assertEquals(m.conversiones, null);
  const otras = [1, 2, 3].map((i) => ({ ...p, media_id: `o${i}`, metrics: { reach: 100 * i, likes: i } }));
  const ind = indiceResultado(p, otras, Date.parse('2026-12-09T00:00:00Z'));
  assert(ind != null && ind > 50);
  assert(listaParaMedir('2026-12-01T00:00:00Z', Date.parse('2026-12-09T00:00:00Z')));
  assertFalse(listaParaMedir(null));
});

// ── Fase 6: referencias visuales ───────────────────────────────────
Deno.test('visual: valida el análisis y los fotogramas', () => {
  const a = validarVisual(JSON.stringify({
    visualStyle: 'Minimalista cálido', designPatterns: ['espacio negativo'], colors: ['Ocre #C27C0E', '#ffffff'], composition: 'Regla de tercios',
    lighting: 'Luz natural lateral', typography: 'Sans serif gruesa', mood: 'Acogedor', rhythm: 'Cortes cada 2 s', detailLevel: 'alto',
    creativeFocus: 'Producto en primer plano', brandingElements: ['logotipo en esquina'],
  }));
  assert(a);
  assertEquals(a!.colors, ['#c27c0e', '#ffffff']);
  assertEquals(a!.detail_level, 'alto');
  assertEquals(validarVisual('{"visualStyle":""}'), null);
  assertEquals(validarVisual('nada'), null);
  assert(validarFotogramas(['data:image/jpeg;base64,AAAA']).ok);
  assertFalse(validarFotogramas([]).ok);
  assertFalse(validarFotogramas(['http://x']).ok);
  assertFalse(validarFotogramas(Array(6).fill('data:image/jpeg;base64,AAAA')).ok);
  assert(textoReferencias([{ ...a!, titulo: 'Ref' }]).includes('nunca copies'));
});

// ── Fase 7: propuestas ─────────────────────────────────────────────
const prompt = (t: string) => ({ prompt: `Professional photo of ${t} with warm light and brand colors, high quality`, explicacion: 'Foto', estilo: 'cálido', composicion: 'centrada', colores: ['#c27c0e'], iluminacion: 'suave', elementos: ['balón'] });
const SALIDA = {
  angulo: 'Vive la final con amigos', mensajes_clave: ['Ambiente', 'Reserva'],
  facebook: { copy: 'La final se vive mejor aquí. Reserva tu mesa.', cta: 'Reserva', hashtags: ['#LigaMX', 'Final', '#Final', '#mal hashtag'] },
  instagram: { caption: 'Se viene la final y la vamos a vivir juntos.', cta: 'Guarda este post', hashtags: ['#LigaMX', '#Final', '#Bar'] },
  story: { textos: ['¿Quién gana?', 'Reserva ya'], cta: 'Responde', sticker: 'Encuesta' },
  reel: { hook: '¿Listo para la final?', guion: ['Abre con pantalla', 'Muestra ambiente'], escenas: [{ descripcion: 'Pantalla', texto_pantalla: 'Final', duracion_seg: 3 }, { descripcion: 'Brindis', texto_pantalla: '', duracion_seg: 90 }], texto_pantalla: ['Final'], estilo_musical: 'Electrónica enérgica' },
  imagen_ia: { feed: prompt('a bar'), vertical: prompt('a bar'), story: prompt('a bar') },
};

Deno.test('propuestas: valida los 5 formatos y limpia hashtags', () => {
  const v = validarPropuestas(JSON.stringify(SALIDA));
  assert(v.ok);
  if (!v.ok) return;
  assertEquals(v.valor.formatos.facebook.hashtags, ['#LigaMX', '#Final', '#malhashtag']);
  // deno-lint-ignore no-explicit-any
  assertEquals((v.valor.formatos.reel as any).escenas[1].duracion_seg, 60);
  // deno-lint-ignore no-explicit-any
  assertEquals((v.valor.formatos.imagen_ia as any).story.tamano, '1080x1920');
  assertFalse(validarPropuestas(JSON.stringify({ ...SALIDA, reel: { ...SALIDA.reel, escenas: [] } })).ok);
  assertFalse(validarPropuestas('x').ok);
  assertFalse(validarFormato('instagram', { caption: 'corto', cta: 'x', hashtags: [] }).ok);
  assertEquals(limpiarHashtags(['#a', '##hola', 'hola', 'con espacio']), ['#hola', '#conespacio']);
  assert(propuestaATexto('reel', v.valor.formatos.reel).includes('Hook'));
  assert(textoAprendizaje([], [{ format: 'facebook', feedback: 'muy largo' }]).includes('muy largo'));
  assertEquals(textoAprendizaje([], []), '');
});

// ── Fase 8: ranking ────────────────────────────────────────────────
Deno.test('ranking: prioridades del PO, top 3 con variedad', () => {
  const calc = (score: number, eng: number | null) => ({ score, reasons: ['Motivo A: x', 'Motivo B: y'], factors: { engagement: { valor: eng, peso: 0.1, aporte: 0, evidencia: '' } } as never });
  assertEquals(puntajeRanking(calc(80, null)), 80);
  assert(puntajeRanking(calc(60, 100)) > 60);
  const base = { status: 'puntuada' as const, starts_on: '2026-12-15', ends_on: '2026-12-15' };
  const t = top3([
    { ...base, id: 1, title: 'A', category: 'deportes', score: 90, calculo: calc(90, 90) },
    { ...base, id: 2, title: 'B', category: 'deportes', score: 85, calculo: calc(85, 90) },
    { ...base, id: 3, title: 'C', category: 'deportes', score: 95, calculo: calc(95, 95) },
    { ...base, id: 4, title: 'D', category: 'festividades', score: 40, calculo: calc(40, null) },
    { ...base, id: 5, title: 'E', category: 'festividades', score: 99, calculo: calc(99, 99), status: 'programada' },
    { ...base, id: 6, title: 'F', category: 'festividades', score: 99, calculo: calc(99, 99), ends_on: '2026-12-01' },
  ], HOY);
  assertEquals(t.map((x) => x.opportunity_id), [3, 1, 4]);
  assertEquals(t.map((x) => x.rank), [1, 2, 3]);
  assert(t[0].reason.includes('Motivo A'));
});

Deno.test('ranking de formatos por historial del grupo', () => {
  const r = rankFormatos(60, new Map([['instagram|reel', { media: 80, n: 10 }], ['facebook|publicacion', { media: 30, n: 2 }]]));
  assertEquals(r.reel, 72);
  assertEquals(r.facebook, 60);   // pocas piezas: sin ajuste
});

// ── Fase 12: aprendizaje ───────────────────────────────────────────
Deno.test('aprendizaje: resultado, correlación y propuesta acotada', () => {
  assertEquals(resultadoDe('descartada', null), 0);
  assertEquals(resultadoDe('publicada', 80), 0.8);
  assertEquals(resultadoDe('puntuada', null), null);
  assertEquals(pearson([1, 2, 3], [1, 2, 3]), 1);
  assertEquals(pearson([1, 1, 1], [1, 2, 3]), null);
  assertEquals(proponerAjuste([], PESOS_INICIALES), null);
  // tendencia predice el resultado; afinidad_marca no.
  const muestras = Array.from({ length: 30 }, (_, i) => ({
    factores: { tendencia: i % 2 ? 90 : 20, afinidad_marca: 50 + (i % 3) },
    resultado: i % 2 ? 1 : 0,
  }));
  const a = proponerAjuste(muestras, PESOS_INICIALES);
  assert(a);
  assert(validarPesos(a!.pesos).ok);
  assert(a!.pesos.tendencia > PESOS_INICIALES.tendencia);
  assert(a!.pesos.tendencia - PESOS_INICIALES.tendencia <= 0.06);
  assertEquals(a!.evidencia.n, 30);
});
