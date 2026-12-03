import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  acotarVentana,
  agruparAvisos,
  calcularPosicionPanel,
  claveAviso,
  destinoNavegacion,
  etiquetaContador,
  firmaAvisos,
} from '../src/notificaciones.ts';

test('ancla el borde derecho del panel a la campana cuando cabe en la ventana', () => {
  const bell = { left: 942, top: 9, right: 970, bottom: 37, width: 28, height: 28 };
  const bounds = { left: 0, top: 0, right: 1440, bottom: 900 };
  const pos = calcularPosicionPanel(bell, bounds);

  assert.equal(pos.placement, 'below');
  assert.equal(pos.width, 388);
  assert.equal(pos.left + pos.width, bell.right);
  assert.equal(pos.top, bell.bottom + 7);
  assert.equal(pos.anchorX, 388 - 14);
});

test('mantiene el panel dentro de una ventana estrecha sin desbordamiento horizontal', () => {
  const bell = { left: 260, top: 9, right: 288, bottom: 37, width: 28, height: 28 };
  const bounds = { left: 0, top: 0, right: 360, bottom: 640 };
  const pos = calcularPosicionPanel(bell, bounds);

  assert.equal(pos.left, 8);
  assert.equal(pos.width, 344);
  assert.ok(pos.left + pos.width <= bounds.right - 8);
  assert.ok(pos.anchorX >= 18 && pos.anchorX <= pos.width - 18);
});

test('respeta el margen de la ventana no ampliada y acota altura disponible', () => {
  const bell = { left: 1300, top: 23, right: 1340, bottom: 51, width: 40, height: 28 };
  const bounds = acotarVentana({ left: 14, top: 14, right: 1426, bottom: 300 }, 1440, 900);
  const pos = calcularPosicionPanel(bell, bounds);

  assert.equal(pos.left + pos.width, bell.right);
  assert.ok(pos.top + pos.maxHeight <= bounds.bottom - 8);
});

test('resuelve la navegación real sin confundir iniciotask ni openproj con stage', () => {
  assert.deepEqual(destinoNavegacion({ act: 'session', id: 'c900' }), {
    kind: 'session',
    sessionId: 'c900',
  });
  assert.deepEqual(destinoNavegacion({ act: 'iniciotask', id: 'T-7', project: 'p2' }), {
    kind: 'task',
    taskId: 'T-7',
    projectId: 'p2',
  });
  assert.deepEqual(destinoNavegacion({ act: 'openproj', id: 'p3' }), {
    kind: 'project',
    projectId: 'p3',
  });
  assert.deepEqual(destinoNavegacion({ act: 'stage', id: 'pr', project: 'p1' }), {
    kind: 'stage',
    stageId: 'pr',
    projectId: 'p1',
  });
});

test('agrupa por proyecto y detecta cambios en firma solo cuando varía el contenido o leído', () => {
  const items = [
    { proj: 'calaix', act: 'session', id: 'c900', icon: 'lock', t: 'Permiso', s: 'diseño', at: 1000 },
    { proj: 'bitacola', project: 'p2', act: 'iniciotask', id: 'T-7', icon: 'review', t: 'T-7', s: 'Rev' },
    { proj: 'calaix', project: 'p1', act: 'iniciotask', id: 'T-7', icon: 'review', t: 'T-7', s: 'Rev' },
  ];
  const grupos = agruparAvisos(items);
  assert.equal(grupos.length, 2);
  assert.equal(grupos[0].proyecto, 'calaix');
  assert.equal(grupos[0].items.length, 2);
  assert.equal(grupos[1].proyecto, 'bitacola');

  const leidos = new Set<string>();
  const f1 = firmaAvisos(items, { c900: true }, leidos);
  const f2 = firmaAvisos(items, { c900: true }, leidos);
  assert.equal(f1, f2);

  leidos.add(claveAviso(items[0]));
  const f3 = firmaAvisos(items, { c900: false }, leidos);
  assert.notEqual(f1, f3);
  assert.equal(etiquetaContador(0), 'en calma');
  assert.equal(etiquetaContador(1), '1 pendiente');
  assert.equal(etiquetaContador(4), '4 pendientes');
});
