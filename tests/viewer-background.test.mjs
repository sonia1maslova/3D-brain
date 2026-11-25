import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BACKGROUND_PRESETS, BACKGROUND_STORAGE_KEY, backgroundPreference, initViewerBackground } from '../src/viewer-background.js';
import { BrainScene } from '../src/scene.js';
import { NativeSurfaceLayer } from '../src/native-surface.js';

function controls(storage) {
  const nodes = new Map(['backgroundPreset', 'backgroundColor', 'backgroundCustomSetting', 'backgroundColorValue'].map(id => [id, {
    value: '', textContent: '', hidden: false, listeners: {},
    addEventListener(type, listener) { this.listeners[type] = listener; },
    fire(type) { this.listeners[type](); },
  }]));
  const css = new Map(), colors = [];
  const document = { getElementById: id => nodes.get(id), defaultView: { localStorage: storage },
    documentElement: { style: { setProperty: (key, value) => css.set(key, value) } } };
  const controller = initViewerBackground({ document, scene: { setBackground: color => colors.push(color) }, storage });
  return { controller, nodes, css, colors };
}
const storageWith = value => {
  const records = new Map(value ? [[BACKGROUND_STORAGE_KEY, value]] : []);
  return { records, getItem: key => records.get(key) || null, setItem: (key, value) => records.set(key, value) };
};

test('background preference defaults to light grey and rejects invalid or ambiguous colours', () => {
  assert.deepEqual(backgroundPreference(null), { preset: 'light', color: '#f0f2f2' });
  for (const color of ['red', '#fff', '#000000;display:none', null]) {
    assert.deepEqual(backgroundPreference({ preset: 'custom', color }), { preset: 'light', color: '#f0f2f2' });
  }
  assert.deepEqual(backgroundPreference({ preset: 'dark', color: '#ffffff' }), { preset: 'dark', color: '#151a1f' });
  assert.deepEqual(backgroundPreference({ preset: 'custom', color: '#C0FFEE' }), { preset: 'custom', color: '#c0ffee' });
});

test('settings presets and custom colour apply immediately and persist a versioned preference', () => {
  const storage = storageWith(), c = controls(storage);
  assert.equal(c.colors.at(-1), BACKGROUND_PRESETS.light);
  assert.equal(c.nodes.get('backgroundCustomSetting').hidden, true);
  c.nodes.get('backgroundPreset').value = 'white'; c.nodes.get('backgroundPreset').fire('change');
  assert.deepEqual(c.controller.state, { preset: 'white', color: '#ffffff' });
  c.nodes.get('backgroundPreset').value = 'custom'; c.nodes.get('backgroundPreset').fire('change');
  assert.equal(c.nodes.get('backgroundCustomSetting').hidden, false);
  c.nodes.get('backgroundColor').value = '#124578'; c.nodes.get('backgroundColor').fire('input');
  assert.equal(c.css.get('--canvas'), '#124578'); assert.equal(c.colors.at(-1), '#124578');
  assert.equal(c.nodes.get('backgroundColorValue').textContent, '#124578');
  assert.deepEqual(JSON.parse(storage.getItem(BACKGROUND_STORAGE_KEY)), { version: 1, preset: 'custom', color: '#124578' });
  assert.deepEqual(controls(storage).controller.state, c.controller.state);
});

test('corrupt, old or unavailable browser storage does not prevent background selection', () => {
  for (const storage of [storageWith('bad JSON'), storageWith('{"version":0,"preset":"dark"}'),
    { getItem() { throw Error('blocked'); }, setItem() { throw Error('blocked'); } }]) {
    const c = controls(storage); assert.equal(c.controller.state.color, '#f0f2f2');
    c.nodes.get('backgroundPreset').value = 'dark'; c.nodes.get('backgroundPreset').fire('change');
    assert.equal(c.controller.state.color, '#151a1f');
  }
});

const labels = new Map([[1, { name: 'A', color: '#ff0000' }], [2, { name: 'B', color: '#008800' }]]);
const part = () => ({ hemisphere: 'left', positions: Float32Array.from([0, 0, 0, 2, 0, 0, 0, 2, 0]),
  indices: Uint32Array.from([0, 1, 2]), vertexLabels: Int32Array.from([1, 2, 1]) });

test('native surface dimming follows background without changing labels, geometry or original RGB', () => {
  const layer = new NativeSurfaceLayer({ parts: [part()], labels });
  try {
    const positions = layer.mesh.geometry.getAttribute('position').array.slice(), faceLabels = layer.data.faceLabels.slice();
    const rgb = [...layer.colors].map(([id, color]) => [id, color.getHexString()]);
    layer.select(1); const light = layer.mesh.geometry.getAttribute('color').array.slice();
    layer.setBackground('#151a1f'); const dark = layer.mesh.geometry.getAttribute('color').array.slice();
    assert.notDeepEqual(light, dark); assert.equal(layer.background.getHexString(), '151a1f');
    assert.deepEqual(layer.mesh.geometry.getAttribute('position').array, positions);
    assert.deepEqual(layer.data.faceLabels, faceLabels);
    assert.deepEqual([...layer.colors].map(([id, color]) => [id, color.getHexString()]), rgb);
    layer.setBackground('#f0f2f2'); assert.deepEqual(layer.mesh.geometry.getAttribute('color').array, light);
  } finally { layer.dispose(); }
});

test('scene background updates existing and newly loaded native layers while remaining outside view options', () => {
  const s = Object.create(BrainScene.prototype), values = [];
  const settings = { opacity: .7, clip: 1, boundaries: true };
  Object.assign(s, { scene: new THREE.Scene(), options: settings, background: new THREE.Color('#f0f2f2'),
    container: { ownerDocument: { documentElement: { style: { setProperty: (...value) => values.push(value) } } } },
    _updateSurfaceAppearance() {}, setNativeVisible() {} });
  s.setBackground('#124578');
  assert.equal(s.scene.background.getHexString(), '124578');
  assert.deepEqual(settings, { opacity: .7, clip: 1, boundaries: true });
  assert.deepEqual(values.at(-1), ['--canvas', '#124578']);
  const dataset = { parts: [part()], labels, template: { family: 'test', name: 'test' } };
  s.setNativeDataset(dataset);
  try {
    assert.equal(s.nativeLayer.background.getHexString(), '124578');
    s.setBackground('#ffffff'); assert.equal(s.nativeLayer.background.getHexString(), 'ffffff');
    assert.throws(() => s.setBackground('invalid'), /背景颜色/);
  } finally { s.nativeLayer.dispose(); }
});
