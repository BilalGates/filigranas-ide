import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { transformWithOxc } from 'vite';
import { streamJournal } from '../src/streamJournal.ts';

const source = readFileSync(new URL('../src/permissionJournal.ts', import.meta.url), 'utf8')
  .replace(/^import .*;$/gm, '').replace(/^export /gm, '')
  .replaceAll("await import('@tauri-apps/api/event')", 'await loadEvents()');
const { code } = await transformWithOxc(source, 'permissionJournal.ts', { target: 'esnext' });
const create = new Function('streamJournal', 'loadEvents', `${code}; return { startPermissionJournal, startCoordinatorJournal, permissionJournal, coordinatorJournal };`);

function host() {
  const attempts = new Map<string, number>();
  const listeners = new Map<string, (event: any) => void>();
  let fail = new Set<string>();
  let release: Promise<void> = Promise.resolve();
  const listen = async (name: string, handler: (event: any) => void) => {
    attempts.set(name, (attempts.get(name) ?? 0) + 1);
    await release;
    if (fail.has(name)) throw new Error(`listen ${name} rechazado`);
    assert.equal(listeners.has(name), false, 'no hay listeners duplicados');
    listeners.set(name, handler);
    return () => { listeners.delete(name); };
  };
  const journals = create(streamJournal, async () => ({ listen }));
  return { ...journals, attempts, listeners, fail: (names: string[]) => { fail = new Set(names); }, hold: () => { let done!: () => void; release = new Promise<void>((resolve) => { done = resolve; }); return done; } };
}

for (const [name, method] of [['session', 'startPermissionJournal'], ['coordinator', 'startCoordinatorJournal']]) {
  test(`${name}: rechazar alta permite reintentar y recibir eventos`, async () => {
    const h = host(); h.fail([name]);
    await assert.rejects(h[method](), /rechazado/);
    assert.equal(h.listeners.size, 0);
    h.fail([]); await h[method]();
    assert.equal(h.attempts.get(name), 2);
    assert.equal(h.listeners.has(name), true);
    if (name === 'session') {
      h.listeners.get(name)!({ payload: { id: 8, msg: { type: 'control_request', request_id: 'p' } } });
      assert.equal(h.permissionJournal.pending(8).length, 1);
    } else {
      h.listeners.get(name)!({ payload: { method: 'item/commandExecution/requestApproval', params: { threadId: 't' }, requestId: 7 } });
      assert.equal(h.coordinatorJournal.pending('t').length, 1);
    }
  });

  test(`${name}: llamadas concurrentes esperan la misma alta y la sana no se repite`, async () => {
    const h = host(); const release = h.hold();
    let completed = 0;
    const first = h[method]();
    assert.equal(h[method](), first, 'se comparte la promesa del alta pendiente');
    const pending = [first.then(() => { completed++; }), h[method]().then(() => { completed++; })];
    await Promise.resolve(); await Promise.resolve();
    assert.equal(completed, 0, 'la segunda llamada tampoco confirma antes del alta');
    release(); await Promise.all(pending); await h[method]();
    assert.equal(h.attempts.get(name), 1);
  });

  test(`${name}: fallo concurrente rechaza a todos y el reintento vuelve a compartirse`, async () => {
    const h = host(); h.fail([name]); const release = h.hold();
    const first = h[method]();
    assert.equal(h[method](), first);
    const results = Promise.allSettled([first, h[method]()]);
    release();
    assert.deepEqual((await results).map((r) => r.status), ['rejected', 'rejected']);
    h.fail([]);
    const retry = h[method]();
    assert.equal(h[method](), retry);
    await retry;
    assert.equal(h.attempts.get(name), 2);
  });
}

test('una alta fallida no repite ni invalida la otra que ya está sana', async () => {
  const h = host(); h.fail(['session']);
  const results = await Promise.allSettled([h.startPermissionJournal(), h.startCoordinatorJournal()]);
  assert.deepEqual(results.map((r) => r.status), ['rejected', 'fulfilled']);
  h.fail([]); await Promise.all([h.startPermissionJournal(), h.startCoordinatorJournal()]);
  assert.equal(h.attempts.get('session'), 2);
  assert.equal(h.attempts.get('coordinator'), 1);
});

// Ejecuta el arranque real; sustituye solo DOM, montajes y reloj del host.
const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
const startup = main.slice(main.indexOf('let journalStartup:'), main.indexOf('// Fuera de la app'));
const { code: startupCode } = await transformWithOxc(startup, 'main.ts', { target: 'esnext' });
function startupHost(h = host()) {
  const notices: string[] = [];
  const errors: unknown[][] = [];
  const timers: (() => void)[] = [];
  const focus: (() => void)[] = [];
  const mounted: string[] = [];
  const mounts = [...new Set(startup.match(/\b(montar\w+|instalarCiclo|arrancarModelo|cargarInicio)\(/g))].map((s) => s.slice(0, -1));
  const args = {
    startPermissionJournal: h.startPermissionJournal, startCoordinatorJournal: h.startCoordinatorJournal,
    toast: (s: string) => { notices.push(s); }, console: { error: (...args: unknown[]) => { errors.push(args); } },
    setTimeout: (callback: () => void, delay: number) => { assert.equal(delay, 500); timers.push(callback); },
    html: { dataset: {} }, plataforma: 'mac', nativo: true, PROJECTS: [], S: {},
    window: { addEventListener: (name: string, callback: () => void) => { assert.equal(name, 'focus'); focus.push(callback); }, render() {} },
    ...Object.fromEntries(mounts.map((name) => [name, () => { mounted.push(name); }])),
  };
  const app = new Function(...Object.keys(args), `${startupCode}; return { iniciarDiarios, arrancar };`)(...Object.values(args));
  return { ...h, ...app, notices, errors, timers, focus, mounted };
}

// Vacía tareas microtask de listen/allSettled sin esperar tiempo de pared.
async function settled() { for (let i = 0; i < 20; i++) await Promise.resolve(); }

test('main: fallo persistente completa arranque, acota reintento y avisa una sola vez', async () => {
  const app = startupHost(); app.fail(['session']);
  const boot = app.arrancar();
  await settled();
  assert.equal(app.timers.length, 1);
  assert.equal(app.notices.length, 1);
  assert.match(app.notices[0], /sesiones/);
  // Un foco durante el reintento comparte el arranque en curso.
  app.focus[0](); app.focus[0]();
  assert.equal(app.timers.length, 1);
  app.timers.shift()!(); await boot;
  assert.equal(app.attempts.get('session'), 2);
  assert.equal(app.attempts.get('coordinator'), 1);
  assert.equal(app.errors.length, 1);
  assert.equal(app.notices.length, 1);
  assert.ok(app.mounted.includes('arrancarModelo'), 'el fallo no impide cargar el espacio');
  assert.ok(app.mounted.includes('cargarInicio'));
  assert.equal(app.timers.length, 0, 'no hay bucle de reintentos');

  app.fail([]); app.focus[0](); await settled();
  assert.equal(app.attempts.get('session'), 3);
  assert.equal(app.attempts.get('coordinator'), 1);
  assert.deepEqual(app.notices.slice(1), ['Seguimiento de sesiones recuperado']);
  app.focus[0](); await settled();
  assert.equal(app.notices.length, 2);
  assert.equal(app.attempts.get('session'), 3);
});

test('main: el único reintento automático recupera ambos canales y comparte promesa', async () => {
  const app = startupHost(); app.fail(['session', 'coordinator']);
  const first = app.iniciarDiarios();
  assert.equal(app.iniciarDiarios(), first);
  await settled();
  assert.match(app.notices[0], /sesiones, coordinador/);
  app.fail([]); app.timers.shift()!(); await first;
  assert.equal(app.attempts.get('session'), 2);
  assert.equal(app.attempts.get('coordinator'), 2);
  assert.deepEqual(app.notices.slice(1), ['Seguimiento de sesiones recuperado']);
  assert.equal(app.timers.length, 0);
});
