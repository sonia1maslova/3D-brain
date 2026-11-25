import test from 'node:test';
import assert from 'node:assert/strict';
import { locationCandidates } from '../src/location-candidates.js';

const fixture = () => {
  const data = new Int32Array(5 * 5 * 5);
  data[2 + 5 * (2 + 5 * 2)] = 10;
  data[3 + 5 * (2 + 5 * 2)] = 20;
  data[2 + 5 * (3 + 5 * 2)] = 30;
  return { dims: [5, 5, 5], data, regions: [{ id: 10 }, { id: 20 }, { id: 30 }],
    affine: [2,0,0,-4, 0,3,0,-6, 0,0,4,-8, 0,0,0,1],
    inverseAffine: [.5,0,0,2, 0,1/3,0,2, 0,0,.25,2, 0,0,0,1] };
};

test('reverse lookup preserves mesh hit and distinguishes nearby masks using world-mm distance', () => {
  const results = locationCandidates(fixture(), [0,0,0], { hitId: 10 });
  assert.deepEqual(results.map(value => value.id), [10,20,30]);
  assert.deepEqual(results.map(value => value.relation), ['hit','nearby','nearby']);
  assert.deepEqual(results.map(value => value.distanceMM), [0,2,3]);
  assert.deepEqual(results[1].point, [2,0,0]);
});

test('voxel containment and boundary candidates stay distinct and background has no fake label', () => {
  const results = locationCandidates(fixture(), [0,0,0]);
  assert.equal(results[0].relation, 'contains');
  assert.equal(results[0].id, 10);
  const background = locationCandidates(fixture(), [-4,-6,-8]);
  assert.ok(background.every(value => value.relation === 'nearby' && value.id !== 0));
  assert.deepEqual(locationCandidates(fixture(), [100,100,100]), []);
});

test('true mesh hit remains first outside local voxel window without inventing distance', () => {
  const results = locationCandidates(fixture(), [100,100,100], { hitId: 20 });
  assert.equal(results.length, 1);
  assert.equal(results[0].id, 20);
  assert.equal(results[0].distanceMM, null);
  assert.deepEqual(locationCandidates(fixture(), [100,100,100], { hitId: 999 }), []);
  assert.deepEqual(locationCandidates(fixture(), [NaN,0,0]), []);
});
