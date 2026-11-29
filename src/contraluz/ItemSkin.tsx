import type { ReactNode } from 'react';
import { ItemSkinContext, LogWindowContext, type ItemSkinProps } from '../Conversation';
import { userMessageParts } from '../chatAttachments';
import { providerName } from './Workbench';
import { Icon, StateShape } from './kit';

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
        {attachments.length > 0 && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>{attachments.map((a, i) => <span key={i} className="cl-chip"><span>{a.name}</span></span>)}</div>}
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
  const shape = (st?: string, bad?: boolean) => <StateShape st={st === 'inProgress' ? 'run' : bad || st === 'failed' ? 'fail' : st === 'declined' ? 'block' : 'ok'} />;
  // Tabla de equivalencia: razonamiento → recibo; comando/herramienta → fila de herramienta; aviso → evento.
  if (it.type === 'reasoning') {
    if (!it.summary?.some((x) => x.trim())) return null;
    return <details className="receipt-d"><summary className="receipt"><Icon n="clock" /> razonamiento</summary><div className="a-body"><Prose text={it.summary.join('\n\n')} /></div></details>;
  }
  if (it.type === 'commandExecution') {
    const bad = (it.exitCode ?? 0) !== 0;
    return (
      <details className="tools-d">
        <summary className="tool-row">{shape(it.status, bad)}<span>ejecutó</span><span className="obj" title={it.command}>$ {it.command}</span><span className="dur">{it.status === 'inProgress' ? '…' : bad ? `salida ${it.exitCode}` : 'ok'}</span></summary>
        {it.aggregatedOutput && <figure className="cl-code plate"><div className="c-body"><pre>{it.aggregatedOutput}</pre></div></figure>}
      </details>
    );
  }
  if (it.type === 'dynamicToolCall' || it.type === 'mcpToolCall') {
    const args = it.arguments ?? {};
    const what = it.tool === 'delegar' ? `delegar en ${args.agente}: ${String(args.tarea ?? '').split('\n')[0]}` : it.tool === 'esperar_sesion' ? `esperar a ${args.sesion}` : it.server ? `${it.server}.${it.tool}` : it.tool ?? '';
    const output = (it.contentItems ?? []).map((c) => c.text ?? '').join('\n');
    return (
      <details className="tools-d">
        <summary className="tool-row">{shape(it.status, it.success === false)}<span>herramienta</span><span className="obj" title={what}>{what}</span><span className="dur">{it.status === 'inProgress' ? '…' : ''}</span></summary>
        {output && <div className="a-body"><Prose text={output} /></div>}
      </details>
    );
  }
  if (it.type === 'notice' && it.text) return <div className="event"><span className="line" /><Icon n="thread" /><span>{it.text}</span></div>;
  return null;
}

export const ItemSkinProvider = ({ children }: { children: ReactNode }) => <ItemSkinContext.Provider value={skin}><LogWindowContext.Provider value={200}>{children}</LogWindowContext.Provider></ItemSkinContext.Provider>;
