import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agrupar, aplicarMotivo, grupoDe, grupoFamilia, motivoArchivo, pendiente, registrarVista, restaurar, type Archivo, type Restauradas } from '../src/sessionTriage.ts';

const sesion = { branch: 'ide/cuotas', baseCommit: '84ab176aaaa', integrated: null };

test('una PR abierta o fusionada archiva la sesión; una cerrada sin fusionar no', () => {
  assert.deepEqual(motivoArchivo(sesion, [{ number: 7, state: 'OPEN', branch: 'ide/cuotas' }], null, 'main'), { clave: 'pr:7:open', texto: 'PR #7 abierta' });
  assert.deepEqual(motivoArchivo(sesion, [{ number: 7, state: 'OPEN', branch: 'ide/cuotas' }, { number: 9, state: 'MERGED', branch: 'ide/cuotas' }], null, 'main')?.clave, 'pr:9:merged');
  assert.equal(motivoArchivo(sesion, [{ number: 7, state: 'CLOSED', branch: 'ide/cuotas' }], null, 'main'), null);
  assert.equal(motivoArchivo(sesion, [{ number: 7, state: 'OPEN', branch: 'otra' }], null, 'main'), null);
});

test('la fusión en main cuenta solo si la rama tiene commits propios', () => {
  const ramas = (headOid: string) => [{ name: 'ide/cuotas', isDefault: false, mergedIntoDefault: true, headOid }];
  assert.equal(motivoArchivo(sesion, [], ramas('84ab176aaaa'), 'main'), null, 'rama recién creada');
  assert.deepEqual(motivoArchivo(sesion, [], ramas('f00dbeef12'), 'main'), { clave: 'rama:f00dbeef12', texto: 'Fusionada en main' });
  assert.equal(motivoArchivo(sesion, [], [{ name: 'ide/cuotas', isDefault: false, mergedIntoDefault: false, headOid: 'f00dbeef12' }], 'main'), null);
});

test('la integración en el proyecto archiva; un intento con conflictos no', () => {
  assert.equal(motivoArchivo({ ...sesion, integrated: 'abc123' }, null, null, 'main')?.texto, 'Integrada en el proyecto');
  assert.equal(motivoArchivo({ ...sesion, integrated: 'conflicts:abc' }, null, null, 'main'), null);
});

test('una sesión que trabaja directamente en main no se archiva por las PR de main', () => {
  assert.equal(motivoArchivo({ ...sesion, branch: 'main' }, [{ number: 1, state: 'OPEN', branch: 'main' }], null, 'main'), null);
  assert.equal(motivoArchivo({ ...sesion, branch: null }, [], null, 'main'), null);
});

test('archivar respeta la restauración del usuario hasta que cambia la entrega', () => {
  const archivo: Archivo = {}; const rest: Restauradas = {};
  const abierta = { clave: 'pr:7:open', texto: 'PR #7 abierta' };
  assert.equal(aplicarMotivo(archivo, rest, 'c1', abierta, 1), true);
  assert.equal(aplicarMotivo(archivo, rest, 'c1', abierta, 2), false, 'misma señal, sin cambios');
  assert.equal(restaurar(archivo, rest, 'c1'), true);
  assert.equal(archivo.c1, undefined);
  assert.equal(aplicarMotivo(archivo, rest, 'c1', abierta, 3), false, 'el usuario la devolvió a la lista');
  assert.equal(aplicarMotivo(archivo, rest, 'c1', { clave: 'pr:7:merged', texto: 'PR #7 fusionada' }, 4), true);
  assert.equal(archivo.c1.texto, 'PR #7 fusionada');
  assert.equal(rest.c1, undefined);
  assert.equal(aplicarMotivo(archivo, rest, 'c1', null, 5), false, 'sin señal no se desarchiva');
  assert.ok(archivo.c1);
});

test('una terminada deja de pedir atención al verla y vuelve a pedirla tras otro turno', () => {
  const vistas: Record<string, true> = {};
  assert.equal(pendiente('done', { vista: !!vistas.c1, error: false }), 'Terminada · sin revisar');
  assert.equal(registrarVista(vistas, 'c1', 'done', false), false);
  assert.equal(registrarVista(vistas, 'c1', 'done', true), true);
  assert.equal(pendiente('done', { vista: !!vistas.c1, error: false }), null);
  assert.equal(registrarVista(vistas, 'c1', 'run', false), true);
  assert.equal(vistas.c1, undefined);
});

test('qué pide atención y en qué grupo va cada sesión', () => {
  assert.equal(pendiente('perm', { vista: true, error: false }), 'Espera tu permiso');
  assert.equal(pendiente('idle', { vista: true, error: true }), 'Error al enviar');
  assert.equal(pendiente('run', { vista: false, error: false }), null);
  assert.equal(pendiente('idle', { vista: false, error: false }), null);
  assert.equal(grupoDe('perm', true, true), 'atencion', 'un permiso nunca queda oculto en el archivo');
  assert.equal(grupoDe('done', true, true), 'archivo');
  assert.equal(grupoDe('done', true, false), 'atencion');
  assert.equal(grupoDe('run', false, false), 'trabajando');
  assert.equal(grupoDe('run', false, true), 'archivo');
  assert.equal(grupoDe('pause', false, false), 'reposo');
  assert.equal(grupoFamilia(['archivo', 'trabajando', 'reposo']), 'trabajando');
  assert.equal(grupoFamilia(['trabajando', 'atencion']), 'atencion');
  const g = agrupar([1, 2, 3, 4], (n) => (n % 2 ? 'trabajando' : 'atencion'));
  assert.deepEqual(g, { atencion: [2, 4], trabajando: [1, 3], reposo: [], archivo: [] });
});
