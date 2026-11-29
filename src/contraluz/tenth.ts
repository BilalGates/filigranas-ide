import { toast } from './toast';
import { cue } from './sound';
import { batan } from './gestures';

/**
 * Sorpresa de la «décima pasada» y gesto de envío, a partir del evento que el
 * núcleo emite cuando acepta un mensaje (`filigranas:session-sent`). No parchea
 * ninguna función de IPC; el contador es por sesión y se limpia al salir.
 */
export function watchTenthPass(): () => void {
  const counts = new Map<number, number>();
  const timers = new Set<number>();
  let seq = 0;
  const on = (e: Event) => {
    const id = (e as CustomEvent<{ id: number }>).detail?.id; if (id == null) return;
    cue('enviar', { key: `send:${id}:${++seq}` }); batan();
    const n = (counts.get(id) ?? 0) + 1; counts.set(id, n);
    if (n === 10) { const t = window.setTimeout(() => { timers.delete(t); toast('Décima pasada en esta sesión · el tejido ya se sostiene solo'); }, 700); timers.add(t); }
  };
  window.addEventListener('filigranas:session-sent', on);
  return () => { window.removeEventListener('filigranas:session-sent', on); timers.forEach((t) => window.clearTimeout(t)); };
}
