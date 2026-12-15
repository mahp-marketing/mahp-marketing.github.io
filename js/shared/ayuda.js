// Ayuda contextual: botón "?" que explica una cifra. Funciona con clic,
// toque y teclado (Enter/Espacio abre, Esc cierra). Un solo globo a la vez.
const esc = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

let globo = null, origen = null;

function cerrar() {
  globo?.remove();
  origen?.setAttribute('aria-expanded', 'false');
  globo = origen = null;
}

function abrir(b) {
  cerrar();
  origen = b;
  globo = document.createElement('div');
  globo.className = 'ayuda-globo';
  globo.setAttribute('role', 'status');
  document.body.appendChild(globo);
  globo.textContent = b.dataset.ayuda;
  const r = b.getBoundingClientRect(), w = globo.offsetWidth, h = globo.offsetHeight;
  globo.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8))}px`;
  globo.style.top = `${r.bottom + h + 14 > innerHeight ? Math.max(8, r.top - h - 8) : r.bottom + 8}px`;
  b.setAttribute('aria-expanded', 'true');
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', e => {
    const b = e.target.closest?.('.ayuda');
    if (!b) { cerrar(); return; }
    e.preventDefault();      // puede estar dentro de un <summary>
    if (b === origen) cerrar(); else abrir(b);
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') cerrar(); });
  addEventListener('scroll', cerrar, { passive: true, capture: true });
}

/** HTML del botón de ayuda. `tema` = de qué es la ayuda (para lectores de pantalla). */
export const ayuda = (tema, texto) =>
  `<button type="button" class="ayuda" aria-expanded="false" aria-label="Qué significa: ${esc(tema)}" data-ayuda="${esc(texto)}">?</button>`;
