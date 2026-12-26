/**
 * Hybrid SVG & High-DPI PNG publication composer.
 *
 * Output architecture:
 * - Millimeter canvas with a common physical scale for all orthographic brain views.
 * - High-DPI transparent brain view PNGs embedded as crisp <image> layers.
 * - Pure vector colorbar, ticks, editable typography, statistical symbols,
 *   honest significance legend (p / q / p_FDR), and 3D-projected collision-free annotations.
 * - Full .brainfig.json recipe embedded inside XML-escaped <metadata> (SVG) and iTXt (PNG).
 */

import {
  colormapSvgStops,
  computeColorbarTicks,
  formatTickNumber,
  sampleColormap,
} from './colormaps.js';
import {
  embedPngPhysDpi,
  embedRecipeInPng,
  FONT_FAMILIES,
  JOURNAL_PRESETS,
  PAPER_THEMES,
  VIEW_LAYOUTS,
  sanitizeRecipe,
  stripIllegalXmlChars,
  sanitizeCustomLayout,
} from './recipe.js';
import { boundedViewSpans, resolveViewSpecs } from './brain-renderer.js';

function escapeXml(str) {
  return stripIllegalXmlChars(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Older rectangles without measured spans retain the original 4:3 aspect.
 */
export function fitImageRectInBox(box, imgAspect = box?.aspect ?? 4 / 3) {
  if (!box || ![box.w, box.h, imgAspect].every(value => Number.isFinite(value) && value > 0)) {
    return null;
  }
  const boxAspect = box.w / box.h;
  let drawW = box.w;
  let drawH = box.h;
  let drawX = box.x ?? 0;
  let drawY = box.y ?? 0;
  if (boxAspect > imgAspect) {
    drawW = box.h * imgAspect;
    drawX += (box.w - drawW) * 0.5;
  } else {
    drawH = box.w / imgAspect;
    drawY += (box.h - drawH) * 0.5;
  }
  if (![drawX, drawY, drawW, drawH].every(Number.isFinite) || drawW <= 0 || drawH <= 0) return null;
  return { x: drawX, y: drawY, w: drawW, h: drawH };
}

export function pickVisibleView(viewBoxes, mmX, mmY, pick) {
  if (!Number.isFinite(mmX) || !Number.isFinite(mmY)) return null;
  for (let index = viewBoxes.length - 1; index >= 0; index--) {
    const box = viewBoxes[index];
    if (box?.hidden) continue;
    const fitted = fitImageRectInBox(box);
    if (!fitted) continue;
    const x = (mmX - fitted.x) / fitted.w;
    const y = (mmY - fitted.y) / fitted.h;
    if (x < 0 || x > 1 || y < 0 || y > 1) continue;
    const hit = pick(box.id, x, y);
    if (hit) return hit;
  }
  return null;
}

export function exportViewDimensions(viewBoxes, dpi, maxTextureSize = 3600) {
  const limit = Math.floor(Math.min(maxTextureSize, 3600));
  const perView = {};
  let widthPx = 0;
  let heightPx = 0;
  let effectiveDpi = dpi;
  for (const box of viewBoxes) {
    if (box?.hidden) continue;
    const fitted = fitImageRectInBox(box);
    if (!fitted) continue;
    const longSide = Math.max(fitted.w, fitted.h);
    const target = longSide * dpi / 25.4;
    // Older callers pass a plain rectangle and expect 4:3 pixel alignment.
    const step = box.aspect == null ? 4 : 2;
    const requested = Math.max(640, Math.ceil(target / step) * step);
    const pixels = Math.min(limit, requested);
    const width = Math.max(1, Math.round(pixels * (fitted.w / longSide)));
    const height = Math.max(1, Math.round(pixels * (fitted.h / longSide)));
    if (box.id) perView[box.id] = { widthPx: width, heightPx: height };
    widthPx = Math.max(widthPx, width);
    heightPx = Math.max(heightPx, height);
    if (pixels < target) {
      effectiveDpi = Math.min(effectiveDpi, Math.floor(pixels * 25.4 / longSide));
    }
  }
  return { widthPx, heightPx, effectiveDpi, perView };
}

export function parseStudioSvg(svg, parser = new DOMParser()) {
  const document = parser.parseFromString(svg, 'image/svg+xml');
  if (document.querySelector('parsererror') || document.documentElement.localName !== 'svg') {
    throw new Error('SVG 解析失败，请检查图题和标注文字。');
  }
  return document.documentElement;
}

const SIDE_METRICS = Object.freeze({ spanU: 177, spanV: 130 });
const TOP_METRICS = Object.freeze({ spanU: 150, spanV: 178 });
const FRONT_METRICS = Object.freeze({ spanU: 150, spanV: 130 });

export const DEFAULT_VIEW_METRICS = Object.freeze({
  'lh-lat': SIDE_METRICS,
  'lh-med': SIDE_METRICS,
  'rh-lat': SIDE_METRICS,
  'rh-med': SIDE_METRICS,
  dorsal: TOP_METRICS,
  ventral: TOP_METRICS,
  anterior: FRONT_METRICS,
  posterior: FRONT_METRICS,
});

function viewSpans(id, metrics) {
  const measured = metrics?.[id];
  if (Number.isFinite(measured?.spanU) && measured.spanU > 0 &&
      Number.isFinite(measured.spanV) && measured.spanV > 0) {
    return boundedViewSpans(measured.spanU, measured.spanV);
  }
  return DEFAULT_VIEW_METRICS[id] ?? SIDE_METRICS;
}

export function physicalRulerTicks(span) {
  if (!Number.isFinite(span) || span <= 0) return [];
  const step = Math.max(10, Math.ceil(span / 40 / 10) * 10);
  const ticks = [];
  for (let mm = 0; mm <= span && ticks.length < 60; mm += step) {
    ticks.push(mm);
  }
  return ticks;
}

function measureGrid(preset, specs, viewMetrics) {
  const count = specs.length;
  const standard = count === preset.cols * preset.rows;
  let rows = count > 4 ? 2 : 1;
  if (standard) rows = preset.rows;
  const cols = Math.ceil(count / rows);
  const widths = new Array(cols).fill(0);
  const heights = new Array(rows).fill(0);
  const views = specs.map((spec, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const { spanU, spanV } = viewSpans(spec.id, viewMetrics);
    widths[col] = Math.max(widths[col], spanU);
    heights[row] = Math.max(heights[row], spanV);
    return { spec, col, row, spanU, spanV };
  });
  return { views, widths, heights, rows, cols };
}

function packViews(grid, recipe, frame) {
  const { widths, heights, views, cols, rows } = grid;
  const { left, top, gap, labelRoom, sigma } = frame;
  const edits = recipe.editState;
  const sum = (values, end) => values.slice(0, end).reduce((total, value) => total + value, 0);
  return views.map(({ spec, col, row, spanU, spanV }) => {
    const id = spec.id;
    const editId = 'view:' + id;
    const { dx = 0, dy = 0, scale = 1 } = edits?.elementOffsets?.[editId] ?? {};
    const cellW = sigma * widths[col];
    const laneH = sigma * heights[row];
    // Center a short final row as a unit, retaining the same column widths.
    const missing = row === rows - 1 ? cols * rows - views.length : 0;
    const unused = sum(widths, cols) - sum(widths, cols - missing);
    const x = left + sigma * sum(widths, col) + gap * col + (sigma * unused + gap * missing) / 2;
    const y = top + sigma * sum(heights, row) + row * (gap + labelRoom);
    const centerX = x + cellW / 2;
    const centerY = y + laneH / 2;
    const w = spanU * sigma;
    const h = spanV * sigma;
    return {
      id,
      label: edits?.textOverrides?.['orient:' + id] ?? spec.label,
      hidden: edits?.hiddenElements?.includes(editId) ?? false,
      aspect: spanU / spanV,
      spanU,
      spanV,
      scaleMmPerBrainMm: sigma,
      laterality: spec.laterality ?? null,
      cellX: x + dx,
      cellY: y + dy,
      cellW,
      cellH: laneH + labelRoom,
      x: centerX + dx - w * scale / 2,
      y: centerY + dy - h * scale / 2,
      w: w * scale,
      h: h * scale,
      base: { x: centerX - w / 2, y: centerY - h / 2, w, h },
      centerX,
      centerY,
      dx,
      dy,
      scale,
      labelY: y + laneH + 2.2,
    };
  });
}

/** Fit column and row maxima with one mm-per-brain-mm scale, independent of output DPI. */
export function computeJournalLayout(recipe, viewMetrics = null) {
  const preset = Object.hasOwn(JOURNAL_PRESETS, recipe.presetId)
    ? JOURNAL_PRESETS[recipe.presetId]
    : VIEW_LAYOUTS.quad_row;
  const specs = resolveViewSpecs(
    preset.views, recipe.hemisphereFilter, recipe.customViews, recipe.singleViewId
  );
  const grid = measureGrid(preset, specs, viewMetrics);
  const custom = sanitizeCustomLayout(recipe.customLayout);
  const { fontPt, panelTagPt } = custom ?? preset;
  const autoHeight = !custom && Number.isFinite(recipe.paperWidthMm);
  const autoWidth = Math.min(260, Math.max(60, recipe.paperWidthMm));
  const widthMm = autoHeight ? autoWidth : custom?.widthMm ?? preset.widthMm;
  const requestedGap = Number.isFinite(recipe.viewSpacing)
    ? Math.min(8, Math.max(0.8, recipe.viewSpacing))
    : 1.6;
  const texts = recipe.editState?.textOverrides ?? {};
  const title = texts['header:title'] ?? recipe.title;
  const panelTag = texts['header:panelTag'] ?? recipe.panelTag;
  const headerH = title || panelTag ? 8 : 2.5;
  const overlay = recipe.showSurfaceOverlay !== false;
  const showBar = overlay && recipe.showColorbar;
  const vertical = showBar && recipe.editState?.colorbarOrientation === 'vertical';
  const dual = overlay && recipe.showDualLegend && (
    (recipe.dualCoding && !recipe.unthresholded) ||
    (recipe.unthresholded && recipe.contourEnabled)
  );
  const connectome = recipe.connectome?.enabled && recipe.connectome.showLegend !== false;
  const labelRoom = recipe.showOrientation ? 4 : 0;
  const sideMargin = vertical ? Math.min(widthMm / 3, Math.max(18, fontPt * 2.6)) : 0;
  const padX = 4.5;
  // Reduce spacing only when the requested gaps would consume the image lanes.
  const innerWidth = widthMm - 2 * padX - sideMargin;
  const gapLimit = (innerWidth - 4 * grid.cols) / Math.max(1, grid.cols - 1);
  const gap = Math.min(requestedGap, gapLimit);
  const totalU = grid.widths.reduce((sum, value) => sum + value, 0);
  const totalV = grid.heights.reduce((sum, value) => sum + value, 0);
  const availableW = innerWidth - gap * (grid.cols - 1);
  const widthScale = availableW / totalU;
  const verticalGaps = gap * (grid.rows - 1) + labelRoom * grid.rows;
  const legendH = connectome ? 6 : 0;
  const footerContent = (showBar && !vertical ? 13 : 0) + (dual ? 5.5 : 0) + legendH;
  const fixed = headerH + verticalGaps + 2.5;
  const heightMm = autoHeight
    ? Math.min(320, Math.max(45, fixed + footerContent + widthScale * totalV))
    : custom?.heightMm ?? preset.heightMm;
  // A very short custom sheet can otherwise spend its entire image area on legends.
  const footerScale = Math.min(1, (heightMm - fixed - 2 * grid.rows) / Math.max(1, footerContent));
  const footerH = footerScale * footerContent + 2.5;
  const availableH = heightMm - headerH - footerH - verticalGaps;
  const sigma = Math.min(widthScale, availableH / totalV);
  const frame = {
    left: padX + (availableW - sigma * totalU) / 2,
    top: headerH + (availableH - sigma * totalV) / 2,
    sigma,
    gap,
    labelRoom,
  };
  const viewBoxes = packViews(grid, recipe, frame);
  const footerY = heightMm - footerH;
  const cbarW = Math.min(68, Math.max(42, widthMm * 0.38));
  const cbar = vertical
    ? { x: widthMm - sideMargin + 1, y: headerH + 3, w: 3.2, h: footerY - headerH - 6 }
    : { x: (widthMm - cbarW) / 2, y: footerY + 5.1, w: cbarW, h: 3.2 };

  return {
    preset,
    widthMm,
    heightMm,
    viewIds: specs.map(spec => spec.id),
    viewBoxes,
    headerY: 4.9,
    title,
    panelTag,
    vertical,
    cbar,
    footerY,
    footerScale,
    dualLegendY: footerY + footerContent - legendH - 1.5,
    connectomeLegendY: footerY + footerContent - 1.5,
    fontPt,
    panelTagPt,
    fontMm: fontPt * 0.3528,
    panelTagMm: panelTagPt * 0.3528,
  };
}

/**
 * Resolve non-overlapping label positions strictly inside each view's horizontal cell span.
 * Uses aspect-fitted 3D-projected image coordinates when provided, preventing anchor drift.
 */
export function layoutAnnotationsForView(annotations, box, fontMm, projectedById = null) {
  const fitted = fitImageRectInBox(box);
  if (!fitted) return [];
  const items = [];

  for (const ann of annotations) {
    if (ann.viewId !== box.id) continue;
    const anchored = Boolean(ann.hemi && Number.isInteger(ann.vertexIndex));
    const proj = anchored ? projectedById?.get(ann.id) : null;
    if (anchored && projectedById && (!proj || proj.occluded || proj.visible === false)) continue;
    const imgX = proj ? proj.imgNormX : ann.normX;
    const imgY = proj ? proj.imgNormY : ann.normY;
    const px = fitted.x + imgX * fitted.w;
    const labelX = box.base
      ? box.centerX + box.dx + (px - box.centerX - box.dx) / box.scale
      : px;
    const py = fitted.y + imgY * fitted.h;
    const placeTop = imgY <= 0.54;
    items.push({ ...ann, px, py, labelX, placeTop });
  }

  const resolved = [];
  for (const placeTop of [true, false]) {
    const group = items
      .filter(it => it.placeTop === placeTop)
      .sort((a, b) => a.px - b.px);
    if (!group.length) continue;

    const padding = Math.min(1.5, box.cellW / 4);
    const leftBound = box.cellX + padding;
    const rightBound = box.cellX + box.cellW - padding;
    const columns = Math.ceil(group.length / 4);
    const gap = Math.min(1, (rightBound - leftBound) / (columns * 4));
    const maxWidth = (rightBound - leftBound - (columns - 1) * gap) / columns;
    const natural = group.map(item => {
      const units = Array.from(item.label).reduce(
        (sum, character) => sum + (character.charCodeAt(0) > 255 ? 1 : 0.56), 0
      );
      return Math.max(8, units * fontMm + 2.6);
    });
    const widths = natural.map(width => Math.min(width, maxWidth));
    const xs = group.map((g, i) => {
      const half = widths[i] * 0.5;
      return Math.max(leftBound + half, Math.min(rightBound - half, g.labelX));
    });

    for (let pass = 0; pass < 8; pass++) {
      for (let i = 1; i < xs.length; i++) {
        const requiredGap = (widths[i - 1] + widths[i]) * 0.5 + 1.6;
        if (xs[i] - xs[i - 1] < requiredGap) {
          const mid = (xs[i] + xs[i - 1]) * 0.5;
          xs[i - 1] = mid - requiredGap * 0.5;
          xs[i] = mid + requiredGap * 0.5;
        }
      }
      for (let i = 0; i < xs.length; i++) {
        const half = widths[i] * 0.5;
        xs[i] = Math.max(leftBound + half, Math.min(rightBound - half, xs[i]));
      }
    }

    const bottom = box.base ? box.base.y + box.base.h + box.dy : box.y + box.h;
    const baseLabelY = placeTop ? box.cellY + 2.5 : bottom - 0.5;
    const tiers = Array.from({ length: 4 }, () => []);
    const edges = tiers.map(() => leftBound);
    group.forEach((item, index) => {
      const half = widths[index] / 2;
      let tier = edges.findIndex(left => xs[index] - half >= left);
      if (tier < 0) tier = edges.indexOf(Math.min(...edges));
      tiers[tier].push(index);
      xs[index] = Math.max(xs[index], edges[tier] + half);
      edges[tier] = xs[index] + half + gap;
    });
    // If the preferred intervals overflow, repack from the left into balanced rows.
    if (edges.some(edge => edge > rightBound + gap + 1e-6)) {
      for (const row of tiers) row.length = 0;
      group.forEach((item, index) => {
        const tier = index % 4;
        const column = Math.floor(index / 4);
        tiers[tier].push(index);
        xs[index] = leftBound + column * (maxWidth + gap) + maxWidth / 2;
      });
    }
    group.forEach((g, idx) => {
      const half = widths[idx] / 2;
      const tier = tiers.findIndex(row => row.includes(idx));
      const tx = xs[idx];
      const spacing = Math.max(2.6, fontMm * 0.88);
      const ty = baseLabelY + (placeTop ? -1 : 1) * tier * spacing + (g.labelDy ?? 0);

      let anchor = 'middle';
      let drawTx = tx;
      if (tx - half <= leftBound + 0.5) {
        anchor = 'start';
        drawTx = Math.max(leftBound, tx - half);
      } else if (tx + half >= rightBound - 0.5 && tx + half <= rightBound) {
        anchor = 'end';
        drawTx = Math.min(rightBound, tx + half);
      }

      resolved.push({
        ...g,
        textLength: natural[idx] > maxWidth ? Math.max(0.1, maxWidth - gap) : null,
        tx: drawTx + (g.labelDx ?? 0),
        ty,
        elbowY: ty < g.py ? ty + 1.1 : ty - 2.1,
        anchor,
      });
    });
  }
  return resolved;
}

function renderMetricTitleSvg(label, symbol) {
  const safeLabel = escapeXml(label || 'Effect Size');
  const safeSym = escapeXml(symbol || '');
  if (!safeSym) return safeLabel;
  return `${safeLabel} (<tspan font-style="italic">${safeSym}</tspan>)`;
}

function plainSignificanceText(recipe, hasPValues) {
  if (!hasPValues) {
    const symbol = recipe.metricSymbol || 't';
    return `|${symbol}| >= ${recipe.effectThreshold}`;
  }
  const labels = {
    p_fdr: 'pFDR',
    p_fwe: 'pFWE',
    p_bonf: 'pBonf',
    p_holm: 'pHolm',
    p_spin: 'pspin',
    p_adj: 'padj',
    q: 'q',
    p: 'p',
  };
  const prefix = labels[recipe.pLabelType] || 'p';
  return `${prefix} < ${recipe.pThreshold}`;
}

function renderSignificanceLabelSvg(recipe, hasPValues, fontMm) {
  if (!hasPValues) {
    const symbol = escapeXml(recipe.metricSymbol || 't');
    return `|<tspan font-style="italic">${symbol}</tspan>| &#x2265; ${recipe.effectThreshold}`;
  }
  const subSize = (fontMm * 0.62).toFixed(2);
  const subMap = {
    p_fdr: 'FDR',
    p_fwe: 'FWE',
    p_bonf: 'Bonf',
    p_holm: 'Holm',
    p_spin: 'spin',
    p_adj: 'adj',
  };
  if (Object.hasOwn(subMap, recipe.pLabelType)) {
    return '<tspan font-style="italic">p</tspan>' +
      `<tspan baseline-shift="sub" font-size="${subSize}">${subMap[recipe.pLabelType]}</tspan> &lt; ${recipe.pThreshold}`;
  }
  if (recipe.pLabelType === 'q') {
    return `<tspan font-style="italic">q</tspan> &lt; ${recipe.pThreshold}`;
  }
  return `<tspan font-style="italic">p</tspan> &lt; ${recipe.pThreshold}`;
}

/**
 * Compute millimeter sheet geometry and inner body box for any non-3D figure
 * archetype so header, colorbar, dual-coding legend, connectome legend, and
 * lossless recipe metadata stay unified across all 10 Studio archetypes.
 */
export function computeArchetypeBodyBox(recipeInput, archetypeSpec, options = {}) {
  const recipe = sanitizeRecipe(recipeInput);
  const custom = sanitizeCustomLayout(recipe.customLayout);
  const fontPt = custom?.fontPt ?? 7;
  const panelTagPt = custom?.panelTagPt ?? 9;
  const defaultWidth = archetypeSpec?.defaultPaperWidthMm ?? 160;
  const defaultAspect = Number.isFinite(options.aspect) && options.aspect > 0
    ? options.aspect
    : (archetypeSpec?.defaultAspect ?? 1.8);
  const widthMm = custom?.widthMm
    ?? (Number.isFinite(recipe.paperWidthMm)
      ? Math.min(260, Math.max(60, recipe.paperWidthMm))
      : defaultWidth);

  const texts = recipe.editState?.textOverrides ?? {};
  const title = texts['header:title'] ?? recipe.title;
  const panelTag = texts['header:panelTag'] ?? recipe.panelTag;
  const headerH = title || panelTag ? 8.5 : 3;

  const showBar = options.showColorbar !== undefined
    ? Boolean(options.showColorbar && recipe.showColorbar)
    : Boolean(recipe.showSurfaceOverlay !== false && recipe.showColorbar);
  const vertical = showBar && recipe.editState?.colorbarOrientation === 'vertical';
  const supportsContours = options.hasContours !== false;
  const dualActive = (recipe.dualCoding && !recipe.unthresholded) ||
    (supportsContours && recipe.unthresholded && recipe.contourEnabled);
  const dual = options.showDualLegend !== undefined
    ? Boolean(options.showDualLegend && recipe.showDualLegend && dualActive)
    : Boolean(recipe.showSurfaceOverlay !== false && recipe.showDualLegend && dualActive);
  const connectome = options.showConnectomeLegend !== undefined
    ? Boolean(options.showConnectomeLegend)
    : Boolean(recipe.connectome?.enabled && recipe.connectome.showLegend !== false);

  const padX = 4.5;
  const sideMargin = vertical ? Math.min(widthMm / 3, Math.max(18, fontPt * 2.6)) : 0;
  const innerWidth = Math.max(24, widthMm - 2 * padX - sideMargin);
  const legendH = connectome ? 6 : 0;
  const footerContent = (showBar && !vertical ? 13 : 0) + (dual ? 5.5 : 0) + legendH;
  const naturalBodyH = innerWidth / Math.max(0.45, Math.min(4.2, defaultAspect));
  const fixedH = headerH + 3.5;

  const heightMm = custom?.heightMm
    ?? Math.min(280, Math.max(58, Math.round((fixedH + naturalBodyH + footerContent + 2.5) * 10) / 10));

  const footerScale = Math.min(1, (heightMm - fixedH - 18) / Math.max(1, footerContent));
  const footerH = footerScale * footerContent + 2.5;
  const bodyH = Math.max(22, heightMm - headerH - footerH - 2);
  const footerY = heightMm - footerH;
  const cbarW = Math.min(68, Math.max(42, widthMm * 0.38));
  const cbar = vertical
    ? {
      x: widthMm - sideMargin + 1,
      y: headerH + 3,
      w: 3.2,
      h: Math.max(16, footerY - headerH - 6),
    }
    : { x: (widthMm - cbarW) / 2, y: footerY + 5.1, w: cbarW, h: 3.2 };

  return {
    widthMm,
    heightMm,
    bodyBox: {
      x: padX,
      y: headerH + 0.5,
      w: innerWidth,
      h: bodyH,
    },
    viewIds: [],
    viewBoxes: [],
    headerY: 4.9,
    title,
    panelTag,
    vertical,
    cbar,
    footerY,
    footerScale,
    dualLegendY: footerY + footerContent - legendH - 1.5,
    connectomeLegendY: footerY + footerContent - 1.5,
    fontPt,
    panelTagPt,
    fontMm: fontPt * 0.3528,
    panelTagMm: panelTagPt * 0.3528,
    showBar,
    showDual: dual,
    showConnectome: connectome,
  };
}

function textAttributes(recipe, id, size, weight = 700, color = '#0f172a', parentId = null) {
  const { elementStyles, globalFont } = recipe.editState;
  const parent = parentId ? elementStyles[parentId] : null;
  const style = { ...parent, ...elementStyles[id] };
  const family = FONT_FAMILIES[style.fontFamily ?? globalFont].stack;
  const fontSize = style.fontPt == null ? size : style.fontPt * 0.3528;
  let fontWeight = weight;
  if (style.bold != null) fontWeight = style.bold ? 700 : 400;
  const fontStyle = style.italic ? 'italic' : 'normal';
  return `font-family="${escapeXml(family)}" font-size="${fontSize}" ` +
    `font-weight="${fontWeight}" font-style="${fontStyle}" fill="${style.color ?? color}"`;
}

function editableGroup(recipe, id, kind, box = null, attributes = '') {
  const { dx = 0, dy = 0, scale = 1 } = recipe.editState.elementOffsets[id] ?? {};
  let transform = `translate(${dx} ${dy})`;
  if (box && scale !== 1) {
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    transform += ` translate(${cx} ${cy}) scale(${scale}) translate(${-cx} ${-cy})`;
  }
  return `<g data-edit-id="${escapeXml(id)}" data-edit-kind="${kind}" ` +
    `transform="${transform}" ${attributes}>`;
}

function drawHeader(parts, recipe, layout, theme) {
  const { panelTag, title, headerY, fontMm, panelTagMm } = layout;
  const tagWidthMm = panelTag ? panelTag.length * panelTagMm * 0.62 : 0;
  const titleX = panelTag ? Number((4.5 + Math.max(4.8, tagWidthMm + 2.0)).toFixed(2)) : 4.5;
  const fields = [
    ['header:panelTag', panelTag, 4.5, panelTagMm],
    ['header:title', title, titleX, fontMm * 1.12],
  ];
  parts.push('<g id="layer-header">');
  for (const [id, text, x, size] of fields) {
    if (!text || recipe.editState.hiddenElements.includes(id)) continue;
    parts.push(
      editableGroup(recipe, id, 'header'),
      `<text data-semantic="${id}" x="${x}" y="${headerY}" ` +
        `${textAttributes(recipe, id, size, 700, theme.inkPrimary)}>` +
        `${escapeXml(text)}</text>`,
      '</g>'
    );
  }
  parts.push('</g>');
}

function drawLaterality(parts, recipe, box, fontMm, theme) {
  if (!recipe.showLaterality || !box.laterality) return;
  const { x, y, w, h } = box.base;
  const style = textAttributes(recipe, 'view:' + box.id, fontMm * 0.9, 700, theme.inkMuted);
  for (const [index, marker] of box.laterality.entries()) {
    const markerX = index === 0 ? x + 1.6 : x + w - 1.6;
    parts.push(
      `<text x="${markerX}" y="${y + h - 0.6}" text-anchor="middle" ${style}>${marker}</text>`
    );
  }
}

function drawNodeLabels(parts, recipe, box, fontMm, projected, theme) {
  if (!recipe.connectome.enabled || !recipe.connectome.showLabels || !projected) return;
  const nodes = projected instanceof Map ? projected.get(box.id) : projected[box.id];
  const base = box.base;
  for (const node of nodes ?? []) {
    if (!node.label || !Number.isFinite(node.imgNormX) || !Number.isFinite(node.imgNormY)) continue;
    const x = base.x + base.w * node.imgNormX;
    const y = base.y + base.h * node.imgNormY;
    const color = legendColor(node.color);
    const style = textAttributes(recipe, 'view:' + box.id, fontMm * 0.8, 700, color);
    parts.push(
      `<text x="${x}" y="${y - 1.5}" text-anchor="middle" ${style} ` +
        `paint-order="stroke" stroke="${theme.halo}" stroke-width="0.45" stroke-linejoin="round">` +
        escapeXml(node.label) + '</text>'
    );
  }
}

function drawViews(parts, recipe, layout, images, projected, projectedNodes, theme) {
  const { hiddenElements } = recipe.editState;
  const { fontMm, viewBoxes } = layout;
  parts.push('<g id="layer-brains">');
  for (const box of viewBoxes) {
    const dataUrl = images[box.id];
    if (box.hidden || !dataUrl) continue;
    const { centerX, centerY, scale, base } = box;
    parts.push(
      editableGroup(recipe, 'view:' + box.id, 'view'),
      `<g transform="translate(${centerX} ${centerY}) scale(${scale}) ` +
        `translate(${-centerX} ${-centerY})">`,
      `<image id="view-${box.id}" x="${base.x}" y="${base.y}" ` +
        `width="${base.w}" height="${base.h}" preserveAspectRatio="none" ` +
        `href="${escapeXml(dataUrl)}"/>`
    );
    drawLaterality(parts, recipe, box, fontMm, theme);
    drawNodeLabels(parts, recipe, box, fontMm, projectedNodes, theme);
    parts.push('</g></g>');
  }
  parts.push('</g>', `<g id="layer-orientations" fill="${theme.inkSecondary}">`);
  for (const box of viewBoxes) {
    const id = 'orient:' + box.id;
    if (!recipe.showOrientation || hiddenElements.includes(id)) continue;
    const style = textAttributes(recipe, id, fontMm * 0.96, 700, theme.inkSecondary);
    parts.push(
      editableGroup(recipe, id, 'orient'),
      `<text data-semantic="${id}" x="${box.centerX}" y="${box.labelY}" ` +
        `text-anchor="middle" ${style}>${escapeXml(box.label)}</text>`,
      '</g>'
    );
  }
  parts.push('</g>', '<g id="layer-annotations">');
  const visible = recipe.annotations.filter(item => !hiddenElements.includes('ann:' + item.id));
  for (const box of viewBoxes) {
    if (box.hidden) continue;
    for (const ann of layoutAnnotationsForView(visible, box, fontMm, projected)) {
      const { px, py, tx, ty, elbowY } = ann;
      const id = 'ann:' + ann.id;
      const style = textAttributes(recipe, id, fontMm * 0.88, 700, theme.inkPrimary);
      const fit = ann.textLength
        ? `textLength="${ann.textLength}" lengthAdjust="spacingAndGlyphs" `
        : '';
      const linePoints = `${px},${py} ${tx},${elbowY}`;
      parts.push(
        `<g data-edit-id="${id}" data-edit-kind="annotation" data-parent-view="${box.id}">`,
        `<polyline points="${linePoints}" fill="none" ` +
          `stroke="${theme.halo}" stroke-width="0.68" stroke-opacity="0.88" ` +
          'stroke-linecap="round" stroke-linejoin="round"/>',
        `<polyline points="${linePoints}" fill="none" ` +
          `stroke="${theme.inkPrimary}" stroke-width="0.26" stroke-linecap="round"/>`,
        `<circle cx="${px}" cy="${py}" r="0.58" fill="${theme.inkPrimary}" ` +
          `stroke="${theme.halo}" stroke-width="0.28"/>`,
        `<text data-semantic="${id}" x="${tx}" y="${ty}" text-anchor="${ann.anchor}" ` +
          `${fit}${style}>${escapeXml(ann.label)}</text>`,
        '</g>'
      );
    }
  }
  parts.push('</g>');
}

function drawColorbar(parts, recipe, layout, gradientId, theme) {
  if (!recipe.showColorbar || recipe.editState.hiddenElements.includes('colorbar')) return;
  const { cbar, vertical, fontMm } = layout;
  const { x, y, w, h } = cbar;
  const label = recipe.editState.textOverrides['colorbar:label'];
  const title = label == null
    ? renderMetricTitleSvg(recipe.metricLabel, recipe.metricSymbol)
    : escapeXml(label);
  const titleX = vertical ? x - 1.5 : x + w / 2;
  const titleY = vertical ? y + h / 2 : y - 1.5;
  const rotation = vertical ? `rotate(-90 ${titleX} ${titleY})` : '';
  parts.push(
    editableGroup(recipe, 'colorbar', 'colorbar', cbar, 'id="layer-colorbar"'),
    `<text data-semantic="colorbar:label" x="${titleX}" y="${titleY}" ` +
      `text-anchor="middle" transform="${rotation}" ` +
      textAttributes(recipe, 'colorbar:label', fontMm * 0.98, 700, theme.inkPrimary, 'colorbar') +
      `>${title}</text>`,
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="0" ` +
      `fill="url(#${gradientId})" stroke="${theme.inkPrimary}" stroke-width="0.22"/>`
  );
  const ticks = computeColorbarTicks(recipe.vmin, recipe.vmax, { zeroLock: recipe.zeroLock });
  const step = (recipe.vmax - recipe.vmin) / Math.max(1, ticks.length - 1);
  for (const tick of ticks) {
    const x1 = vertical ? x + w : x + tick.pos * w;
    const y1 = vertical ? y + (1 - tick.pos) * h : y + h;
    const x2 = vertical ? x1 + 0.85 : x1;
    const y2 = vertical ? y1 : y1 + 0.85;
    const tx = vertical ? x2 + 0.65 : x2;
    const ty = y2 + fontMm * (vertical ? 0.32 : 1.02);
    const anchor = vertical ? 'start' : 'middle';
    parts.push(
      `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" ` +
        `stroke="${theme.inkPrimary}" stroke-width="0.20"/>`,
      `<text x="${tx}" y="${ty}" text-anchor="${anchor}" ` +
        textAttributes(recipe, 'colorbar:tick', fontMm * 0.88, 700, theme.inkSecondary, 'colorbar') +
        `>${escapeXml(formatTickNumber(tick.value, step))}</text>`
    );
  }
  parts.push('</g>');
}

function drawLegend(parts, recipe, layout, hasPValues, theme, hasContours = true) {
  if (!recipe.showDualLegend || recipe.editState.hiddenElements.includes('dualLegend')) return;
  const contourOnlyMode = Boolean(recipe.unthresholded && recipe.contourEnabled && hasContours);
  const dualMode = Boolean(!recipe.unthresholded && recipe.dualCoding);
  if (!dualMode && !contourOnlyMode) return;

  const { colormap, cvdMode, customColormap, colormapReversed } = recipe;
  const rgb = sampleColormap(colormap, 0.85, cvdMode, customColormap, colormapReversed);
  const color = '#' + rgb
    .map(value => Math.round(value * 255).toString(16).padStart(2, '0'))
    .join('');
  const { fontMm, widthMm, dualLegendY } = layout;
  const legendFontMm = fontMm * 0.82;
  const formula = renderSignificanceLabelSvg(recipe, hasPValues, fontMm);
  const showContourStroke = contourOnlyMode || (recipe.contourEnabled && hasContours);
  const stroke = showContourStroke ? (recipe.contourColor || theme.contourDefault) : 'none';
  const description = contourOnlyMode
    ? '(contour)'
    : showContourStroke
      ? '(opaque + contour)'
      : '(opaque)';
  const firstPlainText = `${plainSignificanceText(recipe, hasPValues)} ${description}`;
  const secondPlainText = 'subthreshold faded';
  const measureUnits = text => Array.from(text).reduce(
    (sum, character) => sum + (character.charCodeAt(0) > 255 ? 1 : 0.62), 0
  );
  const chipW = 3.6;
  const chipH = 2.0;
  const chipGap = 1.2;
  const itemGap = 5.5;
  const firstWidth = chipW + chipGap + measureUnits(firstPlainText) * legendFontMm;
  const secondWidth = dualMode
    ? chipW + chipGap + measureUnits(secondPlainText) * legendFontMm
    : 0;
  const second = Number((firstWidth + itemGap).toFixed(2));
  const width = Number((dualMode ? second + secondWidth : firstWidth).toFixed(2));
  const scale = Math.min(1, (widthMm - 9) / width);
  const x = (widthMm - width * scale) / 2;
  const y = dualLegendY;
  const box = { x, y: y - 1.75 * scale, w: width * scale, h: chipH * scale };
  const primaryStyle = textAttributes(recipe, 'dualLegend', legendFontMm, 700, theme.inkSecondary);
  const mutedStyle = textAttributes(recipe, 'dualLegend', legendFontMm, 700, theme.inkMuted);
  const textOffset = Number((chipW + chipGap).toFixed(2));
  const secondTextX = Number((second + textOffset).toFixed(2));
  parts.push(
    editableGroup(recipe, 'dualLegend', 'dualLegend', box),
    `<g transform="translate(${x} ${y}) scale(${scale})">`,
    `<rect y="-1.75" width="${chipW}" height="${chipH}" rx="0.25" fill="${color}" ` +
      `stroke="${stroke}" stroke-width="0.32"/>`,
    `<text x="${textOffset}" ${primaryStyle}>${formula} ${description}</text>`
  );
  if (dualMode) {
    parts.push(
      `<rect x="${second}" y="-1.75" width="${chipW}" height="${chipH}" rx="0.25" ` +
        `fill="${color}" fill-opacity="0.38"/>`,
      `<text x="${secondTextX}" ${mutedStyle}>${secondPlainText}</text>`
    );
  }
  parts.push('</g></g>');
}

function legendColor(value) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : '#334155';
}

function drawConnectomeLegend(parts, recipe, layout, legend, theme) {
  const id = 'connectomeLegend';
  if (!legend || !recipe.connectome.enabled || !recipe.connectome.showLegend ||
      recipe.editState.hiddenElements.includes(id)) return;
  const entries = (legend.modules ?? []).map(module => ({
    text: module.name || String(module.id),
    color: legendColor(module.color),
    circle: true,
  }));
  if (legend.hasPos) entries.push({ text: 'Positive', color: legendColor(legend.posColor) });
  if (legend.hasNeg) {
    const color = legend.edgeColorMode === 'uniform' ? legend.posColor : legend.negColor;
    entries.push({
      text: 'Negative',
      color: legendColor(color),
      dashed: legend.edgeDashedNeg,
      mixed: legend.edgeDashedNeg && legend.solidFallback,
    });
  }
  if (!entries.length) return;

  const override = recipe.editState.elementStyles[id]?.fontPt;
  const fontMm = override == null ? layout.fontMm * 0.88 : override * 0.3528;
  const style = textAttributes(recipe, id, fontMm, 700, theme.inkSecondary);
  const symbols = [];
  let width = 0;
  for (const entry of entries) {
    const x = width;
    const textX = x + (entry.circle ? 3.6 : 7.2);
    if (entry.circle) {
      symbols.push(
        `<circle cx="${x + 1.2}" cy="0" r="1.15" fill="${entry.color}" ` +
          `stroke="${theme.hairline}" stroke-width="0.22"/>`
      );
    } else {
      // A dense bilateral projection and a sparse medial one can use different line styles.
      const line = (y, dashed) => {
        const dash = dashed ? ' stroke-dasharray="1.5 0.75"' : '';
        symbols.push(
          `<line x1="${x}" x2="${x + 6}" y1="${y}" y2="${y}" stroke="${entry.color}" ` +
            `stroke-width="0.65"${dash}/>`
        );
      };
      if (entry.mixed) line(-0.6, false);
      line(entry.mixed ? 0.6 : 0, entry.dashed);
    }
    symbols.push(
      `<text x="${textX}" y="${fontMm * 0.34}" ${style}>${escapeXml(entry.text)}</text>`
    );
    const units = Array.from(entry.text).reduce(
      (sum, character) => sum + (character.charCodeAt(0) > 255 ? 1 : 0.64), 0
    );
    width = textX + units * fontMm + 3;
  }
  width -= 3;
  const scale = Math.min(1, (layout.widthMm - 9) / width);
  const x = (layout.widthMm - width * scale) / 2;
  const y = layout.connectomeLegendY - 0.8;
  const box = { x, y: y - 1.2 * scale, w: width * scale, h: 2.4 * scale };
  parts.push(
    editableGroup(recipe, id, id, box),
    `<g transform="translate(${x} ${y}) scale(${scale})">`,
    ...symbols,
    '</g></g>'
  );
}

/** One composition path for the live sheet, Hybrid SVG and raster export. */
export function buildHybridSvg(
  recipeInput,
  viewImages,
  {
    hasPValues = true,
    projectedAnnotations = null,
    viewMetrics = null,
    connectomeLegend = null,
    projectedNodesByView = null,
    isPreview = false,
    archetypeContent = null,
  } = {}
) {
  const recipe = sanitizeRecipe(recipeInput);
  const theme = Object.hasOwn(PAPER_THEMES, recipe.paperTone)
    ? PAPER_THEMES[recipe.paperTone]
    : PAPER_THEMES.white;
  const isArchetypeBody = Boolean(archetypeContent && typeof archetypeContent.bodySvg === 'string');
  const layout = isArchetypeBody && archetypeContent.layout
    ? archetypeContent.layout
    : computeJournalLayout(recipe, viewMetrics);
  const { widthMm, heightMm, vertical } = layout;
  const { colormap, cvdMode, customColormap, colormapReversed } = recipe;
  const stops = colormapSvgStops(colormap, cvdMode, customColormap, colormapReversed);
  const gradientId = vertical ? 'bf-cbar-grad-v' : 'bf-cbar-grad';
  const axis = vertical
    ? 'x1="0%" y1="100%" x2="0%" y2="0%"'
    : 'x1="0%" y1="0%" x2="100%" y2="0%"';
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${widthMm}mm" height="${heightMm}mm" ` +
      `viewBox="0 0 ${widthMm} ${heightMm}">`,
    `<metadata id="brainfig-recipe">${escapeXml(JSON.stringify(recipe))}</metadata>`,
    `<defs><linearGradient id="${gradientId}" ${axis}>`,
  ];
  for (const stop of stops) {
    parts.push(`<stop offset="${stop.offset}" stop-color="${stop.color}"/>`);
  }
  parts.push('</linearGradient></defs>');
  if (!recipe.transparentBg && !(isPreview && recipe.stageBg === 'checker')) {
    parts.push(`<rect width="${widthMm}" height="${heightMm}" fill="${theme.bg}"/>`);
  }
  const font = FONT_FAMILIES[recipe.editState.globalFont].stack;
  parts.push(`<g font-family="${escapeXml(font)}" fill="${theme.inkPrimary}">`);
  drawHeader(parts, recipe, layout, theme);
  if (isArchetypeBody) {
    parts.push('<g id="layer-archetype">', archetypeContent.bodySvg, '</g>');
  } else {
    drawViews(
      parts, recipe, layout, viewImages, projectedAnnotations, projectedNodesByView, theme
    );
  }
  const allowColorbar = isArchetypeBody
    ? (archetypeContent.showColorbar ?? layout.showBar ?? true)
    : recipe.showSurfaceOverlay;
  const allowDual = isArchetypeBody
    ? (archetypeContent.showDualLegend ?? layout.showDual ?? false)
    : recipe.showSurfaceOverlay;
  const allowConnectome = isArchetypeBody
    ? (archetypeContent.showConnectomeLegend ?? layout.showConnectome ?? false)
    : true;
  const legendHasContours = isArchetypeBody
    ? (archetypeContent.hasContours !== false)
    : true;
  if (vertical && allowColorbar) drawColorbar(parts, recipe, layout, gradientId, theme);
  const { footerY, footerScale } = layout;
  const cx = widthMm / 2;
  if (footerScale < 1) {
    parts.push(`<g transform="translate(${cx} ${footerY}) scale(${footerScale}) ` +
      `translate(${-cx} ${-footerY})">`);
  }
  if (!vertical && allowColorbar) drawColorbar(parts, recipe, layout, gradientId, theme);
  if (allowDual) drawLegend(parts, recipe, layout, hasPValues, theme, legendHasContours);
  if (allowConnectome) drawConnectomeLegend(parts, recipe, layout, connectomeLegend, theme);
  if (footerScale < 1) parts.push('</g>');
  parts.push('</g></svg>');
  return parts.join('\n');
}

/**
 * Rasterize a Hybrid SVG string at exact publication DPI (300 or 600 DPI)
 * and embed the frozen .brainfig.json recipe into the resulting PNG's iTXt chunk.
 */
export async function rasterizeHybridSvgToPngBytes(svgText, widthMm, heightMm, dpi, recipe) {
  const pxW = Math.max(300, Math.round((widthMm / 25.4) * dpi));
  const pxH = Math.max(200, Math.round((heightMm / 25.4) * dpi));

  const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('无法光栅化导出 SVG 为 PNG。'));
      el.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = pxW;
    canvas.height = pxH;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, pxW, pxH);

    const pngBlob = await new Promise((resolve, reject) => {
      canvas.toBlob(b => (b ? resolve(b) : reject(new Error('PNG 编码失败。'))), 'image/png');
    });
    const rawBytes = new Uint8Array(await pngBlob.arrayBuffer());
    return embedRecipeInPng(embedPngPhysDpi(rawBytes, dpi), recipe);
  } finally {
    URL.revokeObjectURL(url);
  }
}
