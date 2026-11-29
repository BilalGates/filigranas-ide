import { onBeforeAppearanceChange, setAppearance, type Appearance } from './appearance';
import { switchBlockers } from './continuity';
import { terminalHost } from './terminalHost';
import { pendingFiles } from './drafts';
import { registerSwitchGuard } from './continuity';

// Archivos con cambios sin guardar (en cualquiera de las dos interfaces) impiden el cambio.
registerSwitchGuard(() => { const n = pendingFiles().length; return n ? `Hay ${n} ${n === 1 ? 'archivo' : 'archivos'} con cambios sin guardar. Guárdalos o descártalos antes de cambiar.` : null; });

// Al cambiar de interfaz, los terminales de la saliente se aparcan, no se cierran.
onBeforeAppearanceChange(() => terminalHost.beginDetach());

/**
 * Cambia de interfaz si nada lo impide. Devuelve los motivos que lo impiden;
 * vacío si el cambio se hizo.
 */
export function requestAppearance(next: Appearance): string[] {
  const blockers = switchBlockers();
  if (blockers.length) return blockers;
  setAppearance(next);
  return [];
}
