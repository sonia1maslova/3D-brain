/**
 * Dual-Coded MNI152 T1w Multi-Slice Mosaic + Sagittal Scout Locator
 * + Pure-Vector 2D Marching-Squares Significance Contours
 * (Allen et al., 2012 Neuron; Taylor et al., 2023 NeuroImage; MRIcroGL mosaic lineage).
 */

import {
  evaluateDualCoding,
  normalizeEffectValue,
  sampleColormap,
} from '../colormaps.js';
import { stripIllegalXmlChars } from '../recipe.js';

function escapeXml(str) {
  return stripIllegalXmlChars(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Pure-JS 2D Marching-Squares contour segment extractor for a binary significance mask.
 * Returns normalized-coordinate line segments mapped into [0, width] x [0, height].
 */
export function extractMarchingSquaresContours(maskGrid, width, height) {
  if (!maskGrid || width < 2 || height < 2) return [];
  const segments = [];
  const at = (x, y) => (maskGrid[y * width + x] ? 1 : 0);

  // Lookup table of edge pairs (0: top, 1: right, 2: bottom, 3: left) per 4-bit case
  const edgeCases = [
    [], [[3, 2]], [[2, 1]], [[3, 1]],
    [[0, 1]], [[3, 0], [2, 1]], [[0, 2]], [[3, 0]],
    [[0, 3]], [[0, 2]], [[0, 1], [3, 2]], [[0, 1]],
    [[1, 3]], [[1, 2]], [[2, 3]], [],
  ];

  // Marching-squares cell (x,y) connects pixel centers (x+0.5, y+0.5) .. (x+1.5, y+1.5)
  // so vector contours align half-pixel-accurately with the underlying <image> raster.
  const edgePoint = (x, y, edge) => {
    if (edge === 0) return [x + 1.0, y + 0.5];
    if (edge === 1) return [x + 1.5, y + 1.0];
    if (edge === 2) return [x + 1.0, y + 1.5];
    return [x + 0.5, y + 1.0];
  };

  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const bit0 = at(x, y) << 3;
      const bit1 = at(x + 1, y) << 2;
      const bit2 = at(x + 1, y + 1) << 1;
      const bit3 = at(x, y + 1);
      const idx = bit0 | bit1 | bit2 | bit3;
      const pairs = edgeCases[idx];
      for (const [e1, e2] of pairs) {
        const p1 = edgePoint(x, y, e1);
        const p2 = edgePoint(x, y, e2);
        segments.push([p1[0] / width, p1[1] / height, p2[0] / width, p2[1] / height]);
      }
    }
  }
  return segments;
}

/**
 * Map a parcel-level statistical table (`effectById`, optional `statById`) onto a real
 * 3D MNI152 parcellation label NIfTI (e.g. Schaefer100_2mm.nii.gz) so volumetric slices
 * and 2D glass brain projections strictly follow true cortical gray-matter anatomy.
 */
export function buildParcelStatVolume(atlasVolume, effectById, statById = null, hasPValues = false) {
  if (!atlasVolume?.data?.length || !effectById) return null;
  const total = atlasVolume.data.length;
  const labelData = new Int32Array(total);
  const data = new Float32Array(total);
  const maskData = new Uint8Array(total);
  const statData = hasPValues && statById ? new Float32Array(total) : null;
  if (statData) statData.fill(NaN);

  // Preserve original Float64 effect & p-value maps so Float32 rounding never alters p < threshold.
  const effectMap = new Map(effectById);
  const statMap = hasPValues && statById ? new Map(statById) : null;

  let minVal = Infinity;
  let maxVal = -Infinity;
  let validVoxelCount = 0;

  for (let i = 0; i < total; i++) {
    const pid = Math.round(atlasVolume.data[i]);
    if (pid <= 0 || !effectMap.has(pid)) continue;
    const eff = effectMap.get(pid);
    if (!Number.isFinite(eff)) continue;
    labelData[i] = pid;
    maskData[i] = 1;
    data[i] = eff;
    validVoxelCount++;
    if (eff < minVal) minVal = eff;
    if (eff > maxVal) maxVal = eff;
    if (statData && statMap && statMap.has(pid)) {
      const pVal = statMap.get(pid);
      if (Number.isFinite(pVal)) statData[i] = pVal;
    }
  }

  return {
    name: atlasVolume.name || 'Schaefer100_2mm_mapped.nii.gz',
    dims: atlasVolume.dims,
    affine: atlasVolume.affine,
    inverseAffine: atlasVolume.inverseAffine,
    labelData,
    effectById: effectMap,
    statById: statMap,
    data,
    maskData,
    statData,
    hasPValues: Boolean(statMap),
    isParcelMapped: true,
    minVal: validVoxelCount ? minVal : 0,
    maxVal: validVoxelCount ? maxVal : 0,
    nonZeroCount: validVoxelCount,
    validVoxelCount,
  };
}

/**
 * Compute evenly spaced MNI152 axial or coronal mosaic slice coordinates & layout boxes.
 */
export function computeSliceMosaicSpec({
  axis = 'z',
  coords = null,
  count = 6,
  cols = null,
  includeScout = true,
} = {}) {
  const n = Math.max(4, Math.min(12, Math.round(Number(count) || 6)));
  let sliceCoords = Array.isArray(coords) && coords.length ? coords : null;
  if (!sliceCoords) {
    const range = axis === 'x'
      ? [-50, 50]
      : axis === 'y'
        ? [-64, 54]
        : [-16, 56];
    sliceCoords = [];
    for (let i = 0; i < n; i++) {
      const frac = n > 1 ? i / (n - 1) : 0.5;
      sliceCoords.push(Math.round(range[0] + frac * (range[1] - range[0])));
    }
  }
  const resolvedCols = cols || (sliceCoords.length <= 4 ? 4 : sliceCoords.length <= 6 ? 3 : 4);
  const rows = Math.ceil(sliceCoords.length / resolvedCols);
  const bounds = axis === 'x'
    ? { uMin: -114, uMax: 86, vMin: -72, vMax: 92 }
    : axis === 'y'
      ? { uMin: -82, uMax: 82, vMin: -72, vMax: 92 }
      : { uMin: -82, uMax: 82, vMin: -114, vMax: 86 };
  return {
    axis,
    sliceCoords,
    cols: resolvedCols,
    rows,
    includeScout: includeScout && axis !== 'x',
    bounds,
    scoutBounds: { uMin: -114, uMax: 86, vMin: -72, vMax: 92 },
  };
}

function sampleVolumeTrilinear(volume, wx, wy, wz) {
  if (!volume?.data || !volume?.dims || !volume?.inverseAffine) return 0;
  const m = volume.inverseAffine;
  const fi = m[0] * wx + m[1] * wy + m[2] * wz + m[3];
  const fj = m[4] * wx + m[5] * wy + m[6] * wz + m[7];
  const fk = m[8] * wx + m[9] * wy + m[10] * wz + m[11];
  const [nx, ny, nz] = volume.dims;
  if (fi < 0 || fj < 0 || fk < 0 || fi > nx - 1 || fj > ny - 1 || fk > nz - 1) return 0;

  const i0 = Math.floor(fi);
  const j0 = Math.floor(fj);
  const k0 = Math.floor(fk);
  const i1 = Math.min(nx - 1, i0 + 1);
  const j1 = Math.min(ny - 1, j0 + 1);
  const k1 = Math.min(nz - 1, k0 + 1);
  const di = fi - i0;
  const dj = fj - j0;
  const dk = fk - k0;

  const strideY = nx;
  const strideZ = nx * ny;
  const data = volume.data;
  const c000 = data[i0 + j0 * strideY + k0 * strideZ];
  const c100 = data[i1 + j0 * strideY + k0 * strideZ];
  const c010 = data[i0 + j1 * strideY + k0 * strideZ];
  const c110 = data[i1 + j1 * strideY + k0 * strideZ];
  const c001 = data[i0 + j0 * strideY + k1 * strideZ];
  const c101 = data[i1 + j0 * strideY + k1 * strideZ];
  const c011 = data[i0 + j1 * strideY + k1 * strideZ];
  const c111 = data[i1 + j1 * strideY + k1 * strideZ];

  const c00 = c000 * (1 - di) + c100 * di;
  const c10 = c010 * (1 - di) + c110 * di;
  const c01 = c001 * (1 - di) + c101 * di;
  const c11 = c011 * (1 - di) + c111 * di;
  const c0 = c00 * (1 - dj) + c10 * dj;
  const c1 = c01 * (1 - dj) + c11 * dj;
  return c0 * (1 - dk) + c1 * dk;
}

function syntheticAnatomicalBrainGray(wx, wy, wz) {
  // Smooth anatomical silhouette fallback if external T1w volume is absent (e.g., Node tests)
  const dx = wx / 67;
  const dy = (wy + 16) / 84;
  const dz = (wz - 14) / 64;
  const r2 = dx * dx + dy * dy + dz * dz;
  if (r2 > 1.0) return 0;
  // Subtle tissue contrast (bright white matter core, mid cortical rim, dark midline/ventricle)
  const rim = Math.exp(-Math.pow((Math.sqrt(r2) - 0.86) / 0.14, 2));
  const vent = Math.exp(-((wx * wx) / 60 + ((wy + 8) * (wy + 8)) / 240 + ((wz - 10) * (wz - 10)) / 90));
  const base = 0.72 - 0.22 * rim - 0.42 * vent;
  return Math.max(0.12, Math.min(0.92, base));
}

/**
 * Compute & cache robust p02 / p98 intensity percentiles on a T1w volume via fast
 * strided sampling of non-zero voxels so single-voxel spikes never flatten slice contrast.
 */
function getT1RobustRange(t1Volume) {
  if (!t1Volume?.data?.length) {
    return { p02: 0, p98: 255 };
  }
  if (Number.isFinite(t1Volume._p98) && Number.isFinite(t1Volume._p02)) {
    return { p02: t1Volume._p02, p98: t1Volume._p98 };
  }

  const data = t1Volume.data;
  const total = data.length;
  const stride = Math.max(1, Math.floor(total / 25000));
  const samples = [];
  for (let i = 0; i < total; i += stride) {
    const val = data[i];
    if (Number.isFinite(val) && val > 0) {
      samples.push(val);
    }
  }

  if (samples.length < 16) {
    const fallbackMax = t1Volume.maxVal > 0 ? t1Volume.maxVal : 255;
    t1Volume._p02 = 0;
    t1Volume._p98 = fallbackMax;
    return { p02: 0, p98: fallbackMax };
  }

  samples.sort((a, b) => a - b);
  const idx02 = Math.floor((samples.length - 1) * 0.02);
  const idx98 = Math.floor((samples.length - 1) * 0.98);
  const p02 = samples[idx02];
  const rawP98 = samples[idx98];
  const fallbackMax = t1Volume.maxVal > 0 ? t1Volume.maxVal : samples[samples.length - 1];
  const p98 = rawP98 > p02 + 1e-6 ? rawP98 : Math.max(fallbackMax, p02 + 1);

  t1Volume._p02 = p02;
  t1Volume._p98 = p98;
  return { p02, p98 };
}

/**
 * Gentle anatomical S-curve enhancing grey/white matter separation and cortical ribbon folds
 * while keeping white matter luminous and ventricles cleanly dark (MRIcroGL / FSLeyes tone).
 */
function smoothContrast(value) {
  const clamped = Math.max(0, Math.min(1, value));
  const shaped = Math.pow(clamped, 1.12);
  const smoothStep = shaped * shaped * (3 - 2 * shaped);
  return shaped * 0.35 + smoothStep * 0.65;
}

/**
 * Sample a parcel-mapped cortical ribbon volume using strict nearest-voxel label lookup
 * and original Float64 effect/p-value maps — NEVER blends across neighboring parcels,
 * NEVER truncates p-values to Float32, and preserves exact-zero parcel values.
 */
function sampleParcelMappedVolume(volume, wx, wy, wz) {
  const m = volume.inverseAffine;
  const fi = m[0] * wx + m[1] * wy + m[2] * wz + m[3];
  const fj = m[4] * wx + m[5] * wy + m[6] * wz + m[7];
  const fk = m[8] * wx + m[9] * wy + m[10] * wz + m[11];
  const [nx, ny, nz] = volume.dims;
  if (fi < -0.5 || fj < -0.5 || fk < -0.5 || fi > nx - 0.5 || fj > ny - 0.5 || fk > nz - 0.5) {
    return { val: 0, stat: NaN, coverage: 0, valid: false };
  }

  const i = Math.max(0, Math.min(nx - 1, Math.round(fi)));
  const j = Math.max(0, Math.min(ny - 1, Math.round(fj)));
  const k = Math.max(0, Math.min(nz - 1, Math.round(fk)));
  const idx = i + j * nx + k * nx * ny;

  if (volume.labelData) {
    const pid = volume.labelData[idx];
    if (pid <= 0) {
      return { val: 0, stat: NaN, coverage: 0, valid: false };
    }
    const val = volume.effectById && volume.effectById.has(pid)
      ? volume.effectById.get(pid)
      : volume.data[idx];
    if (!Number.isFinite(val)) {
      return { val: 0, stat: NaN, coverage: 0, valid: false };
    }
    let stat = Math.abs(val);
    if (volume.hasPValues) {
      if (volume.statById) {
        stat = volume.statById.has(pid) ? volume.statById.get(pid) : NaN;
      } else if (volume.statData) {
        stat = volume.statData[idx];
      } else {
        stat = NaN;
      }
    }
    return { val, stat, coverage: 1, valid: true };
  }

  if (volume.maskData && !volume.maskData[idx]) {
    return { val: 0, stat: NaN, coverage: 0, valid: false };
  }
  const val = volume.data[idx];
  if (!Number.isFinite(val) || (!volume.maskData && Math.abs(val) <= 1e-6)) {
    return { val: 0, stat: NaN, coverage: 0, valid: false };
  }
  const stat = volume.hasPValues && volume.statData ? volume.statData[idx] : Math.abs(val);
  return { val, stat, coverage: 1, valid: true };
}

/**
 * Flood-fill strictly from image borders so ONLY exterior air becomes transparent,
 * keeping dark interior sulcal CSF and ventricles 100% opaque with zero pinhole holes.
 */
function buildExteriorAirMask(rawFracGrid, width, height, cutoff) {
  const total = width * height;
  const isOutside = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const trySeed = p => {
    if (!isOutside[p] && rawFracGrid[p] < cutoff) {
      isOutside[p] = 1;
      queue[tail++] = p;
    }
  };

  for (let x = 0; x < width; x++) {
    trySeed(x);
    trySeed((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    trySeed(y * width);
    trySeed(y * width + (width - 1));
  }

  while (head < tail) {
    const p = queue[head++];
    const x = p % width;
    const y = (p - x) / width;
    if (x > 0) trySeed(p - 1);
    if (x < width - 1) trySeed(p + 1);
    if (y > 0) trySeed(p - width);
    if (y < height - 1) trySeed(p + width);
  }
  return isOutside;
}

/**
 * Remove tiny isolated 1-5 px speckles from a binary significance mask before contour
 * extraction so stray partial-volume dots never clutter publication slice contours.
 */
function removeTinyMaskSpeckles(sigMask, width, height, minAreaPx = 6) {
  const total = width * height;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  for (let start = 0; start < total; start++) {
    if (!sigMask[start] || visited[start]) continue;
    let head = 0;
    let tail = 0;
    visited[start] = 1;
    queue[tail++] = start;
    while (head < tail) {
      const p = queue[head++];
      const x = p % width;
      const y = (p - x) / width;
      const neighbors = [];
      if (x > 0) neighbors.push(p - 1);
      if (x < width - 1) neighbors.push(p + 1);
      if (y > 0) neighbors.push(p - width);
      if (y < height - 1) neighbors.push(p + width);
      for (let k = 0; k < neighbors.length; k++) {
        const np = neighbors[k];
        if (sigMask[np] && !visited[np]) {
          visited[np] = 1;
          queue[tail++] = np;
        }
      }
    }
    if (tail < minAreaPx) {
      for (let i = 0; i < tail; i++) {
        sigMask[queue[i]] = 0;
      }
    }
  }
}

/**
 * Sample a 2D anatomical T1w + dual-coded statistical overlay slice into RGBA + sigMask.
 */
export function sampleT1wAndStatSlice(
  t1Volume,
  statVolume,
  axis,
  coordMm,
  recipe,
  { resolution = 128, bounds = null, includeOverlay = true } = {}
) {
  const b = bounds ?? (
    axis === 'x'
      ? { uMin: -114, uMax: 86, vMin: -72, vMax: 92 }
      : axis === 'y'
        ? { uMin: -82, uMax: 82, vMin: -72, vMax: 92 }
        : { uMin: -82, uMax: 82, vMin: -114, vMax: 86 }
  );
  const spanU = b.uMax - b.uMin;
  const spanV = b.vMax - b.vMin;
  const width = Math.max(24, Math.round(resolution));
  const height = Math.max(24, Math.round(resolution * (spanV / spanU)));
  const total = width * height;
  const rgba = new Uint8ClampedArray(total * 4);
  const sigMask = new Uint8Array(total);
  const rawFracGrid = new Float32Array(total);
  const grayGrid = new Float32Array(total);
  const hasT1Data = Boolean(t1Volume?.data);
  const { p02, p98 } = hasT1Data ? getT1RobustRange(t1Volume) : { p02: 0, p98: 255 };
  const t1Span = Math.max(1e-6, p98 - p02);
  const t1MaskScale = Math.max(1e-6, p98);

  // Pass 1: Sample anatomical T1w intensity across the slice.
  for (let py = 0; py < height; py++) {
    const vFrac = 1 - (py + 0.5) / height;
    const vCoord = b.vMin + vFrac * spanV;
    for (let px = 0; px < width; px++) {
      const uFrac = (px + 0.5) / width;
      const uCoord = b.uMin + uFrac * spanU;
      let wx = 0;
      let wy = 0;
      let wz = 0;
      if (axis === 'z') {
        wx = uCoord;
        wy = vCoord;
        wz = coordMm;
      } else if (axis === 'y') {
        wx = uCoord;
        wy = coordMm;
        wz = vCoord;
      } else {
        wx = coordMm;
        wy = uCoord;
        wz = vCoord;
      }

      const cell = py * width + px;
      if (hasT1Data) {
        const rawVal = sampleVolumeTrilinear(t1Volume, wx, wy, wz);
        rawFracGrid[cell] = rawVal / t1MaskScale;
        grayGrid[cell] = Math.min(1, Math.max(0, (rawVal - p02) / t1Span));
      } else {
        const syn = syntheticAnatomicalBrainGray(wx, wy, wz);
        rawFracGrid[cell] = syn;
        grayGrid[cell] = syn;
      }
    }
  }

  // Pass 2: Border-connected flood fill keeps interior CSF/sulci 100% solid (zero pinholes!).
  const maskCutoff = hasT1Data ? 0.11 : 0.04;
  const isOutsideAir = buildExteriorAirMask(rawFracGrid, width, height, maskCutoff);
  const usePVal = Boolean(statVolume?.hasPValues && (statVolume?.statById || statVolume?.statData));

  // Pass 3: Composite anatomical grayscale + cortical-masked statistical overlay.
  for (let py = 0; py < height; py++) {
    const vFrac = 1 - (py + 0.5) / height;
    const vCoord = b.vMin + vFrac * spanV;
    for (let px = 0; px < width; px++) {
      const cell = py * width + px;
      const idx = cell * 4;
      if (isOutsideAir[cell]) {
        rgba[idx + 3] = 0;
        continue;
      }

      const rawFrac = rawFracGrid[cell];
      const gray = grayGrid[cell];
      const isBorderAdj =
        (px > 0 && isOutsideAir[cell - 1]) ||
        (px < width - 1 && isOutsideAir[cell + 1]) ||
        (py > 0 && isOutsideAir[cell - width]) ||
        (py < height - 1 && isOutsideAir[cell + width]);
      const edgeFade = hasT1Data && isBorderAdj
        ? Math.min(1, Math.max(0.35, (rawFrac - maskCutoff) / 0.06))
        : 1;

      const contrasted = smoothContrast(gray);
      const bgLum = Math.round((0.10 + 0.86 * contrasted) * 255);
      let r = bgLum;
      let g = bgLum;
      let bl = bgLum;

      if (includeOverlay && statVolume?.data) {
        const uFrac = (px + 0.5) / width;
        const uCoord = b.uMin + uFrac * spanU;
        let wx = 0;
        let wy = 0;
        let wz = 0;
        if (axis === 'z') {
          wx = uCoord;
          wy = vCoord;
          wz = coordMm;
        } else if (axis === 'y') {
          wx = uCoord;
          wy = coordMm;
          wz = vCoord;
        } else {
          wx = coordMm;
          wy = uCoord;
          wz = vCoord;
        }

        let val = 0;
        let statVal = NaN;
        let coverage = 1;
        let hasSample = false;
        if (statVolume.isParcelMapped) {
          const sampled = sampleParcelMappedVolume(statVolume, wx, wy, wz);
          val = sampled.val;
          statVal = sampled.stat;
          coverage = sampled.coverage;
          hasSample = sampled.valid && coverage > 0.02;
        } else {
          val = sampleVolumeTrilinear(statVolume, wx, wy, wz);
          statVal = Math.abs(val);
          hasSample = Number.isFinite(val) && Math.abs(val) > 1e-6;
        }

        if (hasSample) {
          const dual = evaluateDualCoding(val, usePVal ? statVal : Math.abs(val), {
            dualCoding: recipe.dualCoding,
            unthresholded: Boolean(recipe.unthresholded),
            statType: usePVal ? 'pvalue' : 'effect',
            pThreshold: recipe.pThreshold,
            effectThreshold: recipe.effectThreshold ?? 2.0,
          });
          if (dual.significant) sigMask[cell] = 1;
          if (dual.alpha > 0.02) {
            const t = normalizeEffectValue(val, {
              vmin: recipe.vmin,
              vmax: recipe.vmax,
              zeroLock: recipe.zeroLock,
            });
            const [cr, cg, cb] = sampleColormap(
              recipe.colormap,
              t,
              recipe.cvdMode,
              recipe.customColormap,
              recipe.colormapReversed
            );
            const alpha = dual.alpha * coverage * 0.86;
            r = Math.round(r * (1 - alpha) + cr * 255 * alpha);
            g = Math.round(g * (1 - alpha) + cg * 255 * alpha);
            bl = Math.round(bl * (1 - alpha) + cb * 255 * alpha);
          }
        }
      }

      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = bl;
      rgba[idx + 3] = Math.round(255 * edgeFade);
    }
  }

  return { width, height, rgba, sigMask, bounds: b };
}

/**
 * Chain raw Marching-Squares segments into continuous polylines and apply 1 pass of
 * Chaikin corner-cutting smoothing (0.25 / 0.75) for smooth Illustrator-grade outlines.
 */
function buildSmoothedContourPath(contours, dx, dy, drawW, drawH) {
  if (!contours?.length) return '';

  const nodeMap = new Map();
  const nodeX = [];
  const nodeY = [];
  const segA = [];
  const segB = [];

  const getNodeId = (normX, normY) => {
    // Quantize normalized coordinates to 1e-5 so shared cell-edge endpoints match reliably.
    const key = `${Math.round(normX * 1e5)},${Math.round(normY * 1e5)}`;
    const existing = nodeMap.get(key);
    if (existing !== undefined) return existing;

    const id = nodeX.length;
    nodeX.push(dx + normX * drawW);
    nodeY.push(dy + normY * drawH);
    nodeMap.set(key, id);
    return id;
  };

  for (let i = 0; i < contours.length; i++) {
    const [x1, y1, x2, y2] = contours[i];
    const n1 = getNodeId(x1, y1);
    const n2 = getNodeId(x2, y2);
    if (n1 === n2) continue;
    segA.push(n1);
    segB.push(n2);
  }

  const segCount = segA.length;
  if (segCount === 0) return '';

  const nodeCount = nodeX.length;
  const adjacency = Array.from({ length: nodeCount }, () => []);
  for (let segIdx = 0; segIdx < segCount; segIdx++) {
    adjacency[segA[segIdx]].push(segIdx);
    adjacency[segB[segIdx]].push(segIdx);
  }

  const visited = new Uint8Array(segCount);
  const chains = [];

  // Pass 1: Trace open contours starting at boundary endpoints (deg 1) or junctions (deg >= 3).
  for (let startNode = 0; startNode < nodeCount; startNode++) {
    const incident = adjacency[startNode];
    if (incident.length === 0 || incident.length === 2) continue;

    for (let k = 0; k < incident.length; k++) {
      const startSeg = incident[k];
      if (visited[startSeg]) continue;

      const nodes = [startNode];
      let curSeg = startSeg;
      let curNode = startNode;

      while (true) {
        visited[curSeg] = 1;
        const nextNode = segA[curSeg] === curNode ? segB[curSeg] : segA[curSeg];
        nodes.push(nextNode);
        curNode = nextNode;

        const nextIncident = adjacency[curNode];
        if (nextIncident.length !== 2) break;

        const seg0 = nextIncident[0];
        const seg1 = nextIncident[1];
        const nextSeg = !visited[seg0] ? seg0 : (!visited[seg1] ? seg1 : -1);
        if (nextSeg === -1) break;
        curSeg = nextSeg;
      }

      chains.push({ nodes, closed: false });
    }
  }

  // Pass 2: Trace closed significance loops where every vertex has degree 2.
  for (let startSeg = 0; startSeg < segCount; startSeg++) {
    if (visited[startSeg]) continue;

    const startNode = segA[startSeg];
    const nodes = [startNode];
    let curSeg = startSeg;
    let curNode = startNode;
    let isClosed = false;

    while (true) {
      visited[curSeg] = 1;
      const nextNode = segA[curSeg] === curNode ? segB[curSeg] : segA[curSeg];
      curNode = nextNode;
      if (curNode === startNode) {
        isClosed = true;
        break;
      }
      nodes.push(curNode);

      const nextIncident = adjacency[curNode];
      let nextSeg = -1;
      for (let k = 0; k < nextIncident.length; k++) {
        if (!visited[nextIncident[k]]) {
          nextSeg = nextIncident[k];
          break;
        }
      }
      if (nextSeg === -1) break;
      curSeg = nextSeg;
    }

    chains.push({ nodes, closed: isClosed && nodes.length >= 3 });
  }

  const pathParts = [];
  for (let c = 0; c < chains.length; c++) {
    const { nodes, closed } = chains[c];
    const count = nodes.length;
    if (count < 2) continue;

    const chaikinPass = (pts, isClosedLoop) => {
      const len = pts.length;
      if (len < 3) return pts;
      const next = [];
      if (isClosedLoop) {
        for (let i = 0; i < len; i++) {
          const a = pts[i];
          const b = pts[(i + 1) % len];
          next.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]]);
          next.push([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
        }
      } else {
        next.push(pts[0]);
        for (let i = 0; i < len - 1; i++) {
          const a = pts[i];
          const b = pts[i + 1];
          next.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]]);
          next.push([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
        }
        next.push(pts[len - 1]);
      }
      return next;
    };

    const rawPts = nodes.map(id => [nodeX[id], nodeY[id]]);
    const smoothed = count >= 3
      ? chaikinPass(chaikinPass(rawPts, closed), closed)
      : rawPts;

    let subPath = `M${smoothed[0][0].toFixed(2)} ${smoothed[0][1].toFixed(2)}`;
    for (let i = 1; i < smoothed.length; i++) {
      subPath += `L${smoothed[i][0].toFixed(2)} ${smoothed[i][1].toFixed(2)}`;
    }
    if (closed) {
      subPath += 'Z';
    }
    pathParts.push(subPath);
  }

  return pathParts.join('');
}

/**
 * Compose multi-slice mosaic tiles + Sagittal Scout locator + pure-vector contours in SVG.
 */
export function buildSliceMosaicSvg(sliceEntries, mosaicSpec, recipe, boxMm, theme = null) {
  const { axis, sliceCoords, cols, rows, includeScout, scoutBounds } = mosaicSpec;
  const gap = 1.6;
  const scoutW = includeScout ? Math.min(34, boxMm.w * 0.22) : 0;
  const scoutGap = includeScout ? 3.0 : 0;
  const gridX = boxMm.x + scoutW + scoutGap;
  const gridW = boxMm.w - scoutW - scoutGap;
  const labelH = 3.2;
  const cellW = (gridW - gap * (cols - 1)) / cols;
  const cellH = (boxMm.h - gap * (rows - 1) - labelH * rows) / rows;
  const inkPrimary = escapeXml(theme?.inkPrimary || '#0f172a');
  const tileLabelColor = escapeXml(theme?.inkPrimary || '#1e293b');
  const inkSecondary = escapeXml(theme?.inkSecondary || '#334155');
  const scoutStrokeFallback = escapeXml(theme?.inkSecondary || '#64748b');
  const accentColor = escapeXml(theme?.accent || '#0f6c78');
  const contourColor = escapeXml(theme?.contourColor || recipe.contourColor || '#0f172a');
  const parts = ['<g id="archetype-slice-montage">'];

  // 1. Optional left-hand Sagittal Scout with vector cut lines
  if (includeScout) {
    const scoutEntry = sliceEntries.find(item => item.isScout);
    const scoutAspect = (scoutBounds.uMax - scoutBounds.uMin) / (scoutBounds.vMax - scoutBounds.vMin);
    let drawW = scoutW;
    let drawH = drawW / scoutAspect;
    if (drawH > boxMm.h - 8) {
      drawH = boxMm.h - 8;
      drawW = drawH * scoutAspect;
    }
    const sx = boxMm.x + (scoutW - drawW) * 0.5;
    const sy = boxMm.y + (boxMm.h - drawH) * 0.5;
    parts.push('<g id="mosaic-scout">');
    if (scoutEntry?.dataUrl) {
      parts.push(
        `<image x="${sx.toFixed(2)}" y="${sy.toFixed(2)}" width="${drawW.toFixed(2)}" ` +
          `height="${drawH.toFixed(2)}" preserveAspectRatio="none" href="${escapeXml(scoutEntry.dataUrl)}"/>`
      );
    } else {
      parts.push(
        `<ellipse cx="${(sx + drawW * 0.5).toFixed(2)}" cy="${(sy + drawH * 0.5).toFixed(2)}" ` +
          `rx="${(drawW * 0.44).toFixed(2)}" ry="${(drawH * 0.42).toFixed(2)}" ` +
          `fill="#e2e8f0" stroke="${scoutStrokeFallback}" stroke-width="0.4"/>`
      );
    }
    for (const coord of sliceCoords) {
      if (axis === 'z') {
        const frac = 1 - (coord - scoutBounds.vMin) / (scoutBounds.vMax - scoutBounds.vMin);
        const ly = sy + frac * drawH;
        parts.push(
          `<line x1="${sx.toFixed(2)}" y1="${ly.toFixed(2)}" x2="${(sx + drawW).toFixed(2)}" ` +
            `y2="${ly.toFixed(2)}" stroke="${accentColor}" stroke-width="0.28" stroke-opacity="0.82"/>`
        );
      } else {
        const frac = (coord - scoutBounds.uMin) / (scoutBounds.uMax - scoutBounds.uMin);
        const lx = sx + frac * drawW;
        parts.push(
          `<line x1="${lx.toFixed(2)}" y1="${sy.toFixed(2)}" x2="${lx.toFixed(2)}" ` +
            `y2="${(sy + drawH).toFixed(2)}" stroke="${accentColor}" stroke-width="0.28" stroke-opacity="0.82"/>`
        );
      }
    }
    parts.push(
      `<text x="${(sx + drawW * 0.5).toFixed(2)}" y="${(sy + drawH + 3.0).toFixed(2)}" ` +
        `text-anchor="middle" font-size="2.0" font-weight="700" fill="${inkSecondary}">Scout x = 0 mm</text>`,
      '</g>'
    );
  }

  // 2. Render each slice tile + vector Marching-Squares contours + MNI label
  const tiles = sliceEntries.filter(item => !item.isScout);
  const leftEndLabel = axis === 'x' ? 'P' : 'L';
  const rightEndLabel = axis === 'x' ? 'A' : 'R';
  tiles.forEach((tile, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const tileX = gridX + col * (cellW + gap);
    const tileY = boxMm.y + row * (cellH + labelH + gap);
    const aspect = tile.width && tile.height ? tile.width / tile.height : 0.85;
    let drawW = cellW;
    let drawH = drawW / aspect;
    if (drawH > cellH) {
      drawH = cellH;
      drawW = drawH * aspect;
    }
    const dx = tileX + (cellW - drawW) * 0.5;
    const dy = tileY + (cellH - drawH) * 0.5;

    parts.push(`<g id="mosaic-slice-${index}">`);
    if (tile.dataUrl) {
      parts.push(
        `<image x="${dx.toFixed(2)}" y="${dy.toFixed(2)}" width="${drawW.toFixed(2)}" ` +
          `height="${drawH.toFixed(2)}" preserveAspectRatio="none" href="${escapeXml(tile.dataUrl)}"/>`
      );
    }
    if (recipe.contourEnabled && tile.contours?.length) {
      const smoothedPath = buildSmoothedContourPath(tile.contours, dx, dy, drawW, drawH);
      if (smoothedPath) {
        parts.push(
          `<path d="${smoothedPath}" fill="none" stroke="${contourColor}" ` +
            'stroke-width="0.28" stroke-linecap="round" stroke-linejoin="round"/>'
        );
      }
    }
    const sign = tile.coordMm > 0 ? '+' : tile.coordMm < 0 ? '−' : '';
    const coordLabel = `${axis} = ${sign}${Math.abs(tile.coordMm)} mm`;
    parts.push(
      `<text x="${(tileX + cellW * 0.5).toFixed(2)}" y="${(tileY + cellH + 2.4).toFixed(2)}" ` +
        `text-anchor="middle" font-size="2.1" font-weight="700" fill="${tileLabelColor}">${escapeXml(coordLabel)}</text>`
    );
    if (index === 0) {
      parts.push(
        `<text x="${(dx + 0.8).toFixed(2)}" y="${(dy + 2.4).toFixed(2)}" ` +
          `font-size="2.0" font-weight="700" fill="${inkPrimary}">${leftEndLabel}</text>`,
        `<text x="${(dx + drawW - 0.8).toFixed(2)}" y="${(dy + 2.4).toFixed(2)}" ` +
          `text-anchor="end" font-size="2.0" font-weight="700" fill="${inkPrimary}">${rightEndLabel}</text>`
      );
    }
    parts.push('</g>');
  });

  parts.push('</g>');
  return parts.join('\n');
}
