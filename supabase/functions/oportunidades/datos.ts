// Motor de Oportunidades IA — repositorios (lecturas con supabase-js).
// Capa de infraestructura de la función `oportunidades`: convierte filas de
// Postgres en las entradas del dominio (_shared/ai/oportunidades*.ts).
// deno-lint-ignore-file no-explicit-any
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { calcularIndices, grupoDe, type Pieza } from '../_shared/ai/contenido.ts';
import { claveGiro } from '../_shared/ai/predictivo.ts';
import { type Categoria, type Pesos, PESOS_INICIALES, validarPesos } from '../_shared/ai/oportunidades.ts';
import { CacheTTL, type EventoProximo } from '../_shared/ai/oportunidadesDeteccion.ts';
import type { CampanaScore, DecisionPrevia, PiezaScore, TendenciaScore } from '../_shared/ai/oportunidadesScore.ts';

/** Fecha local de México (UTC−6, sin horario de verano desde 2022). */
export const fechaMx = (desfaseDias = 0) => new Date(Date.now() - 6 * 3600_000 + desfaseDias * 86_400_000).toISOString().slice(0, 10);
export const sumarDias = (f: string, n: number) => new Date(Date.parse(`${f}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

// Contexto de empresa reutilizado entre trabajos seguidos de la cola (instancia caliente).
const cache = new CacheTTL<any>(5 * 60_000);
export const invalidarEmpresa = (companyId: number) => cache.borrar(`${companyId}:`);

export async function empresa(svc: SupabaseClient, companyId: number) {
  return await cache.obtener(`${companyId}:empresa`, async () => {
    const { data } = await svc.from('companies').select('id, name, industry, industry_other, city, state, active').eq('id', companyId).maybeSingle();
    return data;
  });
}

export async function ajustes(svc: SupabaseClient, companyId: number): Promise<{ ventana_dias: number; auto_generar: boolean }> {
  const { data } = await svc.from('opportunity_settings').select('ventana_dias, auto_generar').eq('company_id', companyId).maybeSingle();
  return { ventana_dias: data?.ventana_dias ?? 15, auto_generar: data?.auto_generar ?? false };
}

/** "Próximas fechas" de la empresa: automáticas (nacionales y de su ciudad, sin ocultas, con relevancia por giro) + por tema. */
export async function eventosProximos(svc: SupabaseClient, companyId: number, hoy: string, horizonte: number): Promise<EventoProximo[]> {
  const emp = await empresa(svc, companyId);
  const hasta = sumarDias(hoy, horizonte);
  const [{ data: nac }, { data: ciu }, { data: ocultos }, { data: temas }] = await Promise.all([
    svc.from('calendar_events').select('id, title, kind, scope, starts_on, ends_on').eq('scope', 'nacional').gte('ends_on', hoy).lte('starts_on', hasta),
    emp?.city && emp?.state
      ? svc.from('calendar_events').select('id, title, kind, scope, starts_on, ends_on').eq('scope', 'ciudad').eq('state', emp.state).ilike('city', emp.city).gte('ends_on', hoy).lte('starts_on', hasta)
      : Promise.resolve({ data: [] as any[] }),
    svc.from('company_event_hidden').select('event_id').eq('company_id', companyId),
    svc.from('company_topic_events').select('id, title, kind, alcance, starts_on, ends_on, starts_time, relevancia, reason')
      .eq('company_id', companyId).is('hidden_at', null).gte('ends_on', hoy).lte('starts_on', hasta),
  ]);
  const sinOcultos = new Set((ocultos ?? []).map((o: any) => o.event_id));
  const automaticos = [...(nac ?? []), ...(ciu ?? [])].filter((e: any) => !sinOcultos.has(e.id));
  const giro = claveGiro(emp?.industry, emp?.industry_other);
  const rel = new Map<number, { relevancia: string; reason: string | null }>();
  if (giro && automaticos.length) {
    const { data } = await svc.from('event_industry_relevance').select('event_id, relevancia, reason').eq('giro', giro).in('event_id', automaticos.map((e: any) => e.id));
    for (const r of data ?? []) rel.set(r.event_id, r);
  }
  return [
    ...automaticos.map((e: any): EventoProximo => ({
      origen: 'calendario', id: e.id, title: e.title, kind: e.kind, scope: e.scope, starts_on: e.starts_on, ends_on: e.ends_on,
      relevancia: (rel.get(e.id)?.relevancia as EventoProximo['relevancia']) ?? null, por_que: rel.get(e.id)?.reason ?? null,
    })),
    ...(temas ?? []).map((e: any): EventoProximo => ({
      origen: 'tema', id: e.id, title: e.title, kind: e.kind, scope: e.alcance, starts_on: e.starts_on, ends_on: e.ends_on,
      starts_time: e.starts_time, relevancia: e.relevancia, por_que: e.reason,
    })),
  ];
}

/** Fórmula activa: la de la empresa si aprobó una; si no, la global. */
export async function formulaActiva(svc: SupabaseClient, companyId: number): Promise<{ id: number | null; version: number; pesos: Pesos; ambito: 'empresa' | 'global' }> {
  const { data } = await svc.from('opportunity_formulas').select('id, company_id, version, weights').eq('status', 'activa')
    .or(`company_id.eq.${companyId},company_id.is.null`);
  const f = (data ?? []).find((x: any) => x.company_id === companyId) ?? (data ?? []).find((x: any) => x.company_id == null);
  const v = f ? validarPesos(f.weights) : null;
  if (!f || !v?.ok) return { id: null, version: 1, pesos: PESOS_INICIALES, ambito: 'global' };
  return { id: f.id, version: f.version, pesos: v.pesos, ambito: f.company_id ? 'empresa' : 'global' };
}

export interface ContextoScore {
  textoMarca: string; campanas: CampanaScore[]; piezas: PiezaScore[]; tendencias: TendenciaScore[];
  decisiones: DecisionPrevia[]; indicePorGrupo: Map<string, { media: number; n: number }>; todasLasPiezas: Pieza[];
}

/** Datos para el motor de relevancia (Fase 4), con caché de 5 minutos por empresa. */
export async function contextoScore(svc: SupabaseClient, companyId: number): Promise<ContextoScore> {
  return await cache.obtener(`${companyId}:score`, async () => {
    const desde = new Date(Date.now() - 120 * 86_400_000).toISOString();
    const [{ data: marca }, { data: conoc }, { data: camps }, { data: pubs }, { data: feats }, { data: trends }, { data: decididas }, { data: outs }] = await Promise.all([
      svc.from('brand_profiles').select('description, audience, goals').eq('company_id', companyId).maybeSingle(),
      svc.from('knowledge_entries').select('title').eq('company_id', companyId).eq('status', 'publicado').is('deleted_at', null).limit(40),
      svc.from('campaigns').select('id, name, objective, start_date, end_date, status').eq('company_id', companyId).order('created_at', { ascending: false }).limit(200),
      svc.from('meta_content_insights').select('channel, media_id, media_type, caption, published_at, metrics').eq('company_id', companyId).gte('published_at', desde).limit(1000),
      svc.from('content_features').select('media_id, tema').eq('company_id', companyId).eq('source', 'propia'),
      svc.from('external_trends').select('title, title_es, score').eq('company_id', companyId).is('hidden_at', null)
        .gte('fetched_at', new Date(Date.now() - 21 * 86_400_000).toISOString()).order('score', { ascending: false }).limit(60),
      svc.from('opportunities').select('id, category, status').eq('company_id', companyId).in('status', ['aprobada', 'programada', 'publicada', 'descartada'])
        .gte('updated_at', new Date(Date.now() - 365 * 86_400_000).toISOString()).limit(500),
      svc.from('generation_outcomes').select('generation_id, indice').eq('company_id', companyId).not('indice', 'is', null).limit(500),
    ]);
    const piezas = (pubs ?? []) as Pieza[];
    const indices = calcularIndices(piezas);
    const tema = new Map((feats ?? []).map((f: any) => [f.media_id, f.tema]));
    const porGrupo = new Map<string, number[]>();
    for (const p of piezas) {
      const i = indices.get(p.media_id)?.indice;
      if (i == null) continue;
      const k = `${p.channel}|${grupoDe(p)}`;
      porGrupo.set(k, [...(porGrupo.get(k) ?? []), i]);
    }
    // Índice real de oportunidades publicadas (generation_outcomes → content_generations.opportunity_id).
    const indicePorOpp = new Map<number, number>();
    if ((outs ?? []).length) {
      const { data: gens } = await svc.from('content_generations').select('id, opportunity_id').in('id', outs!.map((o: any) => o.generation_id)).not('opportunity_id', 'is', null);
      const genOpp = new Map((gens ?? []).map((g: any) => [g.id, g.opportunity_id]));
      for (const o of outs ?? []) { const opp = genOpp.get(o.generation_id); if (opp) indicePorOpp.set(opp, o.indice); }
    }
    return {
      textoMarca: [marca?.description, marca?.audience, marca?.goals, ...(conoc ?? []).map((k: any) => k.title)].filter(Boolean).join('\n'),
      campanas: (camps ?? []) as CampanaScore[],
      piezas: piezas.map((p) => ({ caption: p.caption ?? null, indice: indices.get(p.media_id)?.indice ?? null, tema: tema.get(p.media_id) ?? null })),
      tendencias: (trends ?? []).map((t: any) => ({ titulo: String(t.title_es || t.title || ''), score: t.score })).filter((t: TendenciaScore) => t.titulo),
      decisiones: (decididas ?? []).map((d: any) => ({ category: d.category as Categoria, status: d.status, indice: indicePorOpp.get(d.id) ?? null })),
      indicePorGrupo: new Map([...porGrupo].map(([k, xs]) => [k, { media: xs.reduce((a, b) => a + b, 0) / xs.length, n: xs.length }])),
      todasLasPiezas: piezas,
    };
  });
}

/** Bitácora de decisiones humanas (audit_log, v3). */
export async function auditar(svc: SupabaseClient, companyId: number, actor: string | null, accion: string, tipo: string, id: number | string, detalles: Record<string, unknown> = {}) {
  const { error } = await svc.from('audit_log').insert({ actor_id: actor, company_id: companyId, action: accion, target_type: tipo, target_id: String(id), details: detalles });
  if (error) console.warn(JSON.stringify({ fn: 'oportunidades', evento: 'auditoria_fallida', accion, error: error.message }));
}

/** Log estructurado (observabilidad): una línea JSON por evento. */
export function log(evento: string, datos: Record<string, unknown> = {}, nivel: 'info' | 'warn' | 'error' = 'info') {
  const linea = JSON.stringify({ fn: 'oportunidades', evento, ...datos });
  if (nivel === 'error') console.error(linea); else if (nivel === 'warn') console.warn(linea); else console.log(linea);
}
