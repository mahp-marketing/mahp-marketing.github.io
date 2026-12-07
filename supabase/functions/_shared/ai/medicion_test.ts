// Pruebas de la medición del Contenido Predictivo (v53). Sin red.
import { assert, assertEquals } from 'jsr:@std/assert@1.0.13';
import {
  aciertos, candidatasPara, cuantil, decidir, elegirK, fechaLocal, formatoCompatible, type PiezaHistorica, precisionPieza,
  type Publicacion, senalModelo, similitud, validacionRetroactiva, ventanaCerrada,
} from './medicion.ts';

const pub = (media_id: string, published_at: string, caption: string, formato = 'reel', channel = 'instagram'): Publicacion =>
  ({ media_id, channel, formato, published_at, caption });

Deno.test('Similitud: igual = 1, sin relación ≈ 0, ignora acentos y emojis', () => {
  assertEquals(similitud('Ponche navideño', 'ponche navideno 🎄'), 1);
  assert(similitud('Ponche navideño para posadas', 'Llantas para camioneta') < 0.15);
  assertEquals(similitud('', 'algo'), 0);
});

Deno.test('Fecha local de México (UTC−6)', () => {
  assertEquals(fechaLocal('2026-12-06T03:00:00Z'), '2026-12-05');
  assertEquals(fechaLocal('2026-12-06T07:00:00Z'), '2026-12-06');
});

Deno.test('Formatos compatibles: reel ↔ video, el resto exacto', () => {
  assert(formatoCompatible('reel', 'video'));
  assert(formatoCompatible('video', 'reel'));
  assert(!formatoCompatible('carrusel', 'imagen'));
});

Deno.test('Candidatas: misma red, formato compatible, ventana fecha−1..fecha+2, sin las ya usadas', () => {
  const idea = { red: 'instagram', formato: 'reel', fecha: '2026-12-10', texto: 'Así preparamos el ponche para tus posadas' };
  const pubs = [
    pub('a', '2026-12-10T20:00:00Z', 'Así preparamos nuestro ponche 🎄 para tus posadas'),
    pub('b', '2026-12-08T20:00:00Z', 'Así preparamos el ponche'),                  // fuera (fecha−2)
    pub('c', '2026-12-12T20:00:00Z', 'Promo de tamales'),                          // dentro (fecha+2)
    pub('d', '2026-12-10T20:00:00Z', 'Así preparamos el ponche', 'carrusel'),      // otro formato
    pub('e', '2026-12-10T20:00:00Z', 'Así preparamos el ponche', 'reel', 'facebook'),
    pub('f', '2026-12-11T20:00:00Z', 'ponche para posadas', 'video'),
  ];
  const c = candidatasPara(idea, pubs, new Set(['f']));
  assertEquals(c.map((x) => x.media_id), ['a', 'c']);
  assert(c[0].similitud > c[1].similitud);
});

Deno.test('Decidir: automático solo con similitud alta y clara; si hay duda, sugerido', () => {
  const c = (media_id: string, s: number) => ({ media_id, similitud: s, published_at: '2026-12-10T20:00:00Z', caption: '', permalink: null });
  assertEquals(decidir([]).metodo, 'ninguna');
  assertEquals(decidir([c('a', 0.6)]).metodo, 'auto');
  assertEquals(decidir([c('a', 0.6), c('b', 0.2)]).metodo, 'auto');
  assertEquals(decidir([c('a', 0.6), c('b', 0.55)]).metodo, 'sugerido');      // dos parecidas
  const d = decidir([c('a', 0.2), c('b', 0.1), c('c', 0.05), c('d', 0)]);
  assertEquals(d.metodo, 'sugerido');
  if (d.metodo === 'sugerido') assertEquals(d.candidatas.length, 3);
});

Deno.test('Ventana cerrada después de fecha+2', () => {
  assert(!ventanaCerrada('2026-12-10', '2026-12-12'));
  assert(ventanaCerrada('2026-12-10', '2026-12-13'));
});

Deno.test('Precisión de una pieza: 100 − |predicho − real|', () => {
  assertEquals(precisionPieza(85, 81), 96);
  assertEquals(precisionPieza(50, 50), 100);
  assertEquals(precisionPieza(0, 100), 0);
});

Deno.test('Aciertos: Brier solo con probabilidad y resultado', () => {
  const a = aciertos({ engagement: 70, compartidos: 40, comentarios: null, mensajes: 55 }, { engagement: true, compartidos: true, mensajes: null });
  assertEquals(Object.keys(a), ['engagement', 'compartidos']);
  assertEquals(a.engagement.brier, 0.09);
  assertEquals(a.compartidos.brier, 0.36);
});

Deno.test('Compuerta de señal: hace falta ganarle a adivinar por 1 punto y con 30+ piezas', () => {
  assertEquals(senalModelo(null).con_senal, false);
  assertEquals(senalModelo({ n: 63, mae: 19.4, mae_base: 19.1 }).con_senal, false);   // empresa 1 real
  assertEquals(senalModelo({ n: 79, mae: 23.2, mae_base: 23.4 }).ganancia, 0.2);
  assertEquals(senalModelo({ n: 79, mae: 23.2, mae_base: 23.4 }).con_senal, false);   // empresa 2 real
  assertEquals(senalModelo({ n: 40, mae: 15, mae_base: 20 }).con_senal, true);
  assertEquals(senalModelo({ n: 20, mae: 15, mae_base: 20 }).con_senal, false);       // muy pocas
});

Deno.test('Cuantiles', () => {
  assertEquals(cuantil([], 0.5), null);
  assertEquals(cuantil([1, 2, 3, 4, 5], 0.5), 3);
  assertEquals(cuantil([0, 10], 0.9), 9);
});

// Historia sintética: los reels rinden ~75 y los carruseles ~30.
function historia(n: number): PiezaHistorica[] {
  return Array.from({ length: n }, (_, i) => {
    const reel = i % 2 === 0;
    const indice = reel ? 75 + (i % 5) : 30 - (i % 5);
    const d = new Date(Date.UTC(2026, 8, 1 + i, 18)).toISOString();
    return { red: 'instagram', formato: reel ? 'reel' : 'carrusel', tema: 'producto', dow: new Date(d).getUTCDay(), indice, published_at: d,
      supera: { engagement: reel, compartidos: reel } };
  });
}

Deno.test('Validación retroactiva: sin mirar el futuro y con error menor que adivinar 50', () => {
  const r = validacionRetroactiva(historia(40));
  assertEquals(r.n, 30);                       // 40 − 10 previas mínimas
  assert(r.mae != null && r.maeBase != null && r.mae < r.maeBase, `mae ${r.mae} vs base ${r.maeBase}`);   // mejor que decir siempre 50
  assert(r.brier.engagement && r.brier.engagement.valor < 0.25);
  assert(r.direccional.n > 0 && (r.direccional.pct ?? 0) >= 80);
  assert(r.residuos.p10 != null && r.residuos.p90 != null && r.residuos.p10 <= r.residuos.p90);
});

Deno.test('Validación retroactiva: con pocas piezas no inventa cifras', () => {
  const r = validacionRetroactiva(historia(8));
  assertEquals(r.n, 0);
  assertEquals(r.mae, null);
  assertEquals(r.maeBase, null);
  assertEquals(r.precision, null);
});

Deno.test('Elegir k: un patrón fuerte prefiere menos encogimiento', () => {
  const { mejor, todos } = elegirK(historia(40));
  assertEquals(todos.length, 4);
  assertEquals(mejor.k, 3);
  assert(todos.every((t) => t.mae! >= mejor.mae!));
});
