/**
 * Hitos sonoros a partir de eventos reales del núcleo. Cada evento tiene una
 * clave única, así que un turno, un permiso o una tarea suenan una sola vez
 * aunque lleguen por varias vías.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function milestoneKey(source: 'session' | 'coordinator' | 'task', id: string | number, msg: any): [string, string] | null {
  if (source === 'session') {
    switch (msg?.type) {
      case 'control_request': return ['permiso', `perm:${msg.request_id}`];
      case 'permission': return ['permiso', `perm:${msg.requestId}`];
      case 'result': return [msg.is_error ? 'error' : 'tarea', `turn:${id}:${msg.session_id ?? ''}:${msg.duration_ms ?? msg.num_turns ?? ''}`];
      case 'turn_end': return ['tarea', `turn:${id}:${msg.stopReason ?? ''}:${msg.at ?? Math.floor(Date.now() / 1000)}`];
      case 'error': return ['error', `err:${id}:${String(msg.message ?? '').slice(0, 40)}`];
      default: return null;
    }
  }
  if (source === 'coordinator') {
    if (msg?.method === 'item/commandExecution/requestApproval' || msg?.method === 'item/fileChange/requestApproval') return ['permiso', `perm:${JSON.stringify(msg.requestId)}`];
    if (msg?.method === 'turn/completed') return ['tarea', `turn:pm:${msg.params?.turn?.id ?? ''}`];
    return null;
  }
  return null;
}

