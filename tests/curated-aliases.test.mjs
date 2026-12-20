import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  CURATED_NEUROSCIENCE_ALIASES,
  PROTECTED_ANATOMICAL_PREFIX_TERMS,
} from '../src/curated-aliases.js';
import {
  parseNomenclatureQuery,
  searchBrainNomenclature,
  resolveBestAutoLocate,
  resolveSmartAutoLocateTarget,
} from '../src/nomenclature-search.js';

const humanData = JSON.parse(
  readFileSync(resolve('public/nomenclature/brain-nomenclature.json'), 'utf8'),
);
const animalData = JSON.parse(
  readFileSync(resolve('public/nomenclature/animal-nomenclature.json'), 'utf8'),
);
const availableAtlasIds = Object.keys(humanData.atlases);
const currentAtlasId = 'anatomical-mni152';

const VALID_LATERALITIES = new Set(['bilateral', 'left', 'right', 'midline']);
const VALID_CATEGORIES = new Set(['functional', 'subcortical', 'cortical', 'brainstem']);

function assertValidMni(coords, label) {
  assert.ok(Array.isArray(coords) && coords.length === 3, `${label}: expected 3D MNI triple`);
  assert.ok(coords.every(Number.isFinite), `${label}: non-finite coordinate`);
  const [x, y, z] = coords;
  assert.ok(x >= -75 && x <= 75, `${label}: x=${x} out of MNI152 bounds`);
  assert.ok(y >= -110 && y <= 75, `${label}: y=${y} out of MNI152 bounds`);
  assert.ok(z >= -55 && z <= 85, `${label}: z=${z} out of MNI152 bounds`);
}

test('curated neuroscience alias dictionary satisfies schema, immutability, and MNI152 invariants', () => {
  assert.ok(Object.isFrozen(CURATED_NEUROSCIENCE_ALIASES));
  assert.ok(Object.isFrozen(PROTECTED_ANATOMICAL_PREFIX_TERMS));
  assert.ok(
    CURATED_NEUROSCIENCE_ALIASES.length >= 45,
    `Expected >= 45 curated entries, got ${CURATED_NEUROSCIENCE_ALIASES.length}`,
  );

  for (const term of ['rACC', 'lOFC', 'lPFC', 'rPFC']) {
    assert.ok(
      PROTECTED_ANATOMICAL_PREFIX_TERMS.includes(term),
      `Expected ${term} in PROTECTED_ANATOMICAL_PREFIX_TERMS`,
    );
  }

  const seenIds = new Set();
  for (const entry of CURATED_NEUROSCIENCE_ALIASES) {
    assert.ok(Object.isFrozen(entry), `${entry.id} should be frozen`);
    assert.match(entry.id, /^curated:[a-z0-9-]+$/);
    assert.ok(!seenIds.has(entry.id), `Duplicate curated id ${entry.id}`);
    seenIds.add(entry.id);

    assert.ok(typeof entry.en === 'string' && entry.en.length > 0, `${entry.id} missing en`);
    assert.ok(typeof entry.zh === 'string' && entry.zh.length > 0, `${entry.id} missing zh`);
    assert.ok(Array.isArray(entry.aliases) && entry.aliases.length > 0, `${entry.id} aliases`);
    assert.ok(VALID_LATERALITIES.has(entry.laterality), `${entry.id} invalid laterality`);
    assert.ok(VALID_CATEGORIES.has(entry.category), `${entry.id} invalid category`);
    assert.ok(typeof entry.noteZh === 'string' && entry.noteZh.length > 0);
    assert.ok(typeof entry.noteEn === 'string' && entry.noteEn.length > 0);

    if (entry.laterality === 'bilateral') {
      assertValidMni(entry.leftMni, `${entry.id}.leftMni`);
      assertValidMni(entry.rightMni, `${entry.id}.rightMni`);
      assert.ok(entry.leftMni[0] < 0, `${entry.id}.leftMni x should be < 0`);
      assert.ok(entry.rightMni[0] > 0, `${entry.id}.rightMni x should be > 0`);
      assert.equal(entry.midlineMni, null);
    } else if (entry.laterality === 'left') {
      assertValidMni(entry.leftMni, `${entry.id}.leftMni`);
      assert.ok(entry.leftMni[0] < 0, `${entry.id}.leftMni x should be < 0`);
      assert.equal(entry.rightMni, null);
      assert.equal(entry.midlineMni, null);
    } else if (entry.laterality === 'right') {
      assertValidMni(entry.rightMni, `${entry.id}.rightMni`);
      assert.ok(entry.rightMni[0] > 0, `${entry.id}.rightMni x should be > 0`);
      assert.equal(entry.leftMni, null);
      assert.equal(entry.midlineMni, null);
    } else {
      assertValidMni(entry.midlineMni, `${entry.id}.midlineMni`);
      assert.ok(Math.abs(entry.midlineMni[0]) <= 4, `${entry.id}.midlineMni should be midline`);
      assert.equal(entry.leftMni, null);
      assert.equal(entry.rightMni, null);
    }
  }
});

test('parseNomenclatureQuery protects anatomical modifier prefixes while parsing hemisphere shorthand', () => {
  for (const [query, expectedTerm] of [
    ['rACC', 'racc'],
    ['lOFC', 'lofc'],
    ['lPFC', 'lpfc'],
    ['rPFC', 'rpfc'],
  ]) {
    const parsed = parseNomenclatureQuery(query);
    assert.equal(parsed.side, null, `${query} must NOT strip leading r/l as hemisphere`);
    assert.ok(parsed.terms.includes(expectedTerm), `${query} terms should include ${expectedTerm}`);
  }

  for (const [query, expectedSide, expectedTerm] of [
    ['L rACC', 'left', 'racc'],
    ['R rACC', 'right', 'racc'],
    ['rACC (R)', 'right', 'racc'],
    ['right lOFC', 'right', 'lofc'],
    ['L lOFC', 'left', 'lofc'],
    ['left lPFC', 'left', 'lpfc'],
    ['right rPFC', 'right', 'rpfc'],
    ['左侧 lPFC', 'left', 'lpfc'],
    ['rTPJ', 'right', 'tpj'],
    ['lTPJ', 'left', 'tpj'],
    ['raINS', 'right', 'ains'],
    ['laINS', 'left', 'ains'],
    ['rFFA', 'right', 'ffa'],
    ['lFFA', 'left', 'ffa'],
    ['rIFG', 'right', 'ifg'],
    ['lIFG', 'left', 'ifg'],
    ['rDLPFC', 'right', 'dlpfc'],
    ['lDLPFC', 'left', 'dlpfc'],
    ['rSTN', 'right', 'stn'],
    ['lSTN', 'left', 'stn'],
  ]) {
    const parsed = parseNomenclatureQuery(query);
    assert.equal(parsed.side, expectedSide, `${query} side mismatch`);
    assert.ok(
      parsed.terms.includes(expectedTerm),
      `${query} expected term "${expectedTerm}", got ${JSON.stringify(parsed.terms)}`,
    );
  }
});

test('curated landmarks fix mislocalized NeuroQuery peaks and suppress duplicate concepts', () => {
  // PAG: midbrain [0, -30, -10], replacing the bogus medulla z=-56 NeuroQuery peak
  for (const query of ['PAG', '导水管周围灰质']) {
    const result = searchBrainNomenclature(humanData, query, { currentAtlasId });
    assert.equal(result.conceptMatches.length, 1, `${query} should have no NeuroQuery duplicate`);
    const concept = result.conceptMatches[0];
    assert.equal(concept.curatedId, 'curated:pag');
    assert.equal(concept.mniSource, 'curated');
    assert.equal(concept.score, 120);
    assert.deepEqual(concept.bestMni, [0, -30, -10]);
    assert.ok(concept.noteZh && concept.noteEn);
  }

  // pre-SMA: anterior to VAC (y > 0)
  const preSma = searchBrainNomenclature(humanData, 'pre-SMA', { currentAtlasId }).conceptMatches[0];
  assert.equal(preSma.mniSource, 'curated');
  assert.deepEqual(preSma.bestMni, [-6, 10, 56]);
  assert.ok(preSma.bestMni[1] > 0);

  // dmPFC: dorsal medial prefrontal (z > 20), not ventral OFC
  const dmPfc = searchBrainNomenclature(humanData, 'dmPFC', { currentAtlasId }).conceptMatches[0];
  assert.equal(dmPfc.mniSource, 'curated');
  assert.deepEqual(dmPfc.bestMni, [-6, 50, 24]);

  // TPJ bilateral with compact rTPJ / lTPJ hemisphere prefixes
  const rTpj = searchBrainNomenclature(humanData, 'rTPJ', { currentAtlasId });
  assert.equal(rTpj.hemisphere, 'right');
  assert.equal(rTpj.conceptMatches[0].mniSource, 'curated');
  assert.deepEqual(rTpj.conceptMatches[0].bestMni, [54, -52, 22]);

  const lTpj = searchBrainNomenclature(humanData, 'lTPJ', { currentAtlasId });
  assert.equal(lTpj.hemisphere, 'left');
  assert.deepEqual(lTpj.conceptMatches[0].bestMni, [-54, -52, 22]);

  // MRN & mPFC: single deduplicated curated concept, no bare-acronym NeuroQuery duplicates
  for (const [query, expectedMni] of [
    ['MRN', [0, -30, -22]],
    ['mPFC', [-4, 50, 10]],
  ]) {
    const res = searchBrainNomenclature(humanData, query, { currentAtlasId });
    const exact = res.conceptMatches.filter((item) => item.score >= 100);
    assert.equal(exact.length, 1, `${query} should collapse duplicate NeuroQuery concept`);
    assert.equal(exact[0].mniSource, 'curated');
    assert.deepEqual(exact[0].bestMni, expectedMni);
  }
});

test('previously missing high-frequency neuroscience terms resolve with verified coordinates', () => {
  const curatedCases = [
    ['aINS', [-34, 22, -2]],
    ['raINS', [34, 22, -2]],
    ['laINS', [-34, 22, -2]],
    ['AI', [-34, 22, -2]],
    ['前脑岛', [-34, 22, -2]],
    ['pINS', [-38, -12, 6]],
    ['STN', [-12, -14, -7]],
    ['rSTN', [12, -14, -7]],
    ['GPi', [-18, -6, -4]],
    ['GPe', [-22, -4, 0]],
    ['MD', [-6, -16, 6]],
    ['ATN', [-6, -6, 12]],
    ['DRN', [1, -27, -10]],
    ['PBN', [-6, -34, -26]],
    ['BNST', [-6, 0, 0]],
    ['lOFC', [-34, 36, -14]],
    ['right lOFC', [34, 36, -14]],
    ['mOFC', [-8, 40, -16]],
    ['lPFC', [-42, 30, 26]],
    ['ATL', [-44, 12, -26]],
    ['Hb', [-4, -24, 2]],
    ['NBM', [-18, -4, -10]],
    ['Ch4', [-18, -4, -10]],
    ['FFA', [-41, -56, -19]],
    ['rFFA', [42, -54, -19]],
    ['VWFA', [-44, -58, -14]],
    ['sgACC', [-4, 24, -10]],
    ['dACC', [-5, 22, 30]],
    ['aMCC', [-5, 22, 30]],
  ];

  for (const [query, expectedMni] of curatedCases) {
    const res = searchBrainNomenclature(humanData, query, { currentAtlasId });
    const top = res.conceptMatches[0];
    assert.ok(top, `Expected concept match for ${query}`);
    assert.equal(top.mniSource, 'curated', `${query} should use curated provenance`);
    assert.equal(top.score, 120, `${query} should score 120 for exact curated match`);
    assert.deepEqual(top.bestMni, expectedMni, `${query} MNI mismatch`);
  }

  // Verified 3D atlas parcels keep atlas-match precedence when available, with curated fallback
  for (const query of ['VTA', 'FEF', 'RSC', 'rACC', 'LC', 'SNc', 'SNr', 'RN', 'AG', 'SMG', 'MFG']) {
    const res = searchBrainNomenclature(humanData, query, { currentAtlasId });
    const top = res.conceptMatches[0];
    assert.ok(top, `Expected concept match for ${query}`);
    assert.equal(top.score, 120);
    assert.equal(top.mniSource, 'atlas-match', `${query} should keep verified atlas-match`);
  }

  // Without atlas parcels, curated fallback coordinates apply cleanly (e.g. FEF, RSC, LC)
  const minimalHumanData = {
    schema_version: 1,
    space: 'MNI152NLin6Asym',
    atlases: { 'anatomical-mni152': [] },
    uberon: [],
    neuroquery: [],
  };
  assert.deepEqual(
    searchBrainNomenclature(minimalHumanData, 'FEF').conceptMatches[0].bestMni,
    [-28, -4, 54],
  );
  assert.deepEqual(
    searchBrainNomenclature(minimalHumanData, 'RSC').conceptMatches[0].bestMni,
    [-10, -54, 14],
  );
  assert.deepEqual(
    searchBrainNomenclature(minimalHumanData, 'LC').conceptMatches[0].bestMni,
    [-5, -36, -26],
  );
});

test('resolveBestAutoLocate and resolveSmartAutoLocateTarget locate curated targets smoothly', () => {
  const autoPinCases = [
    ['rTPJ', [54, -52, 22]],
    ['PAG', [0, -30, -10]],
    ['aINS', [-34, 22, -2]],
    ['STN', [-12, -14, -7]],
    ['FFA', [-41, -56, -19]],
    ['VWFA', [-44, -58, -14]],
    ['pre-SMA', [-6, 10, 56]],
    ['dmPFC', [-6, 50, 24]],
    ['sgACC', [-4, 24, -10]],
    ['lOFC', [-34, 36, -14]],
  ];

  for (const [query, expectedMni] of autoPinCases) {
    const result = searchBrainNomenclature(humanData, query, { currentAtlasId });
    const hit = resolveBestAutoLocate(result, { currentAtlasId });
    assert.equal(hit.kind, 'nomenclature-pin', `${query} expected nomenclature-pin`);
    assert.equal(hit.mniSource, 'curated', `${query} expected curated provenance`);
    assert.deepEqual(hit.mni, expectedMni, `${query} auto-locate MNI mismatch`);

    const plan = resolveSmartAutoLocateTarget(humanData, query, {
      currentAtlasId: 'hcp1065-tracts',
      availableAtlasIds,
    });
    assert.equal(plan.action, 'switch-pin', `${query} from WM atlas should switch-pin`);
    assert.equal(plan.targetAtlasId, 'anatomical-mni152');
    assert.deepEqual(plan.mni, expectedMni);
  }

  // FEF and rACC resolve to their verified 3D atlas parcels via smart auto-locate
  const fefPlan = resolveSmartAutoLocateTarget(humanData, 'FEF', {
    currentAtlasId,
    availableAtlasIds,
  });
  assert.equal(fefPlan.action, 'switch-region');
  assert.equal(fefPlan.targetAtlasId, 'glasser360');
  assert.equal(fefPlan.regionId, 10);

  const raccPlan = resolveSmartAutoLocateTarget(humanData, 'rACC', {
    currentAtlasId,
    availableAtlasIds,
  });
  assert.equal(raccPlan.action, 'switch-region');
  assert.equal(raccPlan.targetAtlasId, 'desikan-killiany');
  assert.equal(raccPlan.regionId, 25);
});

test('human curated aliases stay isolated from animal and null datasets', () => {
  assert.equal(searchBrainNomenclature(null, 'PAG').conceptMatches.length, 0);

  for (const query of ['PAG', 'aINS', 'STN', 'FFA', 'rTPJ']) {
    const animalRes = searchBrainNomenclature(animalData, query, {
      currentAtlasId: 'mouse-ccfv3',
    });
    assert.equal(
      animalRes.conceptMatches.length,
      0,
      `Human curated alias "${query}" must not leak into animal nomenclature`,
    );
  }
});
