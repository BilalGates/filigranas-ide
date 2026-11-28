import type { HealthFinding, HealthRun } from '../ipc';

/** Hallazgo con los revisores que lo señalan en la misma importación. */
export type ReviewNote = HealthFinding & { who?: string[] };

const SEVERITY: Record<string, number> = { error: 0, warning: 1 };

/** Hallazgos abiertos de la última importación. Un mismo informe SARIF puede
 * traer una ejecución por revisor: se agrupan por archivo, línea y regla y se
 * conserva quién los señala. */
/** Última ejecución de cada comprobación (por herramienta): una comprobación distinta
 * no sustituye ni oculta el resultado de otra que no ha vuelto a evaluarse (F11). */
export function latestPerTool(runs: HealthRun[] | null): HealthRun[] {
  const seen = new Set<string>();
  return (runs ?? []).filter((run) => !seen.has(run.tool) && (seen.add(run.tool), true));
}

/** Texto del resultado de una ejecución, sin depender del color (F11). */
export function outcomeLabel(outcome: string): string {
  if (outcome === 'ok' || outcome === 'passed') return 'Correcta';
  if (outcome === 'failed') return 'Falló';
  if (outcome === 'incomplete') return 'Incompleta';
  return 'Resultado desconocido';
}

export function openFindings(runs: HealthRun[] | null): ReviewNote[] {
  const latest = latestPerTool(runs);
  if (!latest.length) return [];
  const merged = new Map<string, ReviewNote>();
  for (const run of [...latest].reverse()) for (const item of run.findings) {
    if (item.status !== 'open') continue;
    const key = JSON.stringify([item.path, item.line, item.rule]);
    const seen = merged.get(key);
    if (!seen) merged.set(key, { ...item, who: [run.tool] });
    else {
      if (!seen.who!.includes(run.tool)) seen.who!.push(run.tool);
      if ((SEVERITY[item.severity] ?? 2) < (SEVERITY[seen.severity] ?? 2)) seen.severity = item.severity;
      seen.title ??= item.title;
    }
  }
  return [...merged.values()].sort((a, b) => (SEVERITY[a.severity] ?? 2) - (SEVERITY[b.severity] ?? 2)
    || ((a.path ?? '') < (b.path ?? '') ? -1 : (a.path ?? '') > (b.path ?? '') ? 1 : 0) || (a.line ?? 0) - (b.line ?? 0));
}
