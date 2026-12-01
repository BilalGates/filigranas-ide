// Proveedores reales en la forma de PROVIDERS del Artifact: conexión, cuota,
// modelos y permiso efectivo de cada sesión. La barra de estado, el menú de
// modelo y el de permiso son los del Artifact; aquí solo cambian sus datos y
// lo que hacen al elegir.
import { listen } from '@tauri-apps/api/event';
import { chats, coordinator, jev, providers, sessions as sesionesApi, type CoordinatorEvent, type ProviderHealth, type RateLimits } from '../ipc';
import { alPintar, pintarPronto } from './ciclo';
import { M, esPm, idSesion, numSesion, recargarCatalogo, rutaDe, sesionCore } from './modelo';

type Ventana = { pct: number; fin: number | null; periodo: string };
const ahoraS = () => Date.now() / 1000;
const CLAVE_CLAUDE = 'filigranas.claude-quota';

const cuotas: Record<string, Ventana[]> = { claude: leerClaude(), codex: [], antigravity: [] };
const salud: Record<string, ProviderHealth> = {};
const MOTOR: Record<string, string> = { claude: 'claude', codex: 'codex', agy: 'antigravity' };

function leerClaude(): Ventana[] {
  try {
    const v = JSON.parse(localStorage.getItem(CLAVE_CLAUDE) ?? '[]');
    return Array.isArray(v) ? v.filter((w) => Number.isFinite(w.pct) && (w.fin == null || w.fin > ahoraS())) : [];
  } catch { return []; }
}

const periodo = (min: number | null) => (min === 10080 ? 'semana' : min && min >= 1440 ? `${min / 1440} d` : min === 300 ? 'ventana de 5 h' : min ? `${min / 60} h` : 'cuota');

/** Vuelca cuota y conexión en PROVIDERS (lo que leen la barra y los menús). */
function volcar() {
  for (const k of ['claude', 'codex', 'antigravity']) {
    const p = PROVIDERS[k]; if (!p) continue;
    const vivas = cuotas[k].filter((w) => w.fin == null || w.fin > ahoraS());
    const peor = vivas.reduce<Ventana | null>((m, w) => (!m || w.pct > m.pct ? w : m), null);
    p.quota = peor ? Math.round(peor.pct) : null;
    p.period = peor?.periodo ?? '—';
    const h = salud[Object.keys(MOTOR).find((m) => MOTOR[m] === k) ?? k];
    p.status = h?.connected === false ? 'no conectado' : 'conectado';
    p.statusMsg = h?.message ?? '';
  }
  S.sim.claudeDown = PROVIDERS.claude?.status === 'no conectado';
  // Antigravity publica sus modelos en la configuración ACP.
  const agy = salud.agy?.config?.find((o) => o.category === 'model');
  if (agy?.options.length) PROVIDERS.antigravity.models = agy.options.map((o) => ({ id: o.value, n: o.name }));
  pintarPronto();
}

function cuotaCodex(r: RateLimits) {
  cuotas.codex = [r.primary, r.secondary].flatMap((w) => (w && Number.isFinite(w.usedPercent) ? [{ pct: w.usedPercent, fin: w.resetsAt ?? null, periodo: periodo(w.windowDurationMins) }] : []));
  volcar();
}

type VentanaClaude = { utilization?: number; resetsAt?: number };
function cuotaClaude(info: VentanaClaude & { rateLimitType?: string; status?: string; unifiedWindows?: Record<string, VentanaClaude> }) {
  const vivas = new Map(cuotas.claude.map((w) => [w.periodo, w]));
  for (const [clave, nombre] of [['five_hour', 'ventana de 5 h'], ['seven_day', 'semana']]) {
    const u = info.unifiedWindows?.[clave]; const propia = info.rateLimitType === clave ? info : undefined;
    const uso = propia?.status === 'rejected' ? 1 : u?.utilization ?? propia?.utilization;
    if (typeof uso === 'number' && Number.isFinite(uso)) vivas.set(nombre, { pct: uso * 100, fin: u?.resetsAt ?? propia?.resetsAt ?? null, periodo: nombre });
  }
  cuotas.claude = [...vivas.values()];
  try { localStorage.setItem(CLAVE_CLAUDE, JSON.stringify(cuotas.claude)); } catch { /* solo esta ventana */ }
  volcar();
}

let ultimaCodex = 0;
function refrescarCodex() {
  if (Date.now() - ultimaCodex < 60_000) return;
  ultimaCodex = Date.now();
  coordinator.rateLimits().then(cuotaCodex, () => {});
}

// ── Modelos de cada sesión ──────────────────────────────────────────────

const opcionesPedidas = new Set<string>();
async function opcionesClaude(sid: string) {
  const n = esPm(sid) ? sesionCore(sid)?.id : numSesion(sid);
  if (n == null || opcionesPedidas.has(sid)) return;
  opcionesPedidas.add(sid);
  try {
    const o = await sesionesApi.claudeOptions(n);
    if (o.models.length) PROVIDERS.claude.models = o.models.map((m) => ({ id: m.id, n: m.label }));
    else setTimeout(() => { opcionesPedidas.delete(sid); }, 5000);
    const s = S.sessions[sid];
    if (s && s.provider === 'claude') s.model = o.pinnedModel ?? PROVIDERS.claude.models[0]?.id ?? s.model;
    pintarPronto();
  } catch { /* la sesión aún no tiene proceso */ }
}

// ── Permiso efectivo ────────────────────────────────────────────────────

const MODO: Record<string, 'readonly' | 'ask' | 'auto' | 'full'> = { 'Solo lectura': 'readonly', 'Con autorización': 'ask', 'Editar automáticamente': 'auto', 'Control total': 'full' };
const MODO_INV: Record<string, string> = Object.fromEntries(Object.entries(MODO).map(([k, v]) => [v, k]));
const modosLeidos = new Set<string>();

function destinoModo(s: any): [number | null, string | null] | null {
  if (esPm(s.id)) { const ruta = rutaDe(s.project); return ruta ? [null, ruta] : null; }
  const n = numSesion(s.id); return n != null ? [n, null] : null;
}

async function leerModo(sid: string) {
  if (modosLeidos.has(sid)) return; modosLeidos.add(sid);
  const s = S.sessions[sid]; const d = s && destinoModo(s); if (!d) return;
  try { const m = await sesionesApi.getPermissionMode(d[0], d[1]); if (MODO_INV[m]) { s.mode = MODO_INV[m]; pintarPronto(); } } catch { /* sin preferencia */ }
}

async function aplicarModo(s: any, m: string) {
  const d = destinoModo(s); const modo = MODO[m];
  if (!d || !modo) { s.mode = m; return; } // borrador: se aplica al crearla
  const previo = s.mode;
  try {
    const efectivo = await sesionesApi.permissionMode(d[0], modo, d[1]);
    s.mode = MODO_INV[efectivo] ?? m;
    toast(s.mode === m ? `Permiso de «${s.title}»: ${m}` : `Permiso efectivo de «${s.title}»: ${s.mode}`);
  } catch (err) { s.mode = previo; toast(`No se pudo cambiar el permiso: ${err}`); }
  render();
}

/** Opciones elegidas en un borrador, aplicadas a la sesión real recién creada. */
export async function aplicarOpcionesIniciales(desde: any, nuevo: string) {
  const s = S.sessions[nuevo]; if (!s) return;
  const n = numSesion(nuevo);
  if (n != null && desde.provider === 'claude' && desde.model) await sesionesApi.setOption(n, 'model', desde.model).catch(() => {});
  if (desde.mode && desde.mode !== 'Con autorización') await aplicarModo(s, desde.mode);
  s.effort = desde.effort ?? s.effort;
}

/** Operaciones que pertenecen al Workbench (dueño de las conversaciones). */
export const ganchos = { modeloCodex: null as null | ((sid: string, modelo: string) => Promise<void>) };

const ENGINE: Record<string, string> = { claude: 'claude', codex: 'codex', antigravity: 'agy' };

export function montarProveedores() {
  void listen<ProviderHealth>('provider-health', ({ payload }) => { salud[payload.id] = payload; volcar(); }).catch(() => {});
  providers.health().then((vs) => { vs.forEach((v) => { salud[v.id] = v; }); volcar(); }, () => volcar());
  void listen<CoordinatorEvent>('coordinator', ({ payload }) => {
    if (payload.method === 'account/rateLimits/updated' && payload.params?.rateLimits) cuotaCodex(payload.params.rateLimits);
  }).catch(() => {});
  void listen<{ id: number; msg: any }>('session', ({ payload }) => {
    if (payload?.msg?.type === 'rate_limit_event' && payload.msg.rate_limit_info) cuotaClaude(payload.msg.rate_limit_info);
  }).catch(() => {});
  refrescarCodex();
  window.addEventListener('focus', refrescarCodex);

  // Jev: origen del enrutamiento.
  jev.status().then((st) => {
    S.set.jev = st.settings.mode === 'local' ? 'Reglas locales' : 'API de Jev';
    S.set.jevRevoked = st.settings.mode !== 'local' && st.credential !== 'available';
    if (st.codexModels.length) PROVIDERS.codex.models = st.codexModels.map((m) => ({ id: m, n: m }));
    pintarPronto();
  }, () => {});

  alPintar(() => {
    const sid = S.session as string | null; if (!sid || S.dest !== 'workbench') return;
    const s = S.sessions[sid]; if (!s || sid.startsWith('n')) return;
    void leerModo(sid);
    if (s.provider === 'claude') void opcionesClaude(sid);
  });

  // Cambiar modelo: dentro del proveedor se fija en la sesión; cambiar de
  // proveedor en una sesión con historia la traspasa a otra (handoff).
  window.setModel = async function setModel(s: any, k: string, m: string) {
    const antes = s.provider;
    const borrador = String(s.id).startsWith('n');
    if (antes !== k && !borrador) {
      const engine = ENGINE[k];
      try {
        if (esPm(s.id)) {
          const ruta = rutaDe(s.project); if (!ruta) return;
          await chats.switchEngine(ruta, null, engine as any);
          await recargarCatalogo();
        } else {
          const n = numSesion(s.id); if (n == null) return;
          const nueva = await sesionesApi.handoff(n, engine);
          if (s.kind === 'pm') {
            const ruta = rutaDe(s.project);
            if (ruta) await chats.setKind(ruta, nueva.id, 'pm');
          }
          await recargarCatalogo();
          window.selectSession(idSesion(nueva.id));
        }
        toast(`${PROVIDERS[k].name} · traspaso confirmado`);
      } catch (err) { toast(`No se pudo cambiar a ${PROVIDERS[k].name}: ${err}`); }
      return;
    }
    s.provider = k; s.model = m;
    if (!PROVIDERS[k].efforts) s.effort = null; else if (!s.effort) s.effort = 'Medio';
    if (!PROVIDERS[k].modes.includes(s.mode)) { const max = PROVIDERS[k].modes[PROVIDERS[k].modes.length - 1]; s.mode = max; toast(`${PROVIDERS[k].name} no admite Control total · permiso efectivo: ${max}`); }
    const n = esPm(s.id) ? sesionCore(s.id)?.id : numSesion(s.id);
    if (!borrador) {
      try {
        if (k === 'codex') await ganchos.modeloCodex?.(s.id, m);
        else if (n != null) await sesionesApi.setOption(n, 'model', m);
        else return render();
        toast(`${PROVIDERS[k].name} · ${(PROVIDERS[k].models.find((x: any) => x.id === m) || {}).n ?? m} · confirmado`);
      } catch (err) { toast(`No se pudo fijar el modelo: ${err}`); }
    }
    render();
  };

  // Cambiar permiso: igual que el Artifact (ampliar pide confirmación), pero
  // el permiso lo fija el núcleo y se muestra el efectivo que devuelve.
  window.changeMode = function changeMode(s: any, m: string) {
    const rank = MODE_RANK;
    if (rank[m] <= rank[s.mode]) { void aplicarModo(s, m); return; }
    window.openSheet(`Ampliar permiso de «${s.title}» a ${m}`, `<p>${esc(PROVIDERS[s.provider].name)} podrá ${m === 'Control total' ? 'editar y ejecutar sin preguntar' : 'editar en ' + esc(s.wt || 'su worktree') + ' sin preguntar'} dentro de ${esc(PROJECTS.find((p) => p.id === s.project)?.name ?? '')}. Puedes reducirlo en cualquier momento.</p>`,
      [{ l: 'Cancelar', fn: window.closeSheet }, { l: 'Ampliar permiso', primary: true, fn: () => { window.closeSheet(); void aplicarModo(s, m); } }]);
  };

  // Nueva sesión: borrador local; el núcleo la crea al primer envío.
  window.newSession = function newSession(kind: 'pm' | 'direct' = 'direct') {
    const p = PROJECTS.find((x) => x.id === S.project) ?? PROJECTS[0]; if (!p) return;
    const id = 'n' + (++S.created);
    const pm = S.sessions[`pm-${p.id}`];
    const k = pm?.provider === 'codex' ? 'codex' : 'claude';
    S.sessions[id] = { id, project: p.id, title: 'Sesión sin título', num: null, kind, provider: k, model: PROVIDERS[k].models[0]?.id ?? '', effort: 'Medio',
      mode: p.pm === 'Solo lectura' ? 'Solo lectura' : 'Con autorización', state: 'idle', last: 'ahora', branch: p.branch, wt: null, fresh: true };
    S.threads[id] = []; S._flashRow = id; S._focus = '#composer';
    window.selectSession(id);
  };

  ACT.newsession = () => window.newSession();

  // Barra de estado: la del Artifact, con conexión y cuota reales.
  window.renderStatus = function renderStatus() {
    const { stateShape } = window;
    const q = ['claude', 'codex', 'antigravity'].map((k) => {
      const p = PROVIDERS[k]; const down = p.status === 'no conectado';
      const unknown = p.quota == null;
      const label = `${p.name}: ${down ? 'no conectado' : unknown ? 'uso no disponible' : p.quota + ' % de cuota usada'}`;
      const seg = (n: number) => Array.from({ length: 5 }, (_, i) => (i < Math.round(n / 20) ? '▰' : '▱')).join('');
      return `<button class="st-q ${down ? 'down' : unknown ? 'unk' : ''}" data-act="quota" data-p="${k}" aria-label="${label}" title="${label}">${plogo(k)}${down ? '<span class="q-x">No conectado</span>' : unknown ? '<span class="q-dash" aria-hidden="true">—</span><span class="q-t">Uso no disponible</span>' : `<span class="q-bar" aria-hidden="true">${seg(p.quota)}</span><span class="num">${p.quota} %</span>`}</button>`;
    }).join('');
    const j = S.set.jevRevoked ? 'no configurado' : String(S.set.jev).toLowerCase();
    const enMarcha = Object.values(S.sessions as Record<string, any>).filter((x) => window.sessState(x) === 'run').length;
    const resumen = enMarcha ? `${enMarcha} ${enMarcha === 1 ? 'sesión en marcha' : 'sesiones en marcha'}` : `${M.catalogo.length} ${M.catalogo.length === 1 ? 'sesión' : 'sesiones'} · en calma`;
    return `<footer class="status" id="statusbar" data-c="0">
    <button class="st-local" data-act="go" data-dest="ajustes" data-cat="datos" title="Local · este equipo">${stateShape('done')}<span class="st-t">Local · este equipo</span></button>
    <span class="specimen-tag" title="${esc(resumen)}">${icon('knot')}<span class="st-t">${esc(resumen)}</span></span>
    <span class="grow"></span>
    ${q}
    <button class="st-jev ${S.set.jevRevoked ? 'warn' : ''}" data-act="go" data-dest="ajustes" data-cat="proveedores" aria-label="Jev: ${esc(j)}" title="Jev · ${esc(j)}">Jev<span class="q-t"> · ${esc(j)}</span></button>
  </footer>`;
  };
}
