import { assertEquals } from 'jsr:@std/assert@1.0.13';
import { filasRendimiento, reaprender, resumenPropio } from './hashtagAprendizaje.ts';

const ahora = Date.parse('2026-12-13T12:00:00Z');
const pieza = (i: number, views: number, caption = '#brunch #ags') => ({
  channel: 'instagram', media_id: `m${i}`, media_type: 'REELS', caption,
  published_at: new Date(ahora - (5 + i) * 86_400_000).toISOString(),
  metrics: { views, reach: views / 2, likes: views / 20, comments: 2, shares: 1, saved: 1 },
});

Deno.test('Aprendizaje: una fila por publicación madura y hashtag, con métricas reales', () => {
  const piezas = [pieza(1, 1000), pieza(2, 3000), pieza(3, 2000, 'sin hashtags'), { ...pieza(4, 9000), published_at: new Date(ahora - 3600_000).toISOString() }];
  const filas = filasRendimiento(7, piezas, null, ahora);
  assertEquals(filas.length, 4);                                   // 2 publicaciones maduras × 2 hashtags; la de 1 h no está madura
  assertEquals(filas[0].company_id, 7);
  assertEquals(filas.find((f) => f.media_id === 'm2' && f.tag === 'brunch')!.views, 3000);
  const r = resumenPropio(filas).get('brunch')!;
  assertEquals([r.n, r.vistas], [2, 2000]);
});

Deno.test('Aprendizaje: reaprende el ajuste y la etiqueta sin tocar lo demás', () => {
  const fila = { score: 70, oportunidad: 60, aprendizaje: 0, etiqueta: null, emergente: false, evidencia: { propias_n: 0, industria_empresas: 0 } };
  const r = reaprender(fila, { n: 3, indice: 80, vistas: 1200, tasa: 6.5 })!;
  assertEquals([r.aprendizaje, r.score, r.oportunidad, r.etiqueta], [10, 80, 70, 'rendimiento']);
  assertEquals([r.evidencia.propias_vistas, r.evidencia.propias_tasa], [1200, 6.5]);
  // Si deja de rendir, pierde la etiqueta (y vuelve a "emergente" si el detector la marcó).
  const baja = reaprender({ ...fila, aprendizaje: 10, score: 80, oportunidad: 70, etiqueta: 'rendimiento', emergente: true }, { n: 3, indice: 35, vistas: 100, tasa: 1 })!;
  assertEquals([baja.aprendizaje, baja.score, baja.oportunidad, baja.etiqueta], [-5, 65, 55, 'emergente']);
  // Sin cambios: null (no se escribe).
  assertEquals(reaprender({ ...fila, evidencia: { propias_n: 0, propias_indice: null, industria_empresas: 0 } }, undefined), null);
  // Sin medir (sin Opportunity Score): no recibe etiqueta.
  assertEquals(reaprender({ ...fila, oportunidad: null }, { n: 3, indice: 80, vistas: null, tasa: null })!.etiqueta, null);
});
