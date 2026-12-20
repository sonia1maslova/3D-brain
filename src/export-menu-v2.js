/**
 * Dynamic #exportMenu extensions:
 *  1. Publication-grade 4-view PNG export disclosure (Whole-Brain & Cortical Medial presets,
 *     transparent or solid background, optional labels & active legend).
 *  2. Copy Full View State Link (camera + background + shell style + explode + linked tracts +
 *     network/function + up to 25 projected coordinates).
 *
 * Mounted dynamically via JS so `docs/index.html` stays strictly under the 100 KiB budget.
 */

import { exportFourView } from './four-view-export.js';

export function mountExportMenuExtras({
  document,
  getLanguage = () => 'zh',
  getScene = () => null,
  getExportMeta = () => ({}),
  onCopyStateLink = () => {},
  onDownloadBlob = () => {},
  onBeforeExport = () => {},
  onNotify = () => {},
} = {}) {
  const menu = document.getElementById('exportMenu');
  const screenshotBtn = document.getElementById('screenshot');
  if (!menu) {
    return { setLanguage() {}, syncState() {} };
  }

  const disclosure = document.createElement('details');
  disclosure.id = 'fourViewDisclosure';
  disclosure.className = 'export-four-view';

  const summary = document.createElement('summary');
  summary.className = 'export-four-view-summary';
  const summaryLabel = document.createElement('span');
  const summaryExt = document.createElement('span');
  summaryExt.className = 'export-ext-tag';
  summaryExt.textContent = '.png';
  summary.append(summaryLabel, summaryExt);

  const panel = document.createElement('div');
  panel.className = 'export-four-view-body';

  const layoutRow = document.createElement('div');
  layoutRow.className = 'export-layout-toggle';
  layoutRow.setAttribute('role', 'group');

  const wholeBrainBtn = document.createElement('button');
  wholeBrainBtn.id = 'fourViewWholeBrain';
  wholeBrainBtn.type = 'button';
  wholeBrainBtn.dataset.layout = 'wholeBrain';

  const corticalBtn = document.createElement('button');
  corticalBtn.id = 'fourViewCortical';
  corticalBtn.type = 'button';
  corticalBtn.dataset.layout = 'cortical';

  layoutRow.append(wholeBrainBtn, corticalBtn);

  const transparentLabel = document.createElement('label');
  transparentLabel.className = 'export-check-row';
  const transparentCheck = document.createElement('input');
  transparentCheck.id = 'fourViewTransparent';
  transparentCheck.type = 'checkbox';
  transparentCheck.checked = true;
  const transparentText = document.createElement('span');
  transparentLabel.append(transparentCheck, transparentText);

  const labelsLabel = document.createElement('label');
  labelsLabel.className = 'export-check-row';
  const labelsCheck = document.createElement('input');
  labelsCheck.id = 'fourViewLabels';
  labelsCheck.type = 'checkbox';
  labelsCheck.checked = true;
  const labelsText = document.createElement('span');
  labelsLabel.append(labelsCheck, labelsText);

  const exportBtn = document.createElement('button');
  exportBtn.id = 'exportFourViewBtn';
  exportBtn.type = 'button';
  exportBtn.className = 'primary-action-btn export-four-view-run';

  panel.append(layoutRow, transparentLabel, labelsLabel, exportBtn);
  disclosure.append(summary, panel);

  const copyStateBtn = document.createElement('button');
  copyStateBtn.id = 'copyStateLink';
  copyStateBtn.type = 'button';
  const copyStateLabel = document.createElement('span');
  const copyStateTag = document.createElement('span');
  copyStateTag.textContent = 'URL';
  copyStateBtn.append(copyStateLabel, copyStateTag);

  const divider = document.createElement('hr');
  divider.className = 'export-menu-divider';

  if (screenshotBtn?.parentElement === menu) {
    screenshotBtn.after(disclosure, copyStateBtn, divider);
  } else {
    menu.prepend(disclosure, copyStateBtn, divider);
  }

  let selectedLayout = 'wholeBrain';
  let userPickedLayout = false;
  let busy = false;

  function syncLayoutButtons() {
    const meta = getExportMeta() || {};
    const corticalAllowed = Boolean(meta.supportsCorticalFourView);
    corticalBtn.disabled = !corticalAllowed;
    if (!corticalAllowed && selectedLayout === 'cortical') {
      selectedLayout = 'wholeBrain';
    }
    wholeBrainBtn.setAttribute('aria-pressed', String(selectedLayout === 'wholeBrain'));
    corticalBtn.setAttribute('aria-pressed', String(selectedLayout === 'cortical'));
  }

  function renderStrings() {
    const en = getLanguage() === 'en';
    summaryLabel.textContent = en ? '4-View Publication Figure (Beta)' : '论文四视图组合（测试）';
    wholeBrainBtn.textContent = en ? 'Whole Brain' : '全脑四视图';
    wholeBrainBtn.title = en
      ? 'Left Lateral · Right Lateral · Dorsal · 3/4 Oblique'
      : '左侧面 · 右侧面 · 背侧面 · 3/4 斜视角';
    corticalBtn.textContent = en ? 'Lat + Medial' : '皮层内外侧';
    corticalBtn.title = en
      ? 'Left/Right Lateral + Left/Right Medial (hemisphere split)'
      : '左/右外侧面 + 左/右内侧面（需双半球图谱）';
    transparentText.textContent = en ? 'Transparent PNG (PPT/Illustrator)' : '透明背景 PNG（适合 PPT / 论文排版）';
    labelsText.textContent = en ? 'View labels, L/R & legend' : '包含视角标注、方位字母与图例';
    exportBtn.textContent = busy
      ? (en ? 'Rendering 4 views…' : '正在渲染四视图…')
      : (en ? 'Export 4-View PNG' : '导出高清四视图 PNG');
    copyStateLabel.textContent = en ? 'Copy Full View Link (Beta)' : '复制完整视图链接（测试）';
    copyStateBtn.title = en
      ? 'Copy shareable URL including camera angle, overlays & coordinate table'
      : '复制包含当前视角、透明外壳、白质叠加与坐标表的完整直达链接';
    syncLayoutButtons();
  }

  wholeBrainBtn.onclick = () => {
    userPickedLayout = true;
    selectedLayout = 'wholeBrain';
    syncLayoutButtons();
  };

  corticalBtn.onclick = () => {
    if (corticalBtn.disabled) return;
    userPickedLayout = true;
    selectedLayout = 'cortical';
    syncLayoutButtons();
  };

  disclosure.addEventListener('toggle', () => {
    if (!disclosure.open) return;
    const meta = getExportMeta() || {};
    if (!userPickedLayout) {
      selectedLayout = meta.recommendedLayout === 'cortical' && meta.supportsCorticalFourView
        ? 'cortical'
        : 'wholeBrain';
    }
    syncLayoutButtons();
  });

  exportBtn.onclick = async () => {
    const scene = getScene();
    if (!scene || busy) return;
    const en = getLanguage() === 'en';
    const meta = getExportMeta() || {};
    const layout = selectedLayout === 'cortical' && meta.supportsCorticalFourView
      ? 'cortical'
      : 'wholeBrain';
    const transparent = Boolean(transparentCheck.checked);
    const showLabels = Boolean(labelsCheck.checked);

    busy = true;
    exportBtn.disabled = true;
    renderStrings();
    try {
      const blob = await exportFourView(scene, {
        layout,
        transparent,
        backgroundColor: meta.backgroundColor || '#f4f6f8',
        isDark: Boolean(meta.isDark),
        lang: getLanguage(),
        title: showLabels ? (meta.title || '') : '',
        subtitle: showLabels ? (meta.subtitle || '') : '',
        legendItems: showLabels ? (meta.legendItems || []) : [],
        showLabels,
      });
      const suffix = transparent ? '4view-transparent' : '4view';
      onDownloadBlob(blob, `3D_brain-${suffix}.png`);
      onBeforeExport();
      onNotify(
        en
          ? `Exported high-DPI 4-view PNG (${layout === 'cortical' ? 'Lat + Med' : 'Whole Brain'}).`
          : `已导出高清论文四视图 PNG（${transparent ? '透明背景' : '实色背景'}）。`,
      );
    } catch (error) {
      onNotify(
        en
          ? `4-view export failed: ${error?.message || error}`
          : `四视图导出失败：${error?.message || error}`,
      );
    } finally {
      busy = false;
      exportBtn.disabled = false;
      renderStrings();
    }
  };

  copyStateBtn.onclick = () => {
    onCopyStateLink();
  };

  renderStrings();

  return {
    setLanguage: renderStrings,
    syncState() {
      if (!userPickedLayout) {
        const meta = getExportMeta() || {};
        selectedLayout = meta.recommendedLayout === 'cortical' && meta.supportsCorticalFourView
          ? 'cortical'
          : 'wholeBrain';
      }
      syncLayoutButtons();
    },
  };
}
