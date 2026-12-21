import { gunzipSync } from 'fflate';
import { decodeSurfaceTemplate } from '../surface-data.js';

const byteLimit = 32 * 1024 * 1024;

export function decodeGuideBrainBinary(compressedBytes) {
  const input =
    compressedBytes instanceof Uint8Array ? compressedBytes : new Uint8Array(compressedBytes);
  if (input.length < 18 || input.length > byteLimit) throw Error('Invalid guide archive');
  const footer = new DataView(input.buffer, input.byteOffset + input.length - 4, 4);
  const size = footer.getUint32(0, true);
  if (size < 16 || size > byteLimit) throw Error('Invalid guide size');

  // One extra byte exposes overlong streams even when the gzip footer understates the size.
  const bytes = gunzipSync(input, { out: new Uint8Array(size + 1) });
  const decoder = new TextDecoder('utf-8', { fatal: true });
  if (bytes.length !== size || decoder.decode(bytes.subarray(0, 8)) !== 'GUIDBM01') {
    throw Error('Invalid guide signature or size');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, size);
  const end = 12 + view.getUint32(8, true);
  if (end > size || end > 262144) throw Error('Invalid guide header');
  const entries = JSON.parse(decoder.decode(bytes.subarray(12, end)));
  if (!Array.isArray(entries) || !entries.length || entries.length > 128) {
    throw Error('Invalid guide mesh count');
  }

  let offset = end + ((4 - (end % 4)) % 4);
  const meshes = Object.create(null);
  for (const entry of entries) {
    const { key, vertices, faces, center } = entry;
    if (
      typeof key !== 'string' ||
      !/^[a-z0-9_]{1,64}$/.test(key) ||
      meshes[key] ||
      !Number.isInteger(vertices) ||
      vertices < 3 ||
      vertices > 65536 ||
      !Number.isInteger(faces) ||
      faces < 1 ||
      faces > 500000 ||
      !Array.isArray(center) ||
      center.length !== 3 ||
      !center.every(Number.isFinite) ||
      offset + (vertices + faces) * 6 > size
    ) {
      throw Error('Invalid guide mesh descriptor');
    }
    const positions = new Float32Array(vertices * 3);
    const indices = new Uint16Array(faces * 3);
    for (let index = 0; index < positions.length; index += 1) {
      positions[index] = view.getInt16(offset, true) / 20;
      offset += 2;
    }
    for (let index = 0; index < indices.length; index += 1) {
      const vertex = view.getUint16(offset, true);
      if (vertex >= vertices) throw Error('Invalid guide triangle');
      indices[index] = vertex;
      offset += 2;
    }
    meshes[key] = { ...entry, positions, indices };
  }
  if (offset !== size) throw Error('Unexpected guide payload');
  return meshes;
}

async function loadBinary(path, decode) {
  const response = await fetch(path);
  if (!response.ok) throw Error(path + ' HTTP ' + response.status);
  return decode(await response.arrayBuffer());
}

export async function loadGuide3DAssets() {
  const [shell, meshes] = await Promise.all([
    loadBinary('./surface/mni152-glass-brain.bin.gz', decodeSurfaceTemplate),
    loadBinary('./guide-assets/guide-brain.bin.gz', decodeGuideBrainBinary),
  ]);
  return { shell, meshes };
}
