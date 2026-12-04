import { decodeSelection, emptySelection, rememberSelection, restoreSelection, validSelection, type SelectionContext, type SelectionSession } from '../workspaceSelection.ts';
import { trasPintar, pintarPronto } from './ciclo';
import { M, idPm, idSesion, numSesion, rutaDe } from './modelo';
import { archivada } from './sesiones';

const STORAGE = 'filigranas.workspace-selection.v1';
export function montarSeleccion() {
  // Discard the specimen selection before the first real catalogue.
  S.project = null; S.session = null; S.lastSession = {};
  let saved = emptySelection();
  let readable = false;
  let corrupt = false;
  let error = '';
  let accepted: SelectionContext | null = null;
  let baseline = '';
  let applying = false;
  let explicit = false;
  let pending: { context: SelectionContext; project: string; session: SelectionSession }[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  const archivedIds = () => new Set(M.catalogo.filter((s) => S.archived[idSesion(s.id)] || archivada(idSesion(s.id))).map((s) => s.id));
  const key = () => JSON.stringify([M.ws?.hostId, M.ws?.root, S.project, S.session]);
  const sameScope = (c: SelectionContext) => c.hostId === M.ws?.hostId && c.root === M.ws?.root;
  const localDraft = (c: SelectionContext, id: unknown, pid: string) => typeof id === 'string' && /^n\d+$/.test(id) && S.sessions[id]?.project === pid && c.projects.includes(rutaDe(pid) ?? '');
  const report = (operation: string, err: unknown) => {
    const message = `No se pudo ${operation} la selección del espacio. Los cambios de selección pueden no estar guardados; se reintentará al seleccionar o recuperar el foco.`;
    if (error !== message) { console.error(message, err); toast(message); }
    error = message;
  };
  function read() {
    let raw: string | null;
    try { raw = localStorage.getItem(STORAGE); }
    catch (err) { readable = false; report('leer', err); return false; }
    try { saved = decodeSelection(raw); readable = true; corrupt = false; return true; }
    catch (err) { readable = false; corrupt = true; report('leer', err); return false; }
  }
  function recovered() { if (error) { error = ''; toast('Almacenamiento de selección recuperado'); } }
  function retryLater() {
    if (timer !== null || corrupt) return;
    timer = setTimeout(() => { timer = null; retry(false); }, 500);
  }
  function flush() {
    if (!pending.length || !read()) return false;
    const next = pending.reduce((value, change) => rememberSelection(value, change.context, change.project, change.session), saved);
    try { localStorage.setItem(STORAGE, JSON.stringify(next)); saved = next; pending = []; recovered(); return true; }
    catch (err) { report('guardar', err); return false; }
  }
  function restore(force: boolean) {
    const c = accepted;
    if (!c || !sameScope(c)) return;
    applying = true;
    try {
      const inMemory = pending.reduce((value, change) => rememberSelection(value, change.context, change.project, change.session), saved);
      const restored = restoreSelection(inMemory, c);
      const drafts = !force ? Object.entries(S.lastSession).filter(([pid, id]) => localDraft(c, id, pid)) : [];
      const currentPath = S.project ? rutaDe(S.project) : null;
      const currentSid = S.session === idPm(S.project) ? 'pm' : numSesion(S.session);
      const keepCurrent = !force && currentPath && validSelection(c, currentPath, currentSid);
      const current = [S.project, S.session];
      S.lastSession = {};
      for (const [path, sid] of restored.last) {
        const pid = M.pid.get(path); if (pid) S.lastSession[pid] = sid === 'pm' ? idPm(pid) : idSesion(sid);
      }
      for (const [pid, id] of drafts) S.lastSession[pid] = id;
      if (keepCurrent) S.lastSession[current[0]] = current[1];
      if (force || (!localDraft(c, S.session, S.project) && (!currentPath || !validSelection(c, currentPath, currentSid)))) {
        S.project = restored.project ? M.pid.get(restored.project) ?? null : null;
        S.session = S.project ? (restored.session === 'pm' ? idPm(S.project) : idSesion(restored.session as number)) : null;
      }
      baseline = key();
    } finally { applying = false; }
  }
  function retry(automatic = true) {
    const wasReadable = readable;
    const hadPending = pending.length > 0;
    const ok = hadPending ? flush() : read();
    if (ok) {
      if (!wasReadable && !hadPending) { restore(false); pintarPronto(); }
      recovered();
    } else if (automatic) retryLater();
  }
  function observe() {
    if (applying || !accepted || !sameScope(accepted)) return;
    const changed = key() !== baseline;
    baseline = key();
    if (!explicit || !changed) return;
    const path = S.project ? rutaDe(S.project) : null;
    const sid = S.session === idPm(S.project) ? 'pm' : numSesion(S.session);
    const c = { ...accepted, archived: archivedIds() };
    if (!path || !validSelection(c, path, sid)) return;
    pending = pending.filter((change) => change.context.hostId !== c.hostId || change.context.root !== c.root || change.project !== path);
    pending.push({ context: c, project: path, session: sid });
    if (!flush()) retryLater();
  }
  // These entry points express a selection, including palette and keyboard actions.
  function selecting(action: () => void) {
    const needsRetry = !!error;
    explicit = true;
    try { action(); observe(); } finally { explicit = false; }
    if (needsRetry && error) retry();
  }
  const select = window.selectSession;
  window.selectSession = (id: string) => selecting(() => select(id));
  const open = window.openProject;
  window.openProject = (id: string, dest?: string) => selecting(() => open(id, dest));
  // Panel activation can occur without a full paint; menu choices can select a panel session.
  for (const name of ['pointerdown', 'focusin', 'click', 'keydown']) window.addEventListener(name, (event) => {
    if (!event.isTrusted || !(event.target instanceof Element) || !event.target.closest('[data-chat-panel], #menu, [data-act=chatsplit], [data-act=chatclose], [data-act=chatchoose]')) return;
    explicit = true;
    queueMicrotask(() => { try { observe(); } finally { explicit = false; } });
  }, true);
  ACT.restablecerSeleccionLocal = () => {
    if (!corrupt) return;
    // A stale action must never discard a document repaired in another window.
    try {
      const current = localStorage.getItem(STORAGE);
      let healthy = false;
      try { decodeSelection(current); healthy = true; } catch { /* Still corrupt: explicit reset is available. */ }
      if (healthy) { retry(false); pintarPronto(); return; }
    } catch (err) { report('restablecer', err); return; }
    // Explicit recovery discards only this corrupt local document, without a backup copy.
    try { localStorage.removeItem(STORAGE); }
    catch (err) { report('restablecer', err); return; }
    saved = emptySelection(); readable = true; corrupt = false; error = '';
    if (pending.length) {
      if (flush()) toast('Selección local restablecida y selección pendiente guardada.');
      else { retryLater(); pintarPronto(); }
    } else toast('Selección local restablecida. El próximo cambio de selección válido se podrá guardar.');
  };
  trasPintar(() => {
    observe();
    if (!corrupt) { document.querySelectorAll('[data-selection-recovery]').forEach((el) => el.remove()); return; }
    if (document.querySelector('[data-selection-recovery]')) return;
    const container = document.querySelector('.toasts');
    if (!container) return;
    const notice = document.createElement('div');
    notice.className = 'toast'; notice.dataset.selectionRecovery = 'true'; notice.setAttribute('role', 'alert');
    notice.textContent = 'La selección local guardada no es válida. Restablecer descarta todo el documento local de selección guardada. ';
    const button = document.createElement('button');
    button.dataset.act = 'restablecerSeleccionLocal'; button.textContent = 'Restablecer selección local';
    notice.append(button); container.append(notice);
  });
  window.addEventListener('focus', () => retry());
  window.addEventListener('filigranas:catalogo', () => {
    if (!M.cargado || !M.ws?.hostId) return;
    if (!M.ws.root) { accepted = null; S.project = null; S.session = null; S.lastSession = {}; baseline = key(); return; }
    const force = !accepted || !sameScope(accepted);
    accepted = { hostId: M.ws.hostId, root: M.ws.root, projects: PROJECTS.map((p) => p.ruta as string), sessions: M.catalogo,
      archived: archivedIds() };
    restore(force);
  });
  if (!read()) retryLater();
}
