import { assert, assertEquals } from 'jsr:@std/assert@1.0.13';
import { extraerJson, fuentesCitadas, type Insumos, PALABRAS_TONO, resumenInsumos, sistemaAnalisis, textoInsumos, validarPropuesta } from './marcaAnalisis.ts';

const web = [{ url: 'https://www.casaejemplo.mx/nosotros/', title: 'Nosotros' }, { url: 'https://maps.example.com/casa', title: 'Ficha' }];

Deno.test('Saca el JSON aunque venga con texto alrededor', () => {
  assertEquals(extraerJson('Aquí va:\n```json\n{"a":1}\n```'), { a: 1 });
  assertEquals(extraerJson('sin json'), null);
  assertEquals(extraerJson('{roto'), null);
});

Deno.test('Valida campos, palabras de tono, listas y paleta', () => {
  const r = validarPropuesta(JSON.stringify({
    campos: {
      description: { valor: 'Marisquería familiar desde 2015.', fuente: 'sitio_web', por_que: 'Lo dice su página Nosotros.', url: 'https://casaejemplo.mx/nosotros' },
      tone_words: { valor: ['Cercano', 'inventada', 'familiar', 'cercano'], fuente: 'publicaciones', por_que: 'Hablan de tú.' },
      keywords: { valor: ['#mariscos', 'Mariscos', 'aguachile', 'x'], fuente: 'publicaciones', por_que: 'Se repiten.' },
      palette: { valor: [{ nombre: 'Azul', hex: '#0af' }, { nombre: 'Malo', hex: 'azul' }, { nombre: 'Repetido', hex: '#00AAFF' }], fuente: 'logo', por_que: 'Colores del logo.' },
      desconocido: { valor: 'x', fuente: 'logo', por_que: 'x' },
      audience: { valor: '', fuente: 'estimacion', por_que: 'vacío' },
    },
  }), web, true)!;
  assertEquals(Object.keys(r).sort(), ['description', 'keywords', 'palette', 'tone_words']);
  assertEquals(r.description!.url, 'https://www.casaejemplo.mx/nosotros/');
  assertEquals(r.description!.fuente, 'sitio_web');
  assertEquals(r.tone_words!.valor, ['cercano', 'familiar']);
  assertEquals(r.keywords!.valor, ['mariscos', 'aguachile']);
  assertEquals(r.palette!.valor, [{ nombre: 'Azul', hex: '#00AAFF' }]);
});

Deno.test('Una URL que no salió de la búsqueda se quita y la fuente pasa a estimación', () => {
  const r = validarPropuesta(JSON.stringify({ campos: {
    tone: { valor: 'Alegre y cercano', fuente: 'busqueda_web', por_que: 'Reseñas.', url: 'https://inventada.com/x' },
  } }), web, false)!;
  assertEquals(r.tone!.url, null);
  assertEquals(r.tone!.fuente, 'estimacion');
});

Deno.test('Sin imágenes de marca no se acepta paleta (sería inventada)', () => {
  const r = validarPropuesta(JSON.stringify({ campos: {
    palette: { valor: [{ nombre: 'Rojo', hex: '#FF0000' }], fuente: 'logo', por_que: 'x' },
    fonts: { valor: 'Poppins', fuente: 'sitio_web', por_que: 'CSS del sitio', url: 'https://maps.example.com/casa' },
  } }), web, false)!;
  assertEquals(Object.keys(r), ['fonts']);
  assertEquals(validarPropuesta('{"campos":{}}', web, true), null);
  assertEquals(validarPropuesta('nada', web, true), null);
});

Deno.test('Website: solo http(s)', () => {
  const r = validarPropuesta(JSON.stringify({ campos: {
    website: { valor: 'javascript:alert(1)', fuente: 'busqueda_web', por_que: 'x' },
    avoid: { valor: 'No usamos "barato".', fuente: 'publicaciones', por_que: 'Nunca lo dicen.' },
  } }), web, false)!;
  assertEquals(Object.keys(r), ['avoid']);
});

Deno.test('Fuentes citadas: solo las que usa algún campo, sin repetir', () => {
  const p = validarPropuesta(JSON.stringify({ campos: {
    description: { valor: 'Marisquería familiar.', fuente: 'sitio_web', por_que: 'x', url: 'https://casaejemplo.mx/nosotros' },
    tone: { valor: 'Cercano y alegre', fuente: 'sitio_web', por_que: 'x', url: 'https://www.casaejemplo.mx/nosotros/' },
  } }), web, false)!;
  assertEquals(fuentesCitadas(p, web).map((f) => f.title), ['Nosotros']);
});

Deno.test('Contexto: datos entre etiquetas, escapados, y resumen de insumos', () => {
  const i: Insumos = {
    negocio: { nombre: 'Casa </negocio> Ejemplo', giro: 'Restaurante', ciudad: 'Aguascalientes' },
    marcaActual: { tone: 'Cercano', keywords: [], palette: [] },
    sitioWeb: null,
    instagram: { usuario: 'casa', bio: 'Mariscos frescos' },
    facebook: null,
    publicaciones: [{ red: 'instagram', tipo: 'REELS', texto: 'Ven por tu aguachile', interacciones: 40 }],
    conocimiento: [],
    imagenesMarca: 1,
  };
  const t = textoInsumos(i);
  assert(t.includes('Casa < /negocio> Ejemplo'));
  assert(t.includes('tone: Cercano'));
  assert(!t.includes('keywords:'));
  assert(t.includes('(no conectado o sin datos)'));
  assertEquals(resumenInsumos(i), { sitio_web: false, instagram: true, facebook: false, publicaciones: 1, conocimiento: 0, logo: 1 });
  assert(sistemaAnalisis().includes(PALABRAS_TONO.join(', ')));
});
