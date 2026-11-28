import test from 'node:test';
import assert from 'node:assert/strict';
import { extensionScopeNotice, TAB_SCOPE } from '../src/trama/extensionScope.ts';

test('F19: con ámbito Proyecto, las vistas globales lo anuncian antes de actuar', () => {
  for (const tab of ['catalogo', 'contexto', 'registro'] as const) {
    assert.match(extensionScopeNotice(tab, '/repo') ?? '', /todos los proyectos/, tab);
  }
  // La matriz sí se ajusta por proyecto y el ámbito Global no tiene discrepancia.
  assert.equal(TAB_SCOPE.matriz, 'project');
  assert.equal(extensionScopeNotice('matriz', '/repo'), null);
  assert.equal(extensionScopeNotice('catalogo', null), null);
});
