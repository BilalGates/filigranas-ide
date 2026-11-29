import { useEffect, useMemo, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import Diff from '../Diff';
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
  const [rep, setRep] = useState<'lista' | 'crono'>('lista');
  const [cview, setCview] = useState<'archivos' | 'historial'>('archivos');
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
          ? <Seg name="Representación" val={rep} on={setRep} opts={[['lista', 'Lista'], ['crono', 'Cronología']]} />
          : <Seg name="Representación" val={cview} on={setCview} opts={[['archivos', 'Archivos'], ['historial', 'Historial']]} />}
      </div>
      {view === 'trabajo' ? (
        <div className="cl-split">
          <div className="cl-pane cl-list" id="worklist">
            {!flow && <div className="skeleton" style={{ width: '60%', margin: 12 }} />}
            {flow && !list.length && <div className="cl-empty" style={{ padding: 24 }}><p>Este proyecto aún no tiene tareas. El Project Manager las propone desde el Workbench.</p></div>}
            {rep === 'lista' ? (['Requiere intervención', 'En curso', 'En espera', 'Cerradas'] as Group[]).map((g) => {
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

function Changes({ core, cview }: { core: Core; cview: 'archivos' | 'historial' }) {
  const project = core.project!;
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
            ? (changes ?? []).map((c) => <button key={c.path} className={`task ${selected?.path === c.path ? 'cl-sel' : ''}`} onClick={() => setSel(c.path)}>
              <span className="id cl-mono">{c.status}</span><span className="tt">{c.path.split('/').pop()}<small>{c.path}</small></span><span className="cl-stt cl-num">{c.adds != null ? `+${c.adds} −${c.dels ?? 0}` : ''}</span></button>)
            : (log ?? []).map((r) => <div key={r.hash} className="task"><span className="id cl-mono">{r.hash.slice(0, 7)}</span><span className="tt">{r.subject}<small>{r.author} · {r.date}</small></span>{r.refs && <span className="cl-stt">{r.refs}</span>}</div>)}
          {cview === 'archivos' && changes?.length === 0 && <div className="cl-empty" style={{ padding: 24 }}><p>Sin cambios en el árbol de trabajo.</p></div>}
        </div>
        <div className="cl-pane detail cl-review-diff">{cview === 'archivos' && selected && <Diff project={project} change={selected} />}</div>
      </div>
    </>
  );
}
