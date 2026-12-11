// A consistent six-tetrahedra decomposition avoids an external geometry dependency.
// Binary labels are sampled at voxel centres; the isosurface lies at 0.5.
// Optional smoothVox (1..4) applies an SPM/nii_nii2atlas-style separable 3D
// Gaussian blur in voxel space before linear-interpolated marching tetrahedra.
const CORNERS_X = Int8Array.from([0, 1, 1, 0, 0, 1, 1, 0]);
const CORNERS_Y = Int8Array.from([0, 0, 1, 1, 0, 0, 1, 1]);
const CORNERS_Z = Int8Array.from([0, 0, 0, 0, 1, 1, 1, 1]);
const TETRA_FLAT = Int8Array.from([
  0, 5, 1, 6,
  0, 1, 2, 6,
  0, 2, 3, 6,
  0, 3, 7, 6,
  0, 7, 4, 6,
  0, 4, 5, 6,
]);
const MAX_TRIANGLES = 2_000_000;
const FWHM_TO_SIGMA = 1 / Math.sqrt(8 * Math.LN2);
const DEFAULT_SMOOTH_VOX_THRESH = 0.555;

export function normalizeSmoothVox(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.min(4, Math.round(n))) : 0;
}

function gaussianKernel1D(fwhm) {
  const sigma = fwhm * FWHM_TO_SIGMA;
  const radius = Math.max(1, Math.ceil(3 * sigma));
  const kernel = new Float32Array(radius * 2 + 1);
  let sum = 0;
  for (let k = -radius; k <= radius; k++) {
    const w = Math.exp(-0.5 * (k / sigma) ** 2);
    kernel[k + radius] = w;
    sum += w;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] /= sum;
  return { kernel, radius };
}

/**
 * Fast typed-array open-addressing vertex welder matching mergeVertices(tolerance).
 * Allocates zero per-vertex strings or JS objects.
 */
export function weldPositions(positions, tolerance = 0.0001) {
  const vertexInputCount = Math.floor((positions?.length || 0) / 3);
  if (vertexInputCount === 0) {
    return { positions: new Float32Array(0), indices: new Uint32Array(0) };
  }
  const invTol = 1 / tolerance;
  let tableSize = 64;
  const minBuckets = Math.max(64, vertexInputCount);
  while (tableSize < minBuckets) tableSize <<= 1;
  const tableMask = tableSize - 1;

  const head = new Int32Array(tableSize).fill(-1);
  const next = new Int32Array(vertexInputCount);
  const keyX = new Int32Array(vertexInputCount);
  const keyY = new Int32Array(vertexInputCount);
  const keyZ = new Int32Array(vertexInputCount);
  const uniquePositions = new Float32Array(vertexInputCount * 3);
  const indices = new Uint32Array(vertexInputCount);
  let uniqueCount = 0;

  for (let i = 0; i < vertexInputCount; i++) {
    const base = i * 3;
    const x = positions[base];
    const y = positions[base + 1];
    const z = positions[base + 2];
    const qx = Math.round(x * invTol) | 0;
    const qy = Math.round(y * invTol) | 0;
    const qz = Math.round(z * invTol) | 0;
    const hash = (Math.imul(qx, 73856093) ^ Math.imul(qy, 19349663) ^ Math.imul(qz, 83492791)) & tableMask;

    let match = head[hash];
    while (match !== -1) {
      if (keyX[match] === qx && keyY[match] === qy && keyZ[match] === qz) break;
      match = next[match];
    }
    if (match === -1) {
      match = uniqueCount++;
      keyX[match] = qx;
      keyY[match] = qy;
      keyZ[match] = qz;
      const outBase = match * 3;
      uniquePositions[outBase] = x;
      uniquePositions[outBase + 1] = y;
      uniquePositions[outBase + 2] = z;
      next[match] = head[hash];
      head[hash] = match;
    }
    indices[i] = match;
  }

  return {
    positions: uniquePositions.slice(0, uniqueCount * 3),
    indices,
  };
}

function extractSmoothedRegionMesh(volume, region, smoothVox, emit) {
  const { dims: [nx, ny, nz], data } = volume;
  const [minX, minY, minZ, maxX, maxY, maxZ] = region.bounds;
  const { kernel, radius } = gaussianKernel1D(smoothVox);
  const pad = radius + 1;
  const x0 = minX - pad;
  const y0 = minY - pad;
  const z0 = minZ - pad;
  const sx = (maxX - minX + 1) + 2 * pad;
  const sy = (maxY - minY + 1) + 2 * pad;
  const sz = (maxZ - minZ + 1) + 2 * pad;
  const plane = sx * sy;
  const total = plane * sz;
  const bufA = new Float32Array(total);
  const bufB = new Float32Array(total);

  let any = false;
  const zStart = Math.max(0, minZ);
  const zEnd = Math.min(nz - 1, maxZ);
  const yStart = Math.max(0, minY);
  const yEnd = Math.min(ny - 1, maxY);
  const xStart = Math.max(0, minX);
  const xEnd = Math.min(nx - 1, maxX);
  const regionId = region.id;

  for (let z = zStart; z <= zEnd; z++) {
    const zOffSrc = nx * ny * z;
    const zOffDst = plane * (z - z0);
    for (let y = yStart; y <= yEnd; y++) {
      const yOffSrc = zOffSrc + nx * y;
      const yOffDst = zOffDst + sx * (y - y0);
      for (let x = xStart; x <= xEnd; x++) {
        if (data[yOffSrc + x] === regionId) {
          bufA[yOffDst + (x - x0)] = 1;
          any = true;
        }
      }
    }
  }
  if (!any) return;

  // Separable 3D Gaussian blur (X -> Y -> Z) using sparse scatter skips empty voxels.
  // Because pad = radius + 1, every non-zero voxel scatters strictly inside [1..s-2],
  // preserving an exact zero 1-voxel outer shell for closed isosurfaces.
  const kLen = radius * 2 + 1;
  for (let z = pad; z <= sz - 1 - pad; z++) {
    const zOff = plane * z;
    for (let y = pad; y <= sy - 1 - pad; y++) {
      const row = zOff + sx * y;
      for (let x = pad; x <= sx - 1 - pad; x++) {
        const val = bufA[row + x];
        if (val === 0) continue;
        const base = row + x - radius;
        for (let k = 0; k < kLen; k++) {
          bufB[base + k] += val * kernel[k];
        }
      }
    }
  }

  bufA.fill(0);
  for (let z = pad; z <= sz - 1 - pad; z++) {
    const zOff = plane * z;
    for (let y = pad; y <= sy - 1 - pad; y++) {
      const row = zOff + sx * y;
      for (let x = 1; x < sx - 1; x++) {
        const val = bufB[row + x];
        if (val === 0) continue;
        let dst = zOff + sx * (y - radius) + x;
        for (let k = 0; k < kLen; k++, dst += sx) {
          bufA[dst] += val * kernel[k];
        }
      }
    }
  }

  bufB.fill(0);
  let maxVal = 0;
  for (let z = pad; z <= sz - 1 - pad; z++) {
    const zOff = plane * z;
    for (let y = 1; y < sy - 1; y++) {
      const rowOff = sx * y;
      const srcRow = zOff + rowOff;
      for (let x = 1; x < sx - 1; x++) {
        const val = bufA[srcRow + x];
        if (val === 0) continue;
        let dst = plane * (z - radius) + rowOff + x;
        for (let k = 0; k < kLen; k++, dst += plane) {
          const nextVal = bufB[dst] + val * kernel[k];
          bufB[dst] = nextVal;
          if (nextVal > maxVal) maxVal = nextVal;
        }
      }
    }
  }
  if (maxVal <= 1e-6) return;

  // Match nii_nii2atlas relative threshold (0.555 * peak) so tiny nuclei survive instead of vanishing.
  const iso = DEFAULT_SMOOTH_VOX_THRESH * maxVal;
  const cx = new Float64Array(8);
  const cy = new Float64Array(8);
  const cz = new Float64Array(8);
  const cv = new Float64Array(8);
  const ci = new Uint8Array(8);
  const inIdx = new Int8Array(4);
  const outIdx = new Int8Array(4);

  for (let z = 0; z < sz - 1; z++) {
    const z0Off = plane * z;
    const z1Off = z0Off + plane;
    const wz0 = z0 + z;
    const wz1 = wz0 + 1;
    for (let y = 0; y < sy - 1; y++) {
      const y0Off = sx * y;
      const y1Off = y0Off + sx;
      const wy0 = y0 + y;
      const wy1 = wy0 + 1;
      const b00 = z0Off + y0Off;
      const b01 = z0Off + y1Off;
      const b10 = z1Off + y0Off;
      const b11 = z1Off + y1Off;

      for (let x = 0; x < sx - 1; x++) {
        const v0 = bufB[b00 + x];
        const v1 = bufB[b00 + x + 1];
        const v2 = bufB[b01 + x + 1];
        const v3 = bufB[b01 + x];
        const v4 = bufB[b10 + x];
        const v5 = bufB[b10 + x + 1];
        const v6 = bufB[b11 + x + 1];
        const v7 = bufB[b11 + x];

        const i0 = v0 >= iso ? 1 : 0;
        const i1 = v1 >= iso ? 1 : 0;
        const i2 = v2 >= iso ? 1 : 0;
        const i3 = v3 >= iso ? 1 : 0;
        const i4 = v4 >= iso ? 1 : 0;
        const i5 = v5 >= iso ? 1 : 0;
        const i6 = v6 >= iso ? 1 : 0;
        const i7 = v7 >= iso ? 1 : 0;
        const occupied = i0 + i1 + i2 + i3 + i4 + i5 + i6 + i7;
        if (occupied === 0 || occupied === 8) continue;

        const wx0 = x0 + x;
        const wx1 = wx0 + 1;
        cx[0] = wx0; cy[0] = wy0; cz[0] = wz0; cv[0] = v0; ci[0] = i0;
        cx[1] = wx1; cy[1] = wy0; cz[1] = wz0; cv[1] = v1; ci[1] = i1;
        cx[2] = wx1; cy[2] = wy1; cz[2] = wz0; cv[2] = v2; ci[2] = i2;
        cx[3] = wx0; cy[3] = wy1; cz[3] = wz0; cv[3] = v3; ci[3] = i3;
        cx[4] = wx0; cy[4] = wy0; cz[4] = wz1; cv[4] = v4; ci[4] = i4;
        cx[5] = wx1; cy[5] = wy0; cz[5] = wz1; cv[5] = v5; ci[5] = i5;
        cx[6] = wx1; cy[6] = wy1; cz[6] = wz1; cv[6] = v6; ci[6] = i6;
        cx[7] = wx0; cy[7] = wy1; cz[7] = wz1; cv[7] = v7; ci[7] = i7;

        for (let t = 0; t < 24; t += 4) {
          let inCount = 0;
          let outCount = 0;
          for (let k = 0; k < 4; k++) {
            const c = TETRA_FLAT[t + k];
            if (ci[c]) inIdx[inCount++] = c;
            else outIdx[outCount++] = c;
          }
          if (inCount === 0 || outCount === 0) continue;

          let ox = 0;
          let oy = 0;
          let oz = 0;
          const invOut = 1 / outCount;
          const invIn = 1 / inCount;
          for (let k = 0; k < outCount; k++) {
            const c = outIdx[k];
            ox += cx[c] * invOut;
            oy += cy[c] * invOut;
            oz += cz[c] * invOut;
          }
          for (let k = 0; k < inCount; k++) {
            const c = inIdx[k];
            ox -= cx[c] * invIn;
            oy -= cy[c] * invIn;
            oz -= cz[c] * invIn;
          }

          if (inCount === 1 || inCount === 3) {
            const single = inCount === 1 ? inIdx[0] : outIdx[0];
            const m0 = inCount === 1 ? outIdx[0] : inIdx[0];
            const m1 = inCount === 1 ? outIdx[1] : inIdx[1];
            const m2 = inCount === 1 ? outIdx[2] : inIdx[2];

            const sx0 = cx[single];
            const sy0 = cy[single];
            const sz0 = cz[single];
            const sv0 = cv[single];

            const d0 = cv[m0] - sv0;
            const t0 = Math.abs(d0) > 1e-12 ? Math.max(0, Math.min(1, (iso - sv0) / d0)) : 0.5;
            const d1 = cv[m1] - sv0;
            const t1 = Math.abs(d1) > 1e-12 ? Math.max(0, Math.min(1, (iso - sv0) / d1)) : 0.5;
            const d2 = cv[m2] - sv0;
            const t2 = Math.abs(d2) > 1e-12 ? Math.max(0, Math.min(1, (iso - sv0) / d2)) : 0.5;

            emit(
              sx0 + t0 * (cx[m0] - sx0), sy0 + t0 * (cy[m0] - sy0), sz0 + t0 * (cz[m0] - sz0),
              sx0 + t1 * (cx[m1] - sx0), sy0 + t1 * (cy[m1] - sy0), sz0 + t1 * (cz[m1] - sz0),
              sx0 + t2 * (cx[m2] - sx0), sy0 + t2 * (cy[m2] - sy0), sz0 + t2 * (cz[m2] - sz0),
              ox, oy, oz,
            );
          } else {
            const a0 = inIdx[0];
            const a1 = inIdx[1];
            const b0 = outIdx[0];
            const b1 = outIdx[1];

            const dA = cv[b0] - cv[a0];
            const tA = Math.abs(dA) > 1e-12 ? Math.max(0, Math.min(1, (iso - cv[a0]) / dA)) : 0.5;
            const ax = cx[a0] + tA * (cx[b0] - cx[a0]);
            const ay = cy[a0] + tA * (cy[b0] - cy[a0]);
            const az = cz[a0] + tA * (cz[b0] - cz[a0]);

            const dB = cv[b1] - cv[a0];
            const tB = Math.abs(dB) > 1e-12 ? Math.max(0, Math.min(1, (iso - cv[a0]) / dB)) : 0.5;
            const bx = cx[a0] + tB * (cx[b1] - cx[a0]);
            const by = cy[a0] + tB * (cy[b1] - cy[a0]);
            const bz = cz[a0] + tB * (cz[b1] - cz[a0]);

            const dC = cv[b0] - cv[a1];
            const tC = Math.abs(dC) > 1e-12 ? Math.max(0, Math.min(1, (iso - cv[a1]) / dC)) : 0.5;
            const px = cx[a1] + tC * (cx[b0] - cx[a1]);
            const py = cy[a1] + tC * (cy[b0] - cy[a1]);
            const pz = cz[a1] + tC * (cz[b0] - cz[a1]);

            const dD = cv[b1] - cv[a1];
            const tD = Math.abs(dD) > 1e-12 ? Math.max(0, Math.min(1, (iso - cv[a1]) / dD)) : 0.5;
            const dx = cx[a1] + tD * (cx[b1] - cx[a1]);
            const dy = cy[a1] + tD * (cy[b1] - cy[a1]);
            const dz = cz[a1] + tD * (cz[b1] - cz[a1]);

            emit(ax, ay, az, bx, by, bz, px, py, pz, ox, oy, oz);
            emit(bx, by, bz, dx, dy, dz, px, py, pz, ox, oy, oz);
          }
        }
      }
    }
  }
}

export function extractRegionMesh(volume, region, options = {}) {
  const smoothVox = normalizeSmoothVox(options.smoothVox);
  const { dims: [nx, ny, nz], data, affine: m } = volume;
  const [minX, minY, minZ, maxX, maxY, maxZ] = region.bounds;
  let capacity = Math.max(1024, Math.min(region.count * 18, 65536));
  let positions = new Float32Array(capacity);
  let length = 0;

  const m0 = m[0], m1 = m[1], m2 = m[2], m3 = m[3];
  const m4 = m[4], m5 = m[5], m6 = m[6], m7 = m[7];
  const m8 = m[8], m9 = m[9], m10 = m[10], m11 = m[11];
  const reflection = m0 * (m5 * m10 - m6 * m9) - m1 * (m4 * m10 - m6 * m8) + m2 * (m4 * m9 - m5 * m8);
  const reflectNeg = reflection < 0;

  function emit(px, py, pz, qx, qy, qz, rx, ry, rz, ox, oy, oz) {
    // Work in voxel space for winding, then preserve outward orientation across reflections.
    const ux = qx - px;
    const uy = qy - py;
    const uz = qz - pz;
    const vx = rx - px;
    const vy = ry - py;
    const vz = rz - pz;
    const dot = (uy * vz - uz * vy) * ox + (uz * vx - ux * vz) * oy + (ux * vy - uy * vx) * oz;
    if ((dot < 0) !== reflectNeg) {
      const tx = qx; qx = rx; rx = tx;
      const ty = qy; qy = ry; ry = ty;
      const tz = qz; qz = rz; rz = tz;
    }
    if (length / 9 >= MAX_TRIANGLES) {
      throw new Error(`脑区 ${region.id} 的网格超过 200 万个三角形，请先降低图谱分辨率。`);
    }
    if (length + 9 > capacity) {
      capacity = Math.min(MAX_TRIANGLES * 9, Math.max(capacity * 2, length + 9));
      const larger = new Float32Array(capacity);
      larger.set(positions);
      positions = larger;
    }
    positions[length] = m0 * px + m1 * py + m2 * pz + m3;
    positions[length + 1] = m4 * px + m5 * py + m6 * pz + m7;
    positions[length + 2] = m8 * px + m9 * py + m10 * pz + m11;
    positions[length + 3] = m0 * qx + m1 * qy + m2 * qz + m3;
    positions[length + 4] = m4 * qx + m5 * qy + m6 * qz + m7;
    positions[length + 5] = m8 * qx + m9 * qy + m10 * qz + m11;
    positions[length + 6] = m0 * rx + m1 * ry + m2 * rz + m3;
    positions[length + 7] = m4 * rx + m5 * ry + m6 * rz + m7;
    positions[length + 8] = m8 * rx + m9 * ry + m10 * rz + m11;
    length += 9;
  }

  if (smoothVox > 0) {
    extractSmoothedRegionMesh(volume, region, smoothVox, emit);
    return { id: region.id, positions: positions.slice(0, length), smoothVox };
  }

  const cx = new Int32Array(8);
  const cy = new Int32Array(8);
  const cz = new Int32Array(8);
  const ci = new Uint8Array(8);
  const inIdx = new Int8Array(4);
  const outIdx = new Int8Array(4);
  const regionId = region.id;

  for (let z = minZ - 1; z <= maxZ; z++) {
    for (let y = minY - 1; y <= maxY; y++) {
      for (let x = minX - 1; x <= maxX; x++) {
        let occupied = 0;
        for (let c = 0; c < 8; c++) {
          const i = x + CORNERS_X[c];
          const j = y + CORNERS_Y[c];
          const k = z + CORNERS_Z[c];
          const inside = i >= 0 && j >= 0 && k >= 0 && i < nx && j < ny && k < nz
            && data[i + nx * (j + ny * k)] === regionId ? 1 : 0;
          ci[c] = inside;
          occupied += inside;
          cx[c] = i;
          cy[c] = j;
          cz[c] = k;
        }
        if (occupied === 0 || occupied === 8) continue;

        for (let t = 0; t < 24; t += 4) {
          let inCount = 0;
          let outCount = 0;
          for (let k = 0; k < 4; k++) {
            const c = TETRA_FLAT[t + k];
            if (ci[c]) inIdx[inCount++] = c;
            else outIdx[outCount++] = c;
          }
          if (inCount === 0 || outCount === 0) continue;

          let ox = 0;
          let oy = 0;
          let oz = 0;
          const invOut = 1 / outCount;
          const invIn = 1 / inCount;
          for (let k = 0; k < outCount; k++) {
            const c = outIdx[k];
            ox += cx[c] * invOut;
            oy += cy[c] * invOut;
            oz += cz[c] * invOut;
          }
          for (let k = 0; k < inCount; k++) {
            const c = inIdx[k];
            ox -= cx[c] * invIn;
            oy -= cy[c] * invIn;
            oz -= cz[c] * invIn;
          }

          if (inCount === 1 || inCount === 3) {
            const single = inCount === 1 ? inIdx[0] : outIdx[0];
            const m0Idx = inCount === 1 ? outIdx[0] : inIdx[0];
            const m1Idx = inCount === 1 ? outIdx[1] : inIdx[1];
            const m2Idx = inCount === 1 ? outIdx[2] : inIdx[2];
            emit(
              (cx[single] + cx[m0Idx]) * 0.5, (cy[single] + cy[m0Idx]) * 0.5, (cz[single] + cz[m0Idx]) * 0.5,
              (cx[single] + cx[m1Idx]) * 0.5, (cy[single] + cy[m1Idx]) * 0.5, (cz[single] + cz[m1Idx]) * 0.5,
              (cx[single] + cx[m2Idx]) * 0.5, (cy[single] + cy[m2Idx]) * 0.5, (cz[single] + cz[m2Idx]) * 0.5,
              ox, oy, oz,
            );
          } else {
            const a0 = inIdx[0];
            const a1 = inIdx[1];
            const b0 = outIdx[0];
            const b1 = outIdx[1];
            const ax = (cx[a0] + cx[b0]) * 0.5;
            const ay = (cy[a0] + cy[b0]) * 0.5;
            const az = (cz[a0] + cz[b0]) * 0.5;
            const bx = (cx[a0] + cx[b1]) * 0.5;
            const by = (cy[a0] + cy[b1]) * 0.5;
            const bz = (cz[a0] + cz[b1]) * 0.5;
            const px = (cx[a1] + cx[b0]) * 0.5;
            const py = (cy[a1] + cy[b0]) * 0.5;
            const pz = (cz[a1] + cz[b0]) * 0.5;
            const dx = (cx[a1] + cx[b1]) * 0.5;
            const dy = (cy[a1] + cy[b1]) * 0.5;
            const dz = (cz[a1] + cz[b1]) * 0.5;
            emit(ax, ay, az, bx, by, bz, px, py, pz, ox, oy, oz);
            emit(bx, by, bz, dx, dy, dz, px, py, pz, ox, oy, oz);
          }
        }
      }
    }
  }
  return { id: region.id, positions: positions.slice(0, length), smoothVox: 0 };
}
