// Prueba de fidelidad: compara, píxel a píxel, el Artifact aprobado
// (reference/contraluz-iv2-resonancia.html) con la app servida por Vite.
//
//   pnpm build && pnpm exec vite preview --port 4173 &
//   node tests/fidelidad/comparar.mjs [--salida dir] [--url http://localhost:4173]
//
// Cada estado se pinta en los dos lados con el mismo tamaño, tema, reloj y
// movimiento reducido. Una diferencia distinta de cero falla la prueba y deja
// las capturas (referencia, app y mapa de diferencias) en la carpeta de salida.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const appUrl = arg('--url', 'http://localhost:4173/');
const salida = resolve(arg('--salida', resolve(raiz, 'tests/fidelidad/salida')));
const refUrl = pathToFileURL(resolve(raiz, 'reference/contraluz-iv2-resonancia.html')).href;
mkdirSync(salida, { recursive: true });
// Playwright no es dependencia del repo: se usa el instalado en el sistema (NODE_PATH).
const { chromium } = createRequire(import.meta.url)('playwright');

const RELOJ = new Date('2026-11-29T21:18:00+01:00');
const TAMAÑOS = [[1440, 900], [1100, 760]];
const TEMAS = ['light', 'dark'];
const DESTINOS = ['inicio', 'workbench', 'actividad', 'brain', 'ajustes'];

async function captura(browser, url, { w, h, tema, destino }) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, colorScheme: tema, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.clock.install({ time: RELOJ });
  await page.addInitScript(() => { try { localStorage.clear(); } catch {} Math.random = (() => { let s = 7; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })(); });
  await page.goto(url + '#' + destino, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.clock.runFor(2000);
  // El desplazamiento inicial de la conversación se calcula al pintar; si las
  // fuentes llegan después, cambia de una carga a otra (también en el propio
  // Artifact). Se repinta con las fuentes ya cargadas, en los dos lados igual.
  await page.evaluate(() => { if (typeof S !== 'undefined') { S.scroll = {}; S.tail = {}; render(); } });
  await page.clock.runFor(500);
  // Se captura hasta que dos capturas seguidas coinciden: elimina el ruido de
  // los lienzos que aún están asentándose.
  let png = await page.screenshot({ animations: 'disabled', caret: 'hide' });
  for (let i = 0; i < 5; i++) {
    await page.waitForTimeout(120);
    const otra = await page.screenshot({ animations: 'disabled', caret: 'hide' });
    if (otra.equals(png)) break;
    png = otra;
  }
  await ctx.close();
  return png;
}

async function diferencia(browser, a, b) {
  const page = await browser.newPage();
  const r = await page.evaluate(async ([a, b]) => {
    const load = (s) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.src = 'data:image/png;base64,' + s; });
    const [ia, ib] = await Promise.all([load(a), load(b)]);
    if (ia.width !== ib.width || ia.height !== ib.height) return { distintos: -1 };
    const c = document.createElement('canvas'); c.width = ia.width; c.height = ia.height;
    const x = c.getContext('2d');
    x.drawImage(ia, 0, 0); const da = x.getImageData(0, 0, c.width, c.height).data;
    x.clearRect(0, 0, c.width, c.height);
    x.drawImage(ib, 0, 0); const db = x.getImageData(0, 0, c.width, c.height);
    let n = 0;
    for (let i = 0; i < da.length; i += 4) {
      const d = Math.abs(da[i] - db.data[i]) + Math.abs(da[i + 1] - db.data[i + 1]) + Math.abs(da[i + 2] - db.data[i + 2]);
      if (d > 0) { n++; db.data[i] = 255; db.data[i + 1] = 0; db.data[i + 2] = 80; db.data[i + 3] = 255; }
      else { db.data[i + 3] = 40; }
    }
    x.putImageData(db, 0, 0);
    return { distintos: n, mapa: c.toDataURL('image/png').split(',')[1] };
  }, [a.toString('base64'), b.toString('base64')]);
  await page.close();
  return r;
}

const browser = await chromium.launch();
let fallos = 0;
for (const [w, h] of TAMAÑOS) for (const tema of TEMAS) for (const destino of DESTINOS) {
  const nombre = `${destino}-${tema}-${w}x${h}`;
  const est = { w, h, tema, destino };
  let [ref, app] = [await captura(browser, refUrl, est), await captura(browser, appUrl, est)];
  let { distintos, mapa } = await diferencia(browser, ref, app);
  // El propio Artifact no siempre pinta igual dos cargas seguidas (desplazamiento
  // asentándose, lienzos): una diferencia se confirma repitiendo el estado.
  if (distintos !== 0) {
    [ref, app] = [await captura(browser, refUrl, est), await captura(browser, appUrl, est)];
    ({ distintos, mapa } = await diferencia(browser, ref, app));
  }
  const ok = distintos === 0;
  if (!ok) {
    fallos++;
    writeFileSync(resolve(salida, nombre + '.artifact.png'), ref);
    writeFileSync(resolve(salida, nombre + '.app.png'), app);
    if (mapa) writeFileSync(resolve(salida, nombre + '.diff.png'), Buffer.from(mapa, 'base64'));
  }
  console.log(`${ok ? 'igual   ' : 'DISTINTO'} ${nombre}${ok ? '' : ` · ${distintos} píxeles`}`);
}
await browser.close();
console.log(fallos ? `\n${fallos} estados difieren. Capturas en ${salida}` : '\nTodos los estados son idénticos al Artifact.');
process.exit(fallos ? 1 : 0);
