/**
 * Continuous and discrete 3D NIfTI reader + experimental multi-depth cortical ribbon projection.
 *
 * Follows NIfTI-1/2 specification strictly:
 * - Full sform precedence and qform quaternion + qfac rotation reconstruction + xyzt_units scaling.
 * - Ignores scl_inter whenever scl_slope === 0 (per nifti1.h).
 * - Rejects 4D volumes and enforces bounded streaming gzip decompression (<= 256 MiB).
 * - Clamps boundary voxel centers cleanly during trilinear interpolation.
 */

import * as nifti from 'nifti-reader-js';
import { Gunzip } from 'fflate';

const MAX_BYTES = 256 * 1024 * 1024;
const MAX_VOXELS = 32 * 1024 * 1024;

function decompressGzipBounded(compressedBytes) {
  const chunks = [];
  let total = 0;
  const gunzip = new Gunzip(chunk => {
    total += chunk.byteLength;
    if (total > MAX_BYTES) {
      throw new Error('解压后的 NIfTI 文件超过 256 MiB 限制。');
    }
    chunks.push(chunk);
  });

  for (let offset = 0; offset < compressedBytes.byteLength; offset += 65536) {
    const end = Math.min(offset + 65536, compressedBytes.byteLength);
    gunzip.push(compressedBytes.subarray(offset, end), end >= compressedBytes.byteLength);
  }

  const out = new Uint8Array(total);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.byteLength;
  }
  return out.buffer;
}

/**
 * Reconstruct exact world-mm 4x4 affine from NIfTI-1/2 header following sform > qform > pixdim.
 */
function readValidatedAffine(header, rawBuffer) {
  let m;
  if (header.sform_code > 0) {
    const view = new DataView(rawBuffer);
    const isV2 = nifti.isNIFTI2(rawBuffer);
    const start = isV2 ? 400 : 280;
    const step = isV2 ? 8 : 4;
    m = new Array(16).fill(0);
    m[15] = 1;
    for (let i = 0; i < 12; i++) {
      m[i] = isV2
        ? view.getFloat64(start + step * i, header.littleEndian)
        : view.getFloat32(start + step * i, header.littleEndian);
    }
  } else if (header.qform_code > 0) {
    let b = header.quatern_b;
    let c = header.quatern_c;
    let d = header.quatern_d;
    const qParams = [b, c, d, header.qoffset_x, header.qoffset_y, header.qoffset_z];
    if (!qParams.every(Number.isFinite)) {
      throw new Error('NIfTI qform 参数包含无效数值。');
    }
    const norm = Math.hypot(b, c, d);
    let a = 0;
    if (norm > 1) {
      b /= norm;
      c /= norm;
      d /= norm;
    } else {
      a = Math.sqrt(Math.max(0, 1 - norm * norm));
    }
    const dx = Math.abs(header.pixDims[1]);
    const dy = Math.abs(header.pixDims[2]);
    const dz = Math.abs(header.pixDims[3]);
    if (![dx, dy, dz].every(v => Number.isFinite(v) && v > 0)) {
      throw new Error('NIfTI 体素间距无效。');
    }
    const qfac = header.pixDims[0] < 0 ? -1 : 1;
    m = [
      (a * a + b * b - c * c - d * d) * dx,
      2 * (b * c - a * d) * dy,
      2 * (b * d + a * c) * dz * qfac,
      header.qoffset_x,
      2 * (b * c + a * d) * dx,
      (a * a + c * c - b * b - d * d) * dy,
      2 * (c * d - a * b) * dz * qfac,
      header.qoffset_y,
      2 * (b * d - a * c) * dx,
      2 * (c * d + a * b) * dy,
      (a * a + d * d - c * c - b * b) * dz * qfac,
      header.qoffset_z,
      0,
      0,
      0,
      1,
    ];
  } else {
    const dx = Math.abs(header.pixDims[1]);
    const dy = Math.abs(header.pixDims[2]);
    const dz = Math.abs(header.pixDims[3]);
    if (![dx, dy, dz].every(v => Number.isFinite(v) && v > 0)) {
      throw new Error('NIfTI 缺少空间仿射变换且体素尺寸无效。');
    }
    m = [
      dx, 0, 0, 0,
      0, dy, 0, 0,
      0, 0, dz, 0,
      0, 0, 0, 1,
    ];
  }

  const units = (header.xyzt_units || 0) & 7;
  if (![0, 1, 2, 3].includes(units)) {
    throw new Error(`不支持的 NIfTI 空间单位代码：${units}`);
  }
  const unitScale = units === 1 ? 1000 : units === 3 ? 0.001 : 1;
  for (let i = 0; i < 12; i++) {
    m[i] *= unitScale;
  }
  return m;
}

function invertAffine4(m) {
  const det =
    m[0] * (m[5] * m[10] - m[6] * m[9]) -
    m[1] * (m[4] * m[10] - m[6] * m[8]) +
    m[2] * (m[4] * m[9] - m[5] * m[8]);
  if (!m.every(Number.isFinite) || !Number.isFinite(det) || Math.abs(det) < 1e-12) {
    throw new Error('NIfTI 空间仿射矩阵无效或不可逆。');
  }
  const r = [
    (m[5] * m[10] - m[6] * m[9]) / det,
    (m[2] * m[9] - m[1] * m[10]) / det,
    (m[1] * m[6] - m[2] * m[5]) / det,
    0,
    (m[6] * m[8] - m[4] * m[10]) / det,
    (m[0] * m[10] - m[2] * m[8]) / det,
    (m[2] * m[4] - m[0] * m[6]) / det,
    0,
    (m[4] * m[9] - m[5] * m[8]) / det,
    (m[1] * m[8] - m[0] * m[9]) / det,
    (m[0] * m[5] - m[1] * m[4]) / det,
    0,
    0,
    0,
    0,
    1,
  ];
  for (let row = 0; row < 3; row++) {
    r[row * 4 + 3] = -(
      r[row * 4] * m[3] +
      r[row * 4 + 1] * m[7] +
      r[row * 4 + 2] * m[11]
    );
  }
  return r;
}

const DATATYPE_SPEC = Object.freeze({
  [nifti.NIFTI1.TYPE_UINT8]: [1, 'getUint8'],
  [nifti.NIFTI1.TYPE_INT16]: [2, 'getInt16'],
  [nifti.NIFTI1.TYPE_INT32]: [4, 'getInt32'],
  [nifti.NIFTI1.TYPE_FLOAT32]: [4, 'getFloat32'],
  [nifti.NIFTI1.TYPE_FLOAT64]: [8, 'getFloat64'],
  [nifti.NIFTI1.TYPE_INT8]: [1, 'getInt8'],
  [nifti.NIFTI1.TYPE_UINT16]: [2, 'getUint16'],
  [nifti.NIFTI1.TYPE_UINT32]: [4, 'getUint32'],
});

function readTypedImageData(header, rawBuffer, voxelCount) {
  const spec = DATATYPE_SPEC[header.datatypeCode];
  if (!spec) {
    throw new Error(`暂不支持的 NIfTI 数据类型代码：${header.datatypeCode}`);
  }
  const [bytesPerVoxel, getter] = spec;
  if (header.numBitsPerVoxel !== bytesPerVoxel * 8) {
    throw new Error('NIfTI 数据类型与每体素位数不一致。');
  }
  const minOffset = nifti.isNIFTI2(rawBuffer) ? 544 : 352;
  const voxOffset = header.vox_offset;
  if (
    !Number.isSafeInteger(voxOffset) ||
    voxOffset < minOffset ||
    voxOffset + voxelCount * bytesPerVoxel > rawBuffer.byteLength
  ) {
    throw new Error('NIfTI 体素数据段不完整或 vox_offset 越界。');
  }

  // Per NIfTI-1 spec (nifti1.h): if scl_slope == 0, ignore BOTH scl_slope and scl_inter
  const hasSlope = Number.isFinite(header.scl_slope) && header.scl_slope !== 0;
  const slope = hasSlope ? header.scl_slope : 1;
  const inter = hasSlope && Number.isFinite(header.scl_inter) ? header.scl_inter : 0;

  const le = Boolean(header.littleEndian);
  const view = new DataView(rawBuffer, voxOffset, voxelCount * bytesPerVoxel);
  const out = new Float32Array(voxelCount);

  for (let i = 0; i < voxelCount; i++) {
    const raw = view[getter](i * bytesPerVoxel, le);
    out[i] = raw * slope + inter;
  }
  return out;
}

/**
 * Parse a 3D continuous statistical or discrete NIfTI (.nii or .nii.gz).
 * Rejects 4D volumes and enforces bounded decompression + voxel memory limits.
 */
export function parseContinuousNifti(inputBytes, name = 'stat-map.nii.gz') {
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
  if (!bytes.byteLength || bytes.byteLength > MAX_BYTES) {
    throw new Error('NIfTI 文件为空或超出 256 MiB 限制。');
  }

  let rawBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  if (bytes.length >= 2 && bytes[0] === 31 && bytes[1] === 139) {
    rawBuffer = decompressGzipBounded(bytes);
  }
  if (!nifti.isNIFTI(rawBuffer)) {
    throw new Error('文件不是有效的 NIfTI (.nii / .nii.gz) 影像。');
  }

  const header = nifti.readHeader(rawBuffer);
  const rank = header.dims[0];
  if (
    !Number.isInteger(rank) ||
    rank < 3 ||
    rank > 7 ||
    header.dims.slice(4, rank + 1).some(size => size > 1)
  ) {
    throw new Error('仅支持单帧 3D 统计图或脑图谱，不支持 4D 时间序列或多通道影像。');
  }

  const dims = [header.dims[1], header.dims[2], header.dims[3]];
  if (!dims.every(d => Number.isSafeInteger(d) && d > 0 && d <= 2048)) {
    throw new Error('NIfTI 三维体积尺寸无效或单轴超过 2048。');
  }
  const voxelCount = dims[0] * dims[1] * dims[2];
  if (voxelCount > MAX_VOXELS) {
    throw new Error('NIfTI 体素总数超过 33,554,432 上限，请先降采样。');
  }

  const hasValidSpatialTransform = header.sform_code > 0 || header.qform_code > 0;
  const affine = readValidatedAffine(header, rawBuffer);
  const inverseAffine = invertAffine4(affine);
  const data = readTypedImageData(header, rawBuffer, voxelCount);

  let minVal = Infinity;
  let maxVal = -Infinity;
  let nonZeroCount = 0;
  let allIntegers = true;

  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    if (!Number.isFinite(v) || v === 0) continue;
    nonZeroCount++;
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
    if (allIntegers && Math.abs(v - Math.round(v)) > 1e-4) {
      allIntegers = false;
    }
  }

  if (nonZeroCount === 0) {
    throw new Error('该 NIfTI 影像全为 0 或无效值，没有可显示的体素数据。');
  }

  return {
    name,
    dims,
    data,
    affine,
    inverseAffine,
    hasValidSpatialTransform,
    minVal,
    maxVal,
    nonZeroCount,
    isLikelyDiscrete: allIntegers && maxVal <= 4096 && minVal >= 0,
  };
}

function sampleTrilinear(volume, x, y, z) {
  const [nx, ny, nz] = volume.dims;
  const inv = volume.inverseAffine;
  const fi = inv[0] * x + inv[1] * y + inv[2] * z + inv[3];
  const fj = inv[4] * x + inv[5] * y + inv[6] * z + inv[7];
  const fk = inv[8] * x + inv[9] * y + inv[10] * z + inv[11];

  // Permit exact boundary voxel centers [0, n - 1]
  if (fi < 0 || fj < 0 || fk < 0 || fi > nx - 1 || fj > ny - 1 || fk > nz - 1) {
    return NaN;
  }

  const i0 = Math.floor(fi);
  const j0 = Math.floor(fj);
  const k0 = Math.floor(fk);
  const i1 = Math.min(i0 + 1, nx - 1);
  const j1 = Math.min(j0 + 1, ny - 1);
  const k1 = Math.min(k0 + 1, nz - 1);

  const ti = fi - i0;
  const tj = fj - j0;
  const tk = fk - k0;
  const strideZ = nx * ny;
  const d = volume.data;

  const c000 = d[i0 + j0 * nx + k0 * strideZ];
  const c100 = d[i1 + j0 * nx + k0 * strideZ];
  const c010 = d[i0 + j1 * nx + k0 * strideZ];
  const c110 = d[i1 + j1 * nx + k0 * strideZ];
  const c001 = d[i0 + j0 * nx + k1 * strideZ];
  const c101 = d[i1 + j0 * nx + k1 * strideZ];
  const c011 = d[i0 + j1 * nx + k1 * strideZ];
  const c111 = d[i1 + j1 * nx + k1 * strideZ];

  const c00 = c000 + (c100 - c000) * ti;
  const c10 = c010 + (c110 - c010) * ti;
  const c01 = c001 + (c101 - c001) * ti;
  const c11 = c011 + (c111 - c011) * ti;
  const c0 = c00 + (c10 - c00) * tj;
  const c1 = c01 + (c11 - c01) * tj;
  const val = c0 + (c1 - c0) * tk;
  return Number.isFinite(val) ? val : NaN;
}

function sampleNearest(volume, x, y, z) {
  const [nx, ny, nz] = volume.dims;
  const inv = volume.inverseAffine;
  const i = Math.round(inv[0] * x + inv[1] * y + inv[2] * z + inv[3]);
  const j = Math.round(inv[4] * x + inv[5] * y + inv[6] * z + inv[7]);
  const k = Math.round(inv[8] * x + inv[9] * y + inv[10] * z + inv[11]);
  if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) return 0;
  return volume.data[i + j * nx + k * nx * ny];
}

export function computeVertexNormals(positions, indices) {
  const normals = new Float32Array(positions.length);
  for (let f = 0; f < indices.length; f += 3) {
    const ia = indices[f] * 3;
    const ib = indices[f + 1] * 3;
    const ic = indices[f + 2] * 3;
    const abx = positions[ib] - positions[ia];
    const aby = positions[ib + 1] - positions[ia + 1];
    const abz = positions[ib + 2] - positions[ia + 2];
    const acx = positions[ic] - positions[ia];
    const acy = positions[ic + 1] - positions[ia + 1];
    const acz = positions[ic + 2] - positions[ia + 2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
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
  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    normals[i] /= len;
    normals[i + 1] /= len;
    normals[i + 2] /= len;
  }
  return normals;
}

/**
 * Experimental approximate projection of a 3D MNI152 volume onto display surface RAS vertices
 * via multi-depth cortical ribbon sampling along vertex outward normals.
 * Note: fsLR32k/fsaverage5 template vertices are display surface RAS without a nonlinear
 * Registration-Fusion warp; use native surface overlays or parcel CSV for exact localization.
 */
export function projectVolumeToSurface(
  volume,
  positions,
  indices,
  { mode = 'trilinear', depthsMm = [-1.5, -0.5, 0, 0.5, 1.5] } = {}
) {
  const vertexCount = positions.length / 3;
  const values = new Float32Array(vertexCount);
  const normals = computeVertexNormals(positions, indices);
  const weights = depthsMm.map(d => Math.exp(-0.22 * d * d));

  if (mode === 'nearest') {
    for (let v = 0; v < vertexCount; v++) {
      const at = v * 3;
      const px = positions[at];
      const py = positions[at + 1];
      const pz = positions[at + 2];
      const nx = normals[at];
      const ny = normals[at + 1];
      const nz = normals[at + 2];

      const counts = new Map();
      let bestLabel = 0;
      let bestVotes = 0;
      for (let d = 0; d < depthsMm.length; d++) {
        const off = depthsMm[d];
        const lbl = Math.round(
          sampleNearest(volume, px + nx * off, py + ny * off, pz + nz * off)
        );
        if (lbl === 0) continue;
        const votes = (counts.get(lbl) || 0) + (off === 0 ? 1.5 : 1);
        counts.set(lbl, votes);
        if (votes > bestVotes) {
          bestVotes = votes;
          bestLabel = lbl;
        }
      }
      values[v] = bestLabel;
    }
    return values;
  }

  for (let v = 0; v < vertexCount; v++) {
    const at = v * 3;
    const px = positions[at];
    const py = positions[at + 1];
    const pz = positions[at + 2];
    const nx = normals[at];
    const ny = normals[at + 1];
    const nz = normals[at + 2];

    if (mode === 'maxabs') {
      let best = 0;
      let bestAbs = 0;
      for (let d = 0; d < depthsMm.length; d++) {
        const off = depthsMm[d];
        const val = sampleTrilinear(volume, px + nx * off, py + ny * off, pz + nz * off);
        if (Number.isFinite(val) && Math.abs(val) > bestAbs) {
          bestAbs = Math.abs(val);
          best = val;
        }
      }
      values[v] = best;
    } else {
      let sum = 0;
      let wSum = 0;
      for (let d = 0; d < depthsMm.length; d++) {
        const off = depthsMm[d];
        const val = sampleTrilinear(volume, px + nx * off, py + ny * off, pz + nz * off);
        if (Number.isFinite(val)) {
          sum += val * weights[d];
          wSum += weights[d];
        }
      }
      values[v] = wSum > 0 ? sum / wSum : 0;
    }
  }
  return values;
}
