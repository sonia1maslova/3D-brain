import test from 'node:test';
import { searchRegionCatalog } from '../src/region-catalog.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createNomenclatureStore, searchBrainNomenclature, resolveBestAutoLocate } from '../src/nomenclature-search.js';

const data = JSON.parse(readFileSync(new URL('../public/nomenclature/brain-nomenclature.json', import.meta.url)));
const currentAtlasId = 'anatomical-mni152';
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
    assert.equal(c.mniSource, c.atlasMatches.length ? 'atlas-match' : 'neuroquery');
  }
  assert.deepEqual(resolveBestAutoLocate(search('VWFA')).mni, [-46,-54,-20]);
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
  }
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
