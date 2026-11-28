import type { PullDetail, PullSummary } from '../../ipc';

/**
 * Devuelve el detalle cargado solo si pertenece a la PR seleccionada (F36).
 *
 * El detalle se pide por número y puede llegar después de que el usuario haya
 * inspeccionado otra rama. Cabecera, cuerpo y acciones deben consumir la misma
 * identidad: si el detalle disponible es de otra PR, se trata como pendiente.
 */
export function prDetailForSelection(
  detail: PullDetail | null,
  selected: Pick<PullSummary, 'number' | 'branch'> | null,
): PullDetail | null {
  if (!detail || !selected) return null;
  if (detail.number !== selected.number) return null;
  if (detail.branch !== selected.branch) return null;
  return detail;
}

/**
 * Secuenciador de solicitudes: solo la última solicitud emitida puede aplicar
 * su respuesta. Invalidar (cambio de proyecto o de selección) descarta las
 * respuestas en vuelo.
 */
export function createLatestRequestGate() {
  let current = 0;
  return {
    begin(): number {
      current += 1;
      return current;
    },
    invalidate(): void {
      current += 1;
    },
    isCurrent(token: number): boolean {
      return token === current;
    },
  };
}
