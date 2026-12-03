// Lectura y navegación del Taller sobre los turnos reales del puente.
import { trasPintar } from './ciclo';
import './conversacion.css';

export function montarLecturaConversacion() {
  const parte = window.renderPart;
  window.renderPart = (p: any, key: string, s: any) => {
    if (p.h && p.level) return `<h${p.level}>${p.h}</h${p.level}>`;
    if (p.p != null && p.block) return p.p;
    return parte(p, key, s);
  };
  let observador: ResizeObserver | null = null;
  trasPintar(() => {
    observador?.disconnect();
    observador = new ResizeObserver(() => actualizaciones.forEach((f) => f()));
    const actualizaciones: (() => void)[] = [];
    document.querySelectorAll<HTMLElement>('.chat-panel').forEach((panel) => {
      const scroll = panel.querySelector<HTMLElement>('.thread-scroll');
      if (!scroll) return;
      const turnos = [...scroll.querySelectorAll<HTMLElement>('.u-turn')];
      if (turnos.length < 2) return;
      const nav = document.createElement('nav');
      nav.className = 'conversation-marks'; nav.setAttribute('aria-label', 'Mensajes de esta conversación');
      const botones = turnos.map((turno, i) => {
        const boton = document.createElement('button'); boton.type = 'button';
        const texto = turno.querySelector('.u-bubble')?.textContent?.trim().slice(0, 90) ?? '';
        boton.setAttribute('aria-label', `Ir al mensaje ${i + 1}: ${texto}`);
        const tooltip = document.createElement('span'); tooltip.textContent = texto;
        boton.append(tooltip, document.createElement('i')); nav.append(boton);
        boton.addEventListener('click', () => {
          // Desactiva el seguimiento antes de navegar; no altera otros paneles.
          const sid = panel.dataset.chatSession;
          if (sid) (S.tail ??= {})[sid] = false;
          scroll.scrollTo({ top: turno.getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop - 24, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches || S.calma ? 'auto' : 'smooth' });
          turno.classList.add('conversation-flash');
          setTimeout(() => turno.classList.remove('conversation-flash'), 900);
        });
        return boton;
      });
      panel.append(nav);
      const actualizar = () => {
        nav.style.top = `${scroll.offsetTop + 12}px`;
        nav.style.height = `${Math.max(0, scroll.clientHeight - 24)}px`;
        const umbral = scroll.getBoundingClientRect().top + scroll.clientHeight * .35;
        let actual = 0;
        turnos.forEach((turno, i) => { if (turno.getBoundingClientRect().top <= umbral) actual = i; });
        botones.forEach((b, i) => b.setAttribute('aria-current', String(i === actual)));
      };
      scroll.addEventListener('scroll', actualizar, { passive: true });
      actualizaciones.push(actualizar); observador?.observe(scroll); actualizar();
    });
  });
}
