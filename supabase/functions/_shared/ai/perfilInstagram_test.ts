import { assert, assertEquals } from 'jsr:@std/assert@1.0.13';
import { calificarPerfil, type DatosPerfil, palabrasDelGiro } from './perfilInstagram.ts';

const ahora = Date.parse('2026-12-15T12:00:00Z');
const base: DatosPerfil = {
  nombre: 'La Parrilla | Restaurante en Aguascalientes', usuario: 'laparrilla_ags',
  biografia: 'Cortes y mariscos a la leña 🔥\n📍 Aguascalientes, zona centro\nReserva tu mesa aquí 👇', sitio: 'https://ejemplo.mx',
  tieneFoto: true, ultimaPublicacion: '2026-12-13T12:00:00Z', giro: 'restaurante', ciudad: 'Aguascalientes', estado: 'Aguascalientes',
};
const de = (p: Partial<DatosPerfil>, clave: string) => calificarPerfil({ ...base, ...p }, ahora).componentes.find((c) => c.clave === clave)!;

Deno.test('Perfil completo: 100 y sin consejos', () => {
  const r = calificarPerfil(base, ahora);
  assertEquals(r.score, 100);
  assertEquals(r.consejos, []);
  assertEquals(r.componentes.reduce((s, c) => s + c.peso, 0), 100);
});

Deno.test('Perfil vacío: 0 con consejos', () => {
  const r = calificarPerfil({ ...base, nombre: null, biografia: '', sitio: null, tieneFoto: false, ultimaPublicacion: null }, ahora);
  assertEquals(r.score, 0);
  assert(r.consejos.length >= 5);
});

Deno.test('Sin giro ni ciudad: sin valor y su peso se reparte', () => {
  const r = calificarPerfil({ ...base, giro: null, ciudad: null, estado: null }, ahora);
  assertEquals(r.componentes.filter((c) => c.valor === null).map((c) => c.clave), ['oferta', 'ciudad']);
  assertEquals(r.score, 100);
});

Deno.test('Actividad según los días; sin dato no castiga', () => {
  assertEquals(de({ ultimaPublicacion: '2026-12-05T12:00:00Z' }, 'actividad').valor, 60);
  assertEquals(de({ ultimaPublicacion: '2026-10-01T12:00:00Z' }, 'actividad').valor, 0);
  assertEquals(de({ ultimaPublicacion: undefined }, 'actividad').valor, null);
});

Deno.test('Acentos, palabras cortas y giro libre', () => {
  assertEquals(de({ giro: 'cafeteria', biografia: 'Café de especialidad' }, 'oferta').valor, 100);
  assertEquals(de({ giro: 'bar', biografia: 'Ropa para el embarazo' }, 'oferta').valor, 0);
  assertEquals(palabrasDelGiro('otro'), []);
  assertEquals(de({ giro: 'Venta de flores', biografia: 'Ramos de flor natural. Flores a domicilio' }, 'oferta').valor, 100);
  assertEquals(de({ biografia: 'Tacos. Pídelos por WhatsApp' }, 'accion').valor, 100);
  assertEquals(de({ biografia: 'Tacos desde 1990' }, 'accion').valor, 0);
});
