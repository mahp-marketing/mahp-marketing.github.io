import { assert, assertEquals } from 'jsr:@std/assert@1.0.13';
import {
  aprendizaje, categoria, compatibilidad, coocurrencias, crecimiento, cupoDisponible, elegirParaMedir, evidenciaPropia, evidenciaRed,
  geografia, hashtagsDe, hashtagsVirales, medir, nivelTendencia, normalizarTag, popularidad, puntuar, recomendar, rendimientoIndustria,
  tendencia, validarPropuesta,
  categoriaOportunidad, compatibilidadLocal, competencia, crecimientoPublicaciones, detectarEmergente, engagementReciente, etiquetar, nivelCompetencia, oportunidad, velocidad, prediccionCrecimiento, puntosCrecimiento, subidasSeguidas,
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
  assertEquals(cupoDisponible(new Set()), 14);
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

// ── Hashtag Opportunities (v59) ─────────────────────────────────────
const medicion = (o: Partial<Parameters<typeof competencia>[0]> = {}) => ({
  top_n: 30, mediana_interacciones: 1000, p75_interacciones: 3000, recientes_7d: 10, nuevas_24h: 20, reels_pct: 50,
  p25_interacciones: 300, mediana_recientes: 20, recientes_n: 40, ...o,
});

Deno.test('Oportunidades: medición de recientes, engagement y competencia estimada', () => {
  const ahora = Date.parse('2026-12-08T12:00:00Z');
  const rec = [1, 2, 3, 4, 5, 6].map((h) => ({ timestamp: new Date(ahora - h * 3600_000).toISOString(), like_count: h * 10, comments_count: 0 }));
  const m = medir([], rec, ahora);
  assertEquals(m.mediana_recientes, 40);
  assertEquals(m.recientes_n, 6);
  assertEquals(medir([], rec.slice(0, 4), ahora).mediana_recientes, null);       // menos de 5: sin dato
  assertEquals(engagementReciente(medicion({ mediana_recientes: 500 })), 100);
  assertEquals(engagementReciente(medicion({ mediana_recientes: null })), null);
  assertEquals(competencia(medicion({ nuevas_24h: 50, p25_interacciones: 20000 }))!.nivel, 'Extrema');
  assertEquals(competencia(medicion({ nuevas_24h: 50, p25_interacciones: 20000 }))!.puntos, 100);
  assertEquals(competencia(medicion({ nuevas_24h: 50, p25_interacciones: 20000 }))!.inversa, 0);
  assertEquals(competencia(medicion({ nuevas_24h: 3, p25_interacciones: 15 }))!.nivel, 'Muy baja');
  assertEquals(competencia(medicion({ nuevas_24h: 10, p25_interacciones: 30 }))!.nivel, 'Baja');
  assertEquals(competencia(medicion({ nuevas_24h: 20, p25_interacciones: 300 }))!.nivel, 'Media');
  assertEquals(competencia(medicion({ top_n: 2 })), null);
});

Deno.test('Opportunity Score: 35/30/20/15, el nicho creciente gana al saturado', () => {
  assertEquals(puntosCrecimiento(0), 40);
  assertEquals(puntosCrecimiento(-50), 0);
  assertEquals(puntosCrecimiento(100), 100);
  assertEquals(puntosCrecimiento(null), null);
  assertEquals(oportunidad(100, 100, 100, 100, 0), 100);
  assertEquals(oportunidad(80, null, 60, 50, 0), 68);                              // sin crecimiento: se reparte el peso
  assertEquals(oportunidad(80, 70, 60, null, 0), null);                            // sin medición no hay score
  assertEquals(oportunidad(80, 40, 60, 50, 0), 60);                                // 28 + 12 + 12 + 7.5
  const saturado = oportunidad(100, puntosCrecimiento(60), 40, 10, 0)!;            // #restaurante
  const nicho = oportunidad(91, puntosCrecimiento(88), 60, 55, 0)!;                // #winebarmexico
  assert(nicho > saturado, `${nicho} > ${saturado}`);
  assertEquals(compatibilidadLocal(85, 100), 95);
  assertEquals(compatibilidadLocal(95, 80), 100);
  assertEquals(compatibilidadLocal(85, 30), 85);
  assertEquals([95, 80, 65, 50, 49].map(categoriaOportunidad), ['Excelente', 'Alta', 'Media', 'Vigilar', 'Saturado']);
  assertEquals([0, 19, 20, 35, 60, 80].map(nivelCompetencia), ['Muy baja', 'Muy baja', 'Baja', 'Media', 'Alta', 'Extrema']);
});

Deno.test('Velocidad de tendencia = crecimiento de publicaciones + de interacciones', () => {
  assertEquals(crecimientoPublicaciones(30, 20), 50);
  assertEquals(crecimientoPublicaciones(50, 50), null);                            // las dos en el tope de Meta
  assertEquals(crecimientoPublicaciones(50, 25), 100);
  assertEquals(crecimientoPublicaciones(10, 2), null);                             // base demasiado chica
  assertEquals(velocidad(20, 15), 35);
  assertEquals(velocidad(null, 15), 15);
  assertEquals(velocidad(-10, null), -10);
  assertEquals(velocidad(null, null), null);
});

Deno.test('Early Trend Detector: las cuatro condiciones y la confianza', () => {
  const base = { compat: 92, velocidad: 45, competencia: 30, engagement: 70, engagementPromedio: 55, componentes: 2, top_n: 30, semanas: 3 };
  assertEquals(detectarEmergente(base), { confianza: 'Alta' });
  assertEquals(detectarEmergente({ ...base, semanas: 2 }), { confianza: 'Media' });
  assertEquals(detectarEmergente({ ...base, componentes: 1, top_n: 5 }), { confianza: 'Baja' });
  assertEquals(detectarEmergente({ ...base, compat: 75 }), null);
  assertEquals(detectarEmergente({ ...base, velocidad: 30 }), null);
  assertEquals(detectarEmergente({ ...base, velocidad: null }), null);
  assertEquals(detectarEmergente({ ...base, competencia: 50 }), null);
  assertEquals(detectarEmergente({ ...base, engagement: 55 }), null);
  assertEquals(detectarEmergente({ ...base, engagementPromedio: null }), null);
});

Deno.test('Etiquetas inteligentes: resultados reales primero, luego saturación y crecimiento', () => {
  const base = { compat: 85, crec: 30, comp: 'Media' as const, subidas: 0, propias_n: 0, propias_indice: null, industria_empresas: 0, industria_indice: null };
  assertEquals(etiquetar(base), null);                                             // "emergente" lo pone el detector
  assertEquals(etiquetar({ ...base, propias_n: 3, propias_indice: 70, comp: 'Extrema' }), 'rendimiento');
  assertEquals(etiquetar({ ...base, industria_empresas: 3, industria_indice: 66 }), 'rendimiento');
  assertEquals(etiquetar({ ...base, comp: 'Extrema' }), 'saturado');
  assertEquals(etiquetar({ ...base, comp: 'Extrema', compat: 50 }), 'sobreutilizado');
  assertEquals(etiquetar({ ...base, comp: 'Extrema', crec: -10 }), 'sobreutilizado');
  assertEquals(etiquetar({ ...base, comp: 'Alta', crec: 60 }), 'acelerada');
  assertEquals(etiquetar({ ...base, crec: 10, subidas: 3 }), 'constante');
  assertEquals(etiquetar({ ...base, crec: 10 }), null);
  assertEquals(subidasSeguidas([10, 12, 11, 13, 15, 18]), 3);
  assertEquals(subidasSeguidas([10, 9]), 0);
});

Deno.test('Probabilidad de crecimiento a 30 días: solo con 4 semanas, tope 5–95 y confianza por historia', () => {
  assertEquals(prediccionCrecimiento([100, 120, 140]), null);
  const sube = prediccionCrecimiento([100, 115, 130, 150, 170])!;
  assert(sube.prob > 70, `${sube.prob}`);
  assertEquals(sube.confianza, 'Baja');
  assertEquals(sube.semanas, 5);
  const baja = prediccionCrecimiento([170, 150, 130, 115, 100])!;
  assert(baja.prob < 30, `${baja.prob}`);
  const plano = prediccionCrecimiento([100, 101, 99, 100, 100, 101])!;
  assert(plano.prob >= 40 && plano.prob <= 60, `${plano.prob}`);
  assertEquals(plano.confianza, 'Media');
  const fuerte = prediccionCrecimiento([10, 20, 40, 80, 160, 320, 640, 1280])!;
  assertEquals(fuerte.prob, 95);
  assertEquals(fuerte.confianza, 'Alta');
});

Deno.test('Motor predictivo: 7 y 30 días con 4 semanas, 90 días con 12; más horizonte, más convicción', () => {
  const sube = [100, 112, 125, 140, 158, 175];
  const p7 = prediccionCrecimiento(sube, 7)!, p30 = prediccionCrecimiento(sube, 30)!;
  assert(p30.prob > p7.prob && p7.prob > 50, `${p7.prob} ${p30.prob}`);
  assertEquals(prediccionCrecimiento(sube, 90), null);
  const larga = Array.from({ length: 16 }, (_, i) => 100 * 1.05 ** i);
  const p90 = prediccionCrecimiento(larga, 90)!;
  assertEquals(p90.confianza, 'Media');
  assertEquals(prediccionCrecimiento(larga.slice(0, 12), 90)!.confianza, 'Baja');
  assertEquals(prediccionCrecimiento(larga, 30)!.confianza, 'Alta');
});

Deno.test('Seguimiento: primero se vuelven a medir los que tienen historia (máx. 8)', () => {
  const cands = Array.from({ length: 20 }, (_, i) => ({ tag: `h${i}`, relevancia: 100 - i }));
  const seg = new Set(['h15', 'h16', 'h17', 'h18', 'h19', 'h14', 'h13', 'h12', 'h11']);
  const out = elegirParaMedir(cands, new Set(), new Set(), seg);
  assertEquals(out.length, 14);
  assertEquals(out.slice(0, 8), ['h11', 'h12', 'h13', 'h14', 'h15', 'h16', 'h17', 'h18']);
  assertEquals(out.slice(8), ['h0', 'h1', 'h2', 'h3', 'h4', 'h5']);
});

Deno.test('Recomendación medida trae oportunidad, competencia y etiqueta; sin medir, no', () => {
  const p = { tag: 'cocinadeautor', grupo: 'micronicho' as const, afinidad: 'directa' as const, local: false, motivo: '' };
  const r = recomendar(p, sinEv, medicion({ nuevas_24h: 8, p25_interacciones: 60, mediana_recientes: 40 }), 'Aguascalientes', 'Aguascalientes', 40, 1, 20);
  assert(r.oportunidad != null && r.oportunidad > 60, `${r.oportunidad}`);
  assertEquals(r.competencia, 'Baja');
  assertEquals(r.velocidad, 60);
  assertEquals(r.evidencia.crec_publicaciones, 20);
  assertEquals(r.etiqueta, 'acelerada');
  assertEquals(r.categoria_oportunidad != null, true);
  assertEquals(r.evidencia.afinidad, 'directa');
  const s = recomendar(p, sinEv, null, null, null);
  assertEquals([s.oportunidad, s.competencia, s.etiqueta, s.velocidad], [null, null, null, null]);
});
