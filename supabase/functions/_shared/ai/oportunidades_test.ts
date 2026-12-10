import { assert, assertEquals, assertThrows } from 'jsr:@std/assert@1';
import {
  CATEGORIAS, debeVencer, DISPARADORES, ESTADOS, eventKey, FACTORES, FORMATOS, nuevaOportunidad, PESOS_INICIALES, puedeTransicionar,
  puedeTransicionarPropuesta, score, siguienteIntento, trabajo, transicionar, TRANSICIONES, validarPesos,
} from './oportunidades.ts';

// Los CHECK de supabase_schema_v67.sql deben coincidir con las enumeraciones del dominio.
// Necesita --allow-read; con el comando estándar (`deno test _shared/ai/`) se omite.
const RUTA_SQL = new URL('../../../../supabase_schema_v67.sql', import.meta.url);
const puedeLeer = (await Deno.permissions.query({ name: 'read', path: RUTA_SQL })).state === 'granted';
const SQL = puedeLeer ? await Deno.readTextFile(RUTA_SQL) : '';
const lista = (xs: readonly string[]) => xs.map((x) => `'${x}'`).join(',');
const sinEspacios = (t: string) => t.replace(/\s+/g, '');

Deno.test({ name: 'las enumeraciones coinciden con los CHECK de v67 (--allow-read)', ignore: !puedeLeer }, () => {
  const sql = sinEspacios(SQL);
  assert(sql.includes(`categoryin(${lista(CATEGORIAS)})`), 'categorías');
  assert(sql.includes(`statusin(${lista(ESTADOS)})`), 'estados');
  assert(sql.includes(`kindin(${lista(DISPARADORES)})`), 'disparadores de la cola');
  assert(sql.includes(`formatin(${lista(FORMATOS)})`), 'formatos');
  for (const f of FACTORES) assert(sql.includes(`"${f}":${PESOS_INICIALES[f].toFixed(2)}`), `peso inicial ${f}`);
});

Deno.test('score acota a 0–100 enteros y rechaza NaN', () => {
  assertEquals(score(92.4), 92);
  assertEquals(score(-3), 0);
  assertEquals(score(140), 100);
  assertThrows(() => score(NaN));
});

Deno.test('validarPesos: la fórmula inicial es válida; detecta suma, factores desconocidos y rangos', () => {
  assert(validarPesos(PESOS_INICIALES).ok);
  const malSuma = validarPesos({ ...PESOS_INICIALES, afinidad_marca: 0.5 });
  assert(!malSuma.ok && malSuma.motivo.includes('suman'));
  const extra = validarPesos({ ...PESOS_INICIALES, viralidad: 0 });
  assert(!extra.ok && extra.motivo.includes('viralidad'));
  assert(!validarPesos({ ...PESOS_INICIALES, tendencia: -0.1, afinidad_marca: 0.4 }).ok);
  assert(!validarPesos([]).ok);
  // Factores omitidos cuentan como 0.
  const parcial = validarPesos({ afinidad_marca: 0.5, estacionalidad: 0.5 });
  assert(parcial.ok && parcial.pesos.conversion === 0);
});

Deno.test('eventKey: un origen por clave y grupos normalizados', () => {
  assertEquals(eventKey({ calendarEventId: 12 }), 'cal:12');
  assertEquals(eventKey({ topicEventId: 40 }), 'tema:40');
  assertEquals(eventKey({ grupo: 'Final Liga MX — Clausura', startsOn: '2026-12-14' }), 'grupo:final-liga-mx-clausura|2026-12-14');
  assertThrows(() => eventKey({ grupo: '', startsOn: '2026-12-14' }));
  assertThrows(() => eventKey({ grupo: 'x', startsOn: '14/12/2026' }));
});

Deno.test('nuevaOportunidad valida y arranca en "detectada"', () => {
  const o = nuevaOportunidad({ companyId: 3, calendarEventId: 9, titulo: '  Día de las Madres ', categoria: 'festividades', inicia: '2027-05-10', termina: '2027-05-10', alcance: 'nacional', hora: '18:30:00' });
  assertEquals(o.event_key, 'cal:9');
  assertEquals(o.title, 'Día de las Madres');
  assertEquals(o.status, 'detectada');
  assertEquals(o.starts_time, '18:30');
  assertThrows(() => nuevaOportunidad({ companyId: 3, titulo: 'X', categoria: 'festividades', inicia: '2027-05-10', termina: '2027-05-10', alcance: 'nacional' }));
  assertThrows(() => nuevaOportunidad({ companyId: 3, titulo: 'Evento', categoria: 'otra' as any, inicia: '2027-05-10', termina: '2027-05-10', alcance: 'nacional' }));
  assertThrows(() => nuevaOportunidad({ companyId: 3, titulo: 'Evento', categoria: 'deportes', inicia: '2027-05-10', termina: '2027-05-09', alcance: 'nacional' }));
  assertThrows(() => nuevaOportunidad({ companyId: 3, calendarEventId: 1, topicEventId: 2, titulo: 'Evento', categoria: 'deportes', inicia: '2027-05-10', termina: '2027-05-10', alcance: 'local' }));
});

Deno.test('máquina de estados: transiciones válidas, terminales y vencimiento', () => {
  for (const e of ESTADOS) for (const a of TRANSICIONES[e]) assert(ESTADOS.includes(a), `${e}→${a}`);
  assertEquals(TRANSICIONES.publicada, []);
  assertEquals(TRANSICIONES.vencida, []);
  assert(puedeTransicionar('detectada', 'puntuada'));
  assert(!puedeTransicionar('detectada', 'publicada'));
  assert(puedeTransicionar('descartada', 'puntuada'));
  const o = nuevaOportunidad({ companyId: 1, topicEventId: 5, titulo: 'Buen Fin', categoria: 'temporadas_comerciales', inicia: '2026-11-13', termina: '2026-11-16', alcance: 'nacional' });
  assertEquals(transicionar(o, 'puntuada').status, 'puntuada');
  assertThrows(() => transicionar(o, 'aprobada'));
  assert(debeVencer({ ends_on: '2026-11-16', status: 'puntuada' }, '2026-11-17'));
  assert(!debeVencer({ ends_on: '2026-11-16', status: 'publicada' }, '2026-11-17'));
  assert(!debeVencer({ ends_on: '2026-11-16', status: 'puntuada' }, '2026-11-16'));
  assert(puedeTransicionarPropuesta('borrador', 'aprobada'));
  assert(!puedeTransicionarPropuesta('publicada', 'borrador'));
});

Deno.test('eventos de dominio: deduplicación por referencia, debounce y reintentos', () => {
  const t0 = Date.parse('2026-12-09T12:00:00Z');
  const a = trabajo(7, 'campana_actualizada', { ref: 33 }, t0);
  assertEquals(a.dedupe_key, 'campana_actualizada:33');
  assertEquals(a.run_after, '2026-12-09T12:10:00.000Z');
  assertEquals(trabajo(7, 'generar_ideas', {}, t0).dedupe_key, 'generar_ideas:empresa');
  assertEquals(trabajo(7, 'generar_ideas', {}, t0).run_after, '2026-12-09T12:00:00.000Z');
  assertThrows(() => trabajo(0, 'generar_ideas'));
  assertThrows(() => trabajo(7, 'otro' as any));
  assertEquals(siguienteIntento(0, t0), '2026-12-09T12:01:00.000Z');
  assertEquals(siguienteIntento(2, t0), '2026-12-09T12:16:00.000Z');
  assertEquals(siguienteIntento(4, t0), null);
});
