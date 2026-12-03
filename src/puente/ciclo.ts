// Ciclo de pintado del Artifact con ganchos del puente.
//
// `render()` del Artifact repinta toda la ventana a partir de S. El puente
// necesita actuar justo antes (ajustar el estado al marco nativo, montar la
// conversación visible) y agrupar los repintados que provoca el streaming.
const antes: (() => void)[] = [];
const despues: (() => void)[] = [];

/** Registra una función que se ejecuta antes de cada pintado. */
export const alPintar = (f: () => void) => { antes.push(f); };
/** Registra una función que se ejecuta después de cada pintado (DOM ya nuevo). */
export const trasPintar = (f: () => void) => { despues.push(f); };

let instalado = false;
export function instalarCiclo() {
  if (instalado) return;
  instalado = true;
  const pintar: (...a: unknown[]) => unknown = window.render;
  window.render = function render(this: unknown, ...args: unknown[]) {
    if (document.documentElement.dataset.cargando !== undefined) return;
    for (const f of antes) f();
    const r = pintar.apply(this, args);
    for (const f of despues) f();
    return r;
  };
}

let pendiente = 0;
/** Repinta en el siguiente fotograma; varias llamadas seguidas pintan una vez. */
export function pintarPronto() {
  if (pendiente) return;
  pendiente = requestAnimationFrame(() => { pendiente = 0; window.render(); });
}
