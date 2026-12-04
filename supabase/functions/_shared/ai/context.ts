// Recorte de contexto y nivel 0 de la escalera de costo (MPS-002-004
// §3). Todo aquí es determinista: se aplica por código, no depende de
// que el modelo obedezca.

/** Mensajes que no ameritan llamar al modelo: acuses, emojis, risas. */
const TRIVIALES = new Set([
  'ok', 'oki', 'okey', 'okay', 'va', 'vale', 'sale', 'si', 'no', 'listo', 'perfecto',
  'gracias', 'muchas gracias', 'mil gracias', 'ty', 'thanks', 'bien', 'excelente',
  'jaja', 'jajaja', 'jajajaja', 'jeje', 'xd', 'hola', 'buenas',
]);

// Palabras de un saludo, con las letras repetidas ya reducidas ("holaaa" → "hola").
const PALABRAS_SALUDO = new Set([
  'hola', 'ola', 'holi', 'holis', 'buen', 'buena', 'buenas', 'bueno', 'buenos',
  'dia', 'dias', 'tarde', 'tardes', 'noche', 'noches', 'que', 'tal', 'saludos', 'hey', 'hi', 'helo',
]);

export function normalizar(texto: string): string {
  return texto
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')   // acentos
    .replace(/\p{Extended_Pictographic}|\p{Emoji_Modifier}|‍|️/gu, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * true si el mensaje no necesita IA. "hola" sí es trivial: un saludo
 * solo no contiene una pregunta; la clasificación y la sugerencia
 * llegan con el siguiente mensaje del cliente.
 */
export function esTrivial(texto: string): boolean {
  const n = normalizar(texto);
  if (!n) return true;                       // solo emojis / signos
  if (TRIVIALES.has(n)) return true;
  // "jajajajaja", "okkk", "siii"
  if (/^(ja|je|ji)+$/.test(n.replace(/\s/g, ''))) return true;
  if (/^(o+k+|s+i+|n+o+|v+a+)$/.test(n)) return true;
  // Saludo solo: antes llegaba al modelo, no citaba fuentes y se
  // transfería a una persona (PO, 2026-12-01).
  if (esSaludo(texto)) return true;
  return false;
}

function palabrasSaludo(texto: string): string[] {
  const n = normalizar(texto);
  return n ? n.replace(/(\p{L})\1+/gu, '$1').split(' ') : [];
}

/**
 * true si el mensaje es SOLO un saludo, aunque estire letras:
 * "Holaaa buenos días", "Buen día", "Hola buenas noches", "Hola 👋".
 * En automático se contesta con saludoAutomatico() (PO, 2026-12-01).
 */
export function esSaludo(texto: string): boolean {
  const p = palabrasSaludo(texto);
  return p.length > 0 && p.every((x) => PALABRAS_SALUDO.has(x)) && !p.every((x) => x === 'que' || x === 'tal' || x === 'bueno');
}

/**
 * Respuesta a un saludo solo: devuelve el mismo saludo del cliente
 * (días / tardes / noches) o, si solo dijo "hola", el de la hora de la
 * Ciudad de México (UTC−6, sin horario de verano desde 2022). Texto fijo:
 * no llama al modelo ni puede inventar información.
 */
export function saludoAutomatico(texto: string, ahora: Date = new Date()): string {
  const p = palabrasSaludo(texto);
  let saludo: string;
  if (p.some((x) => x === 'dia' || x === 'dias')) saludo = '¡Buenos días!';
  else if (p.some((x) => x === 'tarde' || x === 'tardes')) saludo = '¡Buenas tardes!';
  else if (p.some((x) => x === 'noche' || x === 'noches')) saludo = '¡Buenas noches!';
  else {
    const hora = (ahora.getUTCHours() + 18) % 24;
    saludo = hora >= 5 && hora < 12 ? '¡Buenos días!' : hora >= 12 && hora < 19 ? '¡Buenas tardes!' : '¡Buenas noches!';
  }
  return `${saludo} ¿En qué puedo ayudarte?`;
}

/**
 * Estimación conservadora de tokens (≈3 caracteres por token en
 * español). Sobreestima a propósito: la reserva de presupuesto usa
 * este número y la liquidación corrige con los tokens reales.
 */
export function estimarTokens(texto: string): number {
  return Math.ceil(texto.length / 3);
}

export interface Turno { autor: 'cliente' | 'negocio'; texto: string }

export const MAX_TURNOS = 6;

/** Mensaje con texto de la conversación (más viejo primero). */
export interface MensajeCtx { direction: string; content: string | null; sent_at: string }

export const MAX_PENDIENTES = 5;
export const MAX_CARACTERES_PREGUNTA = 1500;
const VENTANA_PENDIENTES_MS = 6 * 3600_000;

/**
 * Pregunta a contestar = TODOS los mensajes del cliente que siguen sin
 * respuesta del negocio (máx. 5, de las últimas 6 h), no solo el último.
 * Antes, en "Quisiera reservar una posada" + "Para 15 personas porfi"
 * la IA solo veía el segundo (PO, 2026-12-03). El resto va de historial.
 * `anteriores` NO incluye el mensaje actual.
 */
export function armarPregunta(anteriores: MensajeCtx[], actual: MensajeCtx): { pregunta: string; historial: Turno[] } {
  const tActual = Date.parse(actual.sent_at);
  let i = anteriores.length;
  while (
    i > 0 && anteriores[i - 1].direction === 'inbound' && (anteriores.length - i) < MAX_PENDIENTES - 1
    && !(tActual - Date.parse(anteriores[i - 1].sent_at) > VENTANA_PENDIENTES_MS)
  ) i--;
  const partes = [...anteriores.slice(i), actual].map((m) => (m.content ?? '').trim()).filter(Boolean);
  let pregunta = partes.join('\n');
  if (pregunta.length > MAX_CARACTERES_PREGUNTA) pregunta = pregunta.slice(-MAX_CARACTERES_PREGUNTA);
  const historial: Turno[] = anteriores.slice(0, i).slice(-MAX_TURNOS).map((m) => ({
    autor: m.direction === 'inbound' ? 'cliente' : 'negocio',
    texto: m.content ?? '',
  }));
  return { pregunta, historial };
}
export const MAX_CARACTERES_TURNO = 300;

/** Últimos N turnos, cada uno recortado. El más reciente va al final. */
export function recortarHistorial(turnos: Turno[], maxTurnos = MAX_TURNOS, maxCaracteres = MAX_CARACTERES_TURNO): Turno[] {
  return turnos
    .filter((t) => t.texto.trim())
    .slice(-maxTurnos)
    .map((t) => ({ autor: t.autor, texto: recortar(t.texto.trim(), maxCaracteres) }));
}

export function recortar(texto: string, max: number): string {
  return texto.length <= max ? texto : texto.slice(0, max - 1) + '…';
}

/**
 * Neutraliza el cierre de las etiquetas que delimitan datos, para que
 * un cliente no pueda "salirse" del bloque <conversacion> escribiendo
 * </conversacion> en su mensaje.
 */
export function escaparDatos(texto: string): string {
  return texto.replace(/<\s*\//g, '< /');
}

/**
 * Arma el bloque de datos de la conversación y lo ajusta al límite de
 * tokens de entrada: primero quita turnos antiguos; si aún no cabe,
 * recorta el mensaje actual. Nunca toca las instrucciones del sistema.
 */
export function construirEntrada(
  historial: Turno[],
  mensajeActual: string,
  maxTokensEntrada: number,
  tokensSistema: number,
): string {
  let turnos = recortarHistorial(historial);
  let actual = recortar(mensajeActual.trim(), 2000);
  const armar = () => {
    const previos = turnos
      .map((t) => `${t.autor === 'cliente' ? 'Cliente' : 'Negocio'}: ${escaparDatos(t.texto)}`)
      .join('\n');
    return `<conversacion>\n${previos || '(sin mensajes previos)'}\n</conversacion>\n<mensaje_actual>\n${escaparDatos(actual)}\n</mensaje_actual>`;
  };
  let entrada = armar();
  while (estimarTokens(entrada) + tokensSistema > maxTokensEntrada && turnos.length) {
    turnos = turnos.slice(1);
    entrada = armar();
  }
  const disponible = (maxTokensEntrada - tokensSistema) * 3 - 200;
  if (estimarTokens(entrada) + tokensSistema > maxTokensEntrada && disponible > 0) {
    actual = recortar(actual, disponible);
    entrada = armar();
  }
  return entrada;
}
