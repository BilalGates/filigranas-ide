import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ITheme } from '@xterm/xterm';
import Terminal from '../Terminal';
import FileTree from '../FileTree';
import Editor from '../Editor';
import Diff from '../Diff';
import Browser from '../Browser';
import Containers from '../Containers';
import Studio from '../trama/Studio';
import DesignCanvas from '../DesignCanvas';
import { sidebarReference } from '../designCanvasModel';
import { git, sessions as sessionsApi, type Change } from '../ipc';
import { continuity, type TerminalTab } from '../continuity';
import { pushOperationalError } from '../trama/notifications';
import { Icon, StateShape } from './kit';
import { projectName, type Core } from './core';

/* ——— Terminales: la misma lista de pestañas y los mismos PTY que Trama ——— */
const listeners = new Set<() => void>();
let snapshot = { tabs: continuity.terminals, selected: continuity.selectedTerminal, open: continuity.terminalOpen };
function commit(tabs: readonly TerminalTab[], selected: Readonly<Record<string, number>>, open: boolean) {
  continuity.setTerminals([...tabs], { ...selected }, open);
  snapshot = { tabs: continuity.terminals, selected: continuity.selectedTerminal, open: continuity.terminalOpen };
  listeners.forEach((l) => l());
}
const useTerms = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => snapshot);
/** Al montar Contraluz, toma lo que dejó Trama. */
export function resyncTerminals() { snapshot = { tabs: continuity.terminals, selected: continuity.selectedTerminal, open: continuity.terminalOpen }; }

export function openTerminal(project: string, initial?: string) {
  const { tabs, selected } = snapshot;
  const id = continuity.nextTerminalId();
  const number = Math.max(0, ...tabs.filter((t) => t.project === project && t.session == null).map((t) => t.number)) + 1;
  commit([...tabs, { id, project, number, initial, label: initial?.split(' ')[0] }], { ...selected, [project]: id }, true);
}
export function toggleTray(project: string) {
  const { tabs, selected, open } = snapshot;
  if (!open && !tabs.some((t) => t.project === project)) return openTerminal(project);
  commit(tabs, selected, !open);
}
export const useTrayOpen = () => useTerms().open;

/** Paleta del terminal con la tinta de Contraluz. */
function palette(): ITheme {
  const root = document.querySelector('.cl-root');
  const css = root ? getComputedStyle(root) : null;
  const v = (n: string, d: string) => css?.getPropertyValue(n).trim() || d;
  return {
    background: '#00000000', foreground: v('--t1', '#F1EFEB'), cursor: v('--t1', '#F1EFEB'), selectionBackground: '#ffffff26',
    red: v('--danger', '#F4ACAB'), brightRed: v('--danger', '#F4ACAB'), green: v('--ok', '#B3DBBC'), brightGreen: v('--ok', '#B3DBBC'),
    yellow: v('--warn', '#F0CB87'), brightYellow: v('--warn', '#F0CB87'), blue: v('--t2', '#C4C1BD'), brightBlue: v('--t1', '#F1EFEB'),
  };
}

const label = (t: TerminalTab) => t.label ?? (t.session != null ? `sesión ${t.session}` : `zsh ${t.number}`);

/** Bandeja de terminales del proyecto: pestañas reales con su PTY. */
export function Tray({ core }: { core: Core }) {
  const { tabs, selected, open } = useTerms();
  const project = core.project;
  const mine = tabs.filter((t) => t.project === project);
  const active = mine.find((t) => t.id === selected[project ?? '']) ?? mine[0];
  const [confirm, setConfirm] = useState<number | null>(null);
  // Panel dividido: la pestaña activa y la siguiente (o anterior) a la vez, lado a lado.
  const [split, setSplit] = useState(false);
  if (!project) return null;
  const activeIdx = active ? mine.indexOf(active) : -1;
  const partner = split && mine.length > 1 ? mine[activeIdx + 1] ?? mine[activeIdx - 1] : undefined;
  const visible = new Set([active?.id, partner?.id]);
  const close = (id: number) => {
    const rest = tabs.filter((t) => t.id !== id);
    const left = rest.filter((t) => t.project === project);
    commit(rest, { ...selected, [project]: left[left.length - 1]?.id ?? 0 }, open && left.length > 0);
    setConfirm(null);
  };
  if (!open) {
    return (
      <div className="tray-strip"><button className="ts-open" aria-label="Mostrar terminales" onClick={() => toggleTray(project)}>
        <Icon n="termtray" /><span>Terminales</span>{mine.map((t) => <span key={t.id} className="ts-tab"><StateShape st="idle" />{label(t)}</span>)}<span className="cl-grow" /><Icon n="chevu" />
      </button></div>
    );
  }
  return (
    <section className="tray" style={{ height: Math.max(128, Math.round(innerHeight * 0.3)) }} aria-label={`Terminales de ${projectName(project, core.ws)}`}>
      <div className="tray-bar">
        <div className="ttabs" role="tablist" aria-label="Terminales">
          {mine.map((t) => (
            <div key={t.id} className={`ttab ${active?.id === t.id ? 'cl-on' : ''}`} role="tab" aria-selected={active?.id === t.id} tabIndex={0}
              onClick={() => commit(tabs, { ...selected, [project]: t.id }, true)}>
              <StateShape st="idle" /><span className="tt-n">{label(t)}</span>
              <button className="cl-x" aria-label="Cerrar pestaña" onClick={(e) => { e.stopPropagation(); setConfirm(t.id); }}><Icon n="x" /></button>
            </div>
          ))}
        </div>
        <button className="ib" aria-label="Nueva terminal" title="Nueva terminal" onClick={() => openTerminal(project)}><Icon n="plus" /></button>
        <span className="cl-grow" />
        <button className={`ib ${split ? 'cl-on' : ''}`} aria-pressed={split} aria-label="Dividir panel" title="Dividir panel: dos terminales a la vez" disabled={mine.length < 2} onClick={() => setSplit(!split)}><Icon n="splitv" /></button>
        <button className="ib" aria-label="Ocultar terminales" title="Ocultar · ⌃`" onClick={() => toggleTray(project)}><Icon n="hide" /></button>
      </div>
      {confirm != null && (
        <div className="tray-confirm" role="alertdialog" aria-label="Confirmar cierre"><StateShape st="perm" /><span>Cerrar la terminal termina su proceso.</span><span className="cl-grow" />
          <button className="cl-btn cl-sm cl-ghost" onClick={() => setConfirm(null)}>Cancelar</button><button className="cl-btn cl-sm cl-primary" onClick={() => close(confirm)}>Cerrar terminal</button></div>
      )}
      <div className={`tray-body dir-row ${partner ? 'cl-split' : ''}`}>
        {/* Todas las pestañas del proceso siguen montadas: ocultas no se cierran. */}
        {tabs.map((t) => (
          <Terminal key={t.id} keepKey={`t${t.id}`} project={t.project} agentSession={t.session ?? null} initial={t.initial}
            hidden={t.project !== project || !visible.has(t.id)} palette={palette} className={`cl-term ${partner && visible.has(t.id) ? (t.id === active?.id ? 'cl-pane-a' : 'cl-pane-b') : ''}`} />
        ))}
        {!mine.length && <div className="tray-empty"><p>No hay terminales en {projectName(project, core.ws)}.</p><button className="cl-btn cl-sm" onClick={() => openTerminal(project)}><Icon n="plus" /> Nueva terminal</button></div>}
      </div>
    </section>
  );
}

/* ——— Herramientas contextuales del Workbench ——— */
export type Tool = 'archivos' | 'revision' | 'studio' | 'navegador' | 'entorno' | 'observar';
const TOOLS: Record<Tool, { n: string; i: string; d: string }> = {
  archivos: { n: 'Archivos', i: 'file', d: 'Árbol del proyecto y editor' },
  revision: { n: 'Revisión', i: 'review', d: 'Cambios del proyecto o del worktree de la sesión' },
  studio: { n: 'Studio', i: 'studio', d: 'Capturas, comparación y anotaciones' },
  navegador: { n: 'Navegador', i: 'globe', d: 'Inspección de la compilación local' },
  entorno: { n: 'Entorno', i: 'box', d: 'Servicios y contenedores del proyecto' },
  observar: { n: 'Observar', i: 'eye', d: 'Archivos que toca la sesión seleccionada' },
};

export function Lens({ core, tool, setTool, close }: { core: Core; tool: Tool; setTool: (t: Tool) => void; close: () => void }) {
  const [menu, setMenu] = useState(false);
  // URL que Entorno pide abrir en el Navegador (solo http/https, como siempre).
  const [target, setTarget] = useState<{ url: string } | null>(null);
  const T = TOOLS[tool];
  return (
    <>
      <div className="lens-bar">
        <div style={{ position: 'relative' }}>
          <button className="tool-switch" aria-haspopup="menu" aria-expanded={menu} title={T.d} onClick={() => setMenu(!menu)}><Icon n={T.i} /> {T.n} <Icon n="chevd" /></button>
          {menu && <div className="cl-menu" role="menu" style={{ position: 'absolute', top: 32, left: 0, zIndex: 30, minWidth: 240 }} onMouseLeave={() => setMenu(false)}>
            {(Object.keys(TOOLS) as Tool[]).map((k) => <button key={k} role="menuitem" className={`mi two ${k === tool ? 'cl-act' : ''}`} onClick={() => { setTool(k); setMenu(false); }}><Icon n={TOOLS[k].i} /><span style={{ flex: 1, minWidth: 0 }}>{TOOLS[k].n}<span className="cl-d">{TOOLS[k].d}</span></span></button>)}
          </div>}
        </div>
        <span style={{ flex: 1 }} />
        <button className="ib" aria-label="Cerrar herramienta · ⌘J" title="Cerrar · ⌘J" onClick={close}><Icon n="x" /></button>
      </div>
      <div className="lens-body" id="lensbody">
        {tool === 'archivos' && <Files core={core} />}
        {tool === 'revision' && <Review core={core} />}
        {tool === 'studio' && <StudioTool core={core} openBrowser={() => setTool('navegador')} />}
        {tool === 'entorno' && core.project && <Containers project={core.project} projectName={projectName(core.project, core.ws)} onOpen={(url) => { setTarget({ url }); setTool('navegador'); }} />}
        {tool === 'observar' && <ChangeList core={core} observe />}
        {tool === 'navegador' && <Browser visible covered={false} target={target} project={core.project} projectName={projectName(core.project, core.ws)} />}
      </div>
    </>
  );
}

function Files({ core }: { core: Core }) {
  const s = core.session;
  const root = s?.worktree ?? core.project ?? '';
  // Pestañas de archivos abiertos, con retorno exacto al árbol.
  const [tabs, setTabs] = useState<string[]>([]);
  const [file, setFile] = useState<string | null>(null);
  useEffect(() => { setTabs([]); setFile(null); }, [root]);
  const open = (path: string) => { setTabs((t) => t.includes(path) ? t : [...t, path]); setFile(path); };
  const close = (path: string) => {
    setTabs((t) => { const next = t.filter((x) => x !== path); if (file === path) setFile(next[next.length - 1] ?? null); return next; });
  };
  if (!root) return null;
  const name = (p: string) => p.split('/').pop() ?? p;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="cl-tabs" role="tablist" aria-label="Archivos abiertos" style={{ display: 'flex', gap: 2, padding: '4px 8px', overflow: 'auto' }}>
        <button className={`cl-tab ${file == null ? 'cl-on' : ''}`} role="tab" aria-selected={file == null} onClick={() => setFile(null)}><Icon n="folder" /><span className="cl-n">Proyecto</span></button>
        {tabs.map((t) => (
          <div key={t} className={`cl-tab ${file === t ? 'cl-on' : ''}`} role="tab" aria-selected={file === t} tabIndex={0} title={t} onClick={() => setFile(t)}>
            <span className="cl-n">{name(t)}</span>
            <button className="cl-x" aria-label={`Cerrar ${name(t)}`} onClick={(e) => { e.stopPropagation(); close(t); }}><Icon n="x" /></button>
          </div>
        ))}
      </div>
      <div className="cl-files">
        <div className="cl-files-tree"><FileTree root={root} selected={file} onOpen={open} /></div>
        <div className="cl-files-ed">{file ? <Editor key={file} path={file} root={root} session={s?.worktree ? s.id : null} onError={(m) => pushOperationalError(m)} />
          : <div className="cl-empty cl-center"><p>Elige un archivo del árbol.</p></div>}</div>
      </div>
    </div>
  );
}

/** Ámbito de revisión: el checkout de la sesión (su worktree) o el del proyecto, nunca otro. */
function useScope(core: Core) {
  const s = core.session;
  return { project: core.project, session: s?.worktree ? s : null };
}

function ChangeList({ core, observe }: { core: Core; observe?: boolean }) {
  const { project, session } = useScope(core);
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [branch, setBranch] = useState<string | null>(null);
  const [sel, setSel] = useState<Change | null>(null);
  const sid = session?.id ?? null;
  useEffect(() => {
    if (!project) return;
    let alive = true; setChanges(null); setSel(null);
    const read = sid != null ? sessionsApi.changes(sid) : git.status(project);
    read.then((st) => { if (alive) { setChanges(st.changes); setBranch(st.branch); setSel(st.changes[0] ?? null); } }, (e) => pushOperationalError(String(e)));
    return () => { alive = false; };
  }, [project, sid, core.catalog, core.changeTick]);
  if (!project) return null;
  if (observe && sid == null) return <div className="cl-empty cl-center"><p>{core.session ? 'Esta sesión trabaja en el proyecto, no en un worktree propio: no hay cambios atribuibles solo a ella.' : 'Elige una sesión para ver los archivos que toca.'}</p></div>;
  if (!changes) return <div className="receipt" style={{ padding: 12 }}><Icon n="clock" /> Leyendo cambios…</div>;
  const scope = sid != null ? `Worktree de la sesión${branch ? ` · ${branch}` : ''}` : `Proyecto${branch ? ` · ${branch}` : ''}`;
  return (
    <>
      <div className="scope-bar"><span>{scope}</span><span>{changes.length} {changes.length === 1 ? 'archivo' : 'archivos'}</span></div>
      {!changes.length ? <div className="cl-empty cl-center"><p>Sin cambios en este árbol de trabajo.</p></div> : (
        <div className="cl-review">
          <div className="cl-review-list" role="listbox" aria-label="Archivos cambiados">
            {changes.map((c) => (
              <button key={c.path} role="option" aria-selected={sel?.path === c.path} className={`cl-row ${sel?.path === c.path ? 'cl-sel' : ''}`} onClick={() => setSel(c)}>
                <span className="cl-mono" style={{ width: 16 }}>{c.status}</span><span className="lbl">{c.path}</span>
                <span className="cl-meta cl-num">{c.adds != null ? `+${c.adds} −${c.dels ?? 0}` : ''}</span>
              </button>
            ))}
          </div>
          <div className="cl-review-diff">{sel && <Diff key={`${sid}:${sel.path}`} project={project} change={sid != null ? { ...sel, session: sid } : sel} />}</div>
        </div>
      )}
    </>
  );
}
function Review({ core }: { core: Core }) { return <ChangeList core={core} />; }

function StudioTool({ core, openBrowser }: { core: Core; openBrowser: () => void }) {
  const [view, setView] = useState<'captures' | 'canvas'>('captures');
  const project = core.project;
  if (!project) return null;
  return (
    <Studio key={project} project={project} projectName={projectName(project, core.ws)} agentSessions={core.projectSessions} view={view} onView={setView}
      canvas={<DesignCanvas key={project} project={project} reference={sidebarReference(core.ws!, project, core.projectSessions, !!core.pmClaude[project], core.selection?.kind === 'session' ? core.selection.sessionId : 'coach')} archived={core.ws?.projects.filter((p) => p.archived).length ?? 0} conversation={null} />}
      onNewSession={() => { if (!core.project) return; sessionsApi.create(core.project, 'claude', null, 'designer').then((n) => { core.refreshCatalog(); core.select({ kind: 'session', sessionId: n.id, project: n.project }); }, (e) => pushOperationalError(String(e))); }} onOpenSession={(id) => { const s = core.catalog.find((x) => x.id === id); if (s) core.select({ kind: 'session', sessionId: s.id, project: s.project }); }} onBrowser={openBrowser} />
  );
}
