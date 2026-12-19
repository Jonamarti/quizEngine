'use strict';

// Progreso del examen en curso, historial de intentos y aciertos por pregunta.
// Todo bajo TEMA.prefijoAlmacen para que dos temas publicados en el mismo origen
// no se pisen el localStorage.
(function (g) {
  g.QZ = g.QZ || {};

  var MAX_HISTORIAL = 50;
  var MAX_ACIERTOS = 5000;
  var VERSION_PROGRESO = 2;
  var ultimoError = null;

  function prefijo() {
    return (g.TEMA && g.TEMA.prefijoAlmacen) || 'quiz_';
  }

  function leer(clave, porDefecto) {
    try {
      var crudo = localStorage.getItem(prefijo() + clave);
      return crudo ? JSON.parse(crudo) : porDefecto;
    } catch (e) {
      return porDefecto;
    }
  }

  function escribir(clave, valor) {
    try {
      localStorage.setItem(prefijo() + clave, JSON.stringify(valor));
      ultimoError = null;
      return true;
    } catch (e) {
      ultimoError = e;
      return false;   // cuota llena o almacenamiento bloqueado
    }
  }

  function esObjeto(x) { return x && typeof x === 'object' && !Array.isArray(x); }

  function progresoValido(p) {
    if (!esObjeto(p) || p.version !== VERSION_PROGRESO) return false;
    if (!Array.isArray(p.ids) || !p.ids.length || !esObjeto(p.respuestas) || !esObjeto(p.firmas)) return false;
    if (typeof p.semilla !== 'number' || typeof p.modo !== 'string') return false;
    if (p.ids.some(function (id) { return typeof id !== 'string' || typeof p.firmas[id] !== 'string'; })) return false;
    return Object.keys(p.respuestas).every(function (id) {
      return Array.isArray(p.respuestas[id]) && p.respuestas[id].every(Number.isInteger);
    });
  }

  function historialValido(h) {
    return Array.isArray(h) ? h.filter(function (x) {
      return esObjeto(x) && Number.isFinite(x.fecha) && Number.isInteger(x.total) &&
        Number.isInteger(x.aciertos) && x.total >= 0 && x.aciertos >= 0 && x.aciertos <= x.total;
    }) : [];
  }

  function aciertosValidos(a) {
    var limpio = Object.create(null);
    if (!esObjeto(a)) return limpio;
    Object.keys(a).forEach(function (id) {
      var x = a[id];
      if (esObjeto(x) && Number.isInteger(x.vistas) && Number.isInteger(x.fallos) &&
          x.vistas >= 0 && x.fallos >= 0 && x.fallos <= x.vistas && Number.isFinite(x.ultima)) {
        limpio[id] = { vistas: x.vistas, fallos: x.fallos, ultima: x.ultima };
        // Los fallos antiguos siguen siendo históricos; no se puede saber
        // cuáles fueron omisiones. Esta cifra solo cuenta las nuevas.
        if (Number.isInteger(x.omitidas) && x.omitidas >= 0 && x.omitidas <= x.vistas - x.fallos) {
          limpio[id].omitidas = x.omitidas;
        }
      }
    });
    return limpio;
  }

  // A revision is exact question content, not a release number or an ID.
  // Explanations and source references do not change a recorded answer.
  function revisionPregunta(p) {
    return JSON.stringify([1, p.enunciado, p.seleccionar || 1, p.opciones.map(function (o) {
      return [o.texto, Boolean(o.correcta)];
    })]);
  }

  function porRevision() {
    return g.TEMA && g.TEMA.repasoPorRevision === true;
  }

  function claveRevision(id, revision) { return JSON.stringify([id, revision]); }

  function cargarRevisiones() {
    var mapa = new Map();
    var registros = leer('aciertos_revision_1', []);
    if (!Array.isArray(registros)) return mapa;
    registros.forEach(function (r) {
      if (!esObjeto(r) || typeof r.id !== 'string' || typeof r.revision !== 'string') return;
      var datos = aciertosValidos({ registro: r.datos }).registro;
      if (datos) mapa.set(claveRevision(r.id, r.revision), { id: r.id, revision: r.revision, datos: datos });
    });
    return mapa;
  }

  function aciertosActuales() {
    if (!porRevision()) return aciertosValidos(leer('aciertos', {}));
    var datos = Object.create(null);
    cargarRevisiones().forEach(function (r) {
      var p = g.QZ.banco && g.QZ.banco.porId(r.id);
      if (p && revisionPregunta(p) === r.revision) datos[r.id] = r.datos;
    });
    return datos;
  }

  function anotarResultado(datos, r, ahora) {
    datos.vistas++;
    if (r.respondida === false) datos.omitidas = (datos.omitidas || 0) + 1;
    else if (!r.correcta) datos.fallos++;
    datos.ultima = ahora;
  }

  function anotarPorRevision(resultados, ahora) {
    var mapa = cargarRevisiones();
    resultados.forEach(function (r) {
      var id = r.pregunta.id;
      // Use the attempted question object, not whatever currently shares ID.
      var revision = revisionPregunta(r.pregunta);
      var k = claveRevision(id, revision);
      var entrada = mapa.get(k) || { id: id, revision: revision,
        datos: { vistas: 0, fallos: 0, ultima: 0 } };
      anotarResultado(entrada.datos, r, ahora);
      mapa.set(k, entrada);
    });
    var filas = Array.from(mapa.values());
    if (filas.length > MAX_ACIERTOS) {
      filas.sort(function (a, b) { return b.datos.ultima - a.datos.ultima; });
      filas = filas.slice(0, MAX_ACIERTOS);
    }
    return escribir('aciertos_revision_1', filas);
  }

  function borrar(clave) {
    try { localStorage.removeItem(prefijo() + clave); } catch (e) { /* noop */ }
  }

  g.QZ.almacen = {
    versionProgreso: VERSION_PROGRESO,
    leerProgreso: function () {
      var p = leer('progreso', null);
      return progresoValido(p) ? p : null;
    },
    guardarProgreso: function (p) {
      var copia = Object.assign({}, p, { version: VERSION_PROGRESO });
      return escribir('progreso', copia);
    },
    borrarProgreso: function () { borrar('progreso'); },
    ultimoError: function () { return ultimoError; },

    historial: function () { return historialValido(leer('historial', [])); },
    anotarIntento: function (intento) {
      var h = historialValido(leer('historial', []));
      h.unshift(intento);
      escribir('historial', h.slice(0, MAX_HISTORIAL));
    },
    borrarHistorial: function () { borrar('historial'); },

    aciertos: aciertosActuales,

    // Registra el resultado de cada pregunta de un intento. Es lo que alimenta los
    // filtros "solo falladas" y "solo sin ver" del generador.
    anotarAciertos: function (resultados) {
      var ahora = Date.now();
      if (porRevision()) return anotarPorRevision(resultados, ahora);
      var a = aciertosActuales();
      resultados.forEach(function (r) {
        var e = a[r.pregunta.id] || { vistas: 0, fallos: 0, ultima: 0 };
        anotarResultado(e, r, ahora);
        a[r.pregunta.id] = e;
      });
      var ids = Object.keys(a);
      if (ids.length > MAX_ACIERTOS) {
        ids.sort(function (x, y) { return a[y].ultima - a[x].ultima; });
        ids.slice(MAX_ACIERTOS).forEach(function (id) { delete a[id]; });
      }
      escribir('aciertos', a);
    },

    idsFalladas: function () {
      var a = aciertosActuales();
      return Object.keys(a).filter(function (id) { return a[id].fallos > 0; });
    },

    idsVistas: function () {
      return Object.keys(aciertosActuales());
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
