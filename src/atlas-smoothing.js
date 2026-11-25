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
  let coordinateCount = 0, indexCount = 0;
  const ids = new Set();
  for (const mesh of meshes) {
    if (!Number.isInteger(mesh.id) || ids.has(mesh.id)) throw new Error('联合平滑的脑区编号无效或重复。');
    if (!mesh.positions || mesh.positions.length % 3 || !mesh.indices || mesh.indices.length % 3) throw new Error('联合平滑的网格数据无效。');
    ids.add(mesh.id); coordinateCount += mesh.positions.length; indexCount += mesh.indices.length;
  }
  const positions = new Float32Array(coordinateCount);
  const indices = new Uint32Array(indexCount);
  const movementLimits = new Float32Array(coordinateCount / 3).fill(Infinity);
  const vertices = new Map(), regionMaps = new Map();
  let vertexCount = 0, indexOffset = 0;
  for (const mesh of meshes) {
    // Reuse the existing component-size protection, independently for each
    // source label. The tightest owner wins at a shared interface vertex.
    const local = createSmoothingData(mesh.positions, mesh.indices, spacing);
    const map = new Uint32Array(mesh.positions.length / 3);
    for (let vertex = 0; vertex < map.length; vertex++) {
      const at = vertex * 3;
      const key = [0, 1, 2].map(axis => Math.round(local.original[at + axis] / ATLAS_VERTEX_TOLERANCE)).join(',');
      let global = vertices.get(key);
      if (global === undefined) {
        global = vertexCount++; vertices.set(key, global);
        positions.set(local.original.subarray(at, at + 3), global * 3);
      }
      map[vertex] = global;
    }
    for (const component of local.components) {
      for (let cursor = component.start; cursor < component.end; cursor++) {
        const global = map[local.order[cursor]];
        movementLimits[global] = Math.min(movementLimits[global], component.maxDisplacement);
      }
    }
    for (const index of mesh.indices) indices[indexOffset++] = map[index];
    regionMaps.set(mesh.id, map);
  }
  // Duplicate interface faces are harmless here: createSmoothingData removes
  // duplicate neighbours. Their orientation does not affect this graph.
  const data = createSmoothingData(positions.subarray(0, vertexCount * 3), indices, spacing);
  data.vertexDisplacementLimits = movementLimits.slice(0, vertexCount);
  return { data, regionMaps };
}
