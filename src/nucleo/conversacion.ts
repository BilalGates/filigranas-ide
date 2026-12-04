// Conversación con una sesión de agente (Claude Code o ACP), sin interfaz.
//
// Traduce los eventos del núcleo (`session`) a ítems de conversación (CItem)
// y peticiones de permiso pendientes. Es la lógica que antes vivía en el
// componente React Session.tsx, con el mismo comportamiento: historial,
// diario de permisos y de streaming, reconciliación con el núcleo y fusión
// tardía del historial (F50).
import { listen } from '@tauri-apps/api/event';
import { sessions, type CItem, type ChatAttachment, type Decision, type Session, type SessionEvent } from '../ipc';
import { permissionJournal } from '../permissionJournal';
import { streamJournal } from '../streamJournal';
import { localMessageId, mergeLateHistory, withoutMessage } from '../localMessages';
import { attachmentEcho, userMessageParts } from '../chatAttachments';
import { isTerminalResponseError } from '../permissionResponse';

const EDIT_TOOLS = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'];

/** Petición de permiso pendiente, ya traducida. */
export type Pendiente = {
  requestId: string;
  toolUseId?: string;
  herramienta: string;
  titulo: string;
  comando?: string;
  archivos?: string[];
  detalle?: string;
  motivo?: string;
  llegada: number;
  estado: 'pending' | 'requesting';
};

export type EstadoConversacion = {
  items: CItem[];
  pendientes: Pendiente[];
  /** Hora de llegada (ms) de cada ítem, para las horas del documento. */
  horas: Record<string, number>;
  enMarcha: boolean;
  arrancando: boolean;
  modelo: string | null;
  /** Fracción de contexto restante (0–1) si el proveedor la informa. */
  contexto: number | null;
  /** Tokens de contexto usados y ventana del modelo, si se conocen los dos. */
  tokens: { usados: number; total: number } | null;
  /** Hora (ms) de la última lectura real de tokens de contexto. */
  tokensAt: number | null;
  pausa: string | null;
  error: string | null;
  autoaprobadas: string[];
  /** Ítems locales (mensajes propios) que aún no confirma el proveedor o fallaron. */
  envios: Record<string, 'sending' | 'failed'>;
};

const textOf = (content: any): string =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.map((c) => (c?.type === 'text' ? c.text : '')).join('\n') : '';

export const brief = (input: any): string =>
  String(input?.file_path ?? input?.notebook_path ?? input?.filePath ?? input?.path ?? input?.Path ?? input?.pattern ?? input?.url ?? input?.query ?? input?.description ?? input?.command ?? '');

// ── Claude Code (stream-json) ──────────────────────────────────────────
function claudeTool(id: string, name: string, input: any): CItem {
  if (name === 'Bash') return { id, type: 'commandExecution', command: input?.command ?? '', status: 'inProgress', aggregatedOutput: null, exitCode: null };
  if (EDIT_TOOLS.includes(name))
    return { id, type: 'fileChange', status: 'inProgress', changes: [{ path: input?.file_path ?? input?.notebook_path ?? '', kind: { type: 'update' } }] };
  if (name === 'TodoWrite')
    return { id, type: 'plan', text: (input?.todos ?? []).map((t: any) => `${t.status === 'completed' ? '✓' : t.status === 'in_progress' ? '›' : '·'} ${t.content}`).join('\n') };
  if (name.startsWith('mcp__filigranas__')) {
    const short = name.slice('mcp__filigranas__'.length);
    const detail = input?.titulo ?? input?.sesion ?? brief(input);
    return { id, type: 'mcpToolCall', server: 'filigranas', tool: detail ? `${short} · ${detail}` : short, status: 'inProgress', arguments: input };
  }
  return { id, type: 'mcpToolCall', server: name, tool: `${name} ${brief(input)}`.trim(), status: 'inProgress', arguments: input };
}

function assistantItems(message: any): CItem[] {
  const blocks: any[] = Array.isArray(message?.content) ? message.content : [];
  return blocks.flatMap((b, i): CItem[] => {
    const id = b.id ?? `${message.id}:${i}`;
    if (b.type === 'text' && b.text?.trim()) return [{ id, type: 'agentMessage', text: b.text }];
    if (b.type === 'thinking' && b.thinking?.trim()) return [{ id, type: 'reasoning', summary: [b.thinking] }];
    if (b.type === 'tool_use') return [claudeTool(b.id, b.name, b.input)];
    return [];
  });
}

function applyResults(list: CItem[], message: any, declined: Set<string>): CItem[] {
  const results: any[] = Array.isArray(message?.content) ? message.content.filter((c: any) => c?.type === 'tool_result') : [];
  if (!results.length) return list;
  return list.map((it) => {
    const r = results.find((x) => x.tool_use_id === it.id);
    if (!r) return it;
    const status = declined.has(it.id) ? 'declined' : r.is_error ? 'failed' : 'completed';
    if (it.type === 'commandExecution') return { ...it, status, exitCode: r.is_error ? 1 : 0, aggregatedOutput: textOf(r.content) };
    return { ...it, status };
  });
}

/** Historial guardado (transcript de Claude Code) como ítems y sus horas. */
function historyItems(entries: any[]): { items: CItem[]; horas: Record<string, number> } {
  let list: CItem[] = [];
  const horas: Record<string, number> = {};
  entries.forEach((e, i) => {
    const t = Date.parse(e.timestamp ?? '') || 0;
    if (e.type === 'assistant') {
      const fresh = assistantItems(e.message).filter((it) => !list.some((x) => x.id === it.id));
      fresh.forEach((it) => { if (t) horas[it.id] = t; });
      list = [...list, ...fresh];
    } else if (typeof e.message?.content === 'string' || e.message?.content?.some?.((c: any) => c?.type === 'text')) {
      const text = textOf(e.message.content);
      if (text.trim()) { const id = `h${i}`; if (t) horas[id] = t; list = [...list, { id, type: 'userMessage', content: [{ type: 'text', text }] }]; }
    } else {
      list = applyResults(list, e.message, new Set());
    }
  });
  return { items: list, horas };
}

function claudeAsk(msg: any): Pendiente {
  const r = msg.request ?? {};
  const isEdit = EDIT_TOOLS.includes(r.tool_name);
  return {
    requestId: String(msg.request_id), toolUseId: r.tool_use_id, herramienta: r.tool_name ?? 'herramienta',
    titulo: r.tool_name === 'Bash' ? 'ejecutar un comando' : isEdit ? 'modificar archivos' : `usar ${r.tool_name}`,
    comando: r.tool_name === 'Bash' ? r.input?.command : undefined,
    archivos: isEdit ? [r.input?.file_path ?? r.input?.notebook_path ?? ''] : undefined,
    detalle: r.tool_name !== 'Bash' && !isEdit ? brief(r.input) || JSON.stringify(r.input, null, 2) : undefined,
    motivo: [r.origin, r.policy_reason, r.decision_reason, r.description].find((x) => typeof x === 'string' && x.trim()),
    llegada: Date.now(), estado: 'pending',
  };
}

// ── ACP (OpenCode, Antigravity, Devin) ─────────────────────────────────
const ACP_STATUS: Record<string, string> = { pending: 'inProgress', in_progress: 'inProgress', completed: 'completed', failed: 'failed' };
const acpPaths = (call: any): string[] => [...new Set<string>([
  ...(call?.content ?? []).filter((c: any) => c?.type === 'diff' && c.path).map((c: any) => c.path),
  ...(call?.locations ?? []).map((l: any) => l?.path).filter(Boolean),
])];
const acpOutput = (call: any): string => (call?.content ?? [])
  .map((c: any) => (c?.type === 'content' && c.content?.type === 'text' ? c.content.text : '')).filter(Boolean).join('\n');
const acpCommand = (call: any): string => {
  const raw = call?.rawInput ?? {};
  const command = raw.command ?? raw.CommandLine ?? raw.cmd;
  return Array.isArray(command) ? command.join(' ') : (command ?? call?.title ?? '');
};
function acpTool(call: any): CItem {
  const id = call.toolCallId;
  const status = ACP_STATUS[call.status] ?? 'inProgress';
  if (call.kind === 'execute') return { id, type: 'commandExecution', command: acpCommand(call), status, aggregatedOutput: acpOutput(call) || null, exitCode: status === 'completed' ? 0 : null };
  if (['edit', 'delete', 'move'].includes(call.kind)) return { id, type: 'fileChange', status, changes: acpPaths(call).map((path) => ({ path, kind: { type: call.kind === 'delete' ? 'delete' : 'update' } })) };
  return { id, type: 'mcpToolCall', tool: call.title ?? call.kind ?? 'herramienta', status };
}
function acpAsk(msg: any): Pendiente {
  const call = msg.toolCall ?? {};
  const paths = acpPaths(call);
  return {
    requestId: String(msg.requestId), toolUseId: call.toolCallId, herramienta: call.kind ?? 'herramienta',
    titulo: call.kind === 'execute' ? 'ejecutar un comando' : ['edit', 'delete', 'move'].includes(call.kind) ? 'modificar archivos' : `usar ${call.title ?? 'una herramienta'}`,
    comando: call.kind === 'execute' ? acpCommand(call) : undefined,
    archivos: paths,
    detalle: call.kind !== 'execute' && !paths.length ? call.title : undefined,
    motivo: [msg.origin, msg.reason].filter(Boolean).join(' · ') || undefined,
    llegada: Date.now(), estado: 'pending',
  };
}

/** Conversación viva con una sesión. `onCambio` se llama tras cada cambio. */
export class Conversacion {
  readonly id: number;
  readonly e: EstadoConversacion = {
    items: [], pendientes: [], horas: {}, enMarcha: false, arrancando: false, modelo: null, contexto: null, tokens: null, tokensAt: null, pausa: null, error: null, autoaprobadas: [], envios: {},
  };
  private sesion: Session;
  private declinadas = new Set<string>();
  private actual: { kind: string; id: string } | null = null;
  private reproduciendo = false;
  /** Mensajes propios retenidos mientras el proveedor repite su historial. */
  private locales: CItem[] = [];
  private repetidas = new Set<string>();
  private vivo = true;
  private apagar: (() => void)[] = [];
  private ventanas: Record<string, number> = {};
  private ultimoContexto: { model: string; used: number } | null = null;

  constructor(sesion: Session, private onCambio: (c: Conversacion) => void, private onFin?: (c: Conversacion, ok: boolean) => void) {
    this.id = sesion.id;
    this.sesion = sesion;
    this.e.enMarcha = sesion.status === 'trabajando';
    this.e.pausa = sesion.paused;
  }

  get claude() { return this.sesion.engine === 'claude'; }

  actualizarSesion(s: Session) {
    this.sesion = s;
    if (s.status === 'trabajando') this.e.enMarcha = true;
    else if (s.status === 'terminada') this.e.enMarcha = false;
  }

  private cambio() { if (this.vivo) this.onCambio(this); }
  private set(items: CItem[]) { this.e.items = items; }
  private hora(id: string) { this.e.horas[id] ??= Date.now(); }

  private fragmento(type: 'agentMessage' | 'reasoning' | 'userMessage', delta: string, fijo?: string) {
    const list = this.e.items;
    const cur = this.actual;
    if (!fijo && cur?.kind === type && list.some((it) => it.id === cur.id)) {
      this.set(list.map((it) => {
        if (it.id !== cur.id) return it;
        if (type === 'reasoning') return { ...it, summary: [(it.summary?.[0] ?? '') + delta] };
        if (type === 'userMessage') return { ...it, content: [{ type: 'text', text: (it.content?.[0]?.text ?? '') + delta }] };
        return { ...it, text: (it.text ?? '') + delta };
      }));
      return;
    }
    const id = fijo ?? `${type}-${Date.now()}-${list.length}`;
    if (fijo) {
      const at = list.findIndex((it) => it.id === id);
      if (at >= 0) {
        this.set(list.map((it, i) => (i !== at ? it : type === 'agentMessage' ? { ...it, text: (it.text ?? '') + delta } : { ...it, summary: [(it.summary?.[0] ?? '') + delta] })));
        return;
      }
    }
    if (!fijo) this.actual = { kind: type, id };
    this.hora(id);
    const item: CItem = type === 'reasoning' ? { id, type, summary: [delta] } : type === 'userMessage' ? { id, type, content: [{ type: 'text', text: delta }] } : { id, type, text: delta };
    this.set([...list, item]);
  }

  private anadirPendiente(p: Pendiente) {
    if (!this.e.pendientes.some((x) => x.requestId === p.requestId)) this.e.pendientes = [...this.e.pendientes, p];
  }

  /** Aplica un evento del núcleo. */
  aplicar(msg: any) {
    if ((msg.type === 'control_request' && this.repetidas.has(String(msg.request_id))) || (msg.type === 'permission' && this.repetidas.has(String(msg.requestId)))) return;
    const e = this.e;
    switch (msg.type) {
      case 'stream_event': {
        e.enMarcha = true;
        const d = msg.event?.delta;
        if (d?.type === 'text_delta') this.fragmento('agentMessage', d.text, 'live');
        else if (d?.type === 'thinking_delta') this.fragmento('reasoning', d.thinking, 'live-think');
        break;
      }
      case 'assistant': {
        const usage = msg.message?.usage; const modelId = msg.message?.model;
        if (this.claude && typeof modelId === 'string' && typeof usage?.input_tokens === 'number') {
          const used = usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
          this.ultimoContexto = { model: modelId, used };
          const size = this.ventanas[modelId];
          e.contexto = size ? Math.max(0, 1 - used / size) : e.contexto;
          if (size) { e.tokens = { usados: used, total: size }; e.tokensAt = Date.now(); }
        }
        const fresh = assistantItems(msg.message);
        fresh.forEach((it) => this.hora(it.id));
        this.set([...e.items.filter((it) => !it.id.startsWith('live') && !fresh.some((f) => f.id === it.id)), ...fresh]);
        break;
      }
      case 'user': this.set(applyResults(e.items, msg.message, this.declinadas)); break;
      case 'control_request': this.anadirPendiente(claudeAsk(msg)); break;
      case 'result': {
        for (const [id, m] of Object.entries(msg.modelUsage ?? {})) {
          const size = (m as { contextWindow?: number })?.contextWindow;
          if (typeof size === 'number' && size > 0) this.ventanas[id] = size;
        }
        const last = this.ultimoContexto;
        if (last && this.ventanas[last.model]) { e.contexto = Math.max(0, 1 - last.used / this.ventanas[last.model]); e.tokens = { usados: last.used, total: this.ventanas[last.model] }; e.tokensAt = Date.now(); }
        if (msg.is_error && typeof msg.result === 'string' && msg.result.toLowerCase().includes('prompt is too long')) e.contexto = 0;
        e.enMarcha = false;
        this.set(e.items.filter((it) => !it.id.startsWith('live')));
        const ok = !msg.is_error && (!msg.subtype || msg.subtype === 'success');
        if (!e.pausa && !ok) e.error = msg.result || `la sesión terminó con error (${msg.subtype})`;
        this.onFin?.(this, ok);
        break;
      }
      case 'system': if (msg.model) e.modelo = msg.model; break;
      case 'replay':
        // El proveedor repite su historial; los mensajes propios aún sin
        // confirmar no están en él y se vuelven a poner al terminar.
        this.locales = [...this.locales, ...e.items.filter((it) => it.id.startsWith('local-') && !this.locales.some((l) => l.id === it.id))];
        this.ultimoContexto = null; e.contexto = null; e.tokens = null; e.tokensAt = null;
        this.reproduciendo = true; this.actual = null; this.set([]); break;
      case 'ready':
        if (this.locales.length) { this.set(mergeLateHistory(e.items, this.locales, (it) => userMessageParts(it.content).text)); this.locales = []; }
        this.reproduciendo = false; this.actual = null; e.arrancando = false;
        if (msg.model) e.modelo = msg.model;
        if (typeof msg.running === 'boolean') e.enMarcha = msg.running;
        break;
      case 'update': {
        const u = msg.update ?? {};
        if (!this.reproduciendo && ['agent_message_chunk', 'agent_thought_chunk', 'tool_call', 'tool_call_update'].includes(u.sessionUpdate)) e.enMarcha = true;
        switch (u.sessionUpdate) {
          case 'agent_message_chunk': if (u.content?.type === 'text') this.fragmento('agentMessage', u.content.text); break;
          case 'agent_thought_chunk': if (u.content?.type === 'text') this.fragmento('reasoning', u.content.text); break;
          case 'usage_update':
            if (!this.reproduciendo && typeof u.size === 'number' && Number.isFinite(u.size) && u.size > 0 && typeof u.used === 'number' && Number.isFinite(u.used) && u.used >= 0) {
              e.contexto = Math.max(0, 1 - u.used / u.size);
              e.tokens = { usados: u.used, total: u.size };
              e.tokensAt = Date.now();
            }
            break;
          case 'user_message_chunk': if (this.reproduciendo && u.content?.type === 'text') this.fragmento('userMessage', u.content.text); break;
          case 'tool_call': this.actual = null; this.hora(u.toolCallId); this.set([...e.items.filter((it) => it.id !== u.toolCallId), acpTool(u)]); break;
          case 'tool_call_update':
            this.set(e.items.map((it) => {
              if (it.id !== u.toolCallId) return it;
              const status = this.declinadas.has(it.id) && u.status === 'failed' ? 'declined' : (ACP_STATUS[u.status] ?? it.status);
              const output = acpOutput(u); const paths = acpPaths(u);
              return {
                ...it, status,
                ...(it.type === 'commandExecution' && output ? { aggregatedOutput: output } : {}),
                ...(it.type === 'commandExecution' && status === 'completed' ? { exitCode: 0 } : {}),
                ...(it.type === 'fileChange' && paths.length ? { changes: paths.map((path) => ({ path, kind: { type: 'update' } })) } : {}),
                ...(it.type === 'mcpToolCall' && u.title ? { tool: u.title } : {}),
              };
            }));
            break;
          case 'plan':
            this.actual = null; this.hora('plan');
            this.set([...e.items.filter((it) => it.id !== 'plan'), { id: 'plan', type: 'plan', text: (u.entries ?? []).map((x: any) => `${x.status === 'completed' ? '✓' : x.status === 'in_progress' ? '›' : '·'} ${x.content}`).join('\n') }]);
            break;
        }
        break;
      }
      case 'policy_denied': e.error = `${msg.origin}: ${msg.reason}`; break;
      case 'permission': this.anadirPendiente(acpAsk(msg)); break;
      case 'auto_approved': {
        const call = msg.toolCall as { title?: string; kind?: string } | undefined;
        const input = msg.input as { file_path?: string; path?: string; command?: string } | undefined;
        const what = call ? call.title ?? call.kind ?? 'acción' : `${msg.tool ?? 'herramienta'}${input?.file_path ?? input?.path ? ` · ${input?.file_path ?? input?.path}` : input?.command ? ` · ${input.command.slice(0, 120)}` : ''}`;
        e.autoaprobadas = [...e.autoaprobadas.slice(-19), `Aprobado automáticamente: ${what}`];
        break;
      }
      case 'turn_end':
        e.enMarcha = false; this.actual = null;
        if (msg.stopReason && msg.stopReason !== 'end_turn' && msg.stopReason !== 'cancelled') e.error = `el turno terminó: ${msg.stopReason}`;
        this.onFin?.(this, msg.stopReason === 'end_turn');
        break;
      case 'error': e.enMarcha = false; e.arrancando = false; e.error = msg.message; break;
      case 'paused': e.pausa = msg.reason; e.pendientes = []; e.error = null; e.arrancando = false; e.enMarcha = false; break;
      case 'exit':
        e.arrancando = false;
        if (e.enMarcha) e.error = 'el proceso del agente terminó; se reanudará al enviar otro mensaje';
        e.enMarcha = false; e.pendientes = [];
        break;
      default: return;
    }
    this.cambio();
  }

  /** Empieza a escuchar, recupera lo pendiente y carga el historial. */
  async montar() {
    // El diario global cubre el alta asíncrona de este listener. Durante el
    // alta no aplicamos deltas: se reproducen una sola vez al tomar la copia.
    let escuchando = false;
    const off = await listen<SessionEvent>('session', ({ payload }) => { if (escuchando && payload.id === this.id) this.aplicar(payload.msg); });
    if (!this.vivo) { off(); return; }
    this.apagar.push(off);
    for (const msg of permissionJournal.pending(this.id)) {
      const p = msg.type === 'control_request' ? claudeAsk(msg) : acpAsk(msg);
      this.repetidas.add(p.requestId); this.anadirPendiente(p);
    }
    void sessions.pendingPermissions(this.id).then((list) => {
      if (!this.vivo || !Array.isArray(list)) return;
      for (const msg of list) { const p = msg.type === 'permission' ? acpAsk(msg) : claudeAsk(msg); this.repetidas.add(p.requestId); this.anadirPendiente(p); }
      this.cambio();
    }, () => {});
    streamJournal.attach(this.id).forEach((msg) => this.aplicar(msg));
    escuchando = true;
    if (streamJournal.hasGap(this.id)) this.e.error = 'El fragmento en curso está incompleto: se alcanzó el límite del búfer. El historial confirmado se conserva.';
    if (!this.claude && this.sesion.providerSession) this.e.arrancando = true;
    const antes = new Set(this.e.items.map((it) => it.id));
    try {
      const h = await sessions.history(this.id);
      if (this.claude) {
        const { items, horas } = historyItems(h);
        Object.assign(this.e.horas, horas);
        this.set(mergeLateHistory(items, this.e.items.filter((it) => it.id.startsWith('live') || !antes.has(it.id)), (it) => userMessageParts(it.content).text));
      }
    } catch (err) { this.e.arrancando = false; this.e.error = String(err); }
    this.cambio();
  }

  desmontar() {
    this.vivo = false;
    streamJournal.detach(this.id);
    this.apagar.forEach((f) => f());
  }

  async enviarConBloques(texto: string, esfuerzo: string | null, tarea: number | null, adjuntos: ChatAttachment[] = [], blocks: import('../ipc').MessageBlock[] | null = null) {
    return this.enviar(texto, esfuerzo, tarea, adjuntos, blocks);
  }

  /** Envía un mensaje propio; se pinta al momento y se retira si falla (F12). */
  async enviar(texto: string, esfuerzo: string | null, tarea: number | null, adjuntos: ChatAttachment[] = [], blocks?: import('../ipc').MessageBlock[] | null) {
    const id = localMessageId();
    this.hora(id);
    this.e.envios[id] = 'sending';
    this.set([...this.e.items, { id, type: 'userMessage', content: [{ type: 'text', text: attachmentEcho(texto, adjuntos) }] }]);
    this.e.error = null; this.e.enMarcha = true;
    this.cambio();
    try {
      await sessions.send(this.id, texto, this.claude ? esfuerzo : null, tarea, adjuntos, this.sesion.engine, blocks ?? null);
      delete this.e.envios[id];
    } catch (err) {
      this.e.envios[id] = 'failed';
      this.e.enMarcha = false;
      this.e.error = String(err);
    }
    this.cambio();
  }

  descartarEnvio(id: string) { delete this.e.envios[id]; this.set(withoutMessage(this.e.items, id)); this.cambio(); }

  async responder(requestId: string, decision: Decision) {
    const p = this.e.pendientes.find((x) => x.requestId === requestId);
    if (!p) return;
    p.estado = 'requesting'; this.cambio();
    try {
      await sessions.respond(requestId, decision);
      if (decision === 'decline' || decision === 'cancel') { if (p.toolUseId) this.declinadas.add(p.toolUseId); }
      this.e.pendientes = this.e.pendientes.filter((x) => x.requestId !== requestId);
      permissionJournal.resolved(requestId);
    } catch (err) {
      if (isTerminalResponseError(err)) { this.e.pendientes = this.e.pendientes.filter((x) => x.requestId !== requestId); permissionJournal.resolved(requestId); }
      else p.estado = 'pending';
      this.e.error = String(err);
    }
    this.cambio();
  }

  interrumpir() { return sessions.interrupt(this.id).catch((err) => { this.e.error = String(err); this.cambio(); }); }
}
