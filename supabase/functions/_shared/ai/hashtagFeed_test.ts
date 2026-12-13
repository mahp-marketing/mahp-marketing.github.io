import { assert, assertEquals } from 'jsr:@std/assert@1.0.13';
import { armarTarjetas, confianzaTema, limpiarTexto, type PostFeed, seleccionarPosts, validarTemas } from './hashtagFeed.ts';

const post = (i: number, o: Partial<PostFeed> = {}): PostFeed =>
  ({ caption: `Brunch navideño con chilaquiles y café número ${i} #brunch #navidad`, media_type: 'VIDEO', interacciones: 100 * i, tag: 'brunch', ...o });

Deno.test('Feed: limpia menciones y enlaces, no repite y ordena por interacciones', () => {
  assertEquals(limpiarTexto('Hola @cuenta.mx mira https://x.com/a  ya'), 'Hola mira ya');
  const ps = seleccionarPosts([post(1), post(3), post(3, { tag: 'navidad' }), post(2, { caption: 'corto' })]);
  assertEquals(ps.length, 2);
  assertEquals(ps[0].interacciones, 300);
});

Deno.test('Feed: valida temas (índices, sin repetir publicación, mínimo 3, sin cifras ni @)', () => {
  const t = validarTemas(JSON.stringify({ temas: [
    { tema: 'Brunch navideño @fulano', palabras_clave: ['Chilaquiles', 'chilaquiles', '@x café'], idea: 'Muestra tu brunch.', publicaciones: [0, 1, 2, 2] },
    { tema: 'Repetidas', palabras_clave: [], idea: '', publicaciones: [1, 2, 3] },
    { tema: '500k vistas', palabras_clave: [], idea: '', publicaciones: [4, 5, 6] },
    { tema: 'Fuera de rango', palabras_clave: [], idea: 'Llega a 10k vistas', publicaciones: [7, 8, 99] },
    { tema: 'Café de origen', palabras_clave: ['origen'], idea: 'Llega a 10k vistas', publicaciones: [7, 8, 9] },
  ] }), 10);
  assertEquals(t.map((x) => x.tema), ['Brunch navideño', 'Café de origen']);
  assertEquals(t[0].palabras_clave, ['chilaquiles', 'café']);
  assertEquals(t[0].publicaciones, [0, 1, 2]);
  assertEquals(t[1].idea, '');
  assertEquals(validarTemas('no json', 5), []);
});

Deno.test('Feed: tarjetas con formato dominante, hashtags, promedio, crecimiento y confianza', () => {
  const posts = [post(1), post(2), post(3, { media_type: 'IMAGE', tag: 'navidad' })];
  const [c] = armarTarjetas([{ tema: 'Brunch', palabras_clave: [], idea: 'x', publicaciones: [0, 1, 2] }], posts, new Map([['brunch', 40], ['navidad', null]]));
  assertEquals(c.formato, 'Reel / video');
  assertEquals(c.interacciones_promedio, 200);
  assertEquals(c.crecimiento, 40);
  assertEquals(c.confianza, 'Baja');
  assert(c.hashtags.includes('brunch') && c.hashtags.includes('navidad'));
  assertEquals([confianzaTema(15), confianzaTema(6), confianzaTema(5)], ['Alta', 'Media', 'Baja']);
});
