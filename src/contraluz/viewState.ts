/** Estado de vista de Contraluz que sobrevive a su desmontaje (al volver desde Trama). Solo en memoria del proceso. */
export const viewState: { dest: string; slot: 'hilos' | 'lente' | null; tool: string; actView: string; brain: unknown; hilosOpen: Record<number, boolean> } =
  { dest: 'inicio', slot: 'hilos', tool: 'archivos', actView: 'trabajo', brain: null, hilosOpen: {} };
