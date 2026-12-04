/**
 * Agrupación de mensajes de chat por turno/agente con tarjetas plegables para
 * herramientas y logs largos, manteniendo errores y permisos siempre visibles (UI-01).
 */

export type ChatEntryKind = 'user' | 'assistant' | 'tool' | 'log' | 'error' | 'permission';

export type RawChatEntry = {
  id: string;
  turnId: string;
  agent: string;
  kind: ChatEntryKind;
  title?: string;
  text: string;
};

export type ChatCard = {
  id: string;
  kind: ChatEntryKind;
  title: string;
  text: string;
  collapsed: boolean;
  pinnedVisible: boolean;
  lineCount: number;
};

export type ChatTurnGroup = {
  turnId: string;
  agent: string;
  cards: ChatCard[];
};

const COLLAPSE_CHAR_THRESHOLD = 240;
const COLLAPSE_LINE_THRESHOLD = 5;

function shouldCollapseByDefault(kind: ChatEntryKind, text: string, lineCount: number): boolean {
  if (kind === 'error' || kind === 'permission' || kind === 'user' || kind === 'assistant') {
    return false;
  }
  return text.length > COLLAPSE_CHAR_THRESHOLD || lineCount > COLLAPSE_LINE_THRESHOLD;
}

export function groupChatByTurns(entries: readonly RawChatEntry[]): ChatTurnGroup[] {
  const groups: ChatTurnGroup[] = [];
  for (const entry of entries) {
    const lineCount = entry.text.length === 0 ? 0 : entry.text.split('\n').length;
    const pinnedVisible = entry.kind === 'error' || entry.kind === 'permission';
    const card: ChatCard = {
      id: entry.id,
      kind: entry.kind,
      title: entry.title ?? entry.kind,
      text: entry.text,
      collapsed: shouldCollapseByDefault(entry.kind, entry.text, lineCount),
      pinnedVisible,
      lineCount,
    };
    const last = groups[groups.length - 1];
    if (last && last.turnId === entry.turnId && last.agent === entry.agent) {
      last.cards.push(card);
    } else {
      groups.push({ turnId: entry.turnId, agent: entry.agent, cards: [card] });
    }
  }
  return groups;
}
