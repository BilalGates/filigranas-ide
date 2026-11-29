import type { CSSProperties } from 'react';
import { ICONS } from './iconData';

const BIG = new Set(['home', 'bench', 'activity', 'brain', 'gear']);

/** Icono de la referencia (trazo de 1,5; los destinos usan caja de 20). */
export function Icon({ n, cls = '', style }: { n: string; cls?: string; style?: CSSProperties }) {
  const box = BIG.has(n) ? 20 : 16;
  return <svg className={`cl-i ${cls}`} viewBox={`0 0 ${box} ${box}`} aria-hidden="true" style={style} dangerouslySetInnerHTML={{ __html: ICONS[n] ?? '' }} />;
}

const SHAPE_D: Record<string, string> = {
  idle: '<circle cx="6" cy="6" r="3.6" fill="none" stroke-width="1.4"/>',
  run: '<path d="M6 2.4A3.6 3.6 0 1 1 2.4 6" fill="none" stroke-width="1.6"/><circle cx="6" cy="2.4" r="1" stroke="none" fill="currentColor"/>',
  perm: '<path d="M6 1.6 10.4 6 6 10.4 1.6 6z" fill="none" stroke-width="1.4"/><path d="M6 4v2.2" stroke-width="1.4"/><circle cx="6" cy="8" r=".7" stroke="none" fill="currentColor"/>',
  block: '<path d="M1.6 6h3M7.4 6h3" stroke-width="1.6"/><path d="M5.2 3.2 6.8 8.8" stroke-width="1.2"/>',
  done: '<circle cx="6" cy="6" r="3.2" stroke="none" fill="currentColor"/>',
  ok: '<path d="M2.4 6.4 4.8 8.6 9.6 3.4" fill="none" stroke-width="1.6"/>',
  fail: '<path d="M3 3l6 6M9 3 3 9" stroke-width="1.6"/>',
  pause: '<path d="M4.4 3v6M7.6 3v6" stroke-width="1.7"/>',
};
const SHAPE_L: Record<string, string> = { run: 'En ejecución', perm: 'Espera tu decisión', block: 'Bloqueada', idle: 'Pendiente', done: 'Ejecución terminada', ok: 'Verificado', pause: 'Pausado', fail: 'Error' };
export type Shape = 'idle' | 'run' | 'perm' | 'block' | 'done' | 'ok' | 'fail' | 'pause';

/** La forma de un estado: cambia el signo, no solo el tono. */
export function StateShape({ st }: { st: Shape }) {
  return (
    <svg className={`shape sh-${st}`} viewBox="0 0 12 12" role="img" aria-label={SHAPE_L[st]}
      dangerouslySetInnerHTML={{ __html: `<title>${SHAPE_L[st]}</title>${SHAPE_D[st]}` }} />
  );
}

/** Logotipo tipográfico de proveedor (monograma, como en la referencia). */
const MONO: Record<string, string> = { claude: 'C', codex: 'Cx', agy: 'A', antigravity: 'A', opencode: 'O', devin: 'D' };
export function PLogo({ p, lg }: { p: string; lg?: boolean }) {
  return <span className={`cl-plogo ${lg ? 'cl-lg' : ''}`} aria-hidden="true">{MONO[p] ?? p.slice(0, 1).toUpperCase()}</span>;
}
