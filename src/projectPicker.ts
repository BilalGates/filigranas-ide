export interface PickerProject {
  id: string;
  name: string;
  path: string;
  group?: string;
}

const normalizar = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase().replace(/\\/g, '/');

/** Conserva el orden del catálogo y reúne cada grupo una sola vez. */
export function proyectosDePaleta(projects: readonly PickerProject[], query: string): Map<string, PickerProject[]> {
  const words = normalizar(query).trim().split(/\s+/).filter(Boolean);
  const groups = new Map<string, PickerProject[]>();
  const seen = new Set<string>();
  for (const project of projects) {
    if (seen.has(project.id)) continue;
    seen.add(project.id);
    const group = project.group?.trim() || 'Sin grupo';
    const text = normalizar(`${project.name} ${group} ${project.path}`);
    if (!words.every(word => text.includes(word))) continue;
    const list = groups.get(group) ?? [];
    list.push(project);
    groups.set(group, list);
  }
  return groups;
}
