import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseNifti, voxelToWorld } from '../src/volume.js';
import { resolveAtlasId, parseDeepLink, buildShareUrl } from '../src/deep-link.js';
import { searchBrainNomenclature } from '../src/nomenclature-search.js';
import { createRegionAnalysisUI, getRegionAnalysis } from '../src/region-analysis.js';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

test('Mouse Allen CCFv3 and Macaque NMT v2.1 manifests and NIfTI volumes pass integrity and anatomical coordinate checks', async () => {
  const mouseManifest = JSON.parse(await readFile(resolve('public/atlases/mouse-ccfv3/atlas.json'), 'utf8'));
  const mouseBytes = await readFile(resolve('public/atlases/mouse-ccfv3/atlas.nii.gz'));
  assert.equal(mouseManifest.id, 'mouse-ccfv3');
  assert.equal(mouseManifest.species, 'mouse');
  assert.equal(mouseManifest.anatomy_only, true);
  assert.equal(mouseManifest.space, 'AllenCCFv3-Bregma');
  assert.equal(mouseManifest.layers[0].sha256, sha256(mouseBytes));

  const mouseVol = await parseNifti(mouseBytes, 'mouse-ccfv3');
  assert.equal(mouseVol.regions.length, mouseManifest.labels.length);
  assert.equal(mouseVol.regions.length, 146);
  const mouseBySrc = new Map(mouseManifest.labels.map(row => [row.source_name, row]));
  const mob = mouseBySrc.get('L_MOB');
  const ca1 = mouseBySrc.get('L_CA1');
  const verm = mouseBySrc.get('L_VERM');
  assert.ok(mob.mni[1] > 3.0, `Mouse MOB should be anterior to Bregma, got ${mob.mni}`);
  assert.ok(ca1.mni[1] < -1.5, `Mouse CA1 should be posterior to Bregma, got ${ca1.mni}`);
  assert.ok(verm.mni[1] < -5.0, `Mouse vermis should be caudal, got ${verm.mni}`);
  const ca1Region = mouseVol.regions.find(r => r.id === ca1.id);
  const ca1World = voxelToWorld(mouseVol, ca1Region.center);
  assert.ok(Math.abs(ca1World[1] - ca1.mni[1]) < 0.2, 'NIfTI affine world coordinate must match manifest Bregma AP');
  // Spatial purity: generic CCFv3 parent IDs (OLF/CB/STR/etc.) must not bleed into named regions
  const ttRegion = mouseVol.regions.find(r => r.id === mouseBySrc.get('L_TT_DP').id);
  const cbnRegion = mouseVol.regions.find(r => r.id === mouseBySrc.get('L_CBN').id);
  const dgRegion = mouseVol.regions.find(r => r.id === mouseBySrc.get('L_DG').id);
  assert.ok(ttRegion.bounds[4] < 110, `L_TT_DP must not bleed into olfactory bulb tip, got maxY=${ttRegion.bounds[4]}`);
  assert.ok(cbnRegion.bounds[4] < 30, `L_CBN must stay within deep cerebellum, got maxY=${cbnRegion.bounds[4]}`);
  assert.ok(dgRegion.bounds[4] < 75, `L_DG must stay within hippocampus, got maxY=${dgRegion.bounds[4]}`);

  const macaqueManifest = JSON.parse(await readFile(resolve('public/atlases/macaque-nmt2/atlas.json'), 'utf8'));
  const macaqueBytes = await readFile(resolve('public/atlases/macaque-nmt2/atlas.nii.gz'));
  assert.equal(macaqueManifest.id, 'macaque-nmt2');
  assert.equal(macaqueManifest.species, 'macaque');
  assert.equal(macaqueManifest.anatomy_only, true);
  assert.equal(macaqueManifest.space, 'NMTv2.1-EBZ');
  assert.equal(macaqueManifest.layers[0].sha256, sha256(macaqueBytes));

  const macaqueVol = await parseNifti(macaqueBytes, 'macaque-nmt2');
  assert.equal(macaqueVol.regions.length, macaqueManifest.labels.length);
  assert.equal(macaqueVol.regions.length, 174);
  const macBySrc = new Map(macaqueManifest.labels.map(row => [row.source_name, row]));
  assert.ok(macBySrc.get('CL_area_10').mni[1] > macBySrc.get('CL_V1').mni[1] + 40);
  assert.ok(macBySrc.get('CL_V1').mni[0] < 0 && macBySrc.get('CR_V1').mni[0] > 0);
});

test('animal nomenclature is isolated from human atlases and resolves mouse & macaque queries', async () => {
  const data = JSON.parse(await readFile(resolve('public/nomenclature/animal-nomenclature.json'), 'utf8'));
  assert.deepEqual(Object.keys(data.atlases).sort(), ['macaque-nmt2', 'mouse-ccfv3']);
  assert.equal(data.uberon.length, 0);
  assert.equal(data.neuroquery.length, 0);

  const ca1Hits = searchBrainNomenclature(data, 'CA1', { currentAtlasId: 'mouse-ccfv3' });
  assert.ok(ca1Hits.currentAtlasMatches.some(row => row.sourceName === 'L_CA1'));
  assert.ok(ca1Hits.currentAtlasMatches.some(row => row.sourceName === 'R_CA1'));

  const dlpfcHits = searchBrainNomenclature(data, 'dlPFC', { currentAtlasId: 'macaque-nmt2' });
  assert.ok(dlpfcHits.currentAtlasMatches.some(row => row.sourceName === 'CL_rostral_dlPFC'));
});

test('animal deep-link aliases, ?coord= serialization, and shared-engine docs/animal/index.html build', async () => {
  const animalIds = ['mouse-ccfv3', 'macaque-nmt2'];
  assert.equal(resolveAtlasId('mouse', animalIds), 'mouse-ccfv3');
  assert.equal(resolveAtlasId('ccfv3', animalIds), 'mouse-ccfv3');
  assert.equal(resolveAtlasId('macaque', animalIds), 'macaque-nmt2');
  assert.equal(resolveAtlasId('nmt2', animalIds), 'macaque-nmt2');

  const parsed = parseDeepLink('?atlas=mouse&coord=-2.7,-2.6,-2.8', { availableAtlasIds: animalIds });
  assert.equal(parsed.atlasId, 'mouse-ccfv3');
  assert.deepEqual(parsed.coordinate, [-2.7, -2.6, -2.8]);

  const url = buildShareUrl({
    locationHref: 'https://3d-brain.pages.dev/animal/',
    mode: 'volume',
    atlasId: 'mouse-ccfv3',
    coordinate: [-2.7, -2.6, -2.8],
    coordParam: 'coord',
    lang: 'zh',
  });
  assert.equal(url, 'https://3d-brain.pages.dev/animal/?atlas=mouse-ccfv3&coord=-2.7,-2.6,-2.8');

  // Verify docs/animal/index.html shares the exact same hashed JS & CSS bundle as docs/index.html
  const humanHtml = await readFile(resolve('docs/index.html'), 'utf8');
  const animalHtml = await readFile(resolve('docs/animal/index.html'), 'utf8');
  const humanJs = humanHtml.match(/\.\/assets\/(app\.[0-9a-f]{8}\.js)/)?.[1];
  const humanCss = humanHtml.match(/\.\/assets\/(app\.[0-9a-f]{8}\.css)/)?.[1];
  assert.ok(humanJs && humanCss, 'Human docs/index.html must reference hashed assets');
  assert.ok(animalHtml.includes(`../assets/${humanJs}`), 'Animal page must share the exact same JS bundle');
  assert.ok(animalHtml.includes(`../assets/${humanCss}`), 'Animal page must share the exact same CSS bundle');
  assert.ok(animalHtml.includes('window.__BRAIN_EDITION__='), 'Animal page must inject lightweight edition config');
  assert.ok(animalHtml.includes('mouse-ccfv3') && animalHtml.includes('macaque-nmt2'));
  assert.ok(!humanHtml.includes('mouse-ccfv3'), 'Human main page must not embed animal atlas metadata');
});

test('animal pure-anatomy region analysis uses species stereotaxic label without Yeo or NeuroStore', () => {
  const model = getRegionAnalysis({
    mode: 'volume',
    source: 'atlas',
    tissue: 'gray-matter',
    anatomyOnly: true,
    species: 'mouse',
    spaceLabelZh: 'Bregma 立体定位 mm (ML, AP, DV)',
    spaceLabelEn: 'Bregma Stereotaxic mm (ML, AP, DV)',
    labelId: 55,
    canonicalName: 'L_CA1',
    fallbackCenter: [-2.73, -2.63, -2.81],
    tractFamilies: [{ id: 'hippocampus', name_zh: '海马结构', name_en: 'Hippocampal Formation', color: '#4f9c8a' }],
  });
  assert.equal(model.anatomyOnly, true);
  assert.equal(model.species, 'mouse');
  assert.equal(model.centerLabel, 'Bregma 立体定位 mm (ML, AP, DV)');
  assert.deepEqual(model.center, [-2.73, -2.63, -2.81]);
  assert.equal(typeof createRegionAnalysisUI, 'function');
});
