import test from 'node:test';
import { searchRegionCatalog } from '../src/region-catalog.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createNomenclatureStore,
  searchBrainNomenclature,
  resolveBestAutoLocate,
  resolveSmartAutoLocateTarget,
} from '../src/nomenclature-search.js';

const data = JSON.parse(readFileSync(new URL('../public/nomenclature/brain-nomenclature.json', import.meta.url)));
const currentAtlasId = 'anatomical-mni152';
const animalData = JSON.parse(
  readFileSync(new URL('../public/nomenclature/animal-nomenclature.json', import.meta.url)),
);
const availableAtlasIds = Object.keys(data.atlases);
const search = (q, options) => searchBrainNomenclature(data, q, { currentAtlasId, ...options });

test('RSC uses hemisphere-specific Glasser centroids for aliases, English and Chinese', () => {
  for (const query of ['retrosplenial cortex', 'ＲＳＣ', '压后皮层']) {
    const result = search(query);
    const rows = result.otherAtlasMatches.filter(r => r.atlasId === 'glasser360');
    assert.deepEqual(rows.map(r => [r.id, r.sourceName]), [[14,'L_RSC'], [194,'R_RSC']]);
    const auto = resolveBestAutoLocate(result, { currentAtlasId });
    assert.equal(auto.kind, 'cross-atlas-pin');
    assert.deepEqual(auto.mni, [-4, -34, 24]);
    const concept = result.conceptMatches.find(c => c.zh === '压后皮层');
    assert.equal(concept.mniSource, 'atlas-match');
    assert.deepEqual(concept.bestMni, auto.mni);
  }
  for (const result of [search('压后皮层', { hemisphere:'right' }), search('右侧ＲＳＣ'), search('RSC (rh)')]) {
    const auto = resolveBestAutoLocate(result, { currentAtlasId });
    assert.equal(auto.targetRegionId, 194);
    assert.deepEqual(auto.mni, [6, -36, 24]);
    assert.deepEqual(result.conceptMatches[0].bestMni, auto.mni);
  }
});

test('bilingual functional names carry the provenance of the selected reference', () => {
  for (const query of ['FFA','PPA','VWFA','TPJ','dlPFC','vmPFC','dACC','视觉词形区']) {
    const c = search(query).conceptMatches[0];
    assert.ok(c.en && c.zh, query);
    assert.equal(c.bestMni.length, 3);
    assert.ok(c.bestMni.every(Number.isFinite));
    assert.ok(
      c.atlasMatches.length
        ? c.mniSource === 'atlas-match'
        : c.mniSource === 'curated' || c.mniSource === 'neuroquery',
      `${query}: unexpected mniSource ${c.mniSource}`,
    );
  }
  assert.deepEqual(resolveBestAutoLocate(search('VWFA')).mni, [-44, -58, -14]);
});

test('short codes match full tokens and BA variants resolve within the active atlas', () => {
  for (const q of ['mt','lc','V1']) {
    const result = search(q);
    for (const r of [...result.otherAtlasMatches,...result.conceptMatches]) {
      assert.match(r.matchedText, new RegExp('(?:^|[^a-z0-9])'+q+'(?:$|[^a-z0-9])','i'));
    }
  }
  const catalog = [{id:1,canonicalName:'Sulcus',aliases:[]},{id:2,canonicalName:'Frontal LC',aliases:[]}];
  assert.deepEqual(searchRegionCatalog(catalog,'lc').map(r=>r.entry.id),[2]);
  const ba44 = search('BA44').conceptMatches.filter(c=>c.score===100);
  assert.equal(ba44.length,1);
  assert.equal(ba44[0].uberonId,'UBERON:0006481');
  assert.equal(resolveBestAutoLocate(search('BA 29',{currentAtlasId:'glasser360'})).regionId,14);
});

test('Uberon synonyms and containing parents resolve to current atlas parcels', () => {
  const d = {atlases:{a:[{id:7,hemisphere:'left',mni:[-2,0,0]}]},uberon:[
    {uberon_id:'u1',en:'parent',exact:['synonym'],matches:{a:[7]}},
    {uberon_id:'u2',en:'child',parent_fallback:'u1'}]};
  for (const [q,kind] of [['synonym','current-region'],['child','parent-region']]) {
    const options={currentAtlasId:'a'};
    const auto=resolveBestAutoLocate(searchBrainNomenclature(d,q,options),options);
    assert.equal(auto.kind,kind);
    assert.equal(auto.regionId,7);
    const plan = resolveSmartAutoLocateTarget(d, q, options);
    assert.equal(plan.action, 'current-region');
    assert.equal(plan.regionId, 7);
    assert.equal(plan.autoAtlas, false);
    assert.deepEqual(plan.hit, auto);
  }
});

for (const sourceAtlas of ['schaefer100', 'brodmann', 'hcp1065-tracts']) {
  for (const [query, regionId] of [['Hippocampus', 109], ['Amygdala', 110]]) {
    test(`${sourceAtlas} switches to the anatomical parcel for ${query}`, () => {
      const plan = resolveSmartAutoLocateTarget(data, query, {
        currentAtlasId: sourceAtlas,
        availableAtlasIds,
      });
      assert.equal(plan.action, 'switch-region');
      assert.equal(plan.targetAtlasId, 'anatomical-mni152');
      assert.equal(plan.regionId, regionId);
      assert.equal(plan.autoAtlas, true);
      assert.equal(plan.hit.kind, 'cross-atlas-pin');
      assert.deepEqual(plan.mni, plan.hit.mni);
    });
  }
}

for (const [query, targetAtlasId, regionId] of [
  ['Parahippocampal', 'desikan-killiany', 15],
  ['Fusiform gyrus', 'aal3', 59],
  ['RSC', 'glasser360', 14],
  ['SLF', 'hcp1065-tracts', 5],
]) {
  test(`anatomical atlas resolves ${query} in ${targetAtlasId}`, () => {
    const plan = resolveSmartAutoLocateTarget(data, query, { currentAtlasId, availableAtlasIds });
    assert.equal(plan.action, 'switch-region');
    assert.equal(plan.targetAtlasId, targetAtlasId);
    assert.equal(plan.regionId, regionId);
    assert.equal(plan.autoAtlas, true);
  });
}

test('BA44 keeps the current Brodmann parcel and unknown terms trigger no action', () => {
  const options = { currentAtlasId: 'brodmann', availableAtlasIds };
  const area = resolveSmartAutoLocateTarget(data, 'BA44', options);
  assert.equal(area.action, 'current-region');
  assert.equal(area.targetAtlasId, 'brodmann');
  assert.equal(area.regionId, 36);
  assert.equal(area.mni, null);
  assert.equal(area.autoAtlas, false);

  const missing = resolveSmartAutoLocateTarget(data, 'unknownxyzregion', options);
  assert.equal(missing.action, 'none');
  assert.equal(missing.targetAtlasId, 'brodmann');
  assert.equal(missing.hit, null);
  assert.equal(missing.regionId, null);
  assert.equal(missing.mni, null);
  assert.equal(missing.autoAtlas, false);
});

test('DLPFC uses a gray atlas for a tract query and keeps an existing cortical atlas', () => {
  const tractPlan = resolveSmartAutoLocateTarget(data, 'DLPFC', {
    currentAtlasId: 'hcp1065-tracts',
    availableAtlasIds,
  });
  assert.equal(tractPlan.action, 'switch-pin');
  assert.equal(tractPlan.targetAtlasId, 'anatomical-mni152');
  assert.equal(tractPlan.autoAtlas, true);
  assert.equal(tractPlan.regionId, null);
  assert.equal(tractPlan.hit.kind, 'nomenclature-pin');
  assert.deepEqual(tractPlan.mni, tractPlan.hit.mni);

  const corticalPlan = resolveSmartAutoLocateTarget(data, 'DLPFC', {
    currentAtlasId: 'schaefer100',
    availableAtlasIds,
  });
  assert.equal(corticalPlan.action, 'pin');
  assert.equal(corticalPlan.targetAtlasId, 'schaefer100');
  assert.equal(corticalPlan.autoAtlas, false);
  assert.deepEqual(corticalPlan.mni, tractPlan.mni);
});

test('unavailable human parcels fall back to a coordinate in the current atlas', () => {
  const plan = resolveSmartAutoLocateTarget(data, 'right RSC', { currentAtlasId });
  assert.equal(plan.action, 'pin');
  assert.equal(plan.targetAtlasId, currentAtlasId);
  assert.equal(plan.autoAtlas, false);
  assert.equal(plan.regionId, null);
  assert.deepEqual(plan.mni, [6, -36, 24]);
});

for (const [sourceAtlas, query, targetAtlasId, regionId] of [
  ['mouse-ccfv3', 'LIP', 'macaque-nmt2', 25],
  ['macaque-nmt2', 'MOp', 'mouse-ccfv3', 3],
  ['mouse-ccfv3', 'V1', 'mouse-ccfv3', 19],
]) {
  test(`animal atlas ${sourceAtlas} resolves ${query} in ${targetAtlasId}`, () => {
    const plan = resolveSmartAutoLocateTarget(animalData, query, {
      currentAtlasId: sourceAtlas,
      availableAtlasIds: Object.keys(animalData.atlases),
      allowCrossAtlasPinFallback: false,
    });
    const switched = sourceAtlas !== targetAtlasId;
    assert.equal(plan.action, switched ? 'switch-region' : 'current-region');
    assert.equal(plan.autoAtlas, switched);
    assert.equal(plan.targetAtlasId, targetAtlasId);
    assert.equal(plan.regionId, regionId);
  });
}

test('an unavailable macaque atlas cannot place a macaque coordinate on a mouse', () => {
  const plan = resolveSmartAutoLocateTarget(animalData, 'LIP', {
    currentAtlasId: 'mouse-ccfv3',
    availableAtlasIds: ['mouse-ccfv3'],
    allowCrossAtlasPinFallback: false,
  });
  assert.equal(plan.hit.kind, 'cross-atlas-pin');
  assert.equal(plan.action, 'none');
  assert.equal(plan.targetAtlasId, 'mouse-ccfv3');
  assert.equal(plan.regionId, null);
  assert.equal(plan.mni, null);
  assert.equal(plan.autoAtlas, false);
});

test('store skips file URLs, shares requests and retries a failed HTTP fetch', async t => {
  const location = { protocol:'file:' };
  t.mock.method(globalThis,'fetch',async () => { throw new Error('offline'); });
  Object.defineProperty(globalThis,'location',{value:location,configurable:true});
  t.after(() => { delete globalThis.location; });
  const store = createNomenclatureStore();
  assert.equal(await store.load(),null);
  assert.equal(fetch.mock.callCount(),0);
  location.protocol='https:';
  assert.equal(await store.load(),null);
  fetch.mock.mockImplementationOnce(async () => ({ ok:false }));
  fetch.mock.mockImplementation(async () => ({ ok:true, json:async () => data }));
  const pending=store.load();
  assert.equal(pending,store.load());
  assert.equal(await pending,data);
  assert.equal(await store.load(),data);
  assert.equal(fetch.mock.callCount(),5);
});

test('global ranking includes every atlas independently of active atlas and sidebar limits', () => {
  const ids=Object.keys(data.atlases);
  assert.equal(ids.length,10);
  for(const atlasId of ids){
    const parcel=data.atlases[atlasId][0];
    for(const currentAtlasId of [atlasId,'']){
      const rows=search(parcel.source_name,{currentAtlasId,limitOtherAtlases:0}).allAtlasMatches;
      const hit=rows.find(row=>row.atlasId===atlasId && row.id===parcel.id);
      assert.equal(hit.isCurrentAtlas,atlasId===currentAtlasId);
      assert.deepEqual(rows.map(r=>[r.atlasId,r.id]),search(parcel.source_name).allAtlasMatches.map(r=>[r.atlasId,r.id]));
    }
  }
});

test('white-matter bilingual terms and DTI abbreviations match HCP-1065 globally', () => {
  for (const [query, expectedAtlas] of [
    ['SLF', 'hcp1065-tracts'],
    ['弓状束', 'hcp1065-tracts'],
    ['视辐射', 'hcp1065-tracts'],
    ['钩束', 'hcp1065-tracts'],
    ['IFOF', 'hcp1065-tracts'],
    ['胼胝体', 'hcp1065-tracts'],
    ['CST', 'hcp1065-tracts'],
  ]) {
    const result = search(query);
    assert.ok(
      result.allAtlasMatches.some(row => row.atlasId === expectedAtlas),
      `Expected query "${query}" to match ${expectedAtlas}`,
    );
  }
});
