// Display-only Taubin smoothing. Each cycle averages neighbouring vertices and
// then applies a reverse step, reducing the shrinkage of plain Laplacian smoothing.
// Original coordinates and triangle indices are never changed.
export const SMOOTHING_LEVELS = Object.freeze([
  { name: '原始', cycles: 0, displacement: 0 },
  // The previous strongest preset used 24 cycles and retained visible voxel
  // ridges. It is now the light preset; medium/high smooth a wider neighbourhood.
  { name: '轻度', cycles: 24, displacement: 1.0 },
  { name: '中等', cycles: 90, displacement: 1.8 },
  { name: '较强', cycles: 220, displacement: 3.0 },
]);

export function normalizeSmoothingLevel(level) {
  const value = Number(level);
  return Number.isFinite(value) ? Math.max(0, Math.min(3, Math.round(value))) : 2;
}

/** Build a compact, unique adjacency list for an indexed triangle mesh. */
export function createSmoothingData(positions, indices, spacing = 1) {
  if (!positions || positions.length % 3 || !indices || indices.length % 3) throw new Error('平滑网格的顶点或三角形数据无效。');
  const original = Float32Array.from(positions);
  if (!original.every(Number.isFinite)) throw new Error('平滑网格包含无效坐标。');
  const count = original.length / 3, degree = new Uint32Array(count);
  for (let p = 0; p < indices.length; p += 3) {
    const a = indices[p], b = indices[p + 1], c = indices[p + 2];
    if (![a,b,c].every(i => Number.isInteger(i) && i >= 0 && i < count)) throw new Error('平滑网格包含无效的顶点编号。');
    if (a === b || b === c || a === c) continue;
    degree[a] += 2; degree[b] += 2; degree[c] += 2;
  }
  const offsets = new Uint32Array(count + 1);
  for (let i = 0; i < count; i++) offsets[i + 1] = offsets[i] + degree[i];
  const adjacent = new Uint32Array(offsets[count]), cursor = offsets.slice(0, count);
  for (let p = 0; p < indices.length; p += 3) {
    const a = indices[p], b = indices[p + 1], c = indices[p + 2];
    if (a === b || b === c || a === c) continue;
    adjacent[cursor[a]++] = b; adjacent[cursor[a]++] = c;
    adjacent[cursor[b]++] = a; adjacent[cursor[b]++] = c;
    adjacent[cursor[c]++] = a; adjacent[cursor[c]++] = b;
  }
  let written = 0;
  for (let i = 0; i < count; i++) {
    const start = offsets[i];
    const end = offsets[i + 1];
    const span = end - start;
    if (span <= 32) {
      for (let p = start + 1; p < end; p++) {
        const key = adjacent[p];
        let q = p - 1;
        while (q >= start && adjacent[q] > key) {
          adjacent[q + 1] = adjacent[q];
          q--;
        }
        adjacent[q + 1] = key;
      }
    } else {
      adjacent.subarray(start, end).sort();
    }
    offsets[i] = written;
    let previous = -1;
    for (let p = start; p < end; p++) {
      const vertex = adjacent[p];
      if (vertex !== previous) adjacent[written++] = vertex;
      previous = vertex;
    }
  }
  offsets[count] = written;
  const neighbors = adjacent.slice(0, written);

  // Treat disconnected components separately. Small components receive a tight
  // size-relative movement limit so a tiny nucleus/island cannot collapse.
  const order = new Uint32Array(count), seen = new Uint8Array(count), components = [];
  let ordered = 0;
  for (let seed = 0; seed < count; seed++) {
    if (seen[seed]) continue;
    const start = ordered; order[ordered++] = seed; seen[seed] = 1;
    const center = [0,0,0];
    for (let head = start; head < ordered; head++) {
      const v = order[head];
      for (let axis = 0; axis < 3; axis++) center[axis] += original[v * 3 + axis];
      for (let p = offsets[v]; p < offsets[v + 1]; p++) {
        const next = neighbors[p];
        if (!seen[next]) { seen[next] = 1; order[ordered++] = next; }
      }
    }
    const size = ordered - start;
    for (let axis = 0; axis < 3; axis++) center[axis] /= size;
    let squaredRadius = 0;
    for (let p = start; p < ordered; p++) for (let axis = 0; axis < 3; axis++) squaredRadius += (original[order[p] * 3 + axis] - center[axis]) ** 2;
    const fraction = 0.025 + 0.325 * Math.max(0, Math.min(1, (size - 32) / 512));
    components.push({ start, end: ordered, center, maxDisplacement: Math.sqrt(squaredRadius / size) * fraction });
  }
  return { original, offsets, neighbors, order, components, spacing: Number.isFinite(spacing) && spacing > 0 ? spacing : 1 };
}

/** Return new positions without mutating source data; level 0 restores exactly. */
export function smoothPositions(data, level) {
  const setting = SMOOTHING_LEVELS[normalizeSmoothingLevel(level)];
  const { original, offsets, neighbors, order, components } = data;
  let current = original.slice(), next = new Float32Array(original.length);
  if (!setting.cycles) return current;
  const count = original.length / 3;
  const invDegree = new Float32Array(count);
  for (let vertex = 0; vertex < count; vertex++) {
    const degree = offsets[vertex + 1] - offsets[vertex];
    invDegree[vertex] = degree ? 1 / degree : 0;
  }
  const neighbors3 = new Uint32Array(neighbors.length);
  for (let p = 0; p < neighbors.length; p++) neighbors3[p] = neighbors[p] * 3;
  const step = coefficient => {
    const cur = current;
    const nxt = next;
    for (let vertex = 0; vertex < count; vertex++) {
      const start = offsets[vertex];
      const end = offsets[vertex + 1];
      const at = vertex * 3;
      const inv = invDegree[vertex];
      if (inv === 0) {
        nxt[at] = cur[at];
        nxt[at + 1] = cur[at + 1];
        nxt[at + 2] = cur[at + 2];
        continue;
      }
      let x = 0;
      let y = 0;
      let z = 0;
      for (let p = start; p < end; p++) {
        const neighbor = neighbors3[p];
        x += cur[neighbor];
        y += cur[neighbor + 1];
        z += cur[neighbor + 2];
      }
      const cx = cur[at];
      const cy = cur[at + 1];
      const cz = cur[at + 2];
      nxt[at] = cx + coefficient * (x * inv - cx);
      nxt[at + 1] = cy + coefficient * (y * inv - cy);
      nxt[at + 2] = cz + coefficient * (z * inv - cz);
    }
    current = nxt;
    next = cur;
  };
  // Closely balanced steps remove low-scale ridges without the visible
  // contraction of repeated positive averaging or excessive pass-band growth.
  for (let cycle = 0; cycle < setting.cycles; cycle++) { step(0.52); step(-0.53); }

  for (const component of components) {
    const { start, end, center } = component, size = end - start, drift = [0,0,0];
    for (let p = start; p < end; p++) for (let axis = 0; axis < 3; axis++) drift[axis] += current[order[p] * 3 + axis];
    for (let axis = 0; axis < 3; axis++) drift[axis] = drift[axis] / size - center[axis];
    const componentLimit = Math.min(setting.displacement * data.spacing, component.maxDisplacement);
    for (let p = start; p < end; p++) {
      const limit = data.vertexDisplacementLimits ? Math.min(componentLimit, data.vertexDisplacementLimits[order[p]]) : componentLimit;
      const at = order[p] * 3, dx = current[at] - drift[0] - original[at], dy = current[at + 1] - drift[1] - original[at + 1], dz = current[at + 2] - drift[2] - original[at + 2];
      const distance = Math.hypot(dx,dy,dz), scale = distance > limit ? limit / distance : 1;
      current[at] = original[at] + dx * scale; current[at + 1] = original[at + 1] + dy * scale; current[at + 2] = original[at + 2] + dz * scale;
    }
  }
  return current;
}
