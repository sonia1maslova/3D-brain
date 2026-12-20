export const BACKGROUND_PRESETS = Object.freeze({ light: '#f0f2f2', white: '#ffffff', dark: '#151a1f' });
export const BACKGROUND_STORAGE_KEY = '3d-brain-viewer-background-v1';

export function normalizeBackgroundColor(value) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null;
}

export function backgroundPreference(value) {
  const preset = value?.preset;
  if (Object.hasOwn(BACKGROUND_PRESETS, preset)) return { preset, color: BACKGROUND_PRESETS[preset] };
  const color = normalizeBackgroundColor(value?.color);
  return preset === 'custom' && color ? { preset, color } : { preset: 'light', color: BACKGROUND_PRESETS.light };
}

/** A browser preference only: no atlas, mesh or analysis cache is changed. */
export function initViewerBackground({ document, scene, storage, initialTheme = null, onChange = () => {} }) {
  const presetControl = document.getElementById('backgroundPreset');
  const colorControl = document.getElementById('backgroundColor');
  const customRow = document.getElementById('backgroundCustomSetting');
  const colorValue = document.getElementById('backgroundColorValue');
  if (!presetControl || !colorControl || !customRow || !colorValue) throw Error('背景颜色控件不完整。');
  if (storage === undefined) {
    try { storage = document.defaultView?.localStorage; } catch { storage = null; }
  }
  let saved = null;
  try {
    const record = JSON.parse(storage?.getItem(BACKGROUND_STORAGE_KEY) || 'null');
    if (record?.version === 1) saved = record;
  } catch { /* Browser storage may be disabled for local HTML. */ }
  const initialSource = initialTheme === 'dark' || initialTheme === 'light'
    ? { preset: initialTheme }
    : saved;
  let state = backgroundPreference(initialSource);
  function apply(persist) {
    presetControl.value = state.preset;
    colorControl.value = state.color;
    colorValue.textContent = state.color;
    customRow.hidden = state.preset !== 'custom';
    document.documentElement?.style?.setProperty('--canvas', state.color);
    const r = parseInt(state.color.slice(1, 3), 16), g = parseInt(state.color.slice(3, 5), 16), b = parseInt(state.color.slice(5, 7), 16);
    const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    if (document.documentElement?.dataset) document.documentElement.dataset.canvasTone = luma < 0.45 ? 'dark' : 'light';
    scene?.setBackground(state.color);
    onChange(state);
    if (persist) try { storage?.setItem(BACKGROUND_STORAGE_KEY, JSON.stringify({ version: 1, ...state })); } catch {}
  }
  presetControl.addEventListener('change', () => {
    state = backgroundPreference({ preset: presetControl.value, color: colorControl.value }); apply(true);
  });
  colorControl.addEventListener('input', () => {
    const color = normalizeBackgroundColor(colorControl.value);
    if (!color) return;
    state = { preset: 'custom', color }; apply(true);
  });
  apply(false);
  function setPreset(preset, { persist = false } = {}) {
    if (!Object.hasOwn(BACKGROUND_PRESETS, preset)) return;
    state = backgroundPreference({ preset });
    apply(persist);
  }
  function setColor(hex, { persist = false } = {}) {
    const color = normalizeBackgroundColor(hex);
    if (!color) return;
    const matchedPreset = Object.entries(BACKGROUND_PRESETS).find(([, value]) => value === color)?.[0];
    state = matchedPreset ? { preset: matchedPreset, color } : { preset: 'custom', color };
    apply(persist);
  }
  return { get state() { return { ...state }; }, setPreset, setColor };
}
