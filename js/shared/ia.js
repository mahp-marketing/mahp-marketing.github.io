import { sHtml as s } from '../ui.js';

const CANALES_DEFECTO = ['Instagram', 'Facebook', 'TikTok', 'Operaciones'];

const CANAL_COLORS = {
  'instagram': { bg: '#fce7f3', color: '#9d174d' },
  'facebook':  { bg: '#dbeafe', color: '#1e40af' },
  'tiktok':    { bg: '#f0fdf4', color: '#166534' },
};

const CANAL_CAL_COLOR = {
  'instagram':   '#e91e8c',
  'facebook':    '#1877f2',
  'tiktok':      '#010101',
  'operaciones': '#f59e0b',
};

function canalStyle(canal) {
  const key = canal.toLowerCase();
  const c = CANAL_COLORS[key];
  return c
    ? `background:${c.bg}; color:${c.color};`
    : 'background:var(--surface-1); color:var(--text-secondary);';
}

const RANGO_ACTIVIDADES_POR_FRECUENCIA = {
  '1 por semana': [4, 5],
  '2 por semana': [8, 10],
  '3 por semana': [12, 14],
  '5 por semana': [20, 22],
  'Diario':       [28, 31],
};

const MAX_OBJETIVO = 7000; // caracteres del objetivo que se mandan a la IA
const ROL_TEXTO = { collaborator: 'colaborador', director: 'director', company_admin: 'administrador' };

async function cargarEquipo(supabase, companyId) {
  const { data } = await supabase.from('company_members')
    .select('id, full_name, role')
    .eq('company_id', companyId).eq('active', true)
    .in('role', ['collaborator', 'director'])
    .order('full_name');
  return (data ?? []).filter(m => m.full_name);
}

const normalizarNombre = t => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// Id del miembro que la IA sugirió (por nombre; tolera acentos y
// nombre incompleto). null si no coincide nadie.
function idSugerido(equipo, nombre) {
  const n = normalizarNombre(nombre);
  if (!n) return null;
  const exacto = equipo.find(m => normalizarNombre(m.full_name) === n);
  if (exacto) return exacto.id;
  const parcial = equipo.filter(m => normalizarNombre(m.full_name).includes(n) || n.includes(normalizarNombre(m.full_name)));
  return parcial.length === 1 ? parcial[0].id : null;
}

function pasosDe(a) {
  return Array.isArray(a.como) ? a.como.filter(Boolean) : (a.como ? [a.como] : []);
}

// Texto que se guarda en actividades.descripcion (lo ve quien la hace).
function descripcionCompleta(a) {
  const partes = [];
  if (a.descripcion) partes.push(String(a.descripcion).trim());
  const pasos = pasosDe(a);
  if (pasos.length) partes.push('Cómo llevarla a cabo:\n' + pasos.map((p, i) => `${i + 1}. ${String(p).trim()}`).join('\n'));
  if (a.perfil_responsable || a.responsable) {
    partes.push('Responsable sugerido: ' + [a.perfil_responsable, a.responsable].filter(Boolean).join(' — '));
  }
  return partes.join('\n\n') || null;
}

function mesFormateado(yyyymm) {
  const [y, m] = yyyymm.split('-');
  return new Date(+y, +m - 1, 1).toLocaleDateString('es-MX', { month: 'long', year: 'numeric' });
}

function fechaFormateada(yyyy_mm_dd) {
  const d = new Date(yyyy_mm_dd + 'T12:00');
  return d.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }) +
    ' · ' + d.toLocaleDateString('es-MX', { weekday: 'long' });
}

// ── Formulario ────────────────────────────────────────────────
export async function renderFormIA(supabase, companyId, showToast) {
  const cont = document.getElementById('formIA');
  if (!cont) return;

  const mesDefault = new Date().toISOString().slice(0, 7);

  const [{ data: campanias }, { data: canalesBD }] = await Promise.all([
    supabase.from('campaigns').select('id, name').eq('company_id', companyId).eq('status', 'activa'),
    supabase.from('social_channels').select('id, name, icon').eq('company_id', companyId).order('name'),
  ]);

  const canales = canalesBD?.length ? canalesBD : CANALES_DEFECTO.map((n, i) => ({ id: i, name: n, icon: '' }));

  const optsCampanias = [
    '<option value="">Sin campaña específica</option>',
    ...(campanias ?? []).map(c => `<option value="${c.id}">${s(c.name)}</option>`)
  ].join('');

  cont.innerHTML = `
    <div class="ia-form-section">
      <div class="ia-form-row">
        <div class="ia-form-group">
          <label class="ia-form-label">Campaña</label>
          <select id="iaCampania" class="ia-form-select">${optsCampanias}</select>
        </div>
        <div class="ia-form-group">
          <label class="ia-form-label">Mes</label>
          <input type="month" id="iaMes" class="ia-form-input" value="${mesDefault}">
        </div>
      </div>

      <div class="ia-form-group">
        <label class="ia-form-label">Canales</label>
        <div class="ia-canales-grid">
          ${canales.map(c => `
            <label class="ia-canal-chip">
              <input type="checkbox" name="iaCanal" value="${s(c.name)}" checked>
              ${c.icon ? s(c.icon) + ' ' : ''}${s(c.name)}
            </label>`).join('')}
        </div>
      </div>

      <div class="ia-form-group">
        <label class="ia-form-label">Frecuencia de publicación</label>
        <select id="iaFrecuencia" class="ia-form-select">
          <option value="1 por semana">1 por semana</option>
          <option value="2 por semana">2 por semana</option>
          <option value="3 por semana" selected>3 por semana</option>
          <option value="5 por semana">5 por semana</option>
          <option value="Diario">Diario</option>
        </select>
      </div>

      <div class="ia-form-group">
        <label class="ia-form-label">Contexto adicional</label>
        <textarea id="iaContexto" class="ia-form-textarea"
          placeholder="Describe tu negocio, promociones especiales, eventos del mes..."></textarea>
      </div>

      <button class="ia-btn-generar" onclick="window._generarCalendario()">
        ✨ Generar calendario
      </button>
    </div>`;

  window._generarCalendario = () => generarCalendarioIA(supabase, companyId, showToast);
}

// ── Llamada a la API ──────────────────────────────────────────
export async function generarCalendarioIA(supabase, companyId, showToast) {
  const resultado = document.getElementById('resultadoIA');
  const btn = document.querySelector('.ia-btn-generar');

  const campaignId = document.getElementById('iaCampania')?.value || null;
  const mes        = document.getElementById('iaMes')?.value || new Date().toISOString().slice(0, 7);
  const frecuencia = document.getElementById('iaFrecuencia')?.value || '3 por semana';
  const contexto   = document.getElementById('iaContexto')?.value?.trim() || 'Negocio general';

  const canalesChecked = [...document.querySelectorAll('input[name="iaCanal"]:checked')]
    .map(el => el.value);

  if (!canalesChecked.length) {
    showToast('Selecciona al menos un canal.', 'error');
    return;
  }

  let nombreCampania = 'Sin campaña';
  let objetivoCampania = '';
  if (campaignId) {
    const sel = document.getElementById('iaCampania');
    nombreCampania = sel?.options[sel.selectedIndex]?.text || 'Sin campaña';
    const { data: camp } = await supabase.from('campaigns').select('objective').eq('id', campaignId).maybeSingle();
    // Tope para no pasar el límite de tamaño de generar-calendario.
    objetivoCampania = String(camp?.objective ?? '').trim().slice(0, MAX_OBJETIVO);
  }

  // Equipo de la empresa, para que la IA sugiera quién hace cada actividad.
  const equipo = await cargarEquipo(supabase, companyId);
  const listaEquipo = equipo.length
    ? equipo.map(m => `- ${m.full_name} (${ROL_TEXTO[m.role] ?? m.role})`).join('\n')
    : '(sin miembros registrados)';

  const rangoActividades = RANGO_ACTIVIDADES_POR_FRECUENCIA[frecuencia] ?? [12, 14];

  const prompt = `Eres un experto en marketing digital.
Genera un calendario de actividades para el mes de ${mesFormateado(mes)} para la campaña "${nombreCampania}".
${objetivoCampania ? `
OBJETIVO DE LA CAMPAÑA (cada actividad debe servir a este objetivo):
"""
${objetivoCampania}
"""
` : ''}
Canales seleccionados: ${canalesChecked.join(', ')}
Frecuencia: ${frecuencia}
Contexto del negocio: ${contexto}

Equipo disponible (nombre y rol):
${listaEquipo}

Responde ÚNICAMENTE con un JSON válido, sin texto adicional, sin bloques de código, sin explicaciones. El formato exacto es:

{
  "actividades": [
    {
      "titulo": "Título de la actividad",
      "canal": "Nombre del canal",
      "fecha": "YYYY-MM-DD",
      "descripcion": "Qué se va a publicar o hacer y cómo apoya el objetivo de la campaña (2-3 frases)",
      "como": ["Paso 1 concreto", "Paso 2", "Paso 3"],
      "perfil_responsable": "Qué perfil debe hacerla (ej. community manager, cocina, fotografía)",
      "responsable": "Nombre EXACTO de una persona del equipo disponible, o vacío si nadie encaja"
    }
  ]
}

Genera entre ${rangoActividades[0]} y ${rangoActividades[1]} actividades distribuidas en el mes de ${mes}.
Usa fechas reales del mes solicitado (formato YYYY-MM-DD).
Los títulos deben ser concretos y accionables.
En "como" da de 3 a 5 pasos prácticos y breves (qué grabar o diseñar, texto sugerido, horario de publicación, cómo medir el resultado).
Reparte las actividades entre las personas del equipo según su rol; no inventes nombres.`;

  if (resultado) {
    resultado.innerHTML = `
      <div class="ia-spinner-box">
        <div class="ia-spinner"></div>
        <p class="ia-spinner-text">Claude está creando tu calendario...</p>
        <p class="ia-spinner-sub">Esto puede tomar unos segundos</p>
      </div>`;
  }
  if (btn) btn.disabled = true;

  try {
    const { data, error } = await supabase.functions.invoke('generar-calendario', {
      body: { prompt, company_id: companyId }
    });

    if (error) {
      // FunctionsHttpError trae la respuesta en error.context: se muestra
      // el mensaje de la función ("límite diario", etc.) en vez de "non-2xx".
      let msg = error.message ?? 'Error al llamar a la función de IA';
      try { const b = await error.context?.json?.(); if (b?.error) msg = b.error; } catch { /* sin cuerpo JSON */ }
      throw new Error(msg);
    }
    if (data?.error) throw new Error(data.error);

    const texto = data.choices?.[0]?.message?.content ?? '';

    let parsed;
    try {
      parsed = JSON.parse(texto);
    } catch {
      const match = texto.match(/\{[\s\S]*\}/);
      if (match) parsed = JSON.parse(match[0]);
      else throw new Error('La respuesta no contiene JSON válido.');
    }

    const actividades = parsed.actividades ?? [];
    if (!actividades.length) throw new Error('El modelo no generó actividades.');

    await renderResultadoIA(actividades, campaignId, mes, supabase, companyId, showToast);
  } catch (err) {
    showToast('Error al generar: ' + err.message, 'error');
    if (resultado) resultado.innerHTML = '';
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ── Mostrar resultado ─────────────────────────────────────────
export async function renderResultadoIA(actividades, campaignId, mes, supabase, companyId, showToast) {
  const cont = document.getElementById('resultadoIA');
  if (!cont) return;

  const equipo = await cargarEquipo(supabase, companyId);
  const opciones = (elegido) => [
    '<option value="">Sin asignar</option>',
    ...equipo.map(m => `<option value="${m.id}" ${m.id === elegido ? 'selected' : ''}>${s(m.full_name)} (${ROL_TEXTO[m.role] ?? m.role})</option>`)
  ].join('');
  const sugeridos = actividades.map(a => idSugerido(equipo, a.responsable) ?? '');

  cont.innerHTML = `
    <div class="ia-resultado-box">
      <div class="ia-resultado-header">
        <span class="ia-resultado-title">✨ Calendario generado — ${mesFormateado(mes)}</span>
        <div class="ia-resultado-actions">
          <button class="btn-regenerar" onclick="window._generarCalendario()">↺ Regenerar</button>
          <button class="btn-publicar" onclick="window._publicarCalendario()">Publicar al equipo →</button>
        </div>
      </div>
      <div class="ia-form-group" style="margin-bottom:12px;">
        <label class="ia-form-label">Asignar todas las actividades a</label>
        <select id="iaAsignarA" class="ia-form-select">
          <option value="__ia">Como sugirió la IA (cada una por separado)</option>
          ${opciones(null)}
        </select>
      </div>
      <div class="ia-act-list">
        ${actividades.map((a, i) => {
          const pasos = pasosDe(a);
          return `
          <details class="ia-act-det">
            <summary class="ia-act-item" style="cursor:pointer; flex-wrap:wrap;">
              <div class="ia-act-titulo">${s(a.titulo)}</div>
              <div class="ia-act-fecha">${fechaFormateada(a.fecha)}</div>
              <span class="ia-act-canal" style="${canalStyle(a.canal || '')}">${s(a.canal)}</span>
            </summary>
            <div style="padding:.6rem 1rem .9rem; font-size:13px; display:grid; gap:8px;">
              ${a.descripcion ? `<div><strong>Qué y por qué:</strong> ${s(a.descripcion)}</div>` : ''}
              ${pasos.length ? `<div><strong>Cómo llevarla a cabo:</strong><ol style="margin:4px 0 0 1.2rem; padding:0;">${pasos.map(p => `<li>${s(p)}</li>`).join('')}</ol></div>` : ''}
              ${a.perfil_responsable || a.responsable ? `<div><strong>Quién:</strong> ${s([a.perfil_responsable, a.responsable].filter(Boolean).join(' — '))}</div>` : ''}
              <label class="ia-form-label" style="margin:0;">Asignar a
                <select class="ia-form-select ia-asignar-uno" data-i="${i}">${opciones(sugeridos[i])}</select>
              </label>
            </div>
          </details>`;
        }).join('')}
      </div>
      <p class="ia-nota">
        Abre cada actividad para ver qué hacer, cómo y quién la hace. Al publicar,
        se agregan al calendario y aparecen en "Mis tareas" de la persona asignada
        con la descripción y los pasos.
      </p>
    </div>`;

  // "Asignar todas a" cambia todos los selectores; "Como sugirió la IA" los regresa.
  document.getElementById('iaAsignarA').onchange = (ev) => {
    cont.querySelectorAll('.ia-asignar-uno').forEach(sel => {
      sel.value = ev.target.value === '__ia' ? sugeridos[Number(sel.dataset.i)] : ev.target.value;
    });
  };

  window._publicarCalendario = () => {
    const asignados = actividades.map((_, i) => cont.querySelector(`.ia-asignar-uno[data-i="${i}"]`)?.value || null);
    publicarCalendario(actividades, campaignId, companyId, supabase, showToast, asignados);
  };
}

// ── Publicar en Supabase ──────────────────────────────────────
// assigned_to: un id para todas, o un arreglo con uno por actividad.
export async function publicarCalendario(actividades, campaignId, companyId, supabase, showToast, assigned_to = null) {
  const filas = actividades.map((a, i) => ({
    company_id:   companyId,
    campaign_id:  campaignId || null,
    assigned_to:  (Array.isArray(assigned_to) ? assigned_to[i] : assigned_to) || null,
    titulo:       a.titulo,
    canal:        a.canal,
    descripcion:  descripcionCompleta(a),
    fecha:        a.fecha,
    status:       'pendiente',
    progress_pct: 0,
    color:        CANAL_CAL_COLOR[a.canal?.toLowerCase()] ?? '#6366f1',
  }));

  const { error } = await supabase.from('actividades').insert(filas);

  if (error) {
    showToast('Error al publicar: ' + error.message, 'error');
    return;
  }

  showToast('✅ Calendario publicado al equipo');

  const resultado = document.getElementById('resultadoIA');
  const formIA    = document.getElementById('formIA');
  if (resultado) resultado.innerHTML = '';
  if (formIA) formIA.style.display = 'block';

  if (window._recargarActividades) await window._recargarActividades();
}
