// Contenido IA (v65): Centro de Operaciones de Contenido.
// Diseño: docs/MODULO-CONTENIDO-IA.md.
//
// Con la sesión del usuario (company_admin, director, collaborator o
// super_admin): { company_id?, action }
//   - 'catalogo' → acciones y campos del constructor (sin IA).
//   - 'generar' { accion, tema, objetivo?, audiencia?, plataforma?, formato?,
//       estilo?, tono?, duracion?, idioma?, extra?, campaign_id?, asset_ids? }
//       Una acción del Centro de acciones o el Constructor. Usa la marca, la
//       base de conocimiento, el giro y (en "Crear campaña") el motor RSIS.
//       Imágenes y PDF elegidos de la biblioteca se mandan a Claude.
//       Guarda una fila en content_generations.
//   - 'analizar' { asset_id } → describe una imagen o un PDF y guarda
//       ai_summary en el activo.
//   - 'agente' { thread_id?, mensaje, asset_ids? } → un turno del chat con
//       herramientas sobre la biblioteca, las campañas y las métricas de Meta.
//       Nunca guarda contenido por su cuenta: propone borradores.
// Claude por API (la clave vive en Supabase Secrets), presupuesto de la
// empresa con SupabaseLedger (use_case 'contenido_ia'). Las lecturas de
// datos usan la sesión del usuario (RLS); la service role solo escribe lo
// que la función produce (generaciones, análisis, mensajes) y el gasto.
// Se despliega con --no-verify-jwt; la autorización se valida aquí.
// deno-lint-ignore-file no-explicit-any
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import Anthropic from 'npm:@anthropic-ai/sdk@1.5.0';
import { encodeBase64 } from 'jsr:@std/encoding@1/base64';
import { SupabaseLedger } from '../_shared/ai/ledger.ts';
import { costoMaximoUsd, costoUsd } from '../_shared/ai/models.ts';
import { escaparDatos, estimarTokens } from '../_shared/ai/context.ts';
import { GIROS } from '../_shared/ai/inspiracion.ts';
import type { ModelConfig } from '../_shared/ai/types.ts';
import { type Objetivo, recomendar, textoRecomendaciones, tipoDeGiro } from '../_shared/ai/estrategias.ts';
import {
  type Accion, accion, ACCIONES, borradorDe, CAMPOS, CONSTRUCTOR, entradasDe, ESQUEMA_ANALISIS, ESQUEMA_SALIDA, filtroBusqueda,
  HERRAMIENTAS_AGENTE, MAX_HISTORIAL_AGENTE, MAX_VUELTAS_AGENTE, modoActivo, SISTEMA_AGENTE, SISTEMA_ANALIZAR, SISTEMA_GENERAR,
  textoActivo, textoMarca, textoPedido, textoSecciones, tituloHilo, validarAnalisis, validarSalida,
} from '../_shared/ai/contenidoIA.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANTHROPIC_KEY = Deno.env.get('ANTHROPIC_API_KEY') ?? '';
const BUCKET = 'contenido-ia';
const TOKENS_IMAGEN = 1700;
const TOKENS_PDF = 25_000;
const ESPERA_ANALISIS_MS = 60_000;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

// ── Llamada a Claude con bloques (imágenes, documentos, herramientas) ──
type Bloque = Anthropic.ContentBlockParam;
type Llamada = {
  ok: boolean; response?: Anthropic.Message; texto: string; costo: number; usageId: number | null;
  error?: string; status?: number;
};

async function elegirModelo(ledger: SupabaseLedger, companyId: number, avanzado: boolean) {
  const limites = await ledger.limits(companyId);
  if (!limites || limites.suspended) return null;
  const m: ModelConfig = avanzado && limites.allowAdvanced && limites.advancedModel ? limites.advancedModel : limites.defaultModel;
  return m;
}

async function claude(
  svc: SupabaseClient, companyId: number, userId: string, modelo: ModelConfig,
  o: { sistema: string; mensajes: Anthropic.MessageParam[]; maxSalida: number; esquema?: unknown; herramientas?: unknown[]; tokensEntrada: number; timeoutMs: number },
): Promise<Llamada> {
  const ledger = new SupabaseLedger(svc);
  const reserva = await ledger.reserve({
    companyId, useCase: 'contenido_ia', modelId: modelo.modelId, userId,
    estCostUsd: costoMaximoUsd(modelo, o.tokensEntrada, o.maxSalida + modelo.reasoningAllowance),
  });
  if (reserva.usageId === null) return { ok: false, texto: '', costo: 0, usageId: null, error: 'Se agotó el presupuesto de IA de hoy.', status: 402 };
  const inicio = Date.now();
  const client = new Anthropic({ apiKey: ANTHROPIC_KEY, timeout: o.timeoutMs, maxRetries: 0 });
  try {
    const response = await client.messages.create({
      model: modelo.modelId,
      max_tokens: o.maxSalida + modelo.reasoningAllowance,
      system: o.sistema,
      messages: o.mensajes,
      ...(modelo.reasoningAllowance > 0 ? {} : { thinking: { type: 'disabled' as const } }),
      ...(o.herramientas ? { tools: o.herramientas as Anthropic.Tool[] } : {}),
      output_config: { effort: 'low', ...(o.esquema ? { format: { type: 'json_schema' as const, schema: o.esquema as Record<string, unknown> } } : {}) },
    } as any);
    const entrada = response.usage.input_tokens, salida = response.usage.output_tokens;
    const fallo = response.stop_reason === 'refusal' || response.stop_reason === 'max_tokens';
    await ledger.settle({
      usageId: reserva.usageId, inputTokens: entrada, outputTokens: salida, latencyMs: Date.now() - inicio,
      status: fallo ? 'fallida' : 'liquidada', errorKind: fallo ? (response.stop_reason === 'refusal' ? 'refusal' : 'bad_output') : null,
    });
    const texto = response.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
    const costo = costoUsd(modelo, entrada, salida);
    if (response.stop_reason === 'refusal') return { ok: false, response, texto, costo, usageId: reserva.usageId, error: 'La IA no puede ayudar con ese pedido.', status: 422 };
    if (response.stop_reason === 'max_tokens') return { ok: false, response, texto, costo, usageId: reserva.usageId, error: 'La respuesta quedó incompleta. Intenta pedir algo más corto.', status: 502 };
    return { ok: true, response, texto, costo, usageId: reserva.usageId };
  } catch (err) {
    const tiempo = err instanceof Anthropic.APIConnectionTimeoutError;
    await ledger.settle({ usageId: reserva.usageId, inputTokens: 0, outputTokens: 0, latencyMs: Date.now() - inicio, status: 'fallida', errorKind: tiempo ? 'timeout' : 'provider' });
    console.error('[contenido-ia] proveedor', String(err).slice(0, 300));
    return { ok: false, texto: '', costo: 0, usageId: reserva.usageId, error: tiempo ? 'La IA tardó demasiado. Intenta de nuevo.' : 'No se pudo generar ahora. Intenta más tarde.', status: tiempo ? 504 : 502 };
  }
}

// ── Contexto del negocio ───────────────────────────────────────────
async function contextoNegocio(db: SupabaseClient, companyId: number) {
  const [{ data: e }, { data: marca }, { data: conocimiento }] = await Promise.all([
    db.from('companies').select('name, industry, industry_other, city, state').eq('id', companyId).maybeSingle(),
    db.from('brand_profiles').select('*').eq('company_id', companyId).maybeSingle(),
    db.from('knowledge_entries').select('kind, title, body').eq('company_id', companyId).eq('status', 'publicado')
      .is('deleted_at', null).order('updated_at', { ascending: false }).limit(25),
  ]);
  const giro = e?.industry === 'otro' && e?.industry_other ? e.industry_other : (e?.industry ? GIROS[e.industry] ?? e.industry : null);
  const fecha = new Date().toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Mexico_City' });
  const texto = [
    `<negocio>\nNombre: ${escaparDatos(e?.name ?? '[nombre del negocio]')}\nGiro: ${escaparDatos(giro ?? 'sin definir')}\nCiudad: ${escaparDatos(e?.city ? `${e.city}, ${e.state ?? ''}` : 'sin definir')}\nFecha actual: ${fecha}\n</negocio>`,
    textoMarca(marca ?? null),
    `<informacion_del_negocio>\n${(conocimiento ?? []).map((k: any) => `- (${k.kind}) ${escaparDatos(k.title)}: ${escaparDatos(String(k.body).replace(/\s+/g, ' ').slice(0, 300))}`).join('\n').slice(0, 6000) || '(sin información registrada)'}\n</informacion_del_negocio>`,
  ].join('\n');
  return { texto, tipo: tipoDeGiro(e?.industry ?? null, e?.industry_other ?? null) };
}

async function textoCampana(db: SupabaseClient, companyId: number, campaignId: number | null | undefined) {
  if (!campaignId) return '';
  const { data: c } = await db.from('campaigns').select('name, objective, start_date, end_date, status').eq('id', campaignId).eq('company_id', companyId).maybeSingle();
  if (!c) return '';
  return `\n<campana>\nNombre: ${escaparDatos(c.name)}\nObjetivo: ${escaparDatos(c.objective ?? 'sin definir')}\nFechas: ${c.start_date ?? '?'} a ${c.end_date ?? '?'}\nEstado: ${c.status}\n</campana>`;
}

/** Bloques de contenido de los activos elegidos: texto siempre; imagen o PDF si se pueden ver. */
async function bloquesActivos(db: SupabaseClient, companyId: number, ids: number[]): Promise<{ bloques: Bloque[]; tokens: number; usados: number[] }> {
  if (!ids.length) return { bloques: [], tokens: 0, usados: [] };
  const { data } = await db.from('content_assets')
    .select('id, kind, title, description, tags, mime_type, size_bytes, storage_path, body, ai_summary')
    .eq('company_id', companyId).in('id', ids).is('deleted_at', null);
  const bloques: Bloque[] = [];
  let tokens = 0;
  for (const x of data ?? []) {
    bloques.push({ type: 'text', text: `<activo>\n${textoActivo(x)}\n</activo>` });
    tokens += estimarTokens(textoActivo(x));
    const modo = modoActivo(x);
    if (modo === 'texto' || !x.storage_path) continue;
    const { data: archivo } = await db.storage.from(BUCKET).download(x.storage_path);
    if (!archivo) continue;
    const b64 = encodeBase64(new Uint8Array(await archivo.arrayBuffer()));
    if (modo === 'imagen') {
      bloques.push({ type: 'image', source: { type: 'base64', media_type: x.mime_type as any, data: b64 } });
      tokens += TOKENS_IMAGEN;
    } else {
      bloques.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64 } } as any);
      tokens += TOKENS_PDF;
    }
  }
  return { bloques, tokens, usados: (data ?? []).map((x: any) => x.id) };
}

const OBJETIVO_RSIS: Record<string, Objetivo> = {
  'Aumentar ventas': 'ventas', 'Atraer clientes nuevos': 'trafico', 'Fidelizar clientes': 'fidelizar', 'Lanzar producto': 'ventas',
  'Dar a conocer la marca': 'posicionamiento', 'Generar interacción': 'seguidores', 'Promoción por temporada': 'ventas',
};

// ── Generar (acciones y constructor) ───────────────────────────────
async function generar(db: SupabaseClient, svc: SupabaseClient, companyId: number, userId: string, body: any) {
  const a: Accion | null = accion(String(body.accion ?? ''));
  if (!a) return json({ error: 'Acción no válida.' }, 400);
  const e = entradasDe(a, body);
  if (!e) return json({ error: 'Escribe de qué trata (al menos 3 caracteres).' }, 400);

  const ctx = await contextoNegocio(db, companyId);
  let motor = '';
  if (a.id === 'crear_campana' && ctx.tipo) {
    const objetivo = OBJETIVO_RSIS[e.objetivo ?? ''] ?? 'ventas';
    const hoy = new Date(Date.now() - 6 * 3600_000).toISOString().slice(0, 10);
    const recs = recomendar({ objetivo, presupuesto: 'bajo', tipo: ctx.tipo, contexto: { hoy } });
    if (recs.length) motor = `\n${textoRecomendaciones(recs, objetivo, 'bajo')}`;
  }
  const campana = await textoCampana(db, companyId, e.campaign_id);
  const activos = await bloquesActivos(db, companyId, e.asset_ids);
  const encabezado = `${ctx.texto}${campana}${motor}\n${textoPedido(a, e)}\n${textoSecciones(a)}`;
  const contenido: Bloque[] = [{ type: 'text', text: encabezado }, ...activos.bloques];

  const ledger = new SupabaseLedger(svc);
  const modelo = await elegirModelo(ledger, companyId, a.avanzado);
  if (!modelo) return json({ error: 'La IA está suspendida para esta empresa.' }, 503);

  let motivo = '', costo = 0, usageId: number | null = null;
  for (let intento = 0; intento < 2; intento++) {
    const correccion: Bloque[] = intento ? [{ type: 'text', text: `<correccion>Tu respuesta anterior se rechazó: ${escaparDatos(motivo)}. Incluye todas las secciones requeridas con contenido.</correccion>` }] : [];
    const r = await claude(svc, companyId, userId, modelo, {
      sistema: SISTEMA_GENERAR, mensajes: [{ role: 'user', content: [...contenido, ...correccion] }], maxSalida: a.maxSalida,
      esquema: ESQUEMA_SALIDA, tokensEntrada: estimarTokens(SISTEMA_GENERAR + encabezado) + activos.tokens, timeoutMs: 120_000,
    });
    costo += r.costo;
    usageId = r.usageId ?? usageId;
    if (!r.ok) {
      await registrarGeneracion(svc, companyId, userId, a, e, null, usageId);
      return json({ error: r.error }, r.status ?? 502);
    }
    const v = validarSalida(r.texto, a);
    if (v.ok) {
      const id = await registrarGeneracion(svc, companyId, userId, a, e, v.salida, usageId);
      return json({ generacion: { id, action: a.id, inputs: e, output: v.salida, campaign_id: e.campaign_id ?? null, created_at: new Date().toISOString() }, costo_usd: Number(costo.toFixed(4)), activos_usados: activos.usados });
    }
    motivo = v.motivo;
    console.warn('[contenido-ia] salida rechazada', companyId, a.id, motivo);
  }
  await registrarGeneracion(svc, companyId, userId, a, e, null, usageId);
  return json({ error: 'La IA no logró una respuesta completa. Intenta de nuevo.' }, 502);
}

async function registrarGeneracion(svc: SupabaseClient, companyId: number, userId: string, a: Accion, e: any, salida: any, usageId: number | null) {
  const { data, error } = await svc.from('content_generations').insert({
    company_id: companyId, action: a.id, inputs: e, output: salida, status: salida ? 'ok' : 'fallida',
    campaign_id: e.campaign_id ?? null, ai_usage_id: usageId, created_by: userId,
  }).select('id').single();
  if (error) console.error('[contenido-ia] generación', error.message);
  return data?.id ?? null;
}

// ── Analizar un activo ─────────────────────────────────────────────
async function analizar(db: SupabaseClient, svc: SupabaseClient, companyId: number, userId: string, body: any) {
  const id = Number(body.asset_id);
  const { data: x } = await db.from('content_assets').select('id, kind, mime_type, size_bytes, ai_summary_at')
    .eq('id', id).eq('company_id', companyId).is('deleted_at', null).maybeSingle();
  if (!x) return json({ error: 'No se encontró el archivo.' }, 404);
  if (modoActivo(x) === 'texto') return json({ error: 'Solo se pueden analizar imágenes (hasta 4.5 MB) y PDF (hasta 5 MB). Claude no ve videos ni escucha audios.' }, 422);
  if (x.ai_summary_at && Date.now() - Date.parse(x.ai_summary_at) < ESPERA_ANALISIS_MS) return json({ error: 'Se analizó hace un momento.' }, 429);
  const ctx = await contextoNegocio(db, companyId);
  const activos = await bloquesActivos(db, companyId, [id]);
  if (activos.bloques.length < 2) return json({ error: 'No se pudo leer el archivo.' }, 502);
  const ledger = new SupabaseLedger(svc);
  const modelo = await elegirModelo(ledger, companyId, false);
  if (!modelo) return json({ error: 'La IA está suspendida para esta empresa.' }, 503);
  const r = await claude(svc, companyId, userId, modelo, {
    sistema: SISTEMA_ANALIZAR, mensajes: [{ role: 'user', content: [{ type: 'text', text: ctx.texto }, ...activos.bloques] }],
    maxSalida: 900, esquema: ESQUEMA_ANALISIS, tokensEntrada: estimarTokens(SISTEMA_ANALIZAR + ctx.texto) + activos.tokens, timeoutMs: 90_000,
  });
  if (!r.ok) return json({ error: r.error }, r.status ?? 502);
  const a = validarAnalisis(r.texto);
  if (!a) return json({ error: 'La IA no dio un análisis válido. Intenta de nuevo.' }, 502);
  const ahora = new Date().toISOString();
  await svc.from('content_assets').update({ ai_summary: a, ai_summary_at: ahora }).eq('id', id).eq('company_id', companyId);
  return json({ analisis: a, ai_summary_at: ahora, costo_usd: Number(r.costo.toFixed(4)) });
}

// ── Agente ─────────────────────────────────────────────────────────
async function ejecutarHerramienta(db: SupabaseClient, companyId: number, nombre: string, input: any, borradores: any[]): Promise<{ contenido: Bloque[] | string; resumen: string }> {
  if (nombre === 'buscar_activos') {
    let q = db.from('content_assets').select('id, kind, title, tags, campaign_id, description, updated_at')
      .eq('company_id', companyId).is('deleted_at', null).order('updated_at', { ascending: false }).limit(12);
    const f = filtroBusqueda(String(input?.texto ?? ''));
    if (f) q = q.or(f);
    if (input?.tipo) q = q.eq('kind', String(input.tipo));
    if (Number(input?.campaign_id) > 0) q = q.eq('campaign_id', Number(input.campaign_id));
    const { data } = await q;
    const filas = (data ?? []).map((x: any) => `- [${x.id}] (${x.kind}) ${escaparDatos(x.title)}${x.tags?.length ? ` · ${x.tags.map((t: string) => escaparDatos(t)).join(', ')}` : ''}${x.campaign_id ? ` · campaña ${x.campaign_id}` : ''}${x.description ? ` — ${escaparDatos(String(x.description).slice(0, 120))}` : ''}`);
    return { contenido: filas.length ? filas.join('\n') : 'Sin resultados.', resumen: `buscó "${String(input?.texto ?? '').slice(0, 40)}" (${filas.length})` };
  }
  if (nombre === 'leer_activo') {
    const id = Number(input?.id);
    const { data: x } = await db.from('content_assets')
      .select('id, kind, title, description, tags, mime_type, size_bytes, storage_path, body, ai_summary')
      .eq('id', id).eq('company_id', companyId).is('deleted_at', null).maybeSingle();
    if (!x) return { contenido: 'No existe ese activo en la biblioteca.', resumen: `no encontró el activo ${id}` };
    const bloques: Bloque[] = [{ type: 'text', text: textoActivo(x) }];
    // Dentro de un tool_result solo se mandan imágenes; un PDF se describe con su análisis previo.
    if (modoActivo(x) === 'imagen' && x.storage_path) {
      const { data: archivo } = await db.storage.from(BUCKET).download(x.storage_path);
      if (archivo) bloques.push({ type: 'image', source: { type: 'base64', media_type: x.mime_type as any, data: encodeBase64(new Uint8Array(await archivo.arrayBuffer())) } });
    } else if (x.kind === 'pdf' && !x.ai_summary) {
      bloques.push({ type: 'text', text: '(Este PDF aún no tiene análisis: sugiere al usuario pulsar "Analizar con IA" en la biblioteca o adjuntarlo al mensaje.)' });
    }
    return { contenido: bloques, resumen: `leyó "${String(x.title).slice(0, 40)}"` };
  }
  if (nombre === 'listar_campanias') {
    const { data } = await db.from('campaigns').select('id, name, objective, start_date, end_date, status').eq('company_id', companyId).order('created_at', { ascending: false }).limit(20);
    const filas = (data ?? []).map((c: any) => `- [${c.id}] ${escaparDatos(c.name)} · ${c.status} · ${c.start_date ?? '?'} a ${c.end_date ?? '?'}${c.objective ? ` · ${escaparDatos(String(c.objective).slice(0, 120))}` : ''}`);
    return { contenido: filas.join('\n') || 'Sin campañas.', resumen: `revisó ${filas.length} campañas` };
  }
  if (nombre === 'mejor_contenido_meta') {
    const desde = new Date(Date.now() - 90 * 86_400_000).toISOString();
    let q = db.from('meta_content_insights').select('channel, media_type, caption, published_at, metrics').eq('company_id', companyId).gte('published_at', desde).limit(300);
    if (input?.canal === 'facebook' || input?.canal === 'instagram') q = q.eq('channel', input.canal);
    const { data } = await q;
    const alcance = (m: any) => Number(m?.reach ?? m?.views ?? m?.impressions ?? 0);
    const top = (data ?? []).sort((a: any, b: any) => alcance(b.metrics) - alcance(a.metrics)).slice(0, 8);
    const filas = top.map((p: any) => {
      const m = p.metrics ?? {};
      const cifras = ['reach', 'views', 'likes', 'comments', 'shares', 'saved'].filter((k) => m[k] != null).map((k) => `${k} ${m[k]}`).join(', ');
      return `- ${p.channel} · ${p.media_type ?? ''} · ${String(p.published_at ?? '').slice(0, 10)} · ${cifras} — ${escaparDatos(String(p.caption ?? '').replace(/\s+/g, ' ').slice(0, 160))}`;
    });
    return { contenido: filas.join('\n') || 'Sin publicaciones con estadísticas en los últimos 90 días (¿está conectada la cuenta de Meta?).', resumen: `revisó el mejor contenido de Meta (${filas.length})` };
  }
  if (nombre === 'proponer_borrador') {
    const b = borradorDe(input);
    if (!b) return { contenido: 'Borrador inválido: faltan título o contenido.', resumen: 'borrador inválido' };
    borradores.push(b);
    return { contenido: 'Borrador entregado al usuario; él decide si lo guarda.', resumen: `propuso "${b.titulo.slice(0, 40)}"` };
  }
  return { contenido: 'Herramienta desconocida.', resumen: nombre };
}

async function agente(db: SupabaseClient, svc: SupabaseClient, companyId: number, userId: string, body: any) {
  const mensaje = typeof body.mensaje === 'string' ? body.mensaje.trim().slice(0, 4000) : '';
  if (mensaje.length < 2) return json({ error: 'Escribe un mensaje.' }, 400);
  let threadId = Number(body.thread_id) || null;
  if (threadId) {
    const { data: h } = await db.from('content_agent_threads').select('id').eq('id', threadId).eq('company_id', companyId).maybeSingle();
    if (!h) return json({ error: 'No se encontró la conversación.' }, 404);
  } else {
    const camp = Number(body.campaign_id) > 0 ? Number(body.campaign_id) : null;
    const { data: h, error } = await svc.from('content_agent_threads').insert({ company_id: companyId, title: tituloHilo(mensaje), campaign_id: camp, created_by: userId }).select('id').single();
    if (error || !h) return json({ error: 'No se pudo crear la conversación.' }, 500);
    threadId = h.id;
  }
  const assetIds = (Array.isArray(body.asset_ids) ? body.asset_ids : []).map(Number).filter((n: number) => Number.isInteger(n) && n > 0).slice(0, 4);

  const [{ data: previos }, { data: hilo }] = await Promise.all([
    db.from('content_agent_messages').select('role, content').eq('thread_id', threadId).order('id', { ascending: false }).limit(MAX_HISTORIAL_AGENTE),
    db.from('content_agent_threads').select('campaign_id').eq('id', threadId).maybeSingle(),
  ]);
  const ctx = await contextoNegocio(db, companyId);
  const campana = await textoCampana(db, companyId, hilo?.campaign_id);
  const sistema = `${SISTEMA_AGENTE}\n\n${ctx.texto}${campana}`;
  const historial: Anthropic.MessageParam[] = (previos ?? []).reverse().map((m: any) => ({ role: m.role, content: String(m.content).slice(0, 6000) }));
  // La API exige empezar con un mensaje del usuario y alternar roles.
  while (historial.length && historial[0].role !== 'user') historial.shift();
  const adjuntos = await bloquesActivos(db, companyId, assetIds);
  const mensajes: Anthropic.MessageParam[] = [...historial, { role: 'user', content: [{ type: 'text', text: mensaje }, ...adjuntos.bloques] }];

  await svc.from('content_agent_messages').insert({ thread_id: threadId, company_id: companyId, role: 'user', content: mensaje, asset_ids: adjuntos.usados, created_by: userId });

  const ledger = new SupabaseLedger(svc);
  const modelo = await elegirModelo(ledger, companyId, true);
  if (!modelo) return json({ error: 'La IA está suspendida para esta empresa.' }, 503);
  const herramientas: string[] = [], borradores: any[] = [];
  let texto = '', costo = 0, ultimoUso: number | null = null;
  let tokens = estimarTokens(sistema + historial.map((m) => String(m.content)).join('\n') + mensaje) + adjuntos.tokens;
  for (let vuelta = 0; vuelta < MAX_VUELTAS_AGENTE; vuelta++) {
    const r = await claude(svc, companyId, userId, modelo, {
      sistema, mensajes, maxSalida: 2500, herramientas: HERRAMIENTAS_AGENTE, tokensEntrada: tokens, timeoutMs: 90_000,
    });
    costo += r.costo;
    ultimoUso = r.usageId ?? ultimoUso;
    if (!r.ok || !r.response) {
      if (texto || borradores.length) break;   // conserva lo que ya hizo
      return json({ error: r.error, thread_id: threadId }, r.status ?? 502);
    }
    texto = r.texto || texto;
    if (r.response.stop_reason !== 'tool_use') break;
    mensajes.push({ role: 'assistant', content: r.response.content as any });
    const resultados: any[] = [];
    for (const b of r.response.content as any[]) {
      if (b.type !== 'tool_use') continue;
      const h = await ejecutarHerramienta(db, companyId, b.name, b.input, borradores);
      herramientas.push(h.resumen);
      resultados.push({ type: 'tool_result', tool_use_id: b.id, content: typeof h.contenido === 'string' ? h.contenido : h.contenido });
      tokens += typeof h.contenido === 'string' ? estimarTokens(h.contenido) : h.contenido.reduce((n, x: any) => n + (x.type === 'image' ? TOKENS_IMAGEN : estimarTokens(x.text ?? '')), 0);
    }
    mensajes.push({ role: 'user', content: resultados });
    tokens += 800;
    if (vuelta === MAX_VUELTAS_AGENTE - 1) texto = texto || 'Llegué al límite de pasos para este mensaje. Dime si continúo.';
  }
  if (!texto && borradores.length) texto = 'Te dejo el borrador abajo. Puedes guardarlo en la biblioteca.';
  const tools = [...herramientas.map((h) => ({ tipo: 'herramienta', detalle: h })), ...borradores.map((b) => ({ tipo: 'borrador', ...b }))];
  const { data: guardado } = await svc.from('content_agent_messages').insert({
    thread_id: threadId, company_id: companyId, role: 'assistant', content: texto.slice(0, 20000) || '(sin respuesta)', tools_used: tools, ai_usage_id: ultimoUso,
  }).select('id, created_at').single();
  await svc.from('content_agent_threads').update({ updated_at: new Date().toISOString() }).eq('id', threadId);
  return json({ thread_id: threadId, mensaje: { id: guardado?.id, role: 'assistant', content: texto, tools_used: tools, created_at: guardado?.created_at }, costo_usd: Number(costo.toFixed(4)) });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method Not Allowed' }, 405);
  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'No autorizado' }, 401);
  const db = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authHeader } } });
  const { data: { user } } = await db.auth.getUser();
  if (!user) return json({ error: 'Sesión inválida' }, 401);

  const body = await req.json().catch(() => ({}));
  if (body.action === 'catalogo') {
    return json({ acciones: [CONSTRUCTOR, ...ACCIONES].map(({ id, nombre, icono, descripcion, campos, defectos, tema, secciones, material }) => ({ id, nombre, icono, descripcion, campos, defectos: defectos ?? {}, tema, secciones, material })), campos: CAMPOS });
  }
  if (!ANTHROPIC_KEY) return json({ error: 'La IA no está configurada' }, 503);
  const [{ data: rol }, { data: miEmpresa }] = await Promise.all([db.rpc('my_role'), db.rpc('my_company_id')]);
  if (!['company_admin', 'director', 'collaborator', 'super_admin'].includes(rol)) return json({ error: 'Tu rol no puede usar Contenido IA.' }, 403);
  let companyId = miEmpresa;
  if (rol === 'super_admin' && Number(body.company_id) > 0) companyId = Number(body.company_id);
  if (!companyId) return json({ error: 'Tu cuenta no tiene una empresa activa' }, 403);

  const svc = createClient(SUPABASE_URL, SERVICE_ROLE);
  try {
    if (body.action === 'generar') return await generar(db, svc, companyId, user.id, body);
    if (body.action === 'analizar') return await analizar(db, svc, companyId, user.id, body);
    if (body.action === 'agente') return await agente(db, svc, companyId, user.id, body);
  } catch (e) {
    console.error('[contenido-ia]', (e as Error).message);
    return json({ error: 'No se pudo completar. Intenta de nuevo.' }, 500);
  }
  return json({ error: 'Acción no válida' }, 400);
});
