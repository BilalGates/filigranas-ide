// Contraluz IV.2 · Resonancia. El marcado, el CSS y el guion son los del
// Artifact aprobado, sin retocar (ver reference/). Las fases siguientes
// sustituyen los datos ficticios por el núcleo real, pantalla a pantalla.
import './contraluz/host.css';
import './contraluz/contraluz.css';

const ua = navigator.userAgent;
document.documentElement.dataset.platform = ua.includes('Mac') ? 'mac' : ua.includes('Windows') ? 'win' : 'other';
