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
let pintando = false;
export function instalarCiclo() {
  if (instalado) return;
  instalado = true;
  // Sustituir el DOM no es una salida voluntaria del campo de renombrado.
  document.addEventListener('focusout', (event) => {
    if (pintando && (event.target as HTMLElement)?.id === 'rename-in') event.stopImmediatePropagation();
  }, true);
  // Un repintado completo sustituye el DOM: si cae entre pulsar y soltar, el
  // clic se pierde. Los repintados diferidos esperan a que se suelte el botón.
  window.addEventListener('pointerdown', () => {
    pulsado = true;
    if (pendiente) { cancelAnimationFrame(pendiente); pendiente = 0; diferido = true; }
  }, true);
  const soltar = () => { pulsado = false; if (diferido) { diferido = false; pintarPronto(); } };
  window.addEventListener('pointerup', soltar, true);
  window.addEventListener('pointercancel', soltar, true);
  window.addEventListener('blur', soltar);
  const pintar: (...a: unknown[]) => unknown = window.render;
  window.render = function render(this: unknown, ...args: unknown[]) {
    if (document.documentElement.dataset.cargando !== undefined) return;
    for (const f of antes) f();
    const nombre = document.querySelector<HTMLInputElement>('#rename-in')?.value;
    let r: unknown;
    pintando = true;
    try { r = pintar.apply(this, args); }
    finally { pintando = false; }
    const campo = document.querySelector<HTMLInputElement>('#rename-in');
    if (nombre !== undefined && campo) campo.value = nombre;
    for (const f of despues) f();
    return r;
  };
}

let pendiente = 0;
let pulsado = false;
let diferido = false;
/** Repinta en el siguiente fotograma; varias llamadas seguidas pintan una vez.
 *  Con un botón del puntero pulsado, espera a que se suelte. */
export function pintarPronto() {
  if (pulsado) { diferido = true; return; }
  if (pendiente) return;
  pendiente = requestAnimationFrame(() => { pendiente = 0; window.render(); });
}
