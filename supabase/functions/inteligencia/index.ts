// 🧠 MAHP Intelligence OS (RFC-006). Fase 1 (v73): ✨ Analizar marca.
// Fases 2 a 8 (v77), con la sesión del administrador o el director:
//   'cerebro' { forzar? }       → memoria, Growth Score y Brand Score (sin IA; caché 3 h)
//   'plan' { tipo }             → plan semanal | mensual | trimestral (segundo plano)
//   'tarea' { id, decision }    → aceptar (va al calendario) | descartar | hecha | pendiente
//   'preguntar' { pregunta }    → respuesta del Asesor con el contexto del cerebro
//   'auditar'                   → auditoría + Brand Score (segundo plano, 1 por semana)
//   'competidor' { op, … }      → agregar | quitar competidor de Instagram (máx. 10)
//   'posicionar'                → métricas reales + análisis (segundo plano, 1 por semana)
//   'perfil_instagram'          → califica el perfil conectado, leído en vivo (sin IA)
// Crons con x-cron-secret: { modo: 'diario' } (cerebro) y { modo: 'semanal' } (plan de los lunes).
//
// Con la sesión del usuario (company_admin, director o super_admin):
//   { action: 'analizar_marca', company_id? }
//     Crea una fila en brand_analyses (status 'generando') y en segundo plano:
//       1. junta lo que el negocio ya dice de sí mismo: manual actual, bio y
//          ficha de Instagram y Facebook (Graph API con el token de la página),
//          publicaciones recientes con sus interacciones, base de conocimiento
//          y hasta 3 imágenes de la biblioteca de marca (logo);
//       2. Claude lee eso y busca el sitio web y la ficha pública (búsqueda
//          web con fuentes verificadas) y propone el manual campo por campo;
//       3. guarda la propuesta (status 'lista'). NO toca brand_profiles: la
//          empresa acepta campo por campo y guarda desde la pantalla de marca.
//     Límite: 3 análisis por empresa cada 24 h. Costo en el presupuesto de IA
//     (use_case 'inteligencia').
// Se despliega con --no-verify-jwt; la autorización se valida aquí.
// deno-lint-ignore-file no-explicit-any
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { encodeBase64 } from 'jsr:@std/encoding@1/base64';
import { AnthropicProvider } from '../_shared/ai/anthropic.ts';
import { SupabaseLedger } from '../_shared/ai/ledger.ts';
import { costoMaximoUsd, costoUsd } from '../_shared/ai/models.ts';
import { COSTO_BUSQUEDA_USD } from '../_shared/ai/predictivo.ts';
import { estimarTokens } from '../_shared/ai/context.ts';
import { GIROS } from '../_shared/ai/inspiracion.ts';
import {
  ANALISIS_POR_DIA, BUSQUEDAS_WEB, fuentesCitadas, type Insumos, resumenInsumos, sistemaAnalisis, textoInsumos, validarPropuesta,
} from '../_shared/ai/marcaAnalisis.ts';
import { cerebroVigente } from './cerebro.ts';
import {
  competidor, cronDiario, cronSemanal, decidirTarea, pedirAuditoria, pedirPlan, pedirPosicionamiento, preguntar,
} from './acciones.ts';
import { perfilInstagram } from './perfil.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANTHROPIC_KEY = Deno.env.get('ANTHROPIC_API_KEY') ?? '';
const GRAPH = 'https://graph.facebook.com/v26.0';
const BUCKET = 'contenido-ia';
const MAX_IMAGEN_BYTES = 4_500_000;     // Claude acepta hasta ~5 MB por imagen
const TOKENS_IMAGEN = 1600;
const ATORADO_MS = 6 * 60_000;
const MAX_SALIDA = 3500;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

// ── Insumos ─────────────────────────────────────────────────────────
async function graph(path: string, token: string): Promise<any | null> {
  try {
    const r = await fetch(`${GRAPH}/${path}${path.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(10_000) });
    if (!r.ok) { console.warn('[inteligencia] graph', r.status, path.split('?')[0]); return null; }
    return await r.json();
  } catch (e) { console.warn('[inteligencia] graph', (e as Error).message); return null; }
}

const interacciones = (m: any) => ['likes', 'comments', 'shares', 'saved', 'reactions'].reduce((s, k) => s + (Number(m?.[k]) || 0), 0);

async function juntarInsumos(svc: SupabaseClient, companyId: number): Promise<{ insumos: Insumos; imagenes: any[] }> {
  const desde = new Date(Date.now() - 120 * 86_400_000).toISOString();
  const [{ data: e }, { data: marca }, { data: paginas }, { data: posts }, { data: conocimiento }, { data: activos }] = await Promise.all([
    svc.from('companies').select('name, industry, industry_other, city, state').eq('id', companyId).maybeSingle(),
    svc.from('brand_profiles').select('*').eq('company_id', companyId).maybeSingle(),
    svc.from('company_meta_pages').select('channel, page_id, page_access_token').eq('company_id', companyId).eq('active', true),
    svc.from('meta_content_insights').select('channel, media_type, caption, metrics, published_at').eq('company_id', companyId)
      .gte('published_at', desde).order('published_at', { ascending: false }).limit(60),
    svc.from('knowledge_entries').select('kind, title, body').eq('company_id', companyId).eq('status', 'publicado')
      .is('deleted_at', null).order('updated_at', { ascending: false }).limit(20),
    svc.from('content_assets').select('id, title, mime_type, size_bytes, storage_path').eq('company_id', companyId).eq('purpose', 'marca')
      .is('deleted_at', null).like('mime_type', 'image/%').order('created_at', { ascending: false }).limit(10),
  ]);

  const fb = (paginas ?? []).find((p: any) => p.channel === 'facebook');
  const ig = (paginas ?? []).find((p: any) => p.channel === 'instagram');
  const [fbDatos, igDatos] = await Promise.all([
    fb ? graph(`${fb.page_id}?fields=name,about,description,category,website`, fb.page_access_token) : Promise.resolve(null),
    ig ? graph(`${ig.page_id}?fields=username,name,biography,website`, ig.page_access_token) : Promise.resolve(null),
  ]);

  // Las 12 con más interacciones + las 8 más recientes (sin repetir).
  const conTexto = (posts ?? []).filter((p: any) => String(p.caption ?? '').trim().length > 10)
    .map((p: any) => ({ red: p.channel, tipo: p.media_type ?? null, texto: String(p.caption), interacciones: interacciones(p.metrics) }));
  const top = [...conTexto].sort((a, b) => b.interacciones - a.interacciones).slice(0, 12);
  const publicaciones = [...top, ...conTexto.slice(0, 8).filter((p) => !top.includes(p))];

  // Imágenes de marca: primero las que se llaman "logo"; máximo 3 y de tamaño aceptable.
  const imagenes = (activos ?? [])
    .filter((a: any) => a.storage_path && Number(a.size_bytes ?? 0) <= MAX_IMAGEN_BYTES && /^image\/(png|jpe?g|webp|gif)$/i.test(a.mime_type))
    .sort((a: any, b: any) => Number(/logo/i.test(b.title ?? '')) - Number(/logo/i.test(a.title ?? '')))
    .slice(0, 3);

  const giro = e?.industry === 'otro' && e?.industry_other ? e.industry_other : (e?.industry ? GIROS[e.industry] ?? e.industry : null);
  return {
    imagenes,
    insumos: {
      negocio: { nombre: e?.name ?? 'Negocio', giro, ciudad: e?.city ? `${e.city}${e.state ? `, ${e.state}` : ''}` : null },
      marcaActual: marca ?? null,
      sitioWeb: marca?.website ?? null,
      instagram: igDatos ? { usuario: igDatos.username, nombre: igDatos.name, bio: igDatos.biography, web: igDatos.website } : null,
      facebook: fbDatos ? { nombre: fbDatos.name, categoria: fbDatos.category, acerca: fbDatos.about, descripcion: fbDatos.description, web: fbDatos.website } : null,
      publicaciones,
      conocimiento: (conocimiento ?? []).map((k: any) => ({ tipo: k.kind, titulo: k.title, texto: String(k.body ?? '') })),
      imagenesMarca: imagenes.length,
    },
  };
}

// ── Análisis en segundo plano ───────────────────────────────────────
async function analizar(svc: SupabaseClient, id: number, companyId: number, userId: string) {
  const fallar = (error: string, costo?: number) =>
    svc.from('brand_analyses').update({ status: 'error', error, costo_usd: costo ?? null, updated_at: new Date().toISOString() }).eq('id', id);
  try {
    const { insumos, imagenes } = await juntarInsumos(svc, companyId);
    await svc.from('brand_analyses').update({ insumos: resumenInsumos(insumos), updated_at: new Date().toISOString() }).eq('id', id);

    const bloques: any[] = [];
    for (const img of imagenes) {
      const { data: archivo } = await svc.storage.from(BUCKET).download(img.storage_path);
      if (!archivo) continue;
      bloques.push({ type: 'image', source: { type: 'base64', media_type: String(img.mime_type).toLowerCase().replace('jpg', 'jpeg'), data: encodeBase64(new Uint8Array(await archivo.arrayBuffer())) } });
    }
    const texto = textoInsumos({ ...insumos, imagenesMarca: bloques.length });
    bloques.push({ type: 'text', text: texto });
    const sistema = sistemaAnalisis();

    const ledger = new SupabaseLedger(svc);
    const limites = await ledger.limits(companyId);
    if (!limites || limites.suspended) { await fallar('La IA está suspendida para esta empresa.'); return; }
    const modelo = limites.defaultModel;
    const reserva = await ledger.reserve({
      companyId, useCase: 'inteligencia', modelId: modelo.modelId, userId,
      estCostUsd: costoMaximoUsd(modelo, (estimarTokens(sistema + texto) + bloques.length * TOKENS_IMAGEN) * 4, MAX_SALIDA + modelo.reasoningAllowance)
        + BUSQUEDAS_WEB * COSTO_BUSQUEDA_USD,
    });
    if (reserva.usageId === null) { await fallar('Se agotó el presupuesto de IA de hoy.'); return; }
    const ciudad = insumos.negocio.ciudad?.split(',')[0]?.trim() ?? null;
    const res = await new AnthropicProvider(ANTHROPIC_KEY, { timeoutMs: 130_000, maxRetries: 0 }).complete({
      model: modelo, system: sistema, messages: [{ role: 'user', content: bloques as any }],
      maxOutputTokens: MAX_SALIDA, webSearch: { maxUses: BUSQUEDAS_WEB, city: ciudad },
    });
    const extra = (res.webSearches ?? 0) * COSTO_BUSQUEDA_USD;
    await ledger.settle({
      usageId: reserva.usageId, inputTokens: res.inputTokens, outputTokens: res.outputTokens, latencyMs: res.latencyMs,
      status: res.ok ? 'liquidada' : 'fallida', errorKind: res.error?.kind ?? null, extraCostUsd: extra,
    });
    const costo = Math.round((costoUsd(modelo, res.inputTokens, res.outputTokens) + extra) * 10_000) / 10_000;
    if (!res.ok) {
      console.error('[inteligencia] proveedor', res.error?.kind, res.error?.detail);
      await fallar(res.error?.kind === 'timeout' ? 'La IA tardó demasiado. Intenta de nuevo.' : 'No se pudo analizar ahora. Intenta más tarde.', costo);
      return;
    }
    const propuesta = validarPropuesta(res.text, res.sources ?? [], bloques.length > 1);
    if (!propuesta) { await fallar('La IA no encontró información suficiente para proponer el manual. Conecta tus redes o registra tu sitio web e intenta de nuevo.', costo); return; }
    await svc.from('brand_analyses').update({
      status: 'lista', propuesta, fuentes: fuentesCitadas(propuesta, res.sources ?? []), costo_usd: costo, updated_at: new Date().toISOString(),
    }).eq('id', id);
  } catch (e) {
    console.error('[inteligencia] analizar', (e as Error).message);
    await fallar('No se pudo completar el análisis. Intenta de nuevo.');
  }
}

async function analizarMarca(svc: SupabaseClient, companyId: number, userId: string) {
  const { data: previas } = await svc.from('brand_analyses').select('id, status, updated_at, created_at').eq('company_id', companyId)
    .gte('created_at', new Date(Date.now() - 86_400_000).toISOString()).order('created_at', { ascending: false });
  const enCurso = (previas ?? []).find((a: any) => a.status === 'generando');
  if (enCurso && Date.now() - Date.parse(enCurso.updated_at) < ATORADO_MS) return json({ id: enCurso.id, en_curso: true });
  if (enCurso) await svc.from('brand_analyses').update({ status: 'error', error: 'Se detuvo; se reemplazó por uno nuevo.' }).eq('id', enCurso.id);
  if ((previas ?? []).length >= ANALISIS_POR_DIA) {
    return json({ error: `Puedes analizar tu marca hasta ${ANALISIS_POR_DIA} veces cada 24 horas. Intenta más tarde.` }, 429);
  }
  const { data: fila, error } = await svc.from('brand_analyses').insert({ company_id: companyId, created_by: userId }).select('id').single();
  if (error) { console.error('[inteligencia] insert', error.message); return json({ error: 'No se pudo iniciar el análisis.' }, 500); }
  EdgeRuntime.waitUntil(analizar(svc, fila.id, companyId, userId));
  return json({ id: fila.id });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method Not Allowed' }, 405);
  // Crons (v77): cerebro diario y plan semanal, con el secreto de siempre.
  const secreto = req.headers.get('x-cron-secret');
  if (secreto) {
    const svc = createClient(SUPABASE_URL, SERVICE_ROLE);
    const { data: ok } = await svc.rpc('cron_secret_ok', { p_secret: secreto });
    if (ok !== true) return json({ error: 'No autorizado' }, 401);
    const cuerpo = await req.json().catch(() => ({}));
    if (cuerpo.modo === 'diario') return json({ ok: true, ...(await cronDiario(svc, Date.now())) });
    if (cuerpo.modo === 'semanal') {
      if (!ANTHROPIC_KEY) return json({ error: 'La IA no está configurada' }, 503);
      return json({ ok: true, ...(await cronSemanal(svc)) });
    }
    return json({ error: 'Modo no válido' }, 400);
  }
  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'No autorizado' }, 401);
  const supaUser = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authHeader } } });
  const { data: { user } } = await supaUser.auth.getUser();
  if (!user) return json({ error: 'Sesión inválida' }, 401);
  if (!ANTHROPIC_KEY) return json({ error: 'La IA no está configurada' }, 503);

  const body = await req.json().catch(() => ({}));
  const [{ data: rol }, { data: miEmpresa }] = await Promise.all([supaUser.rpc('my_role'), supaUser.rpc('my_company_id')]);
  // PO 2026-12-13: Inteligencia es solo para el administrador y el director.
  if (!['company_admin', 'director', 'super_admin'].includes(rol)) return json({ error: 'Solo el administrador o el director de la empresa pueden usar esta herramienta.' }, 403);
  let companyId = miEmpresa;
  if (rol === 'super_admin' && Number(body.company_id) > 0) companyId = Number(body.company_id);
  if (!companyId) return json({ error: 'Tu cuenta no tiene una empresa activa' }, 403);

  const svc = createClient(SUPABASE_URL, SERVICE_ROLE);
  try {
    if (body.action === 'analizar_marca') return await analizarMarca(svc, companyId, user.id);
    // v77 (RFC-006 fases 2 a 8)
    if (body.action === 'cerebro') {
      const r = await cerebroVigente(svc, companyId, body.forzar === true);
      return json({ cerebro: r.fila });
    }
    if (body.action === 'plan') return await pedirPlan(svc, companyId, user.id, body.tipo);
    if (body.action === 'tarea') return await decidirTarea(svc, companyId, user.id, Number(body.id), body.decision);
    if (body.action === 'preguntar') return await preguntar(svc, companyId, user.id, body.pregunta);
    if (body.action === 'auditar') return await pedirAuditoria(svc, companyId, user.id);
    if (body.action === 'competidor') return await competidor(svc, companyId, user.id, body);
    if (body.action === 'posicionar') return await pedirPosicionamiento(svc, companyId, user.id);
    if (body.action === 'perfil_instagram') return await perfilInstagram(svc, companyId);
  } catch (e) {
    console.error('[inteligencia]', (e as Error).message);
    return json({ error: 'No se pudo completar. Intenta de nuevo.' }, 500);
  }
  return json({ error: 'Acción no válida' }, 400);
});
