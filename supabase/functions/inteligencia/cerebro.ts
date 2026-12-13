// 🧠 Cerebro de la empresa (RFC-006 fase 2): junta lo que MAHP ya sabe y
// calcula memoria, Growth Score y Brand Score con código (sin IA).
// deno-lint-ignore-file no-explicit-any
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  brandScore, type Cerebro, esHistoria, growthScore, mediana, type MetricaCuenta, memoriaDe, type Post, seguidoresHace28,
} from '../_shared/ai/cerebro.ts';
import { textoMarca } from '../_shared/ai/contenidoIA.ts';
import { empresa, fechaMx } from './comun.ts';

const CACHE_MS = 3 * 3600_000;

export interface Resultado { cerebro: Cerebro; fila: { memoria: any; growth: any; brand: any; computed_at: string } }

export async function calcularCerebro(svc: SupabaseClient, companyId: number): Promise<Resultado> {
  const e = await empresa(svc, companyId);
  const hoy = fechaMx(), en30 = fechaMx(30), en14 = fechaMx(14);
  const hace = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
  const [
    { data: marca }, { data: paginas }, { data: posts }, { data: seguidores }, { data: tags }, { data: emerg }, { data: feed },
    { data: opps }, { data: run }, { data: nac }, { data: ciu }, { data: temas }, { data: ocultos }, { data: camps }, { data: acts },
    { data: invest }, { data: audit }, { data: pos }, { count: logos }, { count: convTotal }, { count: convAtendidas }, { data: bench },
  ] = await Promise.all([
    svc.from('brand_profiles').select('*').eq('company_id', companyId).maybeSingle(),
    svc.from('company_meta_pages').select('channel').eq('company_id', companyId).eq('active', true),
    svc.from('meta_content_insights').select('channel, media_type, caption, published_at, metrics').eq('company_id', companyId)
      .gte('published_at', hace(120)).order('published_at', { ascending: false }).limit(500),
    svc.from('meta_insights_daily').select('channel, metric, date, value').eq('company_id', companyId)
      .in('metric', ['followers_count', 'follower_count', 'page_follows']).eq('breakdown', '')
      .gte('date', fechaMx(-70)).order('date'),
    svc.from('hashtag_recommendations').select('tag, score, oportunidad, motivo').eq('company_id', companyId).order('score', { ascending: false }).limit(8),
    svc.from('hashtag_emerging_alerts').select('tag, velocidad, confianza').eq('company_id', companyId).gte('detected_at', hace(21)).order('detected_at', { ascending: false }).limit(6),
    svc.from('hashtag_opportunity_feed').select('tema, formato, idea, confianza, semana').eq('company_id', companyId).order('semana', { ascending: false }).limit(6),
    svc.from('opportunities').select('title, starts_on, score, category').eq('company_id', companyId).gte('ends_on', hoy).not('score', 'is', null)
      .order('score', { ascending: false }).limit(5),
    svc.from('predictive_runs').select('id').eq('company_id', companyId).eq('status', 'lista').order('run_date', { ascending: false }).limit(1).maybeSingle(),
    svc.from('calendar_events').select('id, title, starts_on').eq('scope', 'nacional').gte('ends_on', hoy).lte('starts_on', en30),
    e.city && e.state
      ? svc.from('calendar_events').select('id, title, starts_on').eq('scope', 'ciudad').eq('state', e.state).ilike('city', e.city).gte('ends_on', hoy).lte('starts_on', en30)
      : Promise.resolve({ data: [] as any[] }),
    svc.from('company_topic_events').select('title, starts_on').eq('company_id', companyId).is('hidden_at', null).gte('ends_on', hoy).lte('starts_on', en30),
    svc.from('company_event_hidden').select('event_id').eq('company_id', companyId),
    svc.from('campaigns').select('name, objective, start_date, end_date').eq('company_id', companyId).eq('status', 'activa').order('created_at', { ascending: false }).limit(8),
    svc.from('actividades').select('titulo, fecha, canal').eq('company_id', companyId).gte('fecha', hoy).lte('fecha', en14).order('fecha').limit(30),
    svc.from('campaign_research').select('secciones').eq('company_id', companyId).eq('status', 'lista').order('created_at', { ascending: false }).limit(1).maybeSingle(),
    svc.from('brand_audits').select('informe, brand_score, created_at').eq('company_id', companyId).eq('status', 'lista').order('created_at', { ascending: false }).limit(1).maybeSingle(),
    svc.from('positioning_reports').select('metricas, informe, created_at').eq('company_id', companyId).eq('status', 'lista').order('created_at', { ascending: false }).limit(1).maybeSingle(),
    svc.from('content_assets').select('id', { count: 'exact', head: true }).eq('company_id', companyId).eq('purpose', 'marca').is('deleted_at', null).like('mime_type', 'image/%'),
    svc.from('conversations').select('id', { count: 'exact', head: true }).eq('company_id', companyId).gte('last_message_at', hace(30)),
    svc.from('conversations').select('id', { count: 'exact', head: true }).eq('company_id', companyId).gte('last_message_at', hace(30)).neq('status', 'nuevo'),
    e.industry ? svc.rpc('industry_benchmark', { p_industry: e.industry }) : Promise.resolve({ data: null }),
  ]);

  const { data: ideas } = run
    ? await svc.from('predictive_ideas').select('title, formato, red, score, apoyo').eq('run_id', run.id).order('rank').limit(6)
    : { data: [] as any[] };

  const hayRedes = (paginas ?? []).length > 0;
  const lista = ((posts ?? []) as Post[]).filter((p) => !esHistoria(p));
  const memoria = memoriaDe(lista);

  const seg = seguidoresHace28((seguidores ?? []).map((s: any) => ({ channel: s.channel, metric: s.metric, date: s.date, value: Number(s.value) })));

  const metricas: MetricaCuenta[] = Array.isArray(pos?.metricas) ? pos!.metricas : [];
  const propia = metricas.find((m) => m.tipo === 'propia' && !m.error);
  const rivales = metricas.filter((m) => m.tipo !== 'propia' && !m.error && m.seguidores !== null).map((m) => Number(m.seguidores));
  const growth = growthScore({
    hayRedes, memoria, posts: lista, seguidores: seg.serie, seguidoresEstimado: seg.estimado,
    shareEngagement: propia ? propia.share_engagement : null,
    cuentasComparadas: metricas.filter((m) => !m.error).length,
    seguidoresPropios: propia?.seguidores ?? null,
    medianaSeguidoresCompetencia: rivales.length ? mediana(rivales) : null,
  });
  const benchmark = bench && typeof bench === 'object' ? bench as any : null;
  const brand = brandScore({
    marca, memoria, hayRedes, conversaciones: { total: convTotal ?? 0, atendidas: convAtendidas ?? 0 },
    tieneLogo: (logos ?? 0) > 0, benchmarkMediana: benchmark?.mediana ?? null,
  });

  const fuera = new Set((ocultos ?? []).map((o: any) => o.event_id));
  const fechas = [...(nac ?? []), ...(ciu ?? [])].filter((x: any) => !fuera.has(x.id)).map((x: any) => ({ titulo: x.title, inicio: x.starts_on }))
    .concat((temas ?? []).map((x: any) => ({ titulo: x.title, inicio: x.starts_on })))
    .sort((a, b) => a.inicio.localeCompare(b.inicio)).slice(0, 15);
  const ultimaSemanaFeed = feed?.[0]?.semana;
  const secciones = Array.isArray(invest?.secciones) ? invest!.secciones : [];
  const conclusiones = secciones.find((s: any) => /Conclusiones|Aplicaci/i.test(s?.titulo ?? ''))?.markdown ?? null;

  const cerebro: Cerebro = {
    negocio: { nombre: e.nombre, giro: e.giro, ciudad: e.ciudad },
    marca: textoMarca(marca),
    memoria: memoria.total ? memoria : null,
    growth,
    auditoria: audit?.informe ? { resumen: [audit.informe.resumen, audit.informe.propuesta_valor && `Propuesta de valor: ${audit.informe.propuesta_valor}`,
      audit.informe.foda?.debilidades?.length && `Debilidades: ${audit.informe.foda.debilidades.join('; ')}`,
      audit.informe.pilares?.length && `Pilares: ${audit.informe.pilares.map((p: any) => p.nombre).join(', ')}`].filter(Boolean).join('\n'),
      brand_score: audit.brand_score ?? null, fecha: String(audit.created_at).slice(0, 10) } : null,
    competencia: pos ? { metricas, resumen: [pos.informe?.resumen, pos.informe?.oportunidades?.length && `Oportunidades: ${pos.informe.oportunidades.join('; ')}`,
      pos.informe?.segmentos?.length && `Segmentos poco atendidos: ${pos.informe.segmentos.join('; ')}`].filter(Boolean).join('\n') || null,
      fecha: String(pos.created_at).slice(0, 10) } : null,
    hashtags: (tags ?? []).map((h: any) => ({ tag: h.tag, score: h.score, oportunidad: h.oportunidad ?? null, motivo: h.motivo ?? null })),
    emergentes: (emerg ?? []).map((h: any) => ({ tag: h.tag, velocidad: h.velocidad, confianza: h.confianza })),
    feed: (feed ?? []).filter((f: any) => f.semana === ultimaSemanaFeed).map((f: any) => ({ tema: f.tema, formato: f.formato, idea: f.idea, confianza: f.confianza })),
    oportunidades: (opps ?? []).map((o: any) => ({ titulo: o.title, fecha: o.starts_on, score: o.score, razon: o.category })),
    ideas: (ideas ?? []).map((i: any) => ({ titulo: i.title, formato: i.formato, red: i.red, score: i.score, apoyo: i.apoyo })),
    fechas,
    campanias: (camps ?? []).map((c: any) => ({ nombre: c.name, objetivo: c.objective, inicio: c.start_date, fin: c.end_date })),
    calendario: (acts ?? []).map((a: any) => ({ titulo: a.titulo, fecha: a.fecha, canal: a.canal })),
    investigacion: conclusiones,
    giro_benchmark: benchmark ? { empresas: Number(benchmark.empresas), mediana: Number(benchmark.mediana), formatos: benchmark.formatos ?? [] } : null,
  };

  const fila = {
    memoria: { ...memoria, giro: cerebro.giro_benchmark, hay_redes: hayRedes },
    growth, brand, computed_at: new Date().toISOString(),
  };
  await Promise.all([
    svc.from('company_brain').upsert({ company_id: companyId, ...fila }, { onConflict: 'company_id' }),
    svc.from('growth_scores').upsert({ company_id: companyId, fecha: hoy, score: growth.score, componentes: growth.componentes }, { onConflict: 'company_id,fecha' }),
  ]);
  return { cerebro, fila };
}

/** Cerebro guardado si es reciente; si no, lo recalcula. */
export async function cerebroVigente(svc: SupabaseClient, companyId: number, forzar = false) {
  if (!forzar) {
    const { data } = await svc.from('company_brain').select('*').eq('company_id', companyId).maybeSingle();
    if (data && Date.now() - Date.parse(data.computed_at) < CACHE_MS) return { fila: data, cerebro: null as Cerebro | null };
  }
  const r = await calcularCerebro(svc, companyId);
  return { fila: { company_id: companyId, ...r.fila }, cerebro: r.cerebro };
}
