#!/usr/bin/env node
/**
 * Build the 3-piece MNI152NLin6Asym reference glass-brain outer shell
 * (`public/surface/mni152-glass-brain.bin.gz`) in the repository's `BRAINSM1`
 * gzipped binary mesh format, strictly aligned to MNI152NLin6Asym world mm.
 *
 * Pipeline:
 *   1. `scripts/extract-gyral-glass-brain.py` combines three watertight Genus-0
 *      (`Euler = 2`) shells aligned to `MNI152NLin6Asym`:
 *        - Left Cerebral Hemisphere  (FreeSurfer `fsaverage5` `lh.pial`, CBIG MIT)
 *        - Right Cerebral Hemisphere (FreeSurfer `fsaverage5` `rh.pial`, CBIG MIT)
 *        - Cerebellum + Brainstem    (CC0 TemplateFlow MNI152 infratentorial shell)
 *   2. Per-component Euler verification, signed volume, MNI bounds, HCP-1065
 *      streamline containment, and round-trip decode checks validate integrity
 *      before writing deterministic gzip output.
 */

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

import { decodeSurfaceTemplate } from '../src/surface-data.js';
import { decodeTractBinary } from '../src/tract-layer.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PYTHON_SCRIPT = path.join(ROOT, 'scripts', 'extract-gyral-glass-brain.py');
const TEMP_RAW_MESH = path.join(
  ROOT,
  '.cache',
  'raw_atlases',
  'templateflow',
  'gyral-glass-brain-raw.bin',
);
const OUTPUT_PATH = path.join(ROOT, 'public', 'surface', 'mni152-glass-brain.bin.gz');
const HCP_TRACTS_PATH = path.join(ROOT, 'public', 'atlases', 'hcp1065-tracts', 'tracts.bin.gz');

function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function decodeRawMesh(buffer) {
  if (buffer.byteLength < 16) {
    throw new Error('RAWBSM01 buffer is truncated.');
  }
  const magic = buffer.subarray(0, 8).toString('ascii');
  if (magic !== 'RAWBSM01') {
    throw new Error(`Unexpected raw mesh magic: ${magic}`);
  }
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const vertexCount = view.getUint32(8, true);
  const faceCount = view.getUint32(12, true);
  const posBytes = vertexCount * 3 * 4;
  const idxBytes = faceCount * 3 * 4;
  if (buffer.byteLength !== 16 + posBytes + idxBytes) {
    throw new Error('RAWBSM01 byte length mismatch.');
  }
  const positions = new Float32Array(vertexCount * 3);
  for (let i = 0; i < positions.length; i++) {
    positions[i] = view.getFloat32(16 + i * 4, true);
  }
  const indices = new Uint32Array(faceCount * 3);
  const idxOffset = 16 + posBytes;
  for (let i = 0; i < indices.length; i++) {
    indices[i] = view.getUint32(idxOffset + i * 4, true);
  }
  return { positions, indices };
}

function computeComponentTopologies(vertexCount, indices) {
  const parent = new Int32Array(vertexCount);
  for (let i = 0; i < vertexCount; i++) parent[i] = i;
  const find = (node) => {
    let root = node;
    while (parent[root] !== root) root = parent[root];
    let cur = node;
    while (parent[cur] !== root) {
      const next = parent[cur];
      parent[cur] = root;
      cur = next;
    }
    return root;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  for (let t = 0; t < indices.length; t += 3) {
    union(indices[t], indices[t + 1]);
    union(indices[t + 1], indices[t + 2]);
  }
  const comps = new Map();
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t];
    const b = indices[t + 1];
    const c = indices[t + 2];
    const root = find(a);
    let entry = comps.get(root);
    if (!entry) {
      entry = { verts: new Set(), edges: new Set(), faces: 0 };
      comps.set(root, entry);
    }
    entry.verts.add(a);
    entry.verts.add(b);
    entry.verts.add(c);
    entry.faces += 1;
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const lo = u < v ? u : v;
      const hi = u < v ? v : u;
      entry.edges.add(lo * 0x1000000 + hi);
    }
  }
  return [...comps.values()].map((entry) => ({
    vertices: entry.verts.size,
    edges: entry.edges.size,
    faces: entry.faces,
    euler: entry.verts.size - entry.edges.size + entry.faces,
  }));
}

function computeSignedVolume(positions, indices) {
  let volume6 = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3;
    const b = indices[t + 1] * 3;
    const c = indices[t + 2] * 3;
    const ax = positions[a];
    const ay = positions[a + 1];
    const az = positions[a + 2];
    const bx = positions[b];
    const by = positions[b + 1];
    const bz = positions[b + 2];
    const cx = positions[c];
    const cy = positions[c + 1];
    const cz = positions[c + 2];
    volume6 +=
      ax * (by * cz - bz * cy) +
      ay * (bz * cx - bx * cz) +
      az * (bx * cy - by * cx);
  }
  return volume6 / 6;
}

function computeBounds(positions) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let axis = 0; axis < 3; axis++) {
      const val = positions[i + axis];
      if (val < min[axis]) min[axis] = val;
      if (val > max[axis]) max[axis] = val;
    }
  }
  return { min, max };
}

function encodeBrainsm1Gzip(positions, indices) {
  const vertexCount = positions.length / 3;
  const faceCount = indices.length / 3;
  const byteLength = 16 + positions.length * 4 + indices.length * 4;
  const raw = new Uint8Array(byteLength);
  raw.set(new TextEncoder().encode('BRAINSM1'), 0);
  const view = new DataView(raw.buffer);
  view.setUint32(8, vertexCount, true);
  view.setUint32(12, faceCount, true);
  for (let i = 0; i < positions.length; i++) {
    view.setFloat32(16 + i * 4, positions[i], true);
  }
  const indexOffset = 16 + positions.length * 4;
  for (let i = 0; i < indices.length; i++) {
    view.setUint32(indexOffset + i * 4, indices[i], true);
  }
  const gzipped = Buffer.from(zlib.gzipSync(raw, { level: 9 }));
  // Zero gzip MTIME (bytes 4..7) and OS byte (byte 9) for deterministic builds.
  gzipped.writeUInt32LE(0, 4);
  gzipped[9] = 3;
  return gzipped;
}

async function checkHcpContainment(shellBounds) {
  try {
    const trkBytes = await fs.readFile(HCP_TRACTS_PATH);
    const decoded = decodeTractBinary(trkBytes);
    let totalPts = 0;
    let withinBounds = 0;
    const padMm = 2.0;
    const [minX, minY, minZ] = shellBounds.min;
    const [maxX, maxY, maxZ] = shellBounds.max;
    for (const streamlines of decoded.bundles.values()) {
      for (const pts of streamlines) {
        for (let i = 0; i < pts.length; i += 3) {
          totalPts++;
          const x = pts[i];
          const y = pts[i + 1];
          const z = pts[i + 2];
          if (
            x >= minX - padMm && x <= maxX + padMm &&
            y >= minY - padMm && y <= maxY + padMm &&
            z >= minZ - padMm && z <= maxZ + padMm
          ) {
            withinBounds++;
          }
        }
      }
    }
    const pct = totalPts > 0 ? (withinBounds / totalPts) * 100 : 0;
    console.log(
      `[glass-brain] HCP-1065 envelope check: ${withinBounds}/${totalPts} pts (${pct.toFixed(2)}%)`,
    );
    if (pct < 99.0) {
      throw new Error(`HCP-1065 bounds coverage unexpectedly low: ${pct.toFixed(2)}%`);
    }
  } catch (error) {
    if (error?.code === 'ENOENT') return;
    throw error;
  }
}

async function main() {
  execFileSync('python', [PYTHON_SCRIPT, '--output', TEMP_RAW_MESH], {
    cwd: ROOT,
    stdio: 'inherit',
  });

  const rawBytes = await fs.readFile(TEMP_RAW_MESH);
  const mesh = decodeRawMesh(rawBytes);
  await fs.rm(TEMP_RAW_MESH, { force: true });

  const signedVolume = computeSignedVolume(mesh.positions, mesh.indices);
  if (!(signedVolume > 900_000)) {
    throw new Error(`Unexpected glass-brain signed volume: ${signedVolume.toFixed(1)} mm^3`);
  }

  const components = computeComponentTopologies(mesh.positions.length / 3, mesh.indices);
  if (components.length !== 3 || components.some((comp) => comp.euler !== 2)) {
    throw new Error(
      `Expected 3 Genus-0 components (L/R Pial + Cerebellum/Brainstem), got: ` +
      `${JSON.stringify(components)}`,
    );
  }

  const bounds = computeBounds(mesh.positions);
  const [minX, minY, minZ] = bounds.min;
  const [maxX, maxY, maxZ] = bounds.max;
  if (
    minX < -90 || minX > -60 || maxX < 60 || maxX > 90 ||
    minY < -120 || minY > -90 || maxY < 60 || maxY > 90 ||
    minZ < -85 || minZ > -45 || maxZ < 65 || maxZ > 95
  ) {
    throw new Error(`Glass-brain bounds out of MNI152 range: ${JSON.stringify(bounds)}`);
  }

  await checkHcpContainment(bounds);

  const encoded = encodeBrainsm1Gzip(mesh.positions, mesh.indices);
  const decoded = decodeSurfaceTemplate(encoded);
  if (
    decoded.positions.length !== mesh.positions.length ||
    decoded.indices.length !== mesh.indices.length
  ) {
    throw new Error('Round-trip decode mismatch for glass-brain mesh');
  }

  await fs.mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
  await fs.writeFile(OUTPUT_PATH, encoded);

  const vertexCount = mesh.positions.length / 3;
  const faceCount = mesh.indices.length / 3;
  const digest = sha256Hex(encoded);
  console.log(
    `[glass-brain] ${vertexCount} vertices, ${faceCount} triangles (3 Genus-0 components), ` +
    `${encoded.byteLength} bytes (${(encoded.byteLength / 1024).toFixed(1)} KB), ` +
    `volume=${(signedVolume / 1000).toFixed(1)} cm^3, sha256=${digest.slice(0, 12)}`,
  );
  console.log(
    `[glass-brain] bounds mm: X[${minX.toFixed(1)}, ${maxX.toFixed(1)}] ` +
    `Y[${minY.toFixed(1)}, ${maxY.toFixed(1)}] Z[${minZ.toFixed(1)}, ${maxZ.toFixed(1)}]`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
