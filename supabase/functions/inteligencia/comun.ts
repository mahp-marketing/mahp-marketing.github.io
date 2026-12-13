// Piezas comunes de la función "inteligencia" (RFC-006).
// deno-lint-ignore-file no-explicit-any
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { AnthropicProvider } from '../_shared/ai/anthropic.ts';
import { SupabaseLedger } from '../_shared/ai/ledger.ts';
import { costoMaximoUsd, costoUsd } from '../_shared/ai/models.ts';
import { COSTO_BUSQUEDA_USD } from '../_shared/ai/predictivo.ts';
import { estimarTokens } from '../_shared/ai/context.ts';
import { GIROS } from '../_shared/ai/inspiracion.ts';
import type { FuenteWeb } from '../_shared/ai/types.ts';

export const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
export const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
export const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
export const ANTHROPIC_KEY = Deno.env.get('ANTHROPIC_API_KEY') ?? '';
export const GRAPH = 'https://graph.facebook.com/v26.0';
export const ATORADO_MS = 6 * 60_000;

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

/** Fecha de hoy (± días) en el centro de México, AAAA-MM-DD. */
export const fechaMx = (dias = 0) => new Date(Date.now() - 6 * 3600_000 + dias * 86_400_000).toISOString().slice(0, 10);

export async function empresa(svc: SupabaseClient, companyId: number) {
  const { data: e } = await svc.from('companies').select('name, industry, industry_other, city, state').eq('id', companyId).maybeSingle();
  const giro = e?.industry === 'otro' && e?.industry_other ? e.industry_other : (e?.industry ? GIROS[e.industry] ?? e.industry : null);
  return {
    nombre: String(e?.name ?? 'Negocio'), giro, industry: (e?.industry ?? null) as string | null,
    ciudad: e?.city ? `${e.city}${e.state ? `, ${e.state}` : ''}` : null, city: (e?.city ?? null) as string | null, state: (e?.state ?? null) as string | null,
  };
}

export type Llamada =
  | { ok: true; texto: string; fuentes: FuenteWeb[]; costo: number }
  | { ok: false; error: string; status: number; costo: number };

/** Llama a Claude con el presupuesto de IA de la empresa (use_case 'inteligencia'). */
export async function llamarIA(
  svc: SupabaseClient, companyId: number, userId: string | null,
  o: { sistema: string; contenido: string | any[]; maxSalida: number; timeoutMs: number; web?: { maxUses: number; city?: string | null }; esquema?: Record<string, unknown>; tokensExtra?: number },
): Promise<Llamada> {
  const ledger = new SupabaseLedger(svc);
  const limites = await ledger.limits(companyId);
  if (!limites || limites.suspended) return { ok: false, error: 'La IA está suspendida para esta empresa.', status: 503, costo: 0 };
  const modelo = limites.defaultModel;
  const texto = typeof o.contenido === 'string' ? o.contenido : JSON.stringify(o.contenido.filter((b: any) => b.type === 'text'));
  const entrada = (estimarTokens(o.sistema + texto) + (o.tokensExtra ?? 0)) * (o.web ? 4 : 1);
  const reserva = await ledger.reserve({
    companyId, useCase: 'inteligencia', modelId: modelo.modelId, userId,
    estCostUsd: costoMaximoUsd(modelo, entrada, o.maxSalida + modelo.reasoningAllowance) + (o.web ? o.web.maxUses * COSTO_BUSQUEDA_USD : 0),
  });
  if (reserva.usageId === null) return { ok: false, error: 'Se agotó el presupuesto de IA de hoy.', status: 402, costo: 0 };
  const res = await new AnthropicProvider(ANTHROPIC_KEY, { timeoutMs: o.timeoutMs, maxRetries: 0 }).complete({
    model: modelo, system: o.sistema, messages: [{ role: 'user', content: o.contenido as any }], maxOutputTokens: o.maxSalida,
    ...(o.esquema && !o.web ? { jsonSchema: o.esquema } : {}),
    ...(o.web ? { webSearch: { maxUses: o.web.maxUses, city: o.web.city ?? null } } : {}),
  });
  const extra = (res.webSearches ?? 0) * COSTO_BUSQUEDA_USD;
  await ledger.settle({
    usageId: reserva.usageId, inputTokens: res.inputTokens, outputTokens: res.outputTokens, latencyMs: res.latencyMs,
    status: res.ok ? 'liquidada' : 'fallida', errorKind: res.error?.kind ?? null, extraCostUsd: extra,
  });
  const costo = Math.round((costoUsd(modelo, res.inputTokens, res.outputTokens) + extra) * 10_000) / 10_000;
  if (!res.ok) {
    console.error('[inteligencia] proveedor', res.error?.kind, res.error?.detail);
    const tiempo = res.error?.kind === 'timeout';
    return { ok: false, error: tiempo ? 'La IA tardó demasiado. Intenta de nuevo.' : 'No se pudo generar ahora. Intenta más tarde.', status: tiempo ? 504 : 502, costo };
  }
  return { ok: true, texto: res.text, fuentes: res.sources ?? [], costo };
}

/** Cuántas filas creó la empresa en una tabla desde hace `horas`. */
export async function contarDesde(svc: SupabaseClient, tabla: string, companyId: number, horas: number, extra?: (q: any) => any) {
  let q = svc.from(tabla).select('id', { count: 'exact', head: true }).eq('company_id', companyId)
    .gte('created_at', new Date(Date.now() - horas * 3600_000).toISOString());
  if (extra) q = extra(q);
  const { count } = await q;
  return count ?? 0;
}
