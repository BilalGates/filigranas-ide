// Fase 7: lo que el Artifact no dibuja, con su marcado y sus clases.
// - Publicar una PR desde la línea de entrega (borrador, revisión con código y publicación).
// - Conectar GitHub con el flujo de dispositivo.
// - Clonar un repositorio como proyecto.
// - Guarda de cierre: archivos sin guardar al cerrar la ventana o salir.
// - Controles de ventana en Windows y atajos con Ctrl fuera de macOS.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { cancelReview, capabilities as capApi, extensions as extApi, githubLogin, pr as prApi, sessions as sesionesApi, TASK_KINDS, type PrDraft } from '../ipc';
import { alPintar, trasPintar } from './ciclo';
import { montarCuentaGithub, recargarCuenta } from './github';
import { ambitoActual, olvidarRepo } from './cambios';
import { M, numSesion, recargarEspacio, rutaDe } from './modelo';

const campo = (id: string) => (document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement | null)?.value ?? '';

// ——— Publicar PR —————————————————————————————————————————————————————————————
async function prepararPr() {
  const ruta = rutaDe(S.project); if (!ruta) return;
  const sesion = ambitoActual()?.sesion ?? null;
  let d: PrDraft;
  try { d = await prApi.draft(ruta, sesion, null); } catch (err) { toast(`No se puede preparar la PR: ${err}`); return; }
  if (d.existing) { toast(`La rama ya tiene la PR #${d.existing.number}`); olvidarRepo(); return; }
  if (d.blocked) { toast(d.blocked); return; }
  const aviso = d.remoteError ? `<div class="notice">${icon('warn')}<div class="grow">No se pudo consultar el remoto.<small>${esc(d.remoteError)}</small></div></div>`
    : d.dirty ? `<div class="notice">${icon('info')}<div class="grow">Hay cambios sin confirmar.<small>La PR solo lleva lo confirmado en ${esc(d.branch)}.</small></div></div>` : '';
  window.openSheet(`Preparar PR · ${esc(d.branch)}`, `${aviso}
    <div class="field" style="display:grid;gap:4px;margin-top:6px"><label for="prtitle">Título</label><input id="prtitle" value="${esc(d.title)}" spellcheck="true"></div>
    <div class="field" style="display:grid;gap:4px;margin-top:8px"><label for="prbody">Descripción</label><textarea id="prbody" rows="8" style="resize:vertical">${esc(d.body)}</textarea></div>
    <div class="field" style="display:grid;gap:4px;margin-top:8px"><label for="prbase">Base</label><select id="prbase">${d.bases.map((b) => `<option ${b === d.base ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select></div>
    <label style="display:flex;gap:8px;align-items:center;margin-top:10px;font-size:13px"><input id="prdraftbox" type="checkbox" checked> Abrir como borrador</label>
    <p style="font-size:12px;color:var(--t2);margin:8px 0 0">${d.commits.length} ${d.commits.length === 1 ? 'commit' : 'commits'} · ${esc(d.repository ?? 'repositorio sin identificar')} · head <span class="mono">${esc(d.head.slice(0, 7))}</span></p>`,
  [{ l: 'Cancelar', fn: window.closeSheet }, { l: 'Revisar y publicar…', primary: true, fn: () => {
    const titulo = campo('prtitle').trim(); if (!titulo) { toast('La PR necesita un título'); return; }
    const borrador = (document.getElementById('prdraftbox') as HTMLInputElement | null)?.checked ?? true;
    void revisarPr(ruta, sesion, { ...d, base: campo('prbase') || d.base }, titulo, campo('prbody'), borrador);
  } }]);
}

async function revisarPr(ruta: string, sesion: number | null, d: PrDraft, titulo: string, cuerpo: string, borrador: boolean) {
  let rev;
  try { rev = await prApi.reviewPublish(ruta, sesion, d, titulo, cuerpo, borrador); } catch (err) { toast(`No se puede publicar: ${err}`); return; }
  window.openSheet(`Publicar PR en ${esc(d.repository ?? 'GitHub')}`, `<p style="margin:0 0 10px;font-size:13px;white-space:pre-wrap">${esc(rev.message)}</p>
    <div class="field" style="display:grid;gap:4px"><label for="prcode">Escribe <b class="mono">${esc(rev.code)}</b> para confirmar</label><input id="prcode" autocomplete="off" spellcheck="false"></div>`,
  [{ l: 'Cancelar', fn: () => { void cancelReview(rev.id); window.closeSheet(); } }, { l: borrador ? 'Publicar borrador' : 'Publicar PR', primary: true, fn: () => {
    const typed = campo('prcode').trim(); if (typed !== rev.code) { toast('El código no coincide'); return; }
    window.closeSheet(); toast('Publicando…');
    prApi.publish(ruta, sesion, d, titulo, cuerpo, borrador, { id: rev.id, typed })
      .then((p) => { toast(`PR #${p.number} publicada`); olvidarRepo(); }, (err) => toast(`No se pudo publicar: ${err}`));
  } }]);
}

// ——— Conectar GitHub ——————————————————————————————————————————————————————————
let sondeo: ReturnType<typeof setInterval> | null = null;
function pararSondeo() { if (sondeo) clearInterval(sondeo); sondeo = null; }
async function conectarGithub() {
  let st;
  try { st = await githubLogin.start(); } catch (err) { toast(`No se pudo iniciar la conexión: ${err}`); return; }
  if (st.state === 'complete') { toast('GitHub ya está conectado'); olvidarRepo(); void recargarCuenta(); return; }
  if (st.state !== 'waiting') { toast(st.state === 'error' ? st.message : 'Conexión cancelada'); return; }
  const cancelar = () => { pararSondeo(); void githubLogin.cancel().catch(() => {}); window.closeSheet(); };
  const cuerpo = (code: string | null) => `<p>Abre GitHub en el navegador y escribe este código para autorizar a Filigranas mediante GitHub CLI.</p>
    <div class="prompt-box mono" style="font-size:20px;letter-spacing:.12em;text-align:center">${code ? esc(code) : 'Generando código…'}</div>
    <p style="font-size:12px;color:var(--t2);margin:8px 0 0">La credencial la guarda GitHub CLI en el almacén del sistema. Filigranas no la lee.</p>`;
  let mostrado = st.code ?? null;
  window.openSheet('Conectar GitHub', cuerpo(mostrado),
  [{ l: 'Cancelar', fn: cancelar }, { l: 'Abrir GitHub', primary: true, fn: () => { void githubLogin.open().catch((e) => toast(`No se pudo abrir: ${e}`)); } }]);
  pararSondeo();
  sondeo = setInterval(() => {
    githubLogin.status().then((s) => {
      if (!s) return;
      if (s.state === 'waiting') {
        // El código llega un poco después de arrancar GitHub CLI.
        if (s.code && s.code !== mostrado && S.sheet?.title === 'Conectar GitHub') { mostrado = s.code; S.sheet.body = cuerpo(mostrado); render(); }
        return;
      }
      pararSondeo(); window.closeSheet();
      if (s.state === 'complete') { toast('GitHub conectado'); olvidarRepo(); void recargarCuenta(); }
      else if (s.state === 'error') toast(`GitHub no se conectó: ${s.message}`);
    }, () => {});
  }, 1000);
}

// ——— Clonar ————————————————————————————————————————————————————————————————
function clonar() {
  if (!M.ws?.root) { toast('Elige antes una carpeta de proyectos con «Abrir carpeta…»'); return; }
  window.openSheet('Clonar repositorio', `<div class="field" style="display:grid;gap:4px"><label for="cloneurl">Repositorio</label><input id="cloneurl" placeholder="dueño/repositorio o https://…" autocomplete="off" spellcheck="false"></div>
    <p style="font-size:12px;color:var(--t2);margin:8px 0 0">Se clona en la carpeta de proyectos con las credenciales que git ya tenga en este equipo.</p>`,
  [{ l: 'Cancelar', fn: window.closeSheet }, { l: 'Clonar', primary: true, fn: () => {
    const url = campo('cloneurl').trim(); if (!url) return;
    window.closeSheet(); toast('Clonando…');
    invoke('project_clone', { address: url }).then(async () => {
      await recargarEspacio();
      const nombre = url.replace(/\/+$/, '').split(/[/:]/).pop()!.replace(/\.git$/, '');
      const p = PROJECTS.find((x: any) => x.name === nombre);
      toast(`${nombre} clonado`); if (p) window.openProject(p.id); else render();
    }, (err) => toast(`No se pudo clonar: ${err}`));
  } }]);
  setTimeout(() => document.getElementById('cloneurl')?.focus(), 0);
}

// ——— Guarda de cierre ——————————————————————————————————————————————————————
const BORRADORES = 'filigranas.borradores';
const leerBorradores = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(BORRADORES) ?? '{}') ?? {}; } catch { return {}; } };
const escribirBorradores = (b: Record<string, string>) => { try { localStorage.setItem(BORRADORES, JSON.stringify(b)); } catch { /* sin almacenamiento */ } };
const sucios = () => ((S.lens.tabs.archivos ?? []) as any[]).filter((t) => t.dirty);

function montarCierre(nativo: boolean) {
  const cerrar = () => { if (nativo) void invoke('close_confirmed'); else { S.closed = true; render(); } };
  ACT.wclose = () => {
    const d = sucios();
    if (!d.length) return cerrar();
    const nombre = d.length === 1 ? d[0].label : `${d.length} archivos`;
    window.openSheet(`${esc(nombre)} ${d.length === 1 ? 'tiene' : 'tienen'} cambios sin guardar`, '<p>Cerrar la ventana no detiene a los agentes. Elige qué hacer con tus cambios antes de cerrar.</p>', [
      { l: 'Descartar', ghost: true, fn: () => { d.forEach((t) => { t.dirty = false; delete t.text; }); window.closeSheet(); cerrar(); } },
      { l: 'Conservar borrador', fn: () => { const b = leerBorradores(); d.forEach((t) => { const f = FILES[t.id]; if (f?.abs) b[f.abs] = t.text; }); escribirBorradores(b); window.closeSheet(); cerrar(); } },
      { l: 'Guardar y cerrar', primary: true, fn: async () => {
        window.closeSheet();
        for (const t of d) await window.saveFile(t.id);
        if (sucios().length) { toast('No se pudo guardar todo; la ventana sigue abierta'); return; }
        cerrar();
      } },
    ]);
  };
  // El núcleo solo detiene el cierre si sabe que hay archivos sin guardar.
  let contados = -1;
  alPintar(() => {
    const n = sucios().length;
    if (nativo && n !== contados) { contados = n; void invoke('editor_unsaved', { count: n }).catch(() => {}); }
    // Un borrador conservado vuelve al abrir su archivo.
    const b = leerBorradores(); let cambio = false;
    for (const t of (S.lens.tabs.archivos ?? []) as any[]) {
      const f = FILES[t.id]; if (!f?.abs || !(f.abs in b) || t.dirty) continue;
      t.text = b[f.abs]; t.dirty = true; delete b[f.abs]; cambio = true; toast(`Borrador recuperado · ${t.label}`);
    }
    if (cambio) escribirBorradores(b);
  });
  if (nativo) void listen('close-guard', () => { ACT.wclose({} as any, {} as any); render(); }).catch(() => {});
}

// ——— Ventana en Windows y atajos ————————————————————————————————————————————
const WIN_ICON = {
  min: '<svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><path d="M0 5h10" stroke="currentColor" stroke-width="1"/></svg>',
  max: '<svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><rect x=".5" y=".5" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1"/></svg>',
  rest: '<svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><path d="M2.5 2.5V.5h7v7h-2M.5 2.5h7v7h-7z" fill="none" stroke="currentColor" stroke-width="1"/></svg>',
  close: '<svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><path d="m0 0 10 10M10 0 0 10" stroke="currentColor" stroke-width="1"/></svg>',
};
function montarVentana(plataforma: string) {
  if (plataforma === 'mac') return;
  let max = false;
  if (plataforma === 'win') {
    const win = getCurrentWindow();
    const leer = () => win.isMaximized().then((m) => { if (m !== max) { max = m; render(); } }, () => {});
    void win.onResized(() => { void leer(); }); void leer();
  }
  const txt = (s: string) => s.replace(/⌘⇧/g, 'Ctrl+Mayús+').replace(/⌘⌥/g, 'Ctrl+Alt+').replace(/⌘/g, 'Ctrl+').replace(/⇧/g, 'Mayús+').replace(/⌥/g, 'Alt+');
  trasPintar(() => {
    // Los atajos se escriben con Ctrl fuera de macOS (el guion ya acepta Ctrl).
    document.querySelectorAll<HTMLElement>('.kbd, kbd, .k').forEach((el) => { if (el.textContent?.includes('⌘')) el.textContent = txt(el.textContent); });
    document.querySelectorAll<HTMLElement>('[title*="⌘"],[aria-label*="⌘"]').forEach((el) => {
      if (el.title) el.title = txt(el.title); const a = el.getAttribute('aria-label'); if (a) el.setAttribute('aria-label', txt(a));
    });
    if (plataforma !== 'win') return;
    const right = document.querySelector('.titlebar .tb-right'); if (!right || right.querySelector('.wctl')) return;
    right.insertAdjacentHTML('beforeend', `<div class="wctl" role="group" aria-label="Ventana"><button class="ib" data-act="wmin" aria-label="Minimizar">${WIN_ICON.min}</button><button class="ib" data-act="wzoom" aria-label="${max ? 'Restaurar' : 'Maximizar'}">${max ? WIN_ICON.rest : WIN_ICON.max}</button><button class="ib wc-close" data-act="wclose" aria-label="Cerrar">${WIN_ICON.close}</button></div>`);
  });
}

// ——— Inicio con el espacio de trabajo vacío ———————————————————————————————————
function bienvenida() {
  const raiz = M.ws?.root;
  return `<div class="empty center" style="max-width:560px;padding-top:12vh">
    <span style="width:56px;height:56px;display:block;color:var(--t1)">${ISO}</span>
    <div style="font-family:var(--serif);font-size:28px;margin-top:6px">Las filigranas solo se ven a contraluz.</div>
    <p style="color:var(--t2);font-size:13.5px;max-width:46ch;margin:0">${raiz
      ? `La carpeta de proyectos <span class="mono">${esc(raiz)}</span> está vacía. Clona un repositorio o elige otra carpeta.`
      : 'Elige la carpeta donde guardas tus repositorios. Cada carpeta que haya dentro será un proyecto, con su Project Manager, su Brain y su actividad.'}</p>
    <div class="home-actions" style="justify-content:center"><button class="key" data-act="openfolder">${icon('folder')} ${raiz ? 'Elegir otra carpeta…' : 'Elegir carpeta de proyectos…'}</button>${raiz ? `<button class="key" data-act="clone">${icon('branch')} Clonar…</button>` : ''}</div>
    <p style="color:var(--t2);font-size:12px;max-width:52ch;margin:14px 0 0">Los agentes usan las CLI de Claude Code, Codex o Antigravity que ya tengas con tu sesión iniciada. Compruébalas en <button class="btn sm ghost" data-act="irajustes" data-c="proveedores" style="display:inline-flex">Ajustes · Proveedores</button>.</p>
  </div>`;
}

// ——— Capacidades por sesión ——————————————————————————————————————————————————
const TIPO: Record<string, string> = { implementacion: 'Implementación', correccion: 'Corrección', refactorizacion: 'Refactorización', revision: 'Revisión', threat_model: 'Modelo de amenazas', arquitectura: 'Arquitectura', planificacion: 'Planificación', revision_independiente: 'Revisión independiente', diseno: 'Diseño', frontend: 'Frontend', auditoria_visual: 'Auditoría visual', logo: 'Logo', efectos: 'Efectos', investigacion: 'Investigación', config_repo: 'Configuración del repositorio', estadistica: 'Estadística', verificacion: 'Verificación' };
async function capacidades(id: string) {
  const n = numSesion(id); const s = S.sessions[id]; if (n == null || !s) return;
  let c, ext;
  try { [c, ext] = await Promise.all([capApi.session(n, null), extApi.list().catch(() => [])]); } catch (e) { toast(`No se pudieron leer las capacidades: ${e}`); return; }
  const kind = c.kind ?? c.preview.kind;
  const elegidas = new Set(c.preview.choices.map((x) => x.id));
  const disponibles = ext.filter((e) => e.installed && e.enabled && !elegidas.has(e.id));
  const reabrir = () => { void capacidades(id); };
  window.openSheet(`Capacidades de «${esc(s.title)}»`, `
    <div class="field" style="display:grid;gap:4px"><label for="capkind">Tipo de tarea</label><select id="capkind" data-act="capkind" data-n="${n}"><option value="">Automático${c.preview.kind ? ` · ${esc(TIPO[c.preview.kind] ?? c.preview.kind)}` : ''}</option>${TASK_KINDS.map((k) => `<option value="${k}" ${c.kind === k ? 'selected' : ''}>${esc(TIPO[k] ?? k)}</option>`).join('')}</select></div>
    <p style="font-size:12px;color:var(--t2);margin:6px 0 10px">Rol ${esc(ROLES_ES[c.preview.role] ?? c.preview.role)} · ${esc(kind ? TIPO[kind] ?? kind : 'sin tipo')} · ${esc(c.preview.kindOrigin)}</p>
    ${c.preview.warnings.map((w) => `<div class="notice">${icon('warn')}<div class="grow">${esc(w)}</div></div>`).join('')}
    <div class="rel-list">${c.preview.choices.map((x) => `<div class="row">${window.stateShape(x.state === 'selected' ? 'ok' : 'wait')}<span class="lbl">${esc(x.name)} <span class="mono" style="color:var(--t2)">${esc(x.version)}</span></span><span class="meta">${esc(x.reason)} · ${x.tokens.toLocaleString('es-ES')} tokens</span>${x.policy === 'mandatory' ? '<span class="badge">Obligatoria</span>' : `<button class="btn sm ghost" data-act="capreq" data-n="${n}" data-ext="${esc(x.id)}" data-on="0">Quitar</button>`}</div>`).join('') || '<p style="font-size:13px;color:var(--t2)">Ninguna capacidad para esta sesión.</p>'}</div>
    ${disponibles.length ? `<div class="field" style="display:grid;gap:4px;margin-top:10px"><label for="capadd">Añadir para esta sesión</label><select id="capadd" data-act="capadd" data-n="${n}"><option value="">Elige una extensión…</option>${disponibles.map((e) => `<option value="${esc(e.id)}">${esc(e.name)}</option>`).join('')}</select></div>` : ''}
    <p style="font-size:12px;color:var(--t2);margin:8px 0 0">Se aplican desde el próximo turno. Las obligatorias las fija la política del proyecto.</p>`,
  [{ l: 'Cerrar', primary: true, fn: window.closeSheet }]);
  capReabrir = reabrir;
}
let capReabrir: () => void = () => {};
const ROLES_ES: Record<string, string> = { pm: 'Project Manager', architect: 'Arquitecto', senior: 'Implementador', junior: 'Implementador júnior', verifier: 'Verificador', auditor: 'Auditor', auditor2: 'Segundo auditor', security: 'Seguridad', designer: 'Diseñador', graphic: 'Gráfico', researcher: 'Investigador', data: 'Datos' };

// ——— Eliminar historial ———————————————————————————————————————————————————
function borrarHistorial(id: string) {
  const s = S.sessions[id]; const n = numSesion(id); if (!s) return;
  if (s.kind === 'pm' || n == null) { toast('El historial del Project Manager no se borra; archiva sus conversaciones'); return; }
  const acp = s.engine && !['claude', 'codex'].includes(s.engine);
  window.openSheet(`Eliminar el historial de «${esc(s.title)}»`, `<p>Se borra la conversación de esta sesión de este equipo y la próxima vez empieza una nueva. Las tareas, las evidencias, la rama y la PR no cambian. No se puede deshacer.</p>${acp ? `<p style="font-size:12px;color:var(--t2)">${esc(PROVIDERS[s.provider]?.name ?? 'Su CLI')} puede conservar su propia copia; Filigranas ya no la reanuda.</p>` : ''}`,
    [{ l: 'Cancelar', fn: window.closeSheet }, { l: 'Eliminar historial', primary: true, fn: () => {
      window.closeSheet();
      sesionesApi.deleteHistory(n).then(() => { S.threads[id] = []; toast('Historial eliminado · la sesión sigue disponible'); render(); }, (e) => toast(`No se pudo eliminar: ${e}`));
    } }]);
}

export function montarExtras(plataforma: string, nativo: boolean) {
  window.askDeleteHistory = borrarHistorial;
  ACT.capreq = (el) => { capApi.request(Number(el.dataset.n), el.dataset.ext!, el.dataset.on === '1').then(() => capReabrir(), (e) => toast(`No se pudo cambiar: ${e}`)); };
  document.addEventListener('change', (e) => {
    const el = e.target as HTMLSelectElement | null; if (!el || !el.dataset.n) return;
    if (el.id === 'capkind') capApi.setKind(Number(el.dataset.n), el.value || null).then(() => capReabrir(), (err) => toast(`No se pudo cambiar: ${err}`));
    else if (el.id === 'capadd' && el.value) capApi.request(Number(el.dataset.n), el.value, true).then(() => capReabrir(), (err) => toast(`No se pudo añadir: ${err}`));
  });
  window.sessionMenu = function sessionMenu(id: string, el: HTMLElement | null, at?: { x: number; y: number }) {
    const s = S.sessions[id]; if (!s) return;
    const items: any[] = [
      { l: 'Abrir', i: 'bench', k: '↩', fn: () => window.selectSession(id) },
      { l: 'Renombrar', i: 'edit', fn: () => { S.renaming = id; S._focus = '#rename-in'; render(); (document.getElementById('rename-in') as HTMLInputElement | null)?.select(); } },
      { l: 'Tipo de sesión…', i: s.kind === 'pm' ? 'person' : 'bench', fn: () => window.sessionKindMenu(id, el) },
      { l: 'Abrir Observar', i: 'eye', fn: () => { window.selectSession(id); window.openTool('observar'); } },
      { l: 'Capacidades…', i: 'shield', disabled: numSesion(id) == null, why: numSesion(id) == null ? 'El Project Manager no carga extensiones' : '', fn: () => { void capacidades(id); } },
      { l: 'Copiar referencia', i: 'copy', fn: () => window.copyText(`session://${PROJECTS.find((p: any) => p.id === s.project)?.name ?? ''}/${id}`) },
      { sep: true },
      window.sessionArchived?.(id)
        ? { l: 'Devolver a la lista', i: 'archive', d: 'Se archivó al entregarse. Vuelve a la lista activa.', fn: () => window.restoreSession(id) }
        : { l: 'Archivar', i: 'archive', d: 'Oculta de la lista. El historial se conserva.', fn: () => window.archiveSession(id) },
      { l: 'Eliminar historial…', i: 'trash', danger: true, fn: () => borrarHistorial(id) },
    ];
    if (s.kind === 'pm') items.splice(1, 1);
    if (at) window.openMenu(null, items, { x: at.x, y: at.y, label: 'Acciones de sesión' }); else window.openMenu(el, items, { label: 'Acciones de sesión' });
  };
  const inicio = window.renderHome;
  window.renderHome = function renderHome() { return PROJECTS.length ? inicio() : bienvenida(); };
  alPintar(() => { if (!PROJECTS.length && S.dest !== 'inicio' && S.dest !== 'ajustes') S.dest = 'inicio'; });
  ACT.irajustes = (el) => { S.set.cat = el.dataset.c; S.set.ext = null; go("ajustes"); };
  ACT.prdraft = () => { void prepararPr(); };
  ACT.ghconnect = () => { void conectarGithub(); };
  montarCuentaGithub(() => { void conectarGithub(); });
  ACT.clone = () => clonar();
  montarCierre(nativo);
  montarVentana(plataforma);
}
