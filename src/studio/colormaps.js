/**
 * Scientific perceptually uniform colormaps, Taylor (2023) dual-coding math,
 * and Machado (2009) color vision deficiency (CVD) simulation matrices.
 */

export const P_THRESHOLD_MIN = 1e-6;
export const P_THRESHOLD_MAX = 0.5;

export function clampPThreshold(value, fallback = 0.05) {
  const numeric = typeof value === 'string' && value.trim() ? Number(value) : value;
  const safeFallback = Number.isFinite(fallback) ? fallback : 0.05;
  const threshold = Number.isFinite(numeric) ? numeric : safeFallback;
  return Math.max(P_THRESHOLD_MIN, Math.min(P_THRESHOLD_MAX, threshold));
}

export const COLORMAPS = Object.freeze({
  rdbu: {
    id: 'rdbu',
    name: 'RdBu_r 双向',
    nameEn: 'RdBu_r (Diverging)',
    type: 'diverging',
    stops: [
      [0.0, 5, 48, 97],
      [0.125, 33, 102, 172],
      [0.25, 67, 147, 195],
      [0.375, 146, 197, 222],
      [0.5, 244, 245, 247],
      [0.625, 244, 165, 130],
      [0.75, 214, 96, 77],
      [0.875, 178, 24, 43],
      [1.0, 103, 0, 31],
    ],
  },
  vik: {
    id: 'vik',
    name: 'Vik 双向',
    nameEn: 'Crameri Vik',
    type: 'diverging',
    stops: [
      [0.0, 0, 18, 96],
      [0.167, 14, 72, 138],
      [0.333, 106, 152, 191],
      [0.5, 236, 232, 227],
      [0.667, 210, 152, 110],
      [0.833, 164, 71, 32],
      [1.0, 89, 0, 7],
    ],
  },
  coolwarm: {
    id: 'coolwarm',
    name: 'Coolwarm',
    nameEn: 'Coolwarm (Diverging)',
    type: 'diverging',
    stops: [
      [0.0, 59, 76, 192],
      [0.25, 125, 160, 249],
      [0.5, 235, 237, 240],
      [0.75, 244, 152, 122],
      [1.0, 180, 4, 38],
    ],
  },
  prgn: {
    id: 'prgn',
    name: 'PRGn 紫绿',
    nameEn: 'PRGn (Diverging)',
    type: 'diverging',
    stops: [
      [0.0, 64, 0, 75],
      [0.2, 118, 42, 131],
      [0.38, 175, 141, 195],
      [0.5, 243, 244, 243],
      [0.62, 166, 219, 160],
      [0.8, 27, 120, 55],
      [1.0, 0, 68, 27],
    ],
  },
  batlow: {
    id: 'batlow',
    name: 'Batlow 单向',
    nameEn: 'Crameri Batlow',
    type: 'sequential',
    stops: [
      [0.0, 1, 25, 89],
      [0.2, 23, 66, 97],
      [0.4, 65, 105, 91],
      [0.6, 132, 132, 65],
      [0.8, 212, 150, 104],
      [1.0, 250, 204, 250],
    ],
  },
  viridis: {
    id: 'viridis',
    name: 'Viridis 单向',
    nameEn: 'Viridis',
    type: 'sequential',
    stops: [
      [0.0, 68, 1, 84],
      [0.25, 59, 82, 139],
      [0.5, 33, 145, 140],
      [0.75, 94, 201, 98],
      [1.0, 253, 231, 37],
    ],
  },
  plasma: {
    id: 'plasma',
    name: 'Plasma 单向',
    nameEn: 'Plasma',
    type: 'sequential',
    stops: [
      [0.0, 13, 8, 135],
      [0.25, 126, 3, 168],
      [0.5, 204, 71, 120],
      [0.75, 248, 149, 64],
      [1.0, 240, 249, 33],
    ],
  },
  porcelainBlue: {
    id: 'porcelainBlue',
    name: '瓷蓝单向',
    nameEn: 'Porcelain Blue',
    type: 'sequential',
    stops: [
      [0.0, 236, 241, 247],
      [0.3, 166, 200, 232],
      [0.65, 59, 118, 208],
      [1.0, 16, 42, 104],
    ],
  },
  roma: {
    id: 'roma',
    name: 'Roma 双向',
    nameEn: 'Crameri Roma',
    type: 'diverging',
    stops: [
      [0.0, 26, 51, 153],
      [0.167, 57, 134, 187],
      [0.333, 136, 203, 186],
      [0.5, 229, 233, 182],
      [0.667, 215, 169, 92],
      [0.833, 182, 92, 47],
      [1.0, 126, 23, 0],
    ],
  },
  bam: {
    id: 'bam',
    name: 'Bam 粉绿',
    nameEn: 'Crameri Bam',
    type: 'diverging',
    stops: [
      [0.0, 101, 1, 75],
      [0.167, 167, 58, 128],
      [0.333, 216, 139, 179],
      [0.5, 245, 240, 242],
      [0.667, 167, 198, 131],
      [0.833, 86, 138, 63],
      [1.0, 12, 76, 0],
    ],
  },
  icefire: {
    id: 'icefire',
    name: 'Icefire 暗中',
    nameEn: 'Icefire (Dark Center)',
    type: 'diverging',
    stops: [
      [0.0, 166, 231, 246],
      [0.2, 66, 159, 214],
      [0.38, 43, 82, 132],
      [0.5, 28, 30, 36],
      [0.62, 124, 42, 46],
      [0.8, 214, 92, 54],
      [1.0, 250, 216, 146],
    ],
  },
  lipari: {
    id: 'lipari',
    name: 'Lipari 单向',
    nameEn: 'Crameri Lipari',
    type: 'sequential',
    stops: [
      [0.0, 3, 19, 38],
      [0.2, 34, 43, 98],
      [0.4, 95, 58, 118],
      [0.6, 164, 79, 105],
      [0.8, 222, 136, 104],
      [1.0, 253, 245, 218],
    ],
  },
  magma: {
    id: 'magma',
    name: 'Magma 单向',
    nameEn: 'Magma',
    type: 'sequential',
    stops: [
      [0.0, 0, 0, 4],
      [0.2, 44, 17, 95],
      [0.4, 114, 31, 129],
      [0.6, 182, 54, 121],
      [0.8, 241, 96, 93],
      [1.0, 252, 253, 191],
    ],
  },
  cividis: {
    id: 'cividis',
    name: 'Cividis 色盲优',
    nameEn: 'Cividis (CVD-Optimal)',
    type: 'sequential',
    stops: [
      [0.0, 0, 32, 77],
      [0.25, 65, 77, 107],
      [0.5, 124, 123, 120],
      [0.75, 188, 175, 111],
      [1.0, 253, 234, 69],
    ],
  },
  brainchart: {
    id: 'brainchart',
    name: 'BrainChart 青珊瑚',
    nameEn: 'BrainChart (Teal–Coral)',
    type: 'diverging',
    stops: [
      [0.0, 15, 76, 92],
      [0.125, 42, 123, 136],
      [0.25, 101, 169, 176],
      [0.375, 183, 217, 216],
      [0.5, 247, 245, 238],
      [0.625, 244, 199, 184],
      [0.75, 228, 140, 116],
      [0.875, 199, 82, 62],
      [1.0, 139, 38, 32],
    ],
  },
  sa_axis: {
    id: 'sa_axis',
    name: 'S–A 轴 金紫',
    nameEn: 'S–A Axis (Gold–Purple)',
    type: 'diverging',
    stops: [
      [0.0, 229, 164, 0],
      [0.167, 246, 201, 69],
      [0.333, 252, 228, 157],
      [0.5, 250, 249, 245],
      [0.667, 212, 180, 220],
      [0.833, 164, 102, 179],
      [1.0, 111, 29, 119],
    ],
  },
  berlin: {
    id: 'berlin',
    name: 'Berlin 暗中',
    nameEn: 'Crameri Berlin',
    type: 'diverging',
    stops: [
      [0.0, 158, 176, 255],
      [0.167, 79, 158, 209],
      [0.333, 39, 100, 130],
      [0.5, 21, 15, 15],
      [0.667, 137, 62, 41],
      [0.833, 203, 124, 114],
      [1.0, 255, 173, 173],
    ],
  },
});

export const COLORMAP_LIST = Object.values(COLORMAPS);

export const CATEGORICAL_PALETTES = Object.freeze({
  yeo7_official: Object.freeze([
    { id: 1, name: 'Visual', nameZh: '视觉网络', hex: '#781286' },
    { id: 2, name: 'SomMot', nameZh: '体感运动', hex: '#4682B4' },
    { id: 3, name: 'DorsAttn', nameZh: '背侧注意', hex: '#00760E' },
    { id: 4, name: 'SalVentAttn', nameZh: '腹侧注意/突显', hex: '#C43AFA' },
    { id: 5, name: 'Limbic', nameZh: '边缘网络', hex: '#DCF8A4' },
    { id: 6, name: 'Cont', nameZh: '额顶控制', hex: '#E69422' },
    { id: 7, name: 'Default', nameZh: '默认网络', hex: '#CD3E4E' },
  ]),
  yeo7_porcelain: Object.freeze([
    { id: 1, name: 'Visual', nameZh: '视觉网络', hex: '#7E4B8B' },
    { id: 2, name: 'SomMot', nameZh: '体感运动', hex: '#5B8DB8' },
    { id: 3, name: 'DorsAttn', nameZh: '背侧注意', hex: '#3D8B5F' },
    { id: 4, name: 'SalVentAttn', nameZh: '腹侧注意/突显', hex: '#B469C8' },
    { id: 5, name: 'Limbic', nameZh: '边缘网络', hex: '#C8B86A' },
    { id: 6, name: 'Cont', nameZh: '额顶控制', hex: '#DF9641' },
    { id: 7, name: 'Default', nameZh: '默认网络', hex: '#C85A64' },
  ]),
  okabe_ito: Object.freeze([
    { id: 1, name: 'Blue', nameZh: '钴蓝', hex: '#0072B2' },
    { id: 2, name: 'Vermilion', nameZh: '朱红', hex: '#D55E00' },
    { id: 3, name: 'Bluish Green', nameZh: '青绿', hex: '#009E73' },
    { id: 4, name: 'Orange', nameZh: '琥珀橙', hex: '#E69F00' },
    { id: 5, name: 'Reddish Purple', nameZh: '紫红', hex: '#CC79A7' },
    { id: 6, name: 'Sky Blue', nameZh: '天青', hex: '#56B4E9' },
    { id: 7, name: 'Slate', nameZh: '石板灰', hex: '#4A5568' },
    { id: 8, name: 'Yellow', nameZh: '明黄', hex: '#E6D838' },
  ]),
});

// Machado et al. (2009) severity=1.0 simulation matrices in linear-like sRGB space
const CVD_MATRICES = Object.freeze({
  none: null,
  deuteranopia: [
    0.367322, 0.860646, -0.227968,
    0.280085, 0.672501, 0.047413,
    -0.011820, 0.042940, 0.968881,
  ],
  protanopia: [
    0.152286, 1.052583, -0.204868,
    0.114503, 0.786281, 0.099216,
    -0.003882, -0.048116, 1.051998,
  ],
  tritanopia: [
    1.255528, -0.076749, -0.178779,
    -0.078411, 0.930809, 0.147602,
    0.004733, 0.691367, 0.303900,
  ],
});

function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

export function applyCvdRgb(r, g, b, cvdMode = 'none') {
  const mat = CVD_MATRICES[cvdMode];
  if (!mat) return [r, g, b];
  const nr = clamp01(mat[0] * r + mat[1] * g + mat[2] * b);
  const ng = clamp01(mat[3] * r + mat[4] * g + mat[5] * b);
  const nb = clamp01(mat[6] * r + mat[7] * g + mat[8] * b);
  return [nr, ng, nb];
}

// Only cache normalized, deeply frozen maps. A render samples the same stops per vertex.
const normalizedMaps = new WeakSet();

function parseColorStop(stop) {
  const parts = Array.isArray(stop) ? stop : [stop?.pos, stop?.hex];
  if (!Number.isFinite(parts[0])) return null;
  const pos = clamp01(parts[0]);
  if (parts.length === 4 && parts.every(Number.isFinite)) {
    return [pos, ...parts.slice(1).map(value => Math.round(Math.min(255, Math.max(0, value))))];
  }
  const hex = parts[1];
  if (parts.length !== 2 || typeof hex !== 'string' || !/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(hex)) {
    return null;
  }
  const digits = hex.length === 4 ? hex.slice(1).replace(/./g, '$&$&') : hex.slice(1);
  return [pos, ...digits.match(/../g).map(pair => parseInt(pair, 16))];
}

export function sanitizeCustomColormap(raw) {
  if (normalizedMaps.has(raw)) return raw;
  if (!['sequential', 'diverging'].includes(raw?.type)) return null;
  if (!Array.isArray(raw.stops) || raw.stops.length < 2 || raw.stops.length > 12) return null;
  const parsed = Array.from(raw.stops, parseColorStop);
  if (parsed.includes(null)) return null;
  parsed.sort((first, second) => first[0] - second[0]);
  const stops = [];
  for (const stop of parsed) {
    if (stops.length && stop[0] - stops.at(-1)[0] < 1e-6) continue;
    stops.push(stop);
  }
  if (stops.length < 2) return null;
  stops[0][0] = 0;
  stops.at(-1)[0] = 1;
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 40) : '';
  const result = Object.freeze({
    name: name || '自定义色带',
    type: raw.type,
    stops: Object.freeze(stops.map(Object.freeze)),
  });
  normalizedMaps.add(result);
  return result;
}

// Interpolate the two extra stops in Oklab so the midpoint follows perceived lightness.
function toOklab(stop) {
  const [r, g, b] = stop.slice(1).map(byte => {
    const channel = byte / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.41222147 * r + 0.53633254 * g + 0.05144599 * b);
  const m = Math.cbrt(0.21190350 * r + 0.68069955 * g + 0.10739696 * b);
  const s = Math.cbrt(0.08830246 * r + 0.28171884 * g + 0.62997870 * b);
  return [
    0.21045426 * l + 0.79361779 * m - 0.00407205 * s,
    1.97799850 * l - 2.42859221 * m + 0.45059371 * s,
    0.02590404 * l + 0.78277177 * m - 0.80867577 * s,
  ];
}

function blendStop(first, second) {
  const end = toOklab(second);
  const [lightness, a, b] = toOklab(first).map((value, index) => (value + end[index]) / 2);
  const l = (lightness + 0.39633778 * a + 0.21580376 * b) ** 3;
  const m = (lightness - 0.10556135 * a - 0.06385417 * b) ** 3;
  const s = (lightness - 0.08948418 * a - 1.29148555 * b) ** 3;
  const rgb = [
    4.07674166 * l - 3.30771159 * m + 0.23096993 * s,
    -1.26843800 * l + 2.60975740 * m - 0.34131940 * s,
    -0.00419609 * l - 0.70341861 * m + 1.70761470 * s,
  ].map(channel => {
    const srgb = channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055;
    return clamp01(srgb) * 255;
  });
  return [(first[0] + second[0]) / 2, ...rgb];
}

export function buildThreeStopCustomColormap(lowHex, midHex, highHex, name = '自定义三色带') {
  const low = parseColorStop([0, lowHex]);
  const mid = parseColorStop([0.5, midHex]);
  const high = parseColorStop([1, highHex]);
  if (!low || !mid || !high) return null;
  return sanitizeCustomColormap({
    name,
    type: 'diverging',
    stops: [low, blendStop(low, mid), mid, blendStop(mid, high), high],
  });
}

/**
 * Audit a custom colormap's Oklab lightness profile to catch rainbow-like
 * non-monotonic banding or lopsided diverging endpoints.
 */
export function auditColormapUniformity(rawStops, type = 'diverging') {
  const clean = sanitizeCustomColormap({ type, stops: rawStops });
  if (!clean) {
    return { ok: false, warning: '色带节点无效，请检查十六进制颜色格式。' };
  }
  const lightness = clean.stops.map(stop => toOklab(stop)[0]);
  if (type === 'sequential') {
    const overallDir = lightness.at(-1) >= lightness[0] ? 1 : -1;
    let reversals = 0;
    for (let i = 1; i < lightness.length; i++) {
      const diff = (lightness[i] - lightness[i - 1]) * overallDir;
      if (diff < -0.04) reversals++;
    }
    if (reversals > 0) {
      return {
        ok: false,
        warning: '单向色带存在亮度折返（类似彩虹伪边界），建议改为单调明暗渐变。',
      };
    }
    return { ok: true, warning: null };
  }
  const lowL = lightness[0];
  const highL = lightness.at(-1);
  const midIdx = Math.floor(lightness.length / 2);
  const midL = lightness[midIdx];
  const endDiff = Math.abs(lowL - highL);
  if (endDiff > 0.24) {
    return {
      ok: false,
      warning: '双向色带两端感知亮度失衡，可能导致正负效应视觉权重偏差。',
    };
  }
  const minEnd = Math.min(lowL, highL);
  const maxEnd = Math.max(lowL, highL);
  if (midL > minEnd + 0.04 && midL < maxEnd - 0.04) {
    return {
      ok: false,
      warning: '双向色带中点未形成明确亮峰或暗谷，零点可能难以辨认。',
    };
  }
  return { ok: true, warning: null };
}

function resolveColormap(cmapId, customColormap) {
  if (cmapId === 'custom') return sanitizeCustomColormap(customColormap) || COLORMAPS.rdbu;
  return Object.hasOwn(COLORMAPS, cmapId) ? COLORMAPS[cmapId] : COLORMAPS.rdbu;
}

export function sampleColormap(
  cmapId, t, cvdMode = 'none', customColormap = null, reversed = false
) {
  const cmap = resolveColormap(cmapId, customColormap);
  const stops = cmap.stops;
  const u = reversed === true ? 1 - clamp01(t) : clamp01(t);

  let r = stops[0][1] / 255;
  let g = stops[0][2] / 255;
  let b = stops[0][3] / 255;

  if (u >= 1) {
    const last = stops[stops.length - 1];
    r = last[1] / 255;
    g = last[2] / 255;
    b = last[3] / 255;
  } else {
    for (let i = 0; i < stops.length - 1; i++) {
      const a = stops[i];
      const c = stops[i + 1];
      if (u >= a[0] && u <= c[0]) {
        const span = c[0] - a[0] || 1;
        const local = (u - a[0]) / span;
        r = (a[1] + (c[1] - a[1]) * local) / 255;
        g = (a[2] + (c[2] - a[2]) * local) / 255;
        b = (a[3] + (c[3] - a[3]) * local) / 255;
        break;
      }
    }
  }
  return applyCvdRgb(r, g, b, cvdMode);
}

function gradientPositions(cmapId, cvdMode, customColormap, reversed) {
  const stops = resolveColormap(cmapId, customColormap).stops;
  const positions = stops.map(([position]) => reversed ? 1 - position : position);
  if (cvdMode === 'none') return positions.sort((a, b) => a - b);

  // Keep sharp transitions as well as the samples needed for clipped CVD transforms.
  const samples = new Set(positions);
  for (let index = 0; index <= 16; index++) samples.add(index / 16);
  for (let index = 1; index < positions.length; index++) {
    const previous = positions[index - 1];
    const current = positions[index];
    if (Math.abs(current - previous) < 1 / 16) samples.add((previous + current) / 2);
  }
  return [...samples].sort((a, b) => a - b);
}

function gradientOffset(position, cvdMode) {
  const percent = Number((position * 100).toFixed(10));
  const minimumDigits = cvdMode === 'none' ? 1 : 2;
  const digits = String(percent).split('.')[1]?.length ?? 0;
  return percent.toFixed(Math.max(minimumDigits, digits)) + '%';
}

export function colormapCssGradient(
  cmapId, cvdMode = 'none', customColormap = null, reversed = false
) {
  const positions = gradientPositions(cmapId, cvdMode, customColormap, reversed);
  const parts = positions.map(pos => {
    const [r, g, b] = sampleColormap(cmapId, pos, cvdMode, customColormap, reversed);
    const rr = Math.round(r * 255);
    const gg = Math.round(g * 255);
    const bb = Math.round(b * 255);
    return `rgb(${rr}, ${gg}, ${bb}) ${gradientOffset(pos, cvdMode)}`;
  });
  return `linear-gradient(90deg, ${parts.join(', ')})`;
}

export function colormapSvgStops(
  cmapId, cvdMode = 'none', customColormap = null, reversed = false
) {
  const positions = gradientPositions(cmapId, cvdMode, customColormap, reversed);
  return positions.map(pos => {
    const [r, g, b] = sampleColormap(cmapId, pos, cvdMode, customColormap, reversed);
    const hex =
      '#' +
      [r, g, b]
        .map(v => Math.round(clamp01(v) * 255).toString(16).padStart(2, '0'))
        .join('');
    return { offset: `${gradientOffset(pos, cvdMode)}`, color: hex };
  });
}

/**
 * Normalize an effect value onto [0, 1] honoring zero-centered diverging locks.
 */
export function normalizeEffectValue(value, { vmin = -1, vmax = 1, zeroLock = true } = {}) {
  if (!Number.isFinite(value)) return 0.5;
  if (zeroLock && vmin < 0 && vmax > 0) {
    if (value >= 0) {
      return 0.5 + 0.5 * clamp01(value / vmax);
    }
    return 0.5 - 0.5 * clamp01(value / vmin);
  }
  const span = vmax - vmin;
  if (!Number.isFinite(span) || Math.abs(span) < 1e-12) return 0.5;
  return clamp01((value - vmin) / span);
}

/**
 * Evaluate transparent-threshold dual-coding opacity and significance state
 * (inspired by Taylor et al., 2023, NeuroImage).
 * - When statType === 'pvalue': strictly requires statVal in [0, 1]; missing/invalid p-values
 *   never fall back to magnitude and are never marked significant.
 * - Significant if statVal < pThreshold (for p-values) or |statVal| >= effectThreshold.
 * - Subthreshold regions fade using a custom smooth power-law opacity curve (exponent = 1.5).
 * Returns { alpha: 0..1, significant: boolean }.
 */
export function evaluateDualCoding(
  effectVal,
  statVal,
  {
    dualCoding = true,
    unthresholded = false,
    statType = 'pvalue',
    pThreshold = 0.05,
    effectThreshold = 0.25,
    subthresholdFloor = 0.08,
    subthresholdCap = 0.62,
  } = {}
) {
  if (!Number.isFinite(effectVal)) {
    return { alpha: 0, significant: false };
  }

  let significant = false;
  let confidence = 0;

  if (statType === 'pvalue') {
    if (!Number.isFinite(statVal) || statVal < 0 || statVal > 1) {
      if (unthresholded) {
        return { alpha: 1, significant: false };
      }
      return { alpha: 0, significant: false };
    }
    const safeP = Math.max(1e-12, statVal);
    const safeThr = clampPThreshold(pThreshold);
    significant = safeP < safeThr;
    if (significant) {
      confidence = 1;
    } else {
      const numerator = -Math.log10(safeP);
      const denominator = -Math.log10(safeThr);
      confidence = clamp01(denominator > 0 ? numerator / denominator : 0);
    }
  } else {
    const metric = Number.isFinite(statVal) ? Math.abs(statVal) : Math.abs(effectVal);
    const threshold = Math.max(1e-6, effectThreshold);
    significant = metric >= threshold;
    confidence = significant ? 1 : clamp01(metric / threshold);
  }

  if (unthresholded) {
    return { alpha: 1, significant };
  }
  if (significant) {
    return { alpha: 1, significant: true };
  }
  if (!dualCoding) {
    return { alpha: 0, significant: false };
  }
  const faded =
    subthresholdFloor +
    (subthresholdCap - subthresholdFloor) * Math.pow(confidence, 1.5);
  return { alpha: clamp01(faded), significant: false };
}

/**
 * Compute clean publication colorbar ticks (zero always included for diverging ranges).
 */
export function computeColorbarTicks(vmin, vmax, { zeroLock = true } = {}) {
  const lo = Number.isFinite(vmin) ? vmin : -1;
  const hi = Number.isFinite(vmax) ? vmax : 1;
  if (zeroLock && lo < 0 && hi > 0) {
    return [
      { pos: 0, value: lo },
      { pos: 0.25, value: lo * 0.5 },
      { pos: 0.5, value: 0 },
      { pos: 0.75, value: hi * 0.5 },
      { pos: 1, value: hi },
    ];
  }
  const span = hi - lo;
  return [0, 0.25, 0.5, 0.75, 1].map(pos => ({
    pos,
    value: lo + span * pos,
  }));
}

export function formatTickNumber(value, step = null) {
  if (!Number.isFinite(value) || value === 0) return '0';
  const magnitude = Math.abs(value);
  const interval = Number.isFinite(step) && step > 0 ? Math.min(step, magnitude) : magnitude;
  const digits = Math.max(0, Math.ceil(-Math.log10(interval)));
  const sign = value < 0 ? '−' : '';
  if (magnitude < 0.001 || digits > 6 || magnitude >= 1e7) {
    const precision = Math.min(16, Math.max(1, Math.ceil(Math.log10(magnitude / interval))));
    return sign + magnitude.toExponential(precision).replace('e-', 'e−');
  }
  let defaults = 3;
  if (magnitude >= 100) defaults = 0;
  else if (magnitude >= 10) defaults = 1;
  else if (magnitude >= 0.1) defaults = 2;
  const rounded = Number(magnitude.toFixed(Math.max(defaults, digits)));
  if (magnitude >= 0.1 && magnitude < 100 && Number.isInteger(rounded)) {
    return sign + rounded.toFixed(1);
  }
  return sign + String(rounded);
}
