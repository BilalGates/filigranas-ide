import { useEffect, useMemo, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { brain, type BrainDraft, type BrainEntry, type BrainGraphData, type BrainKind, type BrainValidity } from '../ipc';
import { pushOperationalError } from '../trama/notifications';
import { toast } from './toast';
import { revelado } from './gestures';
import { Icon } from './kit';
import { projectName, type Core } from './core';
import { Seg } from './Settings';

const KIND: Record<string, [string, string]> = {
  decision: ['Decisión', 'check'], fact: ['Hecho', 'bookmark'], preference: ['Preferencia', 'edit'], constraint: ['Restricción', 'lock'],
  evidence: ['Evidencia', 'file'], outcome: ['Resultado', 'review'], task: ['Tarea', 'list'], pr: ['PR', 'pr'], project: ['Proyecto', 'folder'],
};
const VALID: [BrainValidity | 'todas', string][] = [['vigente', 'Vigentes'], ['sustituido', 'Sustituidas'], ['caducado', 'Caducadas'], ['todas', 'Todas']];

export type BrainState = { full: boolean; scope: 'proyecto' | 'todo'; kind: BrainKind | null; validity: BrainValidity | 'todas'; q: string; view: 'lista' | 'atlas'; sel: string | null };
export const initialBrain: BrainState = { full: false, scope: 'proyecto', kind: null, validity: 'vigente', q: '', view: 'atlas', sel: null };

/** Explorador de Brain: alcance, tipo y vigencia. */
export function BrainExplorer({ core, st, set }: { core: Core; st: BrainState; set: (s: BrainState) => void }) {
  return (
    <>
      <div className="exp-head"><b style={{ flex: 1 }}>Brain</b></div>
      <div className="exp-scroll">
        <div className="exp-sect">Alcance</div>
        {([['proyecto', projectName(core.project, core.ws)], ['todo', 'Todo Filigranas']] as const).map(([k, l]) => (
          <button key={k} className={`cl-row ${st.scope === k ? 'cl-sel' : ''}`} onClick={() => set({ ...st, scope: k, sel: null })}><Icon n={k === 'todo' ? 'brain' : 'folder'} /><span className="lbl">{l}</span></button>
        ))}
        <div className="exp-sect">Tipo</div>
        <button className={`cl-row ${st.kind == null ? 'cl-sel' : ''}`} onClick={() => set({ ...st, kind: null })}><Icon n="list" /><span className="lbl">Todos</span></button>
        {(['decision', 'fact', 'preference', 'constraint', 'evidence', 'outcome'] as BrainKind[]).map((k) => (
          <button key={k} className={`cl-row ${st.kind === k ? 'cl-sel' : ''}`} onClick={() => set({ ...st, kind: k })}><Icon n={KIND[k][1]} /><span className="lbl">{KIND[k][0]}</span></button>
        ))}
        <div className="exp-sect">Vigencia</div>
        {VALID.map(([k, l]) => <button key={k} className={`cl-row ${st.validity === k ? 'cl-sel' : ''}`} onClick={() => set({ ...st, validity: k })}><span className="lbl">{l}</span></button>)}
      </div>
    </>
  );
}

/** Atlas de Brain: recuerdos reales y sus relaciones, en lista o como mapa. */
const ro = (_st: BrainState) => false;
export default function Brain({ core, st, set }: { core: Core; st: BrainState; set: (s: BrainState) => void }) {
  const [data, setData] = useState<BrainGraphData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<{ draft: BrainDraft } | null>(null);
  const [tick, setTick] = useState(0);
  const [entry, setEntry] = useState<{ key: string; value: BrainEntry } | null>(null);
  const project = st.scope === 'proyecto' ? core.project : null;
  useEffect(() => {
    let alive = true;
    setData(null);
    const t = window.setTimeout(() => {
      brain.graph({ query: st.q.trim() || null, project, kind: st.kind, from: null, until: null, memoryOnly: !st.full, validity: st.validity === 'todas' ? null : st.validity })
        .then((d) => { if (alive) { setData(d); setError(null); } }, (e) => { if (alive) setError(String(e)); });
    }, 160);
    return () => { alive = false; window.clearTimeout(t); };
  }, [st.q, st.kind, st.validity, st.full, project, tick]);
  const memories = useMemo(() => (data?.nodes ?? []).filter((n) => !['task', 'pr', 'project'].includes(n.kind)), [data]);
  const sel = memories.find((n) => n.key === st.sel) ?? memories[0] ?? null;
  useEffect(() => {
    setEntry(null);
    if (!sel) return;
    let alive = true; const key = sel.key;
    brain.entry(sel.project, sel.id).then((value) => { if (alive) setEntry({ key, value }); }, () => { if (alive) setEntry(null); });
    return () => { alive = false; };
  }, [sel?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = entry && sel && entry.key === sel.key ? entry.value : null;
  useEffect(() => { if (shown) revelado(document.querySelector<HTMLElement>('.cl-root .cl-detail-in, .cl-root .detail-in')); }, [shown]);

  return (
    <div className="cl-act atlas">
      <div className="act-head">
        <div className="cl-ttl"><b>Brain</b><span>{st.scope === 'proyecto' ? projectName(core.project, core.ws) : 'Todo Filigranas'} · {memories.length} {memories.length === 1 ? 'recuerdo' : 'recuerdos'}{data?.limited ? ' · vista limitada' : ''}</span></div>
        <label className="search-in" style={{ flex: 1, maxWidth: 320 }}><Icon n="search" /><input value={st.q} onChange={(e) => set({ ...st, q: e.currentTarget.value })} placeholder="Buscar en Brain" aria-label="Buscar en Brain" /></label>
        <button className="cl-btn cl-sm" onClick={() => setForm({ draft: { id: null, version: null, global: st.scope === 'todo', task: null, kind: 'fact', title: '', body: '', source: 'Escrito en Brain', sourceTask: null, sourceRun: null, share: true, validUntil: null } })}><Icon n="plus" /> Nuevo</button>
        <Seg<'memoria' | 'todo'> name="Contenido" val={st.full ? 'todo' : 'memoria'} on={(v) => set({ ...st, full: v === 'todo' })} opts={[['memoria', 'Memoria'], ['todo', 'Con tareas y PR']]} />
        <Seg name="Vista" val={st.view} on={(v) => set({ ...st, view: v })} opts={[['atlas', 'Atlas'], ['lista', 'Lista']]} />
      </div>
      {form && (
        <form className="cl-brain-form" onSubmit={(e) => { e.preventDefault();
          const d = form.draft; if (!d.title.trim() || !d.body.trim()) return;
          brain.save(d.global ? null : core.project, d, true).then(() => { toast(d.id ? 'Recuerdo actualizado' : 'Recuerdo guardado'); setForm(null); setTick((n) => n + 1); }, (err) => pushOperationalError(String(err))); }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <select value={form.draft.kind} aria-label="Tipo" onChange={(e) => setForm({ draft: { ...form.draft, kind: e.currentTarget.value as BrainKind } })}>
              {(['fact', 'decision', 'preference', 'constraint', 'evidence', 'outcome'] as BrainKind[]).map((k) => <option key={k} value={k}>{KIND[k][0]}</option>)}
            </select>
            <input style={{ flex: 1, minWidth: 200 }} value={form.draft.title} maxLength={160} placeholder="Título" aria-label="Título" onChange={(e) => setForm({ draft: { ...form.draft, title: e.currentTarget.value } })} />
          </div>
          <textarea rows={4} value={form.draft.body} maxLength={1200} placeholder="Contenido (hasta 1200 caracteres)" aria-label="Contenido" onChange={(e) => setForm({ draft: { ...form.draft, body: e.currentTarget.value } })} />
          <input value={form.draft.source} maxLength={400} placeholder="Procedencia" aria-label="Procedencia" onChange={(e) => setForm({ draft: { ...form.draft, source: e.currentTarget.value } })} />
          <div style={{ display: 'flex', gap: 8 }}><button type="submit" className="cl-btn cl-sm cl-primary">Guardar</button><button type="button" className="cl-btn cl-sm cl-ghost" onClick={() => setForm(null)}>Cancelar</button></div>
        </form>
      )}
      {error && <div className="notice" role="alert"><Icon n="warn" /><div className="cl-grow">No se pudo leer Brain.<small>{error}</small></div></div>}
      <div className="cl-split atlassplit">
        <div className="cl-pane cl-list">
          {st.view === 'lista'
            ? memories.map((n) => (
              <button key={n.key} className={`task ${sel?.key === n.key ? 'cl-sel' : ''}`} onClick={() => set({ ...st, sel: n.key })}>
                <Icon n={KIND[n.kind]?.[1] ?? 'file'} /><span className="tt">{n.title}<small>{KIND[n.kind]?.[0] ?? n.kind} · {new Date(n.date * 1000).toLocaleDateString('es-ES')}{n.validity && n.validity !== 'vigente' ? ` · ${n.validity}` : ''}</small></span>
              </button>
            ))
            : data && <Atlas data={data} sel={sel?.key ?? null} pick={(k) => set({ ...st, sel: k })} />}
          {data && !memories.length && <div className="cl-empty cl-center" style={{ padding: 40 }}><p>{st.q ? 'Ningún recuerdo coincide con la búsqueda.' : 'Aún no hay recuerdos en este alcance.'}</p></div>}
        </div>
        <div className="cl-pane detail">
          {sel && (
            <div className="detail-in">
              <div className="d-kicker"><Icon n={KIND[sel.kind]?.[1] ?? 'file'} /> {KIND[sel.kind]?.[0] ?? sel.kind}{sel.validity ? ` · ${sel.validity}` : ''}</div>
              <h2>{sel.title}</h2>
              {shown ? <div className="doc-md"><Markdown remarkPlugins={[remarkGfm]}>{shown.body}</Markdown></div> : sel.body && <p>{sel.body}</p>}
              {(shown?.source || sel.source) && <p className="cl-muted">Fuente: {shown?.source ?? sel.source}</p>}
              {shown && !ro(st) && <div style={{ display: 'flex', gap: 8, margin: '8px 0' }}>
                <button className="cl-btn cl-sm" onClick={() => setForm({ draft: { ...shown, id: shown.id, version: shown.version } })}>Editar</button>
                <button className="cl-btn cl-sm cl-ghost" onClick={() => { if (!window.confirm(`¿Olvidar «${shown.title}»? Se archiva como sustituido.`) || shown.id == null || shown.version == null) return;
                  brain.forget(shown.global ? null : core.project, shown.id, shown.version).then(() => { toast('Recuerdo olvidado'); setTick((n) => n + 1); }, (err) => pushOperationalError(String(err))); }}>Olvidar</button>
              </div>}
              {shown && <p className="cl-muted cl-num">Versión {shown.version} · actualizado {new Date(shown.updated * 1000).toLocaleString('es-ES')}</p>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Mapa determinista: los recuerdos en anillos por tipo; las relaciones como hilos. */
function Atlas({ data, sel, pick }: { data: BrainGraphData; sel: string | null; pick: (k: string) => void }) {
  const W = 640, H = 460, cx = W / 2, cy = H / 2;
  const pos = useMemo(() => {
    // Disco de girasol: reparte cualquier cantidad de nodos sin amontonarlos en un anillo.
    const out = new Map<string, [number, number]>();
    const n = data.nodes.length; const R = Math.min(W, H) / 2 - 30; const golden = 2.399963;
    data.nodes.forEach((node, i) => { const r = Math.sqrt((i + .5) / n) * R; const a = i * golden; out.set(node.key, [cx + Math.cos(a) * r * (W / H) * .78, cy + Math.sin(a) * r]); });
    return out;
  }, [data]);
  const near = new Set<string>(sel ? [sel, ...data.edges.flatMap((e) => e.from === sel ? [e.to] : e.to === sel ? [e.from] : [])] : []);
  return (
    <svg className="atlas-map" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Mapa de recuerdos y relaciones" style={{ width: '100%', height: 'auto' }}>
      {data.edges.map((e, i) => { const a = pos.get(e.from), b = pos.get(e.to); if (!a || !b) return null; const on = sel && (e.from === sel || e.to === sel); if (!on && (e.kind === 'project_member' || e.kind === 'scope' || data.edges.length > 120)) return null;
        return <path key={i} d={`M${a[0]} ${a[1]} Q ${(a[0] + b[0]) / 2} ${(a[1] + b[1]) / 2 - 24} ${b[0]} ${b[1]}`} fill="none" stroke="var(--t1)" strokeOpacity={on ? .8 : .18} strokeWidth={on ? 1.4 : .8} />; })}
      {data.nodes.map((n) => { const p = pos.get(n.key)!; const on = n.key === sel; const dim = sel && !near.has(n.key);
        const memory = !['task', 'pr', 'project'].includes(n.kind);
        return (
          <g key={n.key} transform={`translate(${p[0]} ${p[1]})`} style={{ cursor: memory ? 'pointer' : 'default', opacity: dim ? .35 : 1 }} onClick={() => memory && pick(n.key)} {...(memory ? { role: 'button', tabIndex: 0, 'aria-label': n.title, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(n.key); } } } : { 'aria-hidden': true })}>
            <circle r={on ? 7 : memory ? 4.5 : 3} fill={memory ? 'var(--t1)' : 'none'} stroke="var(--t1)" strokeWidth={1.2} />
            {on && <circle r={12} fill="none" stroke="var(--t1)" strokeWidth={.8} />}
            {(on || near.has(n.key)) && <text x={10} y={4} style={{ fill: 'var(--t1)', fontSize: 11 }}>{n.title.length > 28 ? n.title.slice(0, 27) + '…' : n.title}</text>}
            <title>{n.title}</title>
          </g>
        );
      })}
    </svg>
  );
}
