// Run after checking available physical memory and Windows commit headroom.
// The built offline entry is exercised in one browser and one page.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { probe, layout, app, colourShare } from '../../references/taste-20261105/scripts/lib/probe.mjs';
import { judge, judgeLayout, judgeApp, APP_SKIP } from '../../references/taste-20261105/scripts/lib/rules.mjs';
import { VIEW_AXES } from '../src/orientation-gizmo.js';

const source = resolve(import.meta.dirname, '..');
const out = resolve(process.env.BRAIN_CHECK_OUT || resolve(source, 'test-results/m1-20261124'));
const html = resolve(source, 'index.html');
const atlasNetworks = JSON.parse(await readFile(resolve(source, 'public/analysis/network-overlap.json')));
const report = {
  date: new Date().toISOString(), html_sha256: createHash('sha256').update(await readFile(html)).digest('hex'),
  viewport: [], checks: [], findings: [], errors: [], images: [], passed: false
};
await mkdir(out, { recursive: true });
let browser, page;
const pass = name => { report.checks.push(name); console.log('PASS ' + name); };
const at = id => page.locator('#' + id);
const state = () => page.evaluate(() => brainDebug.state);
const inspector = () => state().then(value => value.inspector);
const nextFrame = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
const ready = () => page.waitForFunction(() => document.body.dataset.ready === 'true' && !brainDebug.state.smoothingBusy, null, { timeout: 120000 });
async function shot(name) {
  const file = name + '.png';
  const bytes = await page.screenshot({ path: resolve(out, file), animations: 'disabled' });
  report.images.push(file);
  return bytes;
}
async function size(width, height) {
  await page.setViewportSize({ width, height });
  await page.evaluate(() => scrollTo(0, 0));
  await nextFrame();
}
async function nameSelect(id) {
  await at('mobileList').click();
  await at('search').fill(String(id));
  await page.locator(`.region-row[data-id="${id}"]`).click();
  assert.equal((await state()).selected, id);
  assert.equal(await at('profileSelection').isVisible(), true);
}
async function settings(section) {
  if (!await at('displaySettings').evaluate(element => element.matches(':popover-open'))) await at('settingsButton').click();
  if (section && !await at(section).evaluate(element => element.open)) await at(section).locator(':scope > summary').click();
}
const closeSettings = () => at('displaySettings').getByRole('button', { name: '关闭显示设置', exact: true }).click();
async function align(view) {
  await at('orientationGizmo').locator(`[data-view="${view}"]`).click();
  await page.waitForFunction(({ view, direction }) => {
    const scene = brainDebug.scene;
    return !scene._viewMotion && scene.camera.position.clone().sub(scene.controls.target).normalize()
      .dot({ x: direction[0], y: direction[1], z: direction[2] }) > .99999 &&
      document.querySelector(`#orientationGizmo [data-view="${view}"]`).getAttribute('aria-pressed') === 'true';
  }, { view, direction: VIEW_AXES[view] });
}
async function hit() {
  return page.evaluate(() => {
    const scene = brainDebug.scene, box = scene.renderer.domElement.getBoundingClientRect();
    for (const x of [.46, .34, .60, .27, .68, .52]) for (const y of [.43, .33, .56, .62]) {
      const clientX = box.left + box.width * x, clientY = box.top + box.height * y;
      if (document.elementFromPoint(clientX, clientY) !== scene.renderer.domElement) continue;
      const found = scene._pick({ clientX, clientY });
      if (found) return { x: clientX, y: clientY, id: found.id, point: found.point.toArray() };
    }
    return null;
  });
}
async function examine(width, height, image) {
  const buttons = await page.evaluate(() => {
    const ids = ['mobileList', 'exportButton', 'importButton', 'volumeMode', 'nativeMode', 'networkScheme', 'resetView', 'settingsButton', 'profileTab'];
    return ids.map(id => {
      const element = document.getElementById(id), box = element.getBoundingClientRect();
      const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return { id, clickable: element.contains(top) && box.left >= 0 && box.right <= innerWidth };
    });
  });
  assert.ok(buttons.every(button => button.clickable), JSON.stringify(buttons));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const frame = await page.evaluate(() => {
    const box = id => document.getElementById(id).getBoundingClientRect().toJSON();
    return { scene: box('scene'), inspector: box('regionInspector') };
  });
  assert.ok(width >= 961 ? frame.scene.right < frame.inspector.left : frame.scene.bottom < frame.inspector.top);
  if (width < 700) {
    assert.ok(frame.inspector.height / height >= .30 && frame.inspector.height / height <= .35);
    assert.ok(frame.scene.height >= 184 && frame.scene.bottom < height);
    assert.ok(frame.inspector.bottom >= height - 30 && frame.inspector.bottom <= height + 1);
  }
  const png = await shot(image);
  const metrics = await page.evaluate(probe), lay = await page.evaluate(layout), appMetrics = await page.evaluate(app);
  appMetrics.colourShare = await page.evaluate(colourShare, 'data:image/png;base64,' + png.toString('base64'));
  const options = { width, allow: [] };
  const findings = [...judge(metrics, options), ...judgeLayout(lay, options)]
    .filter(item => !APP_SKIP.has(item.id) && item.id !== 'no-title' && item.id !== 'small-title');
  findings.push(...judgeApp(appMetrics, metrics, options));
  report.findings.push(...findings.map(item => ({ ...item, width })));
  report.viewport.push({ width, height, frame, buttons, colourShare: appMetrics.colourShare });
}

async function touchSwipe(cdp, start, end) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
  for (let i = 1; i <= 5; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove',
      touchPoints: [{ x: start.x + (end.x - start.x) * i / 5, y: start.y + (end.y - start.y) * i / 5 }] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

try {
  browser = await chromium.launch({
    executablePath: process.env.BRAIN_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--renderer-process-limit=1']
  });
  report.browser = browser.version();
  page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => report.errors.push(error.message));
  page.on('crash', () => report.errors.push('Browser page crashed'));
  page.on('console', message => { if (message.type() === 'error') report.errors.push(message.text()); });
  await page.route(/^https?:\/\//, route => {
    report.errors.push('Unexpected request: ' + route.request().url());
    return route.abort();
  });
  await page.goto(pathToFileURL(html).href);
  await ready();
  await page.evaluate(() => document.fonts.ready);
  assert.equal((await state()).regions, 100);
  assert.equal(await at('profileSelection').isVisible(), false);
  assert.deepEqual(await page.evaluate(() => {
    const scene = brainDebug.scene;
    return [scene.options.colorStyle, scene.regions.get(5).material.color.getHexString(),
      [...scene.regions.values()].some(mesh => mesh.geometry.getAttribute('concavity').array.some(value => value > 0))];
  }), ['ivory', 'eceee9', true]);
  pass('Offline Schaefer atlas, ivory material and display-only concavity');
  await examine(1440, 900, 'desktop-overview');
  const ratios = await page.locator('.slice canvas').evaluateAll(elements => elements.map(element => {
    const box = element.getBoundingClientRect();
    return Math.abs((box.width / box.height) / (element.width / element.height) - 1);
  }));
  assert.ok(ratios.every(ratio => ratio < .025), JSON.stringify(ratios));
  const target = await hit();
  assert.ok(target, 'Find a raycast hit on the real volume');
  await page.mouse.move(target.x, target.y);
  await page.waitForFunction(id => brainDebug.scene.hovered === id, target.id);
  assert.equal((await state()).selected, null);
  assert.equal(await at('profileSelection').isVisible(), false);
  await page.mouse.click(target.x, target.y);
  assert.equal((await state()).selected, target.id);
  assert.equal((await inspector()).tab, 'profile');
  await at('closeInspector').click();
  assert.equal((await state()).selected, target.id);
  await at('openInspector').click();
  await at('relatedRegions').click();
  assert.equal((await state()).pickerMode, 'position');
  await page.keyboard.press('Escape');
  assert.equal(await at('profileSelection').isVisible(), true);
  pass('Actual model picking, hover feedback, manual position candidates and profile dismissal');

  await nameSelect(5);
  const originalOBJ = await page.evaluate(() => brainDebug.scene.exportSelected());
  const initial = (await state()).world;
  await at('regionDetails').click();
  assert.equal(await page.locator('#functionRankingTable tbody tr').count(), 41);
  assert.match(await at('regionAnalysis').textContent(), /-5\.4, -92\.1, -2\.6/);
  const volume = await at('regionVolume').textContent();
  await at('regionDialog').getByRole('button', { name: '关闭脑区详情' }).click();
  for (const view of Object.keys(VIEW_AXES)) await align(view);
  await align('back');
  await at('networkScheme').selectOption('yeo17');
  assert.ok(await page.locator('#regionSummary [data-network-id]').count() > 1);
  await at('networkScheme').selectOption('yeo7');
  await shot('desktop-profile');

  await settings();
  await at('backgroundPreset').selectOption('dark');
  assert.equal((await state()).background.color, '#151a1f');
  await at('backgroundPreset').selectOption('light');
  const colors = () => page.evaluate(() => {
    const scene = brainDebug.scene;
    return [scene.regions.get(5).material.color.getHexString(), scene.regions.get(6).material.color.getHexString(), scene.colors.get(6).getHexString()];
  });
  await at('colorStyle').selectOption('soft');
  const soft = await colors();
  assert.notEqual(soft[1], soft[2]);
  await at('colorStyle').selectOption('atlas');
  const originalColors = await colors();
  assert.equal(originalColors[0], '0f6c78');
  assert.equal(originalColors[1], originalColors[2]);
  await at('colorStyle').selectOption('ivory');
  assert.equal(await at('colorStyle').locator('[value="function"]').count(), 1);
  await settings('geometrySettings');
  await at('depthReveal').check();
  assert.deepEqual(await page.evaluate(() => [brainDebug.scene.regions.get(5).material.opacity, brainDebug.scene.regions.get(6).material.opacity]), [1, .18]);
  await at('isolate').check();
  assert.equal(await page.evaluate(() => brainDebug.scene.regions.get(6).visible), false);
  await at('isolate').uncheck();
  await at('depthReveal').uncheck();
  await at('flipFaces').check();
  assert.notEqual(await page.evaluate(() => brainDebug.scene.exportSelected()), originalOBJ);
  await at('flipFaces').uncheck();
  await closeSettings();
  assert.equal(await page.evaluate(() => brainDebug.scene.exportSelected()), originalOBJ);
  assert.equal(await at('regionVolume').textContent(), volume);
  assert.deepEqual((await state()).world, initial);
  pass('Color styles, camera axes, background and depth reveal preserve source coordinates, volume and OBJ');

  await settings('networkDisplaySettings');
  const firstNetwork = String(atlasNetworks.references.yeo7.networks[0].id);
  await at('highlightNetwork').selectOption(firstNetwork);
  const ids = await page.evaluate(() => [...brainDebug.scene.networkRegions].sort((a, b) => a - b));
  const expected = Object.values(atlasNetworks.atlases.volume.regions)
    .filter(region => region.networks.yeo7.overlaps.some(row => String(row.id) === firstNetwork && row.fraction > 0))
    .map(region => region.label_id).sort((a, b) => a - b);
  assert.ok(ids.length > 0);
  assert.deepEqual(ids, expected);
  await at('highlightNetwork').selectOption('');
  await closeSettings();
  pass('Network highlight matches actual nonzero Yeo coverage');

  await at('toggleHemisphereSplit').click();
  assert.ok((await state()).hemispheres.effectiveGap > 0);
  await at('toggleHemisphereSplit').click();
  await at('mobileList').click();
  await page.locator('[data-language="en"]').click();
  assert.match(await at('selectedName').textContent(), /Left/);
  await page.locator('[data-language="zh"]').click();
  await page.keyboard.press('Escape');
  await at('slicesTab').click();
  const beforeSlice = (await state()).world;
  const slider = page.locator('.slice input').first();
  await slider.press('ArrowRight');
  assert.notDeepEqual((await state()).world, beforeSlice);
  await at('profileTab').click();
  await at('clearSelection').click();
  await at('slicesTab').click();
  await at('resetView').click();
  pass('Hemisphere separation, name language switch and slice tab retained');

  for (const [width, height, image] of [[768, 1024, 'tablet'], [390, 844, 'phone-overview'], [320, 740, 'phone-320']]) {
    await size(width, height);
    await examine(width, height, image);
    pass(`Canvas, usable controls and docked panel at ${width}px`);
  }
  await size(390, 844);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
  await nameSelect(5);
  await align('back');
  await shot('phone-profile');
  const canvas = await at('scene').boundingBox();
  const rotation = await page.evaluate(() => brainDebug.scene.camera.quaternion.toArray());
  await touchSwipe(cdp, { x: canvas.x + 55, y: canvas.y + 100 }, { x: canvas.x + 130, y: canvas.y + 125 });
  await nextFrame();
  assert.notDeepEqual(await page.evaluate(() => brainDebug.scene.camera.quaternion.toArray()), rotation);
  await align('back');
  const expand = await at('expandInspector').boundingBox();
  await touchSwipe(cdp, { x: expand.x + expand.width / 2, y: expand.y + 20 }, { x: expand.x + expand.width / 2, y: expand.y - 46 });
  assert.equal((await inspector()).expanded, true);
  await at('regionSummary').locator('.analysis-evidence summary').scrollIntoViewIfNeeded();
  await at('regionSummary').locator('.analysis-evidence summary').click();
  assert.ok(await page.locator('#regionSummary .analysis-evidence a').count() > 0);
  await shot('phone-expanded');
  await at('expandInspector').click();
  assert.equal((await inspector()).expanded, false);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  pass('Mobile swipe rotates model and expands the bottom sheet to real supporting articles');

  await size(1440, 900);
  await settings('volumeViews');
  await at('surfaceTab').click();
  assert.ok(await at('useBuiltinSurface').isVisible());
  await at('externalSurfaceImport').evaluate(element => element.open = true);
  await at('surfaceFile').setInputFiles({ name: 'region-5.obj', mimeType: 'text/plain', buffer: Buffer.from(originalOBJ) });
  await at('loadSurface').click();
  await at('surfaceDialog').waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => brainDebug.scene.surfaceVisible), true);
  await settings('volumeViews');
  await at('roiTab').click();
  assert.equal(await page.evaluate(() => brainDebug.scene.surfaceVisible), false);
  await at('nativeMode').click();
  await page.waitForFunction(() => brainDebug.state.mode === 'surface' && brainDebug.state.ready);
  assert.equal(await at('slicesTab').isVisible(), false);
  assert.ok(await page.evaluate(() => brainDebug.scene.nativeLayer.data.concavity.some(value => value > 0)));
  await nameSelect(5);
  assert.match(await at('regionSummary').textContent(), /模板中心/);
  await at('toggleHemisphereSplit').click();
  assert.ok((await state()).hemispheres.effectiveGap > 0);
  await shot('desktop-surface');
  await at('toggleHemisphereSplit').click();
  await at('volumeMode').click();
  await ready();
  pass('External surface imports, native template colors and hemisphere controls');

  await at('importButton').click();
  await at('analysisBundleImport').locator('summary').click();
  await at('analysisBundleFile').setInputFiles(resolve(source, 'test-results/custom-analysis-20261103/saved.brainatlas.zip'));
  await at('loadAnalysisBundle').click();
  await ready();
  await page.waitForFunction(() => brainDebug.state.source === 'user' && brainDebug.state.customAnalysis.hasResult);
  await nameSelect(502);
  assert.equal(await at('exportAnalysisBundle').isEnabled(), true);
  const result = await at('regionSummary').textContent();
  assert.match(result, /MNI中心/);
  await at('regionDetails').click();
  assert.equal(await page.locator('#functionRankingTable tbody tr').count(), 41);
  pass('Validated existing MNI study result bundle opens offline and populates the profile');

  assert.deepEqual(report.errors, []);
  assert.ok(!report.findings.some(item => item.level === 'FAIL'), JSON.stringify(report.findings));
  report.passed = true;
} catch (error) {
  report.failure = { message: error.message, stack: error.stack };
  throw error;
} finally {
  await browser?.close();
  await writeFile(resolve(out, 'browser-validation.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ passed: report.passed, checks: report.checks.length, findings: report.findings, errors: report.errors }));
}
