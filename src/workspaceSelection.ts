// Persist only backend identities. Artifact IDs and provider thread IDs are view state.
export type SelectionSession = 'pm' | number;
export type SelectionScope = { hostId: string; root: string };
export type SelectionContext = SelectionScope & { projects: string[]; sessions: { id: number; project: string; closed?: boolean }[]; archived?: ReadonlySet<number> };
export type WorkspaceSelection = { version: 1; scopes: (SelectionScope & { active: string; projects: { path: string; session: SelectionSession }[] })[] };
export const emptySelection = (): WorkspaceSelection => ({ version: 1, scopes: [] });
const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const session = (v: unknown): v is SelectionSession => v === 'pm' || (typeof v === 'number' && Number.isSafeInteger(v) && v > 0);
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
export function decodeSelection(raw: string | null): WorkspaceSelection {
  if (raw === null) return emptySelection();
  const value: unknown = JSON.parse(raw);
  if (!object(value) || value.version !== 1 || !Array.isArray(value.scopes)) throw new Error('Selección guardada: esquema no válido');
  const keys = new Set<string>();
  for (const s of value.scopes) {
    if (!object(s) || !text(s.hostId) || !text(s.root) || !text(s.active) || !Array.isArray(s.projects)) throw new Error('Selección guardada: ámbito no válido');
    const key = JSON.stringify([s.hostId, s.root]);
    if (keys.has(key)) throw new Error('Selección guardada: ámbito duplicado');
    keys.add(key);
    const paths = new Set<string>();
    for (const p of s.projects) {
      if (!object(p) || !text(p.path) || !session(p.session) || paths.has(p.path)) throw new Error('Selección guardada: proyecto no válido');
      paths.add(p.path);
    }
    if (!paths.has(s.active)) throw new Error('Selección guardada: proyecto activo ausente');
  }
  return value as WorkspaceSelection;
}
export function validSelection(c: SelectionContext, project: string, id: unknown): id is SelectionSession {
  return text(c.hostId) && text(c.root) && c.projects.includes(project) && session(id)
    && (id === 'pm' || (!c.archived?.has(id) && c.sessions.some((s) => s.id === id && s.project === project && !s.closed)));
}
export function rememberSelection(saved: WorkspaceSelection, c: SelectionContext, project: string, id: SelectionSession): WorkspaceSelection {
  if (!validSelection(c, project, id)) return saved;
  const previous = saved.scopes.find((s) => s.hostId === c.hostId && s.root === c.root);
  const next = { hostId: c.hostId, root: c.root, active: project, projects: [...(previous?.projects.filter((p) => p.path !== project) ?? []), { path: project, session: id }] };
  return { version: 1, scopes: [...saved.scopes.filter((s) => s !== previous), next] };
}
export function restoreSelection(saved: WorkspaceSelection, c: SelectionContext): { project: string | null; session: SelectionSession | null; last: [string, SelectionSession][] } {
  const scope = saved.scopes.find((s) => s.hostId === c.hostId && s.root === c.root);
  const last: [string, SelectionSession][] = c.projects.map((path) => {
    const id = scope?.projects.find((p) => p.path === path)?.session;
    return [path, validSelection(c, path, id) ? id : 'pm'];
  });
  const project = c.projects.includes(scope?.active ?? '') ? scope!.active : c.projects[0] ?? null;
  return { project, session: last.find(([path]) => path === project)?.[1] ?? null, last };
}
