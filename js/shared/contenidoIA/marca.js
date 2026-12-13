// Contenido IA — Contexto de marca (v65). Memoria persistente que toda
// generación y el agente usan automáticamente (brand_profiles). Productos,
// servicios y datos del negocio NO se capturan aquí: vienen de la base de
// conocimiento del Social Hub (knowledge_entries), para no duplicarlos.
// v73 (RFC-006 fase 1): ✨ Analizar marca. La Edge Function "inteligencia"
// propone el manual (brand_analyses) y aquí se acepta campo por campo.
import { ctx, esc, fechaHora, invocar, puedeAdministrar, toast } from './comun.js';

let cont = null, marca = null, conocimiento = [], analisis = null, sondeo = null;

export async function render(el) {
  cont = el;
  const [{ data: m }, { data: k }, { data: emp }, { data: an }] = await Promise.all([
    ctx.sb.from('brand_profiles').select('*').eq('company_id', ctx.companyId).maybeSingle(),
    ctx.sb.from('knowledge_entries').select('kind, title').eq('company_id', ctx.companyId).eq('status', 'publicado').is('deleted_at', null).limit(100),
    ctx.sb.from('companies').select('name, industry, industry_other, city, state').eq('id', ctx.companyId).maybeSingle(),
    puedeAdministrar()
      ? ctx.sb.from('brand_analyses').select('*').eq('company_id', ctx.companyId).order('created_at', { ascending: false }).limit(1).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  marca = m; conocimiento = k ?? []; analisis = an ?? null;
  pintar(emp);
  pintarAnalisis();
}

const PALABRAS = ['cercano', 'divertido', 'elegante', 'familiar', 'profesional', 'auténtico', 'moderno', 'tradicional', 'atrevido', 'cálido', 'premium', 'juvenil'];

function pintar(emp) {
  const m = marca ?? {};
  const editable = puedeAdministrar();
  const dis = editable ? '' : 'disabled';
  const paleta = Array.isArray(m.palette) && m.palette.length ? m.palette : [{ nombre: 'Principal', hex: '#7C3AED' }];
  const cuenta = t => conocimiento.filter(x => x.kind === t).length;
  const completo = ['description', 'audience', 'tone', 'goals'].filter(c => (m[c] ?? '').trim()).length;
  cont.innerHTML = `
    <div class="cx-marca">
      <div class="cx-marca-intro">
        <div><h3>Contexto de marca</h3><p class="cx-mute">Todo lo que Claude genera en Contenido IA usa esta información automáticamente.</p></div>
        <div class="cx-progreso"><span>${completo}/4</span><small>campos clave</small></div>
      </div>
      ${editable ? '' : '<p class="mi-aviso">Solo el administrador o un director pueden editar la marca.</p>'}
      ${editable ? '<div id="mk-analisis"></div>' : ''}
      <div class="cx-marca-grid">
        <div class="cx-form">
          <label>¿Qué es tu negocio? <small class="cx-mute">en tus palabras</small>
            <textarea id="mk-description" rows="3" maxlength="2000" placeholder="Ej. Marisquería familiar en Aguascalientes desde 2015, famosa por su ceviche y aguachile." ${dis}>${esc(m.description ?? '')}</textarea></label>
          <label>Público objetivo
            <textarea id="mk-audience" rows="3" maxlength="1500" placeholder="Ej. Familias y grupos de amigos de 25 a 45 años que salen el fin de semana." ${dis}>${esc(m.audience ?? '')}</textarea></label>
          <label>Tono de comunicación
            <textarea id="mk-tone" rows="2" maxlength="800" placeholder="Ej. Alegre y cercano, hablamos de tú, con humor sin groserías." ${dis}>${esc(m.tone ?? '')}</textarea></label>
          <div class="cx-chips-sel" id="mk-words">${PALABRAS.map(p => `<button type="button" class="cx-chip ${(m.tone_words ?? []).includes(p) ? 'on' : ''}" data-word="${p}" ${dis}>${p}</button>`).join('')}</div>
          <label>Personalidad <small class="cx-mute">si tu marca fuera una persona</small>
            <textarea id="mk-personality" rows="2" maxlength="800" placeholder="Ej. El tío divertido que siempre invita la botana: generoso, bromista y muy de familia." ${dis}>${esc(m.personality ?? '')}</textarea></label>
          <label>Valores <small class="cx-mute">uno por línea</small>
            <textarea id="mk-values" rows="3" placeholder="Ej.&#10;Frescura&#10;Hospitalidad" ${dis}>${esc((m.brand_values ?? []).join('\n'))}</textarea></label>
          <label>Diferenciadores <small class="cx-mute">qué te hace distinto; uno por línea</small>
            <textarea id="mk-differentiators" rows="3" placeholder="Ej.&#10;Pescado traído de Mazatlán cada mañana" ${dis}>${esc((m.differentiators ?? []).join('\n'))}</textarea></label>
          <label>Lo que la marca nunca dice
            <textarea id="mk-avoid" rows="2" maxlength="800" placeholder="Ej. No usamos 'barato'; no hablamos de política; no prometemos tiempos de entrega." ${dis}>${esc(m.avoid ?? '')}</textarea></label>
          <label>Objetivos de negocio
            <textarea id="mk-goals" rows="2" maxlength="1000" placeholder="Ej. Llenar los martes y miércoles; crecer pedidos a domicilio." ${dis}>${esc(m.goals ?? '')}</textarea></label>
        </div>
        <div class="cx-form">
          <label>Sitio web<input type="url" id="mk-website" maxlength="300" value="${esc(m.website ?? '')}" placeholder="https://tunegocio.com" ${dis}></label>
          <label>Keywords <small class="cx-mute">lo que tus clientes buscarían, separado por comas</small>
            <textarea id="mk-keywords" rows="2" placeholder="Ej. mariscos, aguachile, comida de mar Aguascalientes" ${dis}>${esc((m.keywords ?? []).join(', '))}</textarea></label>
          <label>Paleta visual</label>
          <div id="mk-paleta">${paleta.map((p, i) => filaColor(p, i, dis)).join('')}</div>
          ${editable ? '<button type="button" class="btn-sm cx-sec" data-mk="color">+ Color</button>' : ''}
          <div class="cx-paleta-prev">${paleta.map(p => `<span style="background:${/^#[0-9a-f]{3,8}$/i.test(p.hex) ? p.hex : '#ccc'}" title="${esc(p.nombre)}"></span>`).join('')}</div>
          <label>Tipografías<input type="text" id="mk-fonts" maxlength="200" value="${esc(m.fonts ?? '')}" placeholder="Ej. Poppins para títulos, Inter para textos" ${dis}></label>
          <label>Idiomas del contenido
            <select id="mk-lang" ${dis}>
              <option value="es" ${(m.languages ?? ['es']).join(',') === 'es' ? 'selected' : ''}>Español</option>
              <option value="es,en" ${(m.languages ?? []).join(',') === 'es,en' ? 'selected' : ''}>Español e inglés</option>
              <option value="en" ${(m.languages ?? []).join(',') === 'en' ? 'selected' : ''}>Inglés</option>
            </select></label>
          <div class="cx-reuso">
            <h4>Ya lo sabe la IA</h4>
            <p class="cx-mute">Estos datos vienen de otras secciones; no hace falta repetirlos.</p>
            <ul>
              <li>🏪 <b>${esc(emp?.name ?? 'Tu negocio')}</b>${emp?.city ? ` · ${esc(emp.city)}${emp.state ? `, ${esc(emp.state)}` : ''}` : ''}</li>
              <li>📦 ${cuenta('producto')} productos y ${cuenta('servicio')} servicios</li>
              <li>🏷️ ${cuenta('promocion')} promociones · ${cuenta('horario')} horarios · ${cuenta('faq')} preguntas frecuentes</li>
            </ul>
            <p class="cx-mute">Edítalos en <b>Social Hub → Asistente de IA → Base de conocimiento</b>.</p>
          </div>
        </div>
      </div>
      ${editable ? '<button type="button" class="cx-primario" data-mk="guardar"><i class="fa-solid fa-floppy-disk"></i> Guardar contexto de marca</button>' : ''}
      ${m.updated_at ? `<p class="cx-mute" style="margin-top:8px;">Última actualización: ${new Date(m.updated_at).toLocaleString('es-MX')}</p>` : ''}
    </div>`;
  cont.onclick = clic;
  cont.oninput = e => {
    if (e.target.matches('.mk-hex-txt')) { const c = e.target.closest('.mk-color').querySelector('.mk-hex'); if (/^#[0-9a-f]{6}$/i.test(e.target.value)) c.value = e.target.value; }
    if (e.target.matches('.mk-hex')) e.target.closest('.mk-color').querySelector('.mk-hex-txt').value = e.target.value;
  };
}

function filaColor(p, i, dis) {
  const hex = /^#[0-9a-f]{6}$/i.test(p.hex ?? '') ? p.hex : '#7C3AED';
  return `<div class="mk-color"><input type="color" class="mk-hex" value="${hex}" ${dis}><input type="text" class="mk-hex-txt" value="${esc(p.hex ?? hex)}" maxlength="9" ${dis}>
    <input type="text" class="mk-nombre" value="${esc(p.nombre ?? '')}" placeholder="Nombre (ej. Azul mar)" maxlength="30" ${dis}>
    ${dis ? '' : '<button type="button" class="cx-ico" data-mk="quitar" title="Quitar"><i class="fa-solid fa-xmark"></i></button>'}</div>`;
}

async function clic(e) {
  const w = e.target.closest('[data-word]');
  if (w && !w.disabled) { w.classList.toggle('on'); return; }
  const a = e.target.closest('[data-mk]')?.dataset.mk;
  if (a === 'color') {
    const box = cont.querySelector('#mk-paleta');
    if (box.children.length >= 10) { toast('Máximo 10 colores', 'error'); return; }
    box.insertAdjacentHTML('beforeend', filaColor({ nombre: '', hex: '#3B82F6' }, box.children.length, ''));
  }
  if (a === 'quitar') e.target.closest('.mk-color').remove();
  if (a === 'guardar') guardar(e.target.closest('button'));
  if (a === 'analizar') analizar(e.target.closest('button'));
  if (a === 'aplicar') aplicar(e.target.closest('button'));
  if (a === 'descartar') { localStorage.setItem(claveVisto(analisis.id), '1'); pintarAnalisis(); }
  if (a === 'ver') { localStorage.removeItem(claveVisto(analisis.id)); pintarAnalisis(); }
}

/** Texto de un campo de lista → arreglo limpio, sin repetidos. */
function lista(sel, sep, max, largo) {
  const vistos = new Set();
  return (cont.querySelector(sel)?.value ?? '').split(sep).map(s => s.trim().replace(/^#/, '').slice(0, largo))
    .filter(s => s && !vistos.has(s.toLowerCase()) && vistos.add(s.toLowerCase())).slice(0, max);
}

// ── ✨ Analizar marca (v73) ─────────────────────────────────────────
const ETIQUETAS = {
  description: 'Descripción del negocio', audience: 'Público objetivo', tone: 'Tono de comunicación', tone_words: 'Palabras del tono',
  personality: 'Personalidad', brand_values: 'Valores', keywords: 'Keywords', differentiators: 'Diferenciadores',
  avoid: 'Lo que la marca nunca dice', palette: 'Paleta visual', fonts: 'Tipografías', website: 'Sitio web',
};
const FUENTE = {
  sitio_web: '🌐 Sitio web', busqueda_web: '🔎 Búsqueda web', instagram: '📸 Instagram', facebook: '📘 Facebook',
  publicaciones: '📝 Tus publicaciones', conocimiento: '📚 Base de conocimiento', logo: '🎨 Logo', estimacion: '🤔 Estimación de la IA',
};
const claveVisto = id => `mahp-marca-analisis:${ctx.companyId}:${id}`;
const vacio = v => v == null || v === '' || (Array.isArray(v) && !v.length);

function mostrarValor(campo, v) {
  if (vacio(v)) return '<span class="cx-mute">(vacío)</span>';
  if (campo === 'palette') return `<span class="mk-an-paleta">${v.map(c => `<span style="background:${/^#[0-9a-f]{6}$/i.test(c.hex) ? c.hex : '#ccc'}" title="${esc(c.nombre)} ${esc(c.hex)}"></span>`).join('')}</span> ${v.map(c => esc(c.nombre)).join(', ')}`;
  if (Array.isArray(v)) return v.map(x => `<span class="mk-an-chip">${esc(x)}</span>`).join(' ');
  return esc(v);
}

function pintarAnalisis() {
  const box = cont.querySelector('#mk-analisis');
  if (!box) return;
  clearTimeout(sondeo);
  const a = analisis;
  const boton = (texto = '✨ Analizar marca') => `<button type="button" class="cx-primario" data-mk="analizar">${texto}</button>`;
  const intro = '<p class="cx-mute">Claude lee tu Instagram, Facebook, sitio web, publicaciones y logo, y te propone el manual de marca. Tú eliges qué guardar.</p>';
  if (!a) { box.innerHTML = `<div class="mk-an">${boton()}${intro}</div>`; return; }
  if (a.status === 'generando' && Date.now() - Date.parse(a.updated_at ?? a.created_at) > 6 * 60_000) {
    box.innerHTML = `<div class="mk-an"><p class="mk-an-error">⚠️ El análisis se detuvo.</p>${boton('✨ Intentar de nuevo')}</div>`;
    return;
  }
  if (a.status === 'generando') {
    box.innerHTML = `<div class="mk-an"><p><i class="fa-solid fa-spinner fa-spin"></i> <b>Analizando tu marca…</b> Tarda 1 o 2 minutos; puedes seguir trabajando.</p></div>`;
    sondeo = setTimeout(async () => {
      if (!cont?.isConnected) return;
      const { data } = await ctx.sb.from('brand_analyses').select('*').eq('id', a.id).maybeSingle();
      if (data) analisis = data;
      pintarAnalisis();
    }, 5000);
    return;
  }
  if (a.status === 'error') {
    box.innerHTML = `<div class="mk-an"><p class="mk-an-error">⚠️ ${esc(a.error ?? 'El análisis no se completó.')}</p>${boton('✨ Intentar de nuevo')}</div>`;
    return;
  }
  if (localStorage.getItem(claveVisto(a.id))) {
    box.innerHTML = `<div class="mk-an mk-an-mini">${boton('✨ Analizar de nuevo')}<button type="button" class="btn-sm cx-sec" data-mk="ver">Ver el último análisis (${esc(fechaHora(a.created_at))})</button></div>`;
    return;
  }
  const p = a.propuesta ?? {};
  const ins = a.insumos ?? {};
  const leido = [
    ins.instagram && '📸 Instagram', ins.facebook && '📘 Facebook', ins.sitio_web && '🌐 sitio web',
    ins.publicaciones ? `📝 ${ins.publicaciones} publicaciones` : null, ins.conocimiento ? `📚 ${ins.conocimiento} datos del negocio` : null, ins.logo ? '🎨 logo' : null,
  ].filter(Boolean);
  const m = marca ?? {};
  const filas = Object.keys(ETIQUETAS).filter(c => p[c]).map(c => {
    const x = p[c];
    const marcado = vacio(m[c]) ? 'checked' : '';
    return `<label class="mk-an-fila">
      <input type="checkbox" data-campo="${c}" ${marcado}>
      <div>
        <div class="mk-an-tit"><b>${ETIQUETAS[c]}</b> <span class="mk-an-fuente ${x.fuente === 'estimacion' ? 'est' : ''}">${FUENTE[x.fuente] ?? esc(x.fuente)}</span>
          ${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">ver fuente</a>` : ''}</div>
        <div class="mk-an-nuevo">${mostrarValor(c, x.valor)}</div>
        <div class="mk-an-porque">${esc(x.por_que)}</div>
        ${vacio(m[c]) ? '' : `<div class="mk-an-actual">Actual: ${mostrarValor(c, m[c])}</div>`}
      </div></label>`;
  }).join('');
  box.innerHTML = `
    <div class="mk-an">
      <div class="mk-an-cab">
        <div><h4>✨ Propuesta de Claude</h4><p class="cx-mute">${esc(fechaHora(a.created_at))} · Leyó: ${leido.join(' · ') || 'solo los datos de MAHP'}</p></div>
        <button type="button" class="btn-sm cx-sec" data-mk="descartar">Ocultar</button>
      </div>
      <p class="cx-mute">Marca lo que quieres guardar. Ya vienen marcados los campos que tienes vacíos; lo que ya escribiste solo cambia si lo marcas.</p>
      ${filas || '<p class="cx-mute">No hubo propuestas nuevas.</p>'}
      ${(a.fuentes ?? []).length ? `<p class="cx-mute mk-an-fuentes">Fuentes: ${a.fuentes.map(f => `<a href="${esc(f.url)}" target="_blank" rel="noopener noreferrer">${esc(f.title || f.url)}</a>`).join(' · ')}</p>` : ''}
      <div class="mk-an-acciones">
        ${filas ? '<button type="button" class="cx-primario" data-mk="aplicar"><i class="fa-solid fa-floppy-disk"></i> Guardar lo seleccionado</button>' : ''}
        ${boton('✨ Analizar de nuevo')}
      </div>
    </div>`;
}

async function analizar(boton) {
  boton.disabled = true;
  try {
    const r = await invocar({ action: 'analizar_marca' }, 'inteligencia');
    analisis = { id: r.id, status: 'generando', created_at: new Date().toISOString() };
    pintarAnalisis();
  } catch (err) {
    toast(err.message, 'error');
    boton.disabled = false;
  }
}

/** Pasa los campos marcados al formulario y guarda con el botón de siempre. */
async function aplicar(boton) {
  const p = analisis?.propuesta ?? {};
  const marcados = [...cont.querySelectorAll('#mk-analisis input[data-campo]:checked')].map(i => i.dataset.campo).filter(c => p[c]);
  if (!marcados.length) { toast('Marca al menos un campo', 'error'); return; }
  for (const c of marcados) {
    const v = p[c].valor;
    if (c === 'tone_words') cont.querySelectorAll('#mk-words .cx-chip').forEach(b => b.classList.toggle('on', v.includes(b.dataset.word)));
    else if (c === 'palette') cont.querySelector('#mk-paleta').innerHTML = v.map((col, i) => filaColor(col, i, '')).join('');
    else if (c === 'keywords') cont.querySelector('#mk-keywords').value = v.join(', ');
    else if (c === 'brand_values') cont.querySelector('#mk-values').value = v.join('\n');
    else if (Array.isArray(v)) cont.querySelector(`#mk-${c}`).value = v.join('\n');
    else cont.querySelector(`#mk-${c}`).value = v;
  }
  localStorage.setItem(claveVisto(analisis.id), '1');
  await guardar(boton);
}

async function guardar(boton) {
  const v = id => cont.querySelector(id).value.trim() || null;
  const palette = [...cont.querySelectorAll('.mk-color')].map(f => ({
    nombre: f.querySelector('.mk-nombre').value.trim().slice(0, 30) || 'Color',
    hex: (/^#[0-9a-f]{3,8}$/i.test(f.querySelector('.mk-hex-txt').value.trim()) ? f.querySelector('.mk-hex-txt').value.trim() : f.querySelector('.mk-hex').value).toUpperCase(),
  })).slice(0, 10);
  const fila = {
    company_id: ctx.companyId,
    description: v('#mk-description'), audience: v('#mk-audience'), tone: v('#mk-tone'), avoid: v('#mk-avoid'), goals: v('#mk-goals'),
    fonts: v('#mk-fonts'), palette,
    tone_words: [...cont.querySelectorAll('#mk-words .cx-chip.on')].map(b => b.dataset.word),
    // v73
    personality: v('#mk-personality'),
    website: /^https?:\/\//i.test(v('#mk-website') ?? '') ? v('#mk-website').slice(0, 300) : null,
    brand_values: lista('#mk-values', /\n/, 10, 60),
    differentiators: lista('#mk-differentiators', /\n/, 8, 160),
    keywords: lista('#mk-keywords', /[,\n]/, 20, 40),
    languages: cont.querySelector('#mk-lang').value.split(','),
    updated_by: ctx.perfil.id, updated_at: new Date().toISOString(),
  };
  boton.disabled = true;
  const { error } = await ctx.sb.from('brand_profiles').upsert(fila, { onConflict: 'company_id' });
  boton.disabled = false;
  if (error) { toast(`No se pudo guardar: ${error.message}`, 'error'); return; }
  toast('Contexto de marca guardado');
  await render(cont);
}
