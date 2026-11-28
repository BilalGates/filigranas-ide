import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { api, type Entry } from './ipc';

type DirProps = { path: string; depth: number; version: number; selected: string | null; onOpen: (path: string) => void };

/** Árbol de archivos con carga perezosa: cada carpeta se lee al abrirla y las
 *  carpetas abiertas se releen cuando el observador nativo emite `project-changed`.
 *  Cambiar de raíz descarta filas, carga y error de la raíz anterior. */
export default function FileTree({ root, selected, onOpen }: { root: string; selected: string | null; onOpen: (path: string) => void }) {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let timer: number | undefined;
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setVersion((v) => v + 1), 200);
    };
    const off = listen('project-changed', schedule);
    return () => {
      window.clearTimeout(timer);
      void off.then((stop) => stop());
    };
  }, []);
  return (
    <div className="tree" role="tree">
      <Dir key={root} path={root} depth={0} version={version} selected={selected} onOpen={onOpen} />
    </div>
  );
}

function Dir({ path, depth, version, selected, onOpen }: DirProps) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let alive = true;
    api.listDir(path).then(
      (e) => {
        if (!alive) return;
        setEntries(e);
        setError(null);
      },
      (e) => alive && setError(String(e)),
    );
    return () => {
      alive = false;
    };
  }, [path, version, retry]);

  if (error) {
    return (
      <div className="tree-error" style={{ paddingLeft: pad(depth) }}>
        {error}{' '}
        <button className="btn sm" onClick={() => setRetry((n) => n + 1)}>Reintentar</button>
      </div>
    );
  }
  if (!entries) return null;
  return (
    <>
      {entries.map((e) => (e.dir ? <DirRow key={e.path} entry={e} depth={depth} version={version} selected={selected} onOpen={onOpen} /> : <FileRow key={e.path} entry={e} depth={depth} selected={selected} onOpen={onOpen} />))}
    </>
  );
}

function DirRow({ entry, depth, version, selected, onOpen }: { entry: Entry; depth: number; version: number; selected: string | null; onOpen: (path: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button role="treeitem" aria-expanded={open} className="tree-row is-dir" style={{ paddingLeft: pad(depth) }} onClick={() => setOpen((v) => !v)}>
        {entry.name}/
      </button>
      {open && <Dir path={entry.path} depth={depth + 1} version={version} selected={selected} onOpen={onOpen} />}
    </>
  );
}

function FileRow({ entry, depth, selected, onOpen }: { entry: Entry; depth: number; selected: string | null; onOpen: (path: string) => void }) {
  const isSel = entry.path === selected;
  return (
    <button role="treeitem" aria-selected={isSel} className={`tree-row${isSel ? ' is-selected' : ''}`} style={{ paddingLeft: pad(depth) }} onClick={() => onOpen(entry.path)}>
      {entry.name}
    </button>
  );
}

const pad = (depth: number) => `${22 + depth * 12}px`;
