/**
 * Gray-matter <-> White-matter tract linkage query & progressive-disclosure UI.
 *
 * Strictly separates Tier 1 direct single-streamline dual-endpoint bridges
 * (`pairs["min:max"]`) from Tier 2 shared-bundle endpoint proximity when
 * multiple gray-matter ROIs are selected.
 */

const TRACT_FAMILY_COLORS = Object.freeze({
  association: '#5f8db5',
  projection: '#c47e62',
  commissural: '#649e8a',
  brainstem: '#947cb0',
});

function formatFractionPct(ratio) {
  if (!Number.isFinite(ratio) || ratio <= 0) return '—';
  const pct = Math.min(100, ratio * 100);
  if (pct < 1) return '<1%';
  return `${Math.round(pct)}%`;
}

/**
 * Pure lookup against `public/analysis/gm-wm-connectivity.json`.
 * Returns normalized single-ROI or multi-ROI circuit tract associations.
 */
export function queryLinkedTracts(connectivityData, atlasId, selectedIds) {
  const empty = {
    mode: 'none',
    directPairs: [],
    sharedBundles: [],
    bundles: [],
    recommendedIds: [],
  };
  const atlas = connectivityData?.atlases?.[atlasId];
  if (!atlas || !selectedIds) return empty;

  const ids = [...new Set([...selectedIds].map(Number).filter(Number.isSafeInteger))]
    .sort((first, second) => first - second);
  if (!ids.length) return empty;

  if (ids.length === 1) {
    const rawList = atlas.regions?.[String(ids[0])] || [];
    const bundles = rawList.map((entry) => ({
      id: Number(entry.id),
      streamlines: Number(entry.n) || 0,
      ratio: Number(entry.r) || 0,
      tier: 'region',
    }));
    return {
      mode: 'single',
      directPairs: [],
      sharedBundles: [],
      bundles,
      recommendedIds: bundles.slice(0, 4).map((item) => item.id),
    };
  }

  const directMap = new Map();
  for (let firstIndex = 0; firstIndex < ids.length; firstIndex += 1) {
    for (let secondIndex = firstIndex + 1; secondIndex < ids.length; secondIndex += 1) {
      const pairKey = `${ids[firstIndex]}:${ids[secondIndex]}`;
      const pairBundles = atlas.pairs?.[pairKey] || [];
      for (const entry of pairBundles) {
        const bundleId = Number(entry.id);
        const existing = directMap.get(bundleId) || {
          id: bundleId,
          streamlines: 0,
          ratio: 0,
          pairCount: 0,
          tier: 'direct',
        };
        existing.streamlines += Number(entry.n) || 0;
        existing.ratio = Math.max(existing.ratio, Number(entry.r) || 0);
        existing.pairCount += 1;
        directMap.set(bundleId, existing);
      }
    }
  }
  const directPairs = [...directMap.values()].sort(
    (first, second) =>
      second.pairCount - first.pairCount ||
      second.streamlines - first.streamlines ||
      second.ratio - first.ratio ||
      first.id - second.id,
  );

  const sharedMap = new Map();
  for (const roiId of ids) {
    const rows = atlas.regions?.[String(roiId)] || [];
    for (const entry of rows) {
      const bundleId = Number(entry.id);
      const existing = sharedMap.get(bundleId) || {
        id: bundleId,
        streamlines: 0,
        ratio: 0,
        roiCount: 0,
        tier: 'shared',
      };
      existing.streamlines += Number(entry.n) || 0;
      existing.ratio = Math.max(existing.ratio, Number(entry.r) || 0);
      existing.roiCount += 1;
      sharedMap.set(bundleId, existing);
    }
  }

  const sharedBundles = [...sharedMap.values()]
    .filter((item) => item.roiCount >= 2 && !directMap.has(item.id))
    .sort(
      (first, second) =>
        second.roiCount - first.roiCount ||
        second.ratio - first.ratio ||
        second.streamlines - first.streamlines ||
        first.id - second.id,
    );

  const unionBundles = [...sharedMap.values()]
    .filter((item) => !directMap.has(item.id) && item.roiCount < 2)
    .sort(
      (first, second) =>
        second.ratio - first.ratio ||
        second.streamlines - first.streamlines ||
        first.id - second.id,
    );

  const primaryPool = directPairs.length
    ? directPairs
    : sharedBundles.length
      ? sharedBundles
      : unionBundles;

  return {
    mode: 'multi',
    directPairs,
    sharedBundles,
    bundles: unionBundles,
    recommendedIds: primaryPool.slice(0, 5).map((item) => item.id),
  };
}

/**
 * Mounts the collapsible GM<->WM linked white-matter tracts section inside
 * `#floatingCard` right after `#crossAtlasProfile`, adding zero static HTML.
 */
export function createGmWmLinkageUI({
  document,
  getLanguage = () => 'zh',
  getAtlasId = () => '',
  getSelectedIds = () => new Set(),
  getConnectivityData = () => null,
  getTractMetadata = () => null,
  isSupported = () => false,
  isExploded = () => false,
  onOverlayChange = () => {},
  onOpenTractAtlas = () => {},
} = {}) {
  const byId = (id) => document.getElementById(id);
  const hostPanel = byId('profilePanel');
  const crossAtlasProfile = byId('crossAtlasProfile');
  if (!hostPanel) {
    return {
      refresh() {},
      setOverlayEnabled() {},
      get overlayEnabled() { return false; },
      get activeBundleIds() { return []; },
    };
  }

  const section = document.createElement('details');
  section.id = 'linkedTractsProfile';
  section.className = 'linked-tracts-profile';
  section.hidden = true;

  const summary = document.createElement('summary');
  const summaryTitle = document.createElement('span');
  const summaryMeta = document.createElement('span');
  summaryMeta.id = 'linkedTractsMeta';
  summaryMeta.className = 'disclosure-meta';
  summary.append(summaryTitle, summaryMeta);

  const body = document.createElement('div');
  body.className = 'linked-tracts-body';

  const controlsRow = document.createElement('div');
  controlsRow.className = 'linked-tracts-controls';
  const toggleLabel = document.createElement('label');
  toggleLabel.className = 'linked-tracts-toggle';
  const toggleInput = document.createElement('input');
  toggleInput.id = 'toggleLinkedTracts3D';
  toggleInput.type = 'checkbox';
  toggleInput.className = 'tactile-switch';
  const toggleText = document.createElement('span');
  toggleLabel.append(toggleText, toggleInput);
  controlsRow.append(toggleLabel);

  const explodeNotice = document.createElement('p');
  explodeNotice.className = 'overlay-explode-notice';
  explodeNotice.hidden = true;

  const listWrap = document.createElement('div');
  listWrap.className = 'linked-tracts-list';

  const footnote = document.createElement('p');
  footnote.className = 'linked-tracts-footnote';

  body.append(controlsRow, explodeNotice, listWrap, footnote);
  section.append(summary, body);

  if (crossAtlasProfile?.parentElement === hostPanel) {
    crossAtlasProfile.after(section);
  } else {
    hostPanel.append(section);
  }

  let overlayEnabled = false;
  let isolatedBundleId = null;
  let lastSelectionKey = '';
  let lastEmittedOverlayKey = '';
  let lastResult = null;
  let loadingOverlay = false;

  function tractLabelInfo(bundleId, bundleMeta) {
    const en = getLanguage() === 'en';
    const meta = getTractMetadata()?.get(bundleId) || null;
    const code = meta?.name || bundleMeta?.code || `Tract ${bundleId}`;
    const title = en
      ? (meta?.nameEn || code)
      : (meta?.nameZh || meta?.nameEn || code);
    const familyColor = TRACT_FAMILY_COLORS[meta?.group] || meta?.color || '#5f8db5';
    return { title, code, familyColor };
  }

  function currentActiveBundleIds() {
    if (!overlayEnabled || !lastResult) return [];
    if (isolatedBundleId !== null) {
      const exists = [
        ...lastResult.directPairs,
        ...lastResult.sharedBundles,
        ...lastResult.bundles,
      ].some((item) => item.id === isolatedBundleId);
      if (exists) return [isolatedBundleId];
    }
    return [...lastResult.recommendedIds];
  }

  function notifyOverlay({ force = false } = {}) {
    const ids = currentActiveBundleIds();
    const nextKey = overlayEnabled && ids.length ? ids.join(',') : '';
    if (!force && nextKey === lastEmittedOverlayKey) return;
    lastEmittedOverlayKey = nextKey;
    onOverlayChange(overlayEnabled ? ids : [], { enabled: overlayEnabled });
  }

  function buildTractRow(item, bundlesLookup, { isDirect = false } = {}) {
    const en = getLanguage() === 'en';
    const info = tractLabelInfo(item.id, bundlesLookup?.[String(item.id)]);
    const row = document.createElement('div');
    row.className = 'linked-tract-row';
    const isFocused = overlayEnabled && isolatedBundleId === item.id;
    row.dataset.focused = String(isFocused);

    const lead = document.createElement('div');
    lead.className = 'linked-tract-lead';
    const dot = document.createElement('span');
    dot.className = 'linked-tract-dot';
    dot.style.background = info.familyColor;
    dot.setAttribute('aria-hidden', 'true');

    const titleGroup = document.createElement('div');
    titleGroup.className = 'linked-tract-names';
    const nameEl = document.createElement('strong');
    nameEl.textContent = info.title;
    const subEl = document.createElement('span');
    subEl.className = 'linked-tract-sub';
    const metricText = isDirect
      ? (en ? `${item.streamlines} bridge streamlines` : `${item.streamlines} 条双端直连流线`)
      : (en
        ? `${info.code} · ${formatFractionPct(item.ratio)} (${item.streamlines})`
        : `${info.code} · 端点占比 ${formatFractionPct(item.ratio)}（${item.streamlines} 条）`);
    subEl.textContent = isDirect ? `${info.code} · ${metricText}` : metricText;
    titleGroup.append(nameEl, subEl);
    lead.append(dot, titleGroup);

    const actions = document.createElement('div');
    actions.className = 'linked-tract-actions';

    const soloBtn = document.createElement('button');
    soloBtn.type = 'button';
    soloBtn.className = 'linked-tract-action';
    soloBtn.setAttribute('aria-pressed', String(isFocused));
    soloBtn.textContent = isFocused
      ? (en ? 'All' : '全部')
      : (en ? 'Solo' : '仅看');
    soloBtn.title = en
      ? `Show only ${info.title} in 3D`
      : `在 3D 中单独叠加显示 ${info.title}`;
    soloBtn.onclick = () => {
      if (isFocused) {
        isolatedBundleId = null;
      } else {
        overlayEnabled = true;
        toggleInput.checked = true;
        isolatedBundleId = item.id;
      }
      render();
      notifyOverlay();
    };

    const jumpBtn = document.createElement('button');
    jumpBtn.type = 'button';
    jumpBtn.className = 'linked-tract-action linked-tract-jump';
    jumpBtn.textContent = '↗';
    jumpBtn.title = en
      ? `Open ${info.title} in HCP-1065 WM Atlas`
      : `切换到 HCP-1065 白质图谱查看 ${info.title}`;
    jumpBtn.setAttribute('aria-label', jumpBtn.title);
    jumpBtn.onclick = () => onOpenTractAtlas(item.id);

    actions.append(soloBtn, jumpBtn);
    row.append(lead, actions);
    return row;
  }

  function render() {
    const en = getLanguage() === 'en';
    const supported = isSupported();
    const connectivity = getConnectivityData();
    const selectedSet = getSelectedIds();
    const atlasId = getAtlasId();
    const selectionKey = `${atlasId}:${[...selectedSet].sort((a, b) => a - b).join(',')}`;
    if (selectionKey !== lastSelectionKey) {
      isolatedBundleId = null;
      lastSelectionKey = selectionKey;
    }

    if (!supported || !connectivity || !selectedSet?.size) {
      section.hidden = true;
      lastResult = null;
      if (lastEmittedOverlayKey !== '') {
        lastEmittedOverlayKey = '';
        onOverlayChange([], { enabled: false });
      }
      return;
    }

    const result = queryLinkedTracts(connectivity, atlasId, selectedSet);
    lastResult = result;
    const totalMatches = result.directPairs.length +
      result.sharedBundles.length +
      result.bundles.length;

    if (!totalMatches) {
      section.hidden = true;
      if (lastEmittedOverlayKey !== '') {
        lastEmittedOverlayKey = '';
        onOverlayChange([], { enabled: false });
      }
      return;
    }

    section.hidden = false;
    summaryTitle.textContent = en ? 'Linked WM Tracts (Beta)' : '关联白质束（测试）';
    if (result.mode === 'multi' && result.directPairs.length > 0) {
      summaryMeta.textContent = en
        ? `${result.directPairs.length} direct`
        : `${result.directPairs.length} 束直连`;
    } else if (result.mode === 'multi' && result.sharedBundles.length > 0) {
      summaryMeta.textContent = en
        ? `${result.sharedBundles.length} shared`
        : `${result.sharedBundles.length} 束共联`;
    } else {
      const count = result.bundles.length;
      summaryMeta.textContent = en ? `${count} tracts` : `${count} 束`;
    }

    toggleInput.checked = overlayEnabled;
    toggleInput.disabled = loadingOverlay;
    toggleText.textContent = loadingOverlay
      ? (en ? 'Loading HCP-1065…' : '正在加载白质流线…')
      : (en ? 'Overlay 3D WM Tracts' : '3D 叠加白质纤维');

    const exploded = overlayEnabled && isExploded();
    explodeNotice.hidden = !exploded;
    explodeNotice.textContent = en
      ? 'Tract overlay is paused in exploded view to preserve MNI alignment.'
      : '拆解视图下已暂时隐藏白质叠加层，以保持 MNI 解剖坐标对齐。';

    const bundlesLookup = connectivity.bundles || {};
    const fragment = document.createDocumentFragment();

    if (result.mode === 'multi') {
      if (result.directPairs.length > 0) {
        const heading = document.createElement('div');
        heading.className = 'linked-tracts-tier-head';
        heading.textContent = en
          ? 'Direct Endpoint Bridge (Same Streamline)'
          : '双端直连证据（同条流线两端命中）';
        fragment.append(heading);
        for (const item of result.directPairs.slice(0, 6)) {
          fragment.append(buildTractRow(item, bundlesLookup, { isDirect: true }));
        }
      } else {
        const noDirect = document.createElement('p');
        noDirect.className = 'linked-tracts-empty-tier';
        noDirect.textContent = en
          ? 'No single streamline directly bridges these ROIs within 4 mm.'
          : '所选脑区之间暂无 4 mm 内的同流线双端直连。';
        fragment.append(noDirect);
      }

      if (result.sharedBundles.length > 0) {
        const secondary = document.createElement('details');
        secondary.className = 'linked-tracts-secondary';
        secondary.open = result.directPairs.length === 0;
        const secSummary = document.createElement('summary');
        secSummary.textContent = en
          ? `Shared-bundle proximity (${result.sharedBundles.length})`
          : `同束共联参考（${result.sharedBundles.length} 束）`;
        secondary.append(secSummary);
        for (const item of result.sharedBundles.slice(0, 6)) {
          secondary.append(buildTractRow(item, bundlesLookup));
        }
        fragment.append(secondary);
      }
    } else {
      for (const item of result.bundles.slice(0, 6)) {
        fragment.append(buildTractRow(item, bundlesLookup));
      }
    }

    listWrap.replaceChildren(fragment);
    footnote.textContent = en
      ? 'HCP-1065 population-template endpoints (≤4 mm GM/WM boundary). Group reference only, not individual tractography.'
      : '基于 HCP-1065 群体模板流线端点（灰白质边界 ≤4 mm 最近邻匹配），仅作群体解剖邻近参考，非个体化追踪。';

    if (overlayEnabled) {
      notifyOverlay();
    }
  }

  toggleInput.onchange = () => {
    overlayEnabled = toggleInput.checked;
    if (!overlayEnabled) {
      isolatedBundleId = null;
    }
    render();
    notifyOverlay();
  };

  return {
    refresh: render,
    setLoading(next) {
      loadingOverlay = Boolean(next);
      toggleInput.disabled = loadingOverlay;
      const en = getLanguage() === 'en';
      toggleText.textContent = loadingOverlay
        ? (en ? 'Loading HCP-1065…' : '正在加载白质流线…')
        : (en ? 'Overlay 3D WM Tracts' : '3D 叠加白质纤维');
    },
    setOverlayEnabled(next, { openSection = false } = {}) {
      overlayEnabled = Boolean(next);
      if (!overlayEnabled) isolatedBundleId = null;
      if (openSection && overlayEnabled) section.open = true;
      render();
      notifyOverlay();
    },
    get overlayEnabled() {
      return overlayEnabled && !section.hidden;
    },
    get activeBundleIds() {
      return currentActiveBundleIds();
    },
  };
}
