import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import './contraluz.css';
import './contraluz-fixes.css';
import { Ambient, frameTexture, type AmbientSource } from './ambient';
import { Icon, PLogo, StateShape } from './kit';
import { getPrefs, motionLevel, setMx, usePrefs, type Prefs } from './prefs';
import { useCore, projectName, type Core } from './core';
import { useProviderQuota, useQuotaEvents } from '../usageStore';
import { jev, tools as toolsApi, type JevStatusbar, type Tool } from '../ipc';
import { continuity } from '../continuity';
import Onboarding from '../Onboarding';
import Settings from './Settings';
import Workbench, { SessionTree, type Slot } from './Workbench';
import { Tray, resyncTerminals, toggleTray, useTrayOpen, type Tool as LensTool } from './Tools';
import Home from './Home';
import { Palette, Attention } from './Palette';
import { toast, useToasts } from './toast';
import { viewState } from './viewState';
import { pasada, lente, startRegistro } from './gestures';
import { resolveLayout } from './layout';
import { useMonacoTheme } from './monacoTheme';
import { useNotifications } from '../trama/notifications';
import { setPref } from './prefs';
import { cue, cueTest, soundClose, soundInit, soundSuspend, soundVolume } from './sound';
import { startMilestones } from './milestones';
import { watchTenthPass } from './tenth';
import Activity, { type ActView } from './Activity';
import Brain, { BrainExplorer, initialBrain, type BrainState } from './Brain';

export type Dest = 'inicio' | 'workbench' | 'actividad' | 'brain' | 'ajustes';
const DESTS: [Dest, string, string, string][] = [['inicio', 'home', 'Inicio', '⌘1'], ['workbench', 'bench', 'Workbench', '⌘2'], ['actividad', 'activity', 'Actividad', '⌘3'], ['brain', 'brain', 'Brain', '⌘4']];
const native = isTauri();
const mac = document.documentElement.dataset.platform === 'mac';

function useDark(pref: Prefs['themePref']) {
  const query = useMemo(() => matchMedia('(prefers-color-scheme: dark)'), []);
  const [sys, setSys] = useState(query.matches);
  useEffect(() => {
    const on = () => setSys(query.matches);
    query.addEventListener('change', on);
    return () => query.removeEventListener('change', on);
  }, [query]);
  return pref === 'sistema' ? sys : pref === 'oscuro';
}

/** Movimiento reducido del sistema, reactivo: cambia sin recargar. */
function useSysReduced() {
  const q = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)'), []);
  const [v, setV] = useState(q.matches);
  useEffect(() => { const on = () => setV(q.matches); q.addEventListener('change', on); return () => q.removeEventListener('change', on); }, [q]);
  return v;
}

function useWindowFocus() {
  const [focused, setFocused] = useState(() => document.hasFocus());
  useEffect(() => {
    const on = () => setFocused(true), off = () => setFocused(false);
    window.addEventListener('focus', on); window.addEventListener('blur', off);
    return () => { window.removeEventListener('focus', on); window.removeEventListener('blur', off); };
  }, []);
  return focused;
}

function useViewport() {
  const [size, setSize] = useState({ w: innerWidth, h: innerHeight });
  useEffect(() => {
    let t = 0;
    const on = () => { clearTimeout(t); t = window.setTimeout(() => setSize({ w: innerWidth, h: innerHeight }), 60); };
    window.addEventListener('resize', on);
    return () => { clearTimeout(t); window.removeEventListener('resize', on); };
  }, []);
  return size;
}

/** Contraluz IV.2 · Resonancia: arranque (confirmación del espacio) y ventana. */
export default function ContraluzApp() {
  useQuotaEvents();
  const prefs = usePrefs();
  const dark = useDark(prefs.themePref);
  const core = useCore();
  const [confirmed, setConfirmed] = useState(() => continuity.startupConfirmed);
  const [toolList, setToolList] = useState<Tool[] | null>(null);
  const checkTools = () => { toolsApi.status().then(setToolList, () => {}); };
  useEffect(() => { if (!confirmed) checkTools(); }, [confirmed]);
  const rootStyle = { '--ts': prefs.ts, '--row': ({ compacta: '28px', normal: '32px', comoda: '38px' })[prefs.density] } as CSSProperties;
  const nativeAttr = native && mac ? { 'data-native': '' } : {};

  if (!confirmed || !core.ws?.root) {
    return (
      <div className="cl-root cl-onboarding" data-theme={dark ? 'dark' : 'light'} style={rootStyle} {...nativeAttr}>
        {(core.ws || core.error) && (
          <Onboarding initialRoot={core.ws?.root ?? null} recoveryError={core.error} onRetry={() => void core.refreshWorkspace()}
            github={toolList?.find((t) => t.id === 'gh')} onToolsRefresh={checkTools}
            onDone={(workspace) => { core.setWs(workspace); continuity.confirmStartup(); setConfirmed(true); }} />
        )}
      </div>
    );
  }
  return <Shell core={core} prefs={prefs} dark={dark} rootStyle={rootStyle} nativeAttr={nativeAttr} />;
}

function Shell({ core, prefs, dark, rootStyle, nativeAttr }: { core: Core; prefs: Prefs; dark: boolean; rootStyle: CSSProperties; nativeAttr: object }) {
  const [dest, setDest] = useState<Dest>(viewState.dest as Dest);
  const [slot, setSlot] = useState<Slot>(viewState.slot);
  const [tool, setTool] = useState<LensTool>(viewState.tool as LensTool);
  useState(() => resyncTerminals());
  const [focus, setFocus] = useState(false);
  const [wbSeen, setWbSeen] = useState(false);
  useEffect(() => { if (dest === 'workbench') setWbSeen(true); }, [dest]);
  const [palette, setPalette] = useState(false);
  const [attn, setAttn] = useState(false);
  const [actView, setActView] = useState<ActView>(viewState.actView as ActView);
  const [brainSt, setBrainSt] = useState<BrainState>((viewState.brain as BrainState | null) ?? initialBrain);
  useEffect(() => { Object.assign(viewState, { dest, slot, tool, actView, brain: brainSt }); }, [dest, slot, tool, actView, brainSt]);
  const { w, h } = useViewport();
  const wbLayout = resolveLayout({ width: w, explorerW: prefs.explorerW, hasExplorer: true, slot: focus ? null : slot, slotW: null });
  const explorer = focus ? null : dest === 'workbench' ? (wbLayout.explorerVisible ? <SessionTree core={core} /> : null) : dest === 'brain' ? <BrainExplorer core={core} st={brainSt} set={setBrainSt} /> : null;
  const focused = useWindowFocus();
  useMonacoTheme(dark);
  // Tema efectivo para portales y menús de componentes compartidos: se refleja sin tocar la preferencia de Trama.
  useEffect(() => {
    const root = document.documentElement; const was = root.classList.contains('is-light');
    root.classList.toggle('is-light', !dark);
    return () => { root.classList.toggle('is-light', was); };
  }, [dark]);
  const sysRed = useSysReduced();
  const reduce = motionLevel(prefs) === 0 || sysRed;

  // Motor ambiental: un único ejemplar mientras Contraluz está montado.
  const weave = useRef<HTMLCanvasElement>(null);
  const shuttle = useRef<HTMLCanvasElement>(null);
  const selvage = useRef<HTMLCanvasElement>(null);
  const ambient = useRef<Ambient | null>(null);
  const sources = useMemo<AmbientSource[]>(() => core.catalog
    .filter((s) => s.status === 'trabajando' || s.status === 'esperando')
    .map((s) => ({ id: String(s.id), st: s.status === 'esperando' ? 'perm' : 'run' })), [core.catalog]);
  const ambientCfg = { dark, atmos: prefs.atmos, calma: prefs.calma, motion: sysRed ? 0 : motionLevel(prefs), dyn: prefs.mx.dyn, frame: prefs.mx.frame, grain: prefs.grain, sources };
  useEffect(() => {
    ambient.current = new Ambient(weave.current!, shuttle.current!, selvage.current!, ambientCfg);
    return () => { ambient.current?.destroy(); ambient.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const cfgKey = JSON.stringify([ambientCfg.dark, ambientCfg.atmos, ambientCfg.calma, ambientCfg.motion, ambientCfg.dyn, ambientCfg.frame, ambientCfg.grain, sources]);
  useEffect(() => { ambient.current?.update(ambientCfg); }, [cfgKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Textura del marco: una vez por tamaño y tema.
  const [tex, setTex] = useState<string | null>(null);
  useEffect(() => {
    if (!prefs.grain || prefs.calma) { setTex(null); return; }
    setTex(frameTexture(dark, Math.round(w), Math.round(h)));
  }, [dark, w, h, prefs.grain, prefs.calma]);

  // Sonido: hitos de eventos reales; el audio solo arranca tras un gesto.
  useEffect(() => {
    const stop = startMilestones();
    const unwatch = watchTenthPass();
    const unlock = () => { if (getPrefs().mx.sound) soundInit(); };
    document.addEventListener('pointerdown', unlock, true);
    document.addEventListener('keydown', unlock, true);
    return () => { stop(); unwatch(); document.removeEventListener('pointerdown', unlock, true); document.removeEventListener('keydown', unlock, true); soundClose(); };
  }, []);
  // Sorpresa: escribir «telar» fuera de un campo acelera las lanzaderas un instante.
  useEffect(() => {
    let typed = '';
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.matches?.('input, textarea, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey || e.key.length !== 1) return;
      typed = (typed + e.key.toLowerCase()).slice(-5);
      if (typed === 'telar') {
        typed = '';
        if (motionLevel(getPrefs()) === 0 || !getPrefs().mx.dyn || getPrefs().atmos !== 'viva') { toast('El telar descansa · activa la atmósfera dinámica'); return; }
        ambient.current?.rush(); cue('delegar'); toast('El telar acelera · solo un instante');
      }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
  // Sorpresa: el nudo de la esquina del marco se puede apretar tres veces.
  useEffect(() => {
    let n = 0;
    const on = (e: MouseEvent) => {
      const pf = getPrefs();
      if (!pf.mx.frame || pf.calma || pf.atmos === 'apagada') return;
      if (Math.hypot(e.clientX - (innerWidth - 6), e.clientY - 6) > 9) return;
      cue('tarea');
      if (++n === 3) { n = 0; toast('Nudo de tejedor · no se deshace con la tensión'); }
    };
    document.addEventListener('click', on, true);
    return () => document.removeEventListener('click', on, true);
  }, []);
  const toasts = useToasts();
  const focusPrev = useRef(focus);
  useEffect(() => { if (focusPrev.current === focus) return; focusPrev.current = focus; toast(focus ? 'Concentración · ⌘⇧J para restaurar' : 'Distribución restaurada'); }, [focus]);
  // Gestos con estado real: el cambio de sesión barre la mesa y abrir o cerrar la lente suena y se anima.
  const [sweep, setSweep] = useState(false);
  const selKey = core.selection ? (core.selection.kind === 'pm' ? `pm:${core.selection.project}` : `s:${core.selection.sessionId}`) : '';
  const selPrev = useRef(selKey);
  useEffect(() => {
    if (selPrev.current === selKey) return; selPrev.current = selKey;
    cue('pestana');
    if (reduce || prefs.calma) return;
    setSweep(true); const t = window.setTimeout(() => setSweep(false), 700); return () => window.clearTimeout(t);
  }, [selKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const slotPrev = useRef(slot);
  useEffect(() => { if (slotPrev.current !== slot && (slot === 'lente' || slotPrev.current === 'lente')) { cue('herramienta', { close: slot !== 'lente' }); lente(slot === 'lente', document.querySelector<HTMLElement>('.cl-root #lens')); } slotPrev.current = slot; }, [slot]);
  useEffect(() => startRegistro(), []);
  const firstDest = useRef(true);
  useEffect(() => { if (firstDest.current) { firstDest.current = false; return; } cue('nav'); pasada(); }, [dest]);

  // Atajos de destino (⌘1–⌘4, ⌘,) y Concentración (⌘⇧J).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.metaKey && e.key === '`' && dest === 'workbench') { e.preventDefault(); if (core.project) toggleTray(core.project); return; }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'h' && dest === 'workbench') { e.preventDefault(); setSlot((v) => v === 'hilos' ? null : 'hilos'); return; }
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'n' && dest === 'workbench') { e.preventDefault(); document.querySelector<HTMLButtonElement>('button[aria-label^="Nueva sesión"]')?.click(); return; }
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((v) => !v); return; }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'j') { e.preventDefault(); setFocus((f) => !f); return; }
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'j' && dest === 'workbench') { e.preventDefault(); setSlot((v) => v === 'lente' ? null : 'lente'); return; }
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      const map: Record<string, Dest> = { '1': 'inicio', '2': 'workbench', '3': 'actividad', '4': 'brain', ',': 'ajustes' };
      const d = map[e.key];
      if (d) { e.preventDefault(); setDest(d); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dest, core.project]);

  const bodyCls = ['cl-body', prefs.calma ? 'calma' : '', prefs.semantic ? 'sem' : '', prefs.transp ? '' : 'no-transp', prefs.grain ? '' : 'no-grain', reduce ? 'reduce' : '',
    w < 1180 ? 'tb-compact' : '', w < 900 ? 'tb-tight' : '', prefs.atmos === 'apagada' || prefs.calma ? 'atmos-off' : ''].join(' ');
  const style = { ...rootStyle, '--frame-tex': tex ?? 'none' } as CSSProperties;

  return (
    <div className="cl-root" data-theme={dark ? 'dark' : 'light'} style={style} {...nativeAttr}>
      <div className={bodyCls}>
        <div id="desk"><canvas id="weave" ref={weave} aria-hidden="true" /><canvas id="shuttle" ref={shuttle} aria-hidden="true" /></div>
        <canvas id="selvage" ref={selvage} aria-hidden="true" />
        <div id="app">
          <div className={['win', 'zoomed', focus ? 'focus' : '', focused ? '' : 'blurred', 'd-' + dest].join(' ')} id="win" role="application" aria-label="Filigranas">
            <div className="win-light" aria-hidden="true" />
            <Titlebar dest={dest} core={core} slot={slot} setSlot={setSlot} actView={actView} openPalette={() => setPalette(true)} toggleAttn={() => setAttn((v) => !v)} attnOpen={attn} />
            <Rail dest={dest} setDest={setDest} reduce={reduce} />
            {explorer && <nav className="explorer" style={{ width: prefs.explorerW }} aria-label="Explorador">{explorer}</nav>}
            <main className={`cl-main ${explorer ? '' : 'nox'}`} style={{ gridColumn: explorer ? '3/4' : '2/4' }} id="main">
              <div className={`mesa m-${dest} ${sweep ? 'cl-sweep' : ''}`}>
                {(wbSeen || dest === 'workbench') && <div style={{ display: dest === 'workbench' ? 'contents' : 'none' }} hidden={dest !== 'workbench'}><Workbench width={w} explorerW={prefs.explorerW} goActivity={() => setDest('actividad')} core={core} slot={focus ? null : slot} setSlot={setSlot} tool={tool} setTool={setTool} tray={focus ? null : <Tray core={core} />} /></div>}
                {dest === 'inicio' && <Home core={core} dark={dark} go={setDest} reweave={() => ambient.current?.reweave()} />}
                {dest === 'actividad' && <Activity core={core} view={actView} setView={setActView} />}
                {dest === 'brain' && <Brain core={core} st={brainSt} set={setBrainSt} />}
                {dest === 'ajustes' && <Main dest={dest} core={core} />}
              </div>
            </main>
            <Status />
          </div>
        </div>
        <div className="toasts" aria-live="polite" style={{ position: 'fixed', bottom: 40, left: '50%', transform: 'translateX(-50%)', zIndex: 60 }}>
          {toasts.map((t) => <div key={t.id} className="cl-toast"><StateShape st="ok" /><span>{t.text}</span></div>)}
        </div>
        <div id="layers">
          {palette && <Palette core={core} close={() => setPalette(false)} act={{ go: setDest, openTools: () => { setDest('workbench'); setSlot('lente'); }, toggleFocus: () => setFocus((f) => !f), toggleCalma: () => setPref('calma', !prefs.calma), toggleTheme: () => setPref('themePref', dark ? 'claro' : 'oscuro'), dark, calma: prefs.calma, focus }} />}
          {attn && <Attention core={core} close={() => setAttn(false)} go={(t) => { core.select({ kind: 'session', sessionId: t.sessionId, project: t.project }); setDest('workbench'); }} />}
        </div>
      </div>
    </div>
  );
}

function Titlebar({ dest, core, slot, setSlot, actView, openPalette, toggleAttn, attnOpen }: { dest: Dest; core: Core; slot: Slot; setSlot: (v: Slot) => void; actView: ActView; openPalette: () => void; toggleAttn: () => void; attnOpen: boolean }) {
  const notes = useNotifications();
  const attnN = core.catalog.filter((x) => x.status === 'esperando' || !!x.paused).length + notes.unreadCount;
  const trayOpen = useTrayOpen();
  const name = projectName(core.project, core.ws);
  let crumb: ReactNode;
  if (dest === 'inicio') crumb = <span className="wordmark">filigranas</span>;
  else if (dest === 'workbench') crumb = <><b>{name}</b><span className="cl-sep">/</span><span className="cur">{core.session ? (core.session.title || core.session.name) : 'Project Manager'}</span></>;
  else if (dest === 'actividad') crumb = <><b>{name}</b><span className="cl-sep">/</span><span className="cur">Actividad · {actView === 'trabajo' ? 'Trabajo' : 'Cambios'}</span></>;
  else if (dest === 'brain') crumb = <><b>{name}</b><span className="cl-sep">/</span><span className="cur">Brain</span></>;
  else crumb = <><b>Ajustes</b><span className="cl-sep">/</span><span className="cur">Apariencia</span></>;
  const zoom = () => { if (native) void getCurrentWindow().toggleMaximize(); };
  return (
    <header className="cl-titlebar" data-tauri-drag-region onDoubleClick={(e) => { if (e.target === e.currentTarget) zoom(); }}>
      {/* En la app nativa, el semáforo es el de macOS (16 pt de margen, 23 pt entre centros). */}
      {native ? <div className={`lights ${mac ? 'native' : 'os-owned'}`} data-tauri-drag-region aria-hidden="true" /> : (
        <div className="lights">
          <button className="l-close" aria-label="Cerrar ventana"><svg viewBox="0 0 8 8"><path d="m2 2 4 4M6 2 2 6" /></svg></button>
          <button className="l-min" aria-label="Minimizar"><svg viewBox="0 0 8 8"><path d="M1.5 4h5" /></svg></button>
          <button className="l-zoom" aria-label="Ampliar ventana" onClick={zoom}><svg viewBox="0 0 8 8"><path d="M2 5.5V2h3.5M6 2.5V6H2.5" /></svg></button>
        </div>
      )}
      <div className="crumb" data-tauri-drag-region>{crumb}</div>
      <button className="cl-search" aria-label="Buscar o ejecutar · ⌘K" onClick={openPalette}><span className="slash" aria-hidden="true">/</span><span>Ir, buscar o ejecutar</span><span className="cl-kbd">⌘K</span></button>
      <div className="cl-tb-right" data-tauri-drag-region>
        {dest === 'workbench' && <>
          <HilosButton core={core} on={slot === 'hilos'} toggle={() => setSlot(slot === 'hilos' ? null : 'hilos')} />
          <button className={`ib ${slot === 'lente' ? 'cl-on' : ''}`} title="Herramientas · ⌘J" aria-pressed={slot === 'lente'} onClick={() => setSlot(slot === 'lente' ? null : 'lente')}><Icon n="lens" /><span className="hide-narrow">Herramientas</span></button>
          <button className={`ib ${trayOpen ? 'cl-on' : ''}`} aria-pressed={trayOpen} aria-label="Terminales" title="Terminales · ⌃`" onClick={() => core.project && toggleTray(core.project)}><Icon n="termtray" /></button>
        </>}
        <button className={`ib ${attnOpen ? 'cl-on' : ''}`} aria-haspopup="dialog" aria-label={`Atención · ${attnN} elementos`} onClick={toggleAttn}><Icon n="bell" />{attnN > 0 && <span className="count">{attnN}</span>}</button>
      </div>
    </header>
  );
}

function HilosButton({ core, on, toggle }: { core: Core; on: boolean; toggle: () => void }) {
  const decide = core.projectSessions.filter((s) => s.status === 'esperando').length;
  const run = core.projectSessions.filter((s) => s.status === 'trabajando').length;
  return (
    <button className={`ib tb-hilos ${on ? 'cl-on' : ''}`} aria-pressed={on} onClick={toggle} title="Hilos · ⌘⇧H"
      aria-label={`Hilos · ${decide} ${decide === 1 ? 'decisión pendiente' : 'decisiones pendientes'}, ${run} en curso`}>
      <Icon n="hilos" /><span className="hide-narrow">Hilos</span>{decide > 0 && <span className="knot-n" aria-hidden="true">{decide}</span>}
    </button>
  );
}

function Rail({ dest, setDest, reduce }: { dest: Dest; setDest: (d: Dest) => void; reduce: boolean }) {
  const nav = useRef<HTMLElement>(null);
  const plate = useRef<HTMLSpanElement>(null);
  const placed = useRef(false);
  // La placa recorre solo entre destinos; sin movimiento o en la primera colocación, salta.
  useLayoutEffect(() => {
    const ind = plate.current, b = nav.current?.querySelector<HTMLElement>(`[data-rail="${dest}"]`);
    if (!ind || !b) return;
    const top = b.offsetTop + (b.offsetHeight - ind.offsetHeight) / 2;
    if (!placed.current || reduce) { ind.classList.add('jump'); ind.style.top = top + 'px'; placed.current = true; }
    else { ind.classList.remove('jump'); ind.style.top = top + 'px'; }
  }, [dest, reduce]);
  const btn = (id: Dest, ic: string, n: string, k: string) => (
    <button key={id} className={`ib ${dest === id ? 'cl-on' : ''}`} data-rail={id} aria-label={n} aria-current={dest === id ? 'page' : 'false'} title={`${n} · ${k}`} onClick={() => setDest(id)}>
      <Icon n={ic} cls="r" />
    </button>
  );
  return (
    <nav className="cl-rail" aria-label="Destinos" ref={nav}>
      <span className="rail-plate jump" ref={plate} aria-hidden="true" />
      {DESTS.map(([id, ic, n, k]) => btn(id, ic, n, k))}
      <div className="spacer" />
      {btn('ajustes', 'gear', 'Ajustes', '⌘,')}
    </nav>
  );
}

function Quota({ engine, label }: { engine: 'claude' | 'codex' | 'agy'; label: string }) {
  const q = useProviderQuota(engine, null, engine === 'codex');
  const down = q.provider?.connected === false;
  const used = q.used;
  const n = used == null ? 0 : Math.max(0, Math.min(5, Math.round(used / 20)));
  return (
    <button aria-label={`${label}: ${down ? 'no conectado' : used == null ? 'uso no disponible' : Math.round(used) + ' % de cuota usada'}`} title={q.status}>
      <PLogo p={engine} />
      {down ? <span>No conectado</span> : used == null ? <span className="hide-narrow">Uso no disponible</span>
        : <span className="cl-quota"><span className="cl-bar" aria-hidden="true">{'▰'.repeat(n)}<i>{'▱'.repeat(5 - n)}</i></span><span className="cl-num">{Math.round(used)} %</span></span>}
    </button>
  );
}

function SoundKey() {
  const p = usePrefs();
  const hold = useRef(0);
  const skip = useRef(false);
  const on = p.mx.sound && !p.mx.mute;
  return (
    <button className="st-snd" aria-pressed={on} aria-label={on ? 'Sonido activado' : 'Sonido desactivado'} title="Sonido · mantén pulsado para afinar"
      onPointerDown={() => { hold.current = window.setTimeout(() => { if (on) { cueTest('secreto'); toast('Afinado · la, mi, si'); skip.current = true; } }, 1200); }}
      onPointerUp={() => window.clearTimeout(hold.current)} onPointerLeave={() => window.clearTimeout(hold.current)}
      onClick={() => { if (skip.current) { skip.current = false; return; } const next = !p.mx.sound; setMx({ sound: next }); if (next) { soundInit(); soundVolume(); cue('registro'); } else soundSuspend(); }}>
      <Icon n={on ? 'wave' : 'offline'} /><span>Sonido</span>
    </button>
  );
}

function JevKey() {
  const [bar, setBar] = useState<JevStatusbar | null>(null);
  useEffect(() => { jev.statusbar().then(setBar, () => setBar(null)); }, []);
  const label = !bar ? 'no configurado' : bar.mode === 'local' ? 'reglas locales' : bar.mode === 'shadow' ? 'en sombra' : 'activo';
  return <button className="hide-narrow" title="Jev · enrutado de modelos">Jev · {label}</button>;
}

function Status() {
  return (
    <footer className="cl-status">
      <button><StateShape st="done" /><span>Local · este equipo</span></button>
      <span className="cl-grow" />
      <SoundKey />
      <Quota engine="claude" label="Claude" />
      <Quota engine="codex" label="Codex" />
      <Quota engine="agy" label="Antigravity" />
      <JevKey />
    </footer>
  );
}

function Main({ dest, core }: { dest: Dest; core: Core }) {
  if (dest === 'ajustes') return <Settings core={core} running={core.catalog.filter((x) => x.status === 'trabajando').length} />;
  return (
    <div className="cl-pending" role="status">
      <h1>{DESTS.find((d) => d[0] === dest)?.[2]}</h1>
      <p>{projectName(core.project, core.ws)} · {core.projectSessions.length} sesiones</p>
    </div>
  );
}
