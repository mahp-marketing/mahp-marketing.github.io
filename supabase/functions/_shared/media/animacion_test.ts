import { assert, assertEquals, assertThrows } from 'jsr:@std/assert@1';
import { duracionTotal, MAX_TOTAL_SEG, validarGuion, validarReferencia } from './animacion.ts';

const vacio = { nombre: '', color1: '', color2: '' };
const base = {
  plantilla: 'partido', titulo: 'Final', texto_publicacion: '¡La Final se vive aquí! ⚽',
  colores: { fondo: '#0b1220', primario: '#C8102E', acento: '#fc0', texto: 'blanco' },
  escenas: [
    { tipo: 'foto', texto: '', subtexto: '', duracion: 2, foto: 0, equipo_a: vacio, equipo_b: vacio },
    { tipo: 'logo', texto: '', subtexto: '', duracion: 1.5, foto: -1, equipo_a: vacio, equipo_b: vacio },
    { tipo: 'versus', texto: '', subtexto: '', duracion: 2.5, foto: -1, equipo_a: { nombre: 'Chivas', color1: '#ffffff', color2: '#c8102e' }, equipo_b: { nombre: 'Cruz Azul', color1: '#1d4ed8', color2: '#ffffff' } },
    { tipo: 'fecha', texto: '¡DOMINGO 8:07 PM!', subtexto: 'Gran Final', duracion: 2.5, foto: -1, equipo_a: vacio, equipo_b: vacio },
    { tipo: 'banner', texto: 'Botanas de mariscos', subtexto: 'Transmisión en vivo', duracion: 2.5, foto: -1, equipo_a: vacio, equipo_b: vacio },
  ],
};

Deno.test('guion válido: corrige colores y conserva escenas', () => {
  const g = validarGuion(base, { fotos: 1, hayLogo: true });
  assertEquals(g.plantilla, 'partido');
  assertEquals(g.colores.primario, '#c8102e');
  assertEquals(g.colores.acento, '#ffcc00');      // #fc0 → #ffcc00
  assertEquals(g.colores.texto, '#ffffff');       // inválido → default
  assertEquals(g.escenas.length, 5);
  assertEquals(duracionTotal(g), 11);
});

Deno.test('quita escenas que no se pueden dibujar (sin logo, sin fotos)', () => {
  const g = validarGuion(base, { fotos: 0, hayLogo: false });
  assertEquals(g.escenas.map((e) => e.tipo), ['versus', 'fecha', 'banner']);
});

Deno.test('menos de 3 escenas dibujables → error', () => {
  assertThrows(() => validarGuion({ ...base, escenas: base.escenas.slice(0, 2) }, { fotos: 0, hayLogo: false }));
  assertThrows(() => validarGuion(null, { fotos: 1, hayLogo: true }));
});

Deno.test('duraciones acotadas y total máximo de 15 s', () => {
  const largas = { ...base, escenas: base.escenas.map((e) => ({ ...e, duracion: 9 })) };
  const g = validarGuion(largas, { fotos: 1, hayLogo: true });
  assert(g.escenas.every((e) => e.duracion <= 4));
  assert(duracionTotal(g) <= MAX_TOTAL_SEG + 0.01);
});

Deno.test('textos cortos y plantilla desconocida → promo', () => {
  const g = validarGuion({ ...base, plantilla: 'otra', escenas: base.escenas.map((e) => ({ ...e, texto: e.texto ? 'x'.repeat(60) : '' })) }, { fotos: 1, hayLogo: true });
  assertEquals(g.plantilla, 'promo');
  assert(g.escenas.every((e) => e.texto.length <= 28));
});

Deno.test('foto fuera de rango usa la primera', () => {
  const g = validarGuion({ ...base, escenas: [{ ...base.escenas[0], foto: 7 }, ...base.escenas.slice(1)] }, { fotos: 2, hayLogo: true });
  assertEquals(g.escenas[0].foto, 0);
});

Deno.test('referencia: solo JPEG base64 válidos, máximo 6, segundos acotados', () => {
  const ok = 'A'.repeat(200);
  assertEquals(validarReferencia(null), null);
  assertEquals(validarReferencia({ escenas: ['x', '<script>'] }), null);
  const r = validarReferencia({ escenas: [`data:image/jpeg;base64,${ok}`, ok, ok, ok, ok, ok, ok, 'no válido!'], segundos: 12.345 })!;
  assertEquals(r.escenas.length, 6);
  assertEquals(r.escenas[0], ok);
  assertEquals(r.segundos, 12.3);
  assertEquals(validarReferencia({ escenas: [ok], segundos: 99999 })!.segundos, 600);
  assertEquals(validarReferencia({ escenas: ['B'.repeat(400_001)] }), null);
});

Deno.test('escudos en el versus del guion: se validan contra las fotos disponibles', () => {
  const g = validarGuion({ ...base, escenas: base.escenas.map((e: any) => e.tipo === 'versus'
    ? { ...e, equipo_a: { ...e.equipo_a, escudo: 0 }, equipo_b: { ...e.equipo_b, escudo: 5 } } : e) }, { fotos: 2, hayLogo: true });
  const v = g.escenas.find((e) => e.tipo === 'versus')!;
  assertEquals(v.equipo_a.escudo, 0);
  assertEquals(v.equipo_b.escudo, -1);
});

