import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { topRegionMaps } from '../src/multimodal-data.js';
import { createRegionAnalysisUI } from '../src/region-analysis.js';

const root = new URL('../public/multimodal/', import.meta.url);
const read = (file) => readFileSync(new URL(file, root));
const catalog = JSON.parse(read('reference-maps-catalog.json'));
const components = catalog.maps.filter((item) => item.ecosystem === 'neuromark');

test('NeuroMark 2.2 catalog keeps all 105 components in the published subdomains', () => {
  const sizes = {};
  for (const item of components) sizes[item.subdomain] = (sizes[item.subdomain] || 0) + 1;
  assert.deepEqual(sizes, {
    CB: 13, 'VI-OT': 6, 'VI-OC': 6, PL: 11, 'SC-EH': 3, 'SC-ET': 6, 'SC-BG': 9,
    SM: 14, 'HC-IT': 7, 'HC-TP': 5, 'HC-FR': 10, 'TN-CE': 3, 'TN-DM': 8, 'TN-SA': 4,
  });
  assert.deepEqual(components.map((item) => item.component), Array.from({ length: 105 }, (_, i) => i + 1));
  assert.ok(catalog.categories.some((item) => item.id === 'neuromark'));
  for (const item of components) {
    assert.equal(item.category, 'neuromark');
    assert.equal(item.doi, '10.1002/hbm.26472');
    assert.match(item.noteEn, /10\.1002\/hbm\.70695/);
  }
});

test('existing reference maps survive the NeuroMark merge', () => {
  assert.equal(catalog.maps.length - components.length, 58);
  assert.equal(new Set(catalog.maps.map((item) => item.id)).size, catalog.maps.length);
});

test('every atlas file matches its manifest and carries finite scores for each component', () => {
  for (const [atlasId, entry] of Object.entries(catalog.atlases)) {
    const raw = read(entry.file);
    assert.equal(raw.length, entry.bytes, atlasId);
    assert.equal(createHash('sha256').update(raw).digest('hex'), entry.sha256, atlasId);
    const { maps } = JSON.parse(raw);
    assert.equal(Object.keys(maps).length, entry.mapCount, atlasId);
    for (const item of components) {
      const values = Object.values(maps[item.id]);
      assert.ok(values.length > 0 && values.every(Number.isFinite), `${atlasId} ${item.id}`);
    }
  }
});

test('components land on the expected anatomy, without left-right or axis flips', () => {
  const labels = JSON.parse(readFileSync(
    new URL('../public/atlases/aal3/atlas.json', import.meta.url))).labels;
  const names = new Map(labels.map((row) => [row.id, row.source_name]));
  const { maps } = JSON.parse(read('maps/aal3.json'));
  const strongest = (component) => {
    const { id } = components[component - 1];
    const [region] = Object.entries(maps[id]).sort((a, b) => b[1] - a[1])[0];
    return names.get(Number(region));
  };
  assert.match(strongest(1), /^Cerebellum_.*_R$/);
  assert.match(strongest(14), /^Fusiform_/);
  assert.match(strongest(40), /^Thal_MD/);
  assert.match(strongest(55), /^Supp_Motor_Area_/);
  assert.equal(strongest(69), 'Rolandic_Oper_L');
  assert.match(strongest(102), /^ACC_/);
});

test('top components rank overlapping maps by score and skip other ecosystems', () => {
  const maps = [
    { id: 'a', ecosystem: 'neuromark' }, { id: 'b', ecosystem: 'neuromark' },
    { id: 'c', ecosystem: 'neuromark' }, { id: 'pet', ecosystem: 'neuromaps' },
  ];
  const data = { maps: { a: { 7: 1.2 }, b: { 7: 3.4 }, c: { 7: -2 }, pet: { 7: 99 } } };
  assert.deepEqual(topRegionMaps(data, maps, 7, 'neuromark').map(({ item, value }) => [item.id, value]),
    [['b', 3.4], ['a', 1.2]]);
  assert.equal(topRegionMaps(data, maps, 7, 'neuromark', 1).length, 1);
  assert.deepEqual(topRegionMaps(data, maps, 8, 'neuromark'), []);
});

function node(tag = 'div') {
  return {
    tag, children: [], options: [], dataset: {}, style: {}, attributes: {}, listeners: {},
    hidden: false, value: '', isConnected: true,
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute(key, value) { this.attributes[key] = value; },
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; },
    addEventListener(type, handler) { this.listeners[type] = handler; },
    getBoundingClientRect: () => ({ left: 0, right: 0, top: 600, bottom: 620, width: 0, height: 0 }),
    querySelector: () => null,
    querySelectorAll: () => [],
    focus() {},
  };
}

function openNetworkMenu(options) {
  const nodes = new Map();
  const document = {
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, node());
      return nodes.get(id);
    },
    createElement: node,
    createTextNode: (data) => ({ data }),
    querySelector: () => null,
    addEventListener() {},
  };
  document.getElementById('networkScheme').value = 'yeo7';
  document.getElementById('networkSchemeMenu').hidden = true;
  const ui = createRegionAnalysisUI({
    document, functionalData: null, networkData: null,
    getLanguage: () => 'zh', getSelected: () => null, getRegions: () => [],
    getContext: () => ({ mode: 'volume', source: 'atlas' }), onHighlight() {}, ...options,
  });
  nodes.get('networkSchemeBtn').listeners.click({ preventDefault() {}, stopPropagation() {} });
  const items = nodes.get('networkSchemeMenu').children;
  return {
    ui,
    scheme: nodes.get('networkScheme'),
    schemes: items.filter((item) => item.dataset.schemeId),
    entry: items.find((item) => item.dataset.action === 'open-neuromark'),
  };
}

test('network menu opens NeuroMark without changing the selected reference', () => {
  let opened = 0;
  const menu = openNetworkMenu({ onOpenNeuromark: () => { opened += 1; } });
  assert.equal(menu.schemes.length, 8);
  assert.equal(menu.ui.isSchemeMenuOpen(), true);
  menu.entry.onclick();
  assert.equal(opened, 1);
  assert.equal(menu.scheme.value, 'yeo7');
  assert.equal(menu.ui.isSchemeMenuOpen(), false);
});

test('network menu omits NeuroMark where reference maps are unavailable', () => {
  const menu = openNetworkMenu({});
  assert.equal(menu.schemes.length, 8);
  assert.equal(menu.entry, undefined);
});
