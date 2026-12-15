// 📸 'perfil_instagram': lee en vivo el perfil conectado y lo califica (sin IA
// ni costo). No guarda nada: la foto y la biografía siempre son las actuales.
// deno-lint-ignore-file no-explicit-any
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { calificarPerfil } from '../_shared/ai/perfilInstagram.ts';
import { empresa, GRAPH, json } from './comun.ts';

async function leer(igId: string, token: string, fields: string): Promise<any> {
  const r = await fetch(`${GRAPH}/${igId}?${new URLSearchParams({ fields, access_token: token })}`, { signal: AbortSignal.timeout(15_000) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.error) throw new Error(`${d.error?.code ?? r.status}: ${String(d.error?.message ?? 'sin detalle').slice(0, 200)}`);
  return d;
}

export async function perfilInstagram(svc: SupabaseClient, companyId: number) {
  const [{ data: ig }, e] = await Promise.all([
    svc.from('company_meta_pages').select('page_id, page_access_token').eq('company_id', companyId).eq('channel', 'instagram').eq('active', true).limit(1).maybeSingle(),
    empresa(svc, companyId),
  ]);
  if (!ig) return json({ conectado: false });
  let d: any;
  try {
    d = await leer(ig.page_id, ig.page_access_token, 'name,username,biography,website,profile_picture_url,followers_count,media_count');
  } catch (err) {
    console.warn('[inteligencia] perfil', companyId, (err as Error).message);
    return json({ error: 'Instagram no devolvió los datos de tu perfil. Intenta más tarde; si sigue igual, revisa la conexión en Redes sociales.' }, 502);
  }
  // Las publicaciones van aparte: si fallan, el resto se califica igual. Las
  // fijadas pueden venir primero, por eso se toma la fecha más reciente.
  let ultima: string | null | undefined;
  if (d.media_count === 0) ultima = null;
  else {
    try {
      const m = await leer(ig.page_id, ig.page_access_token, 'media.limit(10){timestamp}');
      ultima = (m.media?.data ?? []).map((x: any) => x.timestamp).filter(Boolean).sort((a: string, b: string) => Date.parse(b) - Date.parse(a))[0];
    } catch (err) { console.warn('[inteligencia] perfil media', companyId, (err as Error).message); }
  }
  const calificacion = calificarPerfil({
    nombre: d.name ?? null, usuario: d.username ?? null, biografia: d.biography ?? null, sitio: d.website ?? null, tieneFoto: !!d.profile_picture_url,
    ultimaPublicacion: ultima, giro: e.industry === 'otro' ? (e.giro === 'Otro' ? null : e.giro) : e.industry, ciudad: e.city, estado: e.state,
  });
  return json({
    conectado: true, ...calificacion, leido: new Date().toISOString(),
    perfil: { usuario: d.username ?? null, nombre: d.name ?? null, biografia: d.biography ?? null, sitio: d.website ?? null, foto: d.profile_picture_url ?? null, seguidores: d.followers_count ?? null, publicaciones: d.media_count ?? null },
  });
}
