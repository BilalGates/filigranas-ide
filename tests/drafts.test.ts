import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DRAFTS_KEY, dropDrafts, keepDrafts, markClean, markDirty, onPendingChange, pendingFiles,
  recovery, resetPending, saveAll, storedDraft, type DraftStore,
} from '../src/drafts.ts';

function memory(): DraftStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

const file = (path: string, content: string, disk: string) => ({ path, session: null, content: () => content, disk: () => disk });

test('F09: el cierre conoce los archivos sin guardar y recibe avisos al cambiar', () => {
  resetPending();
  const counts: number[] = [];
  const off = onPendingChange((n) => counts.push(n));
  markDirty(file('/p/a.ts', 'nuevo', 'viejo'));
  markDirty(file('/p/a.ts', 'más nuevo', 'viejo'));
  markDirty(file('/p/b.ts', 'b2', 'b1'));
  assert.deepEqual(pendingFiles().map((f) => f.path), ['/p/a.ts', '/p/b.ts']);
  assert.equal(pendingFiles()[0].content(), 'más nuevo', 'se toma el contenido vigente');
  markClean('/p/a.ts');
  off();
  assert.deepEqual(counts, [1, 2, 1]);
  resetPending();
});

test('F09: conservar borrador no toca el disco y se recupera al reabrir', () => {
  const store = memory();
  keepDrafts(store, [file('/p/a.ts', 'editado', 'original')], 10);
  assert.deepEqual(storedDraft(store, '/p/a.ts'), { content: 'editado', disk: 'original', at: 10 });
  assert.deepEqual(recovery(storedDraft(store, '/p/a.ts'), 'original'), { content: 'editado', base: 'original', conflict: false });
  // Si el archivo cambió fuera mientras estaba cerrado, se recupera como conflicto.
  assert.deepEqual(recovery(storedDraft(store, '/p/a.ts'), 'otro'), { content: 'editado', base: 'original', conflict: true });
  // Si el disco ya tiene ese contenido no hay nada que recuperar.
  assert.equal(recovery(storedDraft(store, '/p/a.ts'), 'editado'), null);
  assert.equal(recovery(null, 'x'), null);
});

test('F09: descartar o guardar limpia el borrador; los datos dañados no rompen el editor', () => {
  const store = memory();
  keepDrafts(store, [file('/p/a.ts', 'a', 'a0'), file('/p/b.ts', 'b', 'b0')]);
  dropDrafts(store, ['/p/a.ts']);
  assert.equal(storedDraft(store, '/p/a.ts'), null);
  assert.ok(storedDraft(store, '/p/b.ts'));
  dropDrafts(store, ['/p/b.ts']);
  assert.equal(store.data.has(DRAFTS_KEY), false, 'sin borradores no queda la clave');
  store.setItem(DRAFTS_KEY, '{roto');
  assert.equal(storedDraft(store, '/p/a.ts'), null);
});

test('F09: guardar al cerrar escribe cada archivo con su base y conserva los que fallan', async () => {
  resetPending();
  const bases: string[] = [];
  markDirty({ ...file('/p/a.ts', 'a1', 'a0'), saved: (c) => bases.push(c) });
  markDirty({ ...file('/p/b.ts', 'b1', 'b0'), saved: (c) => bases.push(c) });
  const writes: unknown[][] = [];
  const failed = await saveAll(pendingFiles(), async (...args) => {
    writes.push(args);
    if (args[0] === '/p/b.ts') throw new Error('cambiado en disco');
  });
  assert.deepEqual(writes, [['/p/a.ts', 'a1', null, 'a0'], ['/p/b.ts', 'b1', null, 'b0']]);
  assert.deepEqual(failed.map((f) => f.path), ['/p/b.ts']);
  assert.deepEqual(pendingFiles().map((f) => f.path), ['/p/b.ts'], 'lo no guardado sigue pendiente');
  assert.deepEqual(bases, ['a1'], 'el editor toma como base lo que se escribió, no la versión antigua');
  resetPending();
});
