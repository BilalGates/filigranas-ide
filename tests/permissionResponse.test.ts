import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isTerminalResponseError } from '../src/permissionResponse.ts';

test('F41: solo los errores en los que el núcleo ya retiró la petición quitan la tarjeta', () => {
  // Mensajes reales de claude.rs, acp.rs y codex.rs.
  assert.equal(isTerminalResponseError('esa petición ya no está pendiente'), true);
  assert.equal(isTerminalResponseError(new Error('el proceso que pidió el permiso ya no está en marcha')), true);
  assert.equal(isTerminalResponseError('la sesión ya no está en marcha'), true);
  // Un fallo transitorio deja la tarjeta para reintentar.
  assert.equal(isTerminalResponseError('Broken pipe (os error 32)'), false);
  assert.equal(isTerminalResponseError('decisión no válida'), false);
});
