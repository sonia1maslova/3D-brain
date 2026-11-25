import assert from 'node:assert/strict';
import test from 'node:test';
import { ACCENT_PRESETS, ACCENT_STORAGE_KEY, DEFAULT_ACCENT_ID, initAccentTheme } from '../src/accent-theme.js';

function createStubDocument() {
  const vars = new Map();
  const buttons = [];
  const host = {
    replaceChildren() { buttons.length = 0; },
    append(btn) { buttons.push(btn); },
    querySelectorAll() { return buttons; }
  };
  return {
    vars,
    buttons,
    documentElement: { style: { setProperty: (k, v) => vars.set(k, v) } },
    getElementById: id => id === 'accentSwatches' ? host : null,
    createElement() {
      const el = {
        dataset: {},
        attrs: {},
        classes: new Set(),
        style: { setProperty(k, v) { el[k] = v; } },
        classList: { toggle(name, on) { on ? el.classes.add(name) : el.classes.delete(name); } },
        setAttribute(k, v) { el.attrs[k] = v; }
      };
      return el;
    }
  };
}

test('accent theme defaults to cobalt, renders swatches, updates CSS and scene, and persists', () => {
  const doc = createStubDocument();
  const saved = new Map();
  const storage = { getItem: k => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v) };
  let sceneColor = null;
  const theme = initAccentTheme({ document: doc, scene: { setAccentColor: c => { sceneColor = c; } }, storage });

  assert.equal(theme.state.id, DEFAULT_ACCENT_ID);
  assert.equal(sceneColor, ACCENT_PRESETS.cobalt.color);
  assert.equal(doc.vars.get('--accent'), ACCENT_PRESETS.cobalt.color);
  assert.equal(doc.buttons.length, Object.keys(ACCENT_PRESETS).length);

  const coralBtn = doc.buttons.find(b => b.dataset.accent === 'coral');
  coralBtn.onclick();
  assert.equal(theme.state.id, 'coral');
  assert.equal(sceneColor, ACCENT_PRESETS.coral.color);
  assert.equal(doc.vars.get('--accent'), ACCENT_PRESETS.coral.color);
  assert.equal(saved.get(ACCENT_STORAGE_KEY), 'coral');
  assert.equal(coralBtn.attrs['aria-pressed'], 'true');
});
