import { assert, assertEquals } from 'jsr:@std/assert@1.0.13';
import { brandScore, type Cerebro, evidenciasDe, growthScore, interacciones, mediana, memoriaDe, metricasCompetencia, type Post, SECCIONES, seguidoresHace28, textoCerebro } from './cerebro.ts';
import { extraerJson, fuentesDe, limitarEvidencia, sistemaPlan, validarAuditoria, validarPlan, validarPosicionamiento, validarRespuesta } from './asesor.ts';

const AHORA = Date.parse('2026-12-13T18:00:00Z');
const dias = (n: number) => new Date(AHORA - n * 86_400_000).toISOString();
const post = (d: number, tipo: string, likes: number, caption = ''): Post => ({ channel: 'instagram', media_type: tipo, caption, published_at: dias(d), metrics: { likes, comments: 0 } });

Deno.test('mediana', () => {
  assertEquals(mediana([]), 0);
  assertEquals(mediana([3, 1, 2]), 2);
  assertEquals(mediana([1, 2, 3, 4]), 2.5);
});

Deno.test('Memoria: formatos, hashtags, semanas y evidencia', () => {
  const posts = [
    ...Array.from({ length: 6 }, (_, i) => post(i * 3 + 1, 'REELS', 100 + i, '#brunch #cafe')),
    ...Array.from({ length: 4 }, (_, i) => post(i * 5 + 2, 'IMAGE', 20, '#cafe')),
    post(120, 'REELS', 9999),   // fuera de los 90 días
  ];
  const m = memoriaDe(posts, AHORA);
  assertEquals(m.total, 10);
  assertEquals(m.formatos[0].nombre, 'Reel / video');
  assertEquals(m.formatos[0].evidencia, 'media');
  assertEquals(m.hashtags.map((h) => h.nombre).sort(), ['brunch', 'cafe']);
  assert(m.hashtags.find((h) => h.nombre === 'brunch')!.mejora_pct > 0);
  assertEquals(m.semanas.length, 8);
  assertEquals(m.evidencia, 'media');
  assertEquals(m.destacadas[0].interacciones, 105);
});

Deno.test('Growth Score: sin datos no inventa; con datos promedia lo que hay', () => {
  const vacio = growthScore({ hayRedes: false, memoria: null, posts: [], seguidores: [], shareEngagement: null, cuentasComparadas: 0, seguidoresPropios: null, medianaSeguidoresCompetencia: null }, AHORA);
  assertEquals(vacio.score, null);
  assert(vacio.componentes.every((c) => c.valor === null));

  const posts = [...Array.from({ length: 5 }, (_, i) => post(i * 4 + 1, 'REELS', 200)), ...Array.from({ length: 5 }, (_, i) => post(30 + i * 4, 'IMAGE', 100))];
  const g = growthScore({
    hayRedes: true, memoria: memoriaDe(posts, AHORA), posts,
    seguidores: [{ date: '2026-11-10', value: 1000 }, { date: '2026-12-12', value: 1050 }],
    shareEngagement: 0.5, cuentasComparadas: 2, seguidoresPropios: 1050, medianaSeguidoresCompetencia: 2100,
  }, AHORA);
  const v = Object.fromEntries(g.componentes.map((c) => [c.clave, c.valor]));
  assertEquals(v.crecimiento, 100);                   // +5 % → 40 + 60
  assertEquals(v.engagement, 100);                    // el doble que antes
  assertEquals(v.posicionamiento, 50);                // parte igual
  assertEquals(v.autoridad, 25);                      // la mitad de la mediana
  assert(v.innovacion! > 0);
  assert(g.score !== null && g.score > 0 && g.score <= 100);
});

Deno.test('Brand Score: manual, identidad y componentes sin datos', () => {
  const b = brandScore({
    marca: { description: 'x', audience: 'y', tone: 'z', palette: [{ hex: '#000' }, { hex: '#fff' }], fonts: 'Poppins' },
    memoria: null, hayRedes: false, conversaciones: { total: 10, atendidas: 8 }, tieneLogo: true, benchmarkMediana: null,
  });
  const v = Object.fromEntries(b.componentes.map((c) => [c.clave, c.valor]));
  assertEquals(v.manual, 42);                         // 5 de 12
  assertEquals(v.identidad, 100);
  assertEquals(v.atencion, 80);
  assertEquals(v.consistencia, null);
  assertEquals(v.engagement_giro, null);
  assertEquals(b.score, Math.round((42 + 80 + 100) / 3));
});

Deno.test('Competencia: share de engagement y atención solo con cuentas válidas', () => {
  const p = (d: number, l: number) => ({ like_count: l, comments_count: 0, timestamp: dias(d), media_product_type: 'REELS' });
  const m = metricasCompetencia([
    { usuario: 'yo', tipo: 'propia', seguidores: 1000, posts: [p(1, 100), p(2, 100)] },
    { usuario: 'otro', tipo: 'directo', seguidores: 3000, posts: [p(1, 200), p(40, 999)] },
    { usuario: 'privada', tipo: 'directo', seguidores: null, posts: [], error: 'No es cuenta de empresa' },
  ], AHORA);
  assertEquals(m[0].share_engagement, 0.5);
  assertEquals(m[1].posts_30, 1);
  assertEquals(m[0].share_atencion, 0.25);
  assertEquals(m[2].share_engagement, 0);
  assertEquals(m[0].tasa_engagement, 10);
});

const CEREBRO: Cerebro = {
  negocio: { nombre: 'Café </negocio>', giro: 'Cafetería', ciudad: 'León' }, marca: '<marca>\n(sin datos)\n</marca>',
  memoria: null, growth: null, auditoria: null, competencia: null, hashtags: [], emergentes: [{ tag: 'brunch', velocidad: 40, confianza: 'Alta' }],
  feed: [], oportunidades: [], ideas: [], fechas: [{ titulo: 'Navidad', inicio: '2026-12-25' }], campanias: [], calendario: [], investigacion: null, giro_benchmark: null,
};

Deno.test('Cerebro: secciones, evidencias y texto escapado', () => {
  const ev = evidenciasDe(CEREBRO);
  assertEquals(ev.emergentes, 'alta');
  assertEquals(ev.memoria, 'baja');
  assertEquals(ev.fechas, 'alta');
  assert(SECCIONES.includes('competencia'));
  const t = textoCerebro(CEREBRO, '2026-12-13');
  assert(t.includes('Café < /negocio>'));
  assert(t.includes('<emergentes evidencia="alta">'));
});

Deno.test('Plan: valida, ordena, limita evidencia y fechas', () => {
  const texto = JSON.stringify({
    resumen: 'Semana navideña', enfoque: ['Navidad'],
    tareas: [
      { titulo: 'Post de hábitos', detalle: 'x', tipo: 'contenido', canal: 'instagram', fecha: '2026-12-15', prioridad: 'baja', impacto: 'bajo', evidencia: 'alta', por_que: 'x', basado_en: ['memoria'] },
      { titulo: 'Reel brunch navideño', detalle: 'x', tipo: 'reel', canal: 'instagram', fecha: '2027-03-01', prioridad: 'alta', impacto: 'alto', evidencia: 'alta', por_que: 'x', basado_en: ['emergentes', 'fechas', 'inventada'] },
      { titulo: 'Reel brunch navideño', detalle: 'dup', prioridad: 'alta' },
      { titulo: 'Historia con encuesta', tipo: 'raro', prioridad: 'media', evidencia: 'media', basado_en: [] },
    ],
  });
  const p = validarPlan(texto, 'semanal', '2026-12-14', '2026-12-20', CEREBRO)!;
  assertEquals(p.tareas.map((t) => t.titulo), ['Reel brunch navideño', 'Historia con encuesta', 'Post de hábitos']);
  assertEquals(p.tareas[0].evidencia, 'alta');                 // emergentes y fechas tienen evidencia alta
  assertEquals(p.tareas[0].fecha, '2026-12-14');               // fuera del periodo → inicio
  assertEquals(p.tareas[0].basado_en, ['emergentes', 'fechas']);
  assertEquals(p.tareas[2].evidencia, 'baja');                 // la memoria tiene evidencia baja
  assertEquals(p.tareas[1].tipo, 'otro');
  assertEquals(limitarEvidencia('alta', [], CEREBRO), 'baja');
  assertEquals(validarPlan('{"tareas":[]}', 'semanal', '2026-12-14', '2026-12-20', CEREBRO), null);
  assert(sistemaPlan('mensual', '2026-12-14', '2027-01-12').includes('6 a 12 tareas'));
});

Deno.test('Respuesta, auditoría y posicionamiento', () => {
  assertEquals(validarRespuesta('{"respuesta":"corta","basado_en":[]}'), null);
  const r = validarRespuesta(JSON.stringify({ respuesta: 'Publica 3 Reels esta semana sobre brunch.', basado_en: ['memoria', 'x'] }))!;
  assertEquals(r.basado_en, ['memoria']);

  const web = [{ url: 'https://cafe.mx/', title: 'Café' }];
  const a = validarAuditoria(JSON.stringify({
    resumen: 'Buen café', foda: { fortalezas: ['Grano propio'], debilidades: ['Poca frecuencia'] },
    plan_mejora: [{ accion: 'Publicar 3 veces por semana', plazo: '30 días', impacto: 'alto' }], fuentes: ['https://www.cafe.mx', 'https://inventada.com'],
  }), web)!;
  assertEquals(a.fuentes.map((f) => f.url), ['https://cafe.mx/']);
  assertEquals(a.informe.plan_mejora[0].plazo, '30 días');
  assertEquals(validarAuditoria('{"resumen":"x"}', web), null);

  const pos = validarPosicionamiento(JSON.stringify({
    resumen: 'Competido', mapa: { eje_x: { nombre: 'Precio' }, eje_y: { nombre: 'Especialización' }, puntos: [{ usuario: '@Yo', x: 120, y: 40 }, { usuario: 'otro', x: 10, y: 90 }, { usuario: 'fantasma', x: 1, y: 1 }] },
    por_competidor: [{ usuario: 'otro', fortaleza: 'a' }, { usuario: 'fantasma' }],
  }), ['yo', 'otro'], web)!;
  assertEquals(pos.informe.mapa!.puntos, [{ usuario: 'yo', x: 100, y: 40 }, { usuario: 'otro', x: 10, y: 90 }]);
  assertEquals(pos.informe.por_competidor.length, 1);
  assertEquals(extraerJson('x'), null);
  assertEquals(fuentesDe(['https://cafe.mx'], web).length, 1);
});

Deno.test('interacciones: total_interactions, reacciones de Facebook por tipo y respuestas', () => {
  assertEquals(interacciones({ total_interactions: 12, likes: 3 }), 12);
  assertEquals(interacciones({ post_clicks: 9, post_reactions_by_type_total: { like: 2, love: 1 } }), 3);
  assertEquals(interacciones({ likes: 1, comments: 2, replies: 1 }), 4);
  assertEquals(interacciones(null), 0);
});

Deno.test('memoria ignora historias', () => {
  const m = memoriaDe([
    { channel: 'instagram', media_type: 'STORY', caption: null, published_at: '2026-12-10T18:00:00Z', metrics: { total_interactions: 1 } },
    { channel: 'instagram', media_type: 'REELS', caption: null, published_at: '2026-12-10T18:00:00Z', metrics: { total_interactions: 50 } },
  ], Date.parse('2026-12-13T00:00:00Z'));
  assertEquals(m.total, 1);
});

Deno.test('seguidoresHace28: page_follows de Facebook e Instagram reconstruido', () => {
  const f = (channel: string, metric: string, date: string, value: number) => ({ channel, metric, date, value });
  const r = seguidoresHace28([
    f('facebook', 'followers_count', '2026-12-12', 24),
    f('facebook', 'page_follows', '2026-11-13', 4), f('facebook', 'page_follows', '2026-12-11', 24),
    f('instagram', 'followers_count', '2026-11-27', 4500), f('instagram', 'followers_count', '2026-12-12', 4821),
    f('instagram', 'follower_count', '2026-11-01', 10), f('instagram', 'follower_count', '2026-11-20', 100), f('instagram', 'follower_count', '2026-12-10', 21),
  ]);
  assertEquals(r.estimado, true);
  assertEquals(r.serie[0].value, 4 + (4821 - 121));
  assertEquals(r.serie[1].value, 24 + 4821);
  assertEquals(seguidoresHace28([]).serie.length, 0);
});
