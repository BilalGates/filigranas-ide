/**
 * Algoritmo de capacidad de Workbench (referencia D34): el compositor manda.
 * Primero se pliega el explorador; si aun así no caben conversación y panel,
 * el panel pasa a ocupar la mesa con retorno a la conversación.
 */
export type LayoutIn = { width: number; explorerW: number; hasExplorer: boolean; slot: 'hilos' | 'lente' | null; slotW: number | null; hasRail?: number };
export type LayoutOut = { explorerVisible: boolean; mode: 'thread' | 'parallel' | 'object'; slotW: number; folded: boolean };

export const MIN_CHAT = 440;
export const DIVIDER = 6;
export const slotMin = (slot: 'hilos' | 'lente') => (slot === 'lente' ? 320 : 288);

export function resolveLayout({ width, explorerW, hasExplorer, slot, slotW, hasRail = 48 }: LayoutIn): LayoutOut {
  const area = width - hasRail;
  let explorerVisible = hasExplorer && width > 760;
  if (!slot) {
    // Sin panel: solo se pliega el explorador si la conversación no cabe.
    if (explorerVisible && area - explorerW < MIN_CHAT) explorerVisible = false;
    return { explorerVisible, mode: 'thread', slotW: 0, folded: hasExplorer && !explorerVisible };
  }
  const min = slotMin(slot);
  const fits = (withExplorer: boolean) => area - (withExplorer ? explorerW : 0) >= MIN_CHAT + DIVIDER + min;
  if (explorerVisible && !fits(true)) explorerVisible = false;
  if (!fits(explorerVisible)) return { explorerVisible, mode: 'object', slotW: 0, folded: hasExplorer && !explorerVisible };
  const main = area - (explorerVisible ? explorerW : 0);
  const def = slot === 'lente' ? Math.round((main - DIVIDER) * 0.43) : 312;
  const w = Math.max(min, Math.min(slotW ?? def, main - DIVIDER - MIN_CHAT));
  return { explorerVisible, mode: 'parallel', slotW: w, folded: hasExplorer && !explorerVisible };
}
