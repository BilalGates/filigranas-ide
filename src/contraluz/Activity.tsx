import { useEffect, useMemo, useRef, useState } from 'react';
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
        <div className={`cl-split ${rep === 'flujo' ? 'cl-flowsplit' : ''}`}>
          <div className="cl-pane cl-list" id="worklist">
            {!flow && <div className="skeleton" style={{ width: '60%', margin: 12 }} />}
            {flow && !list.length && <div className="cl-empty" style={{ padding: 24 }}><p>Este proyecto aún no tiene tareas. El Project Manager las propone desde el Workbench.</p></div>}
            {rep === 'flujo' ? <FlowView flow={flow} project={project!} current={current?.id ?? null} select={setSel} /> : rep === 'lista' ? (['Requiere intervención', 'En curso', 'En espera', 'Cerradas'] as Group[]).map((g) => {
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

/**
 * Flujo (referencia: «el trabajo como un tejido legible»). Filas = quién trabaja
 * (tú, cada agente, Git); eje = hora real; barras = ejecuciones registradas;
 * hilos = dependencias. Nada decorativo ni inventado: sin dato, no se dibuja.
 */
function FlowView({ flow, project, current, select }: { flow: TaskFlow | null; project: string; current: number | null; select: (id: number) => void }) {
  const [zoom, setZoom] = useState(1);
  const [log, setLog] = useState<LogRow[]>([]);
  const [branch, setBranch] = useState<string | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true;
    git.log(project).then((l) => { if (alive) setLog(l.slice(0, 40)); }, () => {});
    git.status(project).then((st) => { if (alive) setBranch(st.branch); }, () => {});
    return () => { alive = false; };
  }, [project]);
  if (!flow) return null;
  const runs = Object.entries(flow.runs).flatMap(([id, rs]) => rs.map((r) => ({ id: Number(id), r })));
  if (!runs.length) return <div className="cl-empty" style={{ padding: 24 }}><p>Aún no hay ejecuciones que dibujar. Cada una aparecerá como un hilo en la fila de su agente.</p></div>;
  const taskOf = (id: number) => flow.tasks.find((t) => t.id === id);
  const laneKey = (x: { id: number; r: { provider: string; model: string | null } }) => `${x.r.provider}|${x.r.model ?? ''}`;
  const lanes = [...new Set(runs.map(laneKey))];
  const meta = (key: string) => { const x = runs.find((q) => laneKey(q) === key)!; const t = taskOf(x.id); return { name: `${providerName(x.r.provider)}${x.r.model ? ' · ' + x.r.model : ''}`, role: t?.role ?? '', engine: x.r.provider }; };
  const now = Date.now();
  const commitTimes = log.map((c) => Date.parse(c.date)).filter((n) => Number.isFinite(n));
  const times = [...runs.map((x) => x.r.startedMs), ...commitTimes, now];
  const t0 = Math.min(...times) - 600_000; const t1 = Math.max(now, ...runs.map((x) => x.r.startedMs + (x.r.durationMs ?? 0))) + 600_000; const span = Math.max(1, t1 - t0);
  const LW = 190, RH = 58, TOP = 44, W = Math.round(1000 * zoom);
  const X = (t: number) => LW + ((t - t0) / span) * (W - LW - 24);
  const rows = ['tu', ...lanes, 'git'];
  const Y = (i: number) => TOP + i * RH + RH / 2;
  const H = TOP + rows.length * RH + 24;
  const laneIdx = (x: { id: number; r: { provider: string; model: string | null } }) => 1 + lanes.indexOf(laneKey(x));
  const pos = new Map<number, [number, number]>();
  runs.forEach((x) => { if (!pos.has(x.id)) pos.set(x.id, [X(x.r.startedMs), Y(laneIdx(x))]); });
  const ticks = Array.from({ length: 7 }, (_, i) => t0 + (span * i) / 6);
  const decisions = flow.tasks.filter((t) => t.phase === 'waiting_permission' || t.phase === 'done').map((t) => ({ t, at: t.updatedAt * (t.updatedAt < 1e12 ? 1000 : 1) }));
  const goNow = () => { const el = wrap.current; if (el) el.scrollLeft = Math.max(0, (X(now) / W) * el.scrollWidth - el.clientWidth * 0.6); };
  return (
    <div id="flowwrap" style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div ref={wrap} style={{ overflow: 'auto', flex: 1, padding: '0 8px' }}>
        <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} style={{ display: 'block', minWidth: '100%' }} role="img" aria-label="Flujo del trabajo: tú, cada agente y Git sobre la hora real">
          {ticks.map((t, i) => <g key={i}><path d={`M${X(t)} ${TOP - 10}V${H - 16}`} stroke="var(--hair)" strokeOpacity=".45" strokeDasharray="1 4" /><text x={X(t)} y={TOP - 18} textAnchor="middle" style={{ fill: 'var(--t3)', fontSize: 10.5, fontFamily: 'var(--mono)' }}>{new Date(t).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}</text></g>)}
          {rows.map((k, i) => {
            const label = k === 'tu' ? { name: 'Tú', role: 'Decisiones', engine: '' } : k === 'git' ? { name: branch ?? 'Git', role: 'Entrega · Git', engine: '' } : meta(k);
            return <g key={k}>
              <path d={`M${LW} ${Y(i)}H${W - 16}`} stroke="var(--hair)" strokeDasharray="2 5" />
              <circle cx={22} cy={Y(i)} r={11} fill="var(--content)" stroke="var(--hair)" /><text x={22} y={Y(i) + 4} textAnchor="middle" style={{ fill: 'var(--t1)', fontSize: 10, fontWeight: 600 }}>{k === 'tu' ? 'Tú' : k === 'git' ? '⎇' : (label.engine === 'codex' ? 'Cx' : label.engine === 'claude' ? 'C' : 'G')}</text>
              <text x={42} y={Y(i) - 2} style={{ fill: 'var(--t1)', fontSize: 12, fontWeight: 600 }}>{label.name.slice(0, 22)}</text>
              <text x={42} y={Y(i) + 12} style={{ fill: 'var(--t3)', fontSize: 11 }}>{label.role.slice(0, 26)}</text>
            </g>;
          })}
          {flow.tasks.flatMap((t) => t.dependencies.map((d) => { const a = pos.get(d), b = pos.get(t.id); return a && b ? <path key={`${d}-${t.id}`} d={`M${a[0]} ${a[1]}C${a[0] + 50} ${a[1]},${b[0] - 50} ${b[1]},${b[0]} ${b[1]}`} fill="none" stroke="var(--t1)" strokeOpacity=".4" strokeDasharray="3 3" /> : null; }))}
          {decisions.map(({ t, at }) => <g key={`d${t.id}`} onClick={() => select(t.id)} style={{ cursor: 'pointer' }}>
            <path d={`M${X(at)} ${Y(0) - 7}l7 7-7 7-7-7z`} fill={t.phase === 'done' ? 'var(--t1)' : 'none'} stroke="var(--t1)" strokeWidth="1.3" /><text x={X(at) + 11} y={Y(0) + 4} style={{ fill: 'var(--t2)', fontSize: 10.5 }}>{t.phase === 'done' ? 'Aceptada' : 'Espera tu permiso'} T-{t.id}</text></g>)}
          {runs.map((x) => { const { id, r } = x; const px = X(r.startedMs), py = Y(laneIdx(x)); const w = Math.max(10, X(r.startedMs + (r.durationMs ?? now - r.startedMs)) - px); const on = id === current; const t = taskOf(id);
            return <g key={r.id} role="button" tabIndex={0} aria-label={`T-${id} ${t?.title ?? ''} · ${r.outcome}`} onClick={() => select(id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(id); } }} style={{ cursor: 'pointer' }}>
              <rect x={px} y={py - 6} width={w} height={12} rx={6} fill={r.error ? 'var(--danger)' : 'var(--t1)'} fillOpacity={on ? .95 : .55} stroke="var(--t1)" strokeOpacity={on ? 1 : 0} />
              <text x={px} y={py - 11} style={{ fill: on ? 'var(--t1)' : 'var(--t2)', fontSize: 10.5, fontWeight: on ? 600 : 400 }}>T-{id} {(t?.title ?? '').slice(0, 30)}</text>
              <title>T-{id} · {r.outcome}{r.durationMs ? ` · ${Math.round(r.durationMs / 1000)} s` : ''}</title></g>; })}
          {log.map((c, i) => { const at = Date.parse(c.date); if (!Number.isFinite(at)) return null; return <g key={c.hash}><circle cx={X(at)} cy={Y(rows.length - 1)} r={i === 0 ? 4.5 : 3.2} fill={i === 0 ? 'var(--t1)' : 'var(--content)'} stroke="var(--t1)" strokeWidth="1.2" /><title>{c.hash.slice(0, 7)} · {c.subject}</title></g>; })}
          <path d={`M${LW} ${Y(rows.length - 1)}H${W - 16}`} stroke="var(--t1)" strokeOpacity=".5" />
          <path d={`M${X(now)} ${TOP - 12}V${H - 16}`} stroke="var(--t1)" strokeDasharray="3 3" /><rect x={X(now) - 20} y={TOP - 34} width={40} height={16} rx={8} fill="var(--t1)" /><text x={X(now)} y={TOP - 23} textAnchor="middle" style={{ fill: 'var(--ink)', fontSize: 10.5, fontFamily: 'var(--mono)' }}>{new Date(now).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}</text>
        </svg>
      </div>
      <div className="cl-flow-bar" role="toolbar" aria-label="Escala del flujo">
        {([['Ajustar', 1], ['100 %', 1.5], ['150 %', 2.25]] as const).map(([l, z]) => <button key={l} className={`cl-btn cl-sm ${zoom === z ? '' : 'cl-ghost'}`} aria-pressed={zoom === z} onClick={() => setZoom(z)}>{l}</button>)}
        <button className="cl-btn cl-sm cl-ghost" onClick={goNow}>Ir a ahora</button>
        <span className="cl-grow" />
        <span className="cl-flow-key"><StateShape st="run" /> En marcha</span><span className="cl-flow-key"><StateShape st="perm" /> Te espera</span><span className="cl-flow-key"><StateShape st="block" /> Bloqueada</span><span className="cl-flow-key"><StateShape st="done" /> Cerrada</span>
      </div>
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
