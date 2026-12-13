// #️⃣ Motor inteligente de descubrimiento de hashtags (v55 → v59, RFC-003).
//
// Formas de llamarla:
//   * pg_cron los lunes: { modo: 'semanal' } + x-cron-secret → recalcula las
//     empresas con giro cuya última corrida tiene más de 6 días (las que no
//     alcancen en 150 s se toman en la siguiente hora).
//   * Con la sesión del usuario: { company_id?, action: 'recomendar' }
//     → recalcula ahora (admin o director; una vez cada 6 h salvo que
//       haya cambiado el giro o la ciudad).
// Pasos: contenido viral relacionado (tendencias externas y co-ocurrencias)
// → la IA propone hashtags en cinco grupos → se miden con la búsqueda
// oficial de Instagram los ~10 más relevantes sin medición vigente, sin
// pasar el límite de Meta (30 distintos por cuenta en 7 días) → el código
// calcula compatibilidad, crecimiento y score (40/30/20/10 + aprendizaje
// propio ±10). El aprendizaje por industria (≥ 3 negocios que comparten)
// se guarda en hashtag_industry_performance.
// v59 Hashtag Opportunities: además del score, un Opportunity Score
// (v72: 35/30/20/15) con competencia estimada, etiqueta y probabilidad de
// crecimiento a 30 días (≥ 4 semanas de historia). Las predicciones se
// guardan y el cron las compara con lo que pasó.
// v72: velocidad de tendencia (publicaciones + interacciones), competencia en
// 5 niveles y Early Trend Detector → hashtag_emerging_alerts + notificación.
// v76: aprendizaje continuo → hashtag_post_performance; { modo: 'aprender' }
// (cron diario) recalcula el ajuste por resultados propios sin IA ni Instagram.
// v74: Opportunity Feed (temas de las destacadas medidas) → hashtag_opportunity_feed.
// Nunca se hace scraping ni se simula la app de Instagram.
// Se despliega con --no-verify-jwt; la autorización se valida aquí.
// deno-lint-ignore-file no-explicit-any
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { AnthropicProvider } from '../_shared/ai/anthropic.ts';
import { SupabaseLedger } from '../_shared/ai/ledger.ts';
import { costoMaximoUsd, costoUsd } from '../_shared/ai/models.ts';
import { escaparDatos, estimarTokens } from '../_shared/ai/context.ts';
import { calcularIndices, normalizarAjustes } from '../_shared/ai/contenido.ts';
import {
  type Afinidad, type Coocurrente, crecimiento, crecimientoPublicaciones, detectarEmergente, elegirParaMedir, ESQUEMA_HASHTAGS, type Evidencia, evidenciaPropia, evidenciaRed, type Grupo,
  type GrupoIA, GRUPOS_IA, hashtagsVirales, HORIZONTES, MAX_SEGUIMIENTO, type Medicion, medir, MIN_USOS_APRENDIZAJE, normalizarTag,
  prediccionCrecimiento, type Propuesta, recomendar, rendimientoIndustria, SISTEMA_HASHTAGS, subidasSeguidas, validarPropuesta,
  VIGENCIA_MEDICION_DIAS, VIGENCIA_MEDICION_HORAS,
} from '../_shared/ai/hashtags.ts';
import { filasRendimiento, reaprender, type ResumenPropio, resumenPropio } from '../_shared/ai/hashtagAprendizaje.ts';
import { armarTarjetas, contenidoFeed, ESQUEMA_FEED, MIN_POSTS_FEED, type PostFeed, seleccionarPosts, SISTEMA_FEED, validarTemas } from '../_shared/ai/hashtagFeed.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANTHROPIC_KEY = Deno.env.get('ANTHROPIC_API_KEY') ?? '';
const GRAPH = 'https://graph.facebook.com/v26.0';
const ESPERA_MANUAL_MS = 6 * 3600_000;
const PRESUPUESTO_MS = 120_000;
const GIROS: Record<string, string> = {
  restaurante: 'Restaurante', cafeteria: 'Cafetería', retail: 'Retail / tienda', belleza: 'Belleza / estética', servicios: 'Servicios',
  salud: 'Salud / fitness', educacion: 'Educación', inmobiliaria: 'Bienes raíces', automotriz: 'Automotriz', bar: 'Bar', hotel: 'Hotel', otro: 'Otro',
};

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

class ErrorMeta extends Error { code?: number }
async function getJson(url: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const e = new ErrorMeta(data.error?.message ?? `respuesta ${res.status}`);
    e.code = data.error?.code;
    throw e;
  }
  return data;
}
const esPermiso = (e: unknown) => [3, 10, 200].includes((e as ErrorMeta).code ?? 0) || /permission|Public Content/i.test(String((e as Error).message));
const esLimite = (e: unknown) => [4, 17, 32, 613].includes((e as ErrorMeta).code ?? 0) || /limit/i.test(String((e as Error).message));

function fechaMx(dias = 0) {
  return new Date(Date.now() - 6 * 3600_000 + dias * 86_400_000).toISOString().slice(0, 10);
}

// ── Datos ───────────────────────────────────────────────────────────
type Ajustes = ReturnType<typeof normalizarAjustes>;
/** Índice v40 de cada pieza madura, calculado dentro de su empresa. */
function conIndice(piezas: any[], ajustes: Ajustes) {
  const indices = calcularIndices(piezas as any, ajustes);
  return piezas.map((p: any) => {
    const i = indices.get(p.media_id);
    return { company_id: p.company_id, caption: p.caption as string | null, indice: i?.maduro ? i.indice : null };
  });
}

async function evidencias(svc: SupabaseClient, companyId: number, industry: string) {
  const desde = new Date(Date.now() - 180 * 86_400_000).toISOString();
  const [{ data: ajustes }, { data: piezas }, { data: terminos }] = await Promise.all([
    svc.from('content_hub_settings').select('weights, threshold, min_age_hours').eq('company_id', companyId).maybeSingle(),
    svc.from('meta_content_insights').select('company_id, channel, media_id, media_type, caption, published_at, metrics').eq('company_id', companyId).gte('published_at', desde),
    svc.from('platform_terms').select('id').order('published_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  const propia = evidenciaPropia(conIndice(piezas ?? [], normalizarAjustes(ajustes)));
  const detalle = await refrescarRendimiento(svc, companyId, industry, piezas ?? [], ajustes);

  // Red MAHP y aprendizaje por industria: solo empresas del mismo giro que
  // aceptaron los términos vigentes (y solo si esta empresa también aceptó).
  let red = new Map<string, number>();
  let industria = new Map<string, { empresas: number; publicaciones: number; indice: number }>();
  // Con giro "otro" no se compara con la red: cada negocio escribe una
  // categoría distinta y mezclarlas no dice nada (v58).
  if (terminos?.id && industry !== 'otro') {
    const { data: acept } = await svc.from('company_terms_acceptance').select('company_id').eq('terms_id', terminos.id);
    const aceptan = new Set((acept ?? []).map((a: any) => a.company_id));
    if (aceptan.has(companyId)) {
      const { data: mismas } = await svc.from('companies').select('id').eq('industry', industry).eq('active', true);
      const ids = (mismas ?? []).map((c: any) => c.id).filter((id: number) => aceptan.has(id));
      const otras = ids.filter((id: number) => id !== companyId);
      if (otras.length >= 2) {
        const { data: filas } = await svc.from('meta_content_insights').select('company_id, channel, media_id, media_type, caption, published_at, metrics')
          .in('company_id', ids).gte('published_at', desde).limit(6000);
        const porEmpresa = new Map<number, any[]>();
        for (const f of filas ?? []) porEmpresa.set(f.company_id, [...(porEmpresa.get(f.company_id) ?? []), f]);
        const todas = [...porEmpresa.values()].flatMap((xs) => conIndice(xs, normalizarAjustes(null)));
        red = evidenciaRed(todas.filter((p) => p.company_id !== companyId));
        industria = rendimientoIndustria(todas);
        // Se guarda industria + hashtag + rendimiento (sin empresas) para las siguientes corridas.
        await svc.from('hashtag_industry_performance').delete().eq('industry', industry);
        if (industria.size) {
          await svc.from('hashtag_industry_performance').insert([...industria.entries()].map(([tag, v]) => ({
            industry, tag, empresas: v.empresas, publicaciones: v.publicaciones, indice: v.indice, updated_at: new Date().toISOString(),
          })));
        }
      }
    }
  }
  return { propia, red, industria, detalle };
}

/**
 * Aprendizaje continuo (v76): guarda por publicación propia madura y hashtag
 * sus resultados reales en hashtag_post_performance (ventana de 180 días) y
 * devuelve el resumen por hashtag.
 */
async function refrescarRendimiento(svc: SupabaseClient, companyId: number, industry: string | null, piezas: any[], ajustes: unknown) {
  const filas = filasRendimiento(companyId, piezas, ajustes);
  await svc.from('hashtag_post_performance').delete().eq('company_id', companyId);
  for (let i = 0; i < filas.length; i += 500) {
    const { error } = await svc.from('hashtag_post_performance').insert(filas.slice(i, i + 500).map((f) => ({ ...f, industry, updated_at: new Date().toISOString() })));
    if (error) { console.warn('[hashtags] rendimiento', error.message); break; }
  }
  return resumenPropio(filas);
}

/** Recalcula al día el aprendizaje de las recomendaciones guardadas, sin IA ni Instagram. */
async function aprenderEmpresa(svc: SupabaseClient, companyId: number) {
  const desde = new Date(Date.now() - 180 * 86_400_000).toISOString();
  const [{ data: empresa }, { data: ajustes }, { data: piezas }, { data: recs }] = await Promise.all([
    svc.from('companies').select('industry').eq('id', companyId).maybeSingle(),
    svc.from('content_hub_settings').select('weights, threshold, min_age_hours').eq('company_id', companyId).maybeSingle(),
    svc.from('meta_content_insights').select('company_id, channel, media_id, media_type, caption, published_at, metrics').eq('company_id', companyId).gte('published_at', desde),
    svc.from('hashtag_recommendations').select('tag, score, oportunidad, aprendizaje, etiqueta, emergente, evidencia').eq('company_id', companyId),
  ]);
  const detalle: Map<string, ResumenPropio> = await refrescarRendimiento(svc, companyId, empresa?.industry ?? null, piezas ?? [], ajustes);
  let cambios = 0;
  for (const r of recs ?? []) {
    const patch = reaprender(r as any, detalle.get(r.tag));
    if (!patch) continue;
    const { error } = await svc.from('hashtag_recommendations').update(patch).eq('company_id', companyId).eq('tag', r.tag);
    if (!error) cambios++;
  }
  return cambios;
}

async function aprenderTodas(svc: SupabaseClient, inicio: number) {
  const { data } = await svc.from('hashtag_recommendations').select('company_id').limit(5000);
  const ids = [...new Set((data ?? []).map((r: any) => r.company_id as number))];
  const resultados = [];
  for (const id of ids) {
    if (Date.now() - inicio > PRESUPUESTO_MS) break;
    try { resultados.push({ company_id: id, cambios: await aprenderEmpresa(svc, id) }); }
    catch (e) { resultados.push({ company_id: id, error: (e as Error).message }); }
  }
  return resultados;
}

async function eventosProximos(svc: SupabaseClient, companyId: number, city: string | null, state: string | null) {
  const hoy = fechaMx(), hasta = fechaMx(45);
  const [{ data: nac }, { data: ciu }, { data: ocultos }] = await Promise.all([
    svc.from('calendar_events').select('id, title, starts_on, ends_on').eq('scope', 'nacional').gte('ends_on', hoy).lte('starts_on', hasta),
    city && state
      ? svc.from('calendar_events').select('id, title, starts_on, ends_on').eq('scope', 'ciudad').eq('state', state).ilike('city', city).gte('ends_on', hoy).lte('starts_on', hasta)
      : Promise.resolve({ data: [] as any[] }),
    svc.from('company_event_hidden').select('event_id').eq('company_id', companyId),
  ]);
  const fuera = new Set((ocultos ?? []).map((o: any) => o.event_id));
  return [...(nac ?? []), ...(ciu ?? [])].filter((e: any) => !fuera.has(e.id)).slice(0, 15);
}

/** Contenido viral relacionado: tendencias externas de la empresa + co-ocurrencias medidas. */
async function contenidoViral(svc: SupabaseClient, companyId: number, conocidos: string[]) {
  const desde = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const [{ data: tend }, { data: cooc }] = await Promise.all([
    svc.from('external_trends').select('title, score').eq('company_id', companyId).is('hidden_at', null)
      .gte('published_at', desde).order('score', { ascending: false, nullsFirst: false }).limit(60),
    conocidos.length
      ? svc.from('hashtag_metrics').select('coocurrentes').in('tag', conocidos).gte('measured_at', new Date(Date.now() - 14 * 86_400_000).toISOString())
      : Promise.resolve({ data: [] as any[] }),
  ]);
  return hashtagsVirales(
    (tend ?? []).map((t: any) => ({ caption: t.title, score: t.score })),
    (cooc ?? []).flatMap((m: any) => (Array.isArray(m.coocurrentes) ? m.coocurrentes : []) as Coocurrente[]),
    new Set(conocidos),
  );
}

// ── IA ──────────────────────────────────────────────────────────────
async function proponer(svc: SupabaseClient, companyId: number, userId: string | null, contenido: string) {
  return await llamarIA(svc, companyId, userId, SISTEMA_HASHTAGS, contenido, ESQUEMA_HASHTAGS, 4500);
}

async function llamarIA(svc: SupabaseClient, companyId: number, userId: string | null, sistema: string, contenido: string, esquema: unknown, maxSalida: number) {
  const ledger = new SupabaseLedger(svc);
  const limites = await ledger.limits(companyId);
  if (!limites || limites.suspended) return { error: 'La IA está suspendida para esta empresa.', status: 503 };
  const modelo = limites.defaultModel;
  const reserva = await ledger.reserve({
    companyId, useCase: 'inspiracion', modelId: modelo.modelId, userId,
    estCostUsd: costoMaximoUsd(modelo, estimarTokens(sistema + contenido), maxSalida + modelo.reasoningAllowance),
  });
  if (reserva.usageId === null) return { error: 'Se agotó el presupuesto de IA de hoy.', status: 402 };
  const res = await new AnthropicProvider(ANTHROPIC_KEY, { timeoutMs: 90_000, maxRetries: 1 }).complete({
    model: modelo, system: sistema, messages: [{ role: 'user', content: contenido }],
    maxOutputTokens: maxSalida, jsonSchema: esquema as Record<string, unknown>,
  });
  await ledger.settle({
    usageId: reserva.usageId, inputTokens: res.inputTokens, outputTokens: res.outputTokens,
    latencyMs: res.latencyMs, status: res.ok ? 'liquidada' : 'fallida', errorKind: res.error?.kind ?? null,
  });
  const costo = costoUsd(modelo, res.inputTokens, res.outputTokens);
  if (!res.ok) return { error: 'La IA no respondió. Intenta más tarde.', status: 502, costo };
  return { texto: res.text, costo };
}

// ── Instagram (búsqueda oficial de hashtags) ────────────────────────
async function medirHashtag(ig: { page_id: string; page_access_token: string }, tag: string): Promise<{ m: Medicion; posts: PostFeed[] }> {
  const b = await getJson(`${GRAPH}/ig_hashtag_search?${new URLSearchParams({ user_id: ig.page_id, q: tag, access_token: ig.page_access_token })}`);
  const id = b.data?.[0]?.id;
  if (!id) return { m: medir([], []), posts: [] };
  const pedir = (borde: string, campos: string) => getJson(`${GRAPH}/${id}/${borde}?${new URLSearchParams({
    user_id: ig.page_id, limit: '50', fields: campos, access_token: ig.page_access_token })}`);
  const [top, rec] = await Promise.all([
    pedir('top_media', 'like_count,comments_count,timestamp,media_type,caption'),
    pedir('recent_media', 'like_count,comments_count,timestamp').catch(() => ({ data: [] })),
  ]);
  // Los textos de las destacadas solo viven en memoria para el Opportunity Feed (v74); nunca se guardan.
  const posts: PostFeed[] = (top.data ?? []).map((x: any) => ({
    caption: String(x.caption ?? ''), media_type: x.media_type ?? null,
    interacciones: Number(x.like_count ?? 0) + Number(x.comments_count ?? 0), tag,
  }));
  return { m: medir(top.data ?? [], rec.data ?? [], Date.now(), tag), posts };
}

/** Lunes de la semana (hora del centro de México). */
function lunesDe(dias = 0) {
  const f = fechaMx(dias);
  const dow = new Date(`${f}T12:00:00Z`).getUTCDay();
  const d = new Date(`${f}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((dow + 6) % 7));
  return d.toISOString().slice(0, 10);
}
const CAPA_DE: Record<Grupo, number | null> = { industria: 1, micronicho: 2, complementarios: 2, tendencias: 2, estacionales: 3, geograficos: 3, emergentes: null };

// ── Cálculo de una empresa ──────────────────────────────────────────
async function calcular(svc: SupabaseClient, companyId: number, trigger: 'manual' | 'cron', userId: string | null) {
  const { data: empresa } = await svc.from('companies').select('industry, industry_other, city, state').eq('id', companyId).maybeSingle();
  if (!empresa?.industry) return { error: 'Primero elige el giro de tu negocio.', status: 400 };
  const log = { company_id: companyId, trigger, industry: empresa.industry, industry_other: empresa.industry_other ?? null, city: empresa.city, state: empresa.state, created_by: userId };
  const giro = empresa.industry === 'otro' && empresa.industry_other ? empresa.industry_other : (GIROS[empresa.industry] ?? empresa.industry);

  const [{ propia, red, industria, detalle }, eventos, { data: fuentes }, { data: ig }, { data: previas }] = await Promise.all([
    evidencias(svc, companyId, empresa.industry),
    eventosProximos(svc, companyId, empresa.city, empresa.state),
    svc.from('trend_sources').select('value').eq('company_id', companyId).eq('kind', 'instagram_hashtag').eq('active', true),
    svc.from('company_meta_pages').select('page_id, page_access_token').eq('company_id', companyId).eq('channel', 'instagram').eq('active', true).maybeSingle(),
    svc.from('hashtag_recommendations').select('tag, grupo, motivo, geo, oportunidad, score, evidencia').eq('company_id', companyId).eq('medido', true),
  ]);
  const siguiendo = (fuentes ?? []).map((f: any) => normalizarTag(f.value)).filter(Boolean) as string[];
  const buenosPropios = [...propia.entries()].filter(([, v]) => v.n >= 2).sort((a, b) => b[1].indice - a[1].indice).slice(0, 12);
  const buenosIndustria = [...industria.entries()].sort((a, b) => b[1].indice - a[1].indice).slice(0, 15);

  // 1. Antes de recomendar: contenido viral relacionado.
  const virales = await contenidoViral(svc, companyId, [...new Set([...siguiendo, ...(previas ?? []).map((p: any) => p.tag)])]);
  const viralN = new Map(virales.map((v) => [v.tag, v.n]));

  // 2. Propuesta de la IA por grupos.
  const mes = new Date().toLocaleDateString('es-MX', { month: 'long', year: 'numeric', timeZone: 'America/Mexico_City' });
  const contenido = [
    `<negocio>\nGiro: ${escaparDatos(giro)}\nCiudad: ${escaparDatos(empresa.city ?? 'sin definir')}\nEstado: ${escaparDatos(empresa.state ?? 'sin definir')}\nMes actual: ${mes}\n</negocio>`,
    `<eventos_proximos>\n${eventos.map((e: any) => `- ${escaparDatos(e.title)} (${e.starts_on} a ${e.ends_on})`).join('\n') || '(sin eventos registrados)'}\n</eventos_proximos>`,
    `<hashtags_que_ya_sigue>\n${siguiendo.map((t) => `#${t}`).join(' ') || '(ninguno)'}\n</hashtags_que_ya_sigue>`,
    `<hashtags_en_contenido_viral>\n${virales.map((v) => `#${v.tag} (en ${v.n} publicaciones destacadas)`).join('\n') || '(sin datos todavía)'}\n</hashtags_en_contenido_viral>`,
    `<sus_hashtags_con_mejor_rendimiento>\n${buenosPropios.map(([t, v]) => `#${t} (índice ${v.indice} en ${v.n} publicaciones)`).join('\n') || '(sin datos)'}\n</sus_hashtags_con_mejor_rendimiento>`,
    `<mejores_hashtags_de_su_industria>\n${buenosIndustria.map(([t, v]) => `#${t} (índice ${v.indice}, ${v.empresas} negocios)`).join('\n') || '(sin datos suficientes)'}\n</mejores_hashtags_de_su_industria>`,
  ].join('\n');
  const r = await proponer(svc, companyId, userId, contenido);
  if ('error' in r) {
    await svc.from('hashtag_runs').insert({ ...log, error: r.error, cost_usd: r.costo ?? null });
    return { error: r.error, status: r.status };
  }
  const propuestas: Propuesta[] = validarPropuesta(r.texto!);
  // Lo que ya le funciona (a la empresa o a su industria) entra aunque la IA no lo incluya.
  for (const [tag, v] of propia) {
    if (v.n >= MIN_USOS_APRENDIZAJE && v.indice >= 60 && !propuestas.some((p) => p.tag === tag)) {
      propuestas.push({ tag, grupo: 'industria', afinidad: 'alta', local: false, motivo: `Ya lo usas y te funciona: índice ${v.indice} en ${v.n} publicaciones.` });
    }
  }
  for (const [tag, v] of industria) {
    if (v.indice >= 65 && !propuestas.some((p) => p.tag === tag)) {
      propuestas.push({ tag, grupo: 'industria', afinidad: 'alta', local: false, motivo: `Le funciona a ${v.empresas} negocios de tu giro en la comunidad MAHP.` });
    }
  }
  // Seguimiento: los mejores medidos la semana pasada siguen aunque la IA no
  // los repita, para medir su crecimiento semana a semana (v59).
  const arrastre = [...(previas ?? [])].sort((a: any, b: any) => (b.oportunidad ?? b.score ?? 0) - (a.oportunidad ?? a.score ?? 0));
  for (const pr of arrastre.slice(0, MAX_SEGUIMIENTO)) {
    if (propuestas.some((p) => p.tag === pr.tag)) continue;
    const grupo: GrupoIA = GRUPOS_IA.includes(pr.grupo) ? pr.grupo : 'industria';
    const afinidad: Afinidad = ['directa', 'alta', 'media'].includes(pr.evidencia?.afinidad) ? pr.evidencia.afinidad : 'alta';
    propuestas.push({ tag: pr.tag, grupo, afinidad, local: (pr.geo ?? 0) >= 80, motivo: pr.motivo ?? '' });
  }
  if (propuestas.length < 5) {
    await svc.from('hashtag_runs').insert({ ...log, propuestas: propuestas.length, error: 'La IA propuso muy pocos hashtags válidos.', cost_usd: r.costo });
    return { error: 'La IA propuso muy pocos hashtags válidos. Intenta de nuevo.', status: 502 };
  }

  const evDe = (t: string): Evidencia => ({
    propias_n: propia.get(t)?.n ?? 0, propias_indice: propia.get(t)?.indice ?? null, red_empresas: red.get(t) ?? 0,
    industria_empresas: industria.get(t)?.empresas ?? 0, industria_indice: industria.get(t)?.indice ?? null, viral_n: viralN.get(t) ?? 0,
  });

  // 3. Medición con Instagram, sin pasar el límite semanal de Meta.
  const tags = propuestas.map((p) => p.tag);
  const hace7 = new Date(Date.now() - VIGENCIA_MEDICION_DIAS * 86_400_000).toISOString();
  const vigencia = new Date(Date.now() - VIGENCIA_MEDICION_HORAS * 3600_000).toISOString();
  const semana = lunesDe();
  const [{ data: cache }, { data: conHistoria }] = await Promise.all([
    svc.from('hashtag_metrics').select('tag, measured_at').in('tag', tags),
    svc.from('hashtag_metrics_history').select('tag').in('tag', tags).lt('semana', semana).gte('semana', lunesDe(-21)),
  ]);
  // Medido hace menos de ~5.5 días (aunque no haya tenido resultados): no se vuelve a gastar cupo.
  const vigentes = new Set((cache ?? []).filter((m: any) => m.measured_at >= vigencia).map((m: any) => m.tag));
  const seguimiento = new Set<string>((conHistoria ?? []).map((h: any) => h.tag));
  let usados = new Set<string>(siguiendo);
  let avisoMeta: string | null = null;
  let medidos = 0;
  const postsFeed: PostFeed[] = [];
  if (ig) {
    const { data: consultas } = await svc.from('hashtag_queries').select('tag').eq('ig_user_id', ig.page_id).gte('queried_at', hace7);
    usados = new Set([...usados, ...(consultas ?? []).map((q: any) => q.tag)]);
    // Los micro nichos se priorizan: son la apuesta de oportunidad (v59).
    const compatDe = (p: Propuesta) => recomendar(p, evDe(p.tag), null, empresa.city, empresa.state).compatibilidad
      + (viralN.get(p.tag) ? 5 : 0) + (p.grupo === 'micronicho' ? 8 : 0);
    for (const tag of elegirParaMedir(propuestas.map((p) => ({ tag: p.tag, relevancia: compatDe(p) })), vigentes, usados, seguimiento)) {
      if (!usados.has(tag)) await svc.from('hashtag_queries').insert({ ig_user_id: ig.page_id, tag });
      usados.add(tag);
      try {
        const { m, posts } = await medirHashtag(ig, tag);
        postsFeed.push(...posts);
        const ahoraIso = new Date().toISOString();
        await svc.from('hashtag_metrics').upsert({ tag, ...m, coocurrentes: m.coocurrentes ?? [], error: m.top_n ? null : 'Sin publicaciones destacadas', measured_at: ahoraIso });
        if (m.top_n) {
          await svc.from('hashtag_metrics_history').upsert({
            tag, semana, top_n: m.top_n, mediana_interacciones: m.mediana_interacciones, recientes_7d: m.recientes_7d, nuevas_24h: m.nuevas_24h,
            p25_interacciones: m.p25_interacciones ?? null, mediana_recientes: m.mediana_recientes ?? null, measured_at: ahoraIso,
          });
        }
        medidos++;
      } catch (e) {
        if (esPermiso(e)) { avisoMeta = 'Pendiente de aprobación de Meta (Instagram Public Content Access).'; break; }
        if (esLimite(e)) { avisoMeta = 'Meta limitó las consultas por ahora; se completa en la siguiente actualización.'; break; }
        console.warn('[hashtags] medir', tag, (e as Error).message);
      }
    }
  } else {
    avisoMeta = 'Conecta Instagram para medir la popularidad de los hashtags.';
  }

  // 4. Score con datos reales (incluye crecimiento contra la semana anterior).
  const [{ data: medidas }, { data: historia }] = await Promise.all([
    svc.from('hashtag_metrics').select('*').in('tag', tags).gte('measured_at', hace7).is('error', null),
    svc.from('hashtag_metrics_history').select('tag, semana, mediana_interacciones, nuevas_24h').in('tag', tags)
      .lte('semana', semana).gte('semana', lunesDe(-182)).order('semana', { ascending: true }),
  ]);
  // Serie semanal (más vieja primero) y la semana anterior más reciente.
  const serie = new Map<string, number[]>();
  const anterior = new Map<string, number>();
  const anteriorPub = new Map<string, number>();
  for (const h of historia ?? []) {
    if (h.semana < semana && h.nuevas_24h != null) anteriorPub.set(h.tag, Number(h.nuevas_24h));
    if (h.mediana_interacciones == null) continue;
    serie.set(h.tag, [...(serie.get(h.tag) ?? []), Number(h.mediana_interacciones)]);
    if (h.semana < semana) anterior.set(h.tag, Number(h.mediana_interacciones));
  }
  const porTag = new Map((medidas ?? []).map((m: any) => [m.tag, {
    top_n: m.top_n, mediana_interacciones: m.mediana_interacciones == null ? null : Number(m.mediana_interacciones),
    p75_interacciones: m.p75_interacciones == null ? null : Number(m.p75_interacciones),
    recientes_7d: m.recientes_7d, nuevas_24h: m.nuevas_24h, reels_pct: m.reels_pct,
    p25_interacciones: m.p25_interacciones == null ? null : Number(m.p25_interacciones),
    mediana_recientes: m.mediana_recientes == null ? null : Number(m.mediana_recientes), recientes_n: m.recientes_n ?? 0,
  } as Medicion]));
  const predicciones: any[] = [];
  const horizonteDe = (dias: number) => new Date(Date.parse(`${fechaMx()}T12:00:00Z`) + dias * 86_400_000).toISOString().slice(0, 10);
  const ahora = new Date().toISOString();
  const recs = propuestas.map((p) => {
    const m = porTag.get(p.tag) ?? null;
    const s = serie.get(p.tag) ?? [];
    const rec = recomendar(p, evDe(p.tag), m, empresa.city, empresa.state, crecimiento(m?.mediana_interacciones ?? null, anterior.get(p.tag) ?? null), subidasSeguidas(s),
      crecimientoPublicaciones(m?.nuevas_24h ?? null, anteriorPub.get(p.tag) ?? null));
    return { p, m, s, rec };
  });
  // Early Trend Detector (v72): el engagement se compara con el promedio de
  // los hashtags medidos del giro de esta corrida.
  const engs = recs.map((x) => x.rec.engagement_reciente).filter((v): v is number => v != null);
  const engPromedio = engs.length >= 3 ? engs.reduce((a, b) => a + b, 0) / engs.length : null;
  const alertas: any[] = [];
  const filas = recs.map(({ p, m, s, rec }) => {
    const ev = rec.evidencia;
    const det = rec.oportunidad == null ? null : detectarEmergente({
      compat: ev.compatibilidad_op ?? rec.compatibilidad, velocidad: rec.velocidad, competencia: rec.competencia_pts,
      engagement: rec.engagement_reciente, engagementPromedio: engPromedio,
      componentes: (ev.crec_interacciones != null ? 1 : 0) + (ev.crec_publicaciones != null ? 1 : 0), top_n: m?.top_n ?? 0, semanas: s.length,
    });
    if (det) {
      if (!rec.etiqueta || ['acelerada', 'constante'].includes(rec.etiqueta)) rec.etiqueta = 'emergente';
      alertas.push({ company_id: companyId, tag: rec.tag, semana, compatibilidad: ev.compatibilidad_op ?? rec.compatibilidad, velocidad: rec.velocidad,
        competencia: rec.competencia, competencia_pts: rec.competencia_pts, engagement: rec.engagement_reciente, oportunidad: rec.oportunidad, confianza: det.confianza });
    }
    // Motor predictivo (v75): 7, 30 y 90 días; cada predicción se guarda para medir su precisión.
    const preds = Object.fromEntries(HORIZONTES.map((dias) => [dias, rec.medido ? prediccionCrecimiento(s, dias) : null]));
    for (const dias of HORIZONTES) {
      const pr = preds[dias];
      if (pr) predicciones.push({ tag: p.tag, semana, horizonte_dias: dias, prob: pr.prob, confianza: pr.confianza, semanas: pr.semanas, base_mediana: s[s.length - 1], horizonte: horizonteDe(dias) });
    }
    const pred = preds[30];
    return {
      company_id: companyId, tag: rec.tag, grupo: rec.grupo, capa: CAPA_DE[rec.grupo], motivo: rec.motivo,
      relevancia: rec.compatibilidad, compatibilidad: rec.compatibilidad, popularidad: rec.popularidad, tendencia: rec.tendencia,
      crecimiento: rec.crecimiento, nivel_tendencia: rec.nivel_tendencia, geo: rec.geo, aprendizaje: rec.aprendizaje,
      score: rec.score, categoria: rec.categoria, medido: rec.medido, viral_n: rec.evidencia.viral_n, computed_at: ahora,
      evidencia: { ...rec.evidencia, propias_vistas: detalle.get(rec.tag)?.vistas ?? null, propias_tasa: detalle.get(rec.tag)?.tasa ?? null },
      oportunidad: rec.oportunidad, competencia: rec.competencia, engagement_reciente: rec.engagement_reciente, etiqueta: rec.etiqueta,
      prob_crecimiento: pred?.prob ?? null, confianza: pred?.confianza ?? null, semanas_historia: rec.medido ? s.length : null,
      prob_7d: preds[7]?.prob ?? null, confianza_7d: preds[7]?.confianza ?? null, prob_90d: preds[90]?.prob ?? null, confianza_90d: preds[90]?.confianza ?? null,
      velocidad: rec.velocidad, competencia_pts: rec.competencia_pts, emergente: Boolean(det), emergente_confianza: det?.confianza ?? null,
    };
  });
  await svc.from('hashtag_recommendations').delete().eq('company_id', companyId);
  const { error } = await svc.from('hashtag_recommendations').insert(filas);
  if (error) {
    await svc.from('hashtag_runs').insert({ ...log, propuestas: filas.length, medidos, error: error.message, cost_usd: r.costo });
    return { error: 'No se pudieron guardar las recomendaciones.', status: 500 };
  }
  // Una predicción por hashtag y semana (compartida): el cron la compara con lo que pasó.
  if (predicciones.length) await svc.from('hashtag_growth_predictions').upsert(predicciones, { onConflict: 'tag,semana,horizonte_dias', ignoreDuplicates: true });
  if (alertas.length) await guardarAlertas(svc, companyId, alertas);
  // 5. Opportunity Feed (v74): temas del contenido destacado medido en esta corrida.
  let costoFeed = 0, temasFeed = 0;
  try {
    const f = await opportunityFeed(svc, companyId, userId, giro, empresa.city, semana, postsFeed, new Map(recs.map((x) => [x.rec.tag, x.rec.velocidad])));
    costoFeed = f.costo; temasFeed = f.temas;
  } catch (e) { console.warn('[hashtags] feed', (e as Error).message); }
  await svc.from('hashtag_runs').insert({ ...log, propuestas: filas.length, medidos, usados_semana: ig ? usados.size : null, cost_usd: (r.costo ?? 0) + costoFeed, aviso: avisoMeta });
  return { ok: true, propuestas: filas.length, medidos, aviso: avisoMeta, usados_semana: ig ? usados.size : null, temas_feed: temasFeed };
}

/**
 * Opportunity Feed: la IA agrupa por tema las destacadas que se acaban de
 * medir; el código calcula los números. Solo se guarda el resumen (PO). Si en
 * esta corrida no se midió nada nuevo, se conserva el feed anterior.
 */
async function opportunityFeed(
  svc: SupabaseClient, companyId: number, userId: string | null, giro: string, ciudad: string | null, semana: string,
  posts: PostFeed[], velocidadDe: Map<string, number | null>,
) {
  const sel = seleccionarPosts(posts);
  if (sel.length < MIN_POSTS_FEED) return { costo: 0, temas: 0 };
  const r = await llamarIA(svc, companyId, userId, SISTEMA_FEED, contenidoFeed(giro, ciudad, sel, escaparDatos), ESQUEMA_FEED, 2500);
  if ('error' in r) return { costo: r.costo ?? 0, temas: 0 };
  const tarjetas = armarTarjetas(validarTemas(r.texto!, sel.length), sel, velocidadDe);
  if (!tarjetas.length) return { costo: r.costo, temas: 0 };
  await svc.from('hashtag_opportunity_feed').delete().eq('company_id', companyId).eq('semana', semana);
  const { error } = await svc.from('hashtag_opportunity_feed').insert(tarjetas.map((t) => ({ company_id: companyId, semana, ...t })));
  if (error) console.warn('[hashtags] guardar feed', error.message);
  return { costo: r.costo, temas: error ? 0 : tarjetas.length };
}

/**
 * Guarda las alertas de tendencia emergente (una por hashtag y semana) y
 * avisa al administrador y al director solo de las nuevas: un hashtag que ya
 * alertó en las últimas 4 semanas no vuelve a notificar.
 */
async function guardarAlertas(svc: SupabaseClient, companyId: number, alertas: any[]) {
  const { data: previas } = await svc.from('hashtag_emerging_alerts').select('tag').eq('company_id', companyId)
    .gte('semana', lunesDe(-28)).in('tag', alertas.map((a) => a.tag));
  const ya = new Set((previas ?? []).map((a: any) => a.tag));
  const { error } = await svc.from('hashtag_emerging_alerts').upsert(alertas, { onConflict: 'company_id,tag,semana', ignoreDuplicates: true });
  if (error) { console.warn('[hashtags] alertas', error.message); return; }
  const nuevas = alertas.filter((a) => !ya.has(a.tag));
  if (!nuevas.length) return;
  const texto = nuevas.slice(0, 3).map((a) => `#${a.tag} (${a.velocidad > 0 ? '+' : ''}${a.velocidad} %)`).join(', ');
  const mensaje = `🚨 Tendencia emergente detectada: ${texto}${nuevas.length > 3 ? ` y ${nuevas.length - 3} más` : ''}. Revísala en Inspiración → Tendencias externas.`;
  const { data: miembros } = await svc.from('company_memberships').select('user_id').eq('company_id', companyId).eq('active', true).in('role', ['company_admin', 'director']);
  const filas = (miembros ?? []).map((m: any) => ({ company_id: companyId, recipient_id: m.user_id, message: mensaje }));
  if (filas.length) await svc.from('notifications').insert(filas);
}

/**
 * Cierra las predicciones cuyo horizonte ya pasó: compara la base con la
 * primera medición semanal desde el horizonte (si el hashtag se siguió midiendo).
 */
async function resolverPredicciones(svc: SupabaseClient) {
  const { data: abiertas } = await svc.from('hashtag_growth_predictions').select('tag, semana, horizonte_dias, base_mediana, horizonte')
    .is('resolved_at', null).lte('horizonte', fechaMx()).limit(500);
  if (!abiertas?.length) return 0;
  const desde = abiertas.reduce((a: string, p: any) => (p.horizonte < a ? p.horizonte : a), abiertas[0].horizonte);
  const { data: hist } = await svc.from('hashtag_metrics_history').select('tag, semana, mediana_interacciones')
    .in('tag', [...new Set(abiertas.map((p: any) => p.tag))]).gte('semana', lunesDe(-7 - Math.round((Date.now() - Date.parse(desde)) / 86_400_000)))
    .order('semana', { ascending: true });
  let n = 0;
  for (const p of abiertas) {
    const h = (hist ?? []).find((x: any) => x.tag === p.tag && x.semana >= lunesDeFecha(p.horizonte) && x.mediana_interacciones != null);
    if (!h) continue;
    const actual = Number(h.mediana_interacciones);
    await svc.from('hashtag_growth_predictions').update({ actual_mediana: actual, crecio: actual > Number(p.base_mediana), resolved_at: new Date().toISOString() })
      .eq('tag', p.tag).eq('semana', p.semana).eq('horizonte_dias', p.horizonte_dias);
    n++;
  }
  return n;
}

function lunesDeFecha(f: string) {
  const d = new Date(`${f}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

async function semanal(svc: SupabaseClient, inicio: number) {
  try { await resolverPredicciones(svc); } catch (e) { console.warn('[hashtags] predicciones', (e as Error).message); }
  const { data: empresas } = await svc.from('companies').select('id').eq('active', true).not('industry', 'is', null);
  const hace6 = new Date(Date.now() - 6 * 86_400_000).toISOString();
  const { data: recientes } = await svc.from('hashtag_runs').select('company_id').gte('created_at', hace6).is('error', null);
  const hechas = new Set((recientes ?? []).map((r: any) => r.company_id));
  const resultados = [];
  for (const e of empresas ?? []) {
    if (hechas.has(e.id)) continue;
    if (Date.now() - inicio > PRESUPUESTO_MS - 40_000) break;     // la siguiente hora sigue
    try { resultados.push({ company_id: e.id, ...(await calcular(svc, e.id, 'cron', null)) }); }
    catch (err) { resultados.push({ company_id: e.id, error: (err as Error).message }); }
  }
  return resultados;
}

// ── Servidor ───────────────────────────────────────────────────────
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method Not Allowed' }, 405);
  const inicio = Date.now();
  const svc = createClient(SUPABASE_URL, SERVICE_ROLE);
  const body = await req.json().catch(() => ({}));
  if (!ANTHROPIC_KEY) return json({ error: 'La IA no está configurada' }, 503);

  const secreto = req.headers.get('x-cron-secret');
  if (secreto) {
    const { data: ok } = await svc.rpc('cron_secret_ok', { p_secret: secreto });
    if (ok !== true) return json({ error: 'No autorizado' }, 401);
    if (body.modo === 'aprender') {
      const resultados = await aprenderTodas(svc, inicio);
      console.log('[hashtags] aprender', JSON.stringify(resultados));
      return json({ ok: true, resultados });
    }
    if (body.modo !== 'semanal') return json({ error: 'Modo no válido' }, 400);
    const resultados = await semanal(svc, inicio);
    console.log('[hashtags] semanal', JSON.stringify(resultados));
    return json({ ok: true, resultados });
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

  try {
    if (body.action === 'recomendar') {
      if (!['company_admin', 'director', 'super_admin'].includes(rol)) return json({ error: 'Solo el administrador o el director pueden recalcular.' }, 403);
      const [{ data: ultima }, { data: empresa }] = await Promise.all([
        svc.from('hashtag_runs').select('created_at, industry, industry_other, city, state').eq('company_id', companyId).is('error', null)
          .order('created_at', { ascending: false }).limit(1).maybeSingle(),
        svc.from('companies').select('industry, industry_other, city, state').eq('id', companyId).maybeSingle(),
      ]);
      const cambio = !ultima || ultima.industry !== empresa?.industry || (ultima.industry_other ?? null) !== (empresa?.industry_other ?? null) || ultima.city !== empresa?.city || ultima.state !== empresa?.state;
      if (!cambio && Date.now() - Date.parse(ultima.created_at) < ESPERA_MANUAL_MS) {
        return json({ error: 'Los hashtags se calcularon hace menos de 6 horas. Se recalculan solos cada lunes o al cambiar el giro o la ciudad.' }, 429);
      }
      const r = await calcular(svc, companyId, 'manual', user.id);
      if ('error' in r) return json({ error: r.error }, r.status as number);
      return json(r);
    }
  } catch (e) {
    console.error('[hashtags]', (e as Error).message);
    return json({ error: 'No se pudo completar. Intenta de nuevo.' }, 500);
  }
  return json({ error: 'Acción no válida' }, 400);
});
