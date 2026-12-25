/**
 * 100% Pure-Vector SVG Hemisphere-Symmetric Bundled Circular Connectogram
 * (Irimia et al., 2012 + Holten, 2006 Hierarchical Edge Bundling lineage).
 *
 * Consumes Studio's connectome data directly (nodes + edges from connectome.js)
 * with zero DOM dependencies and full Machado (2009) CVD & XML-escaping support.
 */

import { applyCvdRgb } from '../colormaps.js';
import {
  buildDemoConnectome,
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

function polarToCartesian(cx, cy, radius, angleRad) {
  return {
    x: cx + radius * Math.cos(angleRad),
    y: cy + radius * Math.sin(angleRad),
  };
}

function describeArc(cx, cy, radius, startAngle, endAngle) {
  const start = polarToCartesian(cx, cy, radius, startAngle);
  const end = polarToCartesian(cx, cy, radius, endAngle);
  const delta = Math.abs(endAngle - startAngle);
  const largeArc = delta > Math.PI ? 1 : 0;
  const sweep = endAngle >= startAngle ? 1 : 0;
  return `M${start.x.toFixed(2)},${start.y.toFixed(2)} ` +
    `A${radius.toFixed(2)},${radius.toFixed(2)} 0 ${largeArc} ${sweep} ` +
    `${end.x.toFixed(2)},${end.y.toFixed(2)}`;
}

/**
 * Render a publication-grade pure-vector Circular Connectogram inside boxMm.
 */
export function renderConnectogramSvg(connectomeInput, recipe, boxMm, options = {}) {
  const data = connectomeInput?.nodes?.length ? connectomeInput : buildDemoConnectome();
  const settings = recipe.connectome ?? {};
  const filtered = filterConnectomeForView(data, {
    edgeThresholdMode: settings.edgeThresholdMode ?? 'topPct',
    edgeThreshold: settings.edgeThreshold ?? 0.25,
    edgeTopPct: settings.edgeTopPct ?? 100,
  }, 'both');

  const { visibleNodes, visibleEdges } = filtered;
  const nodeIndexToPos = new Map();
  const cx = boxMm.x + boxMm.w * 0.5;
  const cy = boxMm.y + boxMm.h * 0.5;
  const minDim = Math.min(boxMm.w, boxMm.h);
  const showLabels = options.showLabels !== false && visibleNodes.length <= 64;
  const outerRadius = minDim * (showLabels ? 0.34 : 0.43);
  const ringThickness = Math.max(1.8, outerRadius * 0.11);
  const innerRadius = outerRadius - ringThickness - 1.2;
  const degreeRadius = innerRadius - 0.8;
  const bundleStrength = Number.isFinite(options.bundleStrength) ? options.bundleStrength : 0.76;

  // Partition nodes into Left (x < 0) and Right (x >= 0), ordered by module then anterior->posterior.
  const leftNodes = [];
  const rightNodes = [];
  visibleNodes.forEach((node, listIdx) => {
    const entry = { node, originalIndex: node.id ?? listIdx };
    if (node.x < 0) leftNodes.push(entry);
    else rightNodes.push(entry);
  });
  const sortOrder = (a, b) =>
    (a.node.module - b.node.module) || (b.node.y - a.node.y) || (a.originalIndex - b.originalIndex);
  leftNodes.sort(sortOrder);
  rightNodes.sort(sortOrder);

  // Compute node degree / strength for inner metric bars.
  const strengthByIndex = new Map();
  let maxStrength = 1e-6;
  let maxEdgeAbs = 1e-6;
  for (const edge of visibleEdges) {
    const w = Math.abs(edge.weight);
    if (w > maxEdgeAbs) maxEdgeAbs = w;
    strengthByIndex.set(edge.i, (strengthByIndex.get(edge.i) || 0) + w);
    strengthByIndex.set(edge.j, (strengthByIndex.get(edge.j) || 0) + w);
  }
  for (const val of strengthByIndex.values()) {
    if (val > maxStrength) maxStrength = val;
  }

  // Assign angular slots symmetrically:
  // Right arc spans -PI/2 + gap .. +PI/2 - gap (top to bottom)
  // Left arc spans -PI/2 - gap .. -3*PI/2 + gap (top to bottom along left side)
  const hemiGap = 0.14;
  const placed = [];

  function assignHemisphere(entries, isLeft) {
    if (!entries.length) return;
    const moduleGroups = [];
    for (const item of entries) {
      const last = moduleGroups.at(-1);
      if (!last || last.module !== item.node.module) {
        moduleGroups.push({ module: item.node.module, items: [item] });
      } else {
        last.items.push(item);
      }
    }
    const moduleGap = moduleGroups.length > 1 ? 0.045 : 0;
    const totalSpan = Math.PI - 2 * hemiGap - moduleGap * Math.max(0, moduleGroups.length - 1);
    const step = totalSpan / entries.length;
    let cursor = isLeft ? (-Math.PI * 0.5 - hemiGap) : (-Math.PI * 0.5 + hemiGap);
    const dir = isLeft ? -1 : 1;

    for (const group of moduleGroups) {
      const startAngle = cursor;
      for (const item of group.items) {
        const angle = cursor + dir * (step * 0.5);
        const rec = {
          ...item,
          angle,
          isLeft,
          startAngle: cursor,
          endAngle: cursor + dir * step,
        };
        placed.push(rec);
        nodeIndexToPos.set(item.originalIndex, rec);
        cursor += dir * step;
      }
      group.startAngle = startAngle;
      group.endAngle = cursor;
      cursor += dir * moduleGap;
    }
    return moduleGroups;
  }

  const leftGroups = assignHemisphere(leftNodes, true) ?? [];
  const rightGroups = assignHemisphere(rightNodes, false) ?? [];

  const cvdMode = recipe.cvdMode ?? 'none';
  const posHex = settings.posColor || settings.edgePosColor || CONNECTOME_DEFAULT_POS_COLOR;
  const negHex = settings.negColor || settings.edgeNegColor || CONNECTOME_DEFAULT_NEG_COLOR;
  const posColor = hexToCvdHex(posHex, cvdMode);
  const negColor = hexToCvdHex(
    settings.edgeColorMode === 'uniform' ? posHex : negHex,
    cvdMode
  );
  const uniformNodeColor = hexToCvdHex(settings.nodeColor || '#3b6cf6', cvdMode);
  const dashedNeg = settings.edgeDashedNeg === true;

  const parts = ['<g id="archetype-connectogram-2d">'];

  // 1. Draw Holten-bundled Bézier edges first (weakest first so strongest pop on top)
  const sortedEdges = [...visibleEdges].sort((a, b) => Math.abs(a.weight) - Math.abs(b.weight));
  parts.push('<g id="connectogram-edges">');
  for (const edge of sortedEdges) {
    const src = nodeIndexToPos.get(edge.i);
    const dst = nodeIndexToPos.get(edge.j);
    if (!src || !dst) continue;
    const p1 = polarToCartesian(cx, cy, degreeRadius - 1.2, src.angle);
    const p2 = polarToCartesian(cx, cy, degreeRadius - 1.2, dst.angle);
    const pull = 1 - bundleStrength;
    const c1 = polarToCartesian(cx, cy, (degreeRadius - 1.2) * pull, src.angle);
    const c2 = polarToCartesian(cx, cy, (degreeRadius - 1.2) * pull, dst.angle);
    const norm = Math.abs(edge.weight) / maxEdgeAbs;
    const widthMm = (0.18 + 0.52 * norm) * (settings.edgeThickness ?? 1);
    const opacity = (0.28 + 0.64 * norm).toFixed(3);
    const stroke = edge.weight >= 0 ? posColor : negColor;
    const dash = edge.weight < 0 && dashedNeg ? ' stroke-dasharray="1.3 0.7"' : '';
    parts.push(
      `<path d="M${p1.x.toFixed(2)},${p1.y.toFixed(2)} ` +
        `C${c1.x.toFixed(2)},${c1.y.toFixed(2)} ${c2.x.toFixed(2)},${c2.y.toFixed(2)} ` +
        `${p2.x.toFixed(2)},${p2.y.toFixed(2)}" fill="none" stroke="${stroke}" ` +
        `stroke-width="${widthMm.toFixed(2)}" stroke-opacity="${opacity}" ` +
        `stroke-linecap="round"${dash}/>`
    );
  }
  parts.push('</g>');

  // 2. Draw outer module ideogram arcs
  parts.push('<g id="connectogram-arcs">');
  for (const group of [...leftGroups, ...rightGroups]) {
    const color = settings.nodeColorMode === 'uniform'
      ? uniformNodeColor
      : hexToCvdHex(getModuleColor(group.module), cvdMode);
    const arcD = describeArc(cx, cy, outerRadius - ringThickness * 0.5, group.startAngle, group.endAngle);
    parts.push(
      `<path d="${arcD}" fill="none" stroke="${color}" ` +
        `stroke-width="${ringThickness.toFixed(2)}" stroke-linecap="butt"/>`
    );
  }
  parts.push('</g>');

  // 3. Draw node markers, radial degree bars, and crisp upright labels
  parts.push('<g id="connectogram-nodes">');
  const labelFontMm = Math.max(1.55, Math.min(2.35, minDim * 0.032));
  for (const item of placed) {
    const color = settings.nodeColorMode === 'uniform'
      ? uniformNodeColor
      : hexToCvdHex(getModuleColor(item.node.module), cvdMode);
    const strengthFrac = (strengthByIndex.get(item.originalIndex) || 0) / maxStrength;
    const barOuter = polarToCartesian(cx, cy, innerRadius, item.angle);
    const barInner = polarToCartesian(cx, cy, innerRadius - (0.6 + 2.6 * strengthFrac), item.angle);
    parts.push(
      `<line x1="${barInner.x.toFixed(2)}" y1="${barInner.y.toFixed(2)}" ` +
        `x2="${barOuter.x.toFixed(2)}" y2="${barOuter.y.toFixed(2)}" ` +
        `stroke="${color}" stroke-width="0.95" stroke-linecap="round"/>`
    );
    if (showLabels && item.node.label) {
      const labelPos = polarToCartesian(cx, cy, outerRadius + 1.8, item.angle);
      let deg = (item.angle * 180) / Math.PI;
      const flip = Math.cos(item.angle) < 0;
      if (flip) deg += 180;
      const anchor = flip ? 'end' : 'start';
      parts.push(
        `<text x="${labelPos.x.toFixed(2)}" y="${labelPos.y.toFixed(2)}" ` +
          `transform="rotate(${deg.toFixed(1)} ${labelPos.x.toFixed(2)} ${labelPos.y.toFixed(2)})" ` +
          `text-anchor="${anchor}" dominant-baseline="central" ` +
          `font-size="${labelFontMm.toFixed(2)}" font-weight="700" fill="#1e293b">` +
          `${escapeXml(item.node.label)}</text>`
      );
    }
  }
  parts.push('</g>');

  // Hemisphere badges (L / R)
  const badgeY = boxMm.y + 3.4;
  parts.push(
    `<text x="${(boxMm.x + 2.5).toFixed(2)}" y="${badgeY.toFixed(2)}" ` +
      'font-size="2.6" font-weight="700" fill="#0f172a">L · Hemisphere</text>',
    `<text x="${(boxMm.x + boxMm.w - 2.5).toFixed(2)}" y="${badgeY.toFixed(2)}" ` +
      'text-anchor="end" font-size="2.6" font-weight="700" fill="#0f172a">R · Hemisphere</text>',
    '</g>'
  );

  return {
    svg: parts.join('\n'),
    stats: {
      nodeCount: visibleNodes.length,
      edgeCount: visibleEdges.length,
      moduleCount: filtered.moduleIds.length,
    },
  };
}
