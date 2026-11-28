import type { Task } from '../ipc';

export const PLAN_PREVIEW_LIMIT = 8;

export type PlanView = {
  /** `plan`: tareas de un plan concreto; `project`: no hay plan identificable. */
  scope: 'plan' | 'project';
  planId: number | null;
  tasks: Task[];
  shown: Task[];
  hidden: number;
};

/**
 * Qué muestra la tarjeta de plan de la conversación (F17, D05): el plan concreto más
 * reciente del proyecto, identificado por su `planId`, y no la mezcla de todas las
 * tareas. Si ninguna tarea tiene plan, la tarjeta se declara como tareas del proyecto.
 * El recorte del grafo se cuenta para poder anunciarlo.
 */
export function planView(items: Task[], limit = PLAN_PREVIEW_LIMIT): PlanView {
  let latest: Task | null = null;
  for (const task of items) {
    if (task.planId == null) continue;
    if (!latest || task.createdAt > latest.createdAt || (task.createdAt === latest.createdAt && task.id > latest.id)) latest = task;
  }
  const planId = latest?.planId ?? null;
  const tasks = planId == null ? items : items.filter((task) => task.planId === planId);
  const shown = tasks.slice(0, limit);
  return { scope: planId == null ? 'project' : 'plan', planId, tasks, shown, hidden: tasks.length - shown.length };
}

export function planTitle(view: PlanView): string {
  const n = view.tasks.length;
  const count = `${n} ${n === 1 ? 'tarea' : 'tareas'}`;
  return view.scope === 'plan' ? `Plan · ${count}` : `Tareas del proyecto · ${count}`;
}
