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

  const edgePoint = (x, y, edge) => {
    if (edge === 0) return [x + 0.5, y];
    if (edge === 1) return [x + 1, y + 0.5];
    if (edge === 2) return [x + 0.5, y + 1];
    return [x, y + 0.5];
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
      ? [-52, 52]
      : axis === 'y'
        ? [-64, 54]
        : [-22, 58];
    sliceCoords = [];
    for (let i = 0; i < n; i++) {
      const frac = n > 1 ? i / (n - 1) : 0.5;
      sliceCoords.push(Math.round(range[0] + frac * (range[1] - range[0])));
    }
  }
  const resolvedCols = cols || (sliceCoords.length <= 4 ? 4 : sliceCoords.length <= 6 ? 3 : 4);
  const rows = Math.ceil(sliceCoords.length / resolvedCols);
  const bounds = axis === 'x'
    ? { uMin: -108, uMax: 76, vMin: -58, vMax: 84 }
    : axis === 'y'
      ? { uMin: -76, uMax: 76, vMin: -58, vMax: 84 }
      : { uMin: -76, uMax: 76, vMin: -108, vMax: 76 };
  return {
    axis,
    sliceCoords,
    cols: resolvedCols,
    rows,
    includeScout: includeScout && axis !== 'x',
    bounds,
    scoutBounds: { uMin: -108, uMax: 76, vMin: -58, vMax: 84 },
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
      ? { uMin: -108, uMax: 76, vMin: -58, vMax: 84 }
      : axis === 'y'
        ? { uMin: -76, uMax: 76, vMin: -58, vMax: 84 }
        : { uMin: -76, uMax: 76, vMin: -108, vMax: 76 }
  );
  const spanU = b.uMax - b.uMin;
  const spanV = b.vMax - b.vMin;
  const width = Math.max(24, Math.round(resolution));
  const height = Math.max(24, Math.round(resolution * (spanV / spanU)));
  const rgba = new Uint8ClampedArray(width * height * 4);
  const sigMask = new Uint8Array(width * height);
  const t1Max = t1Volume?.maxVal > 0 ? t1Volume.maxVal : 255;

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

      const gray = t1Volume?.data
        ? Math.min(1, Math.max(0, sampleVolumeTrilinear(t1Volume, wx, wy, wz) / t1Max))
        : syntheticAnatomicalBrainGray(wx, wy, wz);
      const idx = (py * width + px) * 4;
      const maskCutoff = t1Volume?.data ? 0.14 : 0.04;
      if (gray < maskCutoff) {
        rgba[idx + 3] = 0;
        continue;
      }
      const edgeFade = t1Volume?.data
        ? Math.min(1, (gray - maskCutoff) / 0.06)
        : 1;

      // Soft warm-neutral T1w anatomical base for crisp light-paper publication aesthetics
      const bgLum = Math.round((0.18 + 0.78 * Math.pow(gray, 0.85)) * 255);
      let r = bgLum;
      let g = bgLum;
      let bl = bgLum;

      if (includeOverlay && statVolume?.data) {
        const val = sampleVolumeTrilinear(statVolume, wx, wy, wz);
        if (Math.abs(val) > 1e-4) {
          const dual = evaluateDualCoding(val, Math.abs(val), {
            dualCoding: recipe.dualCoding,
            statType: 'effect',
            effectThreshold: recipe.effectThreshold ?? 2.0,
          });
          if (dual.significant) sigMask[py * width + px] = 1;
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
            const alpha = dual.alpha * 0.88;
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
 * Compose multi-slice mosaic tiles + Sagittal Scout locator + pure-vector contours in SVG.
 */
export function buildSliceMosaicSvg(sliceEntries, mosaicSpec, recipe, boxMm) {
  const { axis, sliceCoords, cols, rows, includeScout, scoutBounds } = mosaicSpec;
  const gap = 1.6;
  const scoutW = includeScout ? Math.min(34, boxMm.w * 0.22) : 0;
  const scoutGap = includeScout ? 3.0 : 0;
  const gridX = boxMm.x + scoutW + scoutGap;
  const gridW = boxMm.w - scoutW - scoutGap;
  const labelH = 3.2;
  const cellW = (gridW - gap * (cols - 1)) / cols;
  const cellH = (boxMm.h - gap * (rows - 1) - labelH * rows) / rows;
  const contourColor = recipe.contourColor || '#0f172a';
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
          'fill="#e2e8f0" stroke="#64748b" stroke-width="0.4"/>'
      );
    }
    for (const coord of sliceCoords) {
      if (axis === 'z') {
        const frac = 1 - (coord - scoutBounds.vMin) / (scoutBounds.vMax - scoutBounds.vMin);
        const ly = sy + frac * drawH;
        parts.push(
          `<line x1="${sx.toFixed(2)}" y1="${ly.toFixed(2)}" x2="${(sx + drawW).toFixed(2)}" ` +
            `y2="${ly.toFixed(2)}" stroke="#0f6c78" stroke-width="0.28" stroke-opacity="0.82"/>`
        );
      } else {
        const frac = (coord - scoutBounds.uMin) / (scoutBounds.uMax - scoutBounds.uMin);
        const lx = sx + frac * drawW;
        parts.push(
          `<line x1="${lx.toFixed(2)}" y1="${sy.toFixed(2)}" x2="${lx.toFixed(2)}" ` +
            `y2="${(sy + drawH).toFixed(2)}" stroke="#0f6c78" stroke-width="0.28" stroke-opacity="0.82"/>`
        );
      }
    }
    parts.push(
      `<text x="${(sx + drawW * 0.5).toFixed(2)}" y="${(sy + drawH + 3.0).toFixed(2)}" ` +
        'text-anchor="middle" font-size="2.0" font-weight="700" fill="#334155">Scout x = 0</text>',
      '</g>'
    );
  }

  // 2. Render each slice tile + vector Marching-Squares contours + MNI label
  const tiles = sliceEntries.filter(item => !item.isScout);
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
      const pathParts = tile.contours.map(([x1, y1, x2, y2]) =>
        `M${(dx + x1 * drawW).toFixed(2)} ${(dy + y1 * drawH).toFixed(2)}` +
        `L${(dx + x2 * drawW).toFixed(2)} ${(dy + y2 * drawH).toFixed(2)}`
      );
      parts.push(
        `<path d="${pathParts.join('')}" fill="none" stroke="${contourColor}" ` +
          'stroke-width="0.28" stroke-linecap="round"/>'
      );
    }
    const sign = tile.coordMm > 0 ? '+' : tile.coordMm < 0 ? '−' : '';
    const coordLabel = `${axis} = ${sign}${Math.abs(tile.coordMm)}`;
    parts.push(
      `<text x="${(tileX + cellW * 0.5).toFixed(2)}" y="${(tileY + cellH + 2.4).toFixed(2)}" ` +
        `text-anchor="middle" font-size="2.1" font-weight="700" fill="#1e293b">${escapeXml(coordLabel)}</text>`
    );
    if (index === 0) {
      parts.push(
        `<text x="${(dx + 0.8).toFixed(2)}" y="${(dy + 2.4).toFixed(2)}" ` +
          'font-size="2.0" font-weight="700" fill="#0f172a">L</text>',
        `<text x="${(dx + drawW - 0.8).toFixed(2)}" y="${(dy + 2.4).toFixed(2)}" ` +
          'text-anchor="end" font-size="2.0" font-weight="700" fill="#0f172a">R</text>'
      );
    }
    parts.push('</g>');
  });

  parts.push('</g>');
  return parts.join('\n');
}
