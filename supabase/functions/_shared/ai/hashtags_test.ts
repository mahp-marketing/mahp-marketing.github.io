import { assert, assertEquals } from 'jsr:@std/assert@1.0.13';
import {
  aprendizaje, categoria, cupoDisponible, elegirParaMedir, evidenciaPropia, evidenciaRed, geografia, hashtagsDe, medir,
  normalizarTag, popularidad, puntuar, recomendar, relevancia, tendencia, validarPropuesta,
} from './hashtags.ts';

const sinEv = { propias_n: 0, propias_indice: null, red_empresas: 0 };

Deno.test('Normaliza hashtags y conserva la ñ', () => {
  assertEquals(normalizarTag('#CenasNavideñas'), 'cenasnavideñas');
  assertEquals(normalizarTag('  #Café '), 'cafe');
  assertEquals(normalizarTag('#2026'), null);
  assertEquals(normalizarTag('#a'), null);
  assertEquals(normalizarTag('#hola mundo'), 'holamundo');
  assertEquals(hashtagsDe('Ven a cenar 🎄 #Posadas #posadas #Ags\n#comidaMexicana'), ['posadas', 'ags', 'comidamexicana']);
});

Deno.test('Clasificación con los cortes del PO', () => {
  assertEquals(categoria(95), 'Oportunidad excelente');
  assertEquals(categoria(90), 'Oportunidad excelente');
  assertEquals(categoria(89), 'Muy alta');
  assertEquals(categoria(60), 'Alta');
  assertEquals(categoria(40), 'Media');
  assertEquals(categoria(39), 'Baja');
});

Deno.test('Relevancia: capa, afinidad y evidencia real', () => {
  assertEquals(relevancia({ capa: 1, afinidad: 'directa' }, sinEv), 95);
  assertEquals(relevancia({ capa: 2, afinidad: 'media' }, sinEv), 50);
  assertEquals(relevancia({ capa: 1, afinidad: 'directa' }, { propias_n: 2, propias_indice: 70, red_empresas: 4 }), 100);
  assertEquals(relevancia({ capa: 3, afinidad: 'alta' }, { propias_n: 0, propias_indice: null, red_empresas: 2 }), 66);
});

Deno.test('Geografía: ciudad, abreviatura local solo en capa 3, México', () => {
  assertEquals(geografia('aguascalientes', 'Aguascalientes', 'Aguascalientes', false, 1), 100);
  assertEquals(geografia('visitaguascalientes', 'Aguascalientes', 'Aguascalientes', false, 3), 100);
  assertEquals(geografia('ags', 'Aguascalientes', 'Aguascalientes', true, 3), 80);
  assertEquals(geografia('ags', 'Aguascalientes', 'Aguascalientes', true, 1), 0);
  assertEquals(geografia('ags', null, null, true, 3), 0);
  assertEquals(geografia('comidamexicana', 'León', 'Guanajuato', false, 1), 30);
  assertEquals(geografia('foodie', 'León', 'Guanajuato', false, 1), 0);
});

Deno.test('Medición: mediana, recientes y nuevas en 24 h', () => {
  const ahora = Date.parse('2026-12-08T12:00:00Z');
  const top = [10, 20, 30, 40, 1000].map((n, i) => ({ like_count: n, comments_count: 0, timestamp: new Date(ahora - (i + 1) * 2 * 86_400_000).toISOString(), media_type: i % 2 ? 'VIDEO' : 'IMAGE' }));
  const rec = [1, 5, 30].map((h) => ({ timestamp: new Date(ahora - h * 3600_000).toISOString() }));
  const m = medir(top, rec, ahora);
  assertEquals(m.top_n, 5);
  assertEquals(m.mediana_interacciones, 30);
  assertEquals(m.recientes_7d, 3);
  assertEquals(m.nuevas_24h, 2);
  assertEquals(m.reels_pct, 40);
});

Deno.test('Popularidad y tendencia: escala acotada; sin datos suficientes, null', () => {
  const m = { top_n: 30, mediana_interacciones: 20_000, p75_interacciones: null, recientes_7d: 30, nuevas_24h: 50, reels_pct: null };
  assertEquals(popularidad(m), 100);
  assertEquals(tendencia(m), 100);
  assertEquals(popularidad({ ...m, mediana_interacciones: 0 }), 0);
  assert(popularidad({ ...m, mediana_interacciones: 1000 })! > popularidad({ ...m, mediana_interacciones: 100 })!);
  assertEquals(tendencia({ ...m, recientes_7d: 15, nuevas_24h: 25 }), 50);
  assertEquals(popularidad({ ...m, top_n: 2 }), null);
  assertEquals(tendencia({ ...m, top_n: 0 }), null);
});

Deno.test('Aprendizaje: ±10 como máximo y solo con 3 publicaciones', () => {
  assertEquals(aprendizaje({ propias_n: 2, propias_indice: 90, red_empresas: 0 }), 0);
  assertEquals(aprendizaje({ propias_n: 3, propias_indice: 74, red_empresas: 0 }), 8);
  assertEquals(aprendizaje({ propias_n: 5, propias_indice: 100, red_empresas: 0 }), 10);
  assertEquals(aprendizaje({ propias_n: 5, propias_indice: 5, red_empresas: 0 }), -10);
});

Deno.test('Score 40/30/20/10; sin medir se reparte entre relevancia y geografía', () => {
  assertEquals(puntuar(100, 100, 100, 100, 0).score, 100);
  assertEquals(puntuar(80, 60, 50, 0, 0).score, 60);         // 32 + 18 + 10 + 0
  const sin = puntuar(80, null, 50, 100, 0);
  assertEquals(sin.medido, false);
  assertEquals(sin.score, 84);                                // (32 + 10) / 0.5
  assertEquals(puntuar(100, 100, 100, 100, 10).score, 100);   // tope
  assertEquals(puntuar(50, 50, 50, 50, -10).categoria, 'Media');
});

Deno.test('Evidencia propia (índice maduro) y de la red (≥ 2 empresas)', () => {
  const propia = evidenciaPropia([
    { caption: '#posadas #ags', indice: 80 }, { caption: '#posadas', indice: 60 }, { caption: '#posadas', indice: null },
  ]);
  assertEquals(propia.get('posadas'), { n: 2, indice: 70 });
  assertEquals(propia.get('ags'), { n: 1, indice: 80 });
  const red = evidenciaRed([
    { company_id: 1, caption: '#brunch #foodie' }, { company_id: 1, caption: '#brunch' }, { company_id: 2, caption: '#foodie' },
  ]);
  assertEquals(red.get('foodie'), 2);
  assertEquals(red.has('brunch'), false);
});

Deno.test('Cuota de Meta: no pasa de 30 por semana y reutiliza lo ya consultado', () => {
  assertEquals(cupoDisponible(new Set()), 10);
  assertEquals(cupoDisponible(new Set(Array.from({ length: 20 }, (_, i) => `t${i}`))), 7);
  assertEquals(cupoDisponible(new Set(Array.from({ length: 29 }, (_, i) => `t${i}`))), 0);
  const cands = [{ tag: 'a', relevancia: 90 }, { tag: 'b', relevancia: 80 }, { tag: 'c', relevancia: 70 }, { tag: 'd', relevancia: 60 }];
  const usados = new Set(Array.from({ length: 26 }, (_, i) => `t${i}`).concat(['c']));
  // Cupo nuevo = 30 − 3 − 27 = 0 → solo se mide "c" (ya consultado); "a" ya vigente.
  assertEquals(elegirParaMedir(cands, new Set(['a']), usados), ['c']);
  assertEquals(elegirParaMedir(cands, new Set(), new Set()), ['a', 'b', 'c', 'd']);
});

Deno.test('Propuesta de la IA: normaliza, quita duplicados, bloqueados y cifras', () => {
  const texto = JSON.stringify({ hashtags: [
    { tag: '#Restaurante', capa: 1, afinidad: 'directa', local: false, motivo: 'El nicho exacto.' },
    { tag: 'restaurante', capa: 2, afinidad: 'alta', local: false, motivo: 'Repetido' },
    { tag: '#posadas', capa: 3, afinidad: 'alta', local: false, motivo: 'Tiene 45M vistas' },
    { tag: 'marcaX', capa: 2, afinidad: 'alta', local: false, motivo: 'bloqueado' },
    { tag: '#ags', capa: 3, afinidad: 'rara', local: true, motivo: 'Abreviatura de la ciudad.' },
    { tag: '###', capa: 1, afinidad: 'directa', local: false, motivo: '' },
    { tag: 'otro', capa: 5, afinidad: 'directa', local: false, motivo: '' },
  ] });
  const r = validarPropuesta(texto, new Set(['marcax']));
  assertEquals(r.map((x) => x.tag), ['restaurante', 'posadas', 'ags']);
  assertEquals(r[1].motivo, '');
  assertEquals(r[2].afinidad, 'media');
  assertEquals(validarPropuesta('no es json'), []);
});

Deno.test('Recomendación completa: medida y sin medir', () => {
  const p = { tag: 'aguascalientes', capa: 3 as const, afinidad: 'alta' as const, local: true, motivo: 'Tu ciudad.' };
  const m = { top_n: 30, mediana_interacciones: 300, p75_interacciones: 900, recientes_7d: 12, nuevas_24h: 20, reels_pct: 40 };
  const r = recomendar(p, sinEv, m, 'Aguascalientes', 'Aguascalientes');
  assertEquals(r.medido, true);
  assertEquals(r.geo, 100);
  assertEquals(r.evidencia.mediana_interacciones, 300);
  const s = recomendar(p, sinEv, null, 'Aguascalientes', 'Aguascalientes');
  assertEquals(s.medido, false);
  assertEquals(s.popularidad, null);
});
