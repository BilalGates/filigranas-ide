import { useEffect, useRef, useState } from 'react';

type Mark = { top: number; k: 'u' | 'd'; label: string; el: HTMLElement };

/**
 * Corredera: regla junto al hilo con las marcas de tus mensajes y de las
 * decisiones pendientes, y una ventana que sigue la lectura. Lee el DOM de la
 * conversación real; no guarda estado propio.
 */
export default function Corredera({ host }: { host: React.RefObject<HTMLElement | null> }) {
  const [state, setState] = useState<{ marks: Mark[]; top: number; h: number; win: [number, number] } | null>(null);
  const raf = useRef(0);
  useEffect(() => {
    const root = host.current; if (!root) return;
    const measure = () => {
      raf.current = 0;
      const el = root.querySelector<HTMLElement>('.cl-convo:not([hidden]) .co-log');
      if (!el || el.scrollHeight < el.clientHeight * 1.8) { setState(null); return; }
      const hr = root.getBoundingClientRect(), tr = el.getBoundingClientRect();
      const H = el.scrollHeight;
      const marks: Mark[] = [];
      el.querySelectorAll<HTMLElement>('.co-msg.is-user').forEach((m, i) => marks.push({ el: m, k: 'u', label: `Tu mensaje ${i + 1}`, top: (m.offsetTop - el.offsetTop) / H }));
      el.querySelectorAll<HTMLElement>('.co-approval').forEach((m) => marks.push({ el: m, k: 'd', label: 'Decisión pendiente', top: (m.offsetTop - el.offsetTop) / H }));
      setState({ marks, top: tr.top - hr.top + 10, h: tr.height - 20, win: [el.scrollTop / H, el.clientHeight / H] });
    };
    const schedule = () => { if (!raf.current) raf.current = requestAnimationFrame(measure); };
    const mo = new MutationObserver(schedule); mo.observe(root, { childList: true, subtree: true });
    const onScroll = (e: Event) => { if ((e.target as HTMLElement)?.classList?.contains('co-log')) schedule(); };
    root.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', schedule);
    schedule();
    return () => { mo.disconnect(); root.removeEventListener('scroll', onScroll, true); window.removeEventListener('resize', schedule); cancelAnimationFrame(raf.current); };
  }, [host]);
  if (!state || !state.marks.length) return null;
  const go = (m: Mark) => { const el = host.current?.querySelector<HTMLElement>('.cl-convo:not([hidden]) .co-log'); el?.scrollTo({ top: Math.max(0, m.el.offsetTop - el.offsetTop - 80), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };
  return (
    <div className="corr-ruler" role="navigation" aria-label="Regla de la conversación" style={{ top: state.top, height: state.h, right: 14 }}>
      {state.marks.map((m, i) => <button key={i} className={`cr-m ${m.k}`} style={{ top: `${(Math.min(1, m.top) * 100).toFixed(2)}%`, pointerEvents: 'auto' }} tabIndex={0} aria-label={m.label} title={m.label} onClick={() => go(m)} />)}
      <span className="cr-win" style={{ top: `${state.win[0] * 100}%`, height: `${state.win[1] * 100}%` }} />
    </div>
  );
}
