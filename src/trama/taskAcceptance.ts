import type { TaskEdit } from '../ipc';

/** Estados en los que una persona puede aceptar la tarea (D01). */
export const ACCEPTABLE = new Set(['verifying', 'review', 'ready_to_merge']);

/**
 * Aceptar es la acción humana que cierra la tarea como completada y libera sus
 * dependencias (F47, D01). Devuelve qué falta para que el núcleo la admita, con las
 * mismas guardas que `tasks::save`: pruebas correctas o no aplicables y evidencia.
 */
export function acceptanceGaps(edit: Pick<TaskEdit, 'id' | 'status' | 'tests' | 'verification'>): string[] | null {
  if (edit.id == null || !ACCEPTABLE.has(edit.status)) return null;
  const gaps: string[] = [];
  if (edit.tests !== 'passed' && edit.tests !== 'not_applicable') gaps.push('registra las pruebas como correctas o no aplicables');
  if (!edit.verification.trim()) gaps.push('describe la evidencia de pruebas, integración o aceptación');
  return gaps;
}

export function acceptedEdit<T extends TaskEdit>(edit: T): T {
  return { ...edit, status: 'done' };
}
