import { attachmentEcho } from '../chatAttachments';
// Conversación con Codex (Project Manager de Codex y sesiones directas de
// Codex). Mismo estado y mismas operaciones que `Conversacion`, para que el
// Workbench pinte las dos igual; los datos llegan por `coordinator_*` y el
// evento `coordinator` (protocolo de Codex app-server).
import { listen } from '@tauri-apps/api/event';
import { chats, coordinator, type ChatAttachment, type CItem, type CoordinatorEvent, type Decision, type Opened } from '../ipc';
import { coordinatorJournal } from '../permissionJournal';
import { isTerminalResponseError } from '../permissionResponse';
import { localMessageId, withoutMessage } from '../localMessages';
import type { EstadoConversacion, Pendiente } from './conversacion';

const APROBACIONES = ['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'];
type Aprobacion = { requestId: unknown; method: string; params: any };

let siguienteId = -1;

export class Coordinador {
  /** Identificador local (negativo) para enlazar sus permisos; no es una sesión del núcleo. */
  readonly id = siguienteId--;
  readonly e: EstadoConversacion = {
    items: [], pendientes: [], horas: {}, enMarcha: false, arrancando: false, modelo: null, contexto: null, tokens: null, tokensAt: null, pausa: null, error: null, autoaprobadas: [], envios: {},
  };
  info: Opened | null = null;
  private hilo: string | null = null;
  private crudas = new Map<string, Aprobacion>();
  private vivo = true;
  private apagar: (() => void)[] = [];

  constructor(readonly proyecto: string, readonly sesion: number | null, private onCambio: (c: Coordinador) => void, private onFin?: (c: Coordinador, ok: boolean) => void) {}

  private cambio() { if (this.vivo) this.onCambio(this); }
  private hora(id: string) { this.e.horas[id] ??= Date.now(); }

  private pendiente(a: Aprobacion): Pendiente {
    const requestId = JSON.stringify(a.requestId);
    const archivos = a.method.includes('fileChange') ? (this.e.items.find((it) => it.id === a.params?.itemId)?.changes ?? []).map((c) => c.path) : undefined;
    return {
      requestId, herramienta: a.method.includes('fileChange') ? 'Edit' : 'Bash',
      titulo: a.method.includes('fileChange') ? 'modificar archivos' : 'ejecutar un comando',
      comando: a.params?.command ?? undefined, archivos, motivo: a.params?.reason ?? undefined, llegada: Date.now(), estado: 'pending',
    };
  }
  private anadir(a: Aprobacion) {
    const p = this.pendiente(a);
    if (this.e.pendientes.some((x) => x.requestId === p.requestId)) return;
    this.crudas.set(p.requestId, a);
    this.e.pendientes = [...this.e.pendientes, p];
  }
  private quitar(requestId: string) {
    this.e.pendientes = this.e.pendientes.filter((x) => x.requestId !== requestId);
    this.crudas.delete(requestId);
  }

  private upsert(item: CItem) {
    this.hora(item.id);
    const list = this.e.items;
    const at = list.findIndex((it) => it.id === item.id);
    if (at >= 0) { this.e.items = list.map((it, i) => (i === at ? item : it)); return; }
    if (item.type === 'userMessage') {
      // El mensaje propio se pinta al enviarlo; aquí llega el definitivo.
      const local = list.findIndex((it) => it.id.startsWith('local-') && !this.e.envios[it.id]);
      if (local >= 0) { this.e.horas[item.id] = this.e.horas[list[local].id] ?? Date.now(); this.e.items = list.map((it, i) => (i === local ? item : it)); return; }
    }
    this.e.items = [...list, item];
  }
  private parche(id: string, f: (it: CItem) => CItem) { this.e.items = this.e.items.map((it) => (it.id === id ? f(it) : it)); }

  private evento({ method, params, requestId }: CoordinatorEvent) {
    if (method === 'server/closed') {
      if (!this.hilo) return;
      this.e.enMarcha = false; this.e.pendientes = []; this.crudas.clear();
      this.e.error = 'Codex se ha cerrado; se volverá a abrir al enviar el siguiente mensaje';
      return this.cambio();
    }
    if (!this.hilo || params?.threadId !== this.hilo) return;
    if (APROBACIONES.includes(method)) { this.anadir({ requestId, method, params }); return this.cambio(); }
    switch (method) {
      case 'filigranas/autoApproved': {
        const p = params?.params ?? {};
        const que = params?.request === 'item/fileChange/requestApproval' ? 'cambio de archivos' : p.command ? `orden «${String(p.command).slice(0, 120)}»` : 'orden';
        this.e.autoaprobadas = [...this.e.autoaprobadas.slice(-19), `Aprobado por la política de Filigranas: ${que}`];
        break;
      }
      case 'thread/tokenUsage/updated': {
        const usado = params.tokenUsage?.last?.totalTokens; const total = params.tokenUsage?.modelContextWindow;
        if (typeof usado === 'number' && typeof total === 'number' && total > 0) { this.e.contexto = Math.max(0, 1 - usado / total); this.e.tokens = { usados: usado, total }; this.e.tokensAt = Date.now(); }
        break;
      }
      case 'model/selected': if (typeof params.model === 'string') this.e.modelo = params.model; break;
      case 'model/rerouted': if (typeof params.toModel === 'string') this.e.modelo = params.toModel; break;
      case 'turn/started': this.e.enMarcha = true; this.e.error = null; break;
      case 'turn/completed':
        this.e.enMarcha = false; this.e.pendientes = []; this.crudas.clear();
        if (params.turn?.error) this.e.error = params.turn.error.message ?? 'error de Codex';
        this.onFin?.(this, !params.turn?.error);
        break;
      case 'item/started': case 'item/completed': this.upsert(params.item); break;
      case 'item/agentMessage/delta': case 'item/plan/delta':
        this.parche(params.itemId, (it) => ({ ...it, text: (it.text ?? '') + params.delta })); break;
      case 'item/reasoning/summaryTextDelta':
        this.parche(params.itemId, (it) => { const summary = [...(it.summary ?? [])]; summary[params.summaryIndex] = (summary[params.summaryIndex] ?? '') + params.delta; return { ...it, summary }; }); break;
      case 'item/commandExecution/outputDelta':
        this.parche(params.itemId, (it) => ({ ...it, aggregatedOutput: (it.aggregatedOutput ?? '') + params.delta })); break;
      case 'filigranas/policyDenied': this.e.error = `${params.origin}: ${params.reason}`; break;
      case 'serverRequest/resolved': this.quitar(JSON.stringify(params.requestId)); break;
      case 'error': if (!params.willRetry) this.e.error = params.error?.message ?? 'error de Codex'; break;
      default: return;
    }
    this.cambio();
  }

  async montar() {
    const off = await listen<CoordinatorEvent>('coordinator', ({ payload }) => this.evento(payload));
    if (!this.vivo) { off(); return; }
    this.apagar.push(off);
    this.e.arrancando = true; this.cambio();
    try {
      const [o, previo] = await Promise.all([coordinator.open(this.proyecto, this.sesion), chats.history(this.proyecto, this.sesion).catch(() => [] as CItem[])]);
      this.info = o; this.hilo = o.threadId;
      if (o.rateLimits && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('filigranas:codex-rate-limits', { detail: o.rateLimits }));
      }
      const turnos = o.turns.flatMap((t) => t.items);
      const ids = new Set(turnos.map((it) => it.id));
      this.e.items = [...previo.filter((it) => !ids.has(it.id)), ...turnos, ...this.e.items.filter((it) => !ids.has(it.id))];
      this.e.enMarcha = !!o.activeTurn;
      this.e.modelo = o.pinnedModel ?? o.model;
      for (const a of o.threadId ? coordinatorJournal.pending(o.threadId) : []) this.anadir(a);
      if (o.threadId) void coordinator.pendingApprovals(o.threadId).then((list) => {
        if (!this.vivo || this.hilo !== o.threadId || !Array.isArray(list)) return;
        list.forEach((a) => this.anadir(a)); this.cambio();
      }, () => {});
    } catch (err) { this.e.error = String(err); }
    this.e.arrancando = false;
    this.cambio();
  }

  desmontar() { this.vivo = false; this.apagar.forEach((f) => f()); }

  async enviarConBloques(texto: string, esfuerzo: string | null, tarea: number | null, adjuntos: ChatAttachment[] = [], blocks: import('../ipc').MessageBlock[] | null = null) {
    return this.enviar(texto, esfuerzo, tarea, adjuntos, blocks);
  }

  async enviar(texto: string, esfuerzo: string | null, tarea: number | null, adjuntos: ChatAttachment[] = [], blocks?: import('../ipc').MessageBlock[] | null) {
    const id = localMessageId();
    this.hora(id);
    this.e.envios[id] = 'sending';
    this.e.items = [...this.e.items, { id, type: 'userMessage', content: [{ type: 'text', text: attachmentEcho(texto, adjuntos) }] }];
    this.e.error = null; this.cambio();
    try {
      await coordinator.send(this.proyecto, texto, esfuerzo === 'max' ? 'high' : esfuerzo, this.sesion, tarea, adjuntos, blocks ?? null);
      delete this.e.envios[id];
    } catch (err) {
      this.e.envios[id] = 'failed'; this.e.error = String(err);
    }
    this.cambio();
  }

  descartarEnvio(id: string) { delete this.e.envios[id]; this.e.items = withoutMessage(this.e.items, id); this.cambio(); }

  async responder(requestId: string, decision: Decision) {
    const p = this.e.pendientes.find((x) => x.requestId === requestId); const a = this.crudas.get(requestId);
    if (!p || !a) return;
    p.estado = 'requesting'; this.cambio();
    try {
      await coordinator.respond(a.requestId, decision);
      coordinatorJournal.resolved(a.requestId); this.quitar(requestId);
    } catch (err) {
      if (isTerminalResponseError(err)) { coordinatorJournal.resolved(a.requestId); this.quitar(requestId); } else p.estado = 'pending';
      this.e.error = String(err);
    }
    this.cambio();
  }

  interrumpir() { return coordinator.interrupt(this.proyecto, this.sesion).catch((err) => { this.e.error = String(err); this.cambio(); }); }

  /** Fija el modelo del hilo (vacío: el predeterminado de Codex). */
  async fijarModelo(modelo: string | null) {
    await coordinator.pinModel(this.proyecto, this.sesion, modelo);
    if (this.info) this.info.pinnedModel = modelo;
    this.e.modelo = modelo ?? this.info?.model ?? null;
    this.cambio();
  }

  actualizarSesion() { /* el estado llega por eventos */ }
}
