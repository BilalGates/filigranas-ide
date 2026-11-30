import { useEffect, useMemo, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import Diff from '../Diff';
import Entrega from '../trama/Entrega';
import FlowReal from '../trama/Flow';
import { sessions as sessionsApi2 } from '../ipc';
import GitGraph, { layoutGraph, parseRefs, GIT_ROW_HEIGHT } from '../GitGraph';
import { git, tasks as tasksApi, type Change, type LogRow, type Task, type TaskFlow, type TaskPhase } from '../ipc';
import { pushOperationalError } from '../trama/notifications';
import { Icon, StateShape, type Shape } from './kit';
import { projectName, type Core } from './core';
import { Seg } from './Settings';
import { providerName } from './Workbench';

const PHASE: Record<TaskPhase, [string, Shape]> = {
  pending: ['Pendiente', 'idle'], queued: ['En cola', 'idle'], waiting_dependencies: ['Bloqueada', 'block'], running: ['Ejecutando', 'run'],
  waiting_permission: ['Esperando permiso', 'perm'], verifying: ['Verificando', 'run'], blocked: ['Bloqueada', 'block'], done: ['Terminada', 'done'],
  failed: ['Fallida', 'fail'], cancelled: ['Cancelada', 'idle'], paused_quota: ['Pausada · cuota', 'pause'], interrupted: ['Interrumpida', 'pause'],
};
type Group = 'Requiere intervención' | 'En curso' | 'En espera' | 'Cerradas';
const groupOf = (t: Task): Group => ['waiting_permission', 'failed', 'interrupted'].includes(t.phase) ? 'Requiere intervención'
  : ['running', 'verifying'].includes(t.phase) ? 'En curso' : ['done', 'cancelled'].includes(t.phase) ? 'Cerradas' : 'En espera';
const fmt = (ms: number) => new Date(ms).toLocaleString('es-ES', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' });

export type ActView = 'trabajo' | 'cambios';

/** Actividad: el plan real del proyecto (Trabajo) y lo que cambió en Git (Cambios). */
export default function Activity({ core, view, setView }: { core: Core; view: ActView; setView: (v: ActView) => void }) {
  const project = core.project;
  const [flow, setFlow] = useState<TaskFlow | null>(null);
  const [rep, setRep] = useState<'flujo' | 'lista' | 'crono' | 'plan'>('flujo');
  const [cview, setCview] = useState<'archivos' | 'historial' | 'entrega'>('entrega');
  const [sel, setSel] = useState<number | null>(null);
  useEffect(() => {
    if (!project) return;
    let alive = true;
    const load = () => tasksApi.flow(project).then((f) => { if (alive) setFlow(f); }, (e) => pushOperationalError(String(e)));
    void load();
    const off = listen('tasks-changed', () => void load());
    return () => { alive = false; void off.then((f) => f()); };
  }, [project]);
  const list = flow?.tasks ?? [];
  const c = {
    you: list.filter((t) => groupOf(t) === 'Requiere intervención').length, run: list.filter((t) => groupOf(t) === 'En curso').length,
    wait: list.filter((t) => groupOf(t) === 'En espera').length, done: list.filter((t) => groupOf(t) === 'Cerradas').length,
  };
  const plan = flow?.plans[0];
  const current = list.find((t) => t.id === sel) ?? list[0] ?? null;

  return (
    <div className="cl-act">
      <div className="act-head">
        <div className="cl-ttl"><b>{plan?.title ?? 'Plan del proyecto'}</b><span>{projectName(project, core.ws)} · {list.length} {list.length === 1 ? 'tarea' : 'tareas'}</span></div>
        {view === 'trabajo' && <div className="act-meter" aria-label="Estado del plan">
          <span><StateShape st="perm" /><b className="cl-num">{c.you}</b> te esperan</span><span><StateShape st="run" /><b className="cl-num">{c.run}</b> en marcha</span>
          <span><StateShape st="block" /><b className="cl-num">{c.wait}</b> en espera</span><span><StateShape st="done" /><b className="cl-num">{c.done}</b> cerradas</span>
        </div>}
        <div className="cl-seg" role="tablist" aria-label="Lectura">
          <button className={view === 'trabajo' ? 'cl-on' : ''} role="tab" aria-selected={view === 'trabajo'} onClick={() => setView('trabajo')}>Trabajo</button>
          <button className={view === 'cambios' ? 'cl-on' : ''} role="tab" aria-selected={view === 'cambios'} onClick={() => setView('cambios')}>Cambios</button>
        </div>
        {view === 'trabajo'
          ? <Seg name="Representación" val={rep} on={setRep} opts={[['flujo', 'Flujo'], ['lista', 'Lista'], ['crono', 'Cronología'], ['plan', 'Plan']]} />
          : <Seg name="Representación" val={cview} on={setCview} opts={[['entrega', 'Entrega'], ['archivos', 'Archivos'], ['historial', 'Historial']]} />}
      </div>
      {view === 'trabajo' && rep === 'plan' ? (
        // Plan operativo: asignación, aceptación, reintentos, pausa y dependencias, con las reglas de siempre.
        <div className="cl-convo" style={{ overflow: 'auto', flex: 1 }}><FlowReal key={project} project={project} projectName={projectName(project, core.ws)} agentSessions={core.projectSessions}
          pm={core.pmClaude[project!] ? { engine: 'Claude' } : null}
          onOpenSession={(id) => core.select(id === 'coach' ? { kind: 'pm', project: project! } : { kind: 'session', sessionId: id, project: project! })}
          onAuto={() => core.select({ kind: 'pm', project: project! })} onStartPm={() => core.select({ kind: 'pm', project: project! })}
          onDirect={(engine, task) => { sessionsApi2.create(project!, engine, task).then((n) => { core.refreshCatalog(); core.select({ kind: 'session', sessionId: n.id, project: n.project }); }, (e) => pushOperationalError(String(e))); }} /></div>
      ) : view === 'trabajo' ? (
        <div className="cl-split">
          <div className="cl-pane cl-list" id="worklist">
            {!flow && <div className="skeleton" style={{ width: '60%', margin: 12 }} />}
            {flow && !list.length && <div className="cl-empty" style={{ padding: 24 }}><p>Este proyecto aún no tiene tareas. El Project Manager las propone desde el Workbench.</p></div>}
            {rep === 'flujo' ? <FlowView flow={flow} current={current?.id ?? null} select={setSel} /> : rep === 'lista' ? (['Requiere intervención', 'En curso', 'En espera', 'Cerradas'] as Group[]).map((g) => {
              const ts = list.filter((t) => groupOf(t) === g); if (!ts.length) return null;
              return <div key={g}><div className="exp-sect" style={{ paddingLeft: 10 }}>{g}<span className="cl-num">{ts.length}</span></div>
                {ts.map((t) => <button key={t.id} className={`task ${current?.id === t.id ? 'cl-sel' : ''}`} aria-current={current?.id === t.id} onClick={() => setSel(t.id)}>
                  <StateShape st={PHASE[t.phase][1]} /><span className="id">T-{t.id}</span><span className="tt">{t.title}<small>{t.role ?? 'sin rol'} · {t.agent ? providerName(t.agent) : 'sin asignar'}</small></span><span className="cl-stt">{PHASE[t.phase][0]}</span>
                </button>)}</div>;
            }) : (
              <ul className="timeline">
                {Object.entries(flow?.runs ?? {}).flatMap(([id, runs]) => runs.map((r) => ({ id: Number(id), r }))).sort((a, b) => b.r.startedMs - a.r.startedMs).slice(0, 60).map(({ id, r }) => (
                  <li key={r.id}><span className="cl-tm">{fmt(r.startedMs)}</span><span className={`cl-dot ${current?.id === id ? 'cl-f' : ''}`} />
                    <button style={{ textAlign: 'left' }} onClick={() => setSel(id)}>T-{id} · {providerName(r.provider)} · {r.outcome}{r.durationMs ? ` · ${Math.round(r.durationMs / 1000)} s` : ''}</button></li>
                ))}
              </ul>
            )}
          </div>
          <div className="cl-pane detail">{current ? <TaskDetail t={current} flow={flow!} select={setSel} /> : null}</div>
        </div>
      ) : <Changes core={core} cview={cview} />}
    </div>
  );
}

function TaskDetail({ t, flow, select }: { t: Task; flow: TaskFlow; select: (id: number) => void }) {
  const runs = flow.runs[t.id] ?? [];
  const byId = new Map(flow.tasks.map((x) => [x.id, x]));
  const dependents = flow.tasks.filter((x) => x.dependencies.includes(t.id));
  return (
    <div className="detail-in">
      <div className="d-kicker"><StateShape st={PHASE[t.phase][1]} /> T-{t.id} · {PHASE[t.phase][0]}</div>
      <h2>{t.title}</h2>
      {t.goal && <p className="d-sub">{t.goal}</p>}
      {t.criteria && <><h3>Criterio de aceptación</h3><p>{t.criteria}</p></>}
      {t.dependencies.length > 0 && <><h3>Depende de</h3>{t.dependencies.map((id) => { const d = byId.get(id); return d ? <button key={id} className="cl-row" onClick={() => select(id)}><StateShape st={PHASE[d.phase][1]} /><span className="lbl">T-{id} · {d.title}</span></button> : null; })}</>}
      {dependents.length > 0 && <><h3>La esperan</h3>{dependents.map((d) => <button key={d.id} className="cl-row" onClick={() => select(d.id)}><StateShape st={PHASE[d.phase][1]} /><span className="lbl">T-{d.id} · {d.title}</span></button>)}</>}
      {t.sessions.length > 0 && <><h3>Sesiones</h3>{t.sessions.map((s) => <div key={s.id} className="cl-row dim"><Icon n="branch" /><span className="lbl">{s.name}{s.branch ? ` · ${s.branch}` : ''}</span><span className="cl-meta">{providerName(s.engine)}</span></div>)}</>}
      <h3>Ejecuciones <span className="cl-num">{runs.length}</span></h3>
      {runs.length ? runs.slice().reverse().map((r) => (
        <div key={r.id} className="cl-row dim"><StateShape st={r.outcome === 'ok' || r.outcome === 'done' ? 'ok' : r.error ? 'fail' : r.durationMs == null ? 'run' : 'idle'} />
          <span className="lbl">{fmt(r.startedMs)} · {providerName(r.provider)}{r.model ? ` · ${r.model}` : ''}</span><span className="cl-meta">{r.outcome}</span></div>
      )) : <p className="cl-muted">Sin ejecuciones todavía.</p>}
    </div>
  );
}

function Changes({ core, cview }: { core: Core; cview: 'archivos' | 'historial' | 'entrega' }) {
  const project = core.project!;
  if (cview === 'entrega') {
    // Entrega completa: pruebas, commits (Larry), ramas, PR, CI, aprobación e integración, con sus protecciones.
    return <div className="cl-convo cl-entrega" style={{ overflow: 'auto', flex: 1 }}><Entrega key={project} project={project} projectName={projectName(project, core.ws)} agentSessions={core.projectSessions} onFile={() => {}} /></div>;
  }
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [log, setLog] = useState<LogRow[] | null>(null);
  const [branch, setBranch] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    git.status(project).then((st) => { if (alive) { setChanges(st.changes); setBranch(st.branch); } }, (e) => pushOperationalError(String(e)));
    git.log(project).then((l) => { if (alive) setLog(l.slice(0, 80)); }, () => setLog([]));
    return () => { alive = false; };
  }, [project, core.catalog]);
  const selected = useMemo(() => changes?.find((c) => c.path === sel) ?? changes?.[0] ?? null, [changes, sel]);
  return (
    <>
      <div className="scope-bar"><span>Rama <b>{branch ?? '—'}</b></span><span>{changes ? `${changes.length} ${changes.length === 1 ? 'archivo cambiado' : 'archivos cambiados'}` : 'Leyendo…'}</span></div>
      <div className="cl-split">
        <div className="cl-pane cl-list">
          {cview === 'archivos'
            ? (changes ?? []).map((c) => <button key={c.path} className={`cl-chrow ${selected?.path === c.path ? 'cl-chsel' : ''}`} onClick={() => setSel(c.path)}>
              <span className="cl-mono cl-chst">{c.status}</span><span className="cl-chmain"><b>{c.path.split('/').pop()}</b><small>{c.path}</small></span><span className="cl-num cl-chn">{c.adds != null ? `+${c.adds} −${c.dels ?? 0}` : ''}</span></button>)
            : <HistoryGraph rows={log ?? []} />}
          {cview === 'archivos' && changes?.length === 0 && <div className="cl-empty" style={{ padding: 24 }}><p>Sin cambios en el árbol de trabajo.</p></div>}
        </div>
        <div className="cl-pane detail cl-review-diff">{cview === 'archivos' && selected && <Diff project={project} change={selected} />}</div>
      </div>
    </>
  );
}

/** Flujo: filas = quién trabaja (cada sesión), eje = hora real, barras = ejecuciones, hilos = dependencias. Nada inventado. */
function FlowView({ flow, current, select }: { flow: TaskFlow | null; current: number | null; select: (id: number) => void }) {
  const [zoom, setZoom] = useState(1);
  if (!flow) return null;
  const runs = Object.entries(flow.runs).flatMap(([id, rs]) => rs.map((r) => ({ id: Number(id), r })));
  if (!runs.length) return <div className="cl-empty" style={{ padding: 24 }}><p>Aún no hay ejecuciones que dibujar. Cada una aparecerá como un hilo en la fila de su agente.</p></div>;
  const bySession = new Map<string, { label: string; engine: string }>();
  runs.forEach(({ id, r }) => {
    const key = r.sessionId != null ? `s${r.sessionId}` : `p${r.provider}`;
    if (!bySession.has(key)) { const t = flow.tasks.find((x) => x.id === id); const s = t?.sessions.find((x) => x.id === r.sessionId); bySession.set(key, { label: s?.name ?? providerName(r.provider), engine: r.provider }); }
  });
  const lanes = [...bySession.keys()];
  const laneOf = (r: { sessionId: number | null; provider: string }) => lanes.indexOf(r.sessionId != null ? `s${r.sessionId}` : `p${r.provider}`);
  const now = Date.now();
  const t0 = Math.min(...runs.map((x) => x.r.startedMs)); const t1 = Math.max(now, ...runs.map((x) => x.r.startedMs + (x.r.durationMs ?? 0)));
  const W = 900 * zoom, LW = 170, RH = 54, H = 64 + lanes.length * RH, span = Math.max(1, t1 - t0);
  const X = (t: number) => LW + ((t - t0) / span) * (W - LW - 20);
  const Y = (i: number) => 48 + i * RH + RH / 2;
  const pos = new Map<number, [number, number]>();
  runs.forEach(({ id, r }) => { if (!pos.has(id)) pos.set(id, [X(r.startedMs), Y(laneOf(r))]); });
  const ticks = Array.from({ length: 6 }, (_, i) => t0 + (span * i) / 5);
  return (
    <div id="flowwrap" style={{ overflow: 'auto', padding: 12 }}>
      <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
        <button className="cl-btn cl-sm" aria-label="Alejar" onClick={() => setZoom((z) => Math.max(1, z - .5))}>−</button>
        <button className="cl-btn cl-sm" aria-label="Acercar" onClick={() => setZoom((z) => Math.min(4, z + .5))}>+</button>
        <button className="cl-btn cl-sm cl-ghost" onClick={() => setZoom(1)}>Ajustar</button>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: `${zoom * 100}%`, minWidth: 640 }} role="img" aria-label="Flujo del trabajo por agente">
        {ticks.map((t, i) => <g key={i}><path d={`M${X(t)} 30V${H - 8}`} stroke="var(--hair)" strokeOpacity=".5" /><text x={X(t) + 3} y={24} style={{ fill: 'var(--t3)', fontSize: 11 }}>{new Date(t).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}</text></g>)}
        {lanes.map((l, i) => <g key={l}><text x={12} y={Y(i) + 4} style={{ fill: 'var(--t2)', fontSize: 12 }}>{bySession.get(l)!.label.slice(0, 22)}</text>
          <path d={`M${LW} ${Y(i)}H${W - 10}`} stroke="var(--hair)" strokeDasharray="2 4" /></g>)}
        {flow.tasks.flatMap((t) => t.dependencies.map((d) => { const a = pos.get(d), b = pos.get(t.id); return a && b ? <path key={`${d}-${t.id}`} d={`M${a[0]} ${a[1]}C${a[0] + 40} ${a[1]},${b[0] - 40} ${b[1]},${b[0]} ${b[1]}`} fill="none" stroke="var(--t1)" strokeOpacity=".35" /> : null; }))}
        {runs.map(({ id, r }) => { const x = X(r.startedMs), y = Y(laneOf(r)); const w = Math.max(10, X(r.startedMs + (r.durationMs ?? now - r.startedMs)) - x); const on = id === current;
          return <g key={r.id} role="button" tabIndex={0} aria-label={`T-${id} · ${r.outcome}`} onClick={() => select(id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(id); } }} style={{ cursor: 'pointer' }}>
            <rect x={x} y={y - 8} width={w} height={16} rx={8} fill={r.error ? 'var(--danger)' : 'var(--t1)'} fillOpacity={on ? .9 : .5} stroke="var(--t1)" strokeOpacity={on ? 1 : 0} />
            {w > 36 && <text x={x + 8} y={y + 4} style={{ fill: 'var(--ink)', fontSize: 10 }}>T-{id}</text>}
            <title>T-{id} · {r.outcome}{r.durationMs ? ` · ${Math.round(r.durationMs / 1000)} s` : ''}</title></g>; })}
        <path d={`M${X(now)} 30V${H - 8}`} stroke="var(--t1)" strokeDasharray="3 3" /><text x={X(now) + 4} y={H - 12} style={{ fill: 'var(--t2)', fontSize: 11 }}>ahora</text>
      </svg>
    </div>
  );
}

/** Historial navegable: el grafo de Git real con sus ramas, etiquetas y cabeza. */
function HistoryGraph({ rows }: { rows: LogRow[] }) {
  const graph = useMemo(() => layoutGraph(rows, -1, 0), [rows]);
  return (
    <div className="cl-gitlog" style={{ position: 'relative', paddingLeft: graph.width + 14 }}>
      <div style={{ position: 'absolute', left: 8, top: 0 }}><GitGraph graph={graph} selected={-1} /></div>
      {rows.map((r) => (
        <div key={r.hash} className="cl-gitrow" style={{ height: GIT_ROW_HEIGHT }} title={`${r.hash} · ${r.author} · ${r.date}`}>
          {parseRefs(r.refs).map((ref) => <span key={ref.name} className="cl-gitref" data-kind={ref.kind}>{ref.kind === 'head' ? '✓ ' : ''}{ref.name}</span>)}
          <span className="cl-gitsub">{r.subject}</span><span className="cl-gitmeta cl-mono">{r.hash.slice(0, 7)}</span>
        </div>
      ))}
    </div>
  );
}
