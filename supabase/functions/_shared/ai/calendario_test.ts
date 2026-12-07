// Pruebas del Predictive Calendar (v54). Sin red.
import { assert, assertEquals } from 'jsr:@std/assert@1.0.13';
import {
  asignar, bloques, type CandidatoCal, cuotas, diasPeriodo, enVentanaEvento, experimentoDe, formatoPrincipal, grupoObjetivo,
  horaHabitual, lunesSiguiente, mezclaSemanal, objetivoDe, planBloque, razonesCalendario, sumarDias,
} from './calendario.ts';
import type { EventoModelo } from './predictivo.ts';

Deno.test('Periodo: lunes siguiente, días y bloques de 7', () => {
  assertEquals(lunesSiguiente('2026-12-07'), '2026-12-14');   // lunes → el de la otra semana
  assertEquals(lunesSiguiente('2026-12-09'), '2026-12-14');   // miércoles
  assertEquals(lunesSiguiente('2026-12-13'), '2026-12-14');   // domingo
  const d = diasPeriodo('2026-12-28', 15);
  assertEquals(d[4], '2027-01-01');
  assertEquals(bloques(d).map((b) => b.length), [7, 7, 1]);
});

Deno.test('Objetivo por CTA, tema y formato', () => {
  assertEquals(objetivoDe({ cta: 'reservar', tema: 'producto', formato: 'reel', gancho: 'dato' }), 'conversion');
  assertEquals(objetivoDe({ cta: 'mensaje', tema: 'producto', formato: 'reel', gancho: 'dato' }), 'mensajes');
  assertEquals(objetivoDe({ cta: 'ninguno', tema: 'producto', formato: 'carrusel', gancho: 'pregunta' }), 'comentarios');
  assertEquals(objetivoDe({ cta: 'ninguno', tema: 'equipo', formato: 'reel', gancho: 'dato' }), 'comunidad');
  assertEquals(objetivoDe({ cta: 'ninguno', tema: 'tendencia', formato: 'reel', gancho: 'dato' }), 'alcance');
  assertEquals(grupoObjetivo('conversion'), 'mensajes');
  assertEquals(grupoObjetivo('comentarios'), 'engagement');
});

Deno.test('Mezcla de objetivos (C4) y cuotas que suman el total', () => {
  assertEquals(mezclaSemanal(null), { engagement: 3, mensajes: 2, alcance: 1, comunidad: 1 });
  assertEquals(mezclaSemanal('Aumentar reservas de posadas').mensajes, 3);
  assertEquals(mezclaSemanal('Más seguidores').alcance, 3);
  for (const total of [7, 14, 15, 30, 60]) {
    const c = cuotas(mezclaSemanal(null), total);
    assertEquals(Object.values(c).reduce((a, b) => a + b, 0), total);
  }
  assertEquals(cuotas(mezclaSemanal(null), 7), { engagement: 3, mensajes: 2, alcance: 1, comunidad: 1 });
});

Deno.test('Experimento: rota la variable por semana y elige los valores menos probados', () => {
  const piezas = [
    ...Array(5).fill({ formato: 'reel', gancho: 'pregunta', cta: 'comentar' }),
    ...Array(3).fill({ formato: 'reel', gancho: 'dato', cta: 'guardar' }),
  ];
  const vars = ['2026-12-14', '2026-12-21', '2026-12-28'].map((f) => experimentoDe(f, 'reel', piezas).variable);
  assertEquals(new Set(vars).size, 3);
  const g = ['2026-12-14', '2026-12-21', '2026-12-28'].map((f) => experimentoDe(f, 'reel', piezas)).find((e) => e.variable === 'gancho')!;
  assert(![g.a, g.b].includes('pregunta'));                 // el más usado no se vuelve a probar
  assert(g.pregunta.includes('reel'));
  assertEquals(formatoPrincipal([{ formato: 'reel' }, { formato: 'reel' }, { formato: 'carrusel' }]), 'reel');
});

Deno.test('Hora habitual: mediana local redondeada a 30 min; sin datos 19:00', () => {
  const p = (h: number, m = 0) => ({ red: 'instagram', formato: 'reel', published_at: `2026-12-01T${String(h + 6).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z` });
  assertEquals(horaHabitual([p(13, 10), p(14, 0), p(14, 20)], 'instagram', 'reel'), '14:00');
  assertEquals(horaHabitual([], 'instagram', 'reel'), '19:00');
});

Deno.test('Ventana de evento: de 3 días antes a que termina', () => {
  const e = { id: 1, title: 'Posadas', kind: 'temporada', scope: 'nacional', starts_on: '2026-12-16', ends_on: '2026-12-24', status: 'confirmado' } as EventoModelo;
  assert(enVentanaEvento('2026-12-13', e));
  assert(!enVentanaEvento('2026-12-12', e));
  assert(!enVentanaEvento('2026-12-25', e));
  assert(enVentanaEvento('2026-12-01', null));
});

function cand(i: number, extra: Partial<CandidatoCal> = {}): CandidatoCal {
  const formatos = ['reel', 'carrusel', 'imagen', 'historia'];
  const temas = ['producto', 'experiencia', 'equipo', 'promocion', 'comunidad', 'educativo'];
  const base = { titulo: `Idea ${i}`, formato: formatos[i % 4], red: 'instagram', tema: temas[i % 6], gancho: i % 2 ? 'dato' : 'humor', cta: 'ninguno',
    dificultad: 'baja', apoyo_evento: '', apoyo_tendencia: '', resumen: '', evento: null, ...extra };
  return { ...base, objetivo: extra.objetivo ?? objetivoDe(base) } as CandidatoCal;
}

Deno.test('Asignar: llena cada día, respeta formato ≤ 60 %, tema no consecutivo y la ventana del evento', () => {
  const dias = diasPeriodo('2026-12-14', 7);
  const e = { id: 9, title: 'Posadas', kind: 'temporada', scope: 'nacional', starts_on: '2026-12-16', ends_on: '2026-12-24', status: 'confirmado' } as EventoModelo;
  const cs = Array.from({ length: 21 }, (_, i) => cand(i, i === 0 ? { evento: e } : {}));
  const r = asignar(cs, dias, 1, cuotas(mezclaSemanal(null), 7), (idx) => 60 - idx);
  assertEquals(r.length, 7);
  assertEquals(new Set(r.map((x) => x.fecha)).size, 7);
  const conEvento = r.find((x) => x.idx === 0);
  assert(conEvento && conEvento.fecha >= '2026-12-13');
  const porFormato = new Map<string, number>();
  for (const a of r) porFormato.set(cs[a.idx].formato, (porFormato.get(cs[a.idx].formato) ?? 0) + 1);
  assert([...porFormato.values()].every((n) => n <= Math.ceil(7 * 0.6)));
  const orden = [...r].sort((a, b) => a.fecha.localeCompare(b.fecha));
  for (let i = 1; i < orden.length; i++) assert(cs[orden[i].idx].tema !== cs[orden[i - 1].idx].tema || sumarDias(orden[i - 1].fecha, 1) !== orden[i].fecha);
});

Deno.test('Asignar: experimento con 2 piezas A y 2 B del formato principal', () => {
  const dias = diasPeriodo('2026-12-14', 7);
  const cs = [
    ...Array.from({ length: 4 }, (_, i) => cand(100 + i, { formato: 'reel', gancho: 'pregunta', tema: ['producto', 'experiencia', 'equipo', 'educativo'][i] })),
    ...Array.from({ length: 4 }, (_, i) => cand(200 + i, { formato: 'reel', gancho: 'dato', tema: ['promocion', 'comunidad', 'producto', 'humor'][i] })),
    ...Array.from({ length: 10 }, (_, i) => cand(i, { formato: i % 2 ? 'carrusel' : 'imagen' })),
  ];
  const exp = { variable: 'gancho' as const, formato: 'reel', a: 'pregunta', b: 'dato', pregunta: '¿?' };
  const r = asignar(cs, dias, 1, cuotas(mezclaSemanal(null), 7), (idx) => 70 - idx, exp);
  assertEquals(r.filter((x) => x.experimento === 'a').length, 2);
  assertEquals(r.filter((x) => x.experimento === 'b').length, 2);
  assert(r.filter((x) => x.experimento).every((x) => cs[x.idx].formato === 'reel'));
});

Deno.test('Asignar: con pocas ideas no inventa piezas; experimento de franja alterna', () => {
  const dias = diasPeriodo('2026-12-14', 7);
  const r = asignar([cand(1), cand(2), cand(3)], dias, 2, cuotas(mezclaSemanal(null), 14), () => 50);
  assertEquals(r.length, 3);
  const cs = Array.from({ length: 10 }, (_, i) => cand(i, { formato: i < 5 ? 'reel' : 'carrusel', tema: `t${i}` }));
  const f = asignar(cs, dias, 1, cuotas(mezclaSemanal(null), 7), (idx) => 50 - idx, { variable: 'franja', formato: 'reel', a: 'mediodia', b: 'noche', pregunta: '' });
  const marcas = f.filter((x) => x.experimento).sort((a, b) => a.fecha.localeCompare(b.fecha)).map((x) => x.experimento);
  assert(marcas.length >= 2);
  assertEquals(marcas.slice(0, 2), ['a', 'b']);
});

Deno.test('Plan del bloque y razones del calendario', () => {
  const plan = planBloque(diasPeriodo('2026-12-14', 7), 1, cuotas(mezclaSemanal(null), 7), [], { variable: 'gancho', formato: 'reel', a: 'dato', b: 'humor', pregunta: '' });
  assert(plan.includes('2026-12-14 (lunes)'));
  assert(plan.includes('gancho = "dato"'));
  const r = razonesCalendario(cand(1, { cta: 'mensaje', objetivo: 'mensajes' }), '2026-12-15', { variable: 'gancho', formato: 'reel', a: 'dato', b: 'humor', pregunta: '¿Qué gancho?' }, 'a', false);
  assert(r[0].includes('mensajes directos'));
  assert(r.some((x) => x.includes('🧪')));
  assert(r.some((x) => x.includes('orientativo')));
});
