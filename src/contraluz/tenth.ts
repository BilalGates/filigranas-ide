import { sessions } from '../ipc';
import { toast } from './toast';
import { cue } from './sound';
import { batan } from './gestures';

/**
 * Sorpresa: el décimo mensaje enviado a una sesión deja un aviso. Envuelve el
 * envío real mientras Contraluz está montado y lo restaura al salir; cuenta
 * solo los envíos que el núcleo aceptó.
 */
export function watchTenthPass(): () => void {
  const original = sessions.send;
  const counts = new Map<number, number>();
  sessions.send = ((id: number, ...rest: Parameters<typeof original> extends [number, ...infer R] ? R : never) =>
    original(id, ...rest).then((r) => {
      cue('enviar', { key: `send:${id}:${Date.now()}` }); batan();
      const n = (counts.get(id) ?? 0) + 1; counts.set(id, n);
      if (n === 10) window.setTimeout(() => toast('Décima pasada en esta sesión · el tejido ya se sostiene solo'), 700);
      return r;
    })) as typeof original;
  return () => { sessions.send = original; };
}
