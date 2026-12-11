// Campañas con IA (v60 → v61): investigación de mercado, sugerencias y
// prompt estratégico para "Nueva campaña".
//
// v61 (PO 2026-12-09): las sugerencias salen de una investigación de mercado
// (prompt del PO adaptado al giro y la ciudad) con búsqueda web y fuentes
// verificadas. Se genera por pasos en segundo plano (8 secciones + resumen):
// cada paso es una invocación que, al terminar, llama a la siguiente con la
// service role. No vence; se puede renovar una vez cada 30 días (PO).
//   - 'investigar' → crea la investigación y arranca el paso 1.
//   - 'continuar' { id } → siguiente paso (interno; o el admin, si se atoró).
//
// Con la sesión del usuario (company_admin, director o super_admin, los que crean
// campañas): { company_id?, action }
//   - 'sugerir' → 3 a 5 ideas de campaña según el giro (o la categoría
//       escrita con "Otro"), la ciudad, la fecha actual, los eventos de los
//       próximos 60 días, la "Información para la IA" y las campañas que ya
//       tiene (para no repetirlas).
//   - 'prompt' { sugerencia } → prompt estratégico completo en Markdown con
//       la estructura del PO (7 secciones). Si falta una sección se pide una
//       corrección (un reintento).
// No guarda nada: la campaña se crea solo con "Crear campaña" en la página.
// Mismo patrón que el resto del motor de IA: Claude (AnthropicProvider),
// modelo de la empresa y presupuesto diario con SupabaseLedger (use_case
// 'campanas'). Se despliega con --no-verify-jwt; la autorización se valida aquí.
// deno-lint-ignore-file no-explicit-any
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { AnthropicProvider } from '../_shared/ai/anthropic.ts';
import { SupabaseLedger } from '../_shared/ai/ledger.ts';
import { costoMaximoUsd, costoUsd } from '../_shared/ai/models.ts';
import { COSTO_BUSQUEDA_USD } from '../_shared/ai/predictivo.ts';
import { escaparDatos, estimarTokens } from '../_shared/ai/context.ts';
import { GIROS } from '../_shared/ai/inspiracion.ts';
import {
  type CampanaInvestigada, contextoPrevio, ESQUEMA_RESUMEN, ESQUEMA_SUGERENCIAS, PASOS_INVESTIGACION, RENOVAR_CADA_DIAS, type Seccion,
  seccionesInvestigacion, SISTEMA_PROMPT, SISTEMA_RESUMEN, SISTEMA_SUGERENCIAS, sistemaInvestigacion, type Sugerencia, sugerenciaDeEntrada,
  validarPrompt, validarResumen, validarSugerencias, verificarFuentes, idiomaDeEmpresa, lineasEnIngles, sistemaTraduccion, validarTraduccion,
} from '../_shared/ai/campaniasIA.ts';
import { esNivel, esObjetivo, normalizarObjetivoTexto, objetivoDeTexto, recomendar, textoEstrategia, textoRecomendaciones, tipoDeGiro } from '../_shared/ai/estrategias.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };
const ATORADA_MS = 6 * 60_000;     // sin avance en 6 min: se puede reanudar

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANTHROPIC_KEY = Deno.env.get('ANTHROPIC_API_KEY') ?? '';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

const fechaMx = (dias = 0) => new Date(Date.now() - 6 * 3600_000 + dias * 86_400_000).toISOString().slice(0, 10);

type Resultado =
  | { error: string; status: number; costo?: number }
  | { texto: string; fuentes: { url: string; title: string }[]; costo: number };

async function llamar(
  svc: SupabaseClient, companyId: number, userId: string | null, sistema: string, contenido: string,
  o: { esquema?: unknown; maxSalida: number; timeoutMs: number; web?: { maxUses: number; city?: string | null; region?: string | null } },
): Promise<Resultado> {
  const ledger = new SupabaseLedger(svc);
  const limites = await ledger.limits(companyId);
  if (!limites || limites.suspended) return { error: 'La IA está suspendida para esta empresa.', status: 503 };
  const modelo = limites.defaultModel;
  const extra = o.web ? o.web.maxUses * COSTO_BUSQUEDA_USD : 0;
  const reserva = await ledger.reserve({
    companyId, useCase: 'campanas', modelId: modelo.modelId, userId,
    estCostUsd: costoMaximoUsd(modelo, estimarTokens(sistema + contenido) * (o.web ? 4 : 1), o.maxSalida + modelo.reasoningAllowance) + extra,
  });
  if (reserva.usageId === null) return { error: 'Se agotó el presupuesto de IA de hoy.', status: 402 };
  const res = await new AnthropicProvider(ANTHROPIC_KEY, { timeoutMs: o.timeoutMs, maxRetries: 0 }).complete({
    model: modelo, system: sistema, messages: [{ role: 'user', content: contenido }],
    maxOutputTokens: o.maxSalida, ...(o.esquema ? { jsonSchema: o.esquema as Record<string, unknown> } : {}),
    ...(o.web ? { webSearch: o.web } : {}),
  });
  const extraReal = (res.webSearches ?? 0) * COSTO_BUSQUEDA_USD;
  await ledger.settle({
    usageId: reserva.usageId, inputTokens: res.inputTokens, outputTokens: res.outputTokens, latencyMs: res.latencyMs,
    status: res.ok ? 'liquidada' : 'fallida', errorKind: res.error?.kind ?? null, extraCostUsd: extraReal,
  });
  const costo = costoUsd(modelo, res.inputTokens, res.outputTokens) + extraReal;
  if (!res.ok) {
    console.error('[campanas-ia] proveedor', res.error?.kind, res.error?.detail);
    const tiempo = res.error?.kind === 'timeout';
    return { error: tiempo ? 'La IA tardó demasiado. Intenta de nuevo.' : 'No se pudo generar ahora. Intenta más tarde.', status: tiempo ? 504 : 502, costo };
  }
  return { texto: res.text, fuentes: res.sources ?? [], costo };
}

/** Lo que la IA sabe del negocio: solo datos que el negocio registró. */
async function datosNegocio(svc: SupabaseClient, companyId: number) {
  const hoy = fechaMx(), hasta = fechaMx(60);
  const { data: e } = await svc.from('companies').select('name, industry, industry_other, city, state').eq('id', companyId).maybeSingle();
  const [{ data: conocimiento }, { data: nac }, { data: ciu }, { data: ocultos }, { data: campanas }, { data: redes }] = await Promise.all([
    svc.from('knowledge_entries').select('kind, title, body').eq('company_id', companyId).eq('status', 'publicado')
      .is('deleted_at', null).order('updated_at', { ascending: false }).limit(25),
    svc.from('calendar_events').select('id, title, starts_on, ends_on').eq('scope', 'nacional').gte('ends_on', hoy).lte('starts_on', hasta),
    e?.city && e?.state
      ? svc.from('calendar_events').select('id, title, starts_on, ends_on').eq('scope', 'ciudad').eq('state', e.state).ilike('city', e.city).gte('ends_on', hoy).lte('starts_on', hasta)
      : Promise.resolve({ data: [] as any[] }),
    svc.from('company_event_hidden').select('event_id').eq('company_id', companyId),
    svc.from('campaigns').select('name').eq('company_id', companyId).order('created_at', { ascending: false }).limit(15),
    svc.from('company_meta_pages').select('channel').eq('company_id', companyId).eq('active', true),
  ]);
  const fuera = new Set((ocultos ?? []).map((o: any) => o.event_id));
  const eventos = [...(nac ?? []), ...(ciu ?? [])].filter((x: any) => !fuera.has(x.id))
    .sort((a: any, b: any) => a.starts_on.localeCompare(b.starts_on)).slice(0, 15);
  const canales = [...new Set((redes ?? []).map((r: any) => r.channel))];
  const plataformas = canales.length
    ? canales.map((c) => (c === 'instagram' ? 'Instagram' : c === 'facebook' ? 'Facebook' : c)).sort().join(' y ')
    : 'Instagram y Facebook';
  const giro = e?.industry === 'otro' && e?.industry_other ? e.industry_other : (e?.industry ? GIROS[e.industry] ?? e.industry : null);
  const fecha = new Date().toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Mexico_City' });
  const texto = [
    `<negocio>\nNombre: ${escaparDatos(e?.name ?? '[nombre del negocio]')}\nGiro: ${escaparDatos(giro ?? 'sin definir')}\nCiudad: ${escaparDatos(e?.city ? `${e.city}, ${e.state ?? ''}` : 'sin definir')}\nPlataformas: ${plataformas}\nFecha actual: ${fecha}\n</negocio>`,
    `<informacion_del_negocio>\n${(conocimiento ?? []).map((k: any) => `- (${k.kind}) ${escaparDatos(k.title)}: ${escaparDatos(String(k.body).replace(/\s+/g, ' ').slice(0, 300))}`).join('\n').slice(0, 6000) || '(sin información registrada)'}\n</informacion_del_negocio>`,
    `<eventos_proximos>\n${eventos.map((x: any) => `- ${escaparDatos(x.title)} (${x.starts_on} a ${x.ends_on})`).join('\n') || '(sin eventos registrados)'}\n</eventos_proximos>`,
    `<campanas_que_ya_tiene>\n${(campanas ?? []).map((c: any) => `- ${escaparDatos(c.name)}`).join('\n') || '(ninguna)'}\n</campanas_que_ya_tiene>`,
  ].join('\n');
  return {
    giro, texto, ciudad: e?.city ? `${e.city}${e.state ? `, ${e.state}` : ''}` : null, city: e?.city ?? null, state: e?.state ?? null,
    // v62: para el motor de estrategias de restaurantes
    tipo: tipoDeGiro(e?.industry ?? null, e?.industry_other ?? null), hoy,
    eventos: eventos.map((x: any) => ({ titulo: String(x.title), inicia: String(x.starts_on) })),
  };
}

// ── Investigación de mercado (v61) ─────────────────────────────────
const diasDesde = (iso: string) => (Date.now() - Date.parse(iso)) / 86_400_000;

async function ultimaInvestigacion(svc: SupabaseClient, companyId: number) {
  const { data } = await svc.from('campaign_research').select('*').eq('company_id', companyId)
    .order('created_at', { ascending: false }).limit(5);
  return { ultima: data?.[0] ?? null, lista: (data ?? []).find((r: any) => r.status === 'lista') ?? null };
}

async function investigar(svc: SupabaseClient, companyId: number, userId: string) {
  const d = await datosNegocio(svc, companyId);
  if (!d.giro) return json({ error: 'Primero elige el giro de tu negocio (en Inspiración → Hashtags o en Contenido Predictivo).' }, 400);
  const { ultima, lista } = await ultimaInvestigacion(svc, companyId);
  if (ultima?.status === 'generando' && Date.now() - Date.parse(ultima.updated_at) < ATORADA_MS) return json({ id: ultima.id, en_curso: true });
  if (lista && diasDesde(lista.created_at) < RENOVAR_CADA_DIAS) {
    const cuando = new Date(Date.parse(lista.created_at) + RENOVAR_CADA_DIAS * 86_400_000)
      .toLocaleDateString('es-MX', { day: 'numeric', month: 'long', timeZone: 'America/Mexico_City' });
    return json({ error: `La investigación se puede renovar una vez cada 30 días. Podrás renovarla el ${cuando}.` }, 429);
  }
  if (ultima?.status === 'generando') await svc.from('campaign_research').update({ status: 'error', error: 'Se reemplazó por una nueva.' }).eq('id', ultima.id);
  const { data: fila, error } = await svc.from('campaign_research').insert({
    company_id: companyId, giro: d.giro, ciudad: d.ciudad ?? 'México', total: PASOS_INVESTIGACION, created_by: userId,
  }).select('id').single();
  if (error) return json({ error: 'No se pudo iniciar la investigación.' }, 500);
  EdgeRuntime.waitUntil(avanzar(svc, fila.id));
  return json({ id: fila.id });
}

/** Ejecuta el siguiente paso de una investigación y encadena el que sigue. */
async function avanzar(svc: SupabaseClient, id: number) {
  const { data: r } = await svc.from('campaign_research').select('*').eq('id', id).maybeSingle();
  if (!r || r.status !== 'generando' || r.paso >= r.total) return;
  const n = r.paso + 1;
  // Se reserva el paso: si otra invocación ya lo está haciendo (y no se atoró), se sale.
  const atorada = new Date(Date.now() - ATORADA_MS).toISOString();
  const { data: tomada } = await svc.from('campaign_research').update({ trabajando: n, updated_at: new Date().toISOString() })
    .eq('id', id).eq('paso', r.paso).eq('status', 'generando').or(`trabajando.is.null,updated_at.lt.${atorada}`).select('id');
  if (!tomada?.length) return;

  let costo = 0, fallo: string | null = null;
  const secciones: Seccion[] = Array.isArray(r.secciones) ? r.secciones : [];
  let resumen: CampanaInvestigada[] | null = null;
  try {
    const d = await datosNegocio(svc, r.company_id);
    const ctx = { giro: r.giro ?? d.giro ?? 'negocios locales', ciudad: r.ciudad ?? 'México', anioSiguiente: new Date().getUTCFullYear() + 1, idioma: idiomaDeEmpresa() };
    for (let intento = 0; intento < 2; intento++) {
      if (n <= 8) {
        const sec = seccionesInvestigacion(ctx)[n - 1];
        const contenido = `${d.texto}\n<secciones_anteriores>\n${escaparDatos(contextoPrevio(secciones)) || '(ninguna)'}\n</secciones_anteriores>\n<seccion_a_escribir>\n## ${sec.titulo}\n${sec.pide}\n</seccion_a_escribir>`;
        // En el reintento: más espacio y la petición de ser más breve (la 1.ª vez se pudo cortar por largo).
        const corregir = intento ? '\n<correccion>Tu respuesta anterior quedó incompleta por larga. Sé más breve: tablas compactas y viñetas cortas.</correccion>' : '';
        const res = await llamar(svc, r.company_id, r.created_by, sistemaInvestigacion(ctx), contenido + corregir,
          { maxSalida: Math.round(sec.maxSalida * (intento ? 1.6 : 1)), timeoutMs: 120_000, web: { maxUses: sec.busquedas, city: d.city, region: d.state } });
        costo += res.costo ?? 0;
        if ('error' in res) { fallo = `${sec.titulo}: ${res.error}`; if (res.status === 402 || res.status === 503) break; continue; }
        // Se aceptan las fuentes de esta búsqueda y las ya verificadas en secciones anteriores.
        const v = verificarFuentes(res.texto, [...res.fuentes, ...secciones.flatMap((s) => s.fuentes ?? [])]);
        if (v.markdown.length < 200) { fallo = `${sec.titulo}: la IA entregó una sección vacía.`; continue; }
        const markdown = v.markdown.startsWith('## ') ? v.markdown : `## ${sec.titulo}\n\n${v.markdown}`;
        // Si quedó texto en otro idioma (citas de fuentes en inglés), se traduce (PO 2026-12-09).
        const t = await alIdioma(svc, r.company_id, r.created_by, markdown, sec.maxSalida);
        costo += t.costo;
        secciones.push({ n, titulo: sec.titulo, markdown: t.markdown, fuentes: v.citadas, quitadas: v.quitadas, traducida: t.traducida });
        fallo = null;
        break;
      } else {
        const citadas = secciones.flatMap((s) => s.fuentes);
        const conclusiones = secciones.find((s) => s.n === 8)?.markdown ?? '';
        const contenido = `<investigacion>\n${escaparDatos(conclusiones)}\n\n${escaparDatos(contextoPrevio(secciones.filter((s) => [2, 4].includes(s.n)), 3000, 6000))}\n</investigacion>`;
        const res = await llamar(svc, r.company_id, r.created_by, SISTEMA_RESUMEN, contenido, { esquema: ESQUEMA_RESUMEN, maxSalida: 2500, timeoutMs: 90_000 });
        costo += res.costo ?? 0;
        if ('error' in res) { fallo = res.error; if (res.status === 402 || res.status === 503) break; continue; }
        resumen = validarResumen(res.texto, citadas) ?? [];
        fallo = null;
        break;
      }
    }
  } catch (e) {
    fallo = 'No se pudo completar la investigación.';
    console.error('[campanas-ia] paso', id, n, (e as Error).message);
  }

  const ahora = new Date().toISOString();
  if (fallo) {
    await svc.from('campaign_research').update({ status: 'error', error: fallo, trabajando: null, cost_usd: Number(r.cost_usd) + costo, updated_at: ahora }).eq('id', id);
    return;
  }
  const fin = n >= r.total;
  await svc.from('campaign_research').update({
    paso: n, trabajando: null, secciones, cost_usd: Number(r.cost_usd) + costo, updated_at: ahora,
    ...(fin ? { status: 'lista', resumen: resumen ?? [], completed_at: ahora } : {}),
  }).eq('id', id);
  if (!fin) {
    // Siguiente paso en otra invocación (cada una tiene su propio tiempo máximo).
    try {
      await fetch(`${SUPABASE_URL}/functions/v1/campanas-ia`, {
        method: 'POST', headers: { Authorization: `Bearer ${SERVICE_ROLE}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'continuar', id }), signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      console.warn('[campanas-ia] encadenar', id, (e as Error).message);   // el navegador puede reanudarla
    }
  }
}

/**
 * Traduce al idioma de la empresa una sección que quedó con texto en otro
 * idioma. Si la traducción falla o cambia enlaces, se conserva el original.
 */
async function alIdioma(svc: SupabaseClient, companyId: number, userId: string | null, markdown: string, maxSalida: number) {
  if (!lineasEnIngles(markdown)) return { markdown, traducida: false, costo: 0 };
  const res = await llamar(svc, companyId, userId, sistemaTraduccion(idiomaDeEmpresa()),
    `<seccion>
${escaparDatos(markdown)}
</seccion>`, { maxSalida: Math.round(maxSalida * 1.6), timeoutMs: 120_000 });
  const t = 'error' in res ? null : validarTraduccion(markdown, res.texto);
  if (!t) console.warn('[campanas-ia] traducción no aplicada', companyId, 'error' in res ? res.error : 'salida inválida');
  return { markdown: t ?? markdown, traducida: !!t, costo: res.costo ?? 0 };
}

/** Traduce las secciones de una investigación ya hecha (antes de que existiera la regla del idioma). */
async function traducirInvestigacion(svc: SupabaseClient, id: number) {
  const { data: r } = await svc.from('campaign_research').select('*').eq('id', id).maybeSingle();
  if (!r || r.status !== 'lista') return;
  const { data: tomada } = await svc.from('campaign_research').update({ trabajando: -1, updated_at: new Date().toISOString() })
    .eq('id', id).eq('status', 'lista').or(`trabajando.is.null,updated_at.lt.${new Date(Date.now() - ATORADA_MS).toISOString()}`).select('id');
  if (!tomada?.length) return;
  let costo = 0;
  const secciones: Seccion[] = Array.isArray(r.secciones) ? r.secciones : [];
  try {
    const maximos = Object.fromEntries(seccionesInvestigacion({ giro: '', ciudad: '', anioSiguiente: 0 }).map((s, i) => [i + 1, s.maxSalida]));
    // En paralelo: cada sección es una llamada independiente.
    const hechas = await Promise.all(secciones.map(async (s) => {
      if (typeof s.traducida === 'boolean') return s;
      const t = await alIdioma(svc, r.company_id, r.created_by, s.markdown, maximos[s.n] ?? 5000);
      costo += t.costo;
      return { ...s, markdown: t.markdown, traducida: t.traducida || !lineasEnIngles(t.markdown) ? t.traducida : undefined };
    }));
    await svc.from('campaign_research').update({ secciones: hechas, trabajando: null, cost_usd: Number(r.cost_usd) + costo, updated_at: new Date().toISOString() }).eq('id', id);
  } catch (e) {
    console.error('[campanas-ia] traducir', id, (e as Error).message);
    await svc.from('campaign_research').update({ trabajando: null, cost_usd: Number(r.cost_usd) + costo }).eq('id', id);
  }
}

/** Última investigación lista (no vence), para las sugerencias y el prompt. */
async function investigacionVigente(svc: SupabaseClient, companyId: number) {
  const { lista } = await ultimaInvestigacion(svc, companyId);
  return lista;
}

function textoInvestigacion(inv: any, para: 'sugerir' | 'prompt') {
  const secciones: Seccion[] = inv.secciones ?? [];
  const de = (n: number, max: number) => {
    const md = secciones.find((s) => s.n === n)?.markdown ?? '';
    return md.length > max ? `${md.slice(0, max)}…` : md;
  };
  const campanas = (inv.resumen ?? []).map((c: CampanaInvestigada) =>
    `- ${c.nombre} | canal: ${c.canal} | objetivo: ${c.objetivo_comercial} | efectividad #${c.efectividad_rank ?? '—'} | ROI #${c.roi_rank ?? '—'} | ${c.descripcion}`).join('\n');
  return [
    `<campanas_investigadas>\n${escaparDatos(campanas) || '(sin ranking)'}\n</campanas_investigadas>`,
    `<investigacion>\n${escaparDatos(para === 'sugerir' ? `${de(7, 5000)}\n\n${de(5, 2500)}` : `${de(7, 6000)}\n\n${de(3, 2500)}\n\n${de(8, 3000)}`)}\n</investigacion>`,
  ].join('\n');
}

async function sugerir(svc: SupabaseClient, companyId: number, userId: string, body: any) {
  const d = await datosNegocio(svc, companyId);
  if (!d.giro) return json({ error: 'Primero elige el giro de tu negocio (en Inspiración → Hashtags o en Contenido Predictivo).' }, 400);
  const inv = await investigacionVigente(svc, companyId);
  if (!inv) return json({ error: 'Primero genera la investigación de mercado: las sugerencias salen de ella.' }, 409);
  // v62: motor de estrategias del RSIS (solo restaurantes, cafeterías y bares). Sin objetivo
  // elegido se usa "Aumentar ventas"; sin presupuesto, "bajo".
  // Objetivo escrito por el negocio (PO 2026-12-09): el motor usa el objetivo más cercano
  // y la IA recibe el texto exacto como objetivo principal.
  const objetivoTexto = body.objetivo === 'otro' ? normalizarObjetivoTexto(body.objetivo_texto) : null;
  if (body.objetivo === 'otro' && !objetivoTexto) return json({ error: 'Escribe tu objetivo (de 3 a 200 caracteres, sin < > { }).' }, 400);
  const objetivo = objetivoTexto ? objetivoDeTexto(objetivoTexto) : esObjetivo(body.objetivo) ? body.objetivo : 'ventas';
  const presupuesto = esNivel(body.presupuesto) ? body.presupuesto : 'bajo';
  const recs = d.tipo ? recomendar({ objetivo, presupuesto, tipo: d.tipo, contexto: { hoy: d.hoy, eventos: d.eventos } }) : [];
  const motor = recs.length ? `\n${textoRecomendaciones(recs, objetivo, presupuesto)}` : '';
  const especifico = objetivoTexto ? `\n<objetivo_especifico>\n${escaparDatos(objetivoTexto)}\n</objetivo_especifico>` : '';
  const r = await llamar(svc, companyId, userId, SISTEMA_SUGERENCIAS, `${d.texto}\n${textoInvestigacion(inv, 'sugerir')}${motor}${especifico}`,
    { esquema: ESQUEMA_SUGERENCIAS, maxSalida: 2200, timeoutMs: 60_000 });
  if ('error' in r) return json({ error: r.error }, r.status);
  const sugerencias = validarSugerencias(r.texto, inv.resumen ?? [], recs);
  if (!sugerencias) return json({ error: 'La IA no dio sugerencias válidas. Intenta de nuevo.' }, 502);
  return json({ sugerencias, estrategias: recs.map(({ id, nombre, puntuacion, razones }) => ({ id, nombre, puntuacion, razones })), motor: Boolean(d.tipo) });
}

async function prompt(svc: SupabaseClient, companyId: number, userId: string, body: any) {
  const s: Sugerencia | null = sugerenciaDeEntrada(body.sugerencia);
  if (!s) return json({ error: 'Elige una sugerencia.' }, 400);
  const d = await datosNegocio(svc, companyId);
  const inv = await investigacionVigente(svc, companyId);
  const campana = `<campana>\nNombre: ${escaparDatos(s.nombre)}\nObjetivo: ${escaparDatos(s.objetivo)}\nPor qué aplica: ${escaparDatos(s.por_que)}${s.temporada ? `\nTemporada: ${escaparDatos(s.temporada)}` : ''}${s.basada_en ? `\nBasada en (investigación): ${escaparDatos(s.basada_en)}` : ''}${s.canal ? `\nCanal principal: ${escaparDatos(s.canal)}` : ''}${s.estrategia_id && textoEstrategia(s.estrategia_id) ? `\n${textoEstrategia(s.estrategia_id)}` : ''}\n</campana>${inv ? `\n${textoInvestigacion(inv, 'prompt')}` : ''}`;
  let motivo = '';
  for (let intento = 0; intento < 2; intento++) {
    const extra = intento ? `\n<correccion>Tu respuesta anterior se rechazó: ${escaparDatos(motivo)}. Respeta la estructura completa y el largo máximo.</correccion>` : '';
    const r = await llamar(svc, companyId, userId, SISTEMA_PROMPT, `${d.texto}\n${campana}${extra}`, { maxSalida: 5000, timeoutMs: 110_000 });
    if ('error' in r) return json({ error: r.error }, r.status);
    const v = validarPrompt(r.texto);
    if (v.ok) return json({ prompt: v.prompt });
    motivo = v.motivo;
    console.warn('[campanas-ia] prompt rechazado', companyId, motivo);
  }
  return json({ error: 'La IA no logró un prompt con la estructura completa. Intenta de nuevo.' }, 502);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method Not Allowed' }, 405);
  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'No autorizado' }, 401);
  // Encadenado interno de la investigación (solo con la service role).
  if (authHeader === `Bearer ${SERVICE_ROLE}`) {
    const interno = await req.json().catch(() => ({}));
    if (interno.action !== 'continuar' || !(Number(interno.id) > 0)) return json({ error: 'Acción no válida' }, 400);
    EdgeRuntime.waitUntil(avanzar(createClient(SUPABASE_URL, SERVICE_ROLE), Number(interno.id)));
    return json({ ok: true }, 202);
  }
  const supaUser = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authHeader } } });
  const { data: { user } } = await supaUser.auth.getUser();
  if (!user) return json({ error: 'Sesión inválida' }, 401);
  if (!ANTHROPIC_KEY) return json({ error: 'La IA no está configurada' }, 503);

  const body = await req.json().catch(() => ({}));
  const [{ data: rol }, { data: miEmpresa }] = await Promise.all([supaUser.rpc('my_role'), supaUser.rpc('my_company_id')]);
  // Solo quien puede crear campañas (misma regla que la política campaigns_write).
  if (!['company_admin', 'director', 'super_admin'].includes(rol)) return json({ error: 'Solo el administrador o el director de la empresa pueden usar esta herramienta.' }, 403);
  let companyId = miEmpresa;
  if (rol === 'super_admin' && Number(body.company_id) > 0) companyId = Number(body.company_id);
  if (!companyId) return json({ error: 'Tu cuenta no tiene una empresa activa' }, 403);

  const svc = createClient(SUPABASE_URL, SERVICE_ROLE);
  try {
    if (body.action === 'investigar') return await investigar(svc, companyId, user.id);
    if (body.action === 'continuar') {
      // Reanudar una investigación atorada (sin avance en 6 min) o reintentar
      // una que falló, desde el paso donde se quedó (no se repiten las hechas).
      const { data: r } = await svc.from('campaign_research').select('id, status, updated_at').eq('id', Number(body.id)).eq('company_id', companyId).maybeSingle();
      if (!r || !['generando', 'error'].includes(r.status)) return json({ error: 'No hay una investigación para continuar.' }, 404);
      if (r.status === 'generando' && Date.now() - Date.parse(r.updated_at) < ATORADA_MS) return json({ ok: true, en_curso: true });
      await svc.from('campaign_research').update({ status: 'generando', error: null, trabajando: null, updated_at: new Date().toISOString() }).eq('id', r.id);
      EdgeRuntime.waitUntil(avanzar(svc, r.id));
      return json({ ok: true });
    }
    if (body.action === 'traducir') {
      const { data: r } = await svc.from('campaign_research').select('id, status, trabajando, updated_at').eq('id', Number(body.id)).eq('company_id', companyId).maybeSingle();
      if (!r || r.status !== 'lista') return json({ error: 'No hay una investigación lista para traducir.' }, 404);
      if (r.trabajando !== null && Date.now() - Date.parse(r.updated_at) < ATORADA_MS) return json({ ok: true, en_curso: true });
      EdgeRuntime.waitUntil(traducirInvestigacion(svc, r.id));
      return json({ ok: true });
    }
    if (body.action === 'sugerir') return await sugerir(svc, companyId, user.id, body);
    if (body.action === 'prompt') return await prompt(svc, companyId, user.id, body);
  } catch (e) {
    console.error('[campanas-ia]', (e as Error).message);
    return json({ error: 'No se pudo completar. Intenta de nuevo.' }, 500);
  }
  return json({ error: 'Acción no válida' }, 400);
});
