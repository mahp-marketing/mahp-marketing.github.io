// 🔥 Motor de Oportunidades IA (RFC-004, fases 3–12). Modelo de datos: v67; eventos y cola: v68.
//
// Formas de llamarla:
//   * pg_cron + x-cron-secret:
//       { modo: 'worker' }   → procesa la cola opportunity_jobs (8 disparadores) con reintentos.
//       { modo: 'diario' }   → encola "fecha próxima" de cada empresa activa (o "generar ideas"
//                              automático si la empresa lo activó) y mide resultados pendientes.
//       { modo: 'aprender' } → propone ajustes de pesos con evidencia (nunca los activa: ADR-015).
//   * Con la sesión del usuario: { action, company_id? }
//       - 'generar_ideas'      → detecta y puntúa ahora (regla 7). Sin IA.
//       - 'generar'            { opportunity_id } → propuestas de los 5 formatos con Claude.
//       - 'analizar_referencia'{ asset_id, fotogramas?, duracion_seg? } → análisis visual (Fase 6).
//       - 'guardar' | 'descartar' | 'restaurar' { opportunity_id }
//       - 'decidir_propuesta'  { proposal_id, decision: 'aprobar'|'rechazar', feedback? }
//       - 'editar_propuesta'   { proposal_id, content }
//       - 'programar'          { proposal_id, fecha, hora?, assigned_to? } → actividad en el calendario.
//       - 'publicar'           { proposal_id, media_id? } → marca publicada y liga el resultado real.
//       - 'decidir_formula'    { formula_id, decision: 'aprobar'|'rechazar' } (admin; ADR-015).
// Publicar en Meta no es posible hoy (RFC-004 R1): "publicar" = confirmar la publicación.
// Las cifras (score, ranking, top 3) las calcula el dominio puro; la IA solo redacta (ADR-014).
// Se despliega con --no-verify-jwt (pg_cron no tiene JWT); la autorización se valida aquí.
// deno-lint-ignore-file no-explicit-any
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import Anthropic from 'npm:@anthropic-ai/sdk@1.5.0';
import { encodeBase64 } from 'jsr:@std/encoding@1/base64';
import { SupabaseLedger } from '../_shared/ai/ledger.ts';
import { costoMaximoUsd, costoUsd } from '../_shared/ai/models.ts';
import { escaparDatos, estimarTokens } from '../_shared/ai/context.ts';
import type { ModelConfig } from '../_shared/ai/types.ts';
import { GIROS } from '../_shared/ai/inspiracion.ts';
import { textoMarca } from '../_shared/ai/contenidoIA.ts';
import {
  type Disparador, type Estado, esFormato, type Formato, FORMATOS, puedeTransicionar, puedeTransicionarPropuesta,
  siguienteIntento, VIVOS,
} from '../_shared/ai/oportunidades.ts';
import { cambiosDeEvento, detectar, relevanciaTemporal } from '../_shared/ai/oportunidadesDeteccion.ts';
import { calcularScore, cambioRelevante, type ResultadoScore } from '../_shared/ai/oportunidadesScore.ts';
import { consultaMemoria, huellaPrompt, indiceResultado, listaParaMedir, metricasDe, rankearPrompts, textoMemoria } from '../_shared/ai/oportunidadesMemoria.ts';
import { ESQUEMA_VISUAL, MAX_BYTES_IMAGEN, MIMES_IMAGEN, SISTEMA_VISUAL, textoReferencias, validarFotogramas, validarVisual } from '../_shared/ai/oportunidadesVisual.ts';
import {
  CANAL_FORMATO, ESQUEMA_PROPUESTAS, MAX_SALIDA_PROPUESTAS, propuestaATexto, SISTEMA_PROPUESTAS, textoAprendizaje, textoOportunidad,
  validarFormato, validarPropuestas,
} from '../_shared/ai/oportunidadesPropuestas.ts';
import { puntajeRanking, rankFormatos, top3 } from '../_shared/ai/oportunidadesRanking.ts';
import { MIN_MUESTRAS, proponerAjuste, resultadoDe } from '../_shared/ai/oportunidadesAprendizaje.ts';
import { ajustes, auditar, contextoScore, empresa, eventosProximos, fechaMx, formulaActiva, invalidarEmpresa, log } from './datos.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANTHROPIC_KEY = Deno.env.get('ANTHROPIC_API_KEY') ?? '';
const BUCKET = 'contenido-ia';
const PRESUPUESTO_MS = 110_000;              // límite de la función: 150 s
const MAX_GENERACIONES_DIA = 10;             // rate limit de propuestas con IA por empresa (PO 2026-12-10)
const MAX_TRABAJOS_HORA = 30;                // rate limit de la cola por empresa
const ESPERA_GENERAR_IDEAS_MS = 60_000;
const AUTO_TOP = 3;                          // generación automática: solo el top 3 (RFC-004 R7)

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

class ErrorNegocio extends Error { constructor(msg: string, public status = 400) { super(msg); } }

// ── Claude con presupuesto de la empresa (use_case 'oportunidades') ──
async function claude(
  svc: SupabaseClient, companyId: number, userId: string | null,
  o: { sistema: string; contenido: Anthropic.ContentBlockParam[]; maxSalida: number; esquema: unknown; tokensEntrada: number; timeoutMs: number },
): Promise<{ ok: true; texto: string; costo: number; usageId: number } | { ok: false; error: string; status: number; usageId: number | null }> {
  const ledger = new SupabaseLedger(svc);
  const limites = await ledger.limits(companyId);
  if (!limites || limites.suspended) return { ok: false, error: 'La IA está suspendida para esta empresa.', status: 503, usageId: null };
  const modelo: ModelConfig = limites.defaultModel;
  const reserva = await ledger.reserve({
    companyId, useCase: 'oportunidades', modelId: modelo.modelId, userId,
    estCostUsd: costoMaximoUsd(modelo, o.tokensEntrada, o.maxSalida + modelo.reasoningAllowance),
  });
  if (reserva.usageId === null) return { ok: false, error: 'Se agotó el presupuesto de IA de hoy.', status: 402, usageId: null };
  const inicio = Date.now();
  try {
    const r = await new Anthropic({ apiKey: ANTHROPIC_KEY, timeout: o.timeoutMs, maxRetries: 0 }).messages.create({
      model: modelo.modelId, max_tokens: o.maxSalida + modelo.reasoningAllowance, system: o.sistema,
      messages: [{ role: 'user', content: o.contenido }],
      ...(modelo.reasoningAllowance > 0 ? {} : { thinking: { type: 'disabled' as const } }),
      output_config: { effort: 'low', format: { type: 'json_schema' as const, schema: o.esquema as Record<string, unknown> } },
    } as any);
    const fallo = r.stop_reason === 'refusal' || r.stop_reason === 'max_tokens';
    await ledger.settle({
      usageId: reserva.usageId, inputTokens: r.usage.input_tokens, outputTokens: r.usage.output_tokens, latencyMs: Date.now() - inicio,
      status: fallo ? 'fallida' : 'liquidada', errorKind: fallo ? (r.stop_reason === 'refusal' ? 'refusal' : 'bad_output') : null,
    });
    if (fallo) return { ok: false, error: r.stop_reason === 'refusal' ? 'La IA no puede ayudar con este evento.' : 'La respuesta quedó incompleta.', status: 502, usageId: reserva.usageId };
    const texto = r.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
    return { ok: true, texto, costo: costoUsd(modelo, r.usage.input_tokens, r.usage.output_tokens), usageId: reserva.usageId };
  } catch (err) {
    const tiempo = err instanceof Anthropic.APIConnectionTimeoutError;
    await ledger.settle({ usageId: reserva.usageId, inputTokens: 0, outputTokens: 0, latencyMs: Date.now() - inicio, status: 'fallida', errorKind: tiempo ? 'timeout' : 'provider' });
    log('ia_error', { companyId, error: String(err).slice(0, 300) }, 'error');
    return { ok: false, error: tiempo ? 'La IA tardó demasiado. Intenta de nuevo.' : 'La IA no respondió. Intenta más tarde.', status: tiempo ? 504 : 502, usageId: reserva.usageId };
  }
}

// ── Fases 3, 4 y 8: detectar, puntuar y elegir el top 3 (sin IA) ─────
const PUNTUABLES: Estado[] = VIVOS.filter((s) => s !== 'generando');

async function analizarEmpresa(svc: SupabaseClient, companyId: number, disparador: Disparador | 'cron') {
  const t0 = Date.now();
  const hoy = fechaMx();
  const conf = await ajustes(svc, companyId);
  const [eventos, ctx, formula] = await Promise.all([
    eventosProximos(svc, companyId, hoy, conf.ventana_dias), contextoScore(svc, companyId), formulaActiva(svc, companyId),
  ]);
  const dets = detectar(companyId, eventos, hoy, { horizonte: conf.ventana_dias, disparador, tendencias: ctx.tendencias.map((t) => t.titulo) });
  const porClave = new Map(dets.map((d) => [d.oportunidad.event_key, d]));

  // Existentes: las vivas y las decididas recientes (para no recrear lo descartado).
  const { data: existentes, error: errEx } = await svc.from('opportunities')
    .select('id, event_key, status, title, category, opportunity_type, starts_on, ends_on, starts_time, alcance, group_key, score, score_id, campaign_id')
    .eq('company_id', companyId).gte('ends_on', fechaMx(-60)).limit(1000);
  if (errEx) throw errEx;
  const yaEsta = new Map((existentes ?? []).map((o: any) => [o.event_key, o]));

  // Evitar duplicados: solo se insertan claves nuevas (unique(company_id, event_key) lo garantiza en la base).
  const nuevas = dets.filter((d) => !yaEsta.has(d.oportunidad.event_key)).map((d) => d.oportunidad);
  if (nuevas.length) {
    const { error } = await svc.from('opportunities').upsert(nuevas, { onConflict: 'company_id,event_key', ignoreDuplicates: true });
    if (error) throw error;
  }
  let actualizadas = 0;
  for (const o of existentes ?? []) {
    const d = porClave.get(o.event_key);
    if (!d || !VIVOS.includes(o.status)) continue;
    const cambios = cambiosDeEvento(o, d.oportunidad);
    if (!Object.keys(cambios).length) continue;
    await svc.from('opportunities').update({ ...cambios, updated_at: new Date().toISOString() }).eq('id', o.id);
    actualizadas++;
  }
  // Vencidas: el evento terminó y no se publicó.
  const { data: vencidas } = await svc.from('opportunities').update({ status: 'vencida', updated_at: new Date().toISOString() })
    .eq('company_id', companyId).lt('ends_on', hoy).in('status', VIVOS.filter((s) => puedeTransicionar(s, 'vencida'))).select('id');

  // Puntuar todas las vivas.
  const { data: vivas } = await svc.from('opportunities')
    .select('id, event_key, status, title, category, starts_on, ends_on, score, score_id, campaign_id')
    .eq('company_id', companyId).in('status', PUNTUABLES).gte('ends_on', hoy).limit(500);
  const ids = (vivas ?? []).map((o: any) => o.score_id).filter(Boolean);
  const { data: previos } = ids.length ? await svc.from('opportunity_scores').select('id, score, formula_version, missing, factors, reasons').in('id', ids) : { data: [] as any[] };
  const previoPor = new Map((previos ?? []).map((p: any) => [p.id, p]));
  const calculos = new Map<number, ResultadoScore>();
  let puntuadas = 0;
  for (const o of vivas ?? []) {
    const d = porClave.get(o.event_key);
    const calc = calcularScore({
      hoy, oportunidad: { title: o.title, category: o.category, starts_on: o.starts_on, ends_on: o.ends_on },
      relevanciaTemporal: d?.relevanciaTemporal ?? relevanciaTemporal(hoy, o.starts_on, o.ends_on),
      relevanciaGiro: d?.relevancia ?? null, porQueGiro: d?.por_que ?? null,
      textoMarca: ctx.textoMarca, campanas: ctx.campanas, piezas: ctx.piezas, tendencias: ctx.tendencias, decisiones: ctx.decisiones,
      conversiones: null,
    }, formula.pesos, formula.version);
    calculos.set(o.id, calc);
    const previo = o.score_id ? previoPor.get(o.score_id) ?? null : null;
    if (!cambioRelevante(previo, calc) && o.status !== 'detectada' && o.campaign_id === calc.campaign_id) continue;
    const { data: fila, error } = await svc.from('opportunity_scores').insert({
      opportunity_id: o.id, company_id: companyId, formula_id: formula.id, formula_version: calc.formula_version,
      score: calc.score, factors: calc.factors, reasons: calc.reasons, missing: calc.missing,
    }).select('id').single();
    if (error) { log('score_error', { companyId, opp: o.id, error: error.message }, 'warn'); continue; }
    await svc.from('opportunities').update({
      score: calc.score, score_id: fila.id, campaign_id: calc.campaign_id, updated_at: new Date().toISOString(),
      ...(o.status === 'detectada' ? { status: 'puntuada' } : {}),
    }).eq('id', o.id);
    puntuadas++;
  }

  // Top 3 del día (Fase 8).
  const recomendaciones = top3((vivas ?? []).map((o: any) => ({
    id: o.id, title: o.title, category: o.category, status: o.status === 'detectada' ? 'puntuada' : o.status, starts_on: o.starts_on, ends_on: o.ends_on,
    score: calculos.get(o.id)?.score ?? o.score, calculo: calculos.get(o.id) ?? null,
  })), hoy);
  await svc.from('opportunity_recommendations').delete().eq('company_id', companyId).eq('run_date', hoy);
  if (recomendaciones.length) {
    const { error } = await svc.from('opportunity_recommendations').insert(recomendaciones.map((r) => ({ ...r, company_id: companyId, run_date: hoy })));
    if (error) log('top3_error', { companyId, error: error.message }, 'warn');
  }
  const resumen = {
    companyId, disparador, eventos: eventos.length, detectadas: nuevas.length, actualizadas, vencidas: (vencidas ?? []).length,
    puntuadas, top3: recomendaciones.map((r) => r.opportunity_id), formula: `${formula.ambito} v${formula.version}`, ms: Date.now() - t0,
  };
  log('analisis', resumen);
  return resumen;
}

// ── Fase 7: propuestas con IA ───────────────────────────────────────
async function contextoNegocio(svc: SupabaseClient, companyId: number) {
  const [emp, { data: marca }, { data: conoc }] = await Promise.all([
    empresa(svc, companyId),
    svc.from('brand_profiles').select('*').eq('company_id', companyId).maybeSingle(),
    svc.from('knowledge_entries').select('kind, title, body').eq('company_id', companyId).eq('status', 'publicado').is('deleted_at', null)
      .order('updated_at', { ascending: false }).limit(20),
  ]);
  const giro = emp?.industry === 'otro' && emp?.industry_other ? emp.industry_other : (emp?.industry ? GIROS[emp.industry] ?? emp.industry : 'sin definir');
  return [
    `<negocio>\nNombre: ${escaparDatos(emp?.name ?? '[nombre del negocio]')}\nGiro: ${escaparDatos(giro)}\nCiudad: ${escaparDatos(emp?.city ? `${emp.city}, ${emp.state ?? ''}` : 'sin definir')}\nFecha de hoy: ${fechaMx()}\n</negocio>`,
    textoMarca(marca ?? null),
    `<informacion_del_negocio>\n${(conoc ?? []).map((k: any) => `- (${k.kind}) ${escaparDatos(k.title)}: ${escaparDatos(String(k.body).replace(/\s+/g, ' ').slice(0, 260))}`).join('\n').slice(0, 5000) || '(sin información registrada)'}\n</informacion_del_negocio>`,
  ].join('\n');
}

async function memoria(svc: SupabaseClient, companyId: number, titulo: string) {
  const q = consultaMemoria(titulo);
  let consulta = svc.from('content_generations').select('id, action, inputs, output, created_at, opportunity_id')
    .eq('company_id', companyId).eq('status', 'ok').order('created_at', { ascending: false }).limit(30);
  if (q) consulta = consulta.textSearch('fts', q, { type: 'websearch', config: 'spanish' });
  const { data: gens, error } = await consulta;
  if (error) log('memoria_error', { companyId, error: error.message }, 'warn');
  const ids = (gens ?? []).map((g: any) => g.id);
  if (!ids.length) return { texto: textoMemoria([]), ids: [] as number[] };
  const [{ data: outs }, { data: props }] = await Promise.all([
    svc.from('generation_outcomes').select('generation_id, indice, metrics').in('generation_id', ids),
    svc.from('opportunity_proposals').select('generation_id, status').in('generation_id', ids),
  ]);
  const outPor = new Map((outs ?? []).map((o: any) => [o.generation_id, o]));
  const aprob = new Map<number, boolean | null>();
  for (const p of props ?? []) {
    if (['aprobada', 'programada', 'publicada'].includes(p.status)) aprob.set(p.generation_id, true);
    else if (p.status === 'rechazada' && !aprob.has(p.generation_id)) aprob.set(p.generation_id, false);
  }
  const vistos = new Set<string>();
  const unicos = (gens ?? []).filter((g: any) => { const h = huellaPrompt(g); if (vistos.has(h)) return false; vistos.add(h); return true; });
  const rank = rankearPrompts(unicos.map((g: any) => ({
    ...g, indice: outPor.get(g.id)?.indice ?? null, metricas: outPor.get(g.id)?.metrics ?? null, aprobada: aprob.get(g.id) ?? null,
  })), titulo);
  return { texto: textoMemoria(rank), ids: rank.map((r) => r.id) };
}

async function referencias(svc: SupabaseClient, companyId: number) {
  const { data: activos } = await svc.from('content_assets').select('id, title, current_version').eq('company_id', companyId)
    .eq('purpose', 'inspiracion').is('deleted_at', null).order('updated_at', { ascending: false }).limit(8);
  if (!(activos ?? []).length) return { texto: textoReferencias([]), ids: [] as number[] };
  const { data: an } = await svc.from('media_analyses').select('*').in('asset_id', activos!.map((a: any) => a.id)).order('created_at', { ascending: false });
  const titulo = new Map(activos!.map((a: any) => [a.id, a.title]));
  const usados = new Set<number>();
  const lista = (an ?? []).filter((a: any) => { if (usados.has(a.asset_id)) return false; usados.add(a.asset_id); return true; }).slice(0, 4);
  return { texto: textoReferencias(lista.map((a: any) => ({ ...a, titulo: titulo.get(a.asset_id) ?? null }))), ids: lista.map((a: any) => a.asset_id) };
}

async function aprendizajes(svc: SupabaseClient, companyId: number) {
  const [{ data: ap }, { data: re }] = await Promise.all([
    svc.from('opportunity_proposals').select('format, content').eq('company_id', companyId).in('status', ['aprobada', 'programada', 'publicada'])
      .order('decided_at', { ascending: false, nullsFirst: false }).limit(3),
    svc.from('opportunity_proposals').select('format, feedback').eq('company_id', companyId).eq('status', 'rechazada').not('feedback', 'is', null)
      .order('decided_at', { ascending: false, nullsFirst: false }).limit(5),
  ]);
  return textoAprendizaje(ap ?? [], re ?? []);
}

async function generarPropuestas(svc: SupabaseClient, companyId: number, oppId: number, userId: string | null) {
  const t0 = Date.now();
  const { data: opp } = await svc.from('opportunities').select('*').eq('id', oppId).eq('company_id', companyId).maybeSingle();
  if (!opp) throw new ErrorNegocio('No se encontró la oportunidad.', 404);
  const tomado = opp.status === 'generando' && Date.now() - Date.parse(opp.updated_at) < 5 * 60_000;
  if (tomado) throw new ErrorNegocio('Ya se están generando las propuestas de esta oportunidad.', 409);
  if (!puedeTransicionar(opp.status === 'generando' ? 'puntuada' : opp.status, 'generando')) {
    throw new ErrorNegocio(`No se puede generar contenido para una oportunidad ${opp.status.replace('_', ' ')}.`, 409);
  }
  const { count } = await svc.from('content_generations').select('id', { count: 'exact', head: true }).eq('company_id', companyId)
    .eq('action', 'oportunidad').gte('created_at', new Date(Date.now() - 24 * 3600_000).toISOString());
  if ((count ?? 0) >= MAX_GENERACIONES_DIA) throw new ErrorNegocio(`Ya se generaron ${MAX_GENERACIONES_DIA} paquetes de propuestas en las últimas 24 horas.`, 429);
  // Bloqueo optimista: solo una generación a la vez por oportunidad.
  const { data: lock } = await svc.from('opportunities').update({ status: 'generando', generation_error: null, updated_at: new Date().toISOString() })
    .eq('id', oppId).eq('status', opp.status).select('id');
  if (!lock?.length) throw new ErrorNegocio('La oportunidad cambió; recarga e intenta de nuevo.', 409);
  const previo: Estado = opp.status === 'generando' ? 'puntuada' : opp.status;   // una regeneración fallida conserva las propuestas anteriores
  const volver = async (motivo: string) => {
    await svc.from('opportunities').update({ status: previo, generation_error: motivo.slice(0, 300), updated_at: new Date().toISOString() }).eq('id', oppId);
  };
  try {
    const [{ data: calc }, negocio, mem, refs, apr, ctx, { data: campana }] = await Promise.all([
      opp.score_id ? svc.from('opportunity_scores').select('score, factors, reasons').eq('id', opp.score_id).maybeSingle() : Promise.resolve({ data: null }),
      contextoNegocio(svc, companyId), memoria(svc, companyId, opp.title), referencias(svc, companyId), aprendizajes(svc, companyId),
      contextoScore(svc, companyId),
      opp.campaign_id ? svc.from('campaigns').select('id, name, objective, start_date, end_date, status').eq('id', opp.campaign_id).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    const { data: tema } = opp.topic_event_id ? await svc.from('company_topic_events').select('reason').eq('id', opp.topic_event_id).maybeSingle() : { data: null };
    const textoCampana = campana ? `<campana>\nNombre: ${escaparDatos(campana.name)}\nObjetivo: ${escaparDatos(campana.objective ?? 'sin definir')}\nFechas: ${campana.start_date ?? '?'} a ${campana.end_date ?? '?'}\n</campana>` : '<campana>\n(Sin campaña activa relacionada.)\n</campana>';
    const encabezado = [
      negocio, textoOportunidad({ ...opp, reasons: calc?.reasons ?? [], por_que: tema?.reason ?? null }), textoCampana, mem.texto, refs.texto, apr,
    ].filter(Boolean).join('\n');
    let motivo = '', usageId: number | null = null, costo = 0;
    for (let intento = 0; intento < 2; intento++) {
      const correccion = intento ? `\n<correccion>Tu respuesta anterior se rechazó: ${escaparDatos(motivo)}. Entrega los 5 formatos completos.</correccion>` : '';
      const r = await claude(svc, companyId, userId, {
        sistema: SISTEMA_PROPUESTAS, contenido: [{ type: 'text', text: encabezado + correccion }], maxSalida: MAX_SALIDA_PROPUESTAS,
        esquema: ESQUEMA_PROPUESTAS, tokensEntrada: estimarTokens(SISTEMA_PROPUESTAS + encabezado), timeoutMs: 120_000,
      });
      usageId = r.usageId ?? usageId;
      if (!r.ok) { await volver(r.error); throw new ErrorNegocio(r.error, r.status); }
      costo += r.costo;
      const v = validarPropuestas(r.texto);
      if (!v.ok) { motivo = v.motivo; log('propuesta_rechazada', { companyId, oppId, motivo }, 'warn'); continue; }
      // Memoria (Fase 5): el paquete completo en content_generations, con la forma que entiende Contenido IA.
      const salida = {
        titulo: opp.title, resumen: v.valor.angulo, mensajes_clave: v.valor.mensajes_clave,
        secciones: FORMATOS.map((f) => ({ clave: f, titulo: CANAL_FORMATO[f].nombre, contenido: propuestaATexto(f, v.valor.formatos[f]) })),
        cta: String((v.valor.formatos.instagram as any).cta ?? ''), hashtags: (v.valor.formatos.instagram as any).hashtags ?? [],
      };
      const { data: gen, error: errGen } = await svc.from('content_generations').insert({
        company_id: companyId, action: 'oportunidad', status: 'ok', output: salida, campaign_id: opp.campaign_id, ai_usage_id: usageId,
        created_by: userId, opportunity_id: oppId,
        inputs: { tema: opp.title, categoria: opp.category, fecha: opp.starts_on, oportunidad_id: oppId, prompts_usados: mem.ids, referencias: refs.ids },
      }).select('id').single();
      if (errGen) throw errGen;
      const { data: ult } = await svc.from('opportunity_proposals').select('version').eq('opportunity_id', oppId).order('version', { ascending: false }).limit(1).maybeSingle();
      const version = (ult?.version ?? 0) + 1;
      const rank = rankFormatos(calc ? puntajeRanking(calc as any) : (opp.score ?? 50), ctx.indicePorGrupo);
      const { data: props, error: errP } = await svc.from('opportunity_proposals').insert(FORMATOS.map((f) => ({
        opportunity_id: oppId, company_id: companyId, format: f, version, content: v.valor.formatos[f], rank_score: rank[f], status: 'borrador', generation_id: gen.id,
      }))).select('id, format');
      if (errP) throw errP;
      const asociar = refs.ids.flatMap((a) => (props ?? []).map((p: any) => ({ proposal_id: p.id, asset_id: a, company_id: companyId, role: 'referencia' })));
      if (asociar.length) await svc.from('proposal_assets').insert(asociar);
      await svc.from('opportunity_analyses').insert({
        opportunity_id: oppId, company_id: companyId, ai_usage_id: usageId,
        context: { campana: opp.campaign_id, prompts: mem.ids, referencias: refs.ids, score: opp.score, version },
        insights: { angulo: v.valor.angulo, mensajes_clave: v.valor.mensajes_clave },
      });
      await svc.from('opportunities').update({ status: 'propuestas_listas', generation_error: null, updated_at: new Date().toISOString() }).eq('id', oppId);
      log('propuestas', { companyId, oppId, version, costo_usd: Number(costo.toFixed(4)), ms: Date.now() - t0 });
      return { version, generation_id: gen.id, costo_usd: Number(costo.toFixed(4)) };
    }
    await volver('La IA no logró propuestas completas.');
    throw new ErrorNegocio('La IA no logró propuestas completas. Intenta de nuevo.', 502);
  } catch (e) {
    if (!(e instanceof ErrorNegocio)) { await volver('Error interno al generar.'); log('generar_error', { companyId, oppId, error: (e as Error).message }, 'error'); }
    throw e;
  }
}

// ── Fase 6: análisis visual de una referencia ───────────────────────
async function analizarReferencia(svc: SupabaseClient, companyId: number, userId: string | null, assetId: number, fotogramas?: unknown, duracion?: unknown, forzar = false) {
  const { data: x } = await svc.from('content_assets').select('id, kind, title, mime_type, size_bytes, storage_path, current_version')
    .eq('id', assetId).eq('company_id', companyId).is('deleted_at', null).maybeSingle();
  if (!x) throw new ErrorNegocio('No se encontró la referencia.', 404);
  if (!['imagen', 'video'].includes(x.kind)) throw new ErrorNegocio('Solo se analizan imágenes y videos.', 422);
  const { data: previo } = await svc.from('media_analyses').select('id').eq('asset_id', assetId).eq('asset_version', x.current_version).maybeSingle();
  if (previo && !forzar) return { ya_analizada: true };
  const bloques: Anthropic.ContentBlockParam[] = [];
  let tokens = 0, frames = 1;
  if (x.kind === 'imagen') {
    if (!MIMES_IMAGEN.includes(x.mime_type) || Number(x.size_bytes) > MAX_BYTES_IMAGEN) throw new ErrorNegocio('La imagen debe ser JPG, PNG, WebP o GIF de hasta 4.5 MB.', 422);
    const { data: archivo } = await svc.storage.from(BUCKET).download(x.storage_path);
    if (!archivo) throw new ErrorNegocio('No se pudo leer la imagen.', 502);
    bloques.push({ type: 'image', source: { type: 'base64', media_type: x.mime_type as any, data: encodeBase64(new Uint8Array(await archivo.arrayBuffer())) } });
    tokens += 1700;
  } else {
    const v = validarFotogramas(fotogramas);
    if (!v.ok) throw new ErrorNegocio(`${v.motivo} Claude no ve video: la pantalla extrae fotogramas al subirlo.`, 422);
    for (const f of v.fotogramas) bloques.push({ type: 'image', source: { type: 'base64', media_type: f.mime as any, data: f.b64 } });
    frames = v.fotogramas.length;
    tokens += 1700 * frames;
  }
  const dur = Number(duracion);
  const texto = `<referencia>\nTítulo: ${escaparDatos(String(x.title).slice(0, 120))}\nTipo: ${x.kind === 'video' ? `video (${frames} fotogramas en orden${dur > 0 ? `, duración ${Math.round(dur)} s` : ''})` : 'imagen'}\n</referencia>`;
  const r = await claude(svc, companyId, userId, {
    sistema: SISTEMA_VISUAL, contenido: [{ type: 'text', text: texto }, ...bloques], maxSalida: 900, esquema: ESQUEMA_VISUAL,
    tokensEntrada: estimarTokens(SISTEMA_VISUAL + texto) + tokens, timeoutMs: 90_000,
  });
  if (!r.ok) throw new ErrorNegocio(r.error, r.status);
  const a = validarVisual(r.texto);
  if (!a) throw new ErrorNegocio('La IA no dio un análisis válido. Intenta de nuevo.', 502);
  const { data: fila, error } = await svc.from('media_analyses').upsert({
    asset_id: assetId, company_id: companyId, asset_version: x.current_version, ...a, frames_analyzed: frames, ai_usage_id: r.usageId,
  }, { onConflict: 'asset_id,asset_version' }).select('*').single();
  if (error) throw error;
  log('referencia', { companyId, assetId, kind: x.kind, frames, costo_usd: Number(r.costo.toFixed(4)) });
  return { analisis: fila, costo_usd: Number(r.costo.toFixed(4)) };
}

// ── Fase 10: decisiones y publicación ───────────────────────────────
async function cargarOpp(svc: SupabaseClient, companyId: number, id: number) {
  const { data } = await svc.from('opportunities').select('*').eq('id', id).eq('company_id', companyId).maybeSingle();
  if (!data) throw new ErrorNegocio('No se encontró la oportunidad.', 404);
  return data;
}
async function cargarPropuesta(svc: SupabaseClient, companyId: number, id: number) {
  const { data } = await svc.from('opportunity_proposals').select('*').eq('id', id).eq('company_id', companyId).maybeSingle();
  if (!data) throw new ErrorNegocio('No se encontró la propuesta.', 404);
  return data;
}

async function moverOpp(svc: SupabaseClient, opp: any, a: Estado, userId: string | null) {
  if (opp.status === a) return opp;
  if (!puedeTransicionar(opp.status, a)) throw new ErrorNegocio(`No se puede pasar de "${opp.status.replace('_', ' ')}" a "${a.replace('_', ' ')}".`, 409);
  const { data, error } = await svc.from('opportunities').update({ status: a, decided_by: userId, decided_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', opp.id).eq('status', opp.status).select('*').maybeSingle();
  if (error) throw error;
  if (!data) throw new ErrorNegocio('La oportunidad cambió; recarga e intenta de nuevo.', 409);
  return data;
}

async function decidirOpp(svc: SupabaseClient, companyId: number, userId: string, accion: string, oppId: number) {
  const opp = await cargarOpp(svc, companyId, oppId);
  const destino: Estado = accion === 'guardar' ? 'guardada' : accion === 'descartar' ? 'descartada' : 'puntuada';
  if (accion === 'restaurar' && opp.status !== 'descartada') throw new ErrorNegocio('Solo se restauran oportunidades descartadas.', 409);
  const nueva = await moverOpp(svc, opp, destino, userId);
  await auditar(svc, companyId, userId, `oportunidad_${accion}`, 'opportunity', oppId, { de: opp.status, a: destino, titulo: opp.title });
  invalidarEmpresa(companyId);
  return { status: nueva.status };
}

async function decidirPropuesta(svc: SupabaseClient, companyId: number, userId: string, body: any) {
  const p = await cargarPropuesta(svc, companyId, Number(body.proposal_id));
  const a = body.decision === 'aprobar' ? 'aprobada' : body.decision === 'rechazar' ? 'rechazada' : null;
  if (!a) throw new ErrorNegocio('Decisión no válida.');
  if (!puedeTransicionarPropuesta(p.status, a)) throw new ErrorNegocio(`No se puede ${body.decision} una propuesta ${p.status}.`, 409);
  const feedback = typeof body.feedback === 'string' ? body.feedback.replace(/\s+/g, ' ').trim().slice(0, 500) || null : null;
  await svc.from('opportunity_proposals').update({ status: a, feedback, decided_by: userId, decided_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', p.id);
  if (a === 'aprobada') {
    const opp = await cargarOpp(svc, companyId, p.opportunity_id);
    // Solo avanza; una oportunidad ya programada no regresa a aprobada.
    if (['propuestas_listas', 'guardada'].includes(opp.status)) await moverOpp(svc, opp, 'aprobada', userId);
  }
  await auditar(svc, companyId, userId, `propuesta_${a}`, 'opportunity_proposal', p.id, { formato: p.format, feedback });
  return { status: a };
}

async function editarPropuesta(svc: SupabaseClient, companyId: number, userId: string, body: any) {
  const p = await cargarPropuesta(svc, companyId, Number(body.proposal_id));
  if (!['borrador', 'aprobada'].includes(p.status)) throw new ErrorNegocio('Solo se editan borradores o propuestas aprobadas.', 409);
  if (!esFormato(p.format)) throw new ErrorNegocio('Formato inválido.');
  const v = validarFormato(p.format as Formato, body.content);
  if (!v.ok) throw new ErrorNegocio(v.motivo);
  await svc.from('opportunity_proposals').update({ content: v.contenido, updated_at: new Date().toISOString() }).eq('id', p.id);
  await auditar(svc, companyId, userId, 'propuesta_editada', 'opportunity_proposal', p.id, { formato: p.format });
  return { content: v.contenido };
}

async function programar(svc: SupabaseClient, companyId: number, userId: string, body: any) {
  const p = await cargarPropuesta(svc, companyId, Number(body.proposal_id));
  if (p.activity_id) throw new ErrorNegocio('Esa propuesta ya está en el calendario.', 409);
  if (!['borrador', 'aprobada'].includes(p.status)) throw new ErrorNegocio(`No se puede programar una propuesta ${p.status}.`, 409);
  const fecha = String(body.fecha ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || fecha < fechaMx() || fecha > fechaMx(120)) throw new ErrorNegocio('Elige una fecha de hoy a 120 días.');
  const hora = /^\d{2}:\d{2}$/.test(String(body.hora ?? '')) ? String(body.hora) : null;
  let asignado: string | null = null;
  if (body.assigned_to) {
    const { data: per } = await svc.from('profiles').select('id').eq('id', String(body.assigned_to)).eq('company_id', companyId).maybeSingle();
    if (!per) throw new ErrorNegocio('Esa persona no pertenece a tu empresa.');
    asignado = per.id;
  }
  const opp = await cargarOpp(svc, companyId, p.opportunity_id);
  const canal = CANAL_FORMATO[p.format as Formato];
  // Imágenes y videos generados con IA para esta oportunidad (v69): quedan anotados en la actividad.
  const { data: props } = await svc.from('opportunity_proposals').select('id').eq('opportunity_id', opp.id).eq('company_id', companyId);
  const { data: resultados } = props?.length
    ? await svc.from('proposal_assets').select('content_assets(title, kind, deleted_at)').eq('role', 'resultado').eq('company_id', companyId)
      .in('proposal_id', props.map((x: any) => x.id))
    : { data: [] as any[] };
  const archivos = (resultados ?? []).map((r: any) => r.content_assets).filter((x: any) => x && !x.deleted_at)
    .map((x: any) => `- ${x.kind === 'video' ? '🎬' : '🖼️'} ${x.title}`).slice(0, 10);
  const descripcion = [
    `🔥 Oportunidad IA: ${opp.title} (prioridad ${opp.score ?? '—'}/100)${hora ? ` · hora sugerida: ${hora}` : ''}`,
    `${canal.nombre}:\n${propuestaATexto(p.format as Formato, p.content)}`,
    archivos.length ? `Archivos con IA (Contenido IA › Biblioteca):\n${archivos.join('\n')}` : '',
  ].filter(Boolean).join('\n\n').slice(0, 8000);
  const { data: act, error } = await svc.from('actividades').insert({
    company_id: companyId, titulo: `${canal.nombre}: ${opp.title}`.slice(0, 200), canal: canal.canal, descripcion, fecha, status: 'pendiente',
    progress_pct: 0, color: canal.color, assigned_to: asignado, campaign_id: opp.campaign_id,
  }).select('id').single();
  if (error) throw error;
  const ahora = new Date().toISOString();
  await svc.from('opportunity_proposals').update({
    status: 'programada', activity_id: act.id, scheduled_for: `${fecha}T${hora ?? '12:00'}:00-06:00`, decided_by: userId, decided_at: ahora, updated_at: ahora,
  }).eq('id', p.id);
  let o = opp;
  if (['propuestas_listas', 'guardada'].includes(o.status)) o = await moverOpp(svc, o, 'aprobada', userId);
  if (o.status === 'aprobada') o = await moverOpp(svc, o, 'programada', userId);
  await auditar(svc, companyId, userId, 'propuesta_programada', 'opportunity_proposal', p.id, { formato: p.format, fecha, hora, actividad: act.id });
  return { activity_id: act.id, status: o.status };
}

async function medirResultado(svc: SupabaseClient, companyId: number, generationId: number, mediaId: string, metodo: 'auto' | 'manual') {
  const { data: pub } = await svc.from('meta_content_insights').select('channel, media_id, media_type, caption, published_at, metrics').eq('company_id', companyId).eq('media_id', mediaId).maybeSingle();
  if (!pub) throw new ErrorNegocio('No se encontró esa publicación en tu cuenta.', 404);
  const ctx = await contextoScore(svc, companyId);
  const medible = listaParaMedir(pub.published_at);
  await svc.from('generation_outcomes').upsert({
    generation_id: generationId, company_id: companyId, channel: pub.channel, media_id: pub.media_id, match_method: metodo,
    metrics: metricasDe(pub as any), indice: medible ? indiceResultado(pub as any, ctx.todasLasPiezas) : null, evaluated_at: medible ? new Date().toISOString() : null,
  }, { onConflict: 'generation_id' });
}

async function publicar(svc: SupabaseClient, companyId: number, userId: string, body: any) {
  const p = await cargarPropuesta(svc, companyId, Number(body.proposal_id));
  if (!puedeTransicionarPropuesta(p.status === 'borrador' ? 'aprobada' : p.status, 'publicada')) throw new ErrorNegocio(`No se puede publicar una propuesta ${p.status}.`, 409);
  const mediaId = body.media_id ? String(body.media_id).slice(0, 80) : null;
  if (mediaId && p.generation_id) {
    const { data: otra } = await svc.from('generation_outcomes').select('generation_id').eq('company_id', companyId).eq('media_id', mediaId).neq('generation_id', p.generation_id).maybeSingle();
    if (otra) throw new ErrorNegocio('Esa publicación ya está ligada a otra propuesta.', 409);
    await medirResultado(svc, companyId, p.generation_id, mediaId, 'manual');
  }
  const ahora = new Date().toISOString();
  await svc.from('opportunity_proposals').update({ status: 'publicada', decided_by: userId, decided_at: ahora, updated_at: ahora }).eq('id', p.id);
  let o = await cargarOpp(svc, companyId, p.opportunity_id);
  if (['propuestas_listas', 'guardada'].includes(o.status)) o = await moverOpp(svc, o, 'aprobada', userId);
  if (['aprobada', 'programada'].includes(o.status)) o = await moverOpp(svc, o, 'publicada', userId);
  await auditar(svc, companyId, userId, 'propuesta_publicada', 'opportunity_proposal', p.id, { formato: p.format, media_id: mediaId });
  invalidarEmpresa(companyId);
  return { status: o.status, ligada: !!mediaId };
}

/** Mide (o vuelve a medir a los 7 días) los resultados ligados que ya tienen 48 h. */
async function evaluarResultados(svc: SupabaseClient, companyId: number | null) {
  let q = svc.from('generation_outcomes').select('generation_id, company_id, media_id, evaluated_at, created_at').not('media_id', 'is', null)
    .gte('created_at', new Date(Date.now() - 10 * 86_400_000).toISOString()).limit(100);
  if (companyId) q = q.eq('company_id', companyId);
  const { data } = await q;
  let medidos = 0;
  for (const o of data ?? []) {
    const viejo = o.evaluated_at && Date.now() - Date.parse(o.evaluated_at) > 6 * 86_400_000;
    if (o.evaluated_at && !viejo) continue;
    try { await medirResultado(svc, o.company_id, o.generation_id, o.media_id, 'auto'); medidos++; }
    catch (e) { log('medir_error', { generation: o.generation_id, error: (e as Error).message }, 'warn'); }
  }
  return medidos;
}

// ── Fase 12: aprendizaje (propone, una persona aprueba) ────────────
async function aprender(svc: SupabaseClient, inicio: number) {
  const { data: empresas } = await svc.from('opportunities').select('company_id').in('status', ['aprobada', 'programada', 'publicada', 'descartada'])
    .gte('updated_at', new Date(Date.now() - 180 * 86_400_000).toISOString()).limit(5000);
  const conteo = new Map<number, number>();
  for (const e of empresas ?? []) conteo.set(e.company_id, (conteo.get(e.company_id) ?? 0) + 1);
  const resultados: any[] = [];
  for (const [companyId, n] of conteo) {
    if (n < MIN_MUESTRAS || Date.now() - inicio > PRESUPUESTO_MS - 10_000) continue;
    const { data: pendiente } = await svc.from('opportunity_formulas').select('id').eq('company_id', companyId).eq('status', 'propuesta').maybeSingle();
    if (pendiente) { resultados.push({ companyId, omitida: 'ya hay una propuesta sin decidir' }); continue; }
    const [{ data: opps }, formula] = await Promise.all([
      svc.from('opportunities').select('id, status, score_id').eq('company_id', companyId).in('status', ['aprobada', 'programada', 'publicada', 'descartada'])
        .not('score_id', 'is', null).gte('updated_at', new Date(Date.now() - 180 * 86_400_000).toISOString()).limit(500),
      formulaActiva(svc, companyId),
    ]);
    const oppIds = (opps ?? []).map((o: any) => o.id);
    const [{ data: scores }, { data: gens }] = await Promise.all([
      svc.from('opportunity_scores').select('id, factors').in('id', (opps ?? []).map((o: any) => o.score_id)),
      svc.from('content_generations').select('id, opportunity_id').in('opportunity_id', oppIds),
    ]);
    const { data: outs } = (gens ?? []).length
      ? await svc.from('generation_outcomes').select('generation_id, indice').in('generation_id', gens!.map((g: any) => g.id)).not('indice', 'is', null)
      : { data: [] as any[] };
    const fac = new Map((scores ?? []).map((s: any) => [s.id, s.factors]));
    const genOpp = new Map((gens ?? []).map((g: any) => [g.id, g.opportunity_id]));
    const indicePorOpp = new Map<number, number>();
    for (const o of outs ?? []) indicePorOpp.set(genOpp.get(o.generation_id), Math.max(indicePorOpp.get(genOpp.get(o.generation_id)) ?? 0, o.indice));
    const muestras = (opps ?? []).map((o: any) => {
      const r = resultadoDe(o.status, indicePorOpp.get(o.id) ?? null);
      const f = fac.get(o.score_id) ?? {};
      return r == null ? null : { factores: Object.fromEntries(Object.entries(f).map(([k, v]: [string, any]) => [k, v?.valor ?? null])), resultado: r };
    }).filter(Boolean) as any[];
    const ajuste = proponerAjuste(muestras, formula.pesos);
    if (!ajuste) { resultados.push({ companyId, muestras: muestras.length, propuesta: false }); continue; }
    const { data: ult } = await svc.from('opportunity_formulas').select('version').eq('company_id', companyId).order('version', { ascending: false }).limit(1).maybeSingle();
    const version = Math.max(ult?.version ?? 0, formula.version) + 1;
    const { error } = await svc.from('opportunity_formulas').insert({
      company_id: companyId, version, weights: ajuste.pesos, status: 'propuesta', proposed_by: 'sistema', evidence: { ...ajuste.evidencia, base: `${formula.ambito} v${formula.version}` },
    });
    resultados.push({ companyId, muestras: muestras.length, propuesta: !error, version, error: error?.message });
  }
  log('aprender', { resultados });
  return resultados;
}

async function decidirFormula(svc: SupabaseClient, companyId: number, userId: string, rol: string, body: any) {
  const { data: f } = await svc.from('opportunity_formulas').select('*').eq('id', Number(body.formula_id)).maybeSingle();
  if (!f || f.status !== 'propuesta') throw new ErrorNegocio('No hay una propuesta de fórmula con ese id.', 404);
  if (f.company_id == null ? rol !== 'super_admin' : (f.company_id !== companyId && rol !== 'super_admin')) throw new ErrorNegocio('Sin permiso para esa fórmula.', 403);
  const ahora = new Date().toISOString();
  if (body.decision === 'aprobar') {
    let retiro = svc.from('opportunity_formulas').update({ status: 'retirada' }).eq('status', 'activa');
    retiro = f.company_id == null ? retiro.is('company_id', null) : retiro.eq('company_id', f.company_id);
    await retiro;
    const { error } = await svc.from('opportunity_formulas').update({ status: 'activa', approved_by: userId, approved_at: ahora }).eq('id', f.id);
    if (error) throw error;
  } else if (body.decision === 'rechazar') {
    await svc.from('opportunity_formulas').update({ status: 'rechazada', approved_by: userId, approved_at: ahora }).eq('id', f.id);
  } else throw new ErrorNegocio('Decisión no válida.');
  await auditar(svc, f.company_id ?? companyId, userId, `formula_${body.decision}`, 'opportunity_formula', f.id, { version: f.version, pesos: f.weights });
  if (f.company_id) await svc.rpc('opportunity_enqueue', { p_company: f.company_id, p_kind: 'generar_ideas', p_ref: null, p_payload: { motivo: 'formula' } });
  return { status: body.decision === 'aprobar' ? 'activa' : 'rechazada' };
}

// ── Fase 11: cola (worker) ─────────────────────────────────────────
async function procesar(svc: SupabaseClient, job: any) {
  const kind = job.kind as Disparador;
  if (kind === 'imagen_inspiracion' || kind === 'video_inspiracion') {
    const id = Number(job.payload?.ref);
    if (kind === 'video_inspiracion') {
      // Claude no ve video: el análisis lo pide la pantalla con fotogramas. Aquí solo se verifica.
      const { data } = await svc.from('media_analyses').select('id').eq('asset_id', id).limit(1);
      return { video: id, analizado: !!data?.length };
    }
    return await analizarReferencia(svc, job.company_id, null, id).catch((e) => {
      if (e instanceof ErrorNegocio && e.status < 500) return { omitido: e.message };   // permanente: no se reintenta
      throw e;
    });
  }
  invalidarEmpresa(job.company_id);
  const r: any = await analizarEmpresa(svc, job.company_id, kind);
  if (kind === 'contenido_publicado') r.medidos = await evaluarResultados(svc, job.company_id);
  if (kind === 'generar_ideas' && job.payload?.auto) {
    // Generación automática (opt-in por empresa): solo el top 3 que aún no tiene propuestas.
    const { data: tops } = await svc.from('opportunity_recommendations').select('opportunity_id').eq('company_id', job.company_id).eq('run_date', fechaMx()).order('rank').limit(AUTO_TOP);
    const { data: opps } = await svc.from('opportunities').select('id, status').in('id', (tops ?? []).map((t: any) => t.opportunity_id));
    r.generadas = [];
    for (const o of opps ?? []) {
      if (!['puntuada', 'guardada'].includes(o.status)) continue;
      try { r.generadas.push({ id: o.id, ...(await generarPropuestas(svc, job.company_id, o.id, null)) }); }
      catch (e) { r.generadas.push({ id: o.id, error: (e as Error).message }); if (e instanceof ErrorNegocio && [402, 429, 503].includes(e.status)) break; }
    }
  }
  return r;
}

async function trabajar(svc: SupabaseClient, inicio: number) {
  const hechos: any[] = [];
  while (Date.now() - inicio < PRESUPUESTO_MS - 30_000) {
    const { data: jobs, error } = await svc.rpc('opportunity_claim_jobs', { p_limit: 5 });
    if (error) { log('cola_error', { error: error.message }, 'error'); break; }
    if (!jobs?.length) break;
    for (const job of jobs) {
      // Rate limit por empresa: si ya procesó muchos trabajos en la última hora, se pospone.
      const { count } = await svc.from('opportunity_jobs').select('id', { count: 'exact', head: true }).eq('company_id', job.company_id)
        .eq('status', 'hecho').gte('finished_at', new Date(Date.now() - 3600_000).toISOString());
      if ((count ?? 0) >= MAX_TRABAJOS_HORA) {
        await svc.from('opportunity_jobs').update({ status: 'pendiente', attempts: Math.max(0, job.attempts - 1), run_after: new Date(Date.now() + 15 * 60_000).toISOString(), last_error: 'pospuesto: límite por hora' }).eq('id', job.id);
        continue;
      }
      const t0 = Date.now();
      try {
        const r = await procesar(svc, job);
        await svc.from('opportunity_jobs').update({ status: 'hecho', finished_at: new Date().toISOString(), last_error: null }).eq('id', job.id);
        hechos.push({ id: job.id, kind: job.kind, companyId: job.company_id, ms: Date.now() - t0 });
        log('trabajo', { id: job.id, kind: job.kind, companyId: job.company_id, ms: Date.now() - t0, r });
      } catch (e) {
        const msg = (e as Error).message.slice(0, 500);
        const otra = siguienteIntento(job.attempts);   // reintento automático con espera exponencial
        await svc.from('opportunity_jobs').update(otra ? { status: 'pendiente', run_after: otra, last_error: msg } : { status: 'error', finished_at: new Date().toISOString(), last_error: msg }).eq('id', job.id);
        log('trabajo_error', { id: job.id, kind: job.kind, companyId: job.company_id, intento: job.attempts, reintento: otra, error: msg }, 'error');
      }
      if (Date.now() - inicio > PRESUPUESTO_MS - 30_000) break;
    }
  }
  return hechos;
}

async function diario(svc: SupabaseClient) {
  const { data: activas } = await svc.from('companies').select('id').eq('active', true);
  const { data: auto } = await svc.from('opportunity_settings').select('company_id').eq('auto_generar', true);
  const conAuto = new Set((auto ?? []).map((a: any) => a.company_id));
  let encoladas = 0;
  for (const c of activas ?? []) {
    const { error } = conAuto.has(c.id)
      ? await svc.rpc('opportunity_enqueue', { p_company: c.id, p_kind: 'generar_ideas', p_ref: 'diario', p_payload: { auto: true } })
      : await svc.rpc('opportunity_enqueue', { p_company: c.id, p_kind: 'fecha_proxima', p_ref: null, p_payload: {} });
    if (!error) encoladas++;
  }
  const medidos = await evaluarResultados(svc, null);
  log('diario', { empresas: (activas ?? []).length, encoladas, auto: conAuto.size, medidos });
  return { encoladas, auto: conAuto.size, medidos };
}

// ── Servidor ───────────────────────────────────────────────────────
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method Not Allowed' }, 405);
  const inicio = Date.now();
  const svc = createClient(SUPABASE_URL, SERVICE_ROLE);
  const body = await req.json().catch(() => ({}));

  const secreto = req.headers.get('x-cron-secret');
  if (secreto) {
    const { data: ok } = await svc.rpc('cron_secret_ok', { p_secret: secreto });
    if (ok !== true) return json({ error: 'No autorizado' }, 401);
    try {
      if (body.modo === 'worker') return json({ ok: true, hechos: await trabajar(svc, inicio) });
      if (body.modo === 'diario') return json({ ok: true, ...(await diario(svc)) });
      if (body.modo === 'aprender') return json({ ok: true, resultados: await aprender(svc, inicio) });
    } catch (e) {
      log('cron_error', { modo: body.modo, error: (e as Error).message }, 'error');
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
  let companyId = miEmpresa as number | null;
  if (!companyId && rol === 'super_admin' && Number(body.company_id) > 0) companyId = Number(body.company_id);
  if (!companyId) return json({ error: 'Tu cuenta no tiene una empresa activa' }, 403);
  const crea = ['company_admin', 'director', 'collaborator', 'super_admin'].includes(rol);
  const decide = ['company_admin', 'director', 'super_admin'].includes(rol);
  const conIA = ['generar', 'analizar_referencia'].includes(body.action);
  if (conIA && !ANTHROPIC_KEY) return json({ error: 'La IA no está configurada' }, 503);

  try {
    switch (body.action) {
      case 'generar_ideas': {
        if (!crea) throw new ErrorNegocio('No tienes permiso.', 403);
        const { count } = await svc.from('opportunity_jobs').select('id', { count: 'exact', head: true }).eq('company_id', companyId)
          .eq('kind', 'generar_ideas').gte('created_at', new Date(Date.now() - ESPERA_GENERAR_IDEAS_MS).toISOString());
        if ((count ?? 0) > 0) throw new ErrorNegocio('Se acaban de buscar oportunidades; espera un minuto.', 429);
        // Se registra como trabajo (métricas y límite de 1 por minuto) y se ejecuta en el momento.
        const { data: job } = await svc.from('opportunity_jobs').insert({
          company_id: companyId, kind: 'generar_ideas', dedupe_key: `generar_ideas:manual-${Date.now()}`, status: 'procesando', attempts: 1,
          started_at: new Date().toISOString(), payload: { usuario: user.id },
        }).select('id').single();
        invalidarEmpresa(companyId);
        try {
          const r = await analizarEmpresa(svc, companyId, 'generar_ideas');
          if (job) await svc.from('opportunity_jobs').update({ status: 'hecho', finished_at: new Date().toISOString() }).eq('id', job.id);
          return json({ ok: true, ...r });
        } catch (e) {
          if (job) await svc.from('opportunity_jobs').update({ status: 'error', finished_at: new Date().toISOString(), last_error: (e as Error).message.slice(0, 500) }).eq('id', job.id);
          throw e;
        }
      }
      case 'generar':
        if (!crea) throw new ErrorNegocio('No tienes permiso.', 403);
        return json({ ok: true, ...(await generarPropuestas(svc, companyId, Number(body.opportunity_id), user.id)) });
      case 'analizar_referencia':
        if (!crea) throw new ErrorNegocio('No tienes permiso.', 403);
        return json({ ok: true, ...(await analizarReferencia(svc, companyId, user.id, Number(body.asset_id), body.fotogramas, body.duracion_seg, body.forzar === true)) });
      case 'guardar': case 'descartar': case 'restaurar':
        if (!decide) throw new ErrorNegocio('Solo el administrador o el director pueden decidir.', 403);
        return json({ ok: true, ...(await decidirOpp(svc, companyId, user.id, body.action, Number(body.opportunity_id))) });
      case 'decidir_propuesta':
        if (!decide) throw new ErrorNegocio('Solo el administrador o el director pueden aprobar o rechazar.', 403);
        return json({ ok: true, ...(await decidirPropuesta(svc, companyId, user.id, body)) });
      case 'editar_propuesta':
        if (!decide) throw new ErrorNegocio('Solo el administrador o el director pueden editar propuestas.', 403);
        return json({ ok: true, ...(await editarPropuesta(svc, companyId, user.id, body)) });
      case 'programar':
        if (!decide) throw new ErrorNegocio('Solo el administrador o el director pueden programar.', 403);
        return json({ ok: true, ...(await programar(svc, companyId, user.id, body)) });
      case 'publicar':
        if (!decide) throw new ErrorNegocio('Solo el administrador o el director pueden confirmar publicaciones.', 403);
        return json({ ok: true, ...(await publicar(svc, companyId, user.id, body)) });
      case 'decidir_formula':
        if (!['company_admin', 'super_admin'].includes(rol)) throw new ErrorNegocio('Solo el administrador decide los pesos.', 403);
        return json({ ok: true, ...(await decidirFormula(svc, companyId, user.id, rol, body)) });
    }
  } catch (e) {
    if (e instanceof ErrorNegocio) return json({ error: e.message }, e.status);
    log('accion_error', { action: body.action, companyId, error: (e as Error).message }, 'error');
    return json({ error: 'No se pudo completar. Intenta de nuevo.' }, 500);
  }
  return json({ error: 'Acción no válida' }, 400);
});
