import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { stripTypeScriptTypes } from 'node:module';
import { composeOrderedOutgoing as composeOutgoing } from '../src/composerRefs.ts';
import { validateBlocksForAdapter } from '../src/orderedComposer.ts';

const workbench = readFileSync(new URL('../src/puente/workbench.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const sendSource = workbench
  .slice(workbench.indexOf('async function send()'), workbench.indexOf('\n\n  window.stopStream'))
  .replace(/;\s*$/, '');

test('CH-01..02: el envío inline bloquea imágenes en adaptador sin visión sin perder el borrador ni las fichas', async () => {
  const attachment = { kind: 'file' as const, name: 'captura.png', data: 'aGVsbG8=' };
  const chip = { label: 'captura.png', bytes: 5, attachment };
  const state = {
    session: 's1',
    sessions: { s1: { effort: 'Medio', engine: 'opencode' } },
    drafts: { s1: 'revisa [Imagen 1]' },
    chipsBy: { s1: [chip] },
    sugg: {},
    improve: {},
    sendErr: {} as Record<string, boolean>,
    scroll: {},
    tail: {},
  };
  const calls: unknown[][] = [];
  const toasts: string[] = [];
  const conversation = {
    e: { error: null as string | null },
    enviar: async (...args: unknown[]) => {
      calls.push(args);
    },
  };
  const fakeWindow = {
    __v13CheckVision: async (_engine: string, texto: string, adjuntos: typeof attachment[]) =>
      validateBlocksForAdapter(
        [{ kind: 'text', text: texto }, ...adjuntos.map((a) => ({ kind: 'file' as const, name: a.name, data: a.data }))],
        { vision: false, interleavedImages: false, steer: false },
      ),
  };
  const prevWindow = (globalThis as any).window;
  (globalThis as any).window = fakeWindow;
  try {
    const factory = new Function(
      'S',
      'conReferencias',
      'enviando',
      'EGG',
      'toast',
      'render',
      'crearReal',
      'conv',
      'asegurar',
      'ESFUERZO',
      `return (${stripTypeScriptTypes(sendSource)});`,
    );
    const send = factory(
      state,
      composeOutgoing,
      new Set<string>(),
      { sends: {} },
      (m: string) => toasts.push(m),
      () => {},
      async () => null,
      () => conversation,
      async () => {},
      { Medio: 'medium' },
    );
    await send();
  } finally {
    if (prevWindow === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = prevWindow;
  }

  assert.equal(calls.length, 0);
  assert.equal(state.drafts.s1, 'revisa [Imagen 1]');
  assert.deepEqual(state.chipsBy.s1, [chip]);
  assert.equal(state.sendErr.s1, true);
  assert.ok(toasts.some((m) => m.includes('no admite imágenes')));
});

function sendHarness(check: () => Promise<{ ok: boolean; message?: string }>) {
  const chip = { label: 'captura.png', attachment: { kind: 'file' as const, name: 'captura.png', data: 'aGVsbG8=' } };
  const state = {
    session: 's1', sessions: { s1: { effort: 'Medio', engine: 'codex', model: 'modelo-a' } },
    drafts: { s1: 'revisa la captura' }, chipsBy: { s1: [chip] }, sugg: {}, improve: {},
    sendErr: {} as Record<string, boolean>, scroll: {}, tail: {},
  };
  const calls: unknown[][] = [];
  const pending = new Set<string>();
  const conversation = { e: { error: null }, enviar: async (...args: unknown[]) => { calls.push(args); } };
  const factory = new Function('S', 'conReferencias', 'enviando', 'EGG', 'toast', 'render',
    'crearReal', 'conv', 'asegurar', 'ESFUERZO', `return (${stripTypeScriptTypes(sendSource)});`);
  const send = factory(state, composeOutgoing, pending, { sends: {} }, () => {}, () => {},
    async () => null, () => conversation, async () => {}, { Medio: 'medium' }) as () => Promise<void>;
  const previous = (globalThis as any).window;
  (globalThis as any).window = { __v13CheckVision: check };
  return { state, calls, pending, chip, send, close: () => {
    if (previous === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = previous;
  } };
}

test('dos envíos con la consulta de visión pendiente despachan una sola vez', async () => {
  let release!: (v: { ok: boolean }) => void;
  let queries = 0;
  const answer = new Promise<{ ok: boolean }>(resolve => { release = resolve; });
  const h = sendHarness(() => { queries++; return answer; });
  try {
    const first = h.send();
    const second = h.send();
    assert.equal(queries, 1);
    assert.equal(h.pending.has('s1'), true);
    release({ ok: true });
    await Promise.all([first, second]);
    assert.equal(h.calls.length, 1);
    assert.equal(h.pending.size, 0);
  } finally { h.close(); }
});

test('rechazo o error de visión conservan el borrador, liberan la reserva y permiten reintentar', async () => {
  for (const fail of ['denied', 'error']) {
    let queries = 0;
    const h = sendHarness(async () => {
      if (++queries > 1) return { ok: true };
      if (fail === 'error') throw new Error('sin conexión');
      return { ok: false, message: 'No admite imágenes' };
    });
    try {
      await h.send();
      assert.equal(h.calls.length, 0);
      assert.equal(h.state.drafts.s1, 'revisa la captura');
      assert.deepEqual(h.state.chipsBy.s1, [h.chip]);
      assert.equal(h.pending.size, 0);
      await h.send();
      assert.equal(h.calls.length, 1);
    } finally { h.close(); }
  }
});

test('editar texto, fichas o modelo durante la consulta no envía ni borra contenido nuevo', async () => {
  for (const change of ['text', 'chips', 'model']) {
    let release!: (v: { ok: boolean }) => void;
    const h = sendHarness(() => new Promise(resolve => { release = resolve; }));
    try {
      const sending = h.send();
      if (change === 'text') h.state.drafts.s1 = 'texto nuevo';
      if (change === 'chips') h.state.chipsBy.s1 = [];
      if (change === 'model') h.state.sessions.s1.model = 'modelo-b';
      release({ ok: true });
      await sending;
      assert.equal(h.calls.length, 0);
      assert.equal(h.pending.size, 0);
      assert.equal(h.state.drafts.s1, change === 'text' ? 'texto nuevo' : 'revisa la captura');
      assert.equal(h.state.chipsBy.s1.length, change === 'chips' ? 0 : 1);
    } finally { h.close(); }
  }
});
