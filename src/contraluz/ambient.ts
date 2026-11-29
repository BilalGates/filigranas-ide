/**
 * Motor ambiental de Contraluz (trasladado de la referencia Resonancia, app20).
 * Capa estática (#weave): urdimbre y semitono, una vez por tamaño y tema.
 * Capa viva (#shuttle): trama que respira, nudos, lanzaderas y campo de luz
 * tramado (Bayer 4×4 en retícula de 8 px), una fuente por sesión real que
 * trabaja o espera permiso.
 * Capa de orillo (#selvage): tres hilos en el canto de la ventana.
 * Vive fuera del árbol de React: un render nunca lo reinicia y él nunca toca la
 * interfaz. `destroy()` cancela todos los fotogramas y oyentes.
 */

export type AmbientSource = { id: string; st: 'run' | 'perm' };
export type AmbientConfig = {
  dark: boolean;
  /** viva · quieta · apagada */
  atmos: 'viva' | 'quieta' | 'apagada';
  calma: boolean;
  /** 0 sin movimiento · 1 sutil · 2 plena · 3 ceremonia */
  motion: number;
  dyn: boolean;
  frame: boolean;
  grain: boolean;
  sources: AmbientSource[];
};

type Thread = (x: number) => number;
let SEED = 7;
const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => v / 16);

export function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function ambThreads(w: number, h: number, t: number): Thread[] {
  const r = rng(SEED); const out: Thread[] = []; const n = 13; const drift = t * 0.000045;
  for (let k = 0; k < n; k++) {
    const y0 = h * (0.12 + 0.8 * k / n) + (r() - .5) * 40; const amp = 18 + r() * 46; const f = 0.0012 + r() * 0.0024; const ph = r() * 6.28; const tilt = (r() - .5) * 0.18;
    const br = 0.5 + r();
    out.push((x) => y0 + Math.sin(x * f + ph + drift * br) * amp * (1 + .06 * Math.sin(drift * 3 * br + k)) + Math.sin(x * f * 2.7 + ph * 1.7 - drift * 1.3) * amp * 0.28 + (x - w / 2) * tilt);
  }
  return out;
}

type Light = { id: string; st: 'run' | 'perm'; ax: number; ay: number; fx: number; fy: number; ph: number; r: number; a: number };
type Shuttle = { k: number; x: number; v: number };

export class Ambient {
  private cfg: AmbientConfig;
  private raf = 0;
  private last = 0;
  private readonly t0 = performance.now();
  private sources: Light[] = [];
  private shuttles: Shuttle[] = [];
  private g: CanvasRenderingContext2D | null = null;
  private w = 0;
  private h = 0;
  private ink = '236,232,226';
  private selRaf = 0;
  private selLast = 0;
  private readonly fps = 12;
  private staticKey = '';
  private resizeTimer = 0;
  private readonly onVisibility = () => {
    if (document.hidden) { this.stop(); this.selvageStop(); } else { this.frame(performance.now()); this.start(); }
  };
  private readonly onResize = () => {
    clearTimeout(this.resizeTimer);
    this.resizeTimer = window.setTimeout(() => this.update(this.cfg, true), 120);
  };

  constructor(private weave: HTMLCanvasElement, private shuttle: HTMLCanvasElement, private selvage: HTMLCanvasElement, cfg: AmbientConfig) {
    this.cfg = cfg;
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('resize', this.onResize);
    this.update(cfg, true);
  }

  private dynamic() { return this.cfg.motion > 0 && this.cfg.dyn && this.cfg.atmos === 'viva'; }

  /** Aplica la configuración. Repinta la capa estática solo si cambió lo que la define. */
  update(cfg: AmbientConfig, force = false) {
    this.cfg = cfg;
    const key = [cfg.dark, cfg.atmos, cfg.calma, innerWidth, innerHeight].join('|');
    if (force || key !== this.staticKey) { this.staticKey = key; this.drawStatic(); }
    this.sync();
    if (!this.dynamic()) { this.stop(); this.selvageStop(); this.frame(performance.now()); this.selvageDraw(0); }
    else this.start();
  }

  private drawStatic() {
    const c = this.weave;
    const off = this.cfg.atmos === 'apagada' || this.cfg.calma;
    this.stop();
    if (off) {
      c.getContext('2d')?.clearRect(0, 0, c.width, c.height);
      this.shuttle.getContext('2d')?.clearRect(0, 0, this.shuttle.width, this.shuttle.height);
      this.g = null;
      return;
    }
    const dpr = Math.min(2, devicePixelRatio || 1); const w = innerWidth, h = innerHeight;
    c.width = w * dpr; c.height = h * dpr; c.style.width = w + 'px'; c.style.height = h + 'px';
    const g = c.getContext('2d'); if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    const dark = this.cfg.dark; const ink = dark ? '236,232,226' : '38,36,33';
    g.lineWidth = .6;
    for (let x = 6; x < w; x += 12) { g.strokeStyle = `rgba(${ink},.055)`; g.beginPath(); for (let y = 0; y <= h; y += 24) { const xx = x + Math.sin(y * 0.01 + x * 0.03) * 1.2; if (y) g.lineTo(xx, y); else g.moveTo(xx, y); } g.stroke(); }
    const step = 7;
    for (let y = step / 2; y < h; y += step) {
      for (let x = step / 2; x < w; x += step) {
        const d = Math.hypot(x / w, y / h * 0.9); const shade = Math.max(0, d - 0.55) * 1.7; if (shade <= 0.02) continue;
        const rr = Math.min(2.3, shade * 2.2) * (0.85 + 0.15 * Math.sin(x * 0.07) * Math.cos(y * 0.05));
        g.fillStyle = `rgba(${ink},${dark ? .15 : .13})`; g.beginPath(); g.arc(x, y, rr, 0, 6.283); g.fill();
      }
    }
    this.w = w; this.h = h; this.ink = ink;
    const sc = this.shuttle;
    sc.width = w * dpr; sc.height = h * dpr; sc.style.width = w + 'px'; sc.style.height = h + 'px';
    this.g = sc.getContext('2d'); this.g?.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private sync() {
    const prev = new Map(this.sources.map((s) => [s.id, s]));
    this.sources = this.cfg.sources.map((x) => {
      const p = prev.get(x.id);
      if (p) return Object.assign(p, { st: x.st });
      const r = rng([...x.id].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) >>> 0);
      return { id: x.id, st: x.st, ax: .15 + r() * .7, ay: .15 + r() * .7, fx: .00003 + r() * .00004, fy: .00002 + r() * .00004, ph: r() * 6.28, r: .16 + r() * .08, a: 0 };
    });
    this.shuttles = this.sources.filter((s) => s.st === 'run').slice(0, 4)
      .map((_, i) => ({ k: [1, 4, 7, 2][i], x: this.shuttles[i]?.x ?? (i * 0.31) * (this.w || innerWidth), v: 0.022 + i * 0.006 }));
  }

  private frame(t: number) {
    const g = this.g; if (!g) return; const { w, h, ink } = this; const dark = this.cfg.dark;
    const dyn = this.dynamic(); const tt = dyn ? t - this.t0 : 0;
    g.clearRect(0, 0, w, h);
    if (this.sources.length) {
      const C = 8, W = Math.ceil(w / C), H = Math.ceil(h / C), asp = w / h;
      const L = this.sources.map((s) => {
        s.a += ((s.st === 'perm' ? .9 : .62) - s.a) * (dyn ? .08 : 1);
        const breath = dyn ? (s.st === 'perm' ? .78 + .22 * Math.sin(tt * .0016 + s.ph) : .86 + .14 * Math.sin(tt * .0009 + s.ph)) : 1;
        const cx = s.ax + Math.sin(tt * s.fx + s.ph) * .12, cy = s.ay + Math.cos(tt * s.fy + s.ph) * .1, rad = s.r * (s.st === 'perm' ? 1.15 : 1);
        return {
          xs: Float32Array.from({ length: W }, (_, i) => { const d = ((i / W - cx) * asp) / rad; return Math.exp(-d * d); }),
          ys: Float32Array.from({ length: H }, (_, j) => { const d = (j / H - cy) / rad; return s.a * breath * Math.exp(-d * d); }),
        };
      });
      g.fillStyle = dark ? 'rgba(255,248,236,.16)' : 'rgba(38,36,33,.085)';
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        let l = 0; for (const q of L) l += q.xs[i] * q.ys[j];
        if (l < .05 || (l < .32 && l * 3.1 < BAYER4[(j & 3) * 4 + (i & 3)])) continue;
        const sz = Math.min(1, Math.sqrt(l)) * C * .62; if (sz < 1) continue; const o = (C - sz) / 2;
        g.fillRect(i * C + o, j * C + o, sz, sz);
      }
    }
    const T = ambThreads(w, h, tt);
    T.forEach((fy, k) => {
      const strong = k % 3 === 1;
      for (let x0 = -12; x0 < w + 12; x0 += 24) {
        const over = ((Math.floor(x0 / 24) + k) % 2) === 0;
        g.beginPath(); for (let x = x0; x <= x0 + (over ? 24 : 20); x += 4) { const y = fy(x); if (x === x0) g.moveTo(x, y); else g.lineTo(x, y); }
        if (over) { g.strokeStyle = `rgba(0,0,0,${dark ? .32 : .07})`; g.lineWidth = strong ? 2.6 : 1.8; g.save(); g.translate(.8, 1.4); g.stroke(); g.restore(); }
        g.strokeStyle = `rgba(${ink},${over ? (strong ? (dark ? .74 : .6) : (dark ? .44 : .34)) : (dark ? .17 : .13)})`; g.lineWidth = strong ? 1.6 : 1.05; g.stroke();
        if (over && strong) { g.strokeStyle = `rgba(255,255,255,${dark ? .10 : .55})`; g.lineWidth = .5; g.save(); g.translate(-.4, -.6); g.stroke(); g.restore(); }
      }
    });
    for (let x = 40; x < w; x += 9) { const a = T[1](x), b = T[4](x); if (Math.abs(a - b) < 1.4) { g.fillStyle = `rgba(${ink},${dark ? .55 : .6})`; g.beginPath(); g.arc(x, a, 2.4, 0, 6.283); g.fill(); x += 60; } }
    if (dyn) this.shuttles.forEach((sh) => {
      const f = T[sh.k]; if (!f) return; const y = f(sh.x);
      const grad = g.createLinearGradient(sh.x - 140, 0, sh.x, 0); grad.addColorStop(0, `rgba(${dark ? '255,250,240' : '255,255,255'},0)`); grad.addColorStop(1, `rgba(${dark ? '255,250,240,.5' : '255,255,255,.95'})`);
      g.strokeStyle = grad; g.lineWidth = 1.6; g.beginPath(); for (let x = sh.x - 140; x <= sh.x; x += 4) { const yy = f(x); if (x === sh.x - 140) g.moveTo(x, yy); else g.lineTo(x, yy); } g.stroke();
      g.fillStyle = dark ? 'rgba(255,250,240,.85)' : 'rgba(35,33,30,.72)'; g.beginPath(); g.ellipse(sh.x, y, 4.5, 1.8, Math.atan2(f(sh.x + 2) - y, 2), 0, 6.283); g.fill();
    });
  }

  private readonly tick = (t: number) => {
    this.raf = 0;
    if (document.hidden || !this.dynamic()) return;
    if (t - this.last >= 1000 / this.fps) {
      const dt = Math.min(90, t - (this.last || t)); this.last = t;
      const speed = this.rushUntil > t ? 6 : 1;
      this.shuttles.forEach((sh) => { sh.x += sh.v * dt * speed; if (sh.x > this.w + 60) sh.x = -60; });
      this.frame(t);
    }
    this.raf = requestAnimationFrame(this.tick);
  };

  private start() {
    if (!this.raf && this.dynamic() && !document.hidden) this.raf = requestAnimationFrame(this.tick);
    this.selvageStart();
  }
  private stop() { cancelAnimationFrame(this.raf); this.raf = 0; }

  /**
   * Orillo. En la aplicación la ventana es la vista entera, así que los hilos
   * recorren el canto del documento: arriba desde la derecha (se desvanecen
   * antes de los semáforos y del riel), el canto derecho y el inferior (empieza
   * después del riel, sin cruzar su indicador).
   */
  private selvageDraw(t: number) {
    const c = this.selvage;
    const show = this.cfg.frame && this.cfg.atmos !== 'apagada' && !this.cfg.calma;
    c.style.display = show ? '' : 'none'; if (!show) return;
    const dpr = Math.min(2, devicePixelRatio || 1), W = innerWidth, H = innerHeight;
    if (c.width !== W * dpr || c.height !== H * dpr) { c.width = W * dpr; c.height = H * dpr; c.style.width = W + 'px'; c.style.height = H + 'px'; }
    const g = c.getContext('2d'); if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const dark = this.cfg.dark, ink = dark ? '240,236,230' : '40,37,33'; const ph = (t || 0) * 0.00035;
    const L = 0, T = 0, R = W, B = H, width = W, height = H;
    const paths: { n: number; f: (u: number) => [number, number, number] }[] = [
      { n: Math.round((width - 120) / 18), f: (u) => { const x = R - 16 - u * (width - 140); return [x, T + 4.2 + Math.sin(u * 9 + ph) * 1.3, Math.min(1, (x - L - 120) / 90)]; } },
      { n: Math.round((height - 30) / 18), f: (u) => [R - 4.2 + Math.sin(u * 11 + ph * 1.2 + 1) * 1.2, T + 14 + u * (height - 30), 1] },
      { n: Math.round((width - 76) / 18), f: (u) => [L + 62 + u * (width - 76), B - 3.2 + Math.sin(u * 13 + ph * .8 + 2) * 1.0, Math.min(1, u * 8, (1 - u) * 8)] },
    ];
    paths.forEach((p, k) => {
      for (let i = 0; i < p.n; i++) {
        const over = (i + k) % 2 === 0;
        const pts: [number, number, number][] = []; for (let j = 0; j <= 6; j++) pts.push(p.f((i + j / 6) / p.n)); const a = Math.max(0, pts[3][2]); if (a <= 0) continue;
        g.beginPath(); pts.forEach(([x, y], j) => (j ? g.lineTo(x, y) : g.moveTo(x, y)));
        if (over) { g.strokeStyle = `rgba(0,0,0,${(dark ? .45 : .10) * a})`; g.lineWidth = 2.4; g.save(); g.translate(.6, 1.1); g.stroke(); g.restore(); }
        g.strokeStyle = `rgba(${ink},${(over ? (dark ? .40 : .38) : (dark ? .11 : .11)) * a})`; g.lineWidth = over ? 1.3 : .9; g.stroke();
        if (over && !dark) { g.strokeStyle = `rgba(255,255,255,${.7 * a})`; g.lineWidth = .5; g.save(); g.translate(-.3, -.5); g.stroke(); g.restore(); }
      }
    });
    g.fillStyle = `rgba(${ink},${dark ? .72 : .75})`; g.beginPath(); g.arc(R - 6, T + 6, 2.8, 0, 6.283); g.fill();
    g.strokeStyle = `rgba(${ink},.45)`; g.lineWidth = .8; g.beginPath(); g.moveTo(R - 6, T + 6); g.quadraticCurveTo(R - 16, T + 16, R - 13, T + 25); g.moveTo(R - 6, T + 6); g.quadraticCurveTo(R - 19, T + 11, R - 27, T + 13); g.stroke();
    if (this.dynamic() && this.shuttles.length) {
      const per = width * 2 + height;
      this.shuttles.forEach((_, i) => {
        const d = ((t || 0) * 0.06 + i * per / this.shuttles.length) % per;
        let x: number, y: number;
        if (d < width) { x = R - d; y = T + 4.2; if (x < L + 160) return; } else if (d < width + height) { x = R - 4.2; y = T + (d - width); } else { x = L + (d - width - height); y = B - 3.2; if (x < L + 62) return; }
        const gr = g.createRadialGradient(x, y, 0, x, y, 7); gr.addColorStop(0, `rgba(${dark ? '255,250,240,.42' : '255,255,255,.9'})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = gr; g.fillRect(x - 7, y - 7, 14, 14);
      });
    }
  }
  private readonly selvageTick = (t: number) => {
    this.selRaf = 0; if (document.hidden || !this.dynamic() || !this.cfg.frame) return;
    if (t - this.selLast >= 1000 / 14) { this.selLast = t; this.selvageDraw(t); }
    this.selRaf = requestAnimationFrame(this.selvageTick);
  };
  private selvageStart() {
    this.selvageDraw(performance.now());
    if (!this.selRaf && this.dynamic() && this.cfg.frame && !document.hidden) this.selRaf = requestAnimationFrame(this.selvageTick);
  }
  private selvageStop() { cancelAnimationFrame(this.selRaf); this.selRaf = 0; }

  /** Easter egg: escribir «telar» acelera las lanzaderas un instante. */
  rush() { this.rushUntil = performance.now() + 2200; this.start(); }
  private rushUntil = 0;

  /** Easter egg de Inicio: otro tejido (solo cambia el fondo). */
  reweave() { SEED++; this.update(this.cfg, true); this.frame(performance.now()); }

  /** Fotogramas por segundo activos (para medir): 0 si está quieto. */
  get running() { return this.raf !== 0 || this.selRaf !== 0; }

  destroy() {
    this.stop(); this.selvageStop();
    clearTimeout(this.resizeTimer);
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('resize', this.onResize);
    this.g = null;
  }
}

/** Textura del marco: lino y semitono; protege las bandas de texto (cabecera y estado). */
export function frameTexture(dark: boolean, w: number, h: number): string | null {
  if (w < 200 || h < 200) return null;
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); if (!g) return null;
  const ink = dark ? '240,236,230' : '40,37,33';
  const protect = (x: number, y: number) => (y < 48 && x < 420) || (y > h - 30);
  for (let y = 0; y < h; y += 4) for (let x = (y / 4) % 2 ? 2 : 0; x < w; x += 4) { g.fillStyle = `rgba(${ink},${protect(x, y) ? (dark ? .012 : .016) : (dark ? .024 : .03)})`; g.fillRect(x, y, 2, 1); }
  const dots = (cx: number, cy: number, rad: number, a: number) => {
    for (let y = cy - rad; y < cy + rad; y += 6) for (let x = cx - rad; x < cx + rad; x += 6) {
      const d = Math.hypot(x - cx, y - cy) / rad; if (d > 1 || x < 0 || y < 0 || x > w || y > h || protect(x, y)) continue;
      const rr = (1 - d) * 1.7; if (rr < .3) continue; g.fillStyle = `rgba(${ink},${a})`; g.beginPath(); g.arc(x + ((y / 6 | 0) % 2 ? 3 : 0), y, rr, 0, 6.283); g.fill();
    }
  };
  dots(0, h, 280, dark ? .16 : .13); dots(w, 0, 190, dark ? .11 : .09);
  return `url(${c.toDataURL('image/png')})`;
}
