// Lógica pura del panel de notificaciones (Atención): posicionamiento anclado,
// agrupación, firma estable para evitar repintados destructivos y navegación.

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface PosicionPanel {
  left: number;
  top: number;
  width: number;
  maxHeight: number;
  anchorX: number;
  placement: 'below' | 'above';
  bottomAnchor: number;
}

export interface OpcionesPosicion {
  preferredWidth?: number;
  margin?: number;
  gap?: number;
  minHeight?: number;
  maxPreferredHeight?: number;
}

export interface AvisoAtencion {
  proj?: string;
  project?: string;
  icon?: string;
  t?: string;
  s?: string;
  act?: string;
  id?: string;
  at?: number | null;
  perm?: unknown;
  reanudable?: boolean;
}

export type DestinoNavegacion =
  | { kind: 'session'; sessionId: string }
  | { kind: 'task'; taskId: string; projectId: string | null }
  | { kind: 'project'; projectId: string }
  | { kind: 'stage'; stageId: string; projectId: string | null }
  | { kind: 'none' };

/**
 * Calcula las coordenadas del panel anclado a la campana, acotado al contenedor
 * visible (`bounds`) para que nunca quede descolgado ni provoque scroll horizontal.
 */
export function calcularPosicionPanel(
  bell: Rect,
  bounds: Bounds,
  opts: OpcionesPosicion = {},
): PosicionPanel {
  const preferredWidth = opts.preferredWidth ?? 388;
  const margin = opts.margin ?? 8;
  const gap = opts.gap ?? 7;
  const minHeight = opts.minHeight ?? 140;
  const maxPreferredHeight = opts.maxPreferredHeight ?? 460;

  const innerLeft = bounds.left + margin;
  const innerRight = Math.max(innerLeft + 160, bounds.right - margin);
  const innerTop = bounds.top + margin;
  const innerBottom = Math.max(innerTop + 96, bounds.bottom - margin);

  const availWidth = Math.max(160, innerRight - innerLeft);
  const width = Math.round(Math.min(preferredWidth, availWidth));
  const maxLeft = Math.max(innerLeft, innerRight - width);
  const left = Math.round(Math.max(innerLeft, Math.min(bell.right - width, maxLeft)));

  const bellCenterX = bell.left + bell.width / 2;
  const anchorPad = Math.min(14, Math.floor(width / 6));
  const anchorX = Math.round(Math.max(anchorPad, Math.min(width - anchorPad, bellCenterX - left)));

  const belowTop = bell.bottom + gap;
  const availBelow = Math.floor(innerBottom - belowTop);
  const bottomAnchor = Math.round(bell.top - gap);
  const availAbove = Math.floor(bottomAnchor - innerTop);

  if (availBelow >= minHeight || availBelow >= availAbove) {
    const top = Math.round(Math.max(innerTop, belowTop));
    const maxHeight = Math.max(96, Math.min(maxPreferredHeight, Math.floor(innerBottom - top)));
    return { left, top, width, maxHeight, anchorX, placement: 'below', bottomAnchor };
  }

  const maxHeight = Math.max(96, Math.min(maxPreferredHeight, availAbove));
  const top = Math.round(Math.max(innerTop, bottomAnchor - maxHeight));
  return { left, top, width, maxHeight, anchorX, placement: 'above', bottomAnchor };
}

/** Intersección del contenedor de ventana con el viewport real. */
export function acotarVentana(
  winRect: Bounds | null | undefined,
  viewportWidth: number,
  viewportHeight: number,
): Bounds {
  const vw = Math.max(200, viewportWidth);
  const vh = Math.max(200, viewportHeight);
  if (!winRect || winRect.right <= winRect.left || winRect.bottom <= winRect.top) {
    return { left: 0, top: 0, right: vw, bottom: vh };
  }
  return {
    left: Math.max(0, winRect.left),
    top: Math.max(0, winRect.top),
    right: Math.min(vw, winRect.right),
    bottom: Math.min(vh, winRect.bottom),
  };
}

export function claveAviso(x: AvisoAtencion): string {
  return [x.project ?? '', x.proj ?? '', x.act ?? '', x.id ?? '', x.icon ?? '', x.t ?? '', x.s ?? ''].join('|');
}

export function agruparAvisos(items: AvisoAtencion[]): Array<{ proyecto: string; items: AvisoAtencion[] }> {
  const mapa = new Map<string, AvisoAtencion[]>();
  for (const item of items) {
    const proyecto = item.proj?.trim() || 'General';
    let lista = mapa.get(proyecto);
    if (!lista) {
      lista = [];
      mapa.set(proyecto, lista);
    }
    lista.push(item);
  }
  return Array.from(mapa.entries(), ([proyecto, list]) => ({ proyecto, items: list }));
}

export function firmaAvisos(
  items: AvisoAtencion[],
  unread: Record<string, boolean> | undefined,
  leidos: ReadonlySet<string>,
): string {
  return items
    .map((x) => {
      const k = claveAviso(x);
      const u = x.act === 'session' && x.id && unread?.[x.id] ? '1' : '0';
      const l = leidos.has(k) ? '1' : '0';
      return `${k}#${u}${l}#${x.at ?? ''}`;
    })
    .join('\n');
}

export function destinoNavegacion(item: { act?: string; id?: string; project?: string }): DestinoNavegacion {
  const act = item.act ?? '';
  const id = item.id ?? '';
  const projectId = item.project || null;
  if (act === 'session' && id) return { kind: 'session', sessionId: id };
  if ((act === 'iniciotask' || act === 'task') && id) return { kind: 'task', taskId: id, projectId };
  if (act === 'openproj' && id) return { kind: 'project', projectId: id };
  if (act === 'stage' && id) return { kind: 'stage', stageId: id, projectId };
  return { kind: 'none' };
}

export function etiquetaContador(n: number): string {
  if (n <= 0) return 'en calma';
  return n === 1 ? '1 pendiente' : `${n} pendientes`;
}

export function etiquetaTipo(icon?: string): string {
  switch (icon) {
    case 'lock':
      return 'Permiso';
    case 'pause':
      return 'En pausa';
    case 'review':
      return 'Revisión';
    case 'warn':
      return 'CI';
    case 'pr':
      return 'PR';
    default:
      return 'Aviso';
  }
}
