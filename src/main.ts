// Contraluz IV.2 · Resonancia. El marcado, el CSS y el guion son los del
// Artifact aprobado, sin retocar (ver reference/ y docs/contraluz). El guion
// (public/contraluz/especimen.js) ya se ha ejecutado cuando llega este módulo;
// el puente sustituye después datos y acciones por los del núcleo.
import './contraluz/host.css';
import './contraluz/contraluz.css';
import './puente/nativo.css';
import { isTauri } from '@tauri-apps/api/core';
import { montarMarco } from './puente/marco';

const html = document.documentElement;
const ua = navigator.userAgent;
const plataforma = ua.includes('Mac') ? 'mac' : ua.includes('Windows') ? 'win' : 'other';
html.dataset.platform = plataforma;

// Fuera de la app (navegador, prueba de fidelidad) la página es el Artifact tal
// cual, con sus datos de ejemplo.
if (isTauri()) {
  montarMarco(plataforma);
  window.render();
}
