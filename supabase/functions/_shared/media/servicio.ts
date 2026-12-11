// deno-lint-ignore-file no-explicit-any
// 🎨 Servicio de medios generativos: lo comparten generate-image, generate-video y media-webhook.
// Aquí sí hay red y base de datos (el dominio puro está en fal.ts). Esquema: v69 (+ v70).
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  costoUsd, extension, JWKS_URL, type Jwk, leerResultado, MAX_BYTES_RESULTADO, mensajeError, type Pedido, PedidoInvalido,
  tokenWebhook, urlEnvio, urlResultado,
} from './fal.ts';

export const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
export const FAL_KEY = Deno.env.get('FAL_KEY') ?? '';
const WEBHOOK_SECRET = Deno.env.get('MEDIA_WEBHOOK_SECRET') ?? '';
export const BUCKET = 'contenido-ia';
const FIRMA_URL_SEG = 60 * 60 * 2;           // las URLs firmadas que ve fal.ai duran 2 h (la cola puede tardar)

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

export class ErrorNegocio extends Error { constructor(msg: string, public status = 400) { super(msg); } }

export const log = (evento: string, datos: Record<string, unknown>, nivel: 'info' | 'error' = 'info') =>
  console[nivel === 'error' ? 'error' : 'log'](JSON.stringify({ fn: 'media', evento, ...datos }));

export const servicio = () => createClient(SUPABASE_URL, SERVICE_ROLE);

export const configurado = () => Boolean(FAL_KEY && WEBHOOK_SECRET);

export interface Sesion { userId: string; companyId: number; rol: string }

/** Valida la sesión del usuario y su empresa. Generar: admin, director y colaborador (con cuota). */
export async function sesion(req: Request, body: any): Promise<Sesion> {
  const authHeader = req.headers.get('Authorization');
  if (!authHeader) throw new ErrorNegocio('No autorizado', 401);
  const supaUser = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authHeader } } });
  const { data: { user } } = await supaUser.auth.getUser();
  if (!user) throw new ErrorNegocio('Sesión inválida', 401);
  const [{ data: rol }, { data: miEmpresa }] = await Promise.all([supaUser.rpc('my_role'), supaUser.rpc('my_company_id')]);
  let companyId = miEmpresa as number | null;
  if (!companyId && rol === 'super_admin' && Number(body?.company_id) > 0) companyId = Number(body.company_id);
  if (!companyId) throw new ErrorNegocio('Tu cuenta no tiene una empresa activa', 403);
  if (!['company_admin', 'director', 'collaborator', 'super_admin'].includes(rol)) throw new ErrorNegocio('No tienes permiso para generar.', 403);
  return { userId: user.id, companyId, rol };
}

/** Assets de imagen de la empresa (no borrados) con URL firmada. Devuelve en el mismo orden pedido. */
export async function assetsFirmados(svc: SupabaseClient, companyId: number, ids: number[]) {
  if (!ids.length) return [];
  const { data, error } = await svc.from('content_assets').select('id, kind, purpose, storage_path, mime_type, title')
    .eq('company_id', companyId).in('id', ids).is('deleted_at', null);
  if (error) throw error;
  const porId = new Map((data ?? []).map((a: any) => [a.id, a]));
  const salida = [];
  for (const id of ids) {
    const a: any = porId.get(id);
    if (!a || a.kind !== 'imagen' || !a.storage_path) throw new ErrorNegocio('Una de las imágenes elegidas ya no está disponible.', 404);
    const { data: f, error: e } = await svc.storage.from(BUCKET).createSignedUrl(a.storage_path, FIRMA_URL_SEG);
    if (e || !f?.signedUrl) throw new ErrorNegocio('No se pudo preparar la imagen de referencia.', 500);
    salida.push({ id: a.id, url: f.signedUrl, marca: a.purpose === 'marca', titulo: a.title as string });
  }
  return salida;
}

export async function periodoActual(svc: SupabaseClient): Promise<string> {
  const { data, error } = await svc.rpc('media_periodo_actual');
  if (error) throw error;
  return data as string;
}

/** Crea la generación, reserva cuota y la manda a la cola de fal. Si algo falla, devuelve la cuota. */
export async function encolar(
  svc: SupabaseClient, s: Sesion, tipo: 'imagen' | 'video', pedido: Pedido,
  datos: { prompt: string; tamano?: string | null; duracion?: number | null; referencias?: number[]; fuente_id?: number | null; proposal_id?: number | null; opportunity_id?: number | null },
) {
  // Propuesta y oportunidad deben ser de la misma empresa.
  if (datos.proposal_id) {
    const { data: p } = await svc.from('opportunity_proposals').select('id, opportunity_id').eq('id', datos.proposal_id).eq('company_id', s.companyId).maybeSingle();
    if (!p) throw new ErrorNegocio('La propuesta no existe.', 404);
    datos.opportunity_id = p.opportunity_id;
  } else if (datos.opportunity_id) {
    const { data: o } = await svc.from('opportunities').select('id').eq('id', datos.opportunity_id).eq('company_id', s.companyId).maybeSingle();
    if (!o) datos.opportunity_id = null;
  }
  const { data: gen, error } = await svc.from('media_generations').insert({
    company_id: s.companyId, created_by: s.userId, tipo, modelo: pedido.modelo, prompt: datos.prompt.slice(0, 4000),
    tamano: datos.tamano ?? null, duracion: datos.duracion ?? null, referencias: datos.referencias ?? [],
    fuente_id: datos.fuente_id ?? null, proposal_id: datos.proposal_id ?? null, opportunity_id: datos.opportunity_id ?? null,
    periodo: await periodoActual(svc), costo_usd: costoUsd(tipo, datos.duracion),
  }).select('*').single();
  if (error) throw error;

  const { data: hayCuota, error: eq } = await svc.rpc('consumir_cuota_media', { p_company_id: s.companyId, p_tipo: tipo });
  if (eq || hayCuota !== true) {
    await svc.from('media_generations').delete().eq('id', gen.id);
    if (eq) throw eq;
    throw new ErrorNegocio(tipo === 'imagen' ? 'Ya usaste todas las imágenes de este mes.' : 'Ya usaste todos los videos de este mes.', 429);
  }

  try {
    const webhook = `${SUPABASE_URL}/functions/v1/media-webhook?g=${gen.id}&t=${await tokenWebhook(WEBHOOK_SECRET, gen.id)}`;
    const r = await fetch(urlEnvio(pedido.modelo, webhook), {
      method: 'POST', headers: { Authorization: `Key ${FAL_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(pedido.input),
      signal: AbortSignal.timeout(20_000),
    });
    const cuerpo = await r.json().catch(() => ({}));
    if (!r.ok || typeof cuerpo.request_id !== 'string') throw new Error(`fal ${r.status}: ${JSON.stringify(cuerpo).slice(0, 300)}`);
    const { data: lista } = await svc.from('media_generations').update({ fal_request_id: cuerpo.request_id, updated_at: new Date().toISOString() })
      .eq('id', gen.id).select('*').single();
    log('encolada', { id: gen.id, tipo, modelo: pedido.modelo, companyId: s.companyId });
    return lista ?? gen;
  } catch (e) {
    await fallar(svc, gen, e);
    throw new ErrorNegocio(mensajeError(e), 502);
  }
}

/** Marca error, devuelve la cuota (una sola vez) y avisa al usuario. */
export async function fallar(svc: SupabaseClient, gen: any, e: unknown) {
  const msg = e instanceof PedidoInvalido ? e.message : mensajeError(e);
  log('fallo', { id: gen.id, error: String((e as any)?.message ?? e).slice(0, 300) }, 'error');
  await svc.from('media_generations').update({ estado: 'error', error: msg, updated_at: new Date().toISOString(), completed_at: new Date().toISOString() }).eq('id', gen.id);
  await svc.rpc('devolver_cuota_media', { p_generation_id: gen.id });
  if (gen.created_by) {
    await svc.from('notifications').insert({
      company_id: gen.company_id, recipient_id: gen.created_by,
      message: `No se pudo generar tu ${gen.tipo === 'video' ? 'video' : 'imagen'}: ${msg}`,
    });
  }
}

/** Descarga el resultado de fal, lo guarda en Storage + content_assets y marca la generación lista.
 *  Se toma con un "claim" atómico (en_cola → procesando) para que dos entregas no dupliquen el archivo. */
export async function completar(svc: SupabaseClient, genId: number, payload: any) {
  const { data: gen } = await svc.from('media_generations').update({ estado: 'procesando', updated_at: new Date().toISOString() })
    .eq('id', genId).eq('estado', 'en_cola').select('*').maybeSingle();
  if (!gen) return { ignorado: true };   // ya se procesó (o lo está procesando otra entrega)
  try {
    const res = leerResultado(gen.tipo, payload);
    const r = await fetch(res.url, { signal: AbortSignal.timeout(60_000) });
    if (!r.ok) throw new Error(`descarga ${r.status}`);
    const largo = Number(r.headers.get('content-length') ?? 0);
    if (largo > MAX_BYTES_RESULTADO) throw new PedidoInvalido('El archivo generado pesa más de 50 MB.');
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (bytes.byteLength > MAX_BYTES_RESULTADO) throw new PedidoInvalido('El archivo generado pesa más de 50 MB.');
    const mime = (r.headers.get('content-type') ?? res.mime).split(';')[0];
    const ruta = `${gen.company_id}/${crypto.randomUUID()}.${extension(mime)}`;
    const { error: eUp } = await svc.storage.from(BUCKET).upload(ruta, bytes, { contentType: mime, upsert: false });
    if (eUp) throw eUp;
    const titulo = (gen.tipo === 'imagen' ? 'Imagen IA · ' : 'Video IA · ') + String(gen.prompt).slice(0, 80);
    const { data: asset, error: eA } = await svc.from('content_assets').insert({
      company_id: gen.company_id, kind: gen.tipo, origin: 'generado', title: titulo,
      description: String(gen.prompt).slice(0, 2000), tags: ['ia', gen.tipo === 'imagen' ? (gen.tamano ?? 'imagen') : `${gen.duracion}s`],
      storage_path: ruta, mime_type: mime, size_bytes: bytes.byteLength, created_by: gen.created_by,
      body: { generacion: gen.id, modelo: gen.modelo, ancho: res.ancho ?? null, alto: res.alto ?? null },
    }).select('id').single();
    if (eA) { await svc.storage.from(BUCKET).remove([ruta]); throw eA; }
    if (gen.proposal_id) {
      await svc.from('proposal_assets').upsert({ proposal_id: gen.proposal_id, asset_id: asset.id, company_id: gen.company_id, role: 'resultado' });
    }
    await svc.from('media_generations').update({
      estado: 'lista', asset_id: asset.id, error: null, updated_at: new Date().toISOString(), completed_at: new Date().toISOString(),
    }).eq('id', gen.id);
    if (gen.created_by) {
      await svc.from('notifications').insert({
        company_id: gen.company_id, recipient_id: gen.created_by,
        message: gen.tipo === 'video' ? 'Tu video con IA está listo en Contenido IA.' : 'Tu imagen con IA está lista en Contenido IA.',
      });
    }
    log('lista', { id: gen.id, asset: asset.id, bytes: bytes.byteLength });
    return { ok: true, asset_id: asset.id };
  } catch (e) {
    // Error del contenido → definitivo. Error de red/almacenamiento → vuelve a en_cola para reintentar (webhook o barrido).
    if (e instanceof PedidoInvalido) { await fallar(svc, gen, e); return { error: true }; }
    await svc.from('media_generations').update({ estado: 'en_cola', updated_at: new Date().toISOString() }).eq('id', gen.id);
    throw e;
  }
}

// ── JWKS de fal.ai (se puede guardar hasta 24 h) ──
let jwksCache: { llaves: Jwk[]; hasta: number } | null = null;
export async function llavesFal(forzar = false): Promise<Jwk[]> {
  if (!forzar && jwksCache && jwksCache.hasta > Date.now()) return jwksCache.llaves;
  const r = await fetch(JWKS_URL, { signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`jwks ${r.status}`);
  const j = await r.json();
  const llaves = (Array.isArray(j?.keys) ? j.keys : []).filter((k: any) => typeof k?.x === 'string');
  jwksCache = { llaves, hasta: Date.now() + 12 * 60 * 60 * 1000 };
  return llaves;
}

/** Consulta a fal una generación sin webhook (barrido). */
export async function consultarFal(gen: any): Promise<{ estado: 'pendiente' } | { estado: 'ok'; payload: any } | { estado: 'error'; error: string }> {
  const h = { Authorization: `Key ${FAL_KEY}` };
  const st = await fetch(urlResultado(gen.modelo, gen.fal_request_id, true), { headers: h, signal: AbortSignal.timeout(15_000) });
  const sj = await st.json().catch(() => ({}));
  if (!st.ok) return st.status === 404 ? { estado: 'error', error: 'El proveedor no encontró el trabajo.' } : { estado: 'pendiente' };
  if (sj.status !== 'COMPLETED') return { estado: 'pendiente' };
  if (sj.error) return { estado: 'error', error: String(sj.error) };
  const rr = await fetch(urlResultado(gen.modelo, gen.fal_request_id), { headers: h, signal: AbortSignal.timeout(15_000) });
  const rj = await rr.json().catch(() => ({}));
  if (!rr.ok) return { estado: 'error', error: String(rj?.detail ?? rr.status) };
  return { estado: 'ok', payload: rj };
}
