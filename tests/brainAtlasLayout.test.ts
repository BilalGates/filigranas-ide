import { test } from 'node:test';
import assert from 'node:assert/strict';
import { atlasRadius, sectorPositions } from '../src/brainAtlasLayout.ts';
test('Brain distribuye 60 y 822 recuerdos sin superponer áreas de pulsación', () => {
  for (const count of [1, 60, 822]) {
    const r = atlasRadius(count), nodes = sectorPositions(count, 150, r);
    assert.equal(nodes.length, count);
    const xy = nodes.map(n => [Math.cos(n.ang*Math.PI/180)*n.r*r, Math.sin(n.ang*Math.PI/180)*n.r*r*.86]);
    for(let i=0;i<xy.length;i++) for(let j=0;j<i;j++) assert.ok(Math.hypot(xy[i][0]-xy[j][0],xy[i][1]-xy[j][1]) >=26);
    assert.ok(nodes.every(n=>n.r<.92));
  }
});

import { mapPositions } from '../src/brainAtlasLayout.ts';
test('la carta ocupa los cuatro cuadrantes aun si todos los recuerdos son del mismo tipo', () => {
  const { positions } = mapPositions(60);
  const quadrants = new Set(positions.map(n => Math.floor(((n.ang % 360 + 360) % 360) / 90)));
  assert.equal(positions.length,60);
  assert.equal(quadrants.size,4);
  assert.ok(positions.every(n=>n.r<.9));
});
