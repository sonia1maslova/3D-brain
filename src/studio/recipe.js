/**
 * Versioned .brainfig.json recipe engine with lossless embedding and extraction
 * inside exported PNG (iTXt chunk with CRC32 verification) and Hybrid SVG (<metadata>).
 */

import { clampPThreshold, sanitizeCustomColormap } from './colormaps.js';
import { CONNECTOME_DEFAULT_NEG_COLOR, CONNECTOME_DEFAULT_POS_COLOR } from './connectome.js';
import { isValidArchetype } from './archetypes/registry.js';
import { parseXML } from '../surface-format-xml.js';

export function stripIllegalXmlChars(value) {
  // Unicode mode matches lone surrogates without splitting valid supplementary characters.
  const illegal = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/gu;
  return String(value ?? '').replace(illegal, '');
}

function sliceCodePoints(str, limit) {
  return Array.from(str).slice(0, limit).join('');
}

export const MAX_ANNOTATIONS = 24;
export const RECIPE_SCHEMA = '3d-brain-studio-recipe-v1';
export const PNG_RECIPE_KEYWORD = 'BrainFigRecipe';

export const VIEW_LAYOUTS = Object.freeze({
  single: {
    id: 'single',
    name: '单视角',
    desc: '可任选外/内/背/腹/前/后视角',
    views: 'single',
    cols: 1,
    rows: 1,
    widthMm: 89,
    heightMm: 76,
    fontPt: 7,
    panelTagPt: 9,
  },
  dual: {
    id: 'dual',
    name: '双视角',
    desc: '左右外侧或单侧外+内并排',
    views: 'dual',
    cols: 2,
    rows: 1,
    widthMm: 130,
    heightMm: 66,
    fontPt: 7,
    panelTagPt: 9,
  },
  quad_row: {
    id: 'quad_row',
    name: '4 视角 · 横排',
    desc: 'L 外/内 + R 外/内 紧凑横排',
    views: '4view_row',
    cols: 4,
    rows: 1,
    widthMm: 180,
    heightMm: 70,
    fontPt: 7,
    panelTagPt: 9,
  },
  quad_grid: {
    id: 'quad_grid',
    name: '4 视角 · 田字',
    desc: '2×2 外侧上排 + 内侧下排',
    views: '4view_grid',
    cols: 2,
    rows: 2,
    widthMm: 120,
    heightMm: 96,
    fontPt: 7,
    panelTagPt: 9,
  },
  full_6: {
    id: 'full_6',
    name: '6 视角 · BrainNet 全脑',
    desc: 'L外/背/R外 + L内/腹/R内 对称排布',
    views: '6view_grid',
    cols: 3,
    rows: 2,
    widthMm: 180,
    heightMm: 124,
    fontPt: 7,
    panelTagPt: 9,
  },
  full_8: {
    id: 'full_8',
    name: '8 视角 · 全方位',
    desc: '含正面 Anterior / 背面 Posterior',
    views: '8view_grid',
    cols: 4,
    rows: 2,
    widthMm: 180,
    heightMm: 112,
    fontPt: 7,
    panelTagPt: 9,
  },
});

export const LEGACY_PRESET_ALIASES = Object.freeze({
  nature_single: 'quad_grid',
  neuroimage_15: 'quad_row',
  double_4view: 'quad_row',
  double_6view: 'full_6',
});

// Retain the old physical sheet and key so imported figures can round-trip without resizing.
export const JOURNAL_PRESETS = Object.freeze({
  ...VIEW_LAYOUTS,
  nature_single: {
    ...VIEW_LAYOUTS.quad_grid,
    layoutId: LEGACY_PRESET_ALIASES.nature_single,
    id: 'nature_single',
    name: 'Nature 单栏',
    journal: 'Nature Single Column',
    widthMm: 89,
    heightMm: 78,
    fontPt: 6.5,
    panelTagPt: 8.5,
  },
  neuroimage_15: {
    ...VIEW_LAYOUTS.quad_row,
    layoutId: LEGACY_PRESET_ALIASES.neuroimage_15,
    id: 'neuroimage_15',
    name: '1.5 栏 130mm',
    journal: 'NeuroImage 1.5-Col',
    widthMm: 130,
    heightMm: 62,
    fontPt: 6.5,
    panelTagPt: 8.5,
  },
  double_4view: {
    ...VIEW_LAYOUTS.quad_row,
    layoutId: LEGACY_PRESET_ALIASES.double_4view,
    id: 'double_4view',
    name: '双栏 180mm · 4视角',
    journal: 'Nature / NeuroImage Double',
    widthMm: 180,
    heightMm: 76,
  },
  double_6view: {
    ...VIEW_LAYOUTS.full_6,
    layoutId: LEGACY_PRESET_ALIASES.double_6view,
    id: 'double_6view',
    name: '全脑 6视角 (+背/腹)',
    journal: 'Double Column 6-View',
    widthMm: 180,
    heightMm: 108,
  },
});

export const FONT_FAMILIES = Object.freeze({
  arial: {
    id: 'arial',
    name: 'Arial · 期刊无衬线',
    stack: "Arial, Helvetica, 'PingFang SC', 'Microsoft YaHei', sans-serif",
  },
  times: {
    id: 'times',
    name: 'Times · 学术衬线',
    stack: "'Times New Roman', Times, 'Songti SC', SimSun, serif",
  },
  georgia: {
    id: 'georgia',
    name: 'Georgia · 现代衬线',
    stack: "Georgia, 'Times New Roman', 'Songti SC', SimSun, serif",
  },
  trebuchet: {
    id: 'trebuchet',
    name: 'Trebuchet · 紧凑无衬线',
    stack: "'Trebuchet MS', Tahoma, Arial, 'PingFang SC', 'Microsoft YaHei', sans-serif",
  },
  courier: {
    id: 'courier',
    name: 'Courier · 等宽数据',
    stack: "'Courier New', Courier, 'PingFang SC', 'Microsoft YaHei', monospace",
  },
});

export const SINGLE_VIEW_IDS = Object.freeze([
  'lh-lat', 'lh-med', 'rh-lat', 'rh-med', 'dorsal', 'ventral', 'anterior', 'posterior',
]);

export const JOURNAL_WIDTH_PRESETS = Object.freeze([
  Object.freeze({ id: 'nature_1', journal: 'Nature', label: '单栏 89mm', widthMm: 89 }),
  Object.freeze({ id: 'cell_1_5', journal: 'Cell', label: '1.5 栏 114mm', widthMm: 114 }),
  Object.freeze({ id: 'neuroimage_1_5', journal: 'NeuroImage', label: '1.5 栏 140mm', widthMm: 140 }),
  Object.freeze({ id: 'nature_2', journal: 'Nature', label: '双栏 183mm', widthMm: 183 }),
  Object.freeze({ id: 'slide_wide', journal: 'Slide', label: '宽屏 220mm', widthMm: 220 }),
]);

export const BRAIN_STYLES = Object.freeze({
  midthickness: Object.freeze({
    id: 'midthickness',
    name: '皮层沟回',
    desc: 'Midthickness 精细解剖',
    defaultInflation: 0,
    defaultMaterial: 'porcelain',
    defaultConcavity: 0.56,
  }),
  semi_inflated: Object.freeze({
    id: 'semi_inflated',
    name: '半膨胀标准',
    desc: '期刊常用 · 兼顾沟回',
    defaultInflation: 0.42,
    defaultMaterial: 'porcelain',
    defaultConcavity: 0.52,
  }),
  inflated: Object.freeze({
    id: 'inflated',
    name: '全膨胀展平',
    desc: 'Inflated 沟底全可见',
    defaultInflation: 1,
    defaultMaterial: 'porcelain',
    defaultConcavity: 0.42,
  }),
  very_inflated: Object.freeze({
    id: 'very_inflated',
    name: 'Workbench 膨胀',
    desc: 'HCP very_inflated · 清晰低褶皱',
    defaultInflation: 1,
    defaultMaterial: 'porcelain',
    defaultConcavity: 0.18,
  }),
  brainnet_smooth: Object.freeze({
    id: 'brainnet_smooth',
    name: '柔滑包络',
    desc: 'BrainNet 风格 · 当前模板平滑',
    defaultInflation: 0,
    defaultMaterial: 'porcelain',
    defaultConcavity: 0.22,
  }),
  porcelain_block: Object.freeze({
    id: 'porcelain_block',
    name: '主站瓷感脑',
    desc: '3D_brain 柔块哑光风格',
    defaultInflation: 0,
    defaultMaterial: 'porcelain',
    defaultConcavity: 0.24,
  }),
  glass_brain: Object.freeze({
    id: 'glass_brain',
    name: '磨砂玻璃脑',
    desc: '晶透轮廓壳 · 适配连接组',
    defaultInflation: 0,
    defaultMaterial: 'glass',
    defaultConcavity: 0.24,
  }),
});

export const PAPER_THEMES = Object.freeze({
  white: Object.freeze({
    id: 'white',
    name: '纯白',
    bg: '#ffffff',
    inkPrimary: '#0f172a',
    inkSecondary: '#334155',
    inkMuted: '#64748b',
    hairline: '#334155',
    halo: '#ffffff',
    contourDefault: '#0f172a',
  }),
  ivory: Object.freeze({
    id: 'ivory',
    name: '暖瓷',
    bg: '#faf9f5',
    inkPrimary: '#1c1917',
    inkSecondary: '#44403c',
    inkMuted: '#78716c',
    hairline: '#57534e',
    halo: '#faf9f5',
    contourDefault: '#292524',
  }),
  dark: Object.freeze({
    id: 'dark',
    name: '暗夜',
    bg: '#11161d',
    inkPrimary: '#f1f5f9',
    inkSecondary: '#cbd5e1',
    inkMuted: '#94a3b8',
    hairline: '#94a3b8',
    halo: '#11161d',
    contourDefault: '#f8fafc',
  }),
});

export const PUBLICATION_PRESETS = Object.freeze({
  workbench_classic: Object.freeze({
    id: 'workbench_classic',
    name: 'Workbench 经典',
    desc: 'HCP 膨胀 · 细黑分区界',
    swatch: '#2d6a87',
    brainStyle: 'very_inflated',
    material: 'porcelain',
    inflation: 1.0,
    concavityStrength: 0.18,
    parcelBorder: 'hairline',
    contourEnabled: false,
    unthresholded: true,
    shadingMode: 'smooth',
    lightingRig: 'workbench_crisp',
    paperTone: 'white',
    recommendedColormap: 'viridis',
    recommendedSeqColormap: 'viridis',
  }),
  brainnet_classic: Object.freeze({
    id: 'brainnet_classic',
    name: 'BrainNet 平滑',
    desc: '柔滑哑光皮层 · 右侧灯',
    swatch: '#eceff3',
    brainStyle: 'brainnet_smooth',
    material: 'porcelain',
    inflation: 0.0,
    concavityStrength: 0.24,
    parcelBorder: 'none',
    contourEnabled: false,
    unthresholded: false,
    shadingMode: 'smooth',
    lightingRig: 'brainnet_matlab',
    paperTone: 'white',
    recommendedColormap: 'coolwarm',
    recommendedSeqColormap: 'viridis',
  }),
  brainnet_glass: Object.freeze({
    id: 'brainnet_glass',
    name: 'BrainNet 玻璃',
    desc: '晶透轮廓壳 · 适配连接组',
    swatch: '#dbe6f2',
    brainStyle: 'glass_brain',
    material: 'glass',
    inflation: 0.0,
    concavityStrength: 0.20,
    parcelBorder: 'none',
    contourEnabled: false,
    unthresholded: false,
    shadingMode: 'smooth',
    lightingRig: 'glass_studio',
    paperTone: 'white',
    glassOpacity: 0.34,
    recommendedColormap: 'vik',
    recommendedSeqColormap: 'porcelainBlue',
  }),
  nature_porcelain: Object.freeze({
    id: 'nature_porcelain',
    name: 'Nature 素瓷',
    desc: '哑光素瓷 · 顶刊主图',
    swatch: '#e4e6ea',
    brainStyle: 'semi_inflated',
    material: 'porcelain',
    inflation: 0.36,
    concavityStrength: 0.42,
    parcelBorder: 'none',
    contourEnabled: true,
    unthresholded: false,
    shadingMode: 'smooth',
    lightingRig: 'gallery_softbox',
    paperTone: 'white',
    recommendedColormap: 'vik',
    recommendedSeqColormap: 'lipari',
  }),
  freesurfer_inflated: Object.freeze({
    id: 'freesurfer_inflated',
    name: 'FreeSurfer 膨胀',
    desc: '全膨胀展平 · 沟底全可见',
    swatch: '#b9bfc8',
    brainStyle: 'inflated',
    material: 'porcelain',
    inflation: 0.94,
    concavityStrength: 0.50,
    parcelBorder: 'none',
    contourEnabled: true,
    unthresholded: false,
    shadingMode: 'smooth',
    lightingRig: 'freesurfer_even',
    paperTone: 'white',
    recommendedColormap: 'coolwarm',
    recommendedSeqColormap: 'viridis',
  }),
  site_porcelain: Object.freeze({
    id: 'site_porcelain',
    name: '主站瓷块',
    desc: '3D_brain 柔块瓷感风格',
    swatch: '#e9ecef',
    brainStyle: 'porcelain_block',
    material: 'porcelain',
    inflation: 0.0,
    concavityStrength: 0.24,
    parcelBorder: 'none',
    contourEnabled: true,
    unthresholded: false,
    shadingMode: 'smooth',
    lightingRig: 'gallery_softbox',
    paperTone: 'white',
    recommendedColormap: 'vik',
    recommendedSeqColormap: 'porcelainBlue',
  }),
  blender_clay: Object.freeze({
    id: 'blender_clay',
    name: 'Blender 陶土',
    desc: '暖柔光雕塑 · Cell 质感',
    swatch: '#e6d8c5',
    brainStyle: 'midthickness',
    material: 'clay',
    inflation: 0.06,
    concavityStrength: 0.62,
    parcelBorder: 'none',
    contourEnabled: false,
    unthresholded: false,
    shadingMode: 'smooth',
    lightingRig: 'blender_clay',
    paperTone: 'ivory',
    recommendedColormap: 'roma',
    recommendedSeqColormap: 'lipari',
  }),
  ggseg_flat: Object.freeze({
    id: 'ggseg_flat',
    name: 'ggseg 扁平',
    desc: '零光照色偏 · 2D 矢量感',
    swatch: '#e8edf2',
    brainStyle: 'porcelain_block',
    material: 'porcelain',
    inflation: 0.28,
    concavityStrength: 0.16,
    parcelBorder: 'hairline',
    contourEnabled: false,
    unthresholded: false,
    shadingMode: 'flat',
    lightingRig: 'flat_editorial',
    paperTone: 'white',
    recommendedColormap: 'brainchart',
    recommendedSeqColormap: 'porcelainBlue',
  }),
});

const PARCEL_BORDER_MODES = Object.freeze(['none', 'hairline']);
const SHADING_MODES = Object.freeze(['smooth', 'sharp', 'flat']);
const LIGHTING_RIGS = Object.freeze([
  'gallery_softbox',
  'workbench_crisp',
  'brainnet_matlab',
  'freesurfer_even',
  'blender_clay',
  'glass_studio',
  'flat_editorial',
]);

export function createDefaultEditState() {
  return {
    elementOffsets: {},
    hiddenElements: [],
    textOverrides: {},
    colorbarOrientation: 'horizontal',
    globalFont: 'arial',
    elementStyles: {},
  };
}

function bounded(value, min, max, fallback = 0) {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function validEditId(id) {
  return typeof id === 'string' && /^[a-z0-9:_-]{1,48}$/i.test(id) &&
    !id.split(':').some(part => ['__proto__', 'constructor', 'prototype'].includes(part));
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validColor(value) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

function validFont(value) {
  return typeof value === 'string' && Object.hasOwn(FONT_FAMILIES, value);
}

export function createDefaultConnectomeState() {
  return {
    enabled: false,
    sideViewScope: 'whole',
    nodeScale: 1,
    nodeColorMode: 'module',
    nodeColor: '#0072B2',
    edgeThresholdMode: 'abs',
    edgeThreshold: 0,
    edgeTopPct: 20,
    edgeThickness: 1,
    edgeColorMode: 'sign',
    posColor: CONNECTOME_DEFAULT_POS_COLOR,
    negColor: CONNECTOME_DEFAULT_NEG_COLOR,
    edgeDashedNeg: true,
    showLabels: false,
    showLegend: true,
  };
}

export function sanitizeConnectomeState(raw) {
  const state = createDefaultConnectomeState();
  if (!isRecord(raw)) return state;
  const enums = {
    sideViewScope: ['whole', 'ipsilateral'],
    nodeColorMode: ['module', 'uniform'],
    edgeColorMode: ['sign', 'uniform'],
    edgeThresholdMode: ['abs', 'topPct'],
  };
  const ranges = {
    nodeScale: [0.3, 3],
    edgeThreshold: [0, 100],
    edgeTopPct: [1, 100],
    edgeThickness: [0.3, 3],
  };
  for (const key of Object.keys(state)) {
    if (!Object.hasOwn(raw, key)) continue;
    const value = raw[key];
    if (Object.hasOwn(enums, key)) {
      if (enums[key].includes(value)) state[key] = value;
    } else if (Object.hasOwn(ranges, key)) {
      state[key] = bounded(value, ...ranges[key], state[key]);
    } else if (typeof state[key] === 'boolean') {
      if (typeof value === 'boolean') state[key] = value;
    } else if (validColor(value)) {
      state[key] = value;
    }
  }
  return state;
}

export function sanitizeElementStyles(raw) {
  const styles = {};
  if (!isRecord(raw)) return styles;
  for (const [id, value] of Object.entries(raw)) {
    if (!validEditId(id) || !isRecord(value)) continue;
    const style = {};
    for (const [key, entry] of Object.entries(value)) {
      if (key === 'fontFamily' && validFont(entry)) style.fontFamily = entry;
      if (key === 'fontPt' && Number.isFinite(entry)) style.fontPt = bounded(entry, 4.5, 24);
      if (key === 'bold' && typeof entry === 'boolean') style.bold = entry;
      if (key === 'italic' && typeof entry === 'boolean') style.italic = entry;
      if (key === 'color' && validColor(entry)) style.color = entry;
    }
    if (!Object.keys(style).length) continue;
    styles[id] = style;
    if (Object.keys(styles).length === 32) break;
  }
  return styles;
}

function sanitizeElementOffsets(raw) {
  const offsets = {};
  if (!isRecord(raw)) return offsets;
  for (const [id, offset] of Object.entries(raw)) {
    if (!validEditId(id) || !isRecord(offset)) continue;
    const clean = {
      dx: bounded(offset.dx, -180, 180),
      dy: bounded(offset.dy, -180, 180),
    };
    if (Number.isFinite(offset.scale)) {
      if (id.startsWith('view:')) clean.scale = bounded(offset.scale, 0.55, 1.6);
      if (['colorbar', 'dualLegend', 'connectomeLegend'].includes(id)) {
        clean.scale = bounded(offset.scale, 0.65, 1.5);
      }
    }
    offsets[id] = clean;
  }
  return offsets;
}

function sanitizeEditState(raw) {
  const state = createDefaultEditState();
  if (!isRecord(raw)) return state;
  if (raw.colorbarOrientation === 'vertical') state.colorbarOrientation = 'vertical';
  if (Array.isArray(raw.hiddenElements)) {
    state.hiddenElements = [...new Set(raw.hiddenElements.filter(validEditId))].slice(0, 32);
  }
  if (validFont(raw.globalFont)) state.globalFont = raw.globalFont;
  state.elementStyles = sanitizeElementStyles(raw.elementStyles);
  state.elementOffsets = sanitizeElementOffsets(raw.elementOffsets);
  if (isRecord(raw.textOverrides)) {
    const semantic = /^(header:(title|panelTag)|colorbar:label|orient:[a-zA-Z0-9_-]+)$/;
    for (const [id, text] of Object.entries(raw.textOverrides)) {
      if (!validEditId(id) || !semantic.test(id) || typeof text !== 'string') continue;
      state.textOverrides[id] = sliceCodePoints(stripIllegalXmlChars(text), 120);
      if (Object.keys(state.textOverrides).length === 24) break;
    }
  }
  return state;
}

export function createDefaultRecipe() {
  return {
    schema: RECIPE_SCHEMA,
    archetype: 'cortical_3d',
    title: 'Cortical Effect Size Map',
    panelTag: 'a',
    metricSymbol: 'd',
    metricLabel: 'Effect Size',
    presetId: 'quad_row',
    singleViewId: 'lh-lat',
    viewSpacing: 1.6,
    paperWidthMm: null,
    sliceOrientation: 'axial',
    sliceCount: 6,
    glassMipMode: 'lyrz',
    matrixSplit: true,
    flatmapShowBorders: true,
    glassOpacity: 0.45,
    showSurfaceOverlay: true,
    showLaterality: true,
    connectome: createDefaultConnectomeState(),
    templateId: 'fsLR32k',
    atlasId: 'schaefer100',
    hemisphereFilter: 'both',
    projectionMode: 'trilinear',
    brainStyle: 'semi_inflated',
    colormapReversed: false,
    editState: createDefaultEditState(),
    inflation: 0.36,
    material: 'porcelain',
    concavityStrength: 0.42,
    parcelBorder: 'none',
    shadingMode: 'smooth',
    lightingRig: 'gallery_softbox',
    paperTone: 'white',
    colormap: 'rdbu',
    customColormap: null,
    customLayout: null,
    customViews: [],
    aiHistory: [],
    vmin: -1.0,
    vmax: 1.0,
    zeroLock: true,
    dualCoding: true,
    unthresholded: false,
    contourEnabled: true,
    contourColor: '#0f172a',
    statType: 'pvalue',
    pLabelType: 'p_fdr',
    pThreshold: 0.05,
    effectThreshold: 0.25,
    cvdMode: 'none',
    stageBg: 'porcelain',
    showOrientation: true,
    showColorbar: true,
    showDualLegend: true,
    transparentBg: false,
    exportDpi: 600,
    dataIdentity: null,
    annotations: [],
  };
}

export function reconcileStyleAndMaterial(recipe, changedField = 'brainStyle') {
  if (recipe.brainStyle !== 'glass_brain') return recipe;
  if (changedField === 'material' && ['porcelain', 'clay'].includes(recipe.material)) {
    recipe.brainStyle = 'semi_inflated';
  } else {
    recipe.material = 'glass';
  }
  return recipe;
}

// Two independent 32-bit accumulators also work in offline, non-secure browser contexts.
export function fingerprintData(source) {
  const bytes = typeof source === 'string' ? new TextEncoder().encode(source) : source;
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (const byte of bytes) {
    first = Math.imul(first ^ byte, 0x01000193);
    second = Math.imul(second ^ byte, 0x85ebca6b);
    second ^= second >>> 13;
  }
  return [first, second].map(value => (value >>> 0).toString(16).padStart(8, '0')).join('');
}

const graphSources = ['connectomeNodes', 'connectomeEdges'];

export function dataMismatch(expected, current, { surfaceVisible = true } = {}) {
  if (!expected) return null;
  for (const key of graphSources) {
    const source = expected[key];
    if (!source) continue;
    const actual = current?.[key];
    const fields = ['sourceName', 'contentHash', 'isDemo'];
    if (!actual || fields.some(field => source[field] !== actual[field])) {
      return { expectedName: source.sourceName, currentName: actual?.sourceName || '未加载' };
    }
  }
  if (!surfaceVisible && graphSources.some(key => expected[key])) return null;
  const differs = ['mode', 'sourceName', 'contentHash', 'isDemo'].some(key =>
    expected[key] != null && expected[key] !== '' && expected[key] !== current?.[key]
  );
  if (!differs) return null;
  return {
    expectedName: expected.sourceName || expected.mode || '未知来源',
    currentName: current?.sourceName || current?.mode || '未加载',
  };
}

function sanitizeGraphSource(source) {
  if (!isRecord(source)) return null;
  const { sourceName, contentHash, count, isDemo } = source;
  if (typeof sourceName !== 'string' || typeof isDemo !== 'boolean') return null;
  if (!Number.isSafeInteger(count) || count < 0) return null;
  if (typeof contentHash !== 'string' || !/^[a-f0-9]{1,64}$/i.test(contentHash)) return null;
  const name = sliceCodePoints(stripIllegalXmlChars(sourceName), 120);
  if (!name.trim()) return null;
  return { sourceName: name, contentHash: contentHash.toLowerCase(), count, isDemo };
}

export function sanitizeDataIdentity(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  if (typeof raw.contentHash === 'string' && /^[a-f0-9]{1,64}$/i.test(raw.contentHash)) {
    out.contentHash = raw.contentHash.toLowerCase();
  }
  if (typeof raw.isDemo === 'boolean') out.isDemo = raw.isDemo;
  if (raw.mode === 'csv' || raw.mode === 'nifti') out.mode = raw.mode;
  const limits = { sourceName: 120, regionCol: 64, effectCol: 64, pCol: 64 };
  for (const [key, length] of Object.entries(limits)) {
    if (typeof raw[key] === 'string') {
      out[key] = sliceCodePoints(stripIllegalXmlChars(raw[key]), length);
    }
  }
  for (const key of graphSources) {
    const source = sanitizeGraphSource(raw[key]);
    if (source) out[key] = source;
  }
  return Object.keys(out).length ? out : null;
}

export function sanitizeCustomLayout(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { widthMm, heightMm, fontPt, panelTagPt } = raw;
  if (!Number.isFinite(widthMm) || widthMm < 60 || widthMm > 260) return null;
  if (!Number.isFinite(heightMm) || heightMm < 45 || heightMm > 220) return null;
  return {
    widthMm,
    heightMm,
    fontPt: Number.isFinite(fontPt) ? Math.min(12, Math.max(5, fontPt)) : 7,
    panelTagPt: Number.isFinite(panelTagPt) ? Math.min(16, Math.max(6, panelTagPt)) : 9,
  };
}

function unitVector(vector) {
  if (!Array.isArray(vector) || vector.length !== 3 || !vector.every(Number.isFinite)) return null;
  const length = Math.hypot(...vector);
  if (!Number.isFinite(length) || length === 0) return null;
  // Avoid accumulating floating point drift on repeated SVG/PNG round trips.
  if (Math.abs(length - 1) < 1e-14) return [...vector];
  return vector.map(value => value / length);
}

export function sanitizeCustomViews(raw) {
  const views = [];
  if (!Array.isArray(raw)) return views;
  for (const view of raw) {
    if (!['left', 'right', 'both'].includes(view?.hemi)) continue;
    const dir = unitVector(view.dir);
    const up = view.up == null ? [0, 0, 1] : unitVector(view.up);
    if (!dir || !up) continue;
    let id = view.id;
    if (typeof id !== 'string' || !/^custom_[a-z0-9_-]{1,20}$/i.test(id)) {
      id = views.length && views[0].id !== 'custom_2' ? 'custom_2' : 'custom_1';
    }
    if (views.some(other => other.id === id)) continue;
    const label = typeof view.label === 'string'
      ? sliceCodePoints(stripIllegalXmlChars(view.label).trim(), 28)
      : '';
    views.push({ id, label: label || id, hemi: view.hemi, dir, up });
    if (views.length === 2) break;
  }
  return views;
}

export function safeSummaryText(value, limit) {
  if (typeof value !== 'string') return '';
  value = stripIllegalXmlChars(value);
  const sensitive = /api[_ -]?key|authorization|bearer\s|secret|token|\bsk-|AIza|rawCsv|subjectId/i;
  const rawData = /[\r\n\t]|(?:^|\s)sub[-_][\w.-]+|\.nii(?:\.gz)?\b|\.(?:csv|tsv)\b|subject[_ -]id/i;
  if (sensitive.test(value) || rawData.test(value)) {
    return '';
  }
  return sliceCodePoints(value.trim(), limit);
}

function sanitizeAiHistory(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(entry => entry && ['model', 'timestamp', 'summary'].every(
      field => typeof entry[field] === 'string'
    ))
    .slice(-8)
    .map(entry => ({
      model: safeSummaryText(entry.model, 64),
      timestamp: safeSummaryText(entry.timestamp, 40),
      summary: safeSummaryText(entry.summary, 180),
    }));
}

export function sanitizeRecipe(input) {
  const base = createDefaultRecipe();
  if (!input || typeof input !== 'object') return base;
  const out = { ...base };
  if (isValidArchetype(input.archetype)) {
    out.archetype = input.archetype;
  }
  if (['axial', 'coronal', 'sagittal'].includes(input.sliceOrientation)) {
    out.sliceOrientation = input.sliceOrientation;
  }
  if (Number.isFinite(Number(input.sliceCount))) {
    out.sliceCount = Math.round(bounded(Number(input.sliceCount), 4, 12, base.sliceCount));
  }
  if (['lyrz', 'ortho'].includes(input.glassMipMode)) {
    out.glassMipMode = input.glassMipMode;
  }
  if (typeof input.matrixSplit === 'boolean') {
    out.matrixSplit = input.matrixSplit;
  }
  if (typeof input.flatmapShowBorders === 'boolean') {
    out.flatmapShowBorders = input.flatmapShowBorders;
  }
  if (typeof input.brainStyle === 'string' && Object.hasOwn(BRAIN_STYLES, input.brainStyle)) {
    out.brainStyle = input.brainStyle;
  }
  out.colormapReversed = input.colormapReversed === true;
  out.editState = sanitizeEditState(input.editState);

  const limits = { title: 140, panelTag: 8, metricSymbol: 16, metricLabel: 48 };
  for (const [key, length] of Object.entries(limits)) {
    if (typeof input[key] === 'string') {
      out[key] = sliceCodePoints(stripIllegalXmlChars(input[key]), length);
    }
  }
  if (typeof input.presetId === 'string' && Object.hasOwn(JOURNAL_PRESETS, input.presetId)) {
    out.presetId = input.presetId;
  }
  if (SINGLE_VIEW_IDS.includes(input.singleViewId)) out.singleViewId = input.singleViewId;
  out.viewSpacing = bounded(input.viewSpacing, 0.8, 8, base.viewSpacing);
  out.paperWidthMm = bounded(input.paperWidthMm, 60, 260, null);
  out.glassOpacity = bounded(input.glassOpacity, 0, 1, base.glassOpacity);
  if (typeof input.showSurfaceOverlay === 'boolean') {
    out.showSurfaceOverlay = input.showSurfaceOverlay;
  }
  if (typeof input.showLaterality === 'boolean') out.showLaterality = input.showLaterality;
  out.connectome = sanitizeConnectomeState(input.connectome);
  if (input.templateId === 'fsLR32k' || input.templateId === 'fsaverage5') {
    out.templateId = input.templateId;
  }
  if (typeof input.atlasId === 'string' && input.atlasId.length <= 48) {
    out.atlasId = stripIllegalXmlChars(input.atlasId);
  }
  if (['both', 'left', 'right'].includes(input.hemisphereFilter)) {
    out.hemisphereFilter = input.hemisphereFilter;
  }
  if (['trilinear', 'maxabs', 'nearest'].includes(input.projectionMode)) {
    out.projectionMode = input.projectionMode;
  }
  if (Number.isFinite(Number(input.inflation))) {
    out.inflation = Math.max(0, Math.min(1, Number(input.inflation)));
  }
  if (['porcelain', 'clay', 'glass'].includes(input.material)) {
    out.material = input.material;
  }
  if (Number.isFinite(Number(input.concavityStrength))) {
    out.concavityStrength = Math.max(0, Math.min(1, Number(input.concavityStrength)));
  }
  if (PARCEL_BORDER_MODES.includes(input.parcelBorder)) {
    out.parcelBorder = input.parcelBorder;
  }
  if (SHADING_MODES.includes(input.shadingMode)) {
    out.shadingMode = input.shadingMode;
  }
  if (LIGHTING_RIGS.includes(input.lightingRig)) {
    out.lightingRig = input.lightingRig;
  }
  if (typeof input.paperTone === 'string' && Object.hasOwn(PAPER_THEMES, input.paperTone)) {
    out.paperTone = input.paperTone;
  }
  if (typeof input.colormap === 'string') out.colormap = stripIllegalXmlChars(input.colormap);
  out.customColormap = sanitizeCustomColormap(input.customColormap);
  if (out.customColormap) {
    const name = stripIllegalXmlChars(out.customColormap.name);
    if (name !== out.customColormap.name) {
      out.customColormap = sanitizeCustomColormap({ ...out.customColormap, name });
    }
  }
  if (out.colormap === 'custom' && !out.customColormap) out.colormap = 'rdbu';
  out.customLayout = sanitizeCustomLayout(input.customLayout);
  out.customViews = sanitizeCustomViews(input.customViews);
  out.aiHistory = sanitizeAiHistory(input.aiHistory);
  if (Number.isFinite(Number(input.vmin))) out.vmin = Number(input.vmin);
  if (Number.isFinite(Number(input.vmax))) out.vmax = Number(input.vmax);
  if (out.vmax <= out.vmin) out.vmax = out.vmin + 1;

  out.zeroLock = Boolean(input.zeroLock ?? base.zeroLock);
  out.dualCoding = Boolean(input.dualCoding ?? base.dualCoding);
  out.unthresholded = input.unthresholded === true;
  out.contourEnabled = Boolean(input.contourEnabled ?? base.contourEnabled);
  if (typeof input.contourColor === 'string' && /^#[0-9a-f]{6}$/i.test(input.contourColor)) {
    out.contourColor = input.contourColor;
  }
  if (input.statType === 'pvalue' || input.statType === 'magnitude') {
    out.statType = input.statType;
  }
  if (['p_fdr', 'q', 'p', 'p_fwe', 'p_spin', 'p_bonf', 'p_holm', 'p_adj'].includes(input.pLabelType)) {
    out.pLabelType = input.pLabelType;
  }
  out.pThreshold = clampPThreshold(input.pThreshold, base.pThreshold);
  if (Number.isFinite(Number(input.effectThreshold))) {
    out.effectThreshold = Math.max(0, Number(input.effectThreshold));
  }
  if (['none', 'deuteranopia', 'protanopia', 'tritanopia'].includes(input.cvdMode)) {
    out.cvdMode = input.cvdMode;
  }
  if (['porcelain', 'darkroom', 'checker'].includes(input.stageBg)) {
    out.stageBg = input.stageBg;
  }
  out.showOrientation = Boolean(input.showOrientation ?? base.showOrientation);
  out.showColorbar = Boolean(input.showColorbar ?? base.showColorbar);
  out.showDualLegend = Boolean(input.showDualLegend ?? base.showDualLegend);
  out.transparentBg = Boolean(input.transparentBg ?? base.transparentBg);
  if ([300, 600].includes(Number(input.exportDpi))) {
    out.exportDpi = Number(input.exportDpi);
  }
  out.dataIdentity = sanitizeDataIdentity(input.dataIdentity);

  if (Array.isArray(input.annotations)) {
    const usedIds = new Set();
    out.annotations = input.annotations
      .filter(a => a && typeof a.label === 'string' && typeof a.viewId === 'string')
      .slice(0, MAX_ANNOTATIONS)
      .map((a, index) => {
        let id = String(a.id ?? '');
        if (!id || !validEditId('ann:' + id) || usedIds.has(id)) {
          id = 'label-' + index;
          while (usedIds.has(id)) id += '-';
        }
        usedIds.add(id);
        const hemi = a.hemi === 'left' || a.hemi === 'right' ? a.hemi : null;
        const vertexIndex =
          Number.isInteger(a.vertexIndex) && a.vertexIndex >= 0 ? a.vertexIndex : null;
        return {
          id,
          labelDx: bounded(a.labelDx, -120, 120),
          labelDy: bounded(a.labelDy, -120, 120),
          viewId: stripIllegalXmlChars(a.viewId),
          label: sliceCodePoints(stripIllegalXmlChars(a.label), 42),
          hemi,
          vertexIndex,
          normX: Math.max(0.02, Math.min(0.98, Number(a.normX) || 0.5)),
          normY: Math.max(0.02, Math.min(0.98, Number(a.normY) || 0.5)),
          regionId: Number.isInteger(a.regionId) ? a.regionId : null,
        };
      });
  }
  return reconcileStyleAndMaterial(out);
}

// --- CRC32 for PNG chunk integrity ---
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];

function isPngBytes(bytes) {
  if (!bytes || bytes.length < 24) return false;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIG[i]) return false;
  }
  return true;
}

function makePngChunk(type, payload) {
  const chunk = new Uint8Array(12 + payload.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, payload.length);
  chunk.set(new TextEncoder().encode(type), 4);
  chunk.set(payload, 8);
  // PNG checksums cover the chunk type and data, excluding the length.
  view.setUint32(8 + payload.length, crc32(chunk.subarray(4, 8 + payload.length)));
  return chunk;
}

export function embedPngPhysDpi(pngBytes, dpi) {
  const source = pngBytes instanceof Uint8Array ? pngBytes : new Uint8Array(pngBytes);
  const ppm = Math.round(dpi / 0.0254);
  if (!Number.isFinite(ppm) || ppm < 1 || ppm > 0xffffffff) {
    throw new Error('无效的 PNG 分辨率。');
  }
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength);
  const chunkType = offset => String.fromCharCode(...source.subarray(offset + 4, offset + 8));
  const headerEnd = 33;
  if (!isPngBytes(source) || source.length < headerEnd || view.getUint32(8) !== 13 ||
      chunkType(8) !== 'IHDR') {
    throw new Error('无效的 PNG 文件头。');
  }

  const payload = new Uint8Array(9);
  const density = new DataView(payload.buffer);
  density.setUint32(0, ppm);
  density.setUint32(4, ppm);
  payload[8] = 1; // Unit is metres on both axes.
  const chunk = makePngChunk('pHYs', payload);
  const output = new Uint8Array(source.length + chunk.length);
  output.set(source.subarray(0, headerEnd));
  output.set(chunk, headerEnd);
  let written = headerEnd + chunk.length;

  // Browsers can emit their own default pHYs. Keep exactly one, directly after IHDR.
  let offset = headerEnd;
  while (offset + 12 <= source.length) {
    const end = offset + 12 + view.getUint32(offset);
    if (end > source.length) break;
    const type = chunkType(offset);
    if (type !== 'pHYs') {
      output.set(source.subarray(offset, end), written);
      written += end - offset;
    }
    if (type === 'IEND') return output.subarray(0, written);
    offset = end;
  }
  throw new Error('PNG 数据块结构损坏，无法写入分辨率。');
}

/**
 * Inject a JSON recipe into a PNG Uint8Array as an uncompressed UTF-8 iTXt chunk before IEND.
 */
export function embedRecipeInPng(pngBytes, recipe) {
  const src = pngBytes instanceof Uint8Array ? pngBytes : new Uint8Array(pngBytes);
  if (!isPngBytes(src)) {
    throw new Error('无效的 PNG 文件字节流。');
  }

  const encoder = new TextEncoder();
  const keyBytes = encoder.encode(PNG_RECIPE_KEYWORD);
  const textBytes = encoder.encode(JSON.stringify(sanitizeRecipe(recipe)));

  // iTXt: keyword \0 compFlag(0) compMethod(0) langTag \0 translatedKey \0 utf8Text
  const payload = new Uint8Array(keyBytes.length + 5 + textBytes.length);
  payload.set(keyBytes, 0);
  payload.set(textBytes, keyBytes.length + 5);

  const chunk = makePngChunk('iTXt', payload);

  let offset = 8;
  let iendOffset = src.length;
  const view = new DataView(src.buffer, src.byteOffset, src.byteLength);
  while (offset + 12 <= src.length) {
    const len = view.getUint32(offset, false);
    const nextOffset = offset + 12 + len;
    if (len > 0x7fffffff || nextOffset <= offset || nextOffset > src.length) {
      throw new Error('PNG 数据块结构损坏，无法嵌入配方。');
    }
    const type = String.fromCharCode(
      src[offset + 4],
      src[offset + 5],
      src[offset + 6],
      src[offset + 7]
    );
    if (type === 'IEND') {
      iendOffset = offset;
      break;
    }
    offset = nextOffset;
  }

  const out = new Uint8Array(src.length + chunk.length);
  out.set(src.subarray(0, iendOffset), 0);
  out.set(chunk, iendOffset);
  out.set(src.subarray(iendOffset), iendOffset + chunk.length);
  return out;
}

/**
 * Safely extract an embedded .brainfig.json recipe from a PNG Uint8Array.
 * Always validates chunk bounds, CRC32 checksum, and uncompressed iTXt flags.
 */
export function extractRecipeFromPng(pngBytes) {
  const src = pngBytes instanceof Uint8Array ? pngBytes : new Uint8Array(pngBytes);
  if (!isPngBytes(src)) return null;

  const decoder = new TextDecoder('utf-8');
  const view = new DataView(src.buffer, src.byteOffset, src.byteLength);
  let offset = 8;

  while (offset + 12 <= src.length) {
    const len = view.getUint32(offset, false);
    const nextOffset = offset + 12 + len;
    if (len > 0x7fffffff || nextOffset <= offset || nextOffset > src.length) {
      return null;
    }

    const type = String.fromCharCode(
      src[offset + 4],
      src[offset + 5],
      src[offset + 6],
      src[offset + 7]
    );

    if (type === 'iTXt' || type === 'tEXt') {
      const storedCrc = view.getUint32(offset + 8 + len, false);
      const actualCrc = crc32(src.subarray(offset + 4, offset + 8 + len));
      if (storedCrc === actualCrc) {
        const data = src.subarray(offset + 8, offset + 8 + len);
        const nul = data.indexOf(0);
        if (nul > 0) {
          const keyword = decoder.decode(data.subarray(0, nul));
          if (keyword === PNG_RECIPE_KEYWORD) {
            let textStart = nul + 1;
            let validLayout = true;
            if (type === 'iTXt') {
              if (textStart + 2 > data.length) {
                validLayout = false;
              } else {
                const compressionFlag = data[textStart];
                const compressionMethod = data[textStart + 1];
                if (compressionFlag !== 0 || compressionMethod !== 0) {
                  validLayout = false;
                } else {
                  textStart += 2;
                  const langEnd = data.indexOf(0, textStart);
                  const transEnd = langEnd >= 0 ? data.indexOf(0, langEnd + 1) : -1;
                  if (langEnd < 0 || transEnd < 0) {
                    validLayout = false;
                  } else {
                    textStart = transEnd + 1;
                  }
                }
              }
            }
            if (validLayout && textStart <= data.length) {
              try {
                const parsed = JSON.parse(decoder.decode(data.subarray(textStart)));
                return sanitizeRecipe(parsed);
              } catch {
                return null;
              }
            }
          }
        }
      }
    }

    offset = nextOffset;
    if (type === 'IEND') break;
  }
  return null;
}

function findMetadataNode(node) {
  if (!node) return null;
  if (node.name === 'metadata' && node.attrs?.id === 'brainfig-recipe') {
    return node;
  }
  for (const childNode of node.children || []) {
    const found = findMetadataNode(childNode);
    if (found) return found;
  }
  return null;
}

/**
 * Extract embedded recipe JSON from an exported Hybrid SVG string using the strict XML reader.
 * Immune to XML entity double-decoding or embedded `</metadata>` / `]]>` inside titles.
 */
export function extractRecipeFromSvg(svgText) {
  if (typeof svgText !== 'string' || !svgText.trim()) return null;
  try {
    const doc = parseXML(svgText);
    const metaNode = findMetadataNode(doc);
    if (!metaNode || !metaNode.text) return null;
    const parsed = JSON.parse(metaNode.text.trim());
    return sanitizeRecipe(parsed);
  } catch {
    return null;
  }
}
