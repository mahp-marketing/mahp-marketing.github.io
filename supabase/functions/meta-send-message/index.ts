// Envía una respuesta saliente a Meta (Messenger/Instagram) desde el
// Social AI Hub. Existe como función separada — y no como fetch()
// directo desde js/shared/socialHub.js — porque el Page Access Token
// es un secreto: nunca puede vivir en código que corre en el
// navegador (CLAUDE.md §5, ADR-007). El cliente llama a esta función
// vía supabase.functions.invoke(), que adjunta el JWT de la sesión;
// aquí se valida esa sesión y se respeta RLS antes de tocar nada.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { archivosDeEntradas } from '../_shared/ai/knowledge.ts';
import { enviarAdjunto } from '../_shared/meta.ts';

const SUPABASE_URL  = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY       = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_ROLE   = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

// Archivos que adjunta el agente (2026-12-03): el navegador pide aquí un
// permiso de subida temporal a la carpeta privada de ESA conversación
// (<empresa>/enviados/<conversación>/ en el bucket social-media, v27) y
// después manda las rutas para enviarlas a Meta. 25 MB = límite del
// bucket y de Messenger.
const BUCKET_MEDIA = 'social-media';
const MAX_ADJUNTOS = 5;
const TIPO_ADJUNTO: Record<string, string> = { image: 'imagen', video: 'video', audio: 'audio', file: 'archivo' };
const esFueraDeVentana = (error: string | null | undefined) => /2018278|outside of allowed window/i.test(error ?? '');

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method Not Allowed' }, 405);

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'No autorizado' }, 401);

  // Cliente con la sesión del usuario que llama: toda lectura de aquí
  // en adelante respeta RLS tal como la vería ese usuario en el
  // navegador — nunca se confía solo en el conversation_id del body.
  const supabaseUser = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
  });

  const { data: { user }, error: userError } = await supabaseUser.auth.getUser();
  if (userError || !user) return json({ error: 'Sesión inválida' }, 401);

  const { conversation_id, content: contenidoCrudo, ai_response_id, accion, archivo, adjuntos: adjuntosCrudos } = await req.json();
  const adjuntos: { ruta: string; tipo: string }[] = Array.isArray(adjuntosCrudos) ? adjuntosCrudos.slice(0, MAX_ADJUNTOS) : [];
  if (!conversation_id) return json({ error: 'Falta conversation_id' }, 400);
  const content = typeof contenidoCrudo === 'string' ? contenidoCrudo.trim() : '';
  if (accion !== 'subir' && !content && !adjuntos.length) return json({ error: 'El mensaje está vacío' }, 400);
  // Límite de texto de la Send API de Messenger/Instagram.
  if (content.length > 2000) return json({ error: 'El mensaje supera 2000 caracteres' }, 400);

  const { data: conv, error: convError } = await supabaseUser
    .from('conversations')
    .select('id, company_id, channel, customer_id')
    .eq('id', conversation_id)
    .single();

  if (convError || !conv) {
    // RLS ya filtró esto si el usuario no pertenece a la empresa —
    // no distinguimos "no existe" de "no autorizado" en la respuesta.
    return json({ error: 'Conversación no encontrada' }, 404);
  }

  const { data: identidad } = await supabaseUser
    .from('customer_identities')
    .select('external_id')
    .eq('customer_id', conv.customer_id)
    .eq('channel', conv.channel)
    .maybeSingle();

  // Permiso de subida para un archivo del agente (la conversación ya se
  // validó con RLS arriba). El archivo NO se envía todavía.
  if (accion === 'subir') {
    const nombre = String(archivo?.nombre ?? 'archivo').normalize('NFD').replace(/[^\w.-]+/g, '_').slice(-80) || 'archivo';
    const ruta = `${conv.company_id}/enviados/${conv.id}/${crypto.randomUUID()}-${nombre}`;
    const { data: subida, error: errSubida } = await createClient(SUPABASE_URL, SERVICE_ROLE)
      .storage.from(BUCKET_MEDIA).createSignedUploadUrl(ruta);
    if (errSubida || !subida) return json({ error: 'No se pudo preparar la subida del archivo' }, 500);
    return json({ ruta, token: subida.token });
  }

  if (!identidad) return json({ error: 'No se encontró la identidad del cliente en este canal' }, 404);

  // Si el agente está usando una sugerencia de IA, debe pertenecer a
  // esta conversación (RLS ya garantiza que es de su empresa) y seguir
  // pendiente. Se valida ANTES de enviar.
  let sugerencia: { id: number; draft: string; entradasUsadas: number[] } | null = null;
  if (ai_response_id != null) {
    const { data } = await supabaseUser
      .from('ai_responses')
      .select('id, draft, status, conversation_id, retrieved')
      .eq('id', ai_response_id)
      .maybeSingle();
    if (!data || data.conversation_id !== conv.id) {
      return json({ error: 'La sugerencia no pertenece a esta conversación' }, 400);
    }
    if (data.status !== 'propuesta' && data.status !== 'legacy') {
      return json({ error: 'Esa sugerencia ya fue usada o descartada' }, 409);
    }
    // Entradas de conocimiento que la sugerencia usó: sus archivos se
    // envían junto con el texto (v32).
    const usadas = Array.isArray(data.retrieved)
      ? data.retrieved.filter((f: any) => f?.usada && Number.isInteger(f?.id)).map((f: any) => f.id as number)
      : [];
    sugerencia = { id: data.id, draft: data.draft, entradasUsadas: usadas };
  }

  // Service role solo para dos cosas: leer el token de la página
  // (company_meta_pages no tiene política RLS para `authenticated`, v21)
  // y escribir messages/ai_responses (el navegador no puede, v26). Todo
  // lo anterior ya se validó con la sesión y el RLS del usuario.
  const supabaseService = createClient(SUPABASE_URL, SERVICE_ROLE);
  const { data: pagina } = await supabaseService
    .from('company_meta_pages')
    .select('page_access_token')
    .eq('company_id', conv.company_id)
    .eq('channel', conv.channel)
    .eq('active', true)
    .maybeSingle();

  if (!pagina) return json({ error: 'Esta empresa no tiene una página de Meta conectada' }, 409);

  const enviar = (extra: Record<string, unknown>) =>
    fetch(`https://graph.facebook.com/v26.0/me/messages?access_token=${pagina.page_access_token}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recipient: { id: identidad.external_id },
        message: { text: content },
        ...extra,
      }),
    });

  // Dentro de las 24 h desde el último mensaje del cliente basta
  // RESPONSE. HUMAN_AGENT (MIP-001 §0, ADR-009) extiende la ventana a
  // 7 días, pero exige la función "Human Agent" aprobada en la app, así
  // que solo se intenta cuando Meta indica que la ventana ya cerró.
  let tipoMensaje: Record<string, unknown> = { messaging_type: 'RESPONSE' };
  const avisos: string[] = [];
  if (content) {
    let metaRes = await enviar(tipoMensaje);
    let metaData = await metaRes.json();
    const fueraDeVentana = metaData.error?.error_subcode === 2018278
      || /outside of allowed window/i.test(metaData.error?.message ?? '');
    if (fueraDeVentana) {
      tipoMensaje = { messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' };
      metaRes = await enviar(tipoMensaje);
      metaData = await metaRes.json();
    }

    if (!metaRes.ok || metaData.error) {
      console.error('[meta-send-message]', conv.channel, metaData.error?.code, metaData.error?.error_subcode, metaData.error?.message);
      const motivo = fueraDeVentana
        ? 'Pasaron más de 24 horas desde el último mensaje del cliente; Meta no permite responder hasta que vuelva a escribir.'
        : (metaData.error?.message ?? `Meta respondió ${metaRes.status}`);
      return json({ error: `Meta rechazó el envío: ${motivo}` }, 502);
    }

    // H2 (v26): el navegador ya no puede insertar en messages. Se guarda
    // con service role, solo después de que Meta aceptó el envío, y con
    // el autor tomado de la sesión validada arriba (nunca del body).
    let { data: guardado, error: insertError } = await supabaseService.from('messages').insert({
      conversation_id: conv.id,
      company_id: conv.company_id,
      direction: 'outbound',
      sender_type: 'agente',
      sender_id: user.id,
      content,
      meta_message_id: metaData.message_id ?? null,
    }).select('id').single();

    // 23505: el eco de Meta (is_echo) llegó al webhook antes que esta
    // inserción y ya guardó el mensaje con el mismo mid. No es un fallo:
    // se completa el autor real sobre esa fila.
    if (insertError?.code === '23505' && metaData.message_id) {
      const { data: existente } = await supabaseService.from('messages')
        .update({ sender_id: user.id, sender_type: 'agente' })
        .eq('meta_message_id', metaData.message_id)
        .select('id').maybeSingle();
      if (existente) { guardado = existente; insertError = null; }
    }

    if (insertError) {
      // El mensaje YA llegó al cliente: no se reporta como fallo de envío.
      console.error('[meta-send-message] Enviado a Meta pero no se guardó en messages', insertError, { convId: conv.id });
      avisos.push('El mensaje se envió, pero no se pudo guardar en el historial.');
    }

    // H1 (v26): si el agente usó una sugerencia de IA, queda registrada
    // como aprobada (sin cambios) o editada, ligada al mensaje enviado.
    if (sugerencia && guardado) {
      const { error: errSugerencia } = await supabaseService.from('ai_responses').update({
        status: content === sugerencia.draft.trim() ? 'aprobada' : 'editada',
        final_text: content,
        reviewed_by: user.id,
        reviewed_at: new Date().toISOString(),
        sent_message_id: guardado.id,
      }).eq('id', sugerencia.id);
      if (errSugerencia) console.error('[meta-send-message] No se pudo actualizar la sugerencia', errSugerencia);

      // Archivos guardados con la información que usó la sugerencia: se
      // mandan enseguida del texto, con el mismo tipo de mensaje.
      const archivos = await archivosDeEntradas(supabaseService, conv.company_id, sugerencia.entradasUsadas);
      let fallidos = 0;
      for (const adj of archivos) {
        const { data: firmada } = await supabaseService.storage.from('knowledge').createSignedUrl(adj.storage_path!, 600);
        const envioAdj = firmada?.signedUrl
          ? await enviarAdjunto(pagina.page_access_token, identidad.external_id, adj.kind, firmada.signedUrl, tipoMensaje)
          : { ok: false, messageId: null, error: 'sin URL firmada' };
        if (!envioAdj.ok) {
          fallidos++;
          console.error('[meta-send-message] Meta rechazó el adjunto', adj.file_name, envioAdj.error);
          continue;
        }
        const { error: errAdj } = await supabaseService.from('messages').insert({
          conversation_id: conv.id, company_id: conv.company_id, direction: 'outbound', sender_type: 'agente',
          sender_id: user.id, content: `📎 ${adj.label || adj.file_name}`, meta_message_id: envioAdj.messageId,
        });
        if (errAdj && errAdj.code !== '23505') console.error('[meta-send-message] No se guardó el adjunto en messages', errAdj);
      }
      if (fallidos) avisos.push(`El mensaje se envió, pero ${fallidos} archivo(s) no se pudieron enviar.`);
    }

  }

  // Archivos del agente: solo rutas de la carpeta de ESTA conversación.
  const prefijo = `${conv.company_id}/enviados/${conv.id}/`;
  let enviadosAdj = 0;
  let fallidosAdj = 0;
  for (const a of adjuntos) {
    const ruta = typeof a?.ruta === 'string' ? a.ruta : '';
    const tipo = TIPO_ADJUNTO[a?.tipo];
    if (!tipo || !ruta.startsWith(prefijo) || ruta.includes('..')) { fallidosAdj++; continue; }
    const { data: firmada } = await supabaseService.storage.from(BUCKET_MEDIA).createSignedUrl(ruta, 600);
    if (!firmada?.signedUrl) { fallidosAdj++; continue; }
    let envioAdj = await enviarAdjunto(pagina.page_access_token, identidad.external_id, tipo, firmada.signedUrl, tipoMensaje);
    // Sin texto, el primer archivo es el que descubre si la ventana de 24 h cerró.
    if (!envioAdj.ok && !content && enviadosAdj === 0 && esFueraDeVentana(envioAdj.error)) {
      tipoMensaje = { messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' };
      envioAdj = await enviarAdjunto(pagina.page_access_token, identidad.external_id, tipo, firmada.signedUrl, tipoMensaje);
    }
    if (!envioAdj.ok) {
      fallidosAdj++;
      console.error('[meta-send-message] Meta rechazó el archivo del agente', ruta, envioAdj.error);
      continue;
    }
    enviadosAdj++;
    const { error: errAdj } = await supabaseService.from('messages').insert({
      conversation_id: conv.id, company_id: conv.company_id, direction: 'outbound', sender_type: 'agente',
      sender_id: user.id, content: '', message_type: a.tipo, media_url: ruta, meta_message_id: envioAdj.messageId,
    });
    // 23505: el eco de Meta ya lo guardó; se completa el autor real.
    if (errAdj?.code === '23505' && envioAdj.messageId) {
      await supabaseService.from('messages').update({ sender_id: user.id, sender_type: 'agente' })
        .eq('meta_message_id', envioAdj.messageId);
    } else if (errAdj) console.error('[meta-send-message] No se guardó el archivo en messages', errAdj);
  }
  if (adjuntos.length && !content && !enviadosAdj) {
    return json({ error: 'Meta rechazó los archivos. Revisa el tipo y el tamaño (imágenes hasta 8 MB en Instagram).' }, 502);
  }
  if (fallidosAdj) avisos.push(`${fallidosAdj} archivo(s) no se pudieron enviar.`);

  return json(avisos.length ? { ok: true, aviso: avisos.join(' ') } : { ok: true });
});
