// Pruebas de la lógica pura de Trama: node --experimental-strip-types --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { joinConstraints, parseConstraints } from '../src/trama/constraints.ts';

test('los bloqueos sobreviven a una ida y vuelta por las restricciones', () => {
  const text = '[bloqueo 0,0,100,12] Cabecera\nTipografía SF Pro';
  const parsed = parseConstraints(text);
  assert.deepEqual(parsed.locks, [{ region: { x: 0, y: 0, width: 100, height: 12 }, text: 'Cabecera' }]);
  assert.equal(parsed.rest, 'Tipografía SF Pro');
  assert.equal(joinConstraints(parsed.locks, parsed.rest), text);
});

test('las restricciones libres no se convierten en bloqueos', () => {
  const parsed = parseConstraints('No cambiar el pie\n[bloqueo roto] algo');
  assert.equal(parsed.locks.length, 0);
  assert.equal(parsed.rest, 'No cambiar el pie\n[bloqueo roto] algo');
});

test('las regiones se redondean a una décima', () => {
  assert.equal(joinConstraints([{ region: { x: 1.234, y: 2.25, width: 3.333, height: 4 }, text: ' Botón ' }], ''), '[bloqueo 1.2,2.3,3.3,4] Botón');
});

test('los hallazgos de varios revisores de un mismo informe se agrupan con quién los señala', async () => {
  const { openFindings } = await import('../src/trama/findings.ts');
  const finding = (rule: string, path: string, line: number, severity: string, title: string | null = null) =>
    ({ fingerprint: `${rule}-${path}-${line}-${severity}`, path, line, rule, title, severity, previous: false, status: 'open', resolution: '' });
  const run = (id: number, tool: string, digest: string | null, findings: ReturnType<typeof finding>[]) =>
    ({ id, task: null, tool, version: null, source: 'SARIF 2.1.0', revision: null, digest, outcome: 'findings', observed: 0, findings });
  const runs = [
    run(3, 'Codex', 'abc:1', [finding('f1', 'src-tauri/src/git_ops.rs', 27, 'error', 'push sin protección'), finding('f3', 'src/GitPanel.tsx', 7, 'warning')]),
    run(2, 'Claude Opus', 'abc:0', [finding('f2', 'src-tauri/src/git_ops.rs', 20, 'warning'), finding('f1', 'src-tauri/src/git_ops.rs', 27, 'warning')]),
    run(1, 'Antiguo', 'old:0', [finding('f9', 'a.rs', 1, 'error')]),
  ];
  const merged = openFindings(runs);
  // F11: cada revisor conserva sus hallazgos abiertos hasta que él mismo vuelva a evaluar;
  // el informe antiguo de otro revisor no desaparece por una importación distinta.
  assert.deepEqual(merged.map((item) => [item.rule, item.who, item.severity]), [
    ['f9', ['Antiguo'], 'error'], ['f1', ['Claude Opus', 'Codex'], 'error'], ['f2', ['Claude Opus'], 'warning'], ['f3', ['Codex'], 'warning'],
  ]);
  assert.equal(merged[1].title, 'push sin protección');
  // Una comprobación diferente (git) no oculta los hallazgos de Codex.
  assert.deepEqual(openFindings([run(5, 'git', null, [finding('x', 'b.ts', 2, 'note')]), runs[0]]).map((item) => item.who), [['Codex'], ['Codex'], ['git']]);
  // Una nueva evaluación del mismo revisor sí sustituye la anterior.
  assert.deepEqual(openFindings([run(6, 'Codex', 'new:0', []), runs[0]]), []);
  assert.deepEqual(openFindings(null), []);
});

test('F31: una nota agrupada conserva la ejecución y la huella de cada revisor que la señala', async () => {
  const { openFindings } = await import('../src/trama/findings.ts');
  const finding = (fingerprint: string, status = 'open') =>
    ({ fingerprint, path: 'src/a.ts', line: 4, rule: 'r1', title: null, severity: 'warning', previous: false, status, resolution: '' });
  const run = (id: number, tool: string, findings: ReturnType<typeof finding>[]) =>
    ({ id, task: null, tool, version: null, source: 'SARIF 2.1.0', revision: null, digest: null, outcome: 'findings', observed: 0, findings });
  // La ejecución más reciente (20, revisor B) y otra anterior (19, revisor A) señalan la misma regla.
  const runs = [run(20, 'reviewer-B', [finding('fp-B')]), run(19, 'reviewer-A', [finding('fp-A')])];
  const [note] = openFindings(runs);
  assert.deepEqual(note.who, ['reviewer-A', 'reviewer-B']);
  assert.deepEqual(note.sources, [{ run: 19, fingerprint: 'fp-A' }, { run: 20, fingerprint: 'fp-B' }]);
  // Una nota de un solo revisor que no es el último run apunta a su propio run, no a runs[0].
  const single = openFindings([run(30, 'git', []), run(19, 'reviewer-A', [finding('fp-A')])]);
  assert.deepEqual(single[0].sources, [{ run: 19, fingerprint: 'fp-A' }]);
  // Un registro ya resuelto de un revisor no se vuelve a resolver ni queda como origen.
  const mixed = openFindings([run(20, 'reviewer-B', [finding('fp-B', 'resolved')]), run(19, 'reviewer-A', [finding('fp-A')])]);
  assert.deepEqual(mixed[0].sources, [{ run: 19, fingerprint: 'fp-A' }]);
});
