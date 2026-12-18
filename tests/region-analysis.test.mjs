import test from 'node:test';
import assert from 'node:assert/strict';
import { getRegionAnalysis, positiveAssociations, coveredNetworks, formatCoverage, safeEvidenceURL } from '../src/region-analysis.js';
import { ALL_SCHEME_IDS, NETWORK_SCHEMES, getNetworkSchemeMeta } from '../src/network-schemes.js';

const key='7Networks_LH_Vis_5';
const functions={regions:{[key]:{label_id:5,roi_studies:1495,rankings:[]}}};
const network={center:[-5.4,-92.1,-2.6],networks:{yeo7:{overlaps:[{id:1,fraction:.6},{id:2,fraction:.35},{id:3,fraction:0},{id:4,fraction:.00001}],uncovered_fraction:.04999}}};
const networks={atlases:{volume:{regions:{[key]:network}},fsLR32k:{regions:{[key]:{...network,center:[-4,-90,0]}}}},references:{yeo7:{networks:[{id:1,name_en:'Visual'},{id:2,name_en:'Control'}]}}};

test('only the embedded demo may use frozen results; a custom atlas cannot borrow matching names or IDs',()=>{
  const context={mode:'volume',source:'demo',canonicalName:key,fallbackCenter:[1,2,3]};
  assert.equal(getRegionAnalysis(context,functions,networks).functional,functions.regions[key]);
  for(const source of ['user','synthetic',undefined]){
    const model=getRegionAnalysis({...context,source},functions,networks);
    assert.equal(model.functional,null);assert.equal(model.network,null);assert.deepEqual(model.center,[1,2,3]);
  }
});

test('surface identity uses the actual template and original parcel name, and its center remains a template coordinate',()=>{
  const context={mode:'surface',source:'demo',templateId:'fsLR32k',canonicalName:key};
  const model=getRegionAnalysis(context,functions,networks);
  assert.equal(model.functional,functions.regions[key]);assert.deepEqual(model.center,[-4,-90,0]);assert.equal(model.centerLabel,'模板中心 mm');
  assert.equal(getRegionAnalysis({...context,templateId:'custom'},functions,networks).functional,null);
  assert.equal(getRegionAnalysis({...context,canonicalName:'Vis 5'},functions,networks).functional,null);
});

test('center values are copied and invalid coordinates are not printed as valid positions',()=>{
  const model=getRegionAnalysis({mode:'volume',source:'demo',canonicalName:key},functions,networks);
  model.center[0]=100;assert.equal(network.center[0],-5.4);
  assert.equal(getRegionAnalysis({mode:'volume',source:'user',fallbackCenter:[NaN,0,1]},functions,networks).center,null);
});

test('positive function summaries require both corrected tests, positive direction and finite values',()=>{
  const good=(id,z,q1=.01,q2=.01)=>({concept_id:id,z_association_raw:z,q_association_bh:q1,q_fisher_bh:q2});
  const rows=[good('strong',5),good('weak',2),good('negative',-9),good('one-test',8,.01,.1),good('boundary',4,.05,.01),good('nan',NaN),good('missing',3,.01,undefined),good('bad-q',4,-1)];
  delete rows[6].q_fisher_bh;
  assert.deepEqual(positiveAssociations(rows).map(row=>row.concept_id),['strong','weak']);
  assert.deepEqual(positiveAssociations(rows,{limit:1}).map(row=>row.concept_id),['strong']);
  assert.deepEqual(positiveAssociations([]),[]);
});

test('network rows exclude exact zeros before formatting and preserve tiny nonzero coverage',()=>{
  const rows=coveredNetworks(network,networks.references.yeo7,'yeo7');
  assert.deepEqual(rows.map(row=>row.id),[1,2,4]);
  assert.equal(rows[0].name_en,'Visual');
  assert.equal(formatCoverage(rows[2].fraction),'<0.1%');
});

test('display filters never renormalize proportions or hide the underlying unknown fraction',()=>{
  const selected=coveredNetworks(network,networks.references.yeo7,'yeo7',new Set(['2']));
  assert.equal(selected.length,1);assert.equal(selected[0].fraction,.35);assert.equal(formatCoverage(selected[0].fraction),'35%');
  assert.equal(network.networks.yeo7.uncovered_fraction,.04999);
  assert.deepEqual(coveredNetworks(network,networks.references.yeo7,'yeo7',new Set()),[]);
});

test('missing reference data and missing functional results stay distinct from a true zero',()=>{
  assert.deepEqual(coveredNetworks(null,undefined,'yeo17'),[]);
  assert.equal(formatCoverage(undefined),'—');assert.equal(formatCoverage(0),'0%');assert.equal(formatCoverage(1),'100%');
  assert.equal(formatCoverage(-.1),'—');assert.equal(formatCoverage(NaN),'—');
});

test('supporting links reject executable or local URLs and preserve actual article links',()=>{
  for(const url of ['javascript:alert(1)','data:text/html,test','file:///C:/secrets','not a url',null])assert.equal(safeEvidenceURL(url),null);
  assert.equal(safeEvidenceURL('https://pubmed.ncbi.nlm.nih.gov/34989871/'),'https://pubmed.ncbi.nlm.nih.gov/34989871/');
});

test('all 8 canonical functional network schemes are registered with exact expected network counts', () => {
  assert.deepEqual(ALL_SCHEME_IDS, ['yeo7', 'yeo17', 'du15', 'cabnp12', 'kong17', 'gordon17', 'shen8', 'shirer13']);
  assert.equal(NETWORK_SCHEMES.length, 8);
  assert.equal(getNetworkSchemeMeta('du15').count, 15);
  assert.equal(getNetworkSchemeMeta('shen8').scope, 'whole-brain');
  assert.equal(getNetworkSchemeMeta('shirer13').count, 13);

  const duRegion = {
    networks: {
      du15: {
        overlaps: [{ id: 15, fraction: 0.62 }, { id: 9, fraction: 0.28 }],
        uncovered_fraction: 0.1,
      },
    },
  };
  const duRef = {
    name: 'DU15NET',
    networks: [
      { id: 9, name_en: 'Language (LANG)', name_zh: '语言网络 (LANG)', short_en: 'LANG', short_zh: '语言', color: '#0b2fff' },
      { id: 15, name_en: 'Default Network A (DN-A)', name_zh: '默认网络 A (DN-A)', short_en: 'DN-A', short_zh: '默认 A', color: '#643149' },
    ],
  };
  const rows = coveredNetworks(duRegion, duRef, 'du15');
  assert.deepEqual(rows.map(r => [r.id, r.short_en]), [[15, 'DN-A'], [9, 'LANG']]);
});
