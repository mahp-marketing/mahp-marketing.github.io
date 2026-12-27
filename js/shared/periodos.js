// Filtro de periodo compartido: listas de contenido (metaInsights.js) y
// Seguimiento de respuestas (respuestas.js). Por días, por fechas de
// calendario o entre dos fechas con hora, en hora de Aguascalientes
// (UTC-6, igual que el resto de MAHP). Los rangos son 'AAAA-MM-DDTHH:MM',
// inclusivos al minuto.
import { sHtml as s } from '../ui.js';

export const PERIODOS = {
  hoy: 'Hoy', ayer: 'Ayer', d7: 'Últimos 7 días', d30: 'Últimos 30 días', d90: 'Últimos 90 días',
  semana: 'Esta semana', mes: 'Este mes', mes_pasado: 'Mes pasado', todo: 'Todo el historial guardado', rango: 'Elegir fechas y horas…',
};

const hoyLocal = () => new Date(Date.now() - 6 * 3600e3).toISOString().slice(0, 10);
const sumarDias = (fecha, n) => new Date(Date.parse(`${fecha}T00:00:00Z`) + n * 86400e3).toISOString().slice(0, 10);
const dias = (a, b) => [`${a}T00:00`, `${b}T23:59`];

/** Fecha ISO (UTC) → minuto en hora de Aguascalientes, 'AAAA-MM-DDTHH:MM'. */
export const minutoLocal = fecha => new Date(Date.parse(fecha) - 6 * 3600e3).toISOString().slice(0, 16);
export const ahoraLocal = () => minutoLocal(new Date().toISOString());
/** Minuto local → instante ISO con zona (para mandarlo a la base de datos). */
export const aInstante = m => `${m}:00-06:00`;
export const fechaLarga = d => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const fechaHoraLarga = m => `${fechaLarga(m)}, ${m.slice(11, 16)}`;

/** Rango [desde, hasta] del periodo elegido; null = sin límite. */
export function rangoPeriodo(f) {
  const hoy = hoyLocal();
  const mes = hoy.slice(0, 8) + '01';
  switch (f.periodo) {
    case 'hoy': return dias(hoy, hoy);
    case 'ayer': { const a = sumarDias(hoy, -1); return dias(a, a); }
    case 'd7': return dias(sumarDias(hoy, -6), hoy);
    case 'd30': return dias(sumarDias(hoy, -29), hoy);
    case 'd90': return dias(sumarDias(hoy, -89), hoy);
    case 'semana': { const dow = (new Date(`${hoy}T00:00:00Z`).getUTCDay() + 6) % 7; return dias(sumarDias(hoy, -dow), hoy); }
    case 'mes': return dias(mes, hoy);
    case 'mes_pasado': { const fin = sumarDias(mes, -1); return dias(fin.slice(0, 8) + '01', fin); }
    case 'rango': {
      const [a, b] = [f.desde || '0000-01-01T00:00', f.hasta || ahoraLocal()];
      return a <= b ? [a, b] : [b, a];
    }
    default: return null;
  }
}

/** Al pasar a "Elegir fechas y horas", arranca con el periodo que estaba elegido (sin pasar de ahora). */
export function prellenarRango(f, anterior) {
  if (f.desde && f.hasta) return;
  const r = rangoPeriodo({ periodo: anterior === 'todo' || anterior === 'rango' ? 'd30' : anterior });
  const ahora = ahoraLocal();
  f.desde ||= r[0];
  f.hasta ||= r[1] > ahora ? ahora : r[1];
}

export function textoRango(f, r) {
  if (!r) return 'en todo el historial guardado';
  if (f.periodo === 'rango') {
    return r[0].startsWith('0000') ? `hasta el ${fechaHoraLarga(r[1])}` : `del ${fechaHoraLarga(r[0])} al ${fechaHoraLarga(r[1])}`;
  }
  return r[0].slice(0, 10) === r[1].slice(0, 10) ? `del ${fechaLarga(r[0])}` : `del ${fechaLarga(r[0])} al ${fechaLarga(r[1])}`;
}

/**
 * Fila "📅 Periodo": lista de periodos y, en "Elegir fechas y horas",
 * Desde / Hasta con fecha y hora. `attr` da nombre a los data-atributos
 * (data-<attr>, data-<attr>-fecha + data-campo, data-<attr>-reset).
 */
export function filaPeriodo({ clave, f, inicial, attr = 'periodo', opciones = Object.keys(PERIODOS), etiqueta = 'Periodo' }) {
  return `
      <div class="mi-filtros mi-periodo">
        <label class="mi-periodo-sel">📅 ${s(etiqueta)}
          <select data-${attr}="${clave}" aria-label="${s(etiqueta)}">
            ${opciones.map(k => `<option value="${k}" ${f.periodo === k ? 'selected' : ''}>${PERIODOS[k]}</option>`).join('')}
          </select>
        </label>
        ${f.periodo === 'rango' ? `
          <label>Desde <input type="datetime-local" data-${attr}-fecha="${clave}" data-campo="desde" value="${s(f.desde)}" max="${ahoraLocal()}"></label>
          <label>Hasta <input type="datetime-local" data-${attr}-fecha="${clave}" data-campo="hasta" value="${s(f.hasta)}" max="${ahoraLocal()}"></label>
          <span class="mi-periodo-nota">Hora de Aguascalientes</span>` : ''}
        ${f.periodo !== inicial ? `<button type="button" class="mi-periodo-quitar" data-${attr}-reset="${clave}">Quitar filtro</button>` : ''}
      </div>`;
}
