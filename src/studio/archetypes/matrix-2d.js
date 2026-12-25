/**
 * 100% Pure-Vector SVG Module-Sorted Block Connectivity Matrix
 * (Power et al., 2011; Schaefer et al., 2018; CAB-NP lineage).
 *
 * Automatically sorts rows and columns by functional module & hemisphere, renders
 * crisp module margin color bars, white community gridlines, diverging zero-locked
 * heatmap cells, and optional split-triangle mode (upper = raw, lower = thresholded).
 */

import {
  applyCvdRgb,
  normalizeEffectValue,
  sampleColormap,
} from '../colormaps.js';
import {
  buildDemoConnectome,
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

function rgbToHex(rgb) {
  return '#' + rgb
    .map(ch => Math.round(Math.max(0, Math.min(1, ch)) * 255).toString(16).padStart(2, '0'))
    .join('');
}

function hexToCvdHex(hex, cvdMode) {
  if (!cvdMode || cvdMode === 'none') return hex;
  const clean = String(hex || '#334155').replace(/^#/, '');
  if (!/^[0-9a-f]{6}$/i.test(clean)) return hex;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return rgbToHex(applyCvdRgb(r, g, b, cvdMode));
}

/**
 * Render a pure-vector module-sorted connectivity matrix inside boxMm.
 */
export function renderMatrixSvg(connectomeInput, recipe, boxMm, options = {}) {
  const data = connectomeInput?.nodes?.length ? connectomeInput : buildDemoConnectome();
  const settings = recipe.connectome ?? {};
  const filtered = filterConnectomeForView(data, {
    edgeThresholdMode: settings.edgeThresholdMode ?? 'topPct',
    edgeThreshold: settings.edgeThreshold ?? 0.25,
    edgeTopPct: settings.edgeTopPct ?? 100,
  }, 'both');

  const rawNodes = data.nodes ?? [];
  const ordered = rawNodes
    .map((node, idx) => ({ node, origIdx: node.id ?? idx }))
    .sort((a, b) =>
      (a.node.module - b.node.module) ||
      (a.node.x - b.node.x) ||
      a.origIdx - b.origIdx
    );

  const count = ordered.length;
  if (!count) {
    return { svg: '<g id="archetype-matrix-2d"></g>', stats: { nodeCount: 0, activeEdgeCount: 0, vmax: 1 } };
  }

  const origToPos = new Map();
  ordered.forEach((item, pos) => origToPos.set(item.origIdx, pos));

  const rawMatrix = new Float32Array(count * count);
  const activeMask = new Uint8Array(count * count);
  let maxAbs = 0;

  for (const edge of data.edges ?? []) {
    const r = origToPos.get(edge.i);
    const c = origToPos.get(edge.j);
    if (r == null || c == null || r === c || !Number.isFinite(edge.weight)) continue;
    rawMatrix[r * count + c] = edge.weight;
    rawMatrix[c * count + r] = edge.weight;
    if (Math.abs(edge.weight) > maxAbs) maxAbs = Math.abs(edge.weight);
  }
  for (const edge of filtered.visibleEdges) {
    const r = origToPos.get(edge.i);
    const c = origToPos.get(edge.j);
    if (r == null || c == null || r === c) continue;
    activeMask[r * count + c] = 1;
    activeMask[c * count + r] = 1;
  }

  const vmax = Number.isFinite(options.vmax) ? options.vmax : Math.max(maxAbs, 0.1);
  const vmin = -vmax;
  const splitTriangle = options.splitTriangle !== false;
  const showLabels = count <= 28;
  const labelMargin = showLabels ? 16 : 6;
  const barSize = 2.4;
  const gap = 1.0;

  const avail = Math.min(
    boxMm.w - labelMargin - barSize - gap - 4,
    boxMm.h - labelMargin - barSize - gap - 6
  );
  const gridSize = Math.max(20, avail);
  const cellSize = gridSize / count;
  const gridX = boxMm.x + (boxMm.w - (gridSize + labelMargin + barSize + gap)) * 0.5 + labelMargin + barSize + gap;
  const gridY = boxMm.y + (boxMm.h - (gridSize + labelMargin + barSize + gap)) * 0.5 + labelMargin + barSize + gap;

  const cvdMode = recipe.cvdMode ?? 'none';
  const parts = ['<g id="archetype-matrix-2d">'];

  // Background fill for empty/diagonal cells
  parts.push(
    `<rect x="${gridX.toFixed(2)}" y="${gridY.toFixed(2)}" ` +
      `width="${gridSize.toFixed(2)}" height="${gridSize.toFixed(2)}" fill="#f4f6f8"/>`
  );

  // Draw heatmap cells
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (r === c) continue;
      const val = rawMatrix[r * count + c];
      if (!val) continue;
      const isLower = r > c;
      const isActive = activeMask[r * count + c] === 1;
      if (splitTriangle && isLower && !isActive) continue;
      const t = normalizeEffectValue(val, { vmin, vmax, zeroLock: true });
      const rgb = sampleColormap(
        recipe.colormap,
        t,
        cvdMode,
        recipe.customColormap,
        recipe.colormapReversed
      );
      const fill = rgbToHex(rgb);
      const opacity = !isActive && recipe.dualCoding ? 0.34 : 1.0;
      const x = gridX + c * cellSize;
      const y = gridY + r * cellSize;
      parts.push(
        `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" ` +
          `width="${(cellSize + 0.04).toFixed(2)}" height="${(cellSize + 0.04).toFixed(2)}" ` +
          `fill="${fill}" fill-opacity="${opacity.toFixed(2)}"/>`
      );
    }
  }

  // Group contiguous module runs for margin color strips & community boundary lines
  const runs = [];
  ordered.forEach((item, idx) => {
    const last = runs.at(-1);
    if (!last || last.module !== item.node.module) {
      runs.push({ module: item.node.module, start: idx, count: 1 });
    } else {
      last.count++;
    }
  });

  const moduleNames = data.moduleNames ?? {};
  for (const run of runs) {
    const color = hexToCvdHex(getModuleColor(run.module), cvdMode);
    const offset = run.start * cellSize;
    const span = run.count * cellSize;
    const name = moduleNames[run.module] || `M${run.module}`;
    // Left strip
    parts.push(
      `<rect x="${(gridX - barSize - gap).toFixed(2)}" y="${(gridY + offset).toFixed(2)}" ` +
        `width="${barSize}" height="${span.toFixed(2)}" rx="0.4" fill="${color}"/>`
    );
    // Top strip
    parts.push(
      `<rect x="${(gridX + offset).toFixed(2)}" y="${(gridY - barSize - gap).toFixed(2)}" ` +
        `width="${span.toFixed(2)}" height="${barSize}" rx="0.4" fill="${color}"/>`
    );
    // Crisp white community separator hairlines
    if (run.start > 0) {
      parts.push(
        `<line x1="${gridX.toFixed(2)}" y1="${(gridY + offset).toFixed(2)}" ` +
          `x2="${(gridX + gridSize).toFixed(2)}" y2="${(gridY + offset).toFixed(2)}" ` +
          'stroke="#ffffff" stroke-width="0.38"/>',
        `<line x1="${(gridX + offset).toFixed(2)}" y1="${gridY.toFixed(2)}" ` +
          `x2="${(gridX + offset).toFixed(2)}" y2="${(gridY + gridSize).toFixed(2)}" ` +
          'stroke="#ffffff" stroke-width="0.38"/>'
      );
    }
    if (!showLabels) {
      parts.push(
        `<text x="${(gridX - barSize - gap - 1.2).toFixed(2)}" ` +
          `y="${(gridY + offset + span * 0.5).toFixed(2)}" text-anchor="end" ` +
          'dominant-baseline="central" font-size="1.9" font-weight="700" fill="#1e293b">' +
          `${escapeXml(name)}</text>`
      );
    }
  }

  // Individual node tick labels when N <= 28
  if (showLabels) {
    const fontMm = Math.max(1.3, Math.min(2.1, cellSize * 0.68));
    ordered.forEach((item, idx) => {
      const label = item.node.label || `N${item.origIdx + 1}`;
      const center = idx * cellSize + cellSize * 0.5;
      parts.push(
        `<text x="${(gridX - barSize - gap - 1.2).toFixed(2)}" y="${(gridY + center).toFixed(2)}" ` +
          `text-anchor="end" dominant-baseline="central" font-size="${fontMm.toFixed(2)}" ` +
          `font-weight="700" fill="#1e293b">${escapeXml(label)}</text>`,
        `<text x="${(gridX + center).toFixed(2)}" y="${(gridY - barSize - gap - 1.2).toFixed(2)}" ` +
          `transform="rotate(-48 ${(gridX + center).toFixed(2)} ${(gridY - barSize - gap - 1.2).toFixed(2)})" ` +
          `text-anchor="start" dominant-baseline="central" font-size="${fontMm.toFixed(2)}" ` +
          `font-weight="700" fill="#1e293b">${escapeXml(label)}</text>`
      );
    });
  }

  // Diagonal hairline + crisp outer border + split-triangle caption
  parts.push(
    `<line x1="${gridX.toFixed(2)}" y1="${gridY.toFixed(2)}" ` +
      `x2="${(gridX + gridSize).toFixed(2)}" y2="${(gridY + gridSize).toFixed(2)}" ` +
      'stroke="#94a3b8" stroke-width="0.24" stroke-dasharray="1.1 0.8"/>',
    `<rect x="${gridX.toFixed(2)}" y="${gridY.toFixed(2)}" ` +
      `width="${gridSize.toFixed(2)}" height="${gridSize.toFixed(2)}" ` +
      'fill="none" stroke="#1e293b" stroke-width="0.28"/>'
  );
  if (splitTriangle) {
    parts.push(
      `<text x="${(gridX + gridSize).toFixed(2)}" y="${(gridY + gridSize + 3.2).toFixed(2)}" ` +
        'text-anchor="end" font-size="1.85" font-weight="700" fill="#475569">' +
        'Upper: raw weights · Lower: thresholded edges</text>'
    );
  }
  parts.push('</g>');

  return {
    svg: parts.join('\n'),
    stats: {
      nodeCount: count,
      activeEdgeCount: filtered.visibleEdges.length,
      vmax,
    },
  };
}
