// 🔮 Contenido Predictivo (v52, RFC-002 fases 0 y 1).
//
// Formas de llamarla:
//   * pg_cron + x-cron-secret:
//       { modo: 'features' } → etiqueta piezas nuevas (propias, red MAHP y
//                              tendencias externas). Cada hora; sale rápido
//                              si no hay pendientes.
//       { modo: 'diario' }   → Top 20 + "Publica esto mañana" de cada empresa
//                              con publicaciones (11:30 y 11:50 UTC).
//       { modo: 'contexto' } → eventos por ciudad con búsqueda web (sábados).
//       { modo: 'evaluar' }  → empareja ideas aceptadas con la publicación
//                              real y mide su resultado a 48 h y 7 días (v53).
//       { modo: 'ajustar' }  → validación retroactiva y versión del modelo.
//       { modo: 'worker' }   → avanza los calendarios en cola (v54).
//       { modo: 'semanal' }  → encola la semana de las empresas con la
//                              generación automática activa (domingos).
//   * Con la sesión del usuario: { action, company_id? }
//       - 'generar'   → corrida de hoy otra vez (admin o director; cada 2 h).
//       - 'detalle'   { idea_id } → desarrolla una idea (cualquier miembro).
//       - 'publicar'  { idea_id, fecha, assigned_to? } → actividad en el
//                     calendario (admin o director).
//       - 'descartar' { idea_id } (admin o director).
//       - 'contexto'  → busca eventos de la ciudad ahora (admin; 1 vez al día).
//       - 'buscar_tema' { tema } → fechas de los próximos 60 días sobre un
//                     tema libre, con búsqueda web (admin o director; v63).
//       - 'completar_horas' → busca la hora de inicio de las fechas por tema
//                     guardadas sin revisar (una sola vez; v66).
//       - 'calendario' { horizon_days: 7|15|30, start_date? } → encola un
//                     calendario predictivo (admin o director; v54).
//       - 'aceptar'   { idea_ids[], asignaciones? } → actividades en lote. También el
//         colaborador (PO 2026-12-20): lo que agrega queda asignado a él.
//       - 'regenerar_dia' { idea_id } → otra idea para ese día (sin IA).
//       - 'confirmar_publicacion' { idea_id, media_id | null } → la persona
//                     confirma qué publicación cumplió la idea, o que no se
//                     publicó (admin o director).
// Las cifras (score, probabilidades, confianza, razones) las calcula
// _shared/ai/predictivo.ts; la IA solo propone y redacta (ADR-014).
// Se despliega con --no-verify-jwt (pg_cron no tiene JWT).
// deno-lint-ignore-file no-explicit-any
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { AnthropicProvider } from '../_shared/ai/anthropic.ts';
import { SupabaseLedger } from '../_shared/ai/ledger.ts';
import { costoMaximoUsd, costoUsd } from '../_shared/ai/models.ts';
import { escaparDatos, estimarTokens } from '../_shared/ai/context.ts';
import { calcularIndices, normalizarAjustes, type Pieza, valor } from '../_shared/ai/contenido.ts';
import { GIROS } from '../_shared/ai/inspiracion.ts';
import {
  aceleracion, alertas, calcularEfectos, type Calificado, type Candidato, combinar, COMPONENTES, type Componente, confianza, COSTO_BUSQUEDA_USD,
  type Efecto, emergentes, entradaFeatures, ESQUEMA_CANDIDATOS, ESQUEMA_DETALLE, ESQUEMA_FEATURES, type EventoModelo, formatoDe,
  marcarSuperaMediana, MAX_BUSQUEDAS_EVENTOS, MAX_ETIQUETAR, METRICAS, type Metrica, NOMBRE_TEMA, PESOS_PO, type PiezaModelo,
  probabilidad, razones, seleccionarTop, SISTEMA_CANDIDATOS, SISTEMA_DETALLE, SISTEMA_FEATURES, sistemaEventos, type SubScore,
  subscoreAceleracion, subscoreEfectos, subscoreGeografico, subscoreTemporalidad, subscoreTendencias, type TendenciaModelo,
  validarCandidatos, validarDetalle, validarEventos, validarFeatures,
  BUSQUEDAS_TEMA_POR_DIA, MAX_BUSQUEDAS_TEMA, normalizarTema, sistemaTema, validarFechasTema,
  type Alerta, claveGiro, ESQUEMA_RELEVANCIA, sistemaRelevancia, validarRelevancia,
  MAX_HORAS_POR_LOTE, sistemaHoras, validarHoras, zonaDeEstado,
} from '../_shared/ai/predictivo.ts';
import {
  asignar, bloques, type CandidatoCal, cuotas, diasPeriodo, enVentanaEvento, type Experimento, experimentoDe, formatoPrincipal,
  grupoObjetivo, HORAS_FRANJA, HORIZONTES, horaHabitual, lunesSiguiente, mezclaSemanal, NOMBRE_OBJETIVO, objetivoDe, planBloque,
  razonesCalendario, SISTEMA_CALENDARIO, sumarDias,
} from '../_shared/ai/calendario.ts';
import { aciertos, candidatasPara, decidir, elegirK, precisionPieza, type Publicacion, senalModelo, ventanaCerrada } from '../_shared/ai/medicion.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANTHROPIC_KEY = Deno.env.get('ANTHROPIC_API_KEY') ?? '';
const PRESUPUESTO_MS = 110_000;           // límite de la función: 150 s
const ESPERA_GENERAR_MS = 2 * 3600_000;
const MAX_LOTES_FEATURES = 6;
const DIAS_HISTORIA = 90;
const COLOR_CANAL: Record<string, string> = { instagram: '#e91e8c', facebook: '#1877f2' };
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

/** Fecha local de México (UTC−6, sin horario de verano desde 2022). */
const fechaMx = (desfaseDias = 0) => new Date(Date.now() - 6 * 3600_000 + desfaseDias * 86_400_000).toISOString().slice(0, 10);
const dowMx = (iso: string) => new Date(Date.parse(iso) - 6 * 3600_000).getUTCDay();

// ── Llamada a la IA con presupuesto de la empresa ─────────────────
interface Llamada { system: string; contenido: string; esquema?: Record<string, unknown>; maxSalida: number; userId: string | null; web?: { maxUses: number; city?: string | null; region?: string | null } }

type ResultadoIA =
  | { error: string; status: number; costo?: number }
  | { texto: string; fuentes: { url: string; title: string }[]; costo: number };

async function llamar(svc: SupabaseClient, companyId: number, a: Llamada): Promise<ResultadoIA> {
  const ledger = new SupabaseLedger(svc);
  const limites = await ledger.limits(companyId);
  if (!limites || limites.suspended) return { error: 'La IA está suspendida para esta empresa.', status: 503 };
  const modelo = limites.defaultModel;
  const extra = a.web ? a.web.maxUses * COSTO_BUSQUEDA_USD : 0;
  const reserva = await ledger.reserve({
    companyId, useCase: 'predictivo', modelId: modelo.modelId, userId: a.userId,
    estCostUsd: costoMaximoUsd(modelo, estimarTokens(a.system + a.contenido) * (a.web ? 4 : 1), a.maxSalida + modelo.reasoningAllowance) + extra,
  });
  if (reserva.usageId === null) return { error: 'Se agotó el presupuesto de IA de hoy.', status: 402 };
  const res = await new AnthropicProvider(ANTHROPIC_KEY, { timeoutMs: 100_000, maxRetries: 1 }).complete({
    model: modelo, system: a.system, messages: [{ role: 'user', content: a.contenido }], maxOutputTokens: a.maxSalida,
    ...(a.esquema ? { jsonSchema: a.esquema } : {}),
    ...(a.web ? { webSearch: a.web } : {}),
  });
  const extraReal = (res.webSearches ?? 0) * COSTO_BUSQUEDA_USD;
  await ledger.settle({
    usageId: reserva.usageId, inputTokens: res.inputTokens, outputTokens: res.outputTokens, latencyMs: res.latencyMs,
    status: res.ok ? 'liquidada' : 'fallida', errorKind: res.error?.kind ?? null, extraCostUsd: extraReal,
  });
  const costo = costoUsd(modelo, res.inputTokens, res.outputTokens) + extraReal;
  if (!res.ok) {
    console.warn('[predictivo] IA', companyId, res.error?.kind, res.error?.detail);
    return { error: 'La IA no respondió. Intenta más tarde.', status: 502, costo };
  }
  return { texto: res.text, fuentes: res.sources ?? [], costo };
}

// ── Modo features: etiquetado ──────────────────────────────────────
async function etiquetar(svc: SupabaseClient, inicio: number) {
  const desde = new Date(Date.now() - 120 * 86_400_000).toISOString();
  const [{ data: propias }, { data: hechas }, { data: ultimaRed }] = await Promise.all([
    svc.from('meta_content_insights').select('id, company_id, channel, media_id, media_type, caption').gte('published_at', desde),
    svc.from('content_features').select('company_id, source, channel, media_id, formato, tema, gancho, cta, tiene_promo, tiene_precio, personas'),
    svc.from('inspiration_items').select('computed_on').order('computed_on', { ascending: false }).limit(1).maybeSingle(),
  ]);
  // v82: la clave incluye la empresa, igual que la restricción única de
  // content_features. Una pieza etiquetada para otra empresa no cuenta.
  const clave = (e: number, s: string, c: string, m: string) => `${e}|${s}|${c}|${m}`;
  const ya = new Map((hechas ?? []).map((h: any) => [clave(h.company_id, h.source, h.channel, h.media_id), h]));
  let etiquetadas = 0, copiadas = 0, lotes = 0;
  const resultado = () => ({ etiquetadas, copiadas, lotes });

  // 1. Propias, por empresa (cada empresa paga las suyas).
  const pendientes = (propias ?? []).filter((p: any) => !ya.has(clave(p.company_id, 'propia', p.channel, p.media_id)));
  const porEmpresa = new Map<number, any[]>();
  for (const p of pendientes) porEmpresa.set(p.company_id, [...(porEmpresa.get(p.company_id) ?? []), p]);
  for (const [companyId, piezas] of porEmpresa) {
    for (let i = 0; i < piezas.length; i += MAX_ETIQUETAR) {
      if (lotes >= MAX_LOTES_FEATURES || Date.now() - inicio > PRESUPUESTO_MS) return resultado();
      const lote = piezas.slice(i, i + MAX_ETIQUETAR);
      lotes++;
      const r = await llamar(svc, companyId, {
        system: SISTEMA_FEATURES, esquema: ESQUEMA_FEATURES as any, maxSalida: 120 * lote.length, userId: null,
        contenido: entradaFeatures(lote.map((p: any) => ({ id: p.id, formato: formatoDe(p.media_type), texto: p.caption }))),
      });
      if ('error' in r) { if (r.status === 402 || r.status === 503) break; continue; }
      const feats = validarFeatures(r.texto, lote.map((p: any) => p.id));
      const filas = lote.filter((p: any) => feats.has(p.id)).map((p: any) => ({
        company_id: companyId, source: 'propia', channel: p.channel, media_id: p.media_id, formato: formatoDe(p.media_type), ...feats.get(p.id)!,
      }));
      if (filas.length) {
        await svc.from('content_features').upsert(filas, { onConflict: 'company_id,source,channel,media_id' });
        etiquetadas += filas.length;
        for (const f of filas) ya.set(clave(f.company_id, 'propia', f.channel, f.media_id), f);
      }
    }
  }

  // 2. Red MAHP: las piezas de la red son piezas propias de empresas que
  //    comparten; se copia su etiqueta (sin volver a pagar).
  if (ultimaRed?.computed_on) {
    const { data: red } = await svc.from('inspiration_items').select('source_company, channel, media_id, media_type')
      .eq('computed_on', ultimaRed.computed_on).eq('period_days', 90);
    const copias = (red ?? []).filter((r: any) => !ya.has(clave(r.source_company, 'red', r.channel, r.media_id)) && ya.has(clave(r.source_company, 'propia', r.channel, r.media_id)))
      .map((r: any) => {
        const p: any = ya.get(clave(r.source_company, 'propia', r.channel, r.media_id));
        return { company_id: r.source_company, source: 'red', channel: r.channel, media_id: r.media_id, formato: formatoDe(r.media_type),
          tema: p.tema, gancho: p.gancho, cta: p.cta, tiene_promo: p.tiene_promo, tiene_precio: p.tiene_precio, personas: p.personas };
      });
    if (copias.length) { await svc.from('content_features').upsert(copias, { onConflict: 'company_id,source,channel,media_id' }); copiadas = copias.length; }
  }

  // 3. Tendencias externas (texto ya traducido si existe).
  const { data: tendencias } = await svc.from('external_trends').select('id, company_id, platform, external_id, title, title_es')
    .is('hidden_at', null).not('title', 'is', null);
  const pendT = (tendencias ?? []).filter((t: any) => !ya.has(clave(t.company_id, 'externa', t.platform, t.external_id)));
  const porEmpresaT = new Map<number, any[]>();
  for (const t of pendT) porEmpresaT.set(t.company_id, [...(porEmpresaT.get(t.company_id) ?? []), t]);
  for (const [companyId, ts] of porEmpresaT) {
    for (let i = 0; i < ts.length; i += MAX_ETIQUETAR) {
      if (lotes >= MAX_LOTES_FEATURES || Date.now() - inicio > PRESUPUESTO_MS) return resultado();
      const lote = ts.slice(i, i + MAX_ETIQUETAR);
      lotes++;
      const r = await llamar(svc, companyId, {
        system: SISTEMA_FEATURES, esquema: ESQUEMA_FEATURES as any, maxSalida: 120 * lote.length, userId: null,
        contenido: entradaFeatures(lote.map((t: any) => ({ id: t.id, formato: t.platform === 'youtube' ? 'video' : 'reel', texto: t.title_es || t.title }))),
      });
      if ('error' in r) { if (r.status === 402 || r.status === 503) break; continue; }
      const feats = validarFeatures(r.texto, lote.map((t: any) => t.id));
      const filas = lote.filter((t: any) => feats.has(t.id)).map((t: any) => ({
        company_id: companyId, source: 'externa', channel: t.platform, media_id: t.external_id,
        formato: t.platform === 'youtube' ? 'video' : null, ...feats.get(t.id)!,
      }));
      if (filas.length) { await svc.from('content_features').upsert(filas, { onConflict: 'company_id,source,channel,media_id' }); etiquetadas += filas.length; }
    }
  }
  return resultado();
}

// ── Piezas propias con índice (v40) y "superó la mediana" ──────────
// Se usa para el modelo (datosEmpresa) y para medir resultados (evaluar,
// ajustar): la vara es exactamente la misma.
async function piezasEmpresa(svc: SupabaseClient, companyId: number) {
  const desde = new Date(Date.now() - DIAS_HISTORIA * 86_400_000).toISOString();
  const [{ data: ajustesFila }, { data: piezas }, { data: feats }, { data: convs }] = await Promise.all([
    svc.from('content_hub_settings').select('weights, threshold, min_age_hours').eq('company_id', companyId).maybeSingle(),
    svc.from('meta_content_insights').select('channel, media_id, media_type, caption, permalink, published_at, metrics')
      .eq('company_id', companyId).gte('published_at', desde),
    svc.from('content_features').select('source, channel, media_id, formato, tema, gancho, cta').eq('company_id', companyId).in('source', ['propia', 'externa']),
    svc.from('conversations').select('created_at, ia_intencion').eq('company_id', companyId).gte('created_at', desde),
  ]);
  const featPor = new Map((feats ?? []).map((f: any) => [`${f.source}|${f.channel}|${f.media_id}`, f]));

  // Piezas propias con índice (v40) y "superó la mediana" por métrica.
  const lista = (piezas ?? []) as (Pieza & { caption: string | null; permalink: string | null })[];
  const indices = calcularIndices(lista, normalizarAjustes(ajustesFila));
  const tConv = (convs ?? []).map((c: any) => ({ t: Date.parse(c.created_at), venta: c.ia_intencion === 'reserva' || c.ia_intencion === 'precio' }));
  const enVentana = (iso: string | null, soloVenta: boolean) => {
    if (!iso) return null;
    const t0 = Date.parse(iso);
    if (Date.now() - t0 < 48 * 3600_000) return null;   // ventana incompleta
    return tConv.filter((c) => c.t >= t0 && c.t < t0 + 48 * 3600_000 && (!soloVenta || c.venta)).length;
  };
  const base: (PiezaModelo & { caption: string | null; permalink: string | null; media_id: string; published_at: string | null; metrics: any })[] = lista.map((p) => {
    const f: any = featPor.get(`propia|${p.channel}|${p.media_id}`);
    const ind = indices.get(p.media_id);
    return {
      red: p.channel, formato: formatoDe(p.media_type), tema: f?.tema ?? null, gancho: f?.gancho ?? null, cta: f?.cta ?? null,
      dow: p.published_at ? dowMx(p.published_at) : null, indice: ind?.maduro ? ind.indice : null, supera: {}, caption: p.caption,
      permalink: p.permalink ?? null, media_id: p.media_id, published_at: p.published_at, metrics: p.metrics ?? {},
    };
  });
  // Engagement, compartidos y comentarios: contra su grupo (red + formato).
  const grupos = new Map<string, number[]>();
  base.forEach((p, i) => grupos.set(`${p.red}|${p.formato}`, [...(grupos.get(`${p.red}|${p.formato}`) ?? []), i]));
  for (const [m, metrica] of [['engagement', 'tasa'], ['compartidos', 'shares'], ['comentarios', 'comments']] as [Metrica, string][]) {
    for (const idx of grupos.values()) {
      const marcas = marcarSuperaMediana(idx.map((i) => (base[i].indice == null ? null : valor(lista[i], metrica))));
      idx.forEach((i, j) => { base[i].supera![m] = marcas[j]; });
    }
  }
  // Mensajes y conversión (proxies, P4): conversaciones nuevas en 48 h.
  for (const [m, soloVenta] of [['mensajes', false], ['conversion', true]] as [Metrica, boolean][]) {
    const marcas = marcarSuperaMediana(lista.map((p) => enVentana(p.published_at, soloVenta)));
    base.forEach((p, i) => { p.supera![m] = marcas[i]; });
  }
  return { base, featPor };
}

// ── Datos del modelo de una empresa ────────────────────────────────
async function datosEmpresa(svc: SupabaseClient, companyId: number, hoy: string) {
  const desde = new Date(Date.now() - DIAS_HISTORIA * 86_400_000).toISOString();
  const horizonte = new Date(Date.parse(`${hoy}T12:00:00Z`) + 45 * 86_400_000).toISOString().slice(0, 10);
  const [{ data: empresa }, { data: conocimiento }, { base, featPor }] = await Promise.all([
    svc.from('companies').select('industry, industry_other, city, state').eq('id', companyId).maybeSingle(),
    svc.from('knowledge_entries').select('kind, title, body').eq('company_id', companyId).eq('status', 'publicado')
      .is('deleted_at', null).order('updated_at', { ascending: false }).limit(25),
    piezasEmpresa(svc, companyId),
  ]);

  // Red MAHP (otras empresas que comparten): mismo giro si hay ≥ 5 empresas.
  const { data: ultimaRed } = await svc.from('inspiration_items').select('computed_on').order('computed_on', { ascending: false }).limit(1).maybeSingle();
  let red: PiezaModelo[] = [];
  let ambitoRed = 'toda la red';
  let redTiempo: { clave: string; published_at: string | null }[] = [];
  if (ultimaRed?.computed_on) {
    const { data: items } = await svc.from('inspiration_items').select('source_company, channel, media_id, media_type, industry, published_at, score')
      .eq('computed_on', ultimaRed.computed_on).eq('period_days', 90).neq('source_company', companyId);
    const ids = [...new Set((items ?? []).map((i: any) => i.media_id))];
    const { data: fr } = ids.length
      ? await svc.from('content_features').select('channel, media_id, tema, gancho, cta').eq('source', 'red').in('media_id', ids)
      : { data: [] as any[] };
    const frPor = new Map((fr ?? []).map((f: any) => [`${f.channel}|${f.media_id}`, f]));
    // Giro "otro": cada negocio escribe una categoría distinta, se usa toda la red (v58).
    const mismoGiro = (items ?? []).filter((i: any) => empresa?.industry && empresa.industry !== 'otro' && i.industry === empresa.industry);
    const usar = new Set(mismoGiro.map((i: any) => i.source_company)).size >= 5 ? mismoGiro : (items ?? []);
    if (usar === mismoGiro) ambitoRed = (GIROS[empresa!.industry!] ?? empresa!.industry!).toLowerCase();
    red = usar.map((i: any) => {
      const f: any = frPor.get(`${i.channel}|${i.media_id}`);
      return { red: i.channel, formato: formatoDe(i.media_type), tema: f?.tema ?? null, gancho: f?.gancho ?? null, cta: f?.cta ?? null, indice: i.score };
    });
    redTiempo = usar.map((i: any) => ({ clave: (frPor.get(`${i.channel}|${i.media_id}`) as any)?.tema ?? '', published_at: i.published_at }));
  }

  // Tendencias externas + aceleración (snapshots).
  const { data: tend } = await svc.from('external_trends').select('id, platform, external_id, title, title_es, score, per_day, published_at')
    .eq('company_id', companyId).is('hidden_at', null).order('score', { ascending: false }).limit(60);
  const tIds = (tend ?? []).map((t: any) => t.id);
  const { data: snaps } = tIds.length
    ? await svc.from('trend_snapshots').select('trend_id, taken_on, per_day').in('trend_id', tIds).gte('taken_on', fechaMx(-10))
    : { data: [] as any[] };
  const pasadaPor = new Map<number, number>();
  for (const s of (snaps ?? []).sort((a: any, b: any) => b.taken_on.localeCompare(a.taken_on))) {
    if (s.taken_on <= fechaMx(-3) && !pasadaPor.has(s.trend_id) && s.per_day != null) pasadaPor.set(s.trend_id, Number(s.per_day));
  }
  const tendencias: (TendenciaModelo & { titulo: string })[] = (tend ?? []).map((t: any) => {
    const f: any = featPor.get(`externa|${t.platform}|${t.external_id}`);
    return {
      id: t.id, tema: f?.tema ?? null, formato: f?.formato ?? null, score: t.score, published_at: t.published_at,
      per_day: t.per_day == null ? null : Number(t.per_day), acel: aceleracion(t.per_day == null ? null : Number(t.per_day), pasadaPor.get(t.id) ?? null),
      titulo: String(t.title_es || t.title || '').replace(/\s+/g, ' ').slice(0, 140),
    };
  });
  const acelPorTema = new Map<string, number>();
  const acumula = new Map<string, number[]>();
  for (const t of tendencias) if (t.tema && t.acel != null) acumula.set(t.tema, [...(acumula.get(t.tema) ?? []), t.acel]);
  for (const [k, xs] of acumula) acelPorTema.set(k, xs.reduce((a, b) => a + b, 0) / xs.length);

  // Eventos: nacionales + de su ciudad, menos los ocultos.
  const [{ data: nac }, { data: ciu }, { data: ocultos }] = await Promise.all([
    svc.from('calendar_events').select('id, title, kind, scope, starts_on, ends_on, status, source_url').eq('scope', 'nacional')
      .gte('ends_on', hoy).lte('starts_on', horizonte),
    empresa?.city && empresa?.state
      ? svc.from('calendar_events').select('id, title, kind, scope, starts_on, ends_on, status, source_url, city').eq('scope', 'ciudad')
        .eq('state', empresa.state).ilike('city', empresa.city).gte('ends_on', hoy).lte('starts_on', horizonte)
      : Promise.resolve({ data: [] as any[] }),
    svc.from('company_event_hidden').select('event_id').eq('company_id', companyId),
  ]);
  const sinOcultos = new Set((ocultos ?? []).map((o: any) => o.event_id));
  const eventos = [...(nac ?? []), ...(ciu ?? [])].filter((e: any) => !sinOcultos.has(e.id)) as EventoModelo[];

  return { empresa, base, red, ambitoRed, redTiempo, tendencias, acelPorTema, eventos, conocimiento: conocimiento ?? [] };
}

type Datos = Awaited<ReturnType<typeof datosEmpresa>>;

function textoNegocio(d: Datos): string {
  return [
    `Giro: ${d.empresa?.industry === 'otro' && d.empresa.industry_other ? d.empresa.industry_other : (GIROS[d.empresa?.industry ?? ''] ?? 'sin definir')}`,
    `Ciudad: ${d.empresa?.city ? `${d.empresa.city}, ${d.empresa.state}` : 'sin definir'}`,
    ...d.conocimiento.map((k: any) => `- (${k.kind}) ${k.title}: ${String(k.body).replace(/\s+/g, ' ').slice(0, 300)}`),
  ].join('\n').slice(0, 6000);
}

function contextoCandidatos(d: Datos, manana: string, efectos: ReturnType<typeof calcularEfectos>): string {
  const dia = DIAS[new Date(`${manana}T12:00:00Z`).getUTCDay()];
  const ef = [...efectos.entries()].filter(([k, e]) => !k.startsWith('dow:') && e.n >= 3).sort((a, b) => b[1].efecto - a[1].efecto);
  const fmtEf = ([k, e]: [string, { n: number; media: number }]) => `${k.replace('tema:', 'tema ').replace('formato:', 'formato ').replace('gancho:', 'gancho ').replace('cta:', 'CTA ')} (índice medio ${Math.round(e.media)}, ${e.n} piezas)`;
  const mejores = [...d.base].filter((p) => p.indice != null && p.caption).sort((a, b) => (b.indice ?? 0) - (a.indice ?? 0)).slice(0, 5);
  return [
    `<negocio>\n${escaparDatos(textoNegocio(d))}\n</negocio>`,
    `<fecha_objetivo>${manana} (${dia})</fecha_objetivo>`,
    `<eventos_proximos>\n${d.eventos.map((e) => `- ${e.title} (${e.scope === 'ciudad' ? 'local' : 'nacional'}, ${e.starts_on} a ${e.ends_on}${e.status !== 'confirmado' ? ', por confirmar' : ''})`).join('\n') || '(sin eventos registrados)'}\n</eventos_proximos>`,
    `<tendencias>\n${escaparDatos(d.tendencias.slice(0, 12).map((t) => `- [${NOMBRE_TEMA[t.tema ?? ''] ?? 'sin tema'}] ${t.titulo}`).join('\n') || '(sin tendencias)')}\n</tendencias>`,
    `<lo_que_funciona>\nMejor: ${ef.slice(0, 5).map(fmtEf).join('; ') || 'aún sin datos'}\nPeor: ${ef.slice(-3).map(fmtEf).join('; ') || 'aún sin datos'}\nPublicaciones con mejor índice:\n${escaparDatos(mejores.map((p) => `- (${p.formato}) ${String(p.caption).replace(/\s+/g, ' ').slice(0, 160)}`).join('\n') || '(sin publicaciones medidas)')}\n</lo_que_funciona>`,
  ].join('\n');
}

// ── Calificación por código (la misma para ideas diarias y calendario) ──
function calificar(c: Candidato, fecha: string, d: Datos, efEmpresa: Map<string, Efecto>, efRed: Map<string, Efecto>) {
  const evento = d.eventos.find((e) => e.title === c.apoyo_evento) ?? null;
  const tieneCiudad = !!(d.empresa?.city && d.empresa?.state);
  const hayEventosCiudad = d.eventos.some((e) => e.scope === 'ciudad');
  const subs: Record<Componente, SubScore> = {
    industria: subscoreEfectos(c, efRed),
    empresa: subscoreEfectos(c, efEmpresa),
    tendencias: subscoreTendencias(c, d.tendencias),
    temporalidad: subscoreTemporalidad({ ...c, evento }, fecha, efEmpresa),
    geografico: subscoreGeografico({ evento }, fecha, tieneCiudad, hayEventosCiudad),
    aceleracion: subscoreAceleracion(c, d.acelPorTema),
  };
  return { subs, comb: combinar(subs), evento };
}

function probabilidades(c: Candidato, d: Datos): Record<string, number | null> {
  const probs: Record<string, number | null> = {};
  for (const m of METRICAS) probs[m] = probabilidad(c, d.base, m);
  return probs;
}

function evidencia(c: Candidato, fecha: string, d: Datos, efEmpresa: Map<string, Efecto>, efRed: Map<string, Efecto>, evento: EventoModelo | null, faltantes: Componente[]) {
  const efE = [...efEmpresa.entries()].filter(([k]) => k === `tema:${c.tema}` || k === `formato:${c.formato}`);
  const efR = [...efRed.entries()].filter(([k]) => k === `tema:${c.tema}` || k === `formato:${c.formato}`);
  const tMismas = d.tendencias.filter((t) => t.tema === c.tema && t.score != null);
  return {
    empresa: efE.length ? { n: Math.round(efE.reduce((a, [, e]) => a + e.n, 0) / efE.length), media: efE.reduce((a, [, e]) => a + e.media, 0) / efE.length } : null,
    red: efR.length ? { n: Math.round(efR.reduce((a, [, e]) => a + e.n, 0) / efR.length), media: efR.reduce((a, [, e]) => a + e.media, 0) / efR.length, ambito: d.ambitoRed } : null,
    tendencias: tMismas.length ? { n: tMismas.length, media: tMismas.slice(0, 3).reduce((a, t) => a + (t.score ?? 0), 0) / Math.min(3, tMismas.length) } : null,
    evento: evento ? { titulo: evento.title, dias: Math.max(0, Math.round((Date.parse(`${evento.starts_on}T12:00:00Z`) - Date.parse(`${fecha}T12:00:00Z`)) / 86_400_000)), local: evento.scope === 'ciudad', porConfirmar: evento.status !== 'confirmado' } : null,
    acelPct: d.acelPorTema.has(c.tema) ? Math.round((d.acelPorTema.get(c.tema) as number) * 100) : null,
    faltantes,
  };
}

// ── Modo diario: una corrida ───────────────────────────────────────
async function generarCorrida(svc: SupabaseClient, companyId: number, userId: string | null, forzar: boolean) {
  const inicio = Date.now();
  const hoy = fechaMx(), manana = fechaMx(1);
  const { data: previa } = await svc.from('predictive_runs').select('id, status, created_at').eq('company_id', companyId).eq('kind', 'diario').eq('run_date', hoy).maybeSingle();
  if (previa && !forzar && previa.status !== 'fallida') return { omitida: true, run_id: previa.id };
  let runId: number;
  if (previa) {
    runId = previa.id;
    await svc.from('predictive_ideas').delete().eq('run_id', runId).in('status', ['nueva', 'descartada']);
    await svc.from('predictive_runs').update({ status: 'generando', error: null, created_by: userId, finished_at: null }).eq('id', runId);
  } else {
    const { data: nueva, error } = await svc.from('predictive_runs').insert({ company_id: companyId, kind: 'diario', run_date: hoy, created_by: userId, weights: PESOS_PO }).select('id').single();
    if (error) throw error;
    runId = nueva.id;
  }
  const fallar = async (msg: string) => {
    await svc.from('predictive_runs').update({ status: 'fallida', error: msg.slice(0, 300), finished_at: new Date().toISOString(), duration_ms: Date.now() - inicio }).eq('id', runId);
    return { run_id: runId, error: msg };
  };

  const d = await datosEmpresa(svc, companyId, hoy);
  // Compuerta (RFC-001 §16.13): si la validación retroactiva no muestra que
  // el modelo le gane a adivinar, ninguna idea pasa de "experimental".
  const { data: modelo } = await svc.from('predictive_model_params').select('metrics').eq('company_id', companyId)
    .order('version', { ascending: false }).limit(1).maybeSingle();
  const senal = senalModelo(modelo?.metrics);
  const efEmpresa = calcularEfectos(d.base);
  const efRed = calcularEfectos(d.red);
  const { data: recientes } = await svc.from('predictive_ideas').select('title, status').eq('company_id', companyId)
    .gte('created_at', new Date(Date.now() - 14 * 86_400_000).toISOString());
  const contexto = contextoCandidatos(d, manana, efEmpresa);

  const r = await llamar(svc, companyId, { system: SISTEMA_CANDIDATOS, contenido: contexto, esquema: ESQUEMA_CANDIDATOS as any, maxSalida: 9000, userId });
  if ('error' in r) return await fallar(r.error);
  let costo = r.costo;
  const cands = validarCandidatos(r.texto, contexto, d.eventos.map((e) => e.title), (recientes ?? []).map((x: any) => x.title));
  if (cands.length < 5) return await fallar('La IA propuso muy pocas ideas válidas. Intenta de nuevo.');

  // Calificación por código.
  const calificados = cands.map((c) => {
    const { subs, comb, evento } = calificar(c, manana, d, efEmpresa, efRed);
    return { ...c, score: comb.score, nEffEmpresa: subs.empresa.nEff, _subs: subs, _comb: comb, _evento: evento } as Calificado & Record<string, any>;
  });
  // Las ideas que ya se mandaron al calendario conservan su lugar (rango).
  const { data: rangosUsados } = await svc.from('predictive_ideas').select('rank').eq('run_id', runId);
  const usados = new Set((rangosUsados ?? []).map((x: any) => x.rank));
  const rangos = Array.from({ length: 40 }, (_, i) => i + 1).filter((n) => !usados.has(n));
  const top = seleccionarTop(calificados, Math.min(20, rangos.length));

  const filas = top.map((c: any, i) => {
    const probs = probabilidades(c, d);
    const subsGuardar: Record<string, number | null> = {};
    for (const k of COMPONENTES) subsGuardar[k] = c._subs[k].valor;
    return {
      run_id: runId, company_id: companyId, rank: rangos[i], title: c.titulo, formato: c.formato, red: c.red, tema: c.tema,
      gancho: c.gancho, cta: c.cta, dificultad: c.dificultad,
      apoyo: c.apoyo_evento || c.apoyo_tendencia || null, resumen: c.resumen || null,
      subscores: subsGuardar, score: c.score,
      confianza: senal.con_senal ? confianza(c.nEffEmpresa, c._comb.faltantes.length, !!c.exploracion) : 'experimental',
      probs, exploracion: !!c.exploracion,
      reasons: razones(c, evidencia(c, manana, d, efEmpresa, efRed, c._evento, c._comb.faltantes)),
    };
  });
  const { data: insertadas, error: errIns } = await svc.from('predictive_ideas').insert(filas).select('id, rank, score');
  if (errIns) return await fallar(errIns.message);

  // "Publica esto mañana": la #1 se desarrolla de una vez.
  const mejor = (insertadas ?? []).sort((a: any, b: any) => b.score - a.score)[0];
  if (mejor && Date.now() - inicio < PRESUPUESTO_MS - 30_000) {
    const det = await desarrollar(svc, companyId, mejor.id, userId, d);
    if (det.costo) costo += det.costo;
  }

  // Resumen: emergentes, alertas, faltantes, score medio del top 5.
  const temasEmergentes = emergentes([
    ...d.tendencias.map((t) => ({ clave: t.tema ?? '', published_at: t.published_at })),
    ...d.redTiempo,
  ], hoy).slice(0, 6).map((e) => ({ ...e, nombre: NOMBRE_TEMA[e.clave] ?? e.clave, acelPct: d.acelPorTema.has(e.clave) ? Math.round((d.acelPorTema.get(e.clave) as number) * 100) : null }));
  const tendAcel = d.tendencias.filter((t) => t.acel != null && t.acel > 0).sort((a, b) => (b.acel ?? 0) - (a.acel ?? 0)).slice(0, 5)
    .map((t) => ({ id: t.id, titulo: t.titulo, acelPct: Math.round((t.acel ?? 0) * 100), tema: NOMBRE_TEMA[t.tema ?? ''] ?? null }));
  const faltantes = COMPONENTES.filter((k) => top.every((c: any) => c._subs[k].valor == null));
  const top5 = [...top].sort((a, b) => b.score - a.score).slice(0, 5);
  // Fechas automáticas calificadas para el giro (v64); si la IA falla, se muestran sin calificar.
  const rel = await relevanciaAlertas(svc, companyId, userId, d.empresa, alertas(d.eventos, hoy));
  costo += rel.costo;
  const summary = {
    fecha_objetivo: manana,
    emergentes: temasEmergentes, tendencias_acelerando: tendAcel,
    alertas: rel.alertas,
    faltantes,
    top5_media: top5.length ? Math.round(top5.reduce((a, c) => a + c.score, 0) / top5.length) : null,
    piezas_propias: d.base.filter((p) => p.indice != null).length, piezas_red: d.red.length, ambito_red: d.ambitoRed,
    tendencias: d.tendencias.length, eventos: d.eventos.length, candidatos: cands.length,
    ciudad: d.empresa?.city ? `${d.empresa.city}, ${d.empresa.state}` : null,
    senal,
  };
  await svc.from('predictive_runs').update({
    status: 'lista', summary, missing: faltantes, cost_usd: Math.round(costo * 1e6) / 1e6,
    duration_ms: Date.now() - inicio, finished_at: new Date().toISOString(),
  }).eq('id', runId);
  return { run_id: runId, ideas: filas.length };
}

async function desarrollar(svc: SupabaseClient, companyId: number, ideaId: number, userId: string | null, datos?: Datos) {
  const { data: idea } = await svc.from('predictive_ideas').select('*').eq('id', ideaId).eq('company_id', companyId).maybeSingle();
  if (!idea) return { error: 'No se encontró esa idea.', status: 404 } as const;
  if (idea.detail) return { detail: idea.detail, costo: 0 } as const;
  const d = datos ?? await datosEmpresa(svc, companyId, fechaMx());
  const negocio = textoNegocio(d);
  const descIdea = [
    `Título: ${idea.title}`, `Formato: ${idea.formato} · Red: ${idea.red} · Dificultad: ${idea.dificultad}`,
    `Tema: ${NOMBRE_TEMA[idea.tema] ?? idea.tema} · Gancho sugerido: ${idea.gancho} · CTA sugerido: ${idea.cta}`,
    idea.apoyo ? `Se apoya en: ${idea.apoyo}` : '', idea.resumen ? `Resumen: ${idea.resumen}` : '',
    idea.fecha ? `Se publica: ${idea.fecha}${idea.hora ? ` a las ${String(idea.hora).slice(0, 5)}` : ''}` : '',
    idea.objetivo ? `Objetivo principal: ${NOMBRE_OBJETIVO[idea.objetivo] ?? idea.objetivo}` : '',
    `Por qué se recomienda:\n${(idea.reasons ?? []).map((x: string) => `- ${x}`).join('\n')}`,
  ].filter(Boolean).join('\n');
  const contenido = `<idea>\n${escaparDatos(descIdea)}\n</idea>\n<negocio>\n${escaparDatos(negocio)}\n</negocio>`;
  const fuentes = `${negocio}\n${descIdea}`;
  let motivo = '', costo = 0;
  for (let intento = 0; intento < 2; intento++) {
    const extra = intento ? `\n<correccion>Tu respuesta anterior se rechazó (${escaparDatos(motivo)}). No uses cifras que no estén en <negocio> o <idea>; usa [dato].</correccion>` : '';
    const r = await llamar(svc, companyId, { system: SISTEMA_DETALLE, contenido: contenido + extra, esquema: ESQUEMA_DETALLE as any, maxSalida: 2500, userId });
    if ('error' in r) return { error: r.error, status: r.status, costo } as const;
    costo += r.costo;
    const v = validarDetalle(r.texto, fuentes);
    if (v.ok) {
      await svc.from('predictive_ideas').update({ detail: v.valor, recursos: v.valor.recursos.length ? v.valor.recursos : null }).eq('id', ideaId);
      return { detail: v.valor, costo } as const;
    }
    motivo = v.motivo;
  }
  return { error: 'No se pudo desarrollar la idea sin inventar datos. Intenta de nuevo.', status: 502, costo } as const;
}

// ── Modo contexto: eventos por ciudad ──────────────────────────────
async function buscarEventos(svc: SupabaseClient, ciudad: string, estado: string, companyId: number, userId: string | null) {
  const hoy = fechaMx();
  const r = await llamar(svc, companyId, {
    system: sistemaEventos(ciudad, estado, hoy), userId, maxSalida: 3000,
    contenido: `Busca eventos y temporadas de los próximos días para ${ciudad}, ${estado}.`,
    web: { maxUses: MAX_BUSQUEDAS_EVENTOS, city: ciudad, region: estado },
  });
  if ('error' in r) return { error: r.error, status: r.status };
  const eventos = validarEventos(r.texto, r.fuentes, hoy);
  let nuevos = 0;
  for (const e of eventos) {
    const { error } = await svc.from('calendar_events').insert({ scope: 'ciudad', city: ciudad, state: estado, ...e });
    if (!error) nuevos++;
    else if (error.code !== '23505') console.warn('[predictivo] evento', error.message);
  }
  return { encontrados: eventos.length, nuevos, fuentes: r.fuentes.length };
}

// ── Relevancia de las fechas automáticas por giro (v64) ─────────────
async function relevanciaAlertas(svc: SupabaseClient, companyId: number, userId: string | null, empresa: any, lista: Alerta[]) {
  const clave = claveGiro(empresa?.industry, empresa?.industry_other);
  if (!clave || !lista.length) return { alertas: lista, costo: 0 };
  const giro = String(empresa.industry === 'otro' ? empresa.industry_other : (GIROS[empresa.industry] ?? empresa.industry)).toLowerCase();
  const { data: hechas } = await svc.from('event_industry_relevance').select('event_id, relevancia, reason')
    .eq('giro', clave).in('event_id', lista.map((a) => a.evento_id));
  const mapa = new Map<number, { relevancia: any; por_que: string | null }>((hechas ?? []).map((h: any) => [h.event_id, { relevancia: h.relevancia, por_que: h.reason }]));
  const faltan = lista.filter((a) => !mapa.has(a.evento_id));
  let costo = 0;
  if (faltan.length) {
    const contenido = `<fechas>
${escaparDatos(faltan.map((a) => `id ${a.evento_id}: ${a.titulo} (${a.tipo}, ${a.alcance === 'ciudad' ? 'evento local' : 'nacional'})`).join('\n'))}
</fechas>`;
    const r = await llamar(svc, companyId, { system: sistemaRelevancia(giro), contenido, esquema: ESQUEMA_RELEVANCIA as any, maxSalida: 300 + 120 * faltan.length, userId });
    costo = r.costo ?? 0;
    if ('error' in r) console.warn('[predictivo] relevancia por giro', companyId, r.error);
    else {
      const v = validarRelevancia(r.texto, faltan.map((a) => a.evento_id));
      const filas = [...v].map(([id, x]) => ({ event_id: id, giro: clave, relevancia: x.relevancia, reason: x.por_que }));
      if (filas.length) {
        const { error } = await svc.from('event_industry_relevance').upsert(filas, { onConflict: 'event_id,giro', ignoreDuplicates: true });
        if (error) console.warn('[predictivo] guardar relevancia', error.message);
      }
      for (const [id, x] of v) mapa.set(id, x);
    }
  }
  return { alertas: lista.map((a) => (mapa.has(a.evento_id) ? { ...a, ...mapa.get(a.evento_id) } : a)), costo };
}

// ── Fechas por tema (v63) ──────────────────────────────────────────
async function buscarTema(svc: SupabaseClient, companyId: number, userId: string, tema: string) {
  const hace24 = new Date(Date.now() - 24 * 3600_000).toISOString();
  const hoy = fechaMx();
  const { data: recientes } = await svc.from('company_topic_searches').select('topic').eq('company_id', companyId).gte('created_at', hace24);
  // Mismo tema en menos de 24 h: se devuelve lo ya guardado, sin volver a cobrar.
  if ((recientes ?? []).some((r: any) => String(r.topic).toLowerCase() === tema.toLowerCase())) {
    const { count } = await svc.from('company_topic_events').select('id', { count: 'exact', head: true })
      .eq('company_id', companyId).ilike('topic', tema).is('hidden_at', null).gte('ends_on', hoy);
    return { ok: true, encontrados: count ?? 0, nuevos: 0, cache: true } as const;
  }
  if ((recientes ?? []).length >= BUSQUEDAS_TEMA_POR_DIA) {
    return { error: `Ya se hicieron ${BUSQUEDAS_TEMA_POR_DIA} búsquedas de temas hoy. Intenta mañana.`, status: 429 } as const;
  }
  const { data: emp } = await svc.from('companies').select('industry, industry_other, city, state').eq('id', companyId).maybeSingle();
  const giro = emp?.industry === 'otro' && emp.industry_other ? emp.industry_other : (GIROS[emp?.industry ?? ''] ?? 'negocios locales');
  const ciudad = emp?.city ? `${emp.city}${emp.state ? `, ${emp.state}` : ''}` : 'México';
  const r = await llamar(svc, companyId, {
    system: sistemaTema(String(giro).toLowerCase(), ciudad, hoy), userId, maxSalida: 3000,
    contenido: `<tema>${escaparDatos(tema)}</tema>
Busca fechas próximas relacionadas con este tema que le sirvan a este negocio.`,
    web: { maxUses: MAX_BUSQUEDAS_TEMA, city: emp?.city ?? null, region: emp?.state ?? null },
  });
  if ('error' in r) return { error: r.error, status: r.status } as const;
  const fechas = validarFechasTema(r.texto, r.fuentes, hoy, zonaDeEstado(emp?.state));
  let nuevos = 0;
  for (const f of fechas) {
    const { error } = await svc.from('company_topic_events').insert({ company_id: companyId, topic: tema, created_by: userId, ...f });
    if (!error) nuevos++;
    else if (error.code !== '23505') console.warn('[predictivo] fecha tema', error.message);
  }
  await svc.from('company_topic_searches').insert({ company_id: companyId, topic: tema, found: fechas.length, created_by: userId });
  return { ok: true, encontrados: fechas.length, nuevos, cache: false } as const;
}

// ── Hora de las fechas por tema guardadas antes de v66 ─────────────
async function completarHoras(svc: SupabaseClient, companyId: number, userId: string) {
  const hoy = fechaMx();
  const { data: pend } = await svc.from('company_topic_events').select('id, title, starts_on, alcance, source_url')
    .eq('company_id', companyId).eq('hora_revisada', false).is('hidden_at', null).gte('ends_on', hoy).order('starts_on').limit(MAX_HORAS_POR_LOTE);
  if (!pend?.length) return { ok: true, revisadas: 0, con_hora: 0 } as const;
  // Se marcan antes de llamar a la IA: otra pestaña no las vuelve a cobrar.
  const { data: tomadas } = await svc.from('company_topic_events').update({ hora_revisada: true })
    .in('id', pend.map((e: any) => e.id)).eq('hora_revisada', false).select('id');
  const ids = new Set((tomadas ?? []).map((x: any) => x.id));
  const lote = pend.filter((e: any) => ids.has(e.id));
  if (!lote.length) return { ok: true, revisadas: 0, con_hora: 0 } as const;
  const { data: emp } = await svc.from('companies').select('city, state').eq('id', companyId).maybeSingle();
  const lista = lote.map((e: any) => `id ${e.id}: ${e.title} — ${e.starts_on} — fuente: ${e.source_url}`).join('\n');
  const r = await llamar(svc, companyId, {
    system: sistemaHoras(hoy), userId, maxSalida: 1200,
    contenido: `<eventos>\n${escaparDatos(lista)}\n</eventos>`,
    web: { maxUses: Math.min(5, lote.length), city: emp?.city ?? null, region: emp?.state ?? null },
  });
  if ('error' in r) {
    // Si la IA falló, se dejan para el siguiente intento.
    await svc.from('company_topic_events').update({ hora_revisada: false }).in('id', lote.map((e: any) => e.id));
    return { error: r.error, status: r.status } as const;
  }
  const horas = validarHoras(r.texto, lote, zonaDeEstado(emp?.state));
  for (const [id, h] of horas) {
    const e = lote.find((x: any) => x.id === id);
    const { error } = await svc.from('company_topic_events').update({ starts_time: h.hora, source_time_zone: h.zona, ...(e && h.fecha !== e.starts_on ? { starts_on: h.fecha } : {}) }).eq('id', id);
    if (error) console.warn('[predictivo] hora', id, error.message);
  }
  return { ok: true, revisadas: lote.length, con_hora: horas.size } as const;
}

async function eventosTodasLasCiudades(svc: SupabaseClient, inicio: number) {
  const { data: empresas } = await svc.from('companies').select('id, city, state').eq('active', true).not('city', 'is', null).not('state', 'is', null).order('id');
  const ciudades = new Map<string, { city: string; state: string; companyId: number }>();
  for (const e of empresas ?? []) {
    const k = `${String(e.city).toLowerCase()}|${e.state}`;
    if (!ciudades.has(k)) ciudades.set(k, { city: e.city, state: e.state, companyId: e.id });  // paga la primera empresa de la ciudad
  }
  const resultados = [];
  for (const c of ciudades.values()) {
    if (Date.now() - inicio > PRESUPUESTO_MS) break;
    resultados.push({ ciudad: c.city, ...(await buscarEventos(svc, c.city, c.state, c.companyId, null)) });
  }
  return resultados;
}

// ── Modo evaluar: emparejar y medir (v53, RFC-001 §16.6.1) ─────────
const textoIdea = (i: any) => [i.title, i.detail?.gancho, i.detail?.copy].filter(Boolean).join(' ');

async function evaluarEmpresa(svc: SupabaseClient, companyId: number, soloIdea?: number) {
  const hoy = fechaMx();
  let q = svc.from('predictive_ideas').select('id, title, formato, red, score, probs, detail, status, activity_id')
    .eq('company_id', companyId).in('status', ['publicar', 'publicada']).not('activity_id', 'is', null);
  if (soloIdea) q = q.eq('id', soloIdea);
  const { data: ideas } = await q;
  if (!ideas?.length) return { ideas: 0 };
  const ids = ideas.map((i: any) => i.id);
  const [{ data: outs }, { data: acts }, { data: usadasFilas }, { base }] = await Promise.all([
    svc.from('predictive_outcomes').select('*').in('idea_id', ids),
    svc.from('actividades').select('id, fecha, deleted_at').in('id', ideas.map((i: any) => i.activity_id)),
    svc.from('predictive_outcomes').select('channel, media_id').eq('company_id', companyId).not('media_id', 'is', null),
    piezasEmpresa(svc, companyId),
  ]);
  const outPor = new Map((outs ?? []).map((o: any) => [o.idea_id, o]));
  const actPor = new Map((acts ?? []).map((a: any) => [a.id, a]));
  const usadas = new Set((usadasFilas ?? []).map((u: any) => u.media_id));
  const pubs: Publicacion[] = base.map((p) => ({ media_id: p.media_id, channel: p.red, formato: p.formato, published_at: p.published_at, caption: p.caption, permalink: p.permalink }));
  const piezaPor = new Map(base.map((p) => [p.media_id, p]));
  const cuenta = { emparejadas: 0, sugeridas: 0, medidas_48h: 0, medidas_7d: 0 };
  const ahora = new Date().toISOString();

  for (const idea of ideas as any[]) {
    const o: any = outPor.get(idea.id);
    if (o?.estado === 'no_publicada' || o?.estado === 'medido_7d') continue;
    const congelada = { predicted_score: o?.predicted_score ?? idea.score, predicted_probs: o?.predicted_probs && Object.keys(o.predicted_probs).length ? o.predicted_probs : (idea.probs ?? {}) };

    // 1. Emparejar
    if (!o?.media_id) {
      const act: any = actPor.get(idea.activity_id);
      if (!act || act.deleted_at || !act.fecha || hoy < act.fecha) continue;
      const cands = candidatasPara({ red: idea.red, formato: idea.formato, fecha: act.fecha, texto: textoIdea(idea) }, pubs, usadas);
      const dec = decidir(cands);
      const filaBase = { idea_id: idea.id, company_id: companyId, ...congelada, updated_at: ahora };
      if (dec.metodo === 'auto') {
        const { error } = await svc.from('predictive_outcomes').upsert({
          ...filaBase, channel: idea.red, media_id: dec.elegida.media_id, published_at: dec.elegida.published_at, similitud: dec.elegida.similitud,
          match_method: 'auto', estado: 'confirmado', candidatos: [],
        }, { onConflict: 'idea_id' });
        if (error) { console.warn('[predictivo] emparejar', error.message); continue; }
        await svc.from('predictive_ideas').update({ status: 'publicada' }).eq('id', idea.id);
        usadas.add(dec.elegida.media_id);
        cuenta.emparejadas++;
        Object.assign(idea, { _media: dec.elegida.media_id });
      } else {
        const estado = dec.metodo === 'sugerido' ? 'sugerido' : (ventanaCerrada(act.fecha, hoy) ? 'sin_coincidencia' : 'pendiente');
        await svc.from('predictive_outcomes').upsert({ ...filaBase, candidatos: dec.metodo === 'sugerido' ? dec.candidatas : [], estado }, { onConflict: 'idea_id' });
        if (estado === 'sugerido') cuenta.sugeridas++;
        continue;
      }
    }

    // 2. Medir con la misma vara del índice v40
    const mediaId = o?.media_id ?? idea._media;
    const p: any = piezaPor.get(mediaId);
    if (!p?.published_at) continue;
    const edadH = (Date.now() - Date.parse(p.published_at)) / 3600_000;
    const cambios: Record<string, unknown> = {};
    if (edadH >= 48 && o?.indice_48h == null && p.indice != null) {
      Object.assign(cambios, { indice_48h: p.indice, estado: 'medido_48h' });
      cuenta.medidas_48h++;
    }
    if (edadH >= 168 && p.indice != null) {
      Object.assign(cambios, {
        indice_7d: p.indice, precision_pct: precisionPieza(congelada.predicted_score, p.indice),
        hits: aciertos(congelada.predicted_probs, p.supera ?? {}), actual: { metrics: p.metrics, supera: p.supera ?? {} },
        estado: 'medido_7d', evaluated_at: ahora,
      });
      cuenta.medidas_7d++;
    }
    if (Object.keys(cambios).length) await svc.from('predictive_outcomes').update({ ...cambios, updated_at: ahora }).eq('idea_id', idea.id);
  }
  return { ideas: ideas.length, ...cuenta };
}

async function evaluarTodas(svc: SupabaseClient, inicio: number) {
  const { data: filas } = await svc.from('predictive_ideas').select('company_id').in('status', ['publicar', 'publicada']).not('activity_id', 'is', null);
  const resultados = [];
  for (const c of [...new Set((filas ?? []).map((f: any) => f.company_id))]) {
    if (Date.now() - inicio > PRESUPUESTO_MS) { resultados.push({ company_id: c, pendiente: true }); continue; }
    try { resultados.push({ company_id: c, ...(await evaluarEmpresa(svc, c)) }); }
    catch (e) { resultados.push({ company_id: c, error: (e as Error).message }); }
  }
  return resultados;
}

// ── Modo ajustar: validación retroactiva (v53, RFC-001 §16.6.2) ────
// Fase A (C8): se mide y se guarda; los pesos y k de producción no cambian
// todavía (el ajuste automático es la fase C, C7).
async function ajustarEmpresa(svc: SupabaseClient, companyId: number) {
  const { base } = await piezasEmpresa(svc, companyId);
  const { mejor, todos } = elegirK(base);
  const { data: previa } = await svc.from('predictive_model_params').select('version, metrics').eq('company_id', companyId)
    .order('version', { ascending: false }).limit(1).maybeSingle();
  const m: any = previa?.metrics ?? {};
  const cambio = !previa || m.n !== mejor.n || m.mae !== mejor.mae || m.k_sugerido !== mejor.k || m.mae_base == null;
  if (!cambio) return { sin_cambios: true, n: mejor.n };
  const version = (previa?.version ?? 0) + 1;
  const { error } = await svc.from('predictive_model_params').insert({
    company_id: companyId, version, weights: PESOS_PO,
    params: { k: 5, sesgo: 0, residuos: mejor.residuos },
    metrics: {
      origen: 'retroactivo', n: mejor.n, mae: mejor.mae, mae_base: mejor.maeBase, precision: mejor.precision, brier: mejor.brier, direccional: mejor.direccional,
      k_sugerido: mejor.k, rejilla: todos.map((r) => ({ k: r.k, mae: r.mae })),
      componentes: ['empresa', 'temporalidad'], fecha: fechaMx(),
    },
  });
  if (error) throw error;
  return { version, n: mejor.n, precision: mejor.precision, k_sugerido: mejor.k };
}

async function ajustarTodas(svc: SupabaseClient, inicio: number) {
  const { data: conPiezas } = await svc.from('meta_content_insights').select('company_id')
    .gte('published_at', new Date(Date.now() - DIAS_HISTORIA * 86_400_000).toISOString());
  const resultados = [];
  for (const c of [...new Set((conPiezas ?? []).map((p: any) => p.company_id))]) {
    if (Date.now() - inicio > PRESUPUESTO_MS) break;
    try { resultados.push({ company_id: c, ...(await ajustarEmpresa(svc, c)) }); }
    catch (e) { resultados.push({ company_id: c, error: (e as Error).message }); }
  }
  return resultados;
}

// ── Idea → actividad (ideas diarias y calendario) ──────────────────
async function crearActividad(svc: SupabaseClient, companyId: number, idea: any, fecha: string, asignado: string | null, userId: string) {
  const det = idea.detail;
  const descripcion = [
    `🔮 Idea de Contenido Predictivo (score ${idea.score}${idea.objetivo ? ` · objetivo: ${NOMBRE_OBJETIVO[idea.objetivo] ?? idea.objetivo}` : ''}${idea.hora ? ` · hora sugerida: ${String(idea.hora).slice(0, 5)}` : ''}). ${idea.resumen ?? ''}`.trim(),
    det ? `Gancho: ${det.gancho}\n\nGuion:\n${det.guion.map((g: string, i: number) => `${i + 1}. ${g}`).join('\n')}\n\nTexto en pantalla: ${det.texto_pantalla.join(' / ')}\n\nCopy:\n${det.copy}\n\nCTA: ${det.cta}\nHashtags: ${det.hashtags.join(' ')}\nObjetivo: ${det.objetivo}${det.recursos?.length ? `\n\nRecursos necesarios:\n${det.recursos.map((r: string) => `- ${r}`).join('\n')}` : ''}` : '',
    `Por qué:\n${(idea.reasons ?? []).map((x: string) => `- ${x}`).join('\n')}`,
  ].filter(Boolean).join('\n\n').slice(0, 8000);
  const { data: act, error } = await svc.from('actividades').insert({
    company_id: companyId, titulo: idea.title.slice(0, 200), canal: idea.red, descripcion, fecha, status: 'pendiente',
    progress_pct: 0, color: COLOR_CANAL[idea.red] ?? '#6366f1', assigned_to: asignado, predictive_idea_id: idea.id,
  }).select('id').single();
  if (error) throw error;
  await svc.from('predictive_ideas').update({ status: 'publicar', activity_id: act.id, decided_by: userId, decided_at: new Date().toISOString() }).eq('id', idea.id);
  return act.id as number;
}

// ── 🔮 Predictive Calendar (v54, RFC-001 fase B) ────────────────────
// La petición solo encola; el worker avanza por pasos idempotentes
// (candidatos por bloque de 7 días → asignación → guiones de la primera
// semana) guardando el avance en progress. Un mes nunca choca con los 150 s.
const DIAS_GUION_INMEDIATO = 7;
const MAX_CALENDARIOS_DIA = 3;
const MAX_ERRORES = 3;
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

async function encolarCalendario(svc: SupabaseClient, companyId: number, userId: string | null, horizon: number, inicio: string, trigger: 'manual' | 'cron') {
  const { data: ajustes } = await svc.from('predictive_settings').select('piezas_por_dia').eq('company_id', companyId).maybeSingle();
  const porDia = Math.min(2, Math.max(1, Number(ajustes?.piezas_por_dia ?? 1)));
  const { data, error } = await svc.from('predictive_runs').insert({
    company_id: companyId, kind: 'calendario', run_date: fechaMx(), status: 'en_cola', horizon_days: horizon,
    period_start: inicio, period_end: sumarDias(inicio, horizon - 1), created_by: userId, weights: PESOS_PO, step: 'candidatos',
    progress: { por_dia: porDia, trigger, bloque: 0, pool: [], costo: 0, errores: 0, intentos: {} },
  }).select('id').single();
  if (error) throw error;
  return data.id as number;
}

async function objetivoCampanaActiva(svc: SupabaseClient, companyId: number, fecha: string) {
  const { data } = await svc.from('campaigns').select('objective, start_date, end_date').eq('company_id', companyId).eq('status', 'activa');
  const vigente = (data ?? []).find((c: any) => (!c.start_date || c.start_date <= fecha) && (!c.end_date || c.end_date >= fecha) && c.objective);
  return vigente?.objective ?? null;
}

/** Guarda el avance. `sigue` renueva el candado (el mismo worker continúa);
 *  si no, lo suelta para que el siguiente minuto retome la corrida. */
async function guardarAvance(svc: SupabaseClient, runId: number, campos: Record<string, unknown>, prog: any, sigue = false) {
  const { lock_until: _l, ...resto } = prog;
  const progress = sigue ? { ...resto, lock_until: new Date(Date.now() + 3 * 60_000).toISOString() } : resto;
  await svc.from('predictive_runs').update({ ...campos, progress }).eq('id', runId);
}

async function notificar(svc: SupabaseClient, companyId: number, mensaje: string) {
  const { data: miembros } = await svc.from('company_memberships').select('user_id').eq('company_id', companyId).eq('active', true).in('role', ['company_admin', 'director']);
  const filas = (miembros ?? []).map((m: any) => ({ company_id: companyId, recipient_id: m.user_id, message: mensaje }));
  if (filas.length) await svc.from('notifications').insert(filas);
}

/** Avanza un calendario lo más posible dentro del presupuesto. */
async function pasoCalendario(svc: SupabaseClient, run: any, inicio: number) {
  const companyId = run.company_id as number;
  const prog = { ...(run.progress ?? {}) } as any;
  prog.intentos ??= {}; prog.pool ??= []; prog.costo ??= 0; prog.errores ??= 0;
  const userId = run.created_by ?? null;
  const porDia = Number(prog.por_dia ?? 1);
  const dias = diasPeriodo(run.period_start, run.horizon_days);
  const bls = bloques(dias);
  const fallar = async (msg: string) => {
    await guardarAvance(svc, run.id, { status: 'fallida', error: msg.slice(0, 300), finished_at: new Date().toISOString(), cost_usd: Math.round(prog.costo * 1e6) / 1e6 }, prog);
    if (prog.trigger === 'cron') await notificar(svc, companyId, `🔮 No se pudo generar el calendario predictivo de la semana: ${msg}`);
  };
  const quedaTiempo = (ms: number) => Date.now() - inicio < PRESUPUESTO_MS - ms;

  const d = await datosEmpresa(svc, companyId, fechaMx());
  const efEmpresa = calcularEfectos(d.base);
  const efRed = calcularEfectos(d.red);
  let step: string = run.step ?? 'candidatos';

  // 1. Candidatos por bloque (una llamada a la IA por bloque de 7 días).
  if (step === 'candidatos') {
    const fPpal = formatoPrincipal(d.base);
    const mezcla = mezclaSemanal(await objetivoCampanaActiva(svc, companyId, run.period_start));
    const { data: recientes } = await svc.from('predictive_ideas').select('title').eq('company_id', companyId)
      .gte('created_at', new Date(Date.now() - 14 * 86_400_000).toISOString());
    while (prog.bloque < bls.length) {
      if (!quedaTiempo(40_000)) { await guardarAvance(svc, run.id, { step }, prog); return; }
      const b = prog.bloque, diasB = bls[b];
      const exp: Experimento | null = diasB.length * porDia >= 5 ? experimentoDe(diasB[0], fPpal, d.base) : null;
      const cuota = cuotas(mezcla, diasB.length * porDia);
      const contexto = contextoCandidatos(d, diasB[0], efEmpresa) + `\n<plan>\n${escaparDatos(planBloque(diasB, porDia, cuota, d.eventos, exp))}\n</plan>`;
      const r = await llamar(svc, companyId, { system: SISTEMA_CALENDARIO, contenido: contexto, esquema: ESQUEMA_CANDIDATOS as any, maxSalida: 9000, userId });
      if ('error' in r) {
        if (r.status === 402 || r.status === 503) return await fallar(r.error);
        prog.errores++;
        if (prog.errores >= MAX_ERRORES) return await fallar(r.error);
        await guardarAvance(svc, run.id, { step }, prog); return;
      }
      prog.costo += r.costo;
      const previos = [...(recientes ?? []).map((x: any) => x.title), ...prog.pool.flatMap((p: any) => p.cands.map((c: any) => c.titulo))];
      const cands = validarCandidatos(r.texto, contexto, d.eventos.map((e) => e.title), previos);
      if (cands.length < Math.min(3, diasB.length * porDia)) {
        prog.errores++;
        if (prog.errores >= MAX_ERRORES) return await fallar('La IA propuso muy pocas ideas válidas. Intenta de nuevo.');
        await guardarAvance(svc, run.id, { step }, prog); return;
      }
      prog.pool.push({ bloque: b, exp, cuota, cands });
      prog.bloque = b + 1;
      await guardarAvance(svc, run.id, { step }, prog, true);
    }
    step = 'asignar';
  }

  // 2. Asignación idea × día (código).
  if (step === 'asignar') {
    const { data: modelo } = await svc.from('predictive_model_params').select('metrics').eq('company_id', companyId)
      .order('version', { ascending: false }).limit(1).maybeSingle();
    const senal = senalModelo(modelo?.metrics);
    await svc.from('predictive_ideas').delete().eq('run_id', run.id);       // idempotente si se repite el paso
    const filas: any[] = [];
    let rank = 1;
    for (const bloque of prog.pool) {
      const diasB = bls[bloque.bloque];
      const cc: CandidatoCal[] = bloque.cands.map((c: Candidato) => ({ ...c, objetivo: objetivoDe(c), evento: d.eventos.find((e) => e.title === c.apoyo_evento) ?? null }));
      const cache = new Map<string, ReturnType<typeof calificar>>();
      const cal = (i: number, f: string) => { const k = `${i}|${f}`; if (!cache.has(k)) cache.set(k, calificar(cc[i], f, d, efEmpresa, efRed)); return cache.get(k)!; };
      const asign = asignar(cc, diasB, porDia, bloque.cuota, (i, f) => cal(i, f).comb.score, bloque.exp);
      for (const a of asign) {
        const c = cc[a.idx];
        const { subs, comb, evento } = cal(a.idx, a.fecha);
        const exp: Experimento | null = bloque.exp;
        const hora = exp?.variable === 'franja' && a.experimento ? HORAS_FRANJA[a.experimento === 'a' ? exp.a : exp.b] : horaHabitual(d.base, c.red, c.formato);
        const subsGuardar: Record<string, number | null> = {};
        for (const k of COMPONENTES) subsGuardar[k] = subs[k].valor;
        filas.push({
          run_id: run.id, company_id: companyId, rank: rank++, title: c.titulo, formato: c.formato, red: c.red, tema: c.tema,
          gancho: c.gancho, cta: c.cta, dificultad: c.dificultad, apoyo: c.apoyo_evento || c.apoyo_tendencia || null, resumen: c.resumen || null,
          subscores: subsGuardar, score: comb.score,
          confianza: senal.con_senal ? confianza(subs.empresa.nEff, comb.faltantes.length, false) : 'experimental',
          probs: probabilidades(c, d), exploracion: !!a.experimento,
          fecha: a.fecha, hora, objetivo: c.objetivo,
          reasons: [...razonesCalendario(c, a.fecha, exp, a.experimento, senal.con_senal), ...razones(c, evidencia(c, a.fecha, d, efEmpresa, efRed, evento, comb.faltantes))],
        });
      }
    }
    if (!filas.length) return await fallar('No se pudo armar el calendario con las ideas propuestas.');
    const { error } = await svc.from('predictive_ideas').insert(filas);
    if (error) return await fallar(error.message);
    const faltantes = COMPONENTES.filter((k) => filas.every((f) => f.subscores[k] == null));
    const summary = {
      tipo: 'calendario', senal, por_dia: porDia, piezas: filas.length, dias: dias.length, faltantes,
      experimentos: prog.pool.filter((p: any) => p.exp).map((p: any) => ({
        bloque: p.bloque, inicio: bls[p.bloque][0], fin: bls[p.bloque][bls[p.bloque].length - 1], ...p.exp,
        piezas: filas.filter((f) => f.exploracion && f.fecha >= bls[p.bloque][0] && f.fecha <= bls[p.bloque][bls[p.bloque].length - 1]).length,
      })),
      objetivos: Object.fromEntries(['engagement', 'mensajes', 'alcance', 'comunidad'].map((g) => [g, filas.filter((f) => grupoObjetivo(f.objetivo) === g).length])),
      piezas_propias: d.base.filter((p) => p.indice != null).length, eventos: d.eventos.filter((e) => e.ends_on >= dias[0] && e.starts_on <= dias[dias.length - 1]).length,
    };
    step = 'detalle';
    await guardarAvance(svc, run.id, { step, summary }, prog, true);
  }

  // 3. Guiones de la primera semana (el resto, al abrir cada pieza).
  if (step === 'detalle') {
    const limite = sumarDias(run.period_start, DIAS_GUION_INMEDIATO);
    const { data: pendientes } = await svc.from('predictive_ideas').select('id').eq('run_id', run.id).is('detail', null)
      .lt('fecha', limite).order('fecha').order('rank');
    for (const p of (pendientes ?? []).filter((x: any) => (prog.intentos[x.id] ?? 0) < 2)) {
      if (!quedaTiempo(25_000)) { await guardarAvance(svc, run.id, { step }, prog); return; }
      const r = await desarrollar(svc, companyId, p.id, userId, d);
      if ('costo' in r && r.costo) prog.costo += r.costo;
      if ('error' in r) {
        prog.intentos[p.id] = (prog.intentos[p.id] ?? 0) + 1;
        if (r.status === 402 || r.status === 503) break;      // sin presupuesto: el resto se genera al abrirlas
      }
      await guardarAvance(svc, run.id, { step }, prog, true);
    }
    await guardarAvance(svc, run.id, {
      step: 'lista', status: 'lista', finished_at: new Date().toISOString(),
      duration_ms: Date.now() - Date.parse(run.created_at), cost_usd: Math.round(prog.costo * 1e6) / 1e6,
    }, prog);
    if (prog.trigger === 'cron') await notificar(svc, companyId, `🔮 Tu calendario predictivo del ${run.period_start} al ${run.period_end} está listo para revisar en Calendario.`);
  }
}

async function trabajar(svc: SupabaseClient, inicio: number) {
  const hechos: number[] = [];
  while (Date.now() - inicio < PRESUPUESTO_MS - 40_000) {
    const { data: runs, error } = await svc.rpc('predictive_claim_run');
    if (error) { console.warn('[predictivo] claim', error.message); break; }
    const run = (runs ?? [])[0];
    if (!run || hechos.includes(run.id)) break;
    hechos.push(run.id);
    try { await pasoCalendario(svc, run, inicio); }
    catch (e) {
      console.error('[predictivo] calendario', run.id, (e as Error).message);
      const prog = { ...(run.progress ?? {}), errores: Number(run.progress?.errores ?? 0) + 1 };
      await guardarAvance(svc, run.id, prog.errores >= MAX_ERRORES ? { status: 'fallida', error: (e as Error).message.slice(0, 300), finished_at: new Date().toISOString() } : {}, prog);
    }
  }
  return hechos;
}

async function semanal(svc: SupabaseClient, inicio: number) {
  const { data: activas } = await svc.from('predictive_settings').select('company_id').eq('auto_semanal', true);
  const lunes = lunesSiguiente(fechaMx());
  const encoladas = [];
  for (const a of activas ?? []) {
    const { data: ya } = await svc.from('predictive_runs').select('id').eq('company_id', a.company_id).eq('kind', 'calendario')
      .eq('period_start', lunes).neq('status', 'fallida').limit(1);
    if (ya?.length) continue;
    encoladas.push(await encolarCalendario(svc, a.company_id, null, 7, lunes, 'cron'));
  }
  return { encoladas, trabajadas: await trabajar(svc, inicio) };
}

/** Otra idea para el mismo día, del mismo bloque, sin volver a llamar a la IA. */
async function regenerarDia(svc: SupabaseClient, companyId: number, ideaId: number) {
  const { data: idea } = await svc.from('predictive_ideas').select('id, run_id, fecha, hora, rank, objetivo, status, exploracion').eq('id', ideaId).eq('company_id', companyId).maybeSingle();
  if (!idea?.fecha) return { error: 'No se encontró esa pieza del calendario.', status: 404 };
  if (idea.status !== 'nueva') return { error: 'Esa pieza ya se decidió.', status: 409 };
  const { data: run } = await svc.from('predictive_runs').select('id, kind, status, period_start, horizon_days, progress, summary').eq('id', idea.run_id).maybeSingle();
  if (run?.kind !== 'calendario' || run.status !== 'lista') return { error: 'Ese calendario no se puede modificar.', status: 409 };
  const bloque = (run.progress?.pool ?? []).find((p: any) => {
    const b = bloques(diasPeriodo(run.period_start, run.horizon_days))[p.bloque] ?? [];
    return b.includes(idea.fecha);
  });
  const { data: hermanas } = await svc.from('predictive_ideas').select('title, fecha, tema').eq('run_id', run.id);
  const usados = new Set((hermanas ?? []).map((h: any) => h.title));
  const d = await datosEmpresa(svc, companyId, fechaMx());
  const efEmpresa = calcularEfectos(d.base), efRed = calcularEfectos(d.red);
  const vecinos = new Set((hermanas ?? []).filter((h: any) => h.fecha === sumarDias(idea.fecha, -1) || h.fecha === sumarDias(idea.fecha, 1)).map((h: any) => h.tema));
  const opciones = ((bloque?.cands ?? []) as Candidato[])
    .filter((c) => !usados.has(c.titulo))
    .map((c) => ({ c: { ...c, objetivo: objetivoDe(c), evento: d.eventos.find((e) => e.title === c.apoyo_evento) ?? null } as CandidatoCal }))
    .filter(({ c }) => enVentanaEvento(idea.fecha, c.evento) && !vecinos.has(c.tema))
    .map(({ c }) => ({ c, cal: calificar(c, idea.fecha, d, efEmpresa, efRed) }))
    .sort((a, b) => Number(grupoObjetivo(b.c.objetivo) === grupoObjetivo(idea.objetivo ?? '')) - Number(grupoObjetivo(a.c.objetivo) === grupoObjetivo(idea.objetivo ?? '')) || b.cal.comb.score - a.cal.comb.score);
  const mejor = opciones[0];
  if (!mejor) return { error: 'No quedan ideas alternativas para ese día. Genera el calendario de nuevo.', status: 409 };
  const { c, cal: { subs, comb, evento } } = mejor;
  const senal = run.summary?.senal ?? { con_senal: false };
  const subsGuardar: Record<string, number | null> = {};
  for (const k of COMPONENTES) subsGuardar[k] = subs[k].valor;
  const cambios = {
    title: c.titulo, formato: c.formato, red: c.red, tema: c.tema, gancho: c.gancho, cta: c.cta, dificultad: c.dificultad,
    apoyo: c.apoyo_evento || c.apoyo_tendencia || null, resumen: c.resumen || null, subscores: subsGuardar, score: comb.score,
    confianza: senal.con_senal ? confianza(subs.empresa.nEff, comb.faltantes.length, false) : 'experimental',
    probs: probabilidades(c, d), exploracion: false, objetivo: c.objetivo, hora: horaHabitual(d.base, c.red, c.formato),
    detail: null, recursos: null,
    reasons: [...razonesCalendario(c, idea.fecha, null, undefined, !!senal.con_senal), ...razones(c, evidencia(c, idea.fecha, d, efEmpresa, efRed, evento, comb.faltantes))],
  };
  const { error } = await svc.from('predictive_ideas').update(cambios).eq('id', idea.id);
  if (error) throw error;
  return { ok: true };
}

// ── Servidor ───────────────────────────────────────────────────────
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method Not Allowed' }, 405);
  const inicio = Date.now();
  const svc = createClient(SUPABASE_URL, SERVICE_ROLE);
  const body = await req.json().catch(() => ({}));
  const sinIA = ['evaluar', 'ajustar'].includes(body.modo) || ['confirmar_publicacion', 'aceptar', 'regenerar_dia'].includes(body.action);
  if (!ANTHROPIC_KEY && !sinIA) return json({ error: 'La IA no está configurada' }, 503);

  const secreto = req.headers.get('x-cron-secret');
  if (secreto) {
    const { data: ok } = await svc.rpc('cron_secret_ok', { p_secret: secreto });
    if (ok !== true) return json({ error: 'No autorizado' }, 401);
    try {
      if (body.modo === 'features') return json({ ok: true, ...(await etiquetar(svc, inicio)) });
      if (body.modo === 'contexto') return json({ ok: true, ciudades: await eventosTodasLasCiudades(svc, inicio) });
      if (body.modo === 'evaluar') {
        const resultados = await evaluarTodas(svc, inicio);
        console.log('[predictivo] evaluar', JSON.stringify(resultados));
        return json({ ok: true, resultados });
      }
      if (body.modo === 'worker') return json({ ok: true, trabajadas: await trabajar(svc, inicio) });
      if (body.modo === 'semanal') {
        const r = await semanal(svc, inicio);
        console.log('[predictivo] semanal', JSON.stringify(r));
        return json({ ok: true, ...r });
      }
      if (body.modo === 'ajustar') {
        const resultados = await ajustarTodas(svc, inicio);
        console.log('[predictivo] ajustar', JSON.stringify(resultados));
        return json({ ok: true, resultados });
      }
      if (body.modo === 'diario') {
        const { data: conPiezas } = await svc.from('meta_content_insights').select('company_id')
          .gte('published_at', new Date(Date.now() - DIAS_HISTORIA * 86_400_000).toISOString());
        const { data: activas } = await svc.from('companies').select('id').eq('active', true);
        const activasSet = new Set((activas ?? []).map((c: any) => c.id));
        const empresas = [...new Set((conPiezas ?? []).map((p: any) => p.company_id))].filter((c) => activasSet.has(c));
        const resultados = [];
        for (const c of empresas) {
          if (Date.now() - inicio > PRESUPUESTO_MS - 40_000) { resultados.push({ company_id: c, pendiente: true }); continue; }
          try { resultados.push({ company_id: c, ...(await generarCorrida(svc, c, null, false)) }); }
          catch (e) { resultados.push({ company_id: c, error: (e as Error).message }); }
        }
        console.log('[predictivo] diario', JSON.stringify(resultados));
        return json({ ok: true, resultados });
      }
    } catch (e) {
      console.error('[predictivo] cron', (e as Error).message);
      return json({ error: (e as Error).message }, 500);
    }
    return json({ error: 'Modo no válido' }, 400);
  }

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'No autorizado' }, 401);
  const supaUser = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authHeader } } });
  const { data: { user } } = await supaUser.auth.getUser();
  if (!user) return json({ error: 'Sesión inválida' }, 401);
  const [{ data: rol }, { data: miEmpresa }] = await Promise.all([supaUser.rpc('my_role'), supaUser.rpc('my_company_id')]);
  let companyId = miEmpresa;
  if (!companyId && rol === 'super_admin' && Number(body.company_id) > 0) companyId = Number(body.company_id);
  if (!companyId) return json({ error: 'Tu cuenta no tiene una empresa activa' }, 403);
  const decide = ['company_admin', 'director', 'super_admin'].includes(rol);

  try {
    if (body.action === 'generar') {
      if (!decide) return json({ error: 'Solo el administrador o el director pueden generar ideas.' }, 403);
      const { data: previa } = await svc.from('predictive_runs').select('status, created_at, finished_at').eq('company_id', companyId).eq('kind', 'diario').eq('run_date', fechaMx()).maybeSingle();
      if (previa?.status === 'generando' && Date.now() - Date.parse(previa.created_at) < 5 * 60_000) return json({ error: 'Ya se están generando las ideas de hoy.' }, 409);
      if (previa?.status === 'lista' && previa.finished_at && Date.now() - Date.parse(previa.finished_at) < ESPERA_GENERAR_MS) {
        return json({ error: 'Las ideas se generaron hace menos de 2 horas.' }, 429);
      }
      return json({ ok: true, ...(await generarCorrida(svc, companyId, user.id, true)) });
    }
    if (body.action === 'detalle') {
      const r = await desarrollar(svc, companyId, Number(body.idea_id), user.id);
      if ('error' in r) return json({ error: r.error }, r.status);
      return json({ ok: true, detail: r.detail });
    }
    if (body.action === 'publicar' || body.action === 'descartar') {
      if (!decide) return json({ error: 'Solo el administrador o el director pueden decidir sobre las ideas.' }, 403);
      const { data: idea } = await svc.from('predictive_ideas').select('*').eq('id', Number(body.idea_id)).eq('company_id', companyId).maybeSingle();
      if (!idea) return json({ error: 'No se encontró esa idea.' }, 404);
      if (body.action === 'descartar') {
        await svc.from('predictive_ideas').update({ status: 'descartada', decided_by: user.id, decided_at: new Date().toISOString() }).eq('id', idea.id);
        return json({ ok: true });
      }
      if (idea.activity_id) return json({ error: 'Esa idea ya está en el calendario.' }, 409);
      const fecha = /^\d{4}-\d{2}-\d{2}$/.test(String(body.fecha ?? '')) ? String(body.fecha) : fechaMx(1);
      let asignado: string | null = null;
      if (body.assigned_to) {
        const { data: p } = await svc.from('profiles').select('id').eq('id', String(body.assigned_to)).eq('company_id', companyId).maybeSingle();
        if (!p) return json({ error: 'Esa persona no pertenece a tu empresa.' }, 400);
        asignado = p.id;
      }
      const actId = await crearActividad(svc, companyId, idea, fecha, asignado, user.id);
      return json({ ok: true, activity_id: actId });
    }
    if (body.action === 'calendario') {
      if (!decide) return json({ error: 'Solo el administrador o el director pueden generar el calendario.' }, 403);
      const horizon = Number(body.horizon_days);
      if (!(HORIZONTES as readonly number[]).includes(horizon)) return json({ error: 'Elige semana, quincena o mes.' }, 400);
      const hoy = fechaMx();
      const inicioPeriodo = /^\d{4}-\d{2}-\d{2}$/.test(String(body.start_date ?? '')) ? String(body.start_date) : lunesSiguiente(hoy);
      if (inicioPeriodo < hoy || inicioPeriodo > sumarDias(hoy, 60)) return json({ error: 'La fecha de inicio debe ser de hoy a 60 días.' }, 400);
      const { data: previos } = await svc.from('predictive_runs').select('status, created_at').eq('company_id', companyId).eq('kind', 'calendario')
        .gte('created_at', new Date(Date.now() - 24 * 3600_000).toISOString());
      if ((previos ?? []).some((r: any) => ['en_cola', 'generando'].includes(r.status) && Date.now() - Date.parse(r.created_at) < 20 * 60_000)) {
        return json({ error: 'Ya se está generando un calendario.' }, 409);
      }
      if ((previos ?? []).length >= MAX_CALENDARIOS_DIA) return json({ error: 'Ya generaste 3 calendarios en las últimas 24 horas.' }, 429);
      const runId = await encolarCalendario(svc, companyId, user.id, horizon, inicioPeriodo, 'manual');
      const tarea = trabajar(svc, Date.now()).catch((e) => console.error('[predictivo] worker', (e as Error).message));
      if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(tarea);
      return json({ ok: true, run_id: runId });
    }
    if (body.action === 'aceptar') {
      // Colaborador (PO 2026-12-20): puede agregar; queda como responsable y no asigna a otros.
      const colaborador = rol === 'collaborator';
      if (!decide && !colaborador) return json({ error: 'No tienes permiso para agregar publicaciones al calendario.' }, 403);
      const ids = (Array.isArray(body.idea_ids) ? body.idea_ids : []).map(Number).filter((n: number) => Number.isInteger(n) && n > 0).slice(0, 62);
      if (!ids.length) return json({ error: 'No elegiste piezas.' }, 400);
      const asign: Record<string, string> = body.asignaciones && typeof body.asignaciones === 'object' ? body.asignaciones : {};
      const personas = [...new Set(Object.values(asign).filter((v) => typeof v === 'string' && v))];
      const { data: validas } = personas.length ? await svc.from('profiles').select('id').eq('company_id', companyId).in('id', personas) : { data: [] as any[] };
      const permitidas = new Set((validas ?? []).map((p: any) => p.id));
      const { data: ideas } = await svc.from('predictive_ideas').select('*').eq('company_id', companyId).in('id', ids).eq('status', 'nueva').not('fecha', 'is', null);
      const creadas: number[] = [];
      for (const idea of ideas ?? []) {
        const quien = asign[String(idea.id)];
        creadas.push(await crearActividad(svc, companyId, idea, idea.fecha, colaborador ? user.id : quien && permitidas.has(quien) ? quien : null, user.id));
      }
      return json({ ok: true, creadas: creadas.length });
    }
    if (body.action === 'regenerar_dia') {
      if (!decide) return json({ error: 'Solo el administrador o el director pueden cambiar piezas.' }, 403);
      const r = await regenerarDia(svc, companyId, Number(body.idea_id));
      if ('error' in r) return json({ error: r.error }, r.status as number);
      return json({ ok: true });
    }
    if (body.action === 'confirmar_publicacion') {
      if (!decide) return json({ error: 'Solo el administrador o el director pueden confirmar publicaciones.' }, 403);
      const { data: idea } = await svc.from('predictive_ideas').select('id, red, score, probs, activity_id').eq('id', Number(body.idea_id)).eq('company_id', companyId).maybeSingle();
      if (!idea?.activity_id) return json({ error: 'Esa idea no está en el calendario.' }, 404);
      const { data: previo } = await svc.from('predictive_outcomes').select('estado, media_id, predicted_score, predicted_probs').eq('idea_id', idea.id).maybeSingle();
      if (previo?.estado === 'medido_7d') return json({ error: 'Esa idea ya se midió; no se puede cambiar.' }, 409);
      const congelada = { predicted_score: previo?.predicted_score ?? idea.score, predicted_probs: previo?.predicted_probs && Object.keys(previo.predicted_probs).length ? previo.predicted_probs : (idea.probs ?? {}) };
      const ahora = new Date().toISOString();
      if (body.media_id == null) {
        await svc.from('predictive_outcomes').upsert({ idea_id: idea.id, company_id: companyId, ...congelada, channel: null, media_id: null, published_at: null,
          match_method: 'manual', estado: 'no_publicada', candidatos: [], indice_48h: null, updated_at: ahora }, { onConflict: 'idea_id' });
        await svc.from('predictive_ideas').update({ status: 'publicar' }).eq('id', idea.id);
        return json({ ok: true });
      }
      const { data: pubFila } = await svc.from('meta_content_insights').select('channel, media_id, published_at').eq('company_id', companyId)
        .eq('media_id', String(body.media_id)).maybeSingle();
      if (!pubFila) return json({ error: 'No se encontró esa publicación en tu cuenta.' }, 404);
      const { data: otra } = await svc.from('predictive_outcomes').select('idea_id').eq('company_id', companyId).eq('media_id', pubFila.media_id).neq('idea_id', idea.id).maybeSingle();
      if (otra) return json({ error: 'Esa publicación ya está vinculada a otra idea.' }, 409);
      const { error } = await svc.from('predictive_outcomes').upsert({
        idea_id: idea.id, company_id: companyId, ...congelada, channel: pubFila.channel, media_id: pubFila.media_id, published_at: pubFila.published_at,
        similitud: null, match_method: 'manual', estado: 'confirmado', candidatos: [], indice_48h: null, updated_at: ahora,
      }, { onConflict: 'idea_id' });
      if (error) throw error;
      await svc.from('predictive_ideas').update({ status: 'publicada' }).eq('id', idea.id);
      const medicion = await evaluarEmpresa(svc, companyId, idea.id);   // si ya pasaron 48 h, se mide de una vez
      return json({ ok: true, medicion });
    }
    if (body.action === 'buscar_tema') {
      if (!decide) return json({ error: 'Solo el administrador o el director pueden buscar fechas por tema.' }, 403);
      const tema = normalizarTema(body.tema);
      if (!tema) return json({ error: 'Escribe un tema de 2 a 60 caracteres (sin < > { }).' }, 400);
      const r = await buscarTema(svc, companyId, user.id, tema);
      if ('error' in r) return json({ error: r.error }, r.status as number);
      return json(r);
    }
    if (body.action === 'completar_horas') {
      if (!decide) return json({ error: 'Solo el administrador o el director.' }, 403);
      const r = await completarHoras(svc, companyId, user.id);
      if ('error' in r) return json({ error: r.error }, r.status as number);
      return json(r);
    }
    if (body.action === 'contexto') {
      if (!decide) return json({ error: 'Solo el administrador o el director pueden buscar eventos.' }, 403);
      const { data: emp } = await svc.from('companies').select('city, state').eq('id', companyId).maybeSingle();
      if (!emp?.city || !emp?.state) return json({ error: 'Primero guarda la ciudad y el estado de la empresa.' }, 400);
      const { data: ultimo } = await svc.from('calendar_events').select('created_at').eq('scope', 'ciudad').eq('state', emp.state)
        .ilike('city', emp.city).order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (ultimo && Date.now() - Date.parse(ultimo.created_at) < 24 * 3600_000) return json({ error: 'Los eventos de tu ciudad se buscaron hace menos de 24 horas.' }, 429);
      const r = await buscarEventos(svc, emp.city, emp.state, companyId, user.id);
      if ('error' in r) return json({ error: r.error }, r.status as number);
      return json({ ok: true, ...r });
    }
  } catch (e) {
    console.error('[predictivo]', (e as Error).message);
    return json({ error: 'No se pudo completar. Intenta de nuevo.' }, 500);
  }
  return json({ error: 'Acción no válida' }, 400);
});
