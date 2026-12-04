// Modelo real: espacio de trabajo, proyectos y sesiones del núcleo con la
// forma de los datos del Artifact (PROJECTS, S.sessions, S.threads…).
//
// El Artifact identifica proyectos y sesiones con cadenas cortas ('filigranas',
// 's24'); aquí se asignan identificadores estables y seguros para atributos
// ('p1', 'c42', 'pm-p1') y se guarda la correspondencia con el núcleo.
import { listen } from '@tauri-apps/api/event';
import { api, chats, sessions as sesionesApi, type Session, type Workspace } from '../ipc';

export const PROVEEDOR: Record<string, string> = { claude: 'claude', codex: 'codex', agy: 'antigravity', opencode: 'antigravity', devin: 'antigravity' };
const ETIQUETA_ESFUERZO: Record<string, string> = { low: 'Bajo', medium: 'Medio', high: 'Alto', max: 'Máximo' };

export const M = {
  ws: null as Workspace | null,
  catalogo: [] as Session[],
  pmClaude: {} as Record<string, Session>,
  pmCodex: new Set<string>(),
  chatKinds: {} as Record<string, 'pm' | 'direct'>,
  /** ruta del proyecto → id del Artifact, y al revés. */
  pid: new Map<string, string>(),
  ruta: new Map<string, string>(),
  cargado: false,
};

let siguiente = 0;
export function idProyecto(ruta: string): string {
  let id = M.pid.get(ruta);
  if (!id) { id = `p${++siguiente}`; M.pid.set(ruta, id); M.ruta.set(id, ruta); }
  return id;
}
// Prefijo «c» (conversación): el guion del Artifact compara con ids de ejemplo
// («s24», «s16»…) y un id real no debe coincidir nunca con ellos.
export const idSesion = (n: number) => `c${n}`;
export const numSesion = (id: string | null | undefined): number | null => (id && /^c\d+$/.test(id) ? Number(id.slice(1)) : null);
export const idPm = (pid: string) => `pm-${pid}`;
export const esPm = (id: string | null | undefined) => !!id && id.startsWith('pm-');
export const rutaDe = (pid: string) => M.ruta.get(pid) ?? null;

const HOME = /^(\/Users\/[^/]+|\/home\/[^/]+|[A-Z]:\\Users\\[^\\]+)/;
export const rutaCorta = (r: string) => r.replace(HOME, '~');
export const base = (r: string | null | undefined) => (r ? r.split(/[\\/]/).filter(Boolean).pop() ?? r : '');

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];
/** Hora como la escribe el Artifact: «21:03», «ayer», «26 nov». */
export function cuando(ms: number | null | undefined, ahora = Date.now()): string {
  if (!ms) return '';
  const d = new Date(ms); const h = new Date(ahora);
  const dia = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const dif = Math.round((dia(h) - dia(d)) / 86400000);
  if (dif <= 0) return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (dif === 1) return 'ayer';
  return `${d.getDate()} ${MESES[d.getMonth()]}`;
}
export const hhmm = (ms: number) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

/** Estado de una sesión del núcleo con las formas del Artifact. */
export function estadoSesion(s: Session): string {
  if (s.paused) return 'pause';
  switch (s.status) {
    case 'trabajando': return 'run';
    case 'esperando': return 'perm';
    case 'terminada': return 'done';
    case 'en_espera': return 'pause';
    default: return 'idle';
  }
}

/** Asegura que el proveedor del Artifact conoce el modelo real (para modelName). */
export function modeloEnProveedor(proveedor: string, modelo: string | null): string {
  const p = PROVIDERS[proveedor];
  if (!p || !modelo) return p?.models?.[0]?.id ?? '';
  if (!p.models.some((m: any) => m.id === modelo)) p.models.push({ id: modelo, n: modelo });
  return modelo;
}

function construirProyectos() {
  const ws = M.ws; if (!ws) return;
  const grupos = new Map(ws.groups.map((g) => [g.id, g.name]));
  const vivos = ws.projects.filter((p) => !p.archived);
  const lista = vivos.map((p) => {
    const id = idProyecto(p.path);
    const previo = PROJECTS.find((x) => x.id === id);
    return {
      id, name: p.name || base(p.path), path: rutaCorta(p.path), ruta: p.path,
      group: p.groupId != null ? grupos.get(p.groupId) ?? '' : '',
      branch: previo?.branch ?? null, wt: null, last: previo?.last ?? '', state: previo?.state ?? '', pm: previo?.pm ?? 'Control total',
    };
  });
  PROJECTS.splice(0, PROJECTS.length, ...lista);
  S.extraProjects = [];
}

function construirSesiones() {
  const previas = S.sessions as Record<string, any>;
  const nuevas: Record<string, any> = {};
  for (const p of PROJECTS) {
    const ruta = p.ruta as string;
    const pmS = M.pmClaude[ruta];
    // Como el núcleo: sin sesión de PM de Claude, el PM es Codex (aunque aún no tenga hilo).
    const proveedor = pmS ? 'claude' : 'codex';
    const id = idPm(p.id);
    nuevas[id] = {
      ...(previas[id] ?? {}), id, project: p.id, title: 'Project Manager', kind: M.chatKinds[`pm:${ruta}`] ?? 'pm', provider: proveedor,
      model: modeloEnProveedor(proveedor, previas[id]?.model ?? null), effort: previas[id]?.effort ?? null, mode: p.pm, state: pmS ? estadoSesion(pmS) : 'idle',
      last: previas[id]?.last ?? '', core: pmS?.id ?? null,
    };
  }
  for (const s of M.catalogo) {
    const pid = M.pid.get(s.project); if (!pid) continue;
    const id = idSesion(s.id);
    const proveedor = PROVEEDOR[s.engine] ?? 'claude';
    const previa = previas[id] ?? {};
    nuevas[id] = {
      ...previa, id, core: s.id, project: pid, title: s.title || s.name || `Sesión ${s.id}`, num: s.id, kind: M.chatKinds[`session:${s.id}`] ?? 'direct', provider: proveedor, engine: s.engine,
      // La elección de la interfaz manda; el núcleo guarda el último esfuerzo enviado («high»).
      model: modeloEnProveedor(proveedor, previa.model ?? null), effort: previa.effort ?? ETIQUETA_ESFUERZO[s.effort ?? ''] ?? null, mode: previa.mode ?? 'Control total',
      state: estadoSesion(s), last: previa.last ?? '', branch: s.branch, wt: s.worktree ? base(s.worktree) : null,
      parent: s.parentSession != null ? idSesion(s.parentSession) : undefined, paused: s.paused, brief: s.task ?? undefined,
    };
  }
  // Refreshes must keep unsent chats and their selected kind.
  for (const [id, draft] of Object.entries(previas)) {
    if (id.startsWith('n') && PROJECTS.some((p) => p.id === draft.project)) nuevas[id] = draft;
  }
  // S.sessions es el mismo objeto que usa el Artifact: se reemplaza su contenido.
  for (const k of Object.keys(previas)) delete previas[k];
  Object.assign(previas, nuevas);
  for (const id of Object.keys(nuevas)) S.threads[id] ??= [];
}

export function sesionCore(id: string): Session | null {
  const n = numSesion(id);
  if (n != null) return M.catalogo.find((s) => s.id === n) ?? null;
  if (esPm(id)) { const ruta = rutaDe(id.slice(3)); return ruta ? M.pmClaude[ruta] ?? null : null; }
  return null;
}

const oyentes: (() => void)[] = [];
export const alCambiarModelo = (f: () => void) => { oyentes.push(f); };
const avisar = () => oyentes.forEach((f) => f());

let espacioRevision = 0;
let catalogoRevision = 0;

export async function recargarEspacio() {
  const revision = ++espacioRevision;
  const ws = await api.workspace();
  if (revision !== espacioRevision) return;
  M.ws = ws;
  // Invalida también el catálogo anterior aunque su respuesta llegue antes
  // de que termine la nueva consulta de sesiones.
  ++catalogoRevision;
  construirProyectos();
  await recargarCatalogo();
}

export async function recargarCatalogo() {
  const revision = ++catalogoRevision;
  const host = M.ws?.hostId;
  const rutas = PROJECTS.map((p) => p.ruta as string);
  if (rutas.length) {
    const c = await sesionesApi.catalog(rutas);
    if (revision !== catalogoRevision || host !== M.ws?.hostId
      || JSON.stringify(rutas) !== JSON.stringify(PROJECTS.map((p) => p.ruta))) return;
    M.chatKinds = c.chatKinds ?? {};
    M.catalogo = c.sessions; M.pmClaude = c.pmClaude; M.pmCodex = new Set(c.pmCodexProjects);
  } else { M.catalogo = []; M.pmClaude = {}; M.pmCodex = new Set(); }
  construirSesiones();
  M.cargado = true;
  window.dispatchEvent(new Event('filigranas:catalogo'));
  avisar();
}

/** Sesión del PM de Claude de un proyecto (la crea el núcleo al pedirla). */
export async function pmDe(pid: string): Promise<Session | null> {
  const ruta = rutaDe(pid); if (!ruta) return null;
  const s = M.pmClaude[ruta] ?? await chats.pm(ruta).catch(() => null);
  if (s) { M.pmClaude[ruta] = s; const id = idPm(pid); if (S.sessions[id]) S.sessions[id].core = s.id; }
  return s;
}

/**
 * Retira los datos de ejemplo que el guion consulta por su cuenta (artefactos,
 * cronología, pasos simulados, el permiso de muestra). Los objetos se vacían
 * en sitio porque el guion los tiene en `const`.
 */
function limpiarEjemplo() {
  ARTIFACTS.splice(0); TIMELINE.splice(0);
  for (const k of Object.keys(RUN_STEPS)) delete RUN_STEPS[k];
  if (S.perms.p1) S.perms.p1.state = 'ninguno';
  for (const k of Object.keys(S.perms)) if (k !== 'p1') delete S.perms[k];
}

export async function arrancarModelo() {
  limpiarEjemplo();
  await recargarEspacio();
  void listen('workspace-changed', () => void recargarEspacio().catch(() => {}));
  void listen('sessions-changed', () => void recargarCatalogo().catch(() => {}));
}
