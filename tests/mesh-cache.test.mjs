import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { extractRegionMesh, weldPositions } from '../src/geometry.js';
import { buildMeshCacheKey, packRegionMeshes, unpackRegionMeshes } from '../src/mesh-cache.js';
import { createAtlasLibrary } from '../src/atlas-library.js';
import { encodeNifti, parseNifti } from '../src/volume.js';

test('weldPositions matches Three.js mergeVertices topology and triangle count exactly', async () => {
  const dims = [10, 10, 10];
  const values = new Int32Array(1000);
  for (let z = 2; z <= 7; z++) {
    for (let y = 2; y <= 7; y++) {
      for (let x = 2; x <= 7; x++) {
        values[x + 10 * (y + 10 * z)] = 1;
      }
    }
  }
  const volume = await parseNifti(encodeNifti({ dims, data: values, affine: [2, 0, 0, -10, 0, 2, 0, -10, 0, 0, 2, -10, 0, 0, 0, 1] }));
  const raw = extractRegionMesh(volume, volume.regions[0], { smoothVox: 2 });

  const fast = weldPositions(raw.positions, 0.0001);
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(raw.positions.slice(), 3));
  const merged = mergeVertices(geom, 0.0001);

  assert.equal(fast.indices.length, merged.index.array.length, 'index count must match mergeVertices');
  assert.equal(fast.positions.length, merged.getAttribute('position').array.length, 'unique vertex count must match mergeVertices');
  for (let i = 0; i < fast.indices.length; i++) {
    const fi = fast.indices[i] * 3;
    const mi = merged.index.array[i] * 3;
    for (let a = 0; a < 3; a++) {
      assert.ok(Math.abs(fast.positions[fi + a] - merged.getAttribute('position').array[mi + a]) < 1e-4);
    }
  }
  geom.dispose();
  merged.dispose();
});

test('buildMeshCacheKey isolates catalog fingerprints, smoothing settings, and rejects custom volumes', () => {
  const catalogVol = { atlasEntry: { id: 'aal3', manifest: { sha256: '0123456789abcdef999999' } } };
  const k1 = buildMeshCacheKey(catalogVol, { smoothVox: 3, smoothingLevel: 2, meshRetention: 1 });
  const k2 = buildMeshCacheKey(catalogVol, { smoothVox: 0, smoothingLevel: 2, meshRetention: 1 });
  const k3 = buildMeshCacheKey(catalogVol, { smoothVox: 3, smoothingLevel: 3, meshRetention: 1 });
  assert.ok(k1 && k2 && k3);
  assert.notEqual(k1, k2);
  assert.notEqual(k1, k3);
  assert.equal(buildMeshCacheKey(catalogVol, { smoothVox: 3, smoothingLevel: 2, meshRetention: 0.5 }), null);
  assert.equal(buildMeshCacheKey({ name: 'user.nii.gz' }, { smoothVox: 3, smoothingLevel: 2, meshRetention: 1 }), null);
});

test('packRegionMeshes and unpackRegionMeshes round-trip display, original, index, and concavity buffers cleanly', () => {
  const fakeMesh = (id, disp, orig, idx, concav) => ({
    geometry: {
      getAttribute(name) {
        if (name === 'position') return { array: Float32Array.from(disp) };
        if (name === 'concavity') return { array: Uint8Array.from(concav) };
        return null;
      },
    },
    userData: {
      regionId: id,
      originalPositions: Float32Array.from(orig),
      originalIndices: Uint32Array.from(idx),
    },
  });

  const m1 = fakeMesh(1, [1, 2, 3, 4, 5, 6, 7, 8, 9], [1.1, 2.1, 3.1, 4.1, 5.1, 6.1, 7.1, 8.1, 9.1], [0, 1, 2], [10, 20, 30]);
  const m2 = fakeMesh(2, [-1, -2, -3, -4, -5, -6, -7, -8, -9], [-1.5, -2.5, -3.5, -4.5, -5.5, -6.5, -7.5, -8.5, -9.5], [0, 2, 1], [40, 50, 60]);

  const packed = packRegionMeshes([m1, m2], { key: 'v1|test', smoothVox: 3, smoothingLevel: 2 });
  assert.ok(packed);
  const unpacked = unpackRegionMeshes(packed);
  assert.equal(unpacked.length, 2);
  assert.equal(unpacked[0].id, 1);
  assert.equal(unpacked[1].id, 2);
  assert.equal(unpacked[0].welded, true);
  assert.equal(unpacked[0].smoothVox, 3);
  assert.equal(unpacked[0].smoothingLevel, 2);
  assert.deepEqual([...unpacked[0].positions], [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual([...unpacked[1].originalPositions], [-1.5, -2.5, -3.5, -4.5, -5.5, -6.5, -7.5, -8.5, -9.5]);
  assert.deepEqual([...unpacked[1].indices], [0, 2, 1]);
  assert.deepEqual([...unpacked[1].concavity], [40, 50, 60]);
});

test('createAtlasLibrary fetches network-overlap independently without downloading functional-associations', async () => {
  const netJson = '{"references":{"yeo7":{"networks":[]}}}';
  const funcJson = '{"regions":{"label:1":{"rankings":[]}}}';
  const sha = str => createHash('sha256').update(str).digest('hex');
  const requested = [];
  const library = createAtlasLibrary([{
    id: 'mock',
    results: {
      network: { file: 'atlases/mock/network.json', sha256: sha(netJson) },
      functional: { file: 'atlases/mock/functional.json', sha256: sha(funcJson) },
    },
  }], {
    location: new URL('https://example.org/'),
    fetcher: async url => {
      requested.push(String(url));
      if (String(url).includes('network.json')) return new Response(netJson);
      return new Response(funcJson);
    },
  });

  const net = await library.getNetworkResults('mock');
  assert.deepEqual(net, JSON.parse(netJson));
  assert.equal(requested.length, 1);
  assert.match(requested[0], /network\.json/);

  const func = await library.getFunctionalResults('mock');
  assert.deepEqual(func, JSON.parse(funcJson));
  assert.equal(requested.length, 2);
  assert.match(requested[1], /functional\.json/);

  // Subsequent getResults reuses both cached promises without extra fetches
  const combined = await library.getResults('mock');
  assert.deepEqual(combined, { functional: JSON.parse(funcJson), network: JSON.parse(netJson) });
  assert.equal(requested.length, 2);
});
