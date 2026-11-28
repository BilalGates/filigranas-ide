import test from 'node:test';
import assert from 'node:assert/strict';
import { planTitle, planView } from '../src/trama/conversationPlanModel.ts';
import type { Task } from '../src/ipc.ts';

const task = (id: number, planId: number | null, createdAt = id): Task => ({ id, planId, createdAt, title: `T${id}` } as unknown as Task);

test('F17: la tarjeta del chat muestra solo el plan concreto más reciente', () => {
  const items = [task(1, 7), task(2, 7), task(3, null), task(4, 9), task(5, 9)];
  const view = planView(items);
  assert.equal(view.scope, 'plan');
  assert.equal(view.planId, 9);
  assert.deepEqual(view.tasks.map((t) => t.id), [4, 5]);
  assert.equal(planTitle(view), 'Plan · 2 tareas');
});

test('F17: sin plan identificable se declara como tareas del proyecto', () => {
  const view = planView([task(1, null), task(2, null)]);
  assert.equal(view.scope, 'project');
  assert.equal(planTitle(view), 'Tareas del proyecto · 2 tareas');
});

test('F17: el recorte del grafo se cuenta en vez de ocultarse', () => {
  const view = planView(Array.from({ length: 9 }, (_, i) => task(i + 1, 3)));
  assert.equal(view.tasks.length, 9);
  assert.equal(view.shown.length, 8);
  assert.equal(view.hidden, 1);
  assert.equal(planTitle(view), 'Plan · 9 tareas');
});
