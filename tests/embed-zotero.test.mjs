import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { unzipSync } from 'fflate';
import {
  isEmbedMode,
  parseEmbedMode,
  parseEmbedTheme,
  parseStartupCommand,
  parseHashCommand,
  parseMessageCommand,
  serializeStateHash,
  initEmbedBridge,
} from '../src/embed-bridge.js';
import { parseNomenclatureQuery } from '../src/nomenclature-search.js';

const brainQuerySource = await readFile(resolve('zotero-plugin/lib/brain-query.js'), 'utf8');
const brainQueryScope = {};
new Function('globalThis', brainQuerySource).call(brainQueryScope, brainQueryScope);
const BrainQuery = brainQueryScope.ThreeDBrainQuery;

const ATLASES = [
  'anatomical-mni152',
  'aal3',
  'brainnetome246',
  'glasser360',
  'brodmann',
  'schaefer100',
  'schaefer200',
  'desikan-killiany',
  'destrieux2009',
  'hcp1065-tracts',
];

test('embed bridge detects embed modes, ignores state echo, and emits #b=state hash for top-level Zotero browser', () => {
  assert.equal(isEmbedMode('?embed=1&atlas=aal3'), true);
  assert.equal(isEmbedMode('?embed=true'), true);
  assert.equal(isEmbedMode('?embed=companion&host=zotero'), true);
  assert.equal(parseEmbedMode('?embed=companion&host=zotero'), 'companion');
  assert.equal(parseEmbedMode('?embed=mini&host=zotero-sidebar'), 'mini');
  assert.equal(parseEmbedTheme('?embed=companion&theme=dark'), 'dark');
  assert.equal(isEmbedMode('?atlas=aal3'), false);

  const hashCmd = parseHashCommand('#b=cmd&seq=3&atlas=bn246&mni=-42,18,24&auto=1', { availableAtlasIds: ATLASES });
  assert.equal(hashCmd.atlasId, 'brainnetome246');
  assert.deepEqual(hashCmd.coordinate, [-42, 18, 24]);
  assert.equal(hashCmd.seq, 3);
  assert.equal(hashCmd.auto, true);

  // Echo guard: #b=state must be ignored by hashchange parser, but restored by parseStartupCommand
  assert.equal(parseHashCommand('#b=state&ack=3&atlas=aal3&mni=12,-52,26', { availableAtlasIds: ATLASES }), null);
  const restored = parseStartupCommand('?embed=companion', '#b=state&ack=3&atlas=aal3&rid=41,42', { availableAtlasIds: ATLASES });
  assert.equal(restored.atlasId, 'aal3');
  assert.deepEqual(restored.regionIds, [41, 42]);

  // Clear command
  const clearCmd = parseHashCommand('#b=cmd&seq=4&atlas=aal3&clear=1', { availableAtlasIds: ATLASES });
  assert.equal(clearCmd.clear, true);
  assert.equal(clearCmd.hasDeepLink, true);

  const msgCmd = parseMessageCommand(
    { type: '3d-brain:query', atlas: 'aal3', query: '−18, 6, −12', lang: 'en' },
    { availableAtlasIds: ATLASES },
  );
  assert.equal(msgCmd.atlasId, 'aal3');
  assert.deepEqual(msgCmd.coordinate, [-18, 6, -12]);
  assert.equal(msgCmd.lang, 'en');
  assert.equal(parseMessageCommand({ type: 'other' }, { availableAtlasIds: ATLASES }), null);

  const multiHashCmd = parseHashCommand('#atlas=glasser360&region=14,194&_=4', { availableAtlasIds: ATLASES });
  assert.equal(multiHashCmd.atlasId, 'glasser360');
  assert.equal(multiHashCmd.regionId, 14);
  assert.deepEqual(multiHashCmd.regionIds, [14, 194]);

  const multiMsgCmd = parseMessageCommand(
    { type: '3d-brain:query', atlas: 'glasser360', region: [14, 194] },
    { availableAtlasIds: ATLASES },
  );
  assert.equal(multiMsgCmd.regionId, 14);
  assert.deepEqual(multiMsgCmd.regionIds, [14, 194]);

  // Test iframe postMessage + Zotero top-level replaceState bridge
  const listeners = new Map();
  const received = [];
  const posted = [];
  const replacedHashes = [];
  const fakeWindow = {
    location: { search: '?embed=companion&host=zotero', hash: '' },
    history: { replaceState: (_s, _t, url) => replacedHashes.push(url) },
    addEventListener: (evt, fn) => listeners.set(evt, fn),
  };
  fakeWindow.parent = fakeWindow; // Top-level XUL <browser remote="true">
  const fakeDoc = { documentElement: { dataset: {} } };

  const bridge = initEmbedBridge({
    window: fakeWindow,
    document: fakeDoc,
    getAvailableAtlasIds: () => ATLASES,
    onCommand: cmd => received.push(cmd),
  });
  assert.equal(bridge.embedded, true);
  assert.equal(bridge.embedMode, 'companion');
  assert.equal(fakeDoc.documentElement.dataset.embed, 'true');
  assert.equal(fakeDoc.documentElement.dataset.embedMode, 'companion');
  assert.equal(fakeDoc.documentElement.dataset.host, 'zotero');

  fakeWindow.location.hash = '#b=cmd&seq=1&atlas=aal3&mni=12,-52,26';
  listeners.get('hashchange')();
  assert.equal(received.length, 1);
  assert.equal(received[0].atlasId, 'aal3');
  assert.deepEqual(received[0].coordinate, [12, -52, 26]);

  listeners.get('message')({ data: { type: '3d-brain:query', query: 'Hippocampus' } });
  assert.equal(received.length, 2);
  assert.equal(received[1].query, 'Hippocampus');

  bridge.notifyState(
    { ack: 1, edition: 'human', mode: 'volume', atlasId: 'aal3', regionIds: [41], regionName: 'Left Hippocampus', yeo7: 'Limbic 64%' },
    { immediate: true },
  );
  assert.equal(replacedHashes.length, 1);
  const parsedBack = BrainQuery.parseBridgeStateHash(replacedHashes[0]);
  assert.equal(parsedBack.ack, 1);
  assert.equal(parsedBack.atlasId, 'aal3');
  assert.deepEqual(parsedBack.regionIds, [41]);
  assert.equal(parsedBack.regionName, 'Left Hippocampus');
  assert.equal(parsedBack.yeo7, 'Limbic 64%');

  // Verify iframe parent.postMessage still works when parent !== window
  const iframeWin = {
    location: { search: '?embed=1', hash: '' },
    parent: { postMessage: (msg, origin) => posted.push({ msg, origin }) },
    addEventListener: () => {},
  };
  const iframeBridge = initEmbedBridge({ window: iframeWin, document: { documentElement: { dataset: {} } } });
  iframeBridge.notifyState({ atlasId: 'aal3', regionId: 41 });
  assert.equal(posted.length, 1);
  assert.equal(posted[0].msg.type, '3d-brain:state');
  assert.equal(posted[0].msg.regionId, 41);

  const hashOnly = serializeStateHash({ ack: 2, edition: 'animal', atlasId: 'mouse-ccfv3', coordParam: 'coord', coordinate: [-1.5, -2, -1.8] });
  assert.match(hashOnly, /coord=-1\.5,-2,-1\.8/);
});

test('Zotero PDF query extractor parses MNI triples, fMRI tables, inline stats, Talairach, stereotaxic AP/ML/DV, and gates popup noise', () => {
  const c1 = BrainQuery.extractBrainQueryFromSelection('Left IFG peak (−42, 18, 24)');
  assert.equal(c1.kind, 'coordinate');
  assert.deepEqual(c1.coordinate, [-42, 18, 24]);

  const c2 = BrainQuery.extractBrainQueryFromSelection('x = 12, y = −52, z = 26');
  assert.equal(c2.kind, 'coordinate');
  assert.deepEqual(c2.coordinate, [12, -52, 26]);

  const cGrouped = BrainQuery.extractBrainQueryFromSelection('Peak activation at x, y, z = -42, 18, 24');
  assert.equal(cGrouped.kind, 'coordinate');
  assert.deepEqual(cGrouped.coordinate, [-42, 18, 24]);

  const cStats = BrainQuery.extractBrainQueryFromSelection('Left DLPFC (−42, 18, 24; Z = 4.82, k = 120)');
  assert.equal(cStats.kind, 'coordinate');
  assert.deepEqual(cStats.coordinate, [-42, 18, 24]);

  const cSlash = BrainQuery.extractBrainQueryFromSelection('(-42/18/24)');
  assert.equal(cSlash.kind, 'coordinate');
  assert.deepEqual(cSlash.coordinate, [-42, 18, 24]);

  const cTal = BrainQuery.extractBrainQueryFromSelection('Talairach (-40, 16, 22)');
  assert.equal(cTal.kind, 'coordinate');
  assert.equal(cTal.space, 'talairach');

  // Column-aware fMRI table with BA, cluster size k, t-value, and p-value
  const fmriTable = [
    'Left IFG\tBA 44\t142\t-42\t18\t24\t5.42',
    'Right Insula\t44\t85\t36\t22\t-4\t4.85\t0.001',
    'PCC\t0\t-52\t26\t6.12\t88\t0.001',
  ].join('\n');
  const multi = BrainQuery.extractBrainQueryFromSelection(fmriTable);
  assert.equal(multi.kind, 'coordinate');
  assert.equal(multi.coordinates.length, 3);
  assert.deepEqual(multi.coordinates[0], [-42, 18, 24]);
  assert.deepEqual(multi.coordinates[1], [36, 22, -4]);
  assert.deepEqual(multi.coordinates[2], [0, -52, 26]);
  assert.equal(multi.coordinateItems[0].label, 'Left IFG');

  // Mouse stereotaxic AP/ML/DV with bilateral ±
  const mouseStereo = BrainQuery.extractBrainQueryFromSelection('Bregma AP: -2.0 mm, ML: ±1.5 mm, DV: -1.8 mm');
  assert.equal(mouseStereo.kind, 'coordinate');
  assert.equal(mouseStereo.edition, 'animal');
  assert.equal(mouseStereo.suggestedAtlasId, 'mouse-ccfv3');
  assert.deepEqual(mouseStereo.coordinates, [[-1.5, -2, -1.8], [1.5, -2, -1.8]]);

  // Reject impossible MNI years & stat lists in popup mode
  assert.equal(BrainQuery.extractBrainQueryFromSelection('2020, 2021, 2022', { mode: 'popup' }), null);
  assert.equal(BrainQuery.extractBrainQueryFromSelection('Table 1', { mode: 'popup' }), null);
  assert.equal(BrainQuery.extractBrainQueryFromSelection('p < 0.001', { mode: 'popup' }), null);
  assert.equal(BrainQuery.extractBrainQueryFromSelection('0.05, 0.01, 0.001', { mode: 'popup' }), null);
  assert.equal(BrainQuery.extractBrainQueryFromSelection('healthy controls', { mode: 'popup' }), null);

  // Manual mode keeps non-sentence terms
  const yearsManual = BrainQuery.extractBrainQueryFromSelection('2020, 2021, 2022');
  assert.equal(yearsManual.kind, 'region');

  // High-confidence region & white-matter tract hits pass popup mode
  const regionEn = BrainQuery.extractBrainQueryFromSelection('Left Hippocampus', { mode: 'popup' });
  assert.equal(regionEn.kind, 'region');
  assert.equal(regionEn.query, 'Left Hippocampus');

  const regionZh = BrainQuery.extractBrainQueryFromSelection('海马体', { mode: 'popup' });
  assert.equal(regionZh.kind, 'region');
  assert.equal(regionZh.query, '海马体');

  const wmTract = BrainQuery.extractBrainQueryFromSelection('uncinate fasciculus', { mode: 'popup' });
  assert.equal(wmTract.kind, 'region');
  assert.equal(wmTract.suggestedAtlasId, 'hcp1065-tracts');

  // Long multi-sentence prose should never trigger
  const prose = 'We recruited forty healthy participants for the study. All subjects gave written informed consent prior to MRI scanning.';
  assert.equal(BrainQuery.extractBrainQueryFromSelection(prose), null);
});

test('bridge marks automatic atlas changes and defaults to manual for older viewers', () => {
  const payload = { ack: 9, atlasId: 'desikan-killiany', regionIds: [15] };
  const hash = serializeStateHash({ ...payload, autoAtlas: true });
  assert.equal(new URLSearchParams(hash.slice(1)).get('aa'), '1');
  const state = BrainQuery.parseBridgeStateHash(hash);
  assert.equal(state.autoAtlas, true);
  assert.equal(state.atlasId, payload.atlasId);
  assert.deepEqual(state.regionIds, payload.regionIds);
  assert.equal(BrainQuery.parseBridgeStateHash('#b=state&aa=true').autoAtlas, true);
  const manual = serializeStateHash({ ...payload, autoAtlas: false });
  assert.doesNotMatch(manual, /&aa=/);
  assert.equal(BrainQuery.parseBridgeStateHash(manual).autoAtlas, false);
});

test('Zotero routes selections by species and tissue and remembers the human gray atlas', () => {
  const parse = BrainQuery.extractBrainQueryFromSelection;
  const target = BrainQuery.resolveTargetAtlasId;
  const region = parse('Hippocampus');
  const coordinate = parse('MNI -42, 18, 24');
  const mouse = parse('Bregma AP: -2.0 mm, ML: 1.5 mm, DV: -1.8 mm');
  const tract = parse('SLF');
  assert.equal(coordinate.kind, 'coordinate');
  assert.equal(target(region, 'mouse-ccfv3'), 'anatomical-mni152');
  assert.equal(target(coordinate, 'macaque-nmt2', 'aal3'), 'aal3');
  assert.equal(target(region, 'mouse-ccfv3', 'hcp1065-tracts'), 'anatomical-mni152');
  assert.equal(target(region, 'hcp1065-tracts', 'brodmann'), 'brodmann');
  assert.equal(target(tract, 'hcp1065-tracts', 'aal3'), 'hcp1065-tracts');
  assert.equal(target(tract, 'mouse-ccfv3', 'aal3'), 'hcp1065-tracts');
  assert.equal(target(coordinate, 'hcp1065-tracts'), 'hcp1065-tracts');
  assert.equal(target(mouse, 'aal3'), 'mouse-ccfv3');
  assert.equal(target({ edition: 'animal' }, 'aal3'), 'mouse-ccfv3');
  assert.equal(target({ edition: 'animal' }, 'macaque-nmt2'), 'macaque-nmt2');
  assert.equal(target(region, 'schaefer100', 'aal3'), 'schaefer100');
  assert.equal(target(null, 'mouse-ccfv3'), 'mouse-ccfv3');
  assert.equal(target(null, 'unknown'), 'anatomical-mni152');
});

test('Zotero restores the human gray preference separately from the active atlas', async () => {
  const source = await readFile(resolve('zotero-plugin/bootstrap.js'), 'utf8');
  const preferences = new Map([['extensions.3d-brain.atlas', 'brodmann']]);
  const Zotero = {
    Prefs: {
      get: key => preferences.get(key),
      set: (key, value) => preferences.set(key, value),
    },
  };
  const createPlugin = new Function('Zotero', source + '\nreturn ThreeDBrainPlugin;');
  const plugin = createPlugin(Zotero);
  plugin.BrainQuery = BrainQuery;
  plugin.loadPreferredAtlas();
  assert.equal(plugin.preferredHumanAtlasId, 'brodmann');
  const paneChanges = [];
  plugin.paneAtlasSyncCallbacks.add(atlasId => paneChanges.push(atlasId));
  plugin.savePreferredAtlas('aal3');
  plugin.savePreferredAtlas('hcp1065-tracts');
  plugin.savePreferredAtlas('mouse-ccfv3');
  assert.deepEqual(paneChanges, ['aal3', 'hcp1065-tracts', 'mouse-ccfv3']);
  assert.equal(preferences.get('extensions.3d-brain.humanAtlas'), 'aal3');
  const restored = createPlugin(Zotero);
  restored.BrainQuery = BrainQuery;
  restored.loadPreferredAtlas();
  assert.equal(restored.preferredAtlasId, 'mouse-ccfv3');
  assert.equal(restored.preferredHumanAtlasId, 'aal3');
});

test('nomenclature parser strips L/R space and parenthesized hemisphere shorthand', () => {
  const leftIfg = parseNomenclatureQuery('L IFG');
  assert.equal(leftIfg.side, 'left');
  assert.ok(leftIfg.terms.includes('ifg'));

  const rightHipp = parseNomenclatureQuery('Hippocampus (R)');
  assert.equal(rightHipp.side, 'right');
  assert.ok(rightHipp.terms.includes('hippocampus'));
});

test('startup hash replaces a stale target and stale surface mode while retaining query-string atlas settings', () => {
  const options = { availableAtlasIds: ATLASES };
  const newest = parseStartupCommand('?atlas=aal3&mni=12,13,14', '#q=RSC&lang=en', options);
  assert.equal(newest.query, 'RSC');
  assert.equal(newest.coordinate, null);
  assert.equal(newest.atlasId, 'aal3');
  assert.equal(newest.lang, 'en');
  assert.equal(parseStartupCommand('?region=14', '#atlas=glasser', options).regionId, 14);

  const exitSurface = parseStartupCommand('?mode=surface&region=14', '#b=cmd&seq=1&atlas=aal3&mni=-42,18,24', options);
  assert.equal(exitSurface.mode, null);
  assert.equal(exitSurface.atlasId, 'aal3');
  assert.deepEqual(exitSurface.coordinate, [-42, 18, 24]);
});

test('PDF artifacts, abbreviations and area lists preserve the selected region name', () => {
  for (const [raw, expected] of [
    ['hippo-\ncampus [12].', 'hippocampus'],
    ['retro-\nsplenial cortex (RSC),', 'retrosplenial cortex (RSC)'],
    ['L. hippo\u00ADcampus', 'L. hippocampus'],
    ['R. amyg\u200Bdala.', 'R. amygdala'],
    ...['B.A. 44', 'BA 44, 45, 47', 'Brodmann areas 9, 46, 10', 'areas 44, 45, 47'].map(q => [q, q]),
  ]) assert.equal(BrainQuery.extractBrainQueryFromSelection(raw)?.query, expected);
});

test('Zotero URL builder and Note HTML generator support animal edition, rich region/Yeo7 metadata, and PDF back-links', () => {
  const embedUrl = BrainQuery.buildAppUrl({ atlasId: 'aal3', coordinate: [-42, 18, 24], lang: 'en', embed: true });
  assert.equal(embedUrl, 'https://sonia1maslova.github.io/3D-brain/?embed=1&atlas=aal3&mni=-42,18,24&lang=en');

  const animalUrl = BrainQuery.buildAppUrl({ atlasId: 'mouse-ccfv3', coordinate: [-1.5, -2, -1.8], embed: 'companion', host: 'zotero' });
  assert.equal(animalUrl, 'https://sonia1maslova.github.io/3D-brain/animal/?embed=companion&host=zotero&atlas=mouse-ccfv3&coord=-1.5,-2,-1.8');

  const hash = BrainQuery.buildAppUrl({ atlasId: 'aal3', coordinate: [12, -52, 26], asHash: true });
  assert.equal(hash, '#atlas=aal3&mni=12,-52,26');

  const noteHtml = BrainQuery.buildZoteroNoteEntryHtml({
    coordinate: [-42, 18, 24],
    regionName: '左侧额下回三角部',
    yeo7: '额顶网络 71%',
    atlasId: 'aal3',
    memo: 'Table 2 <peak>',
    pageLabel: '5',
    pdfOpenUrl: 'zotero://open-pdf/library/items/ABCD1234?page=5',
    lang: 'zh',
  });
  assert.match(noteHtml, /左侧额下回三角部 · MNI152 \(-42, 18, 24 mm\)/);
  assert.match(noteHtml, /Yeo 7: 额顶网络 71%/);
  assert.match(noteHtml, /zotero:\/\/open-pdf\/library\/items\/ABCD1234\?page=5/);
  assert.match(noteHtml, /Table 2 &lt;peak&gt;/);
  assert.match(noteHtml, /https:\/\/sonia1maslova\.github\.io\/3D-brain\/\?atlas=aal3&amp;mni=-42,18,24/);
});

test('brain-query.js binds onto mutable scope even when globalThis is frozen (Zotero 8–10)', () => {
  const frozenScope = {};
  new Function('globalThis', brainQuerySource).call(frozenScope, Object.freeze({}));
  assert.equal(typeof frozenScope.ThreeDBrainQuery?.extractBrainQueryFromSelection, 'function');
  assert.equal(typeof frozenScope.ThreeDBrainQuery?.buildAppUrl, 'function');
});

test('companion queues pre-load commands without reload thrashing, sends #b=cmd hashes, and syncs #b=state', async () => {
  const source = await readFile(resolve('zotero-plugin/content/companion.xhtml'), 'utf8');
  const handlers = new Map();
  const browserHandlers = new Map();
  const urls = [];
  const elements = new Map();
  const element = () => {
    const elListeners = new Map();
    return {
      style: {},
      dataset: {},
      addEventListener(type, fn) { elListeners.set(type, fn); },
      click() {
        return elListeners.get('click')?.({ preventDefault() {}, stopPropagation() {} });
      },
      append() {},
      appendChild() {},
      replaceChildren() {},
      setAttribute() {},
      removeAttribute() {},
    };
  };
  const browserAttrs = new Map();
  let progressListener;
  const browser = {
    webProgress: {},
    addProgressListener(listener) {
      progressListener = listener;
    },
    addEventListener: (type, fn) => browserHandlers.set(type, fn),
    setAttribute: (key, value) => {
      browserAttrs.set(key, value);
      if (key === 'src') urls.push(new URL(value));
    },
  };
  const document = {
    documentElement: { dataset: {} },
    addEventListener() {},
    createXULElement: () => browser,
    createElementNS: element,
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, { ...element(), appendChild() {} });
      return elements.get(id);
    },
  };
  let minimizedCount = 0;
  let closedCount = 0;
  const atlasChanges = [];
  const notes = [];
  const window = {
    arguments: [{
      BrainQuery,
      payload: { query: 'original' },
      getPreferredHumanAtlas: () => 'brodmann',
      onAtlasChanged: atlasId => atlasChanges.push(atlasId),
      onSaveNote(data) {
        notes.push(data);
        return { saved: true };
      },
      onClose() {
        closedCount += 1;
      },
    }],
    addEventListener: (type, fn) => handlers.set(type, fn),
    minimize() { minimizedCount += 1; },
  };
  const script = source.match(/<script[^>]*>\s*<!\[CDATA\[([\s\S]+?)\]\]>\s*<\/script>/)[1];
  const runCompanion = new Function('window', 'document', 'ChromeUtils', 'Ci', script);
  runCompanion(window, document, { generateQI() {} }, {
    nsIWebProgress: { NOTIFY_STATE_DOCUMENT: 1, NOTIFY_LOCATION: 2 },
  });
  function receiveState(hash) {
    const spec = new URL(hash, urls.at(-1)).href;
    progressListener.onLocationChange({ isTopLevel: true }, null, { spec });
  }

  window.updateBrainQuery({ query: 'first' });
  handlers.get('DOMContentLoaded')();
  assert.equal(browserAttrs.get('selectmenulist'), 'ContentSelectDropdown');
  elements.get('minimizeBtn').click();
  assert.equal(minimizedCount, 1);

  // Before browser finishes loading, newer commands queue instead of reloading WebGL
  window.updateBrainQuery({ query: 'second' });
  window.updateBrainQuery({ query: 'third' });
  assert.equal(urls.length, 1);
  assert.equal(urls[0].searchParams.get('embed'), 'companion');
  assert.equal(urls[0].searchParams.get('host'), 'zotero');
  assert.equal(new URLSearchParams(urls[0].hash.slice(1)).get('q'), 'first');

  // Once document finishes loading, the latest queued command flushes cleanly via hash
  browserHandlers.get('load')({ originalTarget: { documentURI: urls[0].href } });
  assert.equal(urls.length, 2);
  const flushed = new URLSearchParams(urls[1].hash.slice(1));
  assert.equal(flushed.get('b'), 'cmd');
  assert.equal(flushed.get('q'), 'third');
  assert.equal(flushed.get('auto'), '1');

  // Repeated hash updates increment monotonic seq with zero search-string pollution
  window.updateBrainQuery({ query: 'fourth' });
  window.updateBrainQuery({ query: 'fourth' });
  assert.equal(urls.length, 4);
  assert.equal(new URLSearchParams(urls[2].hash.slice(1)).get('seq'), '3');
  assert.equal(new URLSearchParams(urls[3].hash.slice(1)).get('seq'), '4');

  receiveState('#b=state&ack=4&atlas=desikan-killiany&aa=1');
  assert.equal(elements.get('atlasSelect').value, 'desikan-killiany');
  const atlasTitle = BrainQuery.getAtlasMeta('desikan-killiany').zh;
  assert.equal(elements.get('atlasPickerBtn').title, atlasTitle);
  assert.deepEqual(atlasChanges, []);
  const oldState = '#b=state&ack=4&atlas=aal3&rid=41,42&rname=Hippocampus&mni=1,2,3&yeo7=Limbic';
  receiveState(oldState);
  assert.equal(elements.get('atlasSelect').value, 'aal3');
  assert.deepEqual(atlasChanges, ['aal3']);

  // focusOnly does not trigger navigation or wipe state.
  window.updateBrainQuery({ focusOnly: true });
  assert.equal(urls.length, 4);
  await elements.get('confirmSaveNoteBtn').click();
  assert.equal(notes[0].regionName, 'Hippocampus');
  assert.deepEqual(notes[0].regionIds, [41, 42]);
  assert.deepEqual(notes[0].coordinate, [1, 2, 3]);

  window.updateBrainQuery({ atlasId: 'hcp1065-tracts', query: 'SLF' });
  receiveState(oldState);
  await elements.get('confirmSaveNoteBtn').click();
  assert.equal(notes[1].atlasId, 'hcp1065-tracts');
  assert.equal(notes[1].query, 'SLF');
  assert.equal(notes[1].regionName, '');
  assert.equal(notes[1].regionIds, null);
  assert.equal(notes[1].coordinate, null);
  assert.equal(notes[1].yeo7, '');

  receiveState('#b=state&ack=5&atlas=hcp1065-tracts&rid=5&rname=SLF&mni=4,5,6');
  elements.get('queryInput').value = 'BA44';
  elements.get('locateBtn').click();
  assert.equal(elements.get('atlasSelect').value, 'brodmann');
  assert.equal(new URLSearchParams(urls.at(-1).hash.slice(1)).get('atlas'), 'brodmann');
  await elements.get('confirmSaveNoteBtn').click();
  assert.equal(notes[2].query, 'BA44');
  assert.equal(notes[2].regionName, '');
  assert.equal(notes[2].regionIds, null);
  assert.equal(notes[2].coordinate, null);
  assert.deepEqual(atlasChanges, ['aal3']);

  handlers.get('unload')();
  assert.equal(closedCount, 1);
});

test('Zotero XPI v1.1.5 has valid updates, Gecko 140 fixes and no .jsm imports', async () => {
  const publishedXpi = await readFile(resolve('docs/downloads/3d-brain-zotero.xpi'));
  const entries = unzipSync(publishedXpi);
  const names = Object.keys(entries);
  for (const required of [
    'manifest.json',
    'chrome.manifest',
    'bootstrap.js',
    'defaults/preferences/prefs.js',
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
  assert.ok(BrainQuery.ATLAS_OPTIONS.some(a => a.id === 'brodmann'));
  assert.ok(BrainQuery.ATLAS_OPTIONS.some(a => a.id === 'hcp1065-tracts'));
  assert.ok(BrainQuery.ATLAS_OPTIONS.some(a => a.id === 'mouse-ccfv3'));
  assert.ok(BrainQuery.ATLAS_OPTIONS.some(a => a.id === 'macaque-nmt2'));

  const manifest = JSON.parse(new TextDecoder().decode(entries['manifest.json']));
  assert.equal(manifest.version, '1.1.5');
  assert.equal(manifest.homepage_url, 'https://sonia1maslova.github.io/3D-brain/');
  assert.deepEqual(Buffer.from(entries.LICENSE), await readFile(resolve('LICENSE')));
  for (const [filename, bytes] of Object.entries(entries)) {
    const contents = new TextDecoder().decode(bytes);
    const withoutAddonId = contents.replaceAll('3d-brain@3d-brain.pages.dev', '');
    assert.doesNotMatch(withoutAddonId, /pages\.dev/i, filename);
  }
  assert.equal(manifest.applications.zotero.id, '3d-brain@3d-brain.pages.dev');
  assert.equal(manifest.applications.zotero.update_url, 'https://sonia1maslova.github.io/3D-brain/downloads/zotero-updates.json');
  assert.equal(manifest.applications.zotero.strict_min_version, '7.0');
  assert.equal(manifest.applications.zotero.strict_max_version, '11.*');

  const feed = JSON.parse(await readFile(resolve('docs/downloads/zotero-updates.json'), 'utf8'));
  const [update] = feed.addons[manifest.applications.zotero.id].updates;
  assert.equal(update.version, manifest.version);
  const expectedUrl = 'https://sonia1maslova.github.io/3D-brain/downloads/3d-brain-zotero.xpi?v=1.1.5';
  assert.equal(update.update_link, expectedUrl);
  assert.deepEqual(update.applications.zotero, { strict_min_version: '7.0', strict_max_version: '11.*' });
  assert.equal(update.update_hash, 'sha256:' + createHash('sha256').update(publishedXpi).digest('hex'));

  const distPath = resolve('dist/3d-brain-zotero.xpi');
  if (existsSync(distPath)) assert.deepEqual(await readFile(distPath), publishedXpi);

  for (const locale of ['en-US', 'zh-CN']) {
    const messages = new TextDecoder().decode(entries[`locale/${locale}/3d-brain.ftl`]);
    assert.match(messages, /^three-d-brain-section-header =\r?\n +\.label = \S/m);
    assert.match(messages, /^three-d-brain-section-sidenav =\r?\n +\.tooltiptext = \S/m);
  }

  const svgIcon = new TextDecoder().decode(entries['icons/icon.svg']);
  assert.match(svgIcon, /stroke="context-stroke"/);

  const bootstrap = new TextDecoder().decode(entries['bootstrap.js']);
  assert.ok(bootstrap.includes(`version: '${manifest.version}'`));
  assert.match(bootstrap, /registerChrome/);
  assert.match(bootstrap, /chromeHandle\?\.destruct/);
  assert.match(bootstrap, /dialog=no/);
  assert.match(bootstrap, /minimizable=yes/);
  assert.match(bootstrap, /STATE_MINIMIZED/);
  assert.match(bootstrap, /\.restore\(\)/);
  assert.match(bootstrap, /onDestroy/);
  assert.match(bootstrap, /isDeadWrapper/);
  assert.match(bootstrap, /renderAnnotationPopup/);
  assert.match(bootstrap, /renderContextMenu/);
  assert.match(bootstrap, /fixupAndLoadURIString\(`https:\/\/sonia1maslova\.github\.io\/3D-brain\/\$\{safePath\}`/);
  assert.match(bootstrap, /createNullPrincipal/);

  const defaultPrefs = new TextDecoder().decode(entries['defaults/preferences/prefs.js']);
  assert.match(defaultPrefs, /pref\("extensions\.3d-brain\.atlas",\s*"anatomical-mni152"\)/);
  assert.match(defaultPrefs, /pref\("extensions\.3d-brain\.humanAtlas",\s*"anatomical-mni152"\)/);
  assert.doesNotMatch(bootstrap, /\.jsm['"]/i, 'bootstrap.js must not import legacy .jsm modules in Zotero 8+');
  assert.doesNotMatch(bootstrap, /[A-Z]:\\\\/i, 'bootstrap.js must not contain local absolute paths');

  const companion = new TextDecoder().decode(entries['content/companion.xhtml']);
  assert.ok(companion.includes(`args.pluginVersion || '${manifest.version}'`));
  // Strict XML well-formedness guard: no unescaped '&' outside CDATA/entities
  const companionNoCdata = companion.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  assert.doesNotMatch(
    companionNoCdata,
    /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/,
    'companion.xhtml contains unescaped ampersand outside CDATA (breaks strict XHTML XML parsing)',
  );
  assert.match(companion, /chrome:\/\/global\/skin\/global\.css/);
  assert.match(companion, /id="ContentSelectDropdown"/);
  assert.match(companion, /selectmenulist/);
  assert.match(companion, /id="atlasPickerBtn"/);
  assert.match(companion, /id="minimizeBtn"/);
  assert.match(companion, /window\.minimize\(\)/);
  assert.match(companion, /fixupAndLoadURIString\(\s*`https:\/\/sonia1maslova\.github\.io\/3D-brain\/\$\{safePath\}`/);
  assert.match(companion, /NOTIFY_LOCATION/);
});

test('Zotero navigateXulBrowser restricts navigation to the 3D_brain GitHub Pages origin', async () => {
  const bootstrapSource = await readFile(resolve('zotero-plugin/bootstrap.js'), 'utf8');
  const loadedUrls = [];
  const sandbox = {
    Services: {
      scriptSecurityManager: {
        createNullPrincipal: () => ({ kind: 'null-principal' }),
      },
      io: {
        newURI: value => ({ spec: value }),
      },
    },
    Zotero: {},
    ChromeUtils: {},
    console,
  };
  vm.runInNewContext(`${bootstrapSource}\nthis.ThreeDBrainPlugin = ThreeDBrainPlugin;`, sandbox);
  const browser = {
    fixupAndLoadURIString(url) {
      loadedUrls.push(url);
    },
    setAttribute(attr, value) {
      if (attr === 'src') loadedUrls.push(value);
    },
  };

  sandbox.ThreeDBrainPlugin.navigateXulBrowser(
    browser,
    'https://sonia1maslova.github.io/3D-brain/animal/?atlas=mouse-ccfv3#zotero-cmd=1',
  );
  sandbox.ThreeDBrainPlugin.navigateXulBrowser(browser, 'https://evil.example/phish');
  sandbox.ThreeDBrainPlugin.navigateXulBrowser(
    browser,
    'https://sonia1maslova.github.io/3D-brain///evil.example',
  );
  sandbox.ThreeDBrainPlugin.navigateXulBrowser(browser, 'javascript:alert(1)');

  assert.deepEqual(loadedUrls, [
    'https://sonia1maslova.github.io/3D-brain/animal/?atlas=mouse-ccfv3#zotero-cmd=1',
    'https://sonia1maslova.github.io/3D-brain/',
    'https://sonia1maslova.github.io/3D-brain/',
    'https://sonia1maslova.github.io/3D-brain/',
  ]);
});
