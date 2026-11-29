/**
 * Identidad sonora de Contraluz (referencia Resonancia, app22). Síntesis en Web
 * Audio, sin muestras. Nada suena hasta que la persona lo activa con un gesto,
 * y cada evento real suena una sola vez (clave por evento).
 */
import { getPrefs } from './prefs';
import { gestureForCue } from './gestures';

type Opts = { key?: string; off?: boolean; close?: boolean };
const SND: { an: AnalyserNode | null; ac: AudioContext | null; master: GainNode | null; noise: AudioBuffer | null; last: Record<string, number>; lastAny: number; lastHito: number; keys: Set<string> } =
  { an: null, ac: null, master: null, noise: null, last: {}, lastAny: 0, lastHito: 0, keys: new Set() };

const vol = () => Math.pow(getPrefs().mx.vol, 1.6) * .9;
const ready = () => { const m = getPrefs().mx; return !!(SND.ac && m.sound && !m.mute && m.vol > 0); };

export function soundInit() {
  if (SND.ac) { if (SND.ac.state === 'suspended') void SND.ac.resume(); return SND.ac; }
  const AC = window.AudioContext; if (!AC) return null;
  const ac = SND.ac = new AC();
  const comp = ac.createDynamicsCompressor(); comp.threshold.value = -16; comp.knee.value = 12; comp.ratio.value = 3; comp.attack.value = .003; comp.release.value = .12;
  SND.master = ac.createGain(); SND.master.gain.value = vol();
  const an = ac.createAnalyser(); an.fftSize = 1024; SND.an = an;
  SND.master.connect(comp); comp.connect(an); an.connect(ac.destination);
  const len = ac.sampleRate; const b = ac.createBuffer(1, len, ac.sampleRate); const d = b.getChannelData(0); let seed = 12345;
  for (let i = 0; i < len; i++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; d[i] = seed / 0x3fffffff - 1; }
  SND.noise = b; return ac;
}
export function soundVolume() { if (SND.master && SND.ac) SND.master.gain.setTargetAtTime(getPrefs().mx.mute ? 0 : vol(), SND.ac.currentTime, .03); }
export const soundAnalyser = () => SND.an;
export function soundSuspend() { void SND.ac?.suspend(); }
/** Libera el contexto de audio al desmontar Contraluz. */
export function soundClose() { void SND.ac?.close(); SND.ac = null; SND.an = null; SND.master = null; SND.noise = null; }

function out(pan: number): AudioNode { const ac = SND.ac!; if (!pan) return SND.master!; const p = ac.createStereoPanner(); p.pan.value = pan; p.connect(SND.master!); return p; }
function envGain(t: number, peak: number, a: number, d: number, dest: AudioNode) { const g = SND.ac!.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); g.connect(dest); return g; }
function nz(t: number, { f = 2400, q = 1.2, type = 'bandpass' as BiquadFilterType, dur = .03, a = .002, peak = .5, f2 = 0, pan = 0 } = {}) {
  const ac = SND.ac!, s = ac.createBufferSource(); s.buffer = SND.noise;
  const fl = ac.createBiquadFilter(); fl.type = type; fl.frequency.setValueAtTime(f, t); if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t + a + dur); fl.Q.value = q;
  s.connect(fl); fl.connect(envGain(t, peak, a, dur, out(pan))); s.start(t, Math.random() * .5); s.stop(t + a + dur + .05);
}
function tn(t: number, f: number, { dur = .2, a = .004, peak = .3, type = 'sine' as OscillatorType, f2 = 0, pan = 0 } = {}) {
  if (f > 16000) return; const ac = SND.ac!, o = ac.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + Math.min(dur, .12));
  o.connect(envGain(t, peak, a, dur, out(pan))); o.start(t); o.stop(t + a + dur + .05);
}
const click = (t: number, hi = 1, g = 1, pan = 0) => { nz(t, { f: 3800 * hi, q: 2.2, dur: .012, peak: .42 * g, pan }); tn(t, 1900 * hi, { dur: .025, peak: .07 * g, type: 'triangle', pan }); };
const wood = (t: number, f = 210, g = 1, pan = 0) => { tn(t, f * 1.6, { dur: .09, peak: .38 * g, f2: f, pan }); nz(t, { f: f * 4, q: 3, dur: .03, peak: .22 * g, pan }); };
const glass = (t: number, f = 1568, g = 1, len = .9, pan = 0) => ([[1, 1], [2.76, .42], [5.4, .2], [8.93, .08]] as const).forEach(([r, a], i) => tn(t, f * r, { dur: len / (1 + i * .8), peak: .12 * g * a, a: .002, pan }));
const pluck = (t: number, f = 440, g = 1, len = .7, pan = 0) => { nz(t, { f: f * 6, q: 1, dur: .006, peak: .18 * g, pan }); ([[1, 1], [2, .45], [3, .22], [4, .1]] as const).forEach(([r, a], i) => tn(t, f * r * (1 + i * .0016), { dur: len / (1 + i * .9), peak: .16 * g * a, a: .003, pan })); };
const paper = (t: number, up = true, g = 1, dur = .14, pan = 0) => nz(t, { f: up ? 900 : 2200, f2: up ? 2600 : 800, q: .8, dur, a: .02, peak: .16 * g, pan });

const gestureKeys = new Set<string>();
export const CUES: Record<string, { cat: 'ui' | 'hito'; l: string; d: string; play: (t: number, o: Opts) => void }> = {
  tecla: { cat: 'ui', l: 'Tecla', d: 'Pulsación de un botón: lengüeta corta', play: (t) => click(t, 1, .6) },
  registro: { cat: 'ui', l: 'Registro', d: 'Interruptor o selector: clic y tope', play: (t, o) => { click(t, o.off ? .82 : 1.08, .75); click(t + .024, o.off ? .7 : .92, .45); } },
  pestana: { cat: 'ui', l: 'Pestaña', d: 'Cambio de pestaña o sesión', play: (t) => { click(t, 1.25, .38); paper(t, true, .35, .07); } },
  nav: { cat: 'ui', l: 'Navegación', d: 'Paso entre destinos: la corredera', play: (t) => { paper(t, true, .4, .09); click(t + .06, .9, .3); } },
  herramienta: { cat: 'ui', l: 'Herramienta', d: 'Abrir o cerrar una lente', play: (t, o) => { nz(t, { f: o.close ? 2600 : 700, f2: o.close ? 700 : 2600, q: 2.5, dur: .16, a: .03, peak: .12 }); glass(t + .12, o.close ? 1175 : 1568, .35, .35); } },
  terminal: { cat: 'ui', l: 'Terminal', d: 'Relé que enciende una terminal', play: (t) => { click(t, .7, .8); tn(t + .03, 120, { dur: .12, peak: .12, type: 'triangle' }); nz(t + .03, { f: 5000, q: .5, dur: .08, peak: .05 }); } },
  enviar: { cat: 'hito', l: 'Enviar', d: 'Batán: la pasada se asienta en madera', play: (t) => { paper(t, true, .7, .12); wood(t + .1, 196, .9); } },
  delegar: { cat: 'hito', l: 'Delegar', d: 'La lanzadera cruza de un agente a otro', play: (t) => { nz(t, { f: 500, f2: 3200, q: 3.5, dur: .26, a: .03, peak: .22, pan: -.6 }); nz(t + .05, { f: 900, f2: 3800, q: 4, dur: .22, a: .02, peak: .1, pan: .4 }); wood(t + .3, 262, .55, .6); } },
  permiso: { cat: 'hito', l: 'Permiso', d: 'Un agente espera: dos toques de vidrio', play: (t) => { glass(t, 1318, .8, .9); glass(t + .16, 1760, .6, 1.1); } },
  permitido: { cat: 'hito', l: 'Permitido', d: 'Interruptor firme y vidrio grave', play: (t) => { click(t, .9, .9); click(t + .03, .75, .6); glass(t + .06, 880, .6, .7); } },
  error: { cat: 'hito', l: 'Error', d: 'Un hilo se rompe: chasquido y madera', play: (t) => { nz(t, { f: 5200, q: 6, dur: .02, peak: .4 }); wood(t + .04, 165, .8); wood(t + .17, 131, .6); } },
  tarea: { cat: 'hito', l: 'Tarea', d: 'Nudo: el hilo se cierra sobre sí', play: (t) => { pluck(t, 392, .8, .6); pluck(t + .11, 587.3, .7, .9); } },
  aviso: { cat: 'hito', l: 'Aviso', d: 'Notificación: papel y un toque claro', play: (t) => { paper(t, true, .45, .08); glass(t + .06, 2637, .35, .5); } },
  secreto: { cat: 'hito', l: 'Caja de música', d: 'Solo para quien explora', play: (t) => { [659.3, 784, 987.8, 784, 1318.5].forEach((f, i) => glass(t + i * .13, f, .45, .7)); } },
};

/** Un único punto de entrada. `key` impide que el mismo evento suene dos veces. */
export function cue(name: keyof typeof CUES, opts: Opts = {}) {
  const c = CUES[name]; const m = getPrefs().mx;
  // El gesto no depende del sonido: se mueve una sola vez por evento aunque el audio esté apagado.
  if (c && (!opts.key || !gestureKeys.has(opts.key))) { if (opts.key) { gestureKeys.add(opts.key); if (gestureKeys.size > 2000) gestureKeys.clear(); } gestureForCue(name as string); }
  if (!c || !ready() || getPrefs().calma) return false;
  if (c.cat === 'ui' && !m.sndUI) return false;
  if (c.cat === 'hito' && !m.sndHitos) return false;
  const now = performance.now();
  if (opts.key && SND.keys.has(opts.key)) return false;
  if (now - (SND.last[name] || 0) < 90) return false;
  if (c.cat === 'ui' && now - SND.lastAny < 45) return false;
  if (c.cat === 'ui' && now - SND.lastHito < 160) return false;
  // La clave solo se consume cuando el hito realmente suena.
  if (opts.key) { SND.keys.add(opts.key); if (SND.keys.size > 2000) SND.keys = new Set([...SND.keys].slice(-1000)); }
  SND.last[name] = now; SND.lastAny = now; if (c.cat === 'hito') SND.lastHito = now;
  c.play(SND.ac!.currentTime + .005, opts); return true;
}
/** Prueba desde Ajustes: ignora las categorías, nunca el silencio. */
export function cueTest(name: string) { if (!SND.ac || getPrefs().mx.mute) return; SND.last[name] = 0; CUES[name]?.play(SND.ac.currentTime + .01, {}); }
/** Solo para pruebas. */
export const soundKeys = () => SND.keys;
