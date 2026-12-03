// Inicio con datos reales. El marcado es el de `renderHome` del Artifact
// (versión final, IV.2); solo cambian los textos de ejemplo por los del
// núcleo: el resumen de cada proyecto, las sesiones recientes y la actividad.
import { listen } from '@tauri-apps/api/event';
import { api, sessions as sesionesApi, type HomeActivityItem, type HomeSummary, type RecentSession } from '../ipc';
import { permissionJournal } from '../permissionJournal';
import { pintarPronto } from './ciclo';
import { M, alCambiarModelo, base, cuando, esPm, idPm, idSesion, numSesion, sesionCore } from './modelo';

const H = {
  resumen: new Map<string, HomeSummary>(),
  recientes: [] as RecentSession[],
  actividad: [] as HomeActivityItem[],
  /** Última respuesta de cada sesión, para la cita del artículo principal. */
  cita: new Map<string, string>(),
};

// ── Fechas como las escribe el Artifact ─────────────────────────────────

const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const dos = (n: number) => String(n).padStart(2, '0');

export function fechaLarga(d = new Date()) { return `${DIAS[d.getDay()]}, ${d.getDate()} de ${MESES[d.getMonth()]} de ${d.getFullYear()}`; }
export function diaDelAno(d = new Date()) { return Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(d.getFullYear(), 0, 1).getTime()) / 86400000) + 1; }

/** «hace 12 min», «hace 3 h», «ayer, 18:40», «hace 6 días». */
export function hace(ms: number | null | undefined, ahora = Date.now()): string {
  if (!ms) return '';
  const min = Math.floor((ahora - ms) / 60000);
  if (min < 1) return 'ahora';
  if (min < 60) return `hace ${min} min`;
  const d = new Date(ms); const h = new Date(ahora);
  const dias = Math.round((new Date(h.getFullYear(), h.getMonth(), h.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000);
  if (dias === 0) return `hace ${Math.floor(min / 60)} h`;
  if (dias === 1) return `ayer, ${dos(d.getHours())}:${dos(d.getMinutes())}`;
  return `hace ${dias} días`;
}

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;
const nombreProyecto = (pid: string) => PROJECTS.find((p) => p.id === pid)?.name ?? '';
const idDeReciente = (r: RecentSession) => {
  const pid = M.pid.get(r.project); if (!pid) return null;
  if (r.isPm) return idPm(pid);
  return r.sessionId != null ? idSesion(r.sessionId) : null;
};

/** Permisos sin contestar de una sesión: los montados y los del diario. */
function permisosDe(sid: string): any[] {
  const vivos = Object.values(S.perms as Record<string, any>).filter((p) => p.session === sid && p.state === 'pending');
  if (vivos.length) return vivos;
  const n = numSesion(sid) ?? sesionCore(sid)?.id ?? null;
  return n != null ? permissionJournal.pending(n) : [];
}

// ── Sesión principal: la última en la que trabajaste ────────────────────

function sesionPrincipal(): string | null {
  for (const r of H.recientes) {
    if (r.closed) continue;
    const id = idDeReciente(r);
    if (id && S.sessions[id] && !S.archived[id]) return id;
  }
  const pm = PROJECTS[0] ? idPm(PROJECTS[0].id) : null;
  return pm && S.sessions[pm] ? pm : null;
}

async function cargarCita(sid: string) {
  if (H.cita.has(sid)) return;
  H.cita.set(sid, '');
  const n = esPm(sid) ? sesionCore(sid)?.id : numSesion(sid);
  if (n == null) return;
  try {
    const texto = (await sesionesApi.result(n)) ?? '';
    const llano = texto.replace(/```[\s\S]*?```/g, ' ').replace(/[#*_`>|-]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!llano) return;
    H.cita.set(sid, llano.length > 150 ? `${llano.slice(0, 150).replace(/\s+\S*$/, '')}…` : llano);
    if (S.dest === 'home') pintarPronto();
  } catch { /* sin resultado todavía */ }
}

// ── Te esperan ──────────────────────────────────────────────────────────

function atencion() {
  const a: any[] = [];
  const vistas = new Set<string>();
  for (const s of Object.values(S.sessions as Record<string, any>)) {
    if (S.archived[s.id]) continue;
    const st = window.sessState(s);
    const proj = nombreProyecto(s.project);
    if (st === 'perm') {
      const ps = permisosDe(s.id); const p = ps[0];
      const quien = PROVIDERS[s.provider]?.name ?? 'El agente';
      const t = p?.verb ? `${quien} solicita ${p.verb}` : ps.length > 1 ? `${quien} espera ${ps.length} permisos` : `${quien} espera tu permiso`;
      a.push({ proj, icon: 'lock', t, s: s.title, act: 'session', id: s.id });
      vistas.add(s.id);
    } else if (st === 'pause' && s.paused && !window.sessionArchived?.(s.id)) {
      a.push({ proj, icon: 'pause', t: `${s.title} · pausada`, s: s.paused, act: 'session', id: s.id });
    }
  }
  for (const p of PROJECTS) {
    const r = H.resumen.get(p.ruta); if (!r) continue;
    for (const t of r.tasks.filter((x) => x.status === 'review')) {
      a.push({ proj: p.name, icon: 'review', t: `Ejecución terminada. T-${t.id} espera revisión.`, s: t.title, act: 'task', id: `T-${t.id}` });
    }
    if (r.ci?.checksState === 'failure') {
      a.push({ proj: p.name, icon: 'warn', t: `CI falló en #${r.ci.number}`, s: `CI rojo en #${r.ci.number}`, act: 'openproj', id: p.id });
    }
  }
  return a;
}

// ── Proyectos: rama, estado y última actividad ─────────────────────────

function aplicarProyectos() {
  for (const p of PROJECTS) {
    const r = H.resumen.get(p.ruta);
    const ses = Object.values(S.sessions as Record<string, any>).filter((s) => s.project === p.id && !S.archived[s.id]);
    const permisos = ses.reduce((n, s) => n + (window.sessState(s) === 'perm' ? Math.max(1, permisosDe(s.id).length) : 0), 0);
    const marcha = ses.filter((s) => window.sessState(s) === 'run').length;
    const revisiones = r?.tasks.filter((t) => t.status === 'review').length ?? 0;
    const partes: string[] = [];
    if (r?.ci?.checksState === 'failure') partes.push(`CI falló en #${r.ci.number}`);
    if (permisos) partes.push(plural(permisos, 'permiso', 'permisos'));
    if (revisiones) partes.push(plural(revisiones, 'revisión', 'revisiones'));
    if (marcha) partes.push(`${marcha} en marcha`);
    if (r) p.branch = r.branch;
    p.state = partes.join(' · ') || (r && !r.branch ? 'Sin repositorio Git' : ses.some((s) => s.kind !== 'pm') ? 'Al día' : 'Sin sesiones');
    p.stale = r?.ci?.checksState === 'failure' || undefined;
    const ultima = H.recientes.filter((x) => x.project === p.ruta).reduce((m, x) => Math.max(m, x.lastActiveMs), 0);
    p.last = hace(ultima);
  }
  for (const rec of H.recientes) {
    const id = idDeReciente(rec); const s = id ? S.sessions[id] : null; if (!s) continue;
    s.last = cuando(rec.lastActiveMs);
    const r = rec.lastOutcome ? RESULTADO[rec.lastOutcome] : null;
    if (r) s.result = r;
  }
}

/** Resultado de la última ejecución, en las palabras del Artifact. */
const RESULTADO: Record<string, string> = {
  completed: 'Terminado', failed: 'Ejecución fallida', interrupted: 'Interrumpida', cancelled: 'Cancelada', canceled: 'Cancelada',
};

// ── Carga ──────────────────────────────────────────────────────────────

let cargando: Promise<void> | null = null;
let otra = false;
export function cargarInicio(): Promise<void> {
  if (cargando) { otra = true; return cargando; }
  cargando = (async () => {
    const rutas = PROJECTS.map((p) => p.ruta as string);
    if (!rutas.length) { H.resumen.clear(); H.recientes = []; H.actividad = []; return; }
    const [res, rec, act] = await Promise.allSettled([api.homeSummary(rutas, null), api.recentSessions(rutas, 24), api.homeActivity(rutas, 18)]);
    if (res.status === 'fulfilled') H.resumen = new Map(res.value.map((x) => [x.path, x]));
    if (rec.status === 'fulfilled') H.recientes = rec.value.slice().sort((a, b) => b.lastActiveMs - a.lastActiveMs);
    if (act.status === 'fulfilled') H.actividad = act.value.slice().sort((a, b) => b.timestampMs - a.timestampMs);
    aplicarProyectos();
  })().finally(() => {
    cargando = null;
    if (S.dest === 'home') pintarPronto();
    if (otra) { otra = false; void cargarInicio(); }
  });
  return cargando;
}

// ── Sustituciones en el Artifact ───────────────────────────────────────

export function montarInicio() {
  window.attention = atencion;

  ACT.continue = () => {
    const id = sesionPrincipal(); if (!id) { if (PROJECTS[0]) window.openProject(PROJECTS[0].id); return; }
    S.project = S.sessions[id].project; S._flashRow = id; S._focus = '#composer'; window.selectSession(id);
  };

  // Sin sesión recordada, el proyecto se abre en su Project Manager.
  window.openProject = function openProject(id: string, dest = 'workbench') {
    S.project = id; const ses = S.lastSession[id] && S.sessions[S.lastSession[id]] ? S.lastSession[id] : idPm(id);
    S._flashRow = ses; S.session = S.sessions[ses] ? ses : null; S._focus = dest === 'workbench' ? '#composer' : null; go(dest);
  };

  window.hiloVerb = function hiloVerb(s: any) {
    const st = window.sessState(s);
    if (S.hilos.pending[s.id] === 'pausing') return 'Pausando… espera acuse';
    if (S.hilos.pending[s.id] === 'resuming') return 'Retomando… espera acuse';
    if (st === 'perm') { const p = permisosDe(s.id)[0]; return p?.verb ? `Espera tu permiso · ${p.verb}` : 'Espera tu permiso'; }
    if (st === 'run') return 'En ejecución';
    if (st === 'block') return 'Bloqueada';
    if (st === 'pause') return s.paused || 'Pausado';
    if (st === 'fail') return 'Ejecución fallida';
    if (s.result) return s.result;
    if (st === 'done') return 'Terminado';
    return 'Inactivo';
  };

  window.renderHome = renderHome;
  window.drawPlate = drawPlate;

  alCambiarModelo(() => { void cargarInicio(); });
  void listen('tasks-changed', () => { void cargarInicio(); }).catch(() => {});
}

function renderHome() {
  const { medal, stateShape, hiloRoots, hiloLead, hiloVerb, sessState } = window;
  const a = atencion();
  const sid = sesionPrincipal();
  const s = sid ? S.sessions[sid] : null;
  const draft = sid ? S.drafts[sid] : null;
  const foco = s?.project ?? S.project ?? PROJECTS[0]?.id ?? null;
  const focoNombre = foco ? nombreProyecto(foco) : '';
  const fil = a.filter((x) => x.proj === focoNombre);
  const running = Object.values(S.sessions as Record<string, any>).filter((x) => sessState(x) === 'run');
  const roots = foco ? hiloRoots(foco) : [];
  const ev = H.actividad.slice(0, 4).map((x) => [cuando(x.timestampMs), x.detail ? `${x.title} · ${x.detail}` : x.title]);
  if (sid) void cargarCita(sid);
  const cita = sid ? H.cita.get(sid) : '';
  const ahora = new Date();
  const deck = fil.length ? `${['Una decisión', 'Dos decisiones', 'Tres decisiones', 'Cuatro decisiones'][fil.length - 1] || fil.length + ' decisiones'} ${fil.length === 1 ? 'te espera' : 'te esperan'}` : 'Nada te espera';
  const p = s ? PROVIDERS[s.provider] : null;
  const modelo = s && p ? (p.models.find((m: any) => m.id === s.model) || {}).n : '';
  const lead = s ? `
          <div class="kicker">${stateShape(S.streams[s.id] ? 'run' : 'idle')} Continúa donde lo dejaste${s.last ? ` · ${esc(s.last)}` : ''}${draft ? ' · borrador sin enviar' : ''}</div>
          <h2>${esc(s.kind === 'pm' ? `Project Manager · ${focoNombre}` : s.title)}</h2>
          ${cita ? `<p class="stand">«${esc(cita)}»</p>` : ''}
          <div class="row-meta"><span>${plogo(s.provider)} ${esc(p?.name ?? '')}${modelo ? ` · ${esc(modelo)}` : ''}</span>${s.branch ? `<span>${icon('branch')} ${esc(s.branch)}</span>` : ''}<span>${esc(s.wt || '')}</span></div>
          <div class="lead-go"><button class="continue-action" data-act="continue" data-fid="continue"><span>Continuar</span><span class="continue-arrow" aria-hidden="true">→</span></button><span class="lead-note">La conversación, sus terminales y Hilos vuelven tal como estaban.</span></div>` : `
          <div class="kicker">${stateShape('idle')} Todavía no hay conversaciones</div>
          <h2>Empieza por un proyecto</h2>
          <p class="stand">Abre un proyecto y escribe a su Project Manager: él reparte el trabajo en sesiones.</p>
          <div class="lead-go"><button class="continue-action" data-act="continue" data-fid="continue"><span>Empezar</span><span class="continue-arrow" aria-hidden="true">→</span></button></div>`;
  return `<div class="home4" data-scroll="home">
    <div class="h4-in">
      <header class="masthead">
        <div class="mh-top"><span>Cuaderno de trama · nº ${diaDelAno(ahora)}</span><span class="mh-c">${fechaLarga(ahora)}</span><span class="num">${dos(ahora.getHours())}:${dos(ahora.getMinutes())} · ${running.length} ${running.length === 1 ? 'lanzadera' : 'lanzaderas'} en marcha</span></div>
        <h1 class="mh-title" data-act="reweave" title="Doble clic: otro tejido"><span>filigranas</span><svg class="mh-thread back" viewBox="0 0 1000 120" preserveAspectRatio="none" aria-hidden="true"><path class="mt" d="M-10 80C150 60 330 92 500 74S830 58 1010 76"/></svg><svg class="mh-thread front" viewBox="0 0 1000 120" preserveAspectRatio="none" aria-hidden="true"><path class="mt-s" d="M-10 80C150 60 330 92 500 74S830 58 1010 76"/><path class="mt" d="M-10 80C150 60 330 92 500 74S830 58 1010 76"/><path class="mt-l" d="M-10 80C150 60 330 92 500 74S830 58 1010 76"/><circle class="mt-k" cx="502" cy="74" r="4.5"/></svg></h1>
        <div class="mh-rule"><span>Trabajo continuo</span><i></i><span>${esc(deck)}${focoNombre ? ` en ${esc(focoNombre)}` : ''}</span></div>
      </header>
      <div class="h4-grid">
        <article class="h4-lead">${lead}
          <div class="since"><h3>Mientras no mirabas</h3>${ev.map(([tm, txt]) => `<div class="since-r"><span class="num">${esc(tm)}</span><span>${esc(txt)}</span></div>`).join('') || '<p class="muted">Sin novedades desde tu última visita.</p>'}</div>
        </article>
        <figure class="h4-plate">
          <canvas id="h4plate" width="380" height="330" aria-label="Lámina: cada hilo es una sesión de ${esc(focoNombre)}; los nudos son decisiones pendientes"></canvas>
          <figcaption><b>Lámina I.</b> El telar de ${ahora.getHours() >= 20 || ahora.getHours() < 6 ? 'esta noche' : 'hoy'}. Cada hilo es una sesión; los nudos, lo que espera tu decisión.</figcaption>
        </figure>
        <aside class="h4-wait" aria-label="Te esperan">
          <h3>Te esperan <span class="num">${a.length}</span></h3>
          ${Object.entries(a.reduce((m: Record<string, any[]>, x) => ((m[x.proj] = m[x.proj] || []).push(x), m), {})).map(([pn, items]) => `<div class="grp-label">${esc(pn)}</div>${items.map((x) => `<button class="drow" data-act="${x.act}" data-id="${x.id}">${stateShape(x.icon === 'lock' ? 'perm' : x.icon === 'warn' ? 'fail' : x.icon === 'pause' ? 'pause' : x.icon === 'pr' ? 'block' : 'done')}<span class="tx"><b>${esc(x.t)}</b><span>${esc(x.s)}</span></span>${icon('chev')}</button>`).join('')}`).join('') || '<p class="muted">Nada requiere tu intervención.</p>'}
        </aside>
      </div>
      <div class="h4-cols">
        <section aria-label="En el telar"><h3>En el telar</h3>
          ${roots.slice(0, 5).map((r: any) => { const l = hiloLead(r); const st = sessState(l); return `<button class="loom-r" data-act="session" data-id="${r.id}">${medal(l.provider, st === 'run' ? 'run' : null, 22)}<span class="tx"><b>${esc(r.title)}</b><span>${esc(hiloVerb(l))}</span></span>${stateShape(st)}</button>`; }).join('') || '<p class="muted">Ninguna sesión en este proyecto.</p>'}
        </section>
        <section aria-label="Proyectos"><h3>Proyectos</h3>
          ${PROJECTS.concat(S.extraProjects).map((p: any) => `<div class="prow" data-act="openproj" data-id="${p.id}" data-ctx="project" role="button" tabindex="0" aria-label="Abrir ${esc(p.name)}"><span class="pmark">${p.stale ? stateShape('fail') : p.branch ? icon('branch') : icon('folder')}</span><span class="tx"><b>${esc(p.name)}</b><span class="mono">${esc(p.path)}</span></span><span class="ps">${esc(p.state)}<i>${esc(p.last)}</i></span></div>`).join('')}
          <div class="home-actions"><button class="key" data-act="openfolder">${icon('folder')} Abrir carpeta…</button><button class="key" data-act="clone">${icon('branch')} Clonar…</button></div>
        </section>
        <section aria-label="Artefactos"><h3>Artefactos</h3><div class="h4-arts">${ARTIFACTS.slice(0, 3).map((x: any) => window.artCard(x)).join('')}</div>${ARTIFACTS.length ? '' : '<p class="muted">Los planes de trabajo y las capturas de Studio aparecerán aquí.</p>'}</section>
      </div>
      <footer class="h4-colophon"><span>Compuesto en grafito sobre papel mineral</span><i></i><span>${plural(PROJECTS.length, 'proyecto', 'proyectos')} · ${plural(M.catalogo.length, 'sesión', 'sesiones')}</span></footer>
    </div>
  </div>`;
}

// Lámina I: el dibujo del Artifact con las sesiones del proyecto en foco.
function drawPlate() {
  const { isDark, rng, sessState } = window;
  const c = document.querySelector<HTMLCanvasElement>('#h4plate'); if (!c) return;
  const sid = sesionPrincipal();
  const foco = (sid ? S.sessions[sid]?.project : null) ?? S.project ?? PROJECTS[0]?.id;
  const nombre = foco ? nombreProyecto(foco) : '';
  const dpr = Math.min(2, devicePixelRatio || 1), w = 380, h = 330;
  c.width = w * dpr; c.height = h * dpr; c.style.width = '100%'; c.style.aspectRatio = `${w}/${h}`;
  const g = c.getContext('2d')!; g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const dark = isDark(); const ink = dark ? '238,234,228' : '34,33,31'; const paper = dark ? '#26272a' : '#F6F3EE';
  g.fillStyle = paper; g.fillRect(0, 0, w, h);
  g.lineWidth = .55;
  for (let k = -h; k < w; k += 3.2) { const d = (k + h) / (w + h); if (d < .42) continue;
    g.strokeStyle = `rgba(${ink},${Math.min(.22, (d - .42) * .5)})`; g.beginPath(); g.moveTo(k, h); g.lineTo(k + h, 0); g.stroke(); }
  g.strokeStyle = `rgba(${ink},.7)`; g.lineWidth = 1.2; g.strokeRect(22, 30, w - 44, h - 70);
  g.lineWidth = 3; g.beginPath(); g.moveTo(14, 30); g.lineTo(w - 14, 30); g.moveTo(14, h - 40); g.lineTo(w - 14, h - 40); g.stroke();
  g.lineWidth = .6; for (let x = 30; x < w - 26; x += 8) { g.strokeStyle = `rgba(${ink},.32)`; g.beginPath(); g.moveTo(x, 30); g.lineTo(x, h - 40); g.stroke(); }
  const ses = Object.values(S.sessions as Record<string, any>).filter((s) => s.project === foco && !S.archived[s.id] && s.kind !== 'pm');
  const knots: [number, number][] = []; const r = rng(31);
  ses.forEach((s: any, i: number) => { const st = sessState(s); const y0 = 52 + i * ((h - 110) / Math.max(1, ses.length - 1)); const amp = 5 + r() * 9; const ph = r() * 6;
    const f = (x: number) => y0 + Math.sin(x * .035 + ph) * amp;
    const run = st === 'run', wait = st === 'perm';
    const end = run ? w * 0.55 + r() * w * .3 : (st === 'idle' || st === 'done') ? w - 26 : w * 0.4 + r() * w * .4;
    for (let x0 = 26; x0 < end; x0 += 8) { const over = ((x0 / 8 | 0) + i) % 2 === 0; if (!over) { g.strokeStyle = `rgba(${ink},.42)`; }
      g.beginPath(); for (let x = x0; x <= Math.min(x0 + 8, end); x += 2) { if (x === x0) g.moveTo(x, f(x)); else g.lineTo(x, f(x)); }
      g.strokeStyle = `rgba(0,0,0,${dark ? .5 : .12})`; g.lineWidth = run ? 3.2 : 2.2; g.save(); g.translate(.6, 1.2); g.stroke(); g.restore();
      g.strokeStyle = `rgba(${ink},${over ? (run ? .95 : .72) : .42})`; g.lineWidth = run ? 2.4 : 1.6; g.stroke(); }
    if (run) { const x = end, y = f(end); g.fillStyle = `rgba(${ink},.9)`; g.beginPath(); g.ellipse(x + 9, y, 11, 3.4, 0, 0, 6.283); g.fill(); g.fillStyle = paper; g.beginPath(); g.ellipse(x + 9, y, 5, 1.2, 0, 0, 6.283); g.fill(); }
    if (wait) knots.push([end, f(end)]);
    if (st === 'pause' || st === 'block') { g.strokeStyle = `rgba(${ink},.8)`; g.lineWidth = 1.2; g.beginPath(); g.moveTo(end + 4, f(end) - 5); g.lineTo(end + 10, f(end) + 5); g.stroke(); }
  });
  knots.forEach(([x, y]) => { g.fillStyle = `rgba(${ink},1)`; g.beginPath(); g.arc(x, y, 4.2, 0, 6.283); g.fill(); g.strokeStyle = `rgba(${ink},.8)`; g.lineWidth = .8; g.beginPath(); g.arc(x, y, 8, 0, 6.283); g.stroke(); });
  for (let y = 36; y < 120; y += 6) for (let x = 28; x < 150; x += 6) { const d = Math.hypot(x - 28, y - 36) / 140; if (d > 1) continue; g.fillStyle = dark ? `rgba(255,252,245,${.10 * (1 - d)})` : `rgba(255,255,255,${.7 * (1 - d)})`; g.beginPath(); g.arc(x, y, 2.4 * (1 - d), 0, 6.283); g.fill(); }
  g.fillStyle = `rgba(${ink},.75)`; g.font = 'italic 11px "Instrument Serif", Georgia, serif'; g.fillText(`fig. 1 — telar de ${nombre || base(rutaFoco(foco))}`, 24, h - 18);
  g.textAlign = 'right'; g.fillText(`${ses.length} pasadas · ${knots.length} ${knots.length === 1 ? 'nudo' : 'nudos'}`, w - 24, h - 18);
}
const rutaFoco = (pid: string | null | undefined) => (pid ? (PROJECTS.find((p) => p.id === pid)?.ruta ?? '') : '');
