import test from 'node:test';
import assert from 'node:assert/strict';
import { regionName, regionSearchText, hasDistinctNameLanguages, regionHemisphere } from '../src/region-names.js';

test('Schaefer names switch hemispheres and network language without changing parcel suffixes', () => {
  assert.equal(regionName({ name: '7Networks_LH_Vis_1' }, 1), '左 · 视觉网络 1');
  assert.equal(regionName({ name: '7Networks_RH_Vis_1' }, 51, 'en'), 'Right · Visual 1');
  assert.equal(regionName({ name: '7Networks_LH_DorsAttn_Post_1' }, 16, 'zh'), '左 · 背侧注意网络 Post_1');
  assert.equal(regionName({ name: '7Networks_LH_DorsAttn_Post_1' }, 16, 'en'), 'Left · Dorsal attention Post_1');
  for (const code of ['SomMot', 'SalVentAttn', 'Limbic', 'Cont', 'Default']) {
    const label = { name: `7Networks_RH_${code}_PFCd_2` };
    assert.ok(regionName(label, 2, 'zh').startsWith('右 · '));
    assert.ok(regionName(label, 2, 'en').startsWith('Right · '));
    assert.ok(regionName(label, 2).endsWith('PFCd_2'));
  }
});

test('explicit bilingual table names override built-in vocabulary and input remains unchanged', () => {
  const label = Object.freeze({ name: '7Networks_LH_Vis_1', nameZh: '自定义中文', nameEn: 'Custom English', color: '#749e94' });
  assert.equal(regionName(label, 1, 'zh'), '自定义中文');
  assert.equal(regionName(label, 1, 'en'), 'Custom English');
  assert.equal(label.name, '7Networks_LH_Vis_1');
  assert.ok(hasDistinctNameLanguages(label, 1));
});

test('custom or unknown atlas names retain their provided spelling in both modes', () => {
  for (const name of ['7Networks_LH_Unknown_1', '17Networks_RH_VisCent_1', '左侧测试区域', 'Left hippocampus']) {
    const label = { name };
    assert.equal(regionName(label, 7, 'zh'), name);
    assert.equal(regionName(label, 7, 'en'), name);
    assert.equal(hasDistinctNameLanguages(label, 7), false);
  }
  assert.equal(regionName({ name: 'Original', nameZh: '中文名', nameEn: '  ' }, 7, 'en'), 'Original');
});

test('missing names show the correct language fallback and preserve available explicit names', () => {
  assert.equal(regionName(undefined, -3, 'zh'), '脑区 -3');
  assert.equal(regionName(null, 5, 'en'), 'Region 5');
  assert.equal(regionName({}, 0, 'en'), 'Region 0');
  assert.equal(regionName({ nameEn: 'Named region' }, 3, 'zh'), 'Named region');
  assert.equal(regionName({ nameZh: '命名脑区' }, 3, 'en'), '命名脑区');
});

test('search includes original labels and both languages regardless of display mode', () => {
  const search = regionSearchText({ name: '7Networks_LH_Vis_1' }, 1).toLowerCase();
  for (const term of ['1', '7networks_lh_vis_1', '视觉网络', 'visual', 'left']) assert.ok(search.includes(term));
  const bilingual = regionSearchText({ name: 'original-code', nameZh: '海马', nameEn: 'Hippocampus' }, 22);
  for (const term of ['22', 'original-code', '海马', 'Hippocampus']) assert.ok(bilingual.includes(term));
});

test('hemisphere filters accept explicit bilingual names when source IDs are neutral',()=>{
  assert.equal(regionHemisphere({name:'Region_1',nameZh:'左侧脑区',nameEn:'Left region'}),'left');
  assert.equal(regionHemisphere({name:'Region_2',nameEn:'Right region'}),'right');
  assert.equal(regionHemisphere({name:'7Networks_RH_Vis_1'}),'right');
  assert.equal(regionHemisphere({name:'Region_3'}),null);
  assert.equal(regionHemisphere(undefined),null);
});
