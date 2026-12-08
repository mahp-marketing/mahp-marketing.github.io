// #️⃣ Descubrimiento inteligente de hashtags (v55, RFC-003).
//
// Formas de llamarla:
//   * pg_cron los lunes: { modo: 'semanal' } + x-cron-secret → recalcula las
//     empresas con giro cuya última corrida tiene más de 6 días (las que no
//     alcancen en 150 s se toman en la siguiente hora).
//   * Con la sesión del usuario: { company_id?, action: 'recomendar' }
//     → recalcula ahora (admin o director; una vez cada 6 h salvo que
//       haya cambiado el giro o la ciudad).
// Pasos: la IA propone hashtags en tres capas → se miden con la búsqueda
// oficial de Instagram los ~10 más relevantes sin medición vigente, sin
// pasar el límite de Meta (30 distintos por cuenta en 7 días) → el código
// calcula el score (40/30/20/10 + aprendizaje propio ±10).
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
  elegirParaMedir, ESQUEMA_HASHTAGS, type Evidencia, evidenciaPropia, evidenciaRed, type Medicion, medir,
  MIN_USOS_APRENDIZAJE, normalizarTag, type Propuesta, recomendar, SISTEMA_HASHTAGS, validarPropuesta, VIGENCIA_MEDICION_DIAS,
} from '../_shared/ai/hashtags.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANTHROPIC_KEY = Deno.env.get('ANTHROPIC_API_KEY') ?? '';
const GRAPH = 'https://graph.facebook.com/v26.0';
const ESPERA_MANUAL_MS = 6 * 3600_000;
const PRESUPUESTO_MS = 120_000;
const GIROS: Record<string, string> = {
  restaurante: 'Restaurante', cafeteria: 'Cafetería', retail: 'Retail / tienda', belleza: 'Belleza / estética', servicios: 'Servicios',
  salud: 'Salud / fitness', educacion: 'Educación', inmobiliaria: 'Bienes raíces', automotriz: 'Automotriz', otro: 'Otro',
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
async function evidencias(svc: SupabaseClient, companyId: number, industry: string) {
  const desde = new Date(Date.now() - 180 * 86_400_000).toISOString();
  const [{ data: ajustes }, { data: piezas }, { data: terminos }] = await Promise.all([
    svc.from('content_hub_settings').select('weights, threshold, min_age_hours').eq('company_id', companyId).maybeSingle(),
    svc.from('meta_content_insights').select('channel, media_id, media_type, caption, published_at, metrics').eq('company_id', companyId).gte('published_at', desde),
    svc.from('platform_terms').select('id').order('published_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  const indices = calcularIndices((piezas ?? []) as any, normalizarAjustes(ajustes));
  const propia = evidenciaPropia((piezas ?? []).map((p: any) => {
    const i = indices.get(p.media_id);
    return { caption: p.caption, indice: i?.maduro ? i.indice : null };
  }));

  // Red MAHP: solo si esta empresa y las demás aceptaron compartir (términos vigentes) y son del mismo giro.
  let red = new Map<string, number>();
  if (terminos?.id) {
    const { data: acept } = await svc.from('company_terms_acceptance').select('company_id').eq('terms_id', terminos.id);
    const aceptan = new Set((acept ?? []).map((a: any) => a.company_id));
    if (aceptan.has(companyId)) {
      const { data: mismas } = await svc.from('companies').select('id').eq('industry', industry).eq('active', true).neq('id', companyId);
      const ids = (mismas ?? []).map((c: any) => c.id).filter((id: number) => aceptan.has(id));
      if (ids.length >= 2) {
        const { data: otras } = await svc.from('meta_content_insights').select('company_id, caption').in('company_id', ids)
          .gte('published_at', new Date(Date.now() - 90 * 86_400_000).toISOString()).limit(3000);
        red = evidenciaRed((otras ?? []) as any);
      }
    }
  }
  return { propia, red };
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

// ── IA ──────────────────────────────────────────────────────────────
async function proponer(svc: SupabaseClient, companyId: number, userId: string | null, contenido: string) {
  const ledger = new SupabaseLedger(svc);
  const limites = await ledger.limits(companyId);
  if (!limites || limites.suspended) return { error: 'La IA está suspendida para esta empresa.', status: 503 };
  const modelo = limites.defaultModel;
  const maxSalida = 3500;
  const reserva = await ledger.reserve({
    companyId, useCase: 'inspiracion', modelId: modelo.modelId, userId,
    estCostUsd: costoMaximoUsd(modelo, estimarTokens(SISTEMA_HASHTAGS + contenido), maxSalida + modelo.reasoningAllowance),
  });
  if (reserva.usageId === null) return { error: 'Se agotó el presupuesto de IA de hoy.', status: 402 };
  const res = await new AnthropicProvider(ANTHROPIC_KEY, { timeoutMs: 90_000, maxRetries: 1 }).complete({
    model: modelo, system: SISTEMA_HASHTAGS, messages: [{ role: 'user', content: contenido }],
    maxOutputTokens: maxSalida, jsonSchema: ESQUEMA_HASHTAGS as unknown as Record<string, unknown>,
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
async function medirHashtag(ig: { page_id: string; page_access_token: string }, tag: string): Promise<Medicion> {
  const b = await getJson(`${GRAPH}/ig_hashtag_search?${new URLSearchParams({ user_id: ig.page_id, q: tag, access_token: ig.page_access_token })}`);
  const id = b.data?.[0]?.id;
  if (!id) return medir([], []);
  const pedir = (borde: string, campos: string) => getJson(`${GRAPH}/${id}/${borde}?${new URLSearchParams({
    user_id: ig.page_id, limit: '50', fields: campos, access_token: ig.page_access_token })}`);
  const [top, rec] = await Promise.all([
    pedir('top_media', 'like_count,comments_count,timestamp,media_type'),
    pedir('recent_media', 'timestamp').catch(() => ({ data: [] })),
  ]);
  return medir(top.data ?? [], rec.data ?? []);
}

// ── Cálculo de una empresa ──────────────────────────────────────────
async function calcular(svc: SupabaseClient, companyId: number, trigger: 'manual' | 'cron', userId: string | null) {
  const { data: empresa } = await svc.from('companies').select('industry, city, state').eq('id', companyId).maybeSingle();
  if (!empresa?.industry) return { error: 'Primero elige el giro de tu negocio.', status: 400 };
  const log = { company_id: companyId, trigger, industry: empresa.industry, city: empresa.city, state: empresa.state, created_by: userId };

  const [{ propia, red }, eventos, { data: fuentes }, { data: ig }] = await Promise.all([
    evidencias(svc, companyId, empresa.industry),
    eventosProximos(svc, companyId, empresa.city, empresa.state),
    svc.from('trend_sources').select('value').eq('company_id', companyId).eq('kind', 'instagram_hashtag').eq('active', true),
    svc.from('company_meta_pages').select('page_id, page_access_token').eq('company_id', companyId).eq('channel', 'instagram').eq('active', true).maybeSingle(),
  ]);
  const siguiendo = (fuentes ?? []).map((f: any) => normalizarTag(f.value)).filter(Boolean) as string[];
  const buenosPropios = [...propia.entries()].filter(([, v]) => v.n >= 2).sort((a, b) => b[1].indice - a[1].indice).slice(0, 12);

  // 1. Propuesta de la IA en tres capas.
  const mes = new Date().toLocaleDateString('es-MX', { month: 'long', year: 'numeric', timeZone: 'America/Mexico_City' });
  const contenido = [
    `<negocio>\nGiro: ${escaparDatos(GIROS[empresa.industry] ?? empresa.industry)}\nCiudad: ${escaparDatos(empresa.city ?? 'sin definir')}\nEstado: ${escaparDatos(empresa.state ?? 'sin definir')}\nMes actual: ${mes}\n</negocio>`,
    `<eventos_proximos>\n${eventos.map((e: any) => `- ${escaparDatos(e.title)} (${e.starts_on} a ${e.ends_on})`).join('\n') || '(sin eventos registrados)'}\n</eventos_proximos>`,
    `<hashtags_que_ya_sigue>\n${siguiendo.map((t) => `#${t}`).join(' ') || '(ninguno)'}\n</hashtags_que_ya_sigue>`,
    `<sus_hashtags_con_mejor_rendimiento>\n${buenosPropios.map(([t, v]) => `#${t} (índice ${v.indice} en ${v.n} publicaciones)`).join('\n') || '(sin datos)'}\n</sus_hashtags_con_mejor_rendimiento>`,
  ].join('\n');
  const r = await proponer(svc, companyId, userId, contenido);
  if ('error' in r) {
    await svc.from('hashtag_runs').insert({ ...log, error: r.error, cost_usd: r.costo ?? null });
    return { error: r.error, status: r.status };
  }
  const propuestas: Propuesta[] = validarPropuesta(r.texto!);
  // Lo que ya le funciona y la IA no incluyó entra en la capa 1.
  for (const [tag, v] of propia) {
    if (v.n >= MIN_USOS_APRENDIZAJE && v.indice >= 60 && !propuestas.some((p) => p.tag === tag)) {
      propuestas.push({ tag, capa: 1, afinidad: 'alta', local: false, motivo: `Ya lo usas y te funciona: índice ${v.indice} en ${v.n} publicaciones.` });
    }
  }
  if (propuestas.length < 5) {
    await svc.from('hashtag_runs').insert({ ...log, propuestas: propuestas.length, error: 'La IA propuso muy pocos hashtags válidos.', cost_usd: r.costo });
    return { error: 'La IA propuso muy pocos hashtags válidos. Intenta de nuevo.', status: 502 };
  }

  // 2. Medición con Instagram, sin pasar el límite semanal de Meta.
  const tags = propuestas.map((p) => p.tag);
  const hace7 = new Date(Date.now() - VIGENCIA_MEDICION_DIAS * 86_400_000).toISOString();
  const { data: cache } = await svc.from('hashtag_metrics').select('*').in('tag', tags);
  // Medido hace menos de 7 días (aunque no haya tenido resultados): no se vuelve a gastar cupo.
  const vigentes = new Set((cache ?? []).filter((m: any) => m.measured_at >= hace7).map((m: any) => m.tag));
  let usados = new Set<string>(siguiendo);
  let avisoMeta: string | null = null;
  let medidos = 0;
  if (ig) {
    const { data: consultas } = await svc.from('hashtag_queries').select('tag').eq('ig_user_id', ig.page_id).gte('queried_at', hace7);
    usados = new Set([...usados, ...(consultas ?? []).map((q: any) => q.tag)]);
    const evRel = (t: string): Evidencia => ({ propias_n: propia.get(t)?.n ?? 0, propias_indice: propia.get(t)?.indice ?? null, red_empresas: red.get(t) ?? 0 });
    const relDe = (p: Propuesta) => recomendar(p, evRel(p.tag), null, empresa.city, empresa.state).relevancia;
    for (const tag of elegirParaMedir(propuestas.map((p) => ({ tag: p.tag, relevancia: relDe(p) })), vigentes, usados)) {
      if (!usados.has(tag)) await svc.from('hashtag_queries').insert({ ig_user_id: ig.page_id, tag });
      usados.add(tag);
      try {
        const m = await medirHashtag(ig, tag);
        await svc.from('hashtag_metrics').upsert({ tag, ...m, error: m.top_n ? null : 'Sin publicaciones destacadas', measured_at: new Date().toISOString() });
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

  // 3. Score con datos reales.
  const { data: medidas } = await svc.from('hashtag_metrics').select('*').in('tag', tags).gte('measured_at', hace7).is('error', null);
  const porTag = new Map((medidas ?? []).map((m: any) => [m.tag, {
    top_n: m.top_n, mediana_interacciones: m.mediana_interacciones == null ? null : Number(m.mediana_interacciones),
    p75_interacciones: m.p75_interacciones == null ? null : Number(m.p75_interacciones),
    recientes_7d: m.recientes_7d, nuevas_24h: m.nuevas_24h, reels_pct: m.reels_pct,
  } as Medicion]));
  const ahora = new Date().toISOString();
  const filas = propuestas.map((p) => {
    const ev: Evidencia = { propias_n: propia.get(p.tag)?.n ?? 0, propias_indice: propia.get(p.tag)?.indice ?? null, red_empresas: red.get(p.tag) ?? 0 };
    return { company_id: companyId, ...recomendar(p, ev, porTag.get(p.tag) ?? null, empresa.city, empresa.state), computed_at: ahora };
  });
  await svc.from('hashtag_recommendations').delete().eq('company_id', companyId);
  const { error } = await svc.from('hashtag_recommendations').insert(filas);
  if (error) {
    await svc.from('hashtag_runs').insert({ ...log, propuestas: filas.length, medidos, error: error.message, cost_usd: r.costo });
    return { error: 'No se pudieron guardar las recomendaciones.', status: 500 };
  }
  await svc.from('hashtag_runs').insert({ ...log, propuestas: filas.length, medidos, usados_semana: ig ? usados.size : null, cost_usd: r.costo, aviso: avisoMeta });
  return { ok: true, propuestas: filas.length, medidos, aviso: avisoMeta, usados_semana: ig ? usados.size : null };
}

async function semanal(svc: SupabaseClient, inicio: number) {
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
        svc.from('hashtag_runs').select('created_at, industry, city, state').eq('company_id', companyId).is('error', null)
          .order('created_at', { ascending: false }).limit(1).maybeSingle(),
        svc.from('companies').select('industry, city, state').eq('id', companyId).maybeSingle(),
      ]);
      const cambio = !ultima || ultima.industry !== empresa?.industry || ultima.city !== empresa?.city || ultima.state !== empresa?.state;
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
