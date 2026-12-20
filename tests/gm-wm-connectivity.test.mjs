import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const CONNECTIVITY_PATH = resolve('public/analysis/gm-wm-connectivity.json');
const TRACTS_MANIFEST_PATH = resolve('public/atlases/hcp1065-tracts/atlas.json');
const AAL3_MANIFEST_PATH = resolve('public/atlases/aal3/atlas.json');
const ANATOMICAL_MANIFEST_PATH = resolve('public/atlases/anatomical-mni152/atlas.json');

const EXPECTED_ATLASES = [
  'anatomical-mni152',
  'aal3',
  'brainnetome246',
  'glasser360',
  'brodmann',
  'schaefer100',
  'schaefer200',
  'desikan-killiany',
  'destrieux2009',
];

const connectivity = JSON.parse(readFileSync(CONNECTIVITY_PATH, 'utf8'));
const tractsManifest = JSON.parse(readFileSync(TRACTS_MANIFEST_PATH, 'utf8'));
const aal3Manifest = JSON.parse(readFileSync(AAL3_MANIFEST_PATH, 'utf8'));
const anatomicalManifest = JSON.parse(readFileSync(ANATOMICAL_MANIFEST_PATH, 'utf8'));

test('gm-wm-connectivity.json schema, metadata, bundle inventory, and compact size', () => {
  const fileBytes = statSync(CONNECTIVITY_PATH).size;
  assert.ok(fileBytes > 10_000, 'Connectivity JSON should not be empty');
  assert.ok(
    fileBytes < 800 * 1024,
    `Expected compact JSON under 800 KiB, got ${(fileBytes / 1024).toFixed(1)} KiB`,
  );

  assert.equal(connectivity.version, 1);
  assert.equal(connectivity.space, 'MNI152NLin6Asym');
  assert.equal(connectivity.tract_atlas, 'hcp1065-tracts');

  const method = connectivity.method;
  assert.equal(method.metric, 'endpoint_gm_wm_interface_proximity');
  assert.equal(method.max_distance_mm, 4.0);
  assert.equal(method.sampling, 'both_streamline_endpoints_nearest_gm_voxel');
  assert.equal(
    method.region_count_definition,
    'streamlines_with_at_least_one_endpoint_within_4mm',
  );
  assert.equal(
    method.pair_count_definition,
    'single_streamlines_connecting_two_distinct_rois_at_opposite_endpoints',
  );
  assert.equal(method.denominator, 'bundle_streamline_count');
  assert.equal(method.ranking, 'bundle_endpoint_fraction');
  assert.equal(method.midline_hemisphere_guard, true);
  assert.equal(method.min_region_streamlines, 2);
  assert.equal(method.cc_min_region_streamlines, 4);
  assert.equal(method.min_pair_streamlines, 2);

  const bundleKeys = Object.keys(connectivity.bundles).map(Number).sort((a, b) => a - b);
  const expectedBundleIds = Array.from({ length: 46 }, (_, index) => index + 1);
  assert.deepEqual(bundleKeys, expectedBundleIds);

  for (const label of tractsManifest.labels) {
    const entry = connectivity.bundles[String(label.id)];
    assert.ok(entry, `Missing bundle ${label.id}`);
    assert.equal(entry.code, label.source_name);
    assert.equal(entry.n, label.streamline_count);
  }

  assert.deepEqual(
    Object.keys(connectivity.atlases).sort(),
    [...EXPECTED_ATLASES].sort(),
  );
});

test('all 9 human atlases satisfy ratio, ranking, cardinality, and pair key invariants', () => {
  const bundleTotals = new Map(
    Object.entries(connectivity.bundles).map(([id, info]) => [Number(id), info.n]),
  );

  for (const atlasId of EXPECTED_ATLASES) {
    const atlasData = connectivity.atlases[atlasId];
    assert.ok(atlasData && typeof atlasData === 'object', `Missing atlas ${atlasId}`);

    const regionEntries = Object.entries(atlasData.regions);
    const pairEntries = Object.entries(atlasData.pairs);
    assert.ok(regionEntries.length > 0, `${atlasId} must have connected regions`);
    assert.ok(pairEntries.length > 0, `${atlasId} must have dual-endpoint pairs`);

    for (const [roiKey, list] of regionEntries) {
      assert.match(roiKey, /^[1-9]\d*$/, `Invalid ROI key ${roiKey} in ${atlasId}`);
      assert.ok(Array.isArray(list) && list.length >= 1 && list.length <= 8);

      for (let idx = 0; idx < list.length; idx++) {
        const item = list[idx];
        assert.ok(Number.isInteger(item.id) && item.id >= 1 && item.id <= 46);
        const total = bundleTotals.get(item.id);
        const minStreamlines = item.id === 1 ? 4 : 2;
        assert.ok(Number.isInteger(item.n) && item.n >= minStreamlines && item.n <= total);
        assert.ok(typeof item.r === 'number' && item.r > 0 && item.r <= 1);
        assert.ok(
          Math.abs(item.r - item.n / total) <= 0.000500001,
          `Ratio ${item.r} mismatches ${item.n}/${total} in ${atlasId}`,
        );

        if (idx > 0) {
          const prev = list[idx - 1];
          const ordered =
            prev.r > item.r ||
            (prev.r === item.r && prev.n > item.n) ||
            (prev.r === item.r && prev.n === item.n && prev.id < item.id);
          assert.ok(ordered, `${atlasId} region ${roiKey} bundles not sorted by r desc`);
        }
      }
    }

    for (const [pairKey, list] of pairEntries) {
      const match = /^([1-9]\d*):([1-9]\d*)$/.exec(pairKey);
      assert.ok(match, `Invalid pair key ${pairKey} in ${atlasId}`);
      const leftId = Number(match[1]);
      const rightId = Number(match[2]);
      assert.ok(leftId < rightId, `Pair key ${pairKey} must satisfy minId < maxId`);
      assert.ok(Array.isArray(list) && list.length >= 1 && list.length <= 5);

      for (let idx = 0; idx < list.length; idx++) {
        const item = list[idx];
        assert.ok(Number.isInteger(item.id) && item.id >= 1 && item.id <= 46);
        const total = bundleTotals.get(item.id);
        assert.ok(Number.isInteger(item.n) && item.n >= 2 && item.n <= total);
        assert.ok(typeof item.r === 'number' && item.r > 0 && item.r <= 1);
        assert.ok(
          Math.abs(item.r - item.n / total) <= 0.000500001,
          `Ratio ${item.r} mismatches ${item.n}/${total} in ${atlasId}`,
        );

        if (idx > 0) {
          const prev = list[idx - 1];
          const ordered =
            prev.r > item.r ||
            (prev.r === item.r && prev.n > item.n) ||
            (prev.r === item.r && prev.n === item.n && prev.id < item.id);
          assert.ok(ordered, `${atlasId} pair ${pairKey} bundles not sorted by r desc`);
        }
      }
    }
  }
});

test('neuroanatomical ground-truth white-matter connections and midline hemisphere guard', () => {
  const aal3Regions = connectivity.atlases.aal3.regions;
  const bundleIdsOf = (regionsMap, roiId) =>
    (regionsMap[String(roiId)] || []).map((entry) => entry.id);

  // AAL3 Left Hippocampus (41) -> Left Fornix (39, F_L) or Left Parahippocampal Cingulum (25, C_PH_L)
  const leftHippBundles = bundleIdsOf(aal3Regions, 41);
  assert.ok(
    leftHippBundles.includes(39) || leftHippBundles.includes(25),
    `Expected AAL3 Left Hippocampus (41) to connect to F_L (39) or C_PH_L (25), got ${leftHippBundles}`,
  );
  assert.equal(leftHippBundles[0], 39, 'Left Fornix should rank #1 for AAL3 Left Hippocampus');

  // AAL3 Left Calcarine (47) -> Left Optic Radiation (35, OR_L)
  const leftCalcBundles = bundleIdsOf(aal3Regions, 47);
  assert.ok(
    leftCalcBundles.includes(35),
    `Expected AAL3 Left Calcarine (47) to connect to OR_L (35), got ${leftCalcBundles}`,
  );
  assert.equal(leftCalcBundles[0], 35, 'Left Optic Radiation should rank #1 for AAL3 Left Calcarine');

  // AAL3 Left IFG opercularis (7) and triangularis (9) -> AF_L (3), FAT_L (19), or SLF3_L (9)
  const leftIfgOperBundles = bundleIdsOf(aal3Regions, 7);
  const leftIfgTriBundles = bundleIdsOf(aal3Regions, 9);
  assert.ok(
    leftIfgOperBundles.some((id) => [3, 19, 9].includes(id)),
    `Expected AAL3 Left IFG opercularis (7) to connect to AF_L/FAT_L/SLF3_L, got ${leftIfgOperBundles}`,
  );
  assert.ok(
    leftIfgTriBundles.some((id) => [3, 19, 9].includes(id)),
    `Expected AAL3 Left IFG triangularis (9) to connect to AF_L/FAT_L/SLF3_L, got ${leftIfgTriBundles}`,
  );

  // Harvard-Oxford composite atlas (anatomical-mni152) matches runtime layer IDs
  const hoRegions = connectivity.atlases['anatomical-mni152'].regions;
  assert.ok(bundleIdsOf(hoRegions, 109).includes(39), 'HO Left Hippocampus (109) -> F_L (39)');
  assert.ok(bundleIdsOf(hoRegions, 104).includes(29), 'HO Left Thalamus (104) -> TR_A_L (29)');
  assert.ok(bundleIdsOf(hoRegions, 108).includes(27), 'HO Brain-Stem (108) -> CST_L (27)');
  assert.ok(bundleIdsOf(hoRegions, 108).includes(28), 'HO Brain-Stem (108) -> CST_R (28)');

  // Midline hemisphere guard: zero lateralized cross-hemisphere bundle leaks in AAL3 and HO
  const bundleHemi = new Map(
    tractsManifest.labels.map((label) => [label.id, label.hemisphere]),
  );
  const checkNoContralateralLeak = (manifest, regionsMap, atlasLabel) => {
    const roiHemi = new Map(
      manifest.labels.map((label) => [String(label.id), label.hemisphere || 'midline']),
    );
    for (const [roiKey, list] of Object.entries(regionsMap)) {
      const targetHemi = roiHemi.get(roiKey);
      if (targetHemi !== 'left' && targetHemi !== 'right') continue;
      for (const item of list) {
        const tractHemi = bundleHemi.get(item.id);
        if (tractHemi === 'left' || tractHemi === 'right') {
          assert.equal(
            tractHemi,
            targetHemi,
            `${atlasLabel} ROI ${roiKey} (${targetHemi}) leaked contralateral bundle ${item.id}`,
          );
        }
      }
    }
  };

  checkNoContralateralLeak(aal3Manifest, aal3Regions, 'aal3');
  checkNoContralateralLeak(anatomicalManifest, hoRegions, 'anatomical-mni152');
});
