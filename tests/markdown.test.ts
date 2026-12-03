import test from 'node:test';
import assert from 'node:assert/strict';
import { partesDeMarkdown, htmlDePartes, enLinea } from '../src/nucleo/markdown.ts';

test('jerarquía, listas anidadas, tareas, citas y tabla semánticas', () => {
  const html = htmlDePartes(partesDeMarkdown('# Uno\n## Dos\n### Tres\n\n- [x] Hecho\n  - Hijo\n- Padre\n\n> Cita **fuerte**\n>\n> Otro párrafo\n\n| Área | Estado |\n| :--- | ---: |\n| Chat | Listo |'));
  assert.match(html, /<h1>Uno<\/h1><h2>Dos<\/h2><h3>Tres<\/h3>/);
  assert.match(html, /Hecho<ul><li>Hijo<\/li><\/ul><\/li>/);
  assert.match(html, /aria-label="Completada"/);
  assert.match(html, /<blockquote><p>Cita <b>fuerte<\/b><\/p><p>Otro párrafo<\/p><\/blockquote>/);
  assert.match(html, /<th style="text-align:right" scope="col">Estado/);
  assert.match(html, /<td style="text-align:left">Chat/);
  assert.doesNotMatch(html, /<p><(?:ul|ol|div|blockquote)>/);
});

test('HTML del mensaje y protocolos activos permanecen inertes', () => {
  const html = htmlDePartes(partesDeMarkdown('<script>alert(1)</script>\n\n> <img src=x onerror=alert(1)>\n\n[x](javascript:alert) [x](data:text/html,test) [seguro](https://example.com/?a=1&b=2)\n\n```html\n<svg onload=alert(1)>\n```'));
  assert.doesNotMatch(html, /<(script|img|svg)\b|href="(?:javascript|data):/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /href="https:\/\/example.com\/\?a=1&amp;b=2"/);
  assert.equal(enLinea('`**literal** <x>`'), '<code>**literal** &lt;x&gt;</code>');
});

test('todos los prefijos incompletos de streaming producen HTML inerte y conservan el código final', () => {
  const md = '## Informe\n\n**incompleto** y [enlace](https://example.com)\n\n| A | B |\n| --- | --- |\n| <img src=x> | `a` |\n\n> Cita\n\n```ts\nconst x = "<script>";\n```';
  for (let i = 0; i <= md.length; i++) {
    assert.doesNotMatch(htmlDePartes(partesDeMarkdown(md.slice(0, i))), /<(?:script|img)\b/);
  }
  const partes = partesDeMarkdown(md);
  const codigo = partes.find((p) => 'code' in p);
  assert.ok(codigo && 'code' in codigo);
  assert.equal(codigo.code.src, 'const x = &quot;&lt;script&gt;&quot;;');
  assert.match(htmlDePartes(partesDeMarkdown('4. Cuatro\n5. Cinco')), /<ol start="4">/);
});
