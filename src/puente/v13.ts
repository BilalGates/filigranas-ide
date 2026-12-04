// Puente de superficies v1.3: Bandeja rápida (IN-01..02), Control global de automatizaciones
// y cuotas (AU-01..05), diagnóstico de Docker Sandboxes (SB-01) y steer explícito (Q-01).
import {
  adapterCapabilities,
  automation,
  coordinator,
  inbox,
  quotaPolicy,
  sandboxes,
  type GlobalAutomationStatus,
  type InboxItem,
  type QuotaPolicy,
  type SandboxDiagnostics,
} from '../ipc';
import { rutaDe } from './modelo';

const DIALOG_ID = 'filigranas-v13-modal';

function closeModal() {
  document.getElementById(DIALOG_ID)?.remove();
}

function openModal(title: string, bodyHtml: string, onMount?: (root: HTMLElement) => void) {
  closeModal();
  const backdrop = document.createElement('div');
  backdrop.id = DIALOG_ID;
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', title);
  backdrop.style.cssText =
    'position:fixed;inset:0;z-index:900;background:rgba(15,18,24,0.52);display:grid;place-items:center;padding:24px;';
  backdrop.innerHTML = `
    <div style="width:min(680px,96vw);max-height:84vh;overflow:auto;background:var(--bg,#16181d);color:var(--t1,#eef0f4);border:1px solid var(--hair,rgba(255,255,255,0.12));border-radius:12px;padding:18px 20px;box-shadow:0 20px 60px rgba(0,0,0,0.45);display:grid;gap:14px;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
        <h2 style="margin:0;font-size:15px;font-weight:600;">${esc(title)}</h2>
        <button type="button" class="btn sm ghost" data-v13-close aria-label="Cerrar">Cerrar</button>
      </div>
      <div data-v13-body style="display:grid;gap:12px;">${bodyHtml}</div>
    </div>`;
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) closeModal();
  });
  backdrop.querySelector('[data-v13-close]')?.addEventListener('click', closeModal);
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') {
      closeModal();
      window.removeEventListener('keydown', onKey);
    }
  };
  window.addEventListener('keydown', onKey);
  document.body.append(backdrop);
  const body = backdrop.querySelector<HTMLElement>('[data-v13-body]');
  if (body && onMount) onMount(body);
}

async function abrirBandejaIdeas() {
  const ruta = rutaDe(S.project) ?? null;
  let items: InboxItem[] = [];
  try {
    items = await inbox.list({ project: ruta, includeTransversal: true });
  } catch (err) {
    toast(`No se pudo cargar la bandeja: ${String(err)}`);
  }

  const renderList = (list: InboxItem[]) =>
    list.length
      ? list
          .map(
            (it) => `
        <div data-inbox-item="${it.id}" style="border:1px solid var(--hair,rgba(255,255,255,0.1));border-radius:8px;padding:10px 12px;display:grid;gap:6px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <strong style="font-size:13px;">${esc(it.title)}</strong>
            <span style="font-size:11px;color:var(--t2);">${esc(it.kind)} · ${esc(it.status)}${it.project ? '' : ' · transversal'}${it.taskStatus ? ` · tarea:${esc(it.taskStatus)}` : ''}</span>
          </div>
          ${it.body ? `<div style="font-size:12px;color:var(--t2);white-space:pre-wrap;">${esc(it.body)}</div>` : ''}
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${it.taskId == null ? `<button type="button" class="btn sm primary" data-v13-promote="${it.id}">Promover a tarea</button>` : `<span style="font-size:11.5px;color:var(--t2);">Tarea #${it.taskId}</span>`}
            ${it.status !== 'done' ? `<button type="button" class="btn sm ghost" data-v13-done="${it.id}">Marcar hecha</button>` : ''}
            <button type="button" class="btn sm ghost" data-v13-del="${it.id}">Eliminar</button>
          </div>
        </div>`,
          )
          .join('')
      : '<p style="margin:0;color:var(--t2);font-size:12.5px;">No hay ideas ni pendientes en la bandeja.</p>';

  openModal(
    'Bandeja rápida de ideas y pendientes (IN-01..02)',
    `<form data-v13-inbox-form style="display:grid;gap:8px;">
       <input name="title" type="text" placeholder="Escribe una idea o pendiente rápido…" required style="padding:8px 10px;border-radius:6px;border:1px solid var(--hair,rgba(255,255,255,0.14));background:transparent;color:inherit;" />
       <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
         <select name="kind" aria-label="Tipo" style="padding:6px 8px;border-radius:6px;background:var(--bg,#16181d);color:inherit;border:1px solid var(--hair,rgba(255,255,255,0.14));">
           <option value="idea">Idea</option>
           <option value="todo">Pendiente</option>
           <option value="note">Nota</option>
         </select>
         <label style="font-size:12px;display:flex;align-items:center;gap:4px;">
           <input name="transversal" type="checkbox" ${ruta ? '' : 'checked'} /> Sin proyecto (transversal)
         </label>
         <button type="submit" class="btn sm primary">Guardar en bandeja</button>
       </div>
     </form>
     <div data-v13-inbox-list style="display:grid;gap:8px;">${renderList(items)}</div>`,
    (root) => {
      const form = root.querySelector<HTMLFormElement>('[data-v13-inbox-form]');
      const listEl = root.querySelector<HTMLElement>('[data-v13-inbox-list]');
      const reload = async () => {
        items = await inbox.list({ project: ruta, includeTransversal: true });
        if (listEl) listEl.innerHTML = renderList(items);
      };
      form?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const fd = new FormData(form);
        const title = String(fd.get('title') ?? '').trim();
        const kind = String(fd.get('kind') ?? 'idea') as 'idea' | 'todo' | 'note';
        const transversal = fd.get('transversal') === 'on';
        if (!title) return;
        try {
          await inbox.save({ title, kind, project: transversal ? null : ruta });
          form.reset();
          await reload();
          toast('Guardado en bandeja');
        } catch (err) {
          toast(`Error al guardar: ${String(err)}`);
        }
      });
      listEl?.addEventListener('click', async (ev) => {
        const btn = (ev.target as Element | null)?.closest<HTMLButtonElement>('button');
        if (!btn) return;
        try {
          if (btn.dataset.v13Promote) {
            const id = Number(btn.dataset.v13Promote);
            const res = await inbox.promoteToTask(id, { project: ruta });
            await reload();
            toast(res.created ? `Promovida a tarea #${res.taskId}` : `Ya vinculada a tarea #${res.taskId}`);
          } else if (btn.dataset.v13Done) {
            const id = Number(btn.dataset.v13Done);
            const found = items.find((x) => x.id === id);
            if (found) {
              await inbox.save({ id, title: found.title, project: found.project, status: 'done' });
              await reload();
            }
          } else if (btn.dataset.v13Del) {
            await inbox.remove(Number(btn.dataset.v13Del));
            await reload();
          }
        } catch (err) {
          toast(String(err));
        }
      });
    },
  );
}

async function abrirControlGlobal() {
  const ruta = rutaDe(S.project) ?? null;
  let st: GlobalAutomationStatus = { globalPaused: false, revocations: [], roots: [] };
  let sb: SandboxDiagnostics = {
    available: false,
    backend: null,
    version: null,
    dockerEngineDetected: false,
    fallbackForbidden: true,
    reason: 'desconocido',
  };
  let pol: QuotaPolicy = 'manual';
  try {
    [st, sb] = await Promise.all([automation.status(ruta), sandboxes.diagnostics()]);
    if (ruta) pol = await quotaPolicy.get(ruta);
  } catch (err) {
    toast(`No se pudo leer el control global: ${String(err)}`);
  }

  openModal(
    'Control global de automatizaciones, cuotas y sandboxes (AU-04..05, SB-01)',
    `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;border:1px solid var(--hair,rgba(255,255,255,0.12));border-radius:8px;">
       <div>
         <strong style="font-size:13px;">Kill-switch global del perfil</strong>
         <div data-v13-pause-label style="font-size:12px;color:var(--t2);">${st.globalPaused ? 'PAUSADO — ninguna automatización nueva puede reservar acciones' : 'ACTIVO — sujeto a límites por incidente (3 reparaciones / 2 staging)'}</div>
       </div>
       <button type="button" class="btn sm ${st.globalPaused ? 'primary' : ''}" data-v13-toggle-pause>
         ${st.globalPaused ? 'Reanudar automatizaciones' : 'Pausar todo (Kill-switch)'}
       </button>
     </div>
     <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;border:1px solid var(--hair,rgba(255,255,255,0.12));border-radius:8px;">
       <div>
         <strong style="font-size:13px;">Política de cuotas del proyecto (AU-01)</strong>
         <div style="font-size:12px;color:var(--t2);">Manual es el valor seguro por defecto.</div>
       </div>
       <select data-v13-quota-policy aria-label="Política de cuotas" ${ruta ? '' : 'disabled'} style="padding:6px 8px;border-radius:6px;background:var(--bg,#16181d);color:inherit;border:1px solid var(--hair,rgba(255,255,255,0.14));">
         ${(['manual', 'wait_resume', 'auto_handoff', 'handoff_or_wait'] as const)
           .map((opt) => `<option value="${opt}" ${pol === opt ? 'selected' : ''}>${opt}</option>`)
           .join('')}
       </select>
     </div>
     <div style="padding:10px 12px;border:1px solid var(--hair,rgba(255,255,255,0.12));border-radius:8px;font-size:12px;">
       <strong>Docker Sandboxes (SB-01):</strong>
       <span>${sb.available ? `Disponible (${esc(sb.version ?? 'sbx')})` : `Bloqueado (${esc(sb.reason)} · fallback a Docker Engine prohibido)`}</span>
     </div>
     <div style="font-size:12px;color:var(--t2);">
       Incidentes registrados: <b>${st.roots.length}</b> · Revocaciones activas: <b>${st.revocations.length}</b>
     </div>`,
    (root) => {
      const pauseBtn = root.querySelector<HTMLButtonElement>('[data-v13-toggle-pause]');
      const pauseLabel = root.querySelector<HTMLElement>('[data-v13-pause-label]');
      pauseBtn?.addEventListener('click', async () => {
        try {
          const next = await automation.setGlobalPaused(!st.globalPaused);
          st.globalPaused = next;
          if (pauseLabel) {
            pauseLabel.textContent = next
              ? 'PAUSADO — ninguna automatización nueva puede reservar acciones'
              : 'ACTIVO — sujeto a límites por incidente (3 reparaciones / 2 staging)';
          }
          pauseBtn.textContent = next ? 'Reanudar automatizaciones' : 'Pausar todo (Kill-switch)';
          toast(next ? 'Automatizaciones pausadas globalmente' : 'Automatizaciones reanudadas');
        } catch (err) {
          toast(String(err));
        }
      });
      const sel = root.querySelector<HTMLSelectElement>('[data-v13-quota-policy]');
      sel?.addEventListener('change', async () => {
        if (!ruta) return;
        try {
          const next = await quotaPolicy.set(ruta, sel.value as QuotaPolicy);
          toast(`Política de cuotas actualizada: ${next}`);
        } catch (err) {
          toast(String(err));
        }
      });
    },
  );
}

async function dirigirTurnoActivo(texto: string) {
  const ruta = rutaDe(S.project);
  const sesion = S.sessions[S.session];
  if (!ruta || !sesion) return;
  const engine = sesion.engine ?? 'codex';
  const caps = await adapterCapabilities(engine);
  if (!caps.steer) {
    toast(`El motor ${engine} no soporta steer seguro en turno activo; usa la cola.`);
    return;
  }
  const numericId = typeof sesion.backendId === 'number' ? sesion.backendId : null;
  const receipt = await coordinator.steer(ruta, numericId, texto);
  toast(`Steer enviado al proveedor (turno ${receipt.turnId} · ${receipt.status})`);
}

export function montarV13() {
  ACT.abrirBandejaIdeas = () => {
    void abrirBandejaIdeas();
  };
  ACT.abrirControlGlobal = () => {
    void abrirControlGlobal();
  };
  ACT.dirigirTurno = (el?: HTMLElement) => {
    const text = el?.dataset.text ?? String(S.drafts[S.session] ?? '').trim();
    if (!text) {
      toast('Escribe una instrucción antes de usar Steer.');
      return;
    }
    void dirigirTurnoActivo(text).catch((err) => toast(String(err)));
  };
}
