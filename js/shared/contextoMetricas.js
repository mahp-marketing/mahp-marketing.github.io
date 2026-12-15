// Contexto de las métricas de una publicación (rediseño 2026-12-15): la
// compara con el promedio del propio negocio en su misma red y formato, y
// propone qué probar después. Sin DOM ni red (tests/unit/rediseno.test.mjs).
//
// "Observado" = cifras de Meta contra el promedio. "Sugerencia" = regla fija
// de MAHP según la métrica que más destaca: una idea para probar, no una
// causa comprobada ni un texto escrito por la IA.
import { grupoDe, NOMBRES_METRICA, valor } from './indiceContenido.js';

// Las compuestas van al final: si empatan con una concreta, gana la concreta.
const METRICAS = ['reach', 'views', 'saved', 'shares', 'comments', 'likes', 'replies', 'interacciones', 'tasa'];
export const MIN_PIEZAS = 5;

const edadHoras = (p, ahora) => (ahora - Date.parse(p.published_at ?? '')) / 3_600_000;
const maduro = (p, ahora) => edadHoras(p, ahora) >= (grupoDe(p) === 'historia' ? 24 : 48);
const claveDe = p => `${p.channel}|${grupoDe(p)}`;

/** Sumas por red y formato (últimos 90 días, piezas ya maduras). */
export function crearContexto(piezas, ahora = Date.now()) {
  const grupos = new Map(), dentro = new Set();
  for (const p of piezas) {
    if (!p.published_at || edadHoras(p, ahora) > 90 * 24 || !maduro(p, ahora)) continue;
    dentro.add(p.media_id);
    if (!grupos.has(claveDe(p))) grupos.set(claveDe(p), {});
    const g = grupos.get(claveDe(p));
    for (const m of METRICAS) {
      const v = valor(p, m);
      if (v == null) continue;
      (g[m] ??= { suma: 0, n: 0 }).suma += v;
      g[m].n++;
    }
  }
  return { grupos, dentro, ahora };
}

/** Promedio del negocio para esa métrica, sin contar la propia pieza. */
export function promedioDe(ctx, p, metrica) {
  const t = ctx.grupos.get(claveDe(p))?.[metrica];
  if (!t) return null;
  const v = ctx.dentro.has(p.media_id) ? valor(p, metrica) : null;
  const n = t.n - (v == null ? 0 : 1);
  return n >= MIN_PIEZAS ? { promedio: (t.suma - (v ?? 0)) / n, n } : null;
}

/** La métrica que más se aparta del promedio (primero lo bueno). null = sin con qué comparar. */
export function resultadoDestacado(ctx, p) {
  if (!maduro(p, ctx.ahora)) return null;
  const xs = [];
  for (const m of METRICAS) {
    const v = valor(p, m), pr = promedioDe(ctx, p, m);
    // Con promedios menores a 1 (p. ej. 0.2 comentarios) el múltiplo engaña.
    if (v == null || !pr || pr.promedio < 1) continue;
    xs.push({ metrica: m, nombre: NOMBRES_METRICA[m], valor: v, promedio: pr.promedio, n: pr.n, veces: v / pr.promedio });
  }
  if (!xs.length) return null;
  const mejor = xs.reduce((a, b) => (b.veces > a.veces ? b : a));
  const r = mejor.veces >= 1.15 ? mejor : xs.reduce((a, b) => (b.veces < a.veces ? b : a));
  return { ...r, nivel: r.veces >= 1.15 ? 'alto' : r.veces <= 0.85 ? 'bajo' : 'normal' };
}

const PROBAR = {
  alto: {
    reach: 'Repite el tema con otra portada o primer segundo y compara si vuelve a llegar a más personas.',
    views: 'Haz una segunda parte con el mismo arranque y compara las reproducciones.',
    interacciones: 'Repite la idea con un ángulo distinto y cierra con una pregunta.',
    tasa: 'Conserva el mensaje y publícalo en otro formato para llegar a más personas.',
    saved: 'Prepara otra pieza útil para guardar: lista, guía o consejos del mismo tema.',
    shares: 'Haz otra pieza que den ganas de mandar a alguien, con el mismo tono.',
    comments: 'Convierte la pregunta más repetida de los comentarios en tu próxima publicación.',
    likes: 'Conserva el estilo visual y agrega una llamada a la acción clara.',
    replies: 'Usa otra historia con pregunta o encuesta sobre el mismo tema.',
  },
  bajo: {
    reach: 'Prueba otro día u horario y una portada más clara.',
    views: 'Prueba un arranque más directo: muestra el resultado en los primeros segundos.',
    interacciones: 'Prueba cerrar con una pregunta concreta o una opción para elegir.',
    tasa: 'Prueba un mensaje más específico y una sola llamada a la acción.',
    saved: 'Prueba incluir información que valga la pena guardar: precios, pasos o fechas.',
    shares: 'Prueba un tema que la gente quiera mandar a alguien más.',
    comments: 'Prueba una pregunta fácil de contestar en el texto.',
    likes: 'Prueba una imagen principal con más luz y un solo protagonista.',
    replies: 'Prueba un sticker de pregunta o encuesta.',
  },
};
export function queProbar(r) {
  if (!r) return null;
  return PROBAR[r.nivel]?.[r.metrica] ?? 'Está en tu promedio: cambia una sola cosa (formato, horario o arranque) y compara.';
}

const num = (n, dec = 1) => Number(n).toLocaleString('es-MX', { maximumFractionDigits: dec });

/** Frase corta de lo observado, p. ej. "2.4× tu promedio en Guardados (12 vs 5)". */
export function fraseObservada(r) {
  const u = r.metrica === 'tasa' ? '%' : '';
  const cifras = `${num(r.valor)}${u} contra ${num(r.promedio)}${u}`;
  return r.nivel === 'normal' ? `Cerca de tu promedio en ${r.nombre} (${cifras})` : `${num(r.veces)}× tu promedio en ${r.nombre} (${cifras})`;
}
