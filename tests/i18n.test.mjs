import test from 'node:test';
import assert from 'node:assert/strict';
import {
  UI_STRINGS,
  UI_LANG_STORAGE_KEY,
  ATLAS_TITLES_EN,
  detectInitialUiLanguage,
  atlasTitleForLanguage,
  atlasVersionForLanguage,
} from '../src/i18n.js';

function storageWith(value) {
  return { getItem(key) { return key === UI_LANG_STORAGE_KEY ? value : null; } };
}

test('detectInitialUiLanguage follows priority: URL ?lang > localStorage > navigator.language > zh', () => {
  assert.equal(detectInitialUiLanguage({ search: '?lang=en', storage: storageWith('zh'), navigatorLanguage: 'zh-CN' }), 'en');
  assert.equal(detectInitialUiLanguage({ search: '?lang=zh', storage: storageWith('en'), navigatorLanguage: 'en-US' }), 'zh');
  assert.equal(detectInitialUiLanguage({ search: '', storage: storageWith('en'), navigatorLanguage: 'zh-CN' }), 'en');
  assert.equal(detectInitialUiLanguage({ search: '', storage: storageWith('zh'), navigatorLanguage: 'en-US' }), 'zh');
  assert.equal(detectInitialUiLanguage({ search: '', storage: null, navigatorLanguage: 'en-US' }), 'en');
  assert.equal(detectInitialUiLanguage({ search: '', storage: null, navigatorLanguage: 'fr-FR' }), 'en');
  assert.equal(detectInitialUiLanguage({ search: '', storage: null, navigatorLanguage: 'zh-CN' }), 'zh');
  assert.equal(detectInitialUiLanguage({ search: '', storage: null, navigatorLanguage: 'zh-TW' }), 'zh');
  assert.equal(detectInitialUiLanguage({}), 'zh');
});

test('UI_STRINGS.zh and UI_STRINGS.en have exact key parity and matching types', () => {
  const zhKeys = Object.keys(UI_STRINGS.zh).sort();
  const enKeys = Object.keys(UI_STRINGS.en).sort();
  assert.deepEqual(enKeys, zhKeys);
  for (const key of zhKeys) {
    assert.equal(typeof UI_STRINGS.en[key], typeof UI_STRINGS.zh[key], `Type mismatch on key "${key}"`);
  }
  assert.equal(
    UI_STRINGS.zh.starBlessing,
    '收到你的小星星 ✨ 愿你读懂每一处脑区，也和自己的大脑成为一辈子的好朋友！'
  );
  assert.equal(
    UI_STRINGS.en.starBlessing,
    'Got your star ✨ May you understand every brain region and be lifelong friends with your brain!'
  );
});

test('atlasTitleForLanguage translates all 10 built-in atlases cleanly', () => {
  const expectedIds = [
    'anatomical-mni152', 'aal3', 'brainnetome246', 'glasser360', 'brodmann',
    'schaefer100', 'schaefer200', 'desikan-killiany', 'destrieux2009',
    'hcp1065-tracts',
  ];
  for (const id of expectedIds) {
    assert.ok(ATLAS_TITLES_EN[id], `Missing English atlas title for ${id}`);
    assert.equal(atlasTitleForLanguage({ id, title: '中文名' }, 'en'), ATLAS_TITLES_EN[id]);
    assert.equal(atlasTitleForLanguage({ id, title: '中文名' }, 'zh'), '中文名');
  }
  assert.equal(atlasVersionForLanguage({ version: 'v1 · 166 区 · 2 mm' }, 'en'), 'v1 · 166 regions · 2 mm');
  assert.equal(atlasVersionForLanguage({ version: '2018 · 7 网络 · FSL 2 mm' }, 'en'), '2018 · 7 networks · FSL 2 mm');
  assert.equal(atlasVersionForLanguage({ version: 'FSL 0710b98b · 2 mm · 应用侧化' }, 'en'), 'FSL 0710b98b · 2 mm · lateralized');
  assert.equal(
    atlasVersionForLanguage({ version: 'FSL 0710b98b · prob≥25% · 3 层保重叠 · 2 mm' }, 'en'),
    'FSL 0710b98b · prob≥25% · 3 non-overlapping layers · 2 mm',
  );
});

test('search, atlas directory and focus actions have distinct bilingual labels', () => {
  for(const [key,zh,en] of [
    ['atlasRegions','图谱目录','Atlas Regions'],['globalSearch','全局搜索脑区或坐标','Global Brain Search'],
    ['fadeOthers','透视周围','Fade Others'],['opaqueBrain','取消透视','Opaque Brain']
  ])assert.deepEqual([UI_STRINGS.zh[key],UI_STRINGS.en[key]],[zh,en]);
});
