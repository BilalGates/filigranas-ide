// Menú de proyecto y acciones de carpeta con el núcleo. Las entradas y su
// orden son las del Artifact; cambian los efectos.
import { api } from '../ipc';
import { M, base, recargarEspacio, rutaCorta, rutaDe } from './modelo';

const plataforma = document.documentElement.dataset.platform;
const EXPLORADOR = plataforma === 'mac' ? 'Mostrar en Finder' : plataforma === 'win' ? 'Mostrar en el Explorador' : 'Mostrar en la carpeta';

async function archivar(id: string, archivado: boolean) {
  const ruta = rutaDe(id); if (!ruta) return;
  const p = PROJECTS.find((x) => x.id === id);
  try {
    await api.setArchived(ruta, archivado);
    await recargarEspacio();
    if (archivado && S.project === id) { S.project = PROJECTS[0]?.id ?? null; S.session = S.project ? `pm-${S.project}` : null; }
    toast(archivado ? `${p?.name ?? 'Proyecto'} archivado · no se borra ningún archivo` : `${p?.name ?? 'Proyecto'} vuelve a Inicio`, (archivado ? () => { void archivar(id, false); } : undefined) as any);
  } catch (err) { toast(`No se pudo archivar: ${err}`); }
  render();
}

export function montarProyectos() {
  window.projectMenu = function projectMenu(id: string, el: HTMLElement | null, at?: { x: number; y: number }) {
    const p = PROJECTS.find((x) => x.id === id); if (!p) return;
    const ruta = rutaDe(id) ?? p.path;
    const items = [
      { l: 'Abrir en Workbench', i: 'bench', fn: () => window.openProject(id) },
      { l: 'Ver actividad', i: 'activity', fn: () => { S.project = id; go('actividad'); } },
      { l: 'Copiar ruta', i: 'copy', fn: () => window.copyText(ruta) },
      { l: EXPLORADOR, i: 'folder', fn: () => { api.revealProject(ruta).catch((err) => toast(`No se pudo abrir la carpeta: ${err}`)); } },
      { sep: true },
      { l: 'Archivar proyecto', i: 'archive', d: 'Lo oculta de Inicio. No borra archivos.', fn: () => { void archivar(id, true); } },
    ];
    if (at) window.openMenu(null, items, { x: at.x, y: at.y }); else window.openMenu(el, items);
  };

  window.copyText = function copyText(t: string) {
    navigator.clipboard.writeText(t).then(() => toast('Copiado'), () => toast('No se pudo copiar al portapapeles'));
  };

  // Abrir carpeta: añade al espacio de trabajo una carpeta elegida en el sistema.
  ACT.openfolder = () => { void abrirCarpeta(); };
  ACT.clone = () => toast('Clonar desde GitHub llega con la conexión de GitHub');
}

async function abrirCarpeta() {
  let elegida: string | null = null;
  try {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const r = await open({ directory: true, multiple: false, title: 'Abrir carpeta' });
    elegida = typeof r === 'string' ? r : null;
  } catch (err) { toast(`No se pudo abrir el selector: ${err}`); return; }
  if (!elegida) return;
  const ya = M.ws?.projects.find((x) => x.path === elegida);
  if (ya) {
    if (ya.archived) { await api.setArchived(ya.path, false).catch(() => {}); await recargarEspacio(); }
    const p = PROJECTS.find((x) => x.ruta === elegida); if (p) window.openProject(p.id);
    return;
  }
  // Los proyectos son las carpetas de la carpeta raíz: otra carpeta pasa a ser la raíz.
  const ruta = elegida;
  window.openSheet(`Usar «${base(ruta)}» como carpeta de proyectos`, `<p>Filigranas mostrará como proyectos las carpetas que hay dentro de <span class="mono">${esc(rutaCorta(ruta))}</span>. Los proyectos actuales no se borran; vuelven si eliges de nuevo su carpeta.</p>`,
    [{ l: 'Cancelar', fn: window.closeSheet }, { l: 'Usar esta carpeta', primary: true, fn: () => { window.closeSheet(); void cambiarRaiz(ruta); } }]);
}

async function cambiarRaiz(ruta: string) {
  try {
    await api.setRoot(ruta);
    await recargarEspacio();
    S.project = PROJECTS[0]?.id ?? null; S.session = S.project ? `pm-${S.project}` : null; S.lastSession = {};
    toast(`Carpeta de proyectos: ${rutaCorta(ruta)}`);
  } catch (err) { toast(`No se pudo usar la carpeta: ${err}`); }
  render();
}
