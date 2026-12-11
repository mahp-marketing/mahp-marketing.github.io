// 🖼️ Genera una imagen real con FLUX.1 Kontext [pro] vía la cola de fal.ai (v69).
// Con la sesión del usuario: { tamano: 'feed'|'vertical'|'story', prompt, referencias?: asset_id[] (≤4),
//   base_asset_id?: asset a ajustar (se respeta fiel), proposal_id?, opportunity_id? }
// Responde de inmediato con la generación en cola; el resultado llega por media-webhook y Realtime.
// La llave FAL_KEY vive solo en los secrets de Supabase. Se despliega con --no-verify-jwt; la sesión se valida aquí.
// deno-lint-ignore-file no-explicit-any
import { esTamano, MAX_REFERENCIAS, PedidoInvalido, pedidoImagen, type Referencia } from '../_shared/media/fal.ts';
import { assetsFirmados, configurado, corsHeaders, encolar, ErrorNegocio, json, log, servicio, sesion } from '../_shared/media/servicio.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method Not Allowed' }, 405);
  const body = await req.json().catch(() => ({}));
  try {
    const s = await sesion(req, body);
    if (!configurado()) throw new ErrorNegocio('La generación de imágenes aún no está configurada.', 503);
    if (!esTamano(body.tamano)) throw new ErrorNegocio('Elige un tamaño: 1080×1080, 1080×1350 o 1080×1920.');
    const ids = (Array.isArray(body.referencias) ? body.referencias : []).map(Number).filter((n: number) => Number.isInteger(n) && n > 0);
    const base = Number(body.base_asset_id) > 0 ? Number(body.base_asset_id) : null;
    const todos = [...new Set(base ? [base, ...ids.filter((i: number) => i !== base)] : ids)] as number[];
    if (todos.length > MAX_REFERENCIAS) throw new ErrorNegocio(`Máximo ${MAX_REFERENCIAS} imágenes de inspiración.`);
    const svc = servicio();
    const firmados = await assetsFirmados(svc, s.companyId, todos);
    // La imagen que se ajusta se trata como propia: se conserva fiel.
    const refs: Referencia[] = firmados.map((a) => ({ url: a.url, marca: a.marca || a.id === base }));
    // Evento de la oportunidad (por la propuesta o directo): ancla deporte y contexto de la imagen.
    let oppId = Number(body.opportunity_id) > 0 ? Number(body.opportunity_id) : null;
    if (!oppId && Number(body.proposal_id) > 0) {
      const { data: p } = await svc.from('opportunity_proposals').select('opportunity_id').eq('id', Number(body.proposal_id)).eq('company_id', s.companyId).maybeSingle();
      oppId = p?.opportunity_id ?? null;
    }
    const { data: opp } = oppId
      ? await svc.from('opportunities').select('title, category').eq('id', oppId).eq('company_id', s.companyId).maybeSingle()
      : { data: null };
    const evento = opp ? [opp.title, opp.category].filter(Boolean).join(' · ') : null;
    const pedido = pedidoImagen({ prompt: body.prompt, tamano: body.tamano, refs, evento });
    const gen = await encolar(svc, s, 'imagen', pedido, {
      prompt: String(body.prompt).trim(), tamano: body.tamano, referencias: todos,
      proposal_id: Number(body.proposal_id) > 0 ? Number(body.proposal_id) : null,
      opportunity_id: Number(body.opportunity_id) > 0 ? Number(body.opportunity_id) : null,
    });
    return json({ ok: true, generacion: gen });
  } catch (e) {
    if (e instanceof ErrorNegocio) return json({ error: e.message }, e.status);
    if (e instanceof PedidoInvalido) return json({ error: e.message }, 400);
    log('error', { fn: 'generate-image', error: String((e as any)?.message ?? e).slice(0, 300) }, 'error');
    return json({ error: 'No se pudo enviar la imagen a generar. Intenta de nuevo.' }, 500);
  }
});
