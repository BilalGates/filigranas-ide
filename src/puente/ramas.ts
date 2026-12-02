import { git } from '../ipc';
import { alPintar, pintarPronto } from './ciclo';
import { rutaDe } from './modelo';

export function montarRamas() {
  const consultado = new Map<string, number>();
  const cargar = () => {
    const id = S.project, ruta = id && rutaDe(id);
    if (!ruta || Date.now() - (consultado.get(id) ?? 0) < 30_000) return;
    consultado.set(id, Date.now());
    void git.branchInventory(ruta).then((inventario) => {
      const p = PROJECTS.find((p) => p.id === id); if (!p) return;
      p.branch = inventario.activeBranch;
      p.branchInventory = inventario;
      p.branchError = null;
      pintarPronto();
    }, (error) => {
      const p = PROJECTS.find((p) => p.id === id); if (!p) return;
      p.branchError = String(error); pintarPronto();
    });
  };
  alPintar(cargar);
  window.addEventListener('focus', () => { consultado.clear(); cargar(); });
  window.addEventListener('filigranas:catalogo', () => { consultado.clear(); cargar(); });
}
