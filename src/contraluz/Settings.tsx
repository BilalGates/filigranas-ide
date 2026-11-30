import type { ReactNode } from 'react';
import AppearancePicker from '../AppearancePicker';
import { setMx, setPref, usePrefs, type Atmos, type Intensity, type Prefs, type ThemePref } from './prefs';
import { toast } from './toast';
import { useEffect, useRef, useState } from 'react';
import TramaSettings from '../trama/Settings';
import { tools as toolsApi, type Tool as CliTool } from '../ipc';
import { useProviderQuota } from '../usageStore';
import { openTerminal } from './Tools';
import type { Core } from './core';
import { CUES, cue, cueTest, soundAnalyser, soundInit, soundSuspend, soundVolume } from './sound';

export function Seg<T extends string>({ name, opts, val, on }: { name: string; opts: [T, string][]; val: T; on: (v: T) => void }) {
  // Patrón de radios con tabulador único y flechas, Inicio y Fin.
  const i = Math.max(0, opts.findIndex((o) => o[0] === val));
  const move = (e: React.KeyboardEvent, d: number | 'home' | 'end') => {
    const n = opts.length; const next = d === 'home' ? 0 : d === 'end' ? n - 1 : (i + d + n) % n;
    e.preventDefault(); on(opts[next][0]);
    requestAnimationFrame(() => (e.currentTarget.parentElement?.querySelectorAll('button')[next] as HTMLElement | undefined)?.focus());
  };
  return (
    <div className="cl-seg" role="radiogroup" aria-label={name}>
      {opts.map(([id, l], j) => <button key={id} role="radio" aria-checked={id === val} tabIndex={j === i ? 0 : -1} className={id === val ? 'cl-on' : ''} onClick={() => on(id)}
        onKeyDown={(e) => { if (e.key === 'ArrowRight' || e.key === 'ArrowDown') move(e, 1); else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') move(e, -1); else if (e.key === 'Home') move(e, 'home'); else if (e.key === 'End') move(e, 'end'); }}>{l}</button>)}
    </div>
  );
}
export const Switch = ({ val, label, on }: { val: boolean; label: string; on: (v: boolean) => void }) =>
  <button className="switch" role="switch" aria-checked={val} aria-label={label} onClick={() => on(!val)} />;
export const Row = ({ l, h, children }: { l: string; h?: ReactNode; children: ReactNode }) =>
  <div className="set-row" data-l={l}><div><div className="cl-l">{l}</div>{h && <div className="cl-h">{h}</div>}</div>{children}</div>;

function Slide3<T extends string>({ name, opts, val, on }: { name: string; opts: [T, string][]; val: T; on: (v: T) => void }) {
  const i = Math.max(0, opts.findIndex((o) => o[0] === val));
  return (
    <div className="slide3" role="radiogroup" aria-label={name} style={{ '--i': i, '--n': opts.length } as React.CSSProperties}>
      <span className="s3-track"><span className="s3-thumb" /></span>
      <span className="s3-ls">{opts.map(([id, l], j) => <button key={id} role="radio" aria-checked={j === i} className={j === i ? 'cl-on' : ''} onClick={() => on(id)}>{l}</button>)}</span>
      <span className="s3-name">{name}</span>
    </div>
  );
}
function Knob({ name, opts, val, on }: { name: string; opts: [string, string][]; val: string; on: (v: string) => void }) {
  const n = opts.length; const i = Math.max(0, opts.findIndex((o) => o[0] === val));
  const a0 = -90, span = 180; const ang = n > 1 ? a0 + span * i / (n - 1) : 0;
  const step = (d: number) => on(opts[Math.max(0, Math.min(n - 1, i + d))][0]);
  return (
    <div className="knob" role="radiogroup" aria-label={name}>
      {opts.map(([id, l], j) => { const a = (n > 1 ? a0 + span * j / (n - 1) : 0) * Math.PI / 180; const x = 70 + Math.sin(a) * 50, y = 58 - Math.cos(a) * 44;
        return <button key={id} className={`kn-l ${j === i ? 'cl-on' : ''}`} role="radio" aria-checked={j === i} style={{ left: x, top: y }} onClick={() => on(id)}>{l}</button>; })}
      <span className="kn-ticks" aria-hidden="true">{opts.map((_, j) => <i key={j} style={{ transform: `rotate(${n > 1 ? a0 + span * j / (n - 1) : 0}deg)` }} />)}</span>
      <button className="kn-cap" tabIndex={-1} aria-hidden="true" style={{ '--a': `${ang}deg` } as React.CSSProperties}
        onClick={() => on(opts[(i + 1) % n][0])} onKeyDown={(e) => { if (['ArrowRight', 'ArrowUp'].includes(e.key)) { e.preventDefault(); step(1); } if (['ArrowLeft', 'ArrowDown'].includes(e.key)) { e.preventDefault(); step(-1); } }}>
        <span className="kn-knurl">{Array.from({ length: 36 }, (_, j) => <i key={j} style={{ transform: `rotate(${j * 10}deg)` }} />)}</span>
        <span className="kn-face"><span className="kn-ptr" /></span>
      </button>
      <span className="kn-name">{name}</span>
    </div>
  );
}
function Rocker({ val, label, sub, on }: { val: boolean; label: string; sub: string; on: (v: boolean) => void }) {
  return (
    <div className="rocker-c"><button className={`rocker ${val ? 'cl-on' : ''}`} role="switch" aria-checked={val} aria-label={label} onClick={() => on(!val)}><span className="rk-led" /><span className="rk-paddle" /></button>
      <span className="rk-l"><b>{label}</b><span>{sub}</span></span></div>
  );
}

/** Panel de instrumento: tema, estado, densidad, texto, atmósfera y materiales. */
function InstrumentPanel({ running }: { running: number }) {
  const p = usePrefs();
  const serial = useRef(0);
  const [aligned, setAligned] = useState<Set<number>>(new Set());
  const readout = p.calma ? 'CALMA · SIN MOVIMIENTO' : p.atmos === 'apagada' ? 'ATMÓSFERA APAGADA' : p.atmos === 'quieta' ? 'QUIETO · 0 FPS' : `VIVO · ${running} ${running === 1 ? 'LANZADERA' : 'LANZADERAS'}`;
  const screw = (i: number) => {
    cue('registro');
    setAligned((cur) => {
      const next = new Set(cur).add(i);
      if (next.size === 4) { setPref('secret', true); window.setTimeout(() => { cue('secreto'); toast('Tornillos alineados · el laboratorio guarda ahora una caja de música'); }, 260); return new Set(); }
      return next;
    });
  };
  return (
    <section className="panel4" aria-label="Panel de apariencia">
      {[0, 1, 2, 3].map((i) => <button key={i} className={`p4-screw ${'abcd'[i]} ${aligned.has(i) ? 'aligned' : ''}`} tabIndex={-1} aria-hidden="true" onClick={() => screw(i)} />)}
      <div className="p4-row">
        <Slide3<ThemePref> name="Tema" val={p.themePref} on={(v) => setPref('themePref', v)} opts={[['sistema', 'Sistema'], ['claro', 'Claro'], ['oscuro', 'Oscuro']]} />
        <div className="p4-lcd" aria-live="polite"><span className="lcd-k">ESTADO</span><span className="lcd-v">{readout}</span><span className="lcd-grille" aria-hidden="true">{Array.from({ length: 24 }, (_, i) => <i key={i} />)}</span></div>
      </div>
      <div className="p4-row knobs">
        <Knob name="Densidad" val={p.density} on={(v) => setPref('density', v as Prefs['density'])} opts={[['compacta', '28'], ['normal', '32'], ['comoda', '38']]} />
        <Knob name="Texto %" val={String(p.ts)} on={(v) => setPref('ts', Number(v))} opts={[['1', '100'], ['1.5', '150'], ['2', '200']]} />
        <Knob name="Atmósfera" val={p.atmos} on={(v) => setPref('atmos', v as Atmos)} opts={[['apagada', 'Off'], ['quieta', 'Quieta'], ['viva', 'Viva']]} />
      </div>
      <div className="p4-row rockers">
        <Rocker val={p.calma} label="Calma" sub="Sin textura ni gestos" on={(v) => setPref('calma', v)} />
        <Rocker val={p.transp} label="Vidrio" sub="Translucidez periférica" on={(v) => setPref('transp', v)} />
        <Rocker val={p.grain} label="Grano" sub="Nunca tras el texto" on={(v) => setPref('grain', v)} />
        <Rocker val={p.semantic} label="Color" sub="Tonos semánticos sobrios" on={(v) => setPref('semantic', v)} />
      </div>
      <div className="p4-plate" onClick={() => { serial.current++; if (serial.current === 5) { serial.current = 0; toast('Weniger, aber besser.'); } }}>Filigranas · modelo FG-4 · nº 0332 · diseñado en el telar</div>
    </section>
  );
}

/** Osciloscopio del laboratorio: dibuja la señal real de salida mientras haya sonido. Los demos no cuentan como hitos. */
function Scope() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    let raf = 0; const dpr = Math.min(2, devicePixelRatio || 1);
    c.width = 320 * dpr; c.height = 64 * dpr;
    const g = c.getContext('2d')!; g.scale(dpr, dpr);
    const css = getComputedStyle(c); const ink = css.getPropertyValue('--t1').trim() || '#ddd';
    const buf = new Uint8Array(1024);
    const tick = () => {
      raf = requestAnimationFrame(tick);
      g.clearRect(0, 0, 320, 64);
      g.strokeStyle = ink; g.globalAlpha = .25; g.beginPath(); g.moveTo(0, 32); g.lineTo(320, 32); g.stroke(); g.globalAlpha = 1;
      const an = soundAnalyser(); if (!an || document.hidden) return;
      an.getByteTimeDomainData(buf);
      g.beginPath(); for (let i = 0; i < 320; i++) { const v = buf[Math.floor((i / 320) * buf.length)] / 128 - 1; if (i) g.lineTo(i, 32 + v * 28); else g.moveTo(i, 32 + v * 28); } g.stroke();
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas ref={ref} aria-label="Osciloscopio de la salida" role="img" style={{ width: 320, height: 64, borderRadius: 8, background: 'var(--recess)', boxShadow: 'inset 0 1px 2.5px rgba(0,0,0,.12)' }} />;
}

/** Ajustes de Contraluz. Bloque 2: apariencia; el resto llega en el bloque 7. */
export default function Settings({ running = 0, core }: { running?: number; core?: Core }) {
  const p = usePrefs();
  const [lab, setLab] = useState<string | null>(null);
  const [tools, setTools] = useState<CliTool[] | null>(null);
  const [checking, setChecking] = useState(false);
  const refresh = () => { setChecking(true); toolsApi.status().then(setTools, () => {}).finally(() => setChecking(false)); };
  useEffect(refresh, []);
  const quota = useProviderQuota(null, null, false);
  return (
    <div className="cl-home"><div className="set-in">
      <h2>General y apariencia</h2>
      <div className="set-row ap-row" data-l="Interfaz">
        <div><div className="cl-l">Interfaz</div><div className="cl-h">Trama es la estable; Contraluz es experimental. El cambio no reinicia la aplicación ni detiene agentes, terminales o tareas.</div></div>
        <AppearancePicker />
      </div>
      <InstrumentPanel running={running} />
      <Row l="Intensidad del movimiento">
        <Seg<Intensity> name="Intensidad" val={p.mx.intensity} on={(v) => setMx({ intensity: v })} opts={[['sutil', 'Sutil'], ['plena', 'Plena'], ['ceremonia', 'Ceremonia']]} />
      </Row>
      <Row l="Orillo" h="Tres hilos en el canto de la ventana.">
        <Switch val={p.mx.frame} label="Orillo" on={(v) => setMx({ frame: v })} />
      </Row>
      <h2>Sonido</h2>
      <Row l="Sonido" h="Desactivado por defecto. Nada suena hasta que lo activas; cada evento real suena una sola vez.">
        <Switch val={p.mx.sound} label="Sonido" on={(v) => { setMx({ sound: v }); if (v) { soundInit(); soundVolume(); } else soundSuspend(); }} />
      </Row>
      <Row l="Hitos" h="Permisos pedidos, turnos y tareas terminadas, errores.">
        <Switch val={p.mx.sndHitos} label="Hitos" on={(v) => setMx({ sndHitos: v })} />
      </Row>
      <Row l="Interfaz" h="Navegación entre destinos.">
        <Switch val={p.mx.sndUI} label="Sonidos de interfaz" on={(v) => setMx({ sndUI: v })} />
      </Row>
      <label className={`fader ${!p.mx.sound || p.mx.mute ? 'dis' : ''}`}>
        <span className="fd-name">Volumen</span>
        <span className="fd-slot"><input type="range" min={0} max={100} step={5} value={Math.round(p.mx.vol * 100)} id="mxvol" aria-label="Volumen" disabled={!p.mx.sound}
          onChange={(e) => { setMx({ vol: Number(e.currentTarget.value) / 100 }); soundVolume(); }} /><span className="fd-ticks" aria-hidden="true">{Array.from({ length: 11 }, (_, i) => <i key={i} />)}</span></span>
        <span className="fd-val cl-num">{Math.round(p.mx.vol * 100)}</span>
      </label>
      <Row l="Osciloscopio" h="Señal real de salida; los demos no crean tareas ni cuentan como hitos."><Scope /></Row>
      <div className="p4-row"><div className="mx-h"><b>Laboratorio</b><span>Prueba cada sonido antes de decidir</span></div>
        <div className="p4-lcd lab-read" aria-live="polite"><span className="lcd-k">LAB</span><span className="lcd-v">{lab ?? (p.mx.sound ? 'PULSA UNA TECLA' : 'ACTIVA EL SONIDO PARA OÍRLO')}</span></div></div>
      <div className="lab-keys" role="group" aria-label="Sonidos">
        {Object.entries(CUES).filter(([k]) => k !== 'secreto' || p.secret).map(([k, c]) => (
          <button key={k} className={`lab-key ${c.cat}`} title={c.d} disabled={!p.mx.sound} onClick={() => { soundInit(); cueTest(k); setLab(`${c.l.toUpperCase()} · ${c.cat === 'hito' ? 'HITO' : 'INTERFAZ'}`); }}>
            <span className="lk-g" aria-hidden="true">{c.cat === 'hito' ? '◆' : '▪'}</span><span className="lk-l">{c.l}</span><span className="lk-s">{c.cat === 'hito' ? 'hito' : 'gesto'}</span>
          </button>
        ))}
      </div>
      <h2>Atajos</h2>
      <Row l="Destinos"><span className="cl-mono">⌘1 – ⌘4 · ⌘,</span></Row>
      <Row l="Herramientas"><span className="cl-mono">⌘J</span></Row>
      <Row l="Concentración" h="Oculta explorador, Hilos, herramientas y terminales (siguen en marcha)."><span className="cl-mono">⌘⇧J</span></Row>
      <h2>Acerca de</h2>
      <section className="cl-about" aria-label="Acerca de Filigranas">
        <span className="cl-about-mark" aria-hidden="true"><svg viewBox="0 0 40 40" style={{ width: '100%', height: '100%' }}><rect x="7" y="5" width="26" height="30" rx="3" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M14 5v30M20 5v30M26 5v30" stroke="currentColor" strokeWidth=".8" opacity=".45" /><path d="M7 25c5 0 6-10 13-10s8 10 13 10" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg></span>
        <div><div className="cl-l">Filigranas · Contraluz IV.2 · Resonancia</div>
          <div className="cl-h">Compuesto en grafito sobre papel mineral. Tipografías Geist, Geist Mono e Instrument Serif (SIL OFL 1.1).</div>
          <div className="cl-h">Sorpresas: {p.secret ? 'la caja de música está desbloqueada' : 'hay algunas por descubrir'}. Ninguna altera la lógica y todas se apagan con Calma.</div></div>
      </section>
      <div className="cl-swatches" aria-label="Materiales">
        {[['Papel mineral', 'var(--paper)'], ['Grafito', 'var(--content)'], ['Vidrio', 'var(--glass)'], ['Tecla', 'linear-gradient(180deg,var(--key-top),var(--key-bot))']].map(([n, bg]) => <span key={n} className="cl-swatch"><i style={{ background: bg }} /><small>{n}</small></span>)}
      </div>
      <h2>Configuración de Filigranas</h2>
      <p className="cl-muted" style={{ margin: '0 0 10px' }}>Los mismos formularios de siempre (modelos, skills y reglas, instrucciones, permisos, presupuestos, agentes, compositor, actualizaciones) con sus protecciones.</p>
      {core && <div className="cl-convo cl-tsettings">
        <TramaSettings agentSessions={core.projectSessions} project={core.project} projectName={core.project ? core.ws?.projects.find((x) => x.path === core.project)?.name ?? null : null}
          tools={tools} checking={checking} autoUpdates={null} onRefreshTools={refresh}
          onLogin={core.project ? (command) => openTerminal(core.project!, command) : null}
          usage={{ engine: null, label: null, model: null, quota }} commands={[]} />
      </div>}
    </div></div>
  );
}
