// Acciones del Asesor (fase 3 y 7), la Auditoría (fase 4) y el
// Posicionamiento (fase 5) — RFC-006. Lo largo corre en segundo plano
// (EdgeRuntime.waitUntil) y la pantalla lee el estado de la tabla.
// deno-lint-ignore-file no-explicit-any
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { type CuentaIG, metricasCompetencia, textoCerebro } from '../_shared/ai/cerebro.ts';
import {
  BUSQUEDAS_AUDITORIA, BUSQUEDAS_POSICIONAMIENTO, DIAS_PLAN, ESQUEMA_RESPUESTA, MAX_COMPETIDORES, sistemaAuditoria, sistemaPlan,
  sistemaPosicionamiento, sistemaPregunta, TIPOS_PLAN, type TipoPlan, validarAuditoria, validarPlan, validarPosicionamiento, validarRespuesta,
} from '../_shared/ai/asesor.ts';
import { escaparDatos } from '../_shared/ai/context.ts';
import { calcularCerebro } from './cerebro.ts';
import { ATORADO_MS, contarDesde, empresa, fechaMx, GRAPH, json, llamarIA } from './comun.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

export const PLANES_POR_DIA = 6;
export const PREGUNTAS_POR_DIA = 20;
export const AUDITORIA_CADA_DIAS = 7;
export const POSICIONAMIENTO_CADA_DIAS = 7;
const ahora = () => new Date().toISOString();

/** Si la última fila está "generando" y no se atoró, la devuelve; si se atoró, la marca como error. */
async function enCurso(svc: SupabaseClient, tabla: string, companyId: number) {
  const { data } = await svc.from(tabla).select('id, status, updated_at').eq('company_id', companyId).eq('status', 'generando')
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (!data) return null;
  if (Date.now() - Date.parse(data.updated_at) < ATORADO_MS) return data.id as number;
  await svc.from(tabla).update({ status: 'error', error: 'Se detuvo; intenta de nuevo.', updated_at: ahora() }).eq('id', data.id);
  return null;
}

/** Hay una "lista" más nueva que `dias`: devuelve la fecha en que se puede repetir. */
async function repetirHasta(svc: SupabaseClient, tabla: string, companyId: number, dias: number): Promise<string | null> {
  const { data } = await svc.from(tabla).select('created_at').eq('company_id', companyId).eq('status', 'lista')
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (!data || Date.now() - Date.parse(data.created_at) >= dias * 86_400_000) return null;
  return new Date(Date.parse(data.created_at) + dias * 86_400_000).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', timeZone: 'America/Mexico_City' });
}

// ── Planes (fases 3 y 7) ────────────────────────────────────────────
export async function pedirPlan(svc: SupabaseClient, companyId: number, userId: string | null, tipoPedido: unknown, origen: 'manual' | 'automatico' = 'manual') {
  const tipo = (TIPOS_PLAN as readonly string[]).includes(String(tipoPedido)) ? tipoPedido as TipoPlan : 'semanal';
  const actual = await enCurso(svc, 'growth_plans', companyId);
  if (actual) return json({ id: actual, en_curso: true });
  if (origen === 'manual' && await contarDesde(svc, 'growth_plans', companyId, 24) >= PLANES_POR_DIA) {
    return json({ error: `Puedes generar hasta ${PLANES_POR_DIA} planes cada 24 horas.` }, 429);
  }
  const desde = fechaMx(origen === 'automatico' ? 0 : 0), hasta = fechaMx(DIAS_PLAN[tipo] - 1);
  const { data: fila, error } = await svc.from('growth_plans').insert({ company_id: companyId, tipo, desde, hasta, origen, created_by: userId }).select('id').single();
  if (error) { console.error('[inteligencia] plan', error.message); return json({ error: 'No se pudo iniciar el plan.' }, 500); }
  EdgeRuntime.waitUntil(generarPlan(svc, fila.id, companyId, userId, tipo, desde, hasta));
  return json({ id: fila.id });
}

async function generarPlan(svc: SupabaseClient, id: number, companyId: number, userId: string | null, tipo: TipoPlan, desde: string, hasta: string) {
  const fallar = (error: string, costo?: number) => svc.from('growth_plans').update({ status: 'error', error, costo_usd: costo ?? null, updated_at: ahora() }).eq('id', id);
  try {
    const { cerebro } = await calcularCerebro(svc, companyId);
    const r = await llamarIA(svc, companyId, userId, {
      sistema: sistemaPlan(tipo, desde, hasta), contenido: textoCerebro(cerebro, fechaMx()), maxSalida: tipo === 'semanal' ? 3500 : 5000, timeoutMs: 130_000,
    });
    if (!r.ok) { await fallar(r.error, r.costo); return; }
    const plan = validarPlan(r.texto, tipo, desde, hasta, cerebro);
    if (!plan) { await fallar('La IA no devolvió un plan utilizable. Intenta de nuevo.', r.costo); return; }
    const { error } = await svc.from('growth_tasks').insert(plan.tareas.map((t, i) => ({
      plan_id: id, company_id: companyId, orden: i, titulo: t.titulo, detalle: t.detalle || null, tipo: t.tipo, canal: t.canal, fecha: t.fecha,
      prioridad: t.prioridad, impacto: t.impacto, evidencia: t.evidencia, por_que: t.por_que, basado_en: t.basado_en,
    })));
    if (error) { console.error('[inteligencia] tareas', error.message); await fallar('No se pudieron guardar las tareas.', r.costo); return; }
    await svc.from('growth_plans').update({ status: 'lista', resumen: plan.resumen, enfoque: plan.enfoque, costo_usd: r.costo, updated_at: ahora() }).eq('id', id);
  } catch (e) {
    console.error('[inteligencia] generarPlan', (e as Error).message);
    await fallar('No se pudo completar el plan. Intenta de nuevo.');
  }
}

const COLOR_CANAL: Record<string, string> = { instagram: '#e91e8c', facebook: '#1877f2', ambos: '#7C3AED', otro: '#64748B' };
const EMOJI_TIPO: Record<string, string> = { contenido: '📝', reel: '🎬', historia: '📱', campana: '📣', promocion: '🏷️', hashtag: '#️⃣', audiencia: '🎯', otro: '✅' };

/** Aceptar (crea la actividad del calendario), descartar, marcar hecha o volver a pendiente. */
export async function decidirTarea(svc: SupabaseClient, companyId: number, userId: string, id: number, decision: unknown) {
  const { data: t } = await svc.from('growth_tasks').select('*').eq('id', id).eq('company_id', companyId).maybeSingle();
  if (!t) return json({ error: 'No encontré esa tarea.' }, 404);
  const marca = { decided_by: userId, decided_at: ahora() };
  if (decision === 'aceptar') {
    if (t.actividad_id) return json({ ok: true, actividad_id: t.actividad_id });
    const hoy = fechaMx();
    const descripcion = [t.detalle, t.por_que && `Por qué: ${t.por_que}`, `Evidencia: ${t.evidencia} · Impacto esperado: ${t.impacto}`, '— Asesor de Crecimiento MAHP']
      .filter(Boolean).join('\n\n').slice(0, 2000);
    const { data: act, error } = await svc.from('actividades').insert({
      company_id: companyId, titulo: `${EMOJI_TIPO[t.tipo] ?? '✅'} ${t.titulo}`.slice(0, 200), canal: t.canal === 'ambos' ? 'instagram' : t.canal,
      descripcion, fecha: t.fecha && t.fecha >= hoy ? t.fecha : hoy, status: 'pendiente', progress_pct: 0, color: COLOR_CANAL[t.canal] ?? '#7C3AED',
    }).select('id').single();
    if (error) { console.error('[inteligencia] actividad', error.message); return json({ error: 'No se pudo agregar al calendario.' }, 500); }
    await svc.from('growth_tasks').update({ estado: 'aceptada', actividad_id: act.id, ...marca }).eq('id', id);
    return json({ ok: true, actividad_id: act.id });
  }
  const estados: Record<string, string> = { descartar: 'descartada', hecha: 'hecha', pendiente: 'pendiente' };
  if (!estados[String(decision)]) return json({ error: 'Decisión no válida' }, 400);
  await svc.from('growth_tasks').update({ estado: estados[String(decision)], ...marca }).eq('id', id);
  return json({ ok: true });
}

// ── Preguntas (fase 3) ──────────────────────────────────────────────
export async function preguntar(svc: SupabaseClient, companyId: number, userId: string, preguntaCruda: unknown) {
  const pregunta = String(preguntaCruda ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);
  if (pregunta.length < 3) return json({ error: 'Escribe tu pregunta.' }, 400);
  if (await contarDesde(svc, 'growth_questions', companyId, 24) >= PREGUNTAS_POR_DIA) {
    return json({ error: `Puedes hacer hasta ${PREGUNTAS_POR_DIA} preguntas cada 24 horas.` }, 429);
  }
  const { cerebro } = await calcularCerebro(svc, companyId);
  const r = await llamarIA(svc, companyId, userId, {
    sistema: sistemaPregunta(), contenido: `${textoCerebro(cerebro, fechaMx())}\n<pregunta>\n${escaparDatos(pregunta)}\n</pregunta>`,
    maxSalida: 1800, timeoutMs: 90_000, esquema: ESQUEMA_RESPUESTA,
  });
  if (!r.ok) return json({ error: r.error }, r.status);
  const v = validarRespuesta(r.texto);
  if (!v) return json({ error: 'La IA no devolvió una respuesta. Intenta de nuevo.' }, 502);
  const { data } = await svc.from('growth_questions').insert({ company_id: companyId, pregunta, respuesta: v.respuesta, basado_en: v.basado_en, costo_usd: r.costo, created_by: userId })
    .select('*').single();
  return json({ pregunta: data });
}

// ── Auditoría (fase 4) ──────────────────────────────────────────────
export async function pedirAuditoria(svc: SupabaseClient, companyId: number, userId: string) {
  const actual = await enCurso(svc, 'brand_audits', companyId);
  if (actual) return json({ id: actual, en_curso: true });
  const cuando = await repetirHasta(svc, 'brand_audits', companyId, AUDITORIA_CADA_DIAS);
  if (cuando) return json({ error: `La auditoría se puede repetir una vez por semana. Podrás repetirla el ${cuando}.` }, 429);
  const { data: fila, error } = await svc.from('brand_audits').insert({ company_id: companyId, created_by: userId }).select('id').single();
  if (error) return json({ error: 'No se pudo iniciar la auditoría.' }, 500);
  EdgeRuntime.waitUntil(auditar(svc, fila.id, companyId, userId));
  return json({ id: fila.id });
}

async function auditar(svc: SupabaseClient, id: number, companyId: number, userId: string) {
  const fallar = (error: string, costo?: number) => svc.from('brand_audits').update({ status: 'error', error, costo_usd: costo ?? null, updated_at: ahora() }).eq('id', id);
  try {
    const { cerebro, fila } = await calcularCerebro(svc, companyId);
    const e = await empresa(svc, companyId);
    const r = await llamarIA(svc, companyId, userId, {
      sistema: sistemaAuditoria(), contenido: textoCerebro(cerebro, fechaMx()), maxSalida: 6000, timeoutMs: 140_000,
      web: { maxUses: BUSQUEDAS_AUDITORIA, city: e.city },
    });
    if (!r.ok) { await fallar(r.error, r.costo); return; }
    const v = validarAuditoria(r.texto, r.fuentes);
    if (!v) { await fallar('La IA no devolvió una auditoría completa. Intenta de nuevo.', r.costo); return; }
    await svc.from('brand_audits').update({
      status: 'lista', informe: v.informe, fuentes: v.fuentes, brand_score: fila.brand.score, score_detalle: fila.brand, costo_usd: r.costo, updated_at: ahora(),
    }).eq('id', id);
  } catch (err) {
    console.error('[inteligencia] auditar', (err as Error).message);
    await fallar('No se pudo completar la auditoría. Intenta de nuevo.');
  }
}

// ── Competidores y posicionamiento (fase 5) ─────────────────────────
export async function competidor(svc: SupabaseClient, companyId: number, userId: string, body: any) {
  if (body.op === 'quitar') {
    await svc.from('competitors').delete().eq('id', Number(body.id)).eq('company_id', companyId);
    return json({ ok: true });
  }
  const username = String(body.username ?? '').trim().toLowerCase().replace(/^@/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//, '').replace(/[/?].*$/, '');
  if (!/^[a-z0-9._]{1,30}$/.test(username)) return json({ error: 'Escribe el usuario de Instagram (por ejemplo @cafeteria_ejemplo).' }, 400);
  const tipo = ['directo', 'indirecto', 'aspiracional'].includes(body.tipo) ? body.tipo : 'directo';
  const { count } = await svc.from('competitors').select('id', { count: 'exact', head: true }).eq('company_id', companyId);
  if ((count ?? 0) >= MAX_COMPETIDORES) return json({ error: `Puedes registrar hasta ${MAX_COMPETIDORES} competidores.` }, 400);
  const { data, error } = await svc.from('competitors').insert({
    company_id: companyId, username, tipo, nota: String(body.nota ?? '').trim().slice(0, 200) || null, created_by: userId,
  }).select('*').single();
  if (error) return json({ error: error.code === '23505' ? 'Ese competidor ya está registrado.' : 'No se pudo guardar.' }, 400);
  return json({ competidor: data });
}

async function getJson(url: string) {
  const r = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.error) throw Object.assign(new Error(d.error?.message ?? `HTTP ${r.status}`), { code: d.error?.code });
  return d;
}

async function leerCuenta(igId: string, token: string, usuario: string, tipo: CuentaIG['tipo']): Promise<CuentaIG & { textos: string[] }> {
  const campos = `business_discovery.username(${usuario}){followers_count,media.limit(30){like_count,comments_count,timestamp,media_type,media_product_type,caption}}`;
  try {
    const d = await getJson(`${GRAPH}/${igId}?${new URLSearchParams({ fields: campos, access_token: token })}`);
    const bd = d.business_discovery ?? {};
    const posts = bd.media?.data ?? [];
    const textos = [...posts].sort((a: any, b: any) => (b.like_count ?? 0) - (a.like_count ?? 0)).slice(0, 5)
      .map((p: any) => String(p.caption ?? '').replace(/\s+/g, ' ').trim().slice(0, 160)).filter(Boolean);
    return { usuario, tipo, seguidores: typeof bd.followers_count === 'number' ? bd.followers_count : null, posts, textos };
  } catch (e) {
    const msg = /not.*business|professional|Invalid user id|does not exist|cannot be found/i.test((e as Error).message)
      ? 'No es una cuenta de empresa o creador, o el usuario no existe' : 'Instagram no devolvió datos de esta cuenta';
    console.warn('[inteligencia] business_discovery', usuario, (e as Error).message);
    return { usuario, tipo, seguidores: null, posts: [], textos: [], error: msg };
  }
}

export async function pedirPosicionamiento(svc: SupabaseClient, companyId: number, userId: string) {
  const actual = await enCurso(svc, 'positioning_reports', companyId);
  if (actual) return json({ id: actual, en_curso: true });
  const cuando = await repetirHasta(svc, 'positioning_reports', companyId, POSICIONAMIENTO_CADA_DIAS);
  if (cuando) return json({ error: `El análisis de posicionamiento se puede repetir una vez por semana. Podrás repetirlo el ${cuando}.` }, 429);
  const [{ count }, { data: ig }] = await Promise.all([
    svc.from('competitors').select('id', { count: 'exact', head: true }).eq('company_id', companyId),
    svc.from('company_meta_pages').select('page_id').eq('company_id', companyId).eq('channel', 'instagram').eq('active', true).maybeSingle(),
  ]);
  if (!ig) return json({ error: 'Conecta tu cuenta de Instagram para comparar con tus competidores.' }, 400);
  if (!count) return json({ error: 'Registra al menos un competidor.' }, 400);
  const { data: fila, error } = await svc.from('positioning_reports').insert({ company_id: companyId, created_by: userId }).select('id').single();
  if (error) return json({ error: 'No se pudo iniciar el análisis.' }, 500);
  EdgeRuntime.waitUntil(posicionar(svc, fila.id, companyId, userId));
  return json({ id: fila.id });
}

async function posicionar(svc: SupabaseClient, id: number, companyId: number, userId: string) {
  const fallar = (error: string, costo?: number) => svc.from('positioning_reports').update({ status: 'error', error, costo_usd: costo ?? null, updated_at: ahora() }).eq('id', id);
  try {
    const [{ data: ig }, { data: comps }] = await Promise.all([
      svc.from('company_meta_pages').select('page_id, page_access_token').eq('company_id', companyId).eq('channel', 'instagram').eq('active', true).maybeSingle(),
      svc.from('competitors').select('username, tipo').eq('company_id', companyId).order('created_at'),
    ]);
    if (!ig) { await fallar('Instagram no está conectado.'); return; }
    let propio = '';
    try { propio = String((await getJson(`${GRAPH}/${ig.page_id}?${new URLSearchParams({ fields: 'username', access_token: ig.page_access_token })}`)).username ?? ''); } catch { /* sin usuario */ }
    const pedidas: [string, CuentaIG['tipo']][] = [...(propio ? [[propio.toLowerCase(), 'propia'] as [string, CuentaIG['tipo']]] : []),
      ...(comps ?? []).map((c: any) => [c.username, c.tipo] as [string, CuentaIG['tipo']])];
    const cuentas: (CuentaIG & { textos: string[] })[] = [];
    for (let i = 0; i < pedidas.length; i += 3) {
      cuentas.push(...await Promise.all(pedidas.slice(i, i + 3).map(([u, t]) => leerCuenta(ig.page_id, ig.page_access_token, u, t))));
    }
    const metricas = metricasCompetencia(cuentas);
    await svc.from('positioning_reports').update({ metricas, updated_at: ahora() }).eq('id', id);
    if (metricas.filter((m) => !m.error).length < 2) {
      await fallar('Instagram no devolvió datos suficientes de tus competidores. Revisa que sean cuentas de empresa o creador y que el usuario esté bien escrito.');
      return;
    }
    const { cerebro } = await calcularCerebro(svc, companyId);
    const e = await empresa(svc, companyId);
    const t = (s: unknown, n: number) => escaparDatos(String(s ?? '').slice(0, n));
    const contenido = [
      textoCerebro({ ...cerebro, competencia: null }, fechaMx()),
      `<metricas_competencia>\n${metricas.map((m) => `- @${t(m.usuario, 40)} (${m.tipo}): ${m.error ? `SIN DATOS (${t(m.error, 80)})` : `${m.seguidores ?? '?'} seguidores · ${m.posts_30} publicaciones en 30 días · ${m.engagement_promedio} interacciones promedio · tasa ${m.tasa_engagement ?? '?'}% · share de engagement ${(m.share_engagement * 100).toFixed(0)}% · share de atención ${m.share_atencion !== null ? (m.share_atencion * 100).toFixed(0) + '%' : '?'} · ${m.reels_pct}% Reels`}`).join('\n')}\n</metricas_competencia>`,
      `<publicaciones_competencia>\n${cuentas.filter((c) => c.textos.length).map((c) => `@${t(c.usuario, 40)}:\n${c.textos.map((x) => `  - ${t(x, 160)}`).join('\n')}`).join('\n')}\n</publicaciones_competencia>`,
    ].join('\n');
    const r = await llamarIA(svc, companyId, userId, {
      sistema: sistemaPosicionamiento(), contenido, maxSalida: 5000, timeoutMs: 140_000, web: { maxUses: BUSQUEDAS_POSICIONAMIENTO, city: e.city },
    });
    if (!r.ok) { await fallar(r.error, r.costo); return; }
    const v = validarPosicionamiento(r.texto, cuentas.map((c) => c.usuario), r.fuentes);
    if (!v) { await fallar('La IA no devolvió un análisis completo. Intenta de nuevo.', r.costo); return; }
    await svc.from('positioning_reports').update({ status: 'lista', informe: v.informe, fuentes: v.fuentes, costo_usd: r.costo, updated_at: ahora() }).eq('id', id);
    await calcularCerebro(svc, companyId);   // el Growth Score usa el posicionamiento
  } catch (err) {
    console.error('[inteligencia] posicionar', (err as Error).message);
    await fallar('No se pudo completar el análisis. Intenta de nuevo.');
  }
}

// ── Crons ───────────────────────────────────────────────────────────
/** Diario: recalcula el cerebro (sin IA) de las empresas con redes conectadas. */
export async function cronDiario(svc: SupabaseClient, inicio: number) {
  const { data } = await svc.from('company_meta_pages').select('company_id').eq('active', true);
  const ids = [...new Set((data ?? []).map((x: any) => Number(x.company_id)))];
  let hechas = 0;
  for (const id of ids) {
    if (Date.now() - inicio > 120_000) break;
    try { await calcularCerebro(svc, id); hechas++; } catch (e) { console.error('[inteligencia] diario', id, (e as Error).message); }
  }
  return { empresas: ids.length, hechas };
}

/** Lunes: plan semanal automático para las empresas que usan el Asesor (plan en los últimos 45 días). */
export async function cronSemanal(svc: SupabaseClient) {
  const { data } = await svc.from('growth_plans').select('company_id, tipo, created_at').gte('created_at', new Date(Date.now() - 45 * 86_400_000).toISOString());
  const recientes = new Set((data ?? []).filter((p: any) => p.tipo === 'semanal' && Date.now() - Date.parse(p.created_at) < 5 * 86_400_000).map((p: any) => Number(p.company_id)));
  const ids = [...new Set((data ?? []).map((p: any) => Number(p.company_id)))].filter((id) => !recientes.has(id));
  for (const id of ids) await pedirPlan(svc, id, null, 'semanal', 'automatico');
  return { empresas: ids.length };
}
