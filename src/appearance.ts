import { useSyncExternalStore } from 'react';

/** Interfaz montada: Trama (estable) o Contraluz (experimental). Independiente del tema. */
export type Appearance = 'trama' | 'contraluz';

export const APPEARANCE_KEY = 'filigranas.apariencia';
export const DEFAULT_APPEARANCE: Appearance = 'trama';

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;

export function readAppearance(storage: Storage | null = safeStorage()): Appearance {
  try {
    return storage?.getItem(APPEARANCE_KEY) === 'contraluz' ? 'contraluz' : DEFAULT_APPEARANCE;
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

function safeStorage(): Storage | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

let current: Appearance = readAppearance();
const listeners = new Set<() => void>();
const beforeSwitch = new Set<(next: Appearance) => void>();

export const getAppearance = () => current;

/** Avisa antes de desmontar la interfaz activa, para que guarde su contexto. */
export function onBeforeAppearanceChange(fn: (next: Appearance) => void) {
  beforeSwitch.add(fn);
  return () => { beforeSwitch.delete(fn); };
}

export function setAppearance(next: Appearance, storage: Storage | null = safeStorage()) {
  if (next === current) return;
  for (const fn of beforeSwitch) {
    try { fn(next); } catch (e) { console.error('apariencia: no se pudo guardar el contexto', e); }
  }
  current = next;
  try { storage?.setItem(APPEARANCE_KEY, next); } catch { /* la elección vale para esta sesión */ }
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export const useAppearance = () => useSyncExternalStore(subscribe, getAppearance, getAppearance);
