// 🧠 Cerebro de la empresa (RFC-006 fases 2, 4, 5 y 7). Dominio puro:
// memoria "qué funciona" con datos reales, Growth Score, Brand Score y
// métricas de competencia. Las cifras las calcula este código; la IA solo
// explica (ADR-014). Un componente sin datos vale null y se muestra
// "sin datos": nunca se inventa (PO 2026-12-13, nivel de evidencia).
import { escaparDatos } from './context.ts';

export type Evidencia = 'alta' | 'media' | 'baja';
export const ORDEN_EVIDENCIA: Evidencia[] = ['baja', 'media', 'alta'];
export const evidenciaPorMuestra = (n: number, alta = 15, media = 6): Evidencia => (n >= alta ? 'alta' : n >= media ? 'media' : 'baja');
export const menorEvidencia = (a: Evidencia, b: Evidencia): Evidencia => (ORDEN_EVIDENCIA.indexOf(a) <= ORDEN_EVIDENCIA.indexOf(b) ? a : b);
const clamp = (v: number, a = 0, b = 100) => Math.max(a, Math.min(b, v));
const redondo = (v: number) => Math.round(v);

export function mediana(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// ── Publicaciones ───────────────────────────────────────────────────
export interface Post { channel: string; media_type: string | null; caption: string | null; published_at: string | null; metrics: Record<string, unknown> | null }

/** Interacciones de una publicación: total_interactions de Instagram si viene; si no, la suma de
 *  likes, comentarios, compartidos, guardados, respuestas y reacciones (Facebook las da por tipo). */
export function interacciones(m: Record<string, unknown> | null): number {
  const x = m ?? {};
  const total = Number(x.total_interactions);
  if (Number.isFinite(total) && x.total_interactions !== null && x.total_interactions !== undefined) return total;
  let s = ['likes', 'comments', 'shares', 'saved', 'reactions', 'replies'].reduce((a, k) => a + (Number(x[k]) || 0), 0);
  const porTipo = x.post_reactions_by_type_total;
  if (porTipo && typeof porTipo === 'object') for (const v of Object.values(porTipo as Record<string, unknown>)) s += Number(v) || 0;
  return s;
}

/** Las historias duran 24 h y se miden distinto: no entran en memoria, engagement ni consistencia. */
export const esHistoria = (p: Pick<Post, 'media_type'>) => String(p.media_type ?? '').toUpperCase() === 'STORY';

export interface PuntoSeguidores { red: string; date: string; value: number }
/** Total de seguidores hoy y hace ~28 días por red. Usa followers_count si tiene 28 días; si no,
 *  Facebook usa page_follows (total) e Instagram lo reconstruye restando los nuevos seguidores
 *  diarios (follower_count) — sin contar bajas, por eso queda como estimado. */
export function seguidoresHace28(filas: { channel: string; metric: string; date: string; value: number }[]):
  { serie: { date: string; value: number }[]; estimado: boolean } {
  const dias = (d: string) => Date.parse(d) / 86_400_000;
  const de = (red: string, metrica: string) => filas.filter((f) => f.channel === red && f.metric === metrica).sort((a, b) => a.date.localeCompare(b.date));
  const par = (xs: { date: string; value: number }[]) => {
    const fin = xs.at(-1);
    const ini = fin ? xs.filter((x) => dias(x.date) <= dias(fin.date) - 28).at(-1) : undefined;
    return fin && ini && ini.value > 0 ? { ini, fin } : null;
  };
  const pares: { ini: { date: string; value: number }; fin: { date: string; value: number } }[] = [];
  let estimado = false;
  for (const red of new Set(filas.map((f) => f.channel))) {
    let p = par(de(red, 'followers_count'));
    if (!p && red === 'facebook') p = par(de(red, 'page_follows'));
    if (!p && red === 'instagram') {
      const tot = de(red, 'followers_count').at(-1);
      const nuevos = de(red, 'follower_count');
      if (tot && nuevos.length && dias(nuevos[0].date) <= dias(tot.date) - 28) {
        const desde = dias(tot.date) - 28;
        const ganados = nuevos.filter((n) => dias(n.date) > desde && dias(n.date) <= dias(tot.date)).reduce((a, n) => a + n.value, 0);
        const ini = { date: new Date(desde * 86_400_000).toISOString().slice(0, 10), value: tot.value - ganados };
        if (ini.value > 0) { p = { ini, fin: tot }; estimado = true; }
      }
    }
    if (p) pares.push(p);
  }
  if (!pares.length) return { serie: [], estimado: false };
  const fecha = (xs: string[]) => xs.sort().at(-1)!;
  return {
    serie: [
      { date: fecha(pares.map((p) => p.ini.date)), value: pares.reduce((a, p) => a + p.ini.value, 0) },
      { date: fecha(pares.map((p) => p.fin.date)), value: pares.reduce((a, p) => a + p.fin.value, 0) },
    ],
    estimado,
  };
}

export function formatoDe(p: Pick<Post, 'channel' | 'media_type'>): string {
  const t = String(p.media_type ?? '').toUpperCase();
  if (t === 'REELS' || t === 'VIDEO') return 'Reel / video';
  if (t === 'CAROUSEL_ALBUM') return 'Carrusel';
  if (t === 'IMAGE') return 'Imagen';
  if (t === 'STORY') return 'Historia';
  return p.channel === 'facebook' ? 'Publicación de Facebook' : 'Otro';
}

const MX_OFFSET_MS = 6 * 3600_000;   // México centro, sin horario de verano desde 2022
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
function franjaDe(h: number): string {
  if (h < 6) return 'madrugada (0–6 h)';
  if (h < 12) return 'mañana (6–12 h)';
  if (h < 16) return 'mediodía (12–16 h)';
  if (h < 20) return 'tarde (16–20 h)';
  return 'noche (20–24 h)';
}

export interface Grupo { nombre: string; n: number; mediana: number; evidencia: Evidencia }
export interface Memoria {
  total: number;
  mediana_general: number;
  evidencia: Evidencia;
  formatos: Grupo[];
  dias: Grupo[];
  franjas: Grupo[];
  hashtags: (Grupo & { mejora_pct: number })[];
  destacadas: { formato: string; interacciones: number; fecha: string; texto: string }[];
  semanas: number[];          // publicaciones por semana, de la más vieja a la más nueva (8)
  por_semana: number;
}

function agrupar(posts: { clave: string; inter: number }[], min = 2, alta = 15, media = 6): Grupo[] {
  const m = new Map<string, number[]>();
  for (const p of posts) m.set(p.clave, [...(m.get(p.clave) ?? []), p.inter]);
  return [...m.entries()].filter(([, xs]) => xs.length >= min)
    .map(([nombre, xs]) => ({ nombre, n: xs.length, mediana: redondo(mediana(xs)), evidencia: evidenciaPorMuestra(xs.length, alta, media) }))
    .sort((a, b) => b.mediana - a.mediana || b.n - a.n);
}

/** Qué le funciona a la empresa, con sus publicaciones de los últimos 90 días. */
export function memoriaDe(posts: Post[], ahora = Date.now()): Memoria {
  const desde = ahora - 90 * 86_400_000;
  const ps = posts.filter((p) => !esHistoria(p) && p.published_at && Date.parse(p.published_at) >= desde && Date.parse(p.published_at) <= ahora)
    .map((p) => {
      const local = new Date(Date.parse(p.published_at!) - MX_OFFSET_MS);
      return { p, inter: interacciones(p.metrics), dia: local.getUTCDay(), hora: local.getUTCHours(), t: Date.parse(p.published_at!) };
    });
  const general = mediana(ps.map((x) => x.inter));
  const tags: { clave: string; inter: number }[] = [];
  for (const x of ps) {
    const vistos = new Set<string>();
    for (const m of String(x.p.caption ?? '').matchAll(/#([\p{L}\p{N}_]{2,40})/gu)) {
      const t = m[1].toLowerCase();
      if (!vistos.has(t)) { vistos.add(t); tags.push({ clave: t, inter: x.inter }); }
    }
  }
  const semanas = Array.from({ length: 8 }, (_, i) => {
    const fin = ahora - (7 - i) * 7 * 86_400_000, ini = fin - 7 * 86_400_000;
    return ps.filter((x) => x.t > ini && x.t <= fin).length;
  });
  return {
    total: ps.length,
    mediana_general: redondo(general),
    evidencia: evidenciaPorMuestra(ps.length, 20, 8),
    formatos: agrupar(ps.map((x) => ({ clave: formatoDe(x.p), inter: x.inter }))),
    dias: agrupar(ps.map((x) => ({ clave: DIAS[x.dia], inter: x.inter }))),
    franjas: agrupar(ps.map((x) => ({ clave: franjaDe(x.hora), inter: x.inter }))),
    hashtags: agrupar(tags, 3, 10, 5).slice(0, 10)
      .map((g) => ({ ...g, mejora_pct: general > 0 ? redondo((g.mediana / general - 1) * 100) : 0 })),
    destacadas: [...ps].sort((a, b) => b.inter - a.inter).slice(0, 5).map((x) => ({
      formato: formatoDe(x.p), interacciones: x.inter, fecha: new Date(x.t - MX_OFFSET_MS).toISOString().slice(0, 10),
      texto: String(x.p.caption ?? '').replace(/\s+/g, ' ').trim().slice(0, 160),
    })),
    semanas,
    por_semana: Math.round((semanas.reduce((s, n) => s + n, 0) / 8) * 10) / 10,
  };
}

// ── Puntuaciones ────────────────────────────────────────────────────
export interface Componente { clave: string; nombre: string; valor: number | null; detalle: string; evidencia: Evidencia | null }
export interface Puntuacion { score: number | null; componentes: Componente[]; minimo: number }

function promedio(componentes: Componente[], minimo: number): Puntuacion {
  const con = componentes.filter((c) => c.valor !== null);
  return { score: con.length >= minimo ? redondo(con.reduce((s, c) => s + c.valor!, 0) / con.length) : null, componentes, minimo };
}

/** Consistencia: semanas con al menos 2 publicaciones (de las últimas 8). */
export function consistencia(m: Memoria | null, hayRedes: boolean): Componente {
  if (!hayRedes || !m) return { clave: 'consistencia', nombre: 'Consistencia', valor: null, detalle: 'Sin redes conectadas.', evidencia: null };
  const buenas = m.semanas.filter((n) => n >= 2).length;
  return { clave: 'consistencia', nombre: 'Consistencia', valor: redondo(buenas / 8 * 100), detalle: `${buenas} de las últimas 8 semanas con 2 o más publicaciones (promedio ${m.por_semana} por semana).`, evidencia: 'alta' };
}

export interface EntradaGrowth {
  hayRedes: boolean;
  memoria: Memoria | null;
  posts: Post[];
  seguidores: { date: string; value: number }[];   // suma de redes (ver seguidoresHace28)
  seguidoresEstimado?: boolean;                    // Instagram reconstruido sin bajas
  shareEngagement: number | null;                  // 0–1, del último posicionamiento
  cuentasComparadas: number;                       // incluida la propia
  seguidoresPropios: number | null;
  medianaSeguidoresCompetencia: number | null;
}

export function growthScore(e: EntradaGrowth, ahora = Date.now()): Puntuacion {
  const comps: Componente[] = [];

  // 1. Crecimiento de seguidores en 30 días
  const serie = [...e.seguidores].sort((a, b) => a.date.localeCompare(b.date));
  const ultimo = serie.at(-1);
  const hace30 = ultimo ? serie.filter((s) => Date.parse(s.date) <= Date.parse(ultimo.date) - 28 * 86_400_000).at(-1) : undefined;
  if (ultimo && hace30 && hace30.value > 0) {
    const pct = (ultimo.value / hace30.value - 1) * 100;
    comps.push({ clave: 'crecimiento', nombre: 'Crecimiento', valor: redondo(clamp(40 + pct * 12)), detalle: `Seguidores ${pct >= 0 ? '+' : ''}${pct.toFixed(1)} % en 30 días (${hace30.value} → ${ultimo.value})${e.seguidoresEstimado ? '; Instagram estimado con los seguidores nuevos diarios, sin contar bajas' : ''}.`, evidencia: e.seguidoresEstimado ? 'media' : 'alta' });
  } else comps.push({ clave: 'crecimiento', nombre: 'Crecimiento', valor: null, detalle: 'Faltan 30 días de historial de seguidores.', evidencia: null });

  // 2. Engagement: últimas 4 semanas contra las 4 anteriores, por red (Facebook e Instagram se
  //    miden distinto) y combinado según cuántas publicaciones tiene cada red.
  const corte = ahora - 28 * 86_400_000, antes = ahora - 56 * 86_400_000;
  const redes: { red: string; r: number; n: number; rec: number; prev: number }[] = [];
  for (const red of new Set(e.posts.map((p) => p.channel))) {
    const de = e.posts.filter((p) => p.channel === red && p.published_at && !esHistoria(p));
    const rec = de.filter((p) => Date.parse(p.published_at!) > corte).map((p) => interacciones(p.metrics));
    const prev = de.filter((p) => Date.parse(p.published_at!) > antes && Date.parse(p.published_at!) <= corte).map((p) => interacciones(p.metrics));
    if (rec.length >= 3 && prev.length >= 3 && mediana(prev) > 0) redes.push({ red, r: mediana(rec) / mediana(prev), n: rec.length + prev.length, rec: mediana(rec), prev: mediana(prev) });
  }
  if (redes.length) {
    const n = redes.reduce((a, x) => a + x.n, 0);
    const r = redes.reduce((a, x) => a + x.r * x.n, 0) / n;
    const nombre = (red: string) => red === 'instagram' ? 'Instagram' : red === 'facebook' ? 'Facebook' : red;
    comps.push({ clave: 'engagement', nombre: 'Engagement', valor: redondo(clamp(50 + (r - 1) * 100)), detalle: `Interacciones por publicación (últimas 4 semanas contra las 4 anteriores): ${redes.map((x) => `${nombre(x.red)} ${redondo(x.rec)} vs ${redondo(x.prev)}`).join('; ')}.`, evidencia: evidenciaPorMuestra(n, 20, 8) });
  } else comps.push({ clave: 'engagement', nombre: 'Engagement', valor: null, detalle: 'Se necesitan 3 publicaciones con interacciones en cada uno de los dos últimos periodos de 4 semanas en al menos una red.', evidencia: null });

  // 3. Consistencia
  comps.push(consistencia(e.memoria, e.hayRedes));

  // 4. Posicionamiento: share de engagement contra una parte igual
  if (e.shareEngagement !== null && e.cuentasComparadas >= 2) {
    const justo = 1 / e.cuentasComparadas;
    comps.push({ clave: 'posicionamiento', nombre: 'Posicionamiento', valor: redondo(clamp(50 * e.shareEngagement / justo)), detalle: `Te llevas ${(e.shareEngagement * 100).toFixed(0)} % del engagement frente a tus ${e.cuentasComparadas - 1} competidores (parte igual: ${(justo * 100).toFixed(0)} %).`, evidencia: 'media' });
  } else comps.push({ clave: 'posicionamiento', nombre: 'Posicionamiento', valor: null, detalle: 'Registra competidores y genera el análisis de posicionamiento.', evidencia: null });

  // 5. Autoridad: seguidores contra la mediana de los competidores
  if (e.seguidoresPropios && e.medianaSeguidoresCompetencia) {
    const r = e.seguidoresPropios / e.medianaSeguidoresCompetencia;
    comps.push({ clave: 'autoridad', nombre: 'Autoridad', valor: redondo(clamp(50 * r)), detalle: `Tienes ${e.seguidoresPropios} seguidores en Instagram; la mediana de tus competidores es ${e.medianaSeguidoresCompetencia}.`, evidencia: 'media' });
  } else comps.push({ clave: 'autoridad', nombre: 'Autoridad', valor: null, detalle: 'Se calcula al comparar tus seguidores con los de tus competidores.', evidencia: null });

  // 6. Innovación: variedad de formatos y uso de video corto (30 días)
  const ult30 = e.posts.filter((p) => p.published_at && Date.parse(p.published_at) > ahora - 30 * 86_400_000);
  if (ult30.length) {
    const formatos = new Set(ult30.map((p) => formatoDe(p)).filter((f) => f !== 'Otro'));
    const reels = ult30.filter((p) => formatoDe(p) === 'Reel / video').length / ult30.length;
    const v = Math.min(formatos.size, 3) / 3 * 60 + Math.min(reels / 0.4, 1) * 40;
    comps.push({ clave: 'innovacion', nombre: 'Innovación', valor: redondo(v), detalle: `${formatos.size} formatos distintos en 30 días; ${(reels * 100).toFixed(0)} % son Reels o video.`, evidencia: evidenciaPorMuestra(ult30.length, 12, 5) });
  } else comps.push({ clave: 'innovacion', nombre: 'Innovación', valor: null, detalle: e.hayRedes ? 'Sin publicaciones en los últimos 30 días.' : 'Sin redes conectadas.', evidencia: null });

  return promedio(comps, 3);
}

export interface EntradaBrand {
  marca: Record<string, unknown> | null;
  memoria: Memoria | null;
  hayRedes: boolean;
  conversaciones: { total: number; atendidas: number };
  tieneLogo: boolean;
  benchmarkMediana: number | null;     // interacciones por publicación del giro (agregado anónimo)
}

const CAMPOS_MANUAL = ['description', 'audience', 'tone', 'tone_words', 'personality', 'brand_values', 'keywords', 'differentiators', 'avoid', 'palette', 'fonts', 'goals'];
const lleno = (v: unknown) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length);

export function brandScore(e: EntradaBrand): Puntuacion {
  const m = e.marca ?? {};
  const llenos = CAMPOS_MANUAL.filter((c) => lleno((m as any)[c])).length;
  const comps: Componente[] = [
    { clave: 'manual', nombre: 'Manual de marca', valor: redondo(llenos / CAMPOS_MANUAL.length * 100), detalle: `${llenos} de ${CAMPOS_MANUAL.length} campos del manual completos.`, evidencia: 'alta' },
    consistencia(e.memoria, e.hayRedes),
  ];
  if (e.conversaciones.total >= 3) {
    comps.push({ clave: 'atencion', nombre: 'Atención a mensajes', valor: redondo(e.conversaciones.atendidas / e.conversaciones.total * 100), detalle: `${e.conversaciones.atendidas} de ${e.conversaciones.total} conversaciones de los últimos 30 días atendidas.`, evidencia: evidenciaPorMuestra(e.conversaciones.total, 20, 8) });
  } else comps.push({ clave: 'atencion', nombre: 'Atención a mensajes', valor: null, detalle: 'Menos de 3 conversaciones en 30 días.', evidencia: null });
  if (e.benchmarkMediana && e.memoria && e.memoria.total >= 5) {
    const r = e.memoria.mediana_general / e.benchmarkMediana;
    comps.push({ clave: 'engagement_giro', nombre: 'Engagement contra tu giro', valor: redondo(clamp(50 * r)), detalle: `${e.memoria.mediana_general} interacciones por publicación contra ${redondo(e.benchmarkMediana)} de la mediana de tu giro en MAHP.`, evidencia: menorEvidencia(e.memoria.evidencia, 'media') });
  } else comps.push({ clave: 'engagement_giro', nombre: 'Engagement contra tu giro', valor: null, detalle: 'Aún no hay suficientes empresas de tu giro en la comunidad MAHP para comparar.', evidencia: null });
  const pal = Array.isArray((m as any).palette) ? (m as any).palette.length : 0;
  const ident = (e.tieneLogo ? 50 : 0) + (pal >= 2 ? 25 : 0) + (lleno((m as any).fonts) ? 25 : 0);
  comps.push({ clave: 'identidad', nombre: 'Identidad visual', valor: ident, detalle: `${e.tieneLogo ? 'Logo cargado' : 'Sin logo en la biblioteca de marca'} · ${pal >= 2 ? `paleta de ${pal} colores` : 'paleta incompleta'} · ${lleno((m as any).fonts) ? 'tipografías definidas' : 'sin tipografías'}.`, evidencia: 'alta' });
  return promedio(comps, 3);
}

// ── Competencia (Instagram business_discovery) ──────────────────────
export interface CuentaIG {
  usuario: string; tipo: 'propia' | 'directo' | 'indirecto' | 'aspiracional';
  seguidores: number | null;
  posts: { like_count?: number; comments_count?: number; timestamp?: string; media_type?: string; media_product_type?: string }[];
  error?: string | null;
}
export interface MetricaCuenta {
  usuario: string; tipo: CuentaIG['tipo']; seguidores: number | null; posts_30: number; engagement_promedio: number;
  tasa_engagement: number | null; share_engagement: number; share_atencion: number | null; reels_pct: number; error: string | null;
}

export function metricasCompetencia(cuentas: CuentaIG[], ahora = Date.now()): MetricaCuenta[] {
  const base = cuentas.map((c) => {
    const ult = c.posts.filter((p) => p.timestamp && Date.parse(p.timestamp) > ahora - 30 * 86_400_000);
    const inter = ult.map((p) => (Number(p.like_count) || 0) + (Number(p.comments_count) || 0));
    const prom = inter.length ? inter.reduce((s, n) => s + n, 0) / inter.length : 0;
    const reels = ult.filter((p) => p.media_product_type === 'REELS' || p.media_type === 'VIDEO').length;
    return { c, posts: ult.length, prom, total: inter.reduce((s, n) => s + n, 0), reels };
  });
  const validas = base.filter((b) => !b.c.error);
  const totalEng = validas.reduce((s, b) => s + b.total, 0);
  const totalSeg = validas.reduce((s, b) => s + (b.c.seguidores ?? 0), 0);
  return base.map((b) => ({
    usuario: b.c.usuario, tipo: b.c.tipo, seguidores: b.c.seguidores, posts_30: b.posts,
    engagement_promedio: redondo(b.prom),
    tasa_engagement: b.c.seguidores ? Math.round(b.prom / b.c.seguidores * 10_000) / 100 : null,
    share_engagement: !b.c.error && totalEng > 0 ? Math.round(b.total / totalEng * 1000) / 1000 : 0,
    share_atencion: !b.c.error && totalSeg > 0 && b.c.seguidores !== null ? Math.round(b.c.seguidores / totalSeg * 1000) / 1000 : null,
    reels_pct: b.posts ? redondo(b.reels / b.posts * 100) : 0,
    error: b.c.error ?? null,
  }));
}

// ── Contexto para la IA ─────────────────────────────────────────────
export interface Cerebro {
  negocio: { nombre: string; giro: string | null; ciudad: string | null };
  marca: string;                      // textoMarca()
  memoria: Memoria | null;
  growth: Puntuacion | null;
  auditoria: { resumen: string; brand_score: number | null; fecha: string } | null;
  competencia: { metricas: MetricaCuenta[]; resumen: string | null; fecha: string } | null;
  hashtags: { tag: string; score: number; oportunidad?: number | null; motivo?: string | null }[];
  emergentes: { tag: string; velocidad: number; confianza: string }[];
  feed: { tema: string; formato: string; idea: string | null; confianza: string }[];
  oportunidades: { titulo: string; fecha: string | null; score: number; razon: string }[];
  ideas: { titulo: string; formato: string; red: string; score: number; apoyo: string | null }[];
  fechas: { titulo: string; inicio: string }[];
  campanias: { nombre: string; objetivo: string | null; inicio: string | null; fin: string | null }[];
  calendario: { titulo: string; fecha: string; canal: string }[];
  investigacion: string | null;
  giro_benchmark: { empresas: number; mediana: number; formatos: { nombre: string; mediana: number }[] } | null;
}

/** Nivel de evidencia de cada sección (para limitar la evidencia de las tareas). */
export function evidenciasDe(c: Cerebro): Record<string, Evidencia> {
  return {
    marca: 'media',
    memoria: c.memoria?.evidencia ?? 'baja',
    hashtags: c.hashtags.length ? 'media' : 'baja',
    emergentes: c.emergentes.some((x) => x.confianza === 'Alta') ? 'alta' : c.emergentes.length ? 'media' : 'baja',
    feed: c.feed.some((x) => x.confianza === 'Alta') ? 'alta' : c.feed.length ? 'media' : 'baja',
    oportunidades: c.oportunidades.length ? 'media' : 'baja',
    ideas: c.ideas.length ? 'media' : 'baja',
    fechas: c.fechas.length ? 'alta' : 'baja',
    competencia: c.competencia ? 'media' : 'baja',
    auditoria: c.auditoria ? 'media' : 'baja',
    campanias: c.campanias.length ? 'alta' : 'baja',
    calendario: 'alta',
    investigacion: c.investigacion ? 'media' : 'baja',
    giro: c.giro_benchmark ? evidenciaPorMuestra(c.giro_benchmark.empresas, 15, 5) : 'baja',
  };
}
export const SECCIONES = Object.keys(evidenciasDe({ memoria: null, hashtags: [], emergentes: [], feed: [], oportunidades: [], ideas: [], fechas: [], campanias: [], calendario: [], competencia: null, auditoria: null, investigacion: null, giro_benchmark: null } as unknown as Cerebro));

const t = (s: unknown, n: number) => escaparDatos(String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n));

export function textoCerebro(c: Cerebro, hoy: string): string {
  const m = c.memoria;
  const ev = evidenciasDe(c);
  const g = c.growth;
  const bloques = [
    `<negocio>\nNombre: ${t(c.negocio.nombre, 120)}\nGiro: ${t(c.negocio.giro ?? 'sin definir', 120)}\nCiudad: ${t(c.negocio.ciudad ?? 'sin definir', 120)}\nHoy: ${hoy}\n</negocio>`,
    c.marca,
    `<memoria evidencia="${ev.memoria}">\n${m && m.total ? [
      `${m.total} publicaciones en 90 días; mediana ${m.mediana_general} interacciones; ${m.por_semana} por semana.`,
      `Formatos (mediana de interacciones): ${m.formatos.map((f) => `${f.nombre} ${f.mediana} (n=${f.n})`).join('; ') || 'sin datos'}`,
      `Días: ${m.dias.slice(0, 3).map((f) => `${f.nombre} ${f.mediana} (n=${f.n})`).join('; ') || 'sin datos'}`,
      `Horarios: ${m.franjas.slice(0, 3).map((f) => `${f.nombre} ${f.mediana} (n=${f.n})`).join('; ') || 'sin datos'}`,
      `Hashtags propios que rinden: ${m.hashtags.slice(0, 6).map((h) => `#${t(h.nombre, 40)} ${h.mejora_pct >= 0 ? '+' : ''}${h.mejora_pct}% (n=${h.n})`).join('; ') || 'sin datos'}`,
      `Publicaciones destacadas: ${m.destacadas.map((d) => `[${d.formato}, ${d.interacciones}] ${t(d.texto, 120)}`).join(' | ')}`,
    ].join('\n') : '(sin publicaciones medidas)'}\n</memoria>`,
    `<growth_score>\n${g ? `Total: ${g.score ?? 'sin datos suficientes'}\n${g.componentes.map((x) => `- ${x.nombre}: ${x.valor ?? 'sin datos'} — ${t(x.detalle, 200)}`).join('\n')}` : '(sin calcular)'}\n</growth_score>`,
    `<auditoria evidencia="${ev.auditoria}">\n${c.auditoria ? `${c.auditoria.fecha} · Brand Score ${c.auditoria.brand_score ?? 'sin datos'}\n${t(c.auditoria.resumen, 1500)}` : '(sin auditoría)'}\n</auditoria>`,
    `<competencia evidencia="${ev.competencia}">\n${c.competencia ? `${c.competencia.fecha}\n${c.competencia.metricas.map((x) => `- @${t(x.usuario, 40)} (${x.tipo}): ${x.seguidores ?? '?'} seguidores, ${x.posts_30} posts/30 d, ${x.engagement_promedio} interacciones prom., share engagement ${(x.share_engagement * 100).toFixed(0)}%${x.error ? ` [${t(x.error, 60)}]` : ''}`).join('\n')}\n${t(c.competencia.resumen, 1200)}` : '(sin competidores analizados)'}\n</competencia>`,
    `<hashtags evidencia="${ev.hashtags}">\n${c.hashtags.map((h) => `- #${t(h.tag, 40)} score ${h.score}${h.oportunidad != null ? ` · oportunidad ${h.oportunidad}` : ''}${h.motivo ? ` · ${t(h.motivo, 100)}` : ''}`).join('\n') || '(sin datos)'}\n</hashtags>`,
    `<emergentes evidencia="${ev.emergentes}">\n${c.emergentes.map((h) => `- #${t(h.tag, 40)} velocidad ${h.velocidad}% · confianza ${h.confianza}`).join('\n') || '(ninguna)'}\n</emergentes>`,
    `<feed evidencia="${ev.feed}">\n${c.feed.map((f) => `- ${t(f.tema, 80)} (${t(f.formato, 30)}, confianza ${f.confianza})${f.idea ? `: ${t(f.idea, 160)}` : ''}`).join('\n') || '(sin datos)'}\n</feed>`,
    `<oportunidades evidencia="${ev.oportunidades}">\n${c.oportunidades.map((o) => `- ${t(o.titulo, 120)}${o.fecha ? ` (${o.fecha})` : ''} score ${o.score}: ${t(o.razon, 160)}`).join('\n') || '(sin datos)'}\n</oportunidades>`,
    `<ideas evidencia="${ev.ideas}">\n${c.ideas.map((i) => `- ${t(i.titulo, 120)} · ${t(i.formato, 30)} en ${t(i.red, 20)} · score ${i.score}${i.apoyo ? ` · apoyo: ${t(i.apoyo, 80)}` : ''}`).join('\n') || '(sin datos)'}\n</ideas>`,
    `<fechas evidencia="${ev.fechas}">\n${c.fechas.map((f) => `- ${f.inicio}: ${t(f.titulo, 120)}`).join('\n') || '(sin fechas próximas)'}\n</fechas>`,
    `<campanias>\n${c.campanias.map((x) => `- ${t(x.nombre, 120)}${x.objetivo ? `: ${t(x.objetivo, 160)}` : ''}${x.inicio ? ` (${x.inicio} a ${x.fin ?? '?'})` : ''}`).join('\n') || '(ninguna activa)'}\n</campanias>`,
    `<calendario>\n${c.calendario.map((x) => `- ${x.fecha} · ${t(x.canal, 30)} · ${t(x.titulo, 120)}`).join('\n') || '(nada programado en 14 días)'}\n</calendario>`,
    `<investigacion evidencia="${ev.investigacion}">\n${c.investigacion ? t(c.investigacion, 1500) : '(sin investigación de mercado)'}\n</investigacion>`,
    `<giro evidencia="${ev.giro}">\n${c.giro_benchmark ? `Agregado anónimo de ${c.giro_benchmark.empresas} empresas del giro en MAHP: mediana ${redondo(c.giro_benchmark.mediana)} interacciones por publicación. Formatos: ${c.giro_benchmark.formatos.map((f) => `${t(f.nombre, 30)} ${redondo(f.mediana)}`).join('; ')}` : '(sin datos del giro)'}\n</giro>`,
  ];
  return bloques.join('\n');
}
