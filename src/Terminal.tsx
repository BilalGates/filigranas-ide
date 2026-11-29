import { useEffect, useRef, useState } from 'react';
import { Channel } from '@tauri-apps/api/core';
import { Terminal as XTerm, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { pty, type PtyEvent } from './ipc';
import { darkQuery } from './monacoLoader';
import { terminalHost, type LiveTerminal } from './terminalHost';
import { continuity } from './continuity';

// Colores tomados de los tokens de styles.css, para que el terminal siga el
// tema claro/oscuro igual que el resto de la interfaz.
function theme(): ITheme {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return {
    background: '#00000000',
    foreground: v('--tx'),
    cursor: v('--tx'),
    selectionBackground: '#ffffff26',
    red: v('--err'),
    brightRed: v('--err'),
    green: v('--ok'),
    brightGreen: v('--ok'),
    yellow: v('--warn'),
    brightYellow: v('--warn'),
    blue: v('--tx2'),
    brightBlue: v('--tx'),
  };
}

function openLive(project: string, agentSession: number | null, initial: string | undefined, palette: () => ITheme): LiveTerminal {
  const el = document.createElement('div');
  el.className = 'term-surface';
  el.style.width = '100%';
  el.style.height = '100%';
  const term = new XTerm({
    allowTransparency: true,
    fontFamily: "Iosevka, Menlo, Consolas, monospace",
    fontSize: 12,
    lineHeight: 1.25,
    cursorBlink: true,
    scrollback: 5000,
    theme: palette(),
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  const live: LiveTerminal = { project, agentSession, el, term, fit, id: null, exited: false, alive: true, onExit: null, palette, dispose: () => {} };
  // xterm necesita estar en el documento para medir: se abre en un contenedor
  // fuera de pantalla y después se mueve al anfitrión.
  el.style.position = 'absolute';
  el.style.left = '-10000px';
  document.body.appendChild(el);
  term.open(el);
  el.style.position = '';
  el.style.left = '';
  let pendingInitial = initial;
  const channel = new Channel<PtyEvent>();
  channel.onmessage = (e) => {
    if (e.kind === 'data') term.write(e.data);
    else if (live.alive) {
      term.write('\r\n\x1b[2m[sesión terminada · Intro para abrir otra]\x1b[0m\r\n');
      live.exited = true;
      live.onExit?.();
    }
  };
  pty.open(project, agentSession, term.cols || 80, term.rows || 24, channel).then(
    (pid) => {
      if (!live.alive) return void pty.close(pid);
      live.id = pid;
      if (pendingInitial) {
        void pty.write(pid, pendingInitial + '\r');
        pendingInitial = undefined;
      }
    },
    (e) => term.write(`\x1b[31m${String(e)}\x1b[0m\r\n`),
  );
  const input = term.onData((data) => live.id != null && void pty.write(live.id, data).catch(() => {}));
  const resize = term.onResize(({ cols, rows }) => live.id != null && void pty.resize(live.id, cols, rows));
  const onScheme = () => (term.options.theme = live.palette());
  darkQuery.addEventListener('change', onScheme);
  live.dispose = () => {
    live.alive = false;
    if (live.id != null) void pty.close(live.id);
    darkQuery.removeEventListener('change', onScheme);
    input.dispose();
    resize.dispose();
    term.dispose();
    el.remove();
  };
  return live;
}

/**
 * Terminal de un proyecto: el shell del usuario en la carpeta del proyecto.
 * Sigue vivo mientras está oculto (al cambiar de proyecto) y termina al
 * desmontarse. Con `keepKey`, al cambiar de interfaz se desacopla y la otra
 * interfaz lo vuelve a acoplar con su historial. Si el shell sale, se puede
 * abrir otro con Intro.
 */
type Props = {
  project: string;
  agentSession?: number | null;
  hidden: boolean;
  /** Orden que se escribe al abrir (p. ej. un inicio de sesión). */
  initial?: string;
  /** Identidad estable del terminal entre interfaces. */
  keepKey?: string;
  /** Paleta propia de la interfaz que lo muestra. */
  palette?: () => ITheme;
  className?: string;
};

export default function Terminal({ project, agentSession = null, hidden, initial, keepKey, palette = theme, className = 'term' }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const live = useRef<LiveTerminal | null>(null);
  const [session, setSession] = useState(0);
  const [exited, setExited] = useState(false);
  // Solo la primera sesión del terminal recibe la orden inicial.
  const firstSession = useRef(true);

  useEffect(() => {
    let entry = keepKey ? terminalHost.take(keepKey) : null;
    // Reiniciar tras salir: una entrada terminada no se recupera; se abre un PTY nuevo.
    if (entry && (entry.project !== project || entry.agentSession !== agentSession || (session > 0 && entry.exited))) {
      entry.dispose();
      entry = null;
    }
    if (!entry) {
      entry = openLive(project, agentSession, firstSession.current ? initial : undefined, palette);
      firstSession.current = false;
    } else {
      firstSession.current = false;
      entry.palette = palette;
      entry.term.options.theme = palette();
    }
    const current = entry;
    live.current = current;
    host.current!.appendChild(current.el);
    current.onExit = () => setExited(true);
    setExited(current.exited);
    if (host.current?.offsetParent) current.fit.fit();
    const observer = new ResizeObserver(() => host.current?.offsetParent && current.fit.fit());
    observer.observe(host.current!);
    if (host.current?.offsetParent) current.term.focus();
    // El tema de la interfaz puede cambiar sin que cambie el del sistema.
    const themeObs = new MutationObserver(() => { current.term.options.theme = palette(); });
    themeObs.observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: ['data-theme', 'class'] });

    return () => {
      observer.disconnect();
      themeObs.disconnect();
      current.onExit = null;
      live.current = null;
      // Mientras la pestaña siga abierta (en cualquier interfaz), el terminal se aparca.
      const open = continuity.terminals.some((t) => `t${t.id}` === keepKey);
      if (keepKey && (terminalHost.detaching || open)) terminalHost.park(keepKey, current);
      else current.dispose();
    };
  }, [project, session, agentSession, keepKey]);

  // Al volver a mostrarse puede haber cambiado el tamaño disponible.
  useEffect(() => {
    if (!hidden) requestAnimationFrame(() => {
      live.current?.fit.fit();
      live.current?.term.focus();
    });
  }, [hidden]);

  const restart = (e: React.KeyboardEvent) => {
    if (exited && e.key === 'Enter') {
      setExited(false);
      setSession((s) => s + 1);
    }
  };

  return <div ref={host} className={className} hidden={hidden} onKeyDown={restart} />;
}
