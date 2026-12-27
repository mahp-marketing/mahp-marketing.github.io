// Análisis de transferencias de la IA (v85).
//
// A pedido ({ company_id } con la sesión de administrador o director de
// ESA empresa): junta las transferencias de la última semana (audit_log
// 'ai_escalada') con la pregunta del cliente que las provocó, separa las
// fallas técnicas, le pide a Claude patrones y 3 soluciones y guarda el
// resultado en ai_handoff_analyses. Cada análisis lee y guarda datos de
// una sola empresa. Aplicar una solución lo hace la función SQL
// aplicar_solucion_transferencias (solo el administrador).
// Máximo 3 análisis por empresa al día. El costo se reserva y liquida en
// el presupuesto de la empresa (use_case 'transferencias').
// deno-lint-ignore-file no-explicit-any
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { AnthropicProvider } from '../_shared/ai/anthropic.ts';
import { SupabaseLedger } from '../_shared/ai/ledger.ts';
import { costoMaximoUsd } from '../_shared/ai/models.ts';
import { estimarTokens } from '../_shared/ai/context.ts';
import {
  armarContenido, categorizar, contar, ESQUEMA_TRANSFERENCIAS, SISTEMA_TRANSFERENCIAS, type Transferencia, validarResultado,
} from '../_shared/ai/transferencias.ts';

const ANTHROPIC_KEY = Deno.env.get('ANTHROPIC_API_KEY') ?? '';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const DIAS = 7;
const MAX_POR_DIA = 3;
const MAX_TRANSFERENCIAS = 150;   // las más recientes que van al modelo
const MIN_PARA_ANALIZAR = 3;      // con menos no hay patrones
const MAX_SALIDA = 4000;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

/** Transferencias de la última semana de UNA empresa, con la pregunta del cliente. */
async function juntar(svc: SupabaseClient, companyId: number, desde: string): Promise<Transferencia[]> {
  const { data: eventos, error } = await svc.from('audit_log')
    .select('target_id, details, created_at')
    .eq('company_id', companyId).eq('action', 'ai_escalada').gte('created_at', desde)
    .order('created_at', { ascending: false }).limit(500);
  if (error) throw new Error(`audit_log: ${error.message}`);
  const lista = eventos ?? [];

  // ai_response_id → mensaje del cliente que la originó (filtrado por empresa).
  const idsRespuesta = [...new Set(lista.map((e: any) => Number(e.details?.ai_response_id)).filter(Boolean))];
  const pregunta = new Map<number, string>();
  for (let i = 0; i < idsRespuesta.length; i += 200) {
    const lote = idsRespuesta.slice(i, i + 200);
    const { data: resp } = await svc.from('ai_responses').select('id, trigger_message_id')
      .eq('company_id', companyId).in('id', lote);
    const idsMsg = (resp ?? []).map((r: any) => r.trigger_message_id).filter(Boolean);
    const { data: msgs } = idsMsg.length
      ? await svc.from('messages').select('id, content').eq('company_id', companyId).in('id', idsMsg)
      : { data: [] };
    const texto = new Map((msgs ?? []).map((m: any) => [m.id, m.content]));
    for (const r of resp ?? []) if (texto.get(r.trigger_message_id)) pregunta.set(r.id, String(texto.get(r.trigger_message_id)));
  }

  return lista.map((e: any) => ({
    motivo: String(e.details?.motivo ?? ''),
    pregunta: pregunta.get(Number(e.details?.ai_response_id)) ?? null,
    conversationId: Number(e.target_id) || null,
  }));
}

async function analizar(svc: SupabaseClient, id: number, companyId: number, userId: string, desde: string) {
  const guardar = (campos: Record<string, unknown>) => svc.from('ai_handoff_analyses').update(campos).eq('id', id);
  try {
    const todas = await juntar(svc, companyId, desde);
    const conteo = contar(todas);
    const [{ data: empresa }, { data: asistente }, { data: entradas }] = await Promise.all([
      svc.from('companies').select('name, industry, industry_other').eq('id', companyId).maybeSingle(),
      svc.from('ai_assistants').select('min_confidence').eq('company_id', companyId).maybeSingle(),
      svc.from('knowledge_entries').select('title').eq('company_id', companyId).is('deleted_at', null),
    ]);
    const confianza = Number(asistente?.min_confidence ?? 0.8);
    const base = { total: conteo.total, conversaciones: conteo.conversaciones, por_categoria: conteo.por_categoria, confianza_actual: confianza };

    // Las fallas técnicas se cuentan pero no van al modelo (no se resuelven con información).
    const analizables = todas.filter((t) => categorizar(t.motivo) !== 'tecnica').slice(0, MAX_TRANSFERENCIAS);
    if (analizables.length < MIN_PARA_ANALIZAR) {
      await guardar({ ...base, status: 'lista', resultado: { resumen: '', patrones: [], soluciones: [], sin_datos: true } });
      return;
    }

    const existentes = (entradas ?? []).map((e: any) => String(e.title));
    const giro = empresa?.industry === 'otro' && empresa?.industry_other ? empresa.industry_other : empresa?.industry ?? null;
    const contenido = armarContenido({ nombre: empresa?.name ?? 'Negocio', giro }, confianza, existentes, analizables);

    const ledger = new SupabaseLedger(svc);
    const limites = await ledger.limits(companyId);
    if (!limites || limites.suspended) { await guardar({ ...base, status: 'fallida', error: 'La IA de la empresa está suspendida o sin límites.' }); return; }
    const modelo = limites.defaultModel;
    const reserva = await ledger.reserve({
      companyId, useCase: 'transferencias', modelId: modelo.modelId, userId,
      estCostUsd: costoMaximoUsd(modelo, estimarTokens(SISTEMA_TRANSFERENCIAS + contenido), MAX_SALIDA + modelo.reasoningAllowance),
    });
    if (reserva.usageId === null) { await guardar({ ...base, status: 'fallida', error: `Sin presupuesto de IA: ${reserva.motivo}` }); return; }

    const res = await new AnthropicProvider(ANTHROPIC_KEY, { timeoutMs: 120_000, maxRetries: 0 }).complete({
      model: modelo, system: SISTEMA_TRANSFERENCIAS, messages: [{ role: 'user', content: contenido }],
      maxOutputTokens: MAX_SALIDA, jsonSchema: ESQUEMA_TRANSFERENCIAS as unknown as Record<string, unknown>,
    });
    await ledger.settle({
      usageId: reserva.usageId, inputTokens: res.inputTokens, outputTokens: res.outputTokens,
      latencyMs: res.latencyMs, status: res.ok ? 'liquidada' : 'fallida', errorKind: res.error?.kind ?? null,
    });
    if (!res.ok) { await guardar({ ...base, status: 'fallida', error: `No se pudo analizar (${res.error?.kind ?? 'proveedor'}).` }); return; }

    let salida: unknown = null;
    try { salida = JSON.parse(res.text); } catch { /* se marca abajo */ }
    const resultado = validarResultado(salida, analizables.length, confianza, existentes);
    if (!resultado) { await guardar({ ...base, status: 'fallida', error: 'La IA no devolvió 3 soluciones utilizables. Intenta de nuevo.' }); return; }
    await guardar({ ...base, status: 'lista', resultado: { ...resultado, analizadas: analizables.length } });
  } catch (e) {
    console.error('[ia-transferencias]', companyId, (e as Error).message);
    await guardar({ status: 'fallida', error: 'No se pudo analizar ahora. Intenta más tarde.' });
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method Not Allowed' }, 405);
  if (!ANTHROPIC_KEY) return json({ error: 'La IA no está configurada' }, 503);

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
  if (!permitido) return json({ error: 'Solo el administrador o el director pueden analizar las transferencias.' }, 403);

  const svc = createClient(SUPABASE_URL, SERVICE_ROLE);
  // Uno a la vez y máximo 3 al día por empresa.
  const hace24 = new Date(Date.now() - 86_400_000).toISOString();
  const { data: recientes } = await svc.from('ai_handoff_analyses').select('id, status, created_at')
    .eq('company_id', companyId).gte('created_at', hace24);
  if ((recientes ?? []).some((r: any) => r.status === 'generando' && Date.now() - Date.parse(r.created_at) < 5 * 60_000)) {
    return json({ error: 'Ya hay un análisis en curso. Espera a que termine.' }, 409);
  }
  if ((recientes ?? []).filter((r: any) => r.status !== 'fallida').length >= MAX_POR_DIA) {
    return json({ error: `Ya se hicieron ${MAX_POR_DIA} análisis en las últimas 24 horas. Intenta mañana.` }, 429);
  }

  const hasta = new Date();
  const desde = new Date(hasta.getTime() - DIAS * 86_400_000).toISOString();
  const { data: fila, error } = await svc.from('ai_handoff_analyses')
    .insert({ company_id: companyId, created_by: user.id, desde, hasta: hasta.toISOString(), status: 'generando' })
    .select('id').single();
  if (error || !fila) return json({ error: 'No se pudo iniciar el análisis.' }, 500);

  await analizar(svc, fila.id, companyId, user.id, desde);
  const { data: final } = await svc.from('ai_handoff_analyses').select('id, status, error').eq('id', fila.id).single();
  if (final?.status === 'fallida') return json({ id: fila.id, error: final.error ?? 'No se pudo analizar.' }, 502);
  return json({ id: fila.id });
});
