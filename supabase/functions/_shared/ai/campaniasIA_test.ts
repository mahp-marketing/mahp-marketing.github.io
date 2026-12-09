import { assert, assertEquals } from 'jsr:@std/assert@1.0.13';
import { MAX_CARACTERES_PROMPT, SECCIONES, sugerenciaDeEntrada, validarPrompt, validarSugerencias } from './campaniasIA.ts';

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

Deno.test('Sugerencia elegida desde el navegador: se recorta y se valida', () => {
  assertEquals(sugerenciaDeEntrada({ nombre: 'N'.repeat(100), objetivo: 'Objetivo suficiente', por_que: 'p' })!.nombre.length, 60);
  assertEquals(sugerenciaDeEntrada({ nombre: 'ab', objetivo: 'Objetivo suficiente' }), null);
  assertEquals(sugerenciaDeEntrada(null), null);
});
