// Entorno y Navegador del Workbench con el núcleo. Entorno lista los
// servicios locales del proyecto y sus contenedores de Docker; Navegador
// coloca el WebView nativo del núcleo sobre el hueco de la página del
// Artifact. El marcado de ambos es el del Artifact.
import { browser, dockerContainers, localServices, type DockerContainer, type DockerView, type LocalService } from '../ipc';
import { alPintar, pintarPronto, trasPintar } from './ciclo';
import { rutaDe } from './modelo';

// ── Entorno ─────────────────────────────────────────────────────────────

type Servicio = { id: string; n: string; port: string; src: string; kind: 'proc' | 'docker'; estado: string; logs: string | null; comando: string; raw: LocalService | DockerContainer };
const entornos = new Map<string, { cargando: boolean; locales: LocalService[]; docker: DockerView | null; logs: Record<string, string> }>();

const ESTADO_LOCAL: Record<string, string> = { running: 'En ejecución', stopped: 'Detenido', exited: 'Terminado', failed: 'Fallido' };

async function cargarEntorno(pid: string, logsDe: string | null = null) {
  const ruta = rutaDe(pid); if (!ruta) return;
  const previo = entornos.get(pid);
  entornos.set(pid, { cargando: true, locales: previo?.locales ?? [], docker: previo?.docker ?? null, logs: previo?.logs ?? {} });
  const local = logsDe?.startsWith('l:') ? logsDe.slice(2) : null;
  const [l, d] = await Promise.allSettled([localServices.list(ruta, local), dockerContainers.list(ruta)]);
  const e = entornos.get(pid)!;
  if (l.status === 'fulfilled') e.locales = l.value;
  if (d.status === 'fulfilled') e.docker = d.value;
  if (logsDe?.startsWith('d:') && e.docker?.status === 'ok') {
    e.logs[logsDe] = await dockerContainers.logs(ruta, logsDe.slice(2), 200).catch((err) => String(err));
  }
  e.cargando = false;
  pintarPronto();
}

/** «127.0.0.1:5433->5432/tcp» → «:5433». */
function puerto(p: string | undefined) {
  if (!p) return '—';
  const m = p.match(/:(\d+)\s*(?:->|→)/) ?? p.match(/^(\d+)/) ?? p.match(/:(\d+)/);
  return m ? ':' + m[1] : p;
}

function servicios(pid: string): Servicio[] {
  const e = entornos.get(pid); if (!e) { void cargarEntorno(pid); return []; }
  const out: Servicio[] = e.locales.map((s) => ({
    id: 'l:' + s.id, n: s.name, port: s.port ? ':' + s.port : '—', src: 'proceso local', kind: 'proc', estado: ESTADO_LOCAL[s.state] ?? s.state, logs: s.logs, comando: s.command, raw: s,
  }));
  if (e.docker?.status === 'ok') {
    for (const c of [...e.docker.compose, ...e.docker.linked]) {
      out.push({
        id: 'd:' + c.id, n: c.service ?? c.name, port: puerto(c.ports[0]), src: e.docker.compose.includes(c) ? 'docker compose' : 'contenedor vinculado', kind: 'docker',
        estado: /running|up/i.test(c.state) ? 'En ejecución' : 'Detenido', logs: e.logs['d:' + c.id] ?? null, comando: c.service ? `docker compose up ${c.service}` : `docker start ${c.name}`, raw: c,
      });
    }
  }
  return out;
}

function renderEnv() {
  const pid = S.project; const E = S.env; const e = entornos.get(pid);
  const svcs = servicios(pid);
  const docker = e?.docker?.status === 'ok';
  const motor = e?.docker?.engine ? ` y ${/^docker/i.test(e.docker.engine) ? '' : 'Docker '}${e.docker.engine}` : ' y Docker';
  const sel = svcs.find((s) => s.id === E.sel) ?? null;
  const nombre = PROJECTS.find((p) => p.id === pid)?.name ?? '';
  const aviso = !e || e.cargando && !e.docker ? '' : docker ? '' : `<div style="padding:8px 14px"><div class="notice">${icon('info')}<div class="grow">Docker no está disponible en este equipo.<small>${esc(e?.docker?.message ?? 'Los contenedores del proyecto no se pueden consultar. Los procesos locales siguen visibles.')}</small></div><button class="btn sm" data-act="envrecheck">Comprobar de nuevo</button></div></div>`;
  const vacio = !svcs.length ? `<div class="empty"><p>${e?.cargando ? 'Cargando servicios…' : `No hay servicios definidos en ${esc(nombre)}.`}</p></div>` : '';
  return `<div class="lens-sub">Ámbito <b class="mono">Este proyecto</b><span>·</span><span>Fuente: procesos locales${docker ? motor : ''}</span></div>
   ${aviso}
   <div style="padding:6px 8px">${svcs.map((s) => `<button class="file-row ${E.sel === s.id ? 'sel' : ''}" data-act="envsel" data-id="${esc(s.id)}" style="grid-template-columns:16px minmax(0,1fr) auto auto">${window.stateShape(s.estado === 'En ejecución' ? 'done' : s.estado === 'Fallido' ? 'fail' : 'idle')}<span>${esc(s.n)} <span style="color:var(--t3)">${esc(s.src)}</span></span><span class="st">${esc(s.port)}</span><span class="st">${esc(s.estado)}</span></button>`).join('')}${vacio}</div>
   ${sel ? `<div style="border-top:1px solid var(--hair);padding:12px 14px;display:grid;gap:10px">
     <div style="display:flex;align-items:center;gap:8px"><b>${esc(sel.n)}</b><span class="badge">${esc(sel.estado)}</span><span style="flex:1"></span>
     ${E.confirm === sel.id ? `<span style="font-size:12px;color:var(--t2)">${sel.estado === 'En ejecución' ? 'Detener' : 'Iniciar'} ${esc(sel.n)} (${esc(sel.port)}) en ${esc(nombre)}</span><button class="btn sm" data-act="envcancel">Cancelar</button><button class="btn sm primary" data-act="envtoggle" data-id="${esc(sel.id)}">${sel.estado === 'En ejecución' ? 'Detener' : 'Iniciar'}</button>`
       : `<button class="btn sm" data-act="envask" data-id="${esc(sel.id)}">${sel.estado === 'En ejecución' ? 'Detener…' : 'Iniciar…'}</button>`}
     <button class="btn sm ghost" data-act="envcopy" data-id="${esc(sel.id)}">Copiar comando al terminal</button></div>
     ${sel.estado === 'En ejecución' && sel.logs ? window.cmdBlock({ cmd: 'logs · ' + sel.n, cwd: sel.port, exit: null, dur: '', out: sel.logs }, 'env-' + sel.id)
       : sel.estado === 'En ejecución' ? '<div style="color:var(--t2);font-size:12.5px">En ejecución. Aún no hay logs.</div>' : '<div style="color:var(--t2);font-size:12.5px">Detenido. No hay logs nuevos; abrir esta vista no inicia el servicio.</div>'}
   </div>` : ''}`;
}

async function alternar(id: string) {
  const pid = S.project; const ruta = rutaDe(pid); if (!ruta) return;
  const s = servicios(pid).find((x) => x.id === id); if (!s) return;
  const parar = s.estado === 'En ejecución';
  S.env.confirm = null; render();
  try {
    if (s.kind === 'proc') await localServices.action(ruta, id.slice(2), parar ? 'stop' : 'start');
    else await dockerContainers.action(ruta, id.slice(2), parar ? 'stop' : 'start');
    toast(`${s.n} ${parar ? 'detenido' : 'iniciado'} · confirmado`);
  } catch (err) { toast(`No se pudo ${parar ? 'detener' : 'iniciar'} ${s.n}: ${err}`); }
  await cargarEntorno(pid, id);
}

// ── Navegador ───────────────────────────────────────────────────────────

const nativo = () => !!document.documentElement.dataset.native;
let ultimoRect = '';
let colocando = Promise.resolve();
let estado: Awaited<ReturnType<typeof browser.status>> | null = null;
let sondeo = 0;

const direccion = (v: string) => { const t = v.trim(); return /^[a-z]+:\/\//i.test(t) ? t : `http://${t}`; };
const sinEsquema = (u: string) => u.replace(/^https?:\/\//, '').replace(/\/$/, '');

function renderBrowser() {
  const b = S.browser; const url = b.hist[b.idx] ?? '';
  let body: string;
  if (!url) body = `<div class="empty"><h3 style="font-size:17px;font-family:var(--sans);font-weight:600">Escribe una dirección.</h3><p>El navegador abre la compilación local del proyecto u otra página en un WebView aislado.</p></div>`;
  else if (estado?.error) body = `<div class="empty"><h3 style="font-size:17px;font-family:var(--sans);font-weight:600">No se pudo cargar ${esc(url)}.</h3><p>${esc(estado.error)}</p><div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn sm" data-act="brreload">Reintentar</button><button class="btn sm ghost" data-act="opentool" data-t="entorno">Ver Entorno</button><button class="btn sm ghost" data-act="brexternal">Abrir en navegador externo</button></div></div>`;
  else body = `<div class="page-frame"><div id="brsurface" style="background:#FAFAFA;color:#171717;border-radius:6px;box-shadow:var(--menu-shadow);aspect-ratio:16/10;overflow:hidden;position:relative">${b.loading || estado?.loading ? `<div class="empty center"><p>${icon('clock')} Cargando ${esc(url)}…</p></div>` : ''}</div><div style="font-size:12px;color:var(--t2);margin-top:10px">${esc(estado?.title || url)}</div></div>`;
  return `<div class="addr"><button class="ib" data-act="brback" ${estado?.canGoBack || b.idx ? '' : 'disabled'} aria-label="Atrás">${icon('back')}</button><button class="ib" data-act="brfwd" ${estado?.canGoForward || b.idx < b.hist.length - 1 ? '' : 'disabled'} aria-label="Adelante">${icon('fwd')}</button><button class="ib" data-act="brreload" aria-label="Recargar">${icon('refresh')}</button>
    <form data-form="url"><input id="brurl" data-fid="brurl" value="${esc(url)}" aria-label="Dirección" spellcheck="false"></form><button class="ib" data-act="brref" title="Adjuntar URL al compositor" aria-label="Adjuntar URL al compositor">${icon('at')}</button></div>${body}`;
}

function cubierto() {
  return !!(S.sheet || S.palette || S.attnOpen || document.querySelector('#layers .menu, #layers [role="menu"], #layers .pop'));
}

function colocar() {
  if (!nativo()) return;
  const el = document.getElementById('brsurface');
  const visible = el && S.dest === 'workbench' && S.lens.open && S.lens.tool === 'navegador' && !cubierto();
  let rect: { x: number; y: number; width: number; height: number } | null = null;
  if (visible) { const r = el!.getBoundingClientRect(); if (r.width >= 64 && r.height >= 64) rect = { x: r.x, y: r.y, width: r.width, height: r.height }; }
  const clave = JSON.stringify(rect);
  if (clave === ultimoRect) return;
  ultimoRect = clave;
  const ruta = rutaDe(S.project);
  colocando = colocando.then(() => browser.place(rect, ruta)).catch(() => {});
}

function navegar(url: string) {
  const b = S.browser; b.hist = b.hist.slice(0, b.idx + 1); b.hist.push(sinEsquema(url)); b.idx = b.hist.length - 1;
  S.lens.tabs.navegador[0].label = sinEsquema(url).split('/')[0];
  estado = null; render();
  if (!nativo()) return;
  const el = document.getElementById('brsurface');
  const r = el?.getBoundingClientRect();
  const rect = r ? { x: r.x, y: r.y, width: r.width, height: r.height } : { x: 0, y: 0, width: 0, height: 0 };
  ultimoRect = JSON.stringify(rect);
  colocando = colocando.then(() => browser.open(direccion(url), rect, rutaDe(S.project))).catch((err) => { estado = { ...(estado ?? {} as any), error: String(err) }; pintarPronto(); });
}

async function sondear() {
  if (!nativo() || S.dest !== 'workbench' || !S.lens.open || S.lens.tool !== 'navegador') return;
  try {
    const st = await browser.status(rutaDe(S.project));
    const cambio = JSON.stringify(st) !== JSON.stringify(estado);
    estado = st;
    if (st.url && sinEsquema(st.url) !== S.browser.hist[S.browser.idx]) { S.browser.hist[S.browser.idx] = sinEsquema(st.url); }
    if (cambio) pintarPronto();
  } catch { /* sin WebView todavía */ }
}

// ── Montaje ─────────────────────────────────────────────────────────────

export function montarEntorno() {
  S.env = { sel: null, confirm: null, svc: {} };
  S.browser = { hist: [], idx: -1, loading: false };
  S.lens.tabs.navegador = [{ id: 'b1', label: 'Navegador' }];

  window.renderEnv = renderEnv;
  window.renderBrowser = renderBrowser;
  ACT.envsel = (el) => { S.env.sel = el.dataset.id; S.env.confirm = null; void cargarEntorno(S.project, el.dataset.id!); render(); };
  ACT.envtoggle = (el) => { void alternar(el.dataset.id!); };
  ACT.envrecheck = () => { void cargarEntorno(S.project, S.env.sel); };
  ACT.envcopy = (el) => {
    const s = servicios(S.project).find((x) => x.id === el.dataset.id); if (!s) return;
    window.copyText(s.comando);
  };

  ACT.brback = () => { if (nativo()) void browser.action('back', rutaDe(S.project)); else if (S.browser.idx > 0) { S.browser.idx--; render(); } };
  ACT.brfwd = () => { if (nativo()) void browser.action('forward', rutaDe(S.project)); else if (S.browser.idx < S.browser.hist.length - 1) { S.browser.idx++; render(); } };
  ACT.brreload = () => { const u = S.browser.hist[S.browser.idx]; if (estado?.exists && nativo()) void browser.action('reload', rutaDe(S.project)); else if (u) navegar(u); };
  ACT.brref = () => { const u = S.browser.hist[S.browser.idx]; if (u) window.addChip({ label: direccion(u), icon: 'globe' }); };
  ACT.brexternal = () => { const u = S.browser.hist[S.browser.idx]; if (u) void browser.external(direccion(u)); };
  // El formulario de dirección se atiende en la ventana (fase de captura),
  // antes que el oyente del Artifact en el documento.
  window.addEventListener('submit', (e) => {
    const f = e.target as HTMLFormElement;
    if (f?.dataset?.form !== 'url') return;
    e.preventDefault(); e.stopImmediatePropagation();
    const v = (document.getElementById('brurl') as HTMLInputElement | null)?.value.trim(); if (v) navegar(v);
  }, true);

  alPintar(() => {
    const vis = S.dest === 'workbench' && S.lens.open && S.lens.tool === 'navegador';
    if (vis && !sondeo) { sondeo = window.setInterval(() => void sondear(), 600); void sondear(); }
    if (!vis && sondeo) { clearInterval(sondeo); sondeo = 0; }
  });
  trasPintar(colocar);
  window.addEventListener('resize', () => requestAnimationFrame(colocar));
}
