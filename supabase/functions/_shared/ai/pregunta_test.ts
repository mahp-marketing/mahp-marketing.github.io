// La IA contesta TODOS los mensajes del cliente sin respuesta, no solo el último (2026-12-03).
import { assertEquals } from 'jsr:@std/assert@1.0.13';
import { armarPregunta, type MensajeCtx } from './context.ts';

const t = (min: number) => new Date(Date.parse('2026-12-03T22:00:00Z') + min * 60_000).toISOString();
const cli = (texto: string, min: number): MensajeCtx => ({ direction: 'inbound', content: texto, sent_at: t(min) });
const neg = (texto: string, min: number): MensajeCtx => ({ direction: 'outbound', content: texto, sent_at: t(min) });

Deno.test('Une la ráfaga sin respuesta: la pregunta real no se pierde', () => {
  const r = armarPregunta(
    [neg('¡Buenas tardes! ¿En qué puedo ayudarte?', 0), cli('Quisiera hacer una reservación para una posada', 1), cli('Es para el 19 de diciembre', 2)],
    cli('Para 15 personas porfi', 3),
  );
  assertEquals(r.pregunta, 'Quisiera hacer una reservación para una posada\nEs para el 19 de diciembre\nPara 15 personas porfi');
  assertEquals(r.historial, [{ autor: 'negocio', texto: '¡Buenas tardes! ¿En qué puedo ayudarte?' }]);
});

Deno.test('Lo ya contestado queda en el historial, no en la pregunta', () => {
  const r = armarPregunta([cli('¿Tienen menú?', 0), neg('Claro, aquí está', 1)], cli('¿Y precios?', 2));
  assertEquals(r.pregunta, '¿Y precios?');
  assertEquals(r.historial.length, 2);
});

Deno.test('Máximo 5 mensajes pendientes', () => {
  const r = armarPregunta([1, 2, 3, 4, 5, 6].map((i) => cli(`m${i}`, i)), cli('m7', 7));
  assertEquals(r.pregunta, 'm3\nm4\nm5\nm6\nm7');
  assertEquals(r.historial.map((h) => h.texto), ['m1', 'm2']);
});

Deno.test('Mensajes de hace más de 6 h no se juntan con el actual', () => {
  const r = armarPregunta([cli('pregunta vieja', -500)], cli('pregunta nueva', 0));
  assertEquals(r.pregunta, 'pregunta nueva');
  assertEquals(r.historial, [{ autor: 'cliente', texto: 'pregunta vieja' }]);
});
