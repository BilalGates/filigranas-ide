// Ajustes con el núcleo: proveedores y Jev, roles y permisos, extensiones,
// datos y diagnóstico, y Acerca de con la versión y las actualizaciones reales.
// Apariencia y Movimiento son preferencias de la interfaz: se guardan en este
// equipo. Se quita la «Simulación del espécimen».
import { invoke } from '@tauri-apps/api/core';
import { extensions as extApi, instructions as instrApi, jev as jevApi, providers as provApi, sessions as sesionesApi, skills as skillsApi, type Extension, type JevStatus, type ProviderHealth, type ExtensionPolicyCell, type InstructionSource, type SkillAssignment, type SkillRole, type CapabilityPolicy } from '../ipc';
import { alPintar, pintarPronto } from './ciclo';
import { M, rutaDe } from './modelo';
import { cuentaGithub } from './github';

type Actualizacion = { current: string; channel: string; version: string | null; notes: string | null; downloaded: boolean };
const D = {
  salud: null as ProviderHealth[] | null,
  jev: null as JevStatus | null,
  jevUso: null as { tokens: number; costUsd: number | null } | null,
  ext: null as Extension[] | null,
  asignaciones: new Map<string, SkillAssignment[]>(),
  pmModo: new Map<string, string>(),
  instr: new Map<string, InstructionSource[]>(),
  politicas: null as { pid: string; celdas: ExtensionPolicyCell[] } | null,
  act: null as Actualizacion | null,
  actError: null as string | null,
  cargando: new Set<string>(),
  prueba: {} as Record<string, string>,
};

const ID_SALUD: Record<string, string[]> = { claude: ['claude'], codex: ['codex'], antigravity: ['agy', 'antigravity', 'gemini'] };
const MODOS: Record<string, string> = { readonly: 'Solo lectura', ask: 'Con autorización', auto: 'Editar automáticamente', full: 'Control total' };
const MODO_ID: Record<string, 'readonly' | 'ask' | 'auto' | 'full'> = { 'Solo lectura': 'readonly', 'Con autorización': 'ask', 'Editar automáticamente': 'auto', 'Control total': 'full' };
const ROL: Record<string, [string, string]> = {
  pm: ['Project Manager', 'Coordina, planifica y delega. No adquiere herramientas técnicas.'],
  architect: ['Arquitecto', 'Propone la estructura y las decisiones técnicas.'],
  senior: ['Implementador', 'Modifica código en su worktree.'],
  junior: ['Implementador júnior', 'Cambios acotados con pruebas existentes.'],
  verifier: ['Verificador', 'Ejecuta pruebas y aporta evidencias.'],
  auditor: ['Auditor', 'Lee y comenta; no escribe.'],
  auditor2: ['Segundo auditor', 'Revisión independiente.'],
  security: ['Seguridad', 'Modelo de amenazas y revisión de seguridad.'],
  designer: ['Diseñador', 'Trabaja en Studio; no hace commits.'],
  graphic: ['Gráfico', 'Logos, ilustración y efectos.'],
  researcher: ['Investigador', 'Busca fuentes y las resume.'],
  data: ['Datos', 'Estadística y análisis.'],
};
const POLITICA: Record<string, string> = { mandatory: 'Obligatoria', automatic: 'Selección por Jev', manual: 'Manual', disabled: 'Desactivada' };

function una<T>(clave: string, f: () => Promise<T>, fijar: (v: T) => void, error?: (e: unknown) => void) {
  if (D.cargando.has(clave)) return;
  D.cargando.add(clave);
  f().then(fijar, (e) => { error?.(e); }).finally(() => { D.cargando.delete(clave); pintarPronto(); });
}
const cargarSalud = () => una('salud', () => provApi.health(), (v) => { D.salud = v; });
const cargarJev = () => { una('jev', () => jevApi.status(), (v) => { D.jev = v; }); una('jevuso', () => jevApi.usage(), (v) => { D.jevUso = v; }); };
const cargarExt = () => una('ext', () => extApi.list(), (v) => {
  D.ext = v;
  for (let i = SET_INDEX.length - 1; i >= 0; i--) if (SET_INDEX[i][0] === 'extensiones') SET_INDEX.splice(i, 1);
  for (const e of v) SET_INDEX.push(['extensiones', e.name]);
}, () => { D.ext = []; });
const cargarAct = () => una('act', () => invoke<Actualizacion>('update_status'), (v) => { D.act = v; D.actError = null; }, (e) => { D.actError = String(e); });

function salud(k: string) { return D.salud?.find((h) => ID_SALUD[k]?.includes(h.id)) ?? null; }
const hora = (t: number) => { const d = new Date(t < 1e12 ? t * 1000 : t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const proyecto = () => PROJECTS.find((p) => p.id === S.project);

// ——— Proveedores y Jev ————————————————————————————————————————————————————————
function setProviders() {
  if (!D.salud) cargarSalud(); if (!D.jev) cargarJev();
  const pr = (k: string) => {
    const p = PROVIDERS[k]; const h = salud(k); const t = D.prueba[k];
    const q = p.quotaSummary as import('../quotaSync').QuotaSummary | undefined;
    const down = h?.connected === false || q?.status === 'disconnected';
    const cuotasTexto = down
      ? 'No conectado · cuota oculta'
      : q?.windows?.length
        ? q.windows.map((w) => `${w.label}${w.modelScope && !w.label.toLowerCase().includes(w.modelScope.toLowerCase()) ? ` (${w.modelScope})` : ''}: ${Math.round(w.usedPercent)} % usado (${Math.max(0, 100 - Math.round(w.usedPercent))} % libre)`).join(' · ')
          + (q.observedAt ? ` · actualizado ${hora(q.observedAt)}${q.stale ? ' (desactualizado)' : ''}` : '')
        : q?.reason ?? (p.quota == null ? 'Uso no disponible' : `Cuota ${p.quota} % · ${p.period ?? ''}`);
    return `<div class="prov-row">${plogo(k, true)}<div style="min-width:0"><div style="font-weight:600">${esc(p.name)}${down ? ' · <span style="font-weight:400">No conectado</span>' : h?.connected ? '' : ' · <span style="font-weight:400">Sin comprobar</span>'}</div>
      <div class="h" style="font-size:12px;color:var(--t2)">${h ? esc(h.message || (h.connected ? 'Sesión iniciada en su CLI' : 'Sin comprobar todavía')) : D.salud ? 'Sin comprobar todavía' : 'Consultando…'}${h?.observedAt ? ` · ${hora(h.observedAt)}` : ''}</div>
      <div class="h" style="font-size:12px;color:var(--t2)">${esc(cuotasTexto)}${p.efforts ? '' : ' · Esfuerzo: catálogo no disponible'}</div>
      ${q?.lastError ? `<div class="h" style="font-size:12px;color:var(--t1);margin-top:2px">Error al actualizar cuota: ${esc(q.lastError)}</div>` : ''}
      ${t ? `<div class="h" style="font-size:12px;color:var(--t1);margin-top:2px">${t === 'run' ? 'Probando conexión…' : esc(t)}</div>` : ''}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">${k === 'codex' ? `<button class="btn sm" data-act="qrefresh" data-p="codex" ${p.refreshing ? 'disabled' : ''}>${p.refreshing ? 'Actualizando…' : 'Actualizar cuota'}</button>` : ''}<button class="btn sm" data-act="ptest" data-p="${k}" ${t === 'run' ? 'disabled' : ''}>Probar conexión</button><button class="btn sm ghost" data-act="pusage" data-p="${k}">Ver uso ${icon('ext')}</button></div></div>`;
  };
  const j = D.jev; const modo = j?.settings.mode;
  const origen = modo === 'active' ? 'API de Jev' : modo === 'shadow' ? 'En sombra' : 'Reglas locales';
  const jevBody = !j ? '<p style="color:var(--t2);font-size:13px">Consultando Jev…</p>'
    : `${window.srow('Origen', modo === 'active' ? 'Jev decide el agente, el modelo y el esfuerzo de cada tarea.' : modo === 'shadow' ? 'Jev propone en paralelo sin decidir; sirve para comparar con las reglas locales.' : 'Enrutamiento local con reglas del proyecto. No se atribuye a la API.', window.seg('jev', [['Reglas locales', 'Reglas locales'], ['En sombra', 'En sombra'], ['API de Jev', 'API']], origen))}
      ${window.srow('Criterio', 'Cuánto pesa el coste frente a la calidad al elegir modelo.', window.seg('jevpolicy', [['economy', 'Economía'], ['balanced', 'Equilibrio'], ['quality', 'Calidad']], j.settings.policy))}
      ${window.srow('Fallback declarado', 'Si la API no responde: reglas locales. Nunca un proveedor distinto en silencio.', '<span class="badge">Reglas locales</span>')}
      ${window.srow('Credencial', j.credential === 'available' ? `En el almacén del sistema · ${esc(j.service)}` : 'Sin credencial o almacén bloqueado.', j.credential === 'available' ? '<button class="btn sm" data-act="jevrevoke">Revocar…</button>' : '<button class="btn sm" data-act="jevkey">Configurar…</button>')}
      ${D.jevUso ? window.srow('Uso', 'Consultas de enrutamiento hechas con la API.', `<span class="num" style="font-size:12.5px">${D.jevUso.tokens.toLocaleString('es-ES')} tokens${D.jevUso.costUsd != null ? ` · ${D.jevUso.costUsd.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} US$` : ''}</span>`) : ''}
      ${j.supported ? '' : `<div class="notice">${icon('info')}<div class="grow">Este equipo no tiene un almacén de credenciales compatible.<small>Jev funciona solo con reglas locales.</small></div></div>`}`;
  return `<h1>Proveedores y Jev</h1><div class="scope">Global · credenciales personales, nunca en prompts, logs ni Brain</div>
    <div class="set-group"><h3>Proveedores</h3>${['claude', 'codex', 'antigravity'].map(pr).join('')}</div>
    <div class="set-group"><h3>GitHub</h3>${filaGithub()}</div>
    <div class="set-group"><h3>Jev · origen de decisión</h3>${jevBody}</div>`;
}

function configurarJev(cambio: Partial<JevStatus['settings']>) {
  const j = D.jev; if (!j) return;
  const nuevo = { ...j.settings, ...cambio };
  const aplicar = (consent: boolean) => jevApi.configure({ mode: nuevo.mode, policy: nuevo.policy, timeoutSecs: nuevo.timeoutSecs, lightModel: nuevo.lightModel, consent })
    .then((s) => { D.jev = s; toast(`Jev · ${nuevo.mode === 'active' ? 'API' : nuevo.mode === 'shadow' ? 'en sombra' : 'reglas locales'}`); }, (e) => toast(`No se pudo cambiar Jev: ${e}`)).finally(pintarPronto);
  if (nuevo.mode !== 'local' && j.settings.mode === 'local') {
    window.openSheet('Usar la API de Jev', `<p>Para enrutar, Filigranas envía a la API de Jev el título, el objetivo y el tamaño de cada tarea. No envía código ni conversaciones.</p>`,
      [{ l: 'Cancelar', fn: window.closeSheet }, { l: 'Aceptar y activar', primary: true, fn: () => { window.closeSheet(); void aplicar(true); } }]);
  } else void aplicar(false);
}

// ——— Roles y permisos ——————————————————————————————————————————————————————
function setRoles() {
  const p = proyecto(); const ruta = p ? rutaDe(p.id) : null;
  if (ruta && !D.asignaciones.has(ruta)) una('asig:' + ruta, () => skillsApi.assignments(ruta), (v) => D.asignaciones.set(ruta, v), () => D.asignaciones.set(ruta, []));
  if (ruta && !D.pmModo.has(ruta)) una('pm:' + ruta, () => sesionesApi.getPermissionMode(null, ruta), (v) => D.pmModo.set(ruta, MODOS[v] ?? v));
  const asig = ruta ? D.asignaciones.get(ruta) ?? [] : [];
  const pm = ruta ? D.pmModo.get(ruta) ?? '…' : '—';
  const filas = Object.entries(ROL).map(([id, [n, d]]) => {
    const sk = asig.filter((a) => a.role === id && a.enabled).map((a) => a.skill);
    const sub = `${esc(d)}${sk.length ? ` · ${sk.length} ${sk.length === 1 ? 'skill' : 'skills'}: ${esc(sk.slice(0, 3).join(', '))}${sk.length > 3 ? '…' : ''}` : ''}`;
    return window.srow(n, sub, id === 'pm' ? `<button class="btn sm" data-act="rolemode" data-r="pm">${icon('shield')} ${esc(pm)} ${icon('chevd')}</button>` : '<span class="badge">Hereda de su sesión</span>');
  }).join('');
  return `<h1>Roles y permisos</h1><div class="scope">Por proyecto · ${esc(p?.name ?? '')} · los cambios de permiso piden confirmación</div>
  <div class="set-group"><h3>Roles</h3>${filas}
    <div style="font-size:12px;color:var(--t2);margin-top:8px">Los roles son perfiles, no procesos activos. Una hija nunca supera el permiso efectivo de su padre.</div></div>
  <div class="set-group"><h3>Instrucciones que reciben los agentes</h3>${instrHtml(ruta)}</div>
  <div class="set-group"><h3>Reglas persistidas</h3><p style="color:var(--t2);font-size:13px">No hay reglas persistidas. Cada permiso se decide en su tarjeta.</p></div>`;
}

function instrHtml(ruta: string | null) {
  const k = ruta ?? '';
  if (!D.instr.has(k)) una('instr:' + k, () => instrApi.list(ruta), (v) => D.instr.set(k, v), () => D.instr.set(k, []));
  const l = D.instr.get(k);
  if (!l) return '<p style="color:var(--t2);font-size:13px">Consultando…</p>';
  if (!l.length) return '<p style="color:var(--t2);font-size:13px">Sin instrucciones: ni AGENTS.md ni CLAUDE.md en el proyecto o en tu carpeta personal.</p>';
  return `<div class="rel-list">${l.map((x) => `<button class="row" data-act="instropen" data-id="${esc(x.id)}">${icon('file')}<span class="lbl">${esc(x.title)}</span><span class="meta">${esc(x.scope)} · ${esc(x.category)}</span></button>`).join('')}</div>
    <div style="font-size:12px;color:var(--t2);margin-top:8px">Se leen de los archivos; para cambiarlas, edita el archivo de origen.</div>`;
}

// ——— Extensiones ———————————————————————————————————————————————————————————
function estadoExt(e: Extension) {
  if (e.error) return 'No se pudo cargar';
  if (!e.installed) return 'Disponible';
  if (e.pendingApproval.length) return 'Sin autorizar';
  return e.enabled ? 'Activa' : 'Instalada';
}
function setExtensions() {
  if (!D.ext) cargarExt();
  const lista = D.ext ?? [];
  if (S.set.ext) {
    const e = lista.find((x) => x.id === S.set.ext);
    if (!e) { S.set.ext = null; return setExtensions(); }
    const st = estadoExt(e);
    const ops = !e.installed
      ? window.srow('Instalar', 'Copia la extensión verificada a este equipo. No ejecuta scripts de instalación.', `<button class="btn sm" data-act="extop" data-op="install" data-id="${esc(e.id)}">Instalar</button>`)
      : `${e.pendingApproval.length ? window.srow('Autorizar permisos', `Pide: ${esc(e.pendingApproval.join(', '))}. Se puede revocar.`, `<button class="btn sm" data-act="extop" data-op="approve" data-id="${esc(e.id)}">Autorizar…</button>`) : ''}
        ${window.srow(e.enabled ? 'Desactivar' : 'Activar', 'Activar no concede permisos nuevos.', `<button class="btn sm" ${e.error || e.pendingApproval.length ? 'disabled' : ''} data-act="extop" data-op="${e.enabled ? 'disable' : 'enable'}" data-id="${esc(e.id)}">${e.enabled ? 'Desactivar' : 'Activar'}</button>`)}
        ${e.updateAvailable ? window.srow('Actualizar', `Versión ${esc(e.updateAvailable)} disponible.`, `<button class="btn sm" data-act="extop" data-op="update" data-id="${esc(e.id)}">Actualizar</button>`) : ''}
        ${e.canRollback ? window.srow('Volver a la versión anterior', '', `<button class="btn sm ghost" data-act="extop" data-op="rollback" data-id="${esc(e.id)}">Revertir</button>`) : ''}
        ${window.srow('Desinstalar', 'Borra sus archivos de este equipo.', `<button class="btn sm ghost" data-act="extop" data-op="uninstall" data-id="${esc(e.id)}">Desinstalar…</button>`)}`;
    return `<button class="btn sm ghost" data-act="extback" style="margin:-6px 0 10px -10px">${icon('chevl')} Extensiones</button><h1>${esc(e.name)}</h1><div class="scope">${esc(e.kind)} · ${esc(e.source.repo)}</div>
      ${e.error ? `<div class="notice">${icon('warn')}<div class="grow">No se pudo cargar ${esc(e.name)}.<small>${esc(e.error)}</small></div></div>` : ''}
      <div class="set-group"><dl class="prov" style="border:0;margin:0;padding:0"><dt>Versión</dt><dd class="mono">${esc(e.version)}</dd><dt>Origen</dt><dd>${esc(e.source.repo)}${e.source.commit ? ` <span class="mono">@${esc(e.source.commit.slice(0, 7))}</span>` : ''}</dd><dt>Licencia</dt><dd>${esc(e.source.license)}</dd><dt>Estado</dt><dd>${esc(st)}</dd><dt>Política</dt><dd>${esc(POLITICA[e.defaultPolicy] ?? e.defaultPolicy)}</dd><dt>Permisos</dt><dd>${e.permissions.length ? esc(e.permissions.join(' · ')) : 'Lectura del proyecto · sin red'}</dd><dt>Proveedores</dt><dd>${esc(Object.entries(e.providers).filter(([, v]) => v !== 'none').map(([k, v]) => `${k}${v === 'direct' ? '' : ` (${v === 'adapted' ? 'adaptada' : 'parcial'})`}`).join(' · ') || '—')}</dd><dt>Presupuesto</dt><dd class="num">${e.budgetTokens.toLocaleString('es-ES')} tokens</dd></dl>
      ${e.description ? `<p style="font-size:13px;color:var(--t2);margin:10px 0 0;max-width:62ch">${esc(e.description)}</p>` : ''}</div>
      <div class="set-group"><h3>Operaciones</h3>${ops}</div>
      <div class="set-group"><h3>Política por rol · ${esc(proyecto()?.name ?? '')}</h3>${politicasHtml(e)}</div>`;
  }
  const activas = lista.filter((e) => e.installed && e.enabled).length;
  return `<h1>Extensiones</h1><div class="scope">${D.ext ? `${lista.length} capacidades · ${activas} ${activas === 1 ? 'activa' : 'activas'} · carga selectiva por tarea` : 'Consultando el catálogo…'}</div>
    <div class="set-group">${lista.map((e) => { const st = estadoExt(e); return `<button class="ext-row" data-act="extopen" data-id="${esc(e.id)}"><span><span class="n">${esc(e.name)}</span><span class="s" style="display:block">${esc(e.source.repo)} · ${esc(e.version)} · ${esc(e.source.license)}</span></span><span class="badge ${st === 'Activa' ? 'strong' : ''}">${e.error ? icon('warn') + ' ' : ''}${esc(st)}</span>${icon('chev')}</button>`; }).join('') || (D.ext ? '<p style="color:var(--t2);font-size:13px">El catálogo está vacío.</p>' : '')}</div>`;
}

function politicasHtml(e: Extension) {
  const ruta = rutaDe(S.project);
  if (!D.politicas || D.politicas.pid !== S.project) { D.politicas = { pid: S.project, celdas: [] }; una('pol:' + S.project, () => extApi.policies(ruta), (v) => { D.politicas = { pid: S.project, celdas: v }; }); }
  const celdas = D.politicas.celdas.filter((c) => c.ext === e.id);
  if (!celdas.length) return '<p style="color:var(--t2);font-size:13px">Consultando…</p>';
  return celdas.map((c) => window.srow(ROL[c.role]?.[0] ?? c.role, c.source === 'manifiesto' ? 'Por defecto de la extensión' : c.source === 'proyecto' ? 'Fijada en este proyecto' : c.source === 'global' ? 'Fijada para todos los proyectos' : `Origen: ${esc(c.source)}`,
    `<button class="btn sm" data-act="extpol" data-id="${esc(e.id)}" data-r="${c.role}">${esc(POLITICA[c.policy] ?? c.policy)} ${icon('chevd')}</button>`)).join('');
}

async function operarExt(op: string, id: string) {
  const e = D.ext?.find((x) => x.id === id); if (!e) return;
  const hecho = (txt: string) => { toast(txt); D.ext = null; cargarExt(); };
  try {
    if (op === 'install') { await extApi.install(id); hecho(`${e.name} instalada`); }
    else if (op === 'enable' || op === 'disable') { await extApi.enable(id, op === 'enable'); hecho(`${e.name} ${op === 'enable' ? 'activada' : 'desactivada'}`); }
    else if (op === 'update') { await extApi.update(id); hecho(`${e.name} actualizada`); }
    else if (op === 'rollback') { await extApi.rollback(id); hecho(`${e.name} vuelve a la versión anterior`); }
    else if (op === 'approve') {
      window.openSheet(`Autorizar ${e.name}`, `<p>Concede a ${esc(e.name)}: <b>${esc(e.pendingApproval.join(', '))}</b>. La autorización queda ligada a esta versión exacta.</p>`,
        [{ l: 'Cancelar', fn: window.closeSheet }, { l: 'Autorizar', primary: true, fn: () => { window.closeSheet(); extApi.approve(id, e.pendingApproval, e.digest).then(() => hecho(`${e.name} autorizada`), (err) => toast(`No se pudo autorizar: ${err}`)); } }]);
    } else if (op === 'uninstall') {
      window.openSheet(`Desinstalar ${e.name}`, '<p>Se borran sus archivos de este equipo. Las ejecuciones anteriores conservan su registro.</p>',
        [{ l: 'Cancelar', fn: window.closeSheet }, { l: 'Desinstalar', primary: true, fn: () => { window.closeSheet(); extApi.uninstall(id).then(() => { S.set.ext = null; hecho(`${e.name} desinstalada`); }, (err) => toast(`No se pudo desinstalar: ${err}`)); } }]);
    }
  } catch (err) { toast(`No se pudo completar: ${err}`); }
}

// ——— Datos y diagnóstico ———————————————————————————————————————————————————
function setData() {
  return `<h1>Datos y diagnóstico</h1><div class="scope">Local · nada sale de este equipo</div>
  <div class="set-group"><h3>Diagnóstico</h3>${window.srow('Copiar diagnóstico local', 'Versiones, estado de proveedores y de Jev, y recuento del espacio de trabajo. Sin secretos ni contenido de conversaciones.', '<button class="btn sm" data-act="diagcopy">Copiar…</button>')}
    ${window.srow('Datos de la app', 'Base de datos, Brain y registros viven en la carpeta de datos de Filigranas de este equipo.', `<span class="badge">${M.catalogo.length} sesiones · ${PROJECTS.length} proyectos</span>`)}</div>`;
}

async function diagnostico() {
  const [salud, jev, act] = await Promise.allSettled([provApi.health(), jevApi.status(), invoke<Actualizacion>('update_status')]);
  const v = <T>(r: PromiseSettledResult<T>) => (r.status === 'fulfilled' ? r.value : { error: String((r as PromiseRejectedResult).reason) });
  const j: any = v(jev);
  const texto = JSON.stringify({
    generado: new Date().toISOString(), plataforma: navigator.userAgent, version: v(act),
    proveedores: v(salud), jev: j?.settings ? { modo: j.settings.mode, criterio: j.settings.policy, credencial: j.credential, soportado: j.supported } : j,
    espacio: { proyectos: PROJECTS.length, sesiones: M.catalogo.length },
  }, null, 2);
  await window.copyText(texto);
}

// ——— Acerca de —————————————————————————————————————————————————————————————
function setAbout() {
  if (!D.act && !D.actError) cargarAct();
  const a = D.act;
  const ver = a ? `Filigranas ${a.current}` : 'Filigranas';
  const canal = a?.channel === 'development' ? 'Desarrollo' : 'Estable';
  const estado = D.actError ? `No se pudo consultar: ${D.actError}` : !a ? 'Consultando…' : a.version ? `Versión ${a.version} disponible${a.downloaded ? ' · descargada' : ''}` : 'Al día';
  const accion = !a ? '' : a.version ? (a.downloaded ? '<button class="btn sm primary" data-act="updinstall">Instalar y reiniciar…</button>' : '<button class="btn sm" data-act="upddownload">Descargar</button>') : '<button class="btn sm" data-act="updcheck">Buscar actualizaciones</button>';
  return `<h1>Acerca de Filigranas</h1><div class="scope">${esc(ver)} · Contraluz IV.2</div>
   <div class="about">
     ${S.set.tramas ? `<canvas id="trama" width="400" height="400" aria-label="Trama ${S.set.tramas} de 3"></canvas><div style="display:flex;gap:6px"><button class="btn sm" data-act="trama">Otra trama</button><button class="btn sm ghost" data-act="tramaoff">Volver al logo</button></div>`
       : `<button class="iso-btn" data-act="trama" aria-label="Isotipo de Filigranas"><span style="width:52px;height:52px;display:block">${ISO}</span></button>`}
     <div style="font-family:var(--serif);font-size:18px;margin-top:6px">Las filigranas solo se ven a contraluz.</div>
     <div style="font-size:12px;color:var(--t2);max-width:44ch">Tramas deterministas generadas en este equipo. No usan red, no se guardan como actividad.</div>
     ${S.set.moth ? `<canvas class="moth" width="16" height="16" data-moth data-act="moth" title="Polilla de papel" style="cursor:pointer"></canvas>` : ''}
   </div>
   <div class="set-group"><h3>Actualizaciones</h3>
     ${window.srow('Canal', 'Desarrollo recibe versiones antes de que pasen a estable.', window.seg('updchannel', [['stable', 'Estable'], ['development', 'Desarrollo']], a?.channel ?? 'stable'))}
     ${window.srow(esc(estado), a?.notes ? esc(a.notes.slice(0, 220)) : `Canal ${canal.toLowerCase()}.`, accion)}</div>
   <div class="set-group"><h3>Laboratorio</h3>${window.srow('Polilla de papel', 'Una criatura de píxeles. Solo aparece aquí y en búsquedas vacías de Brain. Apagada por defecto.', window.sw('moth', S.set.moth, 'Polilla de papel'))}</div>`;
}

function actualizar(op: 'check' | 'download', canal?: string) {
  D.actError = null;
  const p = op === 'check' ? invoke<Actualizacion>('update_check', { selected: canal ?? D.act?.channel ?? null }) : invoke<Actualizacion>('update_download');
  toast(op === 'check' ? 'Buscando actualizaciones…' : 'Descargando…');
  p.then((v) => { D.act = v; toast(v.version ? (v.downloaded ? `Versión ${v.version} lista para instalar` : `Versión ${v.version} disponible`) : 'Filigranas está al día'); }, (e) => { D.actError = String(e); }).finally(pintarPronto);
}

/** Comprobación en segundo plano: a los 15 s de abrir y cada 6 horas, como el
 *  front anterior. Solo avisa cuando hay una versión nueva; nunca instala sola. */
let avisada = '';
function comprobarEnSegundoPlano() {
  invoke<Actualizacion>('update_check', { selected: null }).then((v) => {
    D.act = v; D.actError = null;
    if (v.version && v.version !== avisada) {
      avisada = v.version;
      toast(`Filigranas ${v.version} disponible · instálala en Ajustes › Acerca de`);
    }
  }, () => {}).finally(pintarPronto);
}

// ——— Preferencias de interfaz en este equipo ———————————————————————————————
const CLAVE = 'filigranas.contraluz.prefs';
const PREFS = ['density', 'ts', 'transp', 'grain', 'semantic', 'atmos'] as const;
function leerPrefs() {
  try { const v = JSON.parse(localStorage.getItem(CLAVE) ?? '{}') ?? {}; for (const k of PREFS) if (k in v) S[k] = v[k]; } catch { /* sin preferencias guardadas */ }
}
let ultimas = '';
function guardarPrefs() {
  const v = JSON.stringify(Object.fromEntries(PREFS.map((k) => [k, S[k]])));
  if (v === ultimas) return; ultimas = v;
  try { localStorage.setItem(CLAVE, v); } catch { /* solo esta ventana */ }
}

export function montarAjustes() {
  setTimeout(comprobarEnSegundoPlano, 15_000);
  setInterval(comprobarEnSegundoPlano, 6 * 60 * 60 * 1000);
  leerPrefs(); if (S.themePref) window.applyTheme?.();
  alPintar(guardarPrefs);
  // Sin simulación del espécimen en el índice de búsqueda.
  for (let i = SET_INDEX.length - 1; i >= 0; i--) if (/Simulación|Sin conexión|Exportar diagnóstico/.test(SET_INDEX[i][1]) || SET_INDEX[i][0] === 'extensiones') SET_INDEX.splice(i, 1);
  SET_INDEX.push(['acerca', 'Actualizaciones'], ['datos', 'Copiar diagnóstico'], ['proveedores', 'Criterio de Jev']);
  cargarExt();
  const copyText = (t: string) => { navigator.clipboard.writeText(t).then(() => toast('Copiado'), () => toast('No se pudo copiar')); };
  Object.assign(window, { setProviders, setRoles, setExtensions, setData, setAbout, copyText });

  const setval = ACT.setval;
  ACT.setval = (el, e) => {
    const k = el.dataset.k!, v = el.dataset.v!;
    if (k === 'jev') return configurarJev({ mode: v === 'API de Jev' ? 'active' : v === 'En sombra' ? 'shadow' : 'local' });
    if (k === 'jevpolicy') return configurarJev({ policy: v as any });
    if (k === 'updchannel') return actualizar('check', v);
    setval(el, e);
  };
  ACT.ptest = (el) => {
    const k = el.dataset.p!; D.prueba[k] = 'run'; render();
    const t0 = performance.now();
    provApi.probe(k === 'antigravity' ? 'agy' : k).then((h) => {
      D.salud = [...(D.salud ?? []).filter((x) => x.id !== h.id), h];
      D.prueba[k] = h.connected === false ? `Sin conexión · ${h.message}` : `${h.message} · ${Math.round(performance.now() - t0)} ms`;
    }, (e) => { D.prueba[k] = `No se pudo comprobar: ${e}`; }).finally(pintarPronto);
  };
  ACT.pusage = (el) => { const k = el.dataset.p!; provApi.openUsage((k === 'antigravity' ? 'agy' : k) as any).catch((e) => toast(`No se pudo abrir: ${e}`)); };
  ACT.jevrevoke = () => window.openSheet('Revocar Jev', '<p>Se borra la credencial del almacén del sistema. Las consultas nuevas usan reglas locales. Las decisiones anteriores conservan su origen en Actividad.</p>',
    [{ l: 'Cancelar', fn: window.closeSheet }, { l: 'Revocar acceso', primary: true, fn: () => { window.closeSheet(); jevApi.deleteCredential().then(() => { toast('Jev revocado · reglas locales'); D.jev = null; cargarJev(); }, (e) => toast(`No se pudo revocar: ${e}`)); } }]);
  ACT.jevkey = () => window.openSheet('Credencial de Jev', '<div class="field" style="display:grid;gap:4px"><label for="jevkey">Clave de la API</label><input id="jevkey" type="password" autocomplete="off" spellcheck="false"></div><p style="font-size:12px;color:var(--t2);margin:8px 0 0">Se guarda en el almacén del sistema. Nunca aparece en prompts, logs ni Brain.</p>',
    [{ l: 'Cancelar', fn: window.closeSheet }, { l: 'Guardar', primary: true, fn: () => {
      const k = (document.getElementById('jevkey') as HTMLInputElement | null)?.value.trim(); if (!k) return;
      window.closeSheet(); jevApi.setCredential(k).then(() => jevApi.testConnection()).then((r) => { toast(r.authenticated ? `Jev conectado · ${r.durationMs} ms` : `Jev no aceptó la credencial: ${r.error ?? ''}`); D.jev = null; cargarJev(); }, (e) => toast(`No se pudo guardar: ${e}`));
    } }]);
  ACT.jevrestore = ACT.jevkey;
  ACT.rolemode = (el) => {
    const ruta = rutaDe(S.project); if (!ruta) return; const cur = D.pmModo.get(ruta) ?? 'Control total';
    window.openMenu(el, ['Solo lectura', 'Con autorización', 'Editar automáticamente', 'Control total'].map((m) => ({ l: m, check: cur === m, fn: () => {
      const apply = () => sesionesApi.permissionMode(null, MODO_ID[m], ruta).then(() => { D.pmModo.set(ruta, m); toast(`Project Manager: ${m}`); }, (e) => toast(`No se pudo cambiar: ${e}`)).finally(pintarPronto);
      if (MODE_RANK[m] > MODE_RANK[cur]) window.openSheet(`Ampliar permiso del Project Manager a ${m}`, `<p>Afecta a ${esc(proyecto()?.name ?? '')} y a las sesiones que cree a partir de ahora. Las hijas nunca superan el permiso efectivo de su padre.</p>`, [{ l: 'Cancelar', fn: window.closeSheet }, { l: 'Ampliar permiso', primary: true, fn: () => { window.closeSheet(); void apply(); } }]);
      else void apply();
    } })), { label: 'Permiso del rol' });
  };
  ACT.instropen = (el) => {
    const ruta = rutaDe(S.project); const x = D.instr.get(ruta ?? '')?.find((i) => i.id === el.dataset.id); if (!x) return;
    instrApi.read(ruta, x.id).then((t) => window.openSheet(esc(x.title), `<p class="mono" style="font-size:12px;color:var(--t2);margin:0 0 8px">${esc(x.source)}${x.detail ? ' · ' + esc(x.detail) : ''}</p><div class="prompt-box" style="max-height:52vh;overflow:auto;white-space:pre-wrap">${esc(t)}</div>`, [{ l: 'Cerrar', primary: true, fn: window.closeSheet }]), (e) => toast(`No se pudo leer: ${e}`));
  };
  ACT.extpol = (el) => {
    const id = el.dataset.id!, role = el.dataset.r as SkillRole; const ruta = rutaDe(S.project);
    const cur = D.politicas?.celdas.find((c) => c.ext === id && c.role === role);
    const fijar = (p: CapabilityPolicy | null) => extApi.setPolicy(ruta, role, id, p).then(() => { D.politicas = null; toast('Política actualizada'); }, (e) => toast(`No se pudo cambiar: ${e}`)).finally(pintarPronto);
    window.openMenu(el, [...(Object.keys(POLITICA) as CapabilityPolicy[]).map((p) => ({ l: POLITICA[p], check: cur?.policy === p, fn: () => { void fijar(p); } })), { sep: true }, { l: 'Volver a la de por defecto', fn: () => { void fijar(null); } }], { label: 'Política' });
  };
  ACT.extop = (el) => { void operarExt(el.dataset.op!, el.dataset.id!); };
  ACT.diagcopy = () => { void diagnostico(); };
  ACT.updcheck = () => actualizar('check');
  ACT.upddownload = () => actualizar('download');
  ACT.updinstall = () => window.openSheet('Instalar la actualización', '<p>Filigranas se cierra y vuelve a abrirse con la versión nueva. Las sesiones en marcha se detienen; los borradores se conservan.</p>',
    [{ l: 'Cancelar', fn: window.closeSheet }, { l: 'Instalar y reiniciar', primary: true, fn: () => { window.closeSheet(); invoke('update_install', { confirmed: true }).catch((e) => toast(`No se pudo instalar: ${e}`)); } }]);
  window.addEventListener('filigranas:catalogo', () => { D.asignaciones.clear(); D.pmModo.clear(); D.instr.clear(); });
}

function filaGithub() {
  const c = cuentaGithub();
  const base = 'PR, comprobaciones e integración. La sesión la guarda GitHub CLI en el almacén del sistema.';
  if (!c) return window.srow('Cuenta de GitHub', c === null ? `Sin conectar. ${base}` : base, '<button class="btn sm" data-act="ghconnect">Conectar…</button>');
  return window.srow('Cuenta de GitHub', `Conectada como @${esc(c.login)}${c.name ? ` · ${esc(c.name)}` : ''}. ${base}`, '<button class="btn sm" data-act="ghlogout">Cerrar sesión…</button>');
}
