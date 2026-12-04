import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { stripTypeScriptTypes } from 'node:module';
import { composeOutgoing } from '../src/composerRefs.ts';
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
