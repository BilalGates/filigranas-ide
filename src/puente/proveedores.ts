// Proveedores reales en la forma de PROVIDERS del Artifact: conexión, cuota,
// modelos y permiso efectivo de cada sesión. La barra de estado, el menú de
// modelo y el de permiso son los del Artifact; aquí solo cambian sus datos y
// lo que hacen al elegir.
import { listen } from '@tauri-apps/api/event';
import { chats, coordinator, jev, providers, sessions as sesionesApi, tools, type CoordinatorEvent, type ProviderHealth, type RateLimits } from '../ipc';
import {
  CLAUDE_QUOTA_STORAGE_KEY,
  HEALTH_TTL_SEC,
  QuotaSyncStore,
  normalizeProviderKey,
  type ClaudeRateLimitInfo,
  type ProviderKey,
  type QuotaSummary,
} from '../quotaSync';
import { alPintar, pintarPronto } from './ciclo';
import { M, esPm, idSesion, numSesion, recargarCatalogo, rutaDe, sesionCore } from './modelo';

const ahoraS = () => Date.now() / 1000;
const hora = (t: number) => {
  const d = new Date(t < 1e12 ? t * 1000 : t);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const fechaCorta = (t: number) => {
  const d = new Date(t < 1e12 ? t * 1000 : t);
  return d.toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};
function renuevaEn(resetsAt: number | null, nowSec = ahoraS()): string {
  if (resetsAt == null) return 'Renovación no informada';
  const leftMin = Math.max(0, Math.ceil((resetsAt - nowSec) / 60));
  const rel = leftMin >= 1440
    ? `${Math.floor(leftMin / 1440)} d ${Math.floor((leftMin % 1440) / 60)} h`
    : leftMin >= 60
      ? `${Math.floor(leftMin / 60)} h ${leftMin % 60} min`
      : `${leftMin} min`;
  return `En ${rel} (${fechaCorta(resetsAt)})`;
}

function leerClaudeRaw(): string | null {
  try { return localStorage.getItem(CLAUDE_QUOTA_STORAGE_KEY); } catch { return null; }
}
function guardarClaudeCache(raw: string) {
  try { localStorage.setItem(CLAUDE_QUOTA_STORAGE_KEY, raw); } catch { /* solo esta ventana */ }
}

const cuotaStore = new QuotaSyncStore(leerClaudeRaw());
const salud: Record<string, ProviderHealth> = {};
let ultimaFirma = '';

function sesionActivaModelo(k: ProviderKey): string | null {
  const sid = S.session as string | null;
  const s = sid ? S.sessions?.[sid] : null;
  if (!s || s.provider !== k) return null;
  return typeof s.model === 'string' && s.model ? s.model : null;
}

/** Vuelca cuota y conexión en PROVIDERS (lo que leen la barra, el popover y Ajustes). */
function volcar(forzar = false) {
  const nowSec = ahoraS();
  const partesFirma: string[] = [];
  for (const k of ['claude', 'codex', 'antigravity'] as const) {
    const p = PROVIDERS[k]; if (!p) continue;
    const summary = cuotaStore.summarize(k, { nowSec });
    const sessionModel = sesionActivaModelo(k);
    const sessionSummary = sessionModel ? cuotaStore.summarize(k, { modelId: sessionModel, nowSec }) : summary;
    const h = cuotaStore.getHealth(k);

    p.quota = summary.usedPercent;
    p.period = summary.period;
    p.status = summary.connected === false ? 'no conectado' : summary.connected === true ? 'conectado' : 'sin comprobar';
    p.statusMsg = h?.message ?? '';
    p.quotaSummary = summary;
    p.sessionQuotaSummary = sessionSummary;
    p.refreshing = k === 'codex' && codexEnCurso;

    partesFirma.push([
      k, p.status, summary.status, summary.usedPercent ?? 'null', summary.period,
      summary.stale ? 1 : 0, summary.observedAt ?? 0, summary.lastError ?? '',
      summary.windows.length, sessionSummary.status, sessionSummary.usedPercent ?? 'null', p.refreshing ? 1 : 0,
    ].join(':'));
  }
  S.sim.claudeDown = PROVIDERS.claude?.status === 'no conectado';
  // Antigravity publica sus modelos en la configuración ACP.
  const agy = salud.agy?.config?.find((o) => o.category === 'model');
  if (agy?.options.length) PROVIDERS.antigravity.models = agy.options.map((o) => ({ id: o.value, n: o.name }));

  const firma = partesFirma.join('|');
  if (forzar || firma !== ultimaFirma || S.pop?.label === 'Cuota') {
    ultimaFirma = firma;
    pintarPronto();
  }
}

function aplicarSalud(h: ProviderHealth) {
  const k = normalizeProviderKey(h.id);
  if (!k) return;
  const existing = salud[h.id];
  if (existing && existing.observedAt > 0 && h.observedAt > 0 && h.observedAt < existing.observedAt) return;
  salud[h.id] = h;
  const prevClaude = k === 'claude' ? cuotaStore.exportClaudeCache() : null;
  cuotaStore.applyHealth(h);
  if (k === 'claude') {
    const nextClaude = cuotaStore.exportClaudeCache();
    if (nextClaude !== prevClaude) guardarClaudeCache(nextClaude);
  }
  volcar();
}

function cuotaCodex(r: RateLimits, opts: { seq?: number; source: string }) {
  if (cuotaStore.applyCodexRateLimits(r, opts)) {
    volcar();
  }
}

function cuotaClaude(info: ClaudeRateLimitInfo) {
  cuotaStore.applyClaudeRateLimit(info, ahoraS());
  guardarClaudeCache(cuotaStore.exportClaudeCache());
  volcar();
}

let ultimaCodexMs = 0;
let codexEnCurso = false;
function refrescarCodex(manual = false) {
  if (codexEnCurso) return;
  const ahora = Date.now();
  if (!manual && ahora - ultimaCodexMs < 60_000) return;
  ultimaCodexMs = ahora;
  codexEnCurso = true;
  if (manual) volcar(true);
  const seq = cuotaStore.beginCodexFetch();
  coordinator.rateLimits().then(
    (r) => {
      cuotaCodex(r, { seq, source: 'Codex CLI · account/rateLimits/read' });
    },
    (err) => {
      cuotaStore.failCodexFetch(err instanceof Error ? err.message : String(err), seq, ahoraS());
      volcar(true);
    },
  ).finally(() => {
    codexEnCurso = false;
    volcar();
  });
}

let chequeoSaludEnCurso = false;
function asegurarSaludReciente(lista: ProviderHealth[]) {
  if (chequeoSaludEnCurso) return;
  const nowSec = ahoraS();
  const falta = ['claude', 'codex', 'agy'].some((id) => {
    const h = lista.find((x) => x.id === id);
    return !h || h.observedAt <= 0 || nowSec - h.observedAt > HEALTH_TTL_SEC;
  });
  if (!falta) return;
  chequeoSaludEnCurso = true;
  void tools.status().catch(() => {}).finally(() => { chequeoSaludEnCurso = false; });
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
    if (s && s.provider === 'claude') s.model = o.pinnedModel ?? s.model ?? PROVIDERS.claude.models[0]?.id;
    pintarPronto();
  } catch {
    setTimeout(() => { opcionesPedidas.delete(sid); }, 5000);
  }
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
  // El núcleo arranca cada sesión en Control total; solo se aplica otra elección.
  if (desde.mode && desde.mode !== 'Control total') await aplicarModo(s, desde.mode);
  s.effort = desde.effort ?? s.effort;
}

/** Operaciones que pertenecen al Workbench (dueño de las conversaciones). */
export const ganchos = { modeloCodex: null as null | ((sid: string, modelo: string) => Promise<void>) };

const ENGINE: Record<string, string> = { claude: 'claude', codex: 'codex', antigravity: 'agy' };

function renderPopoverCuota(k: ProviderKey): string {
  const p = PROVIDERS[k];
  const summary: QuotaSummary = p?.quotaSummary ?? cuotaStore.summarize(k);
  const sessionSummary: QuotaSummary = p?.sessionQuotaSummary ?? summary;
  const h = cuotaStore.getHealth(k);
  const estado = summary.status === 'disconnected'
    ? 'No conectado'
    : summary.connected === true
      ? 'Conectado'
      : 'Conexión sin comprobar';

  let cuerpo = '';
  if (summary.status === 'disconnected') {
    cuerpo = `<p style="margin:0;color:var(--t2)">${esc(summary.reason)}</p>`;
  } else if (summary.windows.length > 0) {
    const filas = summary.windows.map((w) => {
      const usado = Math.round(w.usedPercent);
      const libre = Math.max(0, 100 - usado);
      const tag = w.modelScope && !w.label.toLowerCase().includes(w.modelScope.toLowerCase()) ? ` · solo ${w.modelScope}` : '';
      return `<dt>${esc(w.label)}${esc(tag)}</dt><dd><b>${usado} % usado</b> · ${libre} % libre</dd>
        <dt style="font-size:11.5px;color:var(--t3)">Reinicio</dt><dd style="font-size:11.5px;color:var(--t3)">${esc(renuevaEn(w.resetsAt))}</dd>`;
    }).join('');
    cuerpo = `<dl class="kv">${filas}</dl>`;
  } else {
    cuerpo = `<p style="margin:0;color:var(--t2)">${esc(summary.reason)}</p>`;
  }

  const avisoModelo = summary.modelExhausted
    ? `<div class="notice" style="margin-top:8px">${icon('warn')}<div class="grow">Límite en ${esc(summary.modelExhausted.model)}<small>${esc(summary.modelExhausted.message)} · ${hora(summary.modelExhausted.observedAt)}</small></div></div>`
    : sessionSummary.status === 'exhausted' && sessionSummary.usedPercent != null && summary.usedPercent !== sessionSummary.usedPercent
      ? `<div class="notice" style="margin-top:8px">${icon('warn')}<div class="grow">El modelo activo (${esc(sesionActivaModelo(k) ?? '')}) alcanzó su límite.<small>${sessionSummary.usedPercent} % usado en ${esc(sessionSummary.period)}</small></div></div>`
      : '';

  const avisoError = summary.lastError
    ? `<div class="notice" role="alert" style="margin-top:8px">${icon('warn')}<div class="grow">No se pudo actualizar la cuota.<small>${esc(summary.lastError)}</small></div></div>`
    : '';

  const meta = `<dl class="kv" style="margin-top:8px;padding-top:8px;border-top:1px solid var(--hair)">
    <dt>Fuente</dt><dd>${esc(summary.source ?? (h?.observedAt ? 'Salud de CLI' : 'Sin fuente de cuota'))}</dd>
    <dt>Actualizado</dt><dd>${summary.observedAt ? `${hora(summary.observedAt)}${summary.stale ? ' · desactualizado' : ''}` : 'Sin lecturas'}</dd>
  </dl>`;

  const refreshing = k === 'codex' && codexEnCurso;
  const acciones = `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">
    ${k === 'codex' ? `<button class="btn sm" data-act="qrefresh" data-p="codex" ${refreshing ? 'disabled' : ''}>${refreshing ? 'Actualizando…' : 'Actualizar'}</button>` : ''}
    <button class="btn sm" data-act="go" data-dest="ajustes" data-cat="proveedores">${summary.status === 'disconnected' ? 'Configurar' : 'Ver en Ajustes'}</button>
    <button class="btn sm ghost" data-act="pusage" data-p="${k}">Gestionar uso ${icon('ext')}</button>
  </div>`;

  return `<h4>${plogo(k)} ${esc(p.name)}</h4>
    <div style="font-size:12px;color:var(--t2);margin-bottom:8px">${esc(estado)}${h?.message && summary.status !== 'disconnected' ? ` · ${esc(h.message)}` : ''}</div>
    ${cuerpo}${avisoModelo}${avisoError}${meta}${acciones}`;
}

export function montarProveedores() {
  void listen<ProviderHealth>('provider-health', ({ payload }) => { aplicarSalud(payload); }).catch(() => {});
  providers.health().then((vs) => {
    vs.forEach(aplicarSalud);
    volcar();
    asegurarSaludReciente(vs);
  }, () => volcar());

  void listen<CoordinatorEvent>('coordinator', ({ payload }) => {
    if (payload.method === 'account/rateLimits/updated' && payload.params?.rateLimits) {
      cuotaCodex(payload.params.rateLimits, { source: 'Codex CLI · evento en vivo' });
    }
  }).catch(() => {});
  window.addEventListener('filigranas:codex-rate-limits', (ev: Event) => {
    const detail = (ev as CustomEvent<RateLimits | null>).detail;
    if (detail) cuotaCodex(detail, { source: 'Codex CLI · apertura de hilo' });
  });
  void listen<{ id: number; msg: any }>('session', ({ payload }) => {
    if (payload?.msg?.type === 'rate_limit_event' && payload.msg.rate_limit_info) cuotaClaude(payload.msg.rate_limit_info);
  }).catch(() => {});

  refrescarCodex(false);
  window.addEventListener('focus', () => refrescarCodex(false));
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refrescarCodex(false);
  });
  setInterval(() => {
    const prevClaude = cuotaStore.exportClaudeCache();
    const expired = cuotaStore.expireWindows(ahoraS());
    if (expired) {
      const nextClaude = cuotaStore.exportClaudeCache();
      if (nextClaude !== prevClaude) guardarClaudeCache(nextClaude);
      volcar(true);
    }
    if (!document.hidden && Date.now() - ultimaCodexMs >= 120_000) {
      refrescarCodex(false);
    }
  }, 30_000);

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

  ACT.quota = (el) => {
    const k = el.dataset.p as ProviderKey;
    if (!PROVIDERS[k]) return;
    window.openPop(el, 'Cuota', () => renderPopoverCuota(k));
  };
  ACT.qrefresh = (el) => {
    const k = el.dataset.p;
    if (k === 'codex') refrescarCodex(true);
  };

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
      mode: p.pm === 'Solo lectura' ? 'Solo lectura' : 'Control total', state: 'idle', last: 'ahora', branch: p.branch, wt: null, fresh: true };
    S.threads[id] = []; S._flashRow = id; S._focus = '#composer';
    window.selectSession(id);
  };

  ACT.newsession = () => window.newSession();

  // Barra de estado: la del Artifact, con conexión y cuota reales (sin inventar 0 %).
  window.renderStatus = function renderStatus() {
    const { stateShape } = window;
    const seg = (n: number) => Array.from({ length: 5 }, (_, i) => (i < Math.round(n / 20) ? '▰' : '▱')).join('');
    const q = (['claude', 'codex', 'antigravity'] as const).map((k) => {
      const p = PROVIDERS[k];
      const summary: QuotaSummary = p.quotaSummary ?? cuotaStore.summarize(k);
      const down = summary.status === 'disconnected';
      const exhaustedNoPct = summary.status === 'exhausted' && summary.usedPercent == null;
      const known = summary.usedPercent != null;
      let inner: string;
      let label: string;
      let title: string;
      let cls = '';
      if (down) {
        cls = 'down';
        label = `${p.name}: no conectado`;
        title = `${p.name}: no conectado`;
        inner = '<span class="q-x">No conectado</span>';
      } else if (exhaustedNoPct) {
        cls = 'down';
        label = `${p.name}: cuota agotada`;
        title = `${p.name}: ${summary.reason}`;
        inner = '<span class="q-x">Agotada</span>';
      } else if (known) {
        const pct = summary.usedPercent!;
        const staleTag = summary.stale ? ' · desactualizado' : '';
        cls = summary.stale ? 'stale' : '';
        label = `${p.name}: ${pct} % de cuota usada (${summary.period})`;
        title = `${p.name}: ${pct} % usado · ${summary.remainingPercent} % libre · ${summary.period}${summary.resetsAt ? ` · reinicio ${fechaCorta(summary.resetsAt)}` : ''}${staleTag}`;
        inner = `<span class="q-bar" aria-hidden="true">${seg(pct)}</span><span class="num">${pct} %</span>`;
      } else {
        cls = 'unk';
        label = `${p.name}: uso no disponible`;
        title = `${p.name}: ${summary.reason}`;
        inner = '<span class="q-dash" aria-hidden="true">—</span><span class="q-t">Sin datos</span>';
      }
      return `<button class="st-q ${cls}" data-act="quota" data-p="${k}" aria-label="${esc(label)}" title="${esc(title)}">${plogo(k)}${inner}</button>`;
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
