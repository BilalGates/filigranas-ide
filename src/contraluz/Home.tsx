import { useEffect, useRef, useState } from 'react';
import { pushOperationalError, useNotifications, notificationCenter } from '../trama/notifications';
import { api, type HomeActivityItem, type RecentSession, type Session } from '../ipc';
import { Icon, PLogo, StateShape } from './kit';
import { projectName, type Core } from './core';
import { rng } from './ambient';
import { providerName, sessionShape, sessionTitle } from './Workbench';

const NUM = ['Una decisión', 'Dos decisiones', 'Tres decisiones', 'Cuatro decisiones', 'Cinco decisiones'];
const fmtTime = (ms: number) => new Date(ms).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });

/** Lámina I: un hilo por sesión del proyecto; los nudos son decisiones pendientes. */
function drawPlate(c: HTMLCanvasElement, dark: boolean, list: Session[], name: string) {
  const dpr = Math.min(2, devicePixelRatio || 1), w = 380, h = 330;
  c.width = w * dpr; c.height = h * dpr; c.style.width = '100%'; c.style.aspectRatio = `${w}/${h}`;
  const g = c.getContext('2d'); if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const ink = dark ? '238,234,228' : '34,33,31'; const paper = dark ? '#26272a' : '#F6F3EE';
  g.fillStyle = paper; g.fillRect(0, 0, w, h);
  g.lineWidth = .55;
  for (let k = -h; k < w; k += 3.2) { const d = (k + h) / (w + h); if (d < .42) continue; g.strokeStyle = `rgba(${ink},${Math.min(.22, (d - .42) * .5)})`; g.beginPath(); g.moveTo(k, h); g.lineTo(k + h, 0); g.stroke(); }
  g.strokeStyle = `rgba(${ink},.7)`; g.lineWidth = 1.2; g.strokeRect(22, 30, w - 44, h - 70);
  g.lineWidth = 3; g.beginPath(); g.moveTo(14, 30); g.lineTo(w - 14, 30); g.moveTo(14, h - 40); g.lineTo(w - 14, h - 40); g.stroke();
  g.lineWidth = .6; for (let x = 30; x < w - 26; x += 8) { g.strokeStyle = `rgba(${ink},.32)`; g.beginPath(); g.moveTo(x, 30); g.lineTo(x, h - 40); g.stroke(); }
  const knots: [number, number][] = []; const r = rng(31);
  list.forEach((s, i) => {
    const st = sessionShape(s); const y0 = 52 + i * ((h - 110) / Math.max(1, list.length - 1)); const amp = 5 + r() * 9; const ph = r() * 6;
    const f = (x: number) => y0 + Math.sin(x * .035 + ph) * amp;
    const run = st === 'run', wait = st === 'perm';
    const end = run ? w * 0.55 + r() * w * .3 : (st === 'idle' || st === 'done') ? w - 26 : w * 0.4 + r() * w * .4;
    for (let x0 = 26; x0 < end; x0 += 8) {
      const over = ((x0 / 8 | 0) + i) % 2 === 0;
      g.beginPath(); for (let x = x0; x <= Math.min(x0 + 8, end); x += 2) { if (x === x0) g.moveTo(x, f(x)); else g.lineTo(x, f(x)); }
      g.strokeStyle = `rgba(0,0,0,${dark ? .5 : .12})`; g.lineWidth = run ? 3.2 : 2.2; g.save(); g.translate(.6, 1.2); g.stroke(); g.restore();
      g.strokeStyle = `rgba(${ink},${over ? (run ? .95 : .72) : .42})`; g.lineWidth = run ? 2.4 : 1.6; g.stroke();
    }
    if (run) { const x = end, y = f(end); g.fillStyle = `rgba(${ink},.9)`; g.beginPath(); g.ellipse(x + 9, y, 11, 3.4, 0, 0, 6.283); g.fill(); g.fillStyle = paper; g.beginPath(); g.ellipse(x + 9, y, 5, 1.2, 0, 0, 6.283); g.fill(); }
    if (wait) knots.push([end, f(end)]);
    if (st === 'pause' || st === 'block') { g.strokeStyle = `rgba(${ink},.8)`; g.lineWidth = 1.2; g.beginPath(); g.moveTo(end + 4, f(end) - 5); g.lineTo(end + 10, f(end) + 5); g.stroke(); }
  });
  knots.forEach(([x, y]) => { g.fillStyle = `rgba(${ink},1)`; g.beginPath(); g.arc(x, y, 4.2, 0, 6.283); g.fill(); g.strokeStyle = `rgba(${ink},.8)`; g.lineWidth = .8; g.beginPath(); g.arc(x, y, 8, 0, 6.283); g.stroke(); });
  for (let y = 36; y < 120; y += 6) for (let x = 28; x < 150; x += 6) { const d = Math.hypot(x - 28, y - 36) / 140; if (d > 1) continue; g.fillStyle = dark ? `rgba(255,252,245,${.10 * (1 - d)})` : `rgba(255,255,255,${.7 * (1 - d)})`; g.beginPath(); g.arc(x, y, 2.4 * (1 - d), 0, 6.283); g.fill(); }
  g.fillStyle = `rgba(${ink},.75)`; g.font = 'italic 11px "Instrument Serif", Georgia, serif'; g.fillText(`fig. 1 — telar de ${name}`, 24, h - 18);
  g.textAlign = 'right'; g.fillText(`${list.length} ${list.length === 1 ? 'pasada' : 'pasadas'} · ${knots.length} ${knots.length === 1 ? 'nudo' : 'nudos'}`, w - 24, h - 18);
}

/** Inicio: cuaderno de trama con el estado real del espacio de trabajo. */
export default function Home({ core, dark, go, reweave }: { core: Core; dark: boolean; go: (dest: 'workbench') => void; reweave: () => void }) {
  const [recent, setRecent] = useState<RecentSession[]>([]);
  const [events, setEvents] = useState<HomeActivityItem[]>([]);
  const [now, setNow] = useState(() => new Date());
  const notes = useNotifications();
  const unread = notes.entries.filter((n) => !n.read && (n.level === 'error' || n.level === 'action' || n.level === 'warning'));
  const plate = useRef<HTMLCanvasElement>(null);
  const pathsKey = core.paths.join('\n');
  useEffect(() => {
    if (!core.paths.length) return;
    api.recentSessions(core.paths, 6).then(setRecent, () => setRecent([]));
    api.homeActivity(core.paths, 4).then(setEvents, () => setEvents([]));
  }, [pathsKey, core.catalog]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = window.setInterval(() => setNow(new Date()), 30_000); return () => window.clearInterval(t); }, []);

  const name = projectName(core.project, core.ws);
  const running = core.catalog.filter((s) => sessionShape(s) === 'run');
  const waiting = core.catalog.filter((s) => sessionShape(s) === 'perm');
  const here = waiting.filter((s) => s.project === core.project);
  const deck = here.length ? `${NUM[here.length - 1] ?? here.length + ' decisiones'} ${here.length === 1 ? 'te espera' : 'te esperan'}` : 'Nada te espera';
  const lead = recent[0] ?? null;
  const leadSession = lead?.sessionId != null ? core.catalog.find((s) => s.id === lead.sessionId) ?? null : null;
  const list = core.projectSessions;
  useEffect(() => { if (plate.current) drawPlate(plate.current, dark, list, name); }, [dark, list, name]);

  const start = new Date(now.getFullYear(), 0, 0);
  const issue = Math.floor((now.getTime() - start.getTime()) / 86_400_000);
  const date = now.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const open = (s: { project: string; sessionId: number | null }) => {
    core.select(s.sessionId != null ? { kind: 'session', sessionId: s.sessionId, project: s.project } : { kind: 'pm', project: s.project });
    go('workbench');
  };
  const byProject = waiting.reduce<Record<string, Session[]>>((m, s) => ((m[s.project] ??= []).push(s), m), {});

  return (
    <div className="home4">
      <div className="h4-in">
        <header className="masthead">
          <div className="mh-top"><span>Cuaderno de trama · nº {issue}</span><span className="mh-c">{date[0].toUpperCase() + date.slice(1)}</span><span className="cl-num">{fmtTime(now.getTime())} · {running.length} {running.length === 1 ? 'lanzadera' : 'lanzaderas'} en marcha</span></div>
          <h1 className="mh-title" title="Doble clic: otro tejido" onDoubleClick={reweave}><span>filigranas</span>
            <svg className="mh-thread back" viewBox="0 0 1000 120" preserveAspectRatio="none" aria-hidden="true"><path className="cl-mt" d="M-10 80C150 60 330 92 500 74S830 58 1010 76" /></svg>
            <svg className="mh-thread front" viewBox="0 0 1000 120" preserveAspectRatio="none" aria-hidden="true"><path className="mt-s" d="M-10 80C150 60 330 92 500 74S830 58 1010 76" /><path className="cl-mt" d="M-10 80C150 60 330 92 500 74S830 58 1010 76" /><path className="mt-l" d="M-10 80C150 60 330 92 500 74S830 58 1010 76" /><circle className="mt-k" cx="502" cy="74" r="4.5" /></svg>
          </h1>
          <div className="mh-rule"><span>Trabajo continuo</span><i /><span>{deck} en {name}</span></div>
        </header>
        <div className="h4-grid">
          <article className="h4-lead">
            {lead ? <>
              <div className="kicker"><StateShape st={lead.running ? 'run' : lead.paused ? 'pause' : 'idle'} /> Continúa donde lo dejaste · {fmtTime(lead.lastActiveMs)}</div>
              <h2>{leadSession ? sessionTitle(leadSession) : lead.isPm ? 'Project Manager' : lead.name}</h2>
              {lead.task && <p className="stand">«{lead.task}»</p>}
              <div className="row-meta"><span><PLogo p={lead.engine} /> {providerName(lead.engine)}</span>{lead.branch && <span><Icon n="branch" /> {lead.branch}</span>}<span>{projectName(lead.project, core.ws)}</span></div>
              <div className="lead-go"><button className="key cl-big cl-primary" onClick={() => open(lead)}>Continuar <span className="cl-kbd">↩</span></button><span className="lead-note">La conversación, sus terminales y Hilos vuelven tal como estaban.</span></div>
            </> : <>
              <div className="kicker"><StateShape st="idle" /> Aún no hay trabajo reciente</div>
              <h2>Empieza en {name}</h2>
              <div className="lead-go"><button className="key cl-big cl-primary" onClick={() => go('workbench')}>Abrir Workbench <span className="cl-kbd">↩</span></button></div>
            </>}
            {events.length > 0 && <div className="since"><h3>Mientras no mirabas</h3>{events.map((e) => <div key={e.id} className="since-r"><span className="cl-num">{fmtTime(e.timestampMs)}</span><span>{e.title}{e.detail ? ` · ${e.detail}` : ''}</span></div>)}</div>}
          </article>
          <figure className="h4-plate">
            <canvas ref={plate} width={380} height={330} aria-label={`Lámina: cada hilo es una sesión de ${name}; los nudos son decisiones pendientes`} />
            <figcaption><b>Lámina I.</b> El telar de hoy. Cada hilo es una sesión; los nudos, lo que espera tu decisión.</figcaption>
          </figure>
          <aside className="h4-wait" aria-label="Te esperan">
            <h3>Te esperan <span className="cl-num">{waiting.length + unread.length}</span></h3>
            {waiting.length ? Object.entries(byProject).map(([p, items]) => (
              <div key={p}><div className="grp-label">{projectName(p, core.ws)}</div>
                {items.map((s) => <button key={s.id} className="drow" onClick={() => open({ project: s.project, sessionId: s.id })}><StateShape st="perm" /><span className="cl-tx"><b>{sessionTitle(s)} espera tu permiso</b><span>{providerName(s.engine)}</span></span><Icon n="chev" /></button>)}
              </div>
            )) : (unread.length ? null : <p className="cl-muted">Nada requiere tu intervención.</p>)}
            {unread.length > 0 && <div><div className="cl-grp-label">Avisos</div>
              {unread.slice(0, 5).map((n) => <button key={n.id} className="drow" onClick={() => notificationCenter.markRead(n.id)}><StateShape st={n.level === 'error' ? 'fail' : 'perm'} /><span className="cl-tx"><b>{n.title}</b><span>{n.summary}</span></span><Icon n="check" /></button>)}</div>}
          </aside>
        </div>
        <div className="h4-cols">
          <section aria-label="En el telar"><h3>En el telar</h3>
            {list.slice(0, 5).map((s) => (
              <button key={s.id} className="loom-r" onClick={() => open({ project: s.project, sessionId: s.id })}>
                <span className={`medal ${sessionShape(s) === 'run' ? 'm-run' : ''}`} style={{ '--mz': '22px' } as React.CSSProperties} aria-hidden="true"><span className="m-face"><i>{({ claude: 'C', codex: 'Cx', agy: 'G' } as Record<string, string>)[s.engine] ?? '·'}</i></span>{sessionShape(s) === 'run' && <span className="m-orbit" />}</span>
                <span className="cl-tx"><b>{sessionTitle(s)}</b><span>{providerName(s.engine)}</span></span><StateShape st={sessionShape(s)} />
              </button>
            ))}
            {!list.length && <p className="cl-muted">Ningún hilo en {name}.</p>}
          </section>
          <section aria-label="Proyectos"><h3>Proyectos</h3>
            {core.projects.map((p) => (
              <div key={p.path} className="cl-prow" role="button" tabIndex={0} aria-label={`Abrir ${p.name}`} onClick={() => { core.selectProject(p.path); go('workbench'); }}
                onKeyDown={(e) => { if (e.key === 'Enter') { core.selectProject(p.path); go('workbench'); } }}>
                <span className="pmark"><Icon n="folder" /></span><span className="cl-tx"><b>{p.name}</b><span className="cl-mono">{p.path}</span></span>
                <span className="ps">{core.catalog.filter((s) => s.project === p.path).length} sesiones</span>
                <button className="ib" aria-label={`Archivar ${p.name}`} title="Archivar (se puede recuperar)" onClick={(e) => { e.stopPropagation();
                  if (window.confirm(`¿Archivar «${p.name}»? No se borra nada y puedes recuperarlo.`)) api.setArchived(p.path, true).then(core.setWs, (err) => pushOperationalError(String(err))); }}><Icon n="archive" /></button>
              </div>
            ))}
            <div className="home-actions">
              <button className="key" onClick={() => { const name = window.prompt('Nombre del proyecto nuevo'); if (name?.trim()) api.createProject(name.trim()).then(core.setWs, (err) => pushOperationalError(String(err))); }}><Icon n="plus" /> Nuevo proyecto…</button>
            </div>
          </section>
        </div>
        <footer className="h4-colophon"><span>Compuesto en grafito sobre papel mineral</span><i /><span>Contraluz · experimental</span></footer>
      </div>
    </div>
  );
}
