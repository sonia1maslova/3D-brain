// Run after checking physical memory and Windows commit headroom.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { heatColor } from '../src/function-heatmap.js';
import { probe, layout, app, colourShare } from '../../references/taste-20261105/scripts/lib/probe.mjs';
import { judge, judgeLayout, judgeApp, APP_SKIP } from '../../references/taste-20261105/scripts/lib/rules.mjs';

const root = resolve(import.meta.dirname, '..');
const out = resolve(process.env.BRAIN_CHECK_OUT || resolve(root, 'test-results/m2-20261124'));
const html = resolve(root, 'index.html');
const data = JSON.parse(await readFile(resolve(root, 'public/analysis/functional-associations.json')));
const visual = 'trm_4a3fd79d0b4b5', sustained = 'trm_4a3fd79d0b311';
const expectedVisual = Object.values(data.regions).flatMap(region => {
  const term = region.rankings.find(row => row.concept_id === visual);
  return term?.z_association_raw > 0 && term.q_association_bh < .05 && term.q_fisher_bh < .05
    ? [{ id: region.label_id, z: term.z_association_raw }] : [];
}).sort((a, b) => b.z - a.z || a.id - b.id);
const report = { passed: false, checks: [], images: [], findings: [], errors: [],
  html_sha256: createHash('sha256').update(await readFile(html)).digest('hex') };
await mkdir(out, { recursive: true });
let browser, page;
const at = id => page.locator('#' + id);
const state = () => page.evaluate(() => brainDebug.state);
const ready = () => page.waitForFunction(() => document.body.dataset.ready === 'true' && !brainDebug.state.smoothingBusy, null, { timeout: 120000 });
const pass = message => { report.checks.push(message); console.log('PASS ' + message); };
async function frame() {
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
}
async function screenshot(name, inspect = false) {
  await frame();
  const file = name + '.png';
  const png = await page.screenshot({ path: resolve(out, file), animations: 'disabled' });
  report.images.push(file);
  if (!inspect) return;
  const width = page.viewportSize().width, options = { width, allow: [] };
  const metrics = await page.evaluate(probe), design = await page.evaluate(layout), screen = await page.evaluate(app);
  screen.colourShare = await page.evaluate(colourShare, 'data:image/png;base64,' + png.toString('base64'));
  const findings = [...judge(metrics, options), ...judgeLayout(design, options)]
    .filter(row => !APP_SKIP.has(row.id) && row.id !== 'no-title' && row.id !== 'small-title');
  findings.push(...judgeApp(screen, metrics, options));
  report.findings.push(...findings.map(row => ({ ...row, width })));
}
async function showPicker() {
  if (await at('mobileList').getAttribute('aria-expanded') !== 'true') await at('mobileList').click();
}
async function functionChoice(text, id) {
  await showPicker();
  await at('functionMode').click();
  await at('functionSearch').fill(text);
  await at('regionList').locator(`[data-concept-id="${id}"]`).click();
  assert.equal(await at('mobileList').getAttribute('aria-expanded'), 'false');
  assert.equal((await state()).functions.conceptId, id);
  assert.equal((await state()).inspector.tab, 'function');
}
async function typeCoordinate(input) {
  await showPicker();
  await at('searchMode').click();
  await at('search').fill(input);
}
async function locate(input, { enter = true } = {}) {
  await typeCoordinate(input);
  if (enter) await at('search').press('Enter');
  else await at('locateCoordinate').click();
}
async function checkDock(width, height) {
  const dimensions = await page.evaluate(() => {
    const box = id => document.getElementById(id).getBoundingClientRect().toJSON();
    const clickable = ['mobileList','settingsButton','functionResultsTab'].every(id => {
      const element = document.getElementById(id), r = box(id);
      return r.width > 0 && element.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    });
    return { overflow: document.documentElement.scrollWidth > innerWidth, clickable, stage: box('scene'), dock: box('regionInspector') };
  });
  assert.equal(dimensions.overflow, false, JSON.stringify(dimensions));
  assert.equal(dimensions.clickable, true, JSON.stringify(dimensions));
  if (width < 700) {
    assert.ok(dimensions.stage.bottom < dimensions.dock.top);
    assert.ok(dimensions.dock.bottom <= height + 1, JSON.stringify(dimensions));
  }
}

async function checkFourCellsFit() {
  const displayed = await at('regionSummary').locator('.association-table td').evaluateAll(elements => {
    const panel = document.getElementById('profilePanel').getBoundingClientRect();
    return elements.filter(cell => {
      const box = cell.getBoundingClientRect();
      return box.width > 0 && box.left >= panel.left && box.right <= panel.right;
    }).length;
  });
  assert.equal(displayed, 4, 'All four cells fit horizontally in the profile');
}

try {
  browser = await chromium.launch({ executablePath: process.env.BRAIN_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--renderer-process-limit=1'] });
  report.browser = browser.version();
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => report.errors.push(error.message));
  page.on('crash', () => report.errors.push('Browser page crashed'));
  page.on('console', message => { if (message.type() === 'error') report.errors.push(message.text()); });
  await page.route(/^https?:\/\//, route => {
    report.errors.push('Unexpected external request ' + route.request().url());
    return route.abort();
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(pathToFileURL(html).href);
  await ready();
  await page.evaluate(() => document.fonts.ready);
  assert.equal((await state()).source, 'demo');
  await showPicker();
  await at('functionMode').click();
  assert.equal(await at('regionList').locator('.function-option').count(), 41);
  await at('functionSearch').fill('视觉知觉');
  assert.equal(await at('regionList').locator('.function-option').count(), 1);
  await page.keyboard.press('Escape');
  await functionChoice('visual perception', visual);
  assert.deepEqual((await state()).functions.matches, expectedVisual.map(row => row.id));
  assert.equal((await state()).functions.zMax, 19);
  const rows = await at('functionResults').locator('.function-result-row').evaluateAll(elements => elements.map(element => ({
    id: Number(element.dataset.regionId), z: Number(element.dataset.z)
  })));
  assert.deepEqual(rows, expectedVisual);
  assert.deepEqual(await page.evaluate(() => {
    const scene = brainDebug.scene, state = brainDebug.state;
    return [...scene.regions].map(([id, mesh]) => ({ id, color: '#'+mesh.material.color.getHexString(), matched: state.functions.matches.includes(id) }));
  }).then(entries => entries.filter(row => row.matched).sort((a,b) => a.id-b.id).map(row => row.color)),
  [...expectedVisual].sort((a,b) => a.id-b.id).map(row => heatColor(row.z, 19)));
  assert.ok(await page.evaluate(() => [...brainDebug.scene.regions].every(([id, mesh]) =>
    brainDebug.scene.functionColors.has(id) || mesh.material.color.getHexString() === 'eceee9')));
  assert.match(await at('functionLegend').textContent(), /文献统计关联 signed z[\s\S]*非功能概率/);
  await at('orientationGizmo').locator('[data-view=back]').click();
  await screenshot('heatmap-desktop', true);
  pass('41 bilingual concepts and 15 visual-perception hits use the real signed-z ordering and a separate continuous palette');

  await at('functionResults').locator('[data-region-id="5"]').click();
  assert.equal((await state()).selected, 5);
  assert.equal((await state()).inspector.tab, 'profile');
  const quantities = await at('regionSummary').locator('.association-table td').allTextContents();
  assert.deepEqual(quantities.map(value => Number(value.replaceAll(',', ''))), [66, 1429, 411, 16071]);
  await checkFourCellsFit();
  const evidence = at('regionSummary').locator('.analysis-evidence');
  await evidence.locator('summary').click();
  const links = await evidence.locator('a').evaluateAll(elements => elements.map(element => [element.getAttribute('href'), element.rel]));
  const raw = data.regions['7Networks_LH_Vis_5'].rankings.find(row => row.concept_id === visual);
  assert.deepEqual(links, raw.supporting_examples.map(paper => [new URL(paper.url).href, 'noreferrer noopener']));
  assert.equal(await page.evaluate(() => brainDebug.scene.regions.get(5).material.color.getHexString()), heatColor(raw.z_association_raw,19).slice(1));
  await screenshot('heatmap-evidence');
  await at('functionResultsTab').click();
  await functionChoice('sustained attention', sustained);
  assert.match(await at('functionResultStatus').textContent(), /没有脑区/);
  assert.equal((await state()).functions.matches.length, 0);
  await functionChoice('视觉知觉', visual);
  pass('Exact four-cell counts and real evidence links, with honest zero-hit states');

  for (const [width,height] of [[768,1024],[390,844],[320,740]]) {
    await page.setViewportSize({ width,height });
    await frame();
    await checkDock(width,height);
    await screenshot(`heatmap-${width}`, true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await at('functionResults').locator('[data-region-id="5"]').click();
  await at('expandInspector').click();
  await checkFourCellsFit();
  await screenshot('heatmap-evidence-mobile');
  await at('expandInspector').click();
  await at('functionResultsTab').click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await at('nativeMode').click();
  await page.waitForFunction(() => brainDebug.state.mode === 'surface' && brainDebug.state.ready);
  assert.equal((await state()).functions.conceptId, visual);
  assert.equal(await page.evaluate(() => brainDebug.scene.nativeLayer.options.colorStyle), 'function');
  assert.equal((await state()).functions.matches.length, 15);
  await screenshot('heatmap-surface');
  pass('Heatmap remains usable at 768/390/320px and follows the demo surface label mapping');

  await typeCoordinate('-42, 18, 24');
  assert.match(await at('locateCoordinate').textContent(), /切到体素/);
  assert.equal((await state()).mode, 'surface');
  await at('locateCoordinate').click();
  assert.equal((await state()).mode, 'volume');
  assert.deepEqual((await state()).world, [-42, 18, 24]);
  assert.equal((await state()).coordinate.id, 35);
  await at('functionResultsTab').click();
  await at('exitFunctionHeatmap').click();
  assert.equal(await at('functionLegend').isVisible(), false);
  assert.equal(await page.evaluate(() => brainDebug.scene.options.colorStyle), 'ivory');
  assert.equal(await at('coordinateProfile').isVisible(), true);
  assert.match(await at('coordinateHit').textContent(), /命中/);
  assert.equal(await at('coordinateCandidates').locator('button').count(), 1);
  assert.deepEqual(await page.evaluate(() => {
    const marker = brainDebug.scene.coordinateMarker;
    return { position: marker.position.toArray(), visible: marker.visible,
      overlay: marker.children.every(piece => !piece.material.depthTest) };
  }), { position: [-42, 18, 24], visible: true, overlay: true });
  await screenshot('coordinate-desktop');
  await at('slicesTab').click();
  assert.deepEqual(await page.locator('#slices output').allTextContents(), ['z 24.0 mm', 'y 18.0 mm', 'x -42.0 mm']);
  await screenshot('coordinate-slices');
  pass('Surface-to-volume coordinate action, exact XYZ, 3D marker and three slice levels');

  await locate('(-5.25 -91.5 -3.25)');
  assert.deepEqual((await state()).world, [-5.25, -91.5, -3.25]);
  assert.equal((await state()).coordinate.id, 5);
  await typeCoordinate('200, 200, 200');
  await at('search').press('Enter');
  assert.match(await at('coordinateHint').textContent(), /超出/);
  assert.deepEqual((await state()).world, [-5.25, -91.5, -3.25]);
  await at('search').fill('1, 2');
  assert.equal(await at('search').getAttribute('aria-invalid'), 'true');
  assert.equal(await at('locateCoordinate').isDisabled(), true);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  await locate('（－４２，１８，２４）', { enter: false });
  assert.deepEqual((await state()).world, [-42,18,24]);
  await screenshot('coordinate-mobile');
  await at('clearCoordinate').click();
  assert.equal((await state()).coordinate, null);
  await locate('0 0 0');
  assert.equal((await state()).selected, null);
  assert.equal((await state()).coordinate.id, null);
  assert.match(await at('coordinateHit').textContent(), /未命中/);
  pass('Fractional, full-width, malformed, outside-volume and empty-label coordinates');

  await page.setViewportSize({ width: 1440, height: 900 });
  await at('importButton').click();
  await at('atlasFile').setInputFiles(resolve(root,'test-results/custom-analysis-20261103/user-two-rois.nii.gz'));
  await at('loadFiles').click();
  await ready();
  await page.waitForFunction(() => brainDebug.state.source === 'user');
  await typeCoordinate('-42,18,24');
  assert.equal(await at('locateCoordinate').isDisabled(), true);
  assert.match(await at('coordinateHint').textContent(), /MNI152 体素图谱/);
  await at('functionMode').click();
  assert.match(await at('regionList').textContent(), /暂无可用/);
  await page.keyboard.press('Escape');
  await at('importButton').click();
  await at('analysisBundleImport').locator('summary').click();
  await at('analysisBundleFile').setInputFiles(resolve(root,'test-results/custom-analysis-20261103/saved.brainatlas.zip'));
  await at('loadAnalysisBundle').click();
  await ready();
  await page.waitForFunction(() => brainDebug.state.customAnalysis.hasResult);
  await showPicker();
  await at('functionMode').click();
  await at('functionSearch').fill('visual perception');
  assert.equal(await at('regionList').locator(`[data-concept-id="${visual}"]`).count(), 1);
  await at('regionList').locator(`[data-concept-id="${visual}"]`).click();
  assert.deepEqual((await state()).functions.matches, [502]);
  await typeCoordinate('-5.25 -91.5 -3.25');
  assert.equal(await at('locateCoordinate').isEnabled(), true);
  pass('Unknown-space data stays display-only and a validated bundle uses its own functional results');

  assert.deepEqual(report.errors, []);
  assert.ok(!report.findings.some(row => row.level === 'FAIL'), JSON.stringify(report.findings));
  report.passed = true;
} catch (error) {
  report.failure = { message: error.message, stack: error.stack };
  throw error;
} finally {
  await browser?.close();
  await writeFile(resolve(out, 'browser-validation.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ passed: report.passed, checks: report.checks.length, findings: report.findings, errors: report.errors }));
}
