const CHECK_SVG = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.2 8.4 6.5 11.7 12.8 4.8"/></svg>';
const CHEVRON_SVG = '<svg class="atlas-picker-chevron" viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg>';
const COUNT_SUFFIX_RE = /\s*[（(]\s*\d+\s*(?:区|束|tracts?|regions?|parcels?)?\s*[）)]\s*$/i;

function stripCountSuffix(title, hasCount) {
  const clean = String(title || '').trim();
  if (!hasCount) return clean;
  return clean.replace(COUNT_SUFFIX_RE, '').trim() || clean;
}

function formatCountLabel(entry, language) {
  const count = Number(entry?.regionCount);
  if (!Number.isFinite(count) || count <= 0) return '';
  if (entry?.tissue === 'white-matter') {
    return language === 'en' ? `${count} tracts` : `${count} 束`;
  }
  return language === 'en' ? `${count}` : `${count} 区`;
}

function optionTextMap(select) {
  const map = new Map();
  if (!select) return map;
  for (const opt of select.options) {
    if (opt.value) map.set(opt.value, opt.textContent.trim());
  }
  return map;
}

/**
 * Porcelain Ceramic+ pure-DOM floating atlas picker.
 * Bidirectionally synced with hidden <select id="atlasChoice"> without relying on
 * native OS select popups or the HTML Popover API (compatible with Zotero 7 Gecko 115+).
 */
export function createAtlasPickerController({
  document,
  window: win = document?.defaultView || globalThis.window,
  getEntries = () => [],
  getEditionLink = () => null,
  getLanguage = () => 'zh',
  getTranslations = () => ({}),
  onTick = () => {},
  onOpenChange = () => {},
}) {
  const select = document.getElementById('atlasChoice');
  const trigger = document.getElementById('atlasPickerBtn');
  const panel = document.getElementById('atlasPickerPanel');

  if (!select || !trigger || !panel) {
    return {
      isOpen: () => false,
      open: () => {},
      close: () => {},
      toggle: () => {},
      sync: () => {},
    };
  }

  let openState = false;
  let highlightedIndex = -1;
  let optionNodes = [];

  function findEntryById(id) {
    return getEntries().find(entry => entry.id === id) || null;
  }

  function resolveTitle(entry, labelsById) {
    return labelsById.get(entry.id) || entry.title || entry.id;
  }

  function renderTrigger() {
    const labelsById = optionTextMap(select);
    const activeId = select.value || '';
    const activeEntry = findEntryById(activeId);
    const strings = getTranslations();
    const rawTitle = activeEntry
      ? resolveTitle(activeEntry, labelsById)
      : (labelsById.get(activeId) || strings.selectAtlas || '选择内置图谱');
    const isWhite = activeEntry?.tissue === 'white-matter';

    trigger.dataset.tissue = isWhite ? 'white-matter' : 'gray-matter';
    trigger.title = rawTitle;
    trigger.setAttribute('aria-label', `${strings.selectAtlas || '图谱'}: ${rawTitle}`);

    const dot = document.createElement('span');
    dot.className = 'atlas-picker-dot';
    dot.setAttribute('aria-hidden', 'true');

    const label = document.createElement('span');
    label.className = 'atlas-picker-label';
    label.textContent = stripCountSuffix(rawTitle, Boolean(activeEntry?.regionCount));

    const chevronWrap = document.createElement('span');
    chevronWrap.className = 'atlas-picker-chevron-wrap';
    chevronWrap.setAttribute('aria-hidden', 'true');
    chevronWrap.innerHTML = CHEVRON_SVG;

    trigger.replaceChildren(dot, label, chevronWrap);
  }

  function createOptionRow(entry, labelsById, language) {
    const rawTitle = resolveTitle(entry, labelsById);
    const countLabel = formatCountLabel(entry, language);
    const isSelected = select.value === entry.id;
    const isWhite = entry.tissue === 'white-matter';

    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'atlas-picker-option';
    row.id = `atlas-opt-${entry.id}`;
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', String(isSelected));
    row.dataset.value = entry.id;
    row.dataset.tissue = isWhite ? 'white-matter' : 'gray-matter';
    row.dataset.searchText = rawTitle.toLowerCase();

    const check = document.createElement('span');
    check.className = 'atlas-picker-check';
    check.setAttribute('aria-hidden', 'true');
    if (isSelected) check.innerHTML = CHECK_SVG;

    const titleSpan = document.createElement('span');
    titleSpan.className = 'atlas-picker-title';
    titleSpan.textContent = stripCountSuffix(rawTitle, Boolean(countLabel));

    const countSpan = document.createElement('span');
    countSpan.className = isWhite ? 'atlas-picker-count is-wm' : 'atlas-picker-count';
    countSpan.textContent = countLabel;

    row.append(check, titleSpan, countSpan);

    row.addEventListener('pointerenter', () => {
      const idx = optionNodes.indexOf(row);
      if (idx >= 0) setHighlight(idx, { scroll: false });
    });

    row.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      commitSelection(entry.id);
    });

    return row;
  }

  function renderPanelOptions() {
    const entries = getEntries();
    const labelsById = optionTextMap(select);
    const language = getLanguage();
    const strings = getTranslations();
    const grayEntries = entries.filter(entry => entry.tissue !== 'white-matter');
    const whiteEntries = entries.filter(entry => entry.tissue === 'white-matter');
    const showGroups = grayEntries.length > 0 && whiteEntries.length > 0;

    const frag = document.createDocumentFragment();
    optionNodes = [];

    const appendGroup = (groupEntries, groupTitle) => {
      if (!groupEntries.length) return;
      const groupWrap = document.createElement('div');
      groupWrap.className = 'atlas-picker-group';
      groupWrap.setAttribute('role', 'group');
      if (showGroups && groupTitle) {
        const heading = document.createElement('div');
        heading.className = 'atlas-picker-group-label';
        const nameEl = document.createElement('span');
        nameEl.textContent = groupTitle;
        const countEl = document.createElement('span');
        countEl.className = 'atlas-picker-group-count';
        countEl.textContent = String(groupEntries.length);
        heading.append(nameEl, countEl);
        groupWrap.setAttribute('aria-label', groupTitle);
        groupWrap.append(heading);
      }
      for (const entry of groupEntries) {
        const row = createOptionRow(entry, labelsById, language);
        optionNodes.push(row);
        groupWrap.append(row);
      }
      frag.append(groupWrap);
    };

    appendGroup(grayEntries, strings.atlasGroupGray || (language === 'en' ? 'Gray-Matter Atlases' : '灰质图谱'));
    if (showGroups) {
      const divider = document.createElement('div');
      divider.className = 'atlas-picker-divider';
      divider.setAttribute('role', 'separator');
      frag.append(divider);
    }
    appendGroup(whiteEntries, strings.atlasGroupWhite || (language === 'en' ? 'White-Matter Atlases' : '白质图谱'));

    const editionLink = getEditionLink?.();
    if (editionLink?.href && editionLink?.label) {
      const divider = document.createElement('div');
      divider.className = 'atlas-picker-divider';
      divider.setAttribute('role', 'separator');
      const link = document.createElement('a');
      link.className = 'atlas-picker-edition-link';
      link.href = editionLink.href;
      if (editionLink.title) link.title = editionLink.title;
      const text = document.createElement('span');
      text.textContent = editionLink.label;
      const arrow = document.createElement('span');
      arrow.className = 'atlas-picker-edition-arrow';
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '↗';
      link.append(text, arrow);
      frag.append(divider, link);
    }

    panel.replaceChildren(frag);
    const selectedIdx = optionNodes.findIndex(node => node.dataset.value === select.value);
    highlightedIndex = selectedIdx >= 0 ? selectedIdx : (optionNodes.length ? 0 : -1);
    applyHighlightState({ scroll: false });
  }

  function applyHighlightState({ scroll = true } = {}) {
    optionNodes.forEach((node, idx) => {
      const active = idx === highlightedIndex;
      node.dataset.highlighted = String(active);
    });
    const current = optionNodes[highlightedIndex];
    if (current) {
      panel.setAttribute('aria-activedescendant', current.id);
      if (scroll && typeof current.scrollIntoView === 'function') {
        current.scrollIntoView({ block: 'nearest' });
      }
    } else {
      panel.removeAttribute('aria-activedescendant');
    }
  }

  function setHighlight(index, opts) {
    if (!optionNodes.length) return;
    highlightedIndex = (index + optionNodes.length) % optionNodes.length;
    applyHighlightState(opts);
  }

  function positionPanel() {
    if (!openState || !win) return;
    const rect = trigger.getBoundingClientRect();
    const viewW = win.innerWidth || document.documentElement.clientWidth || 1024;
    const viewH = win.innerHeight || document.documentElement.clientHeight || 720;
    const panelRect = panel.getBoundingClientRect();
    const panelW = panelRect.width || Math.min(312, viewW - 16);
    const panelH = panelRect.height || 320;
    const margin = 8;

    const left = Math.max(margin, Math.min(rect.left, viewW - panelW - margin));
    const spaceBelow = viewH - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    let top;
    if (spaceBelow < Math.min(panelH, 220) && spaceAbove > spaceBelow) {
      top = Math.max(margin, rect.top - panelH - 8);
    } else {
      top = Math.max(margin, Math.min(rect.bottom + 8, viewH - panelH - margin));
    }

    panel.style.left = `${Math.round(left)}px`;
    panel.style.top = `${Math.round(top)}px`;
  }

  function commitSelection(nextId) {
    close({ restoreFocus: true });
    if (!nextId || select.value === nextId) return;
    select.value = nextId;
    onTick();
    select.dispatchEvent(new Event('change', { bubbles: true }));
    sync();
  }

  function open({ focusPanel = false } = {}) {
    if (openState) return;
    renderPanelOptions();
    if (!optionNodes.length) return;
    openState = true;
    panel.hidden = false;
    panel.dataset.open = 'true';
    trigger.setAttribute('aria-expanded', 'true');
    positionPanel();
    applyHighlightState({ scroll: true });
    onOpenChange(true);
    if (focusPanel) panel.focus({ preventScroll: true });
  }

  function close({ restoreFocus = false } = {}) {
    if (!openState) return;
    openState = false;
    panel.hidden = true;
    delete panel.dataset.open;
    trigger.setAttribute('aria-expanded', 'false');
    onOpenChange(false);
    if (restoreFocus) trigger.focus({ preventScroll: true });
  }

  function toggle() {
    if (openState) close({ restoreFocus: false });
    else open({ focusPanel: true });
  }

  function sync() {
    renderTrigger();
    if (openState) {
      renderPanelOptions();
      positionPanel();
    }
  }

  trigger.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    toggle();
  });

  trigger.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      open({ focusPanel: true });
      if (event.key === 'ArrowDown') setHighlight(highlightedIndex + 1);
      if (event.key === 'ArrowUp') setHighlight(highlightedIndex - 1);
    } else if (event.key === 'Escape' && openState) {
      event.preventDefault();
      close({ restoreFocus: true });
    }
  });

  panel.addEventListener('keydown', (event) => {
    if (!openState) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlight(highlightedIndex + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlight(highlightedIndex - 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      setHighlight(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setHighlight(optionNodes.length - 1);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      const target = optionNodes[highlightedIndex];
      if (target?.dataset?.value) commitSelection(target.dataset.value);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close({ restoreFocus: true });
    } else if (event.key === 'Tab') {
      close({ restoreFocus: false });
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const needle = event.key.toLowerCase();
      const total = optionNodes.length;
      for (let offset = 1; offset <= total; offset++) {
        const idx = (highlightedIndex + offset) % total;
        if (optionNodes[idx].dataset.searchText?.startsWith(needle)) {
          setHighlight(idx);
          break;
        }
      }
    }
  });

  document.addEventListener('pointerdown', (event) => {
    if (!openState) return;
    if (panel.contains(event.target) || trigger.contains(event.target)) return;
    close({ restoreFocus: false });
  }, true);

  win?.addEventListener('resize', () => {
    if (openState) positionPanel();
  });

  select.addEventListener('change', () => sync());
  sync();

  return {
    isOpen: () => openState,
    open,
    close,
    toggle,
    sync,
  };
}
