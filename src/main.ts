// Contraluz IV.2 · Resonancia. El marcado, el CSS y el guion son los del
// Artifact aprobado, sin retocar (ver reference/ y docs/contraluz). El guion
// (public/contraluz/especimen.js) ya se ha ejecutado cuando llega este módulo;
// el puente sustituye después datos y acciones por los del núcleo.
import './contraluz/host.css';
import './contraluz/contraluz.css';
import './puente/nativo.css';
import './puente/proveedores-logos.css';
import { isTauri } from '@tauri-apps/api/core';
import { instalarCiclo } from './puente/ciclo';
import { montarMarco } from './puente/marco';
import { arrancarModelo } from './puente/modelo';
import { montarWorkbench } from './puente/workbench';
import { montarPaneles } from './puente/paneles';
import { cargarInicio, montarInicio } from './puente/inicio';
import { montarProveedores } from './puente/proveedores';
import { montarProyectos } from './puente/proyectos';
import { montarHerramientas } from './puente/herramientas';
import { montarTerminales } from './puente/terminales';
import { montarEntorno } from './puente/entorno';
import { montarStudio } from './puente/studio';
import { montarActividad } from './puente/actividad';
import { montarCambios } from './puente/cambios';
import { montarBrain } from './puente/brain';
import { montarAjustes } from './puente/ajustes';
import { startCoordinatorJournal, startPermissionJournal } from './permissionJournal';
import { montarEnlaces } from './puente/enlaces';
import { montarExtras } from './puente/extras';
import { montarSalud } from './puente/salud';
import { montarArtefactos } from './puente/artefactos';
import { montarSesiones } from './puente/sesiones';
import { montarMovimiento } from './puente/movimiento';
import { montarLecturaConversacion } from './puente/conversacion';
import { montarNotificaciones } from './puente/notificaciones';

const html = document.documentElement;
const ua = navigator.userAgent;
const plataforma = ua.includes('Mac') ? 'mac' : ua.includes('Windows') ? 'win' : 'other';
html.dataset.platform = plataforma;
const nativo = isTauri();

async function arrancar() {
  // Los montajes también pueden pedir un pintado antes de cargar el catálogo.
  html.dataset.cargando = 'true';
  instalarCiclo();
  montarMarco(plataforma);
  montarMovimiento();
  montarEnlaces();
  // Permisos que llegan mientras su conversación no está montada.
  await Promise.all([startPermissionJournal(), startCoordinatorJournal()]).catch(() => {});
  montarPaneles();
  montarWorkbench();
  montarLecturaConversacion();
  montarInicio();
  montarProveedores();
  montarProyectos();
  montarHerramientas();
  montarTerminales();
  montarEntorno();
  montarStudio();
  montarActividad();
  montarCambios();
  montarBrain();
  montarAjustes();
  montarExtras(plataforma, nativo);
  montarSalud();
  montarArtefactos();
  montarSesiones();
  montarNotificaciones();
  // Hasta tener los datos reales no se enseñan los de ejemplo.
  html.dataset.cargando = 'true';
  try {
    await arrancarModelo();
    await cargarInicio();
    const primero = PROJECTS[0];
    S.project = primero?.id ?? null;
    S.session = primero ? `pm-${primero.id}` : null;
    S.lastSession = {};
  } catch (err) {
    console.error('No se pudo cargar el espacio de trabajo', err);
  } finally {
    delete html.dataset.cargando;
    window.render();
  }
}

// Fuera de la app (navegador, prueba de fidelidad) la página es el Artifact tal
// cual, con sus datos de ejemplo. En desarrollo, `?nucleo=simulado` arranca el
// puente sobre el núcleo simulado (src/mock.ts) para probarlo sin Rust.
if (nativo) void arrancar();
else if (import.meta.env.DEV && new URLSearchParams(location.search).get('nucleo') === 'simulado') {
  void (async () => {
    const { mockWindows } = await import('@tauri-apps/api/mocks');
    await import('./mock');
    mockWindows('main');
    // El núcleo simulado empieza sin carpeta raíz; se fija la de ejemplo.
    const { api } = await import('./ipc');
    await api.setRoot('/Users/demo/repositorios');
    await arrancar();
  })();
}
