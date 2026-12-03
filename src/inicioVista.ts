// Decisiones puras de la página de inicio (composición «retomar y bandeja»).
// Sin dependencias del Artifact ni de Tauri para poder probarlas con node:test.

/** Hasta `max` sesiones para «O retoma»: válidas, sin repetir y sin la principal. */
export function elegirAlternativas(ids: (string | null)[], principal: string | null, esValida: (id: string) => boolean, max = 3): string[] {
  const out: string[] = [];
  for (const id of ids) {
    if (!id || id === principal || out.includes(id) || !esValida(id)) continue;
    out.push(id);
    if (out.length === max) break;
  }
  return out;
}

export interface Novedad { title: string; detail?: string | null }

/** «Mientras no mirabas» en una sola línea: la última novedad y cuántas más hay. */
export function lineaNovedades(actividad: Novedad[]): string {
  const [primera] = actividad;
  if (!primera) return 'Sin novedades desde tu última visita';
  const texto = primera.detail ? `${primera.title} · ${primera.detail}` : primera.title;
  const resto = actividad.length - 1;
  return resto > 0 ? `${texto} · y ${resto} ${resto === 1 ? 'novedad más' : 'novedades más'}` : texto;
}

export interface PermisoVivo { requestId?: string | null; state?: string }

/**
 * Acción directa que «Te esperan» puede ofrecer sin abrir la sesión. Solo hay
 * botones cuando el puente ya sabe contestar: un permiso montado con su
 * petición, o una sesión del núcleo en pausa que se puede retomar.
 */
export function accionDirecta(x: { icon: string; perm?: PermisoVivo | null; reanudable?: boolean }): 'permiso' | 'reanudar' | null {
  if (x.icon === 'lock' && x.perm?.requestId && (x.perm.state === 'pending' || x.perm.state === 'requesting')) return 'permiso';
  if (x.icon === 'pause' && x.reanudable) return 'reanudar';
  return null;
}

/** Cabecera de la regla: «Una decisión te espera», «Tres decisiones te esperan»… */
export function decisiones(n: number): string {
  if (!n) return 'Nada te espera';
  const palabra = ['Una decisión', 'Dos decisiones', 'Tres decisiones', 'Cuatro decisiones'][n - 1] ?? `${n} decisiones`;
  return `${palabra} ${n === 1 ? 'te espera' : 'te esperan'}`;
}
