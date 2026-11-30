// Pruebas de Contenido maestro (v40). Sin red ni base de datos.
import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1.0.13';
import {
  AJUSTES_POR_DEFECTO, armarDatosContenido, calcularIndices, normalizarAjustes, numerosSinFuente, type Pieza,
  validarAnalisisContenido, valor,
} from './contenido.ts';

const ahora = Date.parse('2026-11-30T12:00:00Z');
const hace = (h: number) => new Date(ahora - h * 3_600_000).toISOString();
const pieza = (id: string, tipo: string, views: number | null, horas = 100, extra: Record<string, unknown> = {}): Pieza => ({
  channel: 'instagram', media_id: id, media_type: tipo, caption: `texto ${id}`, published_at: hace(horas),
  metrics: { ...(views == null ? {} : { views, reach: views / 2 }), ...extra },
});

Deno.test('Índice: compara solo con el mismo formato', () => {
  const reels = [1, 2, 3, 4, 5].map((i) => pieza(`r${i}`, 'REELS', i * 100));
  const historias = [pieza('h1', 'STORY', 50000)];
  const idx = calcularIndices([...reels, ...historias], AJUSTES_POR_DEFECTO, ahora);
  assert(idx.get('r5')!.indice! > idx.get('r1')!.indice!);
  assertEquals(idx.get('r5')!.tamanoGrupo, 5);
  assertEquals(idx.get('h1')!.tamanoGrupo, 1); // la historia no entra al grupo de reels
  assertEquals(idx.get('h1')!.indice, null);   // sin con quién compararse
});

Deno.test('Índice: destacado requiere umbral y grupo de 5', () => {
  const reels = [1, 2, 3, 4, 5].map((i) => pieza(`r${i}`, 'REELS', i * 100));
  const idx = calcularIndices(reels, AJUSTES_POR_DEFECTO, ahora);
  assertEquals(idx.get('r5')!.destacado, true);
  assertEquals(idx.get('r1')!.destacado, false);
  const pocos = calcularIndices(reels.slice(0, 3), AJUSTES_POR_DEFECTO, ahora);
  assertEquals(pocos.get('r3')!.destacado, false);
});

Deno.test('Índice: lo reciente queda en maduración y fuera del grupo', () => {
  const reels = [1, 2, 3].map((i) => pieza(`r${i}`, 'REELS', i * 100)).concat(pieza('nuevo', 'REELS', 900, 5));
  const idx = calcularIndices(reels, AJUSTES_POR_DEFECTO, ahora);
  assertEquals(idx.get('nuevo')!.maduro, false);
  assertEquals(idx.get('r1')!.tamanoGrupo, 3);
});

Deno.test('Métrica no disponible no cuenta como cero', () => {
  const p = pieza('x', 'IMAGE', null, 100, { likes: 3 });
  assertEquals(valor(p, 'views'), null);
  assertEquals(valor(p, 'saved'), null);
  assertEquals(valor(pieza('y', 'IMAGE', 0), 'views'), 0);
});

Deno.test('Tasa de interacción = interacciones / alcance', () => {
  assertEquals(valor(pieza('t', 'IMAGE', 1000, 100, { total_interactions: 25 }), 'tasa'), 5);
});

Deno.test('Ajustes: valores inválidos vuelven a los de por defecto', () => {
  const a = normalizarAjustes({ weights: { reel: { views: 'x', saved: 50 } }, threshold: 500 });
  assertEquals(a.weights.reel.views, 25);
  assertEquals(a.weights.reel.saved, 50);
  assertEquals(a.threshold, 100);
});

Deno.test('Datos para la IA: percentiles, medianas y piezas de referencia', () => {
  const reels = [1, 2, 3, 4, 5].map((i) => pieza(`r${i}`, 'REELS', i * 100));
  const d = armarDatosContenido(reels[4], reels, AJUSTES_POR_DEFECTO, { etiquetas: ['navidad'] }, ahora);
  assertStringIncludes(d, 'reproducciones: 500 · percentil');
  assertStringIncludes(d, 'mediana 250');
  assertStringIncludes(d, 'Etiquetas: navidad');
  assertStringIncludes(d, 'texto r4');
});

Deno.test('Validación: quita frases con números que no están en los datos', () => {
  const datos = 'reproducciones: 2270 · percentil 87';
  assertEquals(numerosSinFuente('Tuvo 2,270 reproducciones, percentil 87', datos), []);
  assertEquals(numerosSinFuente('Repítelo el 14 de febrero de 2027', datos), []);
  assertEquals(numerosSinFuente('Subiría a 5000 reproducciones', datos), ['5000']);
  const a = validarAnalisisContenido(JSON.stringify({
    por_que: 'Coincide con un tema de temporada.', conservar: ['El saludo', 'Tendrá 40% más'], mejorar: [],
    ideas: [{ titulo: 'Reel de temporada', descripcion: 'Muestra el proceso', formato: 'reel' }],
    replicar: [], momentos: ['14 de febrero'],
  }), datos)!;
  assertEquals(a.conservar, ['El saludo']);
  assertEquals(a.momentos, ['14 de febrero']);
  assertEquals(a.quitadas, 1);
});

// El navegador usa una copia en JS de la fórmula: debe dar lo mismo.
import * as navegador from '../../../../js/shared/indiceContenido.js';
Deno.test('La fórmula del navegador coincide con la del servidor', () => {
  const piezas = [
    ...[1, 2, 3, 4, 5, 6].map((i) => pieza(`r${i}`, 'REELS', i * 137, 60 + i, { saved: i % 3, shares: 7 - i, total_interactions: i * 11 })),
    ...[1, 2, 3, 4, 5].map((i) => pieza(`h${i}`, 'STORY', i * 90, 30 + i, { replies: i % 2 })),
    ...[1, 2, 3].map((i) => pieza(`p${i}`, 'CAROUSEL_ALBUM', null, 80, { likes: i * 4, comments: i })),
  ];
  const ajustes = normalizarAjustes({ weights: { reel: { views: 40 } }, threshold: 70, min_age_hours: 24 });
  const a = calcularIndices(piezas, ajustes, ahora);
  const b = navegador.calcularIndices(piezas, navegador.normalizarAjustes({ weights: { reel: { views: 40 } }, threshold: 70, min_age_hours: 24 }), ahora);
  for (const p of piezas) assertEquals(b.get(p.media_id), a.get(p.media_id), p.media_id);
});
