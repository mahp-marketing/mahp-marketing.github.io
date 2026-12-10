// Motor de Oportunidades IA — Fase 4: motor de relevancia (dominio puro).
// RFC-004 §11. Score 0–100 = PRIORIDAD EXPLICADA (decisión 3a del PO), no una
// probabilidad. Cada factor se calcula con código a partir de datos reales
// (ADR-014); si no hay datos, el factor queda "sin datos" (valor null), su
// peso se reparte entre los demás y se dice en `missing`. Nunca se inventa.
//
// Fórmula configurable: los pesos vienen de opportunity_formulas (global o de
// la empresa) y se validan con validarPesos(). Ajustes: Fase 12 + ADR-015.
import { type CalculoScore, type Factor, type FactorCalculado, FACTORES, NOMBRE_CATEGORIA, type Categoria, type Pesos, score } from './oportunidades.ts';
import { similitud, tokens } from './oportunidadesDeteccion.ts';

export interface CampanaScore { id: number; name: string; objective: string | null; start_date: string | null; end_date: string | null; status: string }
export interface PiezaScore { caption: string | null; indice: number | null; tema?: string | null }
export interface TendenciaScore { titulo: string; score: number | null }
export interface DecisionPrevia { category: Categoria; status: string; indice?: number | null }

export interface EntradaScore {
  hoy: string;
  oportunidad: { title: string; category: Categoria; starts_on: string; ends_on: string };
  relevanciaTemporal: number;
  relevanciaGiro: 'alta' | 'media' | 'baja' | null;
  porQueGiro?: string | null;
  textoMarca: string;                  // descripción, audiencia, metas y conocimiento publicado
  campanas: CampanaScore[];            // todas las de la empresa (activas y pasadas)
  piezas: PiezaScore[];                // publicaciones propias con índice de rendimiento (v40)
  tendencias: TendenciaScore[];        // tendencias externas vigentes
  decisiones: DecisionPrevia[];        // oportunidades anteriores ya decididas
  conversiones?: number | null;        // sin fuente hoy (RFC-004 R2): siempre null
}

export interface ResultadoScore extends CalculoScore { campaign_id: number | null }

const K = 3;   // encogimiento hacia 50 con pocas muestras
const encoger = (media: number, n: number) => (n * media + K * 50) / (n + K);
const media = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const acota = (v: number) => Math.max(0, Math.min(100, Math.round(v)));

/** ¿El texto de una pieza o campaña habla del evento? (palabra significativa en común). */
export function mencionaEvento(texto: string | null | undefined, titulo: string): boolean {
  if (!texto) return false;
  const t = tokens(titulo), x = tokens(texto);
  for (const w of t) if (x.has(w)) return true;
  return false;
}

const activa = (c: CampanaScore, hoy: string) =>
  c.status === 'activa' && (!c.end_date || c.end_date >= hoy);

const traslape = (c: CampanaScore, inicio: string, fin: string) =>
  (!c.start_date || c.start_date <= fin) && (!c.end_date || c.end_date >= inicio);

type Calc = { valor: number | null; evidencia: string; extra?: { campaign_id?: number | null } };

// ── Factores ───────────────────────────────────────────────────────
export function afinidadMarca(e: EntradaScore): Calc {
  const base = e.relevanciaGiro === 'alta' ? 85 : e.relevanciaGiro === 'media' ? 60 : e.relevanciaGiro === 'baja' ? 25 : null;
  const marca = e.textoMarca.trim() ? mencionaEvento(e.textoMarca, e.oportunidad.title) : null;
  if (base == null && marca == null) return { valor: null, evidencia: 'Sin giro calificado ni manual de marca' };
  const v = (base ?? 50) + (marca ? 15 : 0);
  const partes = [
    base != null ? `relevancia ${e.relevanciaGiro} para tu giro${e.porQueGiro ? ` (${e.porQueGiro})` : ''}` : null,
    marca ? 'tu marca ya habla de este tema' : null,
  ].filter(Boolean);
  return { valor: acota(v), evidencia: partes.join('; ') || 'sin coincidencias con tu marca' };
}

export function afinidadCampanas(e: EntradaScore): Calc {
  const activas = e.campanas.filter((c) => activa(c, e.hoy));
  if (!activas.length) return { valor: null, evidencia: 'Sin campañas activas', extra: { campaign_id: null } };
  let mejor = { v: 0, c: null as CampanaScore | null };
  for (const c of activas) {
    const fechas = traslape(c, e.oportunidad.starts_on, e.oportunidad.ends_on) ? 55 : 15;
    const texto = Math.min(1, similitud(`${c.name} ${c.objective ?? ''}`, e.oportunidad.title) * 2.5);
    const tema = mencionaEvento(`${c.name} ${c.objective ?? ''}`, e.oportunidad.title) ? 15 : 0;
    const v = fechas + texto * 30 + tema;
    if (v > mejor.v) mejor = { v, c };
  }
  const c = mejor.c!;
  return {
    valor: acota(mejor.v),
    evidencia: `${traslape(c, e.oportunidad.starts_on, e.oportunidad.ends_on) ? 'coincide en fechas con' : 'campaña activa más cercana:'} «${c.name}»`,
    extra: { campaign_id: mejor.v >= 40 ? c.id : null },
  };
}

export function rendimientoHistorico(e: EntradaScore): Calc {
  const conIndice = e.piezas.filter((p) => p.indice != null);
  if (!conIndice.length) return { valor: null, evidencia: 'Sin publicaciones medidas' };
  const sobre = conIndice.filter((p) => mencionaEvento(p.caption, e.oportunidad.title));
  if (sobre.length < 2) return { valor: null, evidencia: `Solo ${sobre.length} publicación(es) tuya(s) sobre este tema` };
  const m = media(sobre.map((p) => p.indice!));
  return { valor: acota(encoger(m, sobre.length)), evidencia: `tus ${sobre.length} publicaciones sobre el tema promedian índice ${Math.round(m)}` };
}

export function estacionalidad(e: EntradaScore): Calc {
  const d = Math.round((Date.parse(`${e.oportunidad.starts_on}T12:00:00Z`) - Date.parse(`${e.hoy}T12:00:00Z`)) / 86_400_000);
  const cuando = d <= 0 ? 'está ocurriendo' : `faltan ${d} día${d === 1 ? '' : 's'}`;
  return { valor: e.relevanciaTemporal, evidencia: `${cuando}: ${e.relevanciaTemporal >= 90 ? 'momento ideal para preparar contenido' : e.relevanciaTemporal >= 70 ? 'buen momento' : 'todavía hay tiempo'}` };
}

export function tendencia(e: EntradaScore): Calc {
  if (!e.tendencias.length) return { valor: null, evidencia: 'Sin tendencias externas cargadas' };
  let mejor = { s: 0, t: null as TendenciaScore | null };
  for (const t of e.tendencias) {
    const s = similitud(t.titulo, e.oportunidad.title) + (mencionaEvento(t.titulo, e.oportunidad.title) ? 0.25 : 0);
    if (s > mejor.s) mejor = { s, t };
  }
  if (!mejor.t || mejor.s < 0.25) return { valor: 25, evidencia: 'ninguna tendencia vigente habla de este evento' };
  return { valor: acota(50 + Math.min(1, mejor.s) * 30 + (mejor.t.score ?? 50) * 0.2), evidencia: `tendencia vigente relacionada: «${mejor.t.titulo.slice(0, 80)}»` };
}

export function engagement(e: EntradaScore): Calc {
  const temas = e.piezas.filter((p) => p.indice != null && (p.tema === 'evento' || p.tema === 'temporada'));
  if (temas.length < 3) return { valor: null, evidencia: 'Pocas publicaciones de fechas especiales medidas' };
  const m = media(temas.map((p) => p.indice!));
  return { valor: acota(encoger(m, temas.length)), evidencia: `tus publicaciones de fechas especiales promedian índice ${Math.round(m)} (${temas.length})` };
}

export function conversion(e: EntradaScore): Calc {
  if (e.conversiones == null) return { valor: null, evidencia: 'Sin datos de conversiones (requiere una fuente como Meta Ads)' };
  return { valor: acota(e.conversiones), evidencia: 'conversiones medidas en eventos similares' };
}

export function campanasSimilares(e: EntradaScore): Calc {
  const pasadas = e.campanas.filter((c) => !activa(c, e.hoy));
  if (!pasadas.length) return { valor: null, evidencia: 'Sin campañas anteriores' };
  const mes = e.oportunidad.starts_on.slice(5, 7);
  const parecidas = pasadas.filter((c) => mencionaEvento(`${c.name} ${c.objective ?? ''}`, e.oportunidad.title) ||
    (c.start_date && c.start_date.slice(5, 7) === mes && similitud(c.name, e.oportunidad.title) > 0));
  if (!parecidas.length) return { valor: 35, evidencia: 'ninguna campaña anterior sobre algo parecido' };
  return { valor: acota(65 + 10 * (parecidas.length - 1)), evidencia: `ya hiciste ${parecidas.length} campaña(s) parecida(s): «${parecidas[0].name}»` };
}

const POSITIVOS = new Set(['aprobada', 'programada', 'publicada']);
export function interaccionEventos(e: EntradaScore): Calc {
  const mismas = e.decisiones.filter((d) => d.category === e.oportunidad.category && (POSITIVOS.has(d.status) || d.status === 'descartada'));
  if (mismas.length < 2) return { valor: null, evidencia: `Pocas decisiones previas en ${NOMBRE_CATEGORIA[e.oportunidad.category]}` };
  const tasa = (mismas.filter((d) => POSITIVOS.has(d.status)).length / mismas.length) * 100;
  const medidas = mismas.filter((d) => d.indice != null).map((d) => d.indice!);
  const v = medidas.length ? 0.6 * tasa + 0.4 * media(medidas) : tasa;
  return { valor: acota(encoger(v, mismas.length)), evidencia: `aprovechaste ${Math.round(tasa)}% de las oportunidades de ${NOMBRE_CATEGORIA[e.oportunidad.category].toLowerCase()} (${mismas.length})` };
}

const CALCULOS: Record<Factor, (e: EntradaScore) => Calc> = {
  afinidad_marca: afinidadMarca, afinidad_campanas: afinidadCampanas, rendimiento_historico: rendimientoHistorico,
  estacionalidad, tendencia, engagement, conversion, campanas_similares: campanasSimilares, interaccion_eventos: interaccionEventos,
};

const FRASE: Record<Factor, (v: number) => string> = {
  afinidad_marca: (v) => (v >= 75 ? 'Muy compatible con tu marca y tu giro' : v >= 55 ? 'Compatible con tu giro' : 'Poca relación con tu giro'),
  afinidad_campanas: (v) => (v >= 60 ? 'Coincide con una campaña activa' : 'Se puede ligar a una campaña activa'),
  rendimiento_historico: (v) => (v >= 60 ? 'Historial exitoso con este tema' : 'Tu historial con este tema es regular'),
  estacionalidad: (v) => (v >= 90 ? 'Es el momento ideal para prepararlo' : v >= 70 ? 'Buen momento para prepararlo' : 'Aún hay tiempo'),
  tendencia: (v) => (v >= 60 ? 'Alto interés actual' : 'Sin tendencia fuerte ahora'),
  engagement: (v) => (v >= 60 ? 'Tu audiencia responde bien a las fechas especiales' : 'Tus fechas especiales rinden como tu promedio'),
  conversion: (v) => (v >= 60 ? 'Convierte bien en eventos similares' : 'Conversión regular en eventos similares'),
  campanas_similares: (v) => (v >= 60 ? 'Ya hiciste campañas parecidas' : 'Sería algo nuevo para tu marca'),
  interaccion_eventos: (v) => (v >= 60 ? 'Sueles aprovechar este tipo de fechas' : 'Sueles dejar pasar este tipo de fechas'),
};

/**
 * Calcula el score de una oportunidad con la fórmula dada.
 * - Factores sin datos: peso repartido proporcionalmente entre los que sí tienen.
 * - Motivos: los 3 factores que más aportan (con su evidencia) + aviso de faltantes.
 */
export function calcularScore(e: EntradaScore, pesos: Pesos, formulaVersion: number): ResultadoScore {
  const crudos = Object.fromEntries(FACTORES.map((f) => [f, CALCULOS[f](e)])) as Record<Factor, Calc>;
  const disponibles = FACTORES.filter((f) => crudos[f].valor != null && pesos[f] > 0);
  const pesoDisp = disponibles.reduce((n, f) => n + pesos[f], 0);
  const factors = {} as Record<Factor, FactorCalculado>;
  let total = 0;
  for (const f of FACTORES) {
    const c = crudos[f];
    const pesoUsado = c.valor != null && pesoDisp > 0 ? pesos[f] / pesoDisp : 0;
    const aporte = c.valor != null ? Math.round(c.valor * pesoUsado * 10) / 10 : 0;
    total += aporte;
    factors[f] = { valor: c.valor, peso: pesos[f], aporte, evidencia: c.evidencia };
  }
  const missing = FACTORES.filter((f) => crudos[f].valor == null && pesos[f] > 0);
  const top = [...disponibles].sort((a, b) => factors[b].aporte - factors[a].aporte).slice(0, 3);
  const reasons = top.map((f) => `${FRASE[f](factors[f].valor!)}: ${factors[f].evidencia}`);
  if (missing.length) reasons.push(`Sin datos todavía: ${missing.length} factor(es); su peso se repartió entre los demás`);
  return {
    formula_version: formulaVersion,
    score: pesoDisp > 0 ? score(total) : 0,
    factors, reasons, missing,
    campaign_id: crudos.afinidad_campanas.extra?.campaign_id ?? null,
  };
}

/** ¿Vale la pena guardar un cálculo nuevo? (evita filas idénticas en cada pasada). */
export function cambioRelevante(anterior: { score: number | null; formula_version?: number | null; missing?: string[] | null } | null, nuevo: CalculoScore): boolean {
  if (!anterior || anterior.score == null) return true;
  if (anterior.formula_version != null && anterior.formula_version !== nuevo.formula_version) return true;
  if ((anterior.missing ?? []).length !== nuevo.missing.length) return true;
  return Math.abs(anterior.score - nuevo.score) >= 2;
}
