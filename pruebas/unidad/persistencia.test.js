'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

function nuevo(fallar) {
  const datos = new Map();
  const localStorage = {
    getItem: (k) => datos.has(k) ? datos.get(k) : null,
    setItem: (k, v) => { if (fallar) throw new Error('cuota'); datos.set(k, v); },
    removeItem: (k) => datos.delete(k)
  };
  const ctx = { TEMA: { prefijoAlmacen: 't_' } };
  ctx.window = ctx;
  const src = fs.readFileSync(path.resolve(__dirname, '..', '..', 'web', 'js', 'persistencia.js'), 'utf8');
  new Function('window', 'globalThis', 'localStorage', src)(ctx, ctx, localStorage);
  return { almacen: ctx.QZ.almacen, datos };
}

test('descarta JSON válido con forma incorrecta', () => {
  const { almacen, datos } = nuevo();
  datos.set('t_progreso', JSON.stringify({ ids: null }));
  datos.set('t_historial', 'null');
  datos.set('t_aciertos', JSON.stringify({ rota: { vistas: -2 } }));
  assert.equal(almacen.leerProgreso(), null);
  assert.deepEqual(almacen.historial(), []);
  assert.deepEqual(Object.keys(almacen.aciertos()), []);
});

test('versiona el progreso y conserva uno válido', () => {
  const { almacen, datos } = nuevo();
  assert.equal(almacen.guardarProgreso({
    ids: ['p-1'], firmas: { 'p-1': 'abc' }, respuestas: { 'p-1': [0] }, semilla: 3, modo: 'sin'
  }), true);
  assert.equal(JSON.parse(datos.get('t_progreso')).version, 2);
  assert.deepEqual(almacen.leerProgreso().respuestas['p-1'], [0]);
});

test('comunica almacenamiento bloqueado o sin cuota', () => {
  const { almacen } = nuevo(true);
  assert.equal(almacen.guardarProgreso({
    ids: ['p-1'], firmas: { 'p-1': 'abc' }, respuestas: {}, semilla: 1, modo: 'sin'
  }), false);
  assert.match(almacen.ultimoError().message, /cuota/);
});

test('sanea historial antes de añadir intentos', () => {
  const { almacen, datos } = nuevo();
  datos.set('t_historial', JSON.stringify([null, { fecha: 1, total: 2, aciertos: 9 }]));
  almacen.anotarIntento({ fecha: 2, total: 3, aciertos: 1 });
  assert.deepEqual(almacen.historial(), [{ fecha: 2, total: 3, aciertos: 1 }]);
});

test('una omisión no añade una pregunta a Solo falladas, pero cuenta como vista', () => {
  const { almacen, datos } = nuevo();
  almacen.anotarAciertos([
    { pregunta: { id: 'sin-contestar' }, respondida: false, correcta: false },
    { pregunta: { id: 'seleccion-incompleta' }, respondida: false, correcta: false },
    { pregunta: { id: 'incorrecta' }, respondida: true, correcta: false },
    { pregunta: { id: 'correcta' }, respondida: true, correcta: true }
  ]);
  assert.deepEqual(almacen.idsFalladas(), ['incorrecta']);
  assert.deepEqual(almacen.idsVistas(), ['sin-contestar', 'seleccion-incompleta', 'incorrecta', 'correcta']);
  const a = JSON.parse(datos.get('t_aciertos'));
  assert.equal(a['sin-contestar'].omitidas, 1);
  assert.equal(a['seleccion-incompleta'].omitidas, 1);
  assert.equal(a.incorrecta.fallos, 1);
  assert.equal(a.correcta.fallos, 0);
});

test('la omisión nueva no reclasifica fallos ni modifica historial o progreso guardados', () => {
  const { almacen, datos } = nuevo();
  const previo = { vistas: 2, fallos: 1, ultima: 25 };
  const historial = JSON.stringify([{ fecha: 1, total: 2, aciertos: 1 }]);
  const progreso = '{"version":2,"ids":["p1"],"firmas":{"p1":"abc"},"respuestas":{},"semilla":1,"modo":"sin"}';
  datos.set('t_aciertos', JSON.stringify({ p1: previo }));
  datos.set('t_historial', historial);
  datos.set('t_progreso', progreso);
  assert.deepEqual(almacen.aciertos().p1, previo);
  almacen.anotarAciertos([{ pregunta: { id: 'p1' }, respondida: false, correcta: false }]);
  const a = almacen.aciertos().p1;
  assert.equal(a.vistas, 3);
  assert.equal(a.fallos, 1);
  assert.equal(a.omitidas, 1);
  assert.deepEqual(almacen.idsFalladas(), ['p1']);
  assert.equal(datos.get('t_historial'), historial);
  assert.equal(datos.get('t_progreso'), progreso);
});

test('descarta el contador opcional corrupto sin perder el dato histórico válido', () => {
  const { almacen, datos } = nuevo();
  datos.set('t_aciertos', JSON.stringify({ p1: { vistas: 2, fallos: 1, ultima: 25, omitidas: 2 } }));
  assert.deepEqual(almacen.aciertos().p1, { vistas: 2, fallos: 1, ultima: 25 });
});
