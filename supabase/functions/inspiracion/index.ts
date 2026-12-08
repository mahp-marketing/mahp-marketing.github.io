// Inspiración — "Lo Mejor de MAHP" (v47).
//
// Con la sesión del usuario: { company_id?, action }
//   - 'patrones' { days, industry? } → detecta con Claude el patrón de las
//       10 piezas mejor rankeadas que aún no lo tienen (una sola llamada
//       por lote). El patrón queda en la caché del día y lo ven todas las
//       empresas; se cobra a la empresa que lo pidió (use_case
//       'inspiracion'). Cada pieza se intenta una sola vez por día.
//   - 'adaptar'  { item_id } → versión adaptada al negocio del usuario
//       (idea, gancho, guion, copy, CTA, hashtags). Precios, horarios y
//       productos solo de lo que el negocio publicó en "Información para
//       la IA"; nada copiado de la referencia. Se guarda en
//       inspiration_adaptations (privada de la empresa).
// Nunca devuelve la empresa ni el texto de las piezas de otros negocios.
// deno-lint-ignore-file no-explicit-any
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { AnthropicProvider } from '../_shared/ai/anthropic.ts';
import { SupabaseLedger } from '../_shared/ai/ledger.ts';
import { costoMaximoUsd } from '../_shared/ai/models.ts';
import { escaparDatos, estimarTokens } from '../_shared/ai/context.ts';
import {
  datosPatrones, ESQUEMA_ADAPTACION, ESQUEMA_PATRONES, formato, GIROS, type ItemInspiracion, SISTEMA_ADAPTACION,
  SISTEMA_PATRONES, validarAdaptacion, validarPatrones,
} from '../_shared/ai/inspiracion.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANTHROPIC_KEY = Deno.env.get('ANTHROPIC_API_KEY') ?? '';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

async function llamar(svc: SupabaseClient, companyId: number, userId: string, sistema: string, contenido: string, esquema: unknown, maxSalida: number) {
  const ledger = new SupabaseLedger(svc);
  const limites = await ledger.limits(companyId);
  if (!limites || limites.suspended) return { error: 'La IA está suspendida para esta empresa.', status: 503 };
  const modelo = limites.defaultModel;
  const reserva = await ledger.reserve({
    companyId, useCase: 'inspiracion', modelId: modelo.modelId, userId,
    estCostUsd: costoMaximoUsd(modelo, estimarTokens(sistema + contenido), maxSalida + modelo.reasoningAllowance),
  });
  if (reserva.usageId === null) return { error: 'Se agotó el presupuesto de IA de hoy.', status: 402 };
  const res = await new AnthropicProvider(ANTHROPIC_KEY, { timeoutMs: 60_000, maxRetries: 1 }).complete({
    model: modelo, system: sistema, messages: [{ role: 'user', content: contenido }],
    maxOutputTokens: maxSalida, jsonSchema: esquema as Record<string, unknown>,
  });
  await ledger.settle({
    usageId: reserva.usageId, inputTokens: res.inputTokens, outputTokens: res.outputTokens,
    latencyMs: res.latencyMs, status: res.ok ? 'liquidada' : 'fallida', errorKind: res.error?.kind ?? null,
  });
  if (!res.ok) {
    console.error('[inspiracion] proveedor', res.error?.kind, res.error?.detail);
    return { error: 'No se pudo generar ahora. Intenta más tarde.', status: 502 };
  }
  return { texto: res.text };
}

async function patrones(svc: SupabaseClient, companyId: number, userId: string, body: any) {
  const dias = [7, 30, 90].includes(Number(body.days)) ? Number(body.days) : 30;
  const { data: ultimo } = await svc.from('inspiration_items').select('computed_on').order('computed_on', { ascending: false }).limit(1).maybeSingle();
  if (!ultimo) return json({ ok: true, nuevos: 0 });
  let q = svc.from('inspiration_items')
    .select('id, media_type, channel, industry, published_at, caption, metrics, engagement_rate, score')
    .eq('computed_on', ultimo.computed_on).eq('period_days', dias).is('pattern', null).is('pattern_at', null)
    .order('score', { ascending: false }).limit(10);
  if (GIROS[body.industry]) q = q.eq('industry', body.industry);
  const { data: items } = await q;
  if (!items?.length) return json({ ok: true, nuevos: 0 });

  const datos = datosPatrones(items as ItemInspiracion[]);
  const r = await llamar(svc, companyId, userId, SISTEMA_PATRONES, `<piezas>\n${escaparDatos(datos)}\n</piezas>`, ESQUEMA_PATRONES, 1500);
  if ('error' in r) return json({ error: r.error }, r.status);
  const validos = validarPatrones(r.texto!, items as ItemInspiracion[], datos);
  const ahora = new Date().toISOString();
  for (let i = 0; i < items.length; i++) {
    // Se marca el intento aunque el patrón no pasara la validación: no se reintenta hoy.
    await svc.from('inspiration_items').update({ pattern: validos.get(i) ?? null, pattern_at: ahora }).eq('id', items[i].id);
  }
  return json({ ok: true, nuevos: validos.size });
}

async function adaptar(svc: SupabaseClient, companyId: number, userId: string, body: any) {
  const { data: item } = await svc.from('inspiration_items')
    .select('id, media_type, channel, industry, published_at, caption, metrics, engagement_rate, score, pattern')
    .eq('id', Number(body.item_id)).maybeSingle();
  if (!item) return json({ error: 'Esa inspiración ya no está disponible.' }, 404);
  const [{ data: empresa }, { data: conocimiento }] = await Promise.all([
    svc.from('companies').select('industry, industry_other').eq('id', companyId).maybeSingle(),
    svc.from('knowledge_entries').select('kind, title, body').eq('company_id', companyId).eq('status', 'publicado')
      .is('deleted_at', null).order('updated_at', { ascending: false }).limit(25),
  ]);
  const negocio = [
    `Giro: ${empresa?.industry === 'otro' && empresa.industry_other ? empresa.industry_other : (GIROS[empresa?.industry] ?? 'sin definir')}`,
    ...(conocimiento ?? []).map((k: any) => `- (${k.kind}) ${k.title}: ${String(k.body).replace(/\s+/g, ' ').slice(0, 300)}`),
  ].join('\n').slice(0, 6000);
  const referencia = `${datosPatrones([item as ItemInspiracion])}\nPatrón detectado: ${item.pattern ?? '(aún sin patrón: dedúcelo de las cifras y el formato)'}`;
  const contenido = `<referencia>\n${escaparDatos(referencia)}\n</referencia>\n<mi_negocio>\n${escaparDatos(negocio)}\n</mi_negocio>`;
  // Cifras permitidas: las del negocio y las de la referencia.
  const fuentes = `${negocio}\n${referencia}`;

  let ultimoMotivo = '';
  for (let intento = 0; intento < 2; intento++) {
    const extra = intento ? `\n<correccion>Tu respuesta anterior se rechazó: ${escaparDatos(ultimoMotivo)}. No uses cifras que no estén en <mi_negocio> y no copies la referencia.</correccion>` : '';
    const r = await llamar(svc, companyId, userId, SISTEMA_ADAPTACION, contenido + extra, ESQUEMA_ADAPTACION, 1500);
    if ('error' in r) return json({ error: r.error }, r.status);
    const v = validarAdaptacion(r.texto!, fuentes, item.caption);
    if (v.ok) {
      const { data: guardada, error } = await svc.from('inspiration_adaptations').insert({
        company_id: companyId, item_id: item.id, formato: formato(item.media_type), resultado: v.valor, created_by: userId,
      }).select('id, created_at').single();
      if (error) console.error('[inspiracion] guardar adaptación', error.message);
      return json({ ok: true, adaptacion: v.valor, id: guardada?.id ?? null });
    }
    ultimoMotivo = v.motivo;
    console.warn('[inspiracion] adaptación rechazada', companyId, v.motivo);
  }
  return json({ error: 'La IA no logró una versión sin datos inventados. Agrega precios y horarios en "Información para la IA" e intenta de nuevo.' }, 422);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method Not Allowed' }, 405);
  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'No autorizado' }, 401);
  const supaUser = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authHeader } } });
  const { data: { user } } = await supaUser.auth.getUser();
  if (!user) return json({ error: 'Sesión inválida' }, 401);
  if (!ANTHROPIC_KEY) return json({ error: 'La IA no está configurada' }, 503);

  const body = await req.json().catch(() => ({}));
  // La empresa sale de la sesión; super_admin puede indicar la que abrió.
  let { data: companyId } = await supaUser.rpc('my_company_id');
  if (!companyId) {
    const { data: rol } = await supaUser.rpc('my_role');
    if (rol === 'super_admin' && Number(body.company_id) > 0) companyId = Number(body.company_id);
  }
  if (!companyId) return json({ error: 'Tu cuenta no tiene una empresa activa' }, 403);

  const svc = createClient(SUPABASE_URL, SERVICE_ROLE);
  try {
    if (body.action === 'patrones') return await patrones(svc, companyId, user.id, body);
    if (body.action === 'adaptar') return await adaptar(svc, companyId, user.id, body);
  } catch (e) {
    console.error('[inspiracion]', (e as Error).message);
    return json({ error: 'No se pudo completar. Intenta de nuevo.' }, 500);
  }
  return json({ error: 'Acción no válida' }, 400);
});
