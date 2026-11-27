import test from 'node:test';
import assert from 'node:assert/strict';
import { extractRegionMesh, normalizeSmoothVox } from '../src/geometry.js';

function makeBoxVolume({ dims = [16, 16, 16], box = [4, 4, 4, 11, 11, 11], affine = [2, 0, 0, -16, 0, 2, 0, -16, 0, 0, 2, -16, 0, 0, 0, 1] } = {}) {
  const [nx, ny, nz] = dims;
  const data = new Int16Array(nx * ny * nz);
  const [x0, y0, z0, x1, y1, z1] = box;
  let count = 0;
  for (let z = z0; z <= z1; z++) {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        data[x + nx * (y + ny * z)] = 7;
        count++;
      }
    }
  }
  const region = { id: 7, count, bounds: [x0, y0, z0, x1, y1, z1] };
  return { volume: { dims, data, affine, regions: [region] }, region };
}

function signedVolume(positions) {
  let vol = 0;
  for (let i = 0; i < positions.length; i += 9) {
    const ax = positions[i], ay = positions[i + 1], az = positions[i + 2];
    const bx = positions[i + 3], by = positions[i + 4], bz = positions[i + 5];
    const cx = positions[i + 6], cy = positions[i + 7], cz = positions[i + 8];
    vol += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
  }
  return vol;
}

function maxCornerRadius(positions, center) {
  let maxDist = 0;
  for (let i = 0; i < positions.length; i += 3) {
    const d = Math.hypot(positions[i] - center[0], positions[i + 1] - center[1], positions[i + 2] - center[2]);
    if (d > maxDist) maxDist = d;
  }
  return maxDist;
}

function checkWatertight(positions) {
  const edges = new Map();
  const key = (x, y, z) => `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
  for (let i = 0; i < positions.length; i += 9) {
    const a = key(positions[i], positions[i + 1], positions[i + 2]);
    const b = key(positions[i + 3], positions[i + 4], positions[i + 5]);
    const c = key(positions[i + 6], positions[i + 7], positions[i + 8]);
    if (a === b || b === c || a === c) continue;
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const ek = u < v ? `${u}|${v}` : `${v}|${u}`;
      edges.set(ek, (edges.get(ek) || 0) + 1);
    }
  }
  let openEdges = 0;
  for (const count of edges.values()) if (count !== 2) openEdges++;
  return { totalEdges: edges.size, openEdges };
}

test('normalizeSmoothVox enforces integer steps 0..4', () => {
  assert.equal(normalizeSmoothVox(undefined), 0);
  assert.equal(normalizeSmoothVox(NaN), 0);
  assert.equal(normalizeSmoothVox(-3), 0);
  assert.equal(normalizeSmoothVox(0), 0);
  assert.equal(normalizeSmoothVox(1.4), 1);
  assert.equal(normalizeSmoothVox(2.6), 3);
  assert.equal(normalizeSmoothVox(4), 4);
  assert.equal(normalizeSmoothVox(9), 4);
});

test('extractRegionMesh with smoothVox=0 matches default extraction exactly', () => {
  const { volume, region } = makeBoxVolume();
  const base = extractRegionMesh(volume, region);
  const explicitZero = extractRegionMesh(volume, region, { smoothVox: 0 });
  assert.equal(explicitZero.smoothVox, 0);
  assert.deepEqual(explicitZero.positions, base.positions);
});

test('extractRegionMesh with smoothVox 1..4 produces watertight, outward-wound, progressively rounded meshes', () => {
  const { volume, region } = makeBoxVolume();
  const center = [-16 + 7.5 * 2, -16 + 7.5 * 2, -16 + 7.5 * 2];
  const raw = extractRegionMesh(volume, region, { smoothVox: 0 });
  const rawRadius = maxCornerRadius(raw.positions, center);
  let prevRadius = rawRadius;

  for (const sv of [1, 2, 3, 4]) {
    const mesh = extractRegionMesh(volume, region, { smoothVox: sv });
    assert.equal(mesh.smoothVox, sv);
    assert.ok(mesh.positions.length > 0 && mesh.positions.length % 9 === 0, `Invalid mesh for smoothVox=${sv}`);
    assert.ok(mesh.positions.every(Number.isFinite));
    assert.ok(signedVolume(mesh.positions) > 0, `Expected positive outward volume for smoothVox=${sv}`);
    const wt = checkWatertight(mesh.positions);
    assert.equal(wt.openEdges, 0, `Expected watertight mesh for smoothVox=${sv}, found ${wt.openEdges} open edges`);
    const r = maxCornerRadius(mesh.positions, center);
    assert.ok(r <= prevRadius + 0.05, `Corner radius at smoothVox=${sv} (${r}) should not expand beyond previous (${prevRadius})`);
    prevRadius = r;
  }
  assert.ok(prevRadius < rawRadius - 1.0, 'smoothVox=4 should visibly round sharp cube corners');
});

test('smoothVox preserves outward winding under reflected affine, edge-touching ROIs, and tiny 1-voxel nuclei', () => {
  // Reflected affine (negative determinant)
  const reflected = makeBoxVolume({
    affine: [-2, 0, 0, 16, 0, 2, 0, -16, 0, 0, 2, -16, 0, 0, 0, 1],
  });
  const mRef = extractRegionMesh(reflected.volume, reflected.region, { smoothVox: 3 });
  assert.ok(signedVolume(mRef.positions) > 0, 'Reflected affine must retain outward winding');

  // Edge-touching ROI at voxel (0,0,0)
  const edge = makeBoxVolume({ box: [0, 0, 0, 3, 3, 3] });
  const mEdge = extractRegionMesh(edge.volume, edge.region, { smoothVox: 3 });
  assert.ok(mEdge.positions.length > 0);
  assert.equal(checkWatertight(mEdge.positions).openEdges, 0, 'Edge-touching smoothed ROI must stay watertight');

  // Single-voxel nucleus must survive all levels 1..4 via adaptive peak threshold
  const tiny = makeBoxVolume({ dims: [12, 12, 12], box: [6, 6, 6, 6, 6, 6] });
  for (const sv of [1, 2, 3, 4]) {
    const mTiny = extractRegionMesh(tiny.volume, tiny.region, { smoothVox: sv });
    assert.ok(mTiny.positions.length >= 9 * 12, `Tiny 1-voxel nucleus vanished at smoothVox=${sv}`);
    assert.equal(checkWatertight(mTiny.positions).openEdges, 0);
  }
});
