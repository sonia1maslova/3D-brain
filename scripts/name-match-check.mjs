import { chromium } from 'playwright-core';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { parseLabels, parseNifti, worldToVoxel } from '../src/volume.js';

const sourceRoot = resolve(import.meta.dirname, '..');
const projectRoot = resolve(sourceRoot, '..');
const outputRoot = resolve(sourceRoot, 'test-results');
const entry = resolve(projectRoot, '3D_brain.html');
await mkdir(outputRoot, { recursive: true });
const [html, demoBytes, labelsText] = await Promise.all([
  readFile(entry),
  readFile(resolve(sourceRoot, 'public/demo/Schaefer100_2mm.nii.gz')),
  readFile(resolve(sourceRoot, 'public/demo/Schaefer100_labels.txt'), 'utf8'),
]);
const originalVolume = await parseNifti(demoBytes);
const originalLabels = parseLabels(labelsText);
const originalIds = (code, side) => [...originalLabels]
  .filter(([, label]) => label.name.includes(`_${code}_`) && (!side || label.name.includes(`_${side}_`)))
  .map(([id]) => id).sort((a, b) => a - b);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const started = new Date().toISOString();
const report = {
  schema: '3d-brain-name-match-browser-check-v1',
  started_at_utc: started,
  entry,
  html_sha256: sha(html),
  atlas_sha256: sha(demoBytes),
  network_policy: 'HTTP and HTTPS requests blocked; actual standalone file loaded',
  checks: [],
  screenshots: [],
  page_errors: [],
  blocked_requests: [],
  successful_http_responses: [],
  scope: 'Browser integration and UI checks, not independent anatomical or semantic accuracy validation.',
};
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
});
let page;
try {
  report.browser_version = browser.version();
  page = await browser.newPage({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 1 });
  page.on('pageerror', error => report.page_errors.push(error.message));
  page.on('response', response => {
    if (/^https?:\/\//.test(response.url())) report.successful_http_responses.push(response.url());
  });
  await page.route(/^https?:\/\//, route => {
    report.blocked_requests.push(route.request().url());
    return route.abort();
  });
  // Capture the actual bytes behind export links. Native Windows save dialogs
  // remain a separate manual check, matching the existing browser-check policy.
  await page.addInitScript(() => {
    window.__nameMatchExports = [];
    document.addEventListener('click', event => {
      const link = event.target.closest?.('a[download]');
      if (!link) return;
      event.preventDefault();
      fetch(link.href).then(response => response.blob()).then(blob => {
        const reader = new FileReader();
        reader.onload = () => window.__nameMatchExports.push({ name: link.download, base64: reader.result.split(',')[1] });
        reader.readAsDataURL(blob);
      });
    }, true);
  });
  const state = () => page.evaluate(() => window.brainDebug.state);
  const ready = () => page.waitForFunction(
    () => document.body.dataset.ready === 'true' && !window.brainDebug.state.smoothingBusy,
    {}, { timeout: 120000 },
  );
  const settle = async () => {
    await page.mouse.move(1, 1);
    await page.evaluate(async () => {
      await document.fonts.ready;
      for (let frame = 0; frame < 8; frame++) await new Promise(requestAnimationFrame);
    });
  };
  const closePicker = async () => {
    if (await page.locator('#sidebar').isVisible()) await page.keyboard.press('Escape');
  };
  const namePicker = async () => {
    await closePicker();
    await page.locator('#mobileList').click();
    assert.equal((await state()).pickerMode, 'search');
  };
  const ids = async () => (await page.locator('.region-row').evaluateAll(
    rows => rows.map(row => Number(row.dataset.id)),
  ));
  const idsSorted = async () => (await ids()).sort((a, b) => a - b);
  const check = (name, details = {}) => {
    report.checks.push({ name, passed: true, ...details });
    console.log('PASS', name);
  };
  const capture = async name => {
    await settle();
    const file = resolve(outputRoot, `name-match-${name}.png`);
    await page.screenshot({ path: file, fullPage: true });
    report.screenshots.push({ file, viewport: page.viewportSize(), state: await state() });
  };
  const exported = async buttonId => {
    await closePicker();
    const previous = await page.evaluate(() => window.__nameMatchExports.length);
    await page.locator('#exportButton').click();
    await page.locator(`#${buttonId}`).click();
    await page.waitForFunction(count => window.__nameMatchExports.length === count + 1, previous);
    const item = await page.evaluate(() => window.__nameMatchExports.at(-1));
    return { name: item.name, bytes: Buffer.from(item.base64, 'base64') };
  };
  const verifyLinkedSelection = async expectedId => {
    const snapshot = await state();
    assert.equal(snapshot.selected, expectedId);
    assert.equal(snapshot.sliceSelected, expectedId);
    const [x, y, z] = worldToVoxel(originalVolume, snapshot.world).map(Math.round);
    const [nx, ny, nz] = originalVolume.dims;
    assert.ok(x >= 0 && y >= 0 && z >= 0 && x < nx && y < ny && z < nz);
    assert.equal(originalVolume.data[x + nx * (y + ny * z)], expectedId,
      'The linked slice world point must sample the confirmed label.');
    const mesh = await exported('exportMesh');
    assert.match(mesh.bytes.toString('utf8'), new RegExp(`^# 3D_brain region ${expectedId};`));
    return snapshot;
  };

  await page.goto(pathToFileURL(entry).href);
  await ready();
  let snapshot = await state();
  assert.equal(snapshot.regions, 100);
  assert.equal(snapshot.meshes, 100);
  assert.equal(snapshot.catalogSize, 100);
  assert.equal(snapshot.selected, null);
  check('standalone initializes the 100-mask catalog offline');

  await namePicker();
  const initialSelected = (await state()).selected;
  await page.locator('#search').fill('DMN');
  const dmn = await idsSorted();
  assert.deepEqual(dmn, originalIds('Default'));
  assert.ok(dmn.length > 1);
  assert.equal((await state()).selected, initialSelected);
  await capture('desktop-name-candidates');
  await page.locator('#search').fill('默认模式网络');
  assert.deepEqual(await idsSorted(), dmn);
  assert.equal((await state()).selected, initialSelected);
  check('network synonyms produce the same multiple candidates without auto-selection', { candidate_ids: dmn });

  await page.locator('#search').fill('somatomoter');
  assert.deepEqual(await idsSorted(), originalIds('SomMot'));
  assert.equal((await state()).selected, initialSelected);
  check('small English spelling error returns only the intended network parcels');

  await page.locator('#search').fill('左 默认模式网络');
  assert.deepEqual(await idsSorted(), originalIds('Default', 'LH'));
  await page.locator('#hemisphere').selectOption('right');
  assert.deepEqual(await idsSorted(), []);
  await page.locator('#hemisphere').selectOption('all');
  await page.locator('#search').fill('left visual 1');
  assert.deepEqual(await idsSorted(), [1]);
  check('explicit hemisphere and parcel number constrain candidates rather than matching 1 to 10');

  await page.locator('#search').fill('海马');
  assert.deepEqual(await idsSorted(), []);
  assert.equal((await state()).selected, initialSelected);
  assert.match(await page.locator('#regionList').textContent(), /没有|未找到|无匹配/);
  check('unsupported anatomy query stays empty and does not invent a mask');

  await page.locator('#search').fill('眶额');
  assert.deepEqual(await idsSorted(), [31, 79]);
  assert.equal((await state()).selected, initialSelected);
  check('component query returns existing OFC-related parcels without auto-selection', { candidate_ids: [31, 79] });

  await page.locator('#search').fill('15');
  assert.deepEqual(await idsSorted(), [15]);
  await page.locator('.region-row[data-id="15"]').click();
  assert.equal(await page.locator('#sidebar').isVisible(), false);
  const confirmed = await verifyLinkedSelection(15);
  check('confirming a name selects the matching mesh and linked slice label', { selected: 15, world: confirmed.world });

  await page.locator('#clearSelection').click();
  const canvas = page.locator('#scene canvas');
  const box = await canvas.boundingBox();
  assert.ok(box);
  let positionState;
  for (const [x, y] of [
    [.48, .5], [.4, .5], [.55, .45], [.5, .6], [.45, .4], [.55, .6],
    [.42, .44], [.52, .35], [.6, .52], [.42, .62], [.5, .45], [.46, .55],
  ]) {
    await closePicker();
    await canvas.click({ position: { x: box.width * x, y: box.height * y } });
    const candidateState = await state();
    if (candidateState.pickerMode === 'position' && candidateState.selected !== null
        && candidateState.rawPickWorld?.length === 3 && candidateState.candidateIds?.length > 1) {
      positionState = candidateState;
      break;
    }
  }
  assert.ok(positionState, 'A real model click must offer a hit parcel and at least one nearby parcel in the tested locations.');
  assert.equal(await page.locator('#sidebar').isVisible(), true);
  assert.equal(await page.locator('#positionMode').getAttribute('aria-pressed'), 'true');
  assert.equal(positionState.candidateIds[0], positionState.selected);
  const positionText = await page.locator('#regionList').textContent();
  assert.match(positionText, /点击|命中|当前/);
  assert.match(positionText, /附近|邻近/);
  await capture('desktop-position-candidates');
  const alternativeId = positionState.candidateIds.find(id => id !== positionState.selected);
  await page.locator(`.region-row[data-id="${alternativeId}"]`).click();
  assert.equal(await page.locator('#sidebar').isVisible(), false);
  const alternative = await verifyLinkedSelection(alternativeId);
  check('model click exposes distinct hit and nearby candidates; confirming a nearby candidate updates mesh and slices', {
    hit_id: positionState.selected,
    raw_pick_world: positionState.rawPickWorld,
    candidate_ids: positionState.candidateIds,
    confirmed_id: alternativeId,
    linked_world: alternative.world,
  });

  await page.locator('#relatedRegions').click();
  assert.equal((await state()).pickerMode, 'position');
  assert.equal(await page.locator('#sidebar').isVisible(), true);
  await namePicker();
  assert.equal((await state()).selected, alternativeId);
  check('both entry controls preserve the current selection while changing picker mode');

  await page.locator('#labelsButton').click();
  const fixture = 'id,name,name_zh,name_en,color,aliases\n15,7Networks_LH_SomMot_6,自定义测试脑区,Custom test region,#749e94,检索别名甲|Example cortical alias\n';
  await page.locator('#labelOnlyFile').setInputFiles({
    name: 'aliases-fixture.csv', mimeType: 'text/csv', buffer: Buffer.from(fixture, 'utf8'),
  });
  await page.waitForFunction(() => document.getElementById('labelMatch').textContent === '1/100');
  await namePicker();
  const beforeAlias = (await state()).selected;
  await page.locator('#search').fill('检索别名甲');
  assert.deepEqual(await idsSorted(), [15]);
  assert.equal((await state()).selected, beforeAlias);
  await page.locator('.region-row[data-id="15"]').click();
  await verifyLinkedSelection(15);
  const labelExport = await exported('exportLabels');
  const exportedText = labelExport.bytes.toString('utf8');
  assert.match(exportedText.split(/\r?\n/)[0], /aliases/);
  const exportedLabels = parseLabels(exportedText);
  assert.deepEqual(exportedLabels.get(15).aliases, ['检索别名甲', 'Example cortical alias']);
  await writeFile(resolve(outputRoot, 'name-match-exported-labels.csv'), labelExport.bytes);
  check('explicit imported aliases match, require confirmation, and survive CSV export and parse');

  await closePicker();
  await page.locator('#importButton').click();
  await page.locator('#demoButton').click();
  await page.waitForFunction(() => window.brainDebug.state.selected === null
    && window.brainDebug.state.rawPickWorld === null
    && document.getElementById('labelMatch').textContent === '100/100', {}, { timeout: 120000 });
  await ready();
  snapshot = await state();
  assert.equal(snapshot.selected, null);
  assert.equal(snapshot.pickerMode, 'search');
  assert.equal(snapshot.rawPickWorld, null);
  assert.equal(snapshot.catalogSize, 100);
  await namePicker();
  await page.locator('#search').fill('检索别名甲');
  assert.deepEqual(await idsSorted(), []);
  await page.locator('#positionMode').click();
  assert.equal((await state()).pickerMode, 'position');
  assert.deepEqual((await state()).candidateIds, []);
  assert.equal(await page.locator('.region-row').count(), 0);
  check('reloading the atlas clears custom aliases, selection, and stale position candidates');

  for (const [width, height] of [[1440, 960], [768, 1024], [390, 844]]) {
    await closePicker();
    await page.setViewportSize({ width, height });
    await namePicker();
    await page.locator('#search').fill('DMN');
    await settle();
    const overflow = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth > innerWidth,
      drawer: document.getElementById('sidebar').scrollWidth > document.getElementById('sidebar').clientWidth,
    }));
    assert.deepEqual(overflow, { page: false, drawer: false }, `Unexpected overflow at ${width}px`);
    assert.deepEqual(await idsSorted(), dmn);
    await capture(`${width === 390 ? 'mobile' : width === 768 ? 'tablet' : 'desktop'}-name-layout`);
    check(`candidate drawer fits ${width}px viewport`, { width, height });
  }
  assert.deepEqual(report.page_errors, []);
  assert.deepEqual(report.successful_http_responses, []);
  check('no page errors or successful HTTP/HTTPS requests during the offline workflow');
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.failure = { message: error.message, stack: error.stack };
  if (page) {
    try {
      await page.screenshot({ path: resolve(outputRoot, 'name-match-failure.png'), fullPage: true });
      report.failure.state = await page.evaluate(() => window.brainDebug?.state);
    } catch { /* Preserve the original failure even if the page is already closed. */ }
  }
  throw error;
} finally {
  report.finished_at_utc = new Date().toISOString();
  await writeFile(resolve(outputRoot, 'name-match-check.json'), JSON.stringify(report, null, 2));
  await browser.close();
}
