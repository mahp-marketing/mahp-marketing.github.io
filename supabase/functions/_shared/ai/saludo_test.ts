// Saludo solo en modo automático (PO, 2026-12-01). Sin red ni base.
import { assert, assertEquals } from 'jsr:@std/assert@1.0.13';
import { esSaludo, saludoAutomatico } from './context.ts';
import { type ContextoSaludo, decidirSaludo } from './autopilot.ts';

Deno.test('Reconoce saludos solos aunque estiren letras', () => {
  for (const m of ['Holaaa buenos días', 'Buen día', 'Hola buenas noches', 'Buenos tardes', 'Holaaaa!', 'Hola 👋', 'Hola, ¿qué tal?']) {
    assert(esSaludo(m), m);
  }
  for (const m of ['Hola, ¿tienen terraza?', 'Buenos días, quiero reservar', 'gracias', 'ok', '👍', 'que', '']) {
    assert(!esSaludo(m), m);
  }
});

Deno.test('Devuelve el mismo saludo que usó el cliente', () => {
  assertEquals(saludoAutomatico('Holaaa buenos días'), '¡Buenos días! ¿En qué puedo ayudarte?');
  assertEquals(saludoAutomatico('Buenas tardesss'), '¡Buenas tardes! ¿En qué puedo ayudarte?');
  assertEquals(saludoAutomatico('Hola buenas noches'), '¡Buenas noches! ¿En qué puedo ayudarte?');
});

Deno.test('"Hola" solo usa la hora de la Ciudad de México', () => {
  assertEquals(saludoAutomatico('Hola', new Date('2026-12-01T15:00:00Z')), '¡Buenos días! ¿En qué puedo ayudarte?');   // 09:00
  assertEquals(saludoAutomatico('Hola', new Date('2026-12-01T21:00:00Z')), '¡Buenas tardes! ¿En qué puedo ayudarte?'); // 15:00
  assertEquals(saludoAutomatico('Hola', new Date('2026-12-02T03:00:00Z')), '¡Buenas noches! ¿En qué puedo ayudarte?'); // 21:00
});

function ctx(over: Partial<ContextoSaludo> = {}): ContextoSaludo {
  return { modo: 'automatico', interruptorGlobal: true, pausaEmpresa: false, dentroDeVentana: true,
    hayMensajeMasNuevo: false, negocioEscribioReciente: false, ...over };
}

Deno.test('Saludo: en automático se contesta', () => {
  assert(decidirSaludo(ctx()).enviar);
});

for (const [nombre, over] of [
  ['modo asistido', { modo: 'asistido' }],
  ['interruptor global apagado', { interruptorGlobal: false }],
  ['pausa de la empresa', { pausaEmpresa: true }],
  ['el cliente ya escribió su pregunta', { hayMensajeMasNuevo: true }],
  ['fuera de la ventana de 24 h', { dentroDeVentana: false }],
  ['conversación en curso', { negocioEscribioReciente: true }],
] as [string, Partial<ContextoSaludo>][]) {
  Deno.test(`Saludo: no se contesta con ${nombre}`, () => {
    assertEquals(decidirSaludo(ctx(over)).enviar, false);
  });
}
