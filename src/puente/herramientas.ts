// Herramientas del Workbench con el núcleo: Archivos (árbol y editor),
// Observar y Revisión. El marcado es el del Artifact; los archivos, el árbol,
// los cambios y los diffs son los del proyecto o del worktree de la sesión.
import { api, git, sessions as sesionesApi, type Change, type Entry } from '../ipc';
import { unifiedDiff } from '../unifiedDiff';
import { alPintar, pintarPronto } from './ciclo';
import { M, base, numSesion, rutaCorta, rutaDe } from './modelo';

// ── Ámbito: carpeta del proyecto o worktree de la sesión ────────────────

type Ambito = { clave: string; pid: string; raiz: string; sesion: number | null; rama: string | null; base: string | null; baseCommit: string | null };

export function ambito(sid: string | null = S.session): Ambito | null {
  const s = sid ? S.sessions[sid] : null;
  const pid = s?.project ?? S.project; if (!pid) return null;
  const ruta = rutaDe(pid); if (!ruta) return null;
  const n = s ? numSesion(s.id) : null;
  const core = n != null ? M.catalogo.find((x) => x.id === n) : null;
  if (core?.worktree) return { clave: `s${core.id}`, pid, raiz: core.worktree, sesion: core.id, rama: core.branch, base: core.base, baseCommit: core.baseCommit };
  const p = PROJECTS.find((x) => x.id === pid);
  return { clave: `p:${pid}`, pid, raiz: ruta, sesion: null, rama: p?.branch ?? null, base: null, baseCommit: null };
}

const sep = (r: string) => (r.includes('\\') && !r.includes('/') ? '\\' : '/');
const unir = (raiz: string, rel: string) => `${raiz.replace(/[\\/]+$/, '')}${sep(raiz)}${rel}`;
const relativa = (raiz: string, abs: string) => (abs.startsWith(raiz) ? abs.slice(raiz.length).replace(/^[\\/]+/, '') : abs).replace(/\\/g, '/');
const lenguaje = (p: string) => (/\.rs$/.test(p) ? 'rust' : 'ts');
const MAX = 2_000_000;

// ── Archivos ────────────────────────────────────────────────────────────

const dirs = new Map<string, Entry[] | 'cargando' | string>();
const abiertos = new Set<string>();

async function listar(abs: string) {
  if (dirs.has(abs)) return;
  dirs.set(abs, 'cargando');
  try {
    const e = await api.listDir(abs);
    dirs.set(abs, e.slice().sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1)));
  } catch (err) { dirs.set(abs, String(err)); }
  pintarPronto();
}

const idArchivo = (a: Ambito, rel: string) => `${a.clave}:${rel}`;

/** Registra un archivo del ámbito en FILES (lo que lee el editor del Artifact) y carga su texto. */
function registrar(a: Ambito, rel: string): string {
  const id = idArchivo(a, rel);
  if (!FILES[id]) {
    FILES[id] = { proj: a.pid, path: rel, lang: lenguaje(rel), text: '', abs: unir(a.raiz, rel), session: a.sesion, cargando: true };
    void leer(id);
  }
  return id;
}

async function leer(id: string) {
  const f = FILES[id]; if (!f) return;
  try {
    const ruta = rutaDe(f.proj);
    const projectId = ruta ? M.ws?.projects.find((p) => p.path === ruta)?.projectId ?? null : null;
    if (f.session == null && M.ws?.hostId && projectId) {
      try {
        const snap = await api.scopedReadText(M.ws.hostId, projectId, { kind: 'general' }, f.path);
        if (snap.content.length > MAX) { f.error = 'demasiado grande'; f.text = ''; }
        else { f.text = snap.content; f.sha256 = snap.sha256; f.scoped = { hostId: M.ws.hostId, projectId }; }
        f.cargando = false;
        pintarPronto();
        return;
      } catch (err) {
        if (!String(err).includes('identity_not_persisted_in_simulation')) throw err;
      }
    }
    const t = await api.readText(f.abs, f.session);
    if (t.length > MAX) { f.error = 'demasiado grande'; f.text = ''; } else f.text = t;
  } catch (err) { f.error = String(err); }
  f.cargando = false;
  pintarPronto();
}

function arbol(): string {
  const a = ambito(); if (!a) return '';
  const p = PROJECTS.find((x) => x.id === a.pid);
  const cambios = new Set(cambiosDe(a).map((c) => c.path));
  const walk = (abs: string, depth: number): string => {
    const e = dirs.get(abs);
    if (e === undefined) { void listar(abs); return ''; }
    if (e === 'cargando') return `<div class="row" style="padding-left:${8 + depth * 12}px;min-height:28px;cursor:default;color:var(--t3)"><span class="lbl">Cargando…</span></div>`;
    if (typeof e === 'string') return `<div class="row" style="padding-left:${8 + depth * 12}px;min-height:28px;cursor:default;color:var(--t3)">${icon('warn')}<span class="lbl">${esc(e)}</span></div>`;
    return e.filter((n) => n.name !== '.git').map((n) => {
      const rel = relativa(a.raiz, n.path);
      if (n.dir) {
        const ab = abiertos.has(n.path);
        return `<div class="row" role="button" tabindex="0" aria-expanded="${ab}" data-act="treedir" data-path="${esc(n.path)}" style="padding-left:${8 + depth * 12}px;min-height:28px">${icon('folder')}<span class="lbl">${esc(n.name)}</span></div>${ab ? walk(n.path, depth + 1) : ''}`;
      }
      return `<button class="row" style="padding-left:${8 + depth * 12}px;min-height:28px" data-act="openfile" data-file="${esc(idArchivo(a, rel))}" data-rel="${esc(rel)}" data-ctx="file" data-path="${esc(rel)}">${icon('file')}<span class="lbl mono" style="font-size:12px">${esc(n.name)}</span>${cambios.has(rel) ? '<span class="mk">M</span>' : ''}</button>`;
    }).join('');
  };
  return `<div class="lens-sub">Ámbito <b class="mono">${a.sesion != null ? 'Worktree de la sesión' : 'Todo el proyecto'}</b><span>·</span><span class="mono">${esc(rutaCorta(a.raiz))}</span></div><div style="padding:6px 8px 16px">${walk(a.raiz, 0) || `<div class="row" style="cursor:default;color:var(--t3)"><span class="lbl">${esc(p?.name ?? '')} está vacío.</span></div>`}</div>`;
}

// ── Cambios y diffs ─────────────────────────────────────────────────────

type Estado = { cargando: boolean; head: string | null; rama: string | null; cambios: Change[]; error?: string };
const estados = new Map<string, Estado>();
const diffs = new Map<string, any[] | 'cargando' | string>();
export const estadoDe = (clave: string) => estados.get(clave);

export function cambiosDe(a: Ambito): { path: string; mk: string; add: number; del: number; orig: string | null }[] {
  const e = estados.get(a.clave);
  if (!e) { void cargarCambios(a); return []; }
  return e.cambios.map((c) => ({ path: c.path, mk: (c.status || 'M').trim().slice(0, 1) || 'M', add: c.adds ?? 0, del: c.dels ?? 0, orig: c.orig }));
}

async function cargarCambios(a: Ambito) {
  if (estados.get(a.clave)?.cargando) return;
  estados.set(a.clave, { ...(estados.get(a.clave) ?? { head: null, rama: null, cambios: [] }), cargando: true });
  try {
    const st = a.sesion != null ? await sesionesApi.changes(a.sesion) : await git.status(rutaDe(a.pid)!);
    estados.set(a.clave, { cargando: false, head: st.head, rama: st.branch, cambios: st.changes });
  } catch (err) { estados.set(a.clave, { cargando: false, head: null, rama: null, cambios: [], error: String(err) }); }
  for (const k of [...diffs.keys()]) if (k.startsWith(a.clave + '|')) diffs.delete(k);
  pintarPronto();
}

/** Hunks del Artifact ({h, lines:[[signo, a, b, texto]]}) a partir de las dos versiones. */
export function hunks(viejo: string, nuevo: string) {
  const { rows } = unifiedDiff(viejo, nuevo);
  const cambia = rows.map((r) => !!r.type);
  const out: any[] = []; let i = 0;
  while (i < rows.length) {
    if (!cambia[i]) { i++; continue; }
    let ini = Math.max(0, i - 3); let fin = i;
    while (fin < rows.length) {
      let j = fin; while (j < rows.length && cambia[j]) j++;
      let k = j; while (k < rows.length && !cambia[k] && k - j < 7) k++;
      if (k < rows.length && cambia[k]) { fin = k; continue; }
      fin = Math.min(rows.length, j + 3); break;
    }
    if (out.length && ini < out[out.length - 1]._fin) ini = out[out.length - 1]._fin;
    const tramo = rows.slice(ini, fin);
    const a0 = tramo.find((r) => r.original)?.original ?? 0; const b0 = tramo.find((r) => r.modified)?.modified ?? 0;
    const na = tramo.filter((r) => r.type !== 'added').length; const nb = tramo.filter((r) => r.type !== 'removed').length;
    out.push({ h: `@@ -${a0},${na} +${b0},${nb} @@`, _fin: fin, lines: tramo.map((r) => [r.type === 'added' ? '+' : r.type === 'removed' ? '-' : ' ', r.original ?? null, r.modified ?? null, r.text]) });
    i = fin;
  }
  return out;
}

async function cargarDiff(a: Ambito, c: { path: string; orig: string | null }) {
  const k = `${a.clave}|${c.path}`;
  if (diffs.has(k)) return;
  diffs.set(k, 'cargando');
  try {
    const t = a.sesion != null ? await sesionesApi.diffTexts(a.sesion, c.path, c.orig) : await git.diffTexts(rutaDe(a.pid)!, c.path, c.orig);
    diffs.set(k, t.old.length + t.new.length > MAX ? 'El diff es demasiado grande para mostrarlo aquí.' : hunks(t.old, t.new));
  } catch (err) { diffs.set(k, String(err)); }
  pintarPronto();
}

export function archivoDiff(a: Ambito, c: { path: string; mk: string; add: number; del: number; orig: string | null }) {
  const k = `${a.clave}|${c.path}`; const d = diffs.get(k);
  if (d === undefined) void cargarDiff(a, c);
  return diffHtml(c, d);
}

/** Un archivo del diff con el marcado del Artifact; `d` son hunks, «cargando» o un error. */
export function diffHtml(c: { path: string; mk: string; add: number; del: number }, d: any) {
  const cuerpo = Array.isArray(d)
    ? d.map((h: any) => { const id = `${c.path.split('/').pop()}:${h.lines.find((l: any) => l[2])?.[2] || ''}`; return `<div class="hunk ${S.act.hunk === id ? 'sel' : ''}"><div class="hunk-h" data-act="selhunk" data-h="${esc(id)}" role="button" tabindex="0"><span>${esc(h.h)}</span><span>${S.act.hunk === id ? 'Seleccionado' : 'Seleccionar'}</span></div>
      ${h.lines.map(([sg, x, y, tx]: any) => `<div class="dl ${sg === '+' ? 'add' : sg === '-' ? 'del' : ''}"><span class="ln">${x ?? ''}</span><span class="ln">${y ?? ''}</span><span class="sg" aria-label="${sg === '+' ? 'añadida' : sg === '-' ? 'eliminada' : ''}">${sg === '+' ? '+' : sg === '-' ? '−' : ''}</span><span class="tx">${esc(tx)}</span></div>`).join('')}</div>`; }).join('')
    : `<div class="dl"><span class="ln"></span><span class="ln"></span><span class="sg"></span><span class="tx">${esc(d === 'cargando' || d === undefined ? 'Cargando…' : d)}</span></div>`;
  return `<div class="diff-file"><div class="diff-fh"><span class="mk">${esc(c.mk)}</span><span class="p" title="${esc(c.path)}">${esc(c.path)}</span><span class="mono" style="font-size:11.5px;color:var(--t2)">+${c.add} −${c.del}</span></div>${cuerpo}</div>`;
}

function vistaDiff() {
  const a = ambito(); if (!a) return '';
  const e = estados.get(a.clave); const cs = cambiosDe(a);
  const solo = S.lens.diffPath as string | undefined;
  const lista = solo ? cs.filter((c) => c.path === solo) : cs;
  const destino = `${e?.rama ?? a.rama ?? '—'} @ ${(e?.head ?? '').slice(0, 7) || '—'}`;
  const baseTxt = a.base ? `${a.base}${a.baseCommit ? ` @ ${a.baseCommit.slice(0, 7)}` : ''}` : 'HEAD';
  const vacio = !e || e.cargando ? 'Cargando cambios…' : e.error ? e.error : 'Sin cambios sin confirmar.';
  return `<div class="lens-sub"><span>Base <b class="mono">${esc(baseTxt)}</b></span>${icon('fwd')}<span>Destino <b class="mono">${esc(destino)}</b></span><span>·</span><span>${a.sesion != null ? 'Esta sesión' : 'Carpeta del proyecto'} · ${cs.length} ${cs.length === 1 ? 'archivo' : 'archivos'}</span>${solo ? `<span style="flex:1"></span><button class="btn sm ghost" data-act="diffall">Ver todos</button>` : ''}</div>
   ${S.act.hunk ? `<div class="lens-sub" style="color:var(--t1)">${icon('check')} Hunk seleccionado · <span class="mono">${esc(S.act.hunk)}</span><span style="flex:1"></span><button class="btn sm" data-act="hunkref">Referenciar en el compositor</button></div>` : ''}
   <div class="diff">${lista.map((c) => archivoDiff(a, c)).join('') || `<div class="empty"><h3 style="font-size:17px;font-family:var(--sans);font-weight:600">${esc(vacio)}</h3></div>`}</div>`;
}

// ── Observar ────────────────────────────────────────────────────────────

let tocados: (sid: string) => { editados: string[]; leidos: string[] } = () => ({ editados: [], leidos: [] });
export const fijarTocados = (f: typeof tocados) => { tocados = f; };

function observar() {
  const s = S.sessions[S.session]; const a = ambito();
  if (!s || !a) return '';
  const t = tocados(s.id);
  const rel = (p: string) => relativa(a.raiz, p);
  const cs = cambiosDe(a);
  const editados = [...new Set([...t.editados.map(rel)])];
  const leidos = [...new Set(t.leidos.map(rel))].filter((p) => !editados.includes(p));
  if (!editados.length && !leidos.length) return `<div class="lens-sub">Ámbito <b class="mono">Esta sesión</b></div><div class="empty"><h3 style="font-size:17px;font-family:var(--sans);font-weight:600">Esta sesión aún no ha tocado archivos.</h3><p>Observar lista solo lo que la sesión activa ha leído o modificado. Para ver todo el proyecto, abre Archivos.</p><button class="btn sm" data-act="opentool" data-t="archivos">Abrir Archivos</button></div>`;
  if (S.follow === 'on' && editados.length) S.obsSel = editados[editados.length - 1];
  if (!editados.includes(S.obsSel) && !leidos.includes(S.obsSel)) S.obsSel = editados[editados.length - 1] ?? leidos[0];
  const id = registrar(a, S.obsSel); const f = FILES[id];
  const texto = f.cargando ? 'Cargando…' : f.error ? `No se pudo leer: ${f.error}` : f.text;
  return `<div class="lens-sub">Ámbito <b class="mono">Esta sesión</b><span>·</span><span class="mono">${esc(s.wt || base(a.raiz))}</span><span style="flex:1"></span>
    <button class="btn sm ${S.follow === 'on' ? 'primary' : ''}" data-act="follow" aria-pressed="${S.follow === 'on'}">${icon('eye')} ${S.follow === 'on' ? 'Siguiendo a ' + (PROVIDERS[s.provider]?.name ?? '') : S.follow === 'suspended' ? 'Seguir de nuevo' : 'Seguir agente'}</button></div>
    ${S.follow === 'suspended' ? `<div class="lens-sub" style="color:var(--t1)">${icon('pause')} Seguimiento suspendido porque estás leyendo. El archivo no cambiará solo.</div>` : ''}
    <div style="padding:6px 8px">${editados.map((p) => { const c = cs.find((x) => x.path === p); return `<button class="file-row ${S.obsSel === p ? 'sel' : ''}" data-act="obsfile" data-p="${esc(p)}"><span class="mk">${esc(c?.mk ?? 'M')}</span><span class="fp"><bdi>${esc(p)}</bdi></span><span class="st">${c ? `+${c.add} −${c.del}` : 'modificado'}</span></button>`; }).join('')}
    ${leidos.map((p) => `<div class="file-row ${S.obsSel === p ? 'sel' : ''}" data-act="obsfile" data-p="${esc(p)}" role="button" tabindex="0" style="color:var(--t3)"><span class="mk">L</span><span class="fp"><bdi>${esc(p)}</bdi></span><span class="st">leído</span></div>`).join('')}</div>
    <div class="breadcrumb" style="border-top:1px solid var(--hair)">${icon('file')}<span class="mono">${esc(S.obsSel)}</span><span class="grow"></span>${cs.some((c) => c.path === S.obsSel) ? '<button class="btn sm ghost" data-act="obsdiff">Ver diff</button>' : ''}</div>
    <div class="editor" id="obsprev" data-follow-watch><div class="gutter">${texto.split('\n').map((_: string, i: number) => `<div>${i + 1}</div>`).join('')}</div><div class="ed-text" tabindex="0" aria-label="Vista previa de solo lectura">${window.highlight(texto, f.lang)}</div></div>`;
}

// ── Montaje ─────────────────────────────────────────────────────────────

export function invalidarCambios() { estados.clear(); diffs.clear(); pintarPronto(); }

export function montarHerramientas() {
  // Pestañas iniciales reales (las del Artifact apuntan a sus ejemplos).
  S.lens.tabs.archivos = [{ id: '__tree', label: 'Proyecto', fixed: true }];
  S.lens.tabs.revision = [{ id: 'diff', label: 'Cambios' }];
  S.lens.active.archivos = '__tree'; S.lens.active.revision = 'diff';
  for (const k of Object.keys(FILES)) delete FILES[k];

  window.renderTree = arbol;
  window.renderObservar = observar;
  window.renderDiffView = vistaDiff;

  const pintarEditor: (id: string) => string = window.renderEditor;
  window.renderEditor = function renderEditor(id: string) {
    const f = FILES[id];
    if (f?.cargando) return `<div class="breadcrumb">${icon('folder')}<span>${esc(PROJECTS.find((p) => p.id === f.proj)?.name ?? '')}</span><span>/</span><span class="mono">${esc(f.path)}</span></div><div class="empty"><p>Cargando…</p></div>`;
    if (f?.error) return `<div class="breadcrumb">${icon('folder')}<span class="mono">${esc(f.path)}</span></div><div class="empty"><h3 style="font-size:17px;font-family:var(--sans);font-weight:600">${f.error === 'demasiado grande' ? 'El archivo es demasiado grande para abrirlo aquí.' : 'No se pudo abrir el archivo.'}</h3><p>${esc(f.error === 'demasiado grande' ? 'Ábrelo en tu editor desde el menú del archivo.' : f.error)}</p></div>`;
    return pintarEditor(id);
  };

  const abrir: (id: string, el?: HTMLElement) => void = window.openFile;
  window.openFile = function openFile(id: string, fromEl?: HTMLElement) {
    if (!FILES[id]) {
      const a = ambito(); const rel = (fromEl?.dataset.rel ?? id.split(':').slice(1).join(':')) || id;
      if (a) id = registrar(a, rel);
    }
    abrir(id, fromEl);
  };
  ACT.openfile = (el) => window.openFile(el.dataset.file, el);
  ACT.treedir = (el) => { const p = el.dataset.path!; if (abiertos.has(p)) abiertos.delete(p); else abiertos.add(p); render(); };
  ACT.obsdiff = () => { S.lens.diffPath = S.obsSel; S.act.hunk = null; window.openTool('revision', 'diff'); };
  ACT.diffall = () => { delete S.lens.diffPath; render(); };

  window.saveFile = async function saveFile(id: string) {
    const tab = S.lens.tabs.archivos.find((t: any) => t.id === id); const f = FILES[id];
    if (!tab || !tab.dirty || !f) return;
    tab.saving = true; render();
    try {
      if (f.session == null && f.scoped && typeof f.sha256 === 'string') {
        f.sha256 = await api.scopedWriteText(f.scoped.hostId, f.scoped.projectId, { kind: 'general' }, f.path, tab.text, f.sha256);
      } else {
        await api.writeText(f.abs, tab.text, f.session, f.text);
      }
      f.text = tab.text; tab.saving = false; tab.dirty = false; tab.saveErr = false; tab.stitch = true; render();
      setTimeout(() => { tab.stitch = false; const st = document.querySelector(`[data-tab="${CSS.escape(id)}"] .stitch`) as HTMLElement | null; if (st) { st.style.transition = 'opacity .18s'; st.style.opacity = '0'; setTimeout(() => st.remove(), 200); } }, 900);
      invalidarCambios();
    } catch (err) { tab.saving = false; tab.saveErr = true; toast(`No se pudo guardar: ${err}`); render(); }
  };

  // Al cambiar de sesión o terminar un turno, los cambios se vuelven a leer.
  let ultima = '';
  alPintar(() => {
    if (S.dest !== 'workbench' || !S.lens.open) return;
    const a = ambito(); if (!a) return;
    if (a.clave !== ultima) { ultima = a.clave; dirs.clear(); }
  });
  window.addEventListener('filigranas:catalogo', invalidarCambios);
}
