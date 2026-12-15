// Directorio de contactos y promociones (v42) — pestaña Redes sociales.
//
// Lista a cada persona que escribió por Messenger o Instagram: usuario,
// nombre, red, seguidores, si sigue a la cuenta (solo Instagram lo da),
// último mensaje y si su ventana de 24 h de Meta sigue abierta.
// Etiquetas y "no enviar promociones" los edita cualquier miembro (RLS
// de customers, v20). El envío de promociones lo hacen admin y director
// por la Edge Function "promociones": solo a quien escribió en las
// últimas 24 h (regla de Meta), nunca fuera de esa ventana.
import { sHtml as s, showToast, showConfirm, showPrompt } from '../ui.js';

const VENTANA_MS = (23 * 60 + 45) * 60_000;   // mismo margen que el servidor
const POR_PAGINA = 100;
const RED = { instagram: ['📸', 'Instagram'], facebook: ['📘', 'Facebook'] };
// Adjuntos de la promoción: mismos límites que la bandeja (Messenger: 25 MB; Instagram: imágenes hasta 8 MB).
const MAX_ADJUNTOS = 5;
const MAX_BYTES_ADJUNTO = 25 * 1024 * 1024;
const ACEPTA = 'image/*,video/*,audio/*,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip';
const tipoDeArchivo = f => f.type.startsWith('image/') ? 'image' : f.type.startsWith('video/') ? 'video' : f.type.startsWith('audio/') ? 'audio' : 'file';
const ICONO_TIPO = { image: '🖼️', video: '🎬', audio: '🎤', file: '📄' };
// Contactos de prueba: los que tienen esta etiqueta. El modo prueba solo les envía a ellos.
const ETIQUETA_PRUEBA = 'prueba';
const esDePrueba = c => (c.customer?.tags ?? []).includes(ETIQUETA_PRUEBA);
const MAX_ELEGIDOS = 20;   // personas elegidas por prueba (igual en el servidor)
// Rangos de seguidores: [mínimo, máximo). Meta solo da el dato en Instagram.
const SEGUIDORES = { a: ['Menos de 1,000', 0, 1000], b: ['1,000 a 10,000', 1000, 10000], c: ['10,000 a 100,000', 10000, 100000], d: ['100,000 o más', 100000, Infinity] };
const SIGUE = { si: 'Nos siguen', no: 'No nos siguen', nd: 'Sin dato (Facebook)' };
const tamanoLegible = b => b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;

const est = {
  supabase: null, companyId: null, cont: null, rol: null,
  contactos: [], envios: [], programadas: [], filtro: { texto: '', red: '', tag: '', ventana: false, sigue: '', seguidores: '', orden: '' }, mostrar: POR_PAGINA,
  // La promoción en curso sobrevive a los repintados (filtros, etiquetas).
  promo: promoVacia(false),
};
// Función (no constante): se usa arriba, al crear `est`.
function promoVacia(abierta) { return { abierta, mensaje: '', adjuntos: [], prueba: false, elegidos: [], busca: { texto: '', sigue: '', seguidores: '' }, programar: false, cuando: '', diaria: false, hasta: '' }; }
const puedePromover = () => ['company_admin', 'director', 'super_admin'].includes(est.rol);

export async function renderContactos(supabase, companyId, idCont) {
  Object.assign(est, { supabase, companyId, cont: document.getElementById(idCont) });
  if (!est.cont) return;
  if (!est.cont.dataset.enlazado) {
    est.cont.addEventListener('click', manejarClic);
    est.cont.addEventListener('change', manejarCambio);
    est.cont.addEventListener('input', e => {
      if (e.target.id === 'ct-buscar') { est.filtro.texto = e.target.value; est.mostrar = POR_PAGINA; pintarLista(); }
      if (e.target.id === 'ct-mensaje') est.promo.mensaje = e.target.value;
      if (e.target.id === 'ct-busca-prueba') { est.promo.busca.texto = e.target.value; pintarResultadosPrueba(); }
      if (e.target.id === 'ct-hasta') est.promo.hasta = e.target.value;
      if (e.target.id === 'ct-cuando') est.promo.cuando = e.target.value;
    });
    est.cont.addEventListener('toggle', e => { if (e.target.classList?.contains('ct-promo')) est.promo.abierta = e.target.open; }, true);
    est.cont.dataset.enlazado = '1';
  }
  await cargar();
}

async function cargar() {
  const sb = est.supabase;
  const [{ data: rol }, { data, error }] = await Promise.all([
    sb.rpc('my_role'),
    sb.from('customer_identities')
      .select('id, channel, external_id, display_name, username, profile_name, avatar_url, follower_count, is_user_follow_business, is_business_follow_user, profile_checked_at, last_inbound_at, created_at, customer:customers(id, full_name, tags, promo_opt_out)')
      .eq('company_id', est.companyId).order('last_inbound_at', { ascending: false, nullsFirst: false }).limit(3000),
  ]);
  if (error) { est.cont.innerHTML = `<p class="mi-vacio">No se pudo cargar el directorio: ${s(error.message)}</p>`; return; }
  est.rol = rol;
  est.contactos = data ?? [];
  if (puedePromover()) {
    const [{ data: envios }, { data: programadas }] = await Promise.all([
      sb.from('promo_broadcasts').select('id, message, total, sent, failed, status, created_at, filters')
        .eq('company_id', est.companyId).order('created_at', { ascending: false }).limit(10),
      // Pendientes, y las que no se enviaron en los últimos 7 días (para decir por qué).
      sb.from('promo_schedules').select('*')
        .eq('company_id', est.companyId).neq('status', 'cancelada')
        .or(`status.in.(programada,enviando),and(detail.not.is.null,send_at.gte.${new Date(Date.now() - 7 * 86_400_000).toISOString()})`)
        .order('send_at').limit(40),
    ]);
    est.envios = envios ?? [];
    est.programadas = programadas ?? [];
  }
  pintar();
}

const abierta = c => c.last_inbound_at && Date.now() - Date.parse(c.last_inbound_at) < VENTANA_MS;
const nombre = c => c.profile_name || c.customer?.full_name || c.display_name || '(sin nombre)';
const etiquetas = () => [...new Set(est.contactos.flatMap(c => c.customer?.tags ?? []))].sort((a, b) => a.localeCompare(b, 'es'));

function hace(f) {
  if (!f) return '—';
  const min = (Date.now() - Date.parse(f)) / 60000;
  if (min < 60) return `hace ${Math.max(1, Math.round(min))} min`;
  if (min < 1440) return `hace ${Math.round(min / 60)} h`;
  if (min < 2880) return 'ayer';
  return new Date(f).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' });
}

const normal = x => (x ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');   // sin acentos
/** Busca por nombre, @usuario o etiqueta, rango de seguidores y si nos sigue. */
function coincide(c, { texto, sigue, seguidores }) {
  const t = normal(texto.trim()).replace(/^[@#]/, '');
  const [, min, max] = SEGUIDORES[seguidores] ?? [];
  const dato = c.channel === 'instagram' ? c.is_user_follow_business : null;
  return (!t || [nombre(c), c.username, ...(c.customer?.tags ?? [])].some(x => normal(x).includes(t)))
    && (!seguidores || (c.follower_count != null && c.follower_count >= min && c.follower_count < max))
    && (!sigue || (sigue === 'si' ? dato === true : sigue === 'no' ? dato === false : dato == null));
}

const opciones = (pares, actual) => pares.map(([k, t]) => `<option value="${k}" ${actual === k ? 'selected' : ''}>${t}</option>`).join('');
const selectSigue = (attr, v) => `<select ${attr} aria-label="Si nos siguen" style="margin:0; width:auto;"><option value="">Nos sigan o no</option>${opciones(Object.entries(SIGUE), v)}</select>`;
const selectSeguidores = (attr, v) => `<select ${attr} aria-label="Seguidores que tienen" style="margin:0; width:auto;"><option value="">Cualquier número de seguidores</option>${opciones(Object.entries(SEGUIDORES).map(([k, [t]]) => [k, t]), v)}</select>`;

function filtrados() {
  const f = est.filtro;
  const lista = est.contactos.filter(c =>
    (!f.red || c.channel === f.red) &&
    (!f.tag || (c.customer?.tags ?? []).includes(f.tag)) &&
    (!f.ventana || (abierta(c) && !c.customer?.promo_opt_out)) &&
    coincide(c, f));
  if (f.orden === 'seguidores') lista.sort((a, b) => (b.follower_count ?? -1) - (a.follower_count ?? -1));
  if (f.orden === 'nombre') lista.sort((a, b) => nombre(a).localeCompare(nombre(b), 'es'));
  return lista;
}

function pintar() {
  const total = est.contactos.length;
  const abiertos = est.contactos.filter(c => abierta(c) && !c.customer?.promo_opt_out).length;
  const sinPerfil = est.contactos.filter(c => !c.profile_checked_at).length;
  const f = est.filtro;
  est.cont.innerHTML = `
    <div class="mi-tiles" style="margin-bottom:10px;">
      <div class="mi-tile"><div class="mi-tile-titulo">Contactos</div><div class="mi-tile-valor">${total.toLocaleString('es-MX')}</div></div>
      <div class="mi-tile"><div class="mi-tile-titulo">Pueden recibir promoción ahora</div><div class="mi-tile-valor">${abiertos.toLocaleString('es-MX')}</div><div class="mi-tile-nota">escribieron en las últimas 24 h</div></div>
      <div class="mi-tile"><div class="mi-tile-titulo">Te siguen (Instagram)</div><div class="mi-tile-valor">${est.contactos.filter(c => c.is_user_follow_business === true).length.toLocaleString('es-MX')}</div></div>
    </div>
    ${puedePromover() ? panelPromocion(abiertos) : ''}
    <div class="mi-filtros" style="margin-top:10px;">
      <input type="search" id="ct-buscar" placeholder="Buscar nombre, @usuario o etiqueta…" value="${s(f.texto)}" style="margin:0; width:auto; min-width:220px;">
      <select data-filtro="red" style="margin:0; width:auto;"><option value="">Todas las redes</option>${Object.entries(RED).map(([k, [, t]]) => `<option value="${k}" ${f.red === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <select data-filtro="tag" style="margin:0; width:auto;"><option value="">Todas las etiquetas</option>${etiquetas().map(t => `<option value="${s(t)}" ${f.tag === t ? 'selected' : ''}>${s(t)}</option>`).join('')}</select>
      <label class="cm-control"><input type="checkbox" data-filtro="ventana" ${f.ventana ? 'checked' : ''}> Solo ventana abierta (24 h)</label>
      ${selectSigue('data-filtro="sigue"', f.sigue)}
      ${selectSeguidores('data-filtro="seguidores"', f.seguidores)}
      <select data-filtro="orden" aria-label="Orden" style="margin:0; width:auto;"><option value="">Más recientes primero</option>${opciones([['seguidores', 'Más seguidores primero'], ['nombre', 'Por nombre']], f.orden)}</select>
      <button class="mi-actualizar" data-accion="csv">⬇ Descargar CSV</button>
      ${puedePromover() && sinPerfil ? `<button class="mi-actualizar" data-accion="perfiles" title="Pide a Meta el usuario y los seguidores de quienes aún no los tienen">↻ Completar perfiles (${sinPerfil})</button>` : ''}
    </div>
    ${puedePromover() && (f.sigue || f.seguidores || f.texto || f.ventana) ? AVISO_FILTROS : '<span id="ct-aviso-filtros"></span>'}
    <div id="ct-lista"></div>
    <p class="mi-tile-nota" style="margin-top:6px;">Meta solo dice si alguien te sigue en <strong>Instagram</strong>; en Facebook aparece "—". El perfil se actualiza cuando la persona escribe (máximo una vez por semana).</p>`;
  pintarLista();
}

const AVISO_FILTROS = '<p class="mi-tile-nota" id="ct-aviso-filtros" style="margin:6px 0 0;">La búsqueda y los filtros de seguidores solo cambian esta lista. «Enviar promoción» usa únicamente los de red y etiqueta.</p>';

function pintarLista() {
  const f = est.filtro, aviso = est.cont.querySelector('#ct-aviso-filtros');
  if (aviso && puedePromover()) aviso.outerHTML = f.sigue || f.seguidores || f.texto || f.ventana ? AVISO_FILTROS : '<span id="ct-aviso-filtros"></span>';
  const div = est.cont.querySelector('#ct-lista');
  if (!div) return;
  const lista = filtrados();
  if (!lista.length) {
    div.innerHTML = `<p class="mi-rango">${est.contactos.length ? 'Nadie coincide con los filtros.' : 'Todavía no hay contactos: aparecen aquí cuando alguien escribe por Messenger o Instagram.'}</p>`;
    return;
  }
  const visibles = lista.slice(0, est.mostrar);
  div.innerHTML = `
    <div class="ct-tabla-wrap"><table class="ct-tabla">
      <thead><tr><th>Contacto</th><th>Red</th><th>Seguidores</th><th>Te sigue</th><th>Último mensaje</th><th>Etiquetas</th><th>Promociones</th></tr></thead>
      <tbody>${visibles.map(fila).join('')}</tbody>
    </table></div>
    <p class="mi-tile-nota">${visibles.length} de ${lista.length} contactos${lista.length > visibles.length ? ` · <button class="cm-link" style="color:var(--indigo,#6D28D9);" data-accion="mas">Ver más</button>` : ''}</p>`;
  div.querySelectorAll('[data-avatar]').forEach(sp => {
    const url = sp.dataset.avatar;
    if (!/^https:\/\//.test(url)) return;
    const img = document.createElement('img');
    img.alt = ''; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer';
    img.onerror = () => img.remove();
    img.src = url;
    sp.prepend(img);
  });
}

function fila(c) {
  const [icono, red] = RED[c.channel] ?? ['', c.channel];
  const sigue = c.channel !== 'instagram' || c.is_user_follow_business == null ? '<span title="Meta no lo informa">—</span>'
    : c.is_user_follow_business ? '<span class="badge badge-green">Sí</span>' : '<span class="badge badge-slate">No</span>';
  const tags = c.customer?.tags ?? [];
  return `<tr>
    <td><div class="ct-contacto"><span class="ct-avatar" data-avatar="${s(c.avatar_url ?? '')}"></span>
      <div><div class="ct-nombre">${s(nombre(c))}</div>${c.username ? `<div class="mi-tile-nota">@${s(c.username)}</div>` : ''}</div></div></td>
    <td>${icono} ${red}</td>
    <td>${c.follower_count == null ? '—' : Number(c.follower_count).toLocaleString('es-MX')}</td>
    <td>${sigue}</td>
    <td>${s(hace(c.last_inbound_at))}${abierta(c) ? ' <span class="badge badge-green" title="Puede recibir una promoción ahora">24 h</span>' : ''}</td>
    <td><div class="ct-tags">${tags.map(t => `<span class="ct-tag">${s(t)}<button class="cm-link" data-accion="quitar-tag" data-cliente="${c.customer?.id}" data-tag="${s(t)}" aria-label="Quitar etiqueta ${s(t)}">✕</button></span>`).join('')}
      ${c.customer ? `<button class="cm-link" style="color:var(--indigo,#6D28D9);" data-accion="agregar-tag" data-cliente="${c.customer.id}">+ etiqueta</button>` : ''}
      ${c.customer && puedePromover() && !esDePrueba(c) ? `<button class="cm-link ct-marcar-prueba" data-accion="marcar-prueba" data-cliente="${c.customer.id}" title="Recibirá las promociones de prueba">🧪 Prueba</button>` : ''}</div></td>
    <td>${c.customer ? `<label class="cm-control" title="Si la persona pidió no recibir promociones"><input type="checkbox" data-optout="${c.customer.id}" ${c.customer.promo_opt_out ? 'checked' : ''}> No enviar</label>` : ''}</td>
  </tr>`;
}

// ── Elegir personas para la prueba ───────────────────────────────
const elegidosPrueba = () => est.promo.elegidos.map(id => est.contactos.find(c => c.id === id)).filter(Boolean);
const insigniaVentana = c => c.customer?.promo_opt_out ? '<span class="badge badge-slate" title="Está marcada como No enviar">no enviar</span>'
  : abierta(c) ? '<span class="badge badge-green" title="Puede recibir la prueba ahora">24 h</span>' : '<span class="badge badge-slate" title="Debe escribirte primero">sin ventana</span>';

function resultadosPrueba() {
  const b = est.promo.busca;
  if (!b.texto.trim() && !b.sigue && !b.seguidores) return '<p class="mi-tile-nota" style="margin:6px 0 0;">Escribe un nombre o @usuario, o usa los filtros.</p>';
  const lista = est.contactos.filter(c => c.customer && coincide(c, b));
  if (!lista.length) return '<p class="mi-tile-nota" style="margin:6px 0 0;">Nadie coincide.</p>';
  // Primero quienes pueden recibirla ahora.
  lista.sort((x, y) => Number(!!abierta(y)) - Number(!!abierta(x)));
  return `<div class="ct-res">${lista.slice(0, 8).map(c => `<label class="ct-res-fila"><input type="checkbox" data-elegir="${c.id}" ${est.promo.elegidos.includes(c.id) ? 'checked' : ''}>
      <span class="ct-res-nombre">${RED[c.channel]?.[0] ?? ''} ${s(nombre(c))}${c.username ? ` <span class="mi-tile-nota">@${s(c.username)}</span>` : ''}</span>
      <span class="mi-tile-nota">${c.follower_count == null ? '' : `${Number(c.follower_count).toLocaleString('es-MX')} seguidores`}${c.channel === 'instagram' && c.is_user_follow_business != null ? ` · ${c.is_user_follow_business ? 'nos sigue' : 'no nos sigue'}` : ''}</span>
      ${insigniaVentana(c)}</label>`).join('')}</div>
    ${lista.length > 8 ? `<p class="mi-tile-nota" style="margin:4px 0 0;">Mostrando 8 de ${lista.length}. Escribe más para encontrarla.</p>` : ''}`;
}
function pintarResultadosPrueba() {
  const div = est.cont.querySelector('#ct-res-prueba');
  if (div) div.innerHTML = resultadosPrueba();
}

function buscadorPrueba() {
  const el = elegidosPrueba(), b = est.promo.busca;
  return `<div class="ct-elegir">
    <div class="mi-tile-titulo">👤 Elegir a quién (opcional)</div>
    <div class="ct-prog-hora">
      <input type="search" id="ct-busca-prueba" aria-label="Buscar persona para la prueba" placeholder="Buscar nombre o @usuario…" value="${s(b.texto)}" style="min-width:220px;">
      ${selectSigue('data-busca="sigue"', b.sigue)}${selectSeguidores('data-busca="seguidores"', b.seguidores)}
    </div>
    <div id="ct-res-prueba">${resultadosPrueba()}</div>
    ${el.length ? `<div class="ct-prueba-lista"><strong style="font-size:12px;">Solo se enviará a:</strong>${el.map(c => `<span class="ct-adj">${RED[c.channel]?.[0] ?? ''} ${s(nombre(c))} ${insigniaVentana(c)}
      <button type="button" class="cm-link" data-accion="quitar-elegido" data-id="${c.id}" aria-label="Quitar a ${s(nombre(c))}">✕</button></span>`).join('')}</div>` : ''}
  </div>`;
}

function panelPrueba() {
  const pruebas = est.contactos.filter(esDePrueba);
  const listos = pruebas.filter(c => abierta(c) && !c.customer?.promo_opt_out).length;
  return `<div class="ct-prueba ${est.promo.prueba ? 'activa' : ''}">
    <label class="cm-control"><input type="checkbox" data-promo="prueba" ${est.promo.prueba ? 'checked' : ''}> <strong>🧪 Modo prueba:</strong> enviar solo a mis contactos de prueba</label>
    ${est.promo.prueba ? `${buscadorPrueba()}${est.promo.elegidos.length ? '' : `<div class="mi-tile-titulo" style="margin-top:8px;">Si no eliges a nadie, se envía a todos tus contactos de prueba:</div>
      <div class="ct-prueba-lista">${pruebas.length
      ? pruebas.map(c => `<span class="ct-adj">${RED[c.channel]?.[0] ?? ''} ${s(nombre(c))} ${abierta(c) ? '<span class="badge badge-green" title="Puede recibir la prueba ahora">24 h</span>' : '<span class="badge badge-slate" title="Debe escribirte primero">sin ventana</span>'}
          <button type="button" class="cm-link" data-accion="quitar-prueba" data-cliente="${c.customer.id}" aria-label="Quitar de prueba">✕</button></span>`).join('')
      : '<span class="mi-tile-nota">Aún no tienes contactos de prueba. Pulsa «🧪 Prueba» en la fila de un contacto de abajo, o elige a alguien arriba.</span>'}</div>`}
      <p class="mi-tile-nota" style="margin:4px 0 0;">${pruebas.length && !est.promo.elegidos.length ? `${listos} de ${pruebas.length} pueden recibirla ahora. ` : ''}Por la regla de Meta, cada persona debe escribirte primero (vale 24 h). Las pruebas no activan la espera de 10 minutos.</p>` : ''}
  </div>`;
}

// ── Programar ────────────────────────────────────────────────────
const aCampoFecha = d => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);   // hora local para datetime-local
const fechaLarga = f => new Date(f).toLocaleString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', hour12: true });

/** Próxima vez que el reloj marque esa hora (0 = las 12 de la noche que viene). */
function proximaHora(h) {
  const d = new Date();
  d.setHours(h, 0, 0, 0);
  if (d.getTime() < Date.now() + 3 * 60_000) d.setDate(d.getDate() + 1);
  return d;
}

function panelProgramar() {
  const p = est.promo;
  return `<div class="ct-programar ${p.programar ? 'activa' : ''}">
    <label class="cm-control"><input type="checkbox" data-promo="programar" ${p.programar ? 'checked' : ''}> <strong>⏰ Programar:</strong> que se envíe sola a la hora que elijas</label>
    ${p.programar ? `<div class="ct-prog-hora" role="group" aria-label="Frecuencia">
        ${[[false, '1️⃣ Una sola vez'], [true, '🔁 Todos los días']].map(([v, t]) => `<button type="button" class="ct-hora ${p.diaria === v ? 'elegida' : ''}" data-accion="frecuencia" data-v="${v ? 1 : 0}" aria-pressed="${p.diaria === v}">${t}</button>`).join('')}
      </div>
      <div class="ct-prog-hora">
        ${p.diaria ? '<span class="mi-tile-nota">Primer envío:</span>' : ''}
        <input type="datetime-local" id="ct-cuando" aria-label="Fecha y hora del envío" value="${s(p.cuando)}" min="${aCampoFecha(new Date())}">
        ${[[0, '🌙 12 de la noche'], [9, '☀️ 9 de la mañana'], [19, '🌆 7 de la tarde']].map(([h, t]) => `<button type="button" class="ct-hora" data-accion="hora" data-h="${h}">${t}</button>`).join('')}
      </div>
      ${p.diaria ? `<label class="ct-prog-hora ct-hasta"><span class="mi-tile-nota">Último día (opcional):</span><input type="date" id="ct-hasta" value="${s(p.hasta)}" min="${s(p.cuando.slice(0, 10))}"></label>
      <p class="mi-tile-nota" style="margin:6px 0 0;">Cada día a esa hora le llegará a quienes te hayan escrito en las últimas 24 horas y <strong>aún no la hayan recibido</strong>. El primer día va a todos los disponibles y después solo a los que se vayan sumando: nadie la recibe dos veces. La puedes pausar cuando quieras. Meta no permite escribir a un seguidor nuevo que todavía no te ha mandado mensaje.</p>` : `<p class="mi-tile-nota" style="margin:6px 0 0;">Le llegará a todos los que te hayan escrito en las 24 horas <strong>antes de esa hora</strong> (regla de Meta), aunque sean más de 200. La lista se arma en ese momento. No necesitas dejar MAHP abierto.</p>`}` : ''}
  </div>`;
}

function listaProgramadas() {
  if (!est.programadas.length) return '';
  return `<div class="mi-tile-titulo" style="margin-top:10px;">⏰ Programadas</div>
    <div style="display:grid; gap:4px; margin-top:4px;">${est.programadas.map(p => {
      const f = p.filters ?? {}, n = f.adjuntos?.length ?? 0;
      const a = [f.prueba && `🧪 Prueba${f.identidades?.length ? ` (${f.identidades.length} elegida${f.identidades.length > 1 ? 's' : ''})` : ''}`, f.channel && RED[f.channel]?.[1], f.tag && !f.prueba && `#${f.tag}`].filter(Boolean).join(' · ') || 'Todos los disponibles';
      const viva = p.status === 'programada' || p.status === 'enviando', pausada = viva && p.paused_at;
      const hora = new Date(p.send_at).toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit', hour12: true });
      const cuando = p.repeat_daily && viva
        ? `<strong>🔁 Diaria, ${s(hora)}</strong><br><span class="mi-tile-nota">${pausada ? '' : `Próxima: ${s(fechaLarga(p.send_at))}<br>`}${Number(p.sent_total ?? 0).toLocaleString('es-MX')} enviadas${p.ends_at ? ` · hasta el ${s(new Date(p.ends_at).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }))}` : ''}</span>`
        : s(fechaLarga(p.send_at));
      const boton = (accion, texto, clase) => `<button type="button" class="${clase}" data-accion="${accion}" data-id="${p.id}">${texto}</button>`;
      return `<div class="ct-envio ct-envio-prog ${pausada ? 'pausada' : ''}"><span>${cuando}</span>
        <span>${pausada ? '⏸️ En pausa' : p.status === 'enviando' ? '⏳ Enviando…' : p.detail ? `⚠️ ${s(p.detail)}` : s(a)}</span>
        <span class="mi-tile-nota">${s((p.message || '').slice(0, 80))}${n ? ` 📎 ${n}` : ''}</span>
        <span class="ct-prog-acc">${!viva ? '' : pausada ? boton('reanudar-prog', '▶️ Reanudar', 'ct-hora') : boton('pausar-prog', '⏸️ Pausar', 'ct-hora')}
          ${viva && (pausada || p.status === 'programada') ? boton('cancelar-prog', 'Cancelar', 'ct-cancelar') : ''}</span></div>`;
    }).join('')}</div>`;
}

function panelPromocion(abiertos) {
  const f = est.filtro;
  return `
    <details class="mi-bloque ct-promo" ${est.promo.abierta ? 'open' : ''}>
      <summary><h3 style="margin:0;">📣 Enviar promoción <span class="mi-sub">· a quienes escribieron en las últimas 24 h (${abiertos})</span></h3></summary>
      <div style="margin-top:8px;">
        <p class="mi-tile-nota" style="margin:0 0 6px;">Regla de Meta: solo se puede escribir a quien te escribió en las últimas 24 horas. Para llegar a todos tus contactos usa un anuncio con el público "personas que enviaron un mensaje" en el Administrador de anuncios. Se usan los filtros de red y etiqueta de abajo; no se envía a quien marcó "No enviar".</p>
        ${panelPrueba()}
        <textarea id="ct-mensaje" rows="3" maxlength="1000" placeholder="Escribe la promoción… (opcional si adjuntas archivos)" style="margin:0 0 6px;">${s(est.promo.mensaje)}</textarea>
        <div class="ct-adjuntos">
          <button type="button" class="ct-adjuntar" data-accion="adjuntar" ${est.promo.adjuntos.length >= MAX_ADJUNTOS ? 'disabled' : ''}>📎 Adjuntar imagen, video, audio o archivo</button>
          <span class="mi-tile-nota">Hasta ${MAX_ADJUNTOS} · máx. 25 MB cada uno (en Instagram las imágenes hasta 8 MB)</span>
          <div class="ct-adj-lista">${est.promo.adjuntos.map((f, i) => `<span class="ct-adj">${ICONO_TIPO[tipoDeArchivo(f)]} <span class="ct-adj-nombre" title="${s(f.name)}">${s(f.name)}</span> <span class="mi-tile-nota">${tamanoLegible(f.size)}</span>
            <button type="button" class="cm-link" data-accion="quitar-adj" data-i="${i}" aria-label="Quitar ${s(f.name)}">✕</button></span>`).join('')}</div>
        </div>
        ${panelProgramar()}
        <div class="mi-filtros" style="margin:0;">
          <button class="mi-actualizar" data-accion="contar">${est.promo.programar ? '¿A cuántos llegaría ahora?' : '¿A cuántos llegará?'}</button>
          <span id="ct-conteo" class="mi-tile-nota">${est.promo.prueba ? est.promo.elegidos.length ? `Solo ${est.promo.elegidos.length} persona(s) elegida(s)` : `Solo contactos de prueba${f.red ? ` · ${s(RED[f.red][1])}` : ''}` : f.red || f.tag ? `Filtros: ${[f.red && RED[f.red][1], f.tag && `#${f.tag}`].filter(Boolean).map(s).join(' · ')}` : 'Sin filtros: todas las redes y etiquetas'}</span>
          <button class="btn-auto ${est.promo.prueba ? 'ct-btn-prueba' : ''}" style="width:auto; margin:0 0 0 auto;" data-accion="enviar">${est.promo.programar ? `⏰ Programar ${est.promo.prueba ? 'prueba' : 'promoción'}` : est.promo.prueba ? '🧪 Enviar prueba' : 'Enviar promoción'}</button>
        </div>
        ${listaProgramadas()}
        ${est.envios.length ? `<div class="mi-tile-titulo" style="margin-top:10px;">Envíos recientes</div>
          <div style="display:grid; gap:4px; margin-top:4px;">${est.envios.map(e => `<div class="ct-envio"><span>${s(new Date(e.created_at).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</span>
            <span>${e.filters?.diaria ? '🔁 ' : e.filters?.programada ? '⏰ ' : ''}${e.filters?.prueba ? '🧪 Prueba · ' : ''}${e.sent}/${e.total} enviados${e.failed ? ` · ${e.failed} fallidos` : ''}</span><span class="mi-tile-nota" style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${s(e.message.slice(0, 80))}</span></div>`).join('')}</div>` : ''}
      </div>
    </details>`;
}

// ── Eventos ──────────────────────────────────────────────────────
async function manejarCambio(e) {
  const t = e.target;
  if (t.dataset.promo === 'prueba') { est.promo.prueba = t.checked; est.promo.abierta = true; pintar(); return; }
  if (t.dataset.busca) { est.promo.busca[t.dataset.busca] = t.value; pintarResultadosPrueba(); return; }
  if (t.dataset.elegir) {
    const id = Number(t.dataset.elegir);
    if (t.checked && est.promo.elegidos.length >= MAX_ELEGIDOS) { t.checked = false; showToast(`Máximo ${MAX_ELEGIDOS} personas por prueba`, 'error'); return; }
    est.promo.elegidos = t.checked ? [...est.promo.elegidos, id] : est.promo.elegidos.filter(x => x !== id);
    pintar(); return;
  }
  if (t.dataset.promo === 'programar') {
    est.promo.programar = t.checked; est.promo.abierta = true;
    if (t.checked && !est.promo.cuando) est.promo.cuando = aCampoFecha(proximaHora(0));
    pintar(); return;
  }
  if (t.dataset.filtro) {
    est.filtro[t.dataset.filtro] = t.type === 'checkbox' ? t.checked : t.value;
    est.mostrar = POR_PAGINA;
    if (t.dataset.filtro === 'red' || t.dataset.filtro === 'tag') pintar(); else pintarLista();
    return;
  }
  if (t.dataset.optout) {
    const id = Number(t.dataset.optout);
    const { error } = await est.supabase.from('customers').update({ promo_opt_out: t.checked }).eq('id', id).eq('company_id', est.companyId);
    if (error) { showToast(error.message, 'error'); t.checked = !t.checked; return; }
    est.contactos.filter(c => c.customer?.id === id).forEach(c => { c.customer.promo_opt_out = t.checked; });
    showToast(t.checked ? 'No recibirá promociones' : 'Podrá recibir promociones');
  }
}

async function manejarClic(e) {
  const btn = e.target.closest('button[data-accion]');
  if (!btn) return;
  if (btn.closest('summary')) e.preventDefault();
  const { accion } = btn.dataset;
  if (accion === 'mas') { est.mostrar += POR_PAGINA; pintarLista(); return; }
  if (accion === 'csv') { descargarCsv(); return; }
  if (accion === 'adjuntar') { elegirAdjuntos(); return; }
  if (accion === 'marcar-prueba' || accion === 'quitar-prueba') { await marcarPrueba(Number(btn.dataset.cliente), accion === 'marcar-prueba'); return; }
  if (accion === 'quitar-elegido') { est.promo.elegidos = est.promo.elegidos.filter(x => x !== Number(btn.dataset.id)); pintar(); return; }
  if (accion === 'frecuencia') { est.promo.diaria = btn.dataset.v === '1'; pintar(); return; }
  if (accion === 'hora') { est.promo.cuando = aCampoFecha(proximaHora(Number(btn.dataset.h))); pintar(); return; }
  if (accion === 'quitar-adj') { est.promo.adjuntos.splice(Number(btn.dataset.i), 1); pintar(); return; }
  btn.disabled = true;
  try {
    if (accion === 'agregar-tag') await cambiarTags(Number(btn.dataset.cliente), null);
    else if (accion === 'quitar-tag') await cambiarTags(Number(btn.dataset.cliente), btn.dataset.tag);
    else if (accion === 'contar') await contar();
    else if (accion === 'enviar') await (est.promo.programar ? programar() : enviar());
    else if (accion === 'pausar-prog') await pausarProgramada(Number(btn.dataset.id));
    else if (accion === 'reanudar-prog') await reanudarProgramada(Number(btn.dataset.id));
    else if (accion === 'cancelar-prog') await cancelarProgramada(Number(btn.dataset.id));
    else if (accion === 'perfiles') await completarPerfiles(btn);
  } finally {
    if (btn.isConnected) btn.disabled = false;
  }
}

async function marcarPrueba(clienteId, activar) {
  const c = est.contactos.find(x => x.customer?.id === clienteId);
  if (!c) return;
  const tags = (c.customer.tags ?? []).filter(t => t !== ETIQUETA_PRUEBA);
  if (activar) tags.push(ETIQUETA_PRUEBA);
  const { error } = await est.supabase.from('customers').update({ tags }).eq('id', clienteId).eq('company_id', est.companyId);
  if (error) { showToast(error.message, 'error'); return; }
  est.contactos.filter(x => x.customer?.id === clienteId).forEach(x => { x.customer.tags = tags; });
  showToast(activar ? `🧪 ${nombre(c)} recibirá las promociones de prueba` : `${nombre(c)} ya no es contacto de prueba`);
  pintar();
}

async function cambiarTags(clienteId, quitar) {
  const c = est.contactos.find(x => x.customer?.id === clienteId);
  if (!c) return;
  let tags = [...(c.customer.tags ?? [])];
  if (quitar) tags = tags.filter(t => t !== quitar);
  else {
    const nueva = (await showPrompt('Nueva etiqueta (por ejemplo: posadas, cumpleaños, cliente frecuente)', ''))?.trim().replace(/^#/, '').slice(0, 40);
    if (!nueva || tags.includes(nueva)) return;
    tags.push(nueva);
  }
  const { error } = await est.supabase.from('customers').update({ tags }).eq('id', clienteId).eq('company_id', est.companyId);
  if (error) { showToast(error.message, 'error'); return; }
  est.contactos.filter(x => x.customer?.id === clienteId).forEach(x => { x.customer.tags = tags; });
  pintar();
}

async function invocar(body) {
  const { data, error } = await est.supabase.functions.invoke('promociones', { body: { company_id: est.companyId, ...body } });
  if (error) {
    let msg = error.message;
    try { const b = await error.context?.json?.(); if (b?.error) msg = b.error; } catch { /* sin cuerpo */ }
    showToast(msg, 'error');
    return null;
  }
  return data;
}

const filtrosEnvio = () => est.promo.prueba && est.promo.elegidos.length
  ? { channel: null, tag: null, prueba: true, identidades: est.promo.elegidos }
  : est.promo.prueba
  ? { channel: est.filtro.red || null, tag: null, prueba: true }
  : { channel: est.filtro.red || null, tag: est.filtro.tag || null };

function elegirAdjuntos() {
  const i = document.createElement('input');
  i.type = 'file'; i.multiple = true; i.accept = ACEPTA;
  i.onchange = () => {
    for (const f of [...(i.files ?? [])]) {
      if (est.promo.adjuntos.length >= MAX_ADJUNTOS) { showToast(`Máximo ${MAX_ADJUNTOS} archivos por promoción`, 'error'); break; }
      if (f.size > MAX_BYTES_ADJUNTO) { showToast(`${f.name} pesa más de 25 MB`, 'error'); continue; }
      if (tipoDeArchivo(f) === 'image' && f.size > 8 * 1024 * 1024) showToast(`${f.name} pesa más de 8 MB: Instagram no la aceptará (Facebook sí).`, 'error');
      est.promo.adjuntos.push(f);
    }
    est.promo.abierta = true;
    pintar();
  };
  i.click();
}

/** Sube los adjuntos al bucket (permiso firmado de la función) y devuelve [{ ruta, tipo }]. */
async function subirAdjuntos() {
  const rutas = [];
  for (const f of est.promo.adjuntos) {
    const r = await invocar({ action: 'subir', archivo: { nombre: f.name, tamano: f.size } });
    if (!r?.ruta) throw new Error(`No se pudo preparar ${f.name}`);
    const { error } = await est.supabase.storage.from('social-media')
      .uploadToSignedUrl(r.ruta, r.token, f, { contentType: f.type || 'application/octet-stream' });
    if (error) throw new Error(`No se pudo subir ${f.name}`);
    rutas.push({ ruta: r.ruta, tipo: tipoDeArchivo(f) });
  }
  return rutas;
}

async function contar() {
  const r = await invocar({ action: 'contar', num_adjuntos: est.promo.adjuntos.length, ...filtrosEnvio() });
  const span = est.cont.querySelector('#ct-conteo');
  if (r && span) span.textContent = `Llegará a ${r.total} contacto(s)${r.excede ? ` (máximo ${r.limite} por envío${est.promo.adjuntos.length ? ' con archivos' : ''}: usa un filtro)` : ''}.`;
  return r;
}

const nombresElegidos = () => elegidosPrueba().map(nombre).join(', ').slice(0, 200);

async function enviar() {
  const texto = (est.cont.querySelector('#ct-mensaje')?.value ?? '').trim();
  const n = est.promo.adjuntos.length;
  if (texto.length < 2 && !n) { showToast('Escribe el mensaje o adjunta un archivo', 'error'); return; }
  const r = await contar();
  if (!r) return;
  if (!r.total) {
    showToast(est.promo.prueba && est.promo.elegidos.length
      ? 'Las personas elegidas no te han escrito en las últimas 24 horas (o están en «No enviar»). Pídeles que te manden un mensaje.'
      : est.promo.prueba
      ? 'Ningún contacto de prueba te ha escrito en las últimas 24 horas. Pídeles que manden un mensaje a tu página o cuenta.'
      : 'Nadie ha escrito en las últimas 24 horas con esos filtros.', 'error');
    return;
  }
  if (r.excede) { showToast(`Son más de ${r.limite} contactos${n ? ' para un envío con archivos' : ''}. Usa un filtro (red o etiqueta)${n ? ' o manda menos archivos' : ''}.`, 'error'); return; }
  const que = [texto && 'el mensaje', n && `${n} archivo(s)`].filter(Boolean).join(' y ');
  if (!(await showConfirm(est.promo.prueba
    ? `🧪 PRUEBA: se enviará ${que} solo a ${est.promo.elegidos.length ? `${r.total} de ${est.promo.elegidos.length} persona(s) elegida(s): ${nombresElegidos()}` : `${r.total} contacto(s) de prueba`}. ¿Enviar?`
    : `Se enviará ${que} a ${r.total} contacto(s) que escribieron en las últimas 24 horas. ¿Enviar?`))) return;
  let adjuntos = [];
  try {
    if (n) { showToast('Subiendo archivos…'); adjuntos = await subirAdjuntos(); }
  } catch (err) { showToast(err.message, 'error'); return; }
  showToast(n ? 'Enviando… con archivos puede tardar unos minutos' : 'Enviando… puede tardar un minuto');
  const res = await invocar({ action: 'enviar', message: texto, adjuntos, ...filtrosEnvio() });
  if (!res) return;
  const avisoArchivos = res.archivos_fallidos ? ` · ${res.archivos_fallidos} archivo(s) no llegaron (revisa tipo y tamaño)` : '';
  const prueba = est.promo.prueba;
  showToast(`${prueba ? '🧪 Prueba enviada' : 'Promoción enviada'} a ${res.enviados} de ${res.total}${res.fallidos ? ` (${res.fallidos} no se pudieron enviar)` : ''}${avisoArchivos}`, res.fallidos || res.archivos_fallidos ? 'error' : 'ok');
  // Tras una prueba se conservan el texto y los archivos para mandar la promoción real.
  if (prueba) {
    est.promo.prueba = false;
    showToast('Revisa cómo llegó. El modo prueba se desactivó y el texto y los archivos siguen listos: si te gusta, pulsa «Enviar promoción» para mandarla a todos.');
  } else est.promo = promoVacia(true);
  await cargar();
}

async function programar() {
  const texto = (est.cont.querySelector('#ct-mensaje')?.value ?? '').trim();
  const n = est.promo.adjuntos.length;
  if (texto.length < 2 && !n) { showToast('Escribe el mensaje o adjunta un archivo', 'error'); return; }
  const cuando = new Date(est.promo.cuando);   // hora local de este equipo
  if (Number.isNaN(cuando.getTime())) { showToast('Elige la fecha y la hora del envío', 'error'); return; }
  if (cuando.getTime() < Date.now() + 2 * 60_000) { showToast('La hora debe ser al menos 2 minutos después de ahora', 'error'); return; }
  const { diaria, hasta } = est.promo;
  const fin = diaria && hasta ? new Date(`${hasta}T23:59:59`) : null;
  if (fin && fin < cuando) { showToast('El último día debe ser igual o posterior al primer envío', 'error'); return; }
  const filtros = filtrosEnvio();
  const quienes = filtros.identidades ? `estas personas: ${nombresElegidos()}, siempre`
    : filtros.prueba ? 'tus contactos de prueba'
    : filtros.channel || filtros.tag ? `los contactos de ${[filtros.channel && RED[filtros.channel][1], filtros.tag && `#${filtros.tag}`].filter(Boolean).join(' · ')}` : 'todos los contactos';
  if (!(await showConfirm(diaria
    ? `🔁 Se enviará todos los días desde el ${fechaLarga(cuando)}${fin ? ` hasta el ${fin.toLocaleDateString('es-MX', { day: 'numeric', month: 'long' })}` : ', hasta que la pauses o la canceles'}, a ${quienes} que hayan escrito en las últimas 24 horas y aún no la hayan recibido. ¿Programar?`
    : `⏰ Se enviará sola el ${fechaLarga(cuando)} a ${quienes} que hayan escrito en las 24 horas anteriores. ¿Programar?`))) return;
  let adjuntos = [];
  try {
    if (n) { showToast('Subiendo archivos…'); adjuntos = await subirAdjuntos(); }
  } catch (err) { showToast(err.message, 'error'); return; }
  const res = await invocar({ action: 'programar', send_at: cuando.toISOString(), diaria, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, ends_at: fin?.toISOString() ?? null, message: texto, adjuntos, ...filtros });
  if (!res) return;
  showToast(`${diaria ? '🔁 Promoción diaria: empieza' : '⏰ Programada para'} el ${fechaLarga(cuando)}`);
  est.promo = promoVacia(true);
  await cargar();
}

async function pausarProgramada(id) {
  if (await invocar({ action: 'pausar', id })) showToast('⏸️ Promoción en pausa: no se enviará hasta que la reanudes');
  await cargar();
}

async function reanudarProgramada(id) {
  const r = await invocar({ action: 'reanudar', id });
  if (r) showToast(r.status === 'enviando' ? '▶️ Reanudada: sigue con quienes faltaban' : `▶️ Reanudada. Próximo envío: ${fechaLarga(r.send_at)}`);
  await cargar();
}

async function cancelarProgramada(id) {
  if (!(await showConfirm('¿Cancelar esta promoción? Ya no se enviará y no se puede recuperar. Si solo quieres detenerla un tiempo, usa «Pausar».'))) return;
  if (await invocar({ action: 'cancelar', id })) showToast('Promoción cancelada');
  await cargar();
}

async function completarPerfiles(btn) {
  btn.textContent = '⏳ Pidiendo a Meta…';
  const r = await invocar({ action: 'perfiles' });
  if (r) showToast(`Perfiles completados: ${r.actualizados}${r.pendientes ? ` · faltan ${r.pendientes} (vuelve a pulsar)` : ''}`);
  await cargar();
}

function descargarCsv() {
  const campo = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const filas = [['nombre', 'usuario', 'red', 'seguidores', 'te_sigue', 'ultimo_mensaje', 'etiquetas', 'no_enviar_promociones']]
    .concat(filtrados().map(c => [nombre(c), c.username ? `@${c.username}` : '', c.channel, c.follower_count ?? '',
      c.is_user_follow_business == null ? '' : c.is_user_follow_business ? 'si' : 'no', c.last_inbound_at ?? '',
      (c.customer?.tags ?? []).join(' | '), c.customer?.promo_opt_out ? 'si' : 'no']));
  const blob = new Blob(['﻿' + filas.map(f => f.map(campo).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `contactos-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
