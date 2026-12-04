/**
 * Cursor vectorial propio de Filigranas para Browser QA (QA-03):
 * guante blanco de dibujo animado con contorno grafito, hotspot preciso en (6, 2)
 * sobre 28x28 px, overlay no intrusivo que respeta Calma y reduced-motion.
 */

export type QaCursorState = 'hidden' | 'idle' | 'moving' | 'clicking' | 'user_control';

export type QaCursorSpec = {
  sizePx: number;
  hotspotX: number;
  hotspotY: number;
  pointerEvents: 'none';
  animated: boolean;
  visible: boolean;
  svg: string;
};

export const QA_CURSOR_SIZE_PX = 28;
export const QA_CURSOR_HOTSPOT = { x: 6, y: 2 } as const;

export const QA_GLOVE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="${QA_CURSOR_SIZE_PX}" height="${QA_CURSOR_SIZE_PX}" viewBox="0 0 28 28" fill="none" aria-hidden="true">
  <path d="M7 2.5C8.2 2.5 9.2 3.5 9.2 4.7V11.2C9.8 10.6 10.6 10.3 11.4 10.5C12.3 10.7 12.9 11.4 13.1 12.2C13.7 11.7 14.5 11.5 15.3 11.7C16.2 12 16.8 12.7 17 13.5C17.6 13.1 18.4 13 19.1 13.3C20.1 13.7 20.7 14.7 20.7 15.8V19.6C20.7 22.9 18.1 25.5 14.8 25.5H11.6C9.1 25.5 7 24 6 21.8L3.4 16.3C2.9 15.2 3.4 13.9 4.5 13.4C5.4 13 6.5 13.3 7 14.1V4.7C7 3.5 5.8 2.5 7 2.5Z" fill="#FFFFFF" stroke="#1F2328" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/>
  <path d="M10.5 17.5V21M13.5 17.5V21M16.5 17.5V21" stroke="#1F2328" stroke-width="1.2" stroke-linecap="round"/>
</svg>`;

export function resolveQaCursorSpec(
  state: QaCursorState,
  opts: { calmMode?: boolean; reducedMotion?: boolean } = {},
): QaCursorSpec {
  const visible = state === 'idle' || state === 'moving' || state === 'clicking';
  const animated = visible && !opts.calmMode && !opts.reducedMotion && state !== 'idle';
  return {
    sizePx: QA_CURSOR_SIZE_PX,
    hotspotX: QA_CURSOR_HOTSPOT.x,
    hotspotY: QA_CURSOR_HOTSPOT.y,
    pointerEvents: 'none',
    animated,
    visible,
    svg: QA_GLOVE_SVG,
  };
}

/** Calcula la posición CSS (left, top) alineando el hotspot exactamente con (targetX, targetY). */
export function cursorPositionForTarget(targetX: number, targetY: number): { left: number; top: number } {
  return {
    left: targetX - QA_CURSOR_HOTSPOT.x,
    top: targetY - QA_CURSOR_HOTSPOT.y,
  };
}
