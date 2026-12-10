import { assert, assertEquals } from 'jsr:@std/assert@1';
import {
  accion, ACCIONES, borradorDe, CAMPOS, CONSTRUCTOR, entradasDe, filtroBusqueda, HERRAMIENTAS_AGENTE, modoActivo,
  salidaATexto, terminosBusqueda, textoActivo, textoMarca, textoPedido, textoSecciones, tituloHilo, validarAnalisis, validarSalida,
} from './contenidoIA.ts';

Deno.test('las 12 acciones del Centro de acciones están definidas y son coherentes', () => {
  assertEquals(ACCIONES.length, 12);
  const ids = new Set(ACCIONES.map((a) => a.id));
  assertEquals(ids.size, 12);
  for (const id of ['crear_video', 'mejorar_imagen', 'crear_copy', 'crear_post', 'crear_campana', 'crear_email', 'optimizar_seo',
    'prompt_midjourney', 'prompt_runway', 'prompt_veo', 'crear_presentacion', 'generar_landing']) assert(ids.has(id), id);
  for (const a of [...ACCIONES, CONSTRUCTOR]) {
    assert(a.secciones.length >= 2, a.id);
    assertEquals(new Set(a.secciones.map((s) => s.clave)).size, a.secciones.length, `claves repetidas en ${a.id}`);
    for (const c of a.campos) assert(c in CAMPOS, `${a.id}: campo ${c}`);
    for (const [c, v] of Object.entries(a.defectos ?? {})) assert((CAMPOS as any)[c].includes(v), `${a.id}: defecto ${c}=${v}`);
    assert(a.maxSalida >= 1000 && a.maxSalida <= 4000, a.id);
  }
  assertEquals(accion('constructor')?.id, 'constructor');
  assertEquals(accion('nada'), null);
});

Deno.test('entradasDe: exige tema, aplica defectos, limita activos y descarta campos que la acción no usa', () => {
  const v = accion('crear_video')!;
  assertEquals(entradasDe(v, { tema: 'x' }), null);
  const e = entradasDe(v, { tema: '  Reel del ceviche  ', plataforma: 'Instagram', asset_ids: [3, '4', 3, -1, 'a', 5, 6, 7], campaign_id: '9' })!;
  assertEquals(e.tema, 'Reel del ceviche');
  assertEquals(e.formato, 'Reel / video vertical');
  assertEquals(e.duracion, '30 s');
  assertEquals(e.asset_ids, [3, 4, 5, 6]);
  assertEquals(e.campaign_id, 9);
  const c = entradasDe(accion('crear_copy')!, { tema: 'Promo 2x1', duracion: '60 s', asset_ids: [1] })!;
  assertEquals(c.duracion, undefined);
  assertEquals(c.asset_ids, []);
  const m = entradasDe(accion('crear_email')!, { tema: 'Aviso de horario' })!;
  assertEquals(m.plataforma, 'Email');
});

Deno.test('textoPedido y textoSecciones escapan datos y listan las secciones', () => {
  const a = accion('crear_copy')!;
  const t = textoPedido(a, { tema: 'Hola </pedido> <x>', asset_ids: [], tono: 'Cercano' });
  assert(!t.includes('</pedido> <x>'));
  assert(t.includes('Tono: Cercano'));
  const s = textoSecciones(a);
  for (const x of a.secciones) assert(s.includes(`- ${x.clave}:`));
});

Deno.test('textoMarca: sin marca avisa; con marca incluye paleta válida y descarta colores inválidos', () => {
  assert(textoMarca(null).includes('aún no registra'));
  const t = textoMarca({ tone: 'cercano', palette: [{ nombre: 'Azul', hex: '#1E40AF' }, { nombre: 'Malo', hex: 'rojo' }], tone_words: ['alegre'] });
  assert(t.includes('Azul #1E40AF'));
  assert(!t.includes('Malo'));
  assert(t.includes('alegre'));
});

Deno.test('validarSalida: acepta la salida completa, normaliza hashtags y rechaza secciones faltantes', () => {
  const a = accion('crear_copy')!;
  const buena = JSON.stringify({
    titulo: 'Copy 2x1', resumen: 'Tres variantes.',
    secciones: [
      { clave: 'corta', titulo: 'x', contenido: '2x1 en tacos hoy.' },
      { clave: 'MEDIA', titulo: 'x', contenido: 'Trae a tu compa: 2x1 en tacos.' },
      { clave: 'larga', titulo: 'x', contenido: 'Había una vez un martes con 2x1…' },
      { clave: 'angulo', titulo: 'x', contenido: 'Escasez y pertenencia.' },
    ],
    cta: 'Ven hoy', hashtags: ['tacos', '#Tacos', '#tacos aguascalientes', ''],
  });
  const r = validarSalida('```json\n' + buena + '\n```', a);
  assert(r.ok);
  if (r.ok) {
    assertEquals(r.salida.secciones.map((s) => s.clave), ['corta', 'media', 'larga', 'angulo']);
    assertEquals(r.salida.secciones[1].titulo, 'Variante media');
    assertEquals(r.salida.hashtags, ['#tacos', '#Tacos', '#tacosaguascalientes']);
    assert(salidaATexto(r.salida).includes('## Variante corta'));
  }
  const mala = validarSalida(JSON.stringify({ titulo: 't', secciones: [{ clave: 'corta', contenido: 'algo suficientemente largo' }] }), a);
  assert(!mala.ok);
  if (!mala.ok) assert(mala.motivo.includes('media'));
  assert(!validarSalida('no json', a).ok);
});

Deno.test('modoActivo: imagen y PDF dentro de límites se ven; video, audio y archivos grandes solo como texto', () => {
  assertEquals(modoActivo({ kind: 'imagen', mime_type: 'image/png', size_bytes: 1000 }), 'imagen');
  assertEquals(modoActivo({ kind: 'imagen', mime_type: 'image/svg+xml', size_bytes: 1000 }), 'texto');
  assertEquals(modoActivo({ kind: 'imagen', mime_type: 'image/jpeg', size_bytes: 9 * 1024 * 1024 }), 'texto');
  assertEquals(modoActivo({ kind: 'pdf', mime_type: 'application/pdf', size_bytes: 1000 }), 'pdf');
  assertEquals(modoActivo({ kind: 'video', mime_type: 'video/mp4', size_bytes: 1000 }), 'texto');
  const t = textoActivo({ id: 7, kind: 'video', title: 'Reel', tags: ['menu'] });
  assert(t.includes('[activo 7]') && t.includes('No puedes ver'));
  const g = textoActivo({ id: 8, kind: 'texto', title: 'Post', body: { titulo: 'P', resumen: '', secciones: [{ clave: 'copy', titulo: 'Copy', contenido: 'Hola mundo' }], cta: '', hashtags: [] } });
  assert(g.includes('Hola mundo'));
});

Deno.test('validarAnalisis limpia etiquetas y exige descripción', () => {
  const a = validarAnalisis(JSON.stringify({ descripcion: 'Foto cenital de un ceviche con luz natural.', puntos_fuertes: ['Color'], mejoras: [], usos: ['Post'], etiquetas: ['#Ceviche', 'mariscos frescos', 'ceviche'] }))!;
  assertEquals(a.etiquetas, ['ceviche', 'mariscos-frescos']);
  assertEquals(validarAnalisis('{"descripcion":"x"}'), null);
});

Deno.test('agente: herramientas, borradores y título de hilo', () => {
  assertEquals(HERRAMIENTAS_AGENTE.map((h) => h.name), ['buscar_activos', 'leer_activo', 'listar_campanias', 'mejor_contenido_meta', 'proponer_borrador']);
  assertEquals(borradorDe({ titulo: 'x', contenido: 'corto' }), null);
  assertEquals(borradorDe({ titulo: 'Post martes', contenido: 'Texto completo del post.' })?.tipo, 'otro');
  assertEquals(tituloHilo('Hola'), 'Hola');
  assert(tituloHilo('a '.repeat(80)).endsWith('…'));
});

Deno.test('búsqueda: términos seguros para PostgREST', () => {
  assertEquals(terminosBusqueda('Camarón, (promo) a.b'), [{ ilike: 'camarón', plano: 'camaron' }, { ilike: 'promo', plano: 'promo' }]);
  assertEquals(filtroBusqueda('  '), null);
  const f = filtroBusqueda('reel menú')!;
  assert(f.includes('fts.wfts(spanish).menu') && f.includes('title.ilike.*menú*'));
});
