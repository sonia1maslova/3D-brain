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
 * Anatomically proportioned pure-vector MNI152 brain contour outlines in normalized
 * view coordinates [0..100] x [0..100] paired with exact MNI mm bounding boxes.
 */
export const GLASS_BRAIN_OUTLINES_MM = Object.freeze({
  sagittalL: {
    id: 'L',
    label: 'L · Sagittal',
    bounds: { uMin: -108, uMax: 76, vMin: -58, vMax: 84 },
    outer: 'M14,58 C10,36 22,12 52,10 C78,8 92,26 90,48 C88,62 76,68 62,68 C52,70 46,79 34,82 C20,84 14,72 14,58 Z',
    sulci: 'M54,14 C50,28 48,42 42,54 M34,54 C48,50 66,46 80,44 M20,66 C28,64 38,66 44,74',
  },
  coronal: {
    id: 'Y',
    label: 'Coronal',
    bounds: { uMin: -76, uMax: 76, vMin: -58, vMax: 84 },
    outer: 'M50,12 C24,12 10,32 12,56 C14,72 24,80 38,78 C43,78 46,85 50,86 C54,85 57,78 62,78 C76,80 86,72 88,56 C90,32 76,12 50,12 Z',
    sulci: 'M50,14 L50,56 M24,42 C34,44 42,48 48,52 M76,42 C66,44 58,48 52,52',
    laterality: ['L', 'R'],
  },
  axial: {
    id: 'Z',
    label: 'Axial',
    bounds: { uMin: -76, uMax: 76, vMin: -108, vMax: 76 },
    outer: 'M50,8 C28,8 14,26 14,50 C14,76 28,92 50,92 C72,92 86,76 86,50 C86,26 72,8 50,8 Z',
    sulci: 'M50,10 L50,90 M22,42 C34,46 42,48 48,48 M78,42 C66,46 58,48 52,48',
    laterality: ['L', 'R'],
  },
  sagittalR: {
    id: 'R',
    label: 'R · Sagittal',
    bounds: { uMin: -108, uMax: 76, vMin: -58, vMax: 84 },
    outer: 'M86,58 C90,36 78,12 48,10 C22,8 8,26 10,48 C12,62 24,68 38,68 C48,70 54,79 66,82 C80,84 86,72 86,58 Z',
    sulci: 'M46,14 C50,28 52,42 58,54 M66,54 C52,50 34,46 20,44 M80,66 C72,64 62,66 56,74',
  },
});

function sampleVolumeTrilinearMip(volume, wx, wy, wz) {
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
  const sy = nx;
  const sz = nx * ny;
  const d = volume.data;

  const c00 = d[i0 + j0 * sy + k0 * sz] * (1 - di) + d[i1 + j0 * sy + k0 * sz] * di;
  const c10 = d[i0 + j1 * sy + k0 * sz] * (1 - di) + d[i1 + j1 * sy + k0 * sz] * di;
  const c01 = d[i0 + j0 * sy + k1 * sz] * (1 - di) + d[i1 + j0 * sy + k1 * sz] * di;
  const c11 = d[i0 + j1 * sy + k1 * sz] * (1 - di) + d[i1 + j1 * sy + k1 * sz] * di;
  const c0 = c00 * (1 - dj) + c10 * dj;
  const c1 = c01 * (1 - dj) + c11 * dj;
  return c0 * (1 - dk) + c1 * dk;
}

/**
 * Compute smooth Maximum-Absolute-Value Intensity Projection (MIP) via backward
 * trilinear ray-marching across the 3D MNI152 volume (zero voxel gridlines).
 */
export function computeVolumeMipSlice(statVolume, viewKey, recipe, { resolution = 120 } = {}) {
  const spec = GLASS_BRAIN_OUTLINES_MM[viewKey] ?? GLASS_BRAIN_OUTLINES_MM.axial;
  const b = spec.bounds;
  const spanU = b.uMax - b.uMin;
  const spanV = b.vMax - b.vMin;
  const width = Math.max(32, Math.round(resolution));
  const height = Math.max(32, Math.round(resolution * (spanV / spanU)));
  const rgba = new Uint8ClampedArray(width * height * 4);
  if (!statVolume?.data || !statVolume?.dims || !statVolume?.inverseAffine) {
    return { width, height, rgba, viewKey };
  }

  const depthRange = viewKey === 'sagittalL'
    ? [-72, 2]
    : viewKey === 'sagittalR'
      ? [-2, 72]
      : viewKey === 'coronal'
        ? [-104, 72]
        : [-54, 80];
  const steps = 34;
  const depthStep = (depthRange[1] - depthRange[0]) / steps;

  for (let py = 0; py < height; py++) {
    const v = b.vMin + (1 - (py + 0.5) / height) * spanV;
    for (let px = 0; px < width; px++) {
      const u = b.uMin + ((px + 0.5) / width) * spanU;
      let peakVal = 0;
      let peakAbs = 0;

      for (let s = 0; s <= steps; s++) {
        const dCoord = depthRange[0] + s * depthStep;
        let wx = 0;
        let wy = 0;
        let wz = 0;
        if (viewKey === 'sagittalL') {
          wx = dCoord;
          wy = u;
          wz = v;
        } else if (viewKey === 'sagittalR') {
          wx = dCoord;
          wy = -u + (b.uMin + b.uMax);
          wz = v;
        } else if (viewKey === 'coronal') {
          wx = u;
          wy = dCoord;
          wz = v;
        } else {
          wx = u;
          wy = v;
          wz = dCoord;
        }
        const val = sampleVolumeTrilinearMip(statVolume, wx, wy, wz);
        const abs = Math.abs(val);
        if (abs > peakAbs) {
          peakAbs = abs;
          peakVal = val;
        }
      }

      if (peakAbs < 1e-4) continue;
      const dual = evaluateDualCoding(peakVal, peakAbs, {
        dualCoding: recipe.dualCoding,
        statType: 'effect',
        effectThreshold: recipe.effectThreshold ?? 0.25,
      });
      if (dual.alpha <= 0.02) continue;
      const t = normalizeEffectValue(peakVal, {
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
      const out = (py * width + px) * 4;
      rgba[out] = Math.round(r * 255);
      rgba[out + 1] = Math.round(g * 255);
      rgba[out + 2] = Math.round(bl * 255);
      rgba[out + 3] = Math.round(dual.alpha * 220);
    }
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
  const nx = Math.max(0.08, Math.min(0.92, (u - b.uMin) / (b.uMax - b.uMin)));
  const ny = Math.max(0.08, Math.min(0.92, 1 - (v - b.vMin) / (b.vMax - b.vMin)));
  return {
    x: rect.x + nx * rect.w,
    y: rect.y + ny * rect.h,
  };
}

/**
 * Render a Nilearn-style 2D Orthographic Vector MIP Glass Brain ('lyrz' or 'ortho').
 */
export function renderGlassMipSvg(
  { mipDataUrls = {}, connectome = null, layoutMode = 'lyrz' } = {},
  recipe,
  boxMm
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
    // Subtle neutral paper silhouette fill
    parts.push(
      `<g transform="translate(${rx.toFixed(2)} ${ry.toFixed(2)}) scale(${(drawW / 100).toFixed(4)} ${(drawH / 100).toFixed(4)})">`,
      `<path d="${spec.outer}" fill="#f8fafc" stroke="none"/>`,
      '</g>'
    );

    // Optional MIP statistical heatmap raster cleanly clipped inside the brain silhouette
    if (mipDataUrls[viewKey]) {
      const clipId = `glass-mip-clip-${viewKey}`;
      parts.push(
        `<defs><clipPath id="${clipId}">` +
          `<path d="${spec.outer}" transform="translate(${rx.toFixed(2)} ${ry.toFixed(2)}) ` +
          `scale(${(drawW / 100).toFixed(4)} ${(drawH / 100).toFixed(4)})"/>` +
          '</clipPath></defs>',
        `<image x="${rx.toFixed(2)}" y="${ry.toFixed(2)}" width="${drawW.toFixed(2)}" ` +
          `height="${drawH.toFixed(2)}" preserveAspectRatio="none" clip-path="url(#${clipId})" ` +
          `href="${escapeXml(mipDataUrls[viewKey])}"/>`
      );
    }

    // Pure-vector brain outline & internal sulcal landmarks on top
    parts.push(
      `<g transform="translate(${rx.toFixed(2)} ${ry.toFixed(2)}) scale(${(drawW / 100).toFixed(4)} ${(drawH / 100).toFixed(4)})">`,
      `<path d="${spec.sulci}" fill="none" stroke="#94a3b8" stroke-width="0.9" stroke-linecap="round"/>`,
      `<path d="${spec.outer}" fill="none" stroke="#1e293b" stroke-width="1.35" stroke-linejoin="round"/>`,
      '</g>'
    );

    // Optional pure-vector 2D projected connectome edges & nodes
    if (filtered) {
      const nodeMap = new Map();
      const scopeFilter = node => {
        if (viewKey === 'sagittalL' && node.x > 4) return false;
        if (viewKey === 'sagittalR' && node.x < -4) return false;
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
            `fill="${fill}" stroke="#ffffff" stroke-width="0.28"/>`
        );
      }
    }

    if (spec.laterality) {
      parts.push(
        `<text x="${(rx + 1.0).toFixed(2)}" y="${(ry + 2.6).toFixed(2)}" ` +
          `font-size="2.1" font-weight="700" fill="#0f172a">${spec.laterality[0]}</text>`,
        `<text x="${(rx + drawW - 1.0).toFixed(2)}" y="${(ry + 2.6).toFixed(2)}" ` +
          `text-anchor="end" font-size="2.1" font-weight="700" fill="#0f172a">${spec.laterality[1]}</text>`
      );
    }

    parts.push(
      `<text x="${(tileX + cellW * 0.5).toFixed(2)}" y="${(boxMm.y + boxMm.h - 0.8).toFixed(2)}" ` +
        `text-anchor="middle" font-size="2.2" font-weight="700" fill="#1e293b">${escapeXml(spec.label)}</text>`,
      '</g>'
    );
  });

  parts.push('</g>');
  return parts.join('\n');
}
