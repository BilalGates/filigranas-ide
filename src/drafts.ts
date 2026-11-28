// Borradores del editor (F09, D04).
//
// Mientras la app está abierta, los cambios viven en los modelos de Monaco.
// Este módulo lleva la cuenta de los archivos modificados para que el cierre
// pueda preguntar, y guarda en el almacenamiento local solo los borradores que
// el usuario decide conservar al cerrar. Al volver a abrir el archivo, el
// editor los recupera; se borran al guardar o al descartarlos.
//
// Alcance: archivos del editor. El texto sin enviar del chat y la cola local
// siguen en memoria y no se recuperan tras cerrar.

export type Pending = {
  path: string;
  session: number | null;
  /** Contenido actual del modelo. */
  content: () => string;
  /** Contenido del disco sobre el que se editó. */
  disk: () => string;
  /** Se guardó `content` fuera del editor: actualiza su base. */
  saved?: (content: string) => void;
};

export type StoredDraft = { content: string; disk: string; at: number };

export type DraftStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export const DRAFTS_KEY = 'filigranas.borradores';

const pending = new Map<string, Pending>();
const listeners = new Set<(count: number) => void>();

const notify = () => listeners.forEach((fn) => fn(pending.size));

export function markDirty(entry: Pending) {
  const had = pending.has(entry.path);
  pending.set(entry.path, entry);
  if (!had) notify();
}

export function markClean(path: string) {
  if (pending.delete(path)) notify();
}

export function pendingFiles(): Pending[] {
  return [...pending.values()];
}

/** Avisa con el número de archivos sin guardar cada vez que cambia. */
export function onPendingChange(fn: (count: number) => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

function readAll(store: DraftStore): Record<string, StoredDraft> {
  try {
    const value = JSON.parse(store.getItem(DRAFTS_KEY) ?? '{}');
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

function writeAll(store: DraftStore, all: Record<string, StoredDraft>) {
  if (Object.keys(all).length) store.setItem(DRAFTS_KEY, JSON.stringify(all));
  else store.removeItem(DRAFTS_KEY);
}

/** Conservar borrador: guarda el contenido sin tocar el archivo. */
export function keepDrafts(store: DraftStore, files: Pending[], at = Date.now()) {
  const all = readAll(store);
  for (const f of files) all[f.path] = { content: f.content(), disk: f.disk(), at };
  writeAll(store, all);
}

export function storedDraft(store: DraftStore, path: string): StoredDraft | null {
  const d = readAll(store)[path];
  return d && typeof d.content === 'string' && typeof d.disk === 'string' ? d : null;
}

export function dropDrafts(store: DraftStore, paths: string[]) {
  const all = readAll(store);
  let changed = false;
  for (const p of paths) if (p in all) { delete all[p]; changed = true; }
  if (changed) writeAll(store, all);
}

/**
 * Cómo reabrir un archivo con borrador conservado. Si el disco cambió desde
 * que se tomó el borrador, se recupera igualmente y se muestra como conflicto
 * para que el usuario elija; nunca se sobrescribe el disco sin guardar.
 */
export function recovery(draft: StoredDraft | null, diskNow: string) {
  if (!draft || draft.content === diskNow) return null;
  return { content: draft.content, base: draft.disk, conflict: draft.disk !== diskNow };
}

/** Guardar al cerrar: escribe cada archivo; devuelve los que fallaron. */
export async function saveAll(
  files: Pending[],
  write: (path: string, content: string, session: number | null, expected: string) => Promise<unknown>,
) {
  const failed: { path: string; error: string }[] = [];
  for (const f of files) {
    const content = f.content();
    try {
      await write(f.path, content, f.session, f.disk());
      f.saved?.(content);
      if (f.content() === content) markClean(f.path);
    } catch (e) {
      failed.push({ path: f.path, error: String(e) });
    }
  }
  return failed;
}

/** Solo para pruebas. */
export function resetPending() {
  pending.clear();
  notify();
}

export function localDraftStore(): DraftStore {
  try {
    return localStorage;
  } catch {
    const mem = new Map<string, string>();
    return { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v), removeItem: (k) => void mem.delete(k) };
  }
}
