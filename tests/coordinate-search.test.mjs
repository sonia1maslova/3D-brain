import assert from 'node:assert/strict';
import test from 'node:test';
import { lookupCoordinate, parseCoordinateQuery } from '../src/coordinate-search.js';
import { encodeNifti, parseNifti, voxelToWorld } from '../src/volume.js';

test('coordinate queries accept decimal triples, complete parentheses and normalized punctuation', () => {
  const cases = [
    ['-42, 18, 24', [-42, 18, 24]],
    ['(-42 18 24)', [-42, 18, 24]],
    [' （−４２．５，＋１８，２４） ', [-42.5, 18, 24]],
    ['MNI152: (-.5, +2.25, 10.)', [-0.5, 2.25, 10]],
    ['0\t-1.125  2.25', [0, -1.125, 2.25]],
  ];

  for (const [query, point] of cases) {
    assert.deepEqual(parseCoordinateQuery(query), { kind: 'coordinate', point }, query);
  }
});

test('ordinary region names and signed label IDs continue to use name search', () => {
  for (const query of ['', ' -42 ', '120', 'BA 6', '额下回（左）', '7 Networks LH', 'Area 24, 32, anterior', 'area (45, 46)', 'ROI 1,2']) {
    assert.deepEqual(parseCoordinateQuery(query), { kind: 'name' }, query);
  }
});

test('coordinate-like input reports invalid arity, missing fields, mixed separators and non-finite values', () => {
  for (const query of [
    '-42, 18', '-42 18 24 30', '-42, , 24', '-42, 18 24', '(-42 18 24', '1,2,3)',
    '1;2;3', '-42, missing, 24', '1 2 NaN', 'Infinity, 0, 0', '1e2, 2, 3',
    'MNI152: 1 2', '9'.repeat(310) + ', 1, 2',
  ]) {
    assert.deepEqual(parseCoordinateQuery(query), { kind: 'invalid' }, query);
  }
});

const fixture = async () => {
  const dims = [5, 5, 5];
  const data = new Int32Array(125);
  data[2 + 5 * (2 + 5 * 2)] = -10;
  data[3 + 5 * (2 + 5 * 2)] = 20;
  data[2 + 5 * (3 + 5 * 2)] = 30;
  const affine = [
    -2, 1, 0, -12,
    0, 2, 0, 4,
    0, 0, 4, -8,
    0, 0, 0, 1,
  ];
  return parseNifti(encodeNifti({ dims, data, affine }), 'coordinate-fixture.nii');
};

test('lookup samples the original affine label and keeps fractional world coordinates', async () => {
  const volume = await fixture();
  const original = volume.data.slice();
  const point = voxelToWorld(volume, [2.125, 1.875, 2.25]);
  const result = lookupCoordinate(volume, point);
  assert.deepEqual(result.voxel, [2, 2, 2]);
  assert.deepEqual(result.point, point);
  assert.equal(result.id, -10);
  assert.equal(result.candidates[0].id, -10);
  assert.equal(result.candidates[0].relation, 'contains');
  assert.ok(result.candidates[0].distanceMM > 0);
  assert.deepEqual(result.candidates.slice(1).map(row => row.id).sort(), [20, 30]);
  assert.deepEqual(volume.data, original);
});

test('background stays unlabelled and out-of-bounds coordinates are rejected without clamping', async () => {
  const volume = await fixture();
  const lower = lookupCoordinate(volume, voxelToWorld(volume, [-0.5, 2, 2]));
  assert.deepEqual(lower.voxel, [0, 2, 2]);
  assert.equal(lower.id, null);
  assert.ok(lower.candidates.length > 0);
  assert.ok(lower.candidates.every(row => row.relation === 'nearby'));
  for (const point of [
    voxelToWorld(volume, [-0.500001, 2, 2]),
    voxelToWorld(volume, [4.5, 2, 2]),
    voxelToWorld(volume, [2, 2, 6]),
    [NaN, 1, 2],
    [Infinity, 1, 2],
    [1, 2],
  ]) {
    assert.equal(lookupCoordinate(volume, point), null);
  }
  assert.equal(lookupCoordinate(null, [0, 0, 0]), null);
});
