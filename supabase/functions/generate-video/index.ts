// 🎬 Genera un video real con Kling 2.6 Pro (imagen a video, sin audio) vía la cola de fal.ai (v69, RFC-005).
// Con la sesión del usuario: { fuente_id: asset de imagen, prompt (movimiento), duracion: 5|10, proposal_id?, opportunity_id? }
// Kling toma la proporción de la imagen de partida: para un Reel 9:16 se parte de la imagen story.
// Costo: US$0.07 por segundo (5 s = 0.35). Cuota mensual de videos (v69). Se despliega con --no-verify-jwt.
// deno-lint-ignore-file no-explicit-any
import { esDuracion, PedidoInvalido, pedidoVideo } from '../_shared/media/fal.ts';
import { assetsFirmados, configurado, corsHeaders, encolar, ErrorNegocio, json, log, servicio, sesion } from '../_shared/media/servicio.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method Not Allowed' }, 405);
  const body = await req.json().catch(() => ({}));
  try {
    const s = await sesion(req, body);
    if (!configurado()) throw new ErrorNegocio('La generación de videos aún no está configurada.', 503);
    const duracion = Number(body.duracion ?? 5);
    if (!esDuracion(duracion)) throw new ErrorNegocio('La duración debe ser 5 o 10 segundos.');
    const fuente = Number(body.fuente_id);
    if (!(fuente > 0)) throw new ErrorNegocio('Elige la imagen de partida del video.');
    const svc = servicio();
    const [img] = await assetsFirmados(svc, s.companyId, [fuente]);
    const pedido = pedidoVideo({ prompt: body.prompt, imagenUrl: img.url, duracion });
    const gen = await encolar(svc, s, 'video', pedido, {
      prompt: String(body.prompt).trim(), duracion, fuente_id: fuente, referencias: [fuente],
      proposal_id: Number(body.proposal_id) > 0 ? Number(body.proposal_id) : null,
      opportunity_id: Number(body.opportunity_id) > 0 ? Number(body.opportunity_id) : null,
    });
    return json({ ok: true, generacion: gen });
  } catch (e) {
    if (e instanceof ErrorNegocio) return json({ error: e.message }, e.status);
    if (e instanceof PedidoInvalido) return json({ error: e.message }, 400);
    log('error', { fn: 'generate-video', error: String((e as any)?.message ?? e).slice(0, 300) }, 'error');
    return json({ error: 'No se pudo enviar el video a generar. Intenta de nuevo.' }, 500);
  }
});
