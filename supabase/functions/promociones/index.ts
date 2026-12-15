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
//   - 'programar' { send_at, message?, adjuntos?, channel?, tag?, prueba? } →
//                guarda la promoción (v78, promo_schedules) para enviarla a esa
//                hora a quien la pueda recibir EN ESE MOMENTO.
//                Con diaria: true, timezone y ends_at? (v79) se repite cada día a
//                esa hora, solo para quien aún no la recibió.
//   - 'pausar' / 'reanudar' { id } → detiene o sigue, también a medio envío.
//   - 'cancelar' { id } → cancela una programada que no se está enviando.
//   - 'perfiles' → completa usuario/seguidores de contactos que aún no
//                tienen perfil (hasta 60 por llamada).
// Modo prueba ({ prueba: true }, en contar y enviar): solo a contactos con la
// etiqueta "prueba", o solo a las personas elegidas si llega identidades: [id]
// (customer_identities.id, máx. 20); no cuenta para la espera de 10 minutos entre envíos.
// pg_cron + x-cron-secret: { modo: 'programadas' } → envía las programadas cuya
// hora llegó, por tandas (sin tope de 200: sigue en el minuto siguiente).
// Reglas: se excluye a quien pidió no recibir promociones (promo_opt_out),
// máximo 200 destinatarios por envío inmediato y un envío cada 10 minutos.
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
// Programadas: entre 2 minutos y 60 días; si el servidor se atrasa más de 1 hora ya no se envía.
const MIN_ANTICIPO_MS = 2 * 60_000;
const MAX_ANTICIPO_MS = 60 * 86_400_000;
const MAX_ATRASO_MS = 60 * 60_000;
// Diaria: casi 24 h completas, para no saltarse a quien escribió justo después del envío de ayer.
const VENTANA_DIARIA_MS = (23 * 60 + 58) * 60_000;
const MAX_PROGRAMADAS = 20;
const PRESUPUESTO_TANDA_MS = 90_000;   // la función tiene un tiempo límite; el resto va en la tanda siguiente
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
const MAX_ELEGIDOS = 20;
/** Personas elegidas para una prueba; null si no se eligió a nadie (o no es prueba). */
function elegidos(body: any): number[] | null {
  if (!esPrueba(body) || !Array.isArray(body.identidades)) return null;
  const ids = [...new Set<number>(body.identidades.map(Number).filter((n: number) => Number.isSafeInteger(n) && n > 0))].slice(0, MAX_ELEGIDOS);
  return ids.length ? ids : null;
}

async function elegibles(svc: SupabaseClient, companyId: number, body: any) {
  const desde = new Date(Date.now() - VENTANA_MS).toISOString();
  let q = svc.from('customer_identities')
    .select('id, channel, external_id, customer:customers!inner(id, tags, promo_opt_out)')
    .eq('company_id', companyId).gte('last_inbound_at', desde).eq('customer.promo_opt_out', false)
    .order('last_inbound_at', { ascending: false }).limit(MAX_DESTINATARIOS + 1);
  if (['facebook', 'instagram'].includes(body.channel)) q = q.eq('channel', body.channel);
  const ids = elegidos(body);
  if (ids) q = q.in('id', ids);
  else if (esPrueba(body)) q = q.contains('customer.tags', [ETIQUETA_PRUEBA]);
  else if (typeof body.tag === 'string' && body.tag.trim()) q = q.contains('customer.tags', [body.tag.trim()]);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data ?? [];
}

type Adjunto = { ruta: string; tipo: string; url: string };

/** Valida texto y adjuntos (solo rutas de la carpeta de promociones de ESTA empresa) y firma las URL. */
async function contenido(svc: SupabaseClient, companyId: number, body: any): Promise<{ mensaje: string; adjuntos: Adjunto[] } | { error: string; codigo: number }> {
  const mensaje = String(body.message ?? '').trim();
  const prefijo = `${companyId}/promociones/`;
  const crudos = Array.isArray(body.adjuntos) ? body.adjuntos.slice(0, MAX_ADJUNTOS) : [];
  const adjuntos: Adjunto[] = [];
  for (const a of crudos) {
    const ruta = typeof a?.ruta === 'string' ? a.ruta : '';
    if (!TIPO_ADJUNTO[a?.tipo] || !ruta.startsWith(prefijo) || ruta.includes('..')) return { error: 'Uno de los archivos no es válido.', codigo: 400 };
    // Firmada por 2 h: el envío a 200 personas puede tardar varios minutos.
    const { data: firmada } = await svc.storage.from(BUCKET_MEDIA).createSignedUrl(ruta, 7200);
    if (!firmada?.signedUrl) return { error: 'No se encontró uno de los archivos subidos.', codigo: 404 };
    adjuntos.push({ ruta, tipo: a.tipo, url: firmada.signedUrl });
  }
  if (!adjuntos.length && mensaje.length < 2) return { error: 'Escribe el mensaje o adjunta al menos un archivo.', codigo: 400 };
  if (mensaje.length > 1000) return { error: 'El mensaje debe tener máximo 1000 caracteres.', codigo: 400 };
  return { mensaje, adjuntos };
}

async function tokens(svc: SupabaseClient, companyId: number): Promise<Record<string, string>> {
  const { data, error } = await svc.from('company_meta_pages').select('channel, page_access_token')
    .eq('company_id', companyId).eq('active', true);
  if (error) throw new Error(error.message);
  return Object.fromEntries((data ?? []).map((p: any) => [p.channel, p.page_access_token]));
}

const textoEnvio = (mensaje: string, adjuntos: unknown[]) => mensaje || `📎 ${adjuntos.length} archivo(s)`;
const filtrosDe = (body: any, adjuntos: { ruta: string; tipo: string }[]) => ({
  channel: ['facebook', 'instagram'].includes(body.channel) ? body.channel : null,
  identidades: elegidos(body),
  tag: elegidos(body) ? null : esPrueba(body) ? ETIQUETA_PRUEBA : (typeof body.tag === 'string' && body.tag.trim()) || null,
  prueba: esPrueba(body), adjuntos: adjuntos.map((a) => ({ ruta: a.ruta, tipo: a.tipo })),
});

/** Envía la promoción a UNA persona, la registra y la guarda en la bandeja. null = ya la tenía registrada. */
async function enviarAPersona(
  svc: SupabaseClient, x: { companyId: number; userId: string | null; broadcastId: number; token: string | undefined; mensaje: string; adjuntos: Adjunto[] },
  c: { id: number; external_id: string },
): Promise<{ ok: boolean; archivosFallidos: number } | null> {
  // Se registra ANTES de enviar: si el proceso se corta, nadie la recibe dos veces.
  const { data: reg, error: errReg } = await svc.from('promo_broadcast_recipients').insert({
    broadcast_id: x.broadcastId, company_id: x.companyId, identity_id: c.id, status: 'fallido', error: 'envío interrumpido',
  }).select('id').single();
  if (errReg?.code === '23505') return null;
  if (errReg || !reg) throw new Error(errReg?.message ?? 'sin registro de destinatario');

  // Partes: primero el texto (si hay) y luego cada archivo. El contacto cuenta como
  // enviado si le llegó al menos una parte.
  const partes: { tipo: string | null; ruta: string | null; r: { ok: boolean; messageId: string | null; error: string | null } }[] = [];
  if (!x.token) partes.push({ tipo: null, ruta: null, r: { ok: false, messageId: null, error: 'red sin conexión activa' } });
  else {
    if (x.mensaje) partes.push({ tipo: null, ruta: null, r: await enviarRespuestaAutomatica(x.token, c.external_id, x.mensaje) });
    for (const a of x.adjuntos) {
      // Si el texto ya falló por la ventana de 24 h, no se intenta el resto.
      if (partes.length && !partes[0].r.ok && /2018278|outside of allowed window/i.test(partes[0].r.error ?? '')) break;
      partes.push({ tipo: a.tipo, ruta: a.ruta, r: await enviarAdjuntoAutomatico(x.token, c.external_id, TIPO_ADJUNTO[a.tipo], a.url) });
      await pausa(100);
    }
  }
  const ok = partes.some((p) => p.r.ok);
  const error = partes.find((p) => !p.r.ok)?.r.error ?? null;
  await svc.from('promo_broadcast_recipients').update({ status: ok ? 'enviado' : 'fallido', error: error?.slice(0, 300) ?? null }).eq('id', reg.id);
  if (ok) {
    // Que se vea en la bandeja como mensajes del equipo (texto y archivos).
    const { data: conv } = await svc.from('conversations').select('id')
      .eq('company_id', x.companyId).eq('meta_thread_id', c.external_id).maybeSingle();
    if (conv) {
      for (const p of partes.filter((y) => y.r.ok)) {
        const { error: e } = await svc.from('messages').insert({
          conversation_id: conv.id, company_id: x.companyId, direction: 'outbound', sender_type: 'agente', sender_id: x.userId,
          content: p.tipo ? '' : x.mensaje, meta_message_id: p.r.messageId,
          ...(p.tipo ? { message_type: p.tipo, media_url: p.ruta } : {}),
        });
        if (e && e.code !== '23505') console.error('[promociones] guardar mensaje', e.message);
      }
      await svc.from('conversations').update({ last_message_at: new Date().toISOString() }).eq('id', conv.id);
    }
  }
  await pausa(100);   // no saturar a Meta
  return { ok, archivosFallidos: partes.filter((p) => p.tipo && !p.r.ok).length };
}

async function enviar(svc: SupabaseClient, companyId: number, userId: string, body: any) {
  const listo = await contenido(svc, companyId, body);
  if ('error' in listo) return json({ error: listo.error }, listo.codigo);
  const { mensaje, adjuntos } = listo;
  // La espera de 10 minutos solo aplica entre envíos reales (las pruebas no cuentan ni esperan).
  const { data: recientes } = await svc.from('promo_broadcasts').select('created_at, filters')
    .eq('company_id', companyId).order('created_at', { ascending: false }).limit(20);
  const ultimo = (recientes ?? []).find((b: any) => b.filters?.prueba !== true);
  if (!esPrueba(body) && ultimo && Date.now() - Date.parse(ultimo.created_at) < ESPERA_ENVIO_MS) {
    return json({ error: 'Ya se envió una promoción hace menos de 10 minutos. Espera un momento.' }, 429);
  }
  const lista = await elegibles(svc, companyId, body);
  if (!lista.length) {
    return json({ error: elegidos(body)
      ? 'Las personas elegidas no te han escrito en las últimas 24 horas. Pídeles que manden un mensaje a tu página o cuenta y vuelve a intentar.'
      : esPrueba(body)
      ? 'Ningún contacto de prueba te ha escrito en las últimas 24 horas. Pídeles que manden un mensaje a tu página o cuenta y vuelve a intentar.'
      : 'Nadie ha escrito en las últimas 24 horas con esos filtros.' }, 409);
  }
  const limite = limiteDestinatarios(adjuntos.length);
  if (lista.length > limite) {
    return json({ error: `Son más de ${limite} contactos${adjuntos.length ? ` para un envío con ${adjuntos.length} archivo(s)` : ''}. Usa un filtro (red o etiqueta)${adjuntos.length ? ' o manda menos archivos' : ''}.` }, 400);
  }

  const token = await tokens(svc, companyId);
  const { data: envio, error: errEnvio } = await svc.from('promo_broadcasts').insert({
    company_id: companyId, created_by: userId, total: lista.length,
    message: textoEnvio(mensaje, adjuntos), filters: filtrosDe(body, adjuntos),
  }).select('id').single();
  if (errEnvio) return json({ error: `No se pudo registrar el envío: ${errEnvio.message}` }, 500);

  let enviados = 0, fallidos = 0, archivosFallidos = 0;
  for (const c of lista as any[]) {
    const r = await enviarAPersona(svc, { companyId, userId, broadcastId: envio.id, token: token[c.channel], mensaje, adjuntos }, c);
    if (!r) continue;
    if (r.ok) enviados++; else fallidos++;
    archivosFallidos += r.archivosFallidos;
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

// ── Programadas (v78) ────────────────────────────────────────────
async function programar(svc: SupabaseClient, companyId: number, userId: string, body: any) {
  const cuando = Date.parse(String(body.send_at ?? ''));
  if (!Number.isFinite(cuando)) return json({ error: 'Elige la fecha y la hora del envío.' }, 400);
  if (cuando < Date.now() + MIN_ANTICIPO_MS) return json({ error: 'La hora debe ser al menos 2 minutos después de ahora.' }, 400);
  if (cuando > Date.now() + MAX_ANTICIPO_MS) return json({ error: 'Solo se puede programar hasta 60 días adelante.' }, 400);
  const diaria = body.diaria === true;
  const zona = typeof body.timezone === 'string' ? body.timezone : 'America/Mexico_City';
  try { new Intl.DateTimeFormat('es-MX', { timeZone: zona }); } catch { return json({ error: 'Zona horaria no válida.' }, 400); }
  const fin = diaria && body.ends_at ? Date.parse(String(body.ends_at)) : null;
  if (fin !== null && !(fin >= cuando)) return json({ error: 'La fecha final debe ser posterior al primer envío.' }, 400);
  const listo = await contenido(svc, companyId, body);
  if ('error' in listo) return json({ error: listo.error }, listo.codigo);
  const { data: otras, error: errOtras } = await svc.from('promo_schedules').select('send_at, filters')
    .eq('company_id', companyId).eq('status', 'programada');
  if (errOtras) return json({ error: 'No se pudo programar. Intenta de nuevo.' }, 500);
  if ((otras ?? []).length >= MAX_PROGRAMADAS) return json({ error: `Ya tienes ${MAX_PROGRAMADAS} promociones programadas. Cancela alguna.` }, 409);
  if (!esPrueba(body) && (otras ?? []).some((o: any) => !o.filters?.prueba && Math.abs(Date.parse(o.send_at) - cuando) < ESPERA_ENVIO_MS)) {
    return json({ error: 'Ya hay otra promoción programada a menos de 10 minutos de esa hora.' }, 409);
  }
  const { data, error } = await svc.from('promo_schedules').insert({
    company_id: companyId, created_by: userId, message: listo.mensaje,
    filters: filtrosDe(body, listo.adjuntos), send_at: new Date(cuando).toISOString(),
    repeat_daily: diaria, timezone: zona, ends_at: fin === null ? null : new Date(fin).toISOString(),
  }).select('id, send_at').single();
  if (error) return json({ error: 'No se pudo programar. Intenta de nuevo.' }, 500);
  await svc.from('audit_log').insert({
    actor_id: userId, company_id: companyId, action: 'promocion_programada', target_type: 'promo_schedule',
    target_id: String(data.id), details: { send_at: data.send_at, diaria, archivos: listo.adjuntos.length, prueba: esPrueba(body) },
  });
  return json({ ok: true, ...data });
}

const auditarProgramada = (svc: SupabaseClient, companyId: number, userId: string, id: number, action: string) =>
  svc.from('audit_log').insert({ actor_id: userId, company_id: companyId, action, target_type: 'promo_schedule', target_id: String(id), details: {} });

async function pausar(svc: SupabaseClient, companyId: number, userId: string, body: any) {
  const { data, error } = await svc.from('promo_schedules').update({ paused_at: new Date().toISOString() })
    .eq('id', Number(body.id) || 0).eq('company_id', companyId).in('status', ['programada', 'enviando']).is('paused_at', null).select('id');
  if (error) return json({ error: 'No se pudo pausar. Intenta de nuevo.' }, 500);
  if (!data?.length) return json({ error: 'Esa promoción ya terminó o ya estaba en pausa.' }, 409);
  await auditarProgramada(svc, companyId, userId, data[0].id, 'promocion_programada_pausada');
  return json({ ok: true });
}

async function reanudar(svc: SupabaseClient, companyId: number, userId: string, body: any) {
  const { data: p, error } = await svc.from('promo_schedules').select('id, status, send_at, repeat_daily')
    .eq('id', Number(body.id) || 0).eq('company_id', companyId).in('status', ['programada', 'enviando']).not('paused_at', 'is', null).maybeSingle();
  if (error) return json({ error: 'No se pudo reanudar. Intenta de nuevo.' }, 500);
  if (!p) return json({ error: 'Esa promoción ya no está en pausa.' }, 409);
  const cambios: Record<string, unknown> = { paused_at: null };
  if (p.status === 'programada' && Date.parse(p.send_at) <= Date.now()) {
    if (!p.repeat_daily) return json({ error: 'La hora de envío pasó mientras estaba en pausa. Cancélala y prográmala de nuevo.' }, 409);
    // Nunca se envía de golpe al reanudar: espera a su hora del día siguiente.
    const { data: estado, error: e } = await svc.rpc('promo_programada_siguiente', { p_id: p.id, p_enviados: 0, p_corrio: false });
    if (e) return json({ error: 'No se pudo reanudar. Intenta de nuevo.' }, 500);
    if (estado === 'terminada') return json({ error: 'Su fecha final ya pasó, así que quedó terminada.' }, 409);
  } else if (p.status === 'enviando' && !p.repeat_daily) cambios.send_at = new Date().toISOString();   // sigue con quienes faltaban
  const { data, error: e2 } = await svc.from('promo_schedules').update(cambios).eq('id', p.id).not('paused_at', 'is', null).select('send_at, status');
  if (e2 || !data?.length) return json({ error: 'No se pudo reanudar. Intenta de nuevo.' }, 500);
  await auditarProgramada(svc, companyId, userId, p.id, 'promocion_programada_reanudada');
  return json({ ok: true, ...data[0] });
}

async function cancelar(svc: SupabaseClient, companyId: number, userId: string, body: any) {
  const { data, error } = await svc.from('promo_schedules').update({ status: 'cancelada', finished_at: new Date().toISOString() })
    .eq('id', Number(body.id) || 0).eq('company_id', companyId).or('status.eq.programada,and(status.eq.enviando,paused_at.not.is.null)').select('id, broadcast_id');
  if (error) return json({ error: 'No se pudo cancelar. Intenta de nuevo.' }, 500);
  if (!data?.length) return json({ error: 'Esa promoción se está enviando. Páusala primero y luego cancélala.' }, 409);
  if (data[0].broadcast_id) {
    await svc.from('promo_broadcasts').update({ status: 'terminado', finished_at: new Date().toISOString() }).eq('id', data[0].broadcast_id).eq('status', 'enviando');
  }
  await auditarProgramada(svc, companyId, userId, data[0].id, 'promocion_programada_cancelada');
  return json({ ok: true });
}

/** Envía una tanda de la programada p hasta `limite` (ms). Si falta gente, la retoma el cron del minuto siguiente. */
async function enviarTanda(svc: SupabaseClient, p: any, limite: number) {
  const guardar = async (id: number, cambios: Record<string, unknown>) => {
    const { error } = await svc.from('promo_schedules').update(cambios).eq('id', id).eq('status', 'enviando');   // no pisa una cancelada
    if (error) throw new Error(error.message);
  };
  const cerrar = (status: string, detail: string | null = null) =>
    guardar(p.id, { status, detail, locked_until: null, finished_at: new Date().toISOString() });

  // Cierra el día: la diaria queda lista para mañana; la de una vez, terminada.
  const terminarDia = async (enviados: number, detail: string | null = null) => {
    if (!p.repeat_daily) return cerrar('terminada', detail);
    const { error } = await svc.rpc('promo_programada_siguiente', { p_id: p.id, p_enviados: enviados });
    if (error) throw new Error(error.message);
  };
  const enPausa = async () => {
    const { data } = await svc.from('promo_schedules').select('status, paused_at').eq('id', p.id).maybeSingle();
    return !data || data.status !== 'enviando' || !!data.paused_at;
  };
  const contar = async (status: string) => {
    const { count, error } = await svc.from('promo_broadcast_recipients').select('id', { count: 'exact', head: true })
      .eq('broadcast_id', p.broadcast_id).eq('status', status);
    if (error) throw new Error(error.message);
    return count ?? 0;
  };

  if (!p.broadcast_id && Date.now() - Date.parse(p.send_at) > MAX_ATRASO_MS) {
    if (p.repeat_daily) return terminarDia(0);
    return cerrar('error', 'No se envió: el servidor se atrasó más de una hora.');
  }
  if (p.broadcast_id && Date.now() - Date.parse(p.send_at) > 3 * MAX_ATRASO_MS) {
    await svc.from('promo_broadcasts').update({ status: 'error', finished_at: new Date().toISOString() }).eq('id', p.broadcast_id);
    if (p.repeat_daily) return terminarDia(await contar('enviado'));
    return cerrar('error', 'El envío se interrumpió: no llegó a todos.');
  }
  const f = p.filters ?? {};
  const listo = await contenido(svc, p.company_id, { message: p.message, adjuntos: f.adjuntos });
  if ('error' in listo) return cerrar('error', listo.error);
  const pendientes = async () => {
    const { data, error } = await svc.rpc('promo_pendientes', {
      p_company_id: p.company_id, p_broadcast_id: p.broadcast_id, p_desde: new Date(Date.now() - (p.repeat_daily ? VENTANA_DIARIA_MS : VENTANA_MS)).toISOString(),
      p_channel: f.channel ?? null, p_tag: f.tag ?? null, p_limite: MAX_DESTINATARIOS, p_ids: f.identidades ?? null, p_schedule_id: p.repeat_daily ? p.id : null,
    });
    if (error) throw new Error(error.message);
    return (data ?? []) as any[];
  };

  let lista = await pendientes();
  if (!p.broadcast_id) {
    if (!lista.length) return terminarDia(0, 'Nadie había escrito en las 24 horas anteriores.');
    const { data: envio, error } = await svc.from('promo_broadcasts').insert({
      company_id: p.company_id, created_by: p.created_by, total: Number(lista[0].total),
      message: textoEnvio(listo.mensaje, listo.adjuntos), filters: { ...f, programada: p.id, diaria: p.repeat_daily === true }, schedule_id: p.id,
    }).select('id').single();
    if (error) throw new Error(error.message);
    await guardar(p.id, { broadcast_id: envio.id });
    p.broadcast_id = envio.id;
  }

  const token = await tokens(svc, p.company_id);
  let aTiempo = true, n = 0;
  while (lista.length && aTiempo) {
    for (const c of lista) {
      // La pausa se nota en pocos segundos, también a medio envío.
      if (Date.now() > limite || (n++ % 5 === 0 && await enPausa())) { aTiempo = false; break; }
      await enviarAPersona(svc, {
        companyId: p.company_id, userId: p.created_by, broadcastId: p.broadcast_id, token: token[c.channel], mensaje: listo.mensaje, adjuntos: listo.adjuntos,
      }, c);
    }
    if (aTiempo) lista = await pendientes();
  }

  const [enviados, fallidos] = await Promise.all([contar('enviado'), contar('fallido')]);
  const faltan = aTiempo ? 0 : (await pendientes())[0]?.total ?? 0;
  const total = enviados + fallidos + Number(faltan);
  await svc.from('promo_broadcasts').update({
    sent: enviados, failed: fallidos, total, ...(faltan ? {} : { status: 'terminado', finished_at: new Date().toISOString() }),
  }).eq('id', p.broadcast_id);
  if (faltan) return guardar(p.id, { locked_until: null });
  await terminarDia(enviados);
  await svc.from('audit_log').insert({
    actor_id: p.created_by, company_id: p.company_id, action: f.prueba ? 'promocion_prueba' : 'promocion_enviada', target_type: 'promo_broadcast',
    target_id: String(p.broadcast_id), details: { programada: p.id, total, enviados, fallidos, archivos: listo.adjuntos.length, filtros: { channel: f.channel ?? null, tag: f.tag ?? null } },
  });
}

async function programadas(svc: SupabaseClient) {
  const limite = Date.now() + PRESUPUESTO_TANDA_MS;
  while (Date.now() < limite) {
    const { data, error } = await svc.rpc('promo_programada_reclamar');
    if (error) { console.error('[promociones] reclamar', error.message); return; }
    const p = (data as any[])?.[0];
    if (!p) return;
    try { await enviarTanda(svc, p, limite); }
    // Queda en 'enviando': al vencer locked_until (5 min) el cron la reintenta, sin repetir a nadie.
    catch (e) { console.error('[promociones] programada', p.id, (e as Error).message); }
  }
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
  const secreto = req.headers.get('x-cron-secret');
  if (secreto) {
    const svc = createClient(SUPABASE_URL, SERVICE_ROLE);
    const { data: ok } = await svc.rpc('cron_secret_ok', { p_secret: secreto });
    if (ok !== true) return json({ error: 'No autorizado' }, 401);
    const { modo } = await req.json().catch(() => ({}));
    if (modo !== 'programadas') return json({ error: 'Modo no válido' }, 400);
    await programadas(svc);
    return json({ ok: true });
  }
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
    if (body.action === 'programar') return await programar(svc, companyId, user.id, body);
    if (body.action === 'pausar') return await pausar(svc, companyId, user.id, body);
    if (body.action === 'reanudar') return await reanudar(svc, companyId, user.id, body);
    if (body.action === 'cancelar') return await cancelar(svc, companyId, user.id, body);
    if (body.action === 'perfiles') return await perfiles(svc, companyId);
  } catch (e) {
    console.error('[promociones]', (e as Error).message);
    return json({ error: 'No se pudo completar. Intenta de nuevo.' }, 500);
  }
  return json({ error: 'Acción no válida' }, 400);
});
