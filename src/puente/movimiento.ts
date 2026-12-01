// Movimiento de navegación y de cambio de tema.
//
// El Artifact barre la mesa con un recorte vertical y un hilo que la cruza al
// cambiar de sección o de sesión, y teje el tema nuevo entre hilos. En la app
// ese barrido se lee como un parpadeo raro: aquí la pantalla nueva entra con un
// fundido corto, y el tema nuevo se abre en círculo desde el punto del clic.

const EASE_OUT = 'cubic-bezier(.2,.8,.2,1)';
const EASE_INOUT = 'cubic-bezier(.6,0,.2,1)';

/** Duración ajustada a la intensidad de movimiento (Sutil, Plena, Ceremonia). */
const dur = (ms: number) => { const n = motionLevel(); return n === 1 ? ms * 0.72 : n === 3 ? ms * 1.3 : ms; };

/** Entrada discreta: la pantalla nueva aparece sin recortes ni barridos. */
function entrar(el: Element | null, ms: number) {
  if (!el || motionLevel() < 1) return;
  el.animate([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: dur(ms), easing: EASE_OUT });
}

/** Centro del círculo: el puntero si lo hubo; si no, el control o el centro de la vista. */
function origen(ev?: Event): [number, number] {
  const p = ev as MouseEvent | undefined;
  if (p && typeof p.clientX === 'number' && (p.clientX || p.clientY)) return [p.clientX, p.clientY];
  const t = (ev?.target as Element | null)?.getBoundingClientRect?.();
  if (t && t.width) return [t.left + t.width / 2, t.top + t.height / 2];
  return [innerWidth / 2, innerHeight / 2];
}

export function montarMovimiento() {
  FX.on.nav = () => { cue('nav'); entrar(document.querySelector('.mesa'), 200); };
  FX.on.session = () => { cue('pestana'); entrar(document.querySelector('.thread, #thread'), 180); };

  window.setThemePref = function setThemePref(v: string, ev?: Event) {
    S.themePref = v;
    store.set('themePref', v);
    cue('tema');
    const apply = () => { applyTheme(); drawDesk(); WEAVE.key = ''; WEAVE.fkey = ''; render(); };
    const vtStart = (document as Document & { startViewTransition?: (f: () => void) => { ready: Promise<void> } }).startViewTransition;
    if (!vtStart || motionLevel() < 1) return apply();
    const [x, y] = origen(ev);
    const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    const html = document.documentElement;
    html.classList.remove('vt-weave');
    const vt = vtStart.call(document, apply);
    vt.ready.then(() => {
      html.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
        { duration: dur(560), easing: EASE_INOUT, fill: 'both', pseudoElement: '::view-transition-new(root)' },
      );
    }).catch(() => {});
  };
}
