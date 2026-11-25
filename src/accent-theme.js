export const ACCENT_STORAGE_KEY = '3d-brain-accent-v1';

export const ACCENT_PRESETS = Object.freeze({
  cobalt: Object.freeze({
    id: 'cobalt', name: '晴空钴蓝', color: '#3b6cf6', hover: '#2958e0',
    soft: 'rgba(59,108,246,.11)', ring: 'rgba(59,108,246,.28)', glow: 'rgba(59,108,246,.42)',
    ink: '#244dc7', darkSoft: 'rgba(99,144,255,.22)', darkInk: '#9ec0ff'
  }),
  coral: Object.freeze({
    id: 'coral', name: '暖陶珊瑚', color: '#e05a47', hover: '#c94937',
    soft: 'rgba(224,90,71,.11)', ring: 'rgba(224,90,71,.28)', glow: 'rgba(224,90,71,.42)',
    ink: '#b53d2c', darkSoft: 'rgba(240,115,96,.22)', darkInk: '#ffa799'
  }),
  violet: Object.freeze({
    id: 'violet', name: '鸢尾紫蓝', color: '#7c5ce6', hover: '#6847d4',
    soft: 'rgba(124,92,230,.11)', ring: 'rgba(124,92,230,.28)', glow: 'rgba(124,92,230,.42)',
    ink: '#5a3bc2', darkSoft: 'rgba(148,118,248,.22)', darkInk: '#c4b3ff'
  }),
  amber: Object.freeze({
    id: 'amber', name: '琥珀暖金', color: '#d97b29', hover: '#c0681c',
    soft: 'rgba(217,123,41,.12)', ring: 'rgba(217,123,41,.30)', glow: 'rgba(217,123,41,.40)',
    ink: '#a35210', darkSoft: 'rgba(240,152,66,.22)', darkInk: '#ffc88a'
  }),
  jade: Object.freeze({
    id: 'jade', name: '清岚翠绿', color: '#229a6f', hover: '#19825c',
    soft: 'rgba(34,154,111,.11)', ring: 'rgba(34,154,111,.28)', glow: 'rgba(34,154,111,.40)',
    ink: '#156e4d', darkSoft: 'rgba(54,194,142,.22)', darkInk: '#8ce6c3'
  })
});

export const DEFAULT_ACCENT_ID = 'cobalt';

export function resolveAccent(id) {
  return Object.hasOwn(ACCENT_PRESETS, id) ? ACCENT_PRESETS[id] : ACCENT_PRESETS[DEFAULT_ACCENT_ID];
}

export function initAccentTheme({ document, scene, storage, onChange = () => {} }) {
  if (storage === undefined) {
    try { storage = document.defaultView?.localStorage; } catch { storage = null; }
  }
  let savedId = DEFAULT_ACCENT_ID;
  try {
    const raw = storage?.getItem(ACCENT_STORAGE_KEY);
    if (raw && Object.hasOwn(ACCENT_PRESETS, raw)) savedId = raw;
  } catch { /* Storage may be disabled on local HTML. */ }

  let current = resolveAccent(savedId);
  const host = document.getElementById('accentSwatches');

  function apply(persist) {
    const root = document.documentElement?.style;
    if (root) {
      root.setProperty('--accent', current.color);
      root.setProperty('--accent-hover', current.hover);
      root.setProperty('--accent-soft', current.soft);
      root.setProperty('--accent-ring', current.ring);
      root.setProperty('--accent-glow', current.glow);
      root.setProperty('--accent-ink', current.ink);
      root.setProperty('--accent-dark-soft', current.darkSoft);
      root.setProperty('--accent-dark-ink', current.darkInk);
    }
    if (host) {
      host.querySelectorAll('[data-accent]').forEach(btn => {
        const active = btn.dataset.accent === current.id;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', String(active));
      });
    }
    scene?.setAccentColor?.(current.color);
    if (persist) {
      try { storage?.setItem(ACCENT_STORAGE_KEY, current.id); } catch {}
    }
    onChange(current);
  }

  if (host) {
    host.replaceChildren();
    for (const preset of Object.values(ACCENT_PRESETS)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'accent-swatch';
      btn.dataset.accent = preset.id;
      btn.title = preset.name;
      btn.setAttribute('aria-label', `高亮主题色：${preset.name}`);
      btn.style.setProperty('--swatch-color', preset.color);
      btn.onclick = () => {
        current = preset;
        apply(true);
      };
      host.append(btn);
    }
  }

  apply(false);

  return {
    set(id) {
      current = resolveAccent(id);
      apply(true);
    },
    get state() { return { ...current }; }
  };
}
