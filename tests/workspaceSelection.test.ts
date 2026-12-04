import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeSelection, emptySelection, rememberSelection, restoreSelection } from '../src/workspaceSelection.ts';
const scope = { hostId: 'host-a', root: '/repos' };
const projects = ['/repos/a', '/repos/b'];
const catalog = [{ id: 8, project: projects[1], closed: false }, { id: 9, project: projects[0], closed: false }];
const context = { ...scope, projects, sessions: catalog };
test('reload restores stable identity despite project reordering and keeps each project session', () => {
  let saved = rememberSelection(emptySelection(), context, projects[0], 9);
  saved = rememberSelection(saved, context, projects[1], 8);
  assert.deepEqual(restoreSelection(saved, { ...context, projects: [...projects].reverse() }), { project: projects[1], session: 8, last: [[projects[1], 8], [projects[0], 9]] });
  assert.equal(rememberSelection(saved, context, projects[0], 'pm').scopes[0].projects.length, 2);
});
test('host and root isolate selection; fallback never mutates remembered selection', () => {
  const saved = rememberSelection(emptySelection(), context, projects[1], 8);
  const original = JSON.stringify(saved);
  for (const changed of [{ hostId: 'other' }, { root: '/other' }]) assert.equal(restoreSelection(saved, { ...context, ...changed }).project, projects[0]);
  assert.equal(restoreSelection(saved, { ...context, projects: [projects[0]] }).project, projects[0]);
  assert.equal(restoreSelection(saved, { ...context, sessions: [{ ...catalog[0], closed: true }] }).session, 'pm');
  assert.equal(restoreSelection(saved, { ...context, sessions: [], archived: new Set([8]) }).session, 'pm');
  assert.equal(JSON.stringify(saved), original);
});
test('invalid explicit selection and transient IDs cannot overwrite context', () => {
  const saved = rememberSelection(emptySelection(), context, projects[1], 8);
  for (const id of ['c8', 'n1', 'provider-thread', -1, 0, Number.MAX_SAFE_INTEGER + 1, NaN]) assert.equal(rememberSelection(saved, context, projects[1], id as any), saved);
  assert.equal(rememberSelection(saved, context, projects[0], 8), saved);
  assert.equal(rememberSelection(saved, { ...context, archived: new Set([8]) }, projects[1], 8), saved);
});
test('schema and JSON failures are explicit, safe numeric IDs only', () => {
  assert.throws(() => decodeSelection('{'));
  for (const value of [{}, { version: 2, scopes: [] }, { version: 1, scopes: [{ ...scope, active: projects[0], projects: [{ path: projects[0], session: 'c8' }] }] }]) assert.throws(() => decodeSelection(JSON.stringify(value)));
  assert.deepEqual(decodeSelection(null), emptySelection());
});
