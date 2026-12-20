import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { queryLinkedTracts } from '../src/gm-wm-linkage.js';

const connectivity = JSON.parse(
  readFileSync(new URL('../public/analysis/gm-wm-connectivity.json', import.meta.url), 'utf8'),
);

test('queryLinkedTracts returns ranked bundles for single ROI (AAL3 Left Hippocampus)', () => {
  const result = queryLinkedTracts(connectivity, 'aal3', new Set([41]));
  assert.equal(result.mode, 'single');
  assert.equal(result.directPairs.length, 0);
  assert.ok(result.bundles.length >= 1);
  assert.equal(result.bundles[0].id, 39, 'Expected Left Fornix (39) as #1 tract for AAL3 Left Hippocampus');
  assert.ok(result.recommendedIds.includes(39));
});

test('queryLinkedTracts strictly separates Tier 1 direct dual-endpoint bridges from Tier 2 shared bundles', () => {
  const synthetic = {
    atlases: {
      demo: {
        regions: {
          '10': [
            { id: 3, n: 40, r: 0.14 },
            { id: 1, n: 12, r: 0.015 },
          ],
          '20': [
            { id: 3, n: 35, r: 0.12 },
            { id: 1, n: 10, r: 0.012 },
            { id: 19, n: 22, r: 0.11 },
          ],
        },
        pairs: {
          '10:20': [{ id: 3, n: 18, r: 0.062 }],
        },
      },
    },
  };
  const result = queryLinkedTracts(synthetic, 'demo', [20, 10]);
  assert.equal(result.mode, 'multi');
  assert.deepEqual(result.directPairs.map((item) => item.id), [3]);
  assert.equal(result.directPairs[0].streamlines, 18);
  assert.deepEqual(result.sharedBundles.map((item) => item.id), [1]);
  assert.deepEqual(result.bundles.map((item) => item.id), [19]);
  assert.deepEqual(result.recommendedIds, [3]);
});

test('queryLinkedTracts handles real multi-ROI circuit in AAL3 and unknown atlases cleanly', () => {
  const firstPairKey = Object.keys(connectivity.atlases.aal3.pairs)[0];
  const [firstId, secondId] = firstPairKey.split(':').map(Number);
  const circuit = queryLinkedTracts(connectivity, 'aal3', [firstId, secondId]);
  assert.equal(circuit.mode, 'multi');
  assert.ok(circuit.directPairs.length > 0, 'Real pair key must surface Tier 1 direct bridges');

  const empty = queryLinkedTracts(connectivity, 'mouse-ccfv3', [1]);
  assert.equal(empty.mode, 'none');
  assert.deepEqual(empty.recommendedIds, []);
});
