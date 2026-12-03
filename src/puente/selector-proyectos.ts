import './selector-proyectos.css';
import { proyectosDePaleta, type PickerProject } from '../projectPicker';
import { trasPintar } from './ciclo';

/** Capa propia: los repintados de conversaciones no sustituyen su campo ni su foco. */
export function montarSelectorProyectos() {
  const dialog = document.createElement('dialog');
  dialog.id = 'selector-proyectos';
  dialog.className = 'project-picker';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-labelledby', 'project-picker-title');
  dialog.innerHTML = `
    <span class="pp-notch" aria-hidden="true"></span>
    <header class="pp-head">
      <div class="pp-heading"><h2 id="project-picker-title">Proyectos</h2><span class="pp-count" role="status" aria-live="polite"></span><button class="ib pp-close" aria-label="Cerrar selector">${icon('x')}</button></div>
      <label class="pp-search">${icon('search')}<input id="project-picker-query" type="search" placeholder="Buscar proyecto, grupo o ruta…" aria-label="Buscar proyecto, grupo o ruta" aria-controls="project-picker-results" autocomplete="off" spellcheck="false" /></label>
      <div class="pp-guide">↑ ↓ recorrer · Intro abrir · Esc cerrar</div>
    </header>
    <div id="project-picker-results" class="pp-results" aria-label="Proyectos disponibles"></div>
    <div class="pp-path">${icon('folder')}<span></span></div>
    <footer class="pp-footer"><button class="btn ghost sm" data-pp-action="groups">${icon('folder')} Organizar grupos…</button><button class="btn ghost sm" data-pp-action="folder">${icon('plus')} Abrir carpeta…</button><button class="btn ghost sm pp-home" data-pp-action="home">${icon('home')} Inicio <span class="kbd">${document.documentElement.dataset.platform === 'mac' ? '⌘' : 'Ctrl+'}1</span></button></footer>`;
  document.body.append(dialog);
  const query = dialog.querySelector<HTMLInputElement>('input')!;
  const results = dialog.querySelector<HTMLElement>('.pp-results')!;
  const path = dialog.querySelector<HTMLElement>('.pp-path span')!;
  const count = dialog.querySelector<HTMLElement>('.pp-count')!;
  let matches: PickerProject[] = [];
  let candidate: string | null = null;
  let signature = '';
  let composing = false;
  let anchor = { left: 12, bottom: 48, center: 32 };

  const projects = (): PickerProject[] => PROJECTS.concat(S.extraProjects ?? []).map(p => ({
    id: p.id, name: p.name, path: p.path ?? p.ruta ?? '', group: p.group,
  }));
  const trigger = () => document.querySelector<HTMLElement>('[data-act="projmenu"]');
  function position() {
    const rect = trigger()?.getBoundingClientRect();
    if (rect?.width) anchor = { left: rect.left, bottom: rect.bottom, center: rect.left + rect.width / 2 };
    const width = Math.min(640, window.innerWidth - 24);
    const left = Math.max(12, Math.min(anchor.left, window.innerWidth - width - 12));
    const top = Math.max(8, Math.min(anchor.bottom + 8, window.innerHeight - 200));
    dialog.style.setProperty('--pp-left', `${left}px`);
    dialog.style.setProperty('--pp-top', `${top}px`);
    dialog.style.setProperty('--pp-anchor-x', `${Math.max(18, Math.min(anchor.center - left, width - 18))}px`);
    dialog.style.setProperty('--pp-height', `${Math.max(120, window.innerHeight - top - 12)}px`);
  }
  const syncTrigger = () => {
    const button = trigger();
    button?.setAttribute('aria-haspopup', 'dialog');
    button?.setAttribute('data-fid', 'project-picker-trigger');
    button?.setAttribute('aria-controls', dialog.id);
    button?.setAttribute('aria-expanded', String(dialog.open));
  };
  function close() {
    dialog.close();
    dialog.removeAttribute('aria-modal');
    syncTrigger();
    trigger()?.focus({ preventScroll: true });
  }
  function showPath(id: string | null) {
    candidate = id;
    const project = matches.find(p => p.id === id);
    path.textContent = project?.path || (matches.length ? 'Selecciona un proyecto para ver su ruta' : 'Sin proyectos que mostrar');
    path.title = project?.path ?? '';
    results.querySelectorAll<HTMLElement>('.pp-project').forEach(row => row.classList.toggle('candidate', row.dataset.ppId === id));
  }
  function paint() {
    const all = projects();
    signature = JSON.stringify([all, S.project]);
    const groups = proyectosDePaleta(all, query.value);
    matches = [...groups.values()].flat();
    let index = 0;
    results.innerHTML = [...groups].map(([group, list], g) => `<section class="pp-group" aria-labelledby="pp-group-${g}"><h3 id="pp-group-${g}">${esc(group)}</h3>${list.map(p => {
      const current = p.id === S.project;
      return `<div class="pp-project" data-pp-id="${esc(p.id)}"><button class="pp-pick" data-pp-index="${index++}" ${current ? 'aria-current="true"' : ''} title="${esc(p.path)}">${icon('folder')}<span class="pp-name">${esc(p.name)}</span><span class="pp-check">${current ? `<span class="pp-sr">Proyecto actual</span>${icon('check')}` : ''}</span></button><button class="ib pp-more" data-pp-more="${esc(p.id)}" aria-label="Acciones de ${esc(p.name)}">${icon('more')}</button></div>`;
    }).join('')}</section>`).join('') || `<div class="pp-empty">${all.length ? 'No hay coincidencias. Prueba otro nombre, grupo o ruta.' : 'No hay proyectos. Usa «Abrir carpeta…» para elegir tu carpeta de proyectos.'}</div>`;
    count.textContent = `${matches.length} de ${new Set(all.map(p => p.id)).size}`;
    const id = matches.some(p => p.id === candidate) ? candidate : matches.find(p => p.id === S.project)?.id ?? matches[0]?.id ?? null;
    showPath(id);
  }
  function choose(id: string) {
    // El catálogo puede haber cambiado mientras el selector estaba abierto.
    if (!projects().some(p => p.id === id)) { paint(); return; }
    const dest = S.dest === 'brain' ? 'brain' : 'workbench';
    close();
    window.openProject(id, dest);
  }
  function more(id: string) {
    close();
    const button = trigger();
    // Reutiliza el menú contextual real; sale de la capa modal para hacerlo accesible.
    window.projectMenu(id, button);
  }
  function action(name: string) {
    close();
    if (name === 'home') go('inicio');
    else if (name === 'groups') ACT.organizeprojects(trigger()!);
    else if (name === 'folder') ACT.openfolder(trigger()!);
  }

  query.addEventListener('input', () => { candidate = null; paint(); });
  query.addEventListener('compositionstart', () => { composing = true; });
  query.addEventListener('compositionend', () => { composing = false; });
  dialog.addEventListener('click', event => {
    event.stopPropagation();
    const target = event.target as Element;
    const pick = target.closest<HTMLElement>('[data-pp-index]');
    const menu = target.closest<HTMLElement>('[data-pp-more]');
    const footer = target.closest<HTMLElement>('[data-pp-action]');
    if (pick) choose(matches[Number(pick.dataset.ppIndex)].id);
    else if (menu) more(menu.dataset.ppMore!);
    else if (footer) action(footer.dataset.ppAction!);
    else if (target.closest('.pp-close')) close();
    else if (target === dialog) {
      const r = dialog.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) close();
    }
  });
  results.addEventListener('focusin', event => showPath((event.target as Element).closest<HTMLElement>('[data-pp-id]')?.dataset.ppId ?? null));
  results.addEventListener('pointerover', event => {
    const id = (event.target as Element).closest<HTMLElement>('[data-pp-id]')?.dataset.ppId;
    if (id) showPath(id);
  });
  results.addEventListener('contextmenu', event => {
    const id = (event.target as Element).closest<HTMLElement>('[data-pp-id]')?.dataset.ppId;
    if (id) { event.preventDefault(); event.stopPropagation(); more(id); }
  });
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  // Aísla los atajos globales de conversación y paleta mientras este diálogo está abierto.
  dialog.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.isComposing || composing) return;
    if (event.key === 'Tab') {
      const buttons = [...dialog.querySelectorAll<HTMLElement>('button:not([disabled]), input')];
      const first = buttons[0], last = buttons[buttons.length - 1];
      if ((!event.shiftKey && event.target === last) || (event.shiftKey && event.target === first)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
      return;
    }
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if ((event.ctrlKey || event.metaKey) && event.key === '1') { event.preventDefault(); action('home'); return; }
    const target = event.target as Element;
    const navigating = target === query || !!target.closest('.pp-pick');
    if (navigating && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      // Home/End en el buscador siguen editando texto.
      if (target === query && (event.key === 'Home' || event.key === 'End')) return;
      event.preventDefault();
      if (!matches.length) return;
      let index = matches.findIndex(p => p.id === candidate);
      if (event.key === 'Home') index = 0;
      else if (event.key === 'End') index = matches.length - 1;
      else index = (index + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length;
      const button = results.querySelector<HTMLElement>(`[data-pp-index="${index}"]`);
      button?.focus({ preventScroll: true });
      button?.scrollIntoView({ block: 'nearest' });
    } else if (target === query && event.key === 'Enter') {
      event.preventDefault();
      if (candidate) choose(candidate);
    }
  });
  ACT.projmenu = () => {
    if (dialog.open) { close(); return; }
    window.closeLayers(false);
    render();
    candidate = S.project;
    query.value = '';
    paint();
    position();
    dialog.showModal();
    dialog.setAttribute('aria-modal', 'true');
    syncTrigger();
    query.focus();
  };
  trasPintar(() => {
    syncTrigger();
    if (dialog.open) position();
    if (!dialog.open || signature === JSON.stringify([projects(), S.project])) return;
    const focused = document.activeElement as HTMLElement;
    const id = focused.closest<HTMLElement>('[data-pp-id]')?.dataset.ppId;
    const wasMore = focused.classList.contains('pp-more');
    paint();
    if (id) {
      const row = [...results.querySelectorAll<HTMLElement>('.pp-project')].find(el => el.dataset.ppId === id);
      (row?.querySelector<HTMLElement>(wasMore ? '.pp-more' : '.pp-pick') ?? query).focus({ preventScroll: true });
    }
  });
  window.addEventListener('resize', () => { if (dialog.open) position(); });
  syncTrigger();
}
