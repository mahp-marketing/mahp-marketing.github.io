import { assert, assertEquals, assertThrows } from 'jsr:@std/assert@1';
import { validarDiseno } from './diseno.ts';

const base = {
  plantilla: 'partido', titulo: 'Gran Final', subtitulo: 'Transmisión en vivo', etiqueta: 'FINAL DE VUELTA · APERTURA 2026', destacado: '¡DOMINGO 8:07 PM!',
  foto: 0, foto_modo: 'mitad', oscurecer: 0.5,
  versus: { activo: true, equipo_a: { nombre: 'Chivas', color1: '#fff', color2: '#C8102E' }, equipo_b: { nombre: 'Cruz Azul', color1: '#1d4ed8', color2: '#ffffff' } },
  banner: { texto: 'Botanas de mariscos', subtexto: 'Precios especiales durante el partido' }, cta: 'Reserva por WhatsApp', logo: 'arriba',
  colores: { fondo: '#0b1220', primario: '#c8102e', acento: '#facc15', texto: 'blanco' }, texto_publicacion: '¡La Final se vive aquí! ⚽',
};

Deno.test('diseño válido: corrige colores y conserva capas', () => {
  const d = validarDiseno(base, { fotos: 1, hayLogo: true });
  assertEquals(d.versus.activo, true);
  assertEquals(d.versus.equipo_a.color1, '#ffffff');
  assertEquals(d.versus.equipo_a.color2, '#c8102e');
  assertEquals(d.colores.texto, '#ffffff');
  assertEquals(d.foto_modo, 'mitad');
  assertEquals(d.logo, 'arriba');
});

Deno.test('sin fotos ni logo: se quitan esas capas', () => {
  const d = validarDiseno(base, { fotos: 0, hayLogo: false });
  assertEquals(d.foto, -1);
  assertEquals(d.foto_modo, 'ninguna');
  assertEquals(d.logo, 'ninguno');
});

Deno.test('versus sin nombres se desactiva; textos se acortan; oscurecer acotado', () => {
  const d = validarDiseno({ ...base, titulo: 'x'.repeat(80), oscurecer: 3, versus: { activo: true, equipo_a: { nombre: '' }, equipo_b: { nombre: 'B' } } }, { fotos: 1, hayLogo: true });
  assertEquals(d.versus.activo, false);
  assert(d.titulo.length <= 32);
  assertEquals(d.oscurecer, 0.8);
});

Deno.test('sin textos → error', () => {
  assertThrows(() => validarDiseno({ ...base, titulo: '', destacado: '', banner: { texto: '', subtexto: '' }, versus: { activo: false } }, { fotos: 1, hayLogo: true }));
  assertThrows(() => validarDiseno(null, { fotos: 0, hayLogo: false }));
});

Deno.test('escudos: índice válido se conserva, inválido es -1 y no se repite como foto de fondo', () => {
  const d = validarDiseno({ ...base, foto: 1, foto_modo: 'fondo', versus: { activo: true, equipo_a: { nombre: 'Lakers', color1: '#552583', color2: '#fdb927', escudo: 1 }, equipo_b: { nombre: 'Celtics', color1: '#007a33', color2: '#ffffff', escudo: 9 } } }, { fotos: 3, hayLogo: true });
  assertEquals(d.versus.equipo_a.escudo, 1);
  assertEquals(d.versus.equipo_b.escudo, -1);
  assertEquals(d.foto, -1);
  assertEquals(d.foto_modo, 'ninguna');
});

