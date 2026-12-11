// 🎞️ Video animado por plantilla (v70): Claude escribe el guion de escenas; el navegador lo dibuja con
// el logo y las fotos de la biblioteca y sube el video. Sin fal.ai; solo el costo de Claude (~US$0.15–0.20).
//
// Con la sesión del usuario:
//   { action: 'guion', opportunity_id?, proposal_id?, instrucciones?, logo_id?, foto_ids?: asset_id[] (≤4) }
//       → { generacion, guion }   (límite: 20 guiones por empresa al día + presupuesto de IA)
//   { action: 'guardar', generation_id, storage_path, size_bytes, mime_type }
//       → registra el video ya subido al bucket como content_asset y lo liga a la generación y a la propuesta.
// Se despliega con --no-verify-jwt; la sesión se valida aquí.
// deno-lint-ignore-file no-explicit-any
import Anthropic from 'npm:@anthropic-ai/sdk@1.5.0';
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { SupabaseLedger } from '../_shared/ai/ledger.ts';
import { costoMaximoUsd, costoUsd } from '../_shared/ai/models.ts';
import { escaparDatos, estimarTokens } from '../_shared/ai/context.ts';
import type { ModelConfig } from '../_shared/ai/types.ts';
import { textoMarca } from '../_shared/ai/contenidoIA.ts';
import { textoOportunidad } from '../_shared/ai/oportunidadesPropuestas.ts';
import { duracionTotal, ESQUEMA_GUION, MAX_ANIMACIONES_DIA, MAX_SALIDA_GUION, SISTEMA_GUION, validarGuion } from '../_shared/media/animacion.ts';
import { BUCKET, corsHeaders, ErrorNegocio, json, log, periodoActual, servicio, sesion, type Sesion } from '../_shared/media/servicio.ts';

const ANTHROPIC_KEY = Deno.env.get('ANTHROPIC_API_KEY') ?? '';
const MAX_FOTOS = 4;

async function idsValidos(svc: SupabaseClient, companyId: number, ids: number[]) {
  if (!ids.length) return [];
  const { data } = await svc.from('content_assets').select('id').eq('company_id', companyId).eq('kind', 'imagen').is('deleted_at', null).in('id', ids);
  const ok = new Set((data ?? []).map((a: any) => a.id));
  return ids.filter((i) => ok.has(i));
}

async function guion(svc: SupabaseClient, s: Sesion, body: any) {
  if (!ANTHROPIC_KEY) throw new ErrorNegocio('La IA no está configurada', 503);
  const { count } = await svc.from('media_generations').select('id', { count: 'exact', head: true })
    .eq('company_id', s.companyId).eq('tipo', 'animacion').gte('created_at', new Date(Date.now() - 24 * 3600_000).toISOString());
  if ((count ?? 0) >= MAX_ANIMACIONES_DIA) throw new ErrorNegocio(`Llegaste al límite de ${MAX_ANIMACIONES_DIA} videos animados en 24 horas.`, 429);

  const logo = Number(body.logo_id) > 0 ? (await idsValidos(svc, s.companyId, [Number(body.logo_id)]))[0] ?? null : null;
  const fotos = await idsValidos(svc, s.companyId, (Array.isArray(body.foto_ids) ? body.foto_ids : []).map(Number).filter((n: number) => n > 0).slice(0, MAX_FOTOS));

  // Contexto: negocio, marca, oportunidad, propuesta Reel (si hay) e instrucciones.
  let proposalId: number | null = Number(body.proposal_id) > 0 ? Number(body.proposal_id) : null;
  let opp: any = null, reel: any = null;
  if (proposalId) {
    const { data: p } = await svc.from('opportunity_proposals').select('id, opportunity_id, format, content').eq('id', proposalId).eq('company_id', s.companyId).maybeSingle();
    if (!p) throw new ErrorNegocio('La propuesta no existe.', 404);
    reel = p; body.opportunity_id = p.opportunity_id;
  }
  if (Number(body.opportunity_id) > 0) {
    const { data: o } = await svc.from('opportunities').select('*').eq('id', Number(body.opportunity_id)).eq('company_id', s.companyId).maybeSingle();
    opp = o;
    if (opp && !reel) {
      const { data: r } = await svc.from('opportunity_proposals').select('id, format, content').eq('opportunity_id', opp.id).eq('format', 'reel')
        .order('version', { ascending: false }).limit(1).maybeSingle();
      if (r) { reel = r; proposalId = r.id; }
    }
  }
  const instrucciones = String(body.instrucciones ?? '').replace(/\s+/g, ' ').trim().slice(0, 1000);
  if (!opp && !instrucciones) throw new ErrorNegocio('Describe de qué trata el video o elige una oportunidad.');

  const [{ data: emp }, { data: marca }, { data: conoc }] = await Promise.all([
    svc.from('companies').select('name, city, state').eq('id', s.companyId).maybeSingle(),
    svc.from('brand_profiles').select('*').eq('company_id', s.companyId).maybeSingle(),
    svc.from('knowledge_entries').select('kind, title, body').eq('company_id', s.companyId).eq('status', 'publicado').is('deleted_at', null)
      .order('updated_at', { ascending: false }).limit(12),
  ]);
  const texto = [
    `<negocio>\nNombre: ${escaparDatos(emp?.name ?? '[nombre del negocio]')}\nCiudad: ${escaparDatos(emp?.city ?? 'sin definir')}\n</negocio>`,
    textoMarca(marca ?? null),
    `<informacion_del_negocio>\n${(conoc ?? []).map((k: any) => `- (${k.kind}) ${escaparDatos(k.title)}: ${escaparDatos(String(k.body).replace(/\s+/g, ' ').slice(0, 200))}`).join('\n').slice(0, 3000) || '(sin información registrada)'}\n</informacion_del_negocio>`,
    opp ? textoOportunidad({ ...opp, reasons: opp.reasons ?? [] }) : '',
    reel ? `<propuesta>\n${escaparDatos(JSON.stringify(reel.content).slice(0, 2500))}\n</propuesta>` : '',
    instrucciones ? `<instrucciones>\n${escaparDatos(instrucciones)}\n</instrucciones>` : '',
    `<material>\nLogo disponible: ${logo ? 'sí' : 'no'}\nFotos disponibles: ${fotos.length}\n</material>`,
  ].filter(Boolean).join('\n');

  // Claude con presupuesto de la empresa (use_case 'video_animado').
  const ledger = new SupabaseLedger(svc);
  const limites = await ledger.limits(s.companyId);
  if (!limites || limites.suspended) throw new ErrorNegocio('La IA está suspendida para esta empresa.', 503);
  const modelo: ModelConfig = limites.defaultModel;
  const tokens = estimarTokens(SISTEMA_GUION + texto);
  const reserva = await ledger.reserve({
    companyId: s.companyId, useCase: 'video_animado', modelId: modelo.modelId, userId: s.userId,
    estCostUsd: costoMaximoUsd(modelo, tokens, MAX_SALIDA_GUION + modelo.reasoningAllowance),
  });
  if (reserva.usageId === null) throw new ErrorNegocio('Se agotó el presupuesto de IA de hoy.', 402);
  const inicio = Date.now();
  let r: any;
  try {
    r = await new Anthropic({ apiKey: ANTHROPIC_KEY, timeout: 90_000, maxRetries: 0 }).messages.create({
      model: modelo.modelId, max_tokens: MAX_SALIDA_GUION + modelo.reasoningAllowance, system: SISTEMA_GUION,
      messages: [{ role: 'user', content: texto }],
      ...(modelo.reasoningAllowance > 0 ? {} : { thinking: { type: 'disabled' as const } }),
      output_config: { effort: 'low', format: { type: 'json_schema' as const, schema: ESQUEMA_GUION as Record<string, unknown> } },
    } as any);
  } catch (err) {
    const tiempo = err instanceof Anthropic.APIConnectionTimeoutError;
    await ledger.settle({ usageId: reserva.usageId, inputTokens: 0, outputTokens: 0, latencyMs: Date.now() - inicio, status: 'fallida', errorKind: tiempo ? 'timeout' : 'provider' });
    log('ia_error', { companyId: s.companyId, error: String(err).slice(0, 300) }, 'error');
    throw new ErrorNegocio(tiempo ? 'La IA tardó demasiado. Intenta de nuevo.' : 'La IA no respondió. Intenta más tarde.', tiempo ? 504 : 502);
  }
  const fallo = r.stop_reason === 'refusal' || r.stop_reason === 'max_tokens';
  await ledger.settle({
    usageId: reserva.usageId, inputTokens: r.usage.input_tokens, outputTokens: r.usage.output_tokens, latencyMs: Date.now() - inicio,
    status: fallo ? 'fallida' : 'liquidada', errorKind: fallo ? (r.stop_reason === 'refusal' ? 'refusal' : 'bad_output') : null,
  });
  if (fallo) throw new ErrorNegocio(r.stop_reason === 'refusal' ? 'La IA no puede ayudar con este video.' : 'El guion quedó incompleto. Intenta de nuevo.', 502);
  let g;
  try {
    g = validarGuion(JSON.parse(r.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('')), { fotos: fotos.length, hayLogo: Boolean(logo) });
  } catch (e) {
    log('guion_invalido', { companyId: s.companyId, error: (e as Error).message }, 'error');
    throw new ErrorNegocio('La IA entregó un guion que no se puede dibujar. Intenta de nuevo.', 502);
  }
  const { data: gen, error } = await svc.from('media_generations').insert({
    company_id: s.companyId, created_by: s.userId, tipo: 'animacion', modelo: modelo.modelId,
    prompt: (instrucciones || opp?.title || g.titulo).slice(0, 4000), tamano: 'story', duracion: null,
    referencias: [logo, ...fotos].filter(Boolean), fuente_id: logo, proposal_id: proposalId, opportunity_id: opp?.id ?? null,
    estado: 'lista', periodo: await periodoActual(svc), guion: { ...g, logo_id: logo, foto_ids: fotos, segundos: duracionTotal(g) },
    costo_usd: costoUsd(modelo, r.usage.input_tokens, r.usage.output_tokens), completed_at: new Date().toISOString(),
  }).select('*').single();
  if (error) throw error;
  log('guion', { id: gen.id, companyId: s.companyId, escenas: g.escenas.length, segundos: duracionTotal(g) });
  return { generacion: gen, guion: gen.guion };
}

async function guardar(svc: SupabaseClient, s: Sesion, body: any) {
  const id = Number(body.generation_id);
  const ruta = String(body.storage_path ?? '');
  const mime = String(body.mime_type ?? '').split(';')[0];
  if (!/^video\/(mp4|webm)$/.test(mime)) throw new ErrorNegocio('Formato de video no válido.');
  if (!ruta.startsWith(`${s.companyId}/`) || ruta.includes('..')) throw new ErrorNegocio('Ruta no válida.', 403);
  const { data: gen } = await svc.from('media_generations').select('*').eq('id', id).eq('company_id', s.companyId).eq('tipo', 'animacion').maybeSingle();
  if (!gen) throw new ErrorNegocio('El guion no existe.', 404);
  // Que el archivo exista de verdad en el bucket.
  const carpeta = ruta.split('/').slice(0, -1).join('/');
  const { data: lista } = await svc.storage.from(BUCKET).list(carpeta, { search: ruta.split('/').pop() });
  const obj: any = (lista ?? []).find((o: any) => `${carpeta}/${o.name}` === ruta);
  if (!obj) throw new ErrorNegocio('No se encontró el video subido.', 404);
  const bytes = Number(obj.metadata?.size ?? body.size_bytes ?? 0);
  const { data: asset, error } = await svc.from('content_assets').insert({
    company_id: s.companyId, kind: 'video', origin: 'generado', title: `Video animado · ${String(gen.guion?.titulo ?? gen.prompt).slice(0, 80)}`,
    description: String(gen.guion?.texto_publicacion ?? '').slice(0, 2000) || null, tags: ['ia', 'animado'],
    storage_path: ruta, mime_type: mime, size_bytes: bytes, created_by: s.userId,
    body: { generacion: gen.id, plantilla: gen.guion?.plantilla, segundos: gen.guion?.segundos },
  }).select('id').single();
  if (error) throw error;
  if (gen.proposal_id) await svc.from('proposal_assets').upsert({ proposal_id: gen.proposal_id, asset_id: asset.id, company_id: s.companyId, role: 'resultado' });
  await svc.from('media_generations').update({ asset_id: asset.id, updated_at: new Date().toISOString() }).eq('id', gen.id);
  return { asset_id: asset.id };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method Not Allowed' }, 405);
  const body = await req.json().catch(() => ({}));
  try {
    const s = await sesion(req, body);
    const svc = servicio();
    if (body.action === 'guion') return json({ ok: true, ...(await guion(svc, s, body)) });
    if (body.action === 'guardar') return json({ ok: true, ...(await guardar(svc, s, body)) });
    return json({ error: 'Acción no válida' }, 400);
  } catch (e) {
    if (e instanceof ErrorNegocio) return json({ error: e.message }, e.status);
    log('error', { fn: 'video-animado', error: String((e as any)?.message ?? e).slice(0, 300) }, 'error');
    return json({ error: 'No se pudo completar. Intenta de nuevo.' }, 500);
  }
});
