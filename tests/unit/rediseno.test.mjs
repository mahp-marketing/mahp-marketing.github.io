// npx -y deno test --no-lock --no-check tests/unit/rediseno.test.mjs
// Cálculos del tablero y del contexto de métricas (rediseño 2026-12-15).
import test from 'node:test';
import assert from 'node:assert/strict';
import { resumirActividad, resumirContenido, serieGrafica, siguientesAcciones, sumarDias } from '../../js/shared/tableroCalculo.js';
import { crearContexto, fraseObservada, promedioDe, queProbar, resultadoDestacado } from '../../js/shared/contextoMetricas.js';

const HOY = '2026-12-15';
const act = (d, status = 'completada', extra = {}) => ({ id: Math.random(), fecha: sumarDias(HOY, d), status, campaign_id: null, assigned_to: 'x', ...extra });
const post = (d, media_type = 'REELS') => ({ published_at: `${sumarDias(HOY, d)}T18:00:00Z`, media_type });

test('actividad: cuenta el periodo, compara con el anterior y filtra por campaña', () => {
  const xs = [act(0), act(-6), act(-3, 'pendiente'), act(-7), act(1), act(-1, 'completada', { campaign_id: 9 })];
  assert.deepEqual(resumirActividad(xs, 7, HOY), { programadas: 4, completadas: 3, previas: 1, cambio: 200 });
  assert.equal(resumirActividad(xs, 7, HOY, 9).completadas, 1);
  assert.equal(resumirActividad([act(0)], 7, HOY).cambio, null);
});

test('contenido: sin historias y sin tendencia si el historial no cubre el periodo anterior', () => {
  const corto = resumirContenido([post(0), post(-8), post(-1, 'STORY')], 7, HOY);
  assert.equal(corto.publicadas, 1);
  assert.equal(corto.cambio, null);
  assert.equal(resumirContenido([post(0), post(-8), post(-30)], 7, HOY).cambio, 0);
});

test('gráfica: barras diarias o semanales que cubren todo el periodo', () => {
  const b = serieGrafica([act(0), act(-27)], [post(0)], 28, HOY);
  assert.equal(b.length, 4);
  assert.equal(b[0].actividades, 1);
  assert.equal(b[3].hasta, HOY);
  assert.deepEqual([b[3].actividades, b[3].contenido], [1, 1]);
  assert.equal(serieGrafica([], [], 7, HOY).length, 7);
});

test('siguiente acción: lo urgente primero; lo que no se pudo leer se omite', () => {
  const base = { conexiones: [{ status: 'conectada' }], sinResponder: 0, actividades: [act(1, 'pendiente')], campanias: [], oportunidades: [], tareaIA: null };
  assert.deepEqual(siguientesAcciones(base, HOY), []);
  const r = siguientesAcciones({ ...base, conexiones: [{ status: 'error' }], sinResponder: 2, tareaIA: { titulo: 'T' } }, HOY);
  assert.deepEqual(r.map(x => x.titulo), ['Reconecta tus redes', 'Responde a tus clientes', 'T']);
  assert.equal(r[2].origen, 'ia');
  assert.deepEqual(siguientesAcciones({ ...base, conexiones: null, sinResponder: null, oportunidades: null }, HOY), []);
});

const AHORA = Date.parse('2026-12-15T12:00:00Z');
const pieza = (id, saved, dias = 10) => ({ media_id: id, channel: 'instagram', media_type: 'REELS', published_at: new Date(AHORA - dias * 86400e3).toISOString(), metrics: { saved, reach: 100 } });

test('contexto: promedio sin la propia pieza, mínimo 5 y nada en piezas recientes', () => {
  const xs = [...Array.from({ length: 5 }, (_, i) => pieza(`p${i}`, 10)), pieza('top', 30)];
  const c = crearContexto(xs, AHORA);
  assert.deepEqual(promedioDe(c, xs[5], 'saved'), { promedio: 10, n: 5 });
  const r = resultadoDestacado(c, xs[5]);
  assert.equal(r.metrica, 'saved');
  assert.equal(r.nivel, 'alto');
  assert.match(fraseObservada(r), /^3× tu promedio en Guardados \(30 contra 10\)/);
  assert.ok(queProbar(r));
  assert.equal(resultadoDestacado(c, pieza('nueva', 99, 1)), null);
  assert.equal(resultadoDestacado(crearContexto(xs.slice(0, 3), AHORA), xs[0]), null);
});
