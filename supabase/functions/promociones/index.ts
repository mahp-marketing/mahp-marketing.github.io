// Directorio de contactos y promociones (v42).
//
// Con la sesión del usuario: { company_id, action }
//   - 'contar'   { channel?, tag? } → cuántos pueden recibir una
//                promoción AHORA (escribieron en las últimas 24 h).
//   - 'enviar'   { message, channel?, tag? } → envía la promoción a esos
//                contactos, uno por uno, con messaging_type RESPONSE
//                (permitido por Meta dentro de la ventana estándar). Nunca
//                con etiqueta (HUMAN_AGENT no es para promociones).
//                Admin, director o super_admin. Queda en audit_log.
//   - 'perfiles' → completa usuario/seguidores de contactos que aún no
//                tienen perfil (hasta 60 por llamada).
// Reglas: se excluye a quien pidió no recibir promociones (promo_opt_out),
// máximo 200 destinatarios por envío y un envío cada 10 minutos.
// deno-lint-ignore-file no-explicit-any
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { enviarRespuestaAutomatica } from '../_shared/meta.ts';
import { perfilDeContacto } from '../_shared/metaNombres.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
// Margen: 23 h 45 min para no rozar el límite de 24 h de Meta.
const VENTANA_MS = (23 * 60 + 45) * 60_000;
const MAX_DESTINATARIOS = 200;
const ESPERA_ENVIO_MS = 10 * 60_000;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
const pausa = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function elegibles(svc: SupabaseClient, companyId: number, body: any) {
  const desde = new Date(Date.now() - VENTANA_MS).toISOString();
  let q = svc.from('customer_identities')
    .select('id, channel, external_id, customer:customers!inner(id, tags, promo_opt_out)')
    .eq('company_id', companyId).gte('last_inbound_at', desde).eq('customer.promo_opt_out', false)
    .order('last_inbound_at', { ascending: false }).limit(MAX_DESTINATARIOS + 1);
  if (['facebook', 'instagram'].includes(body.channel)) q = q.eq('channel', body.channel);
  if (typeof body.tag === 'string' && body.tag.trim()) q = q.contains('customer.tags', [body.tag.trim()]);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data ?? [];
}

async function enviar(svc: SupabaseClient, companyId: number, userId: string, body: any) {
  const mensaje = String(body.message ?? '').trim();
  if (mensaje.length < 2 || mensaje.length > 1000) return json({ error: 'El mensaje debe tener entre 2 y 1000 caracteres.' }, 400);
  const { data: ultimo } = await svc.from('promo_broadcasts').select('created_at')
    .eq('company_id', companyId).order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (ultimo && Date.now() - Date.parse(ultimo.created_at) < ESPERA_ENVIO_MS) {
    return json({ error: 'Ya se envió una promoción hace menos de 10 minutos. Espera un momento.' }, 429);
  }
  const lista = await elegibles(svc, companyId, body);
  if (!lista.length) return json({ error: 'Nadie ha escrito en las últimas 24 horas con esos filtros.' }, 409);
  if (lista.length > MAX_DESTINATARIOS) return json({ error: `Son más de ${MAX_DESTINATARIOS} contactos. Usa un filtro (red o etiqueta).` }, 400);

  const { data: paginas } = await svc.from('company_meta_pages').select('channel, page_access_token')
    .eq('company_id', companyId).eq('active', true);
  const token: Record<string, string> = Object.fromEntries((paginas ?? []).map((p: any) => [p.channel, p.page_access_token]));

  const { data: envio, error: errEnvio } = await svc.from('promo_broadcasts').insert({
    company_id: companyId, created_by: userId, message: mensaje, total: lista.length,
    filters: { channel: body.channel ?? null, tag: body.tag ?? null },
  }).select('id').single();
  if (errEnvio) return json({ error: `No se pudo registrar el envío: ${errEnvio.message}` }, 500);

  let enviados = 0, fallidos = 0;
  for (const c of lista as any[]) {
    const t = token[c.channel];
    const r = t ? await enviarRespuestaAutomatica(t, c.external_id, mensaje) : { ok: false, messageId: null, error: 'red sin conexión activa' };
    await svc.from('promo_broadcast_recipients').insert({
      broadcast_id: envio.id, company_id: companyId, identity_id: c.id,
      status: r.ok ? 'enviado' : 'fallido', error: r.error?.slice(0, 300) ?? null,
    });
    if (r.ok) {
      enviados++;
      // Que se vea en la bandeja como un mensaje más del equipo.
      const { data: conv } = await svc.from('conversations').select('id')
        .eq('company_id', companyId).eq('meta_thread_id', c.external_id).maybeSingle();
      if (conv) {
        const { error } = await svc.from('messages').insert({
          conversation_id: conv.id, company_id: companyId, direction: 'outbound', sender_type: 'agente',
          sender_id: userId, content: mensaje, meta_message_id: r.messageId,
        });
        if (error && error.code !== '23505') console.error('[promociones] guardar mensaje', error.message);
        await svc.from('conversations').update({ last_message_at: new Date().toISOString() }).eq('id', conv.id);
      }
    } else fallidos++;
    await pausa(100);   // no saturar a Meta
  }
  await svc.from('promo_broadcasts').update({
    sent: enviados, failed: fallidos, status: 'terminado', finished_at: new Date().toISOString(),
  }).eq('id', envio.id);
  await svc.from('audit_log').insert({
    actor_id: userId, company_id: companyId, action: 'promocion_enviada', target_type: 'promo_broadcast',
    target_id: String(envio.id), details: { total: lista.length, enviados, fallidos, filtros: { channel: body.channel ?? null, tag: body.tag ?? null } },
  });
  return json({ ok: true, total: lista.length, enviados, fallidos });
}

async function perfiles(svc: SupabaseClient, companyId: number) {
  const [{ data: faltan }, { data: paginas }] = await Promise.all([
    svc.from('customer_identities').select('id, channel, external_id')
      .eq('company_id', companyId).is('profile_checked_at', null).order('last_inbound_at', { ascending: false, nullsFirst: false }).limit(60),
    svc.from('company_meta_pages').select('channel, page_access_token').eq('company_id', companyId).eq('active', true),
  ]);
  const token: Record<string, string> = Object.fromEntries((paginas ?? []).map((p: any) => [p.channel, p.page_access_token]));
  let listos = 0;
  for (const f of (faltan ?? []) as any[]) {
    if (!token[f.channel]) continue;
    const perfil = await perfilDeContacto(f.channel, f.external_id, token[f.channel]);
    await svc.from('customer_identities').update({ ...(perfil ?? {}), profile_checked_at: new Date().toISOString() }).eq('id', f.id);
    if (perfil) listos++;
  }
  const { count } = await svc.from('customer_identities').select('id', { count: 'exact', head: true })
    .eq('company_id', companyId).is('profile_checked_at', null);
  return json({ ok: true, actualizados: listos, pendientes: count ?? 0 });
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
  if (!permitido) return json({ error: 'Solo el administrador o el director pueden enviar promociones.' }, 403);

  const svc = createClient(SUPABASE_URL, SERVICE_ROLE);
  try {
    if (body.action === 'contar') {
      const lista = await elegibles(svc, companyId, body);
      return json({ ok: true, total: Math.min(lista.length, MAX_DESTINATARIOS), excede: lista.length > MAX_DESTINATARIOS });
    }
    if (body.action === 'enviar') return await enviar(svc, companyId, user.id, body);
    if (body.action === 'perfiles') return await perfiles(svc, companyId);
  } catch (e) {
    console.error('[promociones]', (e as Error).message);
    return json({ error: 'No se pudo completar. Intenta de nuevo.' }, 500);
  }
  return json({ error: 'Acción no válida' }, 400);
});
