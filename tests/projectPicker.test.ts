import assert from 'node:assert/strict';
import { test } from 'node:test';
import { proyectosDePaleta } from '../src/projectPicker.ts';

const projects = [
  { id: 'a', name: 'Bitàcola', group: 'Proyecto GT', path: 'C:\\Users\\demo\\Repositorios\\Proyecto GT\\Bitacola' },
  { id: 'b', name: 'FocusApp', group: 'Personal', path: '~/repositorios/personal/FocusApp' },
  { id: 'c', name: 'Vantia', group: 'Proyecto GT', path: '~/repositorios/Proyecto GT/Vantia' },
  { id: 'd', name: '<sin grupo>', path: '/repos/otro' },
];

test('reúne grupos no contiguos sin reordenar sus proyectos', () => {
  const groups = proyectosDePaleta(projects, '');
  assert.deepEqual([...groups.keys()], ['Proyecto GT', 'Personal', 'Sin grupo']);
  assert.deepEqual(groups.get('Proyecto GT')?.map(p => p.id), ['a', 'c']);
});

test('busca por nombre, grupo y ruta, sin tildes y con separadores Windows', () => {
  assert.equal(proyectosDePaleta(projects, 'BITACOLA').get('Proyecto GT')?.[0].id, 'a');
  assert.equal(proyectosDePaleta(projects, '  gt   bitacola ').get('Proyecto GT')?.[0].id, 'a');
  assert.equal(proyectosDePaleta(projects, 'repositorios/proyecto').get('Proyecto GT')?.length, 2);
  assert.equal(proyectosDePaleta(projects, 'personal').get('Personal')?.[0].id, 'b');
});

test('vacío, sin coincidencias y proyectos repetidos entre catálogos', () => {
  assert.equal(proyectosDePaleta([], '').size, 0);
  assert.equal(proyectosDePaleta(projects, 'no-existe').size, 0);
  assert.equal(proyectosDePaleta([...projects, projects[0]], '').get('Proyecto GT')?.length, 2);
  assert.equal(proyectosDePaleta(projects, 'sin grupo').get('Sin grupo')?.[0].id, 'd');
  assert.equal(projects[0].name, 'Bitàcola');
});
