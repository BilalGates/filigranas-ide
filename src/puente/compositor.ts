// Compositor con referencias en línea. Cada adjunto (imagen, archivo, cita,
// selección…) aparece arriba como ficha y en el texto como token («[Imagen 1]»)
// en la posición del cursor. El textarea sigue siendo nativo (IME, deshacer,
// accesibilidad); una capa espejo detrás pinta cada token como una ficha.
import { deleteTokenAt, insertToken, numberChip, orphanChips, removeToken, sentPieces, splitRefBlocks, tokenOf, tokenSpans, uniqueName, type RefChip } from '../composerRefs.ts';
import { trasPintar } from './ciclo.ts';

type Ficha = RefChip & { isNew?: boolean; preview?: string; bytes?: number; [k: string]: unknown };

declare const ICONS: Record<string, string>;

const COMPOSITOR = 'textarea[data-panel-id="composer"], textarea#composer';
const chipsDe = (sid: string): Ficha[] => S.chipsBy[sid] ?? [];

/** Sesión del panel donde vive un elemento; fuera de paneles, la actual. */
function sesionDe(el: Element): string {
  return el.closest<HTMLElement>('[data-chat-panel]')?.dataset.chatSession || S.session;
}

/** Textarea del compositor de una sesión, si está pintado. */
function compositorDe(sid: string): HTMLTextAreaElement | null {
  const activo = document.querySelector<HTMLTextAreaElement>('#composer');
  if (activo && sesionDe(activo) === sid) return activo;
  return [...document.querySelectorAll<HTMLTextAreaElement>(COMPOSITOR)].find((ta) => sesionDe(ta) === sid) ?? null;
}

const cursor: Record<string, number> = {};
function cursorDe(sid: string): number {
  const draft = String(S.drafts[sid] ?? '');
  const ta = compositorDe(sid);
  if (ta && ta.value === draft) return ta.selectionStart;
  const guardado = cursor[sid];
  return guardado != null && guardado <= draft.length ? guardado : draft.length;
}

let colocar: { sid: string; pos: number } | null = null;

/**
 * Añade una ficha al borrador de `sid` y su token en el cursor (o en `at`).
 * Los archivos con el mismo nombre se renombran para que el agente los distinga.
 */
export function adjuntarFicha(sid: string, chip: Ficha, at?: number, pintar = true) {
  const chips = chipsDe(sid);
  let ficha = chip;
  if (chip.attachment?.name && chip.attachment.kind === 'file') {
    const nombre = uniqueName(chip.attachment.name, chips.flatMap((c) => c.attachment?.name ? [c.attachment.name] : []));
    if (nombre !== chip.attachment.name) ficha = { ...chip, label: nombre, attachment: { ...chip.attachment, name: nombre } };
  }
  const numerada = { ...numberChip(chips, ficha), isNew: true };
  const { text, caret } = insertToken(String(S.drafts[sid] ?? ''), at ?? cursorDe(sid), tokenOf(numerada));
  S.drafts[sid] = text; cursor[sid] = caret;
  S.chipsBy[sid] = [...chips, numerada];
  S.sugg[sid] = null; S.sendErr[sid] = false;
  if (sid === S.session) { S._focus = '#composer'; colocar = { sid, pos: caret }; }
  if (pintar) { render(); numerada.isNew = false; }
  return numerada;
}

/** Quita fichas y sus tokens; ofrece deshacer. */
function quitarFichas(sid: string, quitar: Ficha[], antes: string, despues: string) {
  if (!quitar.length) return;
  const previas = chipsDe(sid);
  S.chipsBy[sid] = previas.filter((c) => !quitar.includes(c));
  S.drafts[sid] = despues;
  const nombre = quitar.length === 1 ? `«${quitar[0].label}»` : `${quitar.length} adjuntos`;
  toast(`${nombre} quitado del mensaje`, (() => {
    S.drafts[sid] = antes; S.chipsBy[sid] = previas;
    if (sid === S.session) { S._focus = '#composer'; colocar = { sid, pos: antes.length }; }
    render();
  }) as any);
}

// ── Capa espejo: los tokens se ven como fichas dentro del texto ─────────

const COPIAR = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariantNumeric', 'letterSpacing', 'wordSpacing', 'lineHeight', 'textIndent', 'tabSize',
  'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'textTransform'] as const;

function pintarEspejo(ta: HTMLTextAreaElement) {
  const wrap = ta.parentElement; if (!wrap) return;
  const sid = sesionDe(ta);
  let espejo = wrap.querySelector<HTMLElement>(':scope > .ta-refs');
  const tramos = tokenSpans(ta.value, chipsDe(sid));
  ta.classList.toggle('has-refs', tramos.length > 0);
  if (!tramos.length) { espejo?.remove(); return; }
  if (!espejo) {
    espejo = document.createElement('div');
    espejo.className = 'ta-refs'; espejo.setAttribute('aria-hidden', 'true');
    wrap.insertBefore(espejo, ta);
  }
  const cs = getComputedStyle(ta);
  for (const k of COPIAR) espejo.style[k] = cs[k];
  Object.assign(espejo.style, { left: `${ta.offsetLeft}px`, top: `${ta.offsetTop}px`, width: `${ta.clientWidth + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth)}px`, height: `${ta.offsetHeight}px` });
  const chips = chipsDe(sid);
  let html = '', ultimo = 0;
  for (const t of tramos) {
    const c = chips.find((x) => tokenOf(x) === t.token);
    html += esc(ta.value.slice(ultimo, t.start)) + `<mark class="ta-tok" data-kind="${c?.kind ?? 'file'}">${esc(t.token)}</mark>`;
    ultimo = t.end;
  }
  // El espacio final mantiene la última línea vacía igual que en el textarea.
  espejo.innerHTML = html + esc(ta.value.slice(ultimo)) + ' ';
  espejo.scrollTop = ta.scrollTop;
}

const pintarEspejos = () => document.querySelectorAll<HTMLTextAreaElement>(COMPOSITOR).forEach(pintarEspejo);

/** Fichas de arriba: número del token y miniatura de las imágenes. */
function decorarFichas() {
  document.querySelectorAll<HTMLElement>('.composer .chips').forEach((fila) => {
    const chips = chipsDe(sesionDe(fila));
    fila.querySelectorAll<HTMLElement>(':scope > .chip').forEach((el, i) => {
      const c = chips[i]; if (!c) return;
      el.dataset.i = String(i);
      if (c.ref != null && !el.querySelector('.chip-tok')) {
        const tok = document.createElement('b'); tok.className = 'chip-tok'; tok.textContent = tokenOf(c).slice(1, -1);
        el.querySelector('span')?.before(tok);
      }
      if (c.preview && !el.querySelector('img')) {
        const img = document.createElement('img'); img.src = c.preview; img.alt = ''; img.className = 'attachment-preview';
        el.querySelector('svg')?.remove(); el.prepend(img); el.classList.add('has-thumb');
      }
      if (c.quote) el.title = `${c.quote.who}${c.quote.time ? ' · ' + c.quote.time : ''}\n${c.quote.text}`;
    });
  });
}

// ── Mensajes enviados: tokens como fichas y citas aparte ─────────────

const ICONO: Record<string, string> = { image: 'eye', file: 'file', ref: 'diff', link: 'globe', quote: 'quote' };

function textoConFichas(text: string) {
  return sentPieces(text).map((p) => 'text' in p ? esc(p.text)
    : `<span class="u-ref" data-kind="${p.kind}" title="${esc(p.detail || p.label)}">${icon(ICONO[p.kind] ?? 'file')}<b>${esc(p.label)}</b>${p.detail && p.kind !== 'quote' ? `<span>${esc(p.detail.split('/').pop())}</span>` : ''}</span>`).join('');
}

function turnoUsuario(b: any, i: number, s: any) {
  const key = `${s.id}-${i}`;
  const st = b.status === 'sending' ? 'Enviando…' : b.status === 'failed' ? 'No se pudo enviar' : b.status === 'queued' ? 'En cola para ' + (PROVIDERS[s.provider]?.name ?? s.provider) : (b.received ? 'Recibido' : '');
  const partes = splitRefBlocks(String(b.text ?? ''));
  const atts: string[] = b.att ?? [];
  const fichas = atts.length ? `<div class="u-atts">${atts.map((a) => {
    const tok = sentPieces(partes.text).find((p) => !('text' in p) && p.detail === a) as { label: string } | undefined;
    return `<span class="chip" title="${esc(a)}">${tok ? `<b class="chip-tok">${esc(tok.label)}</b>` : icon('file')}<span>${esc(a)}</span></span>`;
  }).join('')}</div>` : '';
  const citas = partes.quotes.map((q) => `<blockquote class="u-quote"><cite>${textoConFichas(q.head)}</cite>${esc(q.body)}</blockquote>`).join('');
  const refs = partes.refs ? `<details class="u-refs"><summary>Referencias</summary><pre>${esc(partes.refs)}</pre></details>` : '';
  return `<div class="turn u-turn" id="turn-${key}">
        ${fichas}${citas}
        ${partes.text ? `<div class="u-bubble">${textoConFichas(partes.text)}</div>` : ''}${refs}
        <div class="u-meta ${b.status === 'failed' ? 'err' : ''}">${st ? `<span>${st}</span><span>·</span>` : ''}<span class="num">${esc(b.time)}</span>${botonCitar}</div></div>`;
}

const botonCitar = `<button class="ib turn-quote" data-act="quote" aria-label="Citar este mensaje en el compositor" title="Citar en el compositor">${'<svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 9.5c0-3 1.5-5 4-5.5M3 9.5h3v3.5H3zM9 9.5c0-3 1.5-5 4-5.5M9 9.5h3v3.5H9z"/></svg>'}</button>`;

/** Cita la selección dentro del turno o, sin selección, el mensaje entero. */
function citar(el: HTMLElement) {
  const turno = el.closest<HTMLElement>('.turn'); if (!turno) return;
  const sid = sesionDe(turno);
  const seleccion = getSelection();
  let texto = seleccion && !seleccion.isCollapsed && turno.contains(seleccion.anchorNode) ? String(seleccion).trim() : '';
  if (!texto) {
    const cuerpo = turno.classList.contains('u-turn')
      ? [...turno.querySelectorAll<HTMLElement>('.u-bubble, .u-quote')]
      : [...turno.querySelectorAll<HTMLElement>('.a-body > :not(.tools):not(.summary-tag):not(.stream-caret)')];
    texto = cuerpo.map((n) => n.innerText.trim()).filter(Boolean).join('\n\n');
  }
  if (!texto) { toast('Este mensaje no tiene texto que citar'); return; }
  if (texto.length > 2000) texto = texto.slice(0, 2000).trimEnd() + '…';
  const who = turno.classList.contains('u-turn') ? 'Tú' : turno.querySelector('.a-head b')?.textContent?.trim() || 'Agente';
  const time = turno.querySelector('.u-meta .num, .a-head .num')?.textContent?.trim() || '';
  const resumen = texto.replace(/\s+/g, ' ');
  adjuntarFicha(sid, { label: resumen.length > 48 ? resumen.slice(0, 47) + '…' : resumen, icon: 'quote', kind: 'quote', quote: { who, time, text: texto } });
}

export function montarCompositor() {
  ICONS.quote ??= '<path d="M3 9.5c0-3 1.5-5 4-5.5M3 9.5h3v3.5H3zM9 9.5c0-3 1.5-5 4-5.5M9 9.5h3v3.5H9z"/>';

  // Toda ficha nueva entra por aquí: @, selección del editor, hunks, Studio, navegador…
  window.addChip = (c: Ficha) => {
    const sid = S.session; if (!sid) return;
    adjuntarFicha(sid, c, undefined, false);
    if (window.narrow?.()) { S.lens.open = false; S.lens.objectMode = false; }
    render(); chipsDe(sid).forEach((x) => { x.isNew = false; });
  };
  // @consulta: el token ocupa el sitio de la mención.
  window.pickMention = (x: { chip: Ficha }) => {
    const sid = S.session; const ta = compositorDe(sid); S.menu = null;
    const draft = String(S.drafts[sid] ?? ''); const fin = ta && ta.value === draft ? ta.selectionStart : draft.length;
    const m = /(^|\s)@[^\s@]*$/.exec(draft.slice(0, fin));
    const inicio = m ? m.index + m[1].length : fin;
    S.drafts[sid] = draft.slice(0, inicio) + draft.slice(fin);
    adjuntarFicha(sid, x.chip, inicio);
  };
  // Quitar la ficha quita su token.
  ACT.rmchip = (el) => {
    const sid = sesionDe(el); const chips = chipsDe(sid); const c = chips[Number(el.dataset.i)]; if (!c) return;
    const antes = String(S.drafts[sid] ?? '');
    const despues = c.ref != null ? removeToken(antes, tokenOf(c)) : antes;
    S.chipsBy[sid] = chips.filter((x) => x !== c); S.drafts[sid] = despues;
    // El cursor queda donde estaba el token.
    const at = c.ref != null ? antes.indexOf(tokenOf(c)) : -1;
    cursor[sid] = at < 0 ? despues.length : Math.min(at, despues.length);
    if (sid === S.session) { S._focus = '#composer'; colocar = { sid, pos: cursor[sid] }; }
    render();
  };
  ACT.quote = (el) => citar(el);

  // Pulsar una ficha selecciona su token en el texto.
  document.addEventListener('click', (ev) => {
    const chip = (ev.target as Element).closest?.<HTMLElement>('.composer .chips > .chip');
    if (!chip || (ev.target as Element).closest('button')) return;
    const sid = sesionDe(chip); const c = chipsDe(sid)[Number(chip.dataset.i)]; const ta = compositorDe(sid);
    if (!c || c.ref == null || !ta) return;
    const at = ta.value.indexOf(tokenOf(c)); if (at < 0) return;
    ta.focus(); ta.setSelectionRange(at, at + tokenOf(c).length);
  });

  // Borrar un token lo quita entero (con su ficha).
  document.addEventListener('keydown', (ev) => {
    const ta = ev.target as HTMLTextAreaElement;
    if (!ta.matches?.(COMPOSITOR) || ev.isComposing || (ev.key !== 'Backspace' && ev.key !== 'Delete') || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    const sid = sesionDe(ta);
    const r = deleteTokenAt(ta.value, ta.selectionStart, ta.selectionEnd, ev.key === 'Backspace' ? 'back' : 'forward', chipsDe(sid));
    if (!r) return;
    ev.preventDefault();
    const antes = ta.value;
    ta.value = r.text; ta.setSelectionRange(r.caret, r.caret); cursor[sid] = r.caret;
    quitarFichas(sid, orphanChips(r.text, chipsDe(sid)), antes, r.text);
    colocar = { sid, pos: r.caret }; S._focus = '#composer';
    render();
  });

  // Si el usuario borra o corta un token a mano, su ficha se va con él.
  const previo = new WeakMap<HTMLTextAreaElement, string>();
  document.addEventListener('focusin', (ev) => { const ta = ev.target as HTMLTextAreaElement; if (ta.matches?.(COMPOSITOR)) previo.set(ta, ta.value); });
  document.addEventListener('input', (ev) => {
    const ta = ev.target as HTMLTextAreaElement; if (!ta.matches?.(COMPOSITOR)) return;
    const sid = sesionDe(ta); cursor[sid] = ta.selectionStart;
    const antes = previo.get(ta) ?? ta.value; previo.set(ta, ta.value);
    const huerfanas = (ev as InputEvent).isComposing ? [] : orphanChips(ta.value, chipsDe(sid));
    if (huerfanas.length) { quitarFichas(sid, huerfanas, antes, ta.value); return; }
    pintarEspejo(ta);
  });
  const recordar = (ev: Event) => { const ta = ev.target as HTMLTextAreaElement; if (ta.matches?.(COMPOSITOR)) cursor[sesionDe(ta)] = ta.selectionStart; };
  for (const tipo of ['keyup', 'mouseup', 'focusout', 'select']) document.addEventListener(tipo, recordar, true);
  document.addEventListener('scroll', (ev) => {
    const ta = ev.target as HTMLTextAreaElement; if (!ta.matches?.(COMPOSITOR)) return;
    const espejo = ta.parentElement?.querySelector<HTMLElement>(':scope > .ta-refs'); if (espejo) espejo.scrollTop = ta.scrollTop;
  }, true);
  const autosize = window.autosize;
  if (typeof autosize === 'function') window.autosize = (ta: HTMLTextAreaElement) => { autosize(ta); if (ta.matches?.(COMPOSITOR)) pintarEspejo(ta); };
  window.addEventListener('resize', pintarEspejos);

  // Turnos: los propios con sus fichas y citas; ambos con «Citar».
  const bloque = window.renderBlock;
  window.renderBlock = (b: any, i: number, s: any) => {
    if (b.t === 'user') return turnoUsuario(b, i, s);
    const html = bloque(b, i, s);
    return b.t === 'agent' && !b.streaming ? html.replace('</div><div class="a-body">', `${botonCitar}</div><div class="a-body">`) : html;
  };

  trasPintar(() => {
    decorarFichas();
    pintarEspejos();
    if (colocar) {
      const { sid, pos } = colocar; colocar = null;
      const ta = compositorDe(sid);
      if (ta) { ta.setSelectionRange(pos, pos); pintarEspejo(ta); }
    }
  });
}
