function lateral(id, sign, labelZh, labelEn, hemisphereMode = null) {
  return {
    id,
    direction: [sign, 0, 0],
    up: [0, 0, 1],
    labelZh,
    labelEn,
    axisLeft: sign < 0 ? 'A' : 'P',
    axisRight: sign < 0 ? 'P' : 'A',
    hemisphereMode,
  };
}

export const FOUR_VIEW_PRESETS = [
  lateral('leftLateral', -1, '左侧面', 'Left Lateral'),
  lateral('rightLateral', 1, '右侧面', 'Right Lateral'),
  {
    id: 'dorsal',
    direction: [0, 0, 1],
    up: [0, 1, 0],
    labelZh: '背侧面',
    labelEn: 'Dorsal',
    axisLeft: 'L',
    axisRight: 'R',
    axisTop: 'A',
    axisBottom: 'P',
    hemisphereMode: null,
  },
  {
    id: 'oblique',
    direction: [-1.15, 1.35, 0.95],
    up: [0, 0, 1],
    labelZh: '3/4 斜视角',
    labelEn: '3/4 Oblique',
    axisLeft: '',
    axisRight: '',
    hemisphereMode: null,
  },
];

export const CORTICAL_FOUR_VIEW_PRESETS = [
  lateral('leftLateral', -1, '左外侧面', 'L Lateral', 'left'),
  lateral('rightLateral', 1, '右外侧面', 'R Lateral', 'right'),
  lateral('leftMedial', 1, '左内侧面', 'L Medial', 'left'),
  lateral('rightMedial', -1, '右内侧面', 'R Medial', 'right'),
];

export function getFourViewPresets(layout = 'wholeBrain') {
  return layout === 'cortical' ? CORTICAL_FOUR_VIEW_PRESETS : FOUR_VIEW_PRESETS;
}

export function computeFourViewLayout({
  tileWidth = 1000,
  tileHeight = 760,
  padding = 40,
  gap = 24,
  headerHeight = 0,
  footerHeight = 0,
} = {}) {
  const contentWidth = 2 * tileWidth + gap;
  const contentHeight = 2 * tileHeight + gap;
  const top = padding + headerHeight;
  const tiles = Array.from({ length: 4 }, (_, index) => ({
    index,
    x: padding + (index % 2) * (tileWidth + gap),
    y: top + Math.floor(index / 2) * (tileHeight + gap),
    width: tileWidth,
    height: tileHeight,
  }));
  return {
    width: contentWidth + 2 * padding,
    height: contentHeight + 2 * padding + headerHeight + footerHeight,
    tiles,
    headerRect: { x: padding, y: padding, width: contentWidth, height: headerHeight },
    footerRect: { x: padding, y: top + contentHeight, width: contentWidth, height: footerHeight },
  };
}

function drawDividers(ctx, tiles, color) {
  const [first, second, third] = tiles;
  const middleX = (first.x + first.width + second.x) / 2;
  const middleY = (first.y + first.height + third.y) / 2;
  ctx.fillStyle = color;
  ctx.fillRect(middleX, first.y, 1, third.y + third.height - first.y);
  ctx.fillRect(first.x, middleY, second.x + second.width - first.x, 1);
}

function drawAnnotations(ctx, figure, presets, options) {
  const { transparent, isDark, lang, title, subtitle, legend, showLabels, scale } = options;
  const { headerRect, footerRect, tiles } = figure;
  const ink = isDark ? '#f4f7fb' : '#192e42';
  const secondary = isDark ? '#c8d6e3' : '#455f73';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 4 * scale;
  ctx.strokeStyle = isDark ? 'rgba(9,20,33,0.85)' : 'rgba(255,255,255,0.9)';

  function text(value, x, y, size, maxWidth, align = 'left', color = ink) {
    if (!value) return;
    ctx.font = `600 ${size * scale}px "Segoe UI", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = align;
    ctx.fillStyle = color;
    if (transparent) ctx.strokeText(value, x, y, maxWidth);
    ctx.fillText(value, x, y, maxWidth);
  }

  const { x, y, width } = headerRect;
  text(title, x, y + 24 * scale, 42, width);
  text(subtitle, x, y + (title ? 72 : 20) * scale, 26, width, 'left', secondary);
  if (showLabels) {
    for (const tile of tiles) {
      const view = presets[tile.index];
      const inset = 28 * scale;
      const centerX = tile.x + tile.width / 2;
      const centerY = tile.y + tile.height / 2;
      const label = lang === 'zh' ? view.labelZh : view.labelEn;
      text(label, tile.x + inset, tile.y + inset, 30, tile.width * 0.4);
      const axis = (letter, x, y) => text(letter, x, y, 25, inset, 'center', secondary);
      axis(view.axisLeft, tile.x + inset, centerY);
      axis(view.axisRight, tile.x + tile.width - inset, centerY);
      axis(view.axisTop, centerX, tile.y + inset);
      axis(view.axisBottom, centerX, tile.y + tile.height - inset);
    }
  }

  legend.forEach(({ label, color }, index) => {
    const slotWidth = footerRect.width / legend.length;
    const left = footerRect.x + index * slotWidth;
    const middle = footerRect.y + footerRect.height * 0.6;
    ctx.fillStyle = color;
    ctx.fillRect(left, middle - 11 * scale, 22 * scale, 22 * scale);
    text(label, left + 36 * scale, middle, 24, slotWidth - 52 * scale);
  });
}

export async function exportFourView(scene, {
  layout = 'wholeBrain',
  transparent = true,
  backgroundColor = '#f4f6f8',
  isDark = false,
  lang = 'zh',
  title = '',
  subtitle = '',
  legendItems = [],
  showLabels = true,
  tileWidth = 1000,
  tileHeight = 760,
  canvasFactory = null,
} = {}) {
  const presets = getFourViewPresets(layout);
  const legend = legendItems.slice(0, 6);
  const scale = Math.min(tileWidth / 1000, tileHeight / 760);
  const headerHeight = (title ? 64 : 0) + (subtitle ? 48 : 0);
  const figure = computeFourViewLayout({
    tileWidth,
    tileHeight,
    headerHeight: Math.round(headerHeight * scale),
    footerHeight: legend.length ? Math.round(78 * scale) : 0,
  });
  const canvas = canvasFactory
    ? canvasFactory(figure.width, figure.height)
    : document.createElement('canvas');
  canvas.width = figure.width;
  canvas.height = figure.height;
  const ctx = canvas.getContext('2d');
  if (!transparent) {
    ctx.fillStyle = backgroundColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    drawDividers(ctx, figure.tiles, isDark ? '#455569' : '#d2dbe3');
  }
  for (const tile of figure.tiles) {
    const { direction, up, hemisphereMode } = presets[tile.index];
    const panel = scene.captureView({
      direction,
      up,
      width: tile.width,
      height: tile.height,
      transparent,
      backgroundColor,
      hemisphereMode,
    });
    ctx.drawImage(panel, tile.x, tile.y);
  }
  drawAnnotations(ctx, figure, presets, {
    transparent, isDark, lang, title, subtitle, legend, showLabels, scale,
  });
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error('无法编码四视图 PNG。'));
    }, 'image/png');
  });
}
