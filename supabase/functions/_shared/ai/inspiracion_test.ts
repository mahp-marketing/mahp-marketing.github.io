// Pruebas de Inspiración (v47). Sin red ni base de datos.
import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1.0.13';
import { copiaTexto, datosPatrones, type ItemInspiracion, validarAdaptacion, validarPatrones } from './inspiracion.ts';

const item = (id: number, caption: string, extra: Partial<ItemInspiracion> = {}): ItemInspiracion => ({
  id, media_type: 'REELS', channel: 'instagram', industry: 'restaurante', published_at: '2026-11-20T18:00:00Z',
  caption, metrics: { views: 18000, likes: 233, comments: 14, shares: 50, saved: 61 }, engagement_rate: 4.5, score: 96, ...extra,
});

Deno.test('Datos para patrones: formato, giro y cifras, sin empresa', () => {
  const d = datosPatrones([item(1, '¿Ya probaron nuestro nuevo capuchino?')]);
  assertStringIncludes(d, '[0] reel de Instagram · giro Restaurante · score 96');
  assertStringIncludes(d, 'views 18000');
  assert(!d.includes('company'));
});

Deno.test('Copia de texto: 7 palabras seguidas del original', () => {
  const original = 'Ven este viernes a nuestra noche de jazz en vivo con promoción 2x1';
  assert(copiaTexto('Ven este viernes a nuestra noche de jazz', original));
  assert(!copiaTexto('Una noche de música en vivo atrae público', original));
  assert(!copiaTexto('cualquier cosa', null));
});

Deno.test('Patrones: descarta cifras inventadas, texto copiado e índices falsos', () => {
  const items = [item(1, 'Gracias a todos los que hacen posible La Casa del Centro, que linda familia'), item(2, 'Promo 2x1')];
  const datos = datosPatrones(items);
  const r = validarPatrones(JSON.stringify({ patrones: [
    { indice: 0, patron: 'Un mensaje de agradecimiento a la comunidad pudo generar cercanía y 61 guardados.' },
    { indice: 1, patron: 'Las promociones suben 40% las ventas.' },
    { indice: 0, patron: 'Gracias a todos los que hacen posible La Casa del Centro' },
    { indice: 9, patron: 'Índice que no existe en el lote.' },
  ] }), items, datos);
  assertEquals([...r.keys()], [0]);
  assertStringIncludes(r.get(0)!, 'agradecimiento');
});

Deno.test('Adaptación: acepta cifras del negocio y rechaza las inventadas', () => {
  const fuentes = 'mi_negocio: Paquete parejas $999. Horario 8:00 a 22:00';
  const base = { idea: 'Detrás de cámaras del desayuno', gancho: '¿Sabes cómo se prepara?', guion: 'Escena 1: cocina', cta: 'Reserva hoy', hashtags: ['#desayuno', 'aguascalientes'], formato: 'reel' };
  const ok = validarAdaptacion(JSON.stringify({ ...base, copy: 'Nuestro paquete parejas a $999 te espera de 8:00 a 22:00' }), fuentes, null);
  assert(ok.ok);
  if (ok.ok) assertEquals(ok.valor.hashtags, ['desayuno', 'aguascalientes']);
  const mal = validarAdaptacion(JSON.stringify({ ...base, copy: 'Solo hoy a $450' }), fuentes, null);
  assertEquals(mal.ok, false);
});

Deno.test('Adaptación: no puede copiar el texto de la referencia', () => {
  const original = 'Hay momentos que se vuelven recuerdos para toda la vida en nuestra terraza';
  const r = validarAdaptacion(JSON.stringify({
    idea: 'x', gancho: 'Hay momentos que se vuelven recuerdos para toda la vida', guion: 'g', copy: 'c', cta: 'a', hashtags: [], formato: 'reel',
  }), '', original);
  assertEquals(r.ok, false);
});
