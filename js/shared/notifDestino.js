// A dónde lleva cada notificación al presionarla (2027-01-01).
// Las notificaciones son texto de plantillas conocidas (triggers v5/v9/v24,
// Edge Functions hashtags, predictivo y media). El destino se deduce del
// texto, así que también funciona con las que ya existen. Si algún día la
// fila trae `destino` (jsonb), ese manda.
//
// Destino: { tabs: [pestañas por orden de preferencia], seccion?: id del
// bloque al que bajar, insp?: subpestaña de Inspiración, buscar?: texto a
// resaltar (título de la actividad) }. Cada pantalla usa la primera pestaña
// que exista (colaborador: "tareas"; empresa y directivo: "calendario").

/** Deduce el destino de una notificación. null = no lleva a ningún lado. */
export function destinoDe(n) {
  if (n?.destino && typeof n.destino === 'object') return n.destino;
  const m = String(n?.message ?? '');
  let r;
  if ((r = m.match(/^Se te asignó una nueva actividad: (.+)$/s))) {
    return { tabs: ['tareas', 'calendario'], buscar: r[1].trim(), etiqueta: 'Ver la actividad' };
  }
  if ((r = m.match(/^(?:Se reportó avance \(\d+%\) en|Se editó una observación en): (.+)$/s))) {
    return { tabs: ['calendario', 'tareas', 'desempeno', 'equipo'], buscar: r[1].trim(), etiqueta: 'Ver la actividad' };
  }
  if (/Tendencia emergente detectada/i.test(m)) {
    return { tabs: ['calendario'], seccion: 'inspiracionPanel', insp: 'externas', etiqueta: 'Ver en Tendencias externas' };
  }
  if (/calendario predictivo/i.test(m)) {
    return { tabs: ['calendario'], seccion: 'inspiracionPanel', insp: 'predictivo', etiqueta: 'Ver el calendario predictivo' };
  }
  if (/(video|imagen) con IA est[aá] list|No se pudo generar tu (video|imagen)/i.test(m)) {
    return { tabs: ['contenido'], seccion: 'contenidoIA', etiqueta: 'Ver en Contenido IA' };
  }
  return null;
}

/** ¿Esta pantalla tiene a dónde llevar la notificación? */
export function tabDisponible(destino, doc = document) {
  return destino?.tabs?.find(t => doc.getElementById(`tab-${t}`)) ?? null;
}

const esperar = ms => new Promise(r => setTimeout(r, ms));

/** Repite `buscar()` hasta que devuelva algo (las secciones se dibujan al abrir la pestaña). */
async function hasta(buscar, intentos = 20, pausa = 200) {
  for (let i = 0; i < intentos; i++) {
    const x = buscar();
    if (x) return x;
    await esperar(pausa);
  }
  return null;
}

function resaltar(el) {
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.classList.add('notif-destacado');
  setTimeout(() => el.classList.remove('notif-destacado'), 3500);
}

/** El elemento más pequeño de la pestaña cuyo texto contiene el título. */
function buscarTexto(panel, texto) {
  const t = texto.toLowerCase();
  const candidatos = [...panel.querySelectorAll('li, tr, article, .card, [class*="actividad"], [class*="tarea"], [class*="cal-"], div')]
    .filter(el => el.offsetParent !== null && (el.textContent ?? '').toLowerCase().includes(t));
  // El más interno: el que no contiene a otro candidato.
  return candidatos.find(el => !candidatos.some(o => o !== el && el.contains(o))) ?? null;
}

/** Lleva a la parte de MAHP de la notificación. Devuelve false si esta pantalla no la tiene. */
export async function irADestino(destino) {
  const tab = tabDisponible(destino);
  if (!tab || typeof window.cambiarTab !== 'function') return false;
  window.cambiarTab(tab);
  const panel = document.getElementById(`tab-${tab}`);

  if (destino.insp) {
    try { localStorage.setItem('mahp-insp-pestana', destino.insp); } catch { /* modo privado */ }
    const boton = await hasta(() => document.querySelector(`#inspiracionPanel [data-accion="pestana"][data-pestana="${destino.insp}"]`));
    if (boton && boton.getAttribute('aria-selected') !== 'true') boton.click();
  }
  if (destino.seccion) {
    const sec = await hasta(() => document.getElementById(destino.seccion));
    if (sec) {
      // Si está dentro de un bloque plegable, se abre.
      sec.closest('details:not([open])')?.setAttribute('open', '');
      await esperar(150);
      resaltar(sec);
    }
  }
  if (destino.buscar && panel) {
    const el = await hasta(() => buscarTexto(panel, destino.buscar), 15, 250);
    if (el) {
      el.closest('details:not([open])')?.setAttribute('open', '');
      resaltar(el);
    }
  }
  return true;
}
