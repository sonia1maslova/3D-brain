const BG_TILE_CHIPS = Object.freeze({
  light: '#f0f2f2',
  white: '#ffffff',
  dark: '#151a1f',
  custom: 'conic-gradient(from 45deg, #3b6cf6, #179b73, #e5992b, #e11d48, #7c3aed, #3b6cf6)',
});

function compactOptionLabel(selectId, option, strings) {
  const val = option.value;
  if (selectId === 'hemisphereDisplay') {
    if (val === 'left') return strings.hemiOnlyLeftShort || option.textContent;
    if (val === 'right') return strings.hemiOnlyRightShort || option.textContent;
  }
  if (selectId === 'hemisphere') {
    if (val === 'all') return strings.hemiAll || option.textContent;
    if (val === 'left') return strings.hemiLeft || option.textContent;
    if (val === 'right') return strings.hemiRight || option.textContent;
  }
  if (selectId === 'meshRetention') {
    if (val === '1') return '100%';
    if (val === '0.75') return '75%';
    if (val === '0.5') return '50%';
    if (val === '0.25') return '25%';
  }
  return option.textContent.trim();
}

function backgroundTileLabel(preset, strings) {
  if (preset === 'light') return strings.bgLightShort || strings.bgLight;
  if (preset === 'white') return strings.bgWhiteShort || strings.bgWhite;
  if (preset === 'dark') return strings.bgDarkShort || strings.bgDark;
  return strings.bgCustomShort || strings.bgCustom;
}

/**
 * Mirrors native <select> elements into Porcelain Ceramic+ segmented controls and visual
 * background tiles, maintains live accordion status badges, and wires crisp tactile sound cues.
 */
export function createTactileSettingsController({
  document,
  getLanguage = () => 'zh',
  getTranslations = () => ({}),
  onTick = () => {},
  onDrawerToggle = () => {},
}) {
  const byId = id => document.getElementById(id);

  const segmentedBindings = [
    { selectId: 'hemisphereDisplay', hostId: 'hemisphereSegmented' },
    { selectId: 'shellStyle', hostId: 'shellStyleSegmented' },
    { selectId: 'colorStyle', hostId: 'colorStyleSegmented' },
    { selectId: 'smoothing', hostId: 'smoothingSegmented' },
    { selectId: 'meshRetention', hostId: 'meshRetentionSegmented' },
    { selectId: 'networkScheme', hostId: 'networkSchemeSegmented' },
    { selectId: 'hemisphere', hostId: 'hemisphereFilterSegmented', wrapId: 'hemisphereFilterHost' },
  ];

  function renderSegmented(selectId, hostId, wrapId) {
    const select = byId(selectId);
    const host = byId(hostId);
    if (!select || !host) return;
    if (wrapId) {
      const wrap = byId(wrapId);
      if (wrap) wrap.hidden = Boolean(select.hidden);
    } else {
      host.hidden = Boolean(select.hidden);
    }
    const strings = getTranslations();
    const frag = document.createDocumentFragment();
    for (const option of select.options) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tactile-seg-btn';
      btn.dataset.value = option.value;
      const isSelected = select.value === option.value;
      btn.classList.toggle('active', isSelected);
      btn.setAttribute('aria-pressed', String(isSelected));
      btn.disabled = Boolean(select.disabled || option.disabled);
      btn.textContent = compactOptionLabel(selectId, option, strings);
      btn.title = option.textContent.trim();
      btn.onclick = () => {
        if (btn.disabled || select.value === option.value) return;
        select.value = option.value;
        onTick();
        select.dispatchEvent(new Event('change', { bubbles: true }));
      };
      frag.append(btn);
    }
    host.replaceChildren(frag);
  }

  function renderBackgroundTiles() {
    const select = byId('backgroundPreset');
    const host = byId('backgroundTileGroup');
    if (!select || !host) return;
    const strings = getTranslations();
    const frag = document.createDocumentFragment();
    for (const option of select.options) {
      const preset = option.value;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bg-tile-btn';
      btn.dataset.preset = preset;
      const isSelected = select.value === preset;
      btn.classList.toggle('active', isSelected);
      btn.setAttribute('aria-pressed', String(isSelected));
      btn.disabled = Boolean(select.disabled || option.disabled);
      btn.title = option.textContent.trim();

      const chip = document.createElement('span');
      chip.className = `bg-tile-chip bg-tile-chip-${preset}`;
      chip.style.background = BG_TILE_CHIPS[preset] || '#f0f2f2';
      chip.setAttribute('aria-hidden', 'true');

      const text = document.createElement('span');
      text.className = 'bg-tile-label';
      text.textContent = backgroundTileLabel(preset, strings);

      btn.append(chip, text);
      btn.onclick = () => {
        if (btn.disabled || select.value === preset) return;
        select.value = preset;
        onTick();
        select.dispatchEvent(new Event('change', { bubbles: true }));
      };
      frag.append(btn);
    }
    host.replaceChildren(frag);
  }

  function syncDepthOpacityGroup(isRevealed = false) {
    const group = byId('depthOpacityGroup');
    const toggle = byId('depthReveal');
    if (!group) return;
    const active = Boolean(toggle?.checked || isRevealed);
    group.hidden = !active;
  }

  function syncWhiteMatterCard() {
    const card = byId('wmSettingsCard');
    if (!card) return;
    const tract = byId('tractRadiusSetting');
    const glass = byId('glassBrainSetting');
    const show = Boolean((tract && !tract.hidden) || (glass && !glass.hidden));
    card.hidden = !show;
  }

  function syncBadges() {
    const strings = getTranslations();
    const en = getLanguage() === 'en';
    const opacityInput = byId('opacity');
    const clipInput = byId('clip');
    const clipOut = byId('clipValue');
    const isolateInput = byId('isolate');
    const opacityPct = opacityInput ? Number(opacityInput.value) : 100;
    const clipPct = clipInput ? Number(clipInput.value) : 100;
    if (clipOut) clipOut.textContent = `${clipPct}%`;

    const visBadge = byId('visibilitySettingsBadge');
    if (visBadge) {
      const parts = [];
      if (isolateInput?.checked) parts.push(strings.badgeIsolated || (en ? 'Isolated' : '已隔离'));
      if (clipPct < 100) parts.push(en ? `Clip ${clipPct}%` : `裁切 ${clipPct}%`);
      if (opacityPct < 100) parts.push(en ? `Opacity ${opacityPct}%` : `透明 ${opacityPct}%`);
      visBadge.textContent = parts.length ? parts.join(' · ') : (strings.badgeDefault || (en ? 'Default' : '默认'));
      visBadge.classList.toggle('is-modified', parts.length > 0);
    }

    const geoBadge = byId('geometrySettingsBadge');
    if (geoBadge) {
      const parts = [];
      const smoothVoxSetting = byId('smoothVoxSetting');
      const smoothVoxInput = byId('smoothVox');
      const wireframeInput = byId('wireframe');
      const flipInput = byId('flipFaces');
      const retentionSetting = byId('meshRetentionSetting');
      const retentionSelect = byId('meshRetention');

      if (wireframeInput?.checked) parts.push(strings.badgeWireframe || (en ? 'Wireframe' : '线框'));
      if (flipInput?.checked) parts.push(strings.badgeFlipFaces || (en ? 'Flipped' : '翻面'));
      if (retentionSetting && !retentionSetting.hidden && retentionSelect && Number(retentionSelect.value) < 1) {
        const pct = Math.round(Number(retentionSelect.value) * 100);
        parts.push(`${pct}%`);
      }
      if (smoothVoxSetting && !smoothVoxSetting.hidden && smoothVoxInput) {
        const vox = Number(smoothVoxInput.value);
        parts.push(vox > 0 ? `smoothVox ${vox}` : (en ? 'Raw vox' : '原体素'));
      }
      geoBadge.textContent = parts.length ? parts.join(' · ') : (strings.badgeDefault || (en ? 'Default' : '默认'));
      geoBadge.classList.toggle(
        'is-modified',
        Boolean(wireframeInput?.checked || flipInput?.checked || (retentionSelect && Number(retentionSelect.value) < 1)),
      );
    }
  }

  function syncAll({ isRevealed = false } = {}) {
    for (const binding of segmentedBindings) {
      renderSegmented(binding.selectId, binding.hostId, binding.wrapId);
    }
    renderBackgroundTiles();
    syncDepthOpacityGroup(isRevealed);
    syncWhiteMatterCard();
    syncBadges();
  }

  // Keep tactile mirrors synchronized whenever underlying native selects change programmatically or via tests.
  for (const binding of segmentedBindings) {
    const select = byId(binding.selectId);
    select?.addEventListener('change', () => {
      renderSegmented(binding.selectId, binding.hostId, binding.wrapId);
      syncBadges();
    });
  }
  byId('backgroundPreset')?.addEventListener('change', () => {
    renderBackgroundTiles();
  });

  // Wire gentle drawer-latch audio strictly to real user summary clicks (never programmatic opens).
  for (const detailsId of ['visibilitySettings', 'geometrySettings', 'crossAtlasProfile']) {
    const details = byId(detailsId);
    const summary = details?.querySelector(':scope > summary');
    summary?.addEventListener('click', () => {
      onDrawerToggle(!details.open);
    });
  }
  byId('regionSummary')?.addEventListener('click', (event) => {
    const summary = event.target?.closest?.('.analysis-evidence > summary');
    if (!summary) return;
    const details = summary.parentElement;
    if (details) onDrawerToggle(!details.open);
  });

  return {
    syncAll,
    syncSegmented: () => {
      for (const binding of segmentedBindings) renderSegmented(binding.selectId, binding.hostId, binding.wrapId);
    },
    syncBackgroundTiles: renderBackgroundTiles,
    syncDepthOpacityGroup,
    syncWhiteMatterCard,
    syncBadges,
  };
}
