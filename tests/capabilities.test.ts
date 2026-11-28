import test from 'node:test';
import assert from 'node:assert/strict';
import { canVerifyCapability, capabilityRowsForSelection, capabilityRunsKey } from '../src/trama/capabilitySelection.ts';
import type { CapabilityUsage } from '../src/ipc.ts';

const usage = (runId: number, name: string) => ({ runId, ext: 'cap', name }) as unknown as CapabilityUsage;

test('F07: una respuesta de la tarea anterior no se muestra bajo la selección vigente', () => {
  const loadedForA = { key: capabilityRunsKey([11]), items: [usage(11, 'A')] };
  assert.equal(capabilityRowsForSelection(loadedForA, [22]), null);
  assert.equal(capabilityRowsForSelection(null, [22]), null);
});

test('F07: solo se muestran filas que pertenecen a los runs visibles', () => {
  const loaded = { key: capabilityRunsKey([33]), items: [usage(11, 'ajena'), usage(33, 'C')] };
  assert.deepEqual(capabilityRowsForSelection(loaded, [33])?.map((u) => u.name), ['C']);
});

test('F07: el veredicto solo se dirige a un run de la selección visible', () => {
  assert.equal(canVerifyCapability({ runId: 11 }, [22]), false);
  // Control positivo: el run seleccionado sí puede verificarse.
  assert.equal(canVerifyCapability({ runId: 22 }, [22, 21]), true);
  const loaded = { key: capabilityRunsKey([22, 21]), items: [usage(22, 'B'), usage(21, 'B previa')] };
  assert.equal(capabilityRowsForSelection(loaded, [22, 21])?.length, 2);
});
