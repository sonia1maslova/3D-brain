import test from 'node:test';
import assert from 'node:assert/strict';
import { EXPLODE_PRESET, normalizeExplodeFactor, computeExplodeAnchors, explodeOffset } from '../src/explode-layout.js';

test('normalizeExplodeFactor clamps valid numbers into [0, 1] and rejects non-finite values', () => {
  assert.equal(normalizeExplodeFactor(), 0);
  assert.equal(normalizeExplodeFactor(-0.5), 0);
  assert.equal(normalizeExplodeFactor(0.45), 0.45);
  assert.equal(normalizeExplodeFactor(2.4), 1);
  assert.throws(() => normalizeExplodeFactor(NaN));
  assert.throws(() => normalizeExplodeFactor(Infinity));
  assert.ok(EXPLODE_PRESET > 0.2 && EXPLODE_PRESET < 0.8);
});

test('computeExplodeAnchors and explodeOffset scale pairwise region distances uniformly without distorting brain shape', () => {
  const regions = [
    { id: 1, center: [-40, 20, 30] },
    { id: 2, center: [40, 20, 30] },
    { id: 3, center: [0, -60, -10] },
    { id: 4, center: [0, 0, 10] },
  ];
  const anchors = computeExplodeAnchors(regions);
  // Bounding box midpoint: x in [-40,40] -> 0, y in [-60,20] -> -20, z in [-10,30] -> 10
  assert.deepEqual(anchors.origin, [0, -20, 10]);

  // Factor 0 yields exact zero offset
  for (const r of regions) {
    assert.deepEqual(explodeOffset(r.id, 0, anchors), [0, 0, 0]);
  }

  // Pairwise vector between any two regions must scale by exact (1 + factor)
  const factor = 0.5;
  const displaced = new Map(regions.map(r => {
    const [ox, oy, oz] = explodeOffset(r.id, factor, anchors);
    return [r.id, [r.center[0] + ox, r.center[1] + oy, r.center[2] + oz]];
  }));
  for (let i = 0; i < regions.length; i++) {
    for (let j = i + 1; j < regions.length; j++) {
      const a = regions[i], b = regions[j];
      const da = displaced.get(a.id), db = displaced.get(b.id);
      for (let axis = 0; axis < 3; axis++) {
        const origDelta = b.center[axis] - a.center[axis];
        const newDelta = db[axis] - da[axis];
        assert.ok(Math.abs(newDelta - origDelta * (1 + factor)) < 1e-9);
      }
    }
  }
});

test('explodeOffset handles voxel-to-world transform and unknown IDs gracefully', () => {
  const anchors = computeExplodeAnchors(
    [{ id: 10, center: [10, 20, 30] }, { id: 20, center: [30, 20, 30] }],
    ([i, j, k]) => [-2 * i + 90, 2 * j - 126, 2 * k - 72]
  );
  // Region 10 world x = 70, Region 20 world x = 30 -> origin x = 50
  assert.deepEqual(explodeOffset(10, 0.5, anchors), [10, 0, 0]);
  assert.deepEqual(explodeOffset(20, 0.5, anchors), [-10, 0, 0]);
  assert.deepEqual(explodeOffset(999, 0.5, anchors), [0, 0, 0]);
});
