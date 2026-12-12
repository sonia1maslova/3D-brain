/**
 * Hybrid SVG & High-DPI PNG publication composer.
 *
 * Output architecture:
 * - Physical millimeter SVG canvas (89 / 130 / 180 mm) matching Nature / NeuroImage widths.
 * - High-DPI transparent brain view PNGs embedded as crisp <image> layers.
 * - 100% pure vector colorbar, ticks, bold typography, bold-italic statistical symbols,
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
  JOURNAL_PRESETS,
  sanitizeRecipe,
  stripIllegalXmlChars,
  sanitizeCustomLayout,
} from './recipe.js';
import { resolveViewSpecs } from './brain-renderer.js';

function escapeXml(str) {
  return stripIllegalXmlChars(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Compute exact aspect-fitted drawing rectangle of a 4:3 rendered brain image inside a box.
 */
export function fitImageRectInBox(box, imgAspect = 4 / 3) {
  const boxAspect = box.w / Math.max(1e-6, box.h);
  let drawW = box.w;
  let drawH = box.h;
  let drawX = box.x;
  let drawY = box.y;
  if (boxAspect > imgAspect) {
    drawW = box.h * imgAspect;
    drawX = box.x + (box.w - drawW) * 0.5;
  } else {
    drawH = box.w / imgAspect;
    drawY = box.y + (box.h - drawH) * 0.5;
  }
  return { x: drawX, y: drawY, w: drawW, h: drawH };
}

export function pickVisibleView(viewBoxes, mmX, mmY, pick) {
  for (let index = viewBoxes.length - 1; index >= 0; index--) {
    const box = viewBoxes[index];
    if (box.hidden) continue;
    const fitted = fitImageRectInBox(box);
    const x = (mmX - fitted.x) / fitted.w;
    const y = (mmY - fitted.y) / fitted.h;
    if (x < 0 || x > 1 || y < 0 || y > 1) continue;
    const hit = pick(box.id, x, y);
    if (hit) return hit;
  }
  return null;
}

export function exportViewDimensions(viewBoxes, dpi, maxTextureSize) {
  const widths = viewBoxes.filter(box => !box.hidden).map(box => fitImageRectInBox(box).w);
  const widthMm = Math.max(0, ...widths);
  const target = widthMm / 25.4 * dpi;
  // Round to whole 4:3 pixels so preview and export use identical camera matrices.
  const limit = Math.floor(Math.min(maxTextureSize, 3600) / 4) * 4;
  const widthPx = Math.min(limit, Math.max(640, Math.ceil(target / 4) * 4));
  const effectiveDpi = widthPx < target ? Math.floor(widthPx * 25.4 / widthMm) : dpi;
  return { widthPx, heightPx: widthPx * 0.75, effectiveDpi };
}

export function parseStudioSvg(svg, parser = new DOMParser()) {
  const document = parser.parseFromString(svg, 'image/svg+xml');
  if (document.querySelector('parsererror') || document.documentElement.localName !== 'svg') {
    throw new Error('SVG 解析失败，请检查图题和标注文字。');
  }
  return document.documentElement;
}

/**
 * Compute exact physical-mm layout boxes for every active view, header, and colorbar.
 */
export function computeJournalLayout(recipe) {
  const preset = JOURNAL_PRESETS[recipe.presetId] || JOURNAL_PRESETS.double_4view;
  const specs = resolveViewSpecs(preset.views, recipe.hemisphereFilter, recipe.customViews);
  const viewIds = specs.map(spec => spec.id);
  const dimensions = sanitizeCustomLayout(recipe.customLayout) || preset;
  const { widthMm: W, heightMm: H, fontPt, panelTagPt } = dimensions;

  const padX = 4.5;
  const edits = recipe.editState;
  const offsets = edits?.elementOffsets ?? {};
  const texts = edits?.textOverrides ?? {};
  const title = texts['header:title'] ?? recipe.title;
  const panelTag = texts['header:panelTag'] ?? recipe.panelTag;
  const headerH = title || panelTag ? 9.5 : 4;
  const vertical = recipe.showColorbar && edits?.colorbarOrientation === 'vertical';
  // Keep allocated space while hiding individual elements so other elements stay put.
  const legend = recipe.showDualLegend && recipe.dualCoding;
  let footerH = legend ? 9 : 4.5;
  if (recipe.showColorbar && !vertical) footerH = legend ? 22 : 15;
  const sideMargin = vertical ? Math.max(18, fontPt * 2.6) : 0;
  const innerW = W - padX * 2 - sideMargin;
  const innerH = H - headerH - footerH;

  let cols = viewIds.length;
  let rows = 1;
  if (viewIds.length === 4 && preset.views === '4view_grid') {
    cols = 2;
    rows = 2;
  } else if (viewIds.length > 4) {
    cols = viewIds.length > 6 ? 4 : 3;
    rows = 2;
  }

  const gapX = cols >= 4 ? 2.4 : 4.0;
  const gapY = rows > 1 ? Math.min(3.2, innerH * 0.08) : 0;
  const cellW = (innerW - gapX * (cols - 1)) / cols;
  const cellH = (innerH - gapY * (rows - 1)) / rows;
  const labelRoomH = recipe.showOrientation ? Math.min(cellH * 0.48, 4.4) : 1.0;
  const topAnnGutter = Math.min(cellH * 0.2, 3.2);

  const viewBoxes = viewIds.map((id, idx) => {
    const missing = idx >= (rows - 1) * cols ? cols * rows - viewIds.length : 0;
    const col = idx % cols + missing / 2;
    const row = Math.floor(idx / cols);
    const x = padX + col * (cellW + gapX);
    const y = headerH + row * (cellH + gapY);
    const imgY = y + topAnnGutter;
    const imgH = cellH - labelRoomH - topAnnGutter;
    const viewId = 'view:' + id;
    const { dx = 0, dy = 0, scale = 1 } = offsets[viewId] ?? {};
    const centerX = x + cellW / 2;
    const centerY = imgY + imgH / 2;
    return {
      id,
      label: texts['orient:' + id] ?? specs[idx].label,
      hidden: edits?.hiddenElements?.includes(viewId) ?? false,
      cellX: x + dx,
      cellY: y + dy,
      cellW,
      cellH,
      x: centerX + dx - cellW * scale / 2,
      y: centerY + dy - imgH * scale / 2,
      w: cellW * scale,
      h: imgH * scale,
      base: { x, y: imgY, w: cellW, h: imgH },
      centerX,
      centerY,
      dx,
      dy,
      scale,
      labelY: y + cellH - 0.9,
    };
  });

  const cbarW = Math.min(78, Math.max(46, W * 0.44));
  const cbarX = (W - cbarW) * 0.5;
  const cbarY = H - footerH + 4.8;
  const cbar = vertical
    ? { x: W - sideMargin + 1, y: headerH + 3, w: 3.1, h: innerH - 6 }
    : { x: cbarX, y: cbarY, w: cbarW, h: 3.1 };

  return {
    preset,
    widthMm: W,
    heightMm: H,
    viewIds,
    viewBoxes,
    headerY: 6.2,
    title,
    panelTag,
    vertical,
    cbar,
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
  const fitted = fitImageRectInBox(box, 4 / 3);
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

    const leftBound = box.cellX + 1.5;
    const rightBound = box.cellX + box.cellW - 1.5;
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

function renderSignificanceLabelSvg(recipe, hasPValues, fontMm) {
  if (!hasPValues) {
    const symbol = escapeXml(recipe.metricSymbol || 't');
    return `|<tspan font-style="italic">${symbol}</tspan>| &#x2265; ${recipe.effectThreshold}`;
  }
  if (recipe.pLabelType === 'p_fdr') {
    const subSize = (fontMm * 0.62).toFixed(2);
    return '<tspan font-style="italic">p</tspan>' +
      `<tspan baseline-shift="sub" font-size="${subSize}">FDR</tspan> &lt; ${recipe.pThreshold}`;
  }
  if (recipe.pLabelType === 'q') {
    return `<tspan font-style="italic">q</tspan> &lt; ${recipe.pThreshold}`;
  }
  return `<tspan font-style="italic">p</tspan> &lt; ${recipe.pThreshold}`;
}

function editableGroup(recipe, id, kind, attributes = '') {
  const { dx = 0, dy = 0 } = recipe.editState.elementOffsets[id] ?? {};
  return `<g data-edit-id="${escapeXml(id)}" data-edit-kind="${kind}" ` +
    `transform="translate(${dx} ${dy})" ${attributes}>`;
}

function drawHeader(parts, recipe, layout) {
  const { panelTag, title, headerY, fontMm, panelTagMm } = layout;
  const fields = [
    ['header:panelTag', panelTag, 4.5, panelTagMm],
    ['header:title', title, panelTag ? 9.5 : 4.5, fontMm * 1.12],
  ];
  parts.push('<g id="layer-header">');
  for (const [id, text, x, size] of fields) {
    if (!text || recipe.editState.hiddenElements.includes(id)) continue;
    parts.push(
      editableGroup(recipe, id, 'header'),
      `<text data-semantic="${id}" x="${x}" y="${headerY}" font-size="${size}">` +
        `${escapeXml(text)}</text>`,
      '</g>'
    );
  }
  parts.push('</g>');
}

function drawViews(parts, recipe, layout, images, projected) {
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
        `width="${base.w}" height="${base.h}" preserveAspectRatio="xMidYMid meet" ` +
        `href="${escapeXml(dataUrl)}"/>`,
      '</g></g>'
    );
  }
  parts.push('</g>', '<g id="layer-orientations" fill="#1e293b">');
  for (const box of viewBoxes) {
    const id = 'orient:' + box.id;
    if (!recipe.showOrientation || hiddenElements.includes(id)) continue;
    parts.push(
      editableGroup(recipe, id, 'orient'),
      `<text data-semantic="${id}" x="${box.centerX}" y="${box.labelY}" ` +
        `text-anchor="middle" font-size="${fontMm * 0.96}">${escapeXml(box.label)}</text>`,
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
      const fit = ann.textLength
        ? `textLength="${ann.textLength}" lengthAdjust="spacingAndGlyphs" `
        : '';
      parts.push(
        `<g data-edit-id="${id}" data-edit-kind="annotation" data-parent-view="${box.id}">`,
        `<polyline points="${px},${py} ${tx},${elbowY}" fill="none" ` +
          'stroke="#0f172a" stroke-width="0.28"/>',
        `<circle cx="${px}" cy="${py}" r="0.65" stroke="#ffffff" stroke-width="0.25"/>`,
        `<text data-semantic="${id}" x="${tx}" y="${ty}" text-anchor="${ann.anchor}" ` +
          `${fit}font-size="${fontMm * 0.88}">${escapeXml(ann.label)}</text>`,
        '</g>'
      );
    }
  }
  parts.push('</g>');
}

function drawColorbar(parts, recipe, layout, gradientId) {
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
    editableGroup(recipe, 'colorbar', 'colorbar', 'id="layer-colorbar"'),
    `<text data-semantic="colorbar:label" x="${titleX}" y="${titleY}" ` +
      `text-anchor="middle" transform="${rotation}" font-size="${fontMm * 0.98}">${title}</text>`,
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="0.55" ` +
      `fill="url(#${gradientId})" stroke="#334155" stroke-width="0.22"/>`
  );
  const ticks = computeColorbarTicks(recipe.vmin, recipe.vmax, { zeroLock: recipe.zeroLock });
  const step = (recipe.vmax - recipe.vmin) / Math.max(1, ticks.length - 1);
  for (const tick of ticks) {
    const x1 = vertical ? x + w : x + tick.pos * w;
    const y1 = vertical ? y + (1 - tick.pos) * h : y + h;
    const x2 = vertical ? x1 + 1.25 : x1;
    const y2 = vertical ? y1 : y1 + 1.25;
    const tx = vertical ? x2 + 0.65 : x2;
    const ty = y2 + fontMm * (vertical ? 0.32 : 1.15);
    const anchor = vertical ? 'start' : 'middle';
    parts.push(
      `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#0f172a" stroke-width="0.26"/>`,
      `<text x="${tx}" y="${ty}" text-anchor="${anchor}" font-size="${fontMm * 0.88}">` +
        `${escapeXml(formatTickNumber(tick.value, step))}</text>`
    );
  }
  parts.push('</g>');
}

function drawLegend(parts, recipe, layout, hasPValues) {
  if (!recipe.showDualLegend || !recipe.dualCoding ||
      recipe.editState.hiddenElements.includes('dualLegend')) return;

  const { colormap, cvdMode, customColormap, colormapReversed } = recipe;
  const rgb = sampleColormap(colormap, 0.85, cvdMode, customColormap, colormapReversed);
  const color = '#' + rgb
    .map(value => Math.round(value * 255).toString(16).padStart(2, '0'))
    .join('');
  const { fontPt, fontMm, widthMm, heightMm } = layout;
  const width = Math.max(72, 72 * fontPt / 7);
  const scale = Math.min(1, (widthMm - 9) / width);
  const x = (widthMm - width * scale) / 2;
  const y = heightMm - 4.5;
  const formula = renderSignificanceLabelSvg(recipe, hasPValues, fontMm);
  const stroke = recipe.contourEnabled ? recipe.contourColor : 'none';
  const description = recipe.contourEnabled ? '(opaque + contour)' : '(opaque)';
  const second = width * 0.6;
  parts.push(
    editableGroup(recipe, 'dualLegend', 'dualLegend'),
    `<g transform="translate(${x} ${y}) scale(${scale})" font-size="${fontMm * 0.82}">`,
    `<rect y="-1.9" width="4" height="2.2" rx="0.4" fill="${color}" ` +
      `stroke="${stroke}" stroke-width="0.35"/>`,
    `<text x="5.2" fill="#1e293b">${formula} ${description}</text>`,
    `<rect x="${second}" y="-1.9" width="4" height="2.2" rx="0.4" ` +
      `fill="${color}" fill-opacity="0.38"/>`,
    `<text x="${second + 5.2}" fill="#475569">subthreshold faded</text>`,
    '</g></g>'
  );
}

/** One composition path for the live sheet, Hybrid SVG and raster export. */
export function buildHybridSvg(
  recipeInput,
  viewImages,
  { hasPValues = true, projectedAnnotations = null } = {}
) {
  const recipe = sanitizeRecipe(recipeInput);
  const layout = computeJournalLayout(recipe);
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
  if (!recipe.transparentBg) {
    parts.push(`<rect width="${widthMm}" height="${heightMm}" fill="#ffffff"/>`);
  }
  parts.push(
    '<g font-family="Arial, Helvetica, PingFang SC, Microsoft YaHei, sans-serif" ' +
    'font-weight="700" fill="#0f172a">'
  );
  drawHeader(parts, recipe, layout);
  drawViews(parts, recipe, layout, viewImages, projectedAnnotations);
  drawColorbar(parts, recipe, layout, gradientId);
  drawLegend(parts, recipe, layout, hasPValues);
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
