import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { createAtlasSmoothingData } from '../src/atlas-smoothing.js';
import { createSmoothingData, smoothPositions } from '../src/smoothing.js';
import { extractRegionMesh } from '../src/geometry.js';
import { parseNifti, encodeNifti } from '../src/volume.js';

function indexed(volume, region) {
  const raw = extractRegionMesh(volume, region), unindexed = new THREE.BufferGeometry();
  unindexed.setAttribute('position', new THREE.BufferAttribute(raw.positions, 3));
  const geometry = mergeVertices(unindexed, 0.0001);
  const result = { id: region.id, positions: geometry.getAttribute('position').array.slice(), indices: geometry.index.array.slice() };
  geometry.dispose(); unindexed.dispose(); return result;
}

function sharedVertices(meshes) {
  const all = new Map(), pairs = [];
  for (const mesh of meshes) for (let vertex = 0; vertex < mesh.positions.length / 3; vertex++) {
    const key = Array.from(mesh.positions.subarray(vertex * 3, vertex * 3 + 3)).join(',');
    if (!all.has(key)) all.set(key, []);
    for (const owner of all.get(key)) pairs.push([owner, { id: mesh.id, vertex }]);
    all.get(key).push({ id: mesh.id, vertex });
  }
  return pairs;
}

function mappedPosition(global, maps, owner) {
  const index = maps.get(owner.id)[owner.vertex] * 3;
  return global.slice(index, index + 3);
}

test('adjacent labels share exactly the same display coordinates at every smoothing level', async () => {
  const dims = [8, 6, 6], values = new Int32Array(8 * 6 * 6);
  for (let i = 0; i < values.length; i++) values[i] = i % 8 < 4 ? 1 : 2;
  const volume = await parseNifti(encodeNifti({ dims, data: values, affine: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1] }));
  const meshes = volume.regions.map(region => indexed(volume, region));
  const before = meshes.map(mesh => ({ positions: mesh.positions.slice(), indices: mesh.indices.slice() }));
  const shared = sharedVertices(meshes); assert.ok(shared.length > 100);
  const { data, regionMaps } = createAtlasSmoothingData(meshes, 1);
  const restored = smoothPositions(data, 0);
  assert.ok(data.original.length < meshes.reduce((sum, mesh) => sum + mesh.positions.length, 0), 'interfaces must be welded across labels');
  for (const level of [0, 1, 2, 3]) {
    const positions = smoothPositions(data, level); assert.ok(positions.every(Number.isFinite));
    for (const [a, b] of shared) assert.deepEqual(mappedPosition(positions, regionMaps, a), mappedPosition(positions, regionMaps, b));
  }
  for (let i = 0; i < meshes.length; i++) {
    assert.deepEqual(meshes[i].positions, before[i].positions);
    assert.deepEqual(meshes[i].indices, before[i].indices);
    for (let vertex = 0; vertex < meshes[i].positions.length / 3; vertex++) assert.deepEqual(
      mappedPosition(restored, regionMaps, { id: meshes[i].id, vertex }),
      meshes[i].positions.slice(vertex * 3, vertex * 3 + 3),
    );
  }
});

test('sub-tolerance coordinate roundoff welds without merging distinct nearby vertices', () => {
  const a = { id: 1, positions: Float32Array.from([0, 0, 0]), indices: new Uint32Array() };
  const b = { id: 2, positions: Float32Array.from([0.00002, -0.00002, 0.00002]), indices: new Uint32Array() };
  const c = { id: 3, positions: Float32Array.from([0.001, 0, 0]), indices: new Uint32Array() };
  const before = b.positions.slice();
  const { regionMaps } = createAtlasSmoothingData([a, b, c]);
  assert.equal(regionMaps.get(1)[0], regionMaps.get(2)[0]);
  assert.notEqual(regionMaps.get(1)[0], regionMaps.get(3)[0]);
  assert.deepEqual(b.positions, before, 'welding must leave the unrounded source coordinates available for raw display');
});

test('a tiny label joined to a large label retains its original component movement limit', () => {
  const faces = Uint32Array.from([0,2,1,0,1,3,0,3,2,1,2,3]);
  const small = { id: 1, positions: Float32Array.from([0,0,0, .1,0,0, 0,.1,0, 0,0,.1, 100,100,100]), indices: faces };
  const large = { id: 2, positions: Float32Array.from([0,0,0, -10,0,0, 0,-10,0, 0,0,-10]), indices: faces };
  const local = createSmoothingData(small.positions, small.indices, 2), tinyLimit = local.components[0].maxDisplacement;
  const { data, regionMaps } = createAtlasSmoothingData([small, large], 2);
  const positions = smoothPositions(data, 3);
  for (let vertex = 0; vertex < 4; vertex++) {
    const mapped = mappedPosition(positions, regionMaps, { id: 1, vertex });
    const movement = Math.hypot(...mapped.map((value, axis) => value - small.positions[vertex * 3 + axis]));
    assert.ok(movement <= tinyLimit + 1e-7, `tiny vertex ${vertex} must keep its label-local cap`);
  }
  assert.deepEqual(mappedPosition(positions, regionMaps, { id: 1, vertex: 4 }), small.positions.slice(12));
  assert.equal(regionMaps.get(1)[0], regionMaps.get(2)[0]);
});

test('the affected real right-hemisphere parcels keep coincident interfaces together', async () => {
  const volume = await parseNifti(await readFile(new URL('../public/demo/Schaefer100_2mm.nii.gz', import.meta.url)));
  const voxelSnapshot = volume.data.slice();
  const meshes = volume.regions.filter(region => [59, 74, 75, 93].includes(region.id)).map(region => indexed(volume, region));
  const shared = sharedVertices(meshes); assert.ok(shared.length > 500, 'fixture must exercise a substantial real interface');
  const independent = new Map(meshes.map(mesh => [mesh.id, smoothPositions(createSmoothingData(mesh.positions, mesh.indices, 2), 2)]));
  const oldMaxGap = Math.max(...shared.map(([a, b]) => Math.hypot(...[0,1,2].map(axis => independent.get(a.id)[a.vertex * 3 + axis] - independent.get(b.id)[b.vertex * 3 + axis]))));
  assert.ok(oldMaxGap > 2, 'fixture must reproduce the old millimetre-scale separation');
  const { data, regionMaps } = createAtlasSmoothingData(meshes, 2);
  for (const level of [1, 2, 3]) {
    const positions = smoothPositions(data, level);
    for (const [a, b] of shared) assert.deepEqual(mappedPosition(positions, regionMaps, a), mappedPosition(positions, regionMaps, b));
  }
  assert.deepEqual(volume.data, voxelSnapshot, 'display smoothing must preserve all original mask voxels');
});
