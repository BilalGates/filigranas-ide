// Ejecutar en /?nucleo=simulado&escenario=sesiones:
// await (await import('/tests/conversacion_taller_browser.js')).verificarTaller()
import { partesDeMarkdown } from '../src/nucleo/markdown.ts';

export const markdownTaller = '# Informe de conversación\n\nTexto **destacado**, *énfasis*, `código` y [documentación](https://example.com).\n\n## Cambios\n\n- Primera tarea\n  - Detalle anidado\n- Segunda tarea\n\n> Una cita para conservar el contexto.\n\n| Área | Estado |\n| --- | --- |\n| Conversación | Lista |\n| Scroll | En revisión |\n\n```typescript\nconst mensaje = "Seguro <script>";\n```\n\n### Comprobación\n\n1. Revisar la lectura\n2. Copiar el resultado';

export async function mostrarTaller() {
  openProject(S.sessions.c901.project); selectSession('c901');
  // Deja que el montaje asíncrono recupere su historial antes de inyectar datos.
  for (let i = 0; i < 120; i++) {
    await new Promise(r => requestAnimationFrame(r));
    if (i > 1 && S.sessions.c901.historyError !== 'loading' && document.querySelector('[data-chat-session="c901"]')) break;
  }
  S.threads.c901 = [
    { t: 'user', text: 'Adapta la conversación al Taller, conservando el amplificador.', time: '15:38' },
    { t: 'agent', who: 'c901', time: '15:39', parts: partesDeMarkdown(markdownTaller) },
    { t: 'user', text: 'Comprueba tablas, citas y código en un panel estrecho.', time: '15:40' },
    { t: 'agent', who: 'c901', time: '15:41', parts: partesDeMarkdown(markdownTaller) },
  ];
  S.scroll['thread-c901'] = 0; (S.tail ??= {}).c901 = false; render();
}

export async function verificarTaller() {
  await mostrarTaller(); S.calma = true;
  const check = (v, msg) => { if (!v) throw new Error(msg); };
  const wait = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  const panel = () => document.querySelector('[data-chat-session="c901"]');
  const scroll = () => panel().querySelector('.thread-scroll');
  const last = () => S.threads.c901[3];
  check(panel().querySelectorAll('.conversation-marks button').length === 2, 'Dos turnos reales');
  panel().querySelectorAll('.conversation-marks button')[1].click(); await wait();
  check(scroll().scrollTop > 100 && panel().querySelectorAll('.conversation-marks button')[1].getAttribute('aria-current') === 'true', 'Salto al segundo turno');
  check(!S.tail.c901, 'Navegar detiene seguimiento');
  S.tail.c901 = true; last().streaming = true; last().parts = partesDeMarkdown(markdownTaller.repeat(5)); render(); await wait();
  check(scroll().scrollHeight - scroll().scrollTop - scroll().clientHeight < 3, 'Streaming sigue el final');
  scroll().scrollTop = 0; scroll().dispatchEvent(new Event('scroll', { bubbles: true })); await wait();
  last().parts = partesDeMarkdown(markdownTaller.repeat(6) + '\n```ts\nconst parcial = "<img'); render(); await wait();
  check(scroll().scrollTop === 0, 'Streaming respeta la lectura anterior');
  check(!scroll().querySelector('script,img,[onerror]'), 'HTML inerte');
  last().streaming = false; last().parts = partesDeMarkdown(markdownTaller); render(); await wait();
  const range = document.createRange(); range.selectNodeContents(panel().querySelector('blockquote'));
  getSelection().removeAllRanges(); getSelection().addRange(range);
  check(getSelection().toString().includes('Una cita'), 'Selección de texto'); getSelection().removeAllRanges();
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard'); let copied = '';
  try {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { copied = t; } } });
    panel().querySelector('[aria-label="Copiar código"]').click(); await wait();
    check(copied.includes('const mensaje = "Seguro <script>";'), 'Copia de código literal');
  } finally { if (original) Object.defineProperty(navigator, 'clipboard', original); else delete navigator.clipboard; }
  check(scroll().scrollWidth === scroll().clientWidth, 'Sin desbordamiento horizontal del hilo');
  await mostrarTaller();
  return { navigation: true, streaming: true, inertHtml: true, selection: true, copy: true, overflow: false };
}
