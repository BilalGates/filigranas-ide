// Referencias en línea del compositor. Cada adjunto, archivo o cita del
// borrador ocupa un token visible en el texto («[Imagen 1]»), en la posición
// del cursor donde se añadió. El token y la ficha de arriba son la misma cosa:
// quitar uno quita el otro. Al enviar, cada token se sustituye por una
// referencia explícita (nombre o ruta) en su sitio. Lógica pura, sin DOM.

import type { ChatAttachment, MessageBlock } from './ipc.ts';

export type RefKind = 'image' | 'file' | 'ref' | 'link' | 'quote';

/** Lo que el compositor necesita saber de una ficha para referenciarla. */
export type RefChip = {
  kind?: RefKind; ref?: number; label: string; full?: string; sel?: string; icon?: string;
  attachment?: { kind: string; name?: string; url?: string }; quote?: { who: string; time?: string; text: string };
};

const LABEL: Record<RefKind, string> = { image: 'Imagen', file: 'Archivo', ref: 'Ref', link: 'Enlace', quote: 'Cita' };
const KIND_OF: Record<string, RefKind> = Object.fromEntries(Object.entries(LABEL).map(([k, v]) => [v, k as RefKind]));
const IMAGE = /\.(png|jpe?g|webp|gif)$/i;

/** Tokens del borrador: «[Imagen 1]». */
export const TOKEN = /\[(Imagen|Archivo|Ref|Enlace|Cita) (\d+)\]/g;
/** Tokens ya enviados: «[Imagen 1: captura.png]». */
export const SENT_TOKEN = /\[(Imagen|Archivo|Ref|Enlace|Cita) (\d+)(?:: ([^\]\n]*))?\]/g;

/** Tipo de una ficha según lo que contiene. */
export function kindOf(c: RefChip): RefKind {
  if (c.kind) return c.kind;
  if (c.quote) return 'quote';
  if (c.attachment) return c.attachment.kind === 'link' ? 'link' : IMAGE.test(c.attachment.name ?? c.label) ? 'image' : 'file';
  if (c.sel || c.icon === 'diff' || c.icon === 'studio' || c.icon === 'brain') return 'ref';
  if (c.icon === 'globe' || /^https?:\/\//i.test(c.full ?? c.label)) return 'link';
  return 'file';
}

export const tokenOf = (c: RefChip) => `[${LABEL[kindOf(c)]} ${c.ref}]`;

/** Asigna tipo y número a una ficha nueva: el siguiente libre de su tipo. */
export function numberChip<C extends RefChip>(chips: readonly RefChip[], chip: C): C & { kind: RefKind; ref: number } {
  const kind = kindOf(chip);
  const ref = 1 + chips.filter((c) => c.ref != null && kindOf(c) === kind).reduce((n, c) => Math.max(n, c.ref!), 0);
  return { ...chip, kind, ref };
}

/** Inserta un token en el cursor, separado por espacios del texto vecino. */
export function insertToken(text: string, caret: number, token: string) {
  const at = Math.max(0, Math.min(caret, text.length));
  const before = text.slice(0, at), after = text.slice(at);
  const pre = before && !/\s$/.test(before) ? ' ' : '';
  const post = !after || !/^\s/.test(after) ? ' ' : '';
  const value = before + pre + token + post + after;
  return { text: value, caret: before.length + pre.length + token.length + (post.length || 1) };
}

/** Quita un token y el espacio que lo separaba del texto. */
export function removeToken(text: string, token: string) {
  let out = text;
  for (let at = out.indexOf(token); at >= 0; at = out.indexOf(token)) {
    let start = at, end = at + token.length;
    if (out[end] === ' ') end++;
    else if (start > 0 && out[start - 1] === ' ') start--;
    out = out.slice(0, start) + out.slice(end);
  }
  return out;
}

/** Tramos de token válidos (con ficha) en un texto. */
export function tokenSpans(text: string, chips: readonly RefChip[]) {
  const valid = new Set(chips.filter((c) => c.ref != null).map(tokenOf));
  const spans: { start: number; end: number; token: string }[] = [];
  for (const m of text.matchAll(TOKEN)) if (valid.has(m[0])) spans.push({ start: m.index!, end: m.index! + m[0].length, token: m[0] });
  return spans;
}

/**
 * Borrado atómico: Retroceso o Supr junto a (o dentro de) un token lo quita
 * entero. `null` si la tecla debe comportarse como siempre.
 */
export function deleteTokenAt(text: string, start: number, end: number, dir: 'back' | 'forward', chips: readonly RefChip[]) {
  if (start !== end) {
    // Una selección que corta un token se amplía para no dejar restos.
    const cut = tokenSpans(text, chips).filter((s) => s.start < end && s.end > start && (s.start < start || s.end > end));
    if (!cut.length) return null;
    const a = Math.min(start, ...cut.map((s) => s.start)), b = Math.max(end, ...cut.map((s) => s.end));
    return { text: text.slice(0, a) + text.slice(b), caret: a };
  }
  const hit = tokenSpans(text, chips).find((s) => dir === 'back' ? s.start < start && start <= s.end : s.start <= start && start < s.end);
  if (!hit) return null;
  return { text: text.slice(0, hit.start) + text.slice(hit.end), caret: hit.start };
}

/** Fichas numeradas cuyo token ya no está en el texto (se quitan con él). */
export function orphanChips<C extends RefChip>(text: string, chips: readonly C[]): C[] {
  return chips.filter((c) => c.ref != null && !text.includes(tokenOf(c)));
}

/** Nombre de archivo sin repetir dentro del mismo mensaje: «image.png» → «image-2.png». */
export function uniqueName(name: string, taken: readonly string[]) {
  if (!taken.includes(name)) return name;
  const dot = name.lastIndexOf('.'), base = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
  for (let n = 2; ; n++) if (!taken.includes(`${base}-${n}${ext}`)) return `${base}-${n}${ext}`;
}

/** Texto final de una cita, con cada línea citada. */
const quoted = (t: string) => t.trim().split('\n').map((l) => `> ${l}`).join('\n');

/**
 * Mensaje que recibe el agente: cada token pasa a ser una referencia explícita
 * en su sitio («[Imagen 1: captura.png]», «[Archivo 2: src/main.ts]») y los
 * archivos subidos se ordenan por su primera aparición. El backend añade al
 * final la ruta local de cada archivo por su nombre, único en el mensaje.
 */
export function composeOutgoing<C extends RefChip>(draft: string, chips: readonly C[]) {
  const order = (c: C) => { const at = c.ref != null ? draft.indexOf(tokenOf(c)) : -1; return at < 0 ? Infinity : at; };
  const files = chips.filter((c) => c.attachment).map((c, i) => ({ c, i })).sort((a, b) => order(a.c) - order(b.c) || a.i - b.i).map((x) => x.c);
  const replace = new Map<string, string>();
  for (const c of files) {
    if (c.ref == null) continue;
    const label = c.attachment!.kind === 'link' ? c.attachment!.url ?? c.label : c.attachment!.name ?? c.label;
    replace.set(tokenOf(c), `[${LABEL[kindOf(c)]} ${c.ref}: ${label.replace(/[\]\n]/g, ' ')}]`);
  }
  const refs: string[] = [], quotes: string[] = [];
  for (const c of chips) {
    if (c.attachment) continue;
    const inline = c.ref != null && draft.includes(tokenOf(c));
    const where = (c.full ?? c.label).replace(/[\]\n]/g, ' ');
    if (c.quote) {
      const head = `[${LABEL.quote} ${c.ref ?? quotes.length + 1}] ${c.quote.who}${c.quote.time ? ` · ${c.quote.time}` : ''}`;
      quotes.push(`- ${head}:\n${quoted(c.quote.text)}`);
      continue;
    }
    if (inline) replace.set(tokenOf(c), `[${LABEL[kindOf(c)]} ${c.ref}: ${where}]`);
    if (c.sel) refs.push(`- ${inline ? `[${LABEL[kindOf(c)]} ${c.ref}] ` : ''}${c.full ?? c.label}:\n\n\`\`\`\n${c.sel}\n\`\`\``);
    else if (!inline) refs.push(`- ${c.full ?? c.label}`);
  }
  let text = draft.replace(TOKEN, (t) => replace.get(t) ?? t).trim();
  if (quotes.length) text += `${text ? '\n\n' : ''}Citas:\n${quotes.join('\n')}`;
  if (refs.length) text += `${text ? '\n\n' : ''}Referencias:\n${refs.join('\n')}`;
  return { text, attachments: files.map((c) => c.attachment as NonNullable<C['attachment']>) };
}

/** Conserva los anclajes inline también en el payload nativo, no solo en el texto. */
export function composeOrderedOutgoing<C extends RefChip & { attachment?: ChatAttachment }>(draft: string, chips: readonly C[]) {
  const outgoing = composeOutgoing(draft, chips);
  if (!outgoing.attachments.length) return { ...outgoing, blocks: undefined };
  const blocks: MessageBlock[] = [];
  const emitted = new Set<C>();
  let last = 0;
  for (const match of outgoing.text.matchAll(SENT_TOKEN)) {
    const chip = chips.find(c => c.attachment && c.ref === Number(match[2]) && LABEL[kindOf(c)] === match[1]);
    if (!chip || emitted.has(chip)) continue;
    const end = match.index! + match[0].length;
    if (end > last) blocks.push({ kind: 'text', text: outgoing.text.slice(last, end) });
    blocks.push({ ...chip.attachment! });
    emitted.add(chip);
    last = end;
  }
  if (last < outgoing.text.length) blocks.push({ kind: 'text', text: outgoing.text.slice(last) });
  // Las fichas históricas sin anclaje conservan su posición al final.
  for (const attachment of outgoing.attachments) {
    if (!chips.some(c => emitted.has(c) && c.attachment === attachment)) blocks.push({ ...attachment });
  }
  return { ...outgoing, blocks };
}

/** Separa del mensaje enviado los bloques de citas y referencias del final. */
export function splitRefBlocks(text: string) {
  const at = text.search(/\n\n(?:Citas|Referencias):\n/);
  const head = /^(?:Citas|Referencias):\n/.test(text) ? 0 : at;
  if (head < 0) return { text, quotes: [] as { head: string; body: string }[], refs: '' };
  const main = text.slice(0, head).trimEnd(), tail = text.slice(head).replace(/^\n+/, '');
  const quotes: { head: string; body: string }[] = [];
  let refs = '';
  for (const block of tail.split(/\n\n(?=(?:Citas|Referencias):\n)/)) {
    if (block.startsWith('Referencias:\n')) { refs = block.slice('Referencias:\n'.length); continue; }
    for (const item of block.slice('Citas:\n'.length).split(/\n(?=- )/)) {
      const m = /^- (.*?):\n([\s\S]*)$/.exec(item);
      if (m) quotes.push({ head: m[1], body: m[2].split('\n').map((l) => l.replace(/^> ?/, '')).join('\n') });
    }
  }
  return { text: main, quotes, refs };
}

/** Trozos de un mensaje enviado: texto y tokens de referencia, para pintarlos como fichas. */
export function sentPieces(text: string) {
  const out: ({ text: string } | { kind: RefKind; n: number; label: string; detail: string })[] = [];
  let last = 0;
  for (const m of text.matchAll(SENT_TOKEN)) {
    if (m.index! > last) out.push({ text: text.slice(last, m.index) });
    out.push({ kind: KIND_OF[m[1]], n: Number(m[2]), label: `${m[1]} ${m[2]}`, detail: m[3] ?? '' });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}
