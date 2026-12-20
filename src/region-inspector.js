export function createRegionInspector(document, { onDrawerToggle = () => {}, onCloseCard = null, getLanguage = () => 'zh' } = {}) {
  const byId = id => document.getElementById(id);
  const inspector = byId('regionInspector');
  const floatingCard = byId('floatingCard');
  const previewBadge = byId('floatingPreviewBadge');
  const reopenChip = byId('reopenCardChip');
  const closeCard = byId('closeFloatingCard');
  const expand = byId('expandInspector');
  const profileBody = byId('profilePanel');
  const profile = byId('profileSelection');
  const actionsFooter = byId('profileActionsFooter');
  const empty = byId('profileEmpty');
  const tabsHost = byId('inspectorTabs');
  let coordTab = byId('coordTableTab');
  let coordPanel = byId('coordTablePanel');
  if (!coordTab && tabsHost && typeof document.createElement === 'function') {
    coordTab = document.createElement('button');
    coordTab.id = 'coordTableTab';
    coordTab.type = 'button';
    coordTab.setAttribute('role', 'tab');
    coordTab.setAttribute('aria-controls', 'coordTablePanel');
    coordTab.setAttribute('aria-selected', 'false');
    coordTab.tabIndex = -1;
    coordTab.hidden = true;
    coordTab.textContent = '坐标表';
    tabsHost.append(coordTab);
  }
  if (!coordPanel && inspector && typeof document.createElement === 'function') {
    coordPanel = document.createElement('section');
    coordPanel.id = 'coordTablePanel';
    coordPanel.className = 'inspector-pane coord-table-panel';
    coordPanel.setAttribute('role', 'tabpanel');
    coordPanel.setAttribute('aria-labelledby', 'coordTableTab');
    coordPanel.tabIndex = 0;
    coordPanel.hidden = true;
    inspector.append(coordPanel);
  }
  const tabs = [byId('slicesTab'), byId('functionResultsTab'), coordTab].filter(Boolean);
  const panels = [byId('slicesPanel'), byId('functionResultsPanel'), coordPanel].filter(Boolean);
  const open = byId('openInspector'), close = byId('closeInspector');
  const openSetting = byId('slicesPanelSetting');
  const isCheckbox = open?.tagName === 'INPUT' && open?.type === 'checkbox';

  // Spatial-canvas first: right slices drawer starts closed so the brain breathes full-bleed.
  let selected = null;
  let hoverPreview = null;
  let mode = 'volume';
  let tab = 0;
  let panelOpen = false;
  let panelOpenBeforeFunction = false;
  let panelOpenBeforeCoordTable = false;
  let cardOpen = false;
  let expanded = false;
  let hasCoordinate = false;
  let hasResults = false;
  let hasCoordTable = false;

  const available = (index) =>
    (index === 0 && mode === 'volume') ||
    (index === 1 && hasResults) ||
    (index === 2 && hasCoordTable && Boolean(coordTab && coordPanel));
  const hasAnyPanel = () => available(0) || available(1) || available(2);
  const hasPinnedContent = () => selected !== null || hasCoordinate;
  const isPreviewOnly = () => !hasPinnedContent() && hoverPreview !== null;
  const hasCardContent = () => hasPinnedContent() || hoverPreview !== null;

  function render() {
    const en = getLanguage() === 'en';
    const canShowPanel = hasAnyPanel();
    const showPanel = canShowPanel && panelOpen;
    inspector.hidden = !showPanel;
    if (openSetting) openSetting.hidden = !canShowPanel;
    if (open) {
      if (isCheckbox) {
        open.disabled = !canShowPanel;
        open.checked = showPanel;
        open.setAttribute('aria-expanded', String(showPanel));
      } else {
        open.hidden = !canShowPanel;
        open.setAttribute('aria-expanded', String(showPanel));
        open.setAttribute('aria-pressed', String(showPanel));
        open.classList.toggle('active', showPanel);
        const labelParts = [];
        if (mode === 'volume') labelParts.push(en ? 'Slices' : '切片');
        if (hasResults) labelParts.push(en ? 'Results' : '结果');
        if (hasCoordTable) labelParts.push(en ? 'Table (Beta)' : '坐标表（测试）');
        open.textContent = labelParts.join(' · ') || (en ? 'Slices' : '切片');
      }
    }

    if (coordTab) {
      coordTab.textContent = en ? 'Coord Table (Beta)' : '坐标表（测试）';
    }
    if (!available(tab)) {
      tab = available(2) ? 2 : available(1) ? 1 : 0;
    }
    tabs.forEach((button, index) => {
      const active = tab === index && available(index);
      button.hidden = !available(index);
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
      panels[index].hidden = !active;
    });
    const underlayToggle = byId('sliceUnderlayToggle');
    if (underlayToggle) {
      const supported = underlayToggle.dataset.supported === 'true';
      underlayToggle.hidden = !(supported && tab === 0 && available(0));
    }

    const previewOnly = isPreviewOnly();
    const pinnedReady = hasPinnedContent();
    const showCard = previewOnly || (pinnedReady && cardOpen);
    const activeRegionId = selected !== null ? selected : hoverPreview;
    floatingCard.hidden = !showCard;
    floatingCard.dataset.expanded = String(expanded && !previewOnly);
    floatingCard.dataset.preview = String(previewOnly);
    if (previewBadge) previewBadge.hidden = !previewOnly;
    if (closeCard) closeCard.hidden = previewOnly;
    reopenChip.hidden = !pinnedReady || showCard;

    profile.hidden = activeRegionId === null;
    if (actionsFooter) actionsFooter.hidden = activeRegionId === null || previewOnly;
    empty.hidden = hasCardContent();
    if (activeRegionId === null) delete profile.dataset.regionId;
    else profile.dataset.regionId = String(activeRegionId);

    expand.setAttribute('aria-expanded', String(expanded));
    expand.textContent = en ? (expanded ? 'Collapse' : 'Expand') : (expanded ? '收起详情' : '展开详情');
  }

  function setTab(index, focus = false) {
    if (!available(index)) return;
    tab = index;
    render();
    panels[index].scrollTop = 0;
    if (focus) tabs[index].focus();
  }

  function setExpanded(value) {
    expanded = Boolean(value);
    render();
  }

  function dismissCard(focus = false) {
    hoverPreview = null;
    if (onCloseCard && hasPinnedContent()) {
      cardOpen = false;
      expanded = false;
      onCloseCard();
      render();
      return;
    }
    cardOpen = false;
    expanded = false;
    render();
    if (focus && !reopenChip.hidden) reopenChip.focus();
  }

  function setPanelOpen(next, focus = false, notify = false) {
    const target = Boolean(next) && hasAnyPanel();
    if (panelOpen !== target) {
      panelOpen = target;
      if (!hasResults) panelOpenBeforeFunction = panelOpen;
      if (notify) onDrawerToggle(panelOpen);
    }
    render();
    if (focus) {
      if (panelOpen) {
        const activeTab = available(tab) ? tabs[tab] : tabs.find((_, i) => available(i));
        activeTab?.focus();
      } else if (!open.hidden) {
        open.focus();
      }
    }
  }

  function dismiss(focus = false) {
    if (cardOpen && hasPinnedContent()) dismissCard(focus);
    else if (panelOpen && hasAnyPanel()) setPanelOpen(false, focus, true);
  }

  if (open) {
    if (isCheckbox) open.onchange = () => setPanelOpen(open.checked, false, true);
    else open.onclick = () => setPanelOpen(!panelOpen, false, true);
  }
  close.onclick = () => setPanelOpen(false, true, true);
  closeCard.onclick = () => dismissCard(true);
  reopenChip.onclick = () => {
    if (!hasPinnedContent()) return;
    cardOpen = true;
    render();
    profileBody.scrollTop = 0;
    profileBody.focus();
  };

  tabs.forEach((button, index) => {
    button.onclick = () => setTab(index);
    button.onkeydown = event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const visibleTabs = tabs.map((_, i) => i).filter(available);
      if (!visibleTabs.length) return;
      const current = visibleTabs.indexOf(index), offset = event.key === 'ArrowLeft' ? -1 : 1;
      const next = event.key === 'Home' ? visibleTabs[0] : event.key === 'End' ? visibleTabs.at(-1)
        : visibleTabs[(current + offset + visibleTabs.length) % visibleTabs.length];
      setTab(next, true);
    };
  });

  const cardBar = floatingCard?.querySelector?.('.floating-card-bar') || null;
  let drag = null;
  let handledDrag = false;
  const onDragStart = (target, event) => {
    if (target === cardBar && event.target?.closest?.('button')) return;
    handledDrag = false;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    drag = { id: event.pointerId, y: event.clientY, target };
    target.setPointerCapture?.(event.pointerId);
  };
  const onDragEnd = (event) => {
    if (drag?.id !== event.pointerId) return;
    const distance = drag.y - event.clientY;
    drag = null;
    if (Math.abs(distance) < 24) return;
    handledDrag = true;
    setExpanded(distance > 0);
  };
  const onDragCancel = () => {
    drag = null;
  };
  expand.onpointerdown = event => onDragStart(expand, event);
  expand.onpointerup = onDragEnd;
  expand.onpointercancel = onDragCancel;
  if (cardBar && typeof cardBar.addEventListener === 'function') {
    cardBar.addEventListener('pointerdown', event => onDragStart(cardBar, event));
    cardBar.addEventListener('pointerup', onDragEnd);
    cardBar.addEventListener('pointercancel', onDragCancel);
  }
  expand.onclick = event => {
    if (event.detail === 0 || !handledDrag) setExpanded(!expanded);
    handledDrag = false;
  };

  render();

  return {
    setMode(next) {
      if (next === mode) return;
      mode = next;
      hoverPreview = null;
      expanded = false;
      if (mode === 'volume') {
        tab = hasResults ? 1 : 0;
      } else {
        tab = 1;
        panelOpen = hasResults;
      }
      render();
    },
    select(id, { reveal = false } = {}) {
      selected = id;
      if (id !== null) hoverPreview = null;
      if (id === null && !hasCoordinate) {
        cardOpen = false;
        expanded = false;
      } else if (reveal && hasPinnedContent()) {
        cardOpen = true;
        profileBody.scrollTop = 0;
      }
      render();
    },
    setHoverPreview(id) {
      const next = id === null || id === undefined ? null : id;
      if (hoverPreview === next) return;
      hoverPreview = next;
      if (hoverPreview !== null && !hasPinnedContent()) {
        profileBody.scrollTop = 0;
      }
      render();
    },
    setCoordinate(active, { reveal = false } = {}) {
      hasCoordinate = Boolean(active);
      if (hasCoordinate) hoverPreview = null;
      if (reveal && hasCoordinate) {
        cardOpen = true;
        profileBody.scrollTop = 0;
      } else if (!hasCoordinate && selected === null) {
        cardOpen = false;
        expanded = false;
      }
      render();
    },
    setFunctionResults(active, { reveal = false } = {}) {
      const next = Boolean(active);
      if (next && !hasResults) panelOpenBeforeFunction = panelOpen;
      hasResults = next;
      if (hasResults && reveal) {
        panelOpen = true;
        tab = 1;
      } else if (!hasResults) {
        tab = hasCoordTable ? 2 : 0;
        panelOpen = hasCoordTable || (mode === 'volume' ? panelOpenBeforeFunction : false);
      }
      render();
    },
    setCoordTableResults(active, { reveal = false } = {}) {
      const next = Boolean(active);
      if (next && !hasCoordTable) {
        panelOpenBeforeCoordTable = panelOpen;
      }
      hasCoordTable = next;
      if (hasCoordTable && reveal) {
        panelOpen = true;
        tab = 2;
      } else if (!hasCoordTable) {
        tab = hasResults ? 1 : 0;
        panelOpen = hasResults || (mode === 'volume' ? panelOpenBeforeCoordTable : false);
      }
      render();
    },
    setPanelOpen,
    setLanguage() { render(); },
    focusCard() {
      if (!floatingCard.hidden && !isPreviewOnly()) profileBody.focus();
    },
    dismissCard,
    minimizeCard() {
      if (!hasPinnedContent()) return;
      cardOpen = false;
      expanded = false;
      render();
    },
    dismiss,
    get state() {
      const preview = isPreviewOnly();
      const panelTab = tab === 2 && hasCoordTable
        ? 'coordTable'
        : (tab === 1 && hasResults ? 'function' : 'slices');
      return {
        tab: (cardOpen && hasPinnedContent()) || preview ? 'profile' : panelTab,
        panelTab,
        selected,
        hoverPreview: preview ? hoverPreview : null,
        previewing: preview,
        visible: panelOpen && hasAnyPanel(),
        cardOpen: cardOpen && hasPinnedContent(),
        expanded
      };
    }
  };
}
