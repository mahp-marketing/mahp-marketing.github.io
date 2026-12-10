// Pruebas del motor de Contenido Predictivo (v52). Sin red.
import { assert, assertEquals } from 'jsr:@std/assert@1.0.13';
import {
  aceleracion, alertas, calcularEfectos, type Calificado, combinar, confianza, type Componente, diasEntre, emergentes, esQuincena,
  type EventoModelo, extraerJson, formatoDe, marcarSuperaMediana, nivelScore, parecido, type PiezaModelo, probabilidad, razones,
  seleccionarTop, type SubScore, subscoreAceleracion, subscoreEfectos, subscoreGeografico, subscoreTemporalidad, subscoreTendencias,
  validarCandidatos, validarDetalle, validarEventos, validarFeatures,
} from './predictivo.ts';

const sub = (v: number | null, nEff = 0): SubScore => ({ valor: v, nEff });
const todos = (v: number | null, nEffEmpresa = 20): Record<Componente, SubScore> => ({
  industria: sub(v), empresa: sub(v, nEffEmpresa), tendencias: sub(v), temporalidad: sub(v), geografico: sub(v), aceleracion: sub(v),
});

Deno.test('Formato desde media_type de Meta', () => {
  assertEquals(formatoDe('REELS'), 'reel');
  assertEquals(formatoDe('CAROUSEL_ALBUM'), 'carrusel');
  assertEquals(formatoDe('STORY'), 'historia');
  assertEquals(formatoDe('added_video'), 'video');
  assertEquals(formatoDe(null), 'imagen');
});

Deno.test('Efectos encogidos: con pocas piezas casi no se mueven', () => {
  const una: PiezaModelo[] = [{ red: 'instagram', formato: 'reel', tema: 'humor', indice: 90 }];
  const e1 = calcularEfectos(una).get('tema:humor')!;
  assertEquals(e1.n, 1);
  assert(Math.abs(e1.efecto - 40 / 6) < 1e-9);    // (90−50)·1/(1+5)
  const muchas = Array.from({ length: 20 }, () => ({ red: 'instagram', formato: 'reel', tema: 'humor', indice: 90 }));
  assert(calcularEfectos(muchas).get('tema:humor')!.efecto > 30);
});

Deno.test('Sub-score por efectos y sin datos', () => {
  const ef = calcularEfectos(Array.from({ length: 10 }, () => ({ red: 'instagram', formato: 'reel', tema: 'producto', indice: 70 })));
  const s = subscoreEfectos({ formato: 'reel', tema: 'producto' }, ef);
  assert(s.valor! > 50 && s.valor! <= 99);
  assertEquals(s.nEff, 10);
  assertEquals(subscoreEfectos({ formato: 'carrusel', tema: 'humor' }, ef).valor, null);
});

Deno.test('Combinar: pesos del PO, componente sin datos se reparte', () => {
  assertEquals(combinar(todos(80)).score, 80);
  const s = todos(80);
  s.geografico = sub(null);
  const c = combinar(s);
  assertEquals(c.score, 80);
  assertEquals(c.faltantes, ['geografico']);
  assert(Math.abs((c.pesosUsados.industria ?? 0) - 0.30 / 0.90) < 1e-9);
});

Deno.test('Combinar: sin historial propio las señales externas suben máximo +8', () => {
  const s: Record<Componente, SubScore> = {
    industria: sub(50), empresa: sub(50, 0), tendencias: sub(99), temporalidad: sub(99), geografico: sub(99), aceleracion: sub(99),
  };
  assertEquals(combinar(s).score, 58);
  s.empresa = sub(50, 10);
  assert(combinar(s).score > 58);
});

Deno.test('Escala del PO y confianza', () => {
  assertEquals(nivelScore(80).clave, 'muy_alto');
  assertEquals(nivelScore(79).clave, 'alto');
  assertEquals(nivelScore(40).clave, 'medio');
  assertEquals(nivelScore(39).clave, 'bajo');
  assertEquals(confianza(25, 0), 'muy_alta');
  assertEquals(confianza(12, 2), 'alta');
  assertEquals(confianza(5, 4), 'media');
  assertEquals(confianza(2, 0), 'experimental');
  assertEquals(confianza(30, 0, true), 'experimental');
});

Deno.test('Tendencias: mismo tema, sin coincidencia y sin datos', () => {
  const t = (tema: string, score: number, formato = 'reel') => ({ id: 1, tema, formato, score, published_at: null, per_day: null, acel: null });
  assertEquals(subscoreTendencias({ tema: 'humor', formato: 'reel' }, []).valor, null);
  assertEquals(subscoreTendencias({ tema: 'humor', formato: 'reel' }, [t('producto', 90)]).valor, 35);
  assertEquals(subscoreTendencias({ tema: 'humor', formato: 'reel' }, [t('humor', 80), t('humor', 70, 'imagen')]).valor, 80);
});

const ev = (p: Partial<EventoModelo>): EventoModelo => ({ id: 1, title: 'Posadas', kind: 'temporada', scope: 'nacional', starts_on: '2026-12-16', ends_on: '2026-12-24', status: 'confirmado', ...p });

Deno.test('Temporalidad: cercanía de evento y quincena', () => {
  const vacio = new Map();
  assertEquals(subscoreTemporalidad({ tema: 'humor' }, '2026-12-08', vacio).valor, 50);
  assertEquals(subscoreTemporalidad({ tema: 'humor', evento: ev({}) }, '2026-12-08', vacio).valor, 75);   // 8 días → +25
  assertEquals(subscoreTemporalidad({ tema: 'humor', evento: ev({}) }, '2026-12-20', vacio).valor, 80);   // durante → +30
  assert(esQuincena('2026-12-15') && esQuincena('2026-12-30') && esQuincena('2027-02-28') && !esQuincena('2026-12-08'));
  assertEquals(subscoreTemporalidad({ tema: 'promocion' }, '2026-12-15', vacio).valor, 58);
});

Deno.test('Geográfico: apagado sin ciudad, alto con evento local', () => {
  assertEquals(subscoreGeografico({}, '2026-12-08', false, false).valor, null);
  assertEquals(subscoreGeografico({}, '2026-12-08', true, true).valor, 45);
  assertEquals(subscoreGeografico({ evento: ev({ scope: 'ciudad', starts_on: '2026-12-10', ends_on: '2026-12-12' }) }, '2026-12-08', true, true).valor, 85);
});

Deno.test('Aceleración', () => {
  assertEquals(aceleracion(150, 100), 0.5);
  assertEquals(aceleracion(150, 0), null);
  assertEquals(subscoreAceleracion({ tema: 'humor' }, new Map()).valor, null);
  assertEquals(subscoreAceleracion({ tema: 'humor' }, new Map([['humor', 0.5]])).valor, 75);
  assertEquals(subscoreAceleracion({ tema: 'otro' }, new Map([['humor', 0.5]])).valor, 45);
});

Deno.test('Probabilidad contra la mediana (Beta-Binomial)', () => {
  assertEquals(marcarSuperaMediana([1, 2]), [null, null]);
  assertEquals(marcarSuperaMediana([1, 2, 3, null]), [false, false, true, null]);
  const piezas: PiezaModelo[] = [
    ...Array.from({ length: 10 }, () => ({ red: 'instagram', formato: 'reel', tema: 'humor', indice: 70, supera: { comentarios: true } })),
    ...Array.from({ length: 10 }, () => ({ red: 'instagram', formato: 'imagen', tema: 'producto', indice: 30, supera: { comentarios: false } })),
  ];
  const pHumor = probabilidad({ formato: 'reel', tema: 'humor' }, piezas, 'comentarios')!;
  const pProd = probabilidad({ formato: 'imagen', tema: 'producto' }, piezas, 'comentarios')!;
  assert(pHumor > 70 && pHumor <= 95, String(pHumor));
  assert(pProd < 30 && pProd >= 5, String(pProd));
  assertEquals(probabilidad({ formato: 'reel' }, piezas.slice(0, 3), 'comentarios'), null);
  assertEquals(probabilidad({ formato: 'reel' }, piezas, 'mensajes'), null);
});

const cal = (titulo: string, score: number, formato = 'reel', tema = 'producto', nEffEmpresa = 10): Calificado => ({
  titulo, formato, red: 'instagram', tema, gancho: 'dato', cta: 'comentar', dificultad: 'baja', apoyo_evento: '', apoyo_tendencia: '', resumen: '', score, nEffEmpresa,
});

Deno.test('Top 20 con diversidad y exploración', () => {
  const cands = [
    ...Array.from({ length: 15 }, (_, i) => cal(`reel ${i}`, 90 - i, 'reel', ['producto', 'humor', 'evento'][i % 3])),
    ...Array.from({ length: 12 }, (_, i) => cal(`carrusel ${i}`, 70 - i, 'carrusel', ['comunidad', 'equipo', 'educativo'][i % 3])),
    ...Array.from({ length: 6 }, (_, i) => cal(`imagen ${i}`, 58 - i, 'imagen', ['temporada', 'testimonio'][i % 2])),
    cal('historia nueva', 40, 'historia', 'experiencia', 0),
  ];
  const top = seleccionarTop(cands, 20, 8, 5, 2);
  assertEquals(top.length, 20);
  assert(top.filter((t) => t.formato === 'reel').length <= 8);
  assert(top.some((t) => t.titulo === 'historia nueva' && t.exploracion));
  for (let i = 1; i < top.length; i++) assert(top[i - 1].score >= top[i].score);
});

Deno.test('Parecido de títulos', () => {
  assert(parecido('Reel de la cena navideña para grupos', 'Cena navideña para grupos en reel') >= 0.6);
  assert(parecido('Tour por la cocina', 'Promoción de martes') < 0.2);
});

Deno.test('Emergentes: crecimiento contra el promedio semanal', () => {
  const hoy = '2026-12-05';
  const items = [
    ...Array.from({ length: 6 }, () => ({ clave: 'temporada', published_at: '2026-12-03T10:00:00Z' })),
    ...Array.from({ length: 4 }, () => ({ clave: 'temporada', published_at: '2026-11-15T10:00:00Z' })),
    ...Array.from({ length: 2 }, () => ({ clave: 'producto', published_at: '2026-12-02T10:00:00Z' })),
    ...Array.from({ length: 12 }, () => ({ clave: 'producto', published_at: '2026-11-20T10:00:00Z' })),
  ];
  const e = emergentes(items, hoy);
  assertEquals(e[0].clave, 'temporada');
  assertEquals(e[0].crecimientoPct, 500);       // 6 vs 1 por semana
  assert(!e.some((x) => x.clave === 'producto'));  // 2 vs 3 por semana: no crece
});

Deno.test('Alertas de los próximos 21 días', () => {
  const a = alertas([ev({}), ev({ id: 2, title: 'Año Nuevo', starts_on: '2027-01-01', ends_on: '2027-01-01' }), ev({ id: 3, title: 'Pasado', starts_on: '2026-11-01', ends_on: '2026-11-02' })], '2026-12-05');
  assertEquals(a.map((x) => x.titulo), ['Posadas']);
  assertEquals(a[0].dias, 11);
  assertEquals(diasEntre('2026-12-05', '2026-12-16'), 11);
});

Deno.test('Razones con cifras del modelo y componentes faltantes', () => {
  const r = razones({ formato: 'reel', tema: 'temporada' }, {
    empresa: { n: 9, media: 71.4 }, red: { n: 30, media: 66, ambito: 'restaurantes' }, tendencias: null,
    evento: { titulo: 'Posadas', dias: 11, local: false, porConfirmar: false }, acelPct: 40, faltantes: ['geografico'],
  });
  assert(r[0].includes('71') && r[0].includes('9'));
  assert(r.some((x) => x.includes('«Posadas» empieza en 11 días')));
  assert(r.some((x) => x.includes('Local')));
});

Deno.test('Validar features: solo ids pedidos y taxonomía cerrada', () => {
  const r = validarFeatures(JSON.stringify({ piezas: [
    { id: 1, tema: 'humor', gancho: 'pregunta', cta: 'comentar', tiene_promo: false, tiene_precio: false, personas: true },
    { id: 2, tema: 'inventado', gancho: 'pregunta', cta: 'comentar', tiene_promo: false, tiene_precio: false, personas: true },
    { id: 9, tema: 'humor', gancho: 'pregunta', cta: 'comentar', tiene_promo: false, tiene_precio: false, personas: true },
  ] }), [1, 2]);
  assertEquals([...r.keys()], [1]);
});

Deno.test('Validar candidatos: cifras sin fuente, duplicados y evento exacto', () => {
  const base = { formato: 'reel', red: 'instagram', tema: 'temporada', gancho: 'dato', cta: 'reservar', dificultad: 'baja', apoyo_tendencia: '', resumen: 'Se muestra la mesa' };
  const r = validarCandidatos(JSON.stringify({ ideas: [
    { ...base, titulo: 'Reserva tu posada con nosotros', apoyo_evento: 'Posadas navideñas' },
    { ...base, titulo: 'Reserva tu posada con nosotros hoy', apoyo_evento: '' },
    { ...base, titulo: 'Cena para 40 personas a $350', apoyo_evento: '' },
    { ...base, titulo: 'Evento inventado especial', apoyo_evento: 'Feria Inventada' },
    { ...base, titulo: 'Formato raro', formato: 'tiktok', apoyo_evento: '' },
  ] }), 'Giro: restaurante', ['Posadas navideñas']);
  assertEquals(r.map((x) => x.titulo), ['Reserva tu posada con nosotros', 'Evento inventado especial']);
  assertEquals(r[0].apoyo_evento, 'Posadas navideñas');
  assertEquals(r[1].apoyo_evento, '');
});

Deno.test('Validar detalle: completo y sin cifras inventadas', () => {
  const d = { idea: 'Reel de posada', gancho: '¿Ya tienes lugar?', guion: ['Escena 1'], texto_pantalla: ['Reserva'], copy: 'Te esperamos', cta: 'Escríbenos', hashtags: ['posadas', '#ags'], objetivo: 'mensajes' };
  const ok = validarDetalle(JSON.stringify(d), 'datos');
  assert(ok.ok && ok.valor.hashtags[0] === '#posadas');
  const malo = validarDetalle(JSON.stringify({ ...d, copy: 'Paquete a $499' }), 'datos');
  assert(!malo.ok);
  assert(validarDetalle(JSON.stringify({ ...d, copy: 'Paquete a $499' }), 'precio 499').ok);
});

Deno.test('Eventos: solo con fuente devuelta por la búsqueda y en rango', () => {
  const texto = `Busqué y encontré: {"eventos":[
    {"titulo":"Feria Nacional de San Marcos","tipo":"cultural","inicio":"2027-01-10","fin":"2027-01-12","fuente_url":"https://ejemplo.mx/feria/","confirmado":true,"nota":""},
    {"titulo":"Evento sin fuente real","tipo":"cultural","inicio":"2026-12-20","fin":"2026-12-20","fuente_url":"https://otro.mx","confirmado":true},
    {"titulo":"Muy lejano","tipo":"cultural","inicio":"2027-06-01","fin":"2027-06-02","fuente_url":"https://ejemplo.mx/feria","confirmado":true}
  ]}`;
  const r = validarEventos(texto, [{ url: 'https://ejemplo.mx/feria' }], '2026-12-05');
  assertEquals(r.map((e) => e.title), ['Feria Nacional de San Marcos']);
  assertEquals(r[0].status, 'confirmado');
  assertEquals((extraerJson('texto {"a":{"b":1}} fin') as { a: { b: number } }).a.b, 1);
  assertEquals(extraerJson('sin json'), null);
});

// ── Fechas por tema (v63) ───────────────────────────────────────────
import { normalizarTema, sistemaTema, validarFechasTema } from './predictivo.ts';
Deno.test('Fechas por tema: tema limpio, fuente de la búsqueda, rango de 60 días y relevancia', () => {
  assertEquals(normalizarTema('  deportes   extremos '), 'deportes extremos');
  assertEquals(normalizarTema('x'), null);
  assertEquals(normalizarTema('<b>moda</b>'), null);
  assertEquals(normalizarTema('a'.repeat(61)), null);
  assert(sistemaTema('restaurantes', 'Aguascalientes', '2026-12-09').includes('<tema>'));
  const hoy = '2026-12-09';
  const f = (o: Record<string, unknown>) => ({ titulo: 'Final del Mundial de Clubes', tipo: 'deportivo', inicio: '2026-12-20', fin: '2026-12-20',
    fuente_url: 'https://fifa.com/final', confirmado: true, por_que: 'Promo para verlo en el local', relevancia: 'alta', alcance: 'mundial', ...o });
  const texto = 'Encontré esto:\n' + JSON.stringify({ fechas: [
    f({}),
    f({ titulo: 'Día de la pizza', inicio: '2026-12-15', fin: '2026-12-15', relevancia: 'media', fuente_url: 'https://x.com/pizza/' }),
    f({ titulo: 'Inventado', fuente_url: 'https://no-salio.com' }),            // fuente fuera de la búsqueda
    f({ titulo: 'Muy lejos', inicio: '2027-03-01', fin: '2027-03-01' }),         // > 60 días
    f({ titulo: 'Poco útil', relevancia: 'baja' }),                              // relevancia baja
    f({ titulo: 'Ya pasó', inicio: '2026-12-01', fin: '2026-12-02' }),
    f({}),                                                                       // duplicada
  ] });
  const r = validarFechasTema(texto, [{ url: 'https://fifa.com/final' }, { url: 'https://x.com/pizza' }], hoy);
  assertEquals(r.map((x) => x.title), ['Final del Mundial de Clubes', 'Día de la pizza']);
  assertEquals(r[1].relevancia, 'media');
  assertEquals(r[0].status, 'confirmado');
  assertEquals(validarFechasTema('sin json', [], hoy), []);
});

// ── Relevancia por giro (v64) ───────────────────────────────────────
import { claveGiro, sistemaRelevancia, validarRelevancia } from './predictivo.ts';
Deno.test('Relevancia por giro: clave del giro y validación de calificaciones', () => {
  assertEquals(claveGiro('restaurante', null), 'restaurante');
  assertEquals(claveGiro('otro', '  Taller  Mecánico '), 'otro:taller mecánico');
  assertEquals(claveGiro('otro', ''), null);
  assertEquals(claveGiro(null, 'x'), null);
  assert(sistemaRelevancia('restaurantes').includes('"baja"'));
  const r = validarRelevancia(JSON.stringify({ fechas: [
    { id: 1, relevancia: 'alta', por_que: 'Cenas  navideñas' },
    { id: 2, relevancia: 'baja', por_que: '' },
    { id: 3, relevancia: 'nula', por_que: 'x' },       // valor inválido
    { id: 9, relevancia: 'alta', por_que: 'x' },       // no se pidió
    { id: 1, relevancia: 'baja', por_que: 'dup' },     // repetida
  ] }), [1, 2, 3]);
  assertEquals([...r.keys()], [1, 2]);
  assertEquals(r.get(1), { relevancia: 'alta', por_que: 'Cenas navideñas' });
  assertEquals(r.get(2)?.por_que, null);
  assertEquals(validarRelevancia('basura', [1]).size, 0);
});

// ── Hora de inicio (v66) ────────────────────────────────────────────
import { convertirHora, horaLocal, validarHoras, zonaDeEstado } from './predictivo.ts';
Deno.test('Hora: conversión entre zonas, zona por estado y validación', () => {
  assertEquals(convertirHora('2026-12-20', '20:00', 'Europe/Madrid', 'America/Mexico_City'), { fecha: '2026-12-20', hora: '13:00' });
  assertEquals(convertirHora('2026-12-20', '20:00', 'America/Mexico_City', 'America/Tijuana'), { fecha: '2026-12-20', hora: '18:00' });
  assertEquals(convertirHora('2026-12-20', '01:00', 'Europe/Madrid', 'America/Mexico_City'), { fecha: '2026-12-19', hora: '18:00' });
  assertEquals(convertirHora('2026-12-20', '25:00', 'Europe/Madrid', 'America/Mexico_City'), null);
  assertEquals(convertirHora('2026-12-20', '20:00', 'Marte/Base', 'America/Mexico_City'), null);
  assertEquals(zonaDeEstado('Baja California'), 'America/Tijuana');
  assertEquals(zonaDeEstado('Aguascalientes'), 'America/Mexico_City');
  // Sin zona: solo se acepta si el evento es de México.
  assertEquals(horaLocal('2026-12-10', '20:00', null, 'nacional'), { fecha: '2026-12-10', hora: '20:00' });
  assertEquals(horaLocal('2026-12-10', '20:00', null, 'mundial'), null);
  assertEquals(horaLocal('2026-12-10', null, 'Europe/Madrid', 'mundial'), null);
  const h = validarHoras('{"horas":[{"id":1,"hora":"20:00","zona":"America/Mexico_City"},{"id":2,"hora":null,"zona":null},{"id":9,"hora":"10:00","zona":"Europe/Madrid"}]}',
    [{ id: 1, starts_on: '2026-12-10', alcance: 'nacional' }, { id: 2, starts_on: '2026-12-13', alcance: 'mundial' }]);
  assertEquals([...h.keys()], [1]);
  assertEquals(h.get(1)?.hora, '20:00');
});
Deno.test('Fechas por tema: trae la hora en la zona de la empresa', () => {
  const texto = JSON.stringify({ fechas: [{ titulo: 'Final de ida Cruz Azul vs Chivas', tipo: 'deportivo', inicio: '2026-12-10', fin: '2026-12-10',
    fuente_url: 'https://ligamx.net/f', confirmado: true, por_que: 'x', relevancia: 'alta', alcance: 'nacional', hora: '20:00', zona: 'America/Mexico_City' }] });
  const [f] = validarFechasTema(texto, [{ url: 'https://ligamx.net/f' }], '2026-12-09', 'America/Tijuana');
  assertEquals(f.starts_time, '18:00');
  assertEquals(f.source_time_zone, 'America/Mexico_City');
});
