import { createSmoothingData } from './smoothing.js';

// Match the per-region merge tolerance. Coordinates are quantized by axis;
// coincident interfaces get one global vertex, without changing any label ID.
export const ATLAS_VERTEX_TOLERANCE = 0.0001;

/**
 * Build one smoothing graph for the currently generated atlas meshes.
 * Inputs must contain original (unsmoothed), indexed region geometry.
 * Each region map translates local vertex indices into the shared graph.
 */
export function createAtlasSmoothingData(meshes, spacing = 1) {
  let coordinateCount = 0;
  let indexCount = 0;
  const ids = new Set();
  for (const mesh of meshes) {
    if (!Number.isInteger(mesh.id) || ids.has(mesh.id)) throw new Error('联合平滑的脑区编号无效或重复。');
    if (!mesh.positions || mesh.positions.length % 3 || !mesh.indices || mesh.indices.length % 3) throw new Error('联合平滑的网格数据无效。');
    ids.add(mesh.id);
    coordinateCount += mesh.positions.length;
    indexCount += mesh.indices.length;
  }

  const maxVertices = coordinateCount / 3;
  const positions = new Float32Array(coordinateCount);
  const indices = new Uint32Array(indexCount);
  const movementLimits = new Float32Array(maxVertices).fill(Infinity);
  const regionMaps = new Map();

  let tableSize = 64;
  const minBuckets = Math.max(64, maxVertices);
  while (tableSize < minBuckets) tableSize <<= 1;
  const tableMask = tableSize - 1;
  const head = new Int32Array(tableSize).fill(-1);
  const next = new Int32Array(maxVertices);
  const keyX = new Int32Array(maxVertices);
  const keyY = new Int32Array(maxVertices);
  const keyZ = new Int32Array(maxVertices);
  const invTol = 1 / ATLAS_VERTEX_TOLERANCE;

  let vertexCount = 0;
  let indexOffset = 0;
  for (const mesh of meshes) {
    // Reuse the existing component-size protection, independently for each
    // source label. The tightest owner wins at a shared interface vertex.
    const local = createSmoothingData(mesh.positions, mesh.indices, spacing);
    const localCount = mesh.positions.length / 3;
    const map = new Uint32Array(localCount);
    const orig = local.original;

    for (let vertex = 0; vertex < localCount; vertex++) {
      const at = vertex * 3;
      const x = orig[at];
      const y = orig[at + 1];
      const z = orig[at + 2];
      const qx = Math.round(x * invTol) | 0;
      const qy = Math.round(y * invTol) | 0;
      const qz = Math.round(z * invTol) | 0;
      const hash = (Math.imul(qx, 73856093) ^ Math.imul(qy, 19349663) ^ Math.imul(qz, 83492791)) & tableMask;

      let global = head[hash];
      while (global !== -1) {
        if (keyX[global] === qx && keyY[global] === qy && keyZ[global] === qz) break;
        global = next[global];
      }
      if (global === -1) {
        global = vertexCount++;
        keyX[global] = qx;
        keyY[global] = qy;
        keyZ[global] = qz;
        const gAt = global * 3;
        positions[gAt] = x;
        positions[gAt + 1] = y;
        positions[gAt + 2] = z;
        next[global] = head[hash];
        head[hash] = global;
      }
      map[vertex] = global;
    }

    for (const component of local.components) {
      for (let cursor = component.start; cursor < component.end; cursor++) {
        const global = map[local.order[cursor]];
        if (component.maxDisplacement < movementLimits[global]) {
          movementLimits[global] = component.maxDisplacement;
        }
      }
    }
    const localIdx = mesh.indices;
    for (let i = 0; i < localIdx.length; i++) indices[indexOffset++] = map[localIdx[i]];
    regionMaps.set(mesh.id, map);
  }

  // Duplicate interface faces are harmless here: createSmoothingData removes
  // duplicate neighbours. Their orientation does not affect this graph.
  const data = createSmoothingData(positions.subarray(0, vertexCount * 3), indices, spacing);
  data.vertexDisplacementLimits = movementLimits.slice(0, vertexCount);
  return { data, regionMaps };
}
