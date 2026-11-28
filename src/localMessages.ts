/**
 * Mensajes propios pintados antes de que el proveedor confirme el envío.
 * Cada envío tiene su identificador: si falla, solo se retira ese (F12).
 */
let seq = 0;

export const localMessageId = () => `local-${Date.now()}-${++seq}`;

export const withoutMessage = <T extends { id: string }>(list: T[], id: string) => list.filter((it) => it.id !== id);
