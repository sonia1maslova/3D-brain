import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { gunzipSync, gzipSync } from 'node:zlib';
import { parseNifti, voxelToWorld } from '../src/volume.js';
import { extractRegionMesh, weldPositions } from '../src/geometry.js';
import { simplifyAtlasMeshes } from '../src/mesh-simplify.js';

const input = new URL('../public/atlases/aal3/', import.meta.url);
const output = new URL('../public/guide-assets/', import.meta.url);
const atlas = JSON.parse(await readFile(new URL('atlas.json', input)));
const functions = JSON.parse(await readFile(new URL('functional-associations.json', input)));
const bytes = await readFile(new URL('aal3.nii.gz', input));
const volume = await parseNifti(Uint8Array.from(bytes).buffer);
assert.equal(atlas.space, 'MNI152NLin6Asym');
assert.deepEqual(Array.from(volume.affine).slice(0, 12), atlas.grid.affine.flat().slice(0, 12));
assert.equal(volume.regions.length, 166);

const groups = {
  frontal: [[1, 32], [73, 74]],
  parietal: [[61, 72]],
  temporal: [[59, 60], [83, 94]],
  occipital: [[47, 58]],
  insula: [[33, 34]],
  deep: [[37, 46], [75, 80], [121, 170]],
  cerebellum: [[95, 120]],
};
const landmarks = new Map([
  [9, 'star_broca'], [41, 'star_hipp'], [42, 'star_hipp_r'],
  [45, 'star_amyg'], [46, 'star_amyg_r'], [5, 'star_dlpfc'],
  [60, 'star_ffa'], [1, 'star_m1'],
]);
const lobes = new Map();
for (const { id } of volume.regions) {
  const matches = Object.keys(groups).filter(lobe =>
    groups[lobe].some(([start, end]) => id >= start && id <= end));
  assert.equal(matches.length, 1);
  lobes.set(id, matches[0]);
}

function hemisphere(id, index) {
  if (id >= 169 || (id >= 113 && id <= 120)) {
    const [nx, ny] = volume.dims;
    const voxel = [index % nx, Math.floor(index / nx) % ny, Math.floor(index / (nx * ny))];
    return voxelToWorld(volume, voxel)[0] < 0 ? 'l' : 'r';
  }
  return id % 2 ? 'l' : 'r';
}

function simplify(mesh, retention) {
  const triangles = new Map([[1, mesh.indices]]);
  return simplifyAtlasMeshes(mesh.positions, triangles, retention).regions.get(1);
}

function extract(source, region, retention) {
  const mesh = extractRegionMesh(source, region, { smoothVox: 2 });
  return simplify(weldPositions(mesh.positions, 0.01), retention);
}

const meshes = [];
for (const lobe of Object.keys(groups)) {
  for (const hemi of ['l', 'r']) {
    const data = new Int32Array(volume.data.length);
    let count = 0;
    for (const [index, id] of volume.data.entries()) {
      if (lobes.get(id) !== lobe || hemisphere(id, index) !== hemi) continue;
      data[index] = 1;
      count++;
    }
    const bounds = [0, 0, 0, ...volume.dims.map(size => size - 1)];
    const region = { id: 1, bounds, count };
    const geometry = extract({ ...volume, data }, region, lobe === 'insula' ? 0.5 : 0.25);
    meshes.push({ key: lobe + '_' + hemi, kind: 'lobe', lobe, hemi, geometry });
  }
}
for (const [id, key] of landmarks) {
  const region = volume.regions.find(item => item.id === id);
  const lobe = lobes.get(id);
  const geometry = extract(volume, region, lobe === 'deep' ? 1 : 0.5);
  meshes.push({ key, kind: 'star', lobe, hemi: hemisphere(id), geometry });
}

function describe({ key, kind, lobe, hemi, geometry }) {
  const vertices = geometry.positions.length / 3;
  const faces = geometry.indices.length / 3;
  assert(vertices > 0 && vertices <= 65535 && faces > 0, key);
  const center = [0, 1, 2].map(axis => {
    let low = Infinity;
    let high = -Infinity;
    for (let index = axis; index < geometry.positions.length; index += 3) {
      low = Math.min(low, geometry.positions[index]);
      high = Math.max(high, geometry.positions[index]);
    }
    return Number(((low + high) / 2).toFixed(2)) || 0;
  });
  return { key, kind, lobe, hemi, center, vertices, faces };
}

function encode() {
  const header = Buffer.from(JSON.stringify(meshes.map(describe)));
  const prefix = Buffer.alloc(12 + header.length + (4 - header.length % 4) % 4);
  prefix.write('GUIDBM01');
  prefix.writeUInt32LE(header.length, 8);
  header.copy(prefix, 12);
  const parts = [prefix];
  for (const { geometry: { positions, indices } } of meshes) {
    const payload = Buffer.alloc(2 * (positions.length + indices.length));
    let offset = 0;
    for (const value of positions) offset = payload.writeInt16LE(Math.round(value * 20), offset);
    for (const index of indices) offset = payload.writeUInt16LE(index, offset);
    parts.push(payload);
  }
  const gzip = gzipSync(Buffer.concat(parts), { level: 9 });
  gzip.writeUInt32LE(0, 4);
  gzip[9] = 3;
  return gzip;
}

function verify(gzip) {
  const data = gunzipSync(gzip);
  assert.equal(data.toString('ascii', 0, 8), 'GUIDBM01');
  const end = 12 + data.readUInt32LE(8);
  const descriptors = JSON.parse(data.toString('utf8', 12, end));
  assert.deepEqual(descriptors, meshes.map(describe));
  let offset = Math.ceil(end / 4) * 4;
  assert(data.subarray(end, offset).every(byte => byte === 0));
  for (const { geometry } of meshes) {
    for (const value of geometry.positions) {
      assert(Math.abs(data.readInt16LE(offset) / 20 - value) <= 0.025001);
      offset += 2;
    }
    for (const index of geometry.indices) {
      assert(index < geometry.positions.length / 3);
      assert.equal(data.readUInt16LE(offset), index);
      offset += 2;
    }
  }
  assert.equal(offset, data.length);
  return descriptors;
}

let binary = encode();
console.log('Initial bytes', binary.length);
for (let pass = 0; pass < 8; pass++) {
  if (binary.length <= 500 * 1024) break;
  for (const mesh of meshes) {
    if (mesh.kind === 'lobe' && mesh.lobe !== 'insula') {
      mesh.geometry = simplify(mesh.geometry, 0.75);
    }
  }
  binary = encode();
  console.log('Reduced bytes', binary.length);
}
assert(binary.length <= 500 * 1024);
const descriptors = verify(binary);
const stars = [9, 41, 45, 5, 60, 1].map(id => {
  const { source_name, name_zh, name_en } = atlas.labels.find(label => label.id === id);
  const info = functions.regions['label:' + id];
  assert.equal(info.label_id, id);
  assert.equal(info.source_name, source_name);
  assert.equal(info.coordinate_space, atlas.space);
  return {
    id, key: landmarks.get(id), source_name, name_zh, name_en,
    center_mm: info.center.map(Math.round),
    roi_studies: info.roi_studies,
    volume_cm3: Math.round(info.volume_mm3) / 1000,
    top_terms: info.rankings.slice(0, 4).map(term => term.concept_name),
  };
});
const manifest = {
  schema_version: 1,
  space: atlas.space,
  binary_file: 'guide-brain.bin.gz',
  binary_sha256: createHash('sha256').update(binary).digest('hex'),
  binary_bytes: binary.length,
  glass_brain_file: '../surface/mni152-glass-brain.bin.gz',
  meshes: descriptors,
  stars,
};
await mkdir(output, { recursive: true });
await writeFile(new URL(manifest.binary_file, output), binary);
await writeFile(new URL('guide-manifest.json', output), JSON.stringify(manifest, null, 2) + '\n');
for (const field of ['vertices', 'faces']) {
  console.log(field, descriptors.reduce((total, mesh) => total + mesh[field], 0));
}

