import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { transformWithOxc } from 'vite';
import { streamJournal } from '../src/streamJournal.ts';
import { permissionJournal } from '../src/permissionJournal.ts';
import { localMessageId, mergeLateHistory, withoutMessage } from '../src/localMessages.ts';
import { attachmentEcho, userMessageParts } from '../src/chatAttachments.ts';
import { isTerminalResponseError } from '../src/permissionResponse.ts';

// Ejecuta la clase real; solo sustituye transporte Tauri e IPC por un host de ensayo.
const source = readFileSync(new URL('../src/nucleo/conversacion.ts', import.meta.url), 'utf8')
  .replace(/^import .*;$/gm, '') .replace(/^export /gm, '');
const transformed = await transformWithOxc(source, 'conversacion.ts', { target: 'esnext' });
const create = new Function('listen', 'sessions', 'permissionJournal', 'streamJournal', 'localMessageId', 'mergeLateHistory', 'withoutMessage', 'attachmentEcho', 'userMessageParts', 'isTerminalResponseError', `${transformed.code}; return Conversacion;`);
const delta = (text: string) => ({ type: 'stream_event', event: { delta: { type: 'text_delta', text } } });

function host() {
  streamJournal.clear(); permissionJournal.clear();
  const listeners = new Set<(e: any) => void>();
  let duringListen = () => {};
  const emit = (msg: any, id = 1) => {
    streamJournal.record(id, msg); permissionJournal.record(id, msg);
    for (const listener of listeners) listener({ payload: { id, msg } });
  };
  const listen = async (_name: string, listener: (e: any) => void) => {
    // Tauri registra de forma asíncrona: puede llegar un evento antes del alta.
    duringListen(); listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  const sessions = { pendingPermissions: async () => permissionJournal.pending(1), history: async () => [] };
  const Conversacion = create(listen, sessions, permissionJournal, streamJournal, localMessageId, mergeLateHistory, withoutMessage, attachmentEcho, userMessageParts, isTerminalResponseError);
  return { emit, listeners, sessions, duringListen: (f: () => void) => { duringListen = f; }, view: () => new Conversacion({ id: 1, engine: 'claude', status: 'trabajando' }, () => {}) };
}
const text = (view: any) => view.e.items.filter((i: any) => i.type === 'agentMessage').map((i: any) => i.text).join('');

test('conserva prefijo montado y deltas sin vista al remontar y leer historial', async () => {
  const h = host(); const first = h.view(); await first.montar();
  h.emit(delta('Antes ')); assert.equal(text(first), 'Antes ');
  first.desmontar(); assert.equal(h.listeners.size, 0);
  h.emit(delta('durante ')); h.emit(delta('otro hilo'), 2);
  h.emit({ type: 'control_request', request_id: 'p1', request: { tool_name: 'Bash', input: { command: 'pwd' } } });
  const next = h.view(); await next.montar();
  assert.equal(text(next), 'Antes durante ');
  assert.equal(next.e.pendientes.length, 1);
  h.emit(delta('después')); assert.equal(text(next), 'Antes durante después');
  next.desmontar(); const again = h.view(); await again.montar();
  assert.equal(text(again), 'Antes durante después', 'el remontaje no duplica el buffer');
  again.desmontar();
});

test('no deja hueco de stream mientras Tauri registra el listener', async () => {
  const h = host(); streamJournal.detach(1);
  h.emit(delta('inicio ')); h.duringListen(() => h.emit(delta('alta')));
  const view = h.view(); await view.montar();
  assert.equal(text(view), 'inicio alta'); view.desmontar();
});

test('un assistant confirmado sustituye el fragmento y no se reproduce dos veces', async () => {
  const h = host(); const first = h.view(); await first.montar();
  h.emit(delta('parcial')); first.desmontar();
  h.emit({ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: 'completo' }] } });
  h.sessions.history = async () => [{ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: 'completo' }] } }] as any;
  const next = h.view(); await next.montar();
  assert.equal(text(next), 'completo'); next.desmontar();
});

test('la lectura tardía conserva el fragmento recuperado y los deltas posteriores', async () => {
  const h = host(); h.emit(delta('retenido '));
  let finish!: (value: any[]) => void;
  h.sessions.history = () => new Promise<any[]>((resolve) => { finish = resolve; });
  const view = h.view(); const mounted = view.montar();
  await Promise.resolve(); await Promise.resolve();
  h.emit(delta('nuevo'));
  finish([{ type: 'assistant', message: { id: 'anterior', content: [{ type: 'text', text: 'Historia. ' }] } }]);
  await mounted;
  assert.equal(text(view), 'Historia. retenido nuevo'); view.desmontar();
});

test('el límite del diario se comunica y la confirmación retira el gap', async () => {
  const h = host();
  for (let i = 0; i < 4001; i++) h.emit(delta('x'));
  assert.equal(streamJournal.size(1), 4000);
  assert.equal(streamJournal.hasGap(1), true);
  const view = h.view(); await view.montar();
  assert.match(view.e.error, /incompleto/); view.desmontar();
  h.emit({ type: 'assistant', message: { id: 'completo', content: [{ type: 'text', text: 'x'.repeat(4001) }] } });
  assert.equal(streamJournal.hasGap(1), false);
  assert.equal(streamJournal.size(1), 0);
});


test('recupera un permiso que llega durante el alta del listener', async () => {
  const h = host();
  h.duringListen(() => h.emit({ type: 'control_request', request_id: 'alta', request: { tool_name: 'Bash', input: { command: 'pwd' } } }));
  const view = h.view(); await view.montar();
  assert.deepEqual(view.e.pendientes.map((p: any) => p.requestId), ['alta']);
  view.desmontar();
});

for (const boundary of ['assistant', 'result', 'turn_end', 'error', 'paused', 'exit']) {
  test(`frontera ${boundary}: libera el fragmento y su gap sin arrastrarlos al siguiente turno`, () => {
    streamJournal.clear();
    for (let i = 0; i < 4001; i++) streamJournal.record(1, delta('x'));
    assert.equal(streamJournal.hasGap(1), true);
    streamJournal.record(1, { type: boundary });
    assert.deepEqual(streamJournal.attach(1), []);
    assert.equal(streamJournal.hasGap(1), false);
    streamJournal.record(1, delta('nuevo turno'));
    assert.equal(streamJournal.size(1), 1);
    assert.equal(streamJournal.hasGap(1), false);
  });
}
