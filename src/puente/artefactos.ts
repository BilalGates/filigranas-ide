// Artefactos del Workbench (herramienta Objeto, Hilos e Inicio) con lo que el
// núcleo ya guarda como resultado con versión:
// - Planes de trabajo (task_flow): su lista de tareas con el estado real.
// - Capturas de Studio (design_*): la última captura de cada pantalla y si está aprobada.
// El marcado es el de renderObjeto / artThumb del Artifact.
import { design, tasks as tasksApi, type DesignScreen, type DesignShot, type Task } from '../ipc';
import { estado } from './actividad';
import { alPintar, pintarPronto } from './ciclo';
import { hace } from './inicio';
import { rutaDe } from './modelo';

type Plan = { pid: string; plan: { id: number; title: string; goal: string; updatedAt: number }; tareas: Task[] };
type Captura = { pid: string; ruta: string; screen: DesignScreen; shot: DesignShot; n: number };
const planes = new Map<string, Plan>();
const capturas = new Map<string, Captura>();
const imagenes = new Map<string, string | 'cargando'>();
const cargados = new Map<string, number>();
const ms = (t: number) => (t < 1e12 ? t * 1000 : t);

async function cargar(pid: string) {
  const ruta = rutaDe(pid); if (!ruta) return;
  cargados.set(pid, Date.now());
  const [flujo, pantallas] = await Promise.all([tasksApi.flow(ruta).catch(() => null), design.list(ruta).catch(() => [] as DesignScreen[])]);
  for (const k of [...planes.keys()]) if (k.startsWith(`ap-${pid}-`)) planes.delete(k);
  for (const k of [...capturas.keys()]) if (k.startsWith(`as-${pid}-`)) capturas.delete(k);
  for (const p of flujo?.plans ?? []) {
    const tareas = (flujo!.tasks ?? []).filter((t: any) => t.planId === p.id);
    planes.set(`ap-${pid}-${p.id}`, { pid, plan: p as any, tareas });
  }
  await Promise.all(pantallas.filter((s) => s.id != null).map(async (s) => {
    const shots = await design.shots(ruta, s.id!).catch(() => [] as DesignShot[]);
    const ultima = shots.find((x) => x.id === s.approved) ?? shots[0];
    if (ultima) capturas.set(`as-${pid}-${s.id}`, { pid, ruta, screen: s, shot: ultima, n: shots.length });
  }));
  volcar(); pintarPronto();
}

function volcar() {
  const lista: any[] = [];
  for (const [id, p] of planes) {
    const hechas = p.tareas.filter((t) => t.status === 'done').length;
    lista.push({ id, title: p.plan.title, ver: `${hechas}/${p.tareas.length}`, kind: 'Plan', sid: `pm-${p.pid}`, when: hace(ms(p.plan.updatedAt)), thumb: 'list', t: ms(p.plan.updatedAt),
      excerpt: p.tareas.slice(0, 4).map((t) => `T-${t.id} ${t.title}`), estados: p.tareas.slice(0, 4).map((t) => estado(t)) });
  }
  for (const [id, c] of capturas) {
    lista.push({ id, title: c.screen.name, ver: `v${c.n}`, kind: 'Captura', sid: `pm-${c.pid}`, when: hace(ms(c.shot.observed)), thumb: 'shot', t: ms(c.shot.observed), approved: c.screen.approved === c.shot.id });
  }
  lista.sort((a, b) => b.t - a.t);
  ARTIFACTS.splice(0, ARTIFACTS.length, ...lista);
}

function imagen(id: string) {
  const c = capturas.get(id); if (!c) return null;
  const v = imagenes.get(id);
  if (v === undefined) {
    imagenes.set(id, 'cargando');
    design.image(c.ruta, c.screen.id!, c.shot.id).then((d) => { imagenes.set(id, d.startsWith('data:') ? d : `data:image/png;base64,${d}`); pintarPronto(); }, () => imagenes.delete(id));
  }
  return v && v !== 'cargando' ? v : null;
}

export function montarArtefactos() {
  const thumb = window.artThumb;
  window.artThumb = function artThumb(a: any, big?: boolean) {
    if (a.kind === 'Plan') return `<span class="th-paper"><div class="th-list">${a.excerpt.map((l: string, i: number) => `<span>${window.taskShape({ state: a.estados[i] })}${esc(l)}</span>`).join('') || '<span>Sin tareas</span>'}</div></span>`;
    if (a.kind === 'Captura') { const src = imagen(a.id); return `<span class="th-paper"><div class="th-shot">${src ? `<img src="${src}" alt="" style="width:100%;height:100%;object-fit:cover;object-position:top">` : ''}</div>${a.approved ? '<span class="pliegue" aria-hidden="true"></span>' : ''}</span>`; }
    return thumb(a, big);
  };
  window.renderObjeto = function renderObjeto(id: string) {
    const a = ARTIFACTS.find((x: any) => x.id === id); if (!a) return '<div class="empty"><h3>Elige un artefacto</h3></div>';
    const s = S.sessions[a.sid];
    let body = '';
    if (a.kind === 'Plan') {
      const p = planes.get(id)!;
      body = `${p.plan.goal ? `<p class="obj-note">${esc(p.plan.goal)}</p>` : ''}<ol class="obj-list">${p.tareas.map((t) => { const st = estado(t); return `<li>${window.taskShape({ state: st })}<b class="mono">T-${t.id}</b> ${esc(t.title)}<span>${esc(st)}</span></li>`; }).join('') || '<li>Sin tareas todavía</li>'}</ol>`;
    } else if (a.kind === 'Captura') {
      const c = capturas.get(id)!; const src = imagen(id);
      body = `<div class="obj-stage shot">${src ? `<img src="${src}" alt="${esc(c.screen.name)}" style="max-width:100%;display:block;margin:auto">` : ''}</div><p class="obj-note">${esc(c.shot.width)}×${esc(c.shot.height)} · ${esc(c.shot.source)}${c.screen.url ? ` · <span class="mono">${esc(c.screen.url)}</span>` : ''}${c.shot.note ? ` · ${esc(c.shot.note)}` : ''}</p>`;
    }
    return `<article class="objeto ${a.approved ? 'approved' : ''}"><header class="obj-h"><div class="obj-k">${esc(a.kind)} · ${esc(a.ver)} · ${esc(a.when)}</div><h1>${esc(a.title)}</h1>
      <div class="obj-from">${a.kind === 'Captura' ? `Capturado en <button class="lnk" data-act="artstudio">Studio</button>` : `Planificado por <button class="lnk" data-act="session" data-id="${esc(s?.id ?? '')}">${esc(s?.title ?? 'Project Manager')}</button>`}${a.approved ? ` <span class="aprob">${window.stateShape('ok')} Aprobado · ${esc(a.ver)}</span>` : ''}</div>
      ${a.approved ? '<span class="pliegue big" aria-hidden="true"></span>' : ''}</header>${body}</article>`;
  };
  ACT.artstudio = () => window.openTool('studio');
  // Se cargan todos los proyectos (Inicio los muestra juntos) y se refrescan al cambiar tareas o Studio.
  alPintar(() => {
    for (const p of PROJECTS as any[]) { const t = cargados.get(p.id); if (t === undefined || Date.now() - t > 60000) void cargar(p.id); }
  });
  for (const ev of ['tasks-changed']) {
    void import('@tauri-apps/api/event').then(({ listen }) => listen(ev, () => cargados.clear())).catch(() => {});
  }
}
