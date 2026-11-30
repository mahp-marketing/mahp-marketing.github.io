// Contenido maestro (v40): biblioteca de contenido de alto rendimiento.
//
// Con la sesión del usuario: { company_id, action }
//   - 'guardar'  { channel, media_id, category_id?, score? }
//       Copia la pieza de meta_content_insights a content_library con
//       sus cifras de ese momento y una copia de la imagen en el bucket
//       "contenido" (la URL de Meta caduca). Admin, director o super.
//   - 'analizar' { library_id }
//       Claude analiza la pieza con sus cifras, su índice y las mejores
//       piezas del mismo formato (solo datos de la empresa, sin
//       imágenes). Cifras inventadas → la frase se descarta. Se cobra al
//       presupuesto de IA (use_case 'contenido'). Admin, director o super.
//   - 'quitar'   { library_id } (v41) — borra el elemento y su imagen.
// Guardar, quitar, analizar, notas y ajustes quedan en audit_log (v41).
// Las ediciones simples (categoría, etiquetas, notas, campaña, estado,
// quitar) van directo a la tabla con RLS; no pasan por aquí.
// deno-lint-ignore-file no-explicit-any
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { AnthropicProvider } from '../_shared/ai/anthropic.ts';
import { SupabaseLedger } from '../_shared/ai/ledger.ts';
import { costoMaximoUsd } from '../_shared/ai/models.ts';
import { escaparDatos, estimarTokens } from '../_shared/ai/context.ts';
import {
  armarDatosContenido, ESQUEMA_CONTENIDO, normalizarAjustes, SISTEMA_CONTENIDO, validarAnalisisContenido,
} from '../_shared/ai/contenido.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANTHROPIC_KEY = Deno.env.get('ANTHROPIC_API_KEY') ?? '';
const MAX_SALIDA = 1800;
const ESPERA_ANALISIS_MS = 2 * 60_000;
const MAX_IMAGEN = 5 * 1024 * 1024;
const TIPOS_IMAGEN: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

async function copiarImagen(svc: SupabaseClient, companyId: number, pieza: any): Promise<string | null> {
  let bytes: Uint8Array | null = null, tipo = '';
  if (pieza.archived_path) {
    // Historia: ya hay copia en "historias" (v39); la URL de Meta ya caducó.
    const { data } = await svc.storage.from('historias').download(pieza.archived_path);
    if (data) { bytes = new Uint8Array(await data.arrayBuffer()); tipo = data.type || 'image/jpeg'; }
  }
  if (!bytes && /^https:\/\//.test(pieza.thumbnail_url ?? '')) {
    const res = await fetch(pieza.thumbnail_url);
    tipo = (res.headers.get('content-type') ?? '').split(';')[0].trim();
    if (res.ok) bytes = new Uint8Array(await res.arrayBuffer());
  }
  if (!bytes || !TIPOS_IMAGEN[tipo] || bytes.length > MAX_IMAGEN) return null;
  const ruta = `${companyId}/${pieza.channel}_${pieza.media_id}.${TIPOS_IMAGEN[tipo]}`;
  const { error } = await svc.storage.from('contenido').upload(ruta, bytes, { contentType: tipo, upsert: true });
  if (error) { console.warn('[contenido-maestro] copia de imagen', error.message); return null; }
  return ruta;
}

async function guardar(svc: SupabaseClient, companyId: number, userId: string, body: any) {
  const { data: pieza } = await svc.from('meta_content_insights')
    .select('channel, media_id, media_type, caption, permalink, thumbnail_url, published_at, metrics, archived_path')
    .eq('company_id', companyId).eq('channel', String(body.channel)).eq('media_id', String(body.media_id)).maybeSingle();
  if (!pieza) return json({ error: 'No se encontró esa publicación en esta empresa.' }, 404);
  const { data: ya } = await svc.from('content_library').select('id')
    .eq('company_id', companyId).eq('channel', pieza.channel).eq('media_id', pieza.media_id).maybeSingle();
  if (ya) return json({ ok: true, id: ya.id, ya_estaba: true });

  let categoria: number | null = Number(body.category_id) || null;
  if (categoria) {
    const { data: c } = await svc.from('content_library_categories').select('id').eq('id', categoria).eq('company_id', companyId).maybeSingle();
    if (!c) categoria = null;
  }
  const score = Number(body.score);
  const imagen = await copiarImagen(svc, companyId, pieza);
  const { data, error } = await svc.from('content_library').insert({
    company_id: companyId, channel: pieza.channel, media_id: pieza.media_id, media_type: pieza.media_type,
    caption: pieza.caption, permalink: pieza.permalink, published_at: pieza.published_at,
    image_path: imagen, image_ref: pieza.thumbnail_url, metrics_at_save: pieza.metrics ?? {},
    score_at_save: Number.isFinite(score) && body.score != null ? Math.max(0, Math.min(100, Math.round(score))) : null,
    category_id: categoria, saved_by: userId,
  }).select('id').single();
  if (error) return json({ error: `No se pudo guardar: ${error.message}` }, 500);
  return json({ ok: true, id: data.id, imagen: Boolean(imagen) });
}

async function analizar(svc: SupabaseClient, companyId: number, userId: string, body: any) {
  const { data: item } = await svc.from('content_library')
    .select('id, channel, media_id, media_type, caption, published_at, metrics_at_save, tags, campaign, ai_analysis_at, category:content_library_categories(name)')
    .eq('id', Number(body.library_id)).eq('company_id', companyId).maybeSingle();
  if (!item) return json({ error: 'No está en la biblioteca de esta empresa.' }, 404);
  if (item.ai_analysis_at && Date.now() - Date.parse(item.ai_analysis_at) < ESPERA_ANALISIS_MS) {
    return json({ error: 'Se analizó hace un momento. Intenta de nuevo en un par de minutos.' }, 429);
  }
  const desde = new Date(Date.now() - 90 * 86_400_000).toISOString();
  const [{ data: piezas }, { data: ajustesFila }, { data: actual }] = await Promise.all([
    svc.from('meta_content_insights').select('channel, media_id, media_type, caption, published_at, metrics')
      .eq('company_id', companyId).eq('channel', item.channel).gte('published_at', desde).limit(1500),
    svc.from('content_hub_settings').select('weights, threshold, min_age_hours').eq('company_id', companyId).maybeSingle(),
    svc.from('meta_content_insights').select('metrics').eq('company_id', companyId)
      .eq('channel', item.channel).eq('media_id', item.media_id).maybeSingle(),
  ]);
  const pieza = {
    channel: item.channel, media_id: item.media_id, media_type: item.media_type, caption: item.caption,
    published_at: item.published_at, metrics: actual?.metrics ?? item.metrics_at_save,
  };
  const datos = armarDatosContenido(pieza, (piezas ?? []) as any, normalizarAjustes(ajustesFila), {
    categoria: (item as any).category?.name ?? null, etiquetas: item.tags ?? [], campana: item.campaign,
  });
  const contenido = `<datos>\n${escaparDatos(datos)}\n</datos>`;

  const ledger = new SupabaseLedger(svc);
  const limites = await ledger.limits(companyId);
  if (!limites || limites.suspended) return json({ error: 'La IA está suspendida para esta empresa.' }, 503);
  const modelo = limites.defaultModel;
  const reserva = await ledger.reserve({
    companyId, useCase: 'contenido', modelId: modelo.modelId, userId,
    estCostUsd: costoMaximoUsd(modelo, estimarTokens(SISTEMA_CONTENIDO + contenido), MAX_SALIDA + modelo.reasoningAllowance),
  });
  if (reserva.usageId === null) return json({ error: 'Se agotó el presupuesto de IA de hoy.' }, 402);
  const res = await new AnthropicProvider(ANTHROPIC_KEY, { timeoutMs: 60_000, maxRetries: 1 }).complete({
    model: modelo, system: SISTEMA_CONTENIDO, messages: [{ role: 'user', content: contenido }],
    maxOutputTokens: MAX_SALIDA, jsonSchema: ESQUEMA_CONTENIDO as unknown as Record<string, unknown>,
  });
  await ledger.settle({
    usageId: reserva.usageId, inputTokens: res.inputTokens, outputTokens: res.outputTokens,
    latencyMs: res.latencyMs, status: res.ok ? 'liquidada' : 'fallida', errorKind: res.error?.kind ?? null,
  });
  if (!res.ok) {
    console.error('[contenido-maestro] analizar', companyId, res.error?.kind, res.error?.detail);
    return json({ error: 'No se pudo analizar ahora. Intenta más tarde.' }, 502);
  }
  const analisis = validarAnalisisContenido(res.text, datos);
  if (!analisis) return json({ error: 'El análisis salió incompleto. Intenta de nuevo.' }, 502);
  if (analisis.quitadas) console.warn('[contenido-maestro] frases con cifras sin fuente descartadas', companyId, analisis.quitadas);
  const { error } = await svc.from('content_library').update({
    ai_analysis: { ...analisis, modelo: modelo.modelId }, ai_analysis_at: new Date().toISOString(), ai_analysis_by: userId,
  }).eq('id', item.id).eq('company_id', companyId);
  if (error) return json({ error: `No se pudo guardar el análisis: ${error.message}` }, 500);
  return json({ ok: true });
}

// Quitar de la biblioteca: borra también la copia de la imagen (el
// navegador no puede borrar en el bucket). El borrado queda en audit_log
// por trigger (v41) con el usuario que lo pidió.
async function quitar(svc: SupabaseClient, supaUser: SupabaseClient, companyId: number, body: any) {
  const { data: item } = await svc.from('content_library').select('id, image_path')
    .eq('id', Number(body.library_id)).eq('company_id', companyId).maybeSingle();
  if (!item) return json({ error: 'No está en la biblioteca de esta empresa.' }, 404);
  // Con la sesión del usuario: el RLS vuelve a validar y el trigger registra a quién.
  const { error } = await supaUser.from('content_library').delete().eq('id', item.id).eq('company_id', companyId);
  if (error) return json({ error: `No se pudo quitar: ${error.message}` }, 500);
  if (item.image_path) {
    const { error: e2 } = await svc.storage.from('contenido').remove([item.image_path]);
    if (e2) console.warn('[contenido-maestro] borrar imagen', item.image_path, e2.message);
  }
  return json({ ok: true });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method Not Allowed' }, 405);
  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'No autorizado' }, 401);
  const supaUser = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authHeader } } });
  const { data: { user } } = await supaUser.auth.getUser();
  if (!user) return json({ error: 'Sesión inválida' }, 401);

  const body = await req.json().catch(() => ({}));
  const companyId = Number(body.company_id);
  if (!companyId) return json({ error: 'Falta company_id' }, 400);
  const [{ data: rol }, { data: empresa }] = await Promise.all([supaUser.rpc('my_role'), supaUser.rpc('my_company_id')]);
  const permitido = rol === 'super_admin' || (empresa === companyId && ['company_admin', 'director'].includes(rol));
  if (!permitido) return json({ error: 'Solo el administrador o el director pueden hacer esto.' }, 403);

  const svc = createClient(SUPABASE_URL, SERVICE_ROLE);
  if (body.action === 'guardar') return await guardar(svc, companyId, user.id, body);
  if (body.action === 'quitar') return await quitar(svc, supaUser, companyId, body);
  if (body.action === 'analizar') {
    if (!ANTHROPIC_KEY) return json({ error: 'La IA no está configurada' }, 503);
    return await analizar(svc, companyId, user.id, body);
  }
  return json({ error: 'Acción no válida' }, 400);
});
