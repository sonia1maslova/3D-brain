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
