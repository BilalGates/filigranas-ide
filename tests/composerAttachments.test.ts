import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validarAdjuntos } from '../src/puente/adjuntos.ts';

const image = (size = 100) => ({ name: 'captura.png', size, type: 'image/png' });
test('adjuntos del compositor: admite una imagen sola y aplica los límites del backend', () => {
  assert.doesNotThrow(() => validarAdjuntos([], [image()]));
  assert.throws(() => validarAdjuntos([], [image(5_000_001)]), /5 MB/);
  assert.throws(() => validarAdjuntos([], [{ name: 'datos.bin', size: 10 * 1024 * 1024 + 1, type: '' }]), /10 MiB/);
  assert.throws(() => validarAdjuntos([], [{ name: 'foto.heic', size: 100, type: 'image/heic' }]), /PNG/);
  assert.throws(() => validarAdjuntos(Array.from({ length: 8 }, () => ({ attachment: {}, bytes: 100 })), [image()]), /8 adjuntos/);
  assert.throws(() => validarAdjuntos([{ attachment: {}, bytes: 20 * 1024 * 1024 }], [image()]), /20 MiB/);
  // Las referencias a archivos del proyecto no cuentan como archivos subidos.
  assert.doesNotThrow(() => validarAdjuntos(Array.from({ length: 12 }, () => ({})), [image()]));
});

import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { attachmentEcho, splitAttachments } from '../src/chatAttachments.ts';
import { composeOrderedOutgoing as composeOutgoing } from '../src/composerRefs.ts';

// Ejecuta el punto de entrada real del puente con transporte y estado aislados.
const workbench = readFileSync(new URL('../src/puente/workbench.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const sendSource = workbench.slice(workbench.indexOf('async function send()'), workbench.indexOf('\n\n  window.stopStream')).replace(/;\s*$/, '');
function composer(fail = false, sid = 's1') {
  const attachment = { kind: 'file', name: 'captura.png', data: 'aGVsbG8=' };
  const chip = { label: 'captura.png', bytes: 5, attachment };
  const state = { session: sid, sessions: { [sid]: { effort: 'Medio' } }, drafts: { [sid]: '' }, chipsBy: { [sid]: [chip] }, sugg: {}, improve: {}, sendErr: {}, scroll: {}, tail: {} };
  const calls: unknown[][] = [];
  const conversation = { e: { error: null as string | null }, enviar: async (...args: unknown[]) => { calls.push(args); if (fail) conversation.e.error = 'Sin conexión'; } };
  const factory = new Function('S', 'conReferencias', 'enviando', 'EGG', 'toast', 'render', 'crearReal', 'conv', 'asegurar', 'ESFUERZO', `return (${stripTypeScriptTypes(sendSource)});`);
  const send = factory(state, composeOutgoing, new Set<string>(), { sends: {} }, () => {}, () => {}, async () => { throw new Error('No se pudo crear'); }, () => conversation, async () => {}, { Medio: 'medium' });
  return { state, attachment, chip, calls, send };
}
test('una imagen sin texto viaja como bytes al proveedor y se retira del borrador', async () => {
  const c = composer(); await c.send();
  assert.deepEqual(c.calls, [['', 'medium', null, [c.attachment], [c.attachment]]]);
  assert.deepEqual(c.state.chipsBy.s1, []);
  assert.deepEqual(splitAttachments(attachmentEcho('', [c.attachment])).attachments, [{ kind: 'image', name: 'captura.png' }]);
});
test('un envío fallido conserva la imagen para reintentar', async () => {
  const c = composer(true); await c.send();
  assert.deepEqual(c.state.chipsBy.s1, [c.chip]);
  assert.equal(c.state.sendErr.s1, true);
});
test('un fallo al crear una sesión conserva el adjunto en su borrador original', async () => {
  const c = composer(false, 'n1'); await c.send();
  assert.deepEqual(c.state.chipsBy.n1, [c.chip]);
  assert.equal(c.calls.length, 0);
});

test('el texto con tokens viaja con las referencias en su sitio y no se envía vacío ni dos veces', async () => {
  const c = composer();
  const chip = { ...c.chip, kind: 'image', ref: 1 };
  c.state.chipsBy.s1 = [chip]; c.state.drafts.s1 = 'mira [Imagen 1] y corrige';
  let release!: () => void;
  const calls: unknown[][] = [];
  const conversation = { e: { error: null }, enviar: (...args: unknown[]) => { calls.push(args); return new Promise<void>((r) => { release = r; }); } };
  const factory = new Function('S', 'conReferencias', 'enviando', 'EGG', 'toast', 'render', 'crearReal', 'conv', 'asegurar', 'ESFUERZO', `return (${stripTypeScriptTypes(sendSource)});`);
  const send = factory(c.state, composeOutgoing, new Set<string>(), { sends: {} }, () => {}, () => {}, async () => null, () => conversation, async () => {}, { Medio: 'medium' });
  const first = send(); const second = send();
  await second; release(); await first;
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'mira [Imagen 1: captura.png] y corrige');
  assert.deepEqual(calls[0][3], [c.attachment]);
  // Un borrador vacío o de solo espacios no se envía.
  c.state.drafts.s1 = '   '; await send();
  assert.equal(calls.length, 1);
});

test('el envío real entrega bloques texto-imagen-texto y restaura el mismo documento tras fallo', async () => {
  for (const fail of [false, true]) {
    const c = composer(fail);
    c.state.chipsBy.s1 = [{ ...c.chip, kind: 'image', ref: 1 }];
    c.state.drafts.s1 = 'antes [Imagen 1]\n\ndespués';
    await c.send();
    assert.deepEqual(c.calls[0][4], [
      { kind: 'text', text: 'antes [Imagen 1: captura.png]' }, c.attachment,
      { kind: 'text', text: '\n\ndespués' },
    ]);
    assert.equal(c.state.drafts.s1, fail ? 'antes [Imagen 1]\n\ndespués' : '');
    assert.equal(c.state.chipsBy.s1.length, fail ? 1 : 0);
  }
});
