/**
 * Nilearn-Style 2D Orthographic Vector MIP Glass Brain ('lyrz' 4-view & 'ortho' 3-view).
 *
 * Projects 3D MNI152 statistical volumes (Maximum-Absolute-Value Intensity Projection)
 * and/or 3D connectome graphs (nodes + edges) underneath crisp 100% pure-vector
 * MNI152 brain silhouettes with bold L/R markers.
 */

import {
  applyCvdRgb,
  evaluateDualCoding,
  normalizeEffectValue,
  sampleColormap,
} from '../colormaps.js';
import {
  CONNECTOME_DEFAULT_NEG_COLOR,
  CONNECTOME_DEFAULT_POS_COLOR,
  filterConnectomeForView,
  getModuleColor,
} from '../connectome.js';
import { stripIllegalXmlChars } from '../recipe.js';

function escapeXml(str) {
  return stripIllegalXmlChars(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function hexToCvdHex(hex, cvdMode) {
  if (!cvdMode || cvdMode === 'none') return hex;
  const clean = String(hex || '#334155').replace(/^#/, '');
  if (!/^[0-9a-f]{6}$/i.test(clean)) return hex;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const [cr, cg, cb] = applyCvdRgb(r, g, b, cvdMode);
  return '#' + [cr, cg, cb]
    .map(ch => Math.round(ch * 255).toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Authentic MNI152 whole-brain & cerebral-cortex orthographic vector outlines
 * extracted directly from `public/surface/mni152-glass-brain.bin.gz` and
 * `public/surface/fsLR32k-{left,right}.bin.gz` in normalized [0..100] x [0..100]
 * view coordinates paired with exact MNI152 mm bounding boxes.
 */
export const GLASS_BRAIN_OUTLINES_MM = Object.freeze({
  sagittalL: {
    id: 'L',
    label: 'L · Sagittal',
    bounds: { uMin: -112, uMax: 79, vMin: -74, vMax: 86 },
    outer:
      'M36.5,3.2 C39.2,3 45.2,3.2 48,3.7 C50.8,4.2 51.2,5.7 53.5,6.3 C55.8,6.9 59.1,6.5 61.9,7.3 ' +
      'C64.7,8.2 67,9.4 70.3,11.5 C73.6,13.5 78.9,17 81.9,19.5 C84.9,22 86.9,24.5 88.4,26.4 ' +
      'C90,28.2 89.9,27.7 91.2,30.7 C92.6,33.7 95.7,39.8 96.6,44.2 C97.5,48.7 97.2,53.9 96.6,57.6 ' +
      'C96,61.3 94,64.6 93.1,66.5 C92.1,68.3 93.1,68 90.8,68.8 C88.6,69.7 82.5,71.3 79.4,71.7 ' +
      'C76.3,72.1 73.6,70.6 72.1,71.4 C70.6,72.1 71.2,75.1 70.6,76.3 C70.1,77.5 70.8,77.7 68.8,78.7 ' +
      'C66.9,79.7 61.1,81.8 58.8,82.3 C56.6,82.8 56.5,82.3 55.2,81.7 C54,81.2 52.3,79.5 51.4,79 ' +
      'C50.5,78.5 50.5,78.2 49.8,78.8 C49.2,79.4 48.6,81.5 47.5,82.6 C46.4,83.8 44.8,83.5 43.2,85.8 ' +
      'C41.5,88 39,94.3 37.6,96.3 C36.2,98.4 35.7,97.8 34.8,98 C34,98.2 33.5,98.5 32.6,97.8 ' +
      'C31.6,97.1 31.6,95.3 29.3,94 C27,92.7 21.6,91.7 18.8,90 C16,88.4 14.2,86.3 12.6,84.2 ' +
      'C11,82.1 9.8,80 9.1,77.5 C8.3,75 8.8,71.4 8.3,69.4 C7.8,67.4 6.8,67.7 5.9,65.4 ' +
      'C5,63 3.4,57.8 2.9,55.4 C2.3,53 2.4,53.1 2.6,51 C2.8,49 2.8,46.6 4.1,43.3 ' +
      'C5.4,40 9.2,34.1 10.5,31.4 C11.8,28.7 10.8,28.7 11.8,27.1 C12.8,25.5 14.8,24.2 16.5,21.7 ' +
      'C18.3,19.3 20.3,14.5 22.3,12.3 C24.3,10.1 26.9,10 28.6,8.8 C30.2,7.6 31,6 32.3,5.1 ' +
      'C33.7,4.1 33.9,3.4 36.5,3.2 Z',
    sulci:
      'M8.3,64.2 C14.5,63.2 24.0,65.4 32.5,67.8 C40.5,70.2 46.8,74.2 52.0,78.4',
  },
  coronal: {
    id: 'Y',
    label: 'Coronal',
    bounds: { uMin: -79, uMax: 79, vMin: -74, vMax: 86 },
    outer:
      'M40.4,2.7 C44.5,1.2 43.2,2.4 44.8,3.1 C46.5,3.8 48.5,7 50.1,7.1 C51.7,7.1 53.1,4.1 54.6,3.4 ' +
      'C56.2,2.6 55.6,1.5 59.3,2.6 C62.9,3.7 72.7,8 76.5,9.8 C80.3,11.6 79.7,11.1 82,13.4 ' +
      'C84.4,15.7 88.6,20.4 90.6,23.4 C92.5,26.4 92.6,27.1 93.5,31.4 C94.4,35.6 95.5,43.8 95.9,48.7 ' +
      'C96.2,53.7 96.6,56.7 95.6,60.9 C94.7,65.1 92.8,69.3 90.2,74 C87.5,78.7 82.2,86.2 79.6,89.1 ' +
      'C77,92 77.1,91 74.5,91.6 C71.8,92.2 66.2,92.1 63.8,92.5 C61.5,92.9 62,93.4 60.6,93.8 ' +
      'C59.2,94.3 57,94.6 55.6,95.3 C54.2,96 53.2,97.4 52.1,97.9 C51,98.4 50.4,98.7 49.1,98.2 ' +
      'C47.9,97.8 46.5,96.3 44.4,95.3 C42.4,94.4 39.7,93.2 36.8,92.7 C33.8,92.1 29.3,92.3 26.8,91.9 ' +
      'C24.3,91.4 23.2,90.7 21.8,90 C20.5,89.2 20.1,89.4 18.7,87.4 C17.2,85.4 14.6,80 13.2,77.8 ' +
      'C11.7,75.6 11.4,76.9 10,74.2 C8.5,71.5 5.5,66 4.5,61.7 C3.6,57.3 3.8,53.1 4.2,48.1 ' +
      'C4.5,43 5.7,35.4 6.5,31.4 C7.3,27.4 6.7,27.3 9,24.1 C11.2,20.8 14.9,15.3 20.1,11.7 ' +
      'C25.4,8.2 36.3,4.1 40.4,2.7 Z',
    sulci:
      'M50.0,7.2 L50.0,34.5 M16.5,77.2 C25.0,81.4 34.5,80.4 38.2,71.5 ' +
      'M83.5,77.2 C75.0,81.4 65.5,80.4 61.8,71.5',
    laterality: ['L', 'R'],
  },
  axial: {
    id: 'Z',
    label: 'Axial',
    bounds: { uMin: -79, uMax: 79, vMin: -112, vMax: 79 },
    outer:
      'M41.1,2.9 C42.6,2.8 44.2,2.6 45.4,3.1 C46.6,3.6 47.5,2.6 48.3,5.9 C49,9.1 49.5,20.1 49.9,22.6 ' +
      'C50.3,25.2 50.5,24 50.7,21.3 C51,18.6 50.9,9.6 51.5,6.6 C52.1,3.6 52.5,3.8 54.3,3.3 ' +
      'C56.1,2.7 58.6,2.4 62.3,3.5 C66.1,4.6 72.7,6 76.9,9.6 C81.1,13.3 85.5,21.5 87.5,25.5 ' +
      'C89.4,29.4 87.9,31.8 88.5,33.6 C89.2,35.4 90.6,35 91.3,36.3 C91.9,37.7 92.1,40.5 92.6,41.9 ' +
      'C93.2,43.4 94,43.1 94.5,45.1 C95.1,47.1 95.8,50.9 95.9,53.8 C96.1,56.8 95.9,60.3 95.4,63 ' +
      'C95,65.7 94.7,67.1 93,69.9 C91.2,72.6 86.6,77.1 85,79.5 C83.3,81.8 85,81.8 83,83.9 ' +
      'C81,86 75.5,90.3 72.9,92.2 C70.3,94 69.7,94.4 67.4,95.3 C65.2,96.1 61.5,97.2 59.2,97.4 ' +
      'C57,97.6 55.6,97.4 54.1,96.7 C52.5,96 51.4,93.2 50.1,93.2 C48.8,93.2 47.6,95.7 46.4,96.4 ' +
      'C45.2,97.1 45.3,97.5 43,97.3 C40.6,97.2 36,96.7 32.6,95.3 C29.1,93.9 24.7,90.6 22.2,88.8 ' +
      'C19.7,87 18.7,86.1 17.5,84.5 C16.3,82.9 16.3,81.2 14.9,79.3 C13.4,77.4 10.4,75.1 8.8,72.9 ' +
      'C7.2,70.6 6.1,68.8 5.3,65.8 C4.6,62.8 4.1,58.1 4.1,54.8 C4.1,51.4 4.8,47.8 5.3,45.6 ' +
      'C5.9,43.5 6.8,43.4 7.4,41.9 C7.9,40.4 7.9,38 8.6,36.6 C9.3,35.2 10.9,35.1 11.5,33.6 ' +
      'C12,32.1 11.2,29.8 11.7,27.7 C12.3,25.6 13.9,22.5 15,20.8 C16.1,19.1 17.2,19.1 18.2,17.7 ' +
      'C19.1,16.3 19.8,13.8 20.6,12.4 C21.5,11 20.6,10.9 23.3,9.5 C25.9,8.1 33.6,5 36.5,3.9 ' +
      'C39.5,2.8 39.6,3 41.1,2.9 Z',
    sulci: 'M50.0,23.5 L50.0,92.5',
    laterality: ['L', 'R'],
  },
  sagittalR: {
    id: 'R',
    label: 'R · Sagittal',
    bounds: { uMin: -112, uMax: 79, vMin: -74, vMax: 86 },
    outer:
      'M67.7,5.1 C69,6 69.8,7.6 71.4,8.8 C73.1,10 75.7,10.1 77.7,12.3 C79.7,14.5 81.7,19.3 83.5,21.7 ' +
      'C85.2,24.2 87.2,25.5 88.2,27.1 C89.2,28.7 88.2,28.7 89.5,31.4 C90.8,34.1 94.6,40 95.9,43.3 ' +
      'C97.2,46.6 97.2,49 97.4,51 C97.6,53.1 97.7,53 97.1,55.4 C96.6,57.8 95,63 94.1,65.4 ' +
      'C93.2,67.7 92.2,67.4 91.7,69.4 C91.2,71.4 91.7,75 90.9,77.5 C90.2,80 89,82.1 87.4,84.2 ' +
      'C85.8,86.3 84,88.4 81.2,90 C78.4,91.7 73,92.7 70.7,94 C68.4,95.3 68.4,97.1 67.4,97.8 ' +
      'C66.5,98.5 66,98.2 65.2,98 C64.3,97.8 63.8,98.4 62.4,96.3 C61,94.3 58.5,88 56.8,85.8 ' +
      'C55.2,83.5 53.6,83.8 52.5,82.6 C51.4,81.5 50.8,79.4 50.2,78.8 C49.5,78.2 49.5,78.5 48.6,79 ' +
      'C47.7,79.5 46,81.2 44.8,81.7 C43.5,82.3 43.4,82.8 41.2,82.3 C38.9,81.8 33.1,79.7 31.2,78.7 ' +
      'C29.2,77.7 29.9,77.5 29.4,76.3 C28.8,75.1 29.4,72.1 27.9,71.4 C26.4,70.6 23.7,72.1 20.6,71.7 ' +
      'C17.5,71.3 11.4,69.7 9.2,68.8 C6.9,68 7.9,68.3 6.9,66.5 C6,64.6 4,61.3 3.4,57.6 ' +
      'C2.8,53.9 2.5,48.7 3.4,44.2 C4.3,39.8 7.4,33.7 8.8,30.7 C10.1,27.7 10,28.2 11.6,26.4 ' +
      'C13.1,24.5 15.1,22 18.1,19.5 C21.1,17 26.4,13.5 29.7,11.5 C33,9.4 35.3,8.2 38.1,7.3 ' +
      'C40.9,6.5 44.2,6.9 46.5,6.3 C48.8,5.7 49.2,4.2 52,3.7 C54.8,3.2 60.8,3 63.5,3.2 ' +
      'C66.1,3.4 66.3,4.1 67.7,5.1 Z',
    sulci:
      'M91.7,64.2 C85.5,63.2 76.0,65.4 67.5,67.8 C59.5,70.2 53.2,74.2 48.0,78.4',
  },
});

function invertAffineFallback(m) {
  const det =
    m[0] * (m[5] * m[10] - m[6] * m[9]) -
    m[1] * (m[4] * m[10] - m[6] * m[8]) +
    m[2] * (m[4] * m[9] - m[5] * m[8]);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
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

/**
 * Compute exact Maximum-Absolute-Value Intensity Projection (MIP) via full forward voxel
 * projection across every valid 3D voxel:
 * - Zero skipped 2mm peaks (every single voxel is visited).
 * - Thresholds & evaluates dual-coding BEFORE max-abs selection (an insignificant voxel
 *   can never mask a significant voxel along the same projection ray).
 * - Reads original Float64 effect & p-value maps on parcel volumes (zero Float32 p truncation).
 * - Zero post-color RGBA blurring (never invents intermediate colormap hues).
 */
export function computeVolumeMipSlice(
  statVolume,
  viewKey,
  recipe,
  { resolution = 200, layoutMode = 'lyrz' } = {}
) {
  const spec = GLASS_BRAIN_OUTLINES_MM[viewKey] ?? GLASS_BRAIN_OUTLINES_MM.axial;
  const b = spec.bounds;
  const spanU = b.uMax - b.uMin;
  const spanV = b.vMax - b.vMin;
  const width = Math.max(32, Math.round(resolution));
  const height = Math.max(32, Math.round(resolution * (spanV / spanU)));
  const totalPx = width * height;
  const rgba = new Uint8ClampedArray(totalPx * 4);

  const affine = statVolume?.affine
    || (statVolume?.inverseAffine ? invertAffineFallback(statVolume.inverseAffine) : null);
  if (!statVolume?.data || !statVolume?.dims || !affine) {
    return { width, height, rgba, viewKey };
  }

  const [nx, ny, nz] = statVolume.dims;
  const isParcel = Boolean(statVolume.isParcelMapped);
  const labelData = statVolume.labelData || null;
  const maskData = statVolume.maskData || null;
  const effectById = statVolume.effectById || null;
  const statById = statVolume.statById || null;
  const statData = statVolume.statData || null;
  const data = statVolume.data;
  const usePVal = Boolean(statVolume.hasPValues && (statById || statData));
  const dualOpts = {
    dualCoding: recipe.dualCoding,
    unthresholded: Boolean(recipe.unthresholded),
    statType: usePVal ? 'pvalue' : 'effect',
    pThreshold: recipe.pThreshold,
    effectThreshold: recipe.effectThreshold ?? 0.25,
  };

  // Pre-evaluate per-parcel dual coding once so parcel MIP runs in < 3 ms.
  const parcelCache = isParcel && labelData ? new Map() : null;
  const getParcelEval = pid => {
    let cached = parcelCache.get(pid);
    if (cached !== undefined) return cached;
    const val = effectById && effectById.has(pid) ? effectById.get(pid) : NaN;
    if (!Number.isFinite(val)) {
      parcelCache.set(pid, null);
      return null;
    }
    const stat = usePVal
      ? (statById && statById.has(pid) ? statById.get(pid) : NaN)
      : Math.abs(val);
    const dual = evaluateDualCoding(val, stat, dualOpts);
    cached = dual.alpha > 0.02
      ? { val, abs: Math.abs(val), alpha: dual.alpha, rank: dual.significant ? 1 : 0 }
      : null;
    parcelCache.set(pid, cached);
    return cached;
  };

  const a0 = affine[0], a1 = affine[1], a2 = affine[2], a3 = affine[3];
  const a4 = affine[4], a5 = affine[5], a6 = affine[6], a7 = affine[7];
  const a8 = affine[8], a9 = affine[9], a10 = affine[10], a11 = affine[11];

  const voxX = Math.max(0.5, Math.hypot(a0, a4, a8));
  const voxY = Math.max(0.5, Math.hypot(a1, a5, a9));
  const voxZ = Math.max(0.5, Math.hypot(a2, a6, a10));
  const halfDu = (viewKey === 'sagittalL' || viewKey === 'sagittalR' ? voxY : voxX) * 0.52;
  const halfDv = (viewKey === 'axial' ? voxY : voxZ) * 0.52;
  const uMirrorSum = b.uMin + b.uMax;
  const invSpanU = width / spanU;
  const invSpanV = height / spanV;
  const filterLeftOnly = layoutMode !== 'ortho' && viewKey === 'sagittalL';
  const filterRightOnly = layoutMode !== 'ortho' && viewKey === 'sagittalR';

  const bestRank = new Int8Array(totalPx);
  bestRank.fill(-1);
  const bestAbs = new Float64Array(totalPx);
  bestAbs.fill(-1);
  const bestVal = new Float64Array(totalPx);
  const bestAlpha = new Float32Array(totalPx);

  const strideZ = nx * ny;
  for (let k = 0; k < nz; k++) {
    const kBase = k * strideZ;
    const xk = a2 * k + a3;
    const yk = a6 * k + a7;
    const zk = a10 * k + a11;
    for (let j = 0; j < ny; j++) {
      const jkBase = kBase + j * nx;
      const xjk = a1 * j + xk;
      const yjk = a5 * j + yk;
      const zjk = a9 * j + zk;
      for (let i = 0; i < nx; i++) {
        const idx = jkBase + i;
        let val;
        let abs;
        let alpha;
        let rank;

        if (isParcel && labelData) {
          const pid = labelData[idx];
          if (pid <= 0) continue;
          const entry = getParcelEval(pid);
          if (!entry) continue;
          val = entry.val;
          abs = entry.abs;
          alpha = entry.alpha;
          rank = entry.rank;
        } else {
          if (isParcel && maskData && !maskData[idx]) continue;
          val = data[idx];
          if (!Number.isFinite(val)) continue;
          if (!isParcel && Math.abs(val) < 1e-6) continue;
          const stat = usePVal && statData ? statData[idx] : Math.abs(val);
          const dual = evaluateDualCoding(val, stat, dualOpts);
          if (dual.alpha <= 0.02) continue;
          abs = Math.abs(val);
          alpha = dual.alpha;
          rank = dual.significant ? 1 : 0;
        }

        const wx = a0 * i + xjk;
        if (filterLeftOnly && wx > 0) continue;
        if (filterRightOnly && wx < 0) continue;
        const wy = a4 * i + yjk;
        const wz = a8 * i + zjk;

        let u;
        let v;
        if (viewKey === 'sagittalL') {
          u = wy;
          v = wz;
        } else if (viewKey === 'sagittalR') {
          u = -wy + uMirrorSum;
          v = wz;
        } else if (viewKey === 'coronal') {
          u = wx;
          v = wz;
        } else {
          u = wx;
          v = wy;
        }

        if (u + halfDu < b.uMin || u - halfDu > b.uMax || v + halfDv < b.vMin || v - halfDv > b.vMax) {
          continue;
        }

        const fx0 = (u - halfDu - b.uMin) * invSpanU;
        const fx1 = (u + halfDu - b.uMin) * invSpanU;
        const fy0 = (b.vMax - (v + halfDv)) * invSpanV;
        const fy1 = (b.vMax - (v - halfDv)) * invSpanV;

        let px0 = Math.floor(fx0);
        let px1 = Math.floor(fx1);
        let py0 = Math.floor(fy0);
        let py1 = Math.floor(fy1);
        if (px1 < 0 || px0 >= width || py1 < 0 || py0 >= height) continue;
        if (px0 < 0) px0 = 0;
        if (px1 >= width) px1 = width - 1;
        if (py0 < 0) py0 = 0;
        if (py1 >= height) py1 = height - 1;

        for (let py = py0; py <= py1; py++) {
          const row = py * width;
          for (let px = px0; px <= px1; px++) {
            const cell = row + px;
            const curRank = bestRank[cell];
            if (rank > curRank || (rank === curRank && abs > bestAbs[cell])) {
              bestRank[cell] = rank;
              bestAbs[cell] = abs;
              bestVal[cell] = val;
              bestAlpha[cell] = alpha;
            }
          }
        }
      }
    }
  }

  for (let cell = 0; cell < totalPx; cell++) {
    if (bestRank[cell] < 0) continue;
    const t = normalizeEffectValue(bestVal[cell], {
      vmin: recipe.vmin,
      vmax: recipe.vmax,
      zeroLock: recipe.zeroLock,
    });
    const [r, g, bl] = sampleColormap(
      recipe.colormap,
      t,
      recipe.cvdMode,
      recipe.customColormap,
      recipe.colormapReversed
    );
    const out = cell * 4;
    rgba[out] = Math.round(r * 255);
    rgba[out + 1] = Math.round(g * 255);
    rgba[out + 2] = Math.round(bl * 255);
    rgba[out + 3] = Math.round(bestAlpha[cell] * 224);
  }

  return { width, height, rgba, viewKey };
}

function projectNodeToPanel(node, viewKey, rect) {
  const spec = GLASS_BRAIN_OUTLINES_MM[viewKey];
  const b = spec.bounds;
  let u = 0;
  let v = 0;
  if (viewKey === 'sagittalL') {
    u = node.y;
    v = node.z;
  } else if (viewKey === 'sagittalR') {
    u = -node.y + (b.uMin + b.uMax);
    v = node.z;
  } else if (viewKey === 'coronal') {
    u = node.x;
    v = node.z;
  } else {
    u = node.x;
    v = node.y;
  }
  const nx = (u - b.uMin) / (b.uMax - b.uMin);
  const ny = 1 - (v - b.vMin) / (b.vMax - b.vMin);
  return {
    x: rect.x + nx * rect.w,
    y: rect.y + ny * rect.h,
  };
}

/**
 * Render a Nilearn-style 2D Orthographic Vector MIP Glass Brain ('lyrz' or 'ortho').
 * Never applies a hard <clipPath> to statistical data (preventing silent cortical clipping)
 * and honors active PAPER_THEMES ink/surface contrast including dark paper.
 */
export function renderGlassMipSvg(
  { mipDataUrls = {}, connectome = null, layoutMode = 'lyrz' } = {},
  recipe,
  boxMm,
  theme = null
) {
  const keys = layoutMode === 'ortho'
    ? ['sagittalL', 'coronal', 'axial']
    : ['sagittalL', 'coronal', 'axial', 'sagittalR'];
  const gap = 3.2;
  const labelRoom = 3.6;
  const cellW = (boxMm.w - gap * (keys.length - 1)) / keys.length;
  const cellH = boxMm.h - labelRoom;
  const cvdMode = recipe.cvdMode ?? 'none';
  const settings = recipe.connectome ?? {};
  const isDark = theme?.id === 'dark';
  const silhouetteFill = isDark ? '#18202c' : '#f8fafc';
  const outlineStroke = escapeXml(isDark ? '#94a3b8' : '#334155');
  const sulciStroke = escapeXml(isDark ? '#475569' : '#94a3b8');
  const inkPrimary = escapeXml(theme?.inkPrimary || '#0f172a');
  const inkSecondary = escapeXml(theme?.inkSecondary || '#1e293b');
  const nodeHalo = escapeXml(theme?.halo || '#ffffff');
  const parts = ['<g id="archetype-glass-mip-2d">'];

  const filtered = connectome?.nodes?.length
    ? filterConnectomeForView(connectome, {
        edgeThresholdMode: settings.edgeThresholdMode ?? 'topPct',
        edgeThreshold: settings.edgeThreshold ?? 0.25,
        edgeTopPct: settings.edgeTopPct ?? 100,
      }, 'both')
    : null;

  const posHex = settings.posColor || settings.edgePosColor || CONNECTOME_DEFAULT_POS_COLOR;
  const negHex = settings.negColor || settings.edgeNegColor || CONNECTOME_DEFAULT_NEG_COLOR;
  const posColor = hexToCvdHex(posHex, cvdMode);
  const negColor = hexToCvdHex(
    settings.edgeColorMode === 'uniform' ? posHex : negHex,
    cvdMode
  );
  const uniformNodeColor = hexToCvdHex(settings.nodeColor || '#3b6cf6', cvdMode);

  keys.forEach((viewKey, idx) => {
    const spec = GLASS_BRAIN_OUTLINES_MM[viewKey];
    const aspect = (spec.bounds.uMax - spec.bounds.uMin) / (spec.bounds.vMax - spec.bounds.vMin);
    const tileX = boxMm.x + idx * (cellW + gap);
    let drawW = cellW;
    let drawH = drawW / aspect;
    if (drawH > cellH) {
      drawH = cellH;
      drawW = drawH * aspect;
    }
    const rx = tileX + (cellW - drawW) * 0.5;
    const ry = boxMm.y + (cellH - drawH) * 0.5;
    const rect = { x: rx, y: ry, w: drawW, h: drawH };

    parts.push(`<g id="glass-mip-${viewKey}">`);
    // Subtle neutral paper silhouette backing
    parts.push(
      `<g transform="translate(${rx.toFixed(2)} ${ry.toFixed(2)}) scale(${(drawW / 100).toFixed(4)} ${(drawH / 100).toFixed(4)})">`,
      `<path d="${spec.outer}" fill="${silhouetteFill}" fill-opacity="0.78" stroke="none"/>`,
      '</g>'
    );

    // Unclipped MIP statistical heatmap raster (never silently clips real atlas voxels)
    if (mipDataUrls[viewKey]) {
      parts.push(
        `<image x="${rx.toFixed(2)}" y="${ry.toFixed(2)}" width="${drawW.toFixed(2)}" ` +
          `height="${drawH.toFixed(2)}" preserveAspectRatio="none" ` +
          `href="${escapeXml(mipDataUrls[viewKey])}"/>`
      );
    }

    // Crisp pure-vector Nilearn reference outline & tentorial/midline landmarks on top
    parts.push(
      `<g transform="translate(${rx.toFixed(2)} ${ry.toFixed(2)}) scale(${(drawW / 100).toFixed(4)} ${(drawH / 100).toFixed(4)})">`,
      `<path d="${spec.sulci}" fill="none" stroke="${sulciStroke}" stroke-width="0.55" stroke-opacity="0.55" stroke-linecap="round"/>`,
      `<path d="${spec.outer}" fill="none" stroke="${outlineStroke}" stroke-width="0.85" stroke-linejoin="round"/>`,
      '</g>'
    );

    // Optional pure-vector 2D projected connectome edges & nodes (hemisphere scope matches MIP)
    if (filtered) {
      const nodeMap = new Map();
      const scopeFilter = node => {
        if (viewKey === 'sagittalL' && node.x > 0) return false;
        if (viewKey === 'sagittalR' && node.x < 0) return false;
        return true;
      };
      for (const node of filtered.visibleNodes) {
        if (layoutMode === 'lyrz' && !scopeFilter(node)) continue;
        nodeMap.set(node.id, { node, pt: projectNodeToPanel(node, viewKey, rect) });
      }
      let maxW = 1e-6;
      for (const edge of filtered.visibleEdges) {
        if (Math.abs(edge.weight) > maxW) maxW = Math.abs(edge.weight);
      }
      for (const edge of filtered.visibleEdges) {
        const a = nodeMap.get(edge.i);
        const b = nodeMap.get(edge.j);
        if (!a || !b) continue;
        const stroke = edge.weight >= 0 ? posColor : negColor;
        const dash = edge.weight < 0 && settings.edgeDashedNeg ? ' stroke-dasharray="1.2 0.7"' : '';
        const sw = 0.22 + 0.45 * (Math.abs(edge.weight) / maxW);
        parts.push(
          `<line x1="${a.pt.x.toFixed(2)}" y1="${a.pt.y.toFixed(2)}" ` +
            `x2="${b.pt.x.toFixed(2)}" y2="${b.pt.y.toFixed(2)}" ` +
            `stroke="${stroke}" stroke-width="${sw.toFixed(2)}" stroke-opacity="0.78"${dash}/>`
        );
      }
      for (const { node, pt } of nodeMap.values()) {
        const fill = settings.nodeColorMode === 'uniform'
          ? uniformNodeColor
          : hexToCvdHex(getModuleColor(node.module), cvdMode);
        const r = Math.max(0.85, Math.min(2.1, 0.75 + (node.size || 3) * 0.22));
        parts.push(
          `<circle cx="${pt.x.toFixed(2)}" cy="${pt.y.toFixed(2)}" r="${r.toFixed(2)}" ` +
            `fill="${fill}" stroke="${nodeHalo}" stroke-width="0.28"/>`
        );
      }
    }

    if (spec.laterality) {
      parts.push(
        `<text x="${(rx + 1.0).toFixed(2)}" y="${(ry + 2.6).toFixed(2)}" ` +
          `font-size="2.1" font-weight="700" fill="${inkPrimary}">${spec.laterality[0]}</text>`,
        `<text x="${(rx + drawW - 1.0).toFixed(2)}" y="${(ry + 2.6).toFixed(2)}" ` +
          `text-anchor="end" font-size="2.1" font-weight="700" fill="${inkPrimary}">${spec.laterality[1]}</text>`
      );
    }

    const panelLabel = layoutMode === 'ortho' && viewKey === 'sagittalL'
      ? 'Sagittal'
      : spec.label;
    parts.push(
      `<text x="${(tileX + cellW * 0.5).toFixed(2)}" y="${(boxMm.y + boxMm.h - 0.8).toFixed(2)}" ` +
        `text-anchor="middle" font-size="2.2" font-weight="700" fill="${inkSecondary}">${escapeXml(panelLabel)}</text>`,
      '</g>'
    );
  });

  parts.push('</g>');
  return parts.join('\n');
}
