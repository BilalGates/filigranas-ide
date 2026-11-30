import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import SessionView from '../Session';
import Coordinator from '../Coordinator';
import { sessions as sessionsApi, type Session } from '../ipc';
import { pushOperationalError } from '../trama/notifications';
import { Icon, PLogo, StateShape, type Shape } from './kit';
import { projectName, type Core } from './core';
import { Lens, type Tool } from './Tools';
import { useAgentsActivity } from '../trama/kit';
import { pmActivityKey } from '../trama/workspaceContext';
import { cue } from './sound';
import Corredera from './Corredera';
import { resolveLayout, slotMin } from './layout';
import { ItemSkinProvider } from './ItemSkin';

/** Estado legible de una sesión real (forma de la referencia). */
import { outcomes } from './outcomes';
export function sessionShape(s: Session): Shape {
  if (s.paused) return 'pause';
  if (s.status === 'terminada' || s.status == null) { const o = outcomes.get(s.id); if (o === 'fail') return 'fail'; if (o === 'ok' && s.status === 'terminada') return 'ok'; }
  switch (s.status) {
    case 'trabajando': return 'run';
    case 'esperando': return 'perm';
    case 'en_espera': return 'pause';
    case 'terminada': return 'done';
    default: return 'idle';
  }
}
type Group = 'decide' | 'run' | 'pause' | 'fin';
const PRIO: Record<Group, number> = { decide: 0, run: 1, pause: 2, fin: 3 };
const groupOf = (st: Shape): Group => (st === 'perm' || st === 'fail') ? 'decide' : st === 'run' ? 'run' : (st === 'pause' || st === 'block') ? 'pause' : 'fin';
const PROVIDER: Record<string, string> = { claude: 'Claude', codex: 'Codex', agy: 'Antigravity', opencode: 'OpenCode', devin: 'Devin' };
export const providerName = (engine: string) => PROVIDER[engine] ?? engine;
export const sessionTitle = (s: Session) => s.title || s.name;

function verb(s: Session): string {
  const st = sessionShape(s);
  if (st === 'perm') return 'Espera tu permiso';
  if (st === 'run') return 'En ejecución';
  if (st === 'pause') return s.paused || 'En pausa';
  if (st === 'done') return 'Terminada';
  if (st === 'ok') return 'Terminada y verificada';
  if (st === 'fail') return 'Falló la última ejecución · requiere tu atención';
  return s.task ? s.task : 'Inactiva';
}

const PM_KEY = 'filigranas.pm';
const pmEnabled = (project: string) => { try { return (JSON.parse(localStorage.getItem(PM_KEY) ?? '[]') as string[]).includes(project); } catch { return false; } };

export type Slot = 'hilos' | 'lente' | null;
type Props = { width: number; explorerW: number; goActivity: () => void; core: Core; slot: Slot; setSlot: (v: Slot) => void; tool: Tool; setTool: (t: Tool) => void; tray: ReactNode };

/** Workbench: conversación real, Hilos de trabajo y bandeja de terminales. */
export default function Workbench({ width, explorerW, goActivity, core, slot, setSlot, tool, setTool, tray }: Props) {
  const { project, selection } = core;
  // Conversaciones visitadas: siguen montadas (ocultas) para no perder el flujo en curso.
  const [visited, setVisited] = useState<string[]>([]);
  const key = selection ? (selection.kind === 'pm' ? `pm:${selection.project}` : `s:${selection.sessionId}`) : null;
  useEffect(() => { if (key) setVisited((v) => v.includes(key) ? v : [...v, key]); }, [key]);
  const byKey = useMemo(() => new Map(core.catalog.map((s) => [`s:${s.id}`, s])), [core.catalog]);
  // Se retiran las que ya no existen.
  useEffect(() => { setVisited((v) => v.filter((k) => k.startsWith('pm:') ? core.paths.includes(k.slice(3)) : byKey.has(k))); }, [byKey, core.paths]);

  const surface = useRef<HTMLDivElement>(null);
  const [slotW, setSlotW] = useState<number | null>(null);
  const L = resolveLayout({ width, explorerW, hasExplorer: true, slot, slotW });
  const dragDivider = (e: React.PointerEvent) => {
    e.preventDefault(); const startX = e.clientX; const start = L.slotW;
    const move = (ev: PointerEvent) => setSlotW(Math.max(slotMin(slot ?? 'hilos'), start - (ev.clientX - startX)));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const keyDivider = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); setSlotW(L.slotW + 24); } else if (e.key === 'ArrowRight') { e.preventDefault(); setSlotW(Math.max(slotMin(slot ?? 'hilos'), L.slotW - 24)); } else if (e.key === 'Home') { e.preventDefault(); setSlotW(null); }
  };
  // Plan, equipo y solicitudes delegadas del PM: los mismos del núcleo, con acciones de Contraluz.
  const workflowFor = (target: string) => ({
    sessions: core.catalog.filter((x) => x.project === target),
    onOpenFlow: () => goActivity(),
    onSession: (id: number) => core.select({ kind: 'session', sessionId: id, project: target }),
    onObserve: (id: number) => { core.select({ kind: 'session', sessionId: id, project: target }); setTool('observar'); setSlot('lente'); },
  });
  const head = <ThreadHead core={core} />;
  const conversations = visited.map((k) => {
    const shown = k === key;
    if (k.startsWith('pm:')) {
      const pmPath = k.slice(3);
      const pmSess = core.pmClaude[pmPath] ?? null;
      if (pmSess) return <div key={k} className="cl-convo" hidden={!shown}><SessionView session={pmSess} project={pmPath} hidden={!shown} switching={false} onDiff={() => {}} onModel={() => {}} workflow={workflowFor(pmPath)} manager={{ task: null, clearTask: () => {} }} /></div>;
      // La identidad del PM la da el catálogo (Claude o Codex existente), no un indicador local.
      if (!core.pmCodex.has(pmPath) && !pmEnabled(pmPath)) return shown ? <PmWelcome key={k} core={core} /> : null;
      return <div key={k} className="cl-convo" hidden={!shown}><Coordinator project={pmPath} hidden={!shown} switching={false} onDiff={() => {}} task={null} onClearTask={() => {}} onModel={() => {}} workflow={workflowFor(pmPath)} /></div>;
    }
    const s = byKey.get(k);
    if (!s) return null;
    return (
      <div key={k} className="cl-convo" hidden={!shown}>
        <SessionView session={s} project={s.project} hidden={!shown} switching={false} onDiff={() => {}} onModel={() => {}} workflow={workflowFor(s.project)}
          parentPermissionScope={s.parentSession != null ? (s.parentSession === core.pmClaude[s.project]?.id ? `pm:${s.project}` : String(s.parentSession)) : undefined} />
      </div>
    );
  });

  return (
    <div className="wb">
        <div className="wb-top">
          {L.mode !== 'object' && <div className="surface" id="surface" ref={surface} style={{ position: 'relative' }}>
            {project ? <ItemSkinProvider>{head}{conversations}<Corredera host={surface} /></ItemSkinProvider> : <div className="cl-empty cl-center" style={{ flex: 1 }}><h3>Aún no hay proyectos.</h3></div>}
          </div>}
          {L.mode === 'object' && <div className="surface" id="surface" ref={surface} hidden style={{ position: 'relative' }}>
            {project && <ItemSkinProvider>{head}{conversations}</ItemSkinProvider>}
          </div>}
          {slot && <>
            {L.mode === 'parallel' && <div className="divider" role="separator" tabIndex={0} aria-orientation="vertical" aria-valuenow={L.slotW} aria-valuemin={slotMin(slot)}
              aria-label={`Dividir conversación y ${slot === 'hilos' ? 'Hilos' : 'herramienta'}`} onPointerDown={dragDivider} onKeyDown={keyDivider} onDoubleClick={() => setSlotW(null)} />}
            <div className={`lens slot s-${slot} ${L.mode === 'object' ? 'object' : ''} ${slot === 'lente' ? 'anim-in' : ''}`} style={L.mode === 'object' ? { flex: 1 } : { width: L.slotW, flex: 'none' }} id="lens">
              {L.mode === 'object' && <div className="return-bar"><button className="cl-btn cl-sm cl-ghost" onClick={() => setSlot(null)}><Icon n="chevl" /> Volver a la conversación</button></div>}
              {slot === 'hilos' ? <Hilos core={core} close={() => setSlot(null)} /> : <Lens core={core} tool={tool} setTool={setTool} close={() => setSlot(null)} />}
            </div>
          </>}
        </div>
      {tray}
    </div>
  );
}

function ThreadHead({ core }: { core: Core }) {
  const s = core.session;
  const name = projectName(core.project, core.ws);
  if (!core.selection) return null;
  if (core.selection.kind === 'pm') {
    const pm = core.pmClaude[core.selection.project];
    const n = core.projectSessions.length;
    return (
      <div className="sess-head cl-head"><div style={{ flex: 1, minWidth: 0 }}>
        <h1>Project Manager</h1>
        <div className="sub"><PLogo p={pm ? 'claude' : 'codex'} /> {pm ? 'Claude' : 'Codex'}<span>·</span><span>Coordina {n} {n === 1 ? 'sesión' : 'sesiones'} en {name}</span></div>
      </div></div>
    );
  }
  if (!s) return null;
  const parent = s.parentSession != null ? core.catalog.find((x) => x.id === s.parentSession) : null;
  return (
    <div className="sess-head cl-head"><div style={{ flex: 1, minWidth: 0 }}>
      <h1>{sessionTitle(s)} <span style={{ color: 'var(--t3)', fontWeight: 400, fontVariantNumeric: 'tabular-nums' }}>#{s.id}</span></h1>
      <div className="sub">
        <span><PLogo p={s.engine} /> {providerName(s.engine)}</span>
        {s.branch && <span className="cl-mono"><Icon n="branch" /> {s.branch}</span>}
        {parent && <span>Hija de <button className="cl-lnk" onClick={() => core.select({ kind: 'session', sessionId: parent.id, project: parent.project })}>{sessionTitle(parent)}</button></span>}
      </div>
    </div></div>
  );
}

function PmWelcome({ core }: { core: Core }) {
  const project = core.project!;
  const start = () => {
    try {
      const set = new Set(JSON.parse(localStorage.getItem(PM_KEY) ?? '[]') as string[]);
      set.add(project);
      localStorage.setItem(PM_KEY, JSON.stringify([...set]));
    } catch { /* sin almacenamiento */ }
    core.select({ kind: 'pm', project });
    core.refreshCatalog();
  };
  return (
    <div className="cl-empty" style={{ padding: '48px 0' }}>
      <h3>Describe un objetivo para {projectName(project, core.ws)}.</h3>
      <p>El Project Manager propone un plan con tareas; nada se ejecuta hasta que lo apruebes. También puedes abrir una sesión directa.</p>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
        <button className="cl-btn cl-primary" onClick={start}><Icon n="person" /> Con Project Manager</button>
        <NewSessionButton core={core} label="Sesión directa" />
      </div>
    </div>
  );
}

export function NewSessionButton({ core, label, engine = 'claude', icon = true }: { core: Core; label?: string; engine?: string; icon?: boolean }) {
  const [busy, setBusy] = useState(false);
  const create = () => {
    if (!core.project || busy) return;
    setBusy(true);
    sessionsApi.create(core.project, engine).then((s) => {
      if (s.notice) pushOperationalError(s.notice);
      core.refreshCatalog();
      core.select({ kind: 'session', sessionId: s.id, project: s.project });
    }, (e) => pushOperationalError(String(e))).finally(() => setBusy(false));
  };
  return label
    ? <button className="cl-btn" onClick={create} disabled={busy}>{icon && <Icon n="plus" />} {label}</button>
    : <button className="ib" onClick={create} disabled={busy} aria-label="Nueva sesión · ⌘N" title="Nueva sesión · ⌘N"><Icon n="plus" /></button>;
}

export function SessionTree({ core }: { core: Core }) {
  const list = core.projectSessions;
  const roots = list.filter((s) => s.parentSession == null || !list.some((p) => p.id === s.parentSession));
  const sel = core.selection;
  const row = (s: Session, depth: number) => {
    const on = sel?.kind === 'session' && sel.sessionId === s.id;
    return (
      <div key={s.id} className={`cl-row ${depth ? 'child' : ''} ${on ? 'cl-sel' : ''}`} role="treeitem" aria-selected={on} tabIndex={0} aria-level={depth ? 2 : undefined}
        onClick={() => core.select({ kind: 'session', sessionId: s.id, project: s.project })}
        onKeyDown={(e) => { if (e.key === 'Enter') core.select({ kind: 'session', sessionId: s.id, project: s.project }); }}>
        <StateShape st={sessionShape(s)} /><span className="lbl">{sessionTitle(s)}</span>
        <span className="cl-meta">{providerName(s.engine)}</span>
      </div>
    );
  };
  const pmOn = sel?.kind === 'pm';
  const activity = useAgentsActivity();
  const pmAct = core.project ? activity[pmActivityKey(core.project)] : null;
  return (
    <>
      <div className="exp-head">
        <ProjectSwitch core={core} />
        <NewSessionButton core={core} />
      </div>
      <div className="exp-scroll" role="tree" aria-label={`Sesiones de ${projectName(core.project, core.ws)}`}>
        <div className={`cl-row ${pmOn ? 'cl-sel' : ''}`} role="treeitem" tabIndex={0} aria-selected={pmOn} onClick={() => core.project && core.select({ kind: 'pm', project: core.project })}>
          <Icon n="person" /><span className="lbl">Project Manager</span>{pmAct && <StateShape st={pmAct === 'permiso' ? 'perm' : 'run'} />}
        </div>
        <div className="exp-sect">Sesiones <span className="cl-num">{list.length}</span></div>
        {roots.length ? roots.flatMap((s) => [row(s, 0), ...list.filter((c) => c.parentSession === s.id).map((c) => row(c, 1))])
          : <div style={{ padding: 8, color: 'var(--t2)', fontSize: 12.5 }}>Aún no hay sesiones en este proyecto.</div>}
      </div>
    </>
  );
}

export function ProjectSwitch({ core }: { core: Core }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ position: 'relative', minWidth: 0, flex: 1 }}>
      <button className="proj-switch" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Iso /><span>{projectName(core.project, core.ws)}</span><Icon n="chevd" />
      </button>
      {open && (
        <div className="cl-menu" role="menu" style={{ position: 'absolute', top: 34, left: 0, zIndex: 20, minWidth: 220 }} onMouseLeave={() => setOpen(false)} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } }}>
          {core.projects.map((p) => (
            <button key={p.path} role="menuitem" className={`mi ${p.path === core.project ? 'cl-act' : ''}`} onClick={() => { core.selectProject(p.path); setOpen(false); }}>{p.name}</button>
          ))}
        </div>
      )}
    </div>
  );
}

export const Iso = () => (
  <span style={{ width: 18, height: 18, display: 'inline-block', color: 'var(--t1)' }}>
    <svg viewBox="0 0 40 40" aria-hidden="true" style={{ width: '100%', height: '100%' }}><rect x="7" y="5" width="26" height="30" rx="3" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M14 5v30M20 5v30M26 5v30" stroke="currentColor" strokeWidth=".8" opacity=".45" /><path d="M7 25c5 0 6-10 13-10s8 10 13 10" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
  </span>
);

/** Hilos: trabajo paralelo del proyecto, agrupado por lo que pide de ti. */
function Hilos({ core, close }: { core: Core; close: () => void }) {
  const [compose, setCompose] = useState(false);
  const [draft, setDraft] = useState('');
  const [agent, setAgent] = useState<'claude' | 'codex' | 'agy'>('claude');
  const [busy, setBusy] = useState(false);
  // Encargo paralelo: crea la sesión y envía el encargo escrito; el hilo activo no cambia.
  const launch = () => {
    if (!core.project || !draft.trim() || busy) return;
    setBusy(true);
    sessionsApi.create(core.project, agent).then((n) => {
      if (n.notice) pushOperationalError(n.notice);
      return sessionsApi.send(n.id, draft.trim(), null, null, [], n.engine).then(() => { setDraft(''); setCompose(false); core.refreshCatalog(); cue('delegar', { key: `delegar:${n.id}` }); });
    }).catch((e) => pushOperationalError(String(e))).finally(() => setBusy(false));
  };
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const [finOpen, setFinOpen] = useState(false);
  const [pending, setPending] = useState<Record<number, boolean>>({});
  const list = core.projectSessions;
  const roots = list.filter((s) => s.parentSession == null || !list.some((p) => p.id === s.parentSession));
  const family = (r: Session) => [r, ...list.filter((c) => c.parentSession === r.id)];
  const lead = (r: Session) => family(r).slice().sort((a, b) => PRIO[groupOf(sessionShape(a))] - PRIO[groupOf(sessionShape(b))])[0];
  const groups: Record<Group, Session[]> = { decide: [], run: [], pause: [], fin: [] };
  roots.forEach((r) => groups[groupOf(sessionShape(lead(r)))].push(r));
  const runExec = roots.flatMap(family).filter((s) => sessionShape(s) === 'run').length;
  const label: Record<Group, string> = { decide: 'Tu intervención', run: 'En curso', pause: 'En pausa · bloqueados', fin: 'Recientes finalizados' };
  const count: Record<Group, string> = {
    decide: groups.decide.length === 1 ? '1 decisión pendiente' : `${groups.decide.length} decisiones pendientes`,
    run: runExec === 1 ? '1 ejecución activa' : `${runExec} ejecuciones activas`,
    pause: groups.pause.length === 1 ? '1 hilo' : `${groups.pause.length} hilos`,
    fin: groups.fin.length === 1 ? '1 hilo' : `${groups.fin.length} hilos`,
  };
  const enter = (s: Session) => core.select({ kind: 'session', sessionId: s.id, project: s.project });
  const togglePause = (s: Session) => {
    setPending((p) => ({ ...p, [s.id]: true }));
    (sessionShape(s) === 'pause' ? sessionsApi.resume(s.id) : sessionsApi.pause(s.id))
      .catch((e) => pushOperationalError(String(e)))
      .finally(() => { setPending((p) => ({ ...p, [s.id]: false })); core.refreshCatalog(); });
  };
  const rowOf = (r: Session) => {
    const l = lead(r); const st = sessionShape(l); const isOpen = !!open[r.id]; const kids = family(r).slice(1);
    const here = core.selection?.kind === 'session' && core.selection.sessionId === r.id;
    return (
      <div key={r.id} className={`hrow3 ${isOpen ? 'cl-open' : ''} ${here ? 'here' : ''}`}>
        <button className="hr-anchor" aria-expanded={isOpen} aria-label={`${isOpen ? 'Contraer' : 'Expandir'} ${sessionTitle(r)}`} onClick={() => setOpen((o) => ({ ...o, [r.id]: !o[r.id] }))}><StateShape st={st} /></button>
        <div className="hr-body">
          <div className="hr-top"><button className="hr-t" title="Abrir la conversación" onClick={() => enter(r)}>{sessionTitle(r)}</button></div>
          <div className="hr-v">{st === 'perm' && <span className="nudo" aria-hidden="true"><svg viewBox="0 0 22 12"><path d="M1 6c4 0 4-4 8-4s3 8 5 8 2-8 7-4" /></svg></span>}<span>{verb(l)}</span></div>
          <div className="hr-who"><PLogo p={l.engine} /> {providerName(l.engine)}{kids.length > 0 && <span className="hr-kids">{kids.length === 1 ? '1 hija' : `${kids.length} hijas`}</span>}{r.branch && <span className="cl-mono">{r.branch}</span>}</div>
          {isOpen && (
            <div className="hr-exp">
              {r.task && <p>{r.task}</p>}
              {family(r).flatMap((x) => core.links.get(x.id) ?? []).length > 0 && (
                <div className="hr-res">
                  {family(r).flatMap((x) => core.links.get(x.id) ?? []).map((l) => (
                    <span key={l.task} style={{ display: 'contents' }}>
                      <span className="obj-chip" title={l.title}><Icon n="list" /> T-{l.task} · {l.title.slice(0, 32)}</span>
                      {l.pulls.map((p) => <a key={p.number} className="pr-chip" href={p.url} target="_blank" rel="noreferrer noopener"><Icon n="pr" /> PR #{p.number} · {p.state.toLowerCase()}</a>)}
                    </span>
                  ))}
                </div>
              )}
              {r.branch && <div className="hr-res"><span className="pr-chip dim"><Icon n="branch" /> {r.branch}{family(r).some((x) => (core.links.get(x.id) ?? []).some((l) => l.pulls.length)) ? '' : ' · sin PR'}</span></div>}
              {kids.length > 0 && <div className="hkids">{kids.map((c) => (
                <div key={c.id} className="hk"><svg className="hk-line" viewBox="0 0 14 24" aria-hidden="true"><path d="M2 0v8c0 4 3 6 8 6" /></svg><StateShape st={sessionShape(c)} />
                  <button className="hk-t" onClick={() => enter(c)}>{sessionTitle(c)}</button><span className="hk-v">{verb(c)}</span>
                  {sessionShape(c) === 'perm' && <button className="cl-btn cl-sm" onClick={() => enter(c)}>Revisar permiso</button>}</div>
              ))}</div>}
              <div className="hr-acts">
                <button className="cl-btn cl-sm" onClick={() => enter(r)}>Entrar <Icon n="chev" /></button>
                {(st === 'run' || st === 'pause') && (
                  <button className={`cl-btn cl-sm cl-ghost ${pending[l.id] ? 'cl-pending' : ''}`} disabled={pending[l.id]} onClick={() => togglePause(l)}>
                    {pending[l.id] ? <><span className="spin" /> Esperando acuse</> : st === 'pause' ? <><Icon n="play" /> Retomar</> : <><Icon n="pause" /> Pausar</>}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };
  const sect = (k: Group) => {
    if (!groups[k].length) return null;
    const fold = k === 'fin';
    return (
      <section key={k} className={`hgroup g-${k}`} aria-label={label[k]}>
        <button className="hg-h" {...(fold ? { 'aria-expanded': finOpen, onClick: () => setFinOpen(!finOpen) } : { tabIndex: -1 })}>
          <span className="hg-n">{label[k]}</span><span className="hg-c cl-num">{count[k]}</span>{fold && <Icon n={finOpen ? 'chevd' : 'chev'} />}
        </button>
        {(!fold || finOpen) && groups[k].map((r) => rowOf(r))}
      </section>
    );
  };
  return (
    <div className="hilos" id="hilos">
      <div className="h-head">
        <div className="h-title"><h2>Hilos</h2><span className="h-sum">{groups.decide.length ? <><b>{count.decide}</b> · </> : null}{count.run}</span></div>
        <button className="ib" aria-label="Nuevo hilo" title="Nuevo hilo" onClick={() => setCompose(!compose)}><Icon n="plus" /></button>
        <button className="ib" aria-label="Cerrar Hilos" title="Cerrar · ⌘⇧H" onClick={close}><Icon n="x" /></button>
      </div>
      <div className="h-body" id="hilos-body">
        {compose && (
          <form className="hnew" onSubmit={(e) => { e.preventDefault(); launch(); }}>
            <label className="cl-sr" htmlFor="hilonew">Describe el nuevo encargo</label>
            <textarea id="hilonew" rows={2} value={draft} autoFocus onChange={(e) => setDraft(e.currentTarget.value)} placeholder={`Describe el encargo. Empieza en ${projectName(core.project, core.ws)} sin cambiar de conversación.`} />
            <div className="hnew-b">
              <div className="cl-seg cl-sm" role="radiogroup" aria-label="Agente">
                {([['claude', 'Claude'], ['codex', 'Codex'], ['agy', 'Antigravity']] as const).map(([k, l]) => <button type="button" key={k} role="radio" aria-checked={agent === k} className={agent === k ? 'cl-on' : ''} onClick={() => setAgent(k)}>{l}</button>)}
              </div>
              <span className="cl-grow" />
              <button type="button" className="cl-btn cl-sm cl-ghost" onClick={() => setCompose(false)}>Cancelar</button>
              <button className="cl-btn cl-sm cl-primary" disabled={!draft.trim() || busy}>Empezar</button>
            </div>
          </form>
        )}
        {!roots.length && (
          <div className="h-empty"><h3>Ningún hilo en {projectName(core.project, core.ws)}</h3>
            <p>Un hilo es un encargo con su propia conversación. Los demás siguen trabajando mientras empiezas otro.</p>
            <NewSessionButton core={core} label="Nuevo hilo" />
          </div>
        )}
        {(['decide', 'run', 'pause', 'fin'] as Group[]).map(sect)}
      </div>
    </div>
  );
}
