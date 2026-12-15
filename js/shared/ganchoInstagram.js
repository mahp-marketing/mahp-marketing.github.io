// 👀 Aviso «lo que se ve antes de "más"» (PO 2026-12-14).
// Instagram corta el texto de una publicación cerca de los 125 caracteres;
// el resto solo lo lee quien toca «más». Aquí se muestra esa parte y se avisa
// si el gancho queda cortado. No usa IA ni servidor. El corte exacto cambia
// con el teléfono: por eso se dice «unos 125».
//
// Uso:  ${avisoGancho(texto)}                          → solo lectura
//       <textarea data-gancho="k">…</textarea>${avisoGancho(texto, 'k')} → se actualiza al escribir

export const CORTE_INSTAGRAM = 125;

const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Caracteres como los ve la persona: un emoji compuesto cuenta como uno y nunca se parte. */
function caracteres(texto) {
  if (typeof Intl !== 'undefined' && Intl.Segmenter) return Array.from(new Intl.Segmenter('es', { granularity: 'grapheme' }).segment(texto), x => x.segment);
  return Array.from(texto);
}

/** @returns {{visible: string, oculto: number, nivel: 'ok'|'aviso', mensaje: string} | null} */
export function analizarGancho(texto) {
  // Las negritas de Markdown no llegan a Instagram.
  const limpio = String(texto ?? '').replace(/\r/g, '').replace(/\*\*/g, '').trim();
  if (!limpio) return null;
  const c = caracteres(limpio);
  const visible = c.slice(0, CORTE_INSTAGRAM).join('');
  const oculto = Math.max(0, c.length - CORTE_INSTAGRAM);
  if (/^[#@]/.test(limpio)) return { visible, oculto, nivel: 'aviso', mensaje: `Empieza con ${limpio[0] === '#' ? 'un hashtag' : 'una mención'}: pon primero la frase que haga detenerse a la gente.` };
  if (!oculto) return { visible, oculto, nivel: 'ok', mensaje: 'Se lee completo, sin tocar «más».' };
  // Fin de la primera frase: signo de cierre seguido de espacio, o salto de línea (un precio como 2.50 no corta).
  const m = /[.!?…]+(?=\s|$)|\n/.exec(limpio);
  const primera = caracteres((m ? limpio.slice(0, m.index + m[0].length) : limpio).trim()).length;
  if (primera > CORTE_INSTAGRAM) return { visible, oculto, nivel: 'aviso', mensaje: `La primera frase mide ${primera} caracteres y se corta. Acórtala a ${CORTE_INSTAGRAM} o menos.` };
  return { visible, oculto, nivel: 'ok', mensaje: 'La primera frase se lee completa.' };
}

function contenido(texto) {
  const g = analizarGancho(texto);
  if (!g) return '';
  return `<div class="gancho-ig ${g.nivel}">
    <div class="gancho-ig-tit">👀 En Instagram se ve antes de «más» <small>(unos ${CORTE_INSTAGRAM} caracteres)</small></div>
    <p class="gancho-ig-txt">${esc(g.visible.trimEnd())}${g.oculto ? '<span>… más</span>' : ''}</p>
    <div class="gancho-ig-msj">${g.nivel === 'ok' ? '✅' : '⚠️'} ${esc(g.mensaje)}${g.oculto ? ` Quedan ${g.oculto} caracteres ocultos.` : ''}</div>
  </div>`;
}

export function avisoGancho(texto, clave = '') {
  return `<div${clave ? ` data-gancho-de="${esc(clave)}"` : ''}>${contenido(texto)}</div>`;
}

if (typeof document !== 'undefined') {
  document.addEventListener('input', e => {
    const k = e.target?.dataset?.gancho;
    if (!k) return;
    document.querySelectorAll('[data-gancho-de]').forEach(n => { if (n.dataset.ganchoDe === k) n.innerHTML = contenido(e.target.value); });
  });
}
