import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CATALOG_BATCH, loadCatalogInBatches } from '../src/trama/workspaceContext.ts';

type S = { id: number; project: string };

// Simula el contrato de session_catalog: rechaza más de 128 proyectos por consulta.
const backend = (calls: string[][]) => async (paths: string[]) => {
  calls.push(paths);
  if (paths.length > 128) throw new Error('máximo de 128 proyectos por consulta');
  return {
    sessions: paths.map((p, i) => ({ id: i + 1, project: p })) as S[],
    pmClaude: Object.fromEntries(paths.slice(0, 1).map((p) => [p, { id: 0, project: p }])) as Record<string, S>,
    pmCodexProjects: paths.slice(-1),
  };
};

test('F28: más de 128 proyectos se consultan en lotes y se fusionan', async () => {
  const paths = Array.from({ length: 129 }, (_, i) => `/repos/p${i}`);
  const calls: string[][] = [];
  const cat = await loadCatalogInBatches(paths, backend(calls));
  assert.equal(CATALOG_BATCH, 128);
  assert.deepEqual(calls.map((c) => c.length), [128, 1]);
  assert.equal(cat.sessions.length, 129);
  assert.deepEqual(Object.keys(cat.pmClaude).sort(), ['/repos/p0', '/repos/p128']);
  assert.deepEqual(cat.pmCodexProjects, ['/repos/p127', '/repos/p128']);
});

test('F28: el fallo de un lote rechaza la carga completa (no hay catálogo parcial)', async () => {
  const paths = ['/a', '/b', '/c'];
  let n = 0;
  await assert.rejects(
    loadCatalogInBatches<S>(paths, async (chunk) => {
      n += 1;
      if (chunk.includes('/c')) throw new Error('catálogo no disponible');
      return { sessions: chunk.map((p) => ({ id: 1, project: p })), pmClaude: {}, pmCodexProjects: [] };
    }, 2),
    /catálogo no disponible/,
  );
  assert.equal(n, 2);
});

test('F28: sin proyectos no se llama al backend', async () => {
  const calls: string[][] = [];
  const cat = await loadCatalogInBatches([], backend(calls));
  assert.equal(calls.length, 0);
  assert.deepEqual(cat, { sessions: [], pmClaude: {}, pmCodexProjects: [] });
});
