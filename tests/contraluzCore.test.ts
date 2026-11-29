import test from 'node:test';
import assert from 'node:assert/strict';
import { readAppearance, APPEARANCE_KEY } from '../src/appearance.ts';
import { continuity, registerSwitchGuard, switchBlockers, resetContinuity } from '../src/continuity.ts';
import { permissionJournal, coordinatorJournal } from '../src/permissionJournal.ts';

const mem = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

test('la apariencia por defecto es Trama y solo acepta valores conocidos', () => {
  assert.equal(readAppearance(mem()), 'trama');
  assert.equal(readAppearance(mem({ [APPEARANCE_KEY]: 'contraluz' })), 'contraluz');
  assert.equal(readAppearance(mem({ [APPEARANCE_KEY]: 'oscuro' })), 'trama');
  assert.equal(readAppearance(null), 'trama');
  const broken = { getItem: () => { throw new Error('bloqueado'); }, setItem: () => {} };
  assert.equal(readAppearance(broken), 'trama');
});

test('los identificadores de terminal no se repiten entre interfaces', () => {
  resetContinuity();
  const a = continuity.nextTerminalId();
  continuity.setTerminals([{ id: a, project: '/p', number: 1 }], { '/p': a }, true);
  const b = continuity.nextTerminalId();
  assert.notEqual(a, b);
  assert.deepEqual(continuity.terminals.map((t) => t.id), [a]);
  assert.equal(continuity.terminalOpen, true);
});

test('un archivo sin guardar impide cambiar de interfaz y deja de hacerlo al guardarse', () => {
  resetContinuity();
  let dirty = true;
  const off = registerSwitchGuard(() => (dirty ? 'sin guardar' : null));
  assert.deepEqual(switchBlockers(), ['sin guardar']);
  dirty = false;
  assert.deepEqual(switchBlockers(), []);
  dirty = true;
  off();
  assert.deepEqual(switchBlockers(), []);
});

test('el diario conserva los permisos sin contestar hasta resolverse', () => {
  permissionJournal.clear();
  permissionJournal.record(7, { type: 'control_request', request_id: 'r1', request: { tool_name: 'Bash' } });
  permissionJournal.record(7, { type: 'permission', requestId: 'r2', toolCall: {} });
  permissionJournal.record(7, { type: 'assistant' });
  permissionJournal.record(8, { type: 'control_request', request_id: 'r3', request: {} });
  assert.deepEqual(permissionJournal.pending(7).map((m) => m.request_id ?? m.requestId), ['r1', 'r2']);
  permissionJournal.resolved('r1');
  assert.deepEqual(permissionJournal.pending(7).map((m) => m.requestId), ['r2']);
  // Una pausa o la salida del proceso invalida las peticiones de esa sesión.
  permissionJournal.record(7, { type: 'exit' });
  assert.deepEqual(permissionJournal.pending(7), []);
  assert.equal(permissionJournal.pending(8).length, 1);
});

test('el diario del Project Manager sigue el ciclo de vida de Codex sin duplicar', () => {
  coordinatorJournal.clear();
  const ask = (id: number) => coordinatorJournal.record('item/commandExecution/requestApproval', { threadId: 't1' }, id);
  ask(1); ask(1); ask(2);
  coordinatorJournal.record('item/agentMessage/delta', { threadId: 't1' }, null);
  assert.deepEqual(coordinatorJournal.pending('t1').map((a) => a.requestId), [1, 2]);
  coordinatorJournal.record('serverRequest/resolved', { requestId: 1 }, null);
  assert.deepEqual(coordinatorJournal.pending('t1').map((a) => a.requestId), [2]);
  coordinatorJournal.record('server/closed', {}, null);
  assert.deepEqual(coordinatorJournal.pending('t1'), []);
});

import { terminalHost, type LiveTerminal } from '../src/terminalHost.ts';

test('un terminal aparcado sigue vivo mientras su pestaña exista y se cierra al quitarla', () => {
  resetContinuity();
  let disposed = 0;
  const fake = (): LiveTerminal => ({ el: { remove() {} } as unknown as HTMLDivElement, dispose: () => { disposed++; } } as unknown as LiveTerminal);
  const a = continuity.nextTerminalId(), b = continuity.nextTerminalId();
  continuity.setTerminals([{ id: a, project: '/p', number: 1 }, { id: b, project: '/p', number: 2 }], {}, true);
  terminalHost.park(`t${a}`, fake());
  terminalHost.park(`t${b}`, fake());
  assert.equal(terminalHost.parkedCount, 2);
  // Cerrar la pestaña b en cualquier interfaz termina su proceso aparcado.
  continuity.setTerminals([{ id: a, project: '/p', number: 1 }], {}, true);
  assert.equal(disposed, 1);
  assert.equal(terminalHost.parkedCount, 1);
  // La interfaz que vuelve a mostrar a recoge el mismo terminal, sin crear otro.
  assert.ok(terminalHost.take(`t${a}`));
  assert.equal(terminalHost.parkedCount, 0);
});

import { milestoneKey } from '../src/contraluz/milestoneKey.ts';

test('los hitos sonoros llevan la sesión y no se confunden entre sesiones ni turnos', () => {
  assert.deepEqual(milestoneKey('session', 3, { type: 'control_request', request_id: 'r9' }), ['permiso', 'perm:3:r9']);
  assert.notEqual(milestoneKey('session', 4, { type: 'control_request', request_id: 'r9' })![1], milestoneKey('session', 3, { type: 'control_request', request_id: 'r9' })![1]);
  assert.equal(milestoneKey('session', 3, { type: 'assistant' }), null);
  const a = milestoneKey('session', 3, { type: 'result', session_id: 'x', duration_ms: 5 })!;
  const b = milestoneKey('session', 3, { type: 'result', session_id: 'x', duration_ms: 5 })!;
  assert.notEqual(a[1], b[1], 'dos turnos con la misma duración son hitos distintos');
  assert.equal(milestoneKey('session', 3, { type: 'result', is_error: true })?.[0], 'error');
  assert.equal(milestoneKey('session', 3, { type: 'result', uuid: 'u1' })![1], milestoneKey('session', 3, { type: 'result', uuid: 'u1' })![1]);
  assert.equal(milestoneKey('coordinator', 0, { method: 'item/agentMessage/delta' }), null);
});

import { resolveLayout } from '../src/contraluz/layout.ts';

test('el algoritmo de capacidad pliega el explorador y luego pasa el panel a toda la mesa', () => {
  const base = { explorerW: 248, hasExplorer: true, slotW: null as number | null };
  assert.equal(resolveLayout({ ...base, width: 1440, slot: 'hilos' }).mode, 'parallel');
  assert.equal(resolveLayout({ ...base, width: 1440, slot: 'hilos' }).explorerVisible, true);
  const mid = resolveLayout({ ...base, width: 1000, slot: 'lente' });
  assert.equal(mid.explorerVisible, false);
  assert.equal(mid.mode, 'parallel');
  assert.equal(resolveLayout({ ...base, width: 780, slot: 'lente' }).mode, 'object');
  assert.equal(resolveLayout({ ...base, width: 1440, slot: null }).mode, 'thread');
  const w = resolveLayout({ ...base, width: 1440, slot: 'lente', slotW: 9999 });
  assert.ok(w.slotW <= 1440 - 48 - 248 - 6 - 440, 'el panel nunca roba el espacio mínimo de la conversación');
});

import { streamJournal } from '../src/streamJournal.ts';

test('el búfer de streaming retiene solo lo no persistido mientras la conversación está desmontada', () => {
  streamJournal.clear();
  streamJournal.record(1, { type: 'stream_event', n: 0 });
  assert.equal(streamJournal.size(1), 0, 'montada: no retiene');
  streamJournal.detach(1);
  streamJournal.record(1, { type: 'stream_event', n: 1 });
  streamJournal.record(1, { type: 'stream_event', n: 2 });
  streamJournal.record(1, { type: 'control_request', request_id: 'x' });
  assert.equal(streamJournal.size(1), 2, 'los permisos van por su diario');
  // Un mensaje completo ya está en el historial: se descarta lo anterior.
  streamJournal.record(1, { type: 'assistant' });
  streamJournal.record(1, { type: 'stream_event', n: 3 });
  assert.deepEqual(streamJournal.attach(1).map((m) => m.n), [3]);
  assert.equal(streamJournal.size(1), 0, 'al montarse deja de retener');
  streamJournal.record(1, { type: 'stream_event', n: 4 });
  assert.equal(streamJournal.size(1), 0);
});
