// Contenido IA — Contexto de marca (v65). Memoria persistente que toda
// generación y el agente usan automáticamente (brand_profiles). Productos,
// servicios y datos del negocio NO se capturan aquí: vienen de la base de
// conocimiento del Social Hub (knowledge_entries), para no duplicarlos.
import { ctx, esc, puedeAdministrar, toast } from './comun.js';

let cont = null, marca = null, conocimiento = [];

export async function render(el) {
  cont = el;
  const [{ data: m }, { data: k }, { data: emp }] = await Promise.all([
    ctx.sb.from('brand_profiles').select('*').eq('company_id', ctx.companyId).maybeSingle(),
    ctx.sb.from('knowledge_entries').select('kind, title').eq('company_id', ctx.companyId).eq('status', 'publicado').is('deleted_at', null).limit(100),
    ctx.sb.from('companies').select('name, industry, industry_other, city, state').eq('id', ctx.companyId).maybeSingle(),
  ]);
  marca = m; conocimiento = k ?? [];
  pintar(emp);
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
      <div class="cx-marca-grid">
        <div class="cx-form">
          <label>¿Qué es tu negocio? <small class="cx-mute">en tus palabras</small>
            <textarea id="mk-description" rows="3" maxlength="2000" placeholder="Ej. Marisquería familiar en Aguascalientes desde 2015, famosa por su ceviche y aguachile." ${dis}>${esc(m.description ?? '')}</textarea></label>
          <label>Público objetivo
            <textarea id="mk-audience" rows="3" maxlength="1500" placeholder="Ej. Familias y grupos de amigos de 25 a 45 años que salen el fin de semana." ${dis}>${esc(m.audience ?? '')}</textarea></label>
          <label>Tono de comunicación
            <textarea id="mk-tone" rows="2" maxlength="800" placeholder="Ej. Alegre y cercano, hablamos de tú, con humor sin groserías." ${dis}>${esc(m.tone ?? '')}</textarea></label>
          <div class="cx-chips-sel" id="mk-words">${PALABRAS.map(p => `<button type="button" class="cx-chip ${(m.tone_words ?? []).includes(p) ? 'on' : ''}" data-word="${p}" ${dis}>${p}</button>`).join('')}</div>
          <label>Lo que la marca nunca dice
            <textarea id="mk-avoid" rows="2" maxlength="800" placeholder="Ej. No usamos 'barato'; no hablamos de política; no prometemos tiempos de entrega." ${dis}>${esc(m.avoid ?? '')}</textarea></label>
          <label>Objetivos de negocio
            <textarea id="mk-goals" rows="2" maxlength="1000" placeholder="Ej. Llenar los martes y miércoles; crecer pedidos a domicilio." ${dis}>${esc(m.goals ?? '')}</textarea></label>
        </div>
        <div class="cx-form">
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
