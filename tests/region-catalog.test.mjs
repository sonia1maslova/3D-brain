import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildRegionCatalog, searchRegionCatalog } from '../src/region-catalog.js';

const rows = (await readFile(new URL('../public/demo/Schaefer100_labels.txt', import.meta.url), 'utf8')).trim().split(/\r?\n/).map(line => line.split('\t'));
const labels = new Map(rows.map(([id, name]) => [Number(id), { name }]));
const regions = rows.map(([id]) => ({ id: Number(id) }));
const catalog = buildRegionCatalog(regions, labels, { atlasName: 'Schaefer100' });
const find = (query, options) => searchRegionCatalog(catalog, query, options);

test('catalog preserves the atlas label, mask ID and explicit translations without inventing anatomical aliases', () => {
  const entry = catalog.find(item => item.id === 15);
  assert.equal(entry.canonicalName, '7Networks_LH_SomMot_6');
  assert.equal(entry.nameZh, '左 · 躯体运动网络 6');
  assert.equal(entry.nameEn, 'Left · Somatomotor 6');
  assert.equal(entry.atlasName, 'Schaefer100');
  assert.equal(entry.networkCode, 'SomMot');
  assert.equal(entry.parcelNumber, 6);
  assert.ok(!entry.aliases.includes('sensorimotor'));
  assert.ok(!entry.aliases.includes('海马'));
  assert.equal(labels.get(15).name, entry.canonicalName);
});

test('known network variations return a group of existing parcels, not a single invented mask', () => {
  const expected = catalog.filter(entry => entry.networkCode === 'Default').map(entry => entry.id);
  for (const query of ['默认模式网络', 'default mode network', 'DMN', 'Default']) {
    const matches = find(query);
    assert.deepEqual(matches.map(match => match.entry.id), expected);
    assert.ok(matches.length > 1);
    assert.ok(matches.every(match => match.matchScope === 'network' && match.kind === 'partial'));
  }
  for (const query of ['sensorimotor', '感觉运动网络', '躯体运动']) {
    assert.ok(find(query).every(match => match.entry.networkCode === 'SomMot'));
    assert.equal(find(query).length, 14);
  }
});

test('side and parcel numbers remain constraints through synonym and whitespace normalization', () => {
  for (const query of ['左躯体运动6', '左侧 感觉运动网络 6', '左脑躯体运动网络第6区', 'ＬＨ＿ＳｏｍＭｏｔ＿６', 'Left sensorimotor 6', 'Left hemisphere sensorimotor 6']) {
    assert.deepEqual(find(query).map(match => match.entry.id), [15]);
  }
  const defaultOne = find('left DMN 1');
  assert.ok(defaultOne.length > 1);
  assert.ok(defaultOne.every(match => match.entry.hemisphere === 'left' && match.entry.parcelNumber === 1));
  assert.equal(find('left DMN 999').length, 0);
  assert.deepEqual(find('right visual 1').map(match => match.entry.id), [51]);
});

test('a parcel number never partially matches a longer numeric suffix', () => {
  const custom = buildRegionCatalog([{ id: 1 }, { id: 2 }], new Map([[1, { name: 'Area_1' }], [2, { name: 'Area_10' }]]));
  assert.deepEqual(searchRegionCatalog(custom, 'Area 1').map(match => match.entry.id), [1]);
  assert.deepEqual(searchRegionCatalog(custom, 'Area 10').map(match => match.entry.id), [2]);
});

test('ID lookups are separate from named parcel-number queries, including signed and fullwidth values', () => {
  for (const query of ['15', '００１５', 'ID:15']) assert.deepEqual(find(query).map(match => match.entry.id), [15]);
  assert.equal(find('right ID 15').length, 0);
  assert.deepEqual(find('Left ID 15').map(match => match.entry.id), [15]);
  const custom = buildRegionCatalog([{ id: -3 }], new Map([[-3, { name: 'Custom' }]]));
  assert.equal(searchRegionCatalog(custom, '-3')[0].entry.id, -3);
});

test('small English misspellings are candidates but distant or absent anatomy is not guessed', () => {
  for (const query of ['somatomoter', 'sensorimotr']) {
    const matches = find(query);
    assert.ok(matches.length > 1);
    assert.ok(matches.every(match => match.entry.networkCode === 'SomMot' && match.kind === 'fuzzy'));
  }
  for (const query of ['visaul', 'visul']) {
    assert.equal(find(query).length, 17);
    assert.ok(find(query).every(match => match.entry.networkCode === 'Vis'));
  }
  for (const query of ['海马', 'Hippocampus', 'amygdala', 'no_such_region', 'zz', 'xyz']) assert.deepEqual(find(query), []);
  // OFC occurs literally in some source parcel suffixes. This is a label clue,
  // not a promise that the returned mask delineates the complete anatomical OFC.
  assert.ok(find('OFC').length > 0);
  assert.ok(find('OFC').every(match => match.entry.canonicalName.includes('OFC') && match.kind === 'partial' && match.matchScope === 'component'));
});

test('component glosses remain search clues tied to real suffixes, including composite parcels', () => {
  for (const query of ['OFC', '眶额', '眶额皮层', '眶额叶皮质', 'orbitofrontal cortex']) {
    const matches = find(query);
    assert.deepEqual(matches.map(match => match.entry.id), [31, 79]);
    assert.ok(matches.every(match => match.matchScope === 'component'));
    assert.ok(matches.every(match => !match.entry.aliases.includes('眶额皮层')));
  }
  assert.deepEqual(find('右侧眶额叶').map(match => match.entry.id), [79]);
  assert.deepEqual(find('PCC').map(match => match.entry.id), [49, 50, 99, 100]);
  assert.ok(find('楔前叶').some(match => match.entry.parcelSuffix.startsWith('pCun_')));
  assert.ok(find('楔前叶').some(match => match.entry.parcelSuffix.startsWith('pCunPCC_')));
  assert.ok(find('左默认模式网络前额叶1').every(match => match.entry.hemisphere === 'left' && match.entry.networkCode === 'Default' && match.entry.parcelSuffix.startsWith('PFC_') && match.entry.parcelNumber === 1));
  assert.ok(find('左默认模式网络前额叶1').length > 0);
  for (const query of ['DLPFC', 'ACC', 'Hippocampus']) assert.deepEqual(find(query), []);
});

test('an exact imported alias can contain a number different from its parcel suffix', () => {
  const custom = buildRegionCatalog([{ id: 15 }], new Map([[15, { name: '7Networks_LH_SomMot_6', aliases: ['Left sample 2023'] }]]));
  assert.equal(searchRegionCatalog(custom, 'Left sample 2023')[0].entry.id, 15);
  assert.equal(searchRegionCatalog(custom, 'Left sample 2023')[0].kind, 'alias');
  assert.deepEqual(searchRegionCatalog(custom, 'Right sample 2023'), []);
});

test('explicit user-supplied aliases can identify a custom anatomical mask', () => {
  const label = Object.freeze({ name: 'Hippocampus_L', nameZh: '左海马', nameEn: 'Left hippocampus', aliases: Object.freeze(['左海马体', 'Left hippocampal region']) });
  const custom = buildRegionCatalog([{ id: 21 }], new Map([[21, label]]));
  for (const query of ['左海马体', 'Left hippocampal region', '  左 海 马 体 ']) {
    const matches = searchRegionCatalog(custom, query);
    assert.equal(matches.length, 1);
    assert.equal(matches[0].entry.id, 21);
    assert.equal(matches[0].kind, 'alias');
  }
  assert.equal(searchRegionCatalog(custom, '右海马体').length, 0);
  assert.equal(label.name, 'Hippocampus_L');
});

test('literal exact and explicit-alias matches outrank partial and fuzzy matches', () => {
  const custom = buildRegionCatalog([{ id: 3 }, { id: 2 }, { id: 1 }], new Map([
    [1, { name: 'visual' }], [2, { name: 'visual area', aliases: ['vision'] }], [3, { name: 'visual extension' }],
  ]));
  const matches = searchRegionCatalog(custom, 'visual');
  assert.equal(matches[0].entry.id, 1);
  assert.equal(matches[0].kind, 'exact');
  assert.equal(searchRegionCatalog(custom, 'vision')[0].kind, 'alias');
});

test('empty searches, filters and limits preserve stable IDs and never leak the other hemisphere', () => {
  assert.equal(find('').length, 100);
  assert.equal(find('', { hemisphere: 'left' }).length, 50);
  assert.equal(find('visual', { hemisphere: 'right' }).length, 8);
  assert.equal(find('left visual', { hemisphere: 'right' }).length, 0);
  assert.deepEqual(find('', { limit: 3 }).map(match => match.entry.id), [1, 2, 3]);
  assert.deepEqual(find('visual', { limit: 0 }), []);
});
