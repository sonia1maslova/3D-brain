import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { gunzipSync } from 'fflate';
import { parseNifti } from '../src/volume.js';
import {
  atlasIdentity,
  validateAnalysisResult,
  createAnalysisBundle,
  readAnalysisBundle,
  createCustomAnalysisController,
} from '../src/custom-analysis.js';
import { createBrowserAnalysisClient } from '../src/browser-analysis-client.js';
import { ALL_SCHEME_IDS } from '../src/network-schemes.js';
import {
  rint,
  erfc,
  erfcx,
  normIsf,
  twoSidedZFromP,
  buildLogFactorialTable,
  fisherExactTwoSided,
  benjaminiHochberg,
  parseNeurostoreIndex,
  parseNeurostoreBib,
  parseYeoReferenceNifti,
  runBrowserAnalysis,
} from '../src/browser-analysis-core.js';

const ROOT = resolve(import.meta.dirname, '..');
const DECODER_DIR = resolve(ROOT, 'public/analysis/decoder');

let sharedAssets = null;
async function loadDecoderAssets() {
  if (sharedAssets) return sharedAssets;
  const manifest = JSON.parse(await readFile(resolve(DECODER_DIR, 'manifest.json'), 'utf8'));
  const indexRaw = gunzipSync(new Uint8Array(await readFile(resolve(DECODER_DIR, manifest.files.index.file))));
  const bibRaw = gunzipSync(new Uint8Array(await readFile(resolve(DECODER_DIR, manifest.files.bib.file))));
  const index = parseNeurostoreIndex(indexRaw);
  const bib = parseNeurostoreBib(JSON.parse(new TextDecoder().decode(bibRaw)), index.studyCount);
  const networkVolumes = {};
  for (const schemeId of ALL_SCHEME_IDS) {
    const raw = gunzipSync(new Uint8Array(await readFile(resolve(DECODER_DIR, manifest.files[schemeId].file))));
    networkVolumes[schemeId] = parseYeoReferenceNifti(raw);
  }
  sharedAssets = {
    manifest,
    index,
    bib,
    networkVolumes,
    yeo7: networkVolumes.yeo7,
    yeo17: networkVolumes.yeo17,
  };
  return sharedAssets;
}

test('rint matches IEEE-754 round-half-to-even (NumPy np.rint)', () => {
  const cases = [
    [0.5, 0], [1.5, 2], [2.5, 2], [3.5, 4],
    [-0.5, 0], [-1.5, -2], [-2.5, -2], [-3.5, -4],
    [0.49, 0], [0.51, 1], [-0.49, 0], [-0.51, -1],
  ];
  for (const [input, expected] of cases) {
    assert.equal(rint(input), expected, `rint(${input})`);
  }
});

test('erfc, normIsf, and Fisher exact math match high-precision values across extreme tails', () => {
  assert.ok(Math.abs(erfc(0) - 1) < 1e-15);
  assert.ok(Math.abs(erfc(1) - 0.15729920705028513) < 1e-14);
  assert.ok(Math.abs(erfc(5) - 1.5374597944280348e-12) < 1e-25);
  assert.ok(erfcx(25) > 0 && Number.isFinite(erfcx(25)));

  // normIsf round-trips with 0.5 * erfc(z / sqrt(2)) down to extreme p
  for (const p of [0.5, 0.025, 1e-5, 1e-15, 1e-50, 1e-150, 1e-300]) {
    const z = normIsf(p);
    assert.ok(Number.isFinite(z) && z >= 0);
    if (p >= 1e-300 && p <= 0.5) {
      const recoveredLogP = -0.5 * z * z + Math.log(0.5 * erfcx(z / Math.SQRT2));
      assert.ok(Math.abs(recoveredLogP - Math.log(p)) < 1e-11, `normIsf(${p}) -> ${z}`);
    }
  }
  assert.ok(Math.abs(twoSidedZFromP(0.05, 1) - 1.959963984540054) < 1e-12);
  assert.equal(twoSidedZFromP(1.0, 1), 0);

  const logFact = buildLogFactorialTable(100);
  // Classic Lady Tasting Tea 2x2 [[4,0],[0,4]] => two-sided p = 2 / 70 = 0.02857142857142857
  assert.ok(Math.abs(fisherExactTwoSided(4, 0, 0, 4, logFact) - 2 / 70) < 1e-12);
  // Symmetric [[3,1],[1,3]] => p = 0.4857142857142857
  assert.ok(Math.abs(fisherExactTwoSided(3, 1, 1, 3, logFact) - 34 / 70) < 1e-12);

  const bhOut = benjaminiHochberg([0.01, 0.04, 0.03, 0.5]);
  assert.ok(Math.abs(bhOut[0] - 0.04) < 1e-12);
  assert.ok(Math.abs(bhOut[1] - 0.05333333333333334) < 1e-12);
  assert.ok(Math.abs(bhOut[2] - 0.05333333333333334) < 1e-12);
  assert.ok(Math.abs(bhOut[3] - 0.5) < 1e-12);
});

test('browser decoder achieves exact statistical, literature, and Yeo parity on Schaefer 100 (100 parcels)', async () => {
  const assets = await loadDecoderAssets();
  const niiBytes = new Uint8Array(await readFile(resolve(ROOT, 'public/demo/Schaefer100_2mm.nii.gz')));
  const volume = await parseNifti(niiBytes, 'Schaefer100_2mm.nii.gz');
  const identity = await atlasIdentity(niiBytes, volume, 'MNI152');

  const t0 = performance.now();
  const result = await runBrowserAnalysis({ volume, identity, ...assets });
  const elapsedMs = performance.now() - t0;

  // Must pass the exact production validator
  validateAnalysisResult(result, identity, assets.manifest.profile.signature);

  const refFunc = JSON.parse(await readFile(resolve(ROOT, 'public/analysis/functional-associations.json'), 'utf8'));
  const refNet = JSON.parse(await readFile(resolve(ROOT, 'public/analysis/network-overlap.json'), 'utf8'));

  // Build reference lookup by label_id (Schaefer 100 JSON keys are canonical parcel names)
  const refFuncById = new Map(Object.values(refFunc.regions).map(r => [r.label_id, r]));
  const refNetById = new Map(Object.values(refNet.atlases.volume.regions).map(r => [r.label_id, r]));

  assert.equal(Object.keys(result.functional.regions).length, 100);
  assert.equal(result.functional.analysis.atlas_wide_tests, refFunc.analysis.atlas_wide_tests);

  const maxDiff = {
    z_association_raw: 0,
    p_association_raw: 0,
    q_association_bh: 0,
    z_association_bh: 0,
    p_fisher_two_sided: 0,
    q_fisher_bh: 0,
    q_association_atlas_bh: 0,
    q_fisher_atlas_bh: 0,
    odds_ratio_haldane_anscombe: 0,
    yeo_fraction: 0,
  };
  let exampleDiffs = 0;

  for (const [rkey, gotReg] of Object.entries(result.functional.regions)) {
    const lid = gotReg.label_id;
    const refReg = refFuncById.get(lid);
    assert.ok(refReg, `Missing ref functional region ${lid}`);
    assert.equal(gotReg.roi_studies, refReg.roi_studies, `roi_studies mismatch on ${rkey}`);
    assert.equal(gotReg.roi_unique_coordinates, refReg.roi_unique_coordinates, `coord count mismatch on ${rkey}`);
    if (refReg.status !== undefined) assert.equal(gotReg.status, refReg.status);

    const refByCid = new Map(refReg.rankings.map(row => [row.concept_id, row]));
    assert.equal(gotReg.rankings.length, refReg.rankings.length);

    for (const gotRow of gotReg.rankings) {
      const refRow = refByCid.get(gotRow.concept_id);
      assert.ok(refRow, `Missing ref concept ${gotRow.concept_id}`);
      assert.equal(gotRow.roi_term_studies, refRow.roi_term_studies);
      assert.equal(gotRow.roi_nonterm_studies, refRow.roi_nonterm_studies);
      assert.equal(gotRow.background_term_studies, refRow.background_term_studies);
      assert.equal(gotRow.background_nonterm_studies, refRow.background_nonterm_studies);
      assert.equal(gotRow.positive_q_below_alpha_both_tests, refRow.positive_q_below_alpha_both_tests);
      assert.equal(gotRow.positive_q_below_alpha_atlas_both_tests, refRow.positive_q_below_alpha_atlas_both_tests);

      for (const k of [
        'z_association_raw', 'p_association_raw', 'q_association_bh', 'z_association_bh',
        'p_fisher_two_sided', 'q_fisher_bh', 'q_association_atlas_bh', 'q_fisher_atlas_bh',
        'odds_ratio_haldane_anscombe',
      ]) {
        maxDiff[k] = Math.max(maxDiff[k], Math.abs(gotRow[k] - refRow[k]));
      }

      const gotEx = gotRow.supporting_examples.map(e => `${e.study_id}|${e.url}|${e.source_labels.join(',')}`);
      const refEx = refRow.supporting_examples.map(e => `${e.study_id}|${e.url}|${e.source_labels.join(',')}`);
      if (gotEx.join(';;') !== refEx.join(';;')) exampleDiffs += 1;
    }

    // Verify all 8 functional network schemes (Yeo 7/17 + 6 NCT taxonomies) parity
    const gotNet = result.network.atlases.volume.regions[rkey];
    const refNetReg = refNetById.get(lid);
    assert.ok(refNetReg, `Missing ref network region ${lid}`);
    for (const scheme of ALL_SCHEME_IDS) {
      const gDist = gotNet.networks[scheme];
      const rDist = refNetReg.networks[scheme];
      assert.ok(gDist && rDist, `Missing ${scheme} distribution on ${rkey}`);
      maxDiff.yeo_fraction = Math.max(maxDiff.yeo_fraction, Math.abs(gDist.uncovered_fraction - rDist.uncovered_fraction));
      const rMap = new Map(rDist.overlaps.map(o => [o.id, o.fraction]));
      assert.equal(gDist.overlaps.length, rDist.overlaps.length, `${scheme} overlap count on ${rkey}`);
      for (const o of gDist.overlaps) {
        maxDiff.yeo_fraction = Math.max(maxDiff.yeo_fraction, Math.abs(o.fraction - rMap.get(o.id)));
      }
    }
  }

  console.log(`[parity:Schaefer100] elapsed=${elapsedMs.toFixed(0)}ms, exampleDiffs=${exampleDiffs}, maxDiffs=`, maxDiff);
  assert.equal(exampleDiffs, 0, 'All 4,100 supporting literature example lists must match offline Python engine');
  assert.ok(maxDiff.z_association_raw < 1e-8);
  assert.ok(maxDiff.p_association_raw < 1e-11);
  assert.ok(maxDiff.q_association_bh < 1e-11);
  assert.ok(maxDiff.z_association_bh < 1e-8);
  assert.ok(maxDiff.p_fisher_two_sided < 1e-8);
  assert.ok(maxDiff.q_fisher_bh < 1e-8);
  assert.ok(maxDiff.q_association_atlas_bh < 1e-11);
  assert.ok(maxDiff.q_fisher_atlas_bh < 1e-8);
  assert.ok(maxDiff.odds_ratio_haldane_anscombe < 1e-11);
  assert.ok(maxDiff.yeo_fraction < 1e-12);

  // Verify portable .brainatlas.zip export + re-import round-trip with this real browser result
  const packed = await createAnalysisBundle({ bytes: niiBytes, name: 'Schaefer100_2mm.nii.gz', labelsCSV: '', result, volume });
  const reloaded = await readAnalysisBundle(packed);
  assert.equal(reloaded.identity.sha256, identity.sha256);
  assert.equal(reloaded.result.profile.signature, assets.manifest.profile.signature);
});

test('browser decoder achieves exact parity and fast runtime on Brainnetome 246 (246 parcels, 10,086 tables)', async () => {
  const assets = await loadDecoderAssets();
  const niiBytes = new Uint8Array(await readFile(resolve(ROOT, 'public/atlases/brainnetome246/brainnetome246.nii.gz')));
  const volume = await parseNifti(niiBytes, 'brainnetome246.nii.gz');
  const identity = await atlasIdentity(niiBytes, volume, 'MNI152');

  const t0 = performance.now();
  const result = await runBrowserAnalysis({ volume, identity, ...assets });
  const elapsedMs = performance.now() - t0;

  validateAnalysisResult(result, identity, assets.manifest.profile.signature);

  const refFunc = JSON.parse(await readFile(resolve(ROOT, 'public/atlases/brainnetome246/functional-associations.json'), 'utf8'));
  const refNet = JSON.parse(await readFile(resolve(ROOT, 'public/atlases/brainnetome246/network-overlap.json'), 'utf8'));

  assert.equal(Object.keys(result.functional.regions).length, 246);
  assert.equal(result.functional.analysis.atlas_wide_tests, refFunc.analysis.atlas_wide_tests);

  let maxZDiff = 0;
  let maxFisherDiff = 0;
  let maxYeoDiff = 0;

  for (const [rkey, gotReg] of Object.entries(result.functional.regions)) {
    const refReg = refFunc.regions[rkey];
    assert.equal(gotReg.roi_studies, refReg.roi_studies, `roi_studies diff on ${rkey}`);
    const refByCid = new Map(refReg.rankings.map(r => [r.concept_id, r]));
    for (const gotRow of gotReg.rankings) {
      const refRow = refByCid.get(gotRow.concept_id);
      assert.equal(gotRow.roi_term_studies, refRow.roi_term_studies);
      assert.equal(gotRow.positive_q_below_alpha_both_tests, refRow.positive_q_below_alpha_both_tests);
      maxZDiff = Math.max(maxZDiff, Math.abs(gotRow.z_association_raw - refRow.z_association_raw));
      maxFisherDiff = Math.max(maxFisherDiff, Math.abs(gotRow.p_fisher_two_sided - refRow.p_fisher_two_sided));
    }

    const gotNet = result.network.atlases.volume.regions[rkey];
    const refNetReg = refNet.atlases.volume.regions[rkey];
    for (const scheme of ALL_SCHEME_IDS) {
      const gDist = gotNet.networks[scheme];
      const rDist = refNetReg.networks[scheme];
      maxYeoDiff = Math.max(maxYeoDiff, Math.abs(gDist.uncovered_fraction - rDist.uncovered_fraction));
      const rMap = new Map(rDist.overlaps.map(o => [o.id, o.fraction]));
      assert.equal(gDist.overlaps.length, rDist.overlaps.length, `${scheme} overlap count on ${rkey}`);
      for (const o of gDist.overlaps) {
        maxYeoDiff = Math.max(maxYeoDiff, Math.abs(o.fraction - rMap.get(o.id)));
      }
    }
  }

  // Verify scientific invariants: DU15NET excludes label 16 (NONE), Shirer 13 has 13 labels,
  // and Shen 8 covers deep subcortical parcels (label:211..246 in Brainnetome 246).
  assert.equal(result.network.references.du15.networks.length, 15);
  assert.equal(result.network.references.shirer13.networks.length, 13);
  const subcorticalCoveredByShen8 = Object.entries(result.network.atlases.volume.regions)
    .filter(([, reg]) => reg.label_id >= 211 && reg.networks.shen8.overlaps.some(o => o.id === 8 && o.fraction > 0.3));
  assert.ok(subcorticalCoveredByShen8.length >= 20, `Expected Shen 8 SalSubcor to cover >=20 Brainnetome subcortical parcels, got ${subcorticalCoveredByShen8.length}`);

  console.log(`[parity:Brainnetome246] elapsed=${elapsedMs.toFixed(0)}ms, maxZDiff=${maxZDiff.toExponential(2)}, maxFisherDiff=${maxFisherDiff.toExponential(2)}, maxYeoDiff=${maxYeoDiff.toExponential(2)}`);
  assert.ok(maxZDiff < 1e-8);
  assert.ok(maxFisherDiff < 1e-8);
  assert.ok(maxYeoDiff < 1e-12);
  assert.ok(elapsedMs < 15000, `Expected Brainnetome 246 browser decoding under 15s, took ${elapsedMs}ms`);
});

test('createBrowserAnalysisClient enables on http/https and disables on file://, and controller drives direct worker path', async () => {
  assert.equal(createBrowserAnalysisClient({ workerSource: 'x', location: new URL('file:///D:/index.html'), WorkerCtor: function () {} }), null);
  const client = createBrowserAnalysisClient({
    workerSource: 'self.onmessage=()=>{};',
    baseUrl: 'https://3d-brain.pages.dev/analysis/decoder/',
    location: new URL('https://3d-brain.pages.dev/'),
    WorkerCtor: function () { this.postMessage = () => {}; this.terminate = () => {}; },
    URLApi: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
    BlobCtor: class { constructor(parts) { this.parts = parts; } },
  });
  assert.equal(client.mode, 'browser-worker');

  // Verify controller direct analyze() path caches and streams progress without polling
  const assets = await loadDecoderAssets();
  const niiBytes = new Uint8Array(await readFile(resolve(ROOT, 'public/demo/Schaefer100_2mm.nii.gz')));
  const volume = await parseNifti(niiBytes, 'Schaefer100_2mm.nii.gz');
  const store = new Map();
  const progressSeen = [];
  let analyzeCalls = 0;

  const directClient = {
    mode: 'browser-worker',
    profile: async () => assets.manifest.profile,
    analyze: async (record, { onProgress }) => {
      analyzeCalls += 1;
      return runBrowserAnalysis({
        volume: record.volume,
        identity: record.identity,
        ...assets,
        onProgress: p => { progressSeen.push(p.phase); onProgress?.(p); },
      });
    },
    cancel: async () => {},
  };

  const controller = createCustomAnalysisController({
    client: directClient,
    cache: {
      get: async (id, sig) => store.get(`${id.sha256}|${sig}`) || null,
      put: async (id, res) => { store.set(`${id.sha256}|${res.profile.signature}`, res); },
    },
    getActiveVolume: () => volume,
  });

  const until = async cond => {
    const end = Date.now() + 10000;
    while (!cond()) {
      if (Date.now() > end) throw new Error('Timed out waiting for custom analysis');
      await new Promise(r => setTimeout(r, 10));
    }
  };

  controller.attach({ volume, bytes: niiBytes, name: 'Schaefer100_2mm.nii.gz', space: 'MNI152' });
  await until(() => controller.state.status === 'complete');
  assert.equal(analyzeCalls, 1);
  assert.equal(controller.state.source, 'computed');
  assert.ok(progressSeen.includes('networks') && progressSeen.includes('functions'));

  // Second attach hits cache immediately without recomputing
  controller.attach({ volume, bytes: niiBytes, name: 'Schaefer100_2mm.nii.gz', space: 'MNI152' });
  await until(() => controller.state.status === 'complete');
  assert.equal(analyzeCalls, 1);
  assert.equal(controller.state.source, 'cache');
  controller.reset();
});
