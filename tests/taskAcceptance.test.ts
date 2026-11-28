import test from 'node:test';
import assert from 'node:assert/strict';
import { acceptanceGaps, acceptedEdit } from '../src/trama/taskAcceptance.ts';

const base = { id: 1, status: 'verifying', tests: 'passed', verification: 'Pruebas en CI' } as const;

test('F47: una tarea en revisión con pruebas y evidencia se puede aceptar como done', () => {
  assert.deepEqual(acceptanceGaps(base), []);
  assert.equal(acceptedEdit({ ...base, title: 'A' } as never as Parameters<typeof acceptedEdit>[0]).status, 'done');
  assert.deepEqual(acceptanceGaps({ ...base, status: 'review', tests: 'not_applicable' }), []);
});

test('F47: lo que falta para aceptar se nombra, con las mismas guardas que el núcleo', () => {
  assert.equal(acceptanceGaps({ ...base, tests: null, verification: ' ' })?.length, 2);
  assert.equal(acceptanceGaps({ ...base, tests: 'failed' })?.length, 1);
  // No se ofrece en tareas nuevas, en curso o ya cerradas.
  assert.equal(acceptanceGaps({ ...base, id: null }), null);
  assert.equal(acceptanceGaps({ ...base, status: 'running' }), null);
  assert.equal(acceptanceGaps({ ...base, status: 'done' }), null);
});
