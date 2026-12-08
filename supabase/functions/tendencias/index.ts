// Tendencias externas (Inspiración fase 3, v49).
//
// Formas de llamarla:
//   * pg_cron diario: { modo: 'cron' } + x-cron-secret → actualiza las
//     fuentes de todas las empresas.
//   * Con la sesión del usuario: { company_id?, action }
//       - 'actualizar' → actualiza las fuentes de su empresa ahora (admin
//         o director; una vez cada 30 min).
//       - 'traducir' → traduce al español los títulos pendientes (cualquier
//         miembro; solo los que aún no tienen traducción, v51).
//       - 'ocultar' { trend_id } → la quita de la lista de la empresa (admin
//         o director); no vuelve aunque siga en el hashtag (v51).
//       - 'analizar' { trend_id } → la IA explica por qué funciona, el
//         patrón, emoción, gatillo, formato, dificultad y una idea para el
//         negocio (cualquier miembro; se cobra a la IA de la empresa).
// Fuentes: YouTube Data API (search.list + videos.list, clave
// YOUTUBE_API_KEY; las URLs con la clave nunca se registran) e Instagram
// Business Discovery con la conexión de Instagram de la empresa, y
// hashtags de Instagram (v50, requiere "Instagram Public Content Access").
// Se despliega con --no-verify-jwt (pg_cron no tiene JWT); la
// autorización se valida aquí.
// deno-lint-ignore-file no-explicit-any
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { AnthropicProvider } from '../_shared/ai/anthropic.ts';
import { SupabaseLedger } from '../_shared/ai/ledger.ts';
import { costoMaximoUsd } from '../_shared/ai/models.ts';
import { escaparDatos, estimarTokens } from '../_shared/ai/context.ts';
import {
  datosTendencia, deHashtag, deInstagram, deYouTube, entradaTraduccion, ESQUEMA_ANALISIS_TENDENCIA, ESQUEMA_TRADUCCION, hashtagValido,
  MAX_TRADUCCIONES, puntajes, SISTEMA_TENDENCIA, SISTEMA_TRADUCCION, type Tendencia, usuarioInstagram, validarAnalisisTendencia, validarTraducciones,
} from '../_shared/ai/tendencias.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANTHROPIC_KEY = Deno.env.get('ANTHROPIC_API_KEY') ?? '';
const YOUTUBE_KEY = Deno.env.get('YOUTUBE_API_KEY') ?? '';
const GRAPH = 'https://graph.facebook.com/v26.0';
const ESPERA_MS = 30 * 60_000;
const CONCURRENCIA = 4;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

async function getJson(url: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const e = new Error(data.error?.message ?? `respuesta ${res.status}`) as Error & { code?: number };
    e.code = data.error?.code;
    throw e;
  }
  return data;
}

async function deBusquedaYouTube(q: string): Promise<Tendencia[]> {
  if (!YOUTUBE_KEY) throw new Error('Falta la clave de YouTube (YOUTUBE_API_KEY)');
  const desde = new Date(Date.now() - 14 * 86_400_000).toISOString();
  const p = new URLSearchParams({
    part: 'id', type: 'video', videoDuration: 'short', order: 'viewCount', publishedAfter: desde,
    regionCode: 'MX', relevanceLanguage: 'es', maxResults: '15', q, key: YOUTUBE_KEY,
  });
  const busq = await getJson(`https://www.googleapis.com/youtube/v3/search?${p}`);
  const ids = (busq.items ?? []).map((i: any) => i.id?.videoId).filter(Boolean);
  if (!ids.length) return [];
  const v = await getJson(`https://www.googleapis.com/youtube/v3/videos?${new URLSearchParams({
    part: 'snippet,statistics,contentDetails', id: ids.join(','), key: YOUTUBE_KEY })}`);
  return deYouTube(v.items ?? []);
}

async function deCuentaInstagram(svc: SupabaseClient, companyId: number, usuario: string): Promise<Tendencia[]> {
  const { data: ig } = await svc.from('company_meta_pages').select('page_id, page_access_token')
    .eq('company_id', companyId).eq('channel', 'instagram').eq('active', true).maybeSingle();
  if (!ig) throw new Error('La empresa no tiene Instagram conectado');
  const campos = (conMiniatura: boolean) =>
    `business_discovery.username(${usuario}){followers_count,media.limit(20){id,caption,like_count,comments_count,media_type,media_product_type,permalink,timestamp,media_url${conMiniatura ? ',thumbnail_url' : ''}}}`;
  let data: any;
  try {
    data = await getJson(`${GRAPH}/${ig.page_id}?${new URLSearchParams({ fields: campos(true), access_token: ig.page_access_token })}`);
  } catch (e) {
    if ((e as any).code !== 100) throw e;
    // Campo no soportado en esta versión: sin miniatura de video.
    data = await getJson(`${GRAPH}/${ig.page_id}?${new URLSearchParams({ fields: campos(false), access_token: ig.page_access_token })}`);
  }
  return deInstagram(data.business_discovery, usuario);
}

// Hashtag de Instagram (v50): ig_hashtag_search + top_media. Requiere que
// Meta apruebe "Instagram Public Content Access"; si no, se avisa claro.
// Límite de Meta: 30 hashtags distintos por cuenta en 7 días.
async function deHashtagInstagram(svc: SupabaseClient, companyId: number, tag: string): Promise<Tendencia[]> {
  const { data: ig } = await svc.from('company_meta_pages').select('page_id, page_access_token')
    .eq('company_id', companyId).eq('channel', 'instagram').eq('active', true).maybeSingle();
  if (!ig) throw new Error('La empresa no tiene Instagram conectado');
  try {
    const b = await getJson(`${GRAPH}/ig_hashtag_search?${new URLSearchParams({ user_id: ig.page_id, q: tag, access_token: ig.page_access_token })}`);
    const id = b.data?.[0]?.id;
    if (!id) return [];
    const top = await getJson(`${GRAPH}/${id}/top_media?${new URLSearchParams({
      user_id: ig.page_id, limit: '30', access_token: ig.page_access_token,
      fields: 'id,caption,media_type,comments_count,like_count,permalink,timestamp,media_url,children{media_type,media_url}',
    })}`);
    return deHashtag(top.data ?? [], tag);
  } catch (e) {
    const code = (e as any).code;
    if (code === 10 || code === 200 || code === 3 || /permission|Public Content/i.test((e as Error).message)) {
      // Se conserva el mensaje original de Meta (sin la llave) para diagnosticar.
      throw new Error(`Pendiente de aprobación de Meta (Instagram Public Content Access) — Meta: ${String((e as Error).message).slice(0, 200)}`);
    }
    throw e;
  }
}

async function actualizarEmpresa(svc: SupabaseClient, companyId: number) {
  const { data: fuentes } = await svc.from('trend_sources').select('id, kind, value').eq('company_id', companyId).eq('active', true);
  let total = 0;
  // Hasta 20 fuentes por empresa (v56): se consultan de 4 en 4 para no pasar los 150 s.
  const lista = fuentes ?? [];
  for (let i = 0; i < lista.length; i += CONCURRENCIA) {
    await Promise.all(lista.slice(i, i + CONCURRENCIA).map(async (f: any) => {
    let filas: Tendencia[] = [];
    let error: string | null = null;
    try {
      if (f.kind === 'youtube_busqueda') filas = await deBusquedaYouTube(f.value);
      else if (f.kind === 'instagram_hashtag') {
        const tag = hashtagValido(f.value);
        if (!tag) throw new Error('Hashtag no válido');
        filas = await deHashtagInstagram(svc, companyId, tag);
      } else {
        const u = usuarioInstagram(f.value);
        if (!u) throw new Error('Usuario de Instagram no válido');
        filas = await deCuentaInstagram(svc, companyId, u);
      }
    } catch (e) {
      error = String((e as Error).message).slice(0, 300);
      console.warn('[tendencias]', companyId, f.kind, error);
    }
    if (filas.length) {
      const { error: errUp } = await svc.from('external_trends').upsert(
        filas.map((t) => ({ ...t, company_id: companyId, source_id: f.id, fetched_at: new Date().toISOString() })),
        { onConflict: 'company_id,platform,external_id' });
      if (errUp) error = errUp.message;
      else total += filas.length;
    }
    await svc.from('trend_sources').update({ last_run_at: new Date().toISOString(), last_error: error }).eq('id', f.id);
    }));
  }
  // Limpieza: lo publicado hace más de 45 días ya no es tendencia.
  await svc.from('external_trends').delete().eq('company_id', companyId).lt('published_at', new Date(Date.now() - 45 * 86_400_000).toISOString());
  const { data: todas } = await svc.from('external_trends').select('id, platform, external_id, per_day, engagement, metrics, author, title, thumbnail_url, url, published_at').eq('company_id', companyId);
  const s = puntajes((todas ?? []) as any);
  for (let i = 0; i < (todas ?? []).length; i++) await svc.from('external_trends').update({ score: s[i] }).eq('id', todas![i].id);
  // Historia diaria para la aceleración de Contenido Predictivo (v52).
  const hoyMx = new Date(Date.now() - 6 * 3600_000).toISOString().slice(0, 10);
  if ((todas ?? []).length) {
    const { error: errSnap } = await svc.from('trend_snapshots').upsert((todas ?? []).map((t: any, i: number) => ({
      trend_id: t.id, taken_on: hoyMx, per_day: t.per_day, score: s[i], metrics: t.metrics ?? {},
    })), { onConflict: 'trend_id,taken_on' });
    if (errSnap) console.warn('[tendencias] snapshots', errSnap.message);
  }
  const traducidas = await traducirPendientes(svc, companyId, null).catch((e) => {
    console.warn('[tendencias] traducir', companyId, (e as Error).message);
    return 0;
  });
  return { company_id: companyId, fuentes: fuentes?.length ?? 0, tendencias: total, traducidas };
}

// Títulos al español (v51): las de mayor puntaje primero, una sola vez por
// tendencia. Se cobra a la IA de la empresa (caso de uso "inspiracion").
async function traducirPendientes(svc: SupabaseClient, companyId: number, userId: string | null): Promise<number> {
  if (!ANTHROPIC_KEY) return 0;
  const { data: pendientes } = await svc.from('external_trends').select('id, title')
    .eq('company_id', companyId).is('hidden_at', null).is('title_es', null).not('title', 'is', null)
    .order('score', { ascending: false, nullsFirst: false }).limit(MAX_TRADUCCIONES);
  const filas = (pendientes ?? []).filter((f: any) => String(f.title).trim()) as { id: number; title: string }[];
  if (!filas.length) return 0;
  const contenido = entradaTraduccion(filas);
  const ledger = new SupabaseLedger(svc);
  const limites = await ledger.limits(companyId);
  if (!limites || limites.suspended) return 0;
  const modelo = limites.defaultModel;
  const maxSalida = Math.min(8000, 300 + estimarTokens(contenido) * 2);
  const reserva = await ledger.reserve({
    companyId, useCase: 'inspiracion', modelId: modelo.modelId, userId,
    estCostUsd: costoMaximoUsd(modelo, estimarTokens(SISTEMA_TRADUCCION + contenido), maxSalida + modelo.reasoningAllowance),
  });
  if (reserva.usageId === null) return 0;
  const res = await new AnthropicProvider(ANTHROPIC_KEY, { timeoutMs: 90_000, maxRetries: 1 }).complete({
    model: modelo, system: SISTEMA_TRADUCCION, messages: [{ role: 'user', content: contenido }],
    maxOutputTokens: maxSalida, jsonSchema: ESQUEMA_TRADUCCION as unknown as Record<string, unknown>,
  });
  await ledger.settle({
    usageId: reserva.usageId, inputTokens: res.inputTokens, outputTokens: res.outputTokens,
    latencyMs: res.latencyMs, status: res.ok ? 'liquidada' : 'fallida', errorKind: res.error?.kind ?? null,
  });
  if (!res.ok) return 0;
  const traducciones = validarTraducciones(res.text, filas);
  for (const [id, es] of traducciones) {
    await svc.from('external_trends').update({ title_es: es }).eq('id', id).eq('company_id', companyId);
  }
  return traducciones.size;
}

async function analizar(svc: SupabaseClient, companyId: number, userId: string, body: any) {
  const { data: t } = await svc.from('external_trends').select('*').eq('id', Number(body.trend_id)).eq('company_id', companyId).maybeSingle();
  if (!t) return json({ error: 'No se encontró esa tendencia.' }, 404);
  if (t.analysis) return json({ ok: true, analysis: t.analysis });
  const { data: empresa } = await svc.from('companies').select('industry').eq('id', companyId).maybeSingle();
  const datos = datosTendencia(t as Tendencia, empresa?.industry ?? null);
  const contenido = `<contenido>\n${escaparDatos(datos)}\n</contenido>\n<mi_negocio>\nGiro: ${escaparDatos(empresa?.industry ?? 'sin definir')}\n</mi_negocio>`;

  const ledger = new SupabaseLedger(svc);
  const limites = await ledger.limits(companyId);
  if (!limites || limites.suspended) return json({ error: 'La IA está suspendida para esta empresa.' }, 503);
  const modelo = limites.defaultModel;
  const reserva = await ledger.reserve({
    companyId, useCase: 'inspiracion', modelId: modelo.modelId, userId,
    estCostUsd: costoMaximoUsd(modelo, estimarTokens(SISTEMA_TENDENCIA + contenido), 900 + modelo.reasoningAllowance),
  });
  if (reserva.usageId === null) return json({ error: 'Se agotó el presupuesto de IA de hoy.' }, 402);
  const res = await new AnthropicProvider(ANTHROPIC_KEY, { timeoutMs: 60_000, maxRetries: 1 }).complete({
    model: modelo, system: SISTEMA_TENDENCIA, messages: [{ role: 'user', content: contenido }],
    maxOutputTokens: 900, jsonSchema: ESQUEMA_ANALISIS_TENDENCIA as unknown as Record<string, unknown>,
  });
  await ledger.settle({
    usageId: reserva.usageId, inputTokens: res.inputTokens, outputTokens: res.outputTokens,
    latencyMs: res.latencyMs, status: res.ok ? 'liquidada' : 'fallida', errorKind: res.error?.kind ?? null,
  });
  if (!res.ok) return json({ error: 'No se pudo analizar ahora. Intenta más tarde.' }, 502);
  const analysis = validarAnalisisTendencia(res.text, datos);
  if (!analysis) return json({ error: 'El análisis salió incompleto. Intenta de nuevo.' }, 502);
  await svc.from('external_trends').update({ analysis, analysis_at: new Date().toISOString() }).eq('id', t.id);
  return json({ ok: true, analysis });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method Not Allowed' }, 405);
  const svc = createClient(SUPABASE_URL, SERVICE_ROLE);
  const body = await req.json().catch(() => ({}));

  const secreto = req.headers.get('x-cron-secret');
  if (secreto) {
    const { data: ok } = await svc.rpc('cron_secret_ok', { p_secret: secreto });
    if (ok !== true) return json({ error: 'No autorizado' }, 401);
    const { data: filas } = await svc.from('trend_sources').select('company_id').eq('active', true);
    const empresas = [...new Set((filas ?? []).map((f: any) => f.company_id))];
    const resultados = [];
    for (const c of empresas) {
      try { resultados.push(await actualizarEmpresa(svc, c)); }
      catch (e) { resultados.push({ company_id: c, error: (e as Error).message }); }
    }
    console.log('[tendencias] cron', JSON.stringify(resultados));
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
    if (body.action === 'actualizar') {
      if (!['company_admin', 'director', 'super_admin'].includes(rol)) return json({ error: 'Solo el administrador o el director pueden actualizar.' }, 403);
      const [{ data: ultima }, { count: nuevas }] = await Promise.all([
        svc.from('trend_sources').select('last_run_at').eq('company_id', companyId)
          .not('last_run_at', 'is', null).order('last_run_at', { ascending: false }).limit(1).maybeSingle(),
        svc.from('trend_sources').select('id', { count: 'exact', head: true }).eq('company_id', companyId).is('last_run_at', null),
      ]);
      // Una fuente recién agregada se consulta de inmediato; si no, una vez cada 30 min.
      if (ultima && Date.now() - Date.parse(ultima.last_run_at) < ESPERA_MS && !nuevas) {
        return json({ error: 'Las tendencias se actualizaron hace menos de 30 minutos.' }, 429);
      }
      return json({ ok: true, ...(await actualizarEmpresa(svc, companyId)) });
    }
    if (body.action === 'traducir') {
      return json({ ok: true, traducidas: await traducirPendientes(svc, companyId, user.id) });
    }
    if (body.action === 'ocultar') {
      if (!['company_admin', 'director', 'super_admin'].includes(rol)) return json({ error: 'Solo el administrador o el director pueden quitar tendencias.' }, 403);
      const { data: oculta, error } = await svc.from('external_trends')
        .update({ hidden_at: new Date().toISOString(), hidden_by: user.id })
        .eq('id', Number(body.trend_id)).eq('company_id', companyId).select('id').maybeSingle();
      if (error) throw error;
      if (!oculta) return json({ error: 'No se encontró esa tendencia.' }, 404);
      return json({ ok: true });
    }
    if (body.action === 'analizar') {
      if (!ANTHROPIC_KEY) return json({ error: 'La IA no está configurada' }, 503);
      return await analizar(svc, companyId, user.id, body);
    }
  } catch (e) {
    console.error('[tendencias]', (e as Error).message);
    return json({ error: 'No se pudo completar. Intenta de nuevo.' }, 500);
  }
  return json({ error: 'Acción no válida' }, 400);
});
