export function createRegionInspector(document, { onDrawerToggle = () => {} } = {}) {
  const byId = id => document.getElementById(id);
  const inspector = byId('regionInspector');
  const floatingCard = byId('floatingCard');
  const reopenChip = byId('reopenCardChip');
  const closeCard = byId('closeFloatingCard');
  const expand = byId('expandInspector');
  const profileBody = byId('profilePanel');
  const profile = byId('profileSelection');
  const empty = byId('profileEmpty');
  const tabs = [byId('slicesTab'), byId('functionResultsTab')];
  const panels = [byId('slicesPanel'), byId('functionResultsPanel')];
  const open = byId('openInspector'), close = byId('closeInspector');

  // Spatial-canvas first: right slices drawer starts closed so the brain breathes full-bleed.
  let selected = null, mode = 'volume', tab = 0, panelOpen = false, panelOpenBeforeFunction = false;
  let cardOpen = false, expanded = false;
  let hasCoordinate = false, hasResults = false;

  const available = index => (index === 0 && mode === 'volume') || (index === 1 && hasResults);
  const hasAnyPanel = () => available(0) || available(1);
  const hasCardContent = () => selected !== null || hasCoordinate;

  function render() {
    const canShowPanel = hasAnyPanel();
    const showPanel = canShowPanel && panelOpen;
    inspector.hidden = !showPanel;
    open.hidden = !canShowPanel;
    open.setAttribute('aria-expanded', String(showPanel));
    open.setAttribute('aria-pressed', String(showPanel));
    open.classList.toggle('active', showPanel);
    open.textContent = hasResults && mode === 'surface' ? '结果' : hasResults ? '切片 · 结果' : '切片';

    if (!available(tab)) tab = available(1) ? 1 : 0;
    tabs.forEach((button, index) => {
      const active = tab === index && available(index);
      button.hidden = !available(index);
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
      panels[index].hidden = !active;
    });

    const contentReady = hasCardContent();
    const showCard = contentReady && cardOpen;
    floatingCard.hidden = !showCard;
    floatingCard.dataset.expanded = String(expanded);
    reopenChip.hidden = !contentReady || showCard;

    profile.hidden = selected === null;
    empty.hidden = contentReady;
    if (selected === null) delete profile.dataset.regionId;
    else profile.dataset.regionId = String(selected);

    expand.setAttribute('aria-expanded', String(expanded));
    expand.textContent = expanded ? '收起详情' : '展开详情';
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
    if (cardOpen && hasCardContent()) dismissCard(focus);
    else if (panelOpen && hasAnyPanel()) setPanelOpen(false, focus, true);
  }

  open.onclick = () => setPanelOpen(!panelOpen, false, true);
  close.onclick = () => setPanelOpen(false, true, true);
  closeCard.onclick = () => dismissCard(true);
  reopenChip.onclick = () => {
    if (!hasCardContent()) return;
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

  let drag = null, handledDrag = false;
  expand.onpointerdown = event => {
    handledDrag = false;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    drag = { id: event.pointerId, y: event.clientY };
    expand.setPointerCapture(event.pointerId);
  };
  expand.onpointerup = event => {
    if (drag?.id !== event.pointerId) return;
    const distance = drag.y - event.clientY;
    drag = null;
    if (Math.abs(distance) < 24) return;
    handledDrag = true;
    setExpanded(distance > 0);
  };
  expand.onpointercancel = () => { drag = null; };
  expand.onclick = event => {
    if (event.detail === 0 || !handledDrag) setExpanded(!expanded);
    handledDrag = false;
  };

  render();

  return {
    setMode(next) {
      if (next === mode) return;
      mode = next;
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
      if (id === null && !hasCoordinate) {
        cardOpen = false;
        expanded = false;
      } else if (reveal && hasCardContent()) {
        cardOpen = true;
        profileBody.scrollTop = 0;
      }
      render();
    },
    setCoordinate(active, { reveal = false } = {}) {
      hasCoordinate = Boolean(active);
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
        tab = 0;
        panelOpen = mode === 'volume' ? panelOpenBeforeFunction : false;
      }
      render();
    },
    setPanelOpen,
    focusCard() {
      if (!floatingCard.hidden) profileBody.focus();
    },
    dismissCard,
    dismiss,
    get state() {
      return {
        tab: cardOpen && hasCardContent() ? 'profile' : tab === 1 && hasResults ? 'function' : 'slices',
        panelTab: tab === 1 && hasResults ? 'function' : 'slices',
        selected,
        visible: panelOpen && hasAnyPanel(),
        cardOpen: cardOpen && hasCardContent(),
        expanded
      };
    }
  };
}
