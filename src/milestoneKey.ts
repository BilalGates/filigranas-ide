/**
 * Clave de hito sonoro a partir de un evento real. Incluye siempre la sesión,
 * para que dos sesiones con el mismo id de petición no se confundan, y usa el
 * identificador del turno cuando el proveedor lo da; sin él, un contador por
 * sesión separa turnos distintos (nunca la duración ni el reloj).
 */
const turnCounter = new Map<string, number>();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function milestoneKey(source: 'session' | 'coordinator' | 'task', id: string | number, msg: any): [string, string] | null {
  const next = (k: string) => { const n = (turnCounter.get(k) ?? 0) + 1; turnCounter.set(k, n); return n; };
  if (source === 'session') {
    switch (msg?.type) {
      case 'control_request': return ['permiso', `perm:${id}:${msg.request_id}`];
      case 'permission': return ['permiso', `perm:${id}:${msg.requestId}`];
      case 'result': return [msg.is_error ? 'error' : 'tarea', `turn:${id}:${msg.uuid ?? msg.turnId ?? 'n' + next('r' + id)}`];
      case 'turn_end': return ['tarea', `turn:${id}:${msg.turnId ?? msg.uuid ?? 'n' + next('t' + id)}`];
      case 'error': return ['error', `err:${id}:${msg.id ?? 'n' + next('e' + id)}`];
      default: return null;
    }
  }
  if (source === 'coordinator') {
    if (msg?.method === 'item/commandExecution/requestApproval' || msg?.method === 'item/fileChange/requestApproval') return ['permiso', `perm:pm:${JSON.stringify(msg.requestId)}`];
    if (msg?.method === 'turn/completed') return ['tarea', `turn:pm:${msg.params?.turn?.id ?? 'n' + next('pm')}`];
    return null;
  }
  return null;
}
