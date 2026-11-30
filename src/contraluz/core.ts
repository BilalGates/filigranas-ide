import { useCallback, useEffect, useMemo, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { api, git, sessions as sessionsApi, tasks as tasksApi, type Session, type Workspace } from '../ipc';
import { setOutcomes } from './outcomes';
import { loadPersistedContext, savePersistedContext, type ActiveSelection } from '../trama/workspaceContext';

export type Selection = Exclude<ActiveSelection, null>;

/**
 * Núcleo de datos de Contraluz: espacio de trabajo, catálogo de sesiones y
 * selección. Usa las mismas órdenes que Trama y comparte con ella el contexto
 * persistido (`filigranas.context.v1`), así que al cambiar de interfaz se sigue
 * en el mismo proyecto y la misma conversación.
 */
export function useCore() {
  const [ws, setWs] = useState<Workspace | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<Session[]>([]);
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [pmClaude, setPmClaude] = useState<Record<string, Session>>({});
  const [pmCodex, setPmCodex] = useState<ReadonlySet<string>>(new Set());
  const [selection, setSelection] = useState<Selection | null>(null);
  const [lastByProject, setLast] = useState<Record<string, Selection>>({});

  const projects = useMemo(() => (ws?.projects ?? []).filter((p) => !p.archived), [ws]);
  const paths = useMemo(() => projects.map((p) => p.path), [projects]);
  const pathsKey = paths.join('\n');

  const refreshWorkspace = useCallback(() => api.workspace().then(setWs, (e) => setError(String(e))), []);
  useEffect(() => { void refreshWorkspace(); }, [refreshWorkspace]);
  useEffect(() => {
    const off = listen('workspace-changed', () => void refreshWorkspace());
    return () => { void off.then((f) => f()); };
  }, [refreshWorkspace]);

  const refreshCatalog = useCallback(() => {
    if (!paths.length) return;
    sessionsApi.catalog(paths).then((c) => { setCatalog(c.sessions); setPmClaude(c.pmClaude); setPmCodex(new Set(c.pmCodexProjects)); setCatalogLoaded(true); }, (e) => setError(String(e)));
  }, [pathsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(refreshCatalog, [refreshCatalog]);
  useEffect(() => {
    const off = listen('sessions-changed', refreshCatalog);
    return () => { void off.then((f) => f()); };
  }, [refreshCatalog]);

  // Resultado de la última ejecución de cada sesión, para distinguir fallo de terminada.
  const [outcomeTick, setOutcomeTick] = useState(0);
  const [links, setLinks] = useState<ReadonlyMap<number, { task: number; title: string; pulls: { number: number; url: string; state: string }[] }[]>>(new Map());
  useEffect(() => {
    if (!paths.length) return;
    let alive = true;
    const load = () => Promise.all(paths.map((p) => tasksApi.flow(p).catch(() => null))).then((flows) => {
      if (!alive) return;
      const m = new Map<number, 'fail' | 'ok'>(); const latest = new Map<number, number>();
      flows.forEach((f) => f && Object.values(f.runs).flat().forEach((r) => {
        if (r.sessionId == null || (latest.get(r.sessionId) ?? -1) > r.startedMs) return;
        latest.set(r.sessionId, r.startedMs);
        m.set(r.sessionId, r.error || ['failed', 'error', 'fail'].includes(r.outcome) ? 'fail' : r.outcome === 'ok' || r.outcome === 'done' ? 'ok' : 'ok');
      }));
      const lk = new Map<number, { task: number; title: string; pulls: { number: number; url: string; state: string }[] }[]>();
      flows.forEach((f) => f && f.tasks.forEach((t) => t.sessions.forEach((s) => {
        const list = lk.get(s.id) ?? []; list.push({ task: t.id, title: t.title, pulls: (s.github?.pulls ?? []).map((p) => ({ number: p.number, url: p.url, state: p.state })) }); lk.set(s.id, list);
      })));
      setLinks(lk);
      setOutcomes(m); setOutcomeTick((n) => n + 1);
    });
    void load();
    const off = listen('tasks-changed', () => void load());
    return () => { alive = false; void off.then((f) => f()); };
  }, [pathsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Selección compartida con Trama.
  useEffect(() => {
    if (!paths.length || selection) return;
    const persisted = loadPersistedContext(paths);
    setLast(persisted.lastByProject as Record<string, Selection>);
    setSelection((persisted.active as Selection | null) ?? { kind: 'pm', project: paths[0] });
  }, [pathsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!selection || !paths.length) return;
    savePersistedContext(selection, lastByProject, paths);
  }, [selection, lastByProject, pathsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Una sesión guardada que ya no existe (cerrada o limpiada) vuelve al Project Manager de su proyecto.
  useEffect(() => {
    if (!catalogLoaded || selection?.kind !== 'session') return;
    if (!catalog.some((s) => s.id === selection.sessionId)) setSelection({ kind: 'pm', project: selection.project });
  }, [catalogLoaded, catalog, selection]);

  // Un proyecto archivado o retirado no puede seguir seleccionado.
  useEffect(() => {
    if (!selection || !paths.length || paths.includes(selection.project)) return;
    setSelection({ kind: 'pm', project: paths[0] });
  }, [selection, pathsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const select = useCallback((next: Selection) => {
    setSelection(next);
    setLast((cur) => ({ ...cur, [next.project]: next }));
  }, []);
  const selectProject = useCallback((project: string) => {
    setSelection(lastByProject[project] ?? { kind: 'pm', project });
  }, [lastByProject]);

  const project = selection?.project ?? paths[0] ?? null;
  // Watcher del proyecto (o del worktree de la sesión visible) y avance de revisiones al cambiar el árbol.
  const [changeTick, setChangeTick] = useState(0);
  const watchedSession = selection?.kind === 'session' ? catalog.find((s) => s.id === selection.sessionId && s.worktree)?.id ?? null : null;
  useEffect(() => {
    if (!project) return;
    git.watch(project, watchedSession).catch(() => {});
    return () => { git.watch(null, null).catch(() => {}); };
  }, [project, watchedSession]);
  useEffect(() => {
    let t = 0;
    const off = listen('project-changed', () => { window.clearTimeout(t); t = window.setTimeout(() => setChangeTick((n) => n + 1), 200); });
    return () => { window.clearTimeout(t); void off.then((f) => f()); };
  }, []);
  const projectInfo = projects.find((p) => p.path === project) ?? null;
  const projectSessions = useMemo(() => catalog.filter((s) => s.project === project), [catalog, project]);
  const session = selection?.kind === 'session' ? catalog.find((s) => s.id === selection.sessionId) ?? null : null;

  void outcomeTick;
  return { links, pmCodex, changeTick, ws, error, projects, paths, catalog, pmClaude, selection, select, selectProject, project, projectInfo, projectSessions, session, refreshCatalog, refreshWorkspace, setWs };
}
export type Core = ReturnType<typeof useCore>;

export const projectName = (path: string | null, ws: Workspace | null) =>
  ws?.projects.find((p) => p.path === path)?.name ?? path?.split(/[\\/]/).filter(Boolean).pop() ?? '—';
