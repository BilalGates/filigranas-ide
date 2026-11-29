import { useSyncExternalStore } from 'react';

/** Preferencias propias de Contraluz (claves `contraluz.*`, como en la referencia). */
export type ThemePref = 'sistema' | 'claro' | 'oscuro';
export type Atmos = 'viva' | 'quieta' | 'apagada';
export type Intensity = 'sutil' | 'plena' | 'ceremonia';
export type Mx = { intensity: Intensity; dyn: boolean; frame: boolean; sndUI: boolean; sndHitos: boolean; vol: number; mute: boolean; sound: boolean };
export type Prefs = {
  themePref: ThemePref;
  calma: boolean;
  atmos: Atmos;
  grain: boolean;
  transp: boolean;
  density: 'compacta' | 'normal' | 'comoda';
  ts: number;
  semantic: boolean;
  secret: boolean;
  explorerW: number;
  mx: Mx;
};

export const MX_DEF: Mx = { intensity: 'plena', dyn: true, frame: true, sndUI: true, sndHitos: true, vol: .6, mute: false, sound: false };

const get = <T,>(k: string): T | null => { try { const v = localStorage.getItem('contraluz.' + k); return v == null ? null : JSON.parse(v) as T; } catch { return null; } };
const put = (k: string, v: unknown) => { try { localStorage.setItem('contraluz.' + k, JSON.stringify(v)); } catch { /* solo esta sesión */ } };

/** Sin preferencia propia, Contraluz arranca con el tema elegido en Trama. */
function initialTheme(): ThemePref {
  const own = get<ThemePref>('themePref');
  if (own === 'sistema' || own === 'claro' || own === 'oscuro') return own;
  try {
    const trama = localStorage.getItem('filigranas.tema');
    if (trama === 'claro' || trama === 'oscuro') return trama;
  } catch { /* sin almacenamiento */ }
  return 'sistema';
}

let prefs: Prefs = {
  themePref: initialTheme(),
  calma: get<boolean>('calma') ?? false,
  atmos: get<Atmos>('atmos') ?? 'viva',
  grain: get<boolean>('grain') ?? true,
  transp: get<boolean>('transp') ?? true,
  density: get<Prefs['density']>('density') ?? 'normal',
  ts: get<number>('ts') ?? 1,
  semantic: get<boolean>('semantic') ?? false,
  secret: get<boolean>('secret') ?? false,
  explorerW: get<number>('explorerW') ?? 248,
  mx: { ...MX_DEF, ...(get<Partial<Mx>>('mx') ?? {}) },
};
const listeners = new Set<() => void>();

export function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]) {
  if (prefs[key] === value) return;
  prefs = { ...prefs, [key]: value };
  put(key, value);
  listeners.forEach((l) => l());
}
export const setMx = (patch: Partial<Mx>) => setPref('mx', { ...prefs.mx, ...patch });
export const getPrefs = () => prefs;
export const usePrefs = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, getPrefs, getPrefs);

export const sysReduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** 0 sin movimiento · 1 sutil · 2 plena · 3 ceremonia. */
export function motionLevel(p: Prefs = prefs): number {
  if (p.calma || sysReduced()) return 0;
  return { sutil: 1, plena: 2, ceremonia: 3 }[p.mx.intensity] ?? 2;
}
