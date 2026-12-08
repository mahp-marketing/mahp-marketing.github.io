// Guía animada "Cómo instalar MAHP" (Android / iPhone) junto al inicio de sesión.
//
// Es una simulación hecha con HTML/CSS (no un video): pesa casi nada,
// se ve nítida en cualquier pantalla y se actualiza con el sitio.
// Un "dedo" recorre los pasos sobre un teléfono dibujado; abajo se lee
// la instrucción de cada paso. Se puede pausar, repetir o saltar a un paso.
//
// Uso: botón #btnGuiaInstalar en login.html, y window.mahpGuiaInstalar('ios'|'android')
// (lo usa el aviso de instalación de js/pwa.js en iPhone).
// Script clásico (no módulo), cargado con defer.
(function () {
  var ICONO = 'assets/icons/icon-192.png';
  var URL_SITIO = 'mahp-marketing.github.io';

  var PASOS = {
    android: [
      { capas: ['chrome', 'pagina'], dur: 2800,
        texto: 'Abre <b>' + URL_SITIO + '</b> en <b>Chrome</b>.' },
      { capas: ['chrome', 'pagina', 'banner'], toque: '.gi-banner-btn', dur: 3000,
        texto: 'Toca <b>Instalar</b> en el aviso “Instala MAHP”.' },
      { capas: ['chrome', 'pagina', 'velo', 'dlg-android'], toque: '.gi-dlg-instalar', dur: 3000,
        texto: 'Confirma con <b>Instalar</b>.' },
      { capas: ['inicio'], toque: '.gi-icono-mahp', dur: 3400,
        texto: 'El ícono de <b>MAHP</b> aparece en tu pantalla de inicio. Tócalo.' },
      { capas: ['pagina'], app: true, dur: 3600,
        texto: '¡Listo! Se abre como app, sin barra del navegador. <b>Inicia sesión una vez.</b>' }
    ],
    ios: [
      { capas: ['safari', 'pagina'], dur: 2800,
        texto: 'Abre <b>' + URL_SITIO + '</b> en <b>Safari</b>.' },
      { capas: ['safari', 'pagina'], toque: '.gi-s-mas', dur: 2800,
        texto: 'Toca <b>•••</b> abajo a la derecha.' },
      { capas: ['safari', 'pagina', 'velo', 'menu-ios'], toque: '.gi-m-compartir', dur: 2800,
        texto: 'Toca <b>Compartir</b>.' },
      { capas: ['pagina', 'velo', 'hoja'], toque: '.gi-h-agregar', dur: 3200,
        texto: 'Toca <b>Agregar a pantalla de inicio</b> (si no lo ves, desliza la lista hacia arriba).' },
      { capas: ['agregar-ios'], toque: '.gi-ag-btn', dur: 3200,
        texto: 'Deja activado <b>Abrir como app web</b> y toca <b>Agregar</b>.' },
      { capas: ['inicio'], toque: '.gi-icono-mahp', dur: 3400,
        texto: 'El ícono de <b>MAHP</b> aparece en tu pantalla de inicio. Tócalo.' },
      { capas: ['pagina'], app: true, dur: 3600,
        texto: '¡Listo! Se abre como app, sin barra del navegador. <b>Inicia sesión una vez.</b>' }
    ]
  };

  var NOTAS = {
    android: 'Si no aparece el aviso, abre el menú <b>⋮</b> de Chrome y elige <b>“Instalar app”</b> o <b>“Agregar a pantalla principal”</b>.',
    ios: 'En iPhone con iOS anterior, el botón <b>Compartir</b> <span class="gi-kbd">⬆︎</span> está directo en la barra de abajo de Safari. Debe ser <b>Safari</b>: otros navegadores en iPhone pueden no ofrecer la opción.'
  };

  function yaEsApp() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }
  function esIOS() {
    var ua = navigator.userAgent || '';
    return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  function iconos(n) {
    var colores = ['#f59e0b', '#10b981', '#3b82f6', '#ef4444', '#8b5cf6', '#14b8a6', '#f97316', '#64748b', '#ec4899', '#22c55e', '#0ea5e9'];
    var h = '';
    for (var i = 0; i < n; i++) h += '<span class="gi-app" style="background:' + colores[i % colores.length] + '"></span>';
    return h;
  }

  function pantallaHTML() {
    return '' +
      '<div class="gi-barra-estado"><span>9:41</span><span><i class="fa-solid fa-signal"></i> <i class="fa-solid fa-wifi"></i> <i class="fa-solid fa-battery-three-quarters"></i></span></div>' +
      // Página de inicio de sesión (simplificada)
      '<div class="gi-capa gi-pagina" data-capa="pagina">' +
        '<div class="gi-p-cabeza"><img class="gi-p-logo" src="assets/mahp-mark.svg" alt="" width="30" height="30"><div class="gi-p-titulo">MAHP</div><div class="gi-p-sub">Marketing Activity Hub Pro</div></div>' +
        '<div class="gi-p-tarjeta"><div class="gi-p-h">Iniciar sesión</div><div class="gi-p-campo">Correo electrónico</div><div class="gi-p-campo">Contraseña</div><div class="gi-p-btn">Iniciar sesión</div></div>' +
      '</div>' +
      // Android: barra de Chrome arriba
      '<div class="gi-capa gi-chrome" data-capa="chrome"><div class="gi-url"><i class="fa-solid fa-lock"></i> ' + URL_SITIO + '</div><i class="fa-solid fa-ellipsis-vertical"></i></div>' +
      // iPhone: barra de Safari abajo
      '<div class="gi-capa gi-safari" data-capa="safari"><i class="fa-solid fa-chevron-left gi-s-atras"></i><div class="gi-url"><i class="fa-solid fa-lock"></i> ' + URL_SITIO + '</div><span class="gi-s-mas">•••</span></div>' +
      '<div class="gi-capa gi-velo" data-capa="velo"></div>' +
      // Android: aviso "Instala MAHP" y diálogo del sistema
      '<div class="gi-capa gi-banner" data-capa="banner"><img src="' + ICONO + '" alt=""><div><b>Instala MAHP</b><br>Ábrela como app</div><span class="gi-banner-btn">Instalar</span></div>' +
      '<div class="gi-capa gi-dlg" data-capa="dlg-android"><div class="gi-dlg-t">¿Instalar app?</div><div class="gi-dlg-app"><img src="' + ICONO + '" alt=""><div><b>MAHP</b><br><small>' + URL_SITIO + '</small></div></div><div class="gi-dlg-btns"><span>Cancelar</span><span class="gi-dlg-instalar">Instalar</span></div></div>' +
      // iPhone: menú •••, hoja de Compartir y pantalla "Agregar a inicio"
      '<div class="gi-capa gi-menu" data-capa="menu-ios"><div class="gi-m-fila gi-m-compartir"><span>Compartir</span><i class="fa-solid fa-arrow-up-from-bracket"></i></div><div class="gi-m-fila"><span>Agregar a favoritos</span><i class="fa-regular fa-star"></i></div><div class="gi-m-fila"><span>Buscar en la página</span><i class="fa-solid fa-magnifying-glass"></i></div></div>' +
      '<div class="gi-capa gi-hoja" data-capa="hoja"><div class="gi-h-cab"><img src="' + ICONO + '" alt=""><div><b>MAHP</b><br><small>' + URL_SITIO + '</small></div></div>' +
        '<div class="gi-h-fila">Copiar <i class="fa-regular fa-copy"></i></div>' +
        '<div class="gi-h-fila">Agregar a la lista de lectura <i class="fa-solid fa-glasses"></i></div>' +
        '<div class="gi-h-fila gi-h-agregar">Agregar a pantalla de inicio <i class="fa-regular fa-square-plus"></i></div>' +
        '<div class="gi-h-fila">Agregar a favoritos <i class="fa-regular fa-star"></i></div></div>' +
      '<div class="gi-capa gi-agregar" data-capa="agregar-ios"><div class="gi-ag-cab"><span>Cancelar</span><b>Agregar a inicio</b><span class="gi-ag-btn">Agregar</span></div>' +
        '<div class="gi-ag-caja"><img src="' + ICONO + '" alt=""><div><div class="gi-ag-nombre">MAHP</div><small>' + URL_SITIO + '</small></div></div>' +
        '<div class="gi-ag-caja gi-ag-switch"><span>Abrir como app web</span><span class="gi-switch"></span></div></div>' +
      // Pantalla de inicio del teléfono
      '<div class="gi-capa gi-inicio" data-capa="inicio"><div class="gi-rejilla">' + iconos(11) +
        '<span class="gi-app-mahp"><img class="gi-icono-mahp" src="' + ICONO + '" alt=""><small>MAHP</small></span></div></div>' +
      '<div class="gi-dedo" aria-hidden="true"></div>';
  }

  var modal = null, estado = null;

  function cerrar() {
    if (!modal) return;
    detener();
    modal.remove();
    modal = null;
    document.removeEventListener('keydown', alTeclear);
  }
  function alTeclear(ev) { if (ev.key === 'Escape') cerrar(); }

  function detener() {
    if (estado) estado.timers.forEach(clearTimeout);
    if (estado) estado.timers = [];
  }

  function programar(fn, ms) { estado.timers.push(setTimeout(fn, ms)); }

  function mostrarPaso(i) {
    detener();
    var pasos = PASOS[estado.so];
    estado.paso = i;
    var p = pasos[i];
    var tel = modal.querySelector('.gi-tel');
    tel.classList.toggle('gi-modo-app', !!p.app);
    tel.querySelectorAll('.gi-capa').forEach(function (c) {
      c.classList.toggle('on', p.capas.indexOf(c.dataset.capa) !== -1);
    });
    modal.querySelector('.gi-num').textContent = 'Paso ' + (i + 1) + ' de ' + pasos.length;
    modal.querySelector('.gi-texto').innerHTML = p.texto;
    modal.querySelectorAll('.gi-punto').forEach(function (b, k) {
      b.classList.toggle('on', k === i);
      b.setAttribute('aria-current', k === i ? 'step' : 'false');
    });

    var dedo = tel.querySelector('.gi-dedo');
    dedo.classList.remove('toca');
    if (p.toque) {
      programar(function () {
        var blanco = tel.querySelector(p.toque);
        var pant = tel.querySelector('.gi-pantalla').getBoundingClientRect();
        var r = blanco.getBoundingClientRect();
        dedo.style.left = (r.left - pant.left + r.width / 2) + 'px';
        dedo.style.top = (r.top - pant.top + r.height / 2) + 'px';
        dedo.classList.add('ve');
      }, 500);
      programar(function () { dedo.classList.add('toca'); }, 1500);
    } else {
      dedo.classList.remove('ve');
    }

    if (estado.pausa) return;
    programar(function () {
      if (i + 1 < pasos.length) mostrarPaso(i + 1);
      else programar(function () { mostrarPaso(0); }, 1200); // repite en bucle
    }, p.dur);
  }

  function elegirSO(so) {
    estado.so = so;
    modal.querySelector('.gi-tel').className = 'gi-tel gi-' + so;
    modal.querySelectorAll('.gi-pestana').forEach(function (b) {
      var on = b.dataset.so === so;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    var puntos = '';
    for (var k = 0; k < PASOS[so].length; k++) puntos += '<button type="button" class="gi-punto" aria-label="Ir al paso ' + (k + 1) + '"></button>';
    var cont = modal.querySelector('.gi-puntos');
    cont.innerHTML = puntos;
    cont.querySelectorAll('.gi-punto').forEach(function (b, k) { b.onclick = function () { mostrarPaso(k); }; });
    modal.querySelector('.gi-nota').innerHTML = NOTAS[so];
    mostrarPaso(0);
  }

  function abrir(so) {
    if (modal) cerrar();
    var reducido = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    estado = { so: so || (esIOS() ? 'ios' : 'android'), paso: 0, pausa: reducido, timers: [] };

    modal = document.createElement('div');
    modal.className = 'gi-modal';
    modal.innerHTML =
      '<div class="gi-caja" role="dialog" aria-modal="true" aria-labelledby="giTitulo">' +
        '<button type="button" class="gi-cerrar" aria-label="Cerrar">✕</button>' +
        '<h3 id="giTitulo">📲 Instala MAHP en tu celular</h3>' +
        '<div class="gi-pestanas" role="tablist">' +
          '<button type="button" class="gi-pestana" role="tab" data-so="android"><i class="fa-brands fa-android"></i> Android</button>' +
          '<button type="button" class="gi-pestana" role="tab" data-so="ios"><i class="fa-brands fa-apple"></i> iPhone / iPad</button>' +
        '</div>' +
        '<div class="gi-cuerpo">' +
          '<div class="gi-tel"><div class="gi-pantalla">' + pantallaHTML() + '</div></div>' +
          '<div class="gi-lado">' +
            '<div class="gi-num"></div>' +
            '<p class="gi-texto" aria-live="polite"></p>' +
            '<div class="gi-puntos"></div>' +
            '<div class="gi-controles">' +
              '<button type="button" class="gi-pausa"></button>' +
              '<button type="button" class="gi-repetir"><i class="fa-solid fa-rotate-left"></i> Repetir</button>' +
            '</div>' +
            '<p class="gi-nota"></p>' +
          '</div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(modal);

    function pintarPausa() {
      modal.querySelector('.gi-pausa').innerHTML = estado.pausa
        ? '<i class="fa-solid fa-play"></i> Reproducir'
        : '<i class="fa-solid fa-pause"></i> Pausar';
    }
    pintarPausa();
    modal.querySelector('.gi-cerrar').onclick = cerrar;
    modal.addEventListener('click', function (ev) { if (ev.target === modal) cerrar(); });
    document.addEventListener('keydown', alTeclear);
    modal.querySelectorAll('.gi-pestana').forEach(function (b) { b.onclick = function () { elegirSO(b.dataset.so); }; });
    modal.querySelector('.gi-pausa').onclick = function () {
      estado.pausa = !estado.pausa;
      pintarPausa();
      mostrarPaso(estado.paso);
    };
    modal.querySelector('.gi-repetir').onclick = function () {
      if (estado.pausa) { estado.pausa = false; pintarPausa(); }
      mostrarPaso(0);
    };
    elegirSO(estado.so);
    modal.querySelector('.gi-cerrar').focus();
  }

  window.mahpGuiaInstalar = abrir;

  function iniciar() {
    var btn = document.getElementById('btnGuiaInstalar');
    if (!btn) return;
    if (yaEsApp()) { btn.style.display = 'none'; return; } // ya está instalada
    btn.addEventListener('click', function () { abrir(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();
