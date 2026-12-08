import { assert, assertEquals } from 'jsr:@std/assert@1.0.13';
import {
  aprendizaje, categoria, compatibilidad, coocurrencias, crecimiento, cupoDisponible, elegirParaMedir, evidenciaPropia, evidenciaRed,
  geografia, hashtagsDe, hashtagsVirales, medir, nivelTendencia, normalizarTag, popularidad, puntuar, recomendar, rendimientoIndustria,
  tendencia, validarPropuesta,
} from './hashtags.ts';

const sinEv = { propias_n: 0, propias_indice: null, red_empresas: 0, industria_empresas: 0, industria_indice: null, viral_n: 0 };

Deno.test('Normaliza hashtags y conserva la ñ', () => {
  assertEquals(normalizarTag('#CenasNavideñas'), 'cenasnavideñas');
  assertEquals(normalizarTag('  #Café '), 'cafe');
  assertEquals(normalizarTag('#2026'), null);
  assertEquals(normalizarTag('#a'), null);
  assertEquals(normalizarTag('#hola mundo'), 'holamundo');
  assertEquals(hashtagsDe('Ven a cenar 🎄 #Posadas #posadas #Ags\n#comidaMexicana'), ['posadas', 'ags', 'comidamexicana']);
});

Deno.test('Clasificación del PO: 95 / 80 / 65 / 50', () => {
  assertEquals(categoria(100), 'Excelente');
  assertEquals(categoria(95), 'Excelente');
  assertEquals(categoria(94), 'Muy alta');
  assertEquals(categoria(80), 'Muy alta');
  assertEquals(categoria(79), 'Alta');
  assertEquals(categoria(65), 'Alta');
  assertEquals(categoria(64), 'Media');
  assertEquals(categoria(50), 'Media');
  assertEquals(categoria(49), 'Baja');
});

Deno.test('Compatibilidad: semántica, historia en la industria, cuentas similares y engagement', () => {
  // Solo semántica: el peso se reparte.
  assertEquals(compatibilidad({ grupo: 'industria', afinidad: 'directa' }, sinEv, null).valor, 100);
  assertEquals(compatibilidad({ grupo: 'estacionales', afinidad: 'media' }, sinEv, null).valor, 45);
  // Con todos los componentes: 0.5·100 + 0.2·70 + 0.15·75 + 0.15·60 = 84.25
  const ev = { ...sinEv, industria_empresas: 3, industria_indice: 70, red_empresas: 2 };
  const c = compatibilidad({ grupo: 'industria', afinidad: 'directa' }, ev, 60);
  assertEquals([c.semantica, c.historica, c.similares, c.engagement, c.valor], [100, 70, 75, 60, 84]);
  // La historia de la industria solo cuenta con ≥ 3 empresas.
  assertEquals(compatibilidad({ grupo: 'industria', afinidad: 'alta' }, { ...sinEv, industria_empresas: 2, industria_indice: 90 }, null).historica, null);
});

Deno.test('Geografía: ciudad, abreviatura local solo en el grupo geográfico, México', () => {
  assertEquals(geografia('aguascalientes', 'Aguascalientes', 'Aguascalientes', false, 'industria'), 100);
  assertEquals(geografia('visitaguascalientes', 'Aguascalientes', 'Aguascalientes', false, 'geograficos'), 100);
  assertEquals(geografia('ags', 'Aguascalientes', 'Aguascalientes', true, 'geograficos'), 80);
  assertEquals(geografia('ags', 'Aguascalientes', 'Aguascalientes', true, 'industria'), 0);
  assertEquals(geografia('ags', null, null, true, 'geograficos'), 0);
  assertEquals(geografia('comidamexicana', 'León', 'Guanajuato', false, 'industria'), 30);
  assertEquals(geografia('foodie', 'León', 'Guanajuato', false, 'industria'), 0);
});

Deno.test('Medición: mediana, recientes, nuevas en 24 h y co-ocurrencias', () => {
  const ahora = Date.parse('2026-12-08T12:00:00Z');
  const top = [10, 20, 30, 40, 1000].map((n, i) => ({
    like_count: n, comments_count: 0, timestamp: new Date(ahora - (i + 1) * 2 * 86_400_000).toISOString(),
    media_type: i % 2 ? 'VIDEO' : 'IMAGE', caption: i < 3 ? '#restaurante #brunch #ags' : '#restaurante #brunch',
  }));
  const rec = [1, 5, 30].map((h) => ({ timestamp: new Date(ahora - h * 3600_000).toISOString() }));
  const m = medir(top, rec, ahora, 'restaurante');
  assertEquals(m.top_n, 5);
  assertEquals(m.mediana_interacciones, 30);
  assertEquals(m.recientes_7d, 3);
  assertEquals(m.nuevas_24h, 2);
  assertEquals(m.reels_pct, 40);
  assertEquals(m.coocurrentes!.map((c) => c.tag), ['brunch', 'ags']);       // sin el propio; por interacciones
  assertEquals(m.coocurrentes![0], { tag: 'brunch', n: 5, interacciones: 1100 });
  assertEquals(coocurrencias([{ caption: '#solo' }], 'x'), []);              // menos de 2 apariciones
});

Deno.test('Crecimiento semana a semana y tendencia con empuje', () => {
  assertEquals(crecimiento(118, 100), 18);
  assertEquals(crecimiento(50, 100), -50);
  assertEquals(crecimiento(100, null), null);
  assertEquals(crecimiento(100, 5), null);                                   // base demasiado chica
  const m = { top_n: 30, mediana_interacciones: 20_000, p75_interacciones: null, recientes_7d: 30, nuevas_24h: 50, reels_pct: null };
  assertEquals(tendencia(m), 100);
  assertEquals(tendencia(m, 50), 100);
  assertEquals(tendencia(m, -50), 70);
  assertEquals(tendencia({ ...m, recientes_7d: 15, nuevas_24h: 25 }), 50);
  assertEquals(nivelTendencia(85), 'Muy alta');
  assertEquals(nivelTendencia(39), 'Baja');
  assertEquals(nivelTendencia(null), null);
});

Deno.test('Popularidad: escala acotada; sin datos suficientes, null', () => {
  const m = { top_n: 30, mediana_interacciones: 20_000, p75_interacciones: null, recientes_7d: 30, nuevas_24h: 50, reels_pct: null };
  assertEquals(popularidad(m), 100);
  assertEquals(popularidad({ ...m, mediana_interacciones: 0 }), 0);
  assert(popularidad({ ...m, mediana_interacciones: 1000 })! > popularidad({ ...m, mediana_interacciones: 100 })!);
  assertEquals(popularidad({ ...m, top_n: 2 }), null);
  assertEquals(tendencia({ ...m, top_n: 0 }), null);
});

Deno.test('Aprendizaje propio: ±10 como máximo y solo con 3 publicaciones', () => {
  assertEquals(aprendizaje({ propias_n: 2, propias_indice: 90 }), 0);
  assertEquals(aprendizaje({ propias_n: 3, propias_indice: 74 }), 8);
  assertEquals(aprendizaje({ propias_n: 5, propias_indice: 100 }), 10);
  assertEquals(aprendizaje({ propias_n: 5, propias_indice: 5 }), -10);
});

Deno.test('Score 40/30/20/10; sin medir se reparte entre compatibilidad y geografía', () => {
  assertEquals(puntuar(100, 100, 100, 100, 0).score, 100);
  assertEquals(puntuar(80, 60, 50, 0, 0).score, 60);
  const sin = puntuar(80, null, 50, 100, 0);
  assertEquals(sin.medido, false);
  assertEquals(sin.score, 84);
  assertEquals(puntuar(100, 100, 100, 100, 10).score, 100);
  assertEquals(puntuar(50, 50, 50, 50, -10).categoria, 'Baja');
});

Deno.test('Evidencia propia, de la red (≥ 2) y aprendizaje por industria (≥ 3 empresas)', () => {
  const propia = evidenciaPropia([
    { caption: '#posadas #ags', indice: 80 }, { caption: '#posadas', indice: 60 }, { caption: '#posadas', indice: null },
  ]);
  assertEquals(propia.get('posadas'), { n: 2, indice: 70 });
  const red = evidenciaRed([
    { company_id: 1, caption: '#brunch #foodie' }, { company_id: 1, caption: '#brunch' }, { company_id: 2, caption: '#foodie' },
  ]);
  assertEquals(red.get('foodie'), 2);
  assertEquals(red.has('brunch'), false);
  const ind = rendimientoIndustria([
    { company_id: 1, caption: '#foodie #brunch', indice: 80 }, { company_id: 2, caption: '#foodie', indice: 60 },
    { company_id: 3, caption: '#foodie', indice: 70 }, { company_id: 3, caption: '#brunch', indice: null }, { company_id: 2, caption: '#brunch', indice: 50 },
  ]);
  assertEquals(ind.get('foodie'), { empresas: 3, publicaciones: 3, indice: 70 });
  assertEquals(ind.has('brunch'), false);                                    // solo 2 empresas con índice
});

Deno.test('Contenido viral: hashtags de tendencias y co-ocurrencias, sin los ya conocidos', () => {
  const v = hashtagsVirales(
    [{ caption: '#posadas #ponche', score: 90 }, { caption: '#posadas', score: 70 }, { caption: '#ponche #restaurante', score: 40 }],
    [{ tag: 'brunch', n: 4, interacciones: 1000 }, { tag: 'posadas', n: 2, interacciones: 500 }],
    new Set(['restaurante']),
  );
  assertEquals(v.map((x) => x.tag), ['posadas', 'ponche', 'brunch']);
  assertEquals(v[0], { tag: 'posadas', n: 4, peso: 210 });
});

Deno.test('Cuota de Meta: no pasa de 30 por semana y reutiliza lo ya consultado', () => {
  assertEquals(cupoDisponible(new Set()), 10);
  assertEquals(cupoDisponible(new Set(Array.from({ length: 20 }, (_, i) => `t${i}`))), 7);
  assertEquals(cupoDisponible(new Set(Array.from({ length: 29 }, (_, i) => `t${i}`))), 0);
  const cands = [{ tag: 'a', relevancia: 90 }, { tag: 'b', relevancia: 80 }, { tag: 'c', relevancia: 70 }, { tag: 'd', relevancia: 60 }];
  const usados = new Set(Array.from({ length: 26 }, (_, i) => `t${i}`).concat(['c']));
  assertEquals(elegirParaMedir(cands, new Set(['a']), usados), ['c']);
  assertEquals(elegirParaMedir(cands, new Set(), new Set()), ['a', 'b', 'c', 'd']);
});

Deno.test('Propuesta de la IA: grupos válidos, normaliza, quita duplicados, bloqueados y cifras', () => {
  const texto = JSON.stringify({ hashtags: [
    { tag: '#Restaurante', grupo: 'industria', afinidad: 'directa', local: false, motivo: 'El nicho exacto.' },
    { tag: 'restaurante', grupo: 'complementarios', afinidad: 'alta', local: false, motivo: 'Repetido' },
    { tag: '#posadas', grupo: 'estacionales', afinidad: 'alta', local: false, motivo: 'Tiene 45M vistas' },
    { tag: 'marcaX', grupo: 'complementarios', afinidad: 'alta', local: false, motivo: 'bloqueado' },
    { tag: '#ags', grupo: 'geograficos', afinidad: 'rara', local: true, motivo: 'Abreviatura de la ciudad.' },
    { tag: '#nuevo', grupo: 'emergentes', afinidad: 'alta', local: false, motivo: 'La IA no decide emergentes' },
    { tag: '###', grupo: 'industria', afinidad: 'directa', local: false, motivo: '' },
  ] });
  const r = validarPropuesta(texto, new Set(['marcax']));
  assertEquals(r.map((x) => x.tag), ['restaurante', 'posadas', 'ags']);
  assertEquals(r[1].motivo, '');
  assertEquals(r[2].afinidad, 'media');
  assertEquals(validarPropuesta('no es json'), []);
});

Deno.test('Recomendación: medida, sin medir y emergente por crecimiento', () => {
  const p = { tag: 'aguascalientes', grupo: 'geograficos' as const, afinidad: 'alta' as const, local: true, motivo: 'Tu ciudad.' };
  const m = { top_n: 30, mediana_interacciones: 300, p75_interacciones: 900, recientes_7d: 12, nuevas_24h: 20, reels_pct: 40 };
  const r = recomendar(p, sinEv, m, 'Aguascalientes', 'Aguascalientes');
  assertEquals([r.medido, r.geo, r.grupo, r.crecimiento], [true, 100, 'geograficos', null]);
  assertEquals(r.evidencia.mediana_interacciones, 300);
  assert(r.nivel_tendencia != null);
  const s = recomendar(p, sinEv, null, 'Aguascalientes', 'Aguascalientes', 40);
  assertEquals([s.medido, s.popularidad, s.grupo, s.crecimiento], [false, null, 'geograficos', null]);
  const e = recomendar(p, sinEv, m, 'Aguascalientes', 'Aguascalientes', 40);
  assertEquals([e.grupo, e.crecimiento], ['emergentes', 40]);
});
