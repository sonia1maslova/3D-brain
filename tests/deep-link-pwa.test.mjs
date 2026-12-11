import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { UI_STRINGS } from '../src/i18n.js';
import { resolve } from 'node:path';
import {
  LAST_ATLAS_STORAGE_KEY,
  CANONICAL_APP_URL,
  resolveAtlasId,
  parseDeepLink,
  chooseInitialAtlasId,
  persistLastAtlasId,
  buildShareUrl,
} from '../src/deep-link.js';
import { isStandaloneMode, isSwSupportedOrigin, initPwa } from '../src/pwa.js';

const ATLASES = [
  'anatomical-mni152',
  'aal3',
  'brainnetome246',
  'schaefer100',
  'schaefer200',
  'desikan-killiany',
  'destrieux2009',
];

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
  };
}

test('resolveAtlasId resolves canonical IDs and shorthand aliases case-insensitively', () => {
  assert.equal(resolveAtlasId('aal3', ATLASES), 'aal3');
  assert.equal(resolveAtlasId('AAL', ATLASES), 'aal3');
  assert.equal(resolveAtlasId('BN246', ATLASES), 'brainnetome246');
  assert.equal(resolveAtlasId('harvard-oxford', ATLASES), 'anatomical-mni152');
  assert.equal(resolveAtlasId('dk', ATLASES), 'desikan-killiany');
  assert.equal(resolveAtlasId('s200', ATLASES), 'schaefer200');
  assert.equal(resolveAtlasId('unknown-atlas', ATLASES), null);
  assert.equal(resolveAtlasId('aal3', ['schaefer100']), null);
});

test('parseDeepLink parses atlas, MNI coordinate, region ID/name, universal q, mode, and lens', () => {
  const coordLink = parseDeepLink('?atlas=bn246&mni=-42,18,24', { availableAtlasIds: ATLASES });
  assert.equal(coordLink.atlasId, 'brainnetome246');
  assert.deepEqual(coordLink.coordinate, [-42, 18, 24]);
  assert.equal(coordLink.hasDeepLink, true);

  const openSearchCoord = parseDeepLink('?q=%E2%88%9242%2C%2018%2C%2024', { availableAtlasIds: ATLASES });
  assert.deepEqual(openSearchCoord.coordinate, [-42, 18, 24]);
  assert.equal(openSearchCoord.query, null);

  const openSearchName = parseDeepLink('?q=%E6%B5%B7%E9%A9%AC', { availableAtlasIds: ATLASES });
  assert.equal(openSearchName.coordinate, null);
  assert.equal(openSearchName.query, '海马');

  const regionById = parseDeepLink('?atlas=aal3&region=41', { availableAtlasIds: ATLASES });
  assert.equal(regionById.atlasId, 'aal3');
  assert.equal(regionById.regionId, 41);
  assert.deepEqual(regionById.regionIds, [41]);
  assert.equal(regionById.regionQuery, null);

  const multiRegionById = parseDeepLink('?atlas=aal3&region=41,42,41', { availableAtlasIds: ATLASES });
  assert.equal(multiRegionById.atlasId, 'aal3');
  assert.equal(multiRegionById.regionId, 41);
  assert.deepEqual(multiRegionById.regionIds, [41, 42]);
  assert.equal(multiRegionById.regionQuery, null);
  assert.equal(multiRegionById.hasDeepLink, true);

  const regionByName = parseDeepLink('?atlas=aal3&region=Hippocampus_L', { availableAtlasIds: ATLASES });
  assert.equal(regionByName.regionId, null);
  assert.equal(regionByName.regionQuery, 'Hippocampus_L');

  const surfaceLink = parseDeepLink('?mode=surface&lens=probe', { availableAtlasIds: ATLASES });
  assert.equal(surfaceLink.mode, 'surface');
  assert.equal(surfaceLink.lens, 'probe');

  const empty = parseDeepLink('', { availableAtlasIds: ATLASES });
  assert.equal(empty.hasDeepLink, false);
});

test('chooseInitialAtlasId prefers URL param over stored preference over fallback', () => {
  const storage = createMemoryStorage();
  assert.equal(
    chooseInitialAtlasId({ storage, availableAtlasIds: ATLASES, fallbackId: 'anatomical-mni152' }),
    'anatomical-mni152',
  );

  persistLastAtlasId('aal3', storage);
  assert.equal(storage.getItem(LAST_ATLAS_STORAGE_KEY), 'aal3');
  assert.equal(
    chooseInitialAtlasId({ storage, availableAtlasIds: ATLASES, fallbackId: 'anatomical-mni152' }),
    'aal3',
  );

  assert.equal(
    chooseInitialAtlasId({
      deepLinkAtlasId: 'brainnetome246',
      storage,
      availableAtlasIds: ATLASES,
      fallbackId: 'anatomical-mni152',
    }),
    'brainnetome246',
  );
});

test('buildShareUrl generates compact permalinks for coordinates, regions, surfaces, and offline file://', () => {
  assert.equal(
    buildShareUrl({
      locationHref: 'https://3d-brain.pages.dev/?lang=en&foo=bar',
      mode: 'volume',
      atlasId: 'aal3',
      coordinate: [-42.04, 18.0, 24.16],
      lang: 'en',
    }),
    'https://3d-brain.pages.dev/?atlas=aal3&mni=-42,18,24.2&lang=en',
  );

  assert.equal(
    buildShareUrl({
      locationHref: 'https://3d-brain.pages.dev/',
      mode: 'volume',
      atlasId: 'brainnetome246',
      regionId: 105,
      lang: 'zh',
    }),
    'https://3d-brain.pages.dev/?atlas=brainnetome246&region=105',
  );

  assert.equal(
    buildShareUrl({
      locationHref: 'https://3d-brain.pages.dev/',
      mode: 'volume',
      atlasId: 'aal3',
      regionId: 41,
      regionIds: [41, 42],
      lang: 'zh',
    }),
    'https://3d-brain.pages.dev/?atlas=aal3&region=41,42',
  );

  assert.equal(
    buildShareUrl({
      locationHref: 'file:///D:/3D-brain/dist/index.html',
      mode: 'surface',
      regionId: 12,
      lang: 'zh',
    }),
    `${CANONICAL_APP_URL}?mode=surface&region=12`,
  );
});

test('PWA helpers detect standalone mode, SW origin eligibility, and handle beforeinstallprompt + launchQueue', async () => {
  assert.equal(isStandaloneMode({ matchMedia: () => ({ matches: true }) }), true);
  assert.equal(isStandaloneMode({ navigator: { standalone: true } }), true);
  assert.equal(isStandaloneMode({ matchMedia: () => ({ matches: false }) }), false);

  assert.equal(isSwSupportedOrigin({ protocol: 'https:', hostname: '3d-brain.pages.dev' }), true);
  assert.equal(isSwSupportedOrigin({ protocol: 'http:', hostname: '127.0.0.1' }), true);
  assert.equal(isSwSupportedOrigin({ protocol: 'file:', hostname: '' }), false);

  const listeners = new Map();
  let swUrl = null;
  let launchConsumer = null;
  const openedFiles = [];
  const toasts = [];
  const downloads = [];
  let closedMenus = 0;
  const elements = {
    downloadsMenu: {
      addEventListener(event, listener) {
        this[event] = listener;
      },
    },
    downloadClientAction: {
      addEventListener(event, listener) {
        this[event] = listener;
      },
      setAttribute(name, value) {
        this[name] = value;
      },
    },
    downloadClientBadge: { dataset: {} },
    downloadClientDesc: {},
    downloadClientGuide: {},
    installAppButton: { hidden: true, addEventListener(evt, fn) { this.onclick = fn; } },
    helpInstallButton: { hidden: true, addEventListener(evt, fn) { this.onclick = fn; } },
    helpInstallHint: { textContent: '' },
    fileDropOverlay: { hidden: true, setAttribute() {} },
  };
  const fakeWindow = {
    location: { protocol: 'https:', hostname: '3d-brain.pages.dev' },
    matchMedia: () => ({ matches: false }),
    navigator: {
      serviceWorker: {
        register: async url => { swUrl = url; return {}; },
      },
    },
    launchQueue: {
      setConsumer: fn => { launchConsumer = fn; },
    },
    addEventListener: (evt, fn) => listeners.set(evt, fn),
  };
  const fakeDocument = { getElementById: id => elements[id] || null };

  const controller = initPwa({
    window: fakeWindow,
    document: fakeDocument,
    getLanguage: () => 'zh',
    onToast: msg => toasts.push(msg),
    onTrackDownload: event => downloads.push(event),
    onCloseMenu: () => {
      closedMenus += 1;
    },
    onOpenFiles: async files => openedFiles.push(...files),
  });

  assert.equal(swUrl, './sw.js');
  assert.equal(elements.installAppButton.hidden, true);

  const { downloadClientAction, downloadClientBadge, downloadClientGuide } = elements;
  const dict = UI_STRINGS.zh;

  function assertMode(mode, badge, description, expanded = false) {
    assert.equal(controller.state.mode, mode);
    assert.equal(controller.state.guideOpen, expanded);
    assert.equal(downloadClientBadge.dataset.state, mode);
    assert.equal(downloadClientBadge.textContent, badge);
    assert.equal(elements.downloadClientDesc.textContent, description);
    assert.equal(downloadClientAction['aria-expanded'], String(expanded));
    assert.equal(downloadClientGuide.hidden, !expanded);
    assert.equal(downloadClientGuide.textContent, dict.downloadClientGuideText);
  }

  const assertGuide = expanded => {
    assertMode('guide', dict.downloadClientBadgeGuide, dict.downloadClientDescGuide, expanded);
  };
  assertGuide(false);
  await downloadClientAction.click();
  assertGuide(true);
  await downloadClientAction.click();
  assertGuide(false);
  await downloadClientAction.click();
  elements.downloadsMenu.toggle({ newState: 'closed' });
  assertGuide(false);
  await downloadClientAction.click();
  assert.equal(closedMenus, 0);

  let prompted = false;
  listeners.get('beforeinstallprompt')({
    preventDefault() {},
    async prompt() { prompted = true; },
    userChoice: Promise.resolve({ outcome: 'accepted' }),
  });
  assert.equal(elements.installAppButton.hidden, false);
  assert.equal(elements.helpInstallButton.hidden, false);
  assert.equal(controller.state.canPrompt, true);

  assertMode('ready', dict.downloadClientBadgeReady, dict.downloadClientDescReady);
  await downloadClientAction.click();
  assert.equal(closedMenus, 1);
  assert.equal(prompted, true);
  assert.equal(controller.state.installed, true);
  assert.equal(elements.installAppButton.hidden, true);
  assert.equal(toasts.length, 1);
  assert.deepEqual(downloads, ['pwa_guide', 'pwa_install']);
  listeners.get('appinstalled')();
  assert.deepEqual(downloads, ['pwa_guide', 'pwa_install']);

  assertMode('installed', dict.downloadClientBadgeInstalled, dict.downloadClientDescInstalled);
  await downloadClientAction.click();
  assert.equal(closedMenus, 2);
  assert.equal(toasts.at(-1), dict.downloadClientInstalledToast);
  assert.equal(controller.state.swRegistered, true);

  assert.equal(typeof launchConsumer, 'function');
  await launchConsumer({
    files: [{ getFile: async () => ({ name: 'custom_mni.nii.gz', size: 1234 }) }],
  });
  assert.equal(openedFiles.length, 1);
  assert.equal(openedFiles[0].name, 'custom_mni.nii.gz');
});

test('PWA manifest uses standalone display without window-controls-overlay so titlebar drags cleanly', async () => {
  const manifest = JSON.parse(await readFile(resolve('public/manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.display, 'standalone');
  assert.equal((manifest.display_override || []).includes('window-controls-overlay'), false);
  assert.equal(manifest.theme_color, '#041b30');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3);
  for (const icon of manifest.icons) {
    assert.equal(icon.type, 'image/png');
    assert.match(icon.src, /\.png\?v=2$/);
  }
  const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (const name of ['icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png', 'favicon-64.png', 'brand-mark-96.png']) {
    const bytes = await readFile(resolve('public/icons', name));
    assert.ok(bytes.subarray(0, 8).equals(pngMagic), `Expected valid PNG header for ${name}`);
  }
});

test('download requests bypass the service worker even on direct navigation', async () => {
  const source = await readFile(resolve('public/sw.js'), 'utf8');
  const listeners = new Map();
  const origin = 'https://3d-brain.pages.dev';
  const self = {
    location: { origin },
    addEventListener: (event, handler) => listeners.set(event, handler),
  };
  runInNewContext(source, { self, URL });
  for (const mode of ['navigate', 'cors']) {
    for (const file of ['3d-brain-zotero.xpi', 'zotero-updates.json']) {
      listeners.get('fetch')({
        request: { url: origin + '/downloads/' + file, method: 'GET', mode },
        respondWith: () => assert.fail('Service worker intercepted a download'),
      });
    }
  }
});

const atlasUrl = 'https://3d-brain.pages.dev/atlases/brodmann/atlas.json';
const currentDataCache = '3d-brain-data-v2';

function basicResponse(body) {
  const response = new Response(body);
  Object.defineProperty(response, 'type', { value: 'basic' });
  return response;
}

async function createWorkerFixture(fetch) {
  const stores = new Map();
  const listeners = new Map();
  const caches = {
    keys: async () => [...stores.keys()],
    delete: async name => stores.delete(name),
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const entries = stores.get(name);
      return {
        keys: async () => [...entries.keys()].map(url => new Request(url)),
        delete: async request => entries.delete(request.url),
        match: async request => entries.get(request.url)?.clone(),
        put: async (request, response) => entries.set(request.url, response),
      };
    },
  };
  const self = {
    location: new URL(atlasUrl),
    clients: { claim: async () => {} },
    addEventListener: (type, handler) => listeners.set(type, handler),
  };
  const source = await readFile(resolve('public/sw.js'), 'utf8');
  runInNewContext(source, { self, caches, fetch, URL, Response });
  return {
    caches,
    activate() {
      let activation;
      listeners.get('activate')({ waitUntil(promise) { activation = promise; } });
      return activation;
    },
    request(url, cache = 'default') {
      let result;
      listeners.get('fetch')({
        request: new Request(url, { cache }),
        respondWith(promise) { result = promise; },
      });
      return result;
    },
  };
}

test('activation removes previous data and shell caches', async () => {
  const worker = await createWorkerFixture();
  const currentShell = '3d-brain-shell-__CACHE_VERSION__';
  const retained = [currentDataCache, currentShell, 'other-app'];
  for (const name of [...retained, '3d-brain-data-v1', '3d-brain-shell-old']) {
    await worker.caches.open(name);
  }
  await worker.activate();
  assert.deepEqual(await worker.caches.keys(), retained);
});

test('versioned atlas caches by URL, prunes old versions and honors reload', async () => {
  let calls = 0;
  const worker = await createWorkerFixture(async () => {
    calls += 1;
    if (calls > 2) throw Error('offline');
    return basicResponse('network-' + calls);
  });
  const cache = await worker.caches.open(currentDataCache);
  const previous = new Request(atlasUrl + '?v=000000000000');
  const current = atlasUrl + '?v=43e660a40179';
  await cache.put(previous, basicResponse('old'));

  assert.equal(await (await worker.request(current)).text(), 'network-1');
  assert.equal(await cache.match(previous), undefined);
  assert.equal(await (await worker.request(current)).text(), 'network-1');
  assert.equal(calls, 1);
  assert.equal(await (await worker.request(current, 'reload')).text(), 'network-2');
  assert.equal(await (await cache.match(new Request(current))).text(), 'network-2');
  await assert.rejects(worker.request(current, 'reload'), /offline/);
});

test('unversioned atlas refreshes online and reads the saved response offline', async () => {
  let online = true;
  const worker = await createWorkerFixture(async () => {
    if (!online) throw Error('offline');
    return basicResponse('fresh');
  });
  const cache = await worker.caches.open(currentDataCache);
  await cache.put(new Request(atlasUrl), basicResponse('old'));
  assert.equal(await (await worker.request(atlasUrl)).text(), 'fresh');
  online = false;
  assert.equal(await (await worker.request(atlasUrl)).text(), 'fresh');
});
