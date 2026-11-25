import test from 'node:test';
import assert from 'node:assert/strict';
import { meshConcavity } from '../src/mesh-concavity.js';

const fan = new Uint32Array([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 1]);

function patch(rise) {
  return new Float32Array([
    0, 0, 0,
    1, 0, rise,
    0, 1, rise,
    -1, 0, rise,
    0, -1, rise,
  ]);
}

test('planar triangles and an outward-wound convex patch stay unshaded', () => {
  const tiltedPlane = patch(0);
  for (let i = 0; i < tiltedPlane.length; i += 3) {
    tiltedPlane[i + 2] = tiltedPlane[i] * 0.5 - tiltedPlane[i + 1] * 0.25 + 5;
  }
  assert.deepEqual(meshConcavity(tiltedPlane, fan), new Uint8Array(5));
  assert.equal(meshConcavity(patch(-0.2), fan)[0], 0);
});

test('shallow concavity grades the center and a pronounced valley saturates', () => {
  assert.equal(meshConcavity(patch(0.2), fan)[0], 150);
  assert.equal(meshConcavity(patch(1), fan)[0], 255);
});

test('concavity shade is independent of mesh scale and preserves buffers', () => {
  const positions = patch(0.2);
  const scaled = positions.map((value, index) => 13 * value + index % 3);
  const savedPositions = positions.slice(), savedFaces = fan.slice();
  assert.deepEqual(meshConcavity(scaled, fan), meshConcavity(positions, fan));
  assert.deepEqual(positions, savedPositions);
  assert.deepEqual(fan, savedFaces);
});

test('the mask sees valid triangle vertex indices and drops unsupported vertices', () => {
  const visited = [];
  const shades = meshConcavity(patch(0.2), fan, {
    includeTriangle(a, b, c) {
      visited.push([a, b, c]);
      return b < 3 && c < 4;
    }
  });
  assert.deepEqual(visited, [[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 1]]);
  assert.equal(shades[4], 0);
  assert.deepEqual(meshConcavity(patch(0.2), fan, { includeTriangle: () => false }), new Uint8Array(5));
});

test('zero-area, repeated and invalid faces contribute no normal', () => {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0, NaN, 0, 0]);
  const faces = new Uint32Array([0, 1, 2, 0, 1, 1, 0, 1, 3, 0, 1, 99]);
  assert.deepEqual(meshConcavity(positions, faces), new Uint8Array(4));
});

test('opposite faces with cancelling normals leave a neutral shade', () => {
  const faces = new Uint32Array([0, 1, 2, 0, 2, 1]);
  assert.deepEqual(meshConcavity(patch(0.2), faces), new Uint8Array(5));
});
