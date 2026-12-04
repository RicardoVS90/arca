// Cuenta del jugador: "Solo en este dispositivo" (local, como siempre) o "Cuenta de Google".
// Con la cuenta de Google el progreso (estrellas, álbum, desafío de hoy, versículos, personaje) se guarda en
// Firestore (progreso/{uid}) y se puede seguir en otro celular, en la tablet o en la versión web.
// La cuenta de Google la conecta un adulto: antes se pide una cuenta fácil para grandes (con teclado propio).
// Nunca se pierde nada: al juntar dos progresos se queda siempre con lo mejor de cada uno.
(function () {
  var VER = 1;

  // ---------- Qué se guarda en la nube (lo demás, como la voz o la música, es de cada dispositivo)
  function sincronizable(k) {
    return k === 'perfil' || k === 'album' || k === 'diario' || k === 'vers_vistos' || k === 'vers_repaso' ||
      k === 'creacion_completa' || k === 'mecanica' || k.indexOf('estrellas_') === 0;
  }
  function clavesLocales() {
    var l = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf('jb_') === 0 && sincronizable(k.slice(3))) l.push(k.slice(3));
      }
    } catch (e) {}
    return l;
  }
  function leerLocal() {
    var o = {};
    clavesLocales().forEach(function (k) { o[k] = Almacen.leer(k, null); });
    return o;
  }

  // ---------- Juntar dos progresos: números = el mayor; sí/no = sí; listas = todos; textos = el más nuevo
  var FECHA = /^\d{4}-\d{2}-\d{2}/;
  function esObjeto(v) { return v && typeof v === 'object' && !Array.isArray(v); }
  function juntar(a, b, bMasNuevo) {
    if (a === undefined || a === null) return b;
    if (b === undefined || b === null) return a;
    if (typeof a === 'number' && typeof b === 'number') return Math.max(a, b);
    if (typeof a === 'boolean' && typeof b === 'boolean') return a || b;
    if (Array.isArray(a) && Array.isArray(b)) {
      var u = a.slice();
      b.forEach(function (x) { if (u.indexOf(x) < 0) u.push(x); });
      return u;
    }
    if (esObjeto(a) && esObjeto(b)) {
      var o = {};
      Object.keys(a).concat(Object.keys(b)).forEach(function (k) { if (!(k in o)) o[k] = juntar(a[k], b[k], bMasNuevo); });
      return o;
    }
    if (typeof a === 'string' && typeof b === 'string' && FECHA.test(a) && FECHA.test(b)) return a > b ? a : b;
    return bMasNuevo ? b : a;
  }
  function juntarTodo(local, nube, nubeMasNueva) {
    var o = {};
    Object.keys(local).concat(Object.keys(nube)).forEach(function (k) {
      if (k in o) return;
      var v = juntar(local[k], nube[k], nubeMasNueva);
      if (k === 'vers_vistos' && Array.isArray(v)) v = v.slice(-250);
      o[k] = v;
    });
    // El personaje (club y niño/niña) va completo de un lado, nunca mezclado
    if (local.perfil && nube.perfil) o.perfil = nubeMasNueva ? nube.perfil : local.perfil;
    return o;
  }

  // ---------- Estado de la cuenta en este dispositivo
  // jb_cuenta = { tipo: 'local' } | { tipo: 'google', uid, correo, nombre, sinc (ms), cambio (ms) }
  function estado() { return Almacen.leer('cuenta', null); }
  function esGoogle() { var e = estado(); return !!(e && e.tipo === 'google'); }
  function guardarEstado(e) { _guardar('cuenta', e); }
  function nativo() { return !!(window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform()); }
  function plugin() { return window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.CuentaGoogle; }

  // Cada vez que se guarda progreso, se anota la hora y se sube a la nube unos segundos después
  var _guardar = Almacen.guardar, temporizador = null, subiendo = null, pendiente = false;
  Almacen.guardar = function (clave, valor) {
    _guardar(clave, valor);
    if (sincronizable(clave) && esGoogle()) {
      var e = estado(); e.cambio = Date.now(); _guardar('cuenta', e);
      programar(4000);
    }
  };
  function programar(ms) {
    clearTimeout(temporizador);
    temporizador = setTimeout(function () { sincronizar().catch(function () {}); }, ms);
  }
  // Al salir de la app o cerrar la pestaña, subir lo que falte
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden' && esGoogle() && temporizador) { clearTimeout(temporizador); sincronizar().catch(function () {}); }
  });

  var avisos = [];
  function avisar() { avisos.forEach(function (fn) { try { fn(); } catch (e) {} }); }

  // Baja el progreso de la nube, lo junta con el de acá, lo guarda en los dos lados.
  // Devuelve { cambioLocal: true } si llegó algo nuevo (por ejemplo estrellas ganadas en otro dispositivo).
  function sincronizar() {
    if (!esGoogle()) return Promise.resolve({});
    if (subiendo) { pendiente = true; return subiendo; }
    if (!Nube.enLinea()) return Promise.resolve({ sinConexion: true });
    clearTimeout(temporizador); temporizador = null;
    var e = estado();
    subiendo = Nube.iniciar().then(function (uid) {
      var g = Nube.usuarioGoogle();
      // Se cerró la sesión de Google en este dispositivo: no subir nada a otra cuenta
      if (!g || uid !== e.uid) { e.reentrar = true; guardarEstado(e); throw new Error('reentrar'); }
      return Nube.doc('progreso/' + uid).then(function (d) {
        var nube = {};
        if (d && d.datos) Object.keys(d.datos).forEach(function (k) { try { nube[k] = JSON.parse(d.datos[k]); } catch (x) {} });
        var local = leerLocal(), nubeMasNueva = !!(d && d.act && d.act > (e.cambio || 0));
        var junto = juntarTodo(local, nube, nubeMasNueva);
        var cambioLocal = false, plano = {};
        Object.keys(junto).forEach(function (k) {
          if (junto[k] === null || junto[k] === undefined) return;
          var txt = JSON.stringify(junto[k]);
          plano[k] = txt;
          if (JSON.stringify(local[k]) !== txt) { _guardar(k, junto[k]); cambioLocal = true; }
        });
        var cambioNube = !d || !d.datos || Object.keys(plano).some(function (k) { return d.datos[k] !== plano[k]; }) ||
          Object.keys(d.datos).length !== Object.keys(plano).length;
        var subir = cambioNube ? Nube.poner('progreso/' + uid, { datos: plano, act: Nube.ahora(), v: VER }) : Promise.resolve();
        return subir.then(function () {
          e = estado(); e.sinc = Date.now(); delete e.reentrar; guardarEstado(e);
          return { cambioLocal: cambioLocal };
        });
      });
    }).then(function (r) {
      subiendo = null; avisar();
      if (pendiente) { pendiente = false; programar(500); }
      return r;
    }, function (err) {
      subiendo = null; avisar();
      if (pendiente) { pendiente = false; }
      throw err;
    });
    return subiendo;
  }

  // ---------- Entrar, salir y borrar
  function credencialNativa() {
    var p = plugin();
    if (!p) return Promise.reject({ code: 'sin-plugin' });
    if (!window.GOOGLE_CLIENTE_WEB) return Promise.reject({ code: 'sin-config' });
    return p.entrar({ clienteWeb: window.GOOGLE_CLIENTE_WEB }).catch(function (e) {
      var m = (e && (e.message || e.errorMessage)) || '';
      throw { code: /cancelado/.test(m) ? 'cancelado' : /sin-cuentas/.test(m) ? 'sin-cuentas' : /sin-config/.test(m) ? 'sin-config' : 'error', detalle: m };
    });
  }
  function entrar() {
    if (!Nube.configurada()) return Promise.reject({ code: 'sin-config' });
    if (!Nube.enLinea()) return Promise.reject({ code: 'sin-conexion' });
    var cred = nativo() && Nube.modo === 'firebase' ? credencialNativa() : Promise.resolve(null), cambio = null;
    return cred.then(function (c) {
      return Nube.entrarConGoogle(c, function (uidViejo) {
        // La cuenta de Google ya se usó en otro dispositivo. Si acá había un perfil de "Jugar en línea", avisar y liberarlo.
        return Nube.doc('usuarios/' + uidViejo).catch(function () { return null; }).then(function (perfil) {
          cambio = { antes: perfil && perfil.alias };
          if (!perfil) return;
          return confirmarCambio(perfil.alias).then(function () {
            return window.OnlineBorrarDatos ? OnlineBorrarDatos(uidViejo, perfil.aliasKey) : null;
          });
        });
      });
    }).then(function (g) {
      var antes = estado();
      guardarEstado({ tipo: 'google', uid: g.uid, correo: g.correo, nombre: g.nombre, sinc: 0,
        cambio: (antes && antes.cambio) || 0 });
      document.dispatchEvent(new Event('arca-cuenta'));
      // Si se cambió de perfil, decir con qué alias juega ahora
      var alias = cambio && cambio.antes
        ? Nube.doc('usuarios/' + g.uid).then(function (u) { return u && u.alias; }).catch(function () { return null; })
        : Promise.resolve(null);
      return Promise.all([sincronizar(), alias]).then(function (r) {
        return { cuenta: g, cambioLocal: r[0].cambioLocal, antes: cambio && cambio.antes, ahora: r[1] };
      });
    }).catch(function (e) {
      if (e && /popup-closed|cancelled-popup|user-cancelled/.test(e.code || '')) throw { code: 'cancelado' };
      throw e;
    });
  }
  // Volver a "solo en este dispositivo": el progreso queda acá y también en la nube
  function salir() {
    var listo = esGoogle() ? sincronizar().catch(function () {}) : Promise.resolve();
    return listo.then(function () {
      var p = nativo() && plugin();
      return Promise.all([Nube.salirDeGoogle().catch(function () {}), p ? p.salir().catch(function () {}) : null]);
    }).then(function () {
      guardarEstado({ tipo: 'local' });
      document.dispatchEvent(new Event('arca-cuenta'));
      avisar();
    });
  }
  // Borrar el progreso guardado en la nube y la cuenta (el progreso de este dispositivo no se toca)
  function borrar() {
    var e = estado();
    return Nube.iniciar().then(function (uid) {
      if (!Nube.usuarioGoogle() || uid !== e.uid) throw { code: 'reentrar' };
      return Nube.borrar('progreso/' + uid);
    }).then(function () {
      return Nube.borrarUsuario(null).catch(function (err) {
        if (!(Nube.necesitaReentrar(err) && nativo() && Nube.modo === 'firebase')) throw err;
        return credencialNativa().then(function (c) { return Nube.borrarUsuario(c); });
      });
    }).then(function () {
      var p = nativo() && plugin();
      if (p) p.salir().catch(function () {});
      guardarEstado({ tipo: 'local' });
      document.dispatchEvent(new Event('arca-cuenta'));
      avisar();
    });
  }

  function mensajeError(e) {
    var c = (e && e.code) || '';
    if (c === 'cancelado') return null;
    if (c === 'sin-conexion' || /network/.test(c)) return 'Sin conexión. Probá de nuevo cuando tengas internet.';
    if (c === 'sin-config' || c === 'sin-plugin' || /operation-not-allowed|unauthorized-domain/.test(c)) return 'La cuenta de Google todavía no está disponible en esta versión.';
    if (c === 'sin-cuentas') return 'No hay ninguna cuenta de Google en este dispositivo. Agregala en los ajustes del teléfono.';
    if (c === 'auth/popup-blocked') return 'El navegador bloqueó la ventana de Google. Permití las ventanas emergentes y probá de nuevo.';
    if (c === 'reentrar') return 'Volvé a entrar con tu cuenta de Google.';
    return 'No se pudo conectar con Google. Probá de nuevo.';
  }

  // ---------- Pregunta para grandes (antes de conectar la cuenta de Google)
  // Una multiplicación con el teclado propio de la app. Si la respuesta es correcta, sigue.
  function preguntaAdulto(alPasar) {
    var m = document.getElementById('modal'), a, b, escrito = '';
    // Del 12 al 19 por 3 al 9: fuera de las tablas que se aprenden de memoria en los primeros grados
    function nueva() { a = 12 + Math.floor(Math.random() * 8); b = 3 + Math.floor(Math.random() * 7); escrito = ''; }
    function pintar(error) {
      m.innerHTML =
        '<div class="modal-caja caja-adulto' + (error ? ' error' : '') + '">' +
          '<div class="adulto-icono">👨‍👩‍👧</div>' +
          '<h2>Pedile ayuda a un adulto</h2>' +
          '<p class="adulto-texto">Para conectar una cuenta de Google, un adulto tiene que responder:</p>' +
          '<div class="adulto-cuenta" data-no-t>' + a + ' × ' + b + ' = <span class="adulto-resp">' + (escrito || '?') + '</span></div>' +
          '<div class="teclado-adulto">' +
            [1, 2, 3, 4, 5, 6, 7, 8, 9].map(function (n) { return '<button class="tecla" data-accion="cuenta-tecla" data-n="' + n + '">' + n + '</button>'; }).join('') +
            '<button class="tecla borrar" data-accion="cuenta-tecla" data-n="borrar" aria-label="Borrar">⌫</button>' +
            '<button class="tecla" data-accion="cuenta-tecla" data-n="0">0</button>' +
            '<button class="tecla ok" data-accion="cuenta-tecla" data-n="ok" aria-label="Listo">✓</button>' +
          '</div>' +
          '<button class="btn-secundario" data-accion="cerrar-modal">Cancelar</button>' +
        '</div>';
      m.classList.add('visible');
    }
    m._tecla = function (n) {
      if (n === 'borrar') escrito = escrito.slice(0, -1);
      else if (n === 'ok') {
        if (escrito && +escrito === a * b) { m._tecla = null; m.classList.remove('visible'); alPasar(); return; }
        try { Sonido.error(); } catch (e) {}
        pintar(true);
        setTimeout(function () { if (m._tecla) { nueva(); pintar(false); } }, 2000);
        return;
      } else if (escrito.length < 3) escrito += n;
      var r = m.querySelector('.adulto-resp'); if (r) r.textContent = escrito || '?';
    };
    nueva(); pintar(false);
  }

  // Aviso antes de dejar el perfil de este dispositivo por el de la cuenta de Google
  function confirmarCambio(alias) {
    return new Promise(function (ok, mal) {
      var m = document.getElementById('modal');
      m.innerHTML =
        '<div class="modal-caja caja-novedad">' +
          '<div class="adulto-icono">🔄</div>' +
          '<h2>Esta cuenta ya se usó en otro dispositivo</h2>' +
          '<p class="cuenta-explica">En este dispositivo jugabas en línea como</p>' +
          '<div class="alias-cambio" data-no-t>' + esc(alias) + '</div>' +
          '<p class="cuenta-explica">Desde ahora vas a usar el perfil de la cuenta de Google en todos lados. ' +
            'Este perfil se borra y su nombre queda libre: si te gusta más, después podés ponértelo en tu perfil de Jugar en línea.</p>' +
          '<p class="cuenta-nota">Tus estrellas y tu álbum no se pierden. Los amigos de este perfil hay que volver a agregarlos.</p>' +
          '<button class="btn-principal" data-accion="cambio-si">Continuar</button>' +
          '<button class="btn-secundario" data-accion="cambio-no">Cancelar</button>' +
        '</div>';
      m.classList.add('visible');
      m._cambio = function (si) { m._cambio = null; m.classList.remove('visible'); if (si) ok(); else mal({ code: 'cancelado' }); };
    });
  }

  function hace(ms) {
    if (!ms) return '';
    var min = Math.floor((Date.now() - ms) / 60000);
    if (min < 1) return 'Guardado en la nube recién';
    if (min < 60) return 'Guardado en la nube hace ' + min + ' min';
    var h = Math.floor(min / 60);
    if (h < 24) return 'Guardado en la nube hace ' + h + ' h';
    return 'Guardado en la nube hace ' + Math.floor(h / 24) + ' días';
  }
  // detalle: texto técnico del error (para que un adulto pueda avisarle a Rickelisoft); se muestra más tiempo
  function avisoCorto(txt, tipo, detalle) {
    var el = document.createElement('div');
    el.className = 'aviso-online ' + (tipo || '');
    el.textContent = txt;
    if (detalle) {
      var d = document.createElement('small');
      d.className = 'aviso-detalle'; d.setAttribute('data-no-t', ''); d.textContent = detalle;
      el.appendChild(d);
    }
    document.body.appendChild(el);
    setTimeout(function () { el.classList.add('visible'); }, 10);
    setTimeout(function () { el.classList.remove('visible'); setTimeout(function () { el.remove(); }, 400); }, detalle ? 10000 : 3200);
  }
  function detalleError(e) {
    if (!e) return '';
    var c = e.code || '', m = e.detalle || e.message || '';
    var t = (c && c !== 'error' ? c : '') + (m && m !== c ? (c && c !== 'error' ? ': ' : '') + m : '');
    return t.slice(0, 160);
  }

  // ---------- Logo y botón de Google (logo oficial de los recursos preaprobados de Google, sin modificar)
  // Pautas: https://developers.google.com/identity/branding-guidelines — fondo blanco, borde #747775,
  // texto #1F1F1F en Roboto/Google Sans Medium, la "G" a la izquierda; el texto se puede traducir.
  var LOGO_G = '<img class="g-logo" src="img/logos/google-g.png" alt="">';
  function botonGoogle() {
    return '<button class="btn-google" data-accion="cuenta-google">' + LOGO_G + '<span>Continuar con Google</span></button>';
  }

  // ---------- Pantallas
  var P = window.PANTALLAS_EXTRA = window.PANTALLAS_EXTRA || {};

  // Primera vez: elegir cómo jugar
  P['cuenta-elegir'] = function (raiz) {
    raiz.innerHTML =
      '<div class="encabezado-centro"><h1>¿Cómo querés guardar tu progreso?</h1></div>' +
      '<div class="lista-cuentas">' +
        '<button class="tarjeta-cuenta" data-accion="cuenta-local">' +
          '<span class="tc-icono">📱</span><span class="tc-texto"><b>Solo en este dispositivo</b>' +
          '<small>Jugás sin cuenta. Tu progreso queda guardado acá.</small></span></button>' +
        '<button class="tarjeta-cuenta tc-google" data-accion="cuenta-google">' +
          '<span class="tc-icono">' + LOGO_G + '</span><span class="tc-texto"><b>Con una cuenta de Google</b>' +
          '<small>Tu progreso se guarda en la nube y seguís jugando en otro celular, en la tablet o en la computadora.</small>' +
          '<small class="tc-adulto">Necesitás la ayuda de un adulto.</small></span></button>' +
      '</div>' +
      '<p class="cuenta-nota">Después lo podés cambiar en ⚙ Ajustes.</p>';
  };

  // Desde Ajustes: ver y cambiar la cuenta
  P['cuenta'] = function (raiz) {
    function pintar() {
      if (raiz.dataset.actual !== 'cuenta') return;
      var e = estado() || { tipo: 'local' }, g = e.tipo === 'google';
      raiz.innerHTML =
        '<header class="barra-juego"><button class="btn-icono" data-accion="volver" aria-label="Volver">‹</button>' +
          '<div class="titulo-juego">Mi cuenta</div></header>' +
        '<div class="panel-cuenta">' +
          (g
            ? '<div class="cuenta-actual"><span class="tc-icono">' + LOGO_G + '</span><div><b>Cuenta de Google</b>' +
                '<small class="cuenta-correo" data-no-t>' + esc(e.correo || e.nombre || '') + '</small>' +
                '<small class="cuenta-estado">' + (e.reentrar ? 'Volvé a entrar con tu cuenta de Google.' : (hace(e.sinc) || 'Todavía sin guardar en la nube')) + '</small></div></div>' +
              '<p class="cuenta-explica">Tus estrellas, tu álbum, el desafío de hoy y tu personaje se guardan solos en la nube. ' +
                'Entrando con la misma cuenta en otro celular o en la versión web seguís donde dejaste.</p>' +
              (e.reentrar
                ? botonGoogle() : '') +
              '<button class="btn-secundario" data-accion="cuenta-salir">Salir de la cuenta (seguir solo en este dispositivo)</button>' +
              '<button class="btn-borrar-perfil" data-accion="cuenta-borrar">🗑️ Borrar mi progreso de la nube y la cuenta</button>'
            : '<div class="cuenta-actual"><span class="tc-icono">📱</span><div><b>Solo en este dispositivo</b>' +
                '<small class="cuenta-estado">Tu progreso queda guardado acá.</small></div></div>' +
              '<p class="cuenta-explica">Con una cuenta de Google tu progreso se guarda en la nube: no se pierde si cambiás de celular ' +
                'y podés seguir jugando en la tablet o en la computadora (en la versión web).</p>' +
              botonGoogle() +
              '<p class="cuenta-nota">Necesitás la ayuda de un adulto.</p>') +
        '</div>';
    }
    avisos.push(pintar);
    App.alSalir(function () { avisos = avisos.filter(function (f) { return f !== pintar; }); });
    pintar();
    if (esGoogle()) sincronizar().catch(function () {});
    // "Guardado en la nube hace X min" se refresca solo
    var reloj = setInterval(function () {
      var e = estado(), el = raiz.querySelector('.cuenta-estado');
      if (el && e && e.tipo === 'google' && !e.reentrar && e.sinc) el.textContent = I18n.t ? I18n.t(hace(e.sinc)) : hace(e.sinc);
    }, 30000);
    App.alSalir(function () { clearInterval(reloj); });
  };
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }

  function conectarGoogle(b) {
    preguntaAdulto(function () {
      if (b) b.disabled = true;
      entrar().then(function (r) {
        Sonido.victoria();
        avisoCorto(r && r.antes && r.ahora ? 'Ahora jugás en línea como ' + r.ahora : '¡Listo! Tu progreso se guarda en la nube.', 'ok');
        var donde = App.raiz.dataset.actual;
        if (donde === 'cuenta-elegir') {
          if (App.perfil()) App.reemplazar('menu'); else App.reemplazar('club');
        } else if (donde === 'cuenta') App.reemplazar('cuenta');
      }).catch(function (e) {
        if (b) b.disabled = false;
        var t = mensajeError(e);
        if (t) avisoCorto(t, 'error', detalleError(e));
        if (e && !/cancelado|sin-conexion/.test(e.code || '')) console.warn(e);
      });
    });
  }

  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-accion]');
    if (!b) return;
    switch (b.dataset.accion) {
      case 'cuenta-tecla': { var m = document.getElementById('modal'); if (m._tecla) m._tecla(b.dataset.n); break; }
      case 'cambio-si': case 'cambio-no': { var mc = document.getElementById('modal'); if (mc._cambio) mc._cambio(b.dataset.accion === 'cambio-si'); break; }
      case 'cuenta-local':
        guardarEstado({ tipo: 'local' });
        if (App.perfil()) App.reemplazar('menu'); else App.reemplazar('club');
        break;
      case 'cuenta-google': conectarGoogle(b); break;
      case 'cuenta-abrir':
        document.getElementById('modal').classList.remove('visible');
        App.ir('cuenta');
        break;
      case 'cuenta-sinc':
        b.disabled = true;
        sincronizar().then(function (r) {
          avisoCorto(r && r.sinConexion ? 'Sin conexión. Se guarda cuando vuelva internet.' : 'Progreso guardado en la nube', r && r.sinConexion ? 'error' : 'ok');
        }).catch(function (e) { avisoCorto(mensajeError(e.message === 'reentrar' ? { code: 'reentrar' } : e), 'error'); })
          .then(function () { b.disabled = false; });
        break;
      case 'cuenta-salir':
        b.disabled = true;
        salir().then(function () { avisoCorto('Ahora jugás solo en este dispositivo', 'ok'); App.reemplazar('cuenta'); });
        break;
      case 'cuenta-borrar':
        if (!b.dataset.seguro) {
          b.dataset.seguro = '1';
          b.textContent = '⚠️ Tocá otra vez para confirmar: se borra tu progreso de la nube (el de este dispositivo queda)';
          return;
        }
        b.disabled = true;
        borrar().then(function () { avisoCorto('Tu progreso de la nube y tu cuenta fueron borrados', 'ok'); App.reemplazar('cuenta'); })
          .catch(function (e) { b.disabled = false; avisoCorto(mensajeError(e), 'error', detalleError(e)); });
        break;
    }
  });

  // Al abrir la app con cuenta de Google: traer lo que se haya jugado en otro dispositivo
  function alAbrir() {
    if (!esGoogle()) return;
    sincronizar().then(function (r) {
      if (r && r.cambioLocal && App.raiz.dataset.actual === 'menu') App.reemplazar('menu');
    }).catch(function () {});
  }
  setTimeout(alAbrir, 2500);
  // Al volver a la app (después de jugar en otro dispositivo)
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && esGoogle()) {
      var e = estado();
      if (!e.sinc || Date.now() - e.sinc > 60000) alAbrir();
    }
  });

  // La cuenta de Google se ofrece solo si está configurada (en el APK hace falta GOOGLE_CLIENTE_WEB)
  function disponible() {
    if (!window.Nube || !Nube.configurada()) return false;
    if (Nube.modo === 'local' || !nativo()) return true;
    return !!window.GOOGLE_CLIENTE_WEB;
  }

  // Aviso de una sola vez para quienes ya jugaban antes de la 2.19.0 (tienen personaje pero nunca eligieron cuenta)
  function avisoNovedad() {
    if (!disponible() || estado() || !App.perfil() || Almacen.leer('aviso_cuenta', false)) return;
    var m = document.getElementById('modal');
    if (m.classList.contains('visible') || App.raiz.dataset.actual !== 'menu') return;
    _guardar('aviso_cuenta', true);
    m.innerHTML =
      '<div class="modal-caja caja-novedad">' +
        '<div class="adulto-icono">☁️</div>' +
        '<h2>¡Novedad!</h2>' +
        '<p class="cuenta-explica">Ahora podés guardar tu progreso en la nube con una cuenta de Google: ' +
          'tus estrellas y tu álbum no se pierden si cambiás de celular, y podés seguir jugando en la tablet o en la computadora.</p>' +
        '<p class="cuenta-nota">Necesitás la ayuda de un adulto.</p>' +
        '<button class="btn-principal" data-accion="cuenta-abrir">Conocer más</button>' +
        '<button class="btn-secundario" data-accion="cerrar-modal">Ahora no</button>' +
        '<p class="cuenta-nota chica">Lo encontrás cuando quieras en ⚙ Ajustes → Mi cuenta.</p>' +
      '</div>';
    m.classList.add('visible');
  }

  window.Cuenta = {
    disponible: disponible, avisoNovedad: avisoNovedad,
    estado: estado, esGoogle: esGoogle, sincronizar: sincronizar, entrar: entrar, salir: salir, borrar: borrar,
    elegida: function () { return !!estado(); },
    _juntar: juntarTodo
  };
})();
