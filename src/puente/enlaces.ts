// Los enlaces de las respuestas se abren en el navegador del sistema: la
// ventana de la app nunca navega fuera de la interfaz.
import { invoke } from '@tauri-apps/api/core';
import { enlaceExterno } from '../nucleo/markdown';

export function montarEnlaces() {
  document.addEventListener('click', (e) => {
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!a) return;
    e.preventDefault();
    const url = enlaceExterno(a.getAttribute('href') ?? '');
    if (url) void invoke('browser_external', { url }).catch((err) => toast(`No se pudo abrir el enlace: ${err}`));
  }, true);
}
