/**
 * Versioned .brainfig.json recipe engine with lossless embedding and extraction
 * inside exported PNG (iTXt chunk with CRC32 verification) and Hybrid SVG (<metadata>).
 */

import { clampPThreshold, sanitizeCustomColormap } from './colormaps.js';
import { parseXML } from '../surface-format-xml.js';

export function stripIllegalXmlChars(value) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
}

export const MAX_ANNOTATIONS = 24;
export const RECIPE_SCHEMA = '3d-brain-studio-recipe-v1';
export const PNG_RECIPE_KEYWORD = 'BrainFigRecipe';

export const JOURNAL_PRESETS = Object.freeze({
  nature_single: {
    id: 'nature_single',
    name: 'Nature 单栏',
    journal: 'Nature Single Column',
    widthMm: 89,
    heightMm: 78,
    views: '4view_grid',
    fontPt: 6.5,
    panelTagPt: 8.5,
  },
  neuroimage_15: {
    id: 'neuroimage_15',
    name: '1.5 栏 130mm',
    journal: 'NeuroImage 1.5-Col',
    widthMm: 130,
    heightMm: 62,
    views: '4view_row',
    fontPt: 6.5,
    panelTagPt: 8.5,
  },
  double_4view: {
    id: 'double_4view',
    name: '双栏 180mm · 4视角',
    journal: 'Nature / NeuroImage Double',
    widthMm: 180,
    heightMm: 76,
    views: '4view_row',
    fontPt: 7,
    panelTagPt: 9,
  },
  double_6view: {
    id: 'double_6view',
    name: '全脑 6视角 (+背/腹)',
    journal: 'Double Column 6-View',
    widthMm: 180,
    heightMm: 108,
    views: '6view_grid',
    fontPt: 7,
    panelTagPt: 9,
  },
});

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
    name: '玻璃透视脑',
    desc: '磨砂半透明壳 · 凸显激活',
    defaultInflation: 0.15,
    defaultMaterial: 'glass',
    defaultConcavity: 0.28,
  }),
});

export function createDefaultEditState() {
  return {
    elementOffsets: {},
    hiddenElements: [],
    textOverrides: {},
    colorbarOrientation: 'horizontal',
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

function sanitizeEditState(raw) {
  const state = createDefaultEditState();
  if (!isRecord(raw)) return state;
  if (raw.colorbarOrientation === 'vertical') state.colorbarOrientation = 'vertical';
  if (Array.isArray(raw.hiddenElements)) {
    state.hiddenElements = [...new Set(raw.hiddenElements.filter(validEditId))].slice(0, 32);
  }
  if (isRecord(raw.elementOffsets)) {
    for (const [id, offset] of Object.entries(raw.elementOffsets)) {
      if (!validEditId(id) || !isRecord(offset)) continue;
      const clean = {
        dx: bounded(offset.dx, -180, 180),
        dy: bounded(offset.dy, -180, 180),
      };
      if (Number.isFinite(offset.scale)) clean.scale = bounded(offset.scale, 0.55, 1.6);
      state.elementOffsets[id] = clean;
    }
  }
  if (isRecord(raw.textOverrides)) {
    const semantic = /^(header:(title|panelTag)|colorbar:label|orient:[a-zA-Z0-9_-]+)$/;
    for (const [id, text] of Object.entries(raw.textOverrides)) {
      if (!validEditId(id) || !semantic.test(id) || typeof text !== 'string') continue;
      state.textOverrides[id] = stripIllegalXmlChars(text.slice(0, 120));
      if (Object.keys(state.textOverrides).length === 24) break;
    }
  }
  return state;
}

export function createDefaultRecipe() {
  return {
    schema: RECIPE_SCHEMA,
    title: 'Cortical Effect Size Map',
    panelTag: 'a',
    metricSymbol: 'd',
    metricLabel: 'Effect Size',
    presetId: 'double_4view',
    templateId: 'fsLR32k',
    atlasId: 'schaefer100',
    hemisphereFilter: 'both',
    projectionMode: 'trilinear',
    brainStyle: 'semi_inflated',
    colormapReversed: false,
    editState: createDefaultEditState(),
    inflation: 0.42,
    material: 'porcelain',
    concavityStrength: 0.52,
    colormap: 'rdbu',
    customColormap: null,
    customLayout: null,
    customViews: [],
    aiHistory: [],
    vmin: -1.0,
    vmax: 1.0,
    zeroLock: true,
    dualCoding: true,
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

export function dataMismatch(expected, current) {
  if (!expected) return null;
  const differs = ['mode', 'sourceName', 'contentHash', 'isDemo'].some(key =>
    expected[key] != null && expected[key] !== '' && expected[key] !== current[key]
  );
  if (!differs) return null;
  return {
    expectedName: expected.sourceName || expected.mode || '未知来源',
    currentName: current.sourceName || current.mode || '未加载',
  };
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
    if (typeof raw[key] === 'string') out[key] = stripIllegalXmlChars(raw[key]).slice(0, length);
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
      ? stripIllegalXmlChars(view.label).trim().slice(0, 28)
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
  return value.trim().slice(0, limit);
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
  if (typeof input.brainStyle === 'string' && Object.hasOwn(BRAIN_STYLES, input.brainStyle)) {
    out.brainStyle = input.brainStyle;
  }
  out.colormapReversed = input.colormapReversed === true;
  out.editState = sanitizeEditState(input.editState);

  const limits = { title: 140, panelTag: 8, metricSymbol: 16, metricLabel: 48 };
  for (const [key, length] of Object.entries(limits)) {
    if (typeof input[key] === 'string') out[key] = stripIllegalXmlChars(input[key]).slice(0, length);
  }
  if (Object.hasOwn(JOURNAL_PRESETS, input.presetId)) out.presetId = input.presetId;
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
  out.contourEnabled = Boolean(input.contourEnabled ?? base.contourEnabled);
  if (typeof input.contourColor === 'string' && /^#[0-9a-f]{6}$/i.test(input.contourColor)) {
    out.contourColor = input.contourColor;
  }
  if (input.statType === 'pvalue' || input.statType === 'magnitude') {
    out.statType = input.statType;
  }
  if (['p_fdr', 'q', 'p'].includes(input.pLabelType)) {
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
          label: stripIllegalXmlChars(String(a.label).slice(0, 42)),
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
