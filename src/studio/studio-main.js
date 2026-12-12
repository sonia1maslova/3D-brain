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
  buildThreeStopCustomColormap,
  sampleColormap,
  clampPThreshold,
  COLORMAP_LIST,
  colormapCssGradient,
  evaluateDualCoding,
} from './colormaps.js';
import {
  BRAIN_STYLES,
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
  metricLabelSource: 'auto',
  metricSymbolSource: 'auto',
  aiConfig: null,
  isSwitchingTemplate: false,
  comparing: false,
  viewImages: {},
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
  byId('editUndo').disabled = false;
  if (companion.lastResult?.entryId && !activeAiRecord()) byId('aiActions').hidden = true;
  return record.id;
}

function saveManualChange(keys) {
  const before = Object.fromEntries(keys.map(key => [key, structuredClone(state.recipe[key])]));
  pushHistory({ type: 'manual', before });
}

function saveBrainStyle() {
  saveManualChange(['brainStyle', 'inflation', 'material', 'concavityStrength']);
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
      renderAnnotationList();
      composeAndMountSvg();
    },
    record: saveVectorChange,
    undo: () => undoChange(),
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
  Object.values(BRAIN_STYLES).forEach((style, index) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'st-preset-card';
    card.dataset.brainStyle = style.id;
    const name = document.createElement('strong');
    name.textContent = style.name;
    const description = document.createElement('span');
    description.textContent = style.desc;
    card.append(name, description);
    card.addEventListener('click', () => {
      saveBrainStyle();
      Object.assign(state.recipe, {
        brainStyle: style.id,
        inflation: style.defaultInflation,
        material: style.defaultMaterial,
        concavityStrength: style.defaultConcavity,
      });
      reconcileStyleAndMaterial(state.recipe);
      sound.playNetworkGlow(index);
      syncControlsFromRecipe();
      scheduleRender({ updateMorph: true });
    });
    grid.append(card);
  });

  byId('reverseColormap').addEventListener('click', () => {
    state.recipe.colormapReversed = !state.recipe.colormapReversed;
    sound.playLensSwitch();
    renderColormapGrid();
    scheduleRender();
  });
  for (const input of document.querySelectorAll('.st-picker input')) {
    input.addEventListener('input', () => {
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
  byId('customGradient').style.background = colormapCssGradient(
    'custom', cvdMode, customColormap || pickerColormap(), colormapReversed
  );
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
  byId('paperSheet').style.aspectRatio = widthMm + ' / ' + heightMm;
  byId('rulerMeta').textContent =
    `${widthMm} × ${heightMm} mm · ${dpi} DPI · Arial Bold ${fontPt} pt`;

  const xHost = byId('rulerTicksX');
  xHost.textContent = '';
  for (let mm = 0; mm <= widthMm; mm += 10) {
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
  for (let mm = 0; mm <= heightMm; mm += 10) {
    const tick = document.createElement('div');
    const isMajor = mm % 20 === 0;
    tick.className = isMajor ? 'st-tick-y major' : 'st-tick-y';
    tick.style.top = `${(mm / heightMm) * 100}%`;
    yHost.appendChild(tick);
  }

  const frame = byId('artboardFrame');
  frame.style.setProperty('--sheet-ratio', String(widthMm / heightMm));
  frame.style.maxWidth = state.recipe.customLayout
    ? `calc((100vh - 195px) * ${widthMm / heightMm} + 24px)`
    : '';
  frame.classList.toggle('narrow-single', widthMm <= 95);
  frame.classList.toggle('mid-15', widthMm > 95 && widthMm <= 145);
}

function renderColormapGrid() {
  syncPaletteTools();
  const host = byId('colormapGrid');
  host.textContent = '';
  const { colormap, customColormap, cvdMode } = state.recipe;
  const swatches = [...COLORMAP_LIST];
  if (colormap === 'custom' && customColormap) {
    swatches.unshift({ ...customColormap, id: 'custom' });
  }
  for (const [index, cm] of swatches.entries()) {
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
      state.recipe.colormap = cm.id;
      syncControlsFromRecipe();
      scheduleRender({ updateStyle: true });
    });
    host.appendChild(btn);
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
  if (state.recipe.pLabelType === 'p_fdr') {
    const subEl = document.createElement('sub');
    subEl.textContent = 'FDR';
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
    box.className = 'st-audit st-audit-warn';
    summary.textContent = `实验性近似投影 (${state.activeVolume.name})`;
    detailBtn.hidden = false;
    detailBtn.textContent = detail.hidden ? '空间说明 ▾' : '收起说明 ▴';
    appendAuditSection(detail, '空间配准说明（请核对）：', [
      `当前直接以 ${state.recipe.templateId} 显示表面 RAS 坐标近似采样 MNI152 体素，未经非线性 Registration Fusion 配准。`,
      '如需期刊级精确定位，建议使用分区统计 CSV 映射或先用 Workbench / neuromaps 投影为原生表面文件。',
    ]);
    topStatus.textContent =
      `实验性 NIfTI 近似投影 · ${state.recipe.templateId} · ${state.activeVolume.dims.join('×')}`;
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

function syncControlsFromRecipe() {
  const recipe = state.recipe;
  document.body.dataset.stageBg = recipe.stageBg || 'porcelain';
  for (const card of document.querySelectorAll('[data-brain-style]')) {
    const active = card.dataset.brainStyle === recipe.brainStyle;
    card.classList.toggle('active', active);
    card.setAttribute('aria-pressed', String(active));
    if (card.dataset.brainStyle === 'brainnet_smooth') {
      const template = recipe.templateId === 'fsLR32k' ? 'fs_LR 32k' : 'fsaverage5';
      card.title = '对当前 ' + template + ' 皮层表面进行 BrainNet 风格平滑';
    }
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
    const selected = !recipe.customLayout && card.dataset.preset === recipe.presetId;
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
  byId('dualCodingToggle').checked = recipe.dualCoding;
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

function projectAnnotationsForRecipe(recipe, dims = { widthPx: 640, heightPx: 480 }) {
  const map = new Map();
  for (const ann of recipe.annotations) {
    if (ann.hemi && Number.isInteger(ann.vertexIndex)) {
      const projected = renderer.projectAnnotationForView(ann, ann.viewId, {
        ...dims, customViews: recipe.customViews,
      });
      if (projected) {
        map.set(ann.id, projected);
      }
    }
  }
  return map;
}

function composeAndMountSvg() {
  const layout = computeJournalLayout(state.recipe);
  buildPhysicalRuler(
    layout.widthMm,
    layout.heightMm,
    layout.fontPt,
    state.recipe.exportDpi
  );

  const projected = projectAnnotationsForRecipe(state.recipe);
  const svg = buildHybridSvg(state.recipe, state.viewImages, {
    hasPValues: Boolean(state.overlayData?.hasPValues),
    projectedAnnotations: projected,
  });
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

function renderScene({ updateMorph = false, updateStyle = false } = {}) {
  const tpl = renderer.getActiveTemplate();
  if (!tpl) return;
  if (updateMorph) renderer.applyMorph(state.recipe.inflation, state.recipe.brainStyle);
  if (updateStyle || updateMorph) {
    renderer.applyOverlayAndStyle(state.overlayData, state.recipe);
  }
  const { viewIds } = computeJournalLayout(state.recipe);
  state.viewImages = renderer.renderViews(viewIds, state.recipe, {
    widthPx: 640,
    heightPx: 480,
  });
  composeAndMountSvg();
}

function scheduleRender(opts = { updateStyle: true }) {
  clearTimeout(state.renderTimer);
  state.renderTimer = setTimeout(() => renderScene(opts), 20);
}

function currentDataIdentity() {
  return sanitizeDataIdentity({
    mode: state.mode,
    sourceName: state.sourceName,
    contentHash: state.dataContentHash,
    isDemo: state.isDemoData,
  });
}

function updateDataIdentity() {
  const current = currentDataIdentity();
  if (state.mode === 'csv' && state.csvMapping) {
    const { regionCol, effectCol, pCol } = state.csvMapping.columns;
    Object.assign(current, { regionCol, effectCol, pCol: pCol || '' });
  }
  state.dataMismatchWarning = dataMismatch(state.expectedIdentity, current);
  if (!state.dataMismatchWarning) state.expectedIdentity = null;
  // Keep the expected source in saved recipes until the user accepts a mismatch.
  state.recipe.dataIdentity = state.expectedIdentity ?? current;
}

function csvColumnsFromIdentity(identity) {
  if (identity?.mode !== 'csv' || !identity.regionCol) return currentCsvColumns();
  const { regionCol, effectCol, pCol } = identity;
  return { regionCol, effectCol, pCol: pCol || null };
}

function setDatasetLabels({ title, metricLabel, metricSymbol }) {
  if (state.titleSource === 'auto') state.recipe.title = title;
  if (state.metricLabelSource === 'auto') state.recipe.metricLabel = metricLabel;
  if (state.metricSymbolSource === 'auto') state.recipe.metricSymbol = metricSymbol;
}

function applyCsvText(rawText, {
  autoRange = true,
  keepTitle = false,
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
    if (!dataMismatch(state.expectedIdentity, current)) {
      columns = csvColumnsFromIdentity(state.expectedIdentity);
    }
    // Trying another file must not overwrite the imported scale while the guard is pending.
    autoRange = false;
    keepTitle = true;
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

  state.recipe.pLabelType = mapping.columns.pLabelType || 'p';
  if (autoRange) {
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
  return resolveViewSpecs(preset.views, recipe.hemisphereFilter, recipe.customViews);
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
  const clean = sanitizeRecipe(importedRecipe);
  const templateChanged = clean.templateId !== state.recipe.templateId;
  const projectionChanged = clean.projectionMode !== state.recipe.projectionMode;
  const restore = () => {
    resetAiResults();
    state.dataMismatchWarning = dataMismatch(clean.dataIdentity, currentDataIdentity());
    state.expectedIdentity = state.dataMismatchWarning ? clean.dataIdentity : null;
    state.recipe = clean;
    state.titleSource = 'user';
    state.metricLabelSource = 'user';
    state.metricSymbolSource = 'user';
    renderer.applyMorph(clean.inflation, clean.brainStyle);
    if (state.mode === 'nifti' && state.activeVolume && (templateChanged || projectionChanged)) {
      applyContinuousVolume(state.activeVolume, { autoRange: false });
    } else if (state.mode === 'csv' && state.rawCsvText) {
      const columns = state.dataMismatchWarning
        ? currentCsvColumns()
        : csvColumnsFromIdentity(clean.dataIdentity);
      applyCsvText(state.rawCsvText, { autoRange: false, keepTitle: true, columns });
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
  sound.playHeatmapActivate();
  if (state.dataMismatchWarning) {
    revealMismatch();
    showToast('仅还原排版样式，数据来源不一致。请加载原始数据或在数据面板确认。', 4500);
    return;
  }
  showToast('已从 ' + sourceLabel + ' 还原全部出图配方');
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

function prepareFrozenExport() {
  endComparison();
  const frozenRecipe = sanitizeRecipe(structuredClone(state.recipe));
  const layout = computeJournalLayout(frozenRecipe);
  const { viewBoxes, viewIds } = layout;
  const dims = exportViewDimensions(
    viewBoxes, frozenRecipe.exportDpi, renderer.getMaxTextureSize()
  );

  // A pending slider update or comparison can leave the GPU buffers one frame behind.
  renderer.applyMorph(frozenRecipe.inflation, frozenRecipe.brainStyle);
  renderer.applyOverlayAndStyle(state.overlayData, frozenRecipe);
  const hiImages = renderer.renderViews(viewIds, frozenRecipe, dims);
  const projected = projectAnnotationsForRecipe(frozenRecipe, dims);
  const svg = buildHybridSvg(frozenRecipe, hiImages, {
    hasPValues: Boolean(state.overlayData?.hasPValues),
    projectedAnnotations: projected,
  });
  parseStudioSvg(svg);
  const safeName = (frozenRecipe.title || 'brain-figure')
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '_')
    .slice(0, 40);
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
    const { frozenRecipe, layout, svg, safeName, effectiveDpi } = prepareFrozenExport();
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
    const { frozenRecipe, layout, svg, safeName, effectiveDpi } = prepareFrozenExport();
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
  if (state.recipe.annotations.length >= MAX_ANNOTATIONS) {
    showToast('最多支持 ' + MAX_ANNOTATIONS + ' 条标注，请先删除部分标注后再添加');
    return;
  }
  const svgEl = byId('svgHost').querySelector('svg');
  if (!svgEl) return;
  const rect = svgEl.getBoundingClientRect();
  if (!rect.width || !rect.height) return;

  const layout = computeJournalLayout(state.recipe);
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
      label: 'L · dlPFC',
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
      label: 'L · mPFC',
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
      : 'Cortical Effect Size Map (Cognitive Control)',
    metricLabel: 'Effect Size',
    metricSymbol: 'd',
  };
  if (!state.expectedIdentity) {
    state.recipe.annotations = includeAuditIssues ? [] : buildDefaultDemoAnnotations();
  }
  applyCsvText(csv, { demoLabels, sourceName, isDemo: true });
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
  companion.lastResult = null;
  state.comparing = false;
  byId('aiResults').hidden = true;
  byId('aiStarters').open = true;
  setAiStatus();
}

function studioSummary() {
  const overlay = state.overlayData;
  if (overlay?.type !== 'parcel') {
    return { mode: state.mode, hasPValues: false, effectRange: overlay?.effectRange };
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
    dataIdentity: { mode: state.mode, sourceName: source },
  }, summary);
  const messages = buildCustomizerMessages(byId('aiPrompt').value.trim(), context);
  const body = { model: byId('aiModel').value.trim(), messages, temperature: 0.2 };
  return { body, context };
}

function refreshAiPreview() {
  if (!companion.initialized || !document.querySelector('.ai-panel.active')) return;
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
  showAiSettings(expand || !ready);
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

function createDiffRow({ key, label, before, after, targetTab }) {
  const tabs = { layout: '版式', style: '配色', annotate: '标注' };
  const row = document.createElement('div');
  row.className = 'ai-diff';
  const values = document.createElement('div');
  const field = document.createElement('small');
  field.textContent = label;
  values.append(field, `${displayDiffValue(key, before)} → ${displayDiffValue(key, after)}`);
  const jump = document.createElement('button');
  jump.type = 'button';
  jump.className = 'st-link-btn st-ai-diff-link';
  jump.textContent = '→ ' + tabs[targetTab];
  jump.addEventListener('click', () => document.querySelector(`[data-tab="${targetTab}"]`).click());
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
  syncControlsFromRecipe();
  renderScene({ updateMorph: true });
}

function activeAiRecord() {
  const id = companion.lastResult?.entryId;
  return state.history.find(entry => entry.type === 'ai' && entry.id === id);
}

function undoChange(entryId = null) {
  if (state.isSwitchingTemplate) return;
  editor.cancelDrag();
  endComparison();
  const change = undoStudioChange(state.recipe, state.history, entryId);
  if (!change) return;
  const { recipe, record } = change;
  reconcileStyleAndMaterial(recipe);
  if (record.type !== 'ai') {
    applyStudioSnapshot(recipe);
    return;
  }
  state.templateLoadSeq++;
  if (record.changedKeys.includes('customViews') && !record.touchedAnnotations) {
    reanchorViews(recipe, state.recipe.customViews);
  }
  applyStudioSnapshot(recipe);
  companion.lastResult = record.previousResult;
  if (companion.lastResult) {
    renderAiResults(companion.lastResult.prompt, companion.lastResult.result);
  } else {
    byId('aiResults').hidden = true;
    byId('aiStarters').open = true;
  }
  showToast('已撤销 AI 改动');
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
    byId('workspace').classList.remove('inspector-collapsed');
    document.querySelector('[data-tab="ai"]').click();
    byId('aiPrompt').focus();
  } else if (modified && key === 'enter' && event.target === byId('aiPrompt')) {
    event.preventDefault();
    if (!event.repeat && !companion.pending) runAiCustomization();
  } else if (modified && key === 'z' && !typing && state.history.length) {
    event.preventDefault();
    undoChange();
  } else if (key === 'escape') {
    if (event.target === byId('aiPrompt')) event.target.blur();
    if (!editing && matchMedia('(max-width: 1220px)').matches) {
      byId('workspace').classList.add('inspector-collapsed');
    }
  }
}

function bindEvents() {
  initStudioTools();
  const workspace = byId('workspace');
  const drawer = matchMedia('(max-width: 1220px)');
  workspace.classList.toggle('inspector-collapsed', drawer.matches);
  drawer.addEventListener('change', () => {
    workspace.classList.toggle('inspector-collapsed', drawer.matches);
  });
  document.addEventListener('change', event => {
    if (event.target.matches('input[type="checkbox"], #cvdSelect')) sound.playLensSwitch();
  });
  document.addEventListener('click', event => {
    const toggle = '.st-tab, [data-stage-bg], [data-hemi], [data-mat], [data-dpi], [data-preset]';
    if (event.target.closest(toggle)) sound.playLensSwitch();
  });
  document.querySelectorAll('.st-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.tab;
      const panels = document.querySelector('.st-tab-panels');
      panels.classList.toggle('ai-active', target === 'ai');
      panels.scrollTop = 0;
      document.querySelectorAll('.st-tab').forEach(tabButton => {
        const active = tabButton.dataset.tab === target;
        tabButton.classList.toggle('active', active);
        tabButton.setAttribute('aria-selected', String(active));
      });
      document.querySelectorAll('.st-panel').forEach(panel => {
        panel.classList.toggle('active', panel.dataset.panel === target);
      });
      if (target === 'ai') initializeAiPanel();
    });
  });

  byId('toggleInspectorBtn').addEventListener('click', () => {
    const closed = workspace.classList.toggle('inspector-collapsed');
    sound.playDrawerToggle(!closed);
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
  byId('demoMenuBtn').addEventListener('click', () => {
    const menu = byId('demoMenu');
    const next = menu.hidden;
    menu.hidden = !next;
    byId('demoMenuBtn').setAttribute('aria-expanded', String(next));
  });
  document.addEventListener('click', event => {
    if (!event.target.closest('.st-menu-wrap')) {
      byId('demoMenu').hidden = true;
      byId('demoMenuBtn').setAttribute('aria-expanded', 'false');
    }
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
    const file = event.target.files?.[0];
    if (file) handleDroppedOrSelectedFile(file);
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
    const file = event.dataTransfer?.files?.[0];
    if (file) handleDroppedOrSelectedFile(file);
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

  byId('exportSvgBtn').addEventListener('click', exportHybridSvg);
  byId('exportPngBtn').addEventListener('click', exportHiResPng);
  byId('saveRecipeBtn').addEventListener('click', () => {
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

  byId('inflationSlider').addEventListener('input', event => {
    state.recipe.inflation = Number(event.target.value) / 100;
    byId('inflationVal').textContent = `${event.target.value}%`;
    scheduleRender({ updateMorph: true, updateStyle: true });
  });
  byId('cvdSelect').addEventListener('change', event => {
    state.recipe.cvdMode = event.target.value;
    renderColormapGrid();
    scheduleRender({ updateStyle: true });
  });
  document.querySelectorAll('.st-hud-seg button').forEach(btn => {
    btn.addEventListener('click', () => {
      state.recipe.stageBg = btn.dataset.stageBg;
      syncControlsFromRecipe();
    });
  });

  document.querySelectorAll('#presetCardList .st-preset-card').forEach(card => {
    card.addEventListener('click', () => {
      saveManualChange(['customLayout', 'presetId']);
      state.recipe.customLayout = null;
      state.recipe.presetId = card.dataset.preset;
      syncControlsFromRecipe();
      renderScene({ updateStyle: false });
    });
  });
  document.querySelectorAll('#hemiSeg button').forEach(btn => {
    btn.addEventListener('click', () => {
      state.recipe.hemisphereFilter = btn.dataset.hemi;
      syncControlsFromRecipe();
      renderScene({ updateStyle: false });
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

  byId('dualCodingToggle').addEventListener('change', event => {
    state.recipe.dualCoding = event.target.checked;
    scheduleRender({ updateStyle: true });
  });
  byId('contourToggle').addEventListener('change', event => {
    state.recipe.contourEnabled = event.target.checked;
    scheduleRender({ updateStyle: true });
  });
  byId('pThreshInput').addEventListener('change', event => {
    state.recipe.pThreshold = clampPThreshold(event.target.value, state.recipe.pThreshold);
    event.target.value = String(state.recipe.pThreshold);
    scheduleRender({ updateStyle: true });
  });
  byId('effThreshInput').addEventListener('change', event => {
    const value = Number(event.target.value);
    if (Number.isFinite(value) && value >= 0) {
      state.recipe.effectThreshold = value;
      scheduleRender({ updateStyle: true });
    }
  });
  byId('zeroLockToggle').addEventListener('change', event => {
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
      state.recipe.vmin = value;
      scheduleRender({ updateStyle: true });
    }
  });
  byId('vmaxInput').addEventListener('change', event => {
    const value = Number(event.target.value);
    if (Number.isFinite(value) && value > state.recipe.vmin) {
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
  byId('aoSlider').addEventListener('input', event => {
    state.recipe.concavityStrength = Number(event.target.value) / 100;
    byId('aoVal').textContent = `${event.target.value}%`;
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
    state.recipe.showOrientation = event.target.checked;
    composeAndMountSvg();
  });
  byId('showCbarToggle').addEventListener('change', event => {
    state.recipe.showColorbar = event.target.checked;
    composeAndMountSvg();
  });
  byId('showDualLegToggle').addEventListener('change', event => {
    state.recipe.showDualLegend = event.target.checked;
    composeAndMountSvg();
  });
  byId('transparentBgToggle').addEventListener('change', event => {
    state.recipe.transparentBg = event.target.checked;
    composeAndMountSvg();
  });
  document.querySelectorAll('#dpiSeg button').forEach(btn => {
    btn.addEventListener('click', () => {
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
