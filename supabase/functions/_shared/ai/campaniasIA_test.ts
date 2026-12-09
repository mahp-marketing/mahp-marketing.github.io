import { assert, assertEquals } from 'jsr:@std/assert@1.0.13';
import {
  contextoPrevio, MAX_CARACTERES_PROMPT, PASOS_INVESTIGACION, SECCIONES, seccionesInvestigacion, sistemaInvestigacion, sugerenciaDeEntrada,
  validarPrompt, validarResumen, validarSugerencias, verificarFuentes, idiomaDeEmpresa, lineasEnIngles, sinMarcas, sistemaTraduccion, validarTraduccion,
} from './campaniasIA.ts';

const sug = (nombre: string) => ({ nombre, objetivo: 'Llenar las mesas de los martes con familias.', por_que: 'Los martes son el día más flojo del restaurante.', temporada: '' });

Deno.test('Sugerencias: 3 a 5, completas y sin nombres repetidos', () => {
  const r = validarSugerencias(JSON.stringify({ sugerencias: [sug('"Martes en familia"'), sug('Martes en familia'), sug('Cenas navideñas'), sug('Brunch de domingo'), sug('x')] }))!;
  assertEquals(r.map((s) => s.nombre), ['Martes en familia', 'Cenas navideñas', 'Brunch de domingo']);
  assertEquals(validarSugerencias(JSON.stringify({ sugerencias: [sug('Una'), sug('Dos')] })), null);
  assertEquals(validarSugerencias('no es json'), null);
  const muchas = validarSugerencias(JSON.stringify({ sugerencias: ['Idea A1', 'Idea B2', 'Idea C3', 'Idea D4', 'Idea E5', 'Idea F6'].map(sug) }))!;
  assertEquals(muchas.length, 5);
});

const documento = (extra = '') => [
  '# CASA EJEMPLO', '## SISTEMA NAVIDAD', '### Sistema Inteligente de Marketing y Crecimiento en Redes Sociales', '',
  ...SECCIONES.map((s) => `# ${s}\n\nContenido de la sección.`), extra,
].join('\n');

Deno.test('Prompt: exige las 7 secciones en orden, quita cercas de código y respeta el largo', () => {
  const ok = validarPrompt('```markdown\n' + documento() + '\n```');
  assert(ok.ok);
  if (ok.ok) assert(ok.prompt.startsWith('# CASA EJEMPLO') && !ok.prompt.includes('```'));
  const sinSeis = validarPrompt(documento().replace('# 6. REGLAS INQUEBRANTABLES', '# REGLAS'));
  assert(!sinSeis.ok && sinSeis.motivo.includes('6. REGLAS'));
  const desordenado = validarPrompt(documento().replace('# 1. IDENTIDAD DEL SISTEMA\n\nContenido de la sección.', '') + '\n# 1. IDENTIDAD DEL SISTEMA');
  assert(!desordenado.ok);
  assert(!validarPrompt('Aquí está tu prompt:\n' + documento()).ok);
  assert(!validarPrompt(documento('x'.repeat(MAX_CARACTERES_PROMPT))).ok);
});

Deno.test('Sugerencias con el motor: la estrategia y su puntuación las pone el código, solo si el motor la recomendó', () => {
  const recs = [{ id: 'RS-19', nombre: 'Beneficio de segunda visita', puntuacion: 88, razones: ['es temporada baja'] }];
  const r = validarSugerencias(JSON.stringify({ sugerencias: [
    { ...sug('Vuelve en enero'), estrategia: 'rs-19' }, { ...sug('Martes en familia'), estrategia: 'RS-05' }, { ...sug('Brunch de domingo'), estrategia: '' },
  ] }), [], recs)!;
  assertEquals(r[0].estrategia_id, 'RS-19');
  assertEquals(r[0].estrategia_puntuacion, 88);
  assertEquals(r[1].estrategia_id, undefined);
  assertEquals(r[2].estrategia_id, undefined);
  assertEquals(sugerenciaDeEntrada({ ...sug('Vuelve en enero'), estrategia_id: 'rs-19' })!.estrategia_id, 'RS-19');
});

Deno.test('Sugerencia elegida desde el navegador: se recorta y se valida', () => {
  assertEquals(sugerenciaDeEntrada({ nombre: 'N'.repeat(100), objetivo: 'Objetivo suficiente', por_que: 'p' })!.nombre.length, 60);
  assertEquals(sugerenciaDeEntrada({ nombre: 'ab', objetivo: 'Objetivo suficiente' }), null);
  assertEquals(sugerenciaDeEntrada(null), null);
});

// ── Investigación (v61) ─────────────────────────────────────────────
const ctx = { giro: 'Veterinaria', ciudad: 'León, Guanajuato', anioSiguiente: 2027 };

Deno.test('Investigación: 8 secciones adaptadas al giro y la ciudad, más el resumen', () => {
  const s = seccionesInvestigacion(ctx);
  assertEquals(s.length, 8);
  assertEquals(PASOS_INVESTIGACION, 9);
  assertEquals(s[5].titulo, '6. Tendencias 2027');
  assert(s[6].pide.includes('León, Guanajuato') && s[0].pide.includes('Veterinaria'));
  assert(sistemaInvestigacion(ctx).includes('negocios de Veterinaria'));
  assert(s.every((x) => x.busquedas >= 1 && x.maxSalida >= 3000));
});

Deno.test('Fuentes: solo enlaces que devolvió la búsqueda; lo demás es estimación', () => {
  const encontradas = [{ url: 'https://www.ejemplo.com/estudio/', title: 'Estudio' }, { url: 'https://otro.mx/a?utm=1', title: 'Otro' }];
  const r = verificarFuentes('```markdown\n## 1. X\nEl 70 % compra por redes [Estudio](https://ejemplo.com/estudio) y [Inventado](https://falso.com/x). Ver https://falso.com/y y [Otro](https://otro.mx/a)\n```', encontradas);
  assert(r.markdown.startsWith('## 1. X'));
  assert(r.markdown.includes('[Estudio](https://www.ejemplo.com/estudio/)'));
  assert(r.markdown.includes('Inventado (estimación)'));
  assert(r.markdown.includes('(fuente no verificada)') && !r.markdown.includes('falso.com'));
  assertEquals(r.citadas.map((f) => f.title), ['Estudio', 'Otro']);
  assertEquals(r.quitadas, 2);
});

Deno.test('Resumen: hasta 10, rankings 1–10 y fuente solo si fue citada', () => {
  const citadas = [{ url: 'https://ejemplo.com/caso', title: 'Caso' }];
  const r = validarResumen(JSON.stringify({ campanas: [
    { nombre: 'Programa de lealtad', canal: 'WhatsApp', objetivo_comercial: 'Recurrencia', descripcion: 'd', efectividad_rank: 1, roi_rank: 2, fuente_url: 'https://www.ejemplo.com/caso/' },
    { nombre: 'Programa de lealtad', canal: 'x', objetivo_comercial: '', descripcion: '', efectividad_rank: 1, roi_rank: 1, fuente_url: null },
    { nombre: 'Reels de producto', canal: 'Instagram', objetivo_comercial: 'Seguidores', descripcion: 'd', efectividad_rank: 15, roi_rank: null, fuente_url: 'https://inventada.com' },
  ] }), citadas)!;
  assertEquals(r.length, 2);
  assertEquals(r[0].fuente_url, 'https://ejemplo.com/caso');
  assertEquals([r[1].efectividad_rank, r[1].fuente_url], [null, null]);
  assertEquals(validarResumen('{}', citadas), null);
});

Deno.test('Sugerencias con investigación: el ranking y la fuente los pone el código', () => {
  const inv = [{ nombre: 'Programa de lealtad', canal: 'WhatsApp', objetivo_comercial: 'Recurrencia', descripcion: '', efectividad_rank: 1, roi_rank: 2, fuente_url: 'https://ejemplo.com/caso' }];
  const r = validarSugerencias(JSON.stringify({ sugerencias: [
    { ...sug('Club de clientes'), basada_en: 'programa de lealtad', canal: 'WhatsApp' },
    { ...sug('Martes 2x1'), basada_en: 'No existe', canal: '' },
    { ...sug('Reels de antojo'), basada_en: '', canal: 'Instagram' },
  ] }), inv)!;
  assertEquals([r[0].basada_en, r[0].efectividad_rank, r[0].roi_rank, r[0].fuente_url], ['Programa de lealtad', 1, 2, 'https://ejemplo.com/caso']);
  assertEquals([r[1].basada_en, r[1].efectividad_rank, r[1].fuente_url], ['', null, null]);
  assertEquals(r[2].canal, 'Instagram');
});

Deno.test('Contexto previo: recorta cada sección y el total', () => {
  const s = [1, 2, 3].map((n) => ({ n, titulo: `${n}`, markdown: 'x'.repeat(5000), fuentes: [], quitadas: 0 }));
  const c = contextoPrevio(s, 100, 250);
  assertEquals(c.length, 250);
});

// ── Idioma (PO 2026-12-09) ──────────────────────────────────────────
Deno.test('Idioma: detecta frases en inglés (sin contar enlaces) y valida la traducción', () => {
  const md = '## 1. X\n- El marketing se orienta a retener. The biggest 2026 shifts are social and AI-driven discovery.\n- [The best guide for your restaurant and more](https://a.com/x) en español.';
  assertEquals(lineasEnIngles(md), 1);
  assertEquals(lineasEnIngles('## Sección\nTodo está en español, con datos y fuentes.'), 0);
  assertEquals(idiomaDeEmpresa(), 'español de México');
  assertEquals(idiomaDeEmpresa('ZZ'), 'español de México');
  assert(sistemaInvestigacion({ ...ctx, idioma: 'español de México' }).includes('nunca copies frases en inglés'));
  const bien = '## 1. X\n- El marketing se orienta a retener. Los mayores cambios de 2026 son sociales y de descubrimiento con IA.\n- [La mejor guía](https://a.com/x) en español.';
  assertEquals(validarTraduccion(md, '```markdown\n' + bien + '\n```'), bien);
  assertEquals(validarTraduccion(md, bien.replace('https://a.com/x', 'https://b.com/y')), null);   // cambió la URL
  assertEquals(validarTraduccion(md, '## 1. X'), null);                                             // se perdió texto
  // Términos sin traducción: se dejan en inglés con ++…++ (subrayado en la página); el prompt va sin marcas.
  assert(sistemaTraduccion('español de México').includes('++engagement++'));
  assert(sistemaInvestigacion(ctx).includes('++engagement++'));
  assertEquals(sinMarcas('Sube el ++engagement++ con ++reels++; 2 ++ 3'), 'Sube el engagement con reels; 2 ++ 3');
});
