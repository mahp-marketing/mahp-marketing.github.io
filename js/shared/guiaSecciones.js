// Guías didácticas (identidad visual, fase 2 — 2026-12-08).
//
// 1. montarGuiasSecciones(): una tarjeta breve arriba de cada pestaña que
//    explica para qué sirve y qué se puede hacer ahí. Se oculta con
//    "Entendido" (se recuerda por usuario y pestaña en este navegador) y
//    se vuelve a abrir con "❔ ¿Para qué sirve esta sección?".
// 2. renderPrimerosPasos(): lista de primeros pasos del panel de empresa,
//    calculada con los datos reales de la empresa (RLS: solo lee lo que el
//    usuario ya puede ver). No guarda nada en la base de datos.
//
// Solo texto fijo y lecturas: no cambia permisos ni nombres de botones.

import { sHtml } from '../ui.js';

const GUIAS = {
  empresa: {
    resumen: {
      icono: '🏠', titulo: 'Resumen',
      texto: 'La foto del día de tu empresa: actividades de hoy, cumplimiento, campañas activas y equipo.',
      puntos: ['Revisa cómo va el día de un vistazo.', 'Consulta los últimos cambios en "Actividad reciente".'],
    },
    calendario: {
      icono: '📅', titulo: 'Calendario',
      texto: 'Aquí planeas qué se publica y qué se hace cada día, y a quién le toca.',
      puntos: ['Crea actividades para uno o varios días y asígnalas a tu equipo.', 'Pide a la IA un calendario del mes o el calendario predictivo.', 'Busca ideas en 💡 Inspiración.'],
    },
    campanias: {
      icono: '📣', titulo: 'Campañas',
      texto: 'Una campaña agrupa actividades con un mismo objetivo y fechas (por ejemplo, "Promoción de diciembre").',
      puntos: ['Crea la campaña con su objetivo y periodo.', 'Después, al crear actividades en el Calendario, elige la campaña para medir su avance.'],
    },
    equipo: {
      icono: '👥', titulo: 'Equipo',
      texto: 'Invita a las personas que trabajan contigo y sigue su avance.',
      puntos: ['Invita colaboradores (hacen tareas) o directivos (ven resultados).', 'Revisa avances, tareas completadas y el ranking del equipo.'],
    },
    estrategias: {
      icono: '🧭', titulo: 'Estrategias',
      texto: 'Indicaciones generales para todo el equipo: el rumbo, el tono, las prioridades del mes.',
      puntos: ['Publica una estrategia y todo tu equipo la verá en su panel.'],
    },
    seguidores: {
      icono: '📊', titulo: 'Redes sociales',
      texto: 'Los resultados de tus redes: estadísticas de Facebook e Instagram, campañas pagadas, seguidores y contactos.',
      puntos: ['Las cifras de Meta se actualizan solas una vez al día al conectar tus cuentas en Social Hub.', 'Define metas de seguidores y registra cambios de redes sin conexión.'],
    },
    'social-hub': {
      icono: '💬', titulo: 'Social Hub',
      texto: 'Todos los mensajes de Facebook e Instagram en un solo lugar, con respuestas sugeridas por la IA.',
      puntos: ['Conecta tus cuentas con "Conectar con Facebook".', 'Enséñale a tu asistente de IA la información de tu negocio (horario, menú, precios).', 'Revisa la sugerencia de la IA y envíala o corrígela.'],
    },
  },
  colaborador: {
    tareas: {
      icono: '✅', titulo: 'Mis tareas',
      texto: 'Las actividades que te asignaron, de la más próxima a la más lejana.',
      puntos: ['Abre una tarea para ver el detalle, reportar avance o subir evidencia.', 'Márcala como completada al terminar.'],
    },
    calendario: {
      icono: '📅', titulo: 'Calendario',
      texto: 'Tus actividades organizadas por día, y en 💡 Inspiración, ideas de contenido que funcionan.',
      puntos: ['Haz clic en una actividad para ver su detalle.'],
    },
    estrategias: {
      icono: '🧭', titulo: 'Estrategias',
      texto: 'Las indicaciones que publica la dirección para todo el equipo. Tenlas presentes al crear contenido.',
      puntos: [],
    },
    'social-hub': {
      icono: '💬', titulo: 'Mensajes de clientes',
      texto: 'Los mensajes que llegan por Facebook e Instagram, con una respuesta sugerida por la IA.',
      puntos: ['Revisa la sugerencia, ajústala si hace falta y envíala.', 'Si falta información para la IA, propónla en "Información para la IA".'],
    },
  },
  directivo: {
    resumen: {
      icono: '🏠', titulo: 'Resumen',
      texto: 'Los números clave de la empresa de un vistazo.',
      puntos: [],
    },
    calendario: {
      icono: '📅', titulo: 'Calendario',
      texto: 'Qué se está publicando y haciendo cada día, y el calendario predictivo con las piezas sugeridas.',
      puntos: [],
    },
    kpis: {
      icono: '🎯', titulo: 'KPIs',
      texto: 'Los indicadores y las metas de seguidores de la empresa.',
      puntos: [],
    },
    desempeno: {
      icono: '📈', titulo: 'Desempeño',
      texto: 'Cómo avanzan las campañas y cada persona del equipo.',
      puntos: ['Revisa el avance por campaña y por colaborador.', 'Consulta el historial de tareas completadas y el ranking.'],
    },
    estrategias: {
      icono: '🧭', titulo: 'Estrategias',
      texto: 'Las indicaciones generales para el equipo.',
      puntos: [],
    },
    seguidores: {
      icono: '📊', titulo: 'Redes sociales',
      texto: 'Estadísticas de Facebook e Instagram, campañas pagadas, seguidores y contactos.',
      puntos: [],
    },
    'social-hub': {
      icono: '💬', titulo: 'Mensajes de clientes',
      texto: 'Los mensajes de Facebook e Instagram y el seguimiento de cuánto tarda el equipo en responder.',
      puntos: [],
    },
  },
  admin: {
    empresas: {
      icono: '🏢', titulo: 'Empresas',
      texto: 'Las empresas que usan MAHP. Crea una nueva o abre su panel operativo.',
      puntos: [],
    },
    invitaciones: {
      icono: '✉️', titulo: 'Invitaciones',
      texto: 'Invita al administrador de cada empresa; él invitará después a su equipo.',
      puntos: [],
    },
    usuarios: {
      icono: '👤', titulo: 'Usuarios',
      texto: 'Todas las cuentas con acceso y su rol.',
      puntos: [],
    },
    'consumo-ia': {
      icono: '🤖', titulo: 'Consumo de IA',
      texto: 'Cuánto usa la IA cada empresa y sus límites.',
      puntos: [],
    },
    actividad: {
      icono: '📜', titulo: 'Actividad',
      texto: 'Registro de los cambios importantes en la plataforma.',
      puntos: [],
    },
  },
};

const clave = (uid, panel, tab) => `mahp-guia:${uid}:${panel}:${tab}`;
const oculta = (k) => { try { return localStorage.getItem(k) === '1'; } catch { return false; } };
const guardar = (k, v) => { try { v ? localStorage.setItem(k, '1') : localStorage.removeItem(k); } catch { /* modo privado */ } };

export function montarGuiasSecciones(panel, userId) {
  const guias = GUIAS[panel];
  if (!guias) return;
  for (const [tab, g] of Object.entries(guias)) {
    const cont = document.getElementById('tab-' + tab);
    if (!cont || cont.querySelector(':scope > .guia-seccion')) continue;
    const k = clave(userId, panel, tab);
    const caja = document.createElement('div');
    caja.className = 'guia-seccion';
    caja.innerHTML = `
      <div class="guia-tarjeta" role="note">
        <span class="guia-icono" aria-hidden="true">${g.icono}</span>
        <div class="guia-cuerpo">
          <p class="guia-titulo">¿Para qué sirve ${sHtml(g.titulo)}?</p>
          <p class="guia-texto">${sHtml(g.texto)}</p>
          ${g.puntos.length ? `<ul class="guia-puntos">${g.puntos.map(p => `<li>${sHtml(p)}</li>`).join('')}</ul>` : ''}
        </div>
        <button type="button" class="guia-entendido">Entendido</button>
      </div>
      <button type="button" class="guia-reabrir">❔ ¿Para qué sirve esta sección?</button>`;
    const pintar = () => caja.classList.toggle('guia-cerrada', oculta(k));
    caja.querySelector('.guia-entendido').onclick = () => { guardar(k, true); pintar(); };
    caja.querySelector('.guia-reabrir').onclick = () => { guardar(k, false); pintar(); };
    pintar();
    cont.prepend(caja);
  }
}

// ── Primeros pasos (panel de empresa) ─────────────────────────────

export async function renderPrimerosPasos(supabase, companyId, userId, idContenedor) {
  const cont = document.getElementById(idContenedor);
  if (!cont || !companyId) return;
  const k = `mahp-primeros-pasos:${userId}:${companyId}`;
  if (oculta(k)) { cont.innerHTML = ''; return; }

  const contar = (q) => q.then(({ count, error }) => (error ? null : count ?? 0));
  const [conexiones, conocimiento, equipo, campanias, actividades] = await Promise.all([
    supabase.rpc('my_meta_connections', { p_company_id: companyId })
      .then(({ data, error }) => (error ? null : (data ?? []).filter(c => c.status === 'conectada').length)),
    contar(supabase.from('knowledge_entries').select('id', { count: 'exact', head: true }).eq('company_id', companyId).is('deleted_at', null)),
    contar(supabase.from('company_members').select('id', { count: 'exact', head: true }).eq('company_id', companyId).in('role', ['collaborator', 'director'])),
    contar(supabase.from('campaigns').select('id', { count: 'exact', head: true }).eq('company_id', companyId)),
    contar(supabase.from('actividades').select('id', { count: 'exact', head: true }).eq('company_id', companyId)),
  ]);

  const pasos = [
    { hecho: conexiones, tab: 'social-hub', titulo: 'Conecta Facebook e Instagram', texto: 'En Social Hub, "Conectar con Facebook". Así llegan tus mensajes y tus estadísticas.' },
    { hecho: conocimiento, tab: 'social-hub', titulo: 'Enséñale tu negocio a la IA', texto: 'En "Asistente de IA" escribe tu horario, menú o servicios y precios. La IA solo responde con esto.' },
    { hecho: equipo, tab: 'equipo', titulo: 'Invita a tu equipo', texto: 'Colaboradores para hacer tareas; directivos para ver resultados.' },
    { hecho: campanias, tab: 'campanias', titulo: 'Crea tu primera campaña', texto: 'Un objetivo con fechas, por ejemplo "Promoción de diciembre".' },
    { hecho: actividades, tab: 'calendario', titulo: 'Programa tu primera actividad', texto: 'En el Calendario: qué se hace, qué día y quién. O pide a la IA el calendario del mes.' },
  ].filter(p => p.hecho !== null);

  const listos = pasos.filter(p => p.hecho > 0).length;
  if (!pasos.length || listos === pasos.length) { cont.innerHTML = ''; return; }
  const pct = Math.round((listos / pasos.length) * 100);

  cont.innerHTML = `
    <div class="card primeros-pasos">
      <div class="pp-cabeza">
        <div>
          <h2>🚀 Primeros pasos</h2>
          <p class="pp-sub">Completa estos pasos para sacarle todo el provecho a MAHP. Llevas ${listos} de ${pasos.length}.</p>
        </div>
        <button type="button" class="pp-ocultar" title="Ocultar esta guía">Ocultar</button>
      </div>
      <div class="pp-barra" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div>
      <ol class="pp-lista">
        ${pasos.map((p, i) => `
          <li class="pp-paso${p.hecho > 0 ? ' pp-hecho' : ''}">
            <span class="pp-num" aria-hidden="true">${p.hecho > 0 ? '✓' : i + 1}</span>
            <div class="pp-texto"><strong>${sHtml(p.titulo)}</strong><span>${sHtml(p.texto)}</span></div>
            ${p.hecho > 0 ? '<span class="pp-listo">Listo</span>' : `<button type="button" class="pp-ir btn-marca" data-tab="${p.tab}">Ir</button>`}
          </li>`).join('')}
      </ol>
    </div>`;

  cont.querySelector('.pp-ocultar').onclick = () => { guardar(k, true); cont.innerHTML = ''; };
  cont.querySelectorAll('.pp-ir').forEach(b => {
    b.onclick = () => { window.cambiarTab?.(b.dataset.tab); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  });
}
