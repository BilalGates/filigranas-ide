import assert from 'node:assert/strict';
import { test } from 'node:test';
import { composeOutgoing, deleteTokenAt, insertToken, numberChip, orphanChips, removeToken, sentPieces, splitRefBlocks, tokenOf, tokenSpans, uniqueName } from '../src/composerRefs.ts';

const png = (name = 'image.png') => ({ label: name, kind: 'image' as const, attachment: { kind: 'file', name, data: 'aGVsbG8=' } });

test('una captura pegada deja su token en el cursor, separado del texto', () => {
  const chip = numberChip([], png());
  assert.equal(tokenOf(chip), '[Imagen 1]');
  const r = insertToken('mira esto y dime', 9, tokenOf(chip));
  assert.equal(r.text, 'mira esto [Imagen 1] y dime');
  assert.equal(r.text.slice(r.caret), 'y dime');
  assert.deepEqual(insertToken('', 0, '[Imagen 1]'), { text: '[Imagen 1] ', caret: 11 });
});

test('la numeración es por tipo y no reutiliza números vivos', () => {
  const a = numberChip([], png());
  const b = numberChip([a], png('b.png'));
  const q = numberChip([a, b], { label: 'cita', quote: { who: 'Claude', text: 'hola' } });
  const f = numberChip([a, b, q], { label: 'main.ts', full: 'src/main.ts', icon: 'file' });
  assert.deepEqual([tokenOf(a), tokenOf(b), tokenOf(q), tokenOf(f)], ['[Imagen 1]', '[Imagen 2]', '[Cita 1]', '[Archivo 1]']);
  assert.equal(uniqueName('image.png', ['image.png']), 'image-2.png');
  assert.equal(uniqueName('image.png', ['image.png', 'image-2.png']), 'image-3.png');
  assert.equal(uniqueName('README', ['README']), 'README-2');
});

test('quitar la ficha quita su token y borrar el token deja la ficha huérfana', () => {
  assert.equal(removeToken('mira [Imagen 1] y dime', '[Imagen 1]'), 'mira y dime');
  assert.equal(removeToken('al final [Imagen 1]', '[Imagen 1]'), 'al final');
  const chips = [numberChip([], png())];
  assert.deepEqual(orphanChips('sin token', chips), chips);
  assert.deepEqual(orphanChips('con [Imagen 1]', chips), []);
});

test('Retroceso y Supr borran el token entero; el texto normal no se toca', () => {
  const chips = [numberChip([], png())];
  const t = 'mira [Imagen 1] y';
  assert.deepEqual(deleteTokenAt(t, 15, 15, 'back', chips), { text: 'mira  y', caret: 5 });
  assert.deepEqual(deleteTokenAt(t, 5, 5, 'forward', chips), { text: 'mira  y', caret: 5 });
  assert.deepEqual(deleteTokenAt(t, 9, 9, 'back', chips), { text: 'mira  y', caret: 5 });
  assert.equal(deleteTokenAt(t, 4, 4, 'back', chips), null);
  assert.equal(deleteTokenAt(t, 16, 16, 'back', chips), null);
  // Una selección que corta el token lo amplía; un token sin ficha es texto normal.
  assert.deepEqual(deleteTokenAt(t, 2, 8, 'back', chips), { text: 'mi y', caret: 2 });
  assert.equal(deleteTokenAt('[Imagen 9]', 10, 10, 'back', chips), null);
  assert.deepEqual(tokenSpans(t, chips), [{ start: 5, end: 15, token: '[Imagen 1]' }]);
});

test('al enviar, cada token es una referencia explícita en su sitio', () => {
  const a = numberChip([], png('captura.png'));
  const b = numberChip([a], png('image.png'));
  const f = numberChip([a, b], { label: 'main.ts', full: 'src/main.ts', icon: 'file' });
  const s = numberChip([a, b, f], { label: 'x.ts · selección', full: 'src/x.ts', icon: 'file', sel: 'let x = 1;' });
  const q = numberChip([a, b, f, s], { label: 'cita', quote: { who: 'Claude', time: '12:30', text: 'Línea uno\nLínea dos' } });
  const draft = `[Imagen 2] es el error y [Imagen 1] lo esperado; mira ${tokenOf(f)} y ${tokenOf(s)}. Sobre ${tokenOf(q)}: no estoy de acuerdo`;
  const out = composeOutgoing(draft, [a, b, f, s, q]);
  assert.equal(out.text, [
    '[Imagen 2: image.png] es el error y [Imagen 1: captura.png] lo esperado; mira [Archivo 1: src/main.ts] y [Ref 1: src/x.ts]. Sobre [Cita 1]: no estoy de acuerdo',
    '',
    'Citas:\n- [Cita 1] Claude · 12:30:\n> Línea uno\n> Línea dos',
    '',
    'Referencias:\n- [Ref 1] src/x.ts:\n\n```\nlet x = 1;\n```',
  ].join('\n'));
  // Los archivos viajan en el orden en que aparecen en el texto.
  assert.deepEqual(out.attachments.map((x) => x.name), ['image.png', 'captura.png']);
});

test('las fichas antiguas sin token siguen viajando como antes', () => {
  const out = composeOutgoing('hola', [{ label: 'main.ts', full: 'src/main.ts' }, { label: 'a.png', attachment: { kind: 'file', name: 'a.png' } }]);
  assert.equal(out.text, 'hola\n\nReferencias:\n- src/main.ts');
  assert.equal(out.attachments.length, 1);
  assert.deepEqual(composeOutgoing('   ', []), { text: '', attachments: [] });
});

test('el mensaje enviado se pinta con sus fichas y sus citas aparte', () => {
  const { text, quotes, refs } = splitRefBlocks('Sobre [Cita 1] y [Imagen 1: a.png]\n\nCitas:\n- [Cita 1] Claude · 12:30:\n> uno\n> dos\n\nReferencias:\n- src/x.ts');
  assert.equal(text, 'Sobre [Cita 1] y [Imagen 1: a.png]');
  assert.deepEqual(quotes, [{ head: '[Cita 1] Claude · 12:30', body: 'uno\ndos' }]);
  assert.equal(refs, '- src/x.ts');
  assert.deepEqual(sentPieces(text), [
    { text: 'Sobre ' }, { kind: 'quote', n: 1, label: 'Cita 1', detail: '' },
    { text: ' y ' }, { kind: 'image', n: 1, label: 'Imagen 1', detail: 'a.png' },
  ]);
  assert.deepEqual(splitRefBlocks('sin bloques'), { text: 'sin bloques', quotes: [], refs: '' });
});

test('bloques nativos siguen el orden inline, preservan saltos y no duplican imágenes referenciadas dos veces', async () => {
  const { composeOrderedOutgoing } = await import('../src/composerRefs.ts');
  const a = numberChip([], png('a.png'));
  const b = numberChip([a], png('b.png'));
  const outgoing = composeOrderedOutgoing('primero [Imagen 2]\n\ninstrucción B\n[Imagen 1]\ninstrucción A, compara con [Imagen 2]', [a, b]);
  assert.deepEqual(outgoing.blocks, [
    { kind: 'text', text: 'primero [Imagen 2: b.png]' }, b.attachment,
    { kind: 'text', text: '\n\ninstrucción B\n[Imagen 1: a.png]' }, a.attachment,
    { kind: 'text', text: '\ninstrucción A, compara con [Imagen 2: b.png]' },
  ]);
  assert.equal(outgoing.blocks?.filter(b => b.kind === 'text').map(b => b.text).join(''), outgoing.text);
  assert.equal(a.attachment.name, 'a.png');
  assert.equal(composeOrderedOutgoing('solo texto', []).blocks, undefined);
});
