// Adaptador de Claude (Anthropic) para el AI Response Engine.
// La API key vive solo en Supabase Secrets (ANTHROPIC_API_KEY); este
// archivo corre únicamente en Edge Functions, nunca en el navegador.
import Anthropic from 'npm:@anthropic-ai/sdk@1.5.0';
import type { FuenteWeb, LlmProvider, LlmRequest, LlmResult } from './types.ts';

const TIMEOUT_MS = 20_000;
const MAX_CONTINUACIONES = 3;

/**
 * Herramienta de búsqueda web según el modelo: la versión con filtrado
 * dinámico (20260209) solo existe en Opus, Sonnet 5.x, Fable y Mythos;
 * Haiku usa la básica (20250305).
 */
function herramientaBusqueda(modelId: string, w: NonNullable<LlmRequest['webSearch']>) {
  const ubicacion = (w.city || w.region)
    ? { user_location: { type: 'approximate' as const, city: w.city ?? null, region: w.region ?? null, country: 'MX', timezone: 'America/Mexico_City' } }
    : {};
  const nuevo = /opus|sonnet-5|fable|mythos/.test(modelId);
  return nuevo
    ? { type: 'web_search_20260209' as const, name: 'web_search' as const, max_uses: w.maxUses, ...ubicacion }
    : { type: 'web_search_20250305' as const, name: 'web_search' as const, max_uses: w.maxUses, ...ubicacion };
}

export class AnthropicProvider implements LlmProvider {
  private client: Anthropic;

  // timeoutMs: 20 s basta para el Social Hub (respuestas cortas); el
  // calendario genera miles de tokens y necesita más.
  constructor(apiKey: string, opts: { timeoutMs?: number; maxRetries?: number } = {}) {
    // Un reintento (no los 2 por omisión): el webhook corre en segundo
    // plano y cada reintento cuesta tiempo de CPU de la función.
    this.client = new Anthropic({ apiKey, timeout: opts.timeoutMs ?? TIMEOUT_MS, maxRetries: opts.maxRetries ?? 1 });
  }

  async complete(req: LlmRequest): Promise<LlmResult> {
    const inicio = Date.now();
    const vacio = { text: '', inputTokens: 0, outputTokens: 0 };
    try {
      // Sin razonamiento (reasoningAllowance 0) se apaga el thinking:
      // Haiku 5.5 lo permite y para clasificar + redactar 3 oraciones no
      // aporta. Opus 5.5 no permite apagarlo; se usa esfuerzo bajo.
      const pensar = req.model.reasoningAllowance > 0;
      const mensajes: Anthropic.MessageParam[] = req.messages.map((m) => ({ role: m.role, content: m.content }));
      const fuentes: FuenteWeb[] = [];
      let entrada = 0, salida = 0, busquedas = 0, textoAcumulado = '';
      let response: Anthropic.Message;
      // Con búsqueda web el servidor puede pausar el turno (pause_turn): se
      // continúa reenviando lo que ya produjo, hasta MAX_CONTINUACIONES.
      for (let vuelta = 0; ; vuelta++) {
        response = await this.client.messages.create({
          model: req.model.modelId,
          max_tokens: req.maxOutputTokens + req.model.reasoningAllowance,
          system: req.system,
          messages: mensajes,
          ...(pensar ? {} : { thinking: { type: 'disabled' as const } }),
          ...(req.webSearch ? { tools: [herramientaBusqueda(req.model.modelId, req.webSearch)] } : {}),
          output_config: {
            effort: 'low',
            ...(req.jsonSchema && !req.webSearch ? { format: { type: 'json_schema' as const, schema: req.jsonSchema } } : {}),
          },
        });
        entrada += response.usage.input_tokens;
        salida += response.usage.output_tokens;
        busquedas += response.usage.server_tool_use?.web_search_requests ?? 0;
        for (const b of response.content) {
          if (b.type === 'text') textoAcumulado += b.text;
          if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) {
            for (const r of b.content) fuentes.push({ url: r.url, title: r.title });
          }
        }
        if (response.stop_reason !== 'pause_turn' || vuelta >= MAX_CONTINUACIONES) break;
        mensajes.push({ role: 'assistant', content: response.content });
      }

      const base = {
        inputTokens: entrada,
        outputTokens: salida,
        latencyMs: Date.now() - inicio,
        ...(req.webSearch ? { sources: fuentes, webSearches: busquedas } : {}),
      };
      const texto = textoAcumulado;

      if (response.stop_reason === 'refusal') {
        return { ok: false, text: '', ...base, error: { kind: 'refusal', detail: response.stop_details?.category ?? 'sin categoría' } };
      }
      if (response.stop_reason === 'max_tokens') {
        return { ok: false, text: texto, ...base, error: { kind: 'bad_output', detail: 'respuesta cortada por max_tokens' } };
      }
      return { ok: true, text: texto, ...base };
    } catch (err) {
      const latencyMs = Date.now() - inicio;
      // Más específico primero (ver error-codes del SDK).
      if (err instanceof Anthropic.APIConnectionTimeoutError) {
        return { ok: false, ...vacio, latencyMs, error: { kind: 'timeout', detail: 'tiempo de espera agotado' } };
      }
      if (err instanceof Anthropic.RateLimitError) {
        return { ok: false, ...vacio, latencyMs, error: { kind: 'rate_limit', detail: '429' } };
      }
      if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
        return { ok: false, ...vacio, latencyMs, error: { kind: 'auth', detail: String(err.status) } };
      }
      if (err instanceof Anthropic.APIError) {
        return { ok: false, ...vacio, latencyMs, error: { kind: 'provider', detail: `${err.status ?? 'red'} ${err.message}`.slice(0, 300) } };
      }
      return { ok: false, ...vacio, latencyMs, error: { kind: 'provider', detail: String(err).slice(0, 300) } };
    }
  }
}
