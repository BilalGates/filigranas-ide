// Puente de superficies v1.3: Bandeja rápida (IN-01..02), Control global de automatizaciones
// y cuotas (AU-01..05), diagnóstico de Docker Sandboxes (SB-01), steer explícito (Q-01),
// cola editable/pausable (Q-02), validación de bloques ordenados (CH-01..02),
// tarjetas de turno (UI-01) y cursor guante QA (QA-03).
import {
  adapterCapabilities,
  automation,
  coordinator,
  flowQueue,
  flowRuntime,
  inbox,
  quotaPolicy,
  sandboxes,
  type GlobalAutomationStatus,
  type InboxItem,
  type MessageBlock,
  type QueuedItem,
  type QuotaPolicy,
  type SandboxDiagnostics,
} from '../ipc';
import { groupChatByTurns, type RawChatEntry } from '../chatTurnCards';
import { validateBlocksForAdapter } from '../orderedComposer';
import { cursorPositionForTarget, resolveQaCursorSpec, type QaCursorState } from '../qaCursor';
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

const QA_CURSOR_ID = 'filigranas-qa-cursor';

function actualizarCursorQa(state: QaCursorState, targetX = 0, targetY = 0) {
  const calmMode = document.documentElement.dataset.calma === '1' || document.body.classList.contains('calm');
  const reducedMotion = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const spec = resolveQaCursorSpec(state, { calmMode, reducedMotion });
  let el = document.getElementById(QA_CURSOR_ID);
  if (!spec.visible) {
    el?.remove();
    return;
  }
  if (!el) {
    el = document.createElement('div');
    el.id = QA_CURSOR_ID;
    el.setAttribute('aria-hidden', 'true');
    el.style.position = 'fixed';
    el.style.zIndex = '950';
    el.style.pointerEvents = spec.pointerEvents;
    el.style.width = `${spec.sizePx}px`;
    el.style.height = `${spec.sizePx}px`;
    document.body.append(el);
  }
  const pos = cursorPositionForTarget(targetX, targetY);
  el.dataset.state = state;
  el.dataset.animated = spec.animated ? '1' : '0';
  el.style.left = `${pos.left}px`;
  el.style.top = `${pos.top}px`;
  el.style.transition = spec.animated ? 'left 120ms ease-out, top 120ms ease-out' : 'none';
  el.innerHTML = spec.svg;
}

async function abrirColaTurnos() {
  const ruta = rutaDe(S.project);
  if (!ruta) {
    toast('Abre un proyecto para inspeccionar la cola de turnos.');
    return;
  }
  let items: QueuedItem[] = [];
  try {
    items = await flowQueue.list(ruta, null);
  } catch (err) {
    toast(`No se pudo cargar la cola: ${String(err)}`);
  }

  const renderQueue = (list: QueuedItem[]) =>
    list.length
      ? list
          .map(
            (q) => `
        <div data-queue-item="${q.id}" style="border:1px solid var(--hair,rgba(255,255,255,0.12));border-radius:8px;padding:10px 12px;display:grid;gap:8px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <strong style="font-size:12.5px;">Turno #${q.id} · ${esc(q.provider)}</strong>
            <span data-queue-state="${q.id}" style="font-size:11px;color:var(--t2);">${esc(q.outcome)}</span>
          </div>
          <textarea data-queue-prompt="${q.id}" rows="2" style="width:100%;padding:6px 8px;border-radius:6px;border:1px solid var(--hair,rgba(255,255,255,0.14));background:transparent;color:inherit;font:inherit;font-size:12px;">${esc(q.prompt)}</textarea>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn sm primary" data-q-save="${q.id}">Guardar edición</button>
            <button type="button" class="btn sm ghost" data-q-toggle="${q.id}" data-paused="${q.outcome === 'paused' ? '1' : '0'}">${q.outcome === 'paused' ? 'Reanudar' : 'Pausar'}</button>
            <button type="button" class="btn sm ghost" data-q-cancel="${q.id}">Cancelar</button>
          </div>
        </div>`,
          )
          .join('')
      : '<p style="margin:0;color:var(--t2);font-size:12.5px;">No hay turnos en cola ni pausados en este proyecto.</p>';

  openModal(
    'Cola persistente de turnos (Q-02)',
    `<div data-v13-queue-list style="display:grid;gap:8px;">${renderQueue(items)}</div>`,
    (root) => {
      const listEl = root.querySelector<HTMLElement>('[data-v13-queue-list]');
      const reload = async () => {
        items = await flowQueue.list(ruta, null);
        if (listEl) listEl.innerHTML = renderQueue(items);
      };
      listEl?.addEventListener('click', async (ev) => {
        const btn = (ev.target as Element | null)?.closest<HTMLButtonElement>('button');
        if (!btn) return;
        try {
          if (btn.dataset.qSave) {
            const id = Number(btn.dataset.qSave);
            const ta = listEl.querySelector<HTMLTextAreaElement>(`[data-queue-prompt="${id}"]`);
            const nextPrompt = ta?.value.trim() ?? '';
            if (!nextPrompt) return;
            await flowQueue.edit(ruta, id, nextPrompt, null);
            await reload();
            toast(`Turno #${id} actualizado`);
          } else if (btn.dataset.qToggle) {
            const id = Number(btn.dataset.qToggle);
            const isPaused = btn.dataset.paused === '1';
            await flowQueue.pause(ruta, id, !isPaused);
            await reload();
            toast(isPaused ? `Turno #${id} reanudado` : `Turno #${id} pausado`);
          } else if (btn.dataset.qCancel) {
            const id = Number(btn.dataset.qCancel);
            await flowRuntime.cancelRun(ruta, id);
            await reload();
            toast(`Turno #${id} cancelado`);
          }
        } catch (err) {
          toast(String(err));
        }
      });
    },
  );
}

async function validarBloquesCompositor() {
  const sid = S.session;
  const sesion = sid ? S.sessions[sid] : null;
  const engine = sesion?.engine ?? 'codex';
  const draft = String(S.drafts[sid] ?? '');
  const chips: { attachment?: { kind: string; name?: string; data?: string; url?: string } }[] = S.chipsBy[sid] ?? [];
  const blocks: MessageBlock[] = [];
  if (draft.length > 0) blocks.push({ kind: 'text', text: draft });
  for (const c of chips) {
    if (c.attachment?.kind === 'file' && c.attachment.name && c.attachment.data) {
      blocks.push({ kind: 'file', name: c.attachment.name, data: c.attachment.data });
    } else if (c.attachment?.kind === 'link' && c.attachment.url) {
      blocks.push({ kind: 'link', url: c.attachment.url });
    }
  }
  const caps = await adapterCapabilities(engine);
  const res = validateBlocksForAdapter(blocks, caps);
  if (!res.ok) {
    toast(res.message);
  }
  return res;
}

function abrirResumenTurnos() {
  const sid = S.session;
  const sesion = sid ? S.sessions[sid] : null;
  const rawTurns: any[] = (sid && S.threads?.[sid]) || [];
  const entries: RawChatEntry[] = rawTurns.map((t, idx) => ({
    id: String(t.id ?? `entry-${idx}`),
    turnId: String(t.turnId ?? `turn-${Math.floor(idx / 2)}`),
    agent: String(t.agent ?? sesion?.engine ?? 'agente'),
    kind: (['user', 'assistant', 'tool', 'log', 'error', 'permission'].includes(t.kind)
      ? t.kind
      : t.role === 'user'
        ? 'user'
        : 'assistant') as RawChatEntry['kind'],
    title: t.title ? String(t.title) : undefined,
    text: String(t.text ?? ''),
  }));
  const groups = groupChatByTurns(entries);
  const body = groups.length
    ? groups
        .map(
          (g) => `
      <div data-turn-group="${esc(g.turnId)}" style="border:1px solid var(--hair,rgba(255,255,255,0.12));border-radius:8px;padding:10px 12px;display:grid;gap:8px;">
        <div style="font-size:11.5px;color:var(--t2);">${esc(g.agent)} · ${esc(g.turnId)}</div>
        ${g.cards
          .map(
            (c) =>
              c.collapsed
                ? `<details data-card-id="${esc(c.id)}"><summary style="cursor:pointer;font-size:12px;">${esc(c.title)} (${c.lineCount} líneas)</summary><pre style="margin:6px 0 0;white-space:pre-wrap;font-size:11.5px;">${esc(c.text)}</pre></details>`
                : `<div data-card-id="${esc(c.id)}" data-pinned="${c.pinnedVisible ? '1' : '0'}" style="font-size:12.5px;white-space:pre-wrap;"><strong>${esc(c.title)}:</strong> ${esc(c.text)}</div>`,
          )
          .join('')}
      </div>`,
        )
        .join('')
    : '<p style="margin:0;color:var(--t2);font-size:12.5px;">No hay turnos registrados en esta conversación.</p>';

  openModal('Tarjetas de turno (UI-01)', body);
}

export function montarV13() {
  ACT.abrirBandejaIdeas = () => {
    void abrirBandejaIdeas();
  };
  ACT.abrirControlGlobal = () => {
    void abrirControlGlobal();
  };
  ACT.abrirColaTurnos = () => {
    void abrirColaTurnos();
  };
  ACT.resumenTurnos = () => {
    abrirResumenTurnos();
  };
  ACT.validarBloquesCompositor = () => {
    void validarBloquesCompositor();
  };
  ACT.mostrarCursorQa = (el?: HTMLElement) => {
    const state = (el?.dataset.state as QaCursorState | undefined) ?? 'moving';
    const x = Number(el?.dataset.x ?? 120);
    const y = Number(el?.dataset.y ?? 120);
    actualizarCursorQa(state, x, y);
  };
  ACT.ocultarCursorQa = () => {
    actualizarCursorQa('user_control');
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
