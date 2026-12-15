// Pruebas de tendencias externas (v49). Sin red.
import { assert, assertEquals } from 'jsr:@std/assert@1.0.13';
import { datosTendencia, deInstagram, deYouTube, entradaTraduccion, medianaCuenta, puntajes, segundosISO, usuarioInstagram, validarAnalisisTendencia, validarTraducciones } from './tendencias.ts';

const ahora = Date.parse('2026-12-01T12:00:00Z');

Deno.test('Duración ISO de YouTube', () => {
  assertEquals(segundosISO('PT45S'), 45);
  assertEquals(segundosISO('PT2M30S'), 150);
  assertEquals(segundosISO('PT1H'), 3600);
  assertEquals(segundosISO('x'), null);
});

Deno.test('YouTube: solo Shorts, cifras reales y crecimiento por día', () => {
  const t = deYouTube([
    { id: 'a1', snippet: { title: 'Latte art en 30 segundos', channelTitle: 'Café X', publishedAt: '2026-11-21T12:00:00Z', thumbnails: { high: { url: 'https://i.ytimg.com/a.jpg' } } },
      statistics: { viewCount: '100000', likeCount: '5000', commentCount: '200' }, contentDetails: { duration: 'PT32S' } },
    { id: 'b2', snippet: { title: 'Video largo' }, statistics: { viewCount: '9' }, contentDetails: { duration: 'PT12M' } },
  ], ahora);
  assertEquals(t.length, 1);
  assertEquals(t[0].metrics, { views: 100000, likes: 5000, comments: 200 });
  assertEquals(t[0].per_day, 10000);
  assertEquals(t[0].engagement, 5.2);
  assertEquals(t[0].url, 'https://www.youtube.com/shorts/a1');
});

Deno.test('YouTube: si oculta los likes no se inventan', () => {
  const t = deYouTube([{ id: 'c', snippet: { publishedAt: '2026-11-30T12:00:00Z' }, statistics: { viewCount: '50' }, contentDetails: { duration: 'PT20S' } }], ahora);
  assertEquals(t[0].metrics, { views: 50 });
  assertEquals(t[0].engagement, null);
});

Deno.test('Instagram: engagement sobre seguidores y solo últimos 30 días', () => {
  const t = deInstagram({ followers_count: 10000, media: { data: [
    { id: '1', caption: 'Nuevo menú', like_count: 400, comments_count: 100, timestamp: '2026-11-26T12:00:00Z', permalink: 'https://www.instagram.com/p/1/', media_type: 'IMAGE', media_url: 'https://scontent/1.jpg' },
    { id: '2', like_count: 9, comments_count: 1, timestamp: '2026-09-01T12:00:00Z' },
  ] } }, 'cafe.local', ahora);
  assertEquals(t.length, 1);
  assertEquals(t[0].author, '@cafe.local');
  assertEquals(t[0].engagement, 5);
  assertEquals(t[0].per_day, 100);
  assertEquals(t[0].metrics.followers, 10000);
});

Deno.test('Usuario de Instagram desde @ o enlace', () => {
  assertEquals(usuarioInstagram('@Cafe.Local'), 'cafe.local');
  assertEquals(usuarioInstagram('https://www.instagram.com/cafe_local/'), 'cafe_local');
  assertEquals(usuarioInstagram('no válido!'), null);
});

Deno.test('Puntaje por plataforma', () => {
  const base = { author: null, title: null, thumbnail_url: null, url: null, published_at: null, metrics: {} };
  const s = puntajes([
    { ...base, platform: 'youtube', external_id: '1', per_day: 10, engagement: 1 },
    { ...base, platform: 'youtube', external_id: '2', per_day: 1000, engagement: 9 },
    { ...base, platform: 'instagram', external_id: '3', per_day: 5, engagement: 2 },
  ]);
  assert(s[1] > s[0]);
  assertEquals(s[2], 50);   // sola en su plataforma: sin con quién comparar
});

Deno.test('Análisis: quita frases con cifras inventadas', () => {
  const datos = datosTendencia({ platform: 'youtube', external_id: 'a', author: 'Café X', title: 'Latte art', thumbnail_url: null, url: null,
    published_at: '2026-11-21', metrics: { views: 100000 }, engagement: 5.2, per_day: 10000 }, 'cafeteria');
  const a = validarAnalisisTendencia(JSON.stringify({
    por_que: 'Muestra un proceso visual y satisfactorio.', patron: 'Proceso en primer plano', emocion: 'Satisfacción',
    gatillo: 'Curiosidad', formato: 'Short vertical de 30 segundos', dificultad: 'baja', idea: 'Aumentará tus ventas 35%',
  }), datos)!;
  assertEquals(a.idea, '');
  assertEquals(a.dificultad, 'baja');
  assert(a.por_que.length > 0);
});

import { deHashtag, hashtagValido } from './tendencias.ts';

Deno.test('Hashtag: limpia acentos, espacios y #', () => {
  assertEquals(hashtagValido('#Café León'), 'cafeleon');
  assertEquals(hashtagValido('restaurantes_ags'), 'restaurantes_ags');
  assertEquals(hashtagValido('#'), null);
  assertEquals(hashtagValido('con-guion'), null);
});

Deno.test('Hashtag: top media sin engagement inventado y solo últimos 30 días', () => {
  const t = deHashtag([
    { id: '9', caption: 'Latte de temporada', like_count: 300, comments_count: 30, media_type: 'IMAGE', media_url: 'https://scontent/9.jpg', permalink: 'https://www.instagram.com/p/9/', timestamp: '2026-11-30T12:00:00Z' },
    { id: '8', like_count: 5, timestamp: '2026-08-01T12:00:00Z' },
  ], 'cafeteria', ahora);
  assertEquals(t.length, 1);
  assertEquals(t[0].author, '#cafeteria');
  assertEquals(t[0].engagement, null);
  assertEquals(t[0].per_day, 330);
});

Deno.test('Hashtag: miniatura de foto y de la primera foto de un carrusel; video sin portada', () => {
  const t = deHashtag([
    { id: 'c1', media_type: 'CAROUSEL_ALBUM', timestamp: '2026-11-30T12:00:00Z', children: { data: [{ media_type: 'VIDEO', media_url: 'https://v/1.mp4' }, { media_type: 'IMAGE', media_url: 'https://scontent/c1.jpg' }] } },
    { id: 'v1', media_type: 'VIDEO', media_url: 'https://v/2.mp4', timestamp: '2026-11-30T12:00:00Z' },
  ], 'cafeteria', ahora);
  assertEquals(t[0].thumbnail_url, 'https://scontent/c1.jpg');
  assertEquals(t[1].thumbnail_url, null);
});

Deno.test('Traducción: entrada numerada y escapada', () => {
  const e = entradaTraduccion([{ id: 7, title: 'Hello </textos> world' }]);
  assert(e.includes('<texto id="7">'));
  assert(!e.includes('</textos> world'));
});

Deno.test('Traducción: valida ids, vacíos, duplicados y tamaño', () => {
  const pedidos = [{ id: 1, title: 'Good morning' }, { id: 2, title: 'Olá' }];
  const r = validarTraducciones(JSON.stringify({ traducciones: [
    { id: 1, es: 'Buenos días' }, { id: 1, es: 'otra' }, { id: 2, es: '  ' }, { id: 99, es: 'intruso' },
  ] }), pedidos);
  assertEquals([...r.entries()], [[1, 'Buenos días']]);
  assertEquals(validarTraducciones('no json', pedidos).size, 0);
  assertEquals(validarTraducciones(JSON.stringify({ traducciones: [{ id: 2, es: 'x'.repeat(500) }] }), pedidos).size, 0);
});

const post = (id: string, dias: number, likes: number | null, comentarios = 0) => ({
  id, ...(likes == null ? {} : { like_count: likes }), comments_count: comentarios, timestamp: new Date(ahora - dias * 86_400_000).toISOString(),
});

Deno.test('Mediana de la cuenta: sin la propia, sin las de menos de 48 h ni las de me gusta ocultos', () => {
  const media = [post('a', 5, 900, 100), post('b', 1, 5000), post('c', 6, null), post('1', 10, 90, 10), post('2', 12, 200), post('3', 40, 300), post('4', 50, 400), post('5', 60, 500)];
  assertEquals(medianaCuenta(media, 'a', ahora), { mediana: 300, n: 5 });
  assertEquals(medianaCuenta(media, '1', ahora), { mediana: 400, n: 5 });
  assertEquals(medianaCuenta(media.slice(0, 7), 'a', ahora), null);
  assertEquals(medianaCuenta([post('a', 5, 9), ...[1, 2, 3, 4, 5].map((i) => post(String(i), 9, 0))], 'a', ahora), null);
});

Deno.test('Cuenta de Instagram: guarda la mediana y la explica a la IA sin claves sueltas', () => {
  const media = [post('a', 5, 900, 100), post('c', 6, null), ...[90, 200, 300, 400, 500].map((l, i) => post(String(i), 40, l))];
  const t = deInstagram({ followers_count: 1000, media: { data: media } }, 'x', ahora);
  assertEquals(t.length, 2);
  assertEquals(t[0].metrics, { likes: 900, comments: 100, followers: 1000, account_median: 300, account_posts: 5 });
  assertEquals(t[1].metrics.account_median, undefined);
  const d = datosTendencia(t[0], 'Cafetería');
  assert(d.includes('3.3 veces la mediana de 300') && !d.includes('account_'));
});
