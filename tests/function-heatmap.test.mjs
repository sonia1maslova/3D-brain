import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildFunctionIndex, filterFunctionConcepts, heatColor } from '../src/function-heatmap.js';
import { getRegionAnalysis, safeEvidenceURL } from '../src/region-analysis.js';

const term = (id, name, z, q1, q2) => Object.freeze({
  concept_id: id, concept_name: name, z_association_raw: z, q_association_bh: q1, q_fisher_bh: q2,
});

test('index applies two strict per-ROI thresholds and retains the original evidence row', () => {
  const association = term('visual', 'Visual perception', 4.4, .01, .02);
  const misleading = { ...term('attention', 'Attention', 10, .02, .09), q_fisher_atlas_bh: .01 };
  const rankings = Object.freeze([
    association,
    Object.freeze(misleading),
    term('motor', 'Motor planning', 5, .05, .01),
    term('speech', 'Speech', 5, .01, .05),
    term('weak', 'Memory', -2, .01, .02),
    term('rating', 'Rating', 0, .01, .02),
    term('bad', 'Invalid test', NaN, .01, .02),
    term('negative-q', 'Negative q', 7, -.01, .01),
    term('missing-q', 'Missing Fisher q', 8, .01, undefined),
    null,
  ]);
  const a = { id: 12, rankings };
  const b = { id: 2, rankings: [association] };
  const c = { id: 8, rankings: [term('visual', 'Visual perception', 2.2, 0, .02)] };
  const index = buildFunctionIndex([a, b, c, { id: 9 }], region => ({ functional: { rankings: region.rankings } }));
  assert.equal(index.zMax, 5);
  assert.deepEqual(index.matches.get('visual').map(row => row.id), [2, 12, 8]);
  assert.equal(index.matches.get('visual')[0].stats, association);
  assert.equal(index.concepts.find(row => row.id === 'visual').hits, 3);
  for (const item of index.concepts.filter(concept => concept.id !== 'visual')) {
    assert.equal(item.hits, 0);
    assert.deepEqual(index.matches.get(item.id), []);
  }
  assert.equal(rankings[0], association);
  assert.equal(rankings.length, 10);
});

test('unavailable atlas results produce an empty index', () => {
  const index = buildFunctionIndex([{ id: 1 }, { id: 5 }], () => ({ functional: null }));
  assert.deepEqual(index.concepts, []);
  assert.equal(index.matches.size, 0);
  assert.equal(index.zMax, 1);
});

test('concept search accepts Chinese, English, and official IDs', () => {
  const concepts = [
    { id: 'trm_1', name: 'Visual perception', nameZh: '视觉知觉' },
    { id: 'trm_2', name: 'Working memory', nameZh: '工作记忆' },
  ];
  assert.deepEqual(filterFunctionConcepts(concepts, 'ＶＩＳＵＡＬ perception'), [concepts[0]]);
  assert.deepEqual(filterFunctionConcepts(concepts, '工作'), [concepts[1]]);
  assert.deepEqual(filterFunctionConcepts(concepts, '视觉 perception'), [concepts[0]]);
  assert.deepEqual(filterFunctionConcepts(concepts, 'TRM_2'), [concepts[1]]);
  assert.deepEqual(filterFunctionConcepts(concepts, 'missing'), []);
  assert.equal(filterFunctionConcepts(concepts, ' '), concepts);
});

test('heat colors use a continuous shared scale and clamp its endpoints', () => {
  assert.equal(heatColor(0, 19), '#ffedd9');
  assert.equal(heatColor(9.5, 19), '#e68f2b');
  assert.equal(heatColor(19, 19), '#9a221c');
  assert.equal(heatColor(-1, 19), heatColor(0, 19));
  assert.equal(heatColor(28, 19), heatColor(19, 19));
  assert.equal(heatColor(2.5, 5), heatColor(9.5, 19));
  assert.notEqual(heatColor(3.25, 19), heatColor(3.75, 19));
  assert.equal(heatColor(NaN, 19), heatColor(0, 19));
});

test('the frozen 100 × 41 atlas index exposes all stored significant hits and genuine references', async () => {
  const url = new URL('../public/analysis/functional-associations.json', import.meta.url);
  const data = JSON.parse(await readFile(url, 'utf8'));
  const regions = Object.entries(data.regions).map(([canonicalName, row]) => ({ canonicalName, id: row.label_id }));
  const index = buildFunctionIndex(regions, ({ canonicalName }) => getRegionAnalysis({
    mode: 'volume', source: 'demo', canonicalName,
  }, data));
  assert.equal(regions.length, 100);
  assert.equal(regions.reduce((sum, region) => sum + data.regions[region.canonicalName].rankings.length, 0), 4100);
  assert.equal(index.concepts.length, 41);
  assert.equal(index.zMax, 19);
  for (const name of ['visual perception', 'working memory', 'object recognition']) {
    const concept = index.concepts.find(item => item.name === name);
    assert.ok(concept?.hits > 0, name);
  }
  assert.equal(index.concepts.reduce((total, concept) => total + concept.hits, 0), 552);
  for (const concept of index.concepts) {
    const hits = index.matches.get(concept.id);
    assert.equal(hits.length, new Set(hits.map(row => row.id)).size);
    assert.equal(hits.length, concept.hits);
    for (const { stats } of hits) {
      assert.equal(stats.concept_id, concept.id);
      assert.ok(stats.z_association_raw > 0 && stats.q_association_bh < .05 && stats.q_fisher_bh < .05);
      assert.ok(stats.supporting_examples.length > 0);
      assert.ok(stats.supporting_examples.some(paper => safeEvidenceURL(paper.url)));
    }
  }
});
