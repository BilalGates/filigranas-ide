import { onBeforeAppearanceChange, setAppearance, type Appearance } from './appearance';
import { switchBlockers } from './continuity';
import { terminalHost } from './terminalHost';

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
