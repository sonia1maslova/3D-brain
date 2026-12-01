import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { unzipSync } from 'fflate';
import { isEmbedMode, parseHashCommand, parseMessageCommand, initEmbedBridge } from '../src/embed-bridge.js';

const brainQuerySource = await readFile(resolve('zotero-plugin/lib/brain-query.js'), 'utf8');
const brainQueryScope = {};
new Function('globalThis', brainQuerySource).call(brainQueryScope, brainQueryScope);
const BrainQuery = brainQueryScope.ThreeDBrainQuery;

const ATLASES = [
  'anatomical-mni152',
  'aal3',
  'brainnetome246',
  'glasser360',
  'schaefer100',
  'schaefer200',
  'desikan-killiany',
  'destrieux2009',
];

test('embed bridge detects ?embed=1 and parses live hashchange + postMessage commands', () => {
  assert.equal(isEmbedMode('?embed=1&atlas=aal3'), true);
  assert.equal(isEmbedMode('?embed=true'), true);
  assert.equal(isEmbedMode('?atlas=aal3'), false);

  const hashCmd = parseHashCommand('#atlas=bn246&mni=-42,18,24&_=3', { availableAtlasIds: ATLASES });
  assert.equal(hashCmd.atlasId, 'brainnetome246');
  assert.deepEqual(hashCmd.coordinate, [-42, 18, 24]);

  const msgCmd = parseMessageCommand(
    { type: '3d-brain:query', atlas: 'aal3', query: '−18, 6, −12', lang: 'en' },
    { availableAtlasIds: ATLASES },
  );
  assert.equal(msgCmd.atlasId, 'aal3');
  assert.deepEqual(msgCmd.coordinate, [-18, 6, -12]);
  assert.equal(msgCmd.lang, 'en');
  assert.equal(parseMessageCommand({ type: 'other' }, { availableAtlasIds: ATLASES }), null);

  const listeners = new Map();
  const received = [];
  const posted = [];
  const fakeWindow = {
    location: { search: '?embed=1', hash: '' },
    parent: { postMessage: (msg, origin) => posted.push({ msg, origin }) },
    addEventListener: (evt, fn) => listeners.set(evt, fn),
  };
  const fakeDoc = { documentElement: { dataset: {} } };

  const bridge = initEmbedBridge({
    window: fakeWindow,
    document: fakeDoc,
    getAvailableAtlasIds: () => ATLASES,
    onCommand: cmd => received.push(cmd),
  });
  assert.equal(bridge.embedded, true);
  assert.equal(fakeDoc.documentElement.dataset.embed, 'true');

  fakeWindow.location.hash = '#atlas=aal3&mni=12,-52,26&_=1';
  listeners.get('hashchange')();
  assert.equal(received.length, 1);
  assert.equal(received[0].atlasId, 'aal3');
  assert.deepEqual(received[0].coordinate, [12, -52, 26]);

  listeners.get('message')({ data: { type: '3d-brain:query', query: 'Hippocampus' } });
  assert.equal(received.length, 2);
  assert.equal(received[1].query, 'Hippocampus');

  bridge.notifyState({ atlasId: 'aal3', regionId: 41 });
  assert.equal(posted.length, 1);
  assert.equal(posted[0].msg.type, '3d-brain:state');
  assert.equal(posted[0].msg.regionId, 41);
});

test('Zotero PDF query extractor parses MNI triples, table rows, labeled xyz, and brain region names', () => {
  const c1 = BrainQuery.extractBrainQueryFromSelection('Left IFG peak (−42, 18, 24)');
  assert.equal(c1.kind, 'coordinate');
  assert.deepEqual(c1.coordinate, [-42, 18, 24]);

  const c2 = BrainQuery.extractBrainQueryFromSelection('x = 12, y = −52, z = 26');
  assert.equal(c2.kind, 'coordinate');
  assert.deepEqual(c2.coordinate, [12, -52, 26]);

  const tableSelection = 'Left DLPFC\t-42\t18\t24\nRight Insula\t36\t22\t-4\nPCC\t0\t-52\t26';
  const multi = BrainQuery.extractBrainQueryFromSelection(tableSelection);
  assert.equal(multi.kind, 'coordinate');
  assert.equal(multi.coordinates.length, 3);
  assert.deepEqual(multi.coordinates[0], [-42, 18, 24]);
  assert.deepEqual(multi.coordinates[1], [36, 22, -4]);
  assert.deepEqual(multi.coordinates[2], [0, -52, 26]);

  // Reject impossible MNI years
  const years = BrainQuery.extractBrainQueryFromSelection('2020, 2021, 2022');
  assert.equal(years.kind, 'region');

  // Region names (EN & ZH)
  const regionEn = BrainQuery.extractBrainQueryFromSelection('Left Hippocampus');
  assert.equal(regionEn.kind, 'region');
  assert.equal(regionEn.query, 'Left Hippocampus');

  const regionZh = BrainQuery.extractBrainQueryFromSelection('海马体');
  assert.equal(regionZh.kind, 'region');
  assert.equal(regionZh.query, '海马体');

  // Long multi-sentence prose should not trigger popup clutter
  const prose = 'We recruited forty healthy participants for the study. All subjects gave written informed consent prior to MRI scanning.';
  assert.equal(BrainQuery.extractBrainQueryFromSelection(prose), null);
});

test('Zotero URL builder and Note HTML generator escape safely and format clean links', () => {
  const embedUrl = BrainQuery.buildAppUrl({ atlasId: 'aal3', coordinate: [-42, 18, 24], lang: 'en', embed: true });
  assert.equal(embedUrl, 'https://3d-brain.pages.dev/?embed=1&atlas=aal3&mni=-42,18,24&lang=en');

  const hash = BrainQuery.buildAppUrl({ atlasId: 'aal3', coordinate: [12, -52, 26], asHash: true });
  assert.equal(hash, '#atlas=aal3&mni=12,-52,26');

  const noteHtml = BrainQuery.buildZoteroNoteEntryHtml({
    coordinate: [-42, 18, 24],
    atlasId: 'aal3',
    memo: 'Table 2 <peak>',
    pageLabel: '5',
    lang: 'zh',
  });
  assert.match(noteHtml, /MNI152 \(-42, 18, 24 mm\)/);
  assert.match(noteHtml, /Table 2 &lt;peak&gt;/);
  assert.match(noteHtml, /https:\/\/3d-brain\.pages\.dev\/\?atlas=aal3&amp;mni=-42,18,24/);
});

test('brain-query.js binds onto mutable scope even when globalThis is frozen (Zotero 8–10)', () => {
  const frozenScope = {};
  new Function('globalThis', brainQuerySource).call(frozenScope, Object.freeze({}));
  assert.equal(typeof frozenScope.ThreeDBrainQuery?.extractBrainQueryFromSelection, 'function');
  assert.equal(typeof frozenScope.ThreeDBrainQuery?.buildAppUrl, 'function');
});

test('built Zotero 7–11 XPI package has valid manifest, zero legacy .jsm imports, and required assets', async () => {
  const publishedXpi = await readFile(resolve('docs/downloads/3d-brain-zotero.xpi'));
  const entries = unzipSync(publishedXpi);
  const names = Object.keys(entries);
  for (const required of [
    'manifest.json',
    'chrome.manifest',
    'bootstrap.js',
    'lib/brain-query.js',
    'content/companion.xhtml',
    'icons/icon.svg',
    'icons/icon-48.png',
    'icons/icon-96.png',
    'locale/en-US/3d-brain.ftl',
    'locale/zh-CN/3d-brain.ftl',
  ]) {
    assert.ok(names.includes(required), `Missing ${required} in XPI`);
  }
  const manifest = JSON.parse(new TextDecoder().decode(entries['manifest.json']));
  assert.equal(manifest.version, '1.0.4');
  assert.equal(manifest.applications.zotero.id, '3d-brain@3d-brain.pages.dev');
  assert.equal(manifest.applications.zotero.update_url, 'https://3d-brain.pages.dev/downloads/zotero-updates.json');
  assert.equal(manifest.applications.zotero.strict_min_version, '7.0');
  assert.equal(manifest.applications.zotero.strict_max_version, '11.*');
  const feed = JSON.parse(await readFile(resolve('docs/downloads/zotero-updates.json'), 'utf8'));
  const [update] = feed.addons[manifest.applications.zotero.id].updates;
  assert.equal(update.version, manifest.version);
  assert.equal(update.update_link, 'https://3d-brain.pages.dev/downloads/3d-brain-zotero.xpi');
  assert.deepEqual(update.applications.zotero, { strict_min_version: '7.0', strict_max_version: '11.*' });
  assert.equal(update.update_hash, 'sha256:' + createHash('sha256').update(publishedXpi).digest('hex'));
  // The dist copy exists after build:zotero. The published copy also covers fresh checkouts.
  const distPath = resolve('dist/3d-brain-zotero.xpi');
  if (existsSync(distPath)) assert.deepEqual(await readFile(distPath), publishedXpi);
  for (const locale of ['en-US', 'zh-CN']) {
    const messages = new TextDecoder().decode(entries[`locale/${locale}/3d-brain.ftl`]);
    assert.match(messages, /^three-d-brain-section-header =\r?\n +\.label = \S/m);
    assert.match(messages, /^three-d-brain-section-sidenav =\r?\n +\.tooltiptext = \S/m);
  }
  const bootstrap = new TextDecoder().decode(entries['bootstrap.js']);
  assert.match(bootstrap, /registerChrome/);
  assert.match(bootstrap, /chromeHandle\?\.destruct/);
  assert.doesNotMatch(bootstrap, /\.jsm['"]/i, 'bootstrap.js must not import legacy .jsm modules in Zotero 8+');
  assert.doesNotMatch(bootstrap, /[A-Z]:\\\\/i, 'bootstrap.js must not contain local absolute paths');
});
