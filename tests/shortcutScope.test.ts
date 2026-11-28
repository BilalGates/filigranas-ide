import test from 'node:test';
import assert from 'node:assert/strict';
import { foreignDialogOwnsKeys } from '../src/shortcutScope.ts';

// Árbol mínimo con closest/contains para modelar el DOM sin navegador.
type Node = { tag: string; parent: Node | null; attrs: Record<string, string>; cls: string[] };
const node = (tag: string, parent: Node | null, attrs: Record<string, string> = {}, cls: string[] = []): Node => ({ tag, parent, attrs, cls });
const matches = (n: Node, selector: string) => selector.split(',').map((s) => s.trim()).some((s) =>
  s === '[role="dialog"]' ? n.attrs.role === 'dialog'
    : s === '[aria-modal="true"]' ? n.attrs['aria-modal'] === 'true'
      : s.startsWith('.') ? n.cls.includes(s.slice(1))
        : /^[a-z]+$/.test(s) ? n.tag === s : false);
const el = (n: Node | null): any => n && ({
  n,
  closest: (sel: string) => { for (let c: Node | null = n; c; c = c.parent) if (matches(c, sel)) return el(c); return null; },
  contains: (other: any) => { for (let c: Node | null = other?.n ?? null; c; c = c.parent) if (c === n) return true; return false; },
});
const all: Node[] = [];
const add = (...a: Parameters<typeof node>) => { const n = node(...a); all.push(n); return n; };
const root = { querySelectorAll: (sel: string) => all.filter((n) => matches(n, sel)).map(el) };

const body = add('body', null);
const chatCell = add('div', body, {}, ['ws-cell']);
const log = add('div', chatCell, {}, ['co-log']);
const lightbox = add('div', chatCell, { role: 'dialog' });
const toolCell = add('div', body, {}, ['ws-cell']);
const inspector = add('aside', toolCell, { role: 'dialog' });

test('F42: sin diálogos ajenos el atajo de la conversación activa sigue disponible', () => {
  assert.equal(foreignDialogOwnsKeys(el(body), el(log), root), false);
  assert.equal(foreignDialogOwnsKeys(el(log), el(log), root), false);
  // Un diálogo propio de la conversación (ampliación de adjunto) no la bloquea.
  assert.equal(foreignDialogOwnsKeys(el(lightbox), el(log), root), false);
});

test('F42: el foco en un diálogo de otra herramienta no decide permisos del chat', () => {
  assert.equal(foreignDialogOwnsKeys(el(inspector), el(log), root), true);
});

test('F42: un diálogo modal abierto bloquea los atajos del chat de fondo', () => {
  const scrim = add('div', body, {}, ['tr-scrim']);
  const modal = add('div', scrim, { role: 'dialog', 'aria-modal': 'true' });
  const input = add('input', modal);
  try {
    assert.equal(foreignDialogOwnsKeys(el(input), el(log), root), true);
    // Aunque el foco haya vuelto al cuerpo, el modal sigue siendo el contexto de teclado.
    assert.equal(foreignDialogOwnsKeys(el(body), el(log), root), true);
  } finally {
    all.splice(all.indexOf(modal), 1);
  }
  assert.equal(foreignDialogOwnsKeys(el(body), el(log), root), false);
});

test('F42: un campo editable de otra celda no decide permisos; el compositor propio sí', () => {
  const comment = add('textarea', toolCell);
  const composer = add('textarea', chatCell);
  assert.equal(foreignDialogOwnsKeys(el(comment), el(log), root), true);
  assert.equal(foreignDialogOwnsKeys(el(composer), el(log), root), false);
});

test('F42: sin conversación montada no hay destinatario para el atajo', () => {
  assert.equal(foreignDialogOwnsKeys(el(body), null, root), true);
});
