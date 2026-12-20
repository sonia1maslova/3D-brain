/**
 * Paper Coordinate Table 3D Projection UI controller.
 *
 * Dynamically mounts:
 *  - A compact trigger button inside `#probeDockHint` (human edition only)
 *  - A focused modal `<dialog id="coordTableDialog">` for pasting CSV/TSV/PDF tables
 *  - Interactive peak list + active functional network summary + CSV export inside
 *    `#coordTablePanel` (contextual 3rd tab of `#regionInspector`)
 */

import {
  MAX_COORDINATE_TABLE_POINTS,
  SAMPLE_COORDINATE_TABLE_EN,
  SAMPLE_COORDINATE_TABLE_ZH,
  coordinatePointsToCsv,
  mapCoordinatePoints,
  parseCoordinateTable,
} from './coordinate-table.js';

function statColor(stat) {
  if (!Number.isFinite(stat) || stat === 0) return '#0f8b8d';
  return stat > 0 ? '#c84b31' : '#2b6cb0';
}

function formatStatLabel(point) {
  if (!Number.isFinite(point.stat)) return '';
  const sign = point.stat > 0 ? '+' : '';
  const rounded = Number(point.stat.toFixed(2));
  const numText = Object.is(rounded, -0) ? '0' : `${sign}${rounded}`;
  if (point.statType === 't') return `t = ${numText}`;
  if (point.statType === 'z') return `Z = ${numText}`;
  return numText;
}

function formatCoordTriple(xyz) {
  return xyz
    .map((axis) => {
      const rounded = Number(Number(axis).toFixed(1));
      return Object.is(rounded, -0) ? '0' : String(rounded);
    })
    .join(', ');
}

export function createCoordTableUI({
  document,
  getLanguage = () => 'zh',
  isSupported = () => true,
  isMiniEmbed = () => false,
  isExploded = () => false,
  getNetworkSchemeName = () => 'Yeo 7',
  sampleAtlas = () => null,
  sampleNetwork = () => null,
  onPointsChange = () => {},
  onSelectPoint = () => {},
  onDownloadCsv = () => {},
  onNotify = () => {},
} = {}) {
  const byId = (id) => document.getElementById(id);
  const probeHint = byId('probeDockHint');
  const panelHost = byId('coordTablePanel');

  // Compact single-line button inside #probeDockHint (never inflates dock height).
  const dockBtn = document.createElement('button');
  dockBtn.id = 'openCoordTableBtn';
  dockBtn.type = 'button';
  dockBtn.className = 'probe-table-trigger';
  if (probeHint) {
    probeHint.append(dockBtn);
  }

  // Focused paste modal (matches #globalSearchDialog aesthetic).
  const dialog = document.createElement('dialog');
  dialog.id = 'coordTableDialog';
  dialog.className = 'coord-table-dialog';
  dialog.setAttribute('aria-labelledby', 'coordTableDialogTitle');

  const header = document.createElement('header');
  const dialogTitle = document.createElement('h2');
  dialogTitle.id = 'coordTableDialogTitle';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'quiet';
  header.append(dialogTitle, closeBtn);

  const intro = document.createElement('p');
  intro.className = 'coord-table-intro';

  const textarea = document.createElement('textarea');
  textarea.id = 'coordTableInput';
  textarea.className = 'coord-table-textarea';
  textarea.rows = 8;
  textarea.spellcheck = false;

  const previewLine = document.createElement('output');
  previewLine.id = 'coordTablePreviewStatus';
  previewLine.className = 'coord-table-preview';
  previewLine.setAttribute('aria-live', 'polite');

  const actionBar = document.createElement('div');
  actionBar.className = 'coord-table-dialog-actions';
  const leftActions = document.createElement('div');
  leftActions.className = 'coord-table-dialog-secondary';
  const sampleBtn = document.createElement('button');
  sampleBtn.id = 'coordTableSampleBtn';
  sampleBtn.type = 'button';
  sampleBtn.className = 'quiet';
  const clearInputBtn = document.createElement('button');
  clearInputBtn.id = 'coordTableClearInputBtn';
  clearInputBtn.type = 'button';
  clearInputBtn.className = 'quiet';
  leftActions.append(sampleBtn, clearInputBtn);

  const projectBtn = document.createElement('button');
  projectBtn.id = 'coordTableProjectBtn';
  projectBtn.type = 'button';
  projectBtn.className = 'primary-action-btn';

  actionBar.append(leftActions, projectBtn);
  dialog.append(header, intro, textarea, previewLine, actionBar);
  if (!isMiniEmbed()) {
    document.body.append(dialog);
  }

  let rawPoints = [];
  let mapped = { mappedPoints: [], networkSummary: [], stats: null };
  let selectedPointId = null;

  function syncDialogStrings() {
    const en = getLanguage() === 'en';
    dialogTitle.textContent = en
      ? 'Paper Coordinate Table · 3D Projection (Beta)'
      : '论文坐标表 · 3D 批量投影（测试）';
    closeBtn.textContent = en ? 'Close' : '关闭';
    intro.textContent = en
      ? 'Paste MNI152 coordinates from a paper table (CSV, Excel/Tab, or PDF spaces). Optional label and signed t/Z statistic scale sphere color & size.'
      : '粘贴论文中的 MNI152 坐标表（支持 CSV、Excel 制表符或 PDF 空格复制），可选脑区名与带正负号的 t / Z 统计值，自动按正负着色并缩放球体。';
    textarea.placeholder = en
      ? 'Region\tX\tY\tZ\tt\nvmPFC\t-2\t48\t-12\t+5.42\nL-dlPFC\t-42\t34\t32\t-4.25'
      : '脑区\tX\tY\tZ\tt值\n腹内侧前额叶\t-2\t48\t-12\t+5.42\n左背外侧前额叶\t-42\t34\t32\t-4.25';
    sampleBtn.textContent = en ? 'Load 8-Peak Demo' : '载入 8 点示例';
    clearInputBtn.textContent = en ? 'Clear' : '清空';
    projectBtn.textContent = en ? 'Project to 3D' : '投影到 3D';
  }

  function updateParsePreview() {
    const en = getLanguage() === 'en';
    const text = textarea.value.trim();
    if (!text) {
      previewLine.textContent = '';
      projectBtn.disabled = true;
      return;
    }
    const parsed = parseCoordinateTable(text, { maxPoints: MAX_COORDINATE_TABLE_POINTS });
    projectBtn.disabled = parsed.points.length === 0;
    const parts = [];
    if (en) {
      parts.push(`Detected ${parsed.points.length} valid MNI peak${parsed.points.length === 1 ? '' : 's'}`);
      if (parsed.skippedRows.length) parts.push(`${parsed.skippedRows.length} skipped`);
      if (parsed.truncated) parts.push(`capped at ${MAX_COORDINATE_TABLE_POINTS}`);
    } else {
      parts.push(`已识别 ${parsed.points.length} 个有效 MNI 坐标`);
      if (parsed.skippedRows.length) parts.push(`跳过 ${parsed.skippedRows.length} 行`);
      if (parsed.truncated) parts.push(`已截取前 ${MAX_COORDINATE_TABLE_POINTS} 个`);
    }
    previewLine.textContent = parts.join(' · ');
  }

  function renderPanel() {
    const en = getLanguage() === 'en';
    const supported = isSupported();
    dockBtn.hidden = !supported || isMiniEmbed();
    dockBtn.textContent = rawPoints.length > 0
      ? (en ? `Table (${rawPoints.length}) · Beta` : `坐标表 (${rawPoints.length})（测试）`)
      : (en ? 'Paste Table (Beta)' : '粘贴坐标表（测试）');
    dockBtn.title = en
      ? 'Paste an fMRI coordinate table to project 3D activation spheres'
      : '粘贴论文 MNI152 坐标表，批量投影 3D 激活球并统计脑网络分布';

    if (!panelHost) return;
    panelHost.replaceChildren();
    if (!rawPoints.length) return;

    const { mappedPoints, networkSummary, stats } = mapped;
    const schemeName = getNetworkSchemeName();

    const head = document.createElement('div');
    head.className = 'coord-panel-head';
    const countText = document.createElement('div');
    countText.className = 'coord-panel-summary';
    const strong = document.createElement('strong');
    strong.textContent = en
      ? `${stats.total} Peaks Projected`
      : `已投影 ${stats.total} 个激活峰`;
    const sub = document.createElement('span');
    sub.textContent = en
      ? `${stats.mappedAtlas}/${stats.total} in atlas · +${stats.positiveCount} / -${stats.negativeCount}`
      : `命中图谱 ${stats.mappedAtlas}/${stats.total} · 正向 ${stats.positiveCount} / 负向 ${stats.negativeCount}`;
    countText.append(strong, sub);

    const actions = document.createElement('div');
    actions.className = 'coord-panel-actions';
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'quiet';
    editBtn.textContent = en ? 'Edit' : '编辑';
    editBtn.onclick = () => openDialog();

    const csvBtn = document.createElement('button');
    csvBtn.id = 'exportCoordTableCsv';
    csvBtn.type = 'button';
    csvBtn.className = 'quiet';
    csvBtn.textContent = en ? 'CSV' : '导出 CSV';
    csvBtn.onclick = () => {
      const csv = coordinatePointsToCsv(mappedPoints, { lang: getLanguage() });
      onDownloadCsv(csv);
    };

    const clearBtn = document.createElement('button');
    clearBtn.id = 'clearCoordTableBtn';
    clearBtn.type = 'button';
    clearBtn.className = 'quiet coord-clear-btn';
    clearBtn.textContent = en ? 'Clear' : '清除';
    clearBtn.onclick = () => setPoints([], { reveal: false });

    actions.append(editBtn, csvBtn, clearBtn);
    head.append(countText, actions);
    panelHost.append(head);

    if (isExploded()) {
      const notice = document.createElement('p');
      notice.className = 'overlay-explode-notice';
      notice.textContent = en
        ? '3D peak spheres are paused in exploded view to preserve MNI alignment.'
        : '拆解视图下已暂时隐藏坐标球，以保持 MNI 空间位置对齐。';
      panelHost.append(notice);
    }

    // Active functional network distribution tally.
    const netCard = document.createElement('section');
    netCard.className = 'coord-network-summary';
    const netTitle = document.createElement('div');
    netTitle.className = 'coord-network-head';
    netTitle.textContent = en
      ? `Network Tally · ${schemeName}`
      : `功能网络汇总 · ${schemeName}`;
    netCard.append(netTitle);

    if (networkSummary.length > 0) {
      const bars = document.createElement('div');
      bars.className = 'coord-network-rows';
      for (const item of networkSummary) {
        const row = document.createElement('div');
        row.className = 'coord-network-row';
        const dot = document.createElement('span');
        dot.className = 'coord-network-dot';
        dot.style.background = item.color || '#64748b';
        const name = document.createElement('span');
        name.className = 'coord-network-name';
        name.textContent = en ? (item.nameEn || item.name) : (item.name || item.nameEn);
        const metric = document.createElement('span');
        metric.className = 'coord-network-metric';
        metric.textContent = `${item.count} (${Math.round(item.share * 100)}%)`;
        row.append(dot, name, metric);
        bars.append(row);
      }
      netCard.append(bars);
    } else {
      const emptyNet = document.createElement('p');
      emptyNet.className = 'coord-network-empty';
      emptyNet.textContent = en
        ? 'No peaks overlapped this network scheme.'
        : '当前坐标点未命中该功能网络分区。';
      netCard.append(emptyNet);
    }
    panelHost.append(netCard);

    // Scrollable peak rows.
    const list = document.createElement('div');
    list.className = 'coord-point-list';
    for (let index = 0; index < mappedPoints.length; index += 1) {
      const point = mappedPoints[index];
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'coord-point-row';
      button.dataset.pointId = point.id;
      const isSelected = selectedPointId === point.id;
      button.classList.toggle('selected', isSelected);
      button.setAttribute('aria-pressed', String(isSelected));

      const topRow = document.createElement('div');
      topRow.className = 'coord-point-top';
      const dot = document.createElement('span');
      dot.className = 'coord-point-dot';
      dot.style.background = statColor(point.stat);

      const labelEl = document.createElement('strong');
      labelEl.textContent = point.label || (en ? `Peak #${index + 1}` : `峰值 #${index + 1}`);

      const statText = formatStatLabel(point);
      const statEl = document.createElement('span');
      statEl.className = 'coord-point-stat';
      if (statText) {
        statEl.textContent = statText;
        statEl.dataset.sign = point.stat > 0 ? 'pos' : point.stat < 0 ? 'neg' : 'zero';
      }
      topRow.append(dot, labelEl);
      if (statText) topRow.append(statEl);

      const metaRow = document.createElement('div');
      metaRow.className = 'coord-point-meta';
      const coordEl = document.createElement('code');
      coordEl.textContent = formatCoordTriple(point.xyz);

      const regionEl = document.createElement('span');
      regionEl.className = 'coord-point-region';
      if (point.unmapped) {
        regionEl.textContent = en ? 'Outside atlas mask' : '图谱外（未命中）';
        regionEl.classList.add('is-unmapped');
      } else {
        const name = en
          ? (point.regionNameEn || point.regionName || `ID ${point.regionId}`)
          : (point.regionName || point.regionNameEn || `ID ${point.regionId}`);
        const distNote = !point.exact && Number.isFinite(point.distanceMm)
          ? ` (~${point.distanceMm.toFixed(1)} mm)`
          : '';
        regionEl.textContent = name + distNote;
      }
      metaRow.append(coordEl, regionEl);

      button.append(topRow, metaRow);

      if (point.networkId !== null) {
        const netTag = document.createElement('div');
        netTag.className = 'coord-point-net';
        const netDot = document.createElement('span');
        netDot.className = 'coord-network-dot';
        netDot.style.background = point.networkColor || '#64748b';
        const netText = document.createElement('span');
        netText.textContent = en
          ? (point.networkNameEn || point.networkName)
          : (point.networkName || point.networkNameEn);
        netTag.append(netDot, netText);
        button.append(netTag);
      }

      button.onclick = () => {
        selectedPointId = point.id;
        renderPanel();
        onSelectPoint(point);
      };
      list.append(button);
    }
    panelHost.append(list);
  }

  function recompute({ reveal = false, emit = true } = {}) {
    if (!rawPoints.length) {
      mapped = { mappedPoints: [], networkSummary: [], stats: null };
      selectedPointId = null;
      renderPanel();
      if (emit) onPointsChange([], { reveal: false, mapped });
      return;
    }
    mapped = mapCoordinatePoints(rawPoints, { sampleAtlas, sampleNetwork });
    if (selectedPointId && !mapped.mappedPoints.some((pt) => pt.id === selectedPointId)) {
      selectedPointId = null;
    }
    renderPanel();
    if (emit) {
      onPointsChange(mapped.mappedPoints, { reveal, mapped });
    }
  }

  function setPoints(points = [], { reveal = true, emit = true } = {}) {
    rawPoints = Array.isArray(points) ? points.map((pt, index) => ({
      id: pt.id || `pt-${index + 1}`,
      xyz: [...pt.xyz],
      label: String(pt.label || ''),
      stat: Number.isFinite(pt.stat) ? pt.stat : null,
      statType: pt.statType || null,
    })) : [];
    selectedPointId = rawPoints[0]?.id || null;
    recompute({ reveal, emit });
  }

  function openDialog() {
    if (!isSupported() || isMiniEmbed()) return;
    syncDialogStrings();
    if (!textarea.value.trim() && rawPoints.length > 0) {
      textarea.value = rawPoints
        .map((pt) => [pt.label || pt.id, ...pt.xyz, pt.stat ?? ''].join('\t'))
        .join('\n');
    }
    updateParsePreview();
    if (!dialog.open) dialog.showModal();
    textarea.focus();
  }

  dockBtn.onclick = openDialog;
  closeBtn.onclick = () => dialog.close();
  textarea.oninput = updateParsePreview;
  sampleBtn.onclick = () => {
    textarea.value = getLanguage() === 'en'
      ? SAMPLE_COORDINATE_TABLE_EN
      : SAMPLE_COORDINATE_TABLE_ZH;
    updateParsePreview();
  };
  clearInputBtn.onclick = () => {
    textarea.value = '';
    updateParsePreview();
    textarea.focus();
  };
  projectBtn.onclick = () => {
    const en = getLanguage() === 'en';
    const parsed = parseCoordinateTable(textarea.value, {
      maxPoints: MAX_COORDINATE_TABLE_POINTS,
    });
    if (!parsed.points.length) {
      onNotify(en ? 'No valid MNI152 coordinates found.' : '未识别到有效的 MNI152 坐标。');
      return;
    }
    dialog.close();
    setPoints(parsed.points, { reveal: true, emit: true });
    if (parsed.skippedRows.length > 0) {
      onNotify(
        en
          ? `Projected ${parsed.points.length} peaks (${parsed.skippedRows.length} rows skipped).`
          : `已投影 ${parsed.points.length} 个坐标峰（跳过 ${parsed.skippedRows.length} 行无效数据）。`,
      );
    }
  };
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });

  syncDialogStrings();
  renderPanel();

  return {
    openDialog,
    setPoints,
    setSelectedId(id) {
      selectedPointId = id ?? null;
      renderPanel();
    },
    refresh() {
      syncDialogStrings();
      recompute({ reveal: false, emit: false });
    },
    clear() {
      setPoints([], { reveal: false, emit: true });
    },
    get points() {
      return rawPoints;
    },
    get mappedPoints() {
      return mapped.mappedPoints;
    },
    get stats() {
      return mapped.stats;
    },
    get selectedId() {
      return selectedPointId;
    },
  };
}
