// 📬 Recibe los resultados de fal.ai (imágenes y videos) y los guarda en la biblioteca (v69, RFC-005).
//
// Formas de llamarla:
//   * fal.ai (webhook de la cola): POST ?g=<generación>&t=<token>
//       - token propio: HMAC(MEDIA_WEBHOOK_SECRET, generación)        → 401 si no coincide
//       - firma de fal: Ed25519 sobre request-id, user-id, timestamp y SHA-256 del cuerpo (JWKS, ±5 min) → 401
//       - idempotente por generación (claim atómico en_cola → procesando)
//     Responde 200 de inmediato y procesa en segundo plano (fal corta la primera entrega a los 15 s).
//   * pg_cron + x-cron-secret: { modo: 'barrido' } → recupera trabajos sin webhook o atorados y vence
//     los que llevan más de 2 h (devuelve la cuota).
// Se despliega con --no-verify-jwt (ni fal ni pg_cron tienen JWT); la seguridad es la firma y el token.
// deno-lint-ignore-file no-explicit-any
import { iguales, tokenWebhook, verificarFirma } from '../_shared/media/fal.ts';
import { completar, configurado, consultarFal, fallar, json, llavesFal, log, servicio } from '../_shared/media/servicio.ts';

const WEBHOOK_SECRET = Deno.env.get('MEDIA_WEBHOOK_SECRET') ?? '';
const ESPERA_BARRIDO_MS = 3 * 60_000;       // sin noticias en 3 min → se consulta a fal
const VENCE_MS = 2 * 60 * 60_000;           // en cola más de 2 h → error y se devuelve la cuota
const ATORADO_MS = 10 * 60_000;             // "procesando" más de 10 min → se reintenta

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;
const enSegundoPlano = (p: Promise<unknown>) => {
  const seguro = p.catch((e) => log('segundo_plano_error', { error: String(e?.message ?? e).slice(0, 300) }, 'error'));
  if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(seguro); else return seguro;
};

async function webhook(req: Request, url: URL): Promise<Response> {
  const genId = Number(url.searchParams.get('g'));
  const token = url.searchParams.get('t') ?? '';
  if (!(genId > 0) || !WEBHOOK_SECRET || !iguales(token, await tokenWebhook(WEBHOOK_SECRET, genId))) return json({ error: 'No autorizado' }, 401);

  const crudo = new Uint8Array(await req.arrayBuffer());
  const h = {
    requestId: req.headers.get('x-fal-webhook-request-id'), userId: req.headers.get('x-fal-webhook-user-id'),
    timestamp: req.headers.get('x-fal-webhook-timestamp'), firma: req.headers.get('x-fal-webhook-signature'),
  };
  let v = await verificarFirma(h, crudo, await llavesFal());
  if (!v.ok && v.motivo === 'firma no válida') v = await verificarFirma(h, crudo, await llavesFal(true));  // rotación de llaves
  if (!v.ok) { log('firma_rechazada', { genId, motivo: v.motivo }, 'error'); return json({ error: 'Firma no válida' }, 401); }

  let cuerpo: any;
  try { cuerpo = JSON.parse(new TextDecoder().decode(crudo)); } catch { return json({ error: 'Cuerpo no válido' }, 400); }
  const svc = servicio();
  const { data: gen } = await svc.from('media_generations').select('*').eq('id', genId).maybeSingle();
  if (!gen) return json({ ok: true, ignorado: 'no existe' });
  if (gen.fal_request_id && ![cuerpo.request_id, cuerpo.gateway_request_id].includes(gen.fal_request_id)) {
    log('request_distinto', { genId, esperado: gen.fal_request_id, recibido: cuerpo.request_id }, 'error');
    return json({ ok: true, ignorado: 'otro trabajo' });
  }
  if (gen.estado !== 'en_cola') return json({ ok: true, ignorado: gen.estado });

  if (cuerpo.status !== 'OK') {
    await fallar(svc, gen, new Error(String(cuerpo.error ?? cuerpo.payload_error ?? JSON.stringify(cuerpo.payload ?? '')).slice(0, 500)));
    return json({ ok: true, estado: 'error' });
  }
  enSegundoPlano(completar(svc, gen.id, cuerpo.payload));
  return json({ ok: true, recibido: true });
}

async function barrido() {
  const svc = servicio();
  const ahora = Date.now();
  // Atorados en "procesando" (la función se cortó a medias) → vuelven a la cola.
  await svc.from('media_generations').update({ estado: 'en_cola', updated_at: new Date().toISOString() })
    .eq('estado', 'procesando').in('tipo', ['imagen', 'video']).lt('updated_at', new Date(ahora - ATORADO_MS).toISOString());
  const { data: pendientes } = await svc.from('media_generations').select('*').eq('estado', 'en_cola').in('tipo', ['imagen', 'video'])
    .lt('updated_at', new Date(ahora - ESPERA_BARRIDO_MS).toISOString()).order('created_at').limit(20);
  let listas = 0, errores = 0, vencidas = 0;
  for (const gen of pendientes ?? []) {
    try {
      if (!gen.fal_request_id || ahora - Date.parse(gen.created_at) > VENCE_MS) {
        await fallar(svc, gen, new Error('timeout'));
        vencidas++; continue;
      }
      const r = await consultarFal(gen);
      if (r.estado === 'ok') { const x = await completar(svc, gen.id, r.payload); if ((x as any).ok) listas++; }
      else if (r.estado === 'error') { await fallar(svc, gen, new Error(r.error)); errores++; }
      else await svc.from('media_generations').update({ updated_at: new Date().toISOString() }).eq('id', gen.id).eq('estado', 'en_cola');
    } catch (e) {
      log('barrido_error', { id: gen.id, error: String((e as any)?.message ?? e).slice(0, 300) }, 'error');
    }
  }
  log('barrido', { revisadas: (pendientes ?? []).length, listas, errores, vencidas });
  return { revisadas: (pendientes ?? []).length, listas, errores, vencidas };
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method Not Allowed' }, 405);
  const url = new URL(req.url);
  try {
    const secreto = req.headers.get('x-cron-secret');
    if (secreto) {
      const svc = servicio();
      const { data: ok } = await svc.rpc('cron_secret_ok', { p_secret: secreto });
      if (ok !== true) return json({ error: 'No autorizado' }, 401);
      const body = await req.json().catch(() => ({}));
      if (body.modo !== 'barrido') return json({ error: 'Modo no válido' }, 400);
      if (!configurado()) return json({ ok: true, omitido: 'sin configurar' });
      return json({ ok: true, ...(await barrido()) });
    }
    return await webhook(req, url);
  } catch (e) {
    log('webhook_error', { error: String((e as any)?.message ?? e).slice(0, 300) }, 'error');
    return json({ error: 'Error interno' }, 500);   // fal reintenta con espera
  }
});
