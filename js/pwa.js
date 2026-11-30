// MAHP como app instalable (PWA) en Android, iPhone/iPad y escritorio.
//
//   - Registra el service worker (sw.js): sin él Android no ofrece
//     "Instalar app".
//   - Android / Chrome / Edge: guarda el evento beforeinstallprompt y
//     muestra un aviso con el botón "Instalar".
//   - iPhone / iPad (Safari no tiene botón de instalar): muestra cómo
//     hacerlo con Compartir → "Agregar a pantalla de inicio".
//   - Si ya se abrió como app, o la persona cerró el aviso, no se
//     muestra (se recuerda 30 días).
// Script clásico (no módulo), cargado con defer en las páginas de la app.
(function () {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () { /* sin SW la página sigue funcionando */ });
    });
  }

  var CLAVE = 'mahp-pwa-aviso-cerrado';
  var DIAS = 30;

  function yaEsApp() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }
  function cerradoReciente() {
    try {
      var t = Number(localStorage.getItem(CLAVE) || 0);
      return t && (Date.now() - t) < DIAS * 86400000;
    } catch (e) { return false; }
  }
  function recordarCerrado() {
    try { localStorage.setItem(CLAVE, String(Date.now())); } catch (e) { /* modo privado */ }
  }
  function esIOS() {
    var ua = navigator.userAgent || '';
    return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  function mostrarAviso(html, alInstalar, etiqueta) {
    if (document.getElementById('pwaAviso')) return;
    var caja = document.createElement('div');
    caja.id = 'pwaAviso';
    caja.className = 'pwa-aviso';
    caja.setAttribute('role', 'dialog');
    caja.setAttribute('aria-label', 'Instalar MAHP');
    caja.innerHTML =
      '<img src="assets/icons/icon-192.png" alt="" class="pwa-aviso-icono">' +
      '<div class="pwa-aviso-texto">' + html + '</div>' +
      '<div class="pwa-aviso-botones">' +
        (alInstalar ? '<button type="button" class="pwa-btn-instalar">' + (etiqueta || 'Instalar') + '</button>' : '') +
        '<button type="button" class="pwa-btn-cerrar" aria-label="Cerrar">✕</button>' +
      '</div>';
    document.body.appendChild(caja);
    caja.querySelector('.pwa-btn-cerrar').onclick = function () { recordarCerrado(); caja.remove(); };
    if (alInstalar) caja.querySelector('.pwa-btn-instalar').onclick = function () { caja.remove(); alInstalar(); };
  }

  if (yaEsApp() || cerradoReciente()) return;

  // Android / Chrome / Edge
  var eventoInstalar = null;
  window.addEventListener('beforeinstallprompt', function (ev) {
    ev.preventDefault();
    eventoInstalar = ev;
    mostrarAviso('<strong>Instala MAHP</strong><br>Ábrela como app desde tu pantalla de inicio.', function () {
      eventoInstalar.prompt();
      eventoInstalar.userChoice.finally(function () { eventoInstalar = null; });
    });
  });
  window.addEventListener('appinstalled', function () {
    var c = document.getElementById('pwaAviso');
    if (c) c.remove();
  });

  // iPhone / iPad: instrucciones (Safari no permite un botón de instalar).
  if (esIOS()) {
    window.addEventListener('load', function () {
      mostrarAviso(
        '<strong>Instala MAHP en tu iPhone</strong><br>' +
        'En Safari toca <b>•••</b> o <span class="pwa-ios-compartir" aria-label="Compartir">⬆︎</span> <b>Compartir</b> y luego ' +
        '<b>“Agregar a pantalla de inicio”</b>.',
        // En login.html está la guía animada (js/guiaInstalar.js): botón "Ver cómo".
        window.mahpGuiaInstalar ? function () { window.mahpGuiaInstalar('ios'); } : null,
        'Ver cómo');
    });
  }
})();
