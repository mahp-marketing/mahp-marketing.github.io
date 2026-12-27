// Pruebas del panel "Seguimiento de respuestas" (v46). El módulo vive en
// el navegador (js/shared/respuestasCalculo.js); aquí solo se prueban
// sus funciones puras.
import { assert, assertEquals } from 'jsr:@std/assert@1.0.13';
import { cambio, insights, metricas, nivelRespuesta, textoMinutos } from '../../../../js/shared/respuestasCalculo.js';

const r = (recibidos: number, en_1h: number, en_10min: number, extra: Record<string, unknown> = {}) =>
  ({ recibidos, respondidos: recibidos, en_1h, en_10min, por_ia: 0, por_equipo: recibidos, ...extra });

Deno.test('Niveles: bajo, medio, bueno y alto', () => {
  assertEquals(nivelRespuesta(r(100, 59, 10))!.clave, 'bajo');
  assertEquals(nivelRespuesta(r(100, 60, 10))!.clave, 'medio');
  assertEquals(nivelRespuesta(r(100, 75, 10))!.clave, 'bueno');
  assertEquals(nivelRespuesta(r(100, 95, 89))!.clave, 'bueno');   // 95% en 1 h pero no 90% en 10 min
  assertEquals(nivelRespuesta(r(100, 95, 90))!.clave, 'alto');
  assertEquals(nivelRespuesta(r(0, 0, 0)), null);
});

Deno.test('Siguiente nivel: regla y respuestas que faltaron', () => {
  const n = nivelRespuesta(r(200, 134, 98))!;   // 67% en 1 h → medio
  assertEquals(n.clave, 'medio');
  assertEquals(n.siguiente!.nombre, 'Nivel bueno');
  assertEquals(n.siguiente!.faltan, 16);          // 75% de 200 = 150 − 134
  const alto = nivelRespuesta(r(100, 95, 90))!;
  assertEquals(alto.siguiente, null);
});

Deno.test('Cambio contra el periodo anterior', () => {
  assertEquals(cambio(12.3, 10), 23);
  assertEquals(cambio(5, 0), null);
  assertEquals(cambio(5, null), null);
});

Deno.test('Métricas: automatización y respuestas de IA por mensaje y por conversación', () => {
  const m = metricas({
    actual: { ...r(50, 40, 30), respondidos: 40, por_ia: 30, por_equipo: 10, mensajes_entrantes: 120, respuestas_ia: 54, conversaciones: 30, promedio_min: 20, mediana_min: 5 },
    anterior: { ...r(50, 30, 20), respondidos: 45, por_ia: 9, por_equipo: 36, mensajes_entrantes: 100, respuestas_ia: 20, conversaciones: 25, promedio_min: 25 },
  })!;
  assertEquals(m.pctRespondido, 80);
  assertEquals(m.pctSinResponder, 20);
  assertEquals(m.automatizacion, 75);
  assertEquals(m.manual, 25);
  assertEquals(m.iaPorMensaje, 0.45);
  assertEquals(m.iaPorConversacion, 1.8);
  assertEquals(m.tendencia.promedio, -20);
  assertEquals(m.tendencia.automatizacion, 55);
});

Deno.test('Conversaciones recibidas y resueltas por la IA (v84)', () => {
  const m = metricas({
    actual: { ...r(50, 40, 30), conversaciones: 40, resueltas_ia: 22, atendidas_equipo: 15, transferidas: 3 },
    anterior: { ...r(50, 30, 20), conversaciones: 32, resueltas_ia: 8, atendidas_equipo: 20, transferidas: 4 },
  })!;
  assertEquals(m.conversaciones, 40);
  assertEquals(m.resueltasIA, 22);
  assertEquals(m.pctResueltasIA, 55);
  assertEquals(m.transferidas, 3);
  assertEquals(m.tendencia.conversaciones, 25);
  assertEquals(m.tendencia.pctResueltasIA, 30);   // 55% − 25%
  // Sin v84 aplicada: no hay dato de resueltas, solo el total.
  const viejo = metricas({ actual: { ...r(50, 40, 30), conversaciones: 40 } })!;
  assertEquals(viejo.resueltasIA, null);
  assertEquals(viejo.pctResueltasIA, null);
  assertEquals(viejo.tendencia.pctResueltasIA, null);
});

Deno.test('Insights: pendientes de 24 h, aumento del tiempo y fines de semana', () => {
  const lista = insights({
    actual: { ...r(40, 20, 10), promedio_min: 30, mediana_min: 8, mensajes_entrantes: 60, respuestas_ia: 0, conversaciones: 30 },
    anterior: { ...r(40, 30, 20), promedio_min: 20 },
    pendientes_24h: 3,
    semana: [{ fin_de_semana: true, recibidos: 10, en_1h: 3, en_10min: 1 }, { fin_de_semana: false, recibidos: 30, en_1h: 17, en_10min: 9 }],
    horas: [],
  });
  const textos = lista.map((i) => i.texto).join('\n');
  assert(textos.includes('3 conversación(es) sin respuesta desde hace más de 24 horas'));
  assert(textos.includes('aumentó 50%'));
  assert(textos.includes('fines de semana'));
  assert(textos.includes('Para alcanzar Nivel medio'));
});

Deno.test('Texto de minutos', () => {
  assertEquals(textoMinutos(0.4), 'menos de 1 min');
  assertEquals(textoMinutos(7), '7 min');
  assertEquals(textoMinutos(90), '1.5 h');
  assertEquals(textoMinutos(null), '—');
});

Deno.test('Sin comparación si el periodo anterior tiene menos de 10 mensajes', () => {
  const m = metricas({
    actual: { ...r(50, 40, 30), promedio_min: 20, mensajes_entrantes: 60, respuestas_ia: 10, conversaciones: 30 },
    anterior: { ...r(1, 0, 0), promedio_min: 35000, mensajes_entrantes: 1, respuestas_ia: 0, conversaciones: 1 },
  })!;
  assertEquals(m.tendencia.promedio, null);
  assertEquals(m.tendencia.pctRespondido, null);
});
