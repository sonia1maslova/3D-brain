/**
 * Main interactive controller for 3D_brain Studio (Decoupled Publication Figure Workbench).
 */

import {
  AI_PROVIDER_PRESETS,
  buildCompactStudioContext,
  buildCustomizerMessages,
  callOpenAiCompatibleApi,
  clearAiConfig,
  completionUrl,
  createAiUndoRecord,
  estimateTokenCount,
  formatLegendForLatex,
  hasLocalAiConfig,
  loadAiConfig,
  parseAiResponseJson,
  recipeBeforeAiChange,
  saveAiConfig,
  undoStudioChange,
  validateAndApplyAiPatch,
} from './ai-customizer.js';
import {
  applyCvdRgb,
  auditColormapUniformity,
  buildThreeStopCustomColormap,
  sampleColormap,
  clampPThreshold,
  COLORMAP_LIST,
  colormapCssGradient,
  evaluateDualCoding,
} from './colormaps.js';
import {
  ARCHETYPE_LIST,
  getArchetype,
} from './archetypes/registry.js';
import { buildArchetypeComposition } from './archetype-composer.js';
import { buildParcelStatVolume } from './archetypes/slice-montage.js';
import { generateBibtexCitations, generateMethodsText } from './methods-generator.js';
import {
  BRAIN_STYLES,
  createDefaultConnectomeState,
  FONT_FAMILIES,
  LEGACY_PRESET_ALIASES,
  PAPER_THEMES,
  PUBLICATION_PRESETS,
  SINGLE_VIEW_IDS,
  createDefaultRecipe,
  dataMismatch,
  fingerprintData,
  extractRecipeFromPng,
  extractRecipeFromSvg,
  JOURNAL_PRESETS,
  MAX_ANNOTATIONS,
  reconcileStyleAndMaterial,
  sanitizeDataIdentity,
  sanitizeRecipe,
} from './recipe.js';
import {
  buildDemoConnectome,
  buildSampleEdgeText,
  buildSampleNodeText,
  filterConnectomeForView,
  getModuleColor,
  parseBrainNetEdge,
  parseBrainNetNode,
} from './connectome.js';
import { mapTableToParcels, parseDelimitedTable } from './csv-mapper.js';
import { initSubscribePrompt } from '../subscribe-prompt.js';
import { detectInitialUiLanguage, MAIL_STRINGS } from '../i18n.js';
import { parseContinuousNifti, projectVolumeToSurface } from './volume-project.js';
import { buildSchaeferDemoCsv, buildSyntheticMniStatVolume } from './demo-datasets.js';
import { resolveViewSpecs, StudioBrainRenderer } from './brain-renderer.js';
import {
  buildHybridSvg,
  computeJournalLayout,
  exportViewDimensions,
  parseStudioSvg,
  physicalRulerTicks,
  pickVisibleView,
  rasterizeHybridSvgToPngBytes,
} from './svg-composer.js';

import { createSoundEngine } from '../sound-engine.js';
import { createVectorEditor } from './vector-editor.js';

const byId = id => document.getElementById(id);
const mailLanguage = detectInitialUiLanguage({
  search: location.search,
  storage: { getItem: key => window.localStorage.getItem(key) },
  navigatorLanguage: navigator.language,
});
const mailStrings = MAIL_STRINGS[mailLanguage];
const mailBar = byId('studioSubscribeBar');
mailBar.lang = mailLanguage;
byId('studioSubscribeTitle').textContent = 'Studio ' + mailStrings.subscribeTitle;
const dismissMail = mailBar.querySelector('[data-subscribe-dismiss]');
dismissMail.setAttribute('aria-label', mailStrings.subscribeDismiss);
const mailInput = mailBar.querySelector('input[type="email"]');
mailInput.placeholder = mailStrings.subscribeEmail;
mailInput.setAttribute('aria-label', mailStrings.subscribeEmail);
mailBar.querySelector('button[type="submit"]').textContent = mailStrings.subscribeSubmit;
mailBar.querySelector('small').textContent = mailStrings.subscribePrivacy;
const subscribePrompt = initSubscribePrompt({
  bar: mailBar,
  getLanguage: () => mailLanguage,
  endpoint: '../api/subscribe',
  onToast: showToast,
});

const state = {
  recipe: createDefaultRecipe(),
  history: [],
  redoStack: [],
  connectomeData: null,
  connectomeSelection: null,
  viewMetrics: null,
  pendingRender: {},
  mode: 'csv', // 'csv' | 'nifti'
  sourceName: 'Schaefer100_demo.csv',
  dataContentHash: '',
  isDemoData: false,
  expectedIdentity: null,
  dataMismatchWarning: null,
  rawCsvText: '',
  parsedTable: null,
  csvMapping: null,
  activeVolume: null,
  overlayData: null,
  titleSource: 'auto',
  colormapSource: 'auto',
  metricLabelSource: 'auto',
  metricSymbolSource: 'auto',
  aiConfig: null,
  isSwitchingTemplate: false,
  comparing: false,
  viewImages: {},
  mniT1Volume: null,
  mniT1Loading: false,
  mniT1Promise: null,
  schaeferAtlasVolume: null,
  schaeferAtlasLoading: false,
  schaeferAtlasPromise: null,
  parcelStatVolume: null,
  fallbackStatVolume: null,
  archetypeComposition: null,
  lastLayoutMm: null,
  lastEffectiveDpi: null,
  annotationProjections: new Map(),
  isExporting: false,
  renderTimer: null,
  templateLoadSeq: 0,
};

const renderer = new StudioBrainRenderer({ surfaceBaseUrl: '../surface/' });

const sound = createSoundEngine();
let editor;

let nextHistoryId = 0;

function pushHistory(record) {
  record.id = ++nextHistoryId;
  state.history.push(record);
  if (state.history.length > 50) state.history.shift();
  state.redoStack = [];
  syncHistoryButtons();
  if (companion.lastResult?.entryId && !activeAiRecord()) byId('aiActions').hidden = true;
  return record.id;
}

function saveManualChange(keys) {
  const before = Object.fromEntries(keys.map(key => [key, structuredClone(state.recipe[key])]));
  pushHistory({ type: 'manual', before });
}

function saveBrainStyle() {
  saveManualChange([
    'brainStyle',
    'inflation',
    'material',
    'concavityStrength',
    'parcelBorder',
    'contourEnabled',
    'unthresholded',
    'shadingMode',
    'lightingRig',
    'paperTone',
    'glassOpacity',
    'colormap',
  ]);
}

function saveVectorChange(before) {
  pushHistory({ type: 'vector', before });
}

function saveAnnotations() {
  saveVectorChange({ annotations: structuredClone(state.recipe.annotations) });
}

function initStudioTools() {
  editor = createVectorEditor({
    state,
    sound,
    notify: showToast,
    compose() {
      state.archetypeComposition = null;
      renderAnnotationList();
      composeAndMountSvg();
    },
    record: saveVectorChange,
    undo: () => undoChange(),
    redo: redoChange,
  });
  const soundButton = byId('soundToggleBtn');
  function syncSound() {
    soundButton.setAttribute('aria-pressed', String(sound.enabled));
    soundButton.title = sound.enabled ? '交互音效已开启，点击静音' : '点击开启交互音效';
  }
  syncSound();
  soundButton.addEventListener('click', () => {
    sound.toggle();
    syncSound();
  });

  const grid = byId('brainStyleGrid');
  Object.values(PUBLICATION_PRESETS).forEach((preset, index) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'st-preset-card';
    card.dataset.pubPreset = preset.id;
    card.dataset.brainStyle = preset.brainStyle;
    const head = document.createElement('div');
    head.className = 'st-style-head';
    const dot = document.createElement('i');
    dot.className = 'st-style-dot';
    dot.setAttribute('aria-hidden', 'true');
    dot.style.background = preset.swatch;
    const name = document.createElement('strong');
    name.textContent = preset.name;
    head.append(dot, name);
    const description = document.createElement('span');
    description.textContent = preset.desc;
    card.append(head, description);
    card.addEventListener('click', () => {
      saveBrainStyle();
      const patch = {
        brainStyle: preset.brainStyle,
        material: preset.material,
        inflation: preset.inflation,
        concavityStrength: preset.concavityStrength,
        parcelBorder: preset.parcelBorder,
        contourEnabled: preset.contourEnabled,
        unthresholded: Boolean(preset.unthresholded),
        shadingMode: preset.shadingMode,
        lightingRig: preset.lightingRig,
        paperTone: preset.paperTone,
      };
      if (Number.isFinite(preset.glassOpacity)) {
        patch.glassOpacity = preset.glassOpacity;
      }
      Object.assign(state.recipe, patch);
      reconcileStyleAndMaterial(state.recipe);
      if (state.colormapSource === 'auto') {
        state.recipe.colormap = state.recipe.zeroLock
          ? preset.recommendedColormap
          : preset.recommendedSeqColormap;
      }
      sound.playNetworkGlow(index);
      syncControlsFromRecipe();
      scheduleRender({ updateMorph: true, updateStyle: true });
    });
    grid.append(card);
  });

  byId('reverseColormap').addEventListener('click', () => {
    saveManualChange(['colormapReversed']);
    state.recipe.colormapReversed = !state.recipe.colormapReversed;
    sound.playLensSwitch();
    renderColormapGrid();
    scheduleRender();
  });
  for (const input of document.querySelectorAll('.st-picker input')) {
    bindSlider(input.id, ['customColormap', 'colormap'], () => {
      state.colormapSource = 'user';
      state.recipe.customColormap = pickerColormap();
      state.recipe.colormap = 'custom';
      renderColormapGrid();
      scheduleRender();
    });
  }
}

function pickerColormap() {
  return buildThreeStopCustomColormap(
    byId('colorLow').value,
    byId('colorMid').value,
    byId('colorHigh').value
  );
}

function syncPaletteTools() {
  const { customColormap, colormapReversed, cvdMode } = state.recipe;
  const reverse = byId('reverseColormap');
  reverse.classList.toggle('active', colormapReversed);
  reverse.setAttribute('aria-pressed', String(colormapReversed));
  if (customColormap) {
    const ids = ['colorLow', 'colorMid', 'colorHigh'];
    ids.forEach((id, index) => {
      const rgb = sampleColormap('custom', index / 2, 'none', customColormap);
      byId(id).value = '#' + rgb.map(channel =>
        Math.round(channel * 255).toString(16).padStart(2, '0')
      ).join('');
    });
  }
  const activeCustom = customColormap || pickerColormap();
  byId('customGradient').style.background = colormapCssGradient(
    'custom', cvdMode, activeCustom, colormapReversed
  );
  const auditEl = byId('customCmapAudit');
  if (auditEl && activeCustom?.stops) {
    const audit = auditColormapUniformity(activeCustom.stops, activeCustom.type);
    auditEl.textContent = audit.ok
      ? '✓ Oklab 亮度梯度检验通过（感知均匀）'
      : `⚠ ${audit.warning || '建议增大端点明度反差以保证黑白打印可读性'}`;
  }
}

let toastTimer = null;
function showToast(msg, ms = 2600) {
  const toast = byId('toast');
  toast.textContent = msg;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, ms);
}

function downloadBytes(bytes, filename, mimeType) {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildPhysicalRuler(widthMm, heightMm, fontPt, dpi) {
  if (![widthMm, heightMm].every(value => Number.isFinite(value) && value > 0)) return;
  byId('paperSheet').style.aspectRatio = widthMm + ' / ' + heightMm;
  const font = FONT_FAMILIES[state.recipe.editState.globalFont].name;
  const dimensions = `${widthMm} × ${Number(heightMm.toFixed(1))} mm`;
  byId('rulerMeta').textContent = `${dimensions} · ${dpi} DPI · ${font} ${fontPt} pt`;
  const custom = state.recipe.customLayout || state.recipe.paperWidthMm;
  byId('paperMeta').textContent = (custom ? '' : '默认 ') + dimensions;
  byId('paperWidthInput').value = widthMm;

  const xHost = byId('rulerTicksX');
  xHost.textContent = '';
  for (const mm of physicalRulerTicks(widthMm)) {
    const tick = document.createElement('div');
    const isMajor = mm % 20 === 0 || mm === widthMm;
    tick.className = isMajor ? 'st-tick-x major' : 'st-tick-x';
    tick.style.left = `${(mm / widthMm) * 100}%`;
    if (isMajor && mm < widthMm - 8) {
      const span = document.createElement('span');
      span.textContent = `${mm}`;
      tick.appendChild(span);
    }
    xHost.appendChild(tick);
  }

  const yHost = byId('rulerTicksY');
  yHost.textContent = '';
  for (const mm of physicalRulerTicks(heightMm)) {
    const tick = document.createElement('div');
    const isMajor = mm % 20 === 0;
    tick.className = isMajor ? 'st-tick-y major' : 'st-tick-y';
    tick.style.top = `${(mm / heightMm) * 100}%`;
    yHost.appendChild(tick);
  }

  const frame = byId('artboardFrame');
  frame.style.setProperty('--sheet-ratio', String(widthMm / heightMm));
  frame.classList.toggle('narrow-single', widthMm <= 95);
  frame.classList.toggle('mid-15', widthMm > 95 && widthMm <= 145);
}

function renderColormapGrid() {
  syncPaletteTools();
  const host = byId('colormapGrid');
  host.textContent = '';
  const { colormap, customColormap, cvdMode } = state.recipe;
  const diverging = COLORMAP_LIST.filter(cm => cm.type === 'diverging');
  const sequential = COLORMAP_LIST.filter(cm => cm.type !== 'diverging');
  if (colormap === 'custom' && customColormap) {
    const customEntry = { ...customColormap, id: 'custom' };
    if (customColormap.type === 'sequential') sequential.unshift(customEntry);
    else diverging.unshift(customEntry);
  }

  const groups = [
    { title: '双向 Diverging', items: diverging },
    { title: '单向 Sequential', items: sequential },
  ];

  let flatIndex = 0;
  for (const group of groups) {
    if (!group.items.length) continue;
    const heading = document.createElement('div');
    heading.className = 'st-cmap-group-title';
    heading.textContent = group.title;
    host.appendChild(heading);

    for (const cm of group.items) {
      const index = flatIndex++;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `st-swatch-card${state.recipe.colormap === cm.id ? ' active' : ''}`;
      btn.dataset.cmap = cm.id;

      const bar = document.createElement('div');
      bar.className = 'st-swatch-bar';
      bar.style.background = colormapCssGradient(
        cm.id, cvdMode, customColormap, state.recipe.colormapReversed
      );

      const meta = document.createElement('div');
      meta.className = 'st-swatch-meta';
      const nameEl = document.createElement('span');
      nameEl.textContent = cm.name.replace(/\s*(双向|单向)$/, '');
      const tagEl = document.createElement('small');
      tagEl.textContent = cm.type === 'diverging' ? '双向' : '单向';
      meta.append(nameEl, tagEl);

      btn.append(bar, meta);
      btn.addEventListener('click', () => {
        sound.playNetworkGlow(index);
        saveManualChange(['colormap']);
        state.colormapSource = 'user';
        state.recipe.colormap = cm.id;
        syncControlsFromRecipe();
        scheduleRender({ updateStyle: true });
      });
      host.appendChild(btn);
    }
  }
}

function renderAnnotationList() {
  const host = byId('annotationList');
  host.textContent = '';
  if (!state.recipe.annotations.length) {
    const hint = document.createElement('div');
    hint.className = 'st-hint';
    hint.textContent = '暂无标注。点击画布上任意脑区即可添加。';
    host.appendChild(hint);
    return;
  }

  for (const ann of state.recipe.annotations) {
    const row = document.createElement('div');
    row.className = 'st-ann-item';

    const input = document.createElement('input');
    input.type = 'text';
    input.value = ann.label;
    input.maxLength = 42;
    let editingLabel = false;
    input.addEventListener('blur', () => {
      editingLabel = false;
    });
    input.addEventListener('input', () => {
      if (!editingLabel) saveAnnotations();
      editingLabel = true;
      ann.label = input.value;
      composeAndMountSvg();
    });

    const badge = document.createElement('span');
    badge.className = 'st-ann-view';
    badge.dataset.annotationId = ann.id;
    badge.textContent = ann.viewId;

    const del = document.createElement('button');
    del.type = 'button';
    del.title = '删除标注';
    del.textContent = '×';
    del.addEventListener('click', () => {
      saveAnnotations();
      sound.playDrawerToggle(false);
      state.recipe.annotations = state.recipe.annotations.filter(item => item.id !== ann.id);
      renderAnnotationList();
      composeAndMountSvg();
    });

    row.append(input, badge, del);
    host.appendChild(row);
  }
}

function appendAuditSection(container, heading, items) {
  const titleEl = document.createElement('div');
  const strongEl = document.createElement('strong');
  strongEl.textContent = heading;
  titleEl.appendChild(strongEl);
  container.appendChild(titleEl);

  for (const lineText of items) {
    const itemEl = document.createElement('div');
    itemEl.textContent = lineText;
    container.appendChild(itemEl);
  }
}

function updatePThresholdLabel() {
  const labelEl = byId('pThreshLabel');
  if (!labelEl) return;
  labelEl.textContent = '';
  labelEl.append(document.createTextNode('显著阈值 '));
  const italicEl = document.createElement('i');
  if (state.recipe.pLabelType === 'q') {
    italicEl.textContent = 'q';
    labelEl.append(italicEl, document.createTextNode(' <'));
    return;
  }
  italicEl.textContent = 'p';
  labelEl.append(italicEl);
  const subs = {
    p_fdr: 'FDR',
    p_fwe: 'FWE',
    p_bonf: 'Bonf',
    p_holm: 'Holm',
    p_spin: 'spin',
    p_adj: 'adj',
  };
  if (Object.hasOwn(subs, state.recipe.pLabelType)) {
    const subEl = document.createElement('sub');
    subEl.textContent = subs[state.recipe.pLabelType];
    labelEl.append(subEl);
  }
  labelEl.append(document.createTextNode(' <'));
}

function revealMismatch() {
  byId('workspace').classList.remove('inspector-collapsed');
  document.querySelector('[data-tab="data"]').click();
  byId('dataMismatchBanner').scrollIntoView({ block: 'nearest' });
}

function updateAuditUi() {
  const warning = state.dataMismatchWarning;
  byId('dataMismatchBanner').hidden = !warning;
  if (warning) {
    const { currentName, expectedName } = warning;
    byId('dataMismatchText').textContent =
      '⚠ 仅还原排版样式：当前数据 (' + currentName + ') 与旧图来源 (' +
      expectedName + ') 不一致，请先拖入原始数据';
  }
  const box = byId('matchAuditBox');
  const summary = byId('auditSummary');
  const detailBtn = byId('toggleAuditDetailBtn');
  const detail = byId('auditDetail');
  const topStatus = byId('topStatusText');

  detail.textContent = '';

  if (state.mode === 'nifti' && state.activeVolume) {
    const missingTransform = state.activeVolume.hasValidSpatialTransform === false;
    box.className = 'st-audit st-audit-warn';
    summary.textContent = missingTransform
      ? `⚠ 缺少空间仿射 (${state.activeVolume.name})`
      : `实验性近似投影 (${state.activeVolume.name})`;
    detailBtn.hidden = false;
    detailBtn.textContent = detail.hidden ? '空间说明 ▾' : '收起说明 ▴';
    const notes = [];
    if (missingTransform) {
      notes.push(
        '⚠ 该 NIfTI 文件头中 sform_code 与 qform_code 均为 0（无空间仿射矩阵），当前仅按体素尺寸构造对角原点矩阵，空间坐标可能未与 MNI152 对齐。'
      );
    }
    notes.push(
      `当前直接以 ${state.recipe.templateId} 显示表面 RAS 坐标近似采样 MNI152 体素，未经非线性 Registration Fusion 配准。`,
      '如需期刊级精确定位，建议使用分区统计 CSV 映射或先用 Workbench / neuromaps 投影为原生表面文件。'
    );
    appendAuditSection(detail, '空间配准说明（请核对）：', notes);
    topStatus.textContent = missingTransform
      ? `⚠ NIfTI 缺少 sform/qform · ${state.activeVolume.dims.join('×')}`
      : `实验性 NIfTI 近似投影 · ${state.recipe.templateId} · ${state.activeVolume.dims.join('×')}`;
    byId('csvColumnGroup').hidden = true;
    byId('niftiProjectGroup').hidden = false;
    byId('pThreshRow').hidden = true;
    byId('effThreshRow').hidden = false;
    return;
  }

  byId('csvColumnGroup').hidden = false;
  byId('niftiProjectGroup').hidden = true;

  if (!state.csvMapping) return;
  const { stats, unmatchedRows, nanRows, invalidPRows, duplicateIds, hasPValues } =
    state.csvMapping;
  byId('pThreshRow').hidden = !hasPValues;
  byId('effThreshRow').hidden = hasPValues;
  updatePThresholdLabel();

  const hasIssues =
    stats.unmatchedCount > 0 ||
    stats.nanCount > 0 ||
    stats.invalidPCount > 0 ||
    stats.duplicateCount > 0 ||
    stats.coveragePct < 100;

  byId('csvColumnsDetails').open = hasIssues || Boolean(warning);
  box.className = hasIssues ? 'st-audit st-audit-warn' : 'st-audit st-audit-ok';
  const prefix = hasIssues ? '请核验 · ' : '';
  summary.textContent =
    `${prefix}已匹配 ${stats.matchedCount} / ${stats.totalRegions} 脑区 (${stats.coveragePct}%)`;
  topStatus.textContent =
    `Schaefer 100 · ${stats.matchedCount}/${stats.totalRegions} 脑区${hasIssues ? ' (有异常项)' : ''}`;

  if (hasIssues) {
    detailBtn.hidden = false;
    detailBtn.textContent = detail.hidden ? '查看异常 ▾' : '收起异常 ▴';
    if (unmatchedRows.length) {
      appendAuditSection(
        detail,
        `未识别脑区 (${unmatchedRows.length} 行):`,
        unmatchedRows.slice(0, 12).map(row => `• 第 ${row.rowIndex} 行: "${row.rawName}"`)
      );
    }
    if (nanRows.length) {
      appendAuditSection(
        detail,
        `主统计量缺失/NaN (${nanRows.length} 行):`,
        nanRows.slice(0, 12).map(row => `• 第 ${row.rowIndex} 行: "${row.rawName}"`)
      );
    }
    if (invalidPRows.length) {
      appendAuditSection(
        detail,
        `缺失或非法 p 值 (${invalidPRows.length} 行，已排除显著性):`,
        invalidPRows.slice(0, 12).map(row => `• 第 ${row.rowIndex} 行: "${row.rawName}" (p="${row.rawP}")`)
      );
    }
    if (duplicateIds.length) {
      appendAuditSection(
        detail,
        `重复脑区 ID (${duplicateIds.length} 行，已整行按后出现记录覆盖):`,
        duplicateIds.slice(0, 12).map(row => `• 第 ${row.rowIndex} 行: "${row.rawName}" (ID ${row.regionId})`)
      );
    }
  } else {
    detailBtn.hidden = true;
    detail.hidden = true;
  }
}

function populateCsvColumnSelectors(mapping) {
  const { headers, regionCol, effectCol, pCol } = mapping.columns;
  const fill = (selectId, opts, selected, includeNone = false) => {
    const select = byId(selectId);
    select.textContent = '';
    if (includeNone) {
      const noneOpt = document.createElement('option');
      noneOpt.value = '';
      noneOpt.textContent = '（无 p 值列，按数值绝对值判定）';
      select.appendChild(noneOpt);
    }
    for (const header of opts) {
      const opt = document.createElement('option');
      opt.value = header;
      opt.textContent = header;
      if (header === selected) opt.selected = true;
      select.appendChild(opt);
    }
    if (includeNone && !selected) select.value = '';
  };

  fill('colRegionSelect', headers, regionCol, false);
  fill('colEffectSelect', headers, effectCol, false);
  fill('colPSelect', headers, pCol || '', true);
}

function setTrustedSvgHtml(container, svgMarkup) {
  if (!container) return;
  const doc = new DOMParser().parseFromString(svgMarkup, 'image/svg+xml');
  if (doc.documentElement && doc.documentElement.localName === 'svg') {
    container.replaceChildren(document.importNode(doc.documentElement, true));
  }
}

const ARCHETYPE_AUTO_TITLES = Object.freeze({
  cortical_3d: 'Cortical Effect Size Map',
  cortical_flatmap: 'Cortical Unfolded Flatmap',
  slice_montage: 'MNI152 Statistical Slice Mosaic',
  glass_mip_2d: '2D Orthographic Glass Brain',
});

const PANEL_TITLES = Object.freeze({
  layout: '版式设置',
  style: '科研配色',
  data: '数据与图层',
  annotate: '文字与标注',
});

function rebuildParcelStatVolume() {
  if (
    state.mode !== 'csv' ||
    !state.schaeferAtlasVolume ||
    state.overlayData?.type !== 'parcel'
  ) {
    state.parcelStatVolume = null;
    return;
  }
  state.parcelStatVolume = buildParcelStatVolume(
    state.schaeferAtlasVolume,
    state.overlayData.effectById,
    state.overlayData.statById,
    Boolean(state.overlayData.hasPValues)
  );
}

function ensureSchaeferAtlasVolume() {
  if (state.schaeferAtlasVolume) {
    rebuildParcelStatVolume();
    return Promise.resolve(true);
  }
  if (state.schaeferAtlasPromise) return state.schaeferAtlasPromise;
  state.schaeferAtlasLoading = true;
  state.schaeferAtlasPromise = (async () => {
    try {
      const url = new URL('../demo/Schaefer100_2mm.nii.gz', window.location.href).href;
      const response = await fetch(url);
      if (!response.ok) return false;
      const bytes = new Uint8Array(await response.arrayBuffer());
      state.schaeferAtlasVolume = parseContinuousNifti(bytes, 'Schaefer100_2mm.nii.gz');
      rebuildParcelStatVolume();
      if (
        state.recipe.archetype === 'slice_montage' ||
        state.recipe.archetype === 'glass_mip_2d'
      ) {
        state.archetypeComposition = null;
        renderScene({ updateStyle: false });
      }
      return true;
    } catch {
      return false;
    } finally {
      state.schaeferAtlasLoading = false;
      if (!state.schaeferAtlasVolume) state.schaeferAtlasPromise = null;
    }
  })();
  return state.schaeferAtlasPromise;
}

function ensureMniT1Volume() {
  if (state.mniT1Volume) return Promise.resolve(true);
  if (state.mniT1Promise) return state.mniT1Promise;
  state.mniT1Loading = true;
  state.mniT1Promise = (async () => {
    try {
      const url = new URL('../underlay/mni152-t1w-1.5mm.nii.gz', window.location.href).href;
      const response = await fetch(url);
      if (!response.ok) return false;
      const bytes = new Uint8Array(await response.arrayBuffer());
      const vol = parseContinuousNifti(bytes, 'MNI152_T1w_1.5mm.nii.gz');
      let maxVal = 0;
      for (let i = 0; i < vol.data.length; i++) {
        if (vol.data[i] > maxVal) maxVal = vol.data[i];
      }
      vol.maxVal = maxVal || 255;
      state.mniT1Volume = vol;
      if (state.recipe.archetype === 'slice_montage') {
        state.archetypeComposition = null;
        renderScene({ updateStyle: false });
      }
      return true;
    } catch {
      return false;
    } finally {
      state.mniT1Loading = false;
      if (!state.mniT1Volume) state.mniT1Promise = null;
    }
  })();
  return state.mniT1Promise;
}

async function ensureArchetypeAssets(archetypeId) {
  if (archetypeId === 'slice_montage') {
    const tasks = [ensureMniT1Volume()];
    if (state.mode === 'csv') tasks.push(ensureSchaeferAtlasVolume());
    await Promise.all(tasks);
  } else if (archetypeId === 'glass_mip_2d') {
    if (state.mode === 'csv') await ensureSchaeferAtlasVolume();
  }
}

function renderArchetypePillStrip() {
  const host = byId('archetypePillStrip');
  if (!host) return;
  host.textContent = '';
  for (const item of ARCHETYPE_LIST) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'st-archetype-tab';
    btn.dataset.archetypeOption = item.id;
    btn.setAttribute('role', 'tab');
    btn.title = `${item.name} · ${item.desc}`;
    btn.textContent = item.pillLabel || item.name;
    btn.addEventListener('click', () => selectArchetype(item.id));
    host.append(btn);
  }
}

async function selectArchetype(archetypeId) {
  const spec = getArchetype(archetypeId);
  if (!spec) return;
  if (state.recipe.archetype !== archetypeId) {
    saveManualChange(['archetype', 'title']);
    state.recipe.archetype = archetypeId;
    if (state.titleSource === 'auto' && ARCHETYPE_AUTO_TITLES[archetypeId]) {
      state.recipe.title = ARCHETYPE_AUTO_TITLES[archetypeId];
    }
    sound.playLensSwitch();
  }
  if (archetypeId === 'cortical_flatmap' && !renderer.hasCutSeamFlatmap()) {
    const columns = currentCsvColumns();
    const switched = await switchTemplateSafely('fsLR32k', () => {
      reanchorViews(state.recipe, state.recipe.customViews, true);
      if (state.mode === 'nifti' && state.activeVolume) {
        applyContinuousVolume(state.activeVolume, { autoRange: false });
      } else if (state.mode === 'csv' && state.rawCsvText) {
        applyCsvText(state.rawCsvText, {
          autoRange: false,
          keepTitle: true,
          columns,
          preservePLabelType: true,
        });
      } else {
        renderScene({ updateMorph: true, updateStyle: true });
      }
    });
    if (switched) {
      showToast('皮层展开图基于真实 HCP 切缝平坦网格，已自动切换至 fs_LR 32k 模板。', 3200);
    }
    return;
  }
  state.archetypeComposition = null;
  syncControlsFromRecipe();
  renderScene({ updateStyle: true });
  await ensureArchetypeAssets(archetypeId);
}

function syncArchetypeUi(recipe) {
  const id = recipe.archetype || 'cortical_3d';
  const spec = getArchetype(id) || getArchetype('cortical_3d');
  document.body.dataset.archetype = id;

  const infoBadge = byId('activeArchetypeBadge');
  if (infoBadge) infoBadge.textContent = spec.outputKind === 'pure-svg' ? 'Pure SVG' : 'Hybrid SVG';

  for (const tab of document.querySelectorAll('[data-archetype-option]')) {
    const active = tab.dataset.archetypeOption === id;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  }

  const is3d = id === 'cortical_3d';
  const isFlat = id === 'cortical_flatmap';
  const isSlice = id === 'slice_montage';
  const isGlassMip = id === 'glass_mip_2d';

  const toggleEl = (elId, show) => {
    const el = byId(elId);
    if (el) el.hidden = !show;
  };

  toggleEl('cortical3dLayoutSection', is3d);
  toggleEl('cortical3dStyleSection', is3d);
  toggleEl('flatmapLayoutSection', isFlat);
  toggleEl('sliceLayoutSection', isSlice);
  toggleEl('glassMipLayoutSection', isGlassMip);
  toggleEl('hemiTemplateSection', is3d || isFlat);
  toggleEl('materialDisclosure', is3d || isFlat);
  toggleEl('dualCodingCard', true);
  toggleEl('annotationsCard', is3d);

  const bordersToggle = byId('flatmapBordersToggle');
  if (bordersToggle) bordersToggle.checked = recipe.flatmapShowBorders !== false;

  const sliceSlider = byId('sliceCountSlider');
  if (sliceSlider) {
    sliceSlider.value = String(recipe.sliceCount || 6);
    byId('sliceCountVal').textContent = `${recipe.sliceCount || 6} 片`;
  }
  for (const btn of document.querySelectorAll('[data-slice-orient]')) {
    btn.classList.toggle('active', btn.dataset.sliceOrient === (recipe.sliceOrientation || 'axial'));
  }
  for (const btn of document.querySelectorAll('[data-mip-mode]')) {
    btn.classList.toggle('active', btn.dataset.mipMode === (recipe.glassMipMode || 'lyrz'));
  }
  const pSelect = byId('pLabelTypeSelect');
  if (pSelect) pSelect.value = recipe.pLabelType || 'p_fdr';
}

function syncLayoutControls(recipe) {
  syncArchetypeUi(recipe);
  byId('singleViewPicker').hidden = recipe.presetId !== 'single';
  for (const button of document.querySelectorAll('[data-angle]')) {
    button.setAttribute('aria-pressed', String(button.dataset.angle === recipe.singleViewId));
  }
  for (const button of document.querySelectorAll('[data-width]')) {
    const value = String(recipe.paperWidthMm ?? '');
    const active = !recipe.customLayout && button.dataset.width === value;
    button.setAttribute('aria-pressed', String(active));
  }
  byId('viewSpacingSlider').value = recipe.viewSpacing;
  byId('viewSpacingVal').textContent = recipe.viewSpacing.toFixed(1) + ' mm';
  const glass = recipe.material === 'glass' || recipe.brainStyle === 'glass_brain';
  byId('glassOpacityWrap').hidden = !glass;
  byId('glassOpacitySlider').value = Math.round(recipe.glassOpacity * 100);
  byId('glassOpacityVal').textContent = byId('glassOpacitySlider').value + '%';
  const hemisphere = { both: '双侧', left: '仅左', right: '仅右' }[recipe.hemisphereFilter];
  const template = recipe.templateId === 'fsLR32k' ? 'fs_LR 32k' : 'fsaverage5';
  byId('hemiMeta').textContent = hemisphere + ' · ' + template;
  byId('showLateralityToggle').checked = recipe.showLaterality;
  byId('showSurfaceOverlayToggle').checked = recipe.showSurfaceOverlay;
  byId('globalFontSelect').value = recipe.editState.globalFont;
  byId('fontMeta').textContent = FONT_FAMILIES[recipe.editState.globalFont].name;
}

const connectomeFields = {
  connectomeEnabledToggle: 'enabled',
  sideViewScope: 'sideViewScope',
  edgeThresholdMode: 'edgeThresholdMode',
  nodeScaleSlider: 'nodeScale',
  nodeColorMode: 'nodeColorMode',
  nodeColorInput: 'nodeColor',
  edgeThicknessSlider: 'edgeThickness',
  edgeColorMode: 'edgeColorMode',
  edgePosColorInput: 'posColor',
  edgeNegColorInput: 'negColor',
  edgeDashedNegToggle: 'edgeDashedNeg',
  connectomeLabelsToggle: 'showLabels',
  showConnectomeLegToggle: 'showLegend',
};

function syncConnectomeControls() {
  const { connectome, brainStyle } = state.recipe;
  const data = state.connectomeData;
  byId('connectomeEmpty').hidden = Boolean(data);
  byId('connectomeActiveBody').hidden = !data;
  byId('connectomeStyleGroup').hidden = !data;
  byId('glassHint').hidden = brainStyle === 'glass_brain';
  for (const [id, key] of Object.entries(connectomeFields)) {
    const input = byId(id);
    if (input.type === 'checkbox') input.checked = connectome[key];
    else input.value = connectome[key];
  }
  if (!data) {
    state.connectomeSelection = null;
    return;
  }
  byId('nodeScaleVal').textContent = connectome.nodeScale.toFixed(1) + '×';
  byId('edgeThicknessVal').textContent = connectome.edgeThickness.toFixed(1) + '×';
  byId('nodeColorInput').hidden = connectome.nodeColorMode !== 'uniform';
  byId('edgeNegColorInput').hidden = connectome.edgeColorMode === 'uniform';
  state.connectomeSelection = filterConnectomeForView(data, connectome);
  const { visibleEdges } = state.connectomeSelection;
  updateConnectomeSummary();
  const threshold = byId('edgeThresholdSlider');
  const percent = connectome.edgeThresholdMode === 'topPct';
  threshold.min = percent ? 1 : 0;
  threshold.max = percent ? 100 : Math.max(data.maxWeight, connectome.edgeThreshold, 0.01);
  threshold.step = percent ? '1' : 'any';
  threshold.value = percent ? connectome.edgeTopPct : connectome.edgeThreshold;
  const value = percent ? threshold.value + '%' : Number(threshold.value).toPrecision(3);
  byId('edgeThresholdVal').textContent = `${value} · ${visibleEdges.length}/${data.edges.length} 条`;
}

function updateConnectomeSummary() {
  const data = state.connectomeData;
  if (!data || !state.connectomeSelection) return;
  const { posCount, negCount, visibleEdges, truncatedEdges } = state.connectomeSelection;
  const summary = byId('connectomeSummary');
  const issues = [];
  const { nodeStats, edgeStats } = data;
  if (nodeStats.skippedCount) issues.push('跳过节点 ' + nodeStats.skippedCount);
  if (edgeStats?.skippedEndpoints) issues.push('端点缺失，跳过边 ' + edgeStats.skippedEndpoints);
  if (truncatedEdges) issues.push('按绝对权重截去 ' + truncatedEdges + ' 条边');
  if (renderer.connectomeStats?.dashedFallback) issues.push('密集视图的负边改用实线');
  if (edgeStats?.ignoredNan) issues.push('无效权重 ' + edgeStats.ignoredNan);
  if (edgeStats?.ignoredDiag) issues.push('忽略自连接 ' + edgeStats.ignoredDiag);
  if (edgeStats?.asymmetric) issues.push('非对称矩阵取绝对值较大项');
  summary.className = issues.length ? 'st-audit st-audit-warn' : 'st-audit st-audit-ok';
  summary.title = [data.nodeSourceName, data.edgeSourceName].filter(Boolean).join(' · ');
  summary.textContent = [
    `${data.nodes.length} 节点 · ${visibleEdges.length} 条边 (正 ${posCount} / 负 ${negCount})`,
    ...issues,
  ].join(' · ');
  if (!state.recipe.showSurfaceOverlay) {
    const enabled = state.recipe.connectome.enabled;
    byId('topStatusText').textContent = enabled ? summary.textContent : '图层已隐藏';
  }
}

function syncControlsFromRecipe({ vectorOnly = false } = {}) {
  if (vectorOnly) {
    renderAnnotationList();
    return;
  }
  syncLayoutControls(state.recipe);
  syncConnectomeControls();
  const recipe = state.recipe;
  document.body.dataset.stageBg = recipe.stageBg || 'porcelain';
  for (const card of document.querySelectorAll('#brainStyleGrid [data-pub-preset]')) {
    const preset = PUBLICATION_PRESETS[card.dataset.pubPreset];
    const active = Boolean(
      preset &&
      preset.brainStyle === recipe.brainStyle &&
      preset.lightingRig === recipe.lightingRig &&
      preset.shadingMode === recipe.shadingMode &&
      preset.material === recipe.material &&
      preset.parcelBorder === recipe.parcelBorder &&
      Boolean(preset.unthresholded) === Boolean(recipe.unthresholded) &&
      preset.paperTone === recipe.paperTone
    );
    card.classList.toggle('active', active);
    card.setAttribute('aria-pressed', String(active));
  }
  const activeBorderStyle = recipe.parcelBorder === 'hairline'
    ? 'hairline'
    : recipe.contourEnabled
      ? 'sig_contour'
      : 'none';
  document.querySelectorAll('#borderStyleSeg button').forEach(btn => {
    const active = btn.dataset.borderStyle === activeBorderStyle;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  document.querySelectorAll('#shadingModeSeg button').forEach(btn => {
    const active = btn.dataset.shadingMode === (recipe.shadingMode || 'smooth');
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  const activePaperTone = Object.hasOwn(PAPER_THEMES, recipe.paperTone)
    ? recipe.paperTone
    : 'white';
  document.querySelectorAll('#paperToneSeg button').forEach(btn => {
    const active = btn.dataset.paperTone === activePaperTone;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  const lightingRigSelect = byId('lightingRigSelect');
  if (lightingRigSelect) {
    lightingRigSelect.value = recipe.lightingRig || 'gallery_softbox';
  }
  const paperSheet = byId('paperSheet');
  if (paperSheet) {
    paperSheet.dataset.paperTone = activePaperTone;
  }
  const custom = [];
  if (recipe.customLayout) {
    const { widthMm, heightMm, fontPt } = recipe.customLayout;
    custom.push(`${widthMm} × ${heightMm} mm · ${fontPt} pt`);
  }
  if (recipe.customViews.length) custom.push(`${recipe.customViews.length} 个自定义视角`);
  byId('customLayoutBanner').hidden = !custom.length;
  byId('customLayoutInfo').textContent = custom.join(' · ');
  refreshAiPreview();
  byId('inflationSlider').value = String(Math.round(recipe.inflation * 100));
  byId('inflationVal').textContent = `${Math.round(recipe.inflation * 100)}%`;
  byId('cvdSelect').value = recipe.cvdMode;

  document.querySelectorAll('.st-hud-seg button').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.stageBg === recipe.stageBg);
  });
  document.querySelectorAll('#presetCardList .st-preset-card').forEach(card => {
    const preset = LEGACY_PRESET_ALIASES[recipe.presetId] ?? recipe.presetId;
    const selected = !recipe.customLayout && card.dataset.preset === preset;
    card.setAttribute('aria-pressed', String(selected));
    card.classList.toggle('active', selected);
  });
  document.querySelectorAll('#hemiSeg button').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.hemi === recipe.hemisphereFilter);
  });
  document.querySelectorAll('#materialSeg button').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.mat === recipe.material);
  });
  document.querySelectorAll('#dpiSeg button').forEach(btn => {
    btn.classList.toggle('active', Number(btn.dataset.dpi) === recipe.exportDpi);
  });

  byId('templateSelect').value = recipe.templateId;
  byId('projectionModeSelect').value = recipe.projectionMode;
  byId('panelTagInput').value = recipe.panelTag;
  byId('metricSymInput').value = recipe.metricSymbol;
  byId('titleInput').value = recipe.title;
  byId('metricLabelInput').value = recipe.metricLabel;
  const unthreshEl = byId('unthresholdedToggle');
  if (unthreshEl) unthreshEl.checked = Boolean(recipe.unthresholded);
  byId('dualCodingToggle').checked = recipe.dualCoding;
  byId('dualCodingToggle').disabled = Boolean(recipe.unthresholded);
  byId('contourToggle').checked = recipe.contourEnabled;
  byId('pThreshInput').value = String(recipe.pThreshold);
  byId('effThreshInput').value = String(recipe.effectThreshold);
  byId('zeroLockToggle').checked = recipe.zeroLock;
  byId('vminInput').value = String(recipe.vmin);
  byId('vmaxInput').value = String(recipe.vmax);
  byId('aoSlider').value = String(Math.round(recipe.concavityStrength * 100));
  byId('aoVal').textContent = `${Math.round(recipe.concavityStrength * 100)}%`;
  byId('showOrientToggle').checked = recipe.showOrientation;
  byId('showCbarToggle').checked = recipe.showColorbar;
  byId('showDualLegToggle').checked = recipe.showDualLegend;
  byId('transparentBgToggle').checked = recipe.transparentBg;

  updatePThresholdLabel();
  renderColormapGrid();
  renderAnnotationList();
}

function projectAnnotationsForRecipe(recipe) {
  const map = new Map();
  const cache = state.annotationProjections;
  for (const ann of recipe.annotations) {
    if (!ann.hemi || !Number.isInteger(ann.vertexIndex)) continue;
    // Text and offset edits never change the underlying 3D anchor.
    const key = JSON.stringify([ann.viewId, ann.hemi, ann.vertexIndex, ann.regionId]);
    if (!cache.has(key)) {
      cache.set(key, renderer.projectAnnotationForView(ann, ann.viewId, {
        customViews: recipe.customViews,
      }));
    }
    const projected = cache.get(key);
    if (projected) map.set(ann.id, projected);
  }
  return map;
}

function legendColor(hex, mode) {
  const [r, g, b] = hex.slice(1).match(/../g).map(pair => parseInt(pair, 16) / 255);
  return '#' + applyCvdRgb(r, g, b, mode)
    .map(channel => Math.round(channel * 255).toString(16).padStart(2, '0'))
    .join('');
}

function buildConnectomeLegend(recipe) {
  const data = state.connectomeData;
  const settings = recipe.connectome;
  if (!data || !settings.enabled || !settings.showLegend) return null;
  const scopes = new Set();
  for (const spec of getRecipeViews(recipe)) {
    if (recipe.editState.hiddenElements.includes('view:' + spec.id)) continue;
    scopes.add(renderer.effectiveViewHemi(spec));
  }
  const filtered = [...scopes].map(scope => renderer.connectomeSelection(scope)).filter(Boolean);
  const negativeViews = filtered.filter(view => view.negCount > 0);
  const moduleIds = new Set(filtered.flatMap(view => view.moduleIds));
  const modules = [...moduleIds].sort((a, b) => a - b).map(id => ({
    id,
    name: data.moduleNames?.[id] ?? 'M' + id,
    color: legendColor(getModuleColor(id), recipe.cvdMode),
  }));
  if (settings.nodeColorMode === 'uniform' && modules.length) {
    modules.splice(0, modules.length, {
      name: 'Nodes', color: legendColor(settings.nodeColor, recipe.cvdMode),
    });
  }
  return {
    modules,
    hasPos: filtered.some(view => view.posCount > 0),
    hasNeg: negativeViews.length > 0,
    posColor: legendColor(settings.posColor, recipe.cvdMode),
    negColor: legendColor(settings.negColor, recipe.cvdMode),
    edgeDashedNeg: settings.edgeDashedNeg && negativeViews.some(view => !view.dashedFallback),
    solidFallback: negativeViews.some(view => view.dashedFallback),
    edgeColorMode: settings.edgeColorMode,
  };
}

function composeFigure(recipe, images, layout, isPreview) {
  const projectedAnnotations = projectAnnotationsForRecipe(recipe);
  const projectedNodesByView = new Map();
  if (recipe.connectome.enabled && recipe.connectome.showLabels) {
    for (const id of layout.viewIds) {
      projectedNodesByView.set(id, renderer.projectConnectomeNodesToView(id, recipe));
    }
  }
  const svg = buildHybridSvg(recipe, images, {
    hasPValues: Boolean(state.overlayData?.hasPValues),
    projectedAnnotations,
    viewMetrics: state.viewMetrics,
    connectomeLegend: buildConnectomeLegend(recipe),
    projectedNodesByView,
    isPreview,
  });
  return { svg, projectedAnnotations };
}

function prepareViews(recipe, { updateMorph, updateStyle, updateConnectome }) {
  state.annotationProjections.clear();
  if (updateMorph) renderer.applyMorph(recipe.inflation, recipe.brainStyle);
  if (updateStyle || updateMorph) renderer.applyOverlayAndStyle(state.overlayData, recipe);
  if (updateConnectome || updateStyle || updateMorph) {
    renderer.applyConnectome(state.connectomeData, recipe);
  }
  const ids = getRecipeViews(recipe).map(spec => spec.id);
  state.viewMetrics = renderer.getViewMetrics(ids, recipe);
  return ids;
}

function archetypeLayoutSignature(recipe) {
  const edits = recipe.editState ?? {};
  const texts = edits.textOverrides ?? {};
  const title = texts['header:title'] ?? recipe.title;
  const panelTag = texts['header:panelTag'] ?? recipe.panelTag;
  const hidden = Array.isArray(edits.hiddenElements) ? edits.hiddenElements.join(',') : '';
  return [
    recipe.archetype,
    recipe.paperWidthMm ?? '',
    recipe.customLayout ? JSON.stringify(recipe.customLayout) : '',
    title ? '1' : '0',
    panelTag ? '1' : '0',
    edits.colorbarOrientation ?? 'horizontal',
    hidden,
    recipe.showColorbar ? '1' : '0',
    recipe.showDualLegend ? '1' : '0',
    recipe.showOrientation ? '1' : '0',
    recipe.showSurfaceOverlay ? '1' : '0',
    recipe.dualCoding ? '1' : '0',
    recipe.unthresholded ? '1' : '0',
    recipe.contourEnabled ? '1' : '0',
    recipe.paperTone ?? 'white',
    recipe.connectome?.enabled ? '1' : '0',
    recipe.connectome?.showLegend ? '1' : '0',
  ].join('|');
}

function composeAndMountSvg() {
  const is3d = !state.recipe.archetype || state.recipe.archetype === 'cortical_3d';
  let layout;
  let svg;
  let projected = new Map();

  if (is3d) {
    layout = computeJournalLayout(state.recipe, state.viewMetrics);
    const composed = composeFigure(state.recipe, state.viewImages, layout, true);
    svg = composed.svg;
    projected = composed.projectedAnnotations;
  } else {
    const sig = archetypeLayoutSignature(state.recipe);
    if (state.archetypeComposition && state.archetypeComposition._layoutSig !== sig) {
      state.archetypeComposition = null;
    }
    const comp = state.archetypeComposition
      || buildArchetypeComposition(state.recipe, state, renderer, { isExport: false });
    if (!comp) return;
    comp._layoutSig = sig;
    state.archetypeComposition = comp;
    layout = comp.layout;
    svg = buildHybridSvg(state.recipe, {}, {
      hasPValues: comp.hasPValues,
      connectomeLegend: comp.connectomeLegend,
      archetypeContent: comp.archetypeContent,
      isPreview: true,
    });
  }

  state.lastLayoutMm = { widthMm: layout.widthMm, heightMm: layout.heightMm };
  buildPhysicalRuler(
    layout.widthMm,
    layout.heightMm,
    layout.fontPt,
    state.recipe.exportDpi
  );
  const paperSheet = byId('paperSheet');
  if (paperSheet) {
    paperSheet.dataset.paperTone = Object.hasOwn(PAPER_THEMES, state.recipe.paperTone)
      ? state.recipe.paperTone
      : 'white';
  }

  let root;
  try {
    root = parseStudioSvg(svg);
  } catch (error) {
    byId('paperLoading').hidden = true;
    showToast(error.message + ' 已保留上一次有效预览。', 4000);
    return;
  }
  editor.cancelDrag();
  byId('svgHost').replaceChildren(document.importNode(root, true));
  const badges = byId('annotationList').querySelectorAll('[data-annotation-id]');
  for (const badge of badges) {
    const ann = state.recipe.annotations.find(item => item.id === badge.dataset.annotationId);
    if (!ann) continue;
    const hidden = ann.hemi && Number.isInteger(ann.vertexIndex) && !projected.has(ann.id);
    badge.textContent = ann.viewId + (hidden ? ' · 此视角被遮挡' : '');
  }
  editor.updateSelection();
  refreshAiPreview();
  byId('paperLoading').hidden = !state.isSwitchingTemplate;
}

// Keep the preview XML small. Repeated vector edits reuse the same decoded view
// images while exported documents still embed their own high-resolution PNGs.
function previewImageUrls(images) {
  const urls = {};
  for (const [id, dataUrl] of Object.entries(images)) {
    const encoded = dataUrl.slice(dataUrl.indexOf(',') + 1);
    const bytes = Uint8Array.fromBase64
      ? Uint8Array.fromBase64(encoded)
      : Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
    urls[id] = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
  }
  return urls;
}

function renderScene(options = {}) {
  const archetypeId = state.recipe.archetype || 'cortical_3d';
  const needsMesh = archetypeId === 'cortical_3d' || archetypeId === 'cortical_flatmap';
  if (needsMesh && !renderer.getActiveTemplate()) return;
  clearTimeout(state.renderTimer);
  const updates = { ...state.pendingRender, ...options };
  state.pendingRender = {};

  if (archetypeId === 'cortical_3d') {
    state.archetypeComposition = null;
    const ids = prepareViews(state.recipe, updates);
    const previous = state.viewImages;
    const previewMaxPx = Math.min(
      1280,
      Math.max(960, Math.round(760 * (window.devicePixelRatio || 1)))
    );
    state.viewImages = previewImageUrls(
      renderer.renderViews(ids, state.recipe, {
        widthPx: previewMaxPx,
        heightPx: previewMaxPx,
        maxPixels: previewMaxPx,
      })
    );
    updateConnectomeSummary();
    composeAndMountSvg();
    // Defer revoking previous blob URLs so any in-flight browser SVG <image> decode finishes cleanly.
    const staleUrls = Object.values(previous);
    if (staleUrls.length) {
      setTimeout(() => {
        for (const url of staleUrls) URL.revokeObjectURL(url);
      }, 1500);
    }
    return;
  }

  if (needsMesh) {
    if (updates.updateMorph) renderer.applyMorph(state.recipe.inflation, state.recipe.brainStyle);
    if (updates.updateStyle || updates.updateMorph) {
      renderer.applyOverlayAndStyle(state.overlayData, state.recipe);
    }
  }
  state.archetypeComposition = buildArchetypeComposition(
    state.recipe,
    state,
    renderer,
    { isExport: false }
  );
  updateConnectomeSummary();
  composeAndMountSvg();
}

function scheduleRender(options = { updateStyle: true }) {
  Object.assign(state.pendingRender, options);
  clearTimeout(state.renderTimer);
  state.renderTimer = setTimeout(() => renderScene(), 20);
}

function currentDataIdentity() {
  const identity = {
    mode: state.mode,
    sourceName: state.sourceName,
    contentHash: state.dataContentHash,
    isDemo: state.isDemoData,
  };
  const data = state.connectomeData;
  if (state.recipe.connectome.enabled && data) {
    identity.connectomeNodes = {
      sourceName: data.nodeSourceName,
      contentHash: data.nodeContentHash,
      count: data.nodes.length,
      isDemo: data.nodeIsDemo,
    };
    if (data.edgeSource) {
      identity.connectomeEdges = {
        sourceName: data.edgeSourceName,
        contentHash: data.edgeContentHash,
        count: data.edges.length,
        isDemo: data.edgeIsDemo,
      };
    }
  }
  return sanitizeDataIdentity(identity);
}

function updateDataIdentity() {
  const current = currentDataIdentity();
  const surfaceVisible = state.recipe.showSurfaceOverlay;
  state.dataMismatchWarning = dataMismatch(state.expectedIdentity, current, { surfaceVisible });
  if (!state.dataMismatchWarning) state.expectedIdentity = null;
  if (!surfaceVisible && current.connectomeNodes) {
    // A glass-only figure should be reproducible without the hidden CSV or volume.
    const { connectomeNodes, connectomeEdges } = current;
    state.recipe.dataIdentity = state.expectedIdentity ?? sanitizeDataIdentity({
      connectomeNodes, connectomeEdges,
    });
    return;
  }
  if (state.mode === 'csv' && state.csvMapping) {
    const { regionCol, effectCol, pCol } = state.csvMapping.columns;
    Object.assign(current, { regionCol, effectCol, pCol: pCol || '' });
  }
  // Keep the expected source in saved recipes until the user accepts a mismatch.
  state.recipe.dataIdentity = state.expectedIdentity ?? current;
}

function csvColumnsFromIdentity(identity) {
  if (identity?.mode !== 'csv' || !identity.regionCol) return currentCsvColumns();
  const { regionCol, effectCol, pCol } = identity;
  return { regionCol, effectCol, pCol: pCol || null };
}

function matchesExpectedSurface(current) {
  const expected = state.expectedIdentity;
  if (!expected?.mode) return false;
  // Restore the original columns even if the graph files are still pending.
  const { mode, sourceName, contentHash, isDemo } = expected;
  return !dataMismatch({ mode, sourceName, contentHash, isDemo }, current);
}

function setDatasetLabels({ title, metricLabel, metricSymbol }) {
  if (state.titleSource === 'auto') state.recipe.title = title;
  if (state.metricLabelSource === 'auto') state.recipe.metricLabel = metricLabel;
  if (state.metricSymbolSource === 'auto') state.recipe.metricSymbol = metricSymbol;
}

function applyCsvText(rawText, {
  autoRange = true,
  keepTitle = false,
  preservePLabelType = false,
  fixedRange = null,
  columns,
  demoLabels,
  sourceName = state.sourceName,
  isDemo = state.isDemoData,
} = {}) {
  const tpl = renderer.getActiveTemplate();
  if (!tpl) return;
  const contentHash = fingerprintData(rawText);
  const current = sanitizeDataIdentity({ mode: 'csv', sourceName, contentHash, isDemo });
  if (state.expectedIdentity) {
    if (matchesExpectedSurface(current)) {
      columns = csvColumnsFromIdentity(state.expectedIdentity);
    }
    // Trying another file must not overwrite the imported scale while the guard is pending.
    autoRange = false;
    keepTitle = true;
    fixedRange = null;
  }
  const parsed = parseDelimitedTable(rawText);
  const mapping = mapTableToParcels(parsed, tpl.regions, columns);

  state.mode = 'csv';
  state.sourceName = sourceName;
  state.dataContentHash = contentHash;
  state.isDemoData = isDemo;
  state.rawCsvText = rawText;
  state.parsedTable = parsed;
  state.csvMapping = mapping;
  state.activeVolume = null;
  resetAiResults();
  state.overlayData = {
    type: 'parcel',
    effectById: mapping.effectById,
    statById: mapping.statById,
    hasPValues: mapping.hasPValues,
  };
  rebuildParcelStatVolume();

  if (!preservePLabelType) {
    state.recipe.pLabelType = mapping.columns.pLabelType || 'p';
  }
  if (Array.isArray(fixedRange) && fixedRange.length === 2) {
    state.recipe.vmin = fixedRange[0];
    state.recipe.vmax = fixedRange[1];
    state.recipe.zeroLock = fixedRange[0] < 0 && fixedRange[1] > 0;
    state.recipe.statType = mapping.hasPValues ? 'pvalue' : 'magnitude';
  } else if (autoRange) {
    state.recipe.vmin = mapping.stats.suggestedVmin;
    state.recipe.vmax = mapping.stats.suggestedVmax;
    state.recipe.zeroLock = mapping.stats.isDiverging;
    state.recipe.statType = mapping.hasPValues ? 'pvalue' : 'magnitude';
  }
  if (!keepTitle) {
    setDatasetLabels(demoLabels ?? {
      title: 'Cortical Effect Size Map',
      metricLabel: 'Effect Size',
      metricSymbol: mapping.columns.effectCol.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 6) || 'd',
    });
  }

  updateDataIdentity();
  populateCsvColumnSelectors(mapping);
  updateAuditUi();
  syncControlsFromRecipe();
  renderScene({ updateStyle: true });
}

function reapplyCsvWithSelectedColumns() {
  if (!state.parsedTable) return;
  if (state.isSwitchingTemplate) cancelTemplateSwitch();
  const tpl = renderer.getActiveTemplate();
  const mapping = mapTableToParcels(state.parsedTable, tpl.regions, {
    regionCol: byId('colRegionSelect').value,
    effectCol: byId('colEffectSelect').value,
    pCol: byId('colPSelect').value || null,
  });
  state.csvMapping = mapping;
  resetAiResults();
  state.overlayData = {
    type: 'parcel',
    effectById: mapping.effectById,
    statById: mapping.statById,
    hasPValues: mapping.hasPValues,
  };
  rebuildParcelStatVolume();
  state.recipe.pLabelType = mapping.columns.pLabelType || 'p';
  state.recipe.vmin = mapping.stats.suggestedVmin;
  state.recipe.vmax = mapping.stats.suggestedVmax;
  state.recipe.zeroLock = mapping.stats.isDiverging;
  state.recipe.statType = mapping.hasPValues ? 'pvalue' : 'magnitude';
  updateDataIdentity();
  updateAuditUi();
  syncControlsFromRecipe();
  renderScene({ updateStyle: true });
}

function applyContinuousVolume(volume, {
  autoRange = true,
  contentHash = state.dataContentHash,
  isDemo = state.isDemoData,
} = {}) {
  const sourceName = volume.name;
  if (state.expectedIdentity) autoRange = false;
  const tpl = renderer.getActiveTemplate();
  if (!tpl) return;

  // Only suggest nearest on initial auto-import; preserve explicit user selection afterwards
  if (autoRange && volume.isLikelyDiscrete) {
    state.recipe.projectionMode = 'nearest';
  }
  const mode = state.recipe.projectionMode;
  const leftEffect = projectVolumeToSurface(
    volume,
    tpl.left.basePositions,
    tpl.left.indices,
    { mode }
  );
  const rightEffect = projectVolumeToSurface(
    volume,
    tpl.right.basePositions,
    tpl.right.indices,
    { mode }
  );

  let minV = Infinity;
  let maxV = -Infinity;
  for (const effects of [leftEffect, rightEffect]) {
    for (let i = 0; i < effects.length; i++) {
      const effect = effects[i];
      if (!Number.isFinite(effect) || Math.abs(effect) < 1e-5) continue;
      if (effect < minV) minV = effect;
      if (effect > maxV) maxV = effect;
    }
  }
  // Include full 3D volumetric extrema so subcortical peaks are not clipped on slices or MIP.
  if (Number.isFinite(volume.minVal)) minV = Math.min(minV, volume.minVal);
  if (Number.isFinite(volume.maxVal)) maxV = Math.max(maxV, volume.maxVal);

  state.mode = 'nifti';
  state.sourceName = sourceName;
  state.dataContentHash = contentHash;
  state.isDemoData = isDemo;
  state.rawCsvText = '';
  state.parsedTable = null;
  state.csvMapping = null;
  state.activeVolume = volume;
  resetAiResults();
  state.overlayData = {
    type: 'vertex',
    effectRange: [minV, maxV],
    leftEffect,
    rightEffect,
    hasPValues: false,
  };
  state.parcelStatVolume = null;

  if (autoRange && Number.isFinite(minV) && Number.isFinite(maxV)) {
    const peak = Math.max(Math.abs(minV), Math.abs(maxV));
    const cleanPeak = Number((peak * 0.95).toPrecision(2)) || 4.0;
    const diverging = minV < 0 && maxV > 0;
    if (diverging) {
      state.recipe.vmin = -cleanPeak;
      state.recipe.vmax = cleanPeak;
      state.recipe.zeroLock = true;
    } else if (maxV <= 0) {
      state.recipe.vmin = -cleanPeak;
      state.recipe.vmax = 0;
      state.recipe.zeroLock = false;
    } else {
      state.recipe.vmin = 0;
      state.recipe.vmax = cleanPeak;
      state.recipe.zeroLock = false;
    }
    state.recipe.statType = 'magnitude';
    state.recipe.effectThreshold = Number((cleanPeak * 0.38).toPrecision(2));
  }
  if (autoRange) {
    setDatasetLabels({
      title: 'Cortical Statistical Map',
      metricSymbol: 't',
      metricLabel: 'Statistical Value',
    });
  }

  updateDataIdentity();
  updateAuditUi();
  syncControlsFromRecipe();
  renderScene({ updateStyle: true });
}

function getRecipeViews(recipe) {
  const preset = JOURNAL_PRESETS[recipe.presetId];
  return resolveViewSpecs(
    preset.views, recipe.hemisphereFilter, recipe.customViews, recipe.singleViewId
  );
}

function reanchorViews(recipe, previousViews, templateChanged = false) {
  renderer.applyMorph(recipe.inflation, recipe.brainStyle);
  const specs = getRecipeViews(recipe);
  recipe.annotations = recipe.annotations.flatMap(annotation => {
    const anchored = annotation.hemi && Number.isInteger(annotation.vertexIndex);
    if (!annotation.regionId) {
      return templateChanged && anchored ? [] : [annotation];
    }
    const previous = previousViews.find(view => view.id === annotation.viewId);
    const current = specs.find(view => view.id === annotation.viewId);
    const viewChanged = previous && JSON.stringify(previous) !== JSON.stringify(current);
    if (!templateChanged && !viewChanged) return [annotation];

    // A different mesh may reuse a vertex index for an entirely different parcel.
    const anchor = renderer.findBestViewAndAnchorForParcel(annotation.regionId, specs);
    if (!anchor) return [];
    return [{
      ...annotation,
      viewId: anchor.viewId,
      hemi: anchor.hemi,
      vertexIndex: anchor.vertexIndex,
      normX: anchor.imgNormX,
      normY: anchor.imgNormY,
    }];
  });
}

function currentCsvColumns() {
  if (!state.csvMapping) return undefined;
  const { regionCol, effectCol, pCol } = state.csvMapping.columns;
  return { regionCol, effectCol, pCol: pCol ?? null };
}

function cancelTemplateSwitch() {
  state.templateLoadSeq++;
  state.isSwitchingTemplate = false;
  byId('templateSelect').value = state.recipe.templateId;
  byId('paperLoading').hidden = true;
}

async function switchTemplateSafely(nextTemplateId, commit) {
  editor.cancelDrag();
  endComparison();
  const sequence = ++state.templateLoadSeq;
  state.isSwitchingTemplate = true;
  const loading = byId('paperLoading');
  loading.textContent = '正在切换至 ' + nextTemplateId + ' 模板…';
  loading.hidden = false;
  const previousId = state.recipe.templateId;
  let previousState;
  try {
    await renderer.loadTemplate(nextTemplateId, { activate: false });
    if (sequence !== state.templateLoadSeq) return false;

    // No await between activation and remapping. Keep the original recipe for rollback.
    previousState = { ...state };
    renderer.activateTemplate(nextTemplateId, state.recipe.inflation);
    editor.cancelDrag();
    state.recipe = structuredClone(state.recipe);
    state.recipe.templateId = nextTemplateId;
    commit();
    return true;
  } catch (error) {
    if (sequence !== state.templateLoadSeq) return false;
    if (previousState) {
      Object.assign(state, previousState);
      renderer.activateTemplate(previousId, state.recipe.inflation);
      if (state.csvMapping) populateCsvColumnSelectors(state.csvMapping);
      updateAuditUi();
      syncControlsFromRecipe();
      renderScene({ updateStyle: true });
    }
    showToast('模板切换失败，已保留原图：' + error.message, 4000);
    return false;
  } finally {
    if (sequence === state.templateLoadSeq) {
      state.isSwitchingTemplate = false;
      byId('templateSelect').value = state.recipe.templateId;
      loading.hidden = true;
    }
  }
}

async function applyLoadedRecipe(importedRecipe, sourceLabel) {
  const rawArchetype = importedRecipe?.archetype;
  const legacyRemovedArchetype = typeof rawArchetype === 'string' &&
    ['connectogram_2d', 'matrix_2d', 'cerebellum_flat', 'hippocampus_unfold', 'subcortical_2d', 'mollweide_2d']
      .includes(rawArchetype);
  const clean = sanitizeRecipe(importedRecipe);
  if (clean.archetype === 'cortical_flatmap' && clean.templateId !== 'fsLR32k') {
    clean.templateId = 'fsLR32k';
  }
  const templateChanged = clean.templateId !== state.recipe.templateId;
  const projectionChanged = clean.projectionMode !== state.recipe.projectionMode;
  const restore = () => {
    resetAiResults();
    state.recipe = clean;
    state.archetypeComposition = null;
    state.expectedIdentity = clean.dataIdentity;
    const restoreColumns = matchesExpectedSurface(currentDataIdentity());
    state.titleSource = 'user';
    state.colormapSource = 'user';
    state.metricLabelSource = 'user';
    state.metricSymbolSource = 'user';
    renderer.applyMorph(clean.inflation, clean.brainStyle);
    if (state.mode === 'nifti' && state.activeVolume && (templateChanged || projectionChanged)) {
      applyContinuousVolume(state.activeVolume, { autoRange: false });
    } else if (state.mode === 'csv' && state.rawCsvText) {
      const columns = restoreColumns
        ? csvColumnsFromIdentity(clean.dataIdentity)
        : currentCsvColumns();
      applyCsvText(state.rawCsvText, {
        autoRange: false,
        keepTitle: true,
        preservePLabelType: true,
        columns,
      });
    } else {
      updateDataIdentity();
      updateAuditUi();
      syncControlsFromRecipe();
      renderScene({ updateStyle: true });
    }
  };

  if (templateChanged) {
    if (!await switchTemplateSafely(clean.templateId, restore)) return;
  } else {
    cancelTemplateSwitch();
    restore();
  }
  await ensureArchetypeAssets(clean.archetype);
  sound.playHeatmapActivate();
  if (state.dataMismatchWarning) {
    revealMismatch();
    showToast('仅还原排版样式，数据来源不一致。请加载原始数据或在数据面板确认。', 4500);
    return;
  }
  if (legacyRemovedArchetype) {
    showToast(`已从 ${sourceLabel} 还原配方（旧范式 ${rawArchetype} 已自动迁移至 ${clean.archetype}）`, 4200);
    return;
  }
  showToast('已从 ' + sourceLabel + ' 还原全部出图配方');
}

function classifyGraphFile(file, text) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.node')) return 'node';
  if (name.endsWith('.edge')) return 'edge';
  const first = text.split(/\r?\n/).find(line => line.trim() && !line.trimStart().startsWith('#'));
  const fields = first?.toLowerCase().split(/[,\t]/).map(field => field.trim().replaceAll('"', ''));
  if (['x', 'y', 'z'].every(key => fields?.includes(key))) return 'node';
  if (['source', 'target', 'weight'].every(key => fields?.includes(key))) return 'edge';
  return null;
}

function commitConnectome(nodeFile, edgeFile, demo = null) {
  const previous = state.connectomeData;
  const target = nodeFile ? parseBrainNetNode(nodeFile.text, nodeFile.name) : previous;
  if (!target) throw new Error('请同时选择 .node 与 .edge，或先载入节点文件。');
  const { nodes, rowToIndex, totalSourceRows } = target;
  if (!nodes.length) throw new Error('节点文件没有有效的 x、y、z 坐标。');

  // Reparse the original edge source when replacing nodes. A size mismatch must leave
  // the currently displayed pair intact, including its label-to-index mapping.
  const edgeSource = edgeFile ?? previous?.edgeSource;
  const parsed = edgeSource ? parseBrainNetEdge(edgeSource.text, target, edgeSource.name) : null;
  const edges = parsed?.edges ?? [];
  // Replacing just one file must not relabel the retained demo file as user data.
  const nodeIsDemo = nodeFile ? Boolean(demo) : previous.nodeIsDemo;
  const edgeIsDemo = edgeFile ? Boolean(demo) : previous?.edgeIsDemo ?? false;
  const maxWeight = edges.reduce((peak, edge) => Math.max(peak, Math.abs(edge.weight)), 0);
  state.connectomeData = {
    nodes,
    rowToIndex,
    totalSourceRows,
    edges,
    moduleNames: demo?.moduleNames ?? (nodeFile ? {} : previous.moduleNames),
    nodeSourceName: nodeFile?.name ?? previous.nodeSourceName,
    edgeSourceName: edgeSource?.name,
    nodeStats: nodeFile ? target.stats : previous.nodeStats,
    nodeContentHash: nodeFile ? fingerprintData(nodeFile.text) : previous.nodeContentHash,
    edgeContentHash: edgeFile ? fingerprintData(edgeFile.text) : previous?.edgeContentHash ?? null,
    isConnectomeDemo: nodeIsDemo && (!edgeSource || edgeIsDemo),
    nodeIsDemo,
    edgeIsDemo,
    edgeStats: parsed?.stats,
    edgeSource,
    maxWeight: Math.min(100, maxWeight),
  };
  state.recipe.connectome.enabled = true;
  resetAiResults();
  updateDataIdentity();
  updateAuditUi();
}

async function importFiles(files) {
  if (!files?.length) return;
  if (!renderer.getActiveTemplate()) return showToast('请等待脑表面加载完成后再导入文件');
  const graph = {};
  const other = [];
  try {
    for (const file of Array.from(files)) {
      if (/\.(node|edge|csv|tsv|txt)$/i.test(file.name)) {
        const text = await file.text();
        const kind = classifyGraphFile(file, text);
        if (kind) {
          if (graph[kind]) throw new Error('每次请选择一组节点与连边文件。');
          graph[kind] = { text, name: file.name };
          continue;
        }
      }
      other.push(file);
    }
    for (const file of other) await handleDroppedOrSelectedFile(file);
    if (!graph.node && !graph.edge) return;
    commitConnectome(graph.node, graph.edge);
    syncControlsFromRecipe();
    renderScene({ updateConnectome: true });
    sound.playHeatmapActivate();
    showToast('已导入连接组 · ' + byId('connectomeSummary').textContent);
  } catch (error) {
    showToast('导入失败：' + error.message, 4200);
  }
}

function setGlassStyle() {
  const style = BRAIN_STYLES.glass_brain;
  Object.assign(state.recipe, {
    brainStyle: style.id,
    material: 'glass',
    inflation: style.defaultInflation,
    concavityStrength: style.defaultConcavity,
    lightingRig: 'glass_studio',
    shadingMode: 'smooth',
    parcelBorder: 'none',
    glassOpacity: 0.38,
  });
}

function loadGlassDemo() {
  commitConnectome(
    { name: 'demo.node', text: buildSampleNodeText() },
    { name: 'demo.edge', text: buildSampleEdgeText() },
    buildDemoConnectome()
  );
  const recipe = state.recipe;
  setGlassStyle();
  recipe.connectome = { ...createDefaultConnectomeState(), enabled: true };
  recipe.showSurfaceOverlay = false;
  updateDataIdentity();
  updateAuditUi();
  recipe.presetId = 'full_6';
  recipe.customViews = [];
  recipe.customLayout = null;
  recipe.paperWidthMm = null;
  recipe.hemisphereFilter = 'both';
  if (state.titleSource === 'auto') recipe.title = 'MNI152 · Connectome';
  recipe.annotations = recipe.annotations.filter(item => !item.id.startsWith('demo_'));
  syncControlsFromRecipe();
  renderScene({ updateMorph: true });
  showToast('已载入磨砂玻璃脑 · 18 个节点 · 4 个网络 · 模拟连边');
}

async function handleDroppedOrSelectedFile(file) {
  if (!file) return;
  if (!renderer.getActiveTemplate()) {
    showToast('请等待脑表面加载完成后再导入文件');
    return;
  }
  const name = file.name || 'file';
  const lower = name.toLowerCase();

  try {
    const rawBytes = new Uint8Array(await file.arrayBuffer());
    const hasPngMagic =
      rawBytes.length >= 8 &&
      rawBytes[0] === 137 &&
      rawBytes[1] === 80 &&
      rawBytes[2] === 78 &&
      rawBytes[3] === 71;
    const hasGzipMagic = rawBytes.length >= 2 && rawBytes[0] === 31 && rawBytes[1] === 139;

    if (lower.endsWith('.png') || file.type === 'image/png' || hasPngMagic) {
      const extracted = extractRecipeFromPng(rawBytes);
      if (!extracted) {
        showToast('该 PNG 不含 3D_brain Studio 配方元数据。', 3200);
        return;
      }
      await applyLoadedRecipe(extracted, name);
      return;
    }

    if (lower.endsWith('.nii') || lower.endsWith('.nii.gz') || hasGzipMagic) {
      byId('paperLoading').textContent = `正在将 NIfTI 近似投影到皮层表面…`;
      byId('paperLoading').hidden = false;
      const volume = parseContinuousNifti(rawBytes, name);
      cancelTemplateSwitch();
      applyContinuousVolume(volume, {
        contentHash: fingerprintData(rawBytes),
        isDemo: false,
      });
      sound.playHeatmapActivate();
      showToast(`已完成 MNI152 实验性近似投影至 ${state.recipe.templateId}`);
      return;
    }

    const text = new TextDecoder('utf-8').decode(rawBytes);
    const trimmed = text.trimStart();

    if (lower.endsWith('.json') || trimmed.startsWith('{')) {
      const parsed = JSON.parse(text);
      await applyLoadedRecipe(parsed, name);
      return;
    }

    if (lower.endsWith('.svg') || trimmed.startsWith('<svg') || trimmed.includes('<metadata')) {
      const extracted = extractRecipeFromSvg(text);
      if (!extracted) {
        showToast('该 SVG 不含 3D_brain Studio 配方元数据。', 3200);
        return;
      }
      await applyLoadedRecipe(extracted, name);
      return;
    }

    if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) {
      cancelTemplateSwitch();
      applyCsvText(text, { sourceName: name, isDemo: false });
      sound.playHeatmapActivate();
      const { matchedCount, totalRegions } = state.csvMapping.stats;
      showToast(
        `已导入表格 ${name}（匹配 ${matchedCount}/${totalRegions} 脑区）`
      );
      return;
    }

    showToast('暂不支持的文件格式，请拖入 CSV/TSV、NIfTI、JSON 配方或本工具导出的 PNG/SVG。', 3500);
  } catch (err) {
    byId('paperLoading').hidden = true;
    showToast(`导入失败：${err.message}`, 4000);
  }
}

async function prepareFrozenExport() {
  endComparison();
  const frozenRecipe = sanitizeRecipe(structuredClone(state.recipe));
  const safeName = (frozenRecipe.title || 'brain-figure')
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '_')
    .slice(0, 40);

  if (frozenRecipe.archetype && frozenRecipe.archetype !== 'cortical_3d') {
    await ensureArchetypeAssets(frozenRecipe.archetype);
    const isFlat = frozenRecipe.archetype === 'cortical_flatmap';
    if (isFlat && renderer.getActiveTemplate()) {
      renderer.applyMorph(frozenRecipe.inflation, frozenRecipe.brainStyle);
      renderer.applyOverlayAndStyle(state.overlayData, frozenRecipe);
    }
    const comp = buildArchetypeComposition(frozenRecipe, state, renderer, { isExport: true });
    if (!comp) throw new Error('无法构建当前出图范式的矢量内容。');
    const svg = buildHybridSvg(frozenRecipe, {}, {
      hasPValues: comp.hasPValues,
      connectomeLegend: comp.connectomeLegend,
      archetypeContent: comp.archetypeContent,
      isPreview: false,
    });
    parseStudioSvg(svg);
    const effectiveDpi = comp.effectiveDpi ?? frozenRecipe.exportDpi;
    state.lastEffectiveDpi = effectiveDpi;
    state.lastLayoutMm = { widthMm: comp.layout.widthMm, heightMm: comp.layout.heightMm };
    return {
      frozenRecipe,
      layout: comp.layout,
      svg,
      safeName,
      effectiveDpi,
    };
  }

  // Flush pending style, morph and connectome changes before measuring the export.
  const viewIds = prepareViews(frozenRecipe, { updateMorph: true });
  const layout = computeJournalLayout(frozenRecipe, state.viewMetrics);
  const dims = exportViewDimensions(
    layout.viewBoxes, frozenRecipe.exportDpi, renderer.getMaxTextureSize()
  );
  const images = renderer.renderViews(viewIds, frozenRecipe, { perView: dims.perView });
  const { svg } = composeFigure(frozenRecipe, images, layout, false);
  parseStudioSvg(svg);
  state.lastEffectiveDpi = dims.effectiveDpi;
  state.lastLayoutMm = { widthMm: layout.widthMm, heightMm: layout.heightMm };
  return { frozenRecipe, layout, svg, safeName, effectiveDpi: dims.effectiveDpi };
}

function canExport() {
  if (state.isExporting || state.isSwitchingTemplate) return false;
  if (!state.dataMismatchWarning) return true;
  revealMismatch();
  showToast('导出已暂停。请拖入原始数据，或点击“仍以当前数据继续导出”。', 4500);
  return false;
}

function exportSuccess(recipe, message, effectiveDpi) {
  if (effectiveDpi < recipe.exportDpi) {
    message += ' · 受渲染尺寸限制，脑图实际分辨率为 ' + effectiveDpi + ' DPI';
  }
  const hidden = !recipe.showColorbar || recipe.editState.hiddenElements.includes('colorbar');
  showToast(message + (hidden ? ' (注意：色条当前已隐藏)' : ''));
  sound.playStarChime();
}

async function exportHybridSvg() {
  if (!canExport()) return;
  state.isExporting = true;
  try {
    const { frozenRecipe, layout, svg, safeName, effectiveDpi } = await prepareFrozenExport();
    downloadBytes(svg, `${safeName}_${layout.widthMm}mm.svg`, 'image/svg+xml;charset=utf-8');
    const message = `已导出 Hybrid SVG（${layout.widthMm}×${layout.heightMm}mm）`;
    exportSuccess(frozenRecipe, message, effectiveDpi);
    subscribePrompt.openAuto('studio_export');
  } catch (error) {
    showToast('导出失败：' + error.message, 4000);
  } finally {
    state.isExporting = false;
  }
}

async function exportHiResPng() {
  if (!canExport()) return;
  state.isExporting = true;
  try {
    const { frozenRecipe, layout, svg, safeName, effectiveDpi } = await prepareFrozenExport();
    const pngBytes = await rasterizeHybridSvgToPngBytes(
      svg,
      layout.widthMm,
      layout.heightMm,
      frozenRecipe.exportDpi,
      frozenRecipe
    );
    downloadBytes(
      pngBytes,
      `${safeName}_${layout.widthMm}mm_${frozenRecipe.exportDpi}dpi.png`,
      'image/png'
    );
    const message = `已导出 ${frozenRecipe.exportDpi} DPI PNG（内嵌可复现配方元数据）`;
    exportSuccess(frozenRecipe, message, effectiveDpi);
    subscribePrompt.openAuto('studio_export');
  } catch (error) {
    showToast('导出失败：' + error.message, 4000);
  } finally {
    state.isExporting = false;
  }
}

function handleCanvasClick(event) {
  if (editor.editing) return;
  if (state.comparing || state.isSwitchingTemplate) return;
  if (state.recipe.archetype && state.recipe.archetype !== 'cortical_3d') return;
  if (state.recipe.annotations.length >= MAX_ANNOTATIONS) {
    showToast('最多支持 ' + MAX_ANNOTATIONS + ' 条标注，请先删除部分标注后再添加');
    return;
  }
  const svgEl = byId('svgHost').querySelector('svg');
  if (!svgEl) return;
  const rect = svgEl.getBoundingClientRect();
  if (!rect.width || !rect.height) return;

  const layout = computeJournalLayout(state.recipe, state.viewMetrics);
  const mmX = ((event.clientX - rect.left) / rect.width) * layout.widthMm;
  const mmY = ((event.clientY - rect.top) / rect.height) * layout.heightMm;

  const picked = pickVisibleView(layout.viewBoxes, mmX, mmY, (viewId, x, y) =>
    renderer.pickAtNormalizedPoint(viewId, x, y, { customViews: state.recipe.customViews })
  );
  if (!picked) return;

  sound.playRegionSelect({ hemisphere: picked.hemi });
  saveAnnotations();
  state.recipe.annotations.push({
    labelDx: 0,
    labelDy: 0,
    id: `ann_${Date.now().toString(36)}`,
    viewId: picked.viewId,
    label: picked.label,
    hemi: picked.hemi,
    vertexIndex: picked.vertexIndex,
    normX: picked.imgNormX,
    normY: picked.imgNormY,
    regionId: picked.regionId,
  });

  renderAnnotationList();
  composeAndMountSvg();
  showToast(`已添加矢量引线标注：${picked.label}`);
}

function buildDefaultDemoAnnotations() {
  const anns = [];
  const dlpfc = renderer.findParcelAnchorVertex(35, 'lh-lat');
  if (dlpfc) {
    const proj = renderer.projectVertexToView('lh-lat', dlpfc.hemi, dlpfc.vertexIndex);
    anns.push({
      id: 'demo_dlpfc',
      viewId: 'lh-lat',
      label: 'dlPFC',
      hemi: dlpfc.hemi,
      vertexIndex: dlpfc.vertexIndex,
      normX: proj ? proj.imgNormX : 0.32,
      normY: proj ? proj.imgNormY : 0.40,
      regionId: 35,
    });
  }
  const mpfc = renderer.findParcelAnchorVertex(44, 'lh-med');
  if (mpfc) {
    const proj = renderer.projectVertexToView('lh-med', mpfc.hemi, mpfc.vertexIndex);
    anns.push({
      id: 'demo_mpfc',
      viewId: 'lh-med',
      label: 'mPFC',
      hemi: mpfc.hemi,
      vertexIndex: mpfc.vertexIndex,
      normX: proj ? proj.imgNormX : 0.78,
      normY: proj ? proj.imgNormY : 0.42,
      regionId: 44,
    });
  }
  return anns;
}

function loadDemo(demoKey, { silent = false } = {}) {
  const tpl = renderer.getActiveTemplate();
  if (!tpl) return;
  byId('demoMenu').hidden = true;
  byId('demoMenuBtn').setAttribute('aria-expanded', 'false');

  cancelTemplateSwitch();
  if (demoKey === 'connectome_glass') {
    state.recipe.archetype = 'cortical_3d';
    return loadGlassDemo();
  }
  state.recipe.showSurfaceOverlay = true;
  if (demoKey === 'mni_tmap') {
    const vol = buildSyntheticMniStatVolume();
    if (!state.expectedIdentity) state.recipe.annotations = [];
    applyContinuousVolume(vol, {
      contentHash: fingerprintData(new Uint8Array(vol.data.buffer)),
      isDemo: true,
    });
    if (!silent) showToast('已加载 MNI152 模拟 fMRI t-map（实验性近似投影）');
    return;
  }

  const includeAuditIssues = demoKey === 'schaefer_audit';
  const csv = buildSchaeferDemoCsv(tpl.regions, { includeAuditIssues });
  const sourceName = includeAuditIssues ? 'Schaefer100_audit_demo.csv' : 'Schaefer100_demo.csv';
  const demoLabels = {
    title: includeAuditIssues
      ? 'Schaefer 100 · Mismatch Audit Demo'
      : 'Cognitive Control vs. Default Mode',
    metricLabel: 'Effect Size',
    metricSymbol: 'd',
  };
  if (!state.expectedIdentity) {
    if (!includeAuditIssues) {
      Object.assign(state.recipe, {
        brainStyle: 'semi_inflated',
        material: 'porcelain',
        inflation: 0.36,
        concavityStrength: 0.42,
        lightingRig: 'gallery_softbox',
        shadingMode: 'smooth',
        parcelBorder: 'none',
        contourEnabled: true,
        unthresholded: false,
        paperTone: 'white',
        viewSpacing: 2.8,
      });
      if (state.colormapSource === 'auto') {
        state.recipe.colormap = 'vik';
      }
      renderer.applyMorph(state.recipe.inflation, state.recipe.brainStyle);
    }
    state.recipe.annotations = includeAuditIssues ? [] : buildDefaultDemoAnnotations();
  }
  applyCsvText(csv, {
    demoLabels,
    sourceName,
    isDemo: true,
    fixedRange: !state.expectedIdentity && !includeAuditIssues ? [-1.0, 1.0] : null,
  });
  if (!silent) {
    showToast(
      includeAuditIssues
        ? '已加载异常核验示例：请查看右侧 1.数据 面板告警详情'
        : '已加载 Schaefer 100 效应量与 p_FDR 示例'
    );
  }
}

// Credentials are kept separate from figure recipes and undo snapshots.
const companion = {
  initialized: false,
  pending: null,
  scope: 'session',
  lastResult: null,
  dotTimer: null,
};

function setAiStatus(message = '') {
  byId('aiStatus').textContent = message;
  byId('aiStatus').hidden = !message;
}

function resetAiResults() {
  editor.cancelDrag();
  companion.pending?.abort();
  state.history = [];
  state.redoStack = [];
  syncHistoryButtons();
  companion.lastResult = null;
  state.comparing = false;
  byId('aiResults').hidden = true;
  byId('aiStarters').open = true;
  setAiStatus();
}

function studioSummary() {
  const { connectome, showSurfaceOverlay } = state.recipe;
  const summary = {};
  if (connectome.enabled && state.connectomeData && state.connectomeSelection) {
    const { visibleNodes, visibleEdges, posCount, negCount, moduleIds } = state.connectomeSelection;
    summary.connectome = {
      nodeCount: visibleNodes.length,
      activeEdgeCount: visibleEdges.length,
      posCount,
      negCount,
      moduleCount: moduleIds.length,
      sideViewScope: connectome.sideViewScope,
      edgeThresholdMode: connectome.edgeThresholdMode,
    };
  }
  if (!showSurfaceOverlay) {
    return { mode: 'connectome', surfaceVisible: false, hasPValues: false, ...summary };
  }
  const overlay = state.overlayData;
  if (overlay?.type !== 'parcel') {
    return { mode: state.mode, hasPValues: false, effectRange: overlay?.effectRange, ...summary };
  }
  const { regions } = renderer.getActiveTemplate();
  const topRegions = [];
  let significantCount = 0;
  const { hasPValues } = overlay;
  for (const region of regions) {
    const effect = overlay.effectById.get(region.id);
    if (!Number.isFinite(effect)) continue;
    const pValue = hasPValues ? overlay.statById.get(region.id) : null;
    const significant = hasPValues && evaluateDualCoding(effect, pValue, {
      statType: 'pvalue',
      pThreshold: state.recipe.pThreshold,
    }).significant;
    if (significant) significantCount++;
    const network = region.name.match(/^(?:7|17)Networks_(?:LH|RH)_([^_]+)/i)?.[1] || '';
    topRegions.push({
      id: region.id,
      name: region.name,
      hemi: region.hemisphere,
      network,
      effect,
      p: pValue,
      significant,
    });
  }
  const effects = topRegions.map(region => region.effect);
  return {
    ...summary,
    mode: 'csv',
    hasPValues,
    matchedCount: topRegions.length,
    totalRegions: regions.length,
    effectRange: [Math.min(...effects), Math.max(...effects)],
    significantCount,
    topRegions,
  };
}

function prepareAiRequest() {
  const summary = studioSummary();
  // This local-only hint lets the scrubber catch stems in manually entered text.
  const source = state.mode === 'nifti' ? state.activeVolume?.name : state.sourceName;
  const context = buildCompactStudioContext({
    ...state.recipe,
    dataIdentity: { ...currentDataIdentity(), mode: state.mode, sourceName: source },
  }, summary);
  const messages = buildCustomizerMessages(byId('aiPrompt').value.trim(), context);
  const body = { model: byId('aiModel').value.trim(), messages, temperature: 0.2 };
  return { body, context };
}

function refreshAiPreview() {
  if (!companion.initialized || byId('aiSheet')?.hidden) return;
  const { body } = prepareAiRequest();
  const key = currentApiKey();
  const containsKey = key && JSON.stringify(body).includes(key);
  const estimate = estimateTokenCount(body);
  byId('aiEstimate').textContent = `仅发送配方与脑区摘要 · 约 ${estimate} tokens`;
  byId('aiJson').textContent = containsKey
    ? '请求内容中检测到密钥，请移除后再发送。'
    : JSON.stringify(body, null, 2);
}

function setAiScope(scope, userSelected = false) {
  if (userSelected && scope === 'session') {
    try {
      if (companion.scope === 'local' || hasLocalAiConfig()) {
        // Move only the saved endpoint/key pair. Unsaved edits still require explicit Save.
        saveAiConfig({ ...loadAiConfig(), storageScope: 'session' });
        byId('aiScopeLabel').textContent = '本会话';
        setAiStatus();
        showToast('已切换为仅本次会话，已清除本机保存的配置');
      }
    } catch (error) {
      const message = '切换失败，请检查本机保存的配置。' + error.message;
      setAiStatus(message);
      showToast(message, 4500);
      return;
    }
  }
  if (userSelected && scope === 'local') byId('aiScopeLabel').textContent = '未保存';
  companion.scope = scope;
  state.aiConfig.storageScope = scope;
  for (const button of document.querySelectorAll('#aiScope button')) {
    const selected = button.dataset.scope === scope;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-pressed', String(selected));
  }
}

function currentApiKey() {
  return byId('aiConfig').hidden ? state.aiConfig.apiKey : byId('aiKey').value.trim();
}

function showAiSettings(expanded) {
  byId('aiKey').value = expanded ? state.aiConfig.apiKey : '';
  byId('aiConfig').hidden = !expanded;
  byId('aiBar').setAttribute('aria-expanded', String(expanded));
  byId('aiSettingsLabel').textContent = expanded ? '设置 ▴' : '设置 ▾';
  byId('aiScroll').scrollTop = 0;
}

function populateAiConfig(config, expand = false) {
  const preset = AI_PROVIDER_PRESETS[config.providerId];
  const ready = Boolean(config.baseUrl && config.model && (!preset.requiresKey || config.apiKey));
  byId('aiProvider').value = config.providerId;
  byId('aiBase').value = config.baseUrl;
  byId('aiBase').readOnly = Boolean(preset.localOnly);
  byId('aiModel').value = config.model;
  byId('aiModels').replaceChildren(...preset.models.map(name => new Option(name, name)));
  state.aiConfig = { ...config };
  byId('aiKey').placeholder = preset.requiresKey ? '必填' : '可选';
  byId('aiNote').textContent = preset.note || '需允许浏览器跨域直连（CORS）。';
  byId('aiBar').classList.toggle('ready', ready);
  const label = ready ? `${preset.name} · ${config.model}` : '配置自己的模型';
  byId('aiProviderLabel').textContent = label;
  byId('aiProviderLabel').title = label;
  setAiScope(config.storageScope);
  let scope = companion.scope === 'local' ? '已记住' : '本会话';
  if (preset.localOnly) scope = '零出域';
  byId('aiScopeLabel').textContent = ready ? scope : '';
  showAiSettings(expand);
  refreshAiPreview();
}

function readAiConfig() {
  const providerId = byId('aiProvider').value;
  const preset = AI_PROVIDER_PRESETS[providerId];
  const baseUrl = byId('aiBase').value.trim();
  const apiKey = currentApiKey();
  const model = byId('aiModel').value.trim();
  completionUrl(baseUrl);
  if (preset.localOnly && baseUrl !== preset.baseUrl) throw new Error('本地模式仅支持本机地址。');
  if (!model) throw new Error('请填写模型名称。');
  if (preset.requiresKey && !apiKey) throw new Error('请填写 API Key。');
  if (apiKey && (baseUrl.includes(apiKey) || model.includes(apiKey))) {
    throw new Error('密钥只能填写在 API Key 输入框中。');
  }
  return { providerId, baseUrl, apiKey, model, storageScope: companion.scope };
}

function displayDiffValue(key, value) {
  if (key === 'brainStyle') return BRAIN_STYLES[value]?.name ?? value;
  if (key === 'colormapReversed') return value ? '反向' : '正向';
  if (value === null) return '默认';
  if (typeof value === 'boolean') return value ? '开' : '关';
  if (key === 'annotations') return value.map(annotation => annotation.label).join('、') || '无';
  if (key === 'customViews') {
    return value.map(view => {
      const direction = view.dir.map(component => component.toFixed(2)).join(',');
      return view.label + ' (' + view.hemi + ', ' + direction + ')';
    }).join('、') || '无';
  }
  if (key === 'customColormap') {
    const hex = stop => '#' + stop.slice(1)
      .map(channel => channel.toString(16).padStart(2, '0'))
      .join('');
    const { name, stops } = value;
    const endpoints = hex(stops[0]) + ' → ' + hex(stops.at(-1));
    return name + ' · ' + stops.length + ' 色标 (' + endpoints + ')';
  }
  if (key === 'customLayout') {
    return `${value.widthMm}×${value.heightMm} mm · ${value.fontPt}/${value.panelTagPt} pt`;
  }
  if (key === 'presetId') return JOURNAL_PRESETS[value]?.name || value;
  return String(value) || '空';
}

function openAiSheet(open) {
  const sheet = byId('aiSheet');
  const btn = byId('openAiSheetBtn');
  if (!sheet) return;
  const next = open === undefined ? sheet.hidden : Boolean(open);
  sheet.hidden = !next;
  if (btn) btn.setAttribute('aria-expanded', String(next));
  if (next) {
    closeTopPopovers();
    closeInspectorSheet();
    initializeAiPanel();
    byId('aiPrompt')?.focus();
  }
}

function closeTopPopovers() {
  const pairs = [
    ['demoMenu', 'demoMenuBtn'],
    ['exportMenu', 'exportMenuBtn'],
  ];
  for (const [menuId, btnId] of pairs) {
    const menu = byId(menuId);
    const btn = byId(btnId);
    if (menu) menu.hidden = true;
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }
}

function closeInspectorSheet() {
  byId('workspace').classList.add('inspector-collapsed');
  document.querySelectorAll('.st-tab').forEach(tabButton => {
    tabButton.classList.remove('active');
    tabButton.setAttribute('aria-selected', 'false');
  });
}

function activateInspectorTab(target, { toggleIfActive = false } = {}) {
  if (target === 'ai') {
    openAiSheet(true);
    return;
  }
  const workspace = byId('workspace');
  const currentlyOpen = !workspace.classList.contains('inspector-collapsed');
  const activeTab = document.querySelector('.st-tab.active')?.dataset.tab;
  if (toggleIfActive && currentlyOpen && activeTab === target) {
    closeInspectorSheet();
    return;
  }
  closeTopPopovers();
  openAiSheet(false);
  workspace.classList.remove('inspector-collapsed');
  const titleEl = byId('inspectorPanelTitle');
  if (titleEl) titleEl.textContent = PANEL_TITLES[target] || '参数设置';
  const panels = document.querySelector('.st-tab-panels');
  if (panels) panels.scrollTop = 0;
  document.querySelectorAll('.st-tab').forEach(tabButton => {
    const active = tabButton.dataset.tab === target;
    tabButton.classList.toggle('active', active);
    tabButton.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.st-panel').forEach(panel => {
    panel.classList.toggle('active', panel.dataset.panel === target);
  });
}

function createDiffRow({ key, label, before, after, targetTab }) {
  const tabs = { layout: '版式', style: '配色', annotate: '文字' };
  const row = document.createElement('div');
  row.className = 'ai-diff';
  const values = document.createElement('div');
  const field = document.createElement('small');
  field.textContent = label;
  values.append(field, `${displayDiffValue(key, before)} → ${displayDiffValue(key, after)}`);
  const jump = document.createElement('button');
  jump.type = 'button';
  jump.className = 'st-link-btn st-ai-diff-link';
  jump.textContent = '→ ' + (tabs[targetTab] || '版式');
  jump.addEventListener('click', () => activateInspectorTab(targetTab));
  row.append(values, jump);
  return row;
}

function renderAiResults(prompt, result) {
  const { diffs, rejectedKeys, summary, auditNotes, figureLegend, changedTabs } = result;
  byId('aiStarters').open = false;
  byId('aiResults').hidden = false;
  byId('aiEcho').textContent = prompt;
  byId('aiCount').textContent = `已应用 ${diffs.length} 项定制`;
  byId('aiIntegrity').classList.toggle('warning', rejectedKeys.length > 0);
  byId('aiIntegrity').textContent = rejectedKeys.length
    ? '已拦截 ' + rejectedKeys.join('、')
    : '未改动统计数据';
  byId('aiSummary').textContent = summary;
  byId('aiSummary').hidden = !summary;
  byId('aiDiffs').replaceChildren(...diffs.map(createDiffRow));
  byId('aiActions').hidden = !diffs.length || !activeAiRecord();
  byId('aiAudit').hidden = !auditNotes.length;
  byId('aiNotes').replaceChildren(...auditNotes.map(note => {
    const item = document.createElement('li');
    item.textContent = note;
    return item;
  }));
  byId('aiDraft').hidden = !figureLegend;
  byId('aiLegend').value = figureLegend;
  const words = figureLegend.match(/[\p{L}\p{N}]+(?:[’'.-][\p{L}\p{N}]+)*/gu) || [];
  byId('aiWordCount').textContent = `${words.length} words`;
  byId('aiScroll').scrollTop = 0;
  clearTimeout(companion.dotTimer);
  const tabs = document.querySelectorAll('.st-tab');
  tabs.forEach(tab => tab.classList.toggle('ai-changed', changedTabs.includes(tab.dataset.tab)));
  companion.dotTimer = setTimeout(() => {
    tabs.forEach(tab => tab.classList.remove('ai-changed'));
  }, 4500);
}

function applyStudioSnapshot(recipe) {
  editor.cancelDrag();
  clearTimeout(state.renderTimer);
  state.recipe = recipe;
  state.archetypeComposition = null;
  updateDataIdentity();
  updateAuditUi();
  syncControlsFromRecipe();
  renderScene({ updateMorph: true });
  ensureArchetypeAssets(state.recipe.archetype);
}

function activeAiRecord() {
  const id = companion.lastResult?.entryId;
  return state.history.find(entry => entry.type === 'ai' && entry.id === id);
}

function syncHistoryButtons() {
  byId('editUndo').disabled = !state.history.length;
  byId('editRedo').disabled = !state.redoStack.length;
}

function restoreChange(recipe, record, result) {
  if (record.type === 'vector') {
    state.recipe = recipe;
    state.archetypeComposition = null;
    syncControlsFromRecipe({ vectorOnly: true });
    composeAndMountSvg();
  } else {
    applyStudioSnapshot(reconcileStyleAndMaterial(recipe));
  }
  syncHistoryButtons();
  if (record.type !== 'ai') return;
  companion.lastResult = result;
  if (result) {
    renderAiResults(result.prompt, result.result);
  } else {
    byId('aiResults').hidden = true;
    byId('aiStarters').open = true;
  }
}

function undoChange(entryId = null) {
  if (state.isSwitchingTemplate) return;
  editor.cancelDrag();
  endComparison();
  const index = entryId == null
    ? state.history.length - 1
    : state.history.findIndex(entry => entry.id === entryId);
  if (index < 0) return;
  // Selective AI undo rebases later snapshots. Preserve their originals for redo.
  const later = structuredClone(state.history.slice(index + 1));
  const change = undoStudioChange(state.recipe, state.history, entryId);
  if (!change) return;
  const { recipe, record } = change;
  const keys = record.type === 'ai' ? Object.keys(state.recipe) : Object.keys(record.before);
  const after = Object.fromEntries(keys.map(key => [key, structuredClone(state.recipe[key])]));
  state.redoStack.push({ record, index, later, after, result: companion.lastResult });
  if (record.type === 'ai') {
    state.templateLoadSeq++;
    if (record.changedKeys.includes('customViews') && !record.touchedAnnotations) {
      reanchorViews(recipe, state.recipe.customViews);
    }
    showToast('已撤销 AI 改动');
  }
  restoreChange(recipe, record, record.previousResult);
}

function redoChange() {
  if (state.isSwitchingTemplate || !state.redoStack.length) return;
  editor.cancelDrag();
  endComparison();
  const { record, index, later, after, result } = state.redoStack.pop();
  state.history.splice(index, later.length, record, ...later);
  restoreChange({ ...state.recipe, ...after }, record, result);
}

function beginComparison(event) {
  if (state.isSwitchingTemplate || state.comparing || event.button !== 0) return;
  const record = activeAiRecord();
  if (!record) return;
  clearTimeout(state.renderTimer);
  state.comparing = true;
  const current = state.recipe;
  try {
    editor.cancelDrag();
    state.recipe = reconcileStyleAndMaterial(recipeBeforeAiChange(current, record));
    document.body.dataset.stageBg = state.recipe.stageBg;
    renderScene({ updateMorph: true });
  } finally {
    state.recipe = current;
  }
}

function endComparison() {
  if (!state.comparing) return;
  state.comparing = false;
  document.body.dataset.stageBg = state.recipe.stageBg;
  renderScene({ updateMorph: true });
}

function applyAiResult(payload, model, prompt, contextIds) {
  if (state.isSwitchingTemplate) return;
  endComparison();
  const before = structuredClone(state.recipe);
  const result = validateAndApplyAiPatch(before, payload, {
    modelName: model,
    reanchorViews,
    activeViewSpecs(recipe) {
      // Rank visible anchors on the proposed surface, including views created in this request.
      renderer.applyMorph(recipe.inflation, recipe.brainStyle);
      return getRecipeViews(recipe);
    },
    resolveParcelAnchor(regionId, specs) {
      if (!contextIds.has(regionId)) return null;
      return renderer.findBestViewAndAnchorForParcel(regionId, specs);
    },
  });
  let entryId = null;
  if (result.diffs.length) {
    const record = createAiUndoRecord(before, result, companion.lastResult);
    entryId = pushHistory({ type: 'ai', ...record });
    sound.playHeatmapActivate();
  }
  companion.lastResult = { prompt, result, entryId };
  applyStudioSnapshot(result.nextRecipe);
  renderAiResults(prompt, result);
}

function setPendingRequest(controller) {
  companion.pending = controller;
  const busy = Boolean(controller);
  byId('aiSubmit').textContent = busy ? '取消' : '发送定制';
  byId('aiPrompt').readOnly = busy;
  for (const field of document.querySelectorAll('#aiConfig input, #aiConfig select, #aiScope')) {
    field.inert = busy;
  }
  byId('aiTest').disabled = busy;
  byId('aiSave').disabled = busy;
}

async function runAiCustomization(testOnly = false) {
  if (companion.pending) {
    companion.pending.abort();
    return;
  }
  if (state.isSwitchingTemplate) {
    showToast('请等待模板切换完成');
    return;
  }
  endComparison();
  const sequence = state.templateLoadSeq;
  const controller = new AbortController();
  setAiStatus();
  try {
    const config = readAiConfig();
    const saved = loadAiConfig();
    const persisted = Object.keys(config).every(key => config[key] === saved[key]);
    const prompt = byId('aiPrompt').value.trim();
    if (!testOnly && !prompt) throw new Error('请先填写定制指令。');
    if (!testOnly && !state.overlayData) throw new Error('请等待脑表面数据加载完成。');
    const initialRecipe = JSON.stringify(state.recipe);
    const { body, context } = testOnly
      ? { body: { messages: [{ role: 'user', content: 'Reply with OK.' }] } }
      : prepareAiRequest();
    if (config.apiKey && JSON.stringify(body).includes(config.apiKey)) {
      throw new Error('请求正文中检测到密钥，请移除后再发送。');
    }
    setPendingRequest(controller);
    const raw = await callOpenAiCompatibleApi({
      ...config,
      messages: body.messages,
      signal: controller.signal,
    });
    if (controller.signal.aborted) return;
    if (testOnly) {
      showToast('模型连接成功');
      return;
    }
    if (state.isSwitchingTemplate || sequence !== state.templateLoadSeq ||
        JSON.stringify(state.recipe) !== initialRecipe) {
      throw new Error('等待期间图件已修改，本次回复未应用。请核对后重新发送。');
    }
    const payload = parseAiResponseJson(raw);
    if (config.apiKey && JSON.stringify(payload).includes(config.apiKey)) {
      throw new Error('回复包含密钥，已拦截。请检查服务商并更换密钥。');
    }
    const ids = new Set(context.dataSummary.topRegions.map(region => region.id));
    applyAiResult(payload, config.model, prompt, ids);
    byId('aiPrompt').value = '';
    populateAiConfig(config);
    if (!persisted && !AI_PROVIDER_PRESETS[config.providerId].localOnly) {
      byId('aiScopeLabel').textContent = '未保存';
    }
    showAiSettings(false);
    refreshAiPreview();
  } catch (error) {
    if (!controller.signal.aborted) setAiStatus(error.message);
  } finally {
    setPendingRequest(null);
  }
}

async function copyLegend(latex) {
  const text = byId('aiLegend').value;
  try {
    await navigator.clipboard.writeText(latex ? formatLegendForLatex(text) : text);
    showToast(latex ? '已复制 LaTeX' : '已复制纯文本');
  } catch {
    byId('aiLegend').select();
    setAiStatus('无法访问剪贴板，已选中图注原文，请手动复制。');
  }
}

function bindAiConfiguration() {
  const select = byId('aiProvider');
  for (const [id, preset] of Object.entries(AI_PROVIDER_PRESETS)) {
    select.add(new Option(preset.name, id));
  }
  populateAiConfig(loadAiConfig());
  select.addEventListener('change', () => {
    const providerId = select.value;
    const preset = AI_PROVIDER_PRESETS[providerId];
    populateAiConfig({
      providerId,
      baseUrl: preset.baseUrl,
      model: preset.defaultModel,
      apiKey: '',
      storageScope: 'session',
    }, !preset.localOnly);
    setAiStatus();
  });
  byId('aiKey').addEventListener('input', event => {
    state.aiConfig.apiKey = event.target.value.trim();
  });
  byId('aiBase').addEventListener('input', () => {
    state.aiConfig.apiKey = '';
    byId('aiKey').value = '';
  });
  byId('aiBar').addEventListener('click', () => showAiSettings(byId('aiConfig').hidden));
  byId('aiConfig').addEventListener('input', event => {
    if (event.target === select) return;
    byId('aiProviderLabel').textContent = AI_PROVIDER_PRESETS[select.value].name;
    byId('aiProviderLabel').removeAttribute('title');
    byId('aiScopeLabel').textContent = '未保存';
    byId('aiBar').classList.remove('ready');
    refreshAiPreview();
  });
  for (const button of document.querySelectorAll('#aiScope button')) {
    button.addEventListener('click', () => setAiScope(button.dataset.scope, true));
  }
  byId('aiSave').addEventListener('click', () => {
    try {
      populateAiConfig(saveAiConfig(readAiConfig()));
      setAiStatus();
      showToast('已保存模型配置');
    } catch (error) {
      setAiStatus(error.message);
    }
  });
  byId('aiClear').addEventListener('click', () => {
    companion.pending?.abort();
    state.aiConfig.apiKey = '';
    byId('aiKey').value = '';
    try {
      clearAiConfig();
      populateAiConfig(loadAiConfig(), true);
      setAiStatus();
      showToast('已清除本次会话与本机密钥');
    } catch (error) {
      setAiStatus(error.message);
    }
  });
  byId('aiTest').addEventListener('click', () => runAiCustomization(true));
}

function initializeAiPanel() {
  if (companion.initialized) {
    refreshAiPreview();
    return;
  }
  companion.initialized = true;
  bindAiConfiguration();
  for (const button of document.querySelectorAll('#aiStarters button')) {
    button.addEventListener('click', () => {
      if (companion.pending) return;
      byId('aiPrompt').value = button.textContent;
      byId('aiPrompt').focus();
      refreshAiPreview();
    });
  }
  byId('aiPrompt').addEventListener('input', refreshAiPreview);
  byId('aiInspect').addEventListener('click', () => {
    const preview = byId('aiJson');
    preview.hidden = !preview.hidden;
    byId('aiInspect').textContent = preview.hidden ? '查看 JSON' : '收起 JSON';
    byId('aiInspect').setAttribute('aria-expanded', String(!preview.hidden));
    refreshAiPreview();
  });
  byId('aiSubmit').addEventListener('click', () => runAiCustomization());
  byId('aiUndo').addEventListener('click', () => {
    const record = activeAiRecord();
    if (record) undoChange(record.id);
  });
  byId('aiCompare').addEventListener('pointerdown', beginComparison);
  for (const event of ['pointerup', 'pointerleave', 'pointercancel']) {
    byId('aiCompare').addEventListener(event, endComparison);
  }
  window.addEventListener('blur', endComparison);
  byId('aiCopy').addEventListener('click', () => copyLegend(false));
  byId('aiLatex').addEventListener('click', () => copyLegend(true));
}

function handleStudioShortcut(event) {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
  const modified = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
  const key = event.key.toLowerCase();
  const editing = event.target.matches('input, textarea, select') || event.target.isContentEditable;
  const typing = editing && !event.target.matches('input[type=range], input[type=checkbox]');
  if (modified && key === 'k') {
    event.preventDefault();
    openAiSheet();
  } else if (modified && event.key === '\\') {
    event.preventDefault();
    const closed = byId('workspace').classList.toggle('inspector-collapsed');
    sound.playDrawerToggle(!closed);
  } else if (modified && key === 'enter' && event.target === byId('aiPrompt')) {
    event.preventDefault();
    if (!event.repeat && !companion.pending) runAiCustomization();
  } else if (!typing && (event.ctrlKey || event.metaKey) && !event.altKey &&
      ((key === 'z' && event.shiftKey) || key === 'y')) {
    event.preventDefault();
    redoChange();
  } else if (modified && key === 'z' && !typing && state.history.length) {
    event.preventDefault();
    undoChange();
  } else if (key === 'escape') {
    closeTopPopovers();
    if (!byId('aiSheet')?.hidden) {
      openAiSheet(false);
      return;
    }
    if (!byId('workspace').classList.contains('inspector-collapsed')) {
      closeInspectorSheet();
      return;
    }
    if (event.target === byId('aiPrompt')) event.target.blur();
  }
}

function bindLayerControls() {
  byId('importConnectomeBtn').addEventListener('click', () => byId('fileInput').click());
  byId('loadConnectomeDemoBtn').addEventListener('click', () => loadDemo('connectome_glass'));
  byId('switchToGlassBtn').addEventListener('click', () => {
    saveBrainStyle();
    setGlassStyle();
    syncControlsFromRecipe();
    renderScene({ updateMorph: true });
  });
  byId('clearConnectomeBtn').addEventListener('click', () => {
    resetAiResults();
    state.connectomeData = null;
    state.recipe.connectome.enabled = false;
    updateDataIdentity();
    updateAuditUi();
    syncControlsFromRecipe();
    renderScene({ updateConnectome: true });
  });
  byId('jumpConnectomeStyleBtn').addEventListener('click', () => {
    document.querySelector('[data-tab="style"]').click();
    byId('connectomeStyleGroup').scrollIntoView({ block: 'nearest' });
  });
  const downloadNode = () => downloadBytes(buildSampleNodeText(), 'sample.node', 'text/plain');
  const downloadEdge = () => downloadBytes(buildSampleEdgeText(), 'sample.edge', 'text/plain');
  byId('downloadSampleNodeBtn').addEventListener('click', downloadNode);
  byId('downloadSampleEdgeBtn').addEventListener('click', downloadEdge);
  byId('downloadConnectomeBtn').addEventListener('click', () => {
    downloadNode();
    downloadEdge();
    byId('demoMenu').hidden = true;
    byId('demoMenuBtn').setAttribute('aria-expanded', 'false');
  });
  byId('showSurfaceOverlayToggle').addEventListener('change', event => {
    saveManualChange(['showSurfaceOverlay']);
    state.recipe.showSurfaceOverlay = event.target.checked;
    updateDataIdentity();
    updateAuditUi();
    syncConnectomeControls();
    scheduleRender();
  });

  for (const [id, key] of Object.entries(connectomeFields)) {
    const input = byId(id);
    if (input.type === 'range') continue;
    input.addEventListener('change', () => {
      saveManualChange(['connectome']);
      state.recipe.connectome[key] = input.type === 'checkbox' ? input.checked : input.value;
      if (key === 'enabled') {
        updateDataIdentity();
        updateAuditUi();
      }
      syncConnectomeControls();
      scheduleRender({ updateConnectome: true });
    });
  }
  for (const id of ['edgeThresholdSlider', 'nodeScaleSlider', 'edgeThicknessSlider']) {
    bindSlider(id, ['connectome'], value => {
      const settings = state.recipe.connectome;
      const thresholdKey = settings.edgeThresholdMode === 'topPct' ? 'edgeTopPct' : 'edgeThreshold';
      settings[connectomeFields[id] ?? thresholdKey] = value;
      syncConnectomeControls();
      scheduleRender({ updateConnectome: true });
    });
  }
}

// Record a continuous slider gesture once, while rendering every input change.
function bindSlider(id, keys, apply) {
  const input = byId(id);
  let recording = false;
  input.addEventListener('input', () => {
    if (!recording) saveManualChange(keys);
    recording = true;
    apply(input.valueAsNumber);
  });
  input.addEventListener('change', () => {
    recording = false;
  });
}

function bindLayoutControls() {
  for (const button of document.querySelectorAll('[data-angle]')) {
    button.addEventListener('click', () => {
      if (!SINGLE_VIEW_IDS.includes(button.dataset.angle)) return;
      saveManualChange(['singleViewId']);
      state.recipe.singleViewId = button.dataset.angle;
      syncLayoutControls(state.recipe);
      renderScene();
    });
  }
  function setWidth(width) {
    saveManualChange(['customLayout', 'paperWidthMm']);
    state.recipe.customLayout = null;
    state.recipe.paperWidthMm = width;
    state.archetypeComposition = null;
    syncControlsFromRecipe();
    if (state.recipe.archetype && state.recipe.archetype !== 'cortical_3d') {
      renderScene({ updateStyle: false });
    } else {
      composeAndMountSvg();
    }
  }
  for (const button of document.querySelectorAll('[data-width]')) {
    button.addEventListener('click', () => setWidth(Number(button.dataset.width) || null));
  }
  byId('paperWidthInput').addEventListener('change', event => {
    const value = event.target.valueAsNumber;
    if (!Number.isFinite(value)) return setWidth(null);
    setWidth(Math.max(60, Math.min(260, value)));
  });
  bindSlider('viewSpacingSlider', ['viewSpacing'], value => {
    state.recipe.viewSpacing = value;
    syncLayoutControls(state.recipe);
    composeAndMountSvg();
  });
  bindSlider('glassOpacitySlider', ['glassOpacity'], value => {
    state.recipe.glassOpacity = value / 100;
    syncLayoutControls(state.recipe);
    scheduleRender();
  });
  byId('showLateralityToggle').addEventListener('change', event => {
    saveManualChange(['showLaterality']);
    state.recipe.showLaterality = event.target.checked;
    composeAndMountSvg();
  });
}

function bindEvents() {
  initStudioTools();
  renderArchetypePillStrip();
  bindLayerControls();
  bindLayoutControls();
  const workspace = byId('workspace');
  // Canvas-First default: inspector sheet starts closed for 100% full-bleed calm workspace.
  closeInspectorSheet();

  document.addEventListener('change', event => {
    if (event.target.matches('input[type="checkbox"], #cvdSelect')) sound.playLensSwitch();
  });
  document.addEventListener('click', event => {
    const toggle = '.st-tab, [data-stage-bg], [data-hemi], [data-mat], [data-dpi], [data-preset]';
    if (event.target.closest(toggle)) sound.playLensSwitch();
    if (event.target === byId('stage')) {
      closeInspectorSheet();
      openAiSheet(false);
    }
  });
  document.querySelectorAll('.st-tab').forEach(tab => {
    tab.addEventListener('click', () => activateInspectorTab(tab.dataset.tab, { toggleIfActive: true }));
  });

  byId('openAiSheetBtn')?.addEventListener('click', () => openAiSheet());
  const aiKbd = byId('openAiSheetBtn')?.querySelector('kbd');
  if (aiKbd && typeof navigator !== 'undefined' && !/Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)) {
    aiKbd.textContent = 'Ctrl+K';
  }
  byId('closeAiSheetBtn')?.addEventListener('click', () => openAiSheet(false));

  const bindPopoverToggle = (btnId, menuId) => {
    const btn = byId(btnId);
    const menu = byId(menuId);
    if (!btn || !menu) return;
    btn.addEventListener('click', () => {
      const willOpen = menu.hidden;
      closeTopPopovers();
      menu.hidden = !willOpen;
      btn.setAttribute('aria-expanded', String(willOpen));
    });
  };
  bindPopoverToggle('demoMenuBtn', 'demoMenu');
  bindPopoverToggle('exportMenuBtn', 'exportMenu');

  document.addEventListener('click', event => {
    if (!event.target.closest('.st-menu-wrap')) {
      closeTopPopovers();
    }
  });

  // Contextual Archetype Controls
  byId('flatmapBordersToggle')?.addEventListener('change', event => {
    saveManualChange(['flatmapShowBorders']);
    state.recipe.flatmapShowBorders = event.target.checked;
    scheduleRender({ updateStyle: false });
  });
  for (const btn of document.querySelectorAll('[data-slice-orient]')) {
    btn.addEventListener('click', () => {
      saveManualChange(['sliceOrientation']);
      state.recipe.sliceOrientation = btn.dataset.sliceOrient;
      syncArchetypeUi(state.recipe);
      renderScene({ updateStyle: false });
    });
  }
  bindSlider('sliceCountSlider', ['sliceCount'], value => {
    state.recipe.sliceCount = Math.round(value);
    byId('sliceCountVal').textContent = `${state.recipe.sliceCount} 片`;
    scheduleRender({ updateStyle: false });
  });
  for (const btn of document.querySelectorAll('[data-mip-mode]')) {
    btn.addEventListener('click', () => {
      saveManualChange(['glassMipMode']);
      state.recipe.glassMipMode = btn.dataset.mipMode;
      syncArchetypeUi(state.recipe);
      renderScene({ updateStyle: false });
    });
  }
  byId('pLabelTypeSelect')?.addEventListener('change', event => {
    saveManualChange(['pLabelType']);
    state.recipe.pLabelType = event.target.value;
    updatePThresholdLabel();
    composeAndMountSvg();
  });

  byId('copyMethodsBtn')?.addEventListener('click', async () => {
    closeTopPopovers();
    const layoutMm = state.lastLayoutMm;
    const text = generateMethodsText(state.recipe, {
      templateId: state.recipe.templateId,
      atlasId: state.mode === 'csv' ? 'schaefer100' : undefined,
      inputMode: state.mode,
      hasPValues: Boolean(state.overlayData?.hasPValues),
      widthMm: layoutMm?.widthMm,
      heightMm: layoutMm?.heightMm,
      effectiveDpi: state.lastEffectiveDpi ?? state.recipe.exportDpi,
      isDemo: Boolean(state.isDemoData),
    }, 'en');
    try {
      await navigator.clipboard.writeText(text);
      showToast('已复制 COBIDAS 规范英文 Methods 段落');
      sound.playStarChime();
    } catch {
      showToast('剪贴板受限，请手动在 HTTPS 页面中重试', 3500);
    }
  });

  byId('copyBibtexBtn')?.addEventListener('click', async () => {
    closeTopPopovers();
    const bib = generateBibtexCitations(state.recipe, {
      templateId: state.recipe.templateId,
    });
    try {
      await navigator.clipboard.writeText(bib);
      showToast('已复制方法学与色带引用 BibTeX');
      sound.playStarChime();
    } catch {
      showToast('剪贴板受限，请手动在 HTTPS 页面中重试', 3500);
    }
  });

  byId('toggleInspectorBtn').addEventListener('click', () => {
    closeInspectorSheet();
    sound.playDrawerToggle(false);
  });

  byId('resetCustomLayout').addEventListener('click', () => {
    saveManualChange(['customLayout', 'customViews', 'annotations']);
    state.recipe.customLayout = null;
    const previousViews = state.recipe.customViews;
    state.recipe.customViews = [];
    reanchorViews(state.recipe, previousViews);
    syncControlsFromRecipe();
    renderScene();
  });
  document.querySelectorAll('#demoMenu [data-demo]').forEach(btn => {
    btn.addEventListener('click', () => {
      loadDemo(btn.dataset.demo);
      sound.playHeatmapActivate();
    });
  });
  byId('downloadSampleCsvBtn').addEventListener('click', () => {
    const tpl = renderer.getActiveTemplate();
    if (!tpl) return;
    const csv = buildSchaeferDemoCsv(tpl.regions, { includeAuditIssues: false });
    downloadBytes(csv, 'Schaefer100_template.csv', 'text/csv;charset=utf-8');
    byId('demoMenu').hidden = true;
  });

  const triggerPicker = () => byId('fileInput').click();
  byId('importBtn').addEventListener('click', triggerPicker);
  byId('dropzone').addEventListener('click', triggerPicker);
  byId('dropzone').addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      triggerPicker();
    }
  });
  byId('fileInput').addEventListener('change', event => {
    importFiles(event.target.files);
    event.target.value = '';
  });

  let dragDepth = 0;
  window.addEventListener('dragenter', event => {
    event.preventDefault();
    dragDepth++;
    byId('dropOverlay').hidden = false;
  });
  window.addEventListener('dragover', event => event.preventDefault());
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) byId('dropOverlay').hidden = true;
  });
  window.addEventListener('drop', event => {
    event.preventDefault();
    dragDepth = 0;
    byId('dropOverlay').hidden = true;
    importFiles(event.dataTransfer?.files);
  });

  byId('acceptCurrentData').addEventListener('click', () => {
    state.expectedIdentity = null;
    updateDataIdentity();
    updateAuditUi();
    showToast('已确认使用当前数据，可以导出。');
  });
  byId('toggleAuditDetailBtn').addEventListener('click', () => {
    const detail = byId('auditDetail');
    detail.hidden = !detail.hidden;
    const closedLabel = state.mode === 'nifti' ? '空间说明 ▾' : '查看异常 ▾';
    const openLabel = state.mode === 'nifti' ? '收起说明 ▴' : '收起异常 ▴';
    byId('toggleAuditDetailBtn').textContent = detail.hidden ? closedLabel : openLabel;
  });
  ['colRegionSelect', 'colEffectSelect', 'colPSelect'].forEach(id => {
    byId(id).addEventListener('change', reapplyCsvWithSelectedColumns);
  });
  byId('projectionModeSelect').addEventListener('change', event => {
    state.recipe.projectionMode = event.target.value;
    if (state.mode === 'nifti' && state.activeVolume) {
      applyContinuousVolume(state.activeVolume, { autoRange: false });
    }
  });

  byId('exportSvgBtn').addEventListener('click', () => {
    closeTopPopovers();
    exportHybridSvg();
  });
  byId('exportPngBtn').addEventListener('click', () => {
    closeTopPopovers();
    exportHiResPng();
  });
  byId('saveRecipeBtn').addEventListener('click', () => {
    closeTopPopovers();
    if (state.isSwitchingTemplate) return;
    const json = JSON.stringify(sanitizeRecipe(state.recipe), null, 2);
    downloadBytes(json, 'figure_recipe.brainfig.json', 'application/json;charset=utf-8');
    showToast('已导出 .brainfig.json 配方文件');
  });
  byId('downloadCsvBtn').addEventListener('click', () => {
    if (state.mode !== 'csv' || !state.rawCsvText) {
      showToast('当前为 NIfTI 体素投影模式，无可导出 CSV');
      return;
    }
    downloadBytes(state.rawCsvText, 'brain_stats.csv', 'text/csv;charset=utf-8');
  });

  bindSlider('inflationSlider', ['inflation'], value => {
    state.recipe.inflation = value / 100;
    byId('inflationVal').textContent = `${value}%`;
    scheduleRender({ updateMorph: true, updateStyle: true });
  });
  byId('cvdSelect').addEventListener('change', event => {
    saveManualChange(['cvdMode']);
    state.recipe.cvdMode = event.target.value;
    renderColormapGrid();
    scheduleRender({ updateStyle: true });
  });
  document.querySelectorAll('.st-hud-seg button').forEach(btn => {
    btn.addEventListener('click', () => {
      saveManualChange(['stageBg']);
      state.recipe.stageBg = btn.dataset.stageBg;
      syncControlsFromRecipe();
      composeAndMountSvg();
    });
  });

  document.querySelectorAll('#presetCardList .st-preset-card').forEach(card => {
    card.addEventListener('click', () => {
      saveManualChange(['customLayout', 'presetId']);
      state.recipe.customLayout = null;
      state.recipe.presetId = card.dataset.preset;
      syncControlsFromRecipe();
      renderScene();
    });
  });
  document.querySelectorAll('#hemiSeg button').forEach(btn => {
    btn.addEventListener('click', () => {
      saveManualChange(['hemisphereFilter']);
      state.recipe.hemisphereFilter = btn.dataset.hemi;
      syncControlsFromRecipe();
      renderScene();
    });
  });
  byId('templateSelect').addEventListener('change', async event => {
    const nextId = event.target.value;
    const columns = currentCsvColumns();
    await switchTemplateSafely(nextId, () => {
      reanchorViews(state.recipe, state.recipe.customViews, true);
      if (state.mode === 'nifti' && state.activeVolume) {
        applyContinuousVolume(state.activeVolume, { autoRange: false });
      } else if (state.mode === 'csv' && state.rawCsvText) {
        applyCsvText(state.rawCsvText, { autoRange: false, keepTitle: true, columns });
      } else {
        renderScene({ updateMorph: true, updateStyle: true });
      }
    });
  });
  const textFields = {
    panelTagInput: 'panelTag',
    titleInput: 'title',
    metricSymInput: 'metricSymbol',
    metricLabelInput: 'metricLabel',
  };
  for (const [id, key] of Object.entries(textFields)) {
    const input = byId(id);
    let lastEdit = null;
    input.addEventListener('input', () => {
      if (lastEdit && state.history.at(-1) === lastEdit) return;
      saveManualChange([key, 'editState']);
      lastEdit = state.history.at(-1);
    });
    input.addEventListener('blur', () => {
      lastEdit = null;
    });
  }
  byId('panelTagInput').addEventListener('input', event => {
    delete state.recipe.editState.textOverrides['header:panelTag'];
    state.recipe.panelTag = event.target.value;
    composeAndMountSvg();
  });
  byId('metricSymInput').addEventListener('input', event => {
    delete state.recipe.editState.textOverrides['colorbar:label'];
    state.metricSymbolSource = 'user';
    state.recipe.metricSymbol = event.target.value;
    composeAndMountSvg();
  });
  byId('titleInput').addEventListener('input', event => {
    state.titleSource = 'user';
    delete state.recipe.editState.textOverrides['header:title'];
    state.recipe.title = event.target.value;
    composeAndMountSvg();
  });
  byId('metricLabelInput').addEventListener('input', event => {
    state.metricLabelSource = 'user';
    delete state.recipe.editState.textOverrides['colorbar:label'];
    state.recipe.metricLabel = event.target.value;
    composeAndMountSvg();
  });

  byId('unthresholdedToggle')?.addEventListener('change', event => {
    saveManualChange(['unthresholded']);
    state.recipe.unthresholded = event.target.checked;
    syncControlsFromRecipe();
    scheduleRender({ updateStyle: true });
  });
  byId('dualCodingToggle').addEventListener('change', event => {
    saveManualChange(['dualCoding']);
    state.recipe.dualCoding = event.target.checked;
    scheduleRender({ updateStyle: true });
  });
  byId('contourToggle').addEventListener('change', event => {
    saveManualChange(['contourEnabled']);
    state.recipe.contourEnabled = event.target.checked;
    syncControlsFromRecipe();
    scheduleRender({ updateStyle: true });
  });
  document.querySelectorAll('#borderStyleSeg button').forEach(btn => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.borderStyle;
      saveManualChange(['parcelBorder', 'contourEnabled']);
      if (mode === 'hairline') {
        state.recipe.parcelBorder = 'hairline';
        state.recipe.contourEnabled = false;
      } else if (mode === 'sig_contour') {
        state.recipe.parcelBorder = 'none';
        state.recipe.contourEnabled = true;
      } else {
        state.recipe.parcelBorder = 'none';
        state.recipe.contourEnabled = false;
      }
      sound.playLensSwitch();
      syncControlsFromRecipe();
      scheduleRender({ updateStyle: true });
    });
  });
  document.querySelectorAll('#shadingModeSeg button').forEach(btn => {
    btn.addEventListener('click', () => {
      saveManualChange(['shadingMode']);
      state.recipe.shadingMode = btn.dataset.shadingMode;
      sound.playLensSwitch();
      syncControlsFromRecipe();
      scheduleRender({ updateStyle: true });
    });
  });
  document.querySelectorAll('#paperToneSeg button').forEach(btn => {
    btn.addEventListener('click', () => {
      const tone = btn.dataset.paperTone;
      if (!Object.hasOwn(PAPER_THEMES, tone)) return;
      saveManualChange(['paperTone']);
      state.recipe.paperTone = tone;
      sound.playLensSwitch();
      syncControlsFromRecipe();
      scheduleRender({ updateStyle: true });
    });
  });
  byId('lightingRigSelect')?.addEventListener('change', event => {
    saveManualChange(['lightingRig']);
    state.recipe.lightingRig = event.target.value;
    sound.playLensSwitch();
    syncControlsFromRecipe();
    scheduleRender({ updateStyle: true });
  });
  byId('pThreshInput').addEventListener('change', event => {
    saveManualChange(['pThreshold']);
    state.recipe.pThreshold = clampPThreshold(event.target.value, state.recipe.pThreshold);
    event.target.value = String(state.recipe.pThreshold);
    scheduleRender({ updateStyle: true });
  });
  byId('effThreshInput').addEventListener('change', event => {
    const value = Number(event.target.value);
    if (Number.isFinite(value) && value >= 0) {
      saveManualChange(['effectThreshold']);
      state.recipe.effectThreshold = value;
      scheduleRender({ updateStyle: true });
    }
  });
  byId('zeroLockToggle').addEventListener('change', event => {
    saveManualChange(['zeroLock', 'vmin', 'vmax']);
    state.recipe.zeroLock = event.target.checked;
    if (state.recipe.zeroLock) {
      const peak = Math.max(Math.abs(state.recipe.vmin), Math.abs(state.recipe.vmax)) || 1;
      state.recipe.vmin = -peak;
      state.recipe.vmax = peak;
      byId('vminInput').value = String(state.recipe.vmin);
      byId('vmaxInput').value = String(state.recipe.vmax);
    }
    scheduleRender({ updateStyle: true });
  });
  byId('vminInput').addEventListener('change', event => {
    const value = Number(event.target.value);
    if (Number.isFinite(value) && value < state.recipe.vmax) {
      saveManualChange(['vmin']);
      state.recipe.vmin = value;
      scheduleRender({ updateStyle: true });
    }
  });
  byId('vmaxInput').addEventListener('change', event => {
    const value = Number(event.target.value);
    if (Number.isFinite(value) && value > state.recipe.vmin) {
      saveManualChange(['vmax']);
      state.recipe.vmax = value;
      scheduleRender({ updateStyle: true });
    }
  });
  document.querySelectorAll('#materialSeg button').forEach(btn => {
    btn.addEventListener('click', () => {
      saveBrainStyle();
      state.recipe.material = btn.dataset.mat;
      reconcileStyleAndMaterial(state.recipe, 'material');
      syncControlsFromRecipe();
      scheduleRender({ updateStyle: true });
    });
  });
  bindSlider('aoSlider', ['concavityStrength'], value => {
    state.recipe.concavityStrength = value / 100;
    byId('aoVal').textContent = `${value}%`;
    scheduleRender({ updateStyle: true });
  });

  byId('clearAnnBtn').addEventListener('click', () => {
    if (!state.recipe.annotations.length) return;
    saveAnnotations();
    sound.playDrawerToggle(false);
    state.recipe.annotations = [];
    renderAnnotationList();
    composeAndMountSvg();
  });
  byId('showOrientToggle').addEventListener('change', event => {
    saveManualChange(['showOrientation']);
    state.recipe.showOrientation = event.target.checked;
    if (state.recipe.archetype !== 'cortical_3d') {
      renderScene({ updateStyle: false });
    } else {
      composeAndMountSvg();
    }
  });
  byId('showCbarToggle').addEventListener('change', event => {
    saveManualChange(['showColorbar']);
    state.recipe.showColorbar = event.target.checked;
    if (state.recipe.archetype !== 'cortical_3d') {
      renderScene({ updateStyle: false });
    } else {
      composeAndMountSvg();
    }
  });
  byId('showDualLegToggle').addEventListener('change', event => {
    saveManualChange(['showDualLegend']);
    state.recipe.showDualLegend = event.target.checked;
    if (state.recipe.archetype !== 'cortical_3d') {
      renderScene({ updateStyle: false });
    } else {
      composeAndMountSvg();
    }
  });
  byId('transparentBgToggle').addEventListener('change', event => {
    saveManualChange(['transparentBg']);
    state.recipe.transparentBg = event.target.checked;
    composeAndMountSvg();
  });
  document.querySelectorAll('#dpiSeg button').forEach(btn => {
    btn.addEventListener('click', () => {
      saveManualChange(['exportDpi']);
      state.recipe.exportDpi = Number(btn.dataset.dpi);
      syncControlsFromRecipe();
      composeAndMountSvg();
    });
  });

  byId('paperSheet').addEventListener('click', handleCanvasClick);
  window.addEventListener('beforeunload', () => renderer.dispose());
}

function registerStudioServiceWorker() {
  if (
    typeof navigator === 'undefined' ||
    !('serviceWorker' in navigator) ||
    window.location.protocol !== 'https:'
  ) {
    return;
  }
  navigator.serviceWorker.register('../sw.js', { scope: '../' }).catch(() => {});
}

async function boot() {
  byId('templateSelect').disabled = true;
  bindEvents();
  document.addEventListener('keydown', handleStudioShortcut);
  syncControlsFromRecipe();
  registerStudioServiceWorker();
  try {
    await renderer.loadTemplate(state.recipe.templateId);
    byId('templateSelect').disabled = false;
    loadDemo('schaefer_clean', { silent: true });
  } catch (err) {
    byId('paperLoading').textContent = `初始化失败：${err.message}`;
    console.error(err);
  }
}

boot();
