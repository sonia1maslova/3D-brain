import test from 'node:test';
import assert from 'node:assert/strict';
import { simplifyAtlasMeshes, normalizeMeshRetention } from '../src/mesh-simplify.js';

function makeGridRegion(xOffset, nx, ny) {
  // Build a closed-style subdivided quad patch to test edge collapses and shared seams
  const coords = [];
  for (let y = 0; y <= ny; y++) {
    for (let x = 0; x <= nx; x++) {
      coords.push(xOffset + x, y, 0.05 * Math.sin(x) * Math.cos(y));
    }
  }
  const idx = [];
  const stride = nx + 1;
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      const a = y * stride + x, b = a + 1, c = a + stride, d = c + 1;
      idx.push(a, b, d, a, d, c);
    }
  }
  return { coords, idx };
}

test('mesh simplification reduces interior triangle count while keeping shared seams welded', () => {
  assert.equal(normalizeMeshRetention(1), 1);
  assert.equal(normalizeMeshRetention(0.25), 0.25);
  assert.equal(normalizeMeshRetention(0.6), 0.5);

  // Build two adjacent 6x6 grids sharing x=6 seam vertices in one global vertex buffer
  const globalPos = [];
  const vertId = new Map();
  const getV = (x, y, z) => {
    const key = `${x},${y}`;
    if (!vertId.has(key)) {
      vertId.set(key, vertId.size);
      globalPos.push(x, y, z);
    }
    return vertId.get(key);
  };
  const buildTris = xStart => {
    const tris = [];
    for (let y = 0; y < 6; y++) {
      for (let x = xStart; x < xStart + 6; x++) {
        const a = getV(x, y, 0), b = getV(x + 1, y, 0), c = getV(x, y + 1, 0), d = getV(x + 1, y + 1, 0);
        tris.push(a, b, d, a, d, c);
      }
    }
    return new Uint32Array(tris);
  };

  const regionTriangles = new Map([[1, buildTris(0)], [2, buildTris(6)]]);
  const full = simplifyAtlasMeshes(new Float32Array(globalPos), regionTriangles, 1);
  assert.equal(full.originalTriangles, 144);
  assert.equal(full.simplifiedTriangles, 144);

  const reduced = simplifyAtlasMeshes(new Float32Array(globalPos), regionTriangles, 0.5);
  assert.ok(reduced.simplifiedTriangles < full.originalTriangles, 'Triangles should be reduced');
  assert.ok(reduced.simplifiedTriangles >= 40 && reduced.simplifiedTriangles <= 100);

  // Verify shared x=6 seam vertices match identically between region 1 and region 2
  const seamSet = mesh => {
    const s = new Set();
    for (let i = 0; i < mesh.positions.length; i += 3) {
      if (Math.abs(mesh.positions[i] - 6) < 1e-4) {
        s.add(`${mesh.positions[i].toFixed(3)},${mesh.positions[i + 1].toFixed(3)},${mesh.positions[i + 2].toFixed(3)}`);
      }
    }
    return s;
  };
  assert.deepEqual(seamSet(reduced.regions.get(1)), seamSet(reduced.regions.get(2)));
});
