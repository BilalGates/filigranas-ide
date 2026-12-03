/**
 * Agrupa los cambios de las conversaciones antes de repintar.
 *
 * Con varios agentes trabajando llegan cientos de eventos por segundo (un token
 * de Claude, un fragmento de ACP, cada herramienta aprobada). Procesar cada uno
 * reconstruía la conversación entera y repintaba toda la ventana, y la interfaz
 * dejaba de atender clics. Aquí se marcan las sesiones que cambiaron y se
 * vuelcan juntas, como mucho una vez por `intervalo`; `aplicar` decide si el
 * resultado necesita repintar.
 */
export type Temporizador = {
  poner: (f: () => void, ms: number) => unknown;
  quitar: (t: unknown) => void;
  ahora: () => number;
};

const reloj: Temporizador = {
  poner: (f, ms) => setTimeout(f, ms),
  quitar: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
  ahora: () => Date.now(),
};

export function agruparPintado(
  intervalo: number,
  aplicar: (ids: string[]) => boolean,
  pintar: () => void,
  t: Temporizador = reloj,
) {
  const sucias = new Set<string>();
  let temporizador: unknown = null;
  let ultimo = -Infinity;

  const volcar = () => {
    temporizador = null;
    if (!sucias.size) return;
    const ids = [...sucias];
    sucias.clear();
    ultimo = t.ahora();
    if (aplicar(ids)) pintar();
  };

  return {
    /** La sesión `id` cambió: se volcará en la próxima ventana. */
    marcar(id: string) {
      sucias.add(id);
      if (temporizador != null) return;
      temporizador = t.poner(volcar, Math.max(0, ultimo + intervalo - t.ahora()));
    },
    /** Vuelca ya lo pendiente (p. ej. antes de mostrar una sesión). */
    vaciar() {
      if (temporizador != null) t.quitar(temporizador);
      volcar();
    },
    pendientes: () => sucias.size,
  };
}
