import type { ReactNode } from 'react';
import { ItemSkinContext, type ItemSkinProps } from '../Conversation';
import { userMessageParts } from '../chatAttachments';
import { providerName } from './Workbench';

const LETTER: Record<string, string> = { claude: 'C', codex: 'Cx', agy: 'G', antigravity: 'G' };
function engineOf(agent: string): string {
  const a = agent.toLowerCase();
  return a.includes('codex') ? 'codex' : a.includes('anti') || a.includes('agy') ? 'agy' : 'claude';
}
export const Medal = ({ engine, run, size = 24 }: { engine: string; run?: boolean; size?: number }) => (
  <span className={`medal ${run ? 'm-run' : ''}`} style={{ '--mz': `${size}px` } as React.CSSProperties} aria-hidden="true">
    <span className="m-face"><i>{LETTER[engine] ?? '·'}</i></span>{run && <span className="m-orbit" />}
  </span>
);

/** Gramática de turnos de Resonancia: burbuja de teclado, cabecera con medallón y cuerpo de lectura. */
function skin({ it, agent, streaming, Prose }: ItemSkinProps): ReactNode | null {
  if (it.type === 'userMessage') {
    const { text, attachments } = userMessageParts(it.content);
    if (!text.trim() && !attachments.length) return null;
    return (
      <div className="turn u-turn">
        {attachments.length > 0 && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>{attachments.map((a, i) => <span key={i} className="chip"><span>{a.name}</span></span>)}</div>}
        <div className="u-bubble">{text}</div>
      </div>
    );
  }
  if (it.type === 'agentMessage') {
    // Un encargo del PM a otro agente conserva su franja propia.
    if (it.by === 'Project manager' && agent !== 'Project manager') return null;
    const engine = engineOf(it.by ?? agent);
    return (
      <div className="turn">
        <div className="a-head"><Medal engine={engine} run={streaming} /><b>{it.by ?? providerName(engine)}</b><span>{agent}</span>
          {streaming && <span className="a-weave" aria-label="Escribiendo"><i /><i /><i /><i /><i /></span>}</div>
        <div className="a-body"><Prose text={it.text ?? ''} streaming={streaming} />{streaming && <span className="stream-caret" aria-hidden="true" />}</div>
      </div>
    );
  }
  return null;
}

export const ItemSkinProvider = ({ children }: { children: ReactNode }) => <ItemSkinContext.Provider value={skin}>{children}</ItemSkinContext.Provider>;
