import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { api } from './ipc';
import { dropDrafts, keepDrafts, localDraftStore, onPendingChange, pendingFiles, saveAll } from './drafts';

/**
 * Cierre con archivos sin guardar (F09, D04). El núcleo detiene el cierre de
 * la ventana o la salida de la app mientras el editor tenga cambios y pide
 * aquí una decisión: Guardar, Conservar borrador o Descartar.
 */
export default function CloseGuard() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const report = (count: number) => void invoke('editor_unsaved', { count }).catch(() => {});
    report(pendingFiles().length);
    const off = onPendingChange(report);
    const unlisten = listen('close-guard', () => {
      setError(null);
      setOpen(true);
    });
    return () => {
      off();
      void unlisten.then((f) => f());
    };
  }, []);

  useEffect(() => {
    if (open) first.current?.focus();
  }, [open]);

  if (!open) return null;
  const files = pendingFiles();
  const close = () => void invoke('close_confirmed');
  const run = async (action: () => Promise<boolean>) => {
    setBusy(true);
    try {
      if (await action()) close();
    } finally {
      setBusy(false);
    }
  };
  const save = () => run(async () => {
    const failed = await saveAll(pendingFiles(), (p, c, s, d) => api.writeText(p, c, s, d));
    dropDrafts(localDraftStore(), files.map((f) => f.path).filter((p) => !failed.some((x) => x.path === p)));
    if (!failed.length) return true;
    setError(`No se pudo guardar ${failed.map((f) => f.path).join(', ')}: ${failed[0].error}`);
    return false;
  });
  const keep = () => run(async () => {
    keepDrafts(localDraftStore(), pendingFiles());
    return true;
  });
  const discard = () => run(async () => {
    dropDrafts(localDraftStore(), files.map((f) => f.path));
    return true;
  });

  return (
    <div className="close-guard" role="alertdialog" aria-modal="true" aria-label="Archivos sin guardar"
      onKeyDown={(e) => { if (e.key === 'Escape' && !busy) setOpen(false); }}>
      <div className="close-guard-box">
        <strong>{files.length === 1 ? 'Hay un archivo sin guardar' : `Hay ${files.length} archivos sin guardar`}</strong>
        <ul>{files.map((f) => <li key={f.path}><code>{f.path}</code></li>)}</ul>
        <span>
          Conservar borrador no modifica los archivos: los cambios se recuperan al volver a abrirlos.
          El texto sin enviar del chat no se conserva.
        </span>
        {error && <span className="close-guard-error" role="alert">{error}</span>}
        <div className="ct-confirm-actions">
          <button ref={first} type="button" className="co-btn is-primary" disabled={busy} onClick={save}>Guardar y salir</button>
          <button type="button" className="co-btn" disabled={busy} onClick={keep}>Conservar borrador</button>
          <button type="button" className="co-btn" disabled={busy} onClick={discard}>Descartar cambios</button>
          <button type="button" className="co-btn" disabled={busy} onClick={() => setOpen(false)}>Cancelar</button>
        </div>
      </div>
    </div>
  );
}
