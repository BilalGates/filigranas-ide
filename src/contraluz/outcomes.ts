/** Resultado real de la última ejecución de cada sesión (de las ejecuciones registradas). */
export const outcomes = new Map<number, 'fail' | 'ok'>();
export function setOutcomes(next: Map<number, 'fail' | 'ok'>) { outcomes.clear(); next.forEach((v, k) => outcomes.set(k, v)); }
