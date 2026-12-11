// deno-lint-ignore-file no-explicit-any
// 🎨 Medios generativos vía fal.ai (RFC-005 + "Contenido IA genera imágenes y videos reales").
// Dominio puro: arma pedidos, lee resultados y verifica webhooks. Sin red ni base de datos
// (la verificación de firma recibe las llaves ya descargadas), para poder probarlo.
//
// Modelos y campos verificados en las páginas de fal.ai el 2026-12-10:
//   fal-ai/flux-pro/kontext                    imagen + 1 referencia  (image_url)
//   fal-ai/flux-pro/kontext/multi              imagen + 2–4 referencias (image_urls, experimental)
//   fal-ai/flux-pro/kontext/text-to-image      imagen sin referencia
//   fal-ai/kling-video/v2.6/pro/image-to-video video desde imagen (start_image_url, duration "5"|"10",
//                                              generate_audio por defecto TRUE → se manda false)
// Kontext no tiene 4:5: el formato vertical (1080×1350) se genera en 3:4 y se recorta al descargar.
// Kling no recibe proporción: toma la de la imagen de partida (story 9:16 → Reel 9:16).

export const MODELO_IMAGEN_REF = 'fal-ai/flux-pro/kontext';
export const MODELO_IMAGEN_MULTI = 'fal-ai/flux-pro/kontext/multi';
export const MODELO_IMAGEN_TEXTO = 'fal-ai/flux-pro/kontext/text-to-image';
export const MODELO_VIDEO = 'fal-ai/kling-video/v2.6/pro/image-to-video';

export const COSTO_IMAGEN_USD = 0.04;
export const COSTO_VIDEO_SEG_USD = 0.07;       // sin audio
export const MAX_REFERENCIAS = 4;
export const MAX_PROMPT = 4000;
export const MAX_BYTES_RESULTADO = 50 * 1024 * 1024;   // límite del bucket contenido-ia
export const TOLERANCIA_FIRMA_SEG = 300;
export const JWKS_URL = 'https://rest.fal.ai/.well-known/jwks.json';

export type Tamano = 'feed' | 'vertical' | 'story';
export const TAMANOS: Record<Tamano, { proporcion: string; ancho: number; alto: number; etiqueta: string }> = {
  feed: { proporcion: '1:1', ancho: 1080, alto: 1080, etiqueta: '1080×1080' },
  vertical: { proporcion: '3:4', ancho: 1080, alto: 1350, etiqueta: '1080×1350' },
  story: { proporcion: '9:16', ancho: 1080, alto: 1920, etiqueta: '1080×1920' },
};
export const esTamano = (t: unknown): t is Tamano => typeof t === 'string' && t in TAMANOS;
export const esDuracion = (d: unknown): d is 5 | 10 => d === 5 || d === 10;

/** Una referencia ya firmada: `marca` = asset propio de la marca (se reproduce fiel);
 *  si no, es inspiración (solo estilo; nunca se copia — RFC-004 R11). */
export interface Referencia { url: string; marca: boolean }

export interface Pedido { modelo: string; input: Record<string, unknown> }

export class PedidoInvalido extends Error {}

export function limpiarPrompt(p: unknown): string {
  const t = typeof p === 'string' ? p.replace(/\s+/g, ' ').trim() : '';
  if (!t) throw new PedidoInvalido('Escribe qué quieres generar.');
  if (t.length > MAX_PROMPT) throw new PedidoInvalido(`El texto es muy largo (máximo ${MAX_PROMPT} caracteres).`);
  return t;
}

/** Reglas que se agregan al prompt según el tipo de referencias. */
export function reglasReferencias(refs: Referencia[]): string {
  if (!refs.length) return '';
  const partes = refs.map((r, i) => r.marca
    ? `Image ${i + 1} is the brand's own asset: keep its logo, product and colors faithful.`
    : `Image ${i + 1} is inspiration only: borrow mood, palette and composition, never copy its logos, text, people, flags, teams, sport, scores, dates or exact layout.`);
  return ` ${partes.join(' ')}`;
}

const REGLA_BASE = ' No third-party logos or trademarks, no real recognizable people, no watermarks.';

/** Ancla la imagen al evento de la oportunidad (deporte, equipos y contexto) para que no herede los de la inspiración. */
export function reglaEvento(evento?: string | null): string {
  const e = String(evento ?? '').replace(/[\r\n<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
  return e ? ` The image must clearly match this event: "${e}". Sport, venue, flags, team colors and every visual element must be consistent with it.` : '';
}

export function pedidoImagen(o: { prompt: string; tamano: Tamano; refs: Referencia[]; semilla?: number; evento?: string | null }): Pedido {
  const prompt = limpiarPrompt(o.prompt);
  if (!esTamano(o.tamano)) throw new PedidoInvalido('Tamaño no válido.');
  if (o.refs.length > MAX_REFERENCIAS) throw new PedidoInvalido(`Máximo ${MAX_REFERENCIAS} imágenes de inspiración.`);
  // Si alguna referencia es de la marca, no se prohíben "logos" en general: el de la marca sí va.
  const base = o.refs.some((r) => r.marca)
    ? ' No other brands\' logos, no real recognizable people, no watermarks.'
    : REGLA_BASE;
  const input: Record<string, unknown> = {
    prompt: (prompt + reglaEvento(o.evento) + reglasReferencias(o.refs) + base).slice(0, MAX_PROMPT + 1100),
    aspect_ratio: TAMANOS[o.tamano].proporcion,
    num_images: 1,
    output_format: 'jpeg',
    safety_tolerance: '2',
  };
  if (Number.isInteger(o.semilla)) input.seed = o.semilla;
  if (o.refs.length === 0) return { modelo: MODELO_IMAGEN_TEXTO, input };
  if (o.refs.length === 1) return { modelo: MODELO_IMAGEN_REF, input: { ...input, image_url: o.refs[0].url } };
  return { modelo: MODELO_IMAGEN_MULTI, input: { ...input, image_urls: o.refs.map((r) => r.url) } };
}

export function pedidoVideo(o: { prompt: string; imagenUrl: string; duracion: 5 | 10 }): Pedido {
  const prompt = limpiarPrompt(o.prompt);
  if (!esDuracion(o.duracion)) throw new PedidoInvalido('La duración debe ser 5 o 10 segundos.');
  if (!/^https:\/\//.test(o.imagenUrl)) throw new PedidoInvalido('Falta la imagen de partida.');
  return {
    modelo: MODELO_VIDEO,
    input: {
      prompt: (prompt + ' Keep the brand logo and any text in the image unchanged and legible. Smooth, natural motion.').slice(0, MAX_PROMPT + 200),
      start_image_url: o.imagenUrl,
      duration: String(o.duracion),
      generate_audio: false,
      negative_prompt: 'blur, distort, low quality, warped text, extra logos, watermark',
    },
  };
}

export const costoUsd = (tipo: 'imagen' | 'video', duracion?: number | null) =>
  tipo === 'imagen' ? COSTO_IMAGEN_USD : Math.round(COSTO_VIDEO_SEG_USD * (duracion ?? 5) * 100) / 100;

/** URL de envío a la cola con el webhook. */
export const urlEnvio = (modelo: string, webhook: string) =>
  `https://queue.fal.run/${modelo}?fal_webhook=${encodeURIComponent(webhook)}`;

/** Estado y resultado usan solo owner/app (fal-ai/kling-video), no la ruta completa del modelo (405). */
export function urlResultado(modelo: string, requestId: string, estado = false): string {
  const app = modelo.split('/').slice(0, 2).join('/');
  return `https://queue.fal.run/${app}/requests/${encodeURIComponent(requestId)}${estado ? '/status' : ''}`;
}

export interface Resultado { url: string; mime: string; ancho?: number; alto?: number; bytes?: number }

/** Extrae el archivo de la salida del modelo. Lanza si la forma no es la esperada. */
export function leerResultado(tipo: 'imagen' | 'video', payload: any): Resultado {
  if (tipo === 'imagen') {
    if (Array.isArray(payload?.has_nsfw_concepts) && payload.has_nsfw_concepts[0] === true) {
      throw new PedidoInvalido('El proveedor bloqueó la imagen por sus filtros de contenido.');
    }
    const img = payload?.images?.[0];
    if (!img || typeof img.url !== 'string' || !/^https:\/\//.test(img.url)) throw new PedidoInvalido('La respuesta no trae imagen.');
    return { url: img.url, mime: typeof img.content_type === 'string' ? img.content_type : 'image/jpeg', ancho: img.width, alto: img.height };
  }
  const v = payload?.video;
  if (!v || typeof v.url !== 'string' || !/^https:\/\//.test(v.url)) throw new PedidoInvalido('La respuesta no trae video.');
  return { url: v.url, mime: typeof v.content_type === 'string' ? v.content_type : 'video/mp4', bytes: v.file_size };
}

export const extension = (mime: string) =>
  mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : mime.startsWith('video/') ? (mime.includes('webm') ? 'webm' : 'mp4') : 'jpg';

/** Mensaje claro para el usuario a partir del error del proveedor. */
export function mensajeError(e: unknown): string {
  const t = String((e as any)?.message ?? e ?? '').toLowerCase();
  if (/nsfw|safety|content policy|moderation|filtro/.test(t)) return 'El proveedor rechazó el contenido por sus filtros. Cambia el texto o la imagen.';
  if (/422|invalid|validation/.test(t)) return 'El proveedor no aceptó el pedido. Revisa el texto o la imagen de partida.';
  if (/timeout|tard/.test(t)) return 'El proveedor tardó demasiado. Se devolvió tu cuota; intenta de nuevo.';
  if (/balance|credit|payment|402|403/.test(t)) return 'La cuenta de generación no tiene saldo. Avisa al administrador de MAHP.';
  return 'No se pudo generar. Se devolvió tu cuota; intenta de nuevo.';
}

// ── Webhook ─────────────────────────────────────────────────────────

const hex = (b: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, '0')).join('');
function desdeHex(h: string): Uint8Array | null {
  if (!/^[0-9a-fA-F]*$/.test(h) || h.length % 2) return null;
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}
function desdeBase64Url(s: string): Uint8Array {
  const b = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
  return Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
}

export interface Jwk { kty?: string; crv?: string; x: string }

/** Verifica la firma Ed25519 de fal.ai. `llaves` = keys del JWKS (campo x en base64url). */
export async function verificarFirma(
  h: { requestId: string | null; userId: string | null; timestamp: string | null; firma: string | null },
  cuerpo: Uint8Array, llaves: Jwk[], ahoraSeg = Math.floor(Date.now() / 1000),
): Promise<{ ok: true } | { ok: false; motivo: string }> {
  if (!h.requestId || !h.userId || !h.timestamp || !h.firma) return { ok: false, motivo: 'faltan encabezados' };
  const ts = Number(h.timestamp);
  if (!Number.isFinite(ts) || Math.abs(ahoraSeg - ts) > TOLERANCIA_FIRMA_SEG) return { ok: false, motivo: 'fuera de tiempo' };
  const firma = desdeHex(h.firma);
  if (!firma || firma.length !== 64) return { ok: false, motivo: 'firma mal formada' };
  const resumen = hex(await crypto.subtle.digest('SHA-256', cuerpo as BufferSource));
  const mensaje = new TextEncoder().encode([h.requestId, h.userId, h.timestamp, resumen].join('\n'));
  for (const k of llaves) {
    try {
      const llave = await crypto.subtle.importKey('raw', desdeBase64Url(k.x) as BufferSource, { name: 'Ed25519' }, false, ['verify']);
      if (await crypto.subtle.verify({ name: 'Ed25519' }, llave, firma as BufferSource, mensaje)) return { ok: true };
    } catch { /* llave no válida: se prueba la siguiente */ }
  }
  return { ok: false, motivo: 'firma no válida' };
}

/** Token propio del webhook (además de la firma de fal): HMAC-SHA256(secreto, id de generación). */
export async function tokenWebhook(secreto: string, generacionId: number): Promise<string> {
  const llave = await crypto.subtle.importKey('raw', new TextEncoder().encode(secreto), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', llave, new TextEncoder().encode(`media:${generacionId}`)));
}

/** Comparación en tiempo constante. */
export function iguales(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
