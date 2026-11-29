import { listen } from '@tauri-apps/api/event';
import { cue } from './sound';
import { milestoneKey } from './milestoneKey';

/** Escucha mientras Contraluz está montado; devuelve la función que deja de escuchar. */
export function startMilestones() {
  const offs = [
    listen<{ id: number; msg: any }>('session', ({ payload }) => { const k = milestoneKey('session', payload.id, payload.msg); if (k) cue(k[0], { key: k[1] }); }),
    listen<{ method: string; params: any; requestId: unknown }>('coordinator', ({ payload }) => { const k = milestoneKey('coordinator', 0, payload); if (k) cue(k[0], { key: k[1] }); }),
  ];
  return () => offs.forEach((p) => void p.then((f) => f()));
}
