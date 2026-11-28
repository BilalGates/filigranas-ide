/// Errores con los que el núcleo ya ha retirado la petición: reintentar no puede
/// funcionar, así que la tarjeta se quita y el error se muestra (F41).
const TERMINAL = ['ya no está pendiente', 'ya no está en marcha'];

export function isTerminalResponseError(error: unknown): boolean {
  const text = String(error);
  return TERMINAL.some((t) => text.includes(t));
}
