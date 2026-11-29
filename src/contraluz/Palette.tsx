import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './kit';
import { projectName, type Core } from './core';
import { providerName, sessionShape, sessionTitle } from './Workbench';
import type { Dest } from './ContraluzApp';

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
type Item = { g: 'Ir a' | 'Buscar contenido' | 'Acción'; t: string; ctx: string; i: string; k?: string; fn: () => void };
export type Actions = {
  go: (d: Dest) => void; openTools: () => void; toggleFocus: () => void; toggleCalma: () => void; toggleTheme: () => void; dark: boolean; calma: boolean; focus: boolean;
};

/** Paleta de comandos (⌘K): destinos, sesiones, tareas y acciones reales. */
export function Palette({ core, act, close }: { core: Core; act: Actions; close: () => void }) {
  const [q, setQ] = useState('');
  const [scope, setScope] = useState<'todo' | 'ir' | 'contenido' | 'accion'>('todo');
  const [idx, setIdx] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const items = useMemo(() => {
    const it: Item[] = [];
    const go = (d: Dest) => () => { act.go(d); close(); };
    ([['inicio', 'home', 'Inicio', '⌘1'], ['workbench', 'bench', 'Workbench', '⌘2'], ['actividad', 'activity', 'Actividad', '⌘3'], ['brain', 'brain', 'Brain', '⌘4'], ['ajustes', 'gear', 'Ajustes', '⌘,']] as const)
      .forEach(([d, i, t, k]) => it.push({ g: 'Ir a', t, ctx: 'Destino', i, k, fn: go(d) }));
    core.catalog.forEach((s) => it.push({ g: 'Ir a', t: sessionTitle(s), ctx: `${projectName(s.project, core.ws)} · ${providerName(s.engine)}`, i: 'bench', fn: () => { core.select({ kind: 'session', sessionId: s.id, project: s.project }); act.go('workbench'); close(); } }));
    core.projects.forEach((p) => it.push({ g: 'Ir a', t: p.name, ctx: 'Proyecto', i: 'folder', fn: () => { core.selectProject(p.path); act.go('workbench'); close(); } }));
    it.push({ g: 'Acción', t: act.dark ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro', ctx: 'Apariencia', i: act.dark ? 'sun' : 'moon', fn: () => { act.toggleTheme(); close(); } });
    it.push({ g: 'Acción', t: act.calma ? 'Desactivar Modo Calma' : 'Activar Modo Calma', ctx: 'Apariencia', i: 'wave', fn: () => { act.toggleCalma(); close(); } });
    it.push({ g: 'Acción', t: act.focus ? 'Salir de Concentración' : 'Concentración', ctx: 'Oculta explorador y herramientas', i: 'focus', k: '⌘⇧J', fn: () => { act.toggleFocus(); close(); } });
    it.push({ g: 'Acción', t: 'Mostrar herramientas', ctx: 'Workbench', i: 'lens', k: '⌘J', fn: () => { act.openTools(); close(); } });
    const nq = norm(q.trim());
    const gmap = { todo: null, ir: 'Ir a', contenido: 'Buscar contenido', accion: 'Acción' } as const;
    return it.filter((x) => (!gmap[scope] || x.g === gmap[scope]) && (!nq || norm(x.t + ' ' + x.ctx).includes(nq))).slice(0, 60);
  }, [q, scope, core.catalog, core.projects, act.dark, act.calma, act.focus]); // eslint-disable-line react-hooks/exhaustive-deps
  const cur = Math.min(idx, Math.max(0, items.length - 1));
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setIdx(Math.min(items.length - 1, cur + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx(Math.max(0, cur - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); items[cur]?.fn(); }
  };
  let last: string | null = null;
  return (
    <div className="cl-scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="cl-palette" role="dialog" aria-label="Paleta de comandos" onKeyDown={onKey}>
        <div className="pal-in"><Icon n="search" /><input ref={input} value={q} onChange={(e) => { setQ(e.currentTarget.value); setIdx(0); }} placeholder="Ir a, buscar contenido o ejecutar una acción" aria-label="Buscar" autoComplete="off" /><span className="cl-kbd">Esc</span></div>
        <div className="pal-scopes">{([['todo', 'Todo'], ['ir', 'Ir a'], ['contenido', 'Contenido'], ['accion', 'Acciones']] as const).map(([k, n]) => <button key={k} className={`cl-btn cl-sm ${scope === k ? '' : 'cl-ghost'}`} onClick={() => { setScope(k); setIdx(0); }}>{n}</button>)}</div>
        <div className="pal-body"><div className="cl-pal-list" role="listbox">
          {items.map((x, i) => {
            const hd = x.g !== last ? <div className="hd" style={{ fontSize: 11.5, color: 'var(--t3)', padding: '8px 10px 3px' }}>{x.g}</div> : null; last = x.g;
            return <div key={i}>{hd}<button className={`pal-row ${cur === i ? 'cl-on' : ''}`} role="option" aria-selected={cur === i} onMouseEnter={() => setIdx(i)} onClick={x.fn}><Icon n={x.i} /><span className="tt">{x.t}</span><span className="cl-ctx">{x.ctx}</span>{x.k && <span className="cl-kbd">{x.k}</span>}</button></div>;
          })}
          {!items.length && <div style={{ padding: 16, color: 'var(--t2)' }}>Nada coincide con «{q}».</div>}
        </div></div>
        <div className="pal-foot"><span>↑↓ moverse</span><span>↩ abrir</span></div>
      </div>
    </div>
  );
}

/** Atención: lo que pide tu intervención, con acceso directo al objeto. */
export function Attention({ core, go, close }: { core: Core; go: (s: { project: string; sessionId: number }) => void; close: () => void }) {
  const waiting = core.catalog.filter((s) => sessionShape(s) === 'perm');
  const paused = core.catalog.filter((s) => sessionShape(s) === 'pause');
  const by: Record<string, { icon: string; t: string; s: string; s0: typeof waiting[number] }[]> = {};
  waiting.forEach((s) => (by[s.project] ??= []).push({ icon: 'lock', t: `${sessionTitle(s)} espera tu permiso`, s: providerName(s.engine), s0: s }));
  paused.forEach((s) => (by[s.project] ??= []).push({ icon: 'pause', t: `${sessionTitle(s)} está en pausa`, s: s.paused || 'Retomar desde Hilos', s0: s }));
  return (
    <>
      <div style={{ position: 'fixed', inset: 0, zIndex: 40 }} onMouseDown={close} />
      <div className="cl-menu cl-attn" role="dialog" aria-label="Atención" style={{ right: 14, top: 56, left: 'auto', position: 'fixed', zIndex: 41 }}>
        {Object.entries(by).map(([p, its]) => <div key={p}><div className="grp">{projectName(p, core.ws)}</div>
          {its.map((x) => <button key={x.s0.id} className="cl-attn-item" onClick={() => { go({ project: x.s0.project, sessionId: x.s0.id }); close(); }}><Icon n={x.icon} /><span><span className="cl-t" style={{ display: 'block' }}>{x.t}</span><span className="cl-s">{x.s}</span></span></button>)}</div>)}
        {!Object.keys(by).length && <div style={{ padding: 12, color: 'var(--t2)' }}>Nada requiere tu intervención.</div>}
        <div style={{ height: 1, background: 'var(--hair)', margin: '6px 4px' }} />
        <div style={{ fontSize: 11.5, color: 'var(--t3)', padding: '4px 8px 6px' }}>Abrir un aviso lleva al objeto. No concede permisos.</div>
      </div>
    </>
  );
}
