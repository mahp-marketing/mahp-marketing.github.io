// Campañas con IA (v60): sugerencias y prompt estratégico para "Nueva campaña".
//
// Con la sesión del usuario (company_admin o super_admin, los que crean
// campañas): { company_id?, action }
//   - 'sugerir' → 3 a 5 ideas de campaña según el giro (o la categoría
//       escrita con "Otro"), la ciudad, la fecha actual, los eventos de los
//       próximos 60 días, la "Información para la IA" y las campañas que ya
//       tiene (para no repetirlas).
//   - 'prompt' { sugerencia } → prompt estratégico completo en Markdown con
//       la estructura del PO (7 secciones). Si falta una sección se pide una
//       corrección (un reintento).
// No guarda nada: la campaña se crea solo con "Crear campaña" en la página.
// Mismo patrón que el resto del motor de IA: Claude (AnthropicProvider),
// modelo de la empresa y presupuesto diario con SupabaseLedger (use_case
// 'campanas'). Se despliega con --no-verify-jwt; la autorización se valida aquí.
// deno-lint-ignore-file no-explicit-any
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { AnthropicProvider } from '../_shared/ai/anthropic.ts';
import { SupabaseLedger } from '../_shared/ai/ledger.ts';
import { costoMaximoUsd } from '../_shared/ai/models.ts';
import { escaparDatos, estimarTokens } from '../_shared/ai/context.ts';
import { GIROS } from '../_shared/ai/inspiracion.ts';
import {
  ESQUEMA_SUGERENCIAS, SISTEMA_PROMPT, SISTEMA_SUGERENCIAS, type Sugerencia, sugerenciaDeEntrada, validarPrompt, validarSugerencias,
} from '../_shared/ai/campaniasIA.ts';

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

const fechaMx = (dias = 0) => new Date(Date.now() - 6 * 3600_000 + dias * 86_400_000).toISOString().slice(0, 10);

async function llamar(
  svc: SupabaseClient, companyId: number, userId: string, sistema: string, contenido: string,
  o: { esquema?: unknown; maxSalida: number; timeoutMs: number },
) {
  const ledger = new SupabaseLedger(svc);
  const limites = await ledger.limits(companyId);
  if (!limites || limites.suspended) return { error: 'La IA está suspendida para esta empresa.', status: 503 };
  const modelo = limites.defaultModel;
  const reserva = await ledger.reserve({
    companyId, useCase: 'campanas', modelId: modelo.modelId, userId,
    estCostUsd: costoMaximoUsd(modelo, estimarTokens(sistema + contenido), o.maxSalida + modelo.reasoningAllowance),
  });
  if (reserva.usageId === null) return { error: 'Se agotó el presupuesto de IA de hoy.', status: 402 };
  const res = await new AnthropicProvider(ANTHROPIC_KEY, { timeoutMs: o.timeoutMs, maxRetries: 0 }).complete({
    model: modelo, system: sistema, messages: [{ role: 'user', content: contenido }],
    maxOutputTokens: o.maxSalida, ...(o.esquema ? { jsonSchema: o.esquema as Record<string, unknown> } : {}),
  });
  await ledger.settle({
    usageId: reserva.usageId, inputTokens: res.inputTokens, outputTokens: res.outputTokens,
    latencyMs: res.latencyMs, status: res.ok ? 'liquidada' : 'fallida', errorKind: res.error?.kind ?? null,
  });
  if (!res.ok) {
    console.error('[campanas-ia] proveedor', res.error?.kind, res.error?.detail);
    const tiempo = res.error?.kind === 'timeout';
    return { error: tiempo ? 'La IA tardó demasiado. Intenta de nuevo.' : 'No se pudo generar ahora. Intenta más tarde.', status: tiempo ? 504 : 502 };
  }
  return { texto: res.text };
}

/** Lo que la IA sabe del negocio: solo datos que el negocio registró. */
async function datosNegocio(svc: SupabaseClient, companyId: number) {
  const hoy = fechaMx(), hasta = fechaMx(60);
  const { data: e } = await svc.from('companies').select('name, industry, industry_other, city, state').eq('id', companyId).maybeSingle();
  const [{ data: conocimiento }, { data: nac }, { data: ciu }, { data: ocultos }, { data: campanas }, { data: redes }] = await Promise.all([
    svc.from('knowledge_entries').select('kind, title, body').eq('company_id', companyId).eq('status', 'publicado')
      .is('deleted_at', null).order('updated_at', { ascending: false }).limit(25),
    svc.from('calendar_events').select('id, title, starts_on, ends_on').eq('scope', 'nacional').gte('ends_on', hoy).lte('starts_on', hasta),
    e?.city && e?.state
      ? svc.from('calendar_events').select('id, title, starts_on, ends_on').eq('scope', 'ciudad').eq('state', e.state).ilike('city', e.city).gte('ends_on', hoy).lte('starts_on', hasta)
      : Promise.resolve({ data: [] as any[] }),
    svc.from('company_event_hidden').select('event_id').eq('company_id', companyId),
    svc.from('campaigns').select('name').eq('company_id', companyId).order('created_at', { ascending: false }).limit(15),
    svc.from('company_meta_pages').select('channel').eq('company_id', companyId).eq('active', true),
  ]);
  const fuera = new Set((ocultos ?? []).map((o: any) => o.event_id));
  const eventos = [...(nac ?? []), ...(ciu ?? [])].filter((x: any) => !fuera.has(x.id))
    .sort((a: any, b: any) => a.starts_on.localeCompare(b.starts_on)).slice(0, 15);
  const canales = [...new Set((redes ?? []).map((r: any) => r.channel))];
  const plataformas = canales.length
    ? canales.map((c) => (c === 'instagram' ? 'Instagram' : c === 'facebook' ? 'Facebook' : c)).sort().join(' y ')
    : 'Instagram y Facebook';
  const giro = e?.industry === 'otro' && e?.industry_other ? e.industry_other : (e?.industry ? GIROS[e.industry] ?? e.industry : null);
  const fecha = new Date().toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Mexico_City' });
  const texto = [
    `<negocio>\nNombre: ${escaparDatos(e?.name ?? '[nombre del negocio]')}\nGiro: ${escaparDatos(giro ?? 'sin definir')}\nCiudad: ${escaparDatos(e?.city ? `${e.city}, ${e.state ?? ''}` : 'sin definir')}\nPlataformas: ${plataformas}\nFecha actual: ${fecha}\n</negocio>`,
    `<informacion_del_negocio>\n${(conocimiento ?? []).map((k: any) => `- (${k.kind}) ${escaparDatos(k.title)}: ${escaparDatos(String(k.body).replace(/\s+/g, ' ').slice(0, 300))}`).join('\n').slice(0, 6000) || '(sin información registrada)'}\n</informacion_del_negocio>`,
    `<eventos_proximos>\n${eventos.map((x: any) => `- ${escaparDatos(x.title)} (${x.starts_on} a ${x.ends_on})`).join('\n') || '(sin eventos registrados)'}\n</eventos_proximos>`,
    `<campanas_que_ya_tiene>\n${(campanas ?? []).map((c: any) => `- ${escaparDatos(c.name)}`).join('\n') || '(ninguna)'}\n</campanas_que_ya_tiene>`,
  ].join('\n');
  return { giro, texto };
}

async function sugerir(svc: SupabaseClient, companyId: number, userId: string) {
  const d = await datosNegocio(svc, companyId);
  if (!d.giro) return json({ error: 'Primero elige el giro de tu negocio (en Inspiración → Hashtags o en Contenido Predictivo).' }, 400);
  const r = await llamar(svc, companyId, userId, SISTEMA_SUGERENCIAS, d.texto, { esquema: ESQUEMA_SUGERENCIAS, maxSalida: 1500, timeoutMs: 60_000 });
  if ('error' in r) return json({ error: r.error }, r.status);
  const sugerencias = validarSugerencias(r.texto!);
  if (!sugerencias) return json({ error: 'La IA no dio sugerencias válidas. Intenta de nuevo.' }, 502);
  return json({ sugerencias });
}

async function prompt(svc: SupabaseClient, companyId: number, userId: string, body: any) {
  const s: Sugerencia | null = sugerenciaDeEntrada(body.sugerencia);
  if (!s) return json({ error: 'Elige una sugerencia.' }, 400);
  const d = await datosNegocio(svc, companyId);
  const campana = `<campana>\nNombre: ${escaparDatos(s.nombre)}\nObjetivo: ${escaparDatos(s.objetivo)}\nPor qué aplica: ${escaparDatos(s.por_que)}${s.temporada ? `\nTemporada: ${escaparDatos(s.temporada)}` : ''}\n</campana>`;
  let motivo = '';
  for (let intento = 0; intento < 2; intento++) {
    const extra = intento ? `\n<correccion>Tu respuesta anterior se rechazó: ${escaparDatos(motivo)}. Respeta la estructura completa y el largo máximo.</correccion>` : '';
    const r = await llamar(svc, companyId, userId, SISTEMA_PROMPT, `${d.texto}\n${campana}${extra}`, { maxSalida: 5000, timeoutMs: 110_000 });
    if ('error' in r) return json({ error: r.error }, r.status);
    const v = validarPrompt(r.texto!);
    if (v.ok) return json({ prompt: v.prompt });
    motivo = v.motivo;
    console.warn('[campanas-ia] prompt rechazado', companyId, motivo);
  }
  return json({ error: 'La IA no logró un prompt con la estructura completa. Intenta de nuevo.' }, 502);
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
  const [{ data: rol }, { data: miEmpresa }] = await Promise.all([supaUser.rpc('my_role'), supaUser.rpc('my_company_id')]);
  // Solo quien puede crear campañas (misma regla que la política campaigns_write).
  if (!['company_admin', 'super_admin'].includes(rol)) return json({ error: 'Solo el administrador de la empresa puede usar esta herramienta.' }, 403);
  let companyId = miEmpresa;
  if (rol === 'super_admin' && Number(body.company_id) > 0) companyId = Number(body.company_id);
  if (!companyId) return json({ error: 'Tu cuenta no tiene una empresa activa' }, 403);

  const svc = createClient(SUPABASE_URL, SERVICE_ROLE);
  try {
    if (body.action === 'sugerir') return await sugerir(svc, companyId, user.id);
    if (body.action === 'prompt') return await prompt(svc, companyId, user.id, body);
  } catch (e) {
    console.error('[campanas-ia]', (e as Error).message);
    return json({ error: 'No se pudo completar. Intenta de nuevo.' }, 500);
  }
  return json({ error: 'Acción no válida' }, 400);
});
