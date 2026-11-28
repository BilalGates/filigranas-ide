import type { CapabilityUsage } from '../ipc';

/** `error`: la lectura falló; no equivale a «sin capacidades» (F30). */
export type LoadedCapabilities = { key: string; items: CapabilityUsage[]; error?: string };

export const capabilityRunsKey = (runs: number[]) => runs.join(',');

/**
 * Filas de capacidades que pueden mostrarse y accionarse para la selección
 * vigente (F07): solo las cargadas para esos mismos runs y que pertenecen a
 * ellos. `null` significa que la carga de la selección vigente está pendiente.
 */
export function capabilityRowsForSelection(loaded: LoadedCapabilities | null, runs: number[]): CapabilityUsage[] | null {
  if (!loaded || loaded.key !== capabilityRunsKey(runs)) return null;
  const visible = new Set(runs);
  return loaded.items.filter((u) => visible.has(u.runId));
}

/** El veredicto solo puede dirigirse a un run de la selección visible. */
export const canVerifyCapability = (u: Pick<CapabilityUsage, 'runId'>, runs: number[]) => runs.includes(u.runId);
