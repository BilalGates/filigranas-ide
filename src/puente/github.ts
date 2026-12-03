// Cuenta de GitHub en la cabecera: avatar de la cuenta activa de GitHub CLI,
// con menú para ver el perfil o cerrar la sesión. Sin cuenta, un icono discreto
// que lleva a conectar. La credencial la guarda GitHub CLI; aquí solo se leen
// el usuario, el nombre y el avatar.
import { githubLogin, type GithubAccount } from '../ipc';
import { trasPintar } from './ciclo';

/** `undefined` mientras no se ha consultado; `null` sin sesión. */
let cuenta: GithubAccount | null | undefined;
let consulta: Promise<void> | null = null;
let conectar: () => void = () => {};

export const cuentaGithub = () => cuenta;

export function recargarCuenta(): Promise<void> {
  consulta ??= githubLogin.account()
    .then((c) => { cuenta = c; }, () => { cuenta = null; })
    .finally(() => { consulta = null; render(); });
  return consulta;
}

const avatar = (c: GithubAccount, px: number) =>
  `<img class="gh-avatar" src="${esc(c.avatarUrl)}" width="${px}" height="${px}" alt="" referrerpolicy="no-referrer" draggable="false" data-gh-avatar>`;

function botonCuenta(c: GithubAccount | null | undefined): string {
  if (c === undefined) return '';
  const label = c ? `GitHub · ${c.name ? `${c.name} (@${c.login})` : `@${c.login}`}` : 'GitHub · sin conectar';
  return `<button class="ib gh-account ${c ? 'on-account' : ''}" data-act="ghaccount" aria-haspopup="menu" aria-label="${esc(label)}" title="${esc(label)}">${c ? avatar(c, 20) : icon('person')}</button>`;
}

function cerrarSesion(c: GithubAccount) {
  window.openSheet('Cerrar sesión de GitHub', `<p>Se cerrará la sesión de <b>@${esc(c.login)}</b> en GitHub CLI de este equipo. Filigranas y las CLI que usan <span class="mono">gh</span> dejarán de poder publicar ramas, consultar PR y comprobaciones hasta que vuelvas a conectar.</p>`, [
    { l: 'Cancelar', fn: window.closeSheet },
    { l: 'Cerrar sesión', primary: true, fn: () => {
      window.closeSheet();
      githubLogin.logout(c.login).then(() => { toast('Sesión de GitHub cerrada'); }, (e) => toast(`No se pudo cerrar la sesión: ${e}`)).finally(() => { void recargarCuenta(); });
    } },
  ]);
}

function menu(el: HTMLElement) {
  const c = cuenta;
  if (!c) {
    window.openMenu(el, [
      { l: 'GitHub sin conectar', d: 'Conecta para publicar ramas y ver PR', i: 'person', disabled: true },
      { sep: true },
      { l: 'Conectar GitHub…', fn: conectar },
    ], { label: 'Cuenta de GitHub', w: 260 });
    return;
  }
  window.openMenu(el, [
    { l: c.name ?? c.login, d: `${c.name ? `@${c.login} · ` : ''}Ver perfil en GitHub`, html: avatar(c, 24), fn: () => { void githubLogin.profile(c.login).catch((e) => toast(`No se pudo abrir: ${e}`)); } },
    { sep: true },
    { l: 'Cerrar sesión…', fn: () => cerrarSesion(c) },
  ], { label: 'Cuenta de GitHub', w: 260 });
}

export function montarCuentaGithub(abrirConexion: () => void) {
  conectar = abrirConexion;
  ACT.ghaccount = (el: HTMLElement) => menu(el);
  ACT.ghlogout = () => { if (cuenta) cerrarSesion(cuenta); };
  // Un fallo al cargar la imagen deja el icono genérico.
  document.addEventListener('error', (e) => {
    const img = e.target as HTMLElement | null;
    if (img instanceof HTMLImageElement && img.dataset.ghAvatar !== undefined) img.replaceWith(document.createRange().createContextualFragment(icon('person')));
  }, true);
  trasPintar(() => {
    const right = document.querySelector('.titlebar .tb-right');
    if (!right || right.querySelector('.gh-account')) return;
    const html = botonCuenta(cuenta); if (!html) return;
    const ventana = right.querySelector('.wctl');
    if (ventana) ventana.insertAdjacentHTML('beforebegin', html); else right.insertAdjacentHTML('beforeend', html);
  });
  void recargarCuenta();
  // Al volver a la ventana se refresca (como mucho una vez por minuto): la
  // sesión pudo cambiar desde un terminal.
  let ultima = Date.now();
  window.addEventListener('focus', () => { if (Date.now() - ultima > 60_000) { ultima = Date.now(); void recargarCuenta(); } });
}
