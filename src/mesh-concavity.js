const MIN_RELATIVE_NORMAL = 1e-7;
const DEEP_CONCAVITY = 1 / 3;

/**
 * Compute a display-only concavity shade on an indexed mesh with outward winding.
 * Shared edges count once per incident face. The outward component of the local
 * edge offsets is divided by their total length, so the shade is scale-free.
 * Coordinates, winding and point/face identities remain the caller's.
 */
export function meshConcavity(positions, indices, { includeTriangle } = {}) {
  if (!positions || positions.length % 3 || !indices || indices.length % 3) {
    throw new Error('凹度着色需要完整的顶点和三角形索引。');
  }

  const count = positions.length / 3;
  const normalSums = new Float32Array(positions.length);
  const edgeSums = new Float32Array(positions.length);
  const areas = new Float32Array(count);
  const edgeLengths = new Float32Array(count);
  const shades = new Uint8Array(count);

  function addCorner(vertex, nx, ny, nz, area, dx, dy, dz, length) {
    const at = vertex * 3;
    normalSums[at] += nx;
    normalSums[at + 1] += ny;
    normalSums[at + 2] += nz;
    edgeSums[at] += dx;
    edgeSums[at + 1] += dy;
    edgeSums[at + 2] += dz;
    areas[vertex] += area;
    edgeLengths[vertex] += length;
  }

  function validVertex(id) {
    return Number.isInteger(id) && id >= 0 && id < count;
  }

  for (let face = 0; face < indices.length; face += 3) {
    const a = indices[face], b = indices[face + 1], c = indices[face + 2];
    if (!validVertex(a) || !validVertex(b) || !validVertex(c) || a === b || b === c || c === a) continue;
    const ia = a * 3, ib = b * 3, ic = c * 3;
    const abx = positions[ib] - positions[ia];
    const aby = positions[ib + 1] - positions[ia + 1];
    const abz = positions[ib + 2] - positions[ia + 2];
    const acx = positions[ic] - positions[ia];
    const acy = positions[ic + 1] - positions[ia + 1];
    const acz = positions[ic + 2] - positions[ia + 2];
    const bcx = acx - abx, bcy = acy - aby, bcz = acz - abz;
    const abSquared = abx * abx + aby * aby + abz * abz;
    const acSquared = acx * acx + acy * acy + acz * acz;
    const bcSquared = bcx * bcx + bcy * bcy + bcz * bcz;
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const area = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (!Number.isFinite(area) || area <= Math.max(abSquared, acSquared, bcSquared) * MIN_RELATIVE_NORMAL) continue;
    if (includeTriangle && !includeTriangle(a, b, c)) continue;

    const ab = Math.sqrt(abSquared), ac = Math.sqrt(acSquared), bc = Math.sqrt(bcSquared);
    addCorner(a, nx, ny, nz, area, abx + acx, aby + acy, abz + acz, ab + ac);
    addCorner(b, nx, ny, nz, area, bcx - abx, bcy - aby, bcz - abz, ab + bc);
    addCorner(c, nx, ny, nz, area, -acx - bcx, -acy - bcy, -acz - bcz, ac + bc);
  }

  for (let vertex = 0; vertex < count; vertex++) {
    const at = vertex * 3;
    const nx = normalSums[at], ny = normalSums[at + 1], nz = normalSums[at + 2];
    const normalLength = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (normalLength <= areas[vertex] * MIN_RELATIVE_NORMAL || edgeLengths[vertex] === 0) continue;
    const outwardOffset = nx * edgeSums[at] + ny * edgeSums[at + 1] + nz * edgeSums[at + 2];
    const concavity = outwardOffset / normalLength / edgeLengths[vertex];
    if (Number.isFinite(concavity) && concavity > 0) {
      shades[vertex] = Math.round(255 * Math.min(1, concavity / DEEP_CONCAVITY));
    }
  }

  return shades;
}

const LAPLACIAN_WEIGHT = 0.65;
const SCALAR_FAIRING_WEIGHT = 0.55;
const SULC_FAIRING_PASSES = 6;
const CURV_FAIRING_PASSES = 3;
const HIGH_RES_VERTEX_THRESHOLD = 20000;

function clamp(value, minValue, maxValue) {
  if (value < minValue) return minValue;
  if (value > maxValue) return maxValue;
  return value;
}

function smoothstep(edge0, edge1, value) {
  const span = edge1 - edge0;
  if (span === 0) return value < edge0 ? 0 : 1;
  const t = clamp((value - edge0) / span, 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Build a deduplicated flat CSR vertex-adjacency list in O(V + F) without
 * per-vertex Set/Map allocations. Works identically on open and closed meshes.
 */
function buildAdjacencyCsr(vertexCount, indices) {
  const rawCounts = new Uint32Array(vertexCount);
  const faceCount = indices.length;

  for (let face = 0; face < faceCount; face += 3) {
    const a = indices[face];
    const b = indices[face + 1];
    const c = indices[face + 2];
    if (
      a >= vertexCount || b >= vertexCount || c >= vertexCount ||
      a === b || b === c || c === a
    ) {
      continue;
    }
    rawCounts[a] += 2;
    rawCounts[b] += 2;
    rawCounts[c] += 2;
  }

  const rawOffsets = new Uint32Array(vertexCount + 1);
  for (let vertex = 0; vertex < vertexCount; vertex++) {
    rawOffsets[vertex + 1] = rawOffsets[vertex] + rawCounts[vertex];
  }

  const totalDirected = rawOffsets[vertexCount];
  const rawNeighbors = new Uint32Array(totalDirected);
  const writeCursor = rawOffsets.slice(0, vertexCount);

  for (let face = 0; face < faceCount; face += 3) {
    const a = indices[face];
    const b = indices[face + 1];
    const c = indices[face + 2];
    if (
      a >= vertexCount || b >= vertexCount || c >= vertexCount ||
      a === b || b === c || c === a
    ) {
      continue;
    }
    rawNeighbors[writeCursor[a]++] = b;
    rawNeighbors[writeCursor[a]++] = c;
    rawNeighbors[writeCursor[b]++] = c;
    rawNeighbors[writeCursor[b]++] = a;
    rawNeighbors[writeCursor[c]++] = a;
    rawNeighbors[writeCursor[c]++] = b;
  }

  // Deduplicate in-place using a vertex timestamp array (writePos <= readIdx always holds).
  const offsets = new Uint32Array(vertexCount + 1);
  const lastSeen = new Int32Array(vertexCount);
  lastSeen.fill(-1);
  let writePos = 0;

  for (let vertex = 0; vertex < vertexCount; vertex++) {
    offsets[vertex] = writePos;
    const start = rawOffsets[vertex];
    const end = rawOffsets[vertex + 1];
    for (let idx = start; idx < end; idx++) {
      const neighbor = rawNeighbors[idx];
      if (lastSeen[neighbor] === vertex) continue;
      lastSeen[neighbor] = vertex;
      rawNeighbors[writePos++] = neighbor;
    }
  }
  offsets[vertexCount] = writePos;

  return {
    offsets,
    neighbors: rawNeighbors.subarray(0, writePos),
  };
}

/**
 * Compute smooth area-weighted outward vertex normals.
 */
function computeAreaWeightedNormals(positions, indices, vertexCount) {
  const normals = new Float32Array(vertexCount * 3);
  const faceCount = indices.length;

  for (let face = 0; face < faceCount; face += 3) {
    const a = indices[face];
    const b = indices[face + 1];
    const c = indices[face + 2];
    if (
      a >= vertexCount || b >= vertexCount || c >= vertexCount ||
      a === b || b === c || c === a
    ) {
      continue;
    }

    const ia = a * 3;
    const ib = b * 3;
    const ic = c * 3;
    const abx = positions[ib] - positions[ia];
    const aby = positions[ib + 1] - positions[ia + 1];
    const abz = positions[ib + 2] - positions[ia + 2];
    const acx = positions[ic] - positions[ia];
    const acy = positions[ic + 1] - positions[ia + 1];
    const acz = positions[ic + 2] - positions[ia + 2];

    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) {
      continue;
    }

    normals[ia] += nx;
    normals[ia + 1] += ny;
    normals[ia + 2] += nz;
    normals[ib] += nx;
    normals[ib + 1] += ny;
    normals[ib + 2] += nz;
    normals[ic] += nx;
    normals[ic + 1] += ny;
    normals[ic + 2] += nz;
  }

  for (let vertex = 0; vertex < vertexCount; vertex++) {
    const at = vertex * 3;
    const nx = normals[at];
    const ny = normals[at + 1];
    const nz = normals[at + 2];
    const length = Math.hypot(nx, ny, nz);
    if (length > 1e-12) {
      const invLength = 1 / length;
      normals[at] = nx * invLength;
      normals[at + 1] = ny * invLength;
      normals[at + 2] = nz * invLength;
    } else {
      normals[at] = 0;
      normals[at + 1] = 0;
      normals[at + 2] = 0;
    }
  }

  return normals;
}

function computeCentroidAndSumSq(positions, vertexCount) {
  let sumX = 0;
  let sumY = 0;
  let sumZ = 0;
  let validCount = 0;

  for (let vertex = 0; vertex < vertexCount; vertex++) {
    const at = vertex * 3;
    const x = positions[at];
    const y = positions[at + 1];
    const z = positions[at + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    sumX += x;
    sumY += y;
    sumZ += z;
    validCount++;
  }

  if (validCount === 0) {
    return { cx: 0, cy: 0, cz: 0, sumSq: 0 };
  }

  const cx = sumX / validCount;
  const cy = sumY / validCount;
  const cz = sumZ / validCount;
  let sumSq = 0;

  for (let vertex = 0; vertex < vertexCount; vertex++) {
    const at = vertex * 3;
    const x = positions[at];
    const y = positions[at + 1];
    const z = positions[at + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    const dx = x - cx;
    const dy = y - cy;
    const dz = z - cz;
    sumSq += dx * dx + dy * dy + dz * dz;
  }

  return { cx, cy, cz, sumSq };
}

function runLaplacianPositionPass(source, target, offsets, neighbors, vertexCount, weight) {
  for (let vertex = 0; vertex < vertexCount; vertex++) {
    const at = vertex * 3;
    const start = offsets[vertex];
    const end = offsets[vertex + 1];
    const degree = end - start;
    if (degree === 0) {
      target[at] = source[at];
      target[at + 1] = source[at + 1];
      target[at + 2] = source[at + 2];
      continue;
    }

    let sumX = 0;
    let sumY = 0;
    let sumZ = 0;
    for (let idx = start; idx < end; idx++) {
      const nbrAt = neighbors[idx] * 3;
      sumX += source[nbrAt];
      sumY += source[nbrAt + 1];
      sumZ += source[nbrAt + 2];
    }

    const invDegree = 1 / degree;
    const avgX = sumX * invDegree;
    const avgY = sumY * invDegree;
    const avgZ = sumZ * invDegree;
    target[at] = source[at] + weight * (avgX - source[at]);
    target[at + 1] = source[at + 1] + weight * (avgY - source[at + 1]);
    target[at + 2] = source[at + 2] + weight * (avgZ - source[at + 2]);
  }
}

function fairScalarField(values, offsets, neighbors, passes, weight) {
  const vertexCount = values.length;
  let src = new Float32Array(values);
  let dst = new Float32Array(vertexCount);

  for (let pass = 0; pass < passes; pass++) {
    for (let vertex = 0; vertex < vertexCount; vertex++) {
      const start = offsets[vertex];
      const end = offsets[vertex + 1];
      const degree = end - start;
      if (degree === 0) {
        dst[vertex] = src[vertex];
        continue;
      }

      let sum = 0;
      for (let idx = start; idx < end; idx++) {
        sum += src[neighbors[idx]];
      }
      const average = sum / degree;
      dst[vertex] = src[vertex] + weight * (average - src[vertex]);
    }
    const swap = src;
    src = dst;
    dst = swap;
  }

  return src;
}

function sampleSortedPercentile(sortedValues, quantile) {
  const lastIndex = sortedValues.length - 1;
  if (lastIndex <= 0) return sortedValues[0] ?? 0;
  const position = quantile * lastIndex;
  const lower = Math.floor(position);
  const upper = Math.min(lastIndex, lower + 1);
  const fraction = position - lower;
  return sortedValues[lower] + (sortedValues[upper] - sortedValues[lower]) * fraction;
}

function normalizeByPercentiles(values) {
  const vertexCount = values.length;
  const normalized = new Float32Array(vertexCount);
  if (vertexCount === 0) return normalized;

  const sorted = new Float32Array(vertexCount);
  for (let i = 0; i < vertexCount; i++) {
    sorted[i] = Number.isFinite(values[i]) ? values[i] : 0;
  }
  sorted.sort();

  const p5 = sampleSortedPercentile(sorted, 0.05);
  const p50 = sampleSortedPercentile(sorted, 0.50);
  const p95 = sampleSortedPercentile(sorted, 0.95);
  const rawNegSpan = p50 - p5;
  const rawPosSpan = p95 - p50;
  if (Math.max(rawNegSpan, rawPosSpan) <= 1e-9) {
    return normalized;
  }

  const negSpan = rawNegSpan > 1e-9 ? rawNegSpan : rawPosSpan;
  const posSpan = rawPosSpan > 1e-9 ? rawPosSpan : rawNegSpan;

  for (let i = 0; i < vertexCount; i++) {
    const raw = Number.isFinite(values[i]) ? values[i] : p50;
    const centered = raw - p50;
    const span = centered >= 0 ? posSpan : negSpan;
    normalized[i] = clamp(centered / span, -1, 1);
  }

  return normalized;
}

/**
 * Compute smooth, noise-free multiscale cortical shading fields (macro sulcal
 * depth, fine local curvature, and ambient occlusion) on an indexed surface mesh.
 * Positive sulc/curv correspond to deep sulcal valleys; negative to gyral crowns.
 */
export function computeCorticalShadingFields(positions, indices) {
  if (!positions || positions.length % 3 !== 0 || !indices || indices.length % 3 !== 0) {
    throw new Error('皮层着色场计算需要完整的顶点坐标和三角形索引。');
  }

  const vertexCount = positions.length / 3;
  if (vertexCount === 0) {
    return {
      sulc: new Float32Array(0),
      curv: new Float32Array(0),
      ao: new Float32Array(0),
    };
  }

  const { offsets, neighbors } = buildAdjacencyCsr(vertexCount, indices);
  const baseNormals = computeAreaWeightedNormals(positions, indices, vertexCount);
  const baseStats = computeCentroidAndSumSq(positions, vertexCount);

  const macroPasses = vertexCount > HIGH_RES_VERTEX_THRESHOLD ? 32 : 14;
  const finePasses = vertexCount > HIGH_RES_VERTEX_THRESHOLD ? 3 : 2;
  const curvRaw = new Float32Array(vertexCount);

  let currentPositions = new Float32Array(positions);
  let nextPositions = new Float32Array(positions.length);

  for (let pass = 1; pass <= macroPasses; pass++) {
    runLaplacianPositionPass(
      currentPositions,
      nextPositions,
      offsets,
      neighbors,
      vertexCount,
      LAPLACIAN_WEIGHT
    );

    const swap = currentPositions;
    currentPositions = nextPositions;
    nextPositions = swap;

    if (pass === finePasses) {
      for (let vertex = 0; vertex < vertexCount; vertex++) {
        const at = vertex * 3;
        const dx = currentPositions[at] - positions[at];
        const dy = currentPositions[at + 1] - positions[at + 1];
        const dz = currentPositions[at + 2] - positions[at + 2];
        const projection =
          dx * baseNormals[at] +
          dy * baseNormals[at + 1] +
          dz * baseNormals[at + 2];
        curvRaw[vertex] = Number.isFinite(projection) ? projection : 0;
      }
    }
  }

  // Recenter and rescale smoothed hull to match base RMS radius to avoid global shrinkage bias.
  const hullStats = computeCentroidAndSumSq(currentPositions, vertexCount);
  const scale = hullStats.sumSq > 1e-12 && baseStats.sumSq > 0
    ? Math.sqrt(baseStats.sumSq / hullStats.sumSq)
    : 1;

  for (let vertex = 0; vertex < vertexCount; vertex++) {
    const at = vertex * 3;
    currentPositions[at] = baseStats.cx + (currentPositions[at] - hullStats.cx) * scale;
    currentPositions[at + 1] = baseStats.cy + (currentPositions[at + 1] - hullStats.cy) * scale;
    currentPositions[at + 2] = baseStats.cz + (currentPositions[at + 2] - hullStats.cz) * scale;
  }

  const hullNormals = computeAreaWeightedNormals(currentPositions, indices, vertexCount);
  const sulcRaw = new Float32Array(vertexCount);

  for (let vertex = 0; vertex < vertexCount; vertex++) {
    const at = vertex * 3;
    const dx = currentPositions[at] - positions[at];
    const dy = currentPositions[at + 1] - positions[at + 1];
    const dz = currentPositions[at + 2] - positions[at + 2];
    const depth =
      dx * hullNormals[at] +
      dy * hullNormals[at + 1] +
      dz * hullNormals[at + 2];
    sulcRaw[vertex] = Number.isFinite(depth) ? depth : 0;
  }

  const sulcFaired = fairScalarField(
    sulcRaw,
    offsets,
    neighbors,
    SULC_FAIRING_PASSES,
    SCALAR_FAIRING_WEIGHT
  );
  const curvFaired = fairScalarField(
    curvRaw,
    offsets,
    neighbors,
    CURV_FAIRING_PASSES,
    SCALAR_FAIRING_WEIGHT
  );

  const sulc = normalizeByPercentiles(sulcFaired);
  const curv = normalizeByPercentiles(curvFaired);
  const ao = new Float32Array(vertexCount);

  for (let vertex = 0; vertex < vertexCount; vertex++) {
    const macroOcclusion = smoothstep(-0.15, 0.95, sulc[vertex]);
    const fineOcclusion = smoothstep(0.05, 0.90, curv[vertex]);
    ao[vertex] = clamp(0.72 * macroOcclusion + 0.28 * fineOcclusion, 0, 1);
  }

  return { sulc, curv, ao };
}
