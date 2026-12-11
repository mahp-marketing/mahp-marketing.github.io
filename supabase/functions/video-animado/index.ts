// 🎞️ Video animado por plantilla (v70): Claude escribe el guion de escenas; el navegador lo dibuja con
// el logo y las fotos de la biblioteca y sube el video. Sin fal.ai; solo el costo de Claude (~US$0.15–0.20).
//
// Con la sesión del usuario:
//   { action: 'guion', opportunity_id?, proposal_id?, instrucciones?, logo_id?, foto_ids?: asset_id[] (≤4),
//     referencia?: { escenas: jpeg_base64[] (≤6), segundos } }   ← video de referencia: Claude lo imita con los datos de la oportunidad
//       → { generacion, guion }   (límite: 20 guiones por empresa al día + presupuesto de IA)
//   { action: 'diseno', proposal_id?, opportunity_id?, tamano: feed|vertical|story, direccion?, instrucciones?, logo_id?, foto_ids? }
//       → { generacion, diseno }  Claude diseña la imagen (composición, textos, colores); el navegador la dibuja.
//         Comparte el límite diario con los videos animados.
//   { action: 'editar', generation_id, guion }  → guarda los textos editados por el usuario (sin IA, sin costo).
//   { action: 'guardar', generation_id, storage_path, size_bytes, mime_type }
//       → registra el video (mp4/webm) o la imagen (png/jpeg) ya subidos al bucket como content_asset y los liga
//         a la generación y a la propuesta.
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
import { duracionTotal, ESQUEMA_GUION, MAX_ANIMACIONES_DIA, MAX_SALIDA_GUION, SISTEMA_GUION, validarGuion, validarReferencia } from '../_shared/media/animacion.ts';
import { ESQUEMA_DISENO, MAX_SALIDA_DISENO, SISTEMA_DISENO, validarDiseno } from '../_shared/media/diseno.ts';
import { BUCKET, corsHeaders, ErrorNegocio, json, log, periodoActual, servicio, sesion, type Sesion } from '../_shared/media/servicio.ts';

const ANTHROPIC_KEY = Deno.env.get('ANTHROPIC_API_KEY') ?? '';
const MAX_FOTOS = 6;   // fotos + escudos o elementos del evento
const TAMANOS = ['feed', 'vertical', 'story'];

async function idsValidos(svc: SupabaseClient, companyId: number, ids: number[]) {
  if (!ids.length) return [];
  const { data } = await svc.from('content_assets').select('id').eq('company_id', companyId).eq('kind', 'imagen').is('deleted_at', null).in('id', ids);
  const ok = new Set((data ?? []).map((a: any) => a.id));
  return ids.filter((i) => ok.has(i));
}

// Límite compartido: guiones de video animado + diseños de imagen, por empresa en 24 h.
async function revisarLimite(svc: SupabaseClient, s: Sesion) {
  if (!ANTHROPIC_KEY) throw new ErrorNegocio('La IA no está configurada', 503);
  const { count } = await svc.from('media_generations').select('id', { count: 'exact', head: true })
    .eq('company_id', s.companyId).not('guion', 'is', null).gte('created_at', new Date(Date.now() - 24 * 3600_000).toISOString());
  if ((count ?? 0) >= MAX_ANIMACIONES_DIA) throw new ErrorNegocio(`Llegaste al límite de ${MAX_ANIMACIONES_DIA} diseños y videos animados en 24 horas.`, 429);
}

// Contexto común: material (logo y fotos válidos), negocio, marca, información, oportunidad y propuesta.
async function contexto(svc: SupabaseClient, s: Sesion, body: any, formato: 'reel' | 'imagen_ia') {
  const logo = Number(body.logo_id) > 0 ? (await idsValidos(svc, s.companyId, [Number(body.logo_id)]))[0] ?? null : null;
  const fotos = await idsValidos(svc, s.companyId, (Array.isArray(body.foto_ids) ? body.foto_ids : []).map(Number).filter((n: number) => n > 0).slice(0, MAX_FOTOS));

  let proposalId: number | null = Number(body.proposal_id) > 0 ? Number(body.proposal_id) : null;
  let opp: any = null, prop: any = null;
  if (proposalId) {
    const { data: p } = await svc.from('opportunity_proposals').select('id, opportunity_id, format, content').eq('id', proposalId).eq('company_id', s.companyId).maybeSingle();
    if (!p) throw new ErrorNegocio('La propuesta no existe.', 404);
    prop = p; body.opportunity_id = p.opportunity_id;
  }
  if (Number(body.opportunity_id) > 0) {
    const { data: o } = await svc.from('opportunities').select('*').eq('id', Number(body.opportunity_id)).eq('company_id', s.companyId).maybeSingle();
    opp = o;
    if (opp && !prop) {
      const { data: r } = await svc.from('opportunity_proposals').select('id, format, content').eq('opportunity_id', opp.id).eq('format', formato)
        .order('version', { ascending: false }).limit(1).maybeSingle();
      if (r) { prop = r; proposalId = r.id; }
    }
  }
  const instrucciones = String(body.instrucciones ?? '').replace(/\s+/g, ' ').trim().slice(0, 1000);

  const [{ data: emp }, { data: marca }, { data: conoc }] = await Promise.all([
    svc.from('companies').select('name, city, state').eq('id', s.companyId).maybeSingle(),
    svc.from('brand_profiles').select('*').eq('company_id', s.companyId).maybeSingle(),
    svc.from('knowledge_entries').select('kind, title, body').eq('company_id', s.companyId).eq('status', 'publicado').is('deleted_at', null)
      .order('updated_at', { ascending: false }).limit(12),
  ]);
  const partes = [
    `<negocio>\nNombre: ${escaparDatos(emp?.name ?? '[nombre del negocio]')}\nCiudad: ${escaparDatos(emp?.city ?? 'sin definir')}\n</negocio>`,
    textoMarca(marca ?? null),
    `<informacion_del_negocio>\n${(conoc ?? []).map((k: any) => `- (${k.kind}) ${escaparDatos(k.title)}: ${escaparDatos(String(k.body).replace(/\s+/g, ' ').slice(0, 200))}`).join('\n').slice(0, 3000) || '(sin información registrada)'}\n</informacion_del_negocio>`,
    opp ? textoOportunidad({ ...opp, reasons: opp.reasons ?? [] }) : '',
  ];
  return { logo, fotos, opp, prop, proposalId, instrucciones, partes };
}

// Una llamada a Claude con salida JSON, cobrada al presupuesto de IA de la empresa (use_case 'video_animado').
const TOKENS_POR_IMAGEN = 1600;
const MAX_BYTES_FOTO = 3_500_000;   // fotos más pesadas no se muestran a Claude (solo se cuentan)
type Img = { media_type: 'image/jpeg' | 'image/png' | 'image/webp'; data: string };

const aBase64 = (b: Uint8Array) => { let t = ''; for (let i = 0; i < b.length; i += 0x8000) t += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(t); };

/** Descarga las fotos del material para que Claude vea qué muestran (en el orden de foto_ids). */
async function fotosParaClaude(svc: SupabaseClient, companyId: number, ids: number[]): Promise<(Img | null)[]> {
  if (!ids.length) return [];
  const { data } = await svc.from('content_assets').select('id, storage_path, mime_type').eq('company_id', companyId).in('id', ids);
  const porId = new Map((data ?? []).map((a: any) => [a.id, a]));
  return await Promise.all(ids.map(async (id) => {
    const a: any = porId.get(id);
    const tipo = String(a?.mime_type ?? '');
    if (!a?.storage_path || !/^image\/(jpeg|png|webp)$/.test(tipo)) return null;
    const { data: blob } = await svc.storage.from(BUCKET).download(a.storage_path);
    if (!blob || blob.size > MAX_BYTES_FOTO) return null;
    return { media_type: tipo as Img['media_type'], data: aBase64(new Uint8Array(await blob.arrayBuffer())) };
  }));
}

/** Bloques de imagen: escenas del video de referencia y fotos del material, cada grupo con su etiqueta. */
function bloquesImagen(referencia: string[], fotos: (Img | null)[]) {
  const b: any[] = [];
  if (referencia.length) {
    b.push({ type: 'text', text: `<video_referencia>\nEscenas del video de referencia, en orden (${referencia.length}):` });
    for (const data of referencia) b.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } });
    b.push({ type: 'text', text: '</video_referencia>' });
  }
  fotos.forEach((f, i) => {
    if (!f) return;
    b.push({ type: 'text', text: `Foto ${i} del material:` });
    b.push({ type: 'image', source: { type: 'base64', ...f } });
  });
  return b;
}   // estimación holgada para la reserva (imágenes de ≤768 px)

async function pedirAClaude(svc: SupabaseClient, s: Sesion, sistema: string, esquema: unknown, maxSalida: number, texto: string, negativa: string, imagenes: any[] = []) {
  const ledger = new SupabaseLedger(svc);
  const limites = await ledger.limits(s.companyId);
  if (!limites || limites.suspended) throw new ErrorNegocio('La IA está suspendida para esta empresa.', 503);
  const modelo: ModelConfig = limites.defaultModel;
  const reserva = await ledger.reserve({
    companyId: s.companyId, useCase: 'video_animado', modelId: modelo.modelId, userId: s.userId,
    estCostUsd: costoMaximoUsd(modelo, estimarTokens(sistema + texto) + imagenes.filter((b) => b.type === 'image').length * TOKENS_POR_IMAGEN, maxSalida + modelo.reasoningAllowance),
  });
  if (reserva.usageId === null) throw new ErrorNegocio('Se agotó el presupuesto de IA de hoy.', 402);
  const inicio = Date.now();
  let r: any;
  try {
    r = await new Anthropic({ apiKey: ANTHROPIC_KEY, timeout: 90_000, maxRetries: 0 }).messages.create({
      model: modelo.modelId, max_tokens: maxSalida + modelo.reasoningAllowance, system: sistema,
      messages: [{
        role: 'user',
        content: imagenes.length ? [...imagenes, { type: 'text', text: texto }] : texto,
      }],
      ...(modelo.reasoningAllowance > 0 ? {} : { thinking: { type: 'disabled' as const } }),
      output_config: { effort: 'low', format: { type: 'json_schema' as const, schema: esquema as Record<string, unknown> } },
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
  if (fallo) throw new ErrorNegocio(r.stop_reason === 'refusal' ? negativa : 'La respuesta de la IA quedó incompleta. Intenta de nuevo.', 502);
  let salida: any = null;
  try { salida = JSON.parse(r.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('')); } catch { /* se valida abajo */ }
  return { salida, modelo, costo: costoUsd(modelo, r.usage.input_tokens, r.usage.output_tokens) };
}

async function guion(svc: SupabaseClient, s: Sesion, body: any) {
  await revisarLimite(svc, s);
  const c = await contexto(svc, s, body, 'reel');
  const ref = validarReferencia(body.referencia);
  if (!c.opp && !c.instrucciones && !ref) throw new ErrorNegocio('Describe de qué trata el video o elige una oportunidad.');
  const texto = [
    ...c.partes,
    c.prop ? `<propuesta>\n${escaparDatos(JSON.stringify(c.prop.content).slice(0, 2500))}\n</propuesta>` : '',
    c.instrucciones ? `<instrucciones>\n${escaparDatos(c.instrucciones)}\n</instrucciones>` : '',
    `<material>\nLogo disponible: ${c.logo ? 'sí' : 'no'}\nFotos disponibles: ${c.fotos.length}\n</material>`,
    ref ? `<referencia_info>\nEl video de referencia dura ${ref.segundos || 'unos'} segundos; se muestran ${ref.escenas.length} escenas tomadas a intervalos iguales.\n</referencia_info>` : '',
  ].filter(Boolean).join('\n');
  const { salida, modelo, costo } = await pedirAClaude(svc, s, SISTEMA_GUION, ESQUEMA_GUION, MAX_SALIDA_GUION, texto, 'La IA no puede ayudar con este video.',
    bloquesImagen(ref?.escenas ?? [], await fotosParaClaude(svc, s.companyId, c.fotos)));
  let g;
  try { g = validarGuion(salida, { fotos: c.fotos.length, hayLogo: Boolean(c.logo) }); } catch (e) {
    log('guion_invalido', { companyId: s.companyId, error: (e as Error).message }, 'error');
    throw new ErrorNegocio('La IA entregó un guion que no se puede dibujar. Intenta de nuevo.', 502);
  }
  const { data: gen, error } = await svc.from('media_generations').insert({
    company_id: s.companyId, created_by: s.userId, tipo: 'animacion', modelo: modelo.modelId,
    prompt: (c.instrucciones || c.opp?.title || g.titulo).slice(0, 4000), tamano: 'story', duracion: null,
    referencias: [c.logo, ...c.fotos].filter(Boolean), fuente_id: c.logo, proposal_id: c.proposalId, opportunity_id: c.opp?.id ?? null,
    estado: 'lista', periodo: await periodoActual(svc), guion: { ...g, logo_id: c.logo, foto_ids: c.fotos, segundos: duracionTotal(g), con_referencia: Boolean(ref) },
    costo_usd: costo, completed_at: new Date().toISOString(),
  }).select('*').single();
  if (error) throw error;
  log('guion', { id: gen.id, companyId: s.companyId, escenas: g.escenas.length, segundos: duracionTotal(g) });
  return { generacion: gen, guion: gen.guion };
}

// 🎨 Imagen diseñada por Claude: composición, textos, colores y uso del logo y las fotos reales.
async function diseno(svc: SupabaseClient, s: Sesion, body: any) {
  const tamano = TAMANOS.includes(body.tamano) ? body.tamano : 'feed';
  await revisarLimite(svc, s);
  const c = await contexto(svc, s, body, 'imagen_ia');
  const direccion = String(body.direccion ?? c.prop?.content?.[tamano]?.prompt ?? '').replace(/\s+/g, ' ').trim().slice(0, 1500);
  if (!c.opp && !c.instrucciones && !direccion) throw new ErrorNegocio('Describe la imagen o elige una oportunidad.');
  const medidas: Record<string, string> = { feed: '1080×1080 (cuadrada, feed)', vertical: '1080×1350 (vertical 4:5, feed)', story: '1080×1920 (Story o Reel)' };
  const texto = [
    ...c.partes,
    direccion ? `<direccion>\n${escaparDatos(direccion)}\n</direccion>` : '',
    c.instrucciones ? `<instrucciones>\n${escaparDatos(c.instrucciones)}\n</instrucciones>` : '',
    `<material>\nTamaño: ${medidas[tamano]}\nLogo disponible: ${c.logo ? 'sí' : 'no'}\nFotos disponibles: ${c.fotos.length}\n</material>`,
  ].filter(Boolean).join('\n');
  const { salida, modelo, costo } = await pedirAClaude(svc, s, SISTEMA_DISENO, ESQUEMA_DISENO, MAX_SALIDA_DISENO, texto, 'La IA no puede ayudar con esta imagen.',
    bloquesImagen([], await fotosParaClaude(svc, s.companyId, c.fotos)));
  let d;
  try { d = validarDiseno(salida, { fotos: c.fotos.length, hayLogo: Boolean(c.logo) }); } catch (e) {
    log('diseno_invalido', { companyId: s.companyId, error: (e as Error).message }, 'error');
    throw new ErrorNegocio('La IA entregó un diseño que no se puede dibujar. Intenta de nuevo.', 502);
  }
  const { data: gen, error } = await svc.from('media_generations').insert({
    company_id: s.companyId, created_by: s.userId, tipo: 'imagen', modelo: modelo.modelId,
    prompt: (c.instrucciones || direccion || c.opp?.title || d.titulo).slice(0, 4000), tamano, duracion: null,
    referencias: [c.logo, ...c.fotos].filter(Boolean), fuente_id: c.logo, proposal_id: c.proposalId, opportunity_id: c.opp?.id ?? null,
    estado: 'lista', periodo: await periodoActual(svc), guion: { ...d, diseno: true, logo_id: c.logo, foto_ids: c.fotos },
    costo_usd: costo, completed_at: new Date().toISOString(),
  }).select('*').single();
  if (error) throw error;
  log('diseno', { id: gen.id, companyId: s.companyId, tamano });
  return { generacion: gen, diseno: gen.guion };
}

// ✏️ Textos editados a mano: solo cambian textos (no fotos, logo ni colores) y se revalidan.
async function editar(svc: SupabaseClient, s: Sesion, body: any) {
  const id = Number(body.generation_id);
  const { data: gen } = await svc.from('media_generations').select('id, tipo, guion').eq('id', id).eq('company_id', s.companyId).not('guion', 'is', null).maybeSingle();
  if (!gen) throw new ErrorNegocio('No existe.', 404);
  const antes = gen.guion, nuevo = body.guion ?? {};
  const material = { fotos: (antes.foto_ids ?? []).length, hayLogo: Boolean(antes.logo_id) };
  const txt = (v: unknown, def: string) => (typeof v === 'string' ? v : def);
  let g: any;
  try {
    if (gen.tipo === 'animacion') {
      const escenas = (antes.escenas ?? []).map((e: any, i: number) => ({
        ...e, texto: txt(nuevo.escenas?.[i]?.texto, e.texto), subtexto: txt(nuevo.escenas?.[i]?.subtexto, e.subtexto),
      }));
      g = validarGuion({ ...antes, escenas, texto_publicacion: txt(nuevo.texto_publicacion, antes.texto_publicacion) }, material);
      g = { ...g, logo_id: antes.logo_id, foto_ids: antes.foto_ids, segundos: duracionTotal(g), con_referencia: antes.con_referencia ?? false };
    } else {
      const campos = ['titulo', 'subtitulo', 'etiqueta', 'destacado', 'cta', 'texto_publicacion'];
      const mezcla: any = { ...antes, banner: { texto: txt(nuevo.banner?.texto, antes.banner?.texto ?? ''), subtexto: txt(nuevo.banner?.subtexto, antes.banner?.subtexto ?? '') } };
      for (const k of campos) mezcla[k] = txt(nuevo[k], antes[k] ?? '');
      g = { ...validarDiseno(mezcla, material), diseno: true, logo_id: antes.logo_id, foto_ids: antes.foto_ids };
    }
  } catch (e) {
    throw new ErrorNegocio(`No se puede guardar: ${(e as Error).message === 'El diseño no tiene textos' ? 'deja al menos un texto.' : 'quedarían muy pocas escenas con texto.'}`);
  }
  const { error } = await svc.from('media_generations').update({ guion: g, updated_at: new Date().toISOString() }).eq('id', id);
  if (error) throw error;
  return { guion: g };
}

async function guardar(svc: SupabaseClient, s: Sesion, body: any) {
  const id = Number(body.generation_id);
  const ruta = String(body.storage_path ?? '');
  const mime = String(body.mime_type ?? '').split(';')[0];
  const esImagen = /^image\/(png|jpeg)$/.test(mime);
  if (!esImagen && !/^video\/(mp4|webm)$/.test(mime)) throw new ErrorNegocio('Formato de archivo no válido.');
  if (!ruta.startsWith(`${s.companyId}/`) || ruta.includes('..')) throw new ErrorNegocio('Ruta no válida.', 403);
  const { data: gen } = await svc.from('media_generations').select('*').eq('id', id).eq('company_id', s.companyId).eq('tipo', esImagen ? 'imagen' : 'animacion').not('guion', 'is', null).maybeSingle();
  if (!gen) throw new ErrorNegocio(esImagen ? 'El diseño no existe.' : 'El guion no existe.', 404);
  // Que el archivo exista de verdad en el bucket.
  const carpeta = ruta.split('/').slice(0, -1).join('/');
  const { data: lista } = await svc.storage.from(BUCKET).list(carpeta, { search: ruta.split('/').pop() });
  const obj: any = (lista ?? []).find((o: any) => `${carpeta}/${o.name}` === ruta);
  if (!obj) throw new ErrorNegocio('No se encontró el archivo subido.', 404);
  const bytes = Number(obj.metadata?.size ?? body.size_bytes ?? 0);
  const { data: asset, error } = await svc.from('content_assets').insert({
    company_id: s.companyId, kind: esImagen ? 'imagen' : 'video', origin: 'generado',
    title: `${esImagen ? 'Diseño IA' : 'Video animado'} · ${String(gen.guion?.titulo ?? gen.prompt).slice(0, 80)}`,
    description: String(gen.guion?.texto_publicacion ?? '').slice(0, 2000) || null, tags: esImagen ? ['ia', 'diseno', gen.tamano] : ['ia', 'animado'],
    storage_path: ruta, mime_type: mime, size_bytes: bytes, created_by: s.userId,
    body: esImagen ? { generacion: gen.id, plantilla: gen.guion?.plantilla, tamano: gen.tamano } : { generacion: gen.id, plantilla: gen.guion?.plantilla, segundos: gen.guion?.segundos },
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
    if (body.action === 'diseno') return json({ ok: true, ...(await diseno(svc, s, body)) });
    if (body.action === 'editar') return json({ ok: true, ...(await editar(svc, s, body)) });
    if (body.action === 'guardar') return json({ ok: true, ...(await guardar(svc, s, body)) });
    return json({ error: 'Acción no válida' }, 400);
  } catch (e) {
    if (e instanceof ErrorNegocio) return json({ error: e.message }, e.status);
    log('error', { fn: 'video-animado', error: String((e as any)?.message ?? e).slice(0, 300) }, 'error');
    return json({ error: 'No se pudo completar. Intenta de nuevo.' }, 500);
  }
});
