import test from 'node:test';
import assert from 'node:assert/strict';
import { composeLayeredVolume, encodeNifti, parseNifti, regionLabelData } from '../src/volume.js';
import { lookupCoordinate } from '../src/coordinate-search.js';
import { extractRegionMesh } from '../src/geometry.js';
import { buildRegionCatalog, searchRegionCatalog } from '../src/region-catalog.js';
import { getRegionAnalysis } from '../src/region-analysis.js';

const dims = [2, 2, 2];
const affine = [2, 0, 0, -4, 0, 2, 0, -8, 0, 0, 2, -12, 0, 0, 0, 1];
const nifti = (values, matrix = affine) => parseNifti(encodeNifti({ dims, affine: matrix, data: Int32Array.from(values) }), 'fixture.nii');

test('label overlap survives sampling, neighbour results, volume counts and mesh extraction', async () => {
  const cortex = await nifti([1, 1, 0, 0, 0, 0, 0, 0]);
  const deep = await nifti([101, 0, 0, 0, 0, 0, 0, 0]);
  const atlas = composeLayeredVolume('Atlas', [cortex, deep]);
  const found = lookupCoordinate(atlas, [-4, -8, -12]);
  assert.deepEqual(found.ids, [1, 101]);
  assert.equal(found.id, 101);
  assert.deepEqual(found.candidates.map(({ id, relation }) => [id, relation]), [[1, 'contains'], [101, 'contains']]);
  assert.deepEqual(atlas.regions.map(({ id, count }) => [id, count]), [[1, 2], [101, 1]]);
  const original = extractRegionMesh(cortex, cortex.regions[0]);
  const derived = extractRegionMesh({ ...atlas, data: regionLabelData(atlas, 1) }, atlas.regions[0]);
  assert.deepEqual(derived.positions, original.positions);
  assert.throws(() => composeLayeredVolume('Bad IDs', [cortex, cortex]), /相同的应用编号/);
  const moved = await nifti([...deep.data], affine.map((value, i) => i === 3 ? value + 2 : value));
  assert.throws(() => composeLayeredVolume('Bad grid', [cortex, moved]), /不同的体素网格/);
});

test('anatomical search marks a broader term as related and respects the requested side', () => {
  const names = new Map([
    [1, { name:'Left Frontal Pole', nameZh:'左侧额极', hemisphere:'left', relatedTerms:['前额叶', 'PFC'] }],
    [2, { name:'Right Frontal Pole', nameZh:'右侧额极', hemisphere:'right', relatedTerms:['前额叶', 'PFC'] }],
  ]);
  const catalog = buildRegionCatalog([{ id:1 }, { id:2 }], names);
  const matches = searchRegionCatalog(catalog, '左侧前额叶');
  assert.deepEqual(matches.map(({ entry, matchScope, kind }) => [entry.id, matchScope, kind]), [[1, 'anatomical-related', 'partial']]);
  assert.equal(searchRegionCatalog(catalog, '左侧额极')[0].kind, 'alias');
});

test('anatomical statistics cannot silently fall back to the old atlas', () => {
  const context = { mode:'volume', source:'atlas', labelId:1, canonicalName:'Same name', fallbackCenter:[0, 0, 0] };
  const old = { regions:{ 'Same name':{ label_id:1 } } };
  assert.equal(getRegionAnalysis(context, old, null).functional, null);
  const expected = { label_id:1, rankings:[] };
  const atlasResults = { functional:{ regions:{ 'label:1':expected } } };
  assert.equal(getRegionAnalysis({ ...context, atlasResults }, old, null).functional, expected);
});
