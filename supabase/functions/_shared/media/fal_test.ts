import { assert, assertEquals, assertFalse, assertThrows } from 'jsr:@std/assert@1';
import {
  costoUsd, iguales, leerResultado, MODELO_IMAGEN_MULTI, MODELO_IMAGEN_REF, MODELO_IMAGEN_TEXTO, MODELO_VIDEO, mensajeError,
  PedidoInvalido, pedidoImagen, pedidoVideo, tokenWebhook, urlEnvio, urlResultado, verificarFirma,
} from './fal.ts';

Deno.test('imagen sin referencias usa text-to-image con la proporción del tamaño', () => {
  const p = pedidoImagen({ prompt: '  Botana de mariscos  ', tamano: 'story', refs: [] });
  assertEquals(p.modelo, MODELO_IMAGEN_TEXTO);
  assertEquals(p.input.aspect_ratio, '9:16');
  assert(String(p.input.prompt).startsWith('Botana de mariscos'));
  assert(String(p.input.prompt).includes('No third-party logos'));
  assertFalse('image_url' in p.input);
});

Deno.test('vertical 1080×1350 se pide en 3:4 (Kontext no tiene 4:5)', () => {
  assertEquals(pedidoImagen({ prompt: 'x', tamano: 'vertical', refs: [] }).input.aspect_ratio, '3:4');
});

Deno.test('una referencia usa kontext con image_url; varias usan multi con image_urls', () => {
  const una = pedidoImagen({ prompt: 'x', tamano: 'feed', refs: [{ url: 'https://a/1.jpg', marca: true }] });
  assertEquals(una.modelo, MODELO_IMAGEN_REF);
  assertEquals(una.input.image_url, 'https://a/1.jpg');
  const varias = pedidoImagen({ prompt: 'x', tamano: 'feed', refs: [{ url: 'https://a/1.jpg', marca: true }, { url: 'https://a/2.jpg', marca: false }] });
  assertEquals(varias.modelo, MODELO_IMAGEN_MULTI);
  assertEquals(varias.input.image_urls, ['https://a/1.jpg', 'https://a/2.jpg']);
});

Deno.test('R11: la inspiración es solo estilo; el asset de marca se reproduce fiel', () => {
  const p = String(pedidoImagen({ prompt: 'x', tamano: 'feed', refs: [{ url: 'https://a/1', marca: true }, { url: 'https://a/2', marca: false }] }).input.prompt);
  assert(p.includes('Image 1 is the brand\'s own asset'));
  assert(p.includes('Image 2 is inspiration only'));
  assert(p.includes('never copy its logos'));
  assertFalse(p.includes('No third-party logos'));   // el logo propio sí puede aparecer
  assert(p.includes('No other brands'));
});

Deno.test('validaciones de imagen', () => {
  assertThrows(() => pedidoImagen({ prompt: '   ', tamano: 'feed', refs: [] }), PedidoInvalido);
  assertThrows(() => pedidoImagen({ prompt: 'x'.repeat(4001), tamano: 'feed', refs: [] }), PedidoInvalido);
  assertThrows(() => pedidoImagen({ prompt: 'x', tamano: 'gigante' as never, refs: [] }), PedidoInvalido);
  const cinco = Array.from({ length: 5 }, (_, i) => ({ url: `https://a/${i}`, marca: false }));
  assertThrows(() => pedidoImagen({ prompt: 'x', tamano: 'feed', refs: cinco }), PedidoInvalido);
});

Deno.test('video: Kling sin audio, duración en texto, imagen de partida', () => {
  const v = pedidoVideo({ prompt: 'La cámara se acerca a la botana', imagenUrl: 'https://a/s.jpg', duracion: 10 });
  assertEquals(v.modelo, MODELO_VIDEO);
  assertEquals(v.input.duration, '10');
  assertEquals(v.input.generate_audio, false);
  assertEquals(v.input.start_image_url, 'https://a/s.jpg');
  assertThrows(() => pedidoVideo({ prompt: 'x', imagenUrl: 'https://a', duracion: 7 as never }), PedidoInvalido);
  assertThrows(() => pedidoVideo({ prompt: 'x', imagenUrl: 'http://a', duracion: 5 }), PedidoInvalido);
});

Deno.test('costos', () => {
  assertEquals(costoUsd('imagen'), 0.04);
  assertEquals(costoUsd('video', 5), 0.35);
  assertEquals(costoUsd('video', 10), 0.7);
});

Deno.test('URLs de cola: envío con webhook; resultado solo con owner/app', () => {
  assertEquals(urlEnvio(MODELO_VIDEO, 'https://x.supabase.co/functions/v1/media-webhook?g=1&t=ab'),
    'https://queue.fal.run/fal-ai/kling-video/v2.6/pro/image-to-video?fal_webhook=https%3A%2F%2Fx.supabase.co%2Ffunctions%2Fv1%2Fmedia-webhook%3Fg%3D1%26t%3Dab');
  assertEquals(urlResultado(MODELO_VIDEO, 'r-1'), 'https://queue.fal.run/fal-ai/kling-video/requests/r-1');
  assertEquals(urlResultado(MODELO_IMAGEN_TEXTO, 'r-2', true), 'https://queue.fal.run/fal-ai/flux-pro/requests/r-2/status');
});

Deno.test('leer resultado de imagen y video', () => {
  assertEquals(leerResultado('imagen', { images: [{ url: 'https://f/i.jpg', width: 1024, height: 1024, content_type: 'image/jpeg' }] }).ancho, 1024);
  assertEquals(leerResultado('video', { video: { url: 'https://f/v.mp4', content_type: 'video/mp4', file_size: 10 } }).mime, 'video/mp4');
  assertThrows(() => leerResultado('imagen', { images: [] }), PedidoInvalido);
  assertThrows(() => leerResultado('imagen', { images: [{ url: 'https://f/i.jpg' }], has_nsfw_concepts: [true] }), PedidoInvalido);
  assertThrows(() => leerResultado('video', { video: { url: 'javascript:alert(1)' } }), PedidoInvalido);
});

Deno.test('mensajes de error claros', () => {
  assert(mensajeError(new Error('Insufficient balance')).includes('saldo'));
  assert(mensajeError('content policy violation').includes('filtros'));
  assert(mensajeError(new Error('boom')).includes('Se devolvió tu cuota'));
});

Deno.test('token propio del webhook: estable, distinto por generación', async () => {
  const a = await tokenWebhook('secreto', 1);
  assertEquals(a, await tokenWebhook('secreto', 1));
  assertFalse(a === await tokenWebhook('secreto', 2));
  assertFalse(a === await tokenWebhook('otro', 1));
  assert(iguales(a, a));
  assertFalse(iguales(a, a.slice(0, -1) + (a.endsWith('0') ? '1' : '0')));
});

// Firma Ed25519 con un par de llaves de prueba, construida igual que fal.ai.
async function firmar(cuerpo: string, ts: number) {
  const par = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']) as CryptoKeyPair;
  const crudo = new Uint8Array(await crypto.subtle.exportKey('raw', par.publicKey));
  const x = btoa(String.fromCharCode(...crudo)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const bytes = new TextEncoder().encode(cuerpo);
  const resumen = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map((b) => b.toString(16).padStart(2, '0')).join('');
  const msg = new TextEncoder().encode(['req-1', 'user-1', String(ts), resumen].join('\n'));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, par.privateKey, msg));
  const firma = Array.from(sig).map((b) => b.toString(16).padStart(2, '0')).join('');
  return { llaves: [{ kty: 'OKP', crv: 'Ed25519', x }], bytes, firma };
}

Deno.test('firma del webhook: válida, alterada, vieja y sin encabezados', async () => {
  const ahora = 1_800_000_000;
  const { llaves, bytes, firma } = await firmar('{"request_id":"req-1","status":"OK"}', ahora);
  const h = { requestId: 'req-1', userId: 'user-1', timestamp: String(ahora), firma };
  assertEquals((await verificarFirma(h, bytes, llaves, ahora)).ok, true);
  assertEquals((await verificarFirma(h, new TextEncoder().encode('{"request_id":"req-1","status":"ERROR"}'), llaves, ahora)).ok, false);
  assertEquals((await verificarFirma({ ...h, userId: 'otro' }, bytes, llaves, ahora)).ok, false);
  assertEquals((await verificarFirma(h, bytes, llaves, ahora + 301)).ok, false);
  assertEquals((await verificarFirma({ ...h, firma: null }, bytes, llaves, ahora)).ok, false);
  assertEquals((await verificarFirma({ ...h, firma: 'zz' }, bytes, llaves, ahora)).ok, false);
});

Deno.test('evento: ancla la imagen al evento y prohíbe heredar banderas o deporte de la inspiración', () => {
  const p = pedidoImagen({ prompt: 'seafood snack on a table', tamano: 'feed', refs: [{ url: 'https://x/a.jpg', marca: false }], evento: 'NBA: Lakers vs Celtics <b>\n' });
  const txt = String(p.input.prompt);
  assert(txt.includes('NBA: Lakers vs Celtics b'));
  assert(txt.includes('flags, teams, sport'));
  assertEquals(String(pedidoImagen({ prompt: 'x', tamano: 'feed', refs: [] }).input.prompt).includes('must clearly match'), false);
});

