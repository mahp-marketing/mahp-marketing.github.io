import { assert, assertEquals } from 'jsr:@std/assert@1.0.13';
import {
  BIBLIOTECA, diasAQuincena, estrategia, MATRIZ, MOD_TIPO, OBJETIVOS, recomendar, textoEstrategia, textoRecomendaciones, tipoDeGiro,
} from './estrategias.ts';

Deno.test('Biblioteca: 30 estrategias con id único y todas las referencias existen', () => {
  assertEquals(BIBLIOTECA.length, 30);
  assertEquals(new Set(BIBLIOTECA.map((e) => e.id)).size, 30);
  const ids = [
    ...Object.values(MATRIZ).flatMap((p) => Object.values(p).flat()),
    ...Object.values(MOD_TIPO).flatMap((m) => [...m!.subir, ...m!.bajar, ...m!.excluir]),
  ];
  for (const id of ids) assert(estrategia(id), `no existe ${id}`);
  for (const o of Object.keys(OBJETIVOS)) assert(MATRIZ[o as keyof typeof MATRIZ], `falta ${o} en la matriz`);
});

Deno.test('Tipo de restaurante desde el giro; fuera de alimentos el motor no aplica', () => {
  assertEquals(tipoDeGiro('restaurante'), 'restaurante');
  assertEquals(tipoDeGiro('cafeteria'), 'cafeteria');
  assertEquals(tipoDeGiro('bar'), 'bar');
  assertEquals(tipoDeGiro('otro', 'Taquería de barrio'), 'comida_rapida');
  assertEquals(tipoDeGiro('otro', 'Mariscos y cortes'), 'mariscos');
  assertEquals(tipoDeGiro('otro', 'Dark kitchen de sushi'), 'delivery');
  assertEquals(tipoDeGiro('otro', 'Cocina de autor'), 'autor');
  assertEquals(tipoDeGiro('belleza'), null);
  assertEquals(tipoDeGiro('otro', 'Taller mecánico'), null);
});

Deno.test('Quincena: días al 15 o al último día del mes', () => {
  assertEquals(diasAQuincena('2027-01-11'), 4);
  assertEquals(diasAQuincena('2027-01-15'), 0);
  assertEquals(diasAQuincena('2027-02-20'), 8);
  assertEquals(diasAQuincena('2027-01-31'), 0);
});

Deno.test('Taquería en enero con reputación baja: primero reseñas, sin tráfico pagado', () => {
  const r = recomendar({
    objetivo: 'ventas', presupuesto: 'bajo', tipo: 'comida_rapida',
    contexto: { hoy: '2027-01-11', google: { calificacion: 4.2, resenas: 140 } },
  });
  assertEquals(r.map((x) => x.id), ['RS-14', 'RS-01', 'RS-02']);
  assertEquals(r[1].puntuacion, 82);
  assert(r[0].razones.some((t) => t.includes('4.2')));
  assert(r[1].razones.some((t) => t.includes('quincena')));
});

Deno.test('Sin datos de Google Maps no se aplica el candado', () => {
  const r = recomendar({ objetivo: 'trafico', presupuesto: 'medio', tipo: 'casual', contexto: { hoy: '2027-03-20' } });
  assert(!r.some((x) => x.id === 'RS-14'));
  assert(r.some((x) => x.id === 'RS-05'));
  const conCandado = recomendar({ objetivo: 'trafico', presupuesto: 'medio', tipo: 'casual', contexto: { hoy: '2027-03-20', google: { calificacion: 4.0, resenas: 50 } } });
  assertEquals(conCandado[0].id, 'RS-14');
  assert(!conCandado.some((x) => ['RS-05', 'RS-17'].includes(x.id)));
});

Deno.test('Fecha especial en 7 a 42 días activa la preventa', () => {
  const r = recomendar({
    objetivo: 'reservas', presupuesto: 'bajo', tipo: 'autor',
    contexto: { hoy: '2027-01-20', eventos: [{ titulo: 'San Valentín', inicia: '2027-02-14' }, { titulo: 'Muy lejos', inicia: '2027-06-01' }] },
  });
  assertEquals(r[0].id, 'RS-08');
  assert(r[0].razones.some((t) => t.includes('San Valentín')));
});

Deno.test('Exclusiones por tipo y por presupuesto', () => {
  const autor = recomendar({ objetivo: 'ventas', presupuesto: 'bajo', tipo: 'autor', contexto: { hoy: '2027-03-14' } });
  assert(!autor.some((x) => x.id === 'RS-01'), 'el combo de quincena no aplica a cocina de autor');
  const delivery = recomendar({ objetivo: 'reservas', presupuesto: 'alto', tipo: 'delivery', contexto: { hoy: '2027-03-20' } });
  assert(!delivery.some((x) => ['RS-07', 'RS-09'].includes(x.id)));
  for (const x of recomendar({ objetivo: 'seguidores', presupuesto: 'bajo', tipo: 'restaurante', contexto: { hoy: '2027-03-20' } })) {
    assert(estrategia(x.id)!.inversion !== 'alto');
  }
});

Deno.test('Puntuación entre 0 y 100 y como máximo 3 resultados', () => {
  for (const o of Object.keys(OBJETIVOS)) {
    for (const p of ['bajo', 'medio', 'alto'] as const) {
      const r = recomendar({ objetivo: o as keyof typeof OBJETIVOS, presupuesto: p, tipo: 'restaurante', contexto: { hoy: '2027-01-14' } });
      assert(r.length >= 1 && r.length <= 3, `${o}/${p}`);
      for (const x of r) assert(x.puntuacion >= 0 && x.puntuacion <= 100);
    }
  }
});

Deno.test('Textos para la IA', () => {
  const r = recomendar({ objetivo: 'fidelizar', presupuesto: 'bajo', tipo: 'cafeteria', contexto: { hoy: '2027-03-20' } });
  const t = textoRecomendaciones(r, 'fidelizar', 'bajo');
  assert(t.startsWith('<estrategias_recomendadas>') && t.includes(r[0].id));
  assertEquals(textoRecomendaciones([], 'fidelizar', 'bajo'), '');
  assert(textoEstrategia('rs-19').includes('Beneficio de segunda visita'));
  assertEquals(textoEstrategia('XX'), '');
});

// ── Objetivo escrito (PO 2026-12-09) ────────────────────────────────
import { normalizarObjetivoTexto, objetivoDeTexto } from './estrategias.ts';
Deno.test('Objetivo escrito: limpieza y objetivo del motor más cercano', () => {
  assertEquals(normalizarObjetivoTexto('  Llenar   el local los martes '), 'Llenar el local los martes');
  assertEquals(normalizarObjetivoTexto('ok'), null);
  assertEquals(normalizarObjetivoTexto('<script>'), null);
  assertEquals(objetivoDeTexto('Conseguir más reseñas en Google'), 'recomendaciones');
  assertEquals(objetivoDeTexto('Más reservaciones para cenas navideñas'), 'reservas');
  assertEquals(objetivoDeTexto('Vender más pedidos a domicilio'), 'pedidos');
  assertEquals(objetivoDeTexto('Llenar el local los martes'), 'trafico');
  assertEquals(objetivoDeTexto('Dar a conocer nuestra nueva sucursal'), 'posicionamiento');
  assertEquals(objetivoDeTexto('Promocionar el aguachile'), 'ventas');
});
