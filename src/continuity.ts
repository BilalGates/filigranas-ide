import { terminalHost } from './terminalHost.ts';

/**
 * Contexto de trabajo que sobrevive al desmontar y volver a montar una vista.
 * Vive en memoria del proceso: no se persiste entre reinicios (para eso están
 * `filigranas.context.v1`, los borradores y la base de datos).
 */

export type TerminalTab = {
  id: number;
  project: string;
  number: number;
  session?: number;
  label?: string;
  initial?: string;
};

type State = {
  startupConfirmed: boolean;
  terminals: TerminalTab[];
  selectedTerminal: Record<string, number>;
  terminalOpen: boolean;
  nextTerminal: number;
};

const state: State = {
  startupConfirmed: false,
  terminals: [],
  selectedTerminal: {},
  terminalOpen: false,
  nextTerminal: 1,
};

export const continuity = {
  get startupConfirmed() { return state.startupConfirmed; },
  confirmStartup() { state.startupConfirmed = true; },

  get terminals(): readonly TerminalTab[] { return state.terminals; },
  get selectedTerminal(): Readonly<Record<string, number>> { return state.selectedTerminal; },
  get terminalOpen() { return state.terminalOpen; },
  setTerminals(tabs: TerminalTab[], selected: Record<string, number>, open: boolean) {
    state.terminals = tabs;
    state.selectedTerminal = selected;
    state.terminalOpen = open;
    // Un terminal aparcado cuya pestaña ya se cerró termina su proceso.
    terminalHost.closeParked((key) => tabs.some((t) => `t${t.id}` === key));
  },
  /** Identificadores únicos en todo el proceso, para que ninguna interfaz reutilice uno vivo. */
  nextTerminalId() { return state.nextTerminal++; },
};

/** Motivos que impiden cambiar de interfaz ahora (p. ej. un archivo sin guardar). */
const guards = new Set<() => string | null>();

export function registerSwitchGuard(fn: () => string | null) {
  guards.add(fn);
  return () => { guards.delete(fn); };
}

export function switchBlockers(): string[] {
  const out: string[] = [];
  for (const fn of guards) {
    try {
      const reason = fn();
      if (reason) out.push(reason);
    } catch { /* un guardián roto no bloquea */ }
  }
  return out;
}

/** Solo para pruebas. */
export function resetContinuity() {
  state.startupConfirmed = false;
  state.terminals = [];
  state.selectedTerminal = {};
  state.terminalOpen = false;
  state.nextTerminal = 1;
  guards.clear();
}
