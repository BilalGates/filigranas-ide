/**
 * Búfer compartido de eventos de sesión, fuera de cualquier interfaz montada.
 * Mientras una conversación está montada no guarda nada; al desmontarse
 * (cambio de interfaz) empieza a retener los eventos desde la última frontera
 * de contenido ya persistido (mensaje completo o fin de turno), y al volver a
 * montarse los devuelve para que el texto en curso no se pierda. Los permisos
 * van por su propio diario y no se guardan aquí.
 */
type Msg = { type?: string; [k: string]: unknown };
const MAX = 4000;
const detached = new Map<number, Msg[]>();

const BOUNDARY = new Set(['assistant', 'result', 'turn_end', 'exit', 'paused', 'error']);
const SKIP = new Set(['control_request', 'permission', 'rate_limit_event', 'model_catalog']);

export const streamJournal = {
  /** La conversación se desmontó: empieza a retener. */
  detach(session: number) { if (!detached.has(session)) detached.set(session, []); },
  /** La conversación se monta: devuelve lo retenido y deja de retener. */
  attach(session: number): Msg[] { const list = detached.get(session) ?? []; detached.delete(session); return list; },
  /** Registra un evento (solo si la sesión está desmontada). */
  record(session: number, msg: Msg) {
    const list = detached.get(session); if (!list || !msg?.type || SKIP.has(msg.type)) return;
    if (BOUNDARY.has(msg.type)) { list.length = 0; return; }   // lo completo ya está en el historial
    list.push(msg); if (list.length > MAX) list.splice(0, list.length - MAX);
  },
  size(session: number) { return detached.get(session)?.length ?? 0; },
  clear() { detached.clear(); },
};
