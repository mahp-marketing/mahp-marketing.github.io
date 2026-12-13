// Directorio de contactos y promociones (v42).
//
// Con la sesión del usuario: { company_id, action }
//   - 'contar'   { channel?, tag? } → cuántos pueden recibir una
//                promoción AHORA (escribieron en las últimas 24 h).
//   - 'subir'    { archivo: { nombre, tamano } } → permiso de subida para un
//                adjunto de la promoción (bucket social-media, 25 MB).
//   - 'enviar'   { message?, adjuntos?: [{ ruta, tipo }] (≤5), channel?, tag? }
//                → envía la promoción (texto y/o imágenes, videos, audios o
//                archivos) a esos
//                contactos, uno por uno, con messaging_type RESPONSE
//                (permitido por Meta dentro de la ventana estándar). Nunca
//                con etiqueta (HUMAN_AGENT no es para promociones).
//                Admin, director o super_admin. Queda en audit_log.
//   - 'perfiles' → completa usuario/seguidores de contactos que aún no
//                tienen perfil (hasta 60 por llamada).
// Modo prueba ({ prueba: true }, en contar y enviar): solo a contactos con la
// etiqueta "prueba"; no cuenta para la espera de 10 minutos entre envíos.
// Reglas: se excluye a quien pidió no recibir promociones (promo_opt_out),
// máximo 200 destinatarios por envío y un envío cada 10 minutos.
// deno-lint-ignore-file no-explicit-any
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { enviarAdjuntoAutomatico, enviarRespuestaAutomatica } from '../_shared/meta.ts';
import { perfilDeContacto } from '../_shared/metaNombres.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
// Margen: 23 h 45 min para no rozar el límite de 24 h de Meta.
const VENTANA_MS = (23 * 60 + 45) * 60_000;
const MAX_DESTINATARIOS = 200;
const ESPERA_ENVIO_MS = 10 * 60_000;
const BUCKET_MEDIA = 'social-media';
const MAX_ADJUNTOS = 5;
const MAX_BYTES_ADJUNTO = 25 * 1024 * 1024;   // límite de Messenger (y del bucket)
// Tipo del navegador → tipo de Meta (enviarAdjunto) y de messages.message_type.
const TIPO_ADJUNTO: Record<string, string> = { image: 'imagen', video: 'video', audio: 'audio', file: 'archivo' };

/**
 * Máximo de destinatarios por envío: cada archivo es un envío más a Meta por persona y la
 * función tiene un tiempo límite. Solo texto: 200; con 1 archivo: 100; con 5: 33.
 */
const limiteDestinatarios = (nAdjuntos: number) =>
  nAdjuntos > 0 ? Math.floor(MAX_DESTINATARIOS / (1 + Math.min(MAX_ADJUNTOS, nAdjuntos))) : MAX_DESTINATARIOS;

/** Permiso de subida de un adjunto: <empresa>/promociones/<uuid>-<nombre>. */
async function subir(svc: SupabaseClient, companyId: number, body: any) {
  const tamano = Number(body.archivo?.tamano ?? 0);
  if (tamano > MAX_BYTES_ADJUNTO) return json({ error: 'El archivo pesa más de 25 MB.' }, 400);
  const nombre = String(body.archivo?.nombre ?? 'archivo').normalize('NFD').replace(/[^\w.-]+/g, '_').slice(-80) || 'archivo';
  const ruta = `${companyId}/promociones/${crypto.randomUUID()}-${nombre}`;
  const { data, error } = await svc.storage.from(BUCKET_MEDIA).createSignedUploadUrl(ruta);
  if (error || !data) return json({ error: 'No se pudo preparar la subida del archivo.' }, 500);
  return json({ ok: true, ruta, token: data.token });
}

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
const pausa = (ms: number) => new Promise((r) => setTimeout(r, ms));

const ETIQUETA_PRUEBA = 'prueba';
const esPrueba = (body: any) => body?.prueba === true;

async function elegibles(svc: SupabaseClient, companyId: number, body: any) {
  const desde = new Date(Date.now() - VENTANA_MS).toISOString();
  let q = svc.from('customer_identities')
    .select('id, channel, external_id, customer:customers!inner(id, tags, promo_opt_out)')
    .eq('company_id', companyId).gte('last_inbound_at', desde).eq('customer.promo_opt_out', false)
    .order('last_inbound_at', { ascending: false }).limit(MAX_DESTINATARIOS + 1);
  if (['facebook', 'instagram'].includes(body.channel)) q = q.eq('channel', body.channel);
  if (esPrueba(body)) q = q.contains('customer.tags', [ETIQUETA_PRUEBA]);
  else if (typeof body.tag === 'string' && body.tag.trim()) q = q.contains('customer.tags', [body.tag.trim()]);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data ?? [];
}

async function enviar(svc: SupabaseClient, companyId: number, userId: string, body: any) {
  const mensaje = String(body.message ?? '').trim();
  // Adjuntos: solo rutas de la carpeta de promociones de ESTA empresa.
  const prefijo = `${companyId}/promociones/`;
  const crudos = Array.isArray(body.adjuntos) ? body.adjuntos.slice(0, MAX_ADJUNTOS) : [];
  const adjuntos: { ruta: string; tipo: string; url: string }[] = [];
  for (const a of crudos) {
    const ruta = typeof a?.ruta === 'string' ? a.ruta : '';
    if (!TIPO_ADJUNTO[a?.tipo] || !ruta.startsWith(prefijo) || ruta.includes('..')) return json({ error: 'Uno de los archivos no es válido.' }, 400);
    // Firmada por 2 h: el envío a 200 personas puede tardar varios minutos.
    const { data: firmada } = await svc.storage.from(BUCKET_MEDIA).createSignedUrl(ruta, 7200);
    if (!firmada?.signedUrl) return json({ error: 'No se encontró uno de los archivos subidos.' }, 404);
    adjuntos.push({ ruta, tipo: a.tipo, url: firmada.signedUrl });
  }
  if (!adjuntos.length && mensaje.length < 2) return json({ error: 'Escribe el mensaje o adjunta al menos un archivo.' }, 400);
  if (mensaje.length > 1000) return json({ error: 'El mensaje debe tener máximo 1000 caracteres.' }, 400);
  // La espera de 10 minutos solo aplica entre envíos reales (las pruebas no cuentan ni esperan).
  const { data: recientes } = await svc.from('promo_broadcasts').select('created_at, filters')
    .eq('company_id', companyId).order('created_at', { ascending: false }).limit(20);
  const ultimo = (recientes ?? []).find((b: any) => b.filters?.prueba !== true);
  if (!esPrueba(body) && ultimo && Date.now() - Date.parse(ultimo.created_at) < ESPERA_ENVIO_MS) {
    return json({ error: 'Ya se envió una promoción hace menos de 10 minutos. Espera un momento.' }, 429);
  }
  const lista = await elegibles(svc, companyId, body);
  if (!lista.length) {
    return json({ error: esPrueba(body)
      ? 'Ningún contacto de prueba te ha escrito en las últimas 24 horas. Pídeles que manden un mensaje a tu página o cuenta y vuelve a intentar.'
      : 'Nadie ha escrito en las últimas 24 horas con esos filtros.' }, 409);
  }
  const limite = limiteDestinatarios(adjuntos.length);
  if (lista.length > limite) {
    return json({ error: `Son más de ${limite} contactos${adjuntos.length ? ` para un envío con ${adjuntos.length} archivo(s)` : ''}. Usa un filtro (red o etiqueta)${adjuntos.length ? ' o manda menos archivos' : ''}.` }, 400);
  }

  const { data: paginas } = await svc.from('company_meta_pages').select('channel, page_access_token')
    .eq('company_id', companyId).eq('active', true);
  const token: Record<string, string> = Object.fromEntries((paginas ?? []).map((p: any) => [p.channel, p.page_access_token]));

  const { data: envio, error: errEnvio } = await svc.from('promo_broadcasts').insert({
    company_id: companyId, created_by: userId, total: lista.length,
    message: mensaje || `📎 ${adjuntos.length} archivo(s)`,
    filters: { channel: body.channel ?? null, tag: esPrueba(body) ? ETIQUETA_PRUEBA : body.tag ?? null, prueba: esPrueba(body), adjuntos: adjuntos.map((a) => ({ ruta: a.ruta, tipo: a.tipo })) },
  }).select('id').single();
  if (errEnvio) return json({ error: `No se pudo registrar el envío: ${errEnvio.message}` }, 500);

  let enviados = 0, fallidos = 0, archivosFallidos = 0;
  for (const c of lista as any[]) {
    const t = token[c.channel];
    // Partes: primero el texto (si hay) y luego cada archivo. El contacto cuenta como
    // enviado si le llegó al menos una parte.
    const partes: { tipo: string | null; ruta: string | null; r: { ok: boolean; messageId: string | null; error: string | null } }[] = [];
    if (!t) partes.push({ tipo: null, ruta: null, r: { ok: false, messageId: null, error: 'red sin conexión activa' } });
    else {
      if (mensaje) partes.push({ tipo: null, ruta: null, r: await enviarRespuestaAutomatica(t, c.external_id, mensaje) });
      for (const a of adjuntos) {
        // Si el texto ya falló por la ventana de 24 h, no se intenta el resto.
        if (partes.length && !partes[0].r.ok && /2018278|outside of allowed window/i.test(partes[0].r.error ?? '')) break;
        partes.push({ tipo: a.tipo, ruta: a.ruta, r: await enviarAdjuntoAutomatico(t, c.external_id, TIPO_ADJUNTO[a.tipo], a.url) });
        await pausa(100);
      }
    }
    const ok = partes.some((p) => p.r.ok);
    archivosFallidos += partes.filter((p) => p.tipo && !p.r.ok).length;
    const error = partes.find((p) => !p.r.ok)?.r.error ?? null;
    await svc.from('promo_broadcast_recipients').insert({
      broadcast_id: envio.id, company_id: companyId, identity_id: c.id,
      status: ok ? 'enviado' : 'fallido', error: error?.slice(0, 300) ?? null,
    });
    if (ok) {
      enviados++;
      // Que se vea en la bandeja como mensajes del equipo (texto y archivos).
      const { data: conv } = await svc.from('conversations').select('id')
        .eq('company_id', companyId).eq('meta_thread_id', c.external_id).maybeSingle();
      if (conv) {
        for (const p of partes.filter((x) => x.r.ok)) {
          const { error: e } = await svc.from('messages').insert({
            conversation_id: conv.id, company_id: companyId, direction: 'outbound', sender_type: 'agente', sender_id: userId,
            content: p.tipo ? '' : mensaje, meta_message_id: p.r.messageId,
            ...(p.tipo ? { message_type: p.tipo, media_url: p.ruta } : {}),
          });
          if (e && e.code !== '23505') console.error('[promociones] guardar mensaje', e.message);
        }
        await svc.from('conversations').update({ last_message_at: new Date().toISOString() }).eq('id', conv.id);
      }
    } else fallidos++;
    await pausa(100);   // no saturar a Meta
  }
  await svc.from('promo_broadcasts').update({
    sent: enviados, failed: fallidos, status: 'terminado', finished_at: new Date().toISOString(),
  }).eq('id', envio.id);
  await svc.from('audit_log').insert({
    actor_id: userId, company_id: companyId, action: esPrueba(body) ? 'promocion_prueba' : 'promocion_enviada', target_type: 'promo_broadcast',
    target_id: String(envio.id), details: { total: lista.length, enviados, fallidos, archivos: adjuntos.length, archivos_fallidos: archivosFallidos, filtros: { channel: body.channel ?? null, tag: body.tag ?? null } },
  });
  return json({ ok: true, total: lista.length, enviados, fallidos, archivos_fallidos: archivosFallidos });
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
      const limite = limiteDestinatarios(Number(body.num_adjuntos) || 0);
      return json({ ok: true, total: Math.min(lista.length, limite), excede: lista.length > limite, limite });
    }
    if (body.action === 'subir') return await subir(svc, companyId, body);
    if (body.action === 'enviar') return await enviar(svc, companyId, user.id, body);
    if (body.action === 'perfiles') return await perfiles(svc, companyId);
  } catch (e) {
    console.error('[promociones]', (e as Error).message);
    return json({ error: 'No se pudo completar. Intenta de nuevo.' }, 500);
  }
  return json({ error: 'Acción no válida' }, 400);
});
