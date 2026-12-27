// Pruebas del análisis de transferencias (v85): funciones puras.
import { assert, assertEquals } from 'jsr:@std/assert@1.0.13';
import { armarContenido, categorizar, contar, enmascarar, validarResultado } from './transferencias.ts';

Deno.test('Categorías de los motivos reales de meta-webhook', () => {
  assertEquals(categorizar('sin respuesta segura: error_proveedor'), 'tecnica');
  assertEquals(categorizar('sin respuesta segura: bloqueada'), 'tecnica');
  assertEquals(categorizar('tope de 3 respuestas automáticas por hora en esta conversación'), 'tecnica');
  assertEquals(categorizar('confianza 0.60 menor que el mínimo 0.80'), 'confianza');
  assertEquals(categorizar('la respuesta no se basa en información publicada del negocio'), 'sin_informacion');
  assertEquals(categorizar('requiere humano: La información sobre si aceptan mascotas no está en el conocimiento disponible.'), 'sin_informacion');
  assertEquals(categorizar('requiere humano: Propuesta comercial de un tercero que requiere decisión del dueño'), 'requiere_persona');
  assertEquals(categorizar(null), 'otro');
});

Deno.test('Datos personales tapados antes de mandarlos a Claude', () => {
  const t = enmascarar('Hola soy Ana, mi cel 449 123 4567, correo ana.p@gmail.com, mira https://x.com/a y @ana_p');
  assert(!t.includes('449 123 4567'));
  assert(!t.includes('ana.p@gmail.com'));
  assert(!t.includes('https://x.com/a'));
  assert(!t.includes('@ana_p'));
  assert(t.includes('[teléfono]') && t.includes('[correo]') && t.includes('[enlace]') && t.includes('[usuario]'));
  assertEquals(enmascarar('reservación para el 13 de diciembre, 6 personas'), 'reservación para el 13 de diciembre, 6 personas');
  assertEquals(enmascarar('x'.repeat(500)).length, 300);
});

Deno.test('Conteo por categoría y conversaciones distintas', () => {
  const c = contar([
    { motivo: 'sin respuesta segura: error_proveedor', pregunta: null, conversationId: 1 },
    { motivo: 'confianza 0.50 menor que el mínimo 0.80', pregunta: 'hola', conversationId: 1 },
    { motivo: 'la respuesta no se basa en información publicada del negocio', pregunta: '¿aceptan perros?', conversationId: 2 },
  ]);
  assertEquals(c.total, 3);
  assertEquals(c.conversaciones, 2);
  assertEquals(c.por_categoria.tecnica, 1);
  assertEquals(c.por_categoria.confianza, 1);
  assertEquals(c.por_categoria.sin_informacion, 1);
});

Deno.test('El prompt lleva la pregunta tapada y la categoría', () => {
  const txt = armarContenido({ nombre: 'Café', giro: 'cafeteria' }, 0.8, ['Horario'],
    [{ motivo: 'confianza 0.60 menor que el mínimo 0.80', pregunta: 'llámame al 4491234567', conversationId: 9 }]);
  assert(txt.includes('[0] confianza'));
  assert(!txt.includes('4491234567'));
  assert(txt.includes('- Horario'));
});

const sol = (titulo: string, acciones: unknown[]) => ({ titulo, que_cambia: 'x', transferencias_evitables: 999, esfuerzo: 'bajo', riesgo: 'r', acciones });

Deno.test('Validación: 3 soluciones, borradores sin repetir y confianza acotada', () => {
  const r = validarResultado({
    resumen: 'ok',
    patrones: [
      { nombre: 'Mascotas', categoria: 'sin_informacion', transferencias: [0, 1, 1, 99], ejemplos: ['¿aceptan perros? 4491234567'], causa: 'no publicado' },
      { nombre: 'Vacío', categoria: 'otro', transferencias: [], ejemplos: [], causa: '' },
    ],
    soluciones: [
      sol('Publicar info', [
        { tipo: 'borrador', kind: 'politica', titulo: 'Mascotas', pregunta: '¿Aceptan mascotas?', valor: 0 },
        { tipo: 'borrador', kind: 'politica', titulo: 'mascotas', pregunta: 'repetido', valor: 0 },
        { tipo: 'borrador', kind: 'horario', titulo: 'Horario', pregunta: 'ya existe', valor: 0 },
        { tipo: 'borrador', kind: 'inventado', titulo: 'Raro', pregunta: 'tipo inválido', valor: 0 },
      ]),
      sol('Bajar confianza', [{ tipo: 'confianza', valor: 0.5 }]),
      sol('Ambas', [{ tipo: 'confianza', valor: 0.75 }, { tipo: 'confianza', valor: 0.7 }]),
      sol('Cuarta', [{ tipo: 'confianza', valor: 0.75 }]),
    ],
  }, 10, 0.8, ['Horario'])!;
  assertEquals(r.soluciones.length, 3);
  assertEquals(r.patrones.length, 1);
  assertEquals(r.patrones[0].transferencias, 2);              // índices válidos y distintos
  assert(!r.patrones[0].ejemplos[0].includes('4491234567'));
  assertEquals(r.soluciones[0].acciones, [{ tipo: 'borrador', kind: 'politica', titulo: 'Mascotas', pregunta: '¿Aceptan mascotas?' }]);
  assertEquals(r.soluciones[0].transferencias_evitables, 10);  // no más que las transferencias
  assertEquals(r.soluciones[1].acciones, [{ tipo: 'confianza', valor: 0.7 }]);  // 0.80 − 0.10 como mucho
  assertEquals(r.soluciones[2].acciones.length, 1);            // una sola acción de confianza
});

Deno.test('Validación: menos de 3 soluciones utilizables → null', () => {
  assertEquals(validarResultado({ resumen: '', patrones: [], soluciones: [sol('a', [{ tipo: 'confianza', valor: 0.9 }]), sol('b', []), sol('c', [])] }, 5, 0.8, []), null);
  assertEquals(validarResultado(null, 5, 0.8, []), null);
});

Deno.test('Validación: la confianza nunca baja del piso de 0.60', () => {
  const r = validarResultado({ resumen: '', patrones: [], soluciones: [
    sol('a', [{ tipo: 'confianza', valor: 0.1 }]), sol('b', [{ tipo: 'confianza', valor: 0.6 }]), sol('c', [{ tipo: 'confianza', valor: 0.62 }]),
  ] }, 5, 0.65, [])!;
  assertEquals(r.soluciones.map((s) => s.acciones[0].valor), [0.6, 0.6, 0.62]);
});
