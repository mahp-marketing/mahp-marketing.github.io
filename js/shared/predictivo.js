// Pestaña "🔮 Contenido Predictivo" de Inspiración (v52, RFC-002 fases 0+1).
//
// Lee la corrida diaria (predictive_runs) y sus ideas (predictive_ideas);
// todas las cifras (score, probabilidades, confianza, razones) las calcula
// la Edge Function "predictivo" por código — aquí solo se muestran.
// Acciones: generar de nuevo, ver detalle, mandar al calendario y descartar
// (admin/director, la función lo valida otra vez); ciudad y búsqueda de
// eventos locales (solo admin, RPC set_company_location + acción contexto);
// ocultar un evento (company_event_hidden, RLS admin/director).
import { sHtml as s, showToast, showConfirm } from '../ui.js';

const ESTADOS = ['Aguascalientes', 'Baja California', 'Baja California Sur', 'Campeche', 'Chiapas', 'Chihuahua', 'Ciudad de México',
  'Coahuila', 'Colima', 'Durango', 'Estado de México', 'Guanajuato', 'Guerrero', 'Hidalgo', 'Jalisco', 'Michoacán', 'Morelos', 'Nayarit',
  'Nuevo León', 'Oaxaca', 'Puebla', 'Querétaro', 'Quintana Roo', 'San Luis Potosí', 'Sinaloa', 'Sonora', 'Tabasco', 'Tamaulipas',
  'Tlaxcala', 'Veracruz', 'Yucatán', 'Zacatecas'];
const GIROS = {
  restaurante: 'Restaurante', cafeteria: 'Cafetería', retail: 'Retail', belleza: 'Belleza', servicios: 'Servicios',
  salud: 'Salud', educacion: 'Educación', inmobiliaria: 'Inmobiliaria', automotriz: 'Automotriz', otro: 'Otro',
};
const FORMATOS = { reel: '🎬 Reel', carrusel: '🗂️ Carrusel', imagen: '🖼️ Imagen', historia: '⏱️ Historia', video: '🎥 Video' };
const REDES = { instagram: 'Instagram', facebook: 'Facebook' };
const COMPONENTES = [
  ['industria', 'Industria (red MAHP)', 0.30], ['empresa', 'Tu historial', 0.20], ['tendencias', 'Tendencias externas', 0.20],
  ['temporalidad', 'Temporada', 0.15], ['geografico', 'Local', 0.10], ['aceleracion', 'Aceleración', 0.05],
];
const METRICAS = [['engagement', 'Engagement', false], ['compartidos', 'Compartidos', false], ['comentarios', 'Comentarios', false],
  ['mensajes', 'Mensajes', true], ['conversion', 'Conversión', true]];
const CONFIANZA = { muy_alta: 'Confianza ●●●● muy alta', alta: 'Confianza ●●●○ alta', media: 'Confianza ●●○○ media', experimental: 'Confianza ●○○○ experimental' };
const DIFICULTAD = { baja: '⚡ Fácil de hacer', media: '🛠️ Esfuerzo medio', alta: '🎬 Producción elaborada' };
const TIPO_EVENTO = { festivo: '🎉', temporada: '🍂', comercial: '🛍️', escolar: '🎒', deportivo: '⚽', cultural: '🎭', gastronomico: '🍽️', turistico: '🧳', otro: '📌' };

// Escala del PO: 80+ muy alto, 60+ alto, 40+ medio, <40 bajo (icono + texto, nunca solo color).
function nivel(score) {
  if (score >= 80) return { clave: 'muy-alto', texto: '🟢 Muy alto' };
  if (score >= 60) return { clave: 'alto', texto: '🟡 Alto' };
  if (score >= 40) return { clave: 'medio', texto: '🟠 Medio' };
  return { clave: 'bajo', texto: '🔴 Bajo' };
}
// Escape para atributos (sHtml solo cubre texto).
const a = v => String(v ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const fechaCorta = f => (f ? new Date(`${f}T12:00:00`).toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short' }) : '');
const hoyMx = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' });
const mananaMx = () => { const d = new Date(`${hoyMx()}T12:00:00`); d.setDate(d.getDate() + 1); return d.toISOString().slice(0, 10); };

const est = {
  sb: null, companyId: null, rol: null, el: null,
  empresa: null, runs: [], run: null, ideas: [], ocultos: new Set(),
  filtroRed: '', filtroFormato: '', abiertas: new Set(), ocupado: new Set(), editandoCiudad: false,
};
const decide = () => ['company_admin', 'director', 'super_admin'].includes(est.rol);
const esAdmin = () => ['company_admin', 'super_admin'].includes(est.rol);

export async function renderPredictivo(supabase, companyId, rol, el) {
  if (!el) return;
  Object.assign(est, { sb: supabase, companyId: Number(companyId), rol, el });
  el.addEventListener('click', clic);
  el.addEventListener('change', cambio);
  el.innerHTML = '<p class="mi-rango">Cargando ideas…</p>';
  await cargar();
}

async function cargar() {
  const sb = est.sb;
  const [{ data: empresa }, { data: runs, error: errRuns }, { data: ocultos }] = await Promise.all([
    sb.from('companies').select('city, state, industry').eq('id', est.companyId).maybeSingle(),
    sb.from('predictive_runs').select('id, run_date, status, summary, missing, weights, error, created_at, finished_at')
      .eq('company_id', est.companyId).order('run_date', { ascending: false }).limit(14),
    sb.from('company_event_hidden').select('event_id').eq('company_id', est.companyId),
  ]);
  if (errRuns) {
    est.el.innerHTML = `<p class="insp-proximo">No se pudo cargar el Contenido Predictivo. ${s(errRuns.message)}</p>`;
    return;
  }
  est.empresa = empresa ?? {};
  est.runs = runs ?? [];
  est.ocultos = new Set((ocultos ?? []).map(o => o.event_id));
  est.run = est.runs.find(r => r.status === 'lista') ?? null;
  est.ideas = [];
  if (est.run) {
    const { data: ideas } = await sb.from('predictive_ideas')
      .select('id, rank, title, formato, red, tema, gancho, cta, dificultad, apoyo, resumen, subscores, score, confianza, probs, reasons, exploracion, detail, status, activity_id')
      .eq('run_id', est.run.id).neq('status', 'descartada').order('score', { ascending: false });
    est.ideas = ideas ?? [];
  }
  pintar();
}

// ── Pintado ─────────────────────────────────────────────────────────
function pintar() {
  const r = est.run;
  const enCurso = est.runs[0]?.status === 'generando' && Date.now() - Date.parse(est.runs[0].created_at) < 5 * 60_000;
  const fallida = est.runs[0]?.status === 'fallida' ? est.runs[0] : null;
  const sum = r?.summary ?? {};
  const visibles = est.ideas.filter(i => (!est.filtroRed || i.red === est.filtroRed) && (!est.filtroFormato || i.formato === est.filtroFormato));
  const estrella = est.ideas.find(i => i.status === 'nueva') ?? null;

  est.el.innerHTML = `
    <div class="pred">
      <div class="pred-cab">
        <div>
          <h3>🔮 Contenido Predictivo</h3>
          <p class="mi-rango">${r ? `Ideas para el <strong>${s(fechaCorta(sum.fecha_objetivo))}</strong> · calculadas el ${s(fechaCorta(r.run_date))}` : 'Ideas de contenido con probabilidad de funcionar, calculadas cada mañana.'}</p>
        </div>
        ${decide() ? `<button type="button" class="cs-btn-sec" data-pa="generar" ${enCurso || est.ocupado.has('generar') ? 'disabled' : ''}>${enCurso || est.ocupado.has('generar') ? '⏳ Generando…' : (r ? '🔄 Generar de nuevo' : '✨ Generar ideas')}</button>` : ''}
      </div>
      ${tarjetaContexto()}
      ${fallida && !enCurso ? `<p class="insp-proximo">⚠️ La última generación no terminó: ${s(fallida.error || 'error desconocido')}</p>` : ''}
      ${!r ? `<div class="insp-proximo">${enCurso ? '⏳ Se están generando las ideas (tarda 1–2 minutos)…' : 'Aún no hay ideas. Se generan solas cada día a las 5:30 am (hora del centro)' + (decide() ? ', o puedes generarlas ahora.' : '.')}</div>` : `
        ${estrella ? bloqueEstrella(estrella, sum) : ''}
        <div class="pred-dos">
          ${bloqueEmergentes(sum)}
          ${bloqueAlertas(sum)}
        </div>
        <section class="pred-bloque">
          <div class="pred-cab">
            <h3>🏆 Top ${est.ideas.length} ideas</h3>
            <div class="mi-filtros" style="margin:0;">
              <select data-pc="red" aria-label="Red" style="margin:0; width:auto;"><option value="">Todas las redes</option>${Object.entries(REDES).map(([k, t]) => `<option value="${k}" ${est.filtroRed === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
              <select data-pc="formato" aria-label="Formato" style="margin:0; width:auto;"><option value="">Todos los formatos</option>${Object.entries(FORMATOS).map(([k, t]) => `<option value="${k}" ${est.filtroFormato === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
            </div>
          </div>
          ${visibles.length ? `<ol class="pred-lista">${visibles.map(fila).join('')}</ol>` : '<p class="mi-rango">No hay ideas con esos filtros.</p>'}
          <p class="mi-tile-nota">El <strong>Score MAHP Predictivo</strong> (0–100) combina: industria 30%, tu historial 20%, tendencias 20%, temporada 15%, local 10% y aceleración 5%. Si falta un dato, su peso se reparte entre los demás. Las probabilidades comparan contra <em>tu</em> publicación típica (la mediana): 50% = igual que siempre. *Mensajes y conversión son aproximaciones con las conversaciones que llegan después de publicar.</p>
        </section>
        ${bloqueEvolucion(sum)}`}
    </div>`;
}

function tarjetaContexto() {
  const e = est.empresa ?? {};
  const partes = [];
  if (!e.city || !e.state || est.editandoCiudad) {
    if (esAdmin()) {
      partes.push(`<div class="pred-contexto">
        <strong>📍 ¿En qué ciudad está tu negocio?</strong>
        <span class="mi-rango" style="margin:0;">Con la ciudad buscamos ferias, festivales y eventos locales (siempre con su fuente).</span>
        <div class="pred-form">
          <input type="text" id="pred-ciudad" maxlength="80" placeholder="Ciudad (ej. Aguascalientes)" value="${a(e.city)}" aria-label="Ciudad">
          <select id="pred-estado" aria-label="Estado"><option value="">Estado…</option>${ESTADOS.map(x => `<option ${e.state === x ? 'selected' : ''}>${x}</option>`).join('')}</select>
          <button type="button" class="cs-btn-pri" data-pa="guardar-ciudad" ${est.ocupado.has('ciudad') ? 'disabled' : ''}>Guardar</button>
          ${est.editandoCiudad ? '<button type="button" class="cs-btn-sec" data-pa="cancelar-ciudad">Cancelar</button>' : ''}
        </div>
      </div>`);
    } else {
      partes.push('<p class="mi-rango">📍 Sin ciudad registrada: el componente local no cuenta todavía. El administrador puede agregarla aquí.</p>');
    }
  } else {
    partes.push(`<div class="pred-ubicacion">📍 ${s(e.city)}, ${s(e.state)}
      ${esAdmin() ? `<button type="button" class="pred-link" data-pa="editar-ciudad">Cambiar</button>
      <button type="button" class="pred-link" data-pa="contexto" ${est.ocupado.has('contexto') ? 'disabled' : ''}>${est.ocupado.has('contexto') ? '⏳ Buscando eventos…' : '🔎 Buscar eventos de mi ciudad'}</button>` : ''}</div>`);
  }
  if (!e.industry) {
    partes.push(esAdmin()
      ? `<div class="pred-contexto"><strong>🏷️ ¿Cuál es el giro de tu negocio?</strong>
          <span class="mi-rango" style="margin:0;">Así comparamos con negocios parecidos de la red MAHP.</span>
          <select data-pc="giro" aria-label="Giro" style="width:auto;"><option value="">Elige…</option>${Object.entries(GIROS).map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select></div>`
      : '<p class="mi-rango">🏷️ Sin giro registrado: se compara con toda la red MAHP.</p>');
  }
  return partes.join('');
}

function pastilla(score) {
  const n = nivel(score);
  return `<span class="pred-score pred-${n.clave}" title="Score MAHP Predictivo: ${n.texto.slice(3)}"><b>${score}</b> ${n.texto}</span>`;
}

function etiquetas(i) {
  return `<div class="pred-etiquetas">
    <span class="badge">${s(FORMATOS[i.formato] ?? i.formato)}</span>
    <span class="badge">${s(REDES[i.red] ?? i.red)}</span>
    ${i.dificultad ? `<span class="badge">${s(DIFICULTAD[i.dificultad] ?? i.dificultad)}</span>` : ''}
    <span class="badge" title="Confianza: cuántos datos propios respaldan el score">${s(CONFIANZA[i.confianza] ?? i.confianza)}</span>
    ${i.exploracion ? '<span class="badge badge-amber" title="Idea para probar algo nuevo; aún no hay datos que la respalden">🧪 Exploración</span>' : ''}
    ${i.status === 'publicar' ? '<span class="badge badge-green">📅 En calendario</span>' : ''}
  </div>`;
}

function probabilidades(i) {
  const p = i.probs ?? {};
  if (!METRICAS.some(([k]) => p[k] != null)) return '<p class="mi-tile-nota">Probabilidades: se calculan cuando haya al menos 5 publicaciones medidas.</p>';
  return `<dl class="pred-probs">${METRICAS.map(([k, t, proxy]) => `<div><dt>${t}${proxy ? '*' : ''}</dt><dd>${p[k] == null ? '—' : `${p[k]}%`}</dd></div>`).join('')}</dl>`;
}

// Barras horizontales de los 6 componentes (un solo tono; el valor va en texto).
function componentes(i) {
  const sub = i.subscores ?? {};
  const pesos = est.run?.weights && Object.keys(est.run.weights).length ? est.run.weights : null;
  return `<div class="pred-comp" role="list" aria-label="Componentes del score">${COMPONENTES.map(([k, t, w]) => {
    const v = sub[k];
    const peso = Math.round((pesos?.[k] ?? w) * 100);
    return `<div class="pred-comp-fila" role="listitem" title="${a(t)}: ${v == null ? 'sin datos' : v}/100 · peso ${peso}%">
      <span class="pred-comp-nombre">${t} <small>${peso}%</small></span>
      <span class="pred-comp-pista">${v == null ? '' : `<span class="pred-comp-barra" style="width:${Math.max(2, Math.min(100, v))}%"></span>`}</span>
      <span class="pred-comp-valor">${v == null ? 'sin datos' : v}</span>
    </div>`;
  }).join('')}</div>`;
}

function acciones(i, conFecha) {
  if (!decide() || i.status !== 'nueva') return '';
  const cargando = est.ocupado.has(`pub-${i.id}`);
  return `<div class="pred-acciones">
    ${conFecha ? `<input type="date" id="pred-fecha-${i.id}" value="${a(est.run?.summary?.fecha_objetivo || mananaMx())}" min="${a(hoyMx())}" aria-label="Fecha de publicación">` : ''}
    <button type="button" class="cs-btn-pri" data-pa="publicar" data-id="${i.id}" ${cargando ? 'disabled' : ''}>${cargando ? '⏳…' : '📅 Lo publico'}</button>
    <button type="button" class="cs-btn-sec" data-pa="descartar" data-id="${i.id}">Descartar</button>
  </div>`;
}

function detalle(d) {
  if (!d) return '';
  const lista = xs => (xs?.length ? `<ol>${xs.map(x => `<li>${s(x)}</li>`).join('')}</ol>` : '');
  return `<div class="pred-detalle">
    ${d.idea ? `<p><strong>💡 Idea:</strong> ${s(d.idea)}</p>` : ''}
    <p><strong>🎣 Gancho (primeros 3 segundos):</strong> ${s(d.gancho)}</p>
    ${d.guion?.length ? `<div><strong>🎬 Guion</strong>${lista(d.guion)}</div>` : ''}
    ${d.texto_pantalla?.length ? `<p><strong>🔤 Texto en pantalla:</strong> ${d.texto_pantalla.map(t => `<span class="pred-chip">${s(t)}</span>`).join(' ')}</p>` : ''}
    ${d.copy ? `<div><strong>✍️ Copy</strong><p class="pred-copy">${s(d.copy)}</p></div>` : ''}
    ${d.cta ? `<p><strong>👉 CTA:</strong> ${s(d.cta)}</p>` : ''}
    ${d.hashtags?.length ? `<p><strong>#️⃣</strong> ${s(d.hashtags.join(' '))}</p>` : ''}
    ${d.objetivo ? `<p><strong>🎯 Objetivo:</strong> ${s(d.objetivo)}</p>` : ''}
  </div>`;
}

function porQue(i) {
  return `<div class="pred-porque">
    ${(i.reasons ?? []).length ? `<ul>${i.reasons.map(x => `<li>${s(x)}</li>`).join('')}</ul>` : ''}
    ${componentes(i)}
  </div>`;
}

function bloqueEstrella(i, sum) {
  return `<section class="pred-estrella">
    <div class="pred-estrella-cab"><span>⭐ PUBLICA ESTO ${sum.fecha_objetivo === mananaMx() ? 'MAÑANA' : `EL ${s(fechaCorta(sum.fecha_objetivo)).toUpperCase()}`}</span>${pastilla(i.score)}</div>
    <h4>${s(i.title)}</h4>
    ${etiquetas(i)}
    ${i.resumen ? `<p>${s(i.resumen)}</p>` : ''}
    ${i.apoyo ? `<p class="mi-rango" style="margin:0;">Se apoya en: ${s(i.apoyo)}</p>` : ''}
    ${i.detail ? detalle(i.detail) : `<button type="button" class="cs-btn-sec insp-btn" data-pa="detalle" data-id="${i.id}" ${est.ocupado.has(`det-${i.id}`) ? 'disabled' : ''}>${est.ocupado.has(`det-${i.id}`) ? '⏳ Preparando guion…' : '📝 Ver guion completo'}</button>`}
    ${probabilidades(i)}
    <details><summary>¿Por qué esta idea?</summary>${porQue(i)}</details>
    ${acciones(i, true)}
  </section>`;
}

function fila(i) {
  const abierta = est.abiertas.has(i.id);
  return `<li class="pred-fila">
    <div class="pred-fila-cab">
      ${pastilla(i.score)}
      <div class="pred-fila-titulo">
        <strong>${s(i.title)}</strong>
        ${etiquetas(i)}
      </div>
    </div>
    ${probabilidades(i)}
    <button type="button" class="pred-link" data-pa="abrir" data-id="${i.id}" aria-expanded="${abierta}">${abierta ? '▲ Ocultar' : '▼ Ver detalle y por qué'}</button>
    ${abierta ? `
      ${i.resumen ? `<p>${s(i.resumen)}</p>` : ''}
      ${i.apoyo ? `<p class="mi-rango" style="margin:0;">Se apoya en: ${s(i.apoyo)}</p>` : ''}
      ${i.detail ? detalle(i.detail) : `<button type="button" class="cs-btn-sec insp-btn" data-pa="detalle" data-id="${i.id}" ${est.ocupado.has(`det-${i.id}`) ? 'disabled' : ''}>${est.ocupado.has(`det-${i.id}`) ? '⏳ Preparando guion…' : '📝 Ver guion completo'}</button>`}
      ${porQue(i)}
      ${acciones(i, true)}` : ''}
  </li>`;
}

function bloqueEmergentes(sum) {
  const em = sum.emergentes ?? [];
  const ac = sum.tendencias_acelerando ?? [];
  return `<section class="pred-bloque">
    <h3>🚀 Tendencias emergentes</h3>
    ${em.length ? `<ul class="pred-mini">${em.map(e => `<li><strong>${s(e.nombre)}</strong>
      <span>${e.crecimientoPct == null ? `nuevo: ${e.reciente} publicaciones esta semana` : `+${e.crecimientoPct}% vs. su promedio semanal (${e.reciente} esta semana)`}</span>
      ${e.saturado ? '<span class="badge badge-amber" title="Ya concentra más de un tercio de lo reciente">⚠️ Saturándose</span>' : ''}</li>`).join('')}</ul>`
      : '<p class="mi-rango">Ningún tema está creciendo esta semana.</p>'}
    ${ac.length ? `<p class="mi-rango" style="margin:8px 0 4px;">Tendencias externas que aceleran:</p>
      <ul class="pred-mini">${ac.map(t => `<li>${s(t.titulo)} <span>+${t.acelPct}% de ritmo</span></li>`).join('')}</ul>` : ''}
  </section>`;
}

function bloqueAlertas(sum) {
  const al = (sum.alertas ?? []).filter(x => !est.ocultos.has(x.evento_id));
  return `<section class="pred-bloque">
    <h3>⏰ Próximas fechas</h3>
    ${al.length ? `<ul class="pred-mini">${al.map(x => `<li>
      <strong>${TIPO_EVENTO[x.tipo] ?? '📌'} ${s(x.titulo)}</strong>
      <span>${x.dias === 0 ? 'hoy / en curso' : `en ${x.dias} día${x.dias === 1 ? '' : 's'}`}${x.alcance === 'ciudad' ? ' · local' : ''}</span>
      ${x.por_confirmar ? '<span class="badge badge-amber">Por confirmar</span>' : ''}
      ${x.fuente && /^https?:\/\//.test(x.fuente) ? `<a href="${a(x.fuente)}" target="_blank" rel="noopener noreferrer">Fuente</a>` : ''}
      ${decide() ? `<button type="button" class="pred-link" data-pa="ocultar-evento" data-id="${x.evento_id}" title="No aplica a mi negocio">Ocultar</button>` : ''}
    </li>`).join('')}</ul>` : '<p class="mi-rango">Sin fechas importantes en las próximas 3 semanas.</p>'}
  </section>`;
}

// Sparkline del score medio del top 5 en las últimas corridas (una serie, sin leyenda).
function bloqueEvolucion(sum) {
  const puntos = est.runs.filter(r => r.status === 'lista' && r.summary?.top5_media != null)
    .map(r => ({ fecha: r.run_date, v: r.summary.top5_media })).reverse();
  const falt = (sum.faltantes ?? []).map(k => COMPONENTES.find(c => c[0] === k)?.[1] ?? k);
  const base = `<p class="mi-tile-nota">🧠 Aprendiendo: con ${sum.piezas_propias ?? 0} publicaciones tuyas medidas y ${sum.piezas_red ?? 0} de la red MAHP${sum.ambito_red === 'giro' ? ' de tu giro' : ''}. Cuando se publiquen las ideas, sus resultados ajustarán los pesos.${falt.length ? ` Aún sin datos: ${s(falt.join(', '))}.` : ''}</p>`;
  if (puntos.length < 2) {
    return `<section class="pred-bloque"><h3>📈 Evolución</h3><p class="mi-rango">La gráfica aparece desde el segundo día. Hoy el top 5 promedia <strong>${sum.top5_media ?? '—'}</strong>.</p>${base}</section>`;
  }
  const W = 280, H = 64, PX = 6, PY = 8;
  const x = k => PX + (k * (W - 2 * PX)) / (puntos.length - 1);
  // Eje ajustado al rango de los datos (±10) para que se note la tendencia; la referencia 50 solo si cae dentro.
  const vs = puntos.map(p => p.v);
  const lo = Math.max(0, Math.min(...vs) - 10), hi = Math.min(100, Math.max(...vs) + 10);
  const y = v => PY + ((hi - v) * (H - 2 * PY)) / (hi - lo || 1);
  const ruta = puntos.map((p, k) => `${k ? 'L' : 'M'}${x(k).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  const ult = puntos[puntos.length - 1];
  const prim = puntos[0];
  const dif = ult.v - prim.v;
  return `<section class="pred-bloque">
    <h3>📈 Evolución del score (top 5)</h3>
    <div class="pred-spark">
      <svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Score medio del top 5: de ${prim.v} a ${ult.v} en ${puntos.length} días">
        ${lo <= 50 && hi >= 50 ? `<line x1="${PX}" x2="${W - PX}" y1="${y(50)}" y2="${y(50)}" class="pred-spark-ref"/>` : ''}
        <path d="${ruta}" class="pred-spark-linea"/>
        <circle cx="${x(puntos.length - 1)}" cy="${y(ult.v)}" r="4" class="pred-spark-punto"/>
        ${puntos.map((p, k) => `<circle cx="${x(k)}" cy="${y(p.v)}" r="9" class="pred-spark-hit"><title>${s(fechaCorta(p.fecha))}: ${p.v}</title></circle>`).join('')}
      </svg>
      <div><b>${ult.v}</b><span class="mi-rango" style="margin:0;">${dif === 0 ? 'igual' : `${dif > 0 ? '▲ +' : '▼ '}${dif}`} desde el ${s(fechaCorta(prim.fecha))}</span></div>
    </div>
    <details><summary>Ver datos</summary><table class="pred-tabla"><thead><tr><th>Día</th><th>Score medio top 5</th></tr></thead>
      <tbody>${puntos.map(p => `<tr><td>${s(fechaCorta(p.fecha))}</td><td>${p.v}</td></tr>`).join('')}</tbody></table></details>
    ${base}
  </section>`;
}

// ── Acciones ────────────────────────────────────────────────────────
async function invocar(body) {
  const { data, error } = await est.sb.functions.invoke('predictivo', { body: { ...body, company_id: est.companyId } });
  if (error) {
    let msg = 'No se pudo completar. Intenta de nuevo.';
    try { msg = (await error.context?.json())?.error || msg; } catch { /* sin cuerpo */ }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

async function conOcupado(clave, fn) {
  if (est.ocupado.has(clave)) return;
  est.ocupado.add(clave);
  pintar();
  try { await fn(); } catch (e) { showToast(e.message || 'Error', 'error'); } finally { est.ocupado.delete(clave); pintar(); }
}

async function clic(ev) {
  const b = ev.target.closest('[data-pa]');
  if (!b || !est.el.contains(b)) return;
  const id = Number(b.dataset.id);
  const idea = est.ideas.find(i => i.id === id);
  switch (b.dataset.pa) {
    case 'abrir':
      est.abiertas.has(id) ? est.abiertas.delete(id) : est.abiertas.add(id);
      pintar();
      break;
    case 'generar':
      if (est.run && !(await showConfirm('¿Generar las ideas de nuevo? Se reemplazan las que no has mandado al calendario.'))) return;
      await conOcupado('generar', async () => {
        const r = await invocar({ action: 'generar' });
        if (r?.error) throw new Error(r.error);
        showToast('Ideas actualizadas');
        await cargar();
      });
      break;
    case 'detalle':
      await conOcupado(`det-${id}`, async () => {
        const r = await invocar({ action: 'detalle', idea_id: id });
        if (idea) idea.detail = r.detail;
      });
      break;
    case 'publicar': {
      const fecha = est.el.querySelector(`#pred-fecha-${id}`)?.value || mananaMx();
      await conOcupado(`pub-${id}`, async () => {
        await invocar({ action: 'publicar', idea_id: id, fecha });
        if (idea) idea.status = 'publicar';
        showToast(`Agregada al calendario para el ${fechaCorta(fecha)}`);
      });
      break;
    }
    case 'descartar':
      await conOcupado(`des-${id}`, async () => {
        await invocar({ action: 'descartar', idea_id: id });
        est.ideas = est.ideas.filter(i => i.id !== id);
      });
      break;
    case 'ocultar-evento':
      if (!(await showConfirm('¿Ocultar esta fecha? Dejará de tomarse en cuenta para tus ideas.'))) return;
      await conOcupado(`evt-${id}`, async () => {
        const { error } = await est.sb.from('company_event_hidden').insert({ company_id: est.companyId, event_id: id });
        if (error && error.code !== '23505') throw new Error(error.message);
        est.ocultos.add(id);
      });
      break;
    case 'editar-ciudad': est.editandoCiudad = true; pintar(); break;
    case 'cancelar-ciudad': est.editandoCiudad = false; pintar(); break;
    case 'guardar-ciudad': {
      const ciudad = est.el.querySelector('#pred-ciudad')?.value.trim();
      const estado = est.el.querySelector('#pred-estado')?.value;
      if (!ciudad || !estado) { showToast('Escribe la ciudad y elige el estado', 'error'); return; }
      await conOcupado('ciudad', async () => {
        const { error } = await est.sb.rpc('set_company_location', { p_company_id: est.companyId, p_city: ciudad, p_state: estado });
        if (error) throw new Error(error.message);
        const { data } = await est.sb.from('companies').select('city, state, industry').eq('id', est.companyId).maybeSingle();
        est.empresa = data ?? est.empresa;
        est.editandoCiudad = false;
        showToast('Ciudad guardada. Buscando eventos locales…');
      });
      if (est.empresa?.city) await buscarEventos();
      break;
    }
    case 'contexto': await buscarEventos(); break;
  }
}

async function buscarEventos() {
  await conOcupado('contexto', async () => {
    const r = await invocar({ action: 'contexto' });
    const n = r?.encontrados ?? null;
    showToast(n == null ? 'Eventos de tu ciudad actualizados' : `Se encontraron ${n} eventos con fuente (${r.nuevos ?? 0} nuevos). Se usarán en las próximas ideas.`);
  });
}

async function cambio(ev) {
  const t = ev.target;
  if (t.dataset.pc === 'red') { est.filtroRed = t.value; pintar(); }
  else if (t.dataset.pc === 'formato') { est.filtroFormato = t.value; pintar(); }
  else if (t.dataset.pc === 'giro' && t.value) {
    const { error } = await est.sb.rpc('set_company_industry', { p_company_id: est.companyId, p_industry: t.value });
    if (error) { showToast(error.message, 'error'); return; }
    est.empresa.industry = t.value;
    showToast('Giro guardado');
    pintar();
  }
}
