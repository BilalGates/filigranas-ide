import { useEffect, useMemo, useState } from 'react';
import { instructions, type InstructionSource } from '../ipc';
import './instructions.css';

export default function InstructionsSettings({ project }: { project: string | null }) {
  const [sources, setSources] = useState<InstructionSource[] | null>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [picked, setPicked] = useState('');
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [text, setText] = useState<string | null>(null);
  const [readError, setReadError] = useState('');
  useEffect(() => {
    let active = true;
    setSources(null); setError('');
    instructions.list(project).then((items) => { if (active) setSources(items); }, (e) => { if (active) setError(String(e)); });
    return () => { active = false; };
  }, [project, revision]);
  const categories = useMemo(() => [...new Set((sources ?? []).map((s) => s.category))], [sources]);
  const visible = useMemo(() => {
    const terms = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
    return (sources ?? []).filter((s) => (!category || s.category === category) && terms.every((term) => `${s.title} ${s.scope} ${s.category} ${s.source} ${s.detail}`.toLocaleLowerCase().includes(term)));
  }, [sources, query, category]);
  const selected = visible.find((s) => s.id === picked) ?? visible[0];
  const id = selected?.id;
  useEffect(() => {
    let active = true;
    setText(null); setReadError('');
    if (id) instructions.read(project, id).then((body) => { if (active) setText(body); }, (e) => { if (active) setReadError(String(e)); });
    return () => { active = false; };
  }, [project, id, revision]);
  return <section className="instructions" aria-label="Instrucciones de agentes">
    <h2 className="vt">Instrucciones de agentes</h2>
    <p className="lead">Revisa las políticas, los roles, las skills y las reglas disponibles para tus agentes, con su texto completo y procedencia.</p>
    <p className="mut2">La carga depende del proveedor, el rol y la sesión. Aquí consultas las fuentes; en «Skills y reglas» gestionas su activación. Las instrucciones propias que añade cada proveedor pueden variar entre sesiones.</p>
    <div className="instructions-toolbar">
      <input className="in" type="search" aria-label="Buscar fuentes de instrucciones" placeholder="Buscar por nombre, ámbito o ruta…" value={query} onChange={(e) => setQuery(e.target.value)} />
      <select className="in" aria-label="Categoría de instrucciones" value={category} onChange={(e) => setCategory(e.target.value)}>
        <option value="">Todas las categorías</option>{categories.map((c) => <option key={c}>{c}</option>)}
      </select>
      <button className="btn sm" onClick={() => setRevision((v) => v + 1)}>Actualizar fuentes</button>
    </div>
    {!project && <p className="mut2">Abre un proyecto para consultar también sus reglas y skills.</p>}
    {error ? <p role="alert">No se pudieron consultar las instrucciones: {error}</p> : sources === null ? <p role="status">Cargando fuentes…</p> : <>
      <p className="mut2" role="status">{visible.length} de {sources.length} fuentes · solo lectura</p>
      {!visible.length ? <p>No hay fuentes que coincidan con estos filtros.</p> : <div className="instructions-layout">
        <nav className="instructions-list" aria-label="Fuentes de instrucciones">
          {visible.map((s) => <button key={s.id} className={s.id === id ? 'on' : ''} aria-current={s.id === id ? 'true' : undefined} onClick={() => setPicked(s.id)}>
            <span className="instructions-title">{s.title}</span><span className="mut2">{s.category} · {s.scope}</span>
          </button>)}
        </nav>
        {selected && <article className="instructions-document" aria-label="Contenido de la instrucción">
          <h3>{selected.title}</h3>
          <p className="mono instructions-source">{selected.source}</p>
          <p className="mut2">{selected.detail}</p>
          {readError ? <div role="alert"><p>No se pudo leer esta fuente: {readError}</p><p className="mut2">Un archivo personal o del proyecto puede no existir. No se ha creado ni modificado.</p><button className="btn sm" onClick={() => setRevision((v) => v + 1)}>Volver a consultar</button></div>
            : text === null ? <p role="status">Leyendo contenido…</p> : <pre tabIndex={0} aria-label="Texto completo de la instrucción">{text || '(Archivo vacío)'}</pre>}
        </article>}
      </div>}
    </>}
  </section>;
}
