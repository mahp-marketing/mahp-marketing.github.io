// Motor de Oportunidades IA — Fase 12: inteligencia adaptativa (dominio puro).
// RFC-004 §19. ADR-015 (decisión 5a del PO): el sistema APRENDE y PROPONE,
// una persona APRUEBA. Cada semana se compara el valor de cada factor con el
// resultado real de las oportunidades decididas (aprobada / programada /
// publicada con su índice, o descartada) y, si hay evidencia suficiente, se
// guarda una fórmula nueva en estado 'propuesta' con su evidencia. Nunca se
// activa sola.
// Calidad del contenido: oportunidadesPropuestas.textoAprendizaje() usa lo
// aprobado y los motivos de rechazo en la siguiente generación.
import { type Factor, FACTORES, type Pesos, validarPesos } from './oportunidades.ts';

export const MIN_MUESTRAS = 20;           // decisiones mínimas para proponer
export const MIN_POR_FACTOR = 10;         // valores no nulos de un factor para moverlo
export const PASO_MAX = 0.05;             // cambio máximo por factor y por propuesta
export const CAMBIO_MINIMO = 0.01;

export interface Muestra { factores: Partial<Record<Factor, number | null>>; resultado: number }  // resultado 0–1

/** Resultado de una oportunidad decidida (0–1). null = aún no hay señal. */
export function resultadoDe(status: string, indice: number | null | undefined): number | null {
  if (status === 'publicada') return indice != null ? Math.max(0, Math.min(1, indice / 100)) : 0.75;
  if (status === 'programada' || status === 'aprobada') return 0.7;
  if (status === 'descartada') return 0;
  return null;
}

/** Correlación de Pearson (null si no hay varianza). */
export function pearson(x: number[], y: number[]): number | null {
  const n = x.length;
  if (n < 3 || n !== y.length) return null;
  const mx = x.reduce((a, b) => a + b, 0) / n, my = y.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
  if (!sxx || !syy) return null;
  return sxy / Math.sqrt(sxx * syy);
}

export interface Ajuste {
  pesos: Pesos;
  evidencia: { n: number; correlaciones: Partial<Record<Factor, number>>; cambios: Partial<Record<Factor, number>>; nota: string };
}

/**
 * Propone pesos nuevos. Un factor que se asocia con mejores resultados sube;
 * uno que no, baja. Cambio acotado a ±PASO_MAX por factor, suma 1.
 * null = no hay muestras suficientes o el cambio sería insignificante.
 */
export function proponerAjuste(muestras: Muestra[], actuales: Pesos): Ajuste | null {
  if (muestras.length < MIN_MUESTRAS) return null;
  const correlaciones: Partial<Record<Factor, number>> = {};
  const crudos = { ...actuales };
  for (const f of FACTORES) {
    const pares = muestras.filter((m) => m.factores[f] != null);
    if (pares.length < MIN_POR_FACTOR) continue;
    const r = pearson(pares.map((m) => m.factores[f]!), pares.map((m) => m.resultado));
    if (r == null) continue;
    correlaciones[f] = Math.round(r * 100) / 100;
    const delta = Math.max(-PASO_MAX, Math.min(PASO_MAX, r * PASO_MAX * 2));
    crudos[f] = Math.max(0, actuales[f] + delta);
  }
  if (!Object.keys(correlaciones).length) return null;
  // Normaliza a suma 1 con dos decimales; el residuo va al factor con más peso.
  const suma = FACTORES.reduce((n, f) => n + crudos[f], 0);
  const pesos = {} as Pesos;
  for (const f of FACTORES) pesos[f] = Math.round((crudos[f] / suma) * 100) / 100;
  const resto = Math.round((1 - FACTORES.reduce((n, f) => n + pesos[f], 0)) * 100) / 100;
  if (resto) {
    const mayor = [...FACTORES].sort((a, b) => pesos[b] - pesos[a])[0];
    pesos[mayor] = Math.round((pesos[mayor] + resto) * 100) / 100;
  }
  const v = validarPesos(pesos);
  if (!v.ok) return null;
  const cambios: Partial<Record<Factor, number>> = {};
  for (const f of FACTORES) {
    const d = Math.round((pesos[f] - actuales[f]) * 100) / 100;
    if (Math.abs(d) >= CAMBIO_MINIMO) cambios[f] = d;
  }
  if (!Object.keys(cambios).length) return null;
  return {
    pesos: v.pesos,
    evidencia: {
      n: muestras.length, correlaciones, cambios,
      nota: `Propuesta automática con ${muestras.length} oportunidades decididas. Sube el peso de los factores que se asociaron con mejores resultados y baja el de los demás (máximo ±${PASO_MAX} por factor). Requiere aprobación (ADR-015).`,
    },
  };
}
