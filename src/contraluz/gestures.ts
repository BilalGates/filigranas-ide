/**
 * Lenguaje de movimiento «Telar»: ocho gestos con Web Animations. Cada uno se
 * dispara desde un evento real (navegación, envío, delegación, lente,
 * interruptores, apertura de un recuerdo, tarea terminada, error) y respeta
 * Calma y el movimiento reducido. Nunca bloquea la acción que acompaña.
 *   pasada · batan · lanzadera · lente · registro · revelado · nudo · rotura
 */
import { getPrefs, motionLevel } from './prefs';

const on = () => motionLevel(getPrefs()) > 0;
const root = () => document.querySelector<HTMLElement>('.cl-root');
const ease = 'cubic-bezier(.22,1,.36,1)';

function overlay(css: Partial<CSSStyleDeclaration>, dur: number, frames: Keyframe[], parent: HTMLElement | null = root()) {
  if (!on() || !parent) return;
  const el = document.createElement('i');
  Object.assign(el.style, { position: 'fixed', pointerEvents: 'none', zIndex: '70' }, css);
  parent.appendChild(el);
  const a = el.animate(frames, { duration: dur, easing: ease, fill: 'forwards' });
  a.onfinish = () => el.remove(); a.oncancel = () => el.remove();
}

/** Pasada: un hilo recorre la vista nueva. */
export function pasada() {
  const m = document.querySelector<HTMLElement>('.cl-root .mesa'); if (!m) return;
  const r = m.getBoundingClientRect();
  overlay({ left: `${r.left}px`, top: `${r.top + 1}px`, width: `${r.width}px`, height: '1px', background: 'linear-gradient(90deg,transparent,var(--t1) 12%,var(--t1) 88%,transparent)', transformOrigin: 'left' },
    560, [{ transform: 'scaleX(0)', opacity: 1 }, { transform: 'scaleX(1)', opacity: 1, offset: .7 }, { transform: 'scaleX(1)', opacity: 0 }]);
}
/** Batán: compresión breve y asiento del compositor al enviar. */
export function batan() {
  if (!on()) return;
  document.querySelector<HTMLElement>('.cl-root .cl-convo:not([hidden]) .co-compose')?.animate([{ transform: 'scale(1)' }, { transform: 'scale(.985,.96)' }, { transform: 'scale(1)' }], { duration: 220, easing: ease });
}
/** Lanzadera: un hilo cruza la ventana de lado a lado. */
export function lanzadera() {
  const y = Math.round(innerHeight * 0.35);
  overlay({ left: '0', top: `${y}px`, width: '100%', height: '1px', background: 'linear-gradient(90deg,transparent,var(--t1) 30%,var(--t1) 70%,transparent)', boxShadow: '0 0 10px 1px color-mix(in srgb,var(--t1) 35%,transparent)' },
    900, [{ transform: 'translateX(-100%)', opacity: 1 }, { transform: 'translateX(0)', opacity: 1, offset: .55 }, { transform: 'translateX(0)', opacity: 0 }]);
}
/** Lente: iris al abrir; persiana al cerrar. */
export function lente(opening: boolean, el: HTMLElement | null) {
  if (!on() || !el) return;
  el.animate(opening ? [{ clipPath: 'inset(0 0 0 100%)', opacity: .6 }, { clipPath: 'inset(0)', opacity: 1 }] : [{ clipPath: 'inset(0)' }, { clipPath: 'inset(50% 0 50% 0)' }], { duration: 260, easing: ease });
}
/** Registro: tope mecánico con rebote mínimo. */
export function registro(el: HTMLElement) {
  if (!on()) return;
  el.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(1.5px)' }, { transform: 'translateY(-.5px)' }, { transform: 'translateY(0)' }], { duration: 160, easing: 'ease-out' });
}
/** Revelado: semitono que se disuelve en imagen. */
export function revelado(el: HTMLElement | null) {
  if (!on() || !el) return;
  el.animate([{ filter: 'blur(3px) contrast(.8)', opacity: .4 }, { filter: 'none', opacity: 1 }], { duration: 380, easing: ease });
}
/** Nudo: el hilo se enlaza en un punto (tarea, guardado). */
export function nudo(x = innerWidth - 24, y = 24) {
  overlay({ left: `${x - 9}px`, top: `${y - 9}px`, width: '18px', height: '18px', borderRadius: '50%', border: '1.4px solid var(--t1)' },
    520, [{ transform: 'scale(.3)', opacity: 1 }, { transform: 'scale(1.5)', opacity: 0 }]);
}
/** Rotura: el hilo se parte y deshilacha (error). */
export function rotura() {
  const y = Math.round(innerHeight - 40);
  overlay({ left: '12%', top: `${y}px`, width: '76%', height: '1.5px', background: 'repeating-linear-gradient(90deg,var(--danger) 0 6px,transparent 6px 9px)' },
    700, [{ opacity: 1, transform: 'scaleX(1)' }, { opacity: 1, transform: 'scaleX(1) translateY(0)', offset: .4 }, { opacity: 0, transform: 'scaleX(.6) translateY(4px)' }]);
}

/** Gesto a partir del hito sonoro que lo acompaña. */
export function gestureForCue(name: string) {
  if (name === 'tarea') nudo();
  else if (name === 'error') rotura();
  else if (name === 'delegar') lanzadera();
  else if (name === 'enviar') batan();
}

/** Registro en interruptores, selectores, pestañas y balancines de Contraluz. */
export function startRegistro() {
  const sel = '.cl-root .cl-seg button, .cl-root .switch, .cl-root .rocker, .cl-root .tab, .cl-root .kn-cap, .cl-root .kn-l, .cl-root .s3-ls button';
  const h = (e: MouseEvent) => { const t = (e.target as HTMLElement | null)?.closest<HTMLElement>(sel); if (t) registro(t); };
  document.addEventListener('click', h, true);
  return () => document.removeEventListener('click', h, true);
}
