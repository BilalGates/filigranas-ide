// Actividad · Cambios con el núcleo: la línea de entrega (cambios, pruebas,
// commit, PR, CI e integración), los archivos tocados y el historial Git real
// del proyecto o del worktree de la sesión. Inspeccionar un commit nunca hace
// checkout. Integrar pasa por la revisión con código del núcleo.
import { git, gitOps, githubPr, cancelReview, pr as prApi, sessions as sesionesApi, type CommitDetail, type LogRow, type PullDetail, type PullSummary, type Review } from '../ipc';
import { pintarPronto } from './ciclo';
import { M, recargarCatalogo, rutaDe } from './modelo';
import { ambito, archivoDiff, cambiosDe, diffHtml, estadoDe, hunks, invalidarCambios } from './herramientas';
import { crudo } from './actividad';
import { saludHtml } from './salud';

type Repo = { cargando: boolean; log: LogRow[] | null; pulls: PullSummary[] | null; detalle: Map<number, PullDetail | 'cargando' | string>; error?: string; autenticado?: boolean; aviso?: string | null; en: number };
const repos = new Map<string, Repo>();
const commits = new Map<string, CommitDetail | 'cargando' | string>();
const diffsCommit = new Map<string, any>();

export function ambitoActual() {
  const s = S.sessions[S.session];
  return ambito(s && s.project === S.project ? S.session : null) ?? ambito(null);
}

async function cargarRepo(pid: string) {
  const ruta = rutaDe(pid); if (!ruta) return;
  const previo = repos.get(pid);
  repos.set(pid, { cargando: true, log: previo?.log ?? null, pulls: previo?.pulls ?? null, detalle: previo?.detalle ?? new Map(), en: Date.now() });
  const [log, pulls] = await Promise.allSettled([git.log(ruta), githubPr.listRepo(ruta)]);
  const r = repos.get(pid)!;
  r.cargando = false;
  r.log = log.status === 'fulfilled' ? log.value : [];
  if (log.status === 'rejected') r.error = String(log.reason);
  r.pulls = pulls.status === 'fulfilled' ? pulls.value.pulls : [];
  // Un fallo al consultar no significa que falte la sesión de GitHub.
  r.autenticado = pulls.status === 'fulfilled' ? pulls.value.authenticated : undefined;
  r.aviso = pulls.status === 'fulfilled' ? pulls.value.error ?? null : String(pulls.reason);
  pintarPronto();
}

function repo() {
  const r = repos.get(S.project);
  if (!r || (!r.cargando && Date.now() - r.en > 60_000)) void cargarRepo(S.project);
  return repos.get(S.project) ?? null;
}

/** PR de la rama inspeccionada (la abierta más reciente, o la última integrada). */
function prDeRama(rama: string | null) {
  const r = repo(); if (!r?.pulls || !rama) return null;
  const ps = r.pulls.filter((p) => p.branch === rama);
  return ps.find((p) => p.state === 'OPEN') ?? ps[0] ?? null;
}
function detallePr(n: number): PullDetail | null {
  const r = repos.get(S.project); const ruta = rutaDe(S.project); if (!r || !ruta) return null;
  const d = r.detalle.get(n);
  if (d === undefined) {
    r.detalle.set(n, 'cargando');
    githubPr.detail(ruta, n).then((x) => { r.detalle.set(n, x); pintarPronto(); }, (err) => { r.detalle.set(n, String(err)); pintarPronto(); });
    return null;
  }
  return typeof d === 'object' ? d : null;
}

function detalleCommit(hash: string): CommitDetail | null {
  const ruta = rutaDe(S.project); if (!ruta) return null;
  const k = `${S.project}|${hash}`; const d = commits.get(k);
  if (d === undefined) { commits.set(k, 'cargando'); gitOps.detail(ruta, hash).then((x) => { commits.set(k, x); pintarPronto(); }, (err) => { commits.set(k, String(err)); pintarPronto(); }); return null; }
  return typeof d === 'object' ? d : null;
}

function diffDeCommit(hash: string, f: { path: string; status: string; adds: number | null; dels: number | null }) {
  const ruta = rutaDe(S.project)!; const k = `${S.project}|${hash}|${f.path}`;
  let d = diffsCommit.get(k);
  if (d === undefined) {
    diffsCommit.set(k, 'cargando'); d = 'cargando';
    git.diffRef(ruta, 'commit', f.path, { commit: hash }).then((t) => { diffsCommit.set(k, hunks(t.old, t.new)); pintarPronto(); }, (err) => { diffsCommit.set(k, String(err)); pintarPronto(); });
  }
  return diffHtml({ path: f.path, mk: (f.status || 'M').slice(0, 1), add: f.adds ?? 0, del: f.dels ?? 0 }, d);
}

const corto = (h: string | null | undefined) => (h ?? '').slice(0, 7);
function fecha(iso: string) {
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return iso;
  const hoy = new Date(); const mismo = d.toDateString() === hoy.toDateString();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return mismo ? hm : `${d.getDate()}/${d.getMonth() + 1} · ${hm}`;
}
const refsDe = (r: LogRow) => r.refs.split(',').map((x) => x.trim().replace(/^HEAD -> /, '')).filter((x) => x && x !== 'HEAD');

/** Tareas cuyo trabajo vive en esta rama (o en la sesión inspeccionada). */
function tareasDe(a: { sesion: number | null }, rama: string | null | undefined) {
  return (S.tasks.map((t: any) => crudo(t.id)).filter(Boolean) as any[])
    .filter((t) => (a.sesion != null ? t.sessions.some((s: any) => s.id === a.sesion) : !!rama && t.sessions.some((s: any) => s.branch === rama)));
}

// ——— Línea de entrega ————————————————————————————————————————————————————————
function etapas() {
  const a = ambitoActual(); if (!a) return [];
  const e = estadoDe(a.clave); const cs = cambiosDe(a); const r = repo();
  const rama = e?.rama ?? a.rama; const head = e?.head ?? r?.log?.[0]?.hash ?? null;
  const pr = prDeRama(rama); const det = pr ? detallePr(pr.number) : null;
  const crudas = tareasDe(a, rama);
  const verdes = crudas.filter((t) => t.tests === 'passed').length; const rojas = crudas.filter((t) => t.tests === 'failed').length;
  const ok = det?.checksPassed ?? 0, mal = det?.checksFailed ?? 0, pend = det?.checksPending ?? 0; const total = ok + mal + pend;
  const ci = !pr ? { s: 'Sin PR', st: 'idle' } : !det ? { s: 'Consultando…', st: 'run' } : !total ? { s: 'Sin comprobaciones', st: 'idle' }
    : mal ? { s: `${mal} ${mal === 1 ? 'fallida' : 'fallidas'} · ${corto(det.headOid)}`, st: 'bad' } : pend ? { s: `${ok}/${total} · ${pend} en curso`, st: 'run' } : { s: `${ok}/${total} · ${corto(det.headOid)}`, st: 'ok' };
  const integrada = pr?.state === 'MERGED';
  const bloqueos = bloqueosDe(pr, det, crudas);
  return [
    { id: 'cambios', n: 'Cambios', s: cs.length ? `${cs.length} ${cs.length === 1 ? 'archivo' : 'archivos'} sin confirmar` : 'Sin cambios sin confirmar', st: cs.length ? 'ok' : 'idle' },
    { id: 'tests', n: 'Tests', s: rojas ? `${rojas} con pruebas en rojo` : verdes ? `${verdes} ${verdes === 1 ? 'tarea' : 'tareas'} en verde` : 'Sin evidencia registrada', st: rojas ? 'bad' : verdes ? 'ok' : 'idle' },
    { id: 'commit', n: 'Commit', s: head ? `${corto(head)} · ${r?.log?.[0]?.author ?? ''}` : 'Sin commits', st: head ? 'ok' : 'idle' },
    { id: 'pr', n: pr ? `PR #${pr.number}` : 'PR', s: !pr ? (r?.autenticado === false ? 'GitHub sin conectar' : 'Sin PR para esta rama') : integrada ? 'Integrada' : pr.state === 'CLOSED' ? 'Cerrada' : `${pr.isDraft ? 'Borrador' : 'Abierta'} · ${corto(pr.headOid)}`, st: !pr ? 'idle' : pr.state === 'CLOSED' ? 'bad' : 'ok' },
    { id: 'ci', n: 'CI', ...ci },
    { id: 'integracion', n: 'Integración', s: integrada ? `${corto(det?.mergeCommitOid) || 'hecha'} en ${pr!.base}` : !pr ? 'Sin PR que integrar' : bloqueos.length ? `Espera ${bloqueos[0][0].replace(/^[A-ZÁÉÍÓÚ](?=[a-záéíóúñ ])/, (m) => m.toLowerCase())}` : 'Lista para integrar', st: integrada ? 'ok' : 'idle' },
  ];
}

function bloqueosDe(pr: PullSummary | null, det: PullDetail | null, crudas: any[]): [string, string, string, string][] {
  const b: [string, string, string, string][] = [];
  for (const t of crudas) if (t.status !== 'done' && t.status !== 'cancelled') b.push([`T-${t.id} aceptada`, 'pendiente de tu revisión', 'task', `T-${t.id}`]);
  if (pr && pr.isDraft) b.push(['PR lista para revisión', 'sigue en borrador', 'stage', 'pr']);
  if (det && det.checksFailed) b.push(['CI en verde', `${det.checksFailed} comprobaciones fallidas`, 'stage', 'ci']);
  else if (det && det.checksPending) b.push(['CI en verde', `${det.checksPending} en curso`, 'stage', 'ci']);
  if (det && det.localAhead) b.push(['Revisión vigente', `${det.localAhead} commits locales sin subir`, 'stage', 'pr']);
  return b;
}

// ——— Historial ———————————————————————————————————————————————————————————————
function renderGitGraph() {
  const A = S.act; const r = repo();
  if (!r?.log) return `<div class="empty center"><p>Cargando el historial…</p></div>`;
  if (!r.log.length) return `<div class="empty center"><p>${esc(r.error ?? 'Sin commits en este repositorio.')}</p></div>`;
  const rows = r.log.slice(0, 60); const H = 44; const X = (i: number) => 20 + Math.min(i, 3) * 24;
  const fila = new Map(rows.map((c, i) => [c.hash, i]));
  const carril = new Map<string, number>(); const vivos: (string | null)[] = [];
  for (const c of rows) {
    let i = vivos.indexOf(c.hash); if (i < 0) { i = vivos.indexOf(null); if (i < 0) { i = vivos.length; vivos.push(null); } }
    carril.set(c.hash, i); vivos[i] = c.parents[0] ?? null;
    for (const p of c.parents.slice(1)) if (!vivos.includes(p)) { const j = vivos.indexOf(null); if (j < 0) vivos.push(p); else vivos[j] = p; }
    for (let k = 0; k < vivos.length; k++) if (k !== i && vivos[k] === vivos[i] && vivos[i]) vivos[k] = null;
  }
  let lanes = '', dots = '', texts = '', hits = '';
  rows.forEach((c, i) => {
    const y = 22 + i * H, x = X(carril.get(c.hash)!);
    for (const p of c.parents) {
      const j = fila.get(p); const yp = j == null ? 22 + rows.length * H : 22 + j * H; const xp = j == null ? x : X(carril.get(p)!);
      lanes += xp === x ? `<path class="lane" d="M${x} ${y} V ${yp}"/>` : `<path class="lane" d="M${x} ${y} C ${x} ${y + 24}, ${xp} ${yp - 24}, ${xp} ${yp}"/>`;
    }
    const sel = A.commit === c.hash;
    hits += `<rect class="rowhit ${sel ? 'sel' : ''}" x="0" y="${y - 22}" width="100%" height="${H}" data-act="selcommit" data-sha="${esc(c.hash)}"/>`;
    dots += `<circle class="cm" cx="${x}" cy="${y}" r="5" data-act="selcommit" data-sha="${esc(c.hash)}"/>`;
    const refs = refsDe(c);
    texts += `<text class="msg" x="${Math.max(64, X(Math.max(...vivos.map((_, k) => k), 1)) + 20)}" y="${y - 2}">${esc(c.subject.length > 44 ? c.subject.slice(0, 43) + '…' : c.subject)}</text><text class="sub" x="${Math.max(64, X(Math.max(...vivos.map((_, k) => k), 1)) + 20)}" y="${y + 14}">${corto(c.hash)} · ${esc(c.author)} · ${esc(fecha(c.date))}${refs.length ? ' · ' + esc(refs.join(' · ')) : ''}</text>`;
  });
  return `<svg class="gitgraph" width="100%" height="${rows.length * H + 10}" role="list" aria-label="Historial Git">${hits}${lanes}${dots}${texts}</svg><p style="font-size:12px;color:var(--t3);padding:4px 16px">Padres reales del historial local. Elegir un commit actualiza el detalle sin checkout.</p>`;
}

// ——— Vista ——————————————————————————————————————————————————————————————————
function renderChanges() {
  const A = S.act; const a = ambitoActual();
  if (!a) return '';
  const e = estadoDe(a.clave); const r = repo(); const cs = cambiosDe(a);
  const rama = e?.rama ?? a.rama ?? '—';
  if (A.cview === 'historial' && r?.log?.length && !r.log.some((c) => c.hash === A.commit)) A.commit = r.log[0].hash;
  const baseTxt = a.base ? `${a.base}${a.baseCommit ? ` @ ${corto(a.baseCommit)}` : ''}` : (prDeRama(rama)?.base ?? 'HEAD');
  const head = e?.head ?? r?.log?.[0]?.hash ?? '';
  const scope = `<div class="scope-bar"><span>${a.sesion != null ? 'Rama de sesión' : 'Rama del proyecto'} <b>${esc(rama)}</b></span><span>Inspeccionando <b>${esc(A.cview === 'historial' ? corto(A.commit) : rama)}</b></span><span>Base <b>${esc(baseTxt)}</b></span>${A.cview === 'historial' && A.commit && !String(head).startsWith(corto(A.commit)) && !String(A.commit).startsWith(corto(head)) ? '<span>Vista sin checkout · la rama no cambia</span>' : ''}</div>`;
  const pipe = `<div class="pipeline" role="list" aria-label="Línea de entrega">${etapas().map((st) => `<button class="stage ${A.stage === st.id ? 'sel' : ''}" data-act="stage" data-id="${st.id}" role="listitem"><span class="sn"><span class="node-ring ${st.st}" style="position:relative"></span>${esc(st.n)}</span><span class="ss">${esc(st.s)}</span></button>`).join('')}</div>`;
  const left = A.cview === 'archivos'
    ? `<div class="pane list" style="padding-top:6px"><div class="exp-sect" style="padding-left:8px">${a.sesion != null ? 'Esta sesión' : 'Carpeta del proyecto'}${head ? ` · ${esc(corto(head))}` : ''}<span class="num">${cs.length}</span></div>${cs.map((c) => `<button class="file-row ${A.stage === 'file' && A.file === c.path ? 'sel' : ''}" data-act="cfile" data-p="${esc(c.path)}" data-ctx="file" data-path="${esc(c.path)}"><span class="mk">${esc(c.mk)}</span><span class="fp"><bdi>${esc(c.path)}</bdi></span><span class="st">+${c.add} −${c.del}</span></button>`).join('') || `<div style="padding:8px 10px;color:var(--t2);font-size:12.5px">${e && !e.cargando ? 'Sin cambios sin confirmar.' : 'Cargando cambios…'}</div>`}<span class="seam" id="seam" aria-hidden="true"></span></div>`
    : `<div class="pane list" style="padding:0">${renderGitGraph()}</div>`;
  return `${scope}${pipe}<div class="split">${left}<div class="pane detail" data-scroll="chdetail">${renderStageDetail()}</div></div>`;
}

function renderStageDetail() {
  const A = S.act; const a = ambitoActual(); if (!a) return '';
  const stageHead = (t: string, s: string) => `<h2>${t}</h2><div class="d-sub">${s}</div>`;
  if (A.cview === 'historial') {
    const fila = repo()?.log?.find((c) => c.hash === A.commit); if (!fila) return '';
    const d = detalleCommit(fila.hash); const refs = refsDe(fila);
    return `<div class="detail-in"><h2><span class="id">${esc(corto(fila.hash))}</span>${esc(fila.subject)}</h2><div class="d-sub"><span>${esc(fila.author)}</span><span>${esc(fecha(fila.date))}</span>${refs.length ? `<span>${esc(refs.join(' · '))}</span>` : ''}</div>
      ${d?.body ? `<div class="prompt-box" style="margin-top:6px">${esc(d.body)}</div>` : ''}${!d ? '<p style="font-size:13px;color:var(--t2)">Cargando el commit…</p>' : ''}</div>
      ${d ? `<div class="diff">${d.files.slice(0, 12).map((f) => diffDeCommit(fila.hash, f)).join('')}${d.files.length > 12 ? `<p style="font-size:12px;color:var(--t3);padding:8px 16px">Y ${d.files.length - 12} archivos más.</p>` : ''}</div>` : ''}`;
  }
  const cs = cambiosDe(a);
  if (A.stage === 'file') {
    const c = cs.find((x) => x.path === A.file);
    return `<div class="lens-sub" style="position:sticky;top:0;background:var(--content);z-index:2"><span class="mono">${esc(A.file)}</span><span style="flex:1"></span><button class="btn sm ghost" data-act="toworkbench">Abrir junto al hilo</button></div><div class="diff">${c ? archivoDiff(a, c) : '<p style="padding:12px 16px;color:var(--t2)">El archivo ya no tiene cambios.</p>'}</div>`;
  }
  const e = estadoDe(a.clave); const r = repo(); const rama = e?.rama ?? a.rama; const pr = prDeRama(rama); const det = pr ? detallePr(pr.number) : null;
  const crudas = tareasDe(a, rama);
  switch (A.stage) {
    case 'cambios': {
      const add = cs.reduce((n, c) => n + c.add, 0), del = cs.reduce((n, c) => n + c.del, 0);
      return `<div class="detail-in">${stageHead('Cambios', `${a.sesion != null ? 'Esta sesión' : 'Carpeta del proyecto'} · ${cs.length} ${cs.length === 1 ? 'archivo' : 'archivos'} · +${add} −${del}${e?.head ? ` · sobre ${esc(corto(e.head))}` : ''}`)}<p style="font-size:13px;color:var(--t2);margin:0 0 4px;max-width:62ch">${cs.length ? 'Cambios sin confirmar del árbol de trabajo. Elige un archivo a la izquierda para leerlo solo.' : 'No hay cambios sin confirmar.'}</p>${integrarSesionHtml(a.sesion)}</div><div class="diff">${cs.map((c) => archivoDiff(a, c)).join('')}</div>`;
    }
    case 'tests': return `<div class="detail-in">${stageHead('Tests', 'Evidencia por tarea · no un porcentaje global')}
      ${crudas.length ? `<div class="evi">${crudas.map((t) => `<span class="lbl ${t.tests ? '' : 'old'}">${t.tests === 'passed' ? 'Verificada' : t.tests === 'failed' ? 'Fallida' : t.tests === 'not_applicable' ? 'No aplica' : 'No ejecutada'}</span><span>T-${t.id} · ${esc(t.verification || t.title)}</span><span class="src">${esc(t.status)}</span>`).join('')}</div>` : '<p style="font-size:13px;color:var(--t2)">Aún no hay tareas con pruebas registradas.</p>'}${saludHtml(a.sesion)}</div>`;
    case 'commit': {
      const c = r?.log?.[0]; if (!c) return `<div class="detail-in">${stageHead('Commit', 'Sin commits todavía')}</div>`;
      const d = detalleCommit(c.hash);
      return `<div class="detail-in">${stageHead(esc(corto(c.hash)), `${esc(c.author)} · ${esc(fecha(c.date))}${refsDe(c).length ? ' · ' + esc(refsDe(c).join(' · ')) : ''}`)}<div class="prompt-box">${esc(c.subject)}${d?.body ? '\n\n' + esc(d.body) : ''}</div><div style="margin-top:8px"><button class="btn sm" data-act="selcommit" data-sha="${esc(c.hash)}" data-ver="historial">${icon('commit')} Ver en el historial</button></div></div>`;
    }
    case 'pr': {
      if (!pr) return `<div class="detail-in">${stageHead('PR', r?.autenticado === false ? 'GitHub sin conectar' : `Sin PR para ${esc(rama ?? 'esta rama')}`)}<p style="font-size:13px;color:var(--t2);max-width:62ch">${r?.autenticado === false ? 'Conecta GitHub en Ajustes para ver las PR, sus comprobaciones y su integración.' : r?.aviso ? `No se pudieron consultar las PR: ${esc(r.aviso)}` : 'Cuando la rama tenga una PR, aquí verás su head, sus comprobaciones y lo que falta para integrarla.'}</p><div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px">${r?.autenticado === false ? '<button class="btn sm" data-act="ghconnect">Conectar GitHub…</button>' : `<button class="btn sm" data-act="prdraft">${icon('pr')} Preparar PR…</button>`}</div></div>`;
      return `<div class="detail-in">${stageHead(`PR #${pr.number} · ${esc(pr.title)}`, esc(det?.repository ?? ''))}
      <div class="pr-card"><div class="t">${esc(pr.branch)} → ${esc(pr.base)}</div>
      <dl class="kv" style="grid-template-columns:120px 1fr"><dt>Head</dt><dd style="text-align:left" class="mono">${esc(corto(pr.headOid))}</dd><dt>Base</dt><dd style="text-align:left" class="mono">${esc(pr.base)}</dd><dt>CI conocida</dt><dd style="text-align:left">${det ? `${det.checksPassed} correctas · ${det.checksFailed} fallidas · ${det.checksPending} en curso` : 'Consultando…'}</dd><dt>Revisión</dt><dd style="text-align:left">${esc(det?.reviewDecision ? ({ APPROVED: 'aprobada', CHANGES_REQUESTED: 'cambios pedidos', REVIEW_REQUIRED: 'pendiente' } as Record<string, string>)[det.reviewDecision] ?? det.reviewDecision : 'sin revisión')}</dd></dl>
      ${det && det.localAhead ? `<div class="notice">${icon('warn')}<div class="grow">Hay ${det.localAhead} commits locales que la PR no tiene.<small>Las comprobaciones y la revisión corresponden a ${esc(corto(det.headOid))}.</small></div></div>` : ''}
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px"><button class="btn sm" ${pr.state !== 'OPEN' ? 'disabled' : ''} data-act="stage" data-id="integracion">Ir a integración</button><button class="btn sm ghost" data-act="openurl" data-url="${esc(pr.url)}">Abrir en GitHub ${icon('ext')}</button></div></div></div>`;
    }
    case 'ci': {
      if (!pr) return `<div class="detail-in">${stageHead('CI', 'Sin PR para esta rama')}</div>`;
      return `<div class="detail-in">${stageHead(`CI · ${esc(corto(det?.headOid ?? pr.headOid))}`, 'GitHub Actions · resultados conocidos para este head')}<div class="checks">
        ${det ? det.checks.map((c) => { const ok = c.conclusion === 'success' || c.conclusion === 'skipped' || c.conclusion === 'neutral'; const mal = !!c.conclusion && !ok; return `<div class="check">${ok ? icon('check') : mal ? icon('x') : window.stateShape('run')}<span>${esc(c.name)}</span><span class="num" style="color:var(--t2)">${esc(mal ? 'fallida' : ok ? 'correcta' : 'en curso')}</span></div>`; }).join('') || '<p style="font-size:13px;color:var(--t2)">Sin comprobaciones para este head.</p>' : '<p style="font-size:13px;color:var(--t2)">Consultando…</p>'}</div></div>`;
    }
    case 'integracion': {
      if (!pr) return `<div class="detail-in">${stageHead('Integración', 'Sin PR que integrar')}</div>`;
      if (pr.state === 'MERGED') return `<div class="detail-in">${stageHead('Integrada', `PR #${pr.number} · ${esc(corto(det?.mergeCommitOid) || '')} en ${esc(pr.base)} · confirmado por GitHub`)}<p style="font-size:13px">La PR está integrada en ${esc(pr.base)}.</p></div>`;
      const bl = bloqueosDe(pr, det, crudas);
      const metodo = det?.mergeSettings ? (det.mergeSettings.allowSquash ? 'squash' : det.mergeSettings.allowMerge ? 'merge' : 'rebase') : 'squash';
      return `<div class="detail-in">${stageHead('Integración', `${metodo} en ${esc(pr.base)} · operación externa con aprobación`)}
        ${bl.length ? `<div class="d-sect"><h4>Falta</h4><div class="rel-list">${bl.map((b) => `<button class="row" data-act="${b[2] === 'task' ? 'seltaskw' : 'stage'}" data-id="${b[3]}">${icon('lock')}<span class="lbl">${esc(b[0])}</span><span class="meta">${esc(b[1])}</span></button>`).join('')}</div></div>` : ''}
        <div class="decide" style="margin-top:14px"><div style="font-size:12.5px">Repositorio <b>${esc(det?.repository ?? '')}</b> · PR #${pr.number} · head esperado <span class="mono">${esc(corto(pr.headOid))}</span></div><div class="acts"><button class="btn primary" data-act="mergeask" data-n="${pr.number}" data-m="${metodo}" ${bl.length || pr.state !== 'OPEN' ? 'disabled' : ''}>Integrar PR #${pr.number}…</button>${bl.length ? `<span style="font-size:12px;color:var(--t2)">Se habilita cuando no falte nada.</span>` : ''}</div></div></div>`;
    }
  }
  return '';
}

async function integrar(n: number, metodo: 'merge' | 'squash' | 'rebase') {
  const ruta = rutaDe(S.project); if (!ruta) return;
  let rev: Review;
  try { rev = await githubPr.reviewMerge(ruta, n, metodo); } catch (err) { toast(`No se puede integrar: ${err}`); return; }
  window.openSheet(`Integrar PR #${n}`, `<p style="margin:0 0 10px;font-size:13px;white-space:pre-wrap">${esc(rev.message)}</p>
    <div class="field" style="display:grid;gap:4px"><label for="mergecode">Escribe <b class="mono">${esc(rev.code)}</b> para confirmar</label><input id="mergecode" autocomplete="off" spellcheck="false"></div>`,
  [{ l: 'Cancelar', fn: () => { void cancelReview(rev.id); window.closeSheet(); } }, { l: `Integrar con ${metodo}`, primary: true, fn: () => {
    const typed = (document.getElementById('mergecode') as HTMLInputElement | null)?.value.trim() ?? '';
    if (typed !== rev.code) { toast('El código no coincide'); return; }
    window.closeSheet(); toast(`Integrando PR #${n}…`);
    githubPr.merge(ruta, n, metodo, { id: rev.id, typed }).then(() => { toast(`PR #${n} integrada`); repos.delete(S.project); invalidarCambios(); pintarPronto(); }, (err) => toast(`No se pudo integrar: ${err}`));
  } }]);
}

// ——— Integrar una sesión aislada en el proyecto (sin PR) ————————————————————————
function integrarSesionHtml(n: number | null) {
  const ses = n != null ? M.catalogo.find((x) => x.id === n) : null;
  if (!ses?.worktree) return '';
  if (ses.integrated) return `<div class="notice" style="margin-top:10px">${icon('check')}<div class="grow">Integrada en el proyecto.<small>La rama ${esc(ses.branch ?? '')} y su worktree se pueden borrar.</small></div><button class="btn sm ghost" data-act="seslimpiar" data-n="${n}">Borrar rama y worktree…</button></div>`;
  return `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px"><button class="btn sm" data-act="sesintegrar" data-n="${n}">${icon('branch')} Integrar en el proyecto…</button><span style="font-size:12px;color:var(--t2);align-self:center">Copia el trabajo de ${esc(ses.branch ?? 'la sesión')} al checkout del proyecto. Sin PR.</span></div>`;
}

function conflictos(r: { files: string[]; conflicts: string[] }) {
  if (!r.conflicts.length) { toast(`Integrada · ${r.files.length} ${r.files.length === 1 ? 'archivo' : 'archivos'}`); return; }
  window.openSheet(`${r.conflicts.length} ${r.conflicts.length === 1 ? 'archivo con conflicto' : 'archivos con conflicto'}`, `<p>La integración aplicó ${r.files.length} ${r.files.length === 1 ? 'archivo' : 'archivos'}. En estos quedan las dos versiones marcadas con <span class="mono">&lt;&lt;&lt;&lt;&lt;&lt;&lt;</span> y <span class="mono">&gt;&gt;&gt;&gt;&gt;&gt;&gt;</span>. Elige qué conservar en cada uno y guarda.</p>
    <div class="rel-list">${r.conflicts.map((f) => `<div class="row">${window.stateShape('fail')}<span class="lbl mono">${esc(f)}</span></div>`).join('')}</div>
    <p style="font-size:12px;color:var(--t2);margin:8px 0 0">Puedes pedir al Project Manager que los resuelva, o hacerlo tú en Archivos.</p>`,
  [{ l: 'Cerrar', fn: window.closeSheet }, { l: 'Pedir al Project Manager', primary: true, fn: () => {
    window.closeSheet(); S.session = `pm-${S.project}`; go('workbench');
    S.drafts[S.session] = `Resuelve los conflictos de la integración en: ${r.conflicts.join(', ')}. Conserva la intención de los dos lados y ejecuta las pruebas.`; render();
  } }]);
}

async function integrarSesion(n: number) {
  const ses = M.catalogo.find((x) => x.id === n); if (!ses) return;
  const tras = () => { olvidarRepo(); void recargarCatalogo().then(() => render()); };
  try {
    const files = await sesionesApi.integrate(n);
    toast(`Integrada · ${files.length} ${files.length === 1 ? 'archivo' : 'archivos'}`); tras(); return;
  } catch (err) {
    const msg = String(err);
    if (!/conflictos/i.test(msg)) { toast(`No se pudo integrar: ${msg}`); return; }
    window.openSheet('La integración choca con el proyecto', `<p style="white-space:pre-wrap">${esc(msg)}</p><p>Puedes integrar fusionando a tres bandas: lo que no choque se aplica y lo que choque queda marcado en el archivo para que elijas.</p>`,
      [{ l: 'Cancelar', fn: window.closeSheet }, { l: 'Integrar fusionando', primary: true, fn: () => {
        window.closeSheet(); toast('Integrando…');
        sesionesApi.integrateMerging(n).then((r) => { tras(); conflictos(r); }, (e) => toast(`No se pudo integrar: ${e}`));
      } }]);
  }
}

/** Vuelve a leer la línea de entrega del proyecto (tras publicar o integrar). */
export function olvidarRepo() { repos.delete(S.project); invalidarCambios(); pintarPronto(); }

export function montarCambios() {
  S.act.commit = null; S.act.file = null; S.act.stage = 'cambios';
  Object.assign(window, { renderChanges, renderStageDetail, renderGitGraph, stagesModel: etapas, startCI: () => {} });
  const sel = ACT.selcommit;
  ACT.selcommit = (el) => { if (el.dataset.ver) { S.act.view = 'cambios'; S.act.cview = el.dataset.ver; } sel(el); };
  ACT.viewchanges = () => { S.act.view = 'cambios'; S.act.stage = 'tests'; S.act.cview = 'archivos'; go('actividad'); };
  ACT.sesintegrar = (el) => {
    const n = Number(el.dataset.n); const ses = M.catalogo.find((x) => x.id === n);
    window.openSheet('Integrar en el proyecto', `<p>Se copian al checkout del proyecto los cambios de <span class="mono">${esc(ses?.branch ?? '')}</span>. No crea PR ni commit en el proyecto; revísalos en Cambios.</p>`,
      [{ l: 'Cancelar', fn: window.closeSheet }, { l: 'Integrar', primary: true, fn: () => { window.closeSheet(); void integrarSesion(n); } }]);
  };
  ACT.seslimpiar = (el) => {
    const n = Number(el.dataset.n);
    window.openSheet('Borrar rama y worktree', '<p>Se borran la rama de la sesión y su carpeta de trabajo, y la sesión se cierra. Lo integrado sigue en el proyecto.</p>',
      [{ l: 'Cancelar', fn: window.closeSheet }, { l: 'Borrar', primary: true, fn: () => { window.closeSheet(); sesionesApi.cleanup(n).then(() => { toast('Rama y worktree borrados'); olvidarRepo(); void recargarCatalogo().then(() => render()); }, (e) => toast(`No se pudo borrar: ${e}`)); } }]);
  };
  ACT.mergeask = (el) => { void integrar(Number(el.dataset.n), (el.dataset.m as any) || 'squash'); };
  ACT.toworkbench = () => { S.lens.diffPath = S.act.file; window.openTool('revision', 'diff'); render(); };
  ACT.openurl = (el) => { const u = el.dataset.url; if (u) prApi.open(u).catch((err) => toast(`No se pudo abrir: ${err}`)); };
  window.addEventListener('filigranas:catalogo', () => { repos.delete(S.project); });
}
