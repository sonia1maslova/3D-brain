import assert from 'node:assert/strict';
import test from 'node:test';
import { gzipSync } from 'fflate';
import { mountBetaLabMenu } from '../src/beta-lab-menu.js';
import { parseDeepLink } from '../src/deep-link.js';
import { createRegionInspector } from '../src/region-inspector.js';
import {
  decodeGeneMatrix,
  geneExpression,
  heatmapScale,
  loadAtlasMaps,
  loadGeneIndex,
  loadGeneMatrix,
  loadMapCatalog,
  spatialPearson,
  topRegionGenes,
} from '../src/multimodal-data.js';

const index = {
  schema_version: 1,
  format: 'BGEX01',
  nGenes: 3,
  genes: ['APOE', 'DRD2', 'SST'],
  atlases: { test: { file: 'genes/test.bin.gz', nRegions: 4 } },
};

function encodeMatrix(overrides = {}) {
  const header = Buffer.from(JSON.stringify({
    atlasId: 'test',
    nGenes: 3,
    nRegions: 4,
    scaleMax: 250,
    missingByte: 255,
    regionIds: [10, 3, 25, 9],
    rawSampleCounts: [22, 0, 0, 1],
    rawDonorCounts: [6, 0, 0, 1],
    mirroredDonorCounts: [6, 2, 0, 2],
    ...overrides,
  }));
  const rows = [
    [0, 0.4, NaN, 1],
    [1, NaN, NaN, 0.2],
    [0.5, 0.4, NaN, 0.204],
  ];
  const offset = Math.ceil((12 + header.length) / 4) * 4;
  const bytes = Buffer.alloc(offset + rows.length * rows[0].length);
  bytes.write('BGEX01');
  bytes.writeUInt16LE(1, 6);
  bytes.writeUInt32LE(header.length, 8);
  header.copy(bytes, 12);
  const quantized = rows.flat().map((value) => Number.isNaN(value) ? 255 : Math.round(value * 250));
  bytes.set(quantized, offset);
  return bytes;
}

test('BGEX01 preserves gene-major order, zero, missing values and raw vs mirrored counts', () => {
  const matrix = decodeGeneMatrix(gzipSync(encodeMatrix()));
  assert.deepEqual(matrix.regionIds, [10, 3, 25, 9]);
  assert.deepEqual(matrix.rawSampleCounts, [22, 0, 0, 1]);
  assert.deepEqual(matrix.rawDonorCounts, [6, 0, 0, 1]);
  assert.deepEqual(matrix.mirroredDonorCounts, [6, 2, 0, 2]);
  assert.deepEqual([...geneExpression(matrix, index, ['APOE']).values()], [0, 0.4, NaN, 1]);
  assert.deepEqual([...geneExpression(matrix, index, ['DRD2']).values()], [1, NaN, NaN, 0.2]);
  assert.equal(geneExpression(matrix, index, ['SST']).get(9), 51 / 250);
});

test('BGEX01 rejects malformed metadata, corrupt payloads and invalid archive sizes', () => {
  const decode = (bytes) => decodeGeneMatrix(gzipSync(bytes));
  for (const overrides of [
    { scaleMax: 255 },
    { missingByte: 0 },
    { nGenes: 4 },
    { rawDonorCounts: [1] },
    { regionIds: [10, 10, 25, 9] },
  ]) {
    assert.throws(() => decode(encodeMatrix(overrides)), /header/);
  }
  const bytes = encodeMatrix();
  assert.throws(() => decode(bytes.subarray(0, -1)), /length/);
  bytes[bytes.length - 1] = 251;
  assert.throws(() => decode(bytes), /code/);
  bytes.writeUInt32LE(0xffffffff, 8);
  assert.throws(() => decode(bytes), /header/);
  bytes.writeUInt16LE(2, 6);
  assert.throws(() => decode(bytes), /version/);
  bytes.write('BROKEN');
  assert.throws(() => decode(bytes), /signature/);
  const archive = gzipSync(bytes);
  archive.fill(255, archive.length - 4);
  assert.throws(() => decodeGeneMatrix(archive), /size/);
});

test('gene sets average finite members per parcel and reverse lookup skips missing genes', () => {
  const matrix = decodeGeneMatrix(gzipSync(encodeMatrix()));
  const means = geneExpression(matrix, index, ['APOE', 'DRD2', 'unknown']);
  assert.deepEqual([...means.values()], [0.5, 0.4, NaN, 0.6]);
  assert.deepEqual(topRegionGenes(matrix, index, 10, 2), [
    { symbol: 'DRD2', value: 1 },
    { symbol: 'SST', value: 0.5 },
  ]);
  assert.deepEqual(topRegionGenes(matrix, index, 3), [
    { symbol: 'APOE', value: 0.4 },
    { symbol: 'SST', value: 0.4 },
  ]);
  assert.deepEqual(topRegionGenes(matrix, index, 25), []);
  assert.deepEqual(topRegionGenes(matrix, index, 999), []);
});

test('heatmaps omit missing parcels, preserve zero and center diverging scales', () => {
  const values = new Map([[1, -4], [2, 0], [3, 2], [4, NaN], [5, null]]);
  const warm = heatmapScale(values, 'sequential');
  assert.deepEqual([warm.min, warm.max], [-4, 2]);
  assert.deepEqual([...warm.colors.values()], ['#f4efe8', '#c65d3a', '#6d1f47']);
  const signed = heatmapScale(values, 'diverging');
  assert.deepEqual([signed.min, signed.max], [-4, 4]);
  assert.deepEqual([...signed.colors.values()], ['#2166ac', '#f3f5f8', '#ef8a62']);
  assert.deepEqual([...signed.colors.keys()], [1, 2, 3]);
  assert.equal(heatmapScale(new Map([[7, 0]]), 'diverging').colors.get(7), '#f3f5f8');
  const gene = heatmapScale(new Map([[3, 0], [5, 0.5], [6, NaN]]), 'gene');
  assert.deepEqual([gene.min, gene.max], [0, 1]);
  assert.equal(gene.colors.get(3), '#eef5f2');
  assert.equal(gene.colors.has(6), false);
  assert.match(gene.gradient, /#1b4965/);
});

test('gene sets use the full gene gradient across finite observed means', () => {
  const values = new Map([[1, 0.435], [2, 0.554], [3, NaN], [4, Infinity]]);
  const scale = heatmapScale(values, 'gene-set');
  assert.deepEqual([scale.min, scale.max], [0.435, 0.554]);
  assert.equal(scale.gradient, heatmapScale(values, 'gene').gradient);
  assert.deepEqual([...scale.colors], [[1, '#eef5f2'], [2, '#1b4965']]);
});

test('spatial Pearson aligns parcel IDs and reports overlap even when r is undefined', () => {
  const left = new Map([[1, 0], [2, 1], [3, 2], [4, NaN], [5, 7]]);
  const right = new Map([[3, 4], [4, 5], [2, 6], [1, 8], [5, null], [6, 9]]);
  assert.deepEqual(spatialPearson(left, right), { r: -1, n: 3 });
  assert.deepEqual(spatialPearson(left, left), { r: 1, n: 4 });
  assert.deepEqual(spatialPearson(left, new Map([[2, 4], [3, 4]])), { r: NaN, n: 2 });
  assert.deepEqual(spatialPearson(left, new Map([[3, 4]])), { r: NaN, n: 1 });
  assert.deepEqual(spatialPearson(left, new Map()), { r: NaN, n: 0 });
});

test(
  'asset loading shares concurrent requests, retries failures and checks atlas identity',
  async (context) => {
    const catalog = {
      schema_version: 1,
      maps: [],
      categories: [],
      atlases: { test: { file: 'maps/test.json' } },
    };
    const maps = { schema_version: 1, atlasId: 'test', maps: {}, details: {} };
    const assets = new Map([
      ['./multimodal/genes-index.json', index],
      ['./multimodal/reference-maps-catalog.json', catalog],
      ['./multimodal/genes/test.bin.gz', gzipSync(encodeMatrix())],
      ['./multimodal/maps/test.json', maps],
    ]);
    const calls = [];
    context.mock.method(globalThis, 'fetch', async (url) => {
      calls.push(url);
      if (calls.length === 1) return new Response(null, { status: 503 });
      if (url.endsWith('.bin.gz')) return new Response(assets.get(url));
      return Response.json(assets.get(url));
    });
    await assert.rejects(loadGeneIndex(), /503/);
    const [first, second] = await Promise.all([loadGeneIndex(), loadGeneIndex()]);
    assert.equal(first, second);
    assert.deepEqual(first, index);
    assert.deepEqual(await loadMapCatalog(), catalog);
    const matrix = await loadGeneMatrix(first, 'test');
    assert.equal(matrix, await loadGeneMatrix(first, 'test'));
    assets.set('./multimodal/maps/test.json', { ...maps, atlasId: 'wrong-atlas' });
    await assert.rejects(loadAtlasMaps(catalog, 'test'), /catalog/);
    assets.set('./multimodal/maps/test.json', maps);
    assert.deepEqual(await loadAtlasMaps(catalog, 'test'), maps);
    await assert.rejects(loadAtlasMaps(catalog, 'unsupported'), /Unsupported/);
    assert.equal(calls.length, 6);
  },
);

function element() {
  return {
    children: [],
    setAttribute() {},
    matches: () => false,
    append(...children) {
      this.children.push(...children);
    },
    replaceChildren(...children) {
      this.children = children;
    },
  };
}

test('Beta menu exposes independent gene and map callbacks in both languages', () => {
  let language = 'zh';
  const calls = [];
  const menu = mountBetaLabMenu({
    document: { body: element(), createElement: element, querySelector: element },
    getLanguage: () => language,
    onTryGeneLens: () => calls.push('gene'),
    onTryReferenceMaps: () => calls.push('maps'),
  });
  const list = menu.popover.children.find((node) => node.className === 'beta-lab-list');
  const item = (id) => list.children.find((child) => child.id === id);
  const title = (id) => item(id).children[0].children[0].textContent;
  assert.equal(title('betaTryGeneLens'), '从基因开始 · AHBA 转录组（测试）');
  assert.equal(title('betaTryReferenceMaps'), '参考脑图 · Neuromaps、ENIGMA 与 NeuroMark（测试）');
  item('betaTryGeneLens').onclick();
  language = 'en';
  menu.setLanguage();
  assert.equal(title('betaTryGeneLens'), 'Start from Genes · AHBA Transcriptomics (Beta)');
  assert.equal(title('betaTryReferenceMaps'), 'Reference Maps · Neuromaps, ENIGMA & NeuroMark (Beta)');
  item('betaTryReferenceMaps').onclick();
  assert.deepEqual(calls, ['gene', 'maps']);
});

test('only recognized lens names unlock multimodal deep links', () => {
  for (const lens of ['gene', 'maps']) {
    const link = parseDeepLink(`?lens=${lens}`);
    assert.equal(link.hasDeepLink, true);
    assert.equal(link.lens, lens);
  }
  assert.equal(parseDeepLink('?lens=invalid').lens, null);
  assert.equal(parseDeepLink('').lens, null);
});

test('animal and embedded viewers cannot launch multimodal Beta entries', () => {
  const document = { body: element(), createElement: element, querySelector: element };
  const animal = mountBetaLabMenu({ document, isAnimalEdition: true });
  assert.equal(animal.button, null);
  const embedded = mountBetaLabMenu({ document, isEmbedded: () => true });
  assert.equal(embedded.button.hidden, true);
  const list = embedded.popover.children.find(node => node.className === 'beta-lab-list');
  for (const id of ['betaTryGeneLens', 'betaTryReferenceMaps']) {
    assert.equal(list.children.some(node => node.id === id), false);
  }
});

test('collapsing the shared drawer preserves the Beta tab until explicit exit', () => {
  const nodes = new Map();
  function getElementById(id) {
    if (!nodes.has(id)) {
      nodes.set(id, {
        ...element(),
        dataset: {},
        classList: { toggle() {} },
        focus() {},
      });
    }
    return nodes.get(id);
  }
  const inspector = createRegionInspector({ getElementById });
  inspector.setMultimodalResults(true, { reveal: true, titleZh: '基因表达（测试）' });
  assert.equal(getElementById('multimodalTab').textContent, '基因表达（测试）');
  assert.equal(inspector.state.panelTab, 'multimodal');
  getElementById('closeInspector').onclick();
  inspector.setCoordTableResults(false);
  inspector.setFunctionResults(false);
  inspector.setLanguage();
  assert.equal(inspector.state.visible, false);
  assert.equal(inspector.state.panelTab, 'multimodal');
  inspector.setMultimodalResults(true, { reveal: true });
  assert.equal(inspector.state.visible, true);
  inspector.setMultimodalResults(false);
  assert.equal(inspector.state.panelTab, 'slices');
  assert.equal(inspector.state.visible, false);
  assert.equal(getElementById('multimodalTab').hidden, true);
});
