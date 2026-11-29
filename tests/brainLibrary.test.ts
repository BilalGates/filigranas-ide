import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryLibrary, memoryMap, memoryMatches, type LibraryMemory } from '../src/trama/brainLibrary.ts';
const note = (id: number, body = '', source = 'fuente'): LibraryMemory => ({ id, key: `m:${id}`, k: 'evidence', x: `nota ${id}`, why: body, source, project: null, date: 1, status: 'vigente', matched: true });

test('el mapa muestra 800 recuerdos sin recortes ni un centro inventado', () => {
  const notes = Array.from({length:800}, (_, i) => note(i + 1));
  const model = memoryMap(notes, [{id:1,from:1,to:800,kind:'relacionado',note:'',created:1}]);
  assert.equal(model.nodes.length,800);
  assert.equal(model.edges.length,1);
  assert.equal(model.nodes.some((n) => n.id === 'P' || n.kind === 'more'),false);
  assert.ok(model.nodes.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y)));
});
test('una nota larga se reconstruye entera, con vínculos originales entre proyectos', () => {
  const a=note(1,'# A\n[[02-Proyectos/B|B]]\n', 'Obsidian: /vault/02-Proyectos/A.md#parte=1/2');
  const b={...note(2,'final completo', 'Obsidian: /vault/02-Proyectos/A.md#parte=2/2'),project:null};
  const c={...note(3,'# B', 'Obsidian: /vault/02-Proyectos/B.md#parte=1/1'),project:'/otro'};
  const result=memoryLibrary([b,c,a],[]);
  assert.equal(result.memories.length,2);
  assert.equal(result.memories.find((m) => m.id===1)!.why,a.why+b.why);
  assert.deepEqual(result.memories.find((m) => m.id===1)!.fragments,[1,2]);
  assert.equal(result.links.length,1);
  assert.equal(result.links[0].from,1);assert.equal(result.links[0].to,3);
  assert.equal(memoryMap(result.memories,result.links).nodes.length,2);
});
test('la búsqueda encuentra texto del último fragmento sin perder el resto de la nota', () => {
  const {memories}=memoryLibrary([note(1,'primera ', 'Obsidian: /vault/A.md#parte=1/2'),note(2,'decisión última', 'Obsidian: /vault/A.md#parte=2/2')],[]);
  assert.ok(memoryMatches(memories[0],{query:'decision ultima',kind:'all',validity:'all',from:null,until:null}));
  assert.equal(memories[0].why,'primera decisión última');
});
test('no oculta fragmentos si falta una parte y deduplica las aristas por proyecto', () => {
  const incomplete=memoryLibrary([note(1,'a', 'Obsidian: /vault/A.md#parte=1/3'),note(2,'b', 'Obsidian: /vault/A.md#parte=2/3')],[]);
  assert.equal(incomplete.memories.length,2);
  const result=memoryLibrary([note(1),note(2)],[{id:1,from:1,to:2,kind:'relacionado',note:'',created:1},{id:2,from:2,to:1,kind:'relacionado',note:'',created:1}]);
  assert.equal(result.links.length,1);
});

test('una nota vacía de Obsidian conserva su nodo sin inventar contenido', () => {
  const {memories}=memoryLibrary([note(1,'[Nota vacía en Obsidian]', 'Obsidian: /vault/Welcome.md#parte=1/1&empty=1')],[]);
  assert.equal(memories.length,1);
  assert.equal(memories[0].x,'Welcome');
  assert.equal(memories[0].source,'Obsidian: /vault/Welcome.md');
  assert.equal(memories[0].why,'');
});
