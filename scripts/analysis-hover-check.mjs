import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const source = resolve(import.meta.dirname, '..');
const entry = resolve(source, '../3D_brain.html');
const out = resolve(source, 'test-results/roi-analysis-20261103');
const before = process.argv.includes('--before');
await mkdir(out, { recursive: true });
const functional = JSON.parse(await readFile(resolve(source, 'public/analysis/functional-associations.json'), 'utf8'));
const networks = JSON.parse(await readFile(resolve(source, 'public/analysis/network-overlap.json'), 'utf8'));
const report = { passed: false, html_sha256: createHash('sha256').update(await readFile(entry)).digest('hex'),
  started_at_utc: new Date().toISOString(), checks: [], screenshots: [], page_errors: [], blocked_requests: [],
  scope: 'Offline actual-browser interactions and data/display agreement, not validation of true brain functions.' };
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true, args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });
let page;
const check = (name, detail = {}) => { report.checks.push({ name, passed: true, ...detail }); console.log('PASS', name); };
try {
  page = await browser.newPage({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 1 });
  page.on('pageerror', e => report.page_errors.push(e.message));
  await page.route(/^https?:\/\//, route => { report.blocked_requests.push(route.request().url()); return route.abort(); });
  await page.goto(pathToFileURL(entry).href);
  const ready = () => page.waitForFunction(() => document.body.dataset.ready === 'true' && !window.brainDebug.state.smoothingBusy, {}, { timeout: 120000 });
  await ready();
  const capture = async name => { await page.evaluate(() => document.fonts.ready); const path = resolve(out, name + '.png'); await page.screenshot({ path, fullPage: true }); report.screenshots.push(path); };
  if (before) {
    await capture('before'); report.passed = report.page_errors.length === 0;
    await writeFile(resolve(out, 'before.json'), JSON.stringify(report, null, 2));
  } else {
    assert.equal(await page.locator('#networkScheme').inputValue(), 'yeo7');
    assert.equal(await page.locator('#hoverLabel').isVisible(), false);
    check('Default Yeo7; no permanent card on the clean canvas');
    const select = async id => {
      if (!await page.locator('#sidebar').isVisible()) await page.locator('#mobileList').click();
      await page.locator(`.region-row[data-id="${id}"]`).click();
      assert.equal(await page.evaluate(() => window.brainDebug.state.selected), id);
    };
    const closeDetails = async () => { if (await page.locator('#regionDialog').isVisible()) await page.locator('#regionDialog form button').click(); };
    const settings = async () => { if (!await page.locator('#displaySettings').evaluate(el => el.matches(':popover-open'))) await page.locator('#settingsButton').click(); };
    const scan = async wanted => {
      await page.mouse.move(1, 1); await page.waitForTimeout(180);
      return page.evaluate(wanted => {
        const s = window.brainDebug.scene, r = s.renderer.domElement.getBoundingClientRect();
        const targets = wanted ? new Set(wanted) : null;
        for (let y = 14; y < r.height - 14; y += 13) for (let x = 14; x < r.width - 14; x += 13) {
          const hit = s._pick({ clientX: r.left + x, clientY: r.top + y });
          if (hit?.id && (!targets || targets.has(hit.id))) return { x: r.left + x, y: r.top + y, id: hit.id };
        }
        return null;
      }, wanted);
    };
    const hover = async point => {
      assert.ok(point, 'A visible mesh point must be found');
      await page.mouse.move(point.x, point.y);
      await page.waitForFunction(id => !document.getElementById('hoverLabel').hidden && document.getElementById('hoverLabel').dataset.regionId === String(id), point.id);
    };
    const assertRows = async (selector, expected) => {
      const actual = await page.locator(selector + ' .analysis-network-row').evaluateAll(rows => rows.map(r => ({ id: Number(r.dataset.networkId), fraction: Number(r.dataset.fraction), text: r.textContent })));
      assert.equal(actual.length, expected.length);
      for (const row of actual) { assert.ok(row.fraction > 0); const truth = expected.find(r => Number(r.id) === row.id); assert.ok(truth); assert.ok(Math.abs(row.fraction - truth.fraction) < 1e-12); assert.ok(!/(?:^|\s)0%/.test(row.text)); }
      return actual;
    };
    const key5 = Object.keys(functional.regions).find(k => functional.regions[k].label_id === 5);
    const expectedTop = functional.regions[key5].rankings.filter(r => r.z_association_raw > 0 && r.q_association_bh < .05 && r.q_fisher_bh < .05).slice(0, 3).map(r => r.name_zh);
    await select(5); await settings(); await page.locator('#isolate').check(); await page.keyboard.press('Escape');
    const p5 = await scan([5]); await hover(p5);
    assert.deepEqual(await page.locator('#hoverLabel .analysis-functions li').allTextContents(), expectedTop);
    assert.match(await page.locator('#hoverLabel .analysis-center').textContent(), /MNI中心.*-5\.4, -92\.1, -2\.6/);
    await assertRows('#hoverLabel', networks.atlases.volume.regions[key5].networks.yeo7.overlaps);
    assert.ok(!(await page.locator('#hoverLabel').textContent()).includes('未覆盖'));
    check('Real mesh hover shows actual label5 functions, MNI centroid and only positive Yeo7 coverage');
    await page.keyboard.press('Escape'); assert.equal(await page.locator('#hoverLabel').isVisible(), false);
    await page.mouse.move(p5.x + 1, p5.y + 1); await page.waitForTimeout(65); await page.mouse.move(p5.x, p5.y); await hover(p5);
    check('Hover recovers on the same parcel after Escape');
    await page.mouse.down(); assert.equal(await page.locator('#hoverLabel').isVisible(), false); await page.mouse.move(p5.x + 18, p5.y + 8); await page.mouse.up();
    check('Dragging hides the card without blocking model rotation');
    await page.locator('#networkScheme').selectOption('yeo17');
    const p17 = await scan([5]); await hover(p17);
    const expected17 = networks.atlases.volume.regions[key5].networks.yeo17.overlaps;
    assert.ok(expected17.length > 1); await assertRows('#hoverLabel', expected17);
    check('Yeo17 uses its own precomputed multi-network fractions');
    await page.locator('#hoverLabel button').click();
    assert.equal(await page.locator('#regionDialog').isVisible(), true);
    assert.equal(await page.locator('#functionRankingTable tbody tr').count(), 41);
    await assertRows('#regionAnalysis', expected17);
    assert.match(await page.locator('#regionAnalysis').textContent(), /参照未覆盖/);
    await page.locator('#regionAnalysis .analysis-evidence summary').click();
    assert.ok(await page.locator('#regionAnalysis .analysis-evidence a').count() > 0);
    for (const href of await page.locator('#regionAnalysis .analysis-evidence a').evaluateAll(a => a.map(n => n.href))) assert.ok(/^https:\/\//.test(href));
    check('Card details are actionable; full statistics, evidence examples and uncovered fraction remain in details');
    await closeDetails();
    await settings(); await page.locator('.analysis-filter-details summary').click();
    await page.locator('#networkFilters button', { hasText: '清空' }).click();
    await page.locator(`#networkFilters input[value="${expected17[0].id}"]`).check(); await page.keyboard.press('Escape');
    await hover(await scan([5])); await assertRows('#hoverLabel', [expected17[0]]);
    check('Selecting a network filters rows while retaining the original whole-ROI denominator');
    await settings(); await page.locator('#networkFilters button', { hasText: '全选' }).click(); await page.locator('#isolate').uncheck(); await page.keyboard.press('Escape');
    await page.locator('#resetView').click(); await page.locator('#clearSelection').click();
    const multiIds = Object.entries(networks.atlases.volume.regions).filter(([k, r]) => r.networks.yeo17.overlaps.length > 1 && functional.regions[k].rankings.some(t => t.positive_q_below_alpha_both_tests)).map(([, r]) => r.label_id);
    await hover(await scan(multiIds)); await capture('hover-yeo17');
    await page.locator('#networkScheme').selectOption('yeo7'); await hover(await scan()); await capture('hover-yeo7');
    const empty = Object.values(functional.regions).find(r => !r.rankings.some(t => t.positive_q_below_alpha_both_tests));
    await select(empty.label_id); await page.locator('#regionDetails').click();
    assert.match(await page.locator('#regionAnalysis').textContent(), /暂无通过校正的正向关联/);
    assert.equal(await page.locator('#regionAnalysis .analysis-functions li').count(), 0); await closeDetails();
    check('A parcel without corrected positive terms displays the true empty state');
    await page.locator('#nativeMode').click(); await ready();
    await page.waitForFunction(() => window.brainDebug.state.mode === 'surface');
    const nativePoint = await scan(); await hover(nativePoint);
    assert.match(await page.locator('#hoverLabel').textContent(), /配套体积ROI/);
    assert.match(await page.locator('#hoverLabel .analysis-center').textContent(), /模板中心/);
    assert.ok(!(await page.locator('#hoverLabel .analysis-center').textContent()).includes('MNI'));
    const nativeKey = await page.evaluate(id => window.brainDebug.scene.nativeLayer.labels.get(id).name, nativePoint.id);
    await assertRows('#hoverLabel', networks.atlases.fsLR32k.regions[nativeKey].networks.yeo7.overlaps);
    await capture('surface-hover');
    check('Native fsLR hover uses actual area coverage and template coordinates, with paired-volume functional provenance');
    await page.locator('#importButton').click(); await page.locator('#nativeTemplate').selectOption('fsaverage5'); await page.locator('#nativeDemo').click();
    await page.waitForFunction(() => document.body.dataset.ready === 'true' && window.brainDebug.state.native?.templateId === 'fsaverage5', {}, { timeout: 120000 });
    assert.equal(await page.evaluate(() => window.brainDebug.state.native.templateId), 'fsaverage5');
    const avgPoint = await scan(); await hover(avgPoint);
    const avgKey = await page.evaluate(id => window.brainDebug.scene.nativeLayer.labels.get(id).name, avgPoint.id);
    await assertRows('#hoverLabel', networks.atlases.fsaverage5.regions[avgKey].networks.yeo7.overlaps);
    check('Built-in fsaverage5 example is reachable and uses its own area coverage');
    await page.locator('#volumeMode').click(); await ready(); await select(5);
    await page.setViewportSize({ width: 390, height: 844 }); await page.mouse.move(1, 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.locator('#regionDetails').click();
    assert.deepEqual(await page.locator('#regionAnalysis .analysis-functions li').allTextContents(), expectedTop);
    await capture('mobile-details'); await closeDetails();
    check('Mobile layout has no page overflow and exposes the same facts without hover');
    await page.setViewportSize({ width: 1440, height: 960 });
    await page.locator('#importButton').click();
    await page.locator('#atlasFile').setInputFiles(resolve(source, 'public/demo/Schaefer100_2mm.nii.gz'));
    await page.locator('#loadFiles').click();
    await page.waitForFunction(() => document.body.dataset.ready === 'true' && window.brainDebug.state.source === 'user', {}, { timeout: 120000 });
    assert.equal(await page.evaluate(() => window.brainDebug.state.source), 'user');
    await select(5); await page.locator('#regionDetails').click();
    await page.waitForFunction(() => window.brainDebug.state.customAnalysis.status === 'space-required');
    assert.match(await page.locator('#regionAnalysis').textContent(), /MNI152空间后可自动分析/);
    assert.equal(await page.locator('#regionAnalysis .analysis-table').count(), 0);
    check('Even a user-imported atlas with matching numeric IDs does not silently receive built-in analyses');
    assert.deepEqual(report.page_errors, []); assert.deepEqual(report.blocked_requests, []);
    report.passed = true;
    await writeFile(resolve(out, 'browser-validation.json'), JSON.stringify(report, null, 2));
  }
} catch (error) {
  report.failure = { message: error.message, stack: error.stack };
  if (page) { try { await page.screenshot({ path: resolve(out, 'failure.png'), fullPage: true }); report.state = await page.evaluate(() => window.brainDebug?.state); } catch {} }
  await writeFile(resolve(out, before ? 'before-failure.json' : 'browser-validation.json'), JSON.stringify(report, null, 2));
  throw error;
} finally { await browser.close(); }
