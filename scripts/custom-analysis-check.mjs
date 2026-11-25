import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright-core';
import { zipSync, unzipSync } from 'fflate';
import { encodeNifti, parseNifti } from '../src/volume.js';

const source = resolve(import.meta.dirname, '..'), root = resolve(source, '..');
const out = resolve(source, 'test-results/custom-analysis-20261103');
await mkdir(out, { recursive: true });
const stateFile = JSON.parse(await readFile(resolve(root, 'analysis/custom/service-state.json'), 'utf8'));
const origin = stateFile.url.replace(/\/$/, '');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const input = Buffer.from(await readFile(resolve(root, 'analysis/custom/test-fixtures/relabelled-two-rois.nii.gz')));
// A distinct gzip timestamp gives this run a fresh raw-file identity without
// changing a single label or spatial coordinate in the genuine test atlas.
input.writeUInt32LE(Math.floor(Date.now() / 1000), 4);
await writeFile(resolve(out, 'user-two-rois.nii.gz'), input);
const inputSHA = sha(input);
const labelsCSV = 'id,name,name_zh,name_en,color,aliases\n-7,custom_negative,自定义负编号,Custom negative,#4682b4,negative area\n502,custom_visual,自定义视觉区,Custom visual,#781286,visual test area\n';
const expected = JSON.parse(await readFile(resolve(root, 'analysis/custom/test-fixtures/relabelled-two-rois-analysis.json'), 'utf8'));
const top = expected.functional.regions['label:502'].rankings.filter(r => r.z_association_raw > 0 && r.q_association_bh < .05 && r.q_fisher_bh < .05).slice(0, 3).map(r => r.name_zh);
const report = { passed: false, html_sha256: sha(await readFile(resolve(root, '3D_brain.html'))), input_sha256: inputSHA,
  url: origin, checks: [], screenshots: [], errors: [], external_requests: [], posts: 0,
  scope: 'Actual local Python engine, browser import/cache/bundle/hover workflow; not functional ground truth.' };
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true, args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });
let page, context;
const check = (name, data = {}) => { report.checks.push({ name, passed: true, ...data }); console.log('PASS', name); };
async function setup(context) {
  await context.addInitScript(() => {
    window.__analysisExports = [];
    document.addEventListener('click', event => {
      const link = event.target.closest?.('a[download]'); if (!link) return;
      event.preventDefault();
      fetch(link.href).then(r => r.blob()).then(blob => { const reader = new FileReader(); reader.onload = () => window.__analysisExports.push({ name: link.download, base64: reader.result.split(',')[1] }); reader.readAsDataURL(blob); });
    }, true);
  });
  await context.route(/^https?:\/\//, route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    report.external_requests.push(route.request().url()); return route.abort();
  });
  const p = await context.newPage();
  p.on('pageerror', e => report.errors.push(e.message));
  p.on('request', request => { if (request.method() === 'POST' && request.url().includes('/api/jobs?')) report.posts++; });
  return p;
}
const ready = p => p.waitForFunction(() => document.body.dataset.ready === 'true' && !window.brainDebug.state.smoothingBusy, {}, { timeout: 120000 });
async function complete(p) {
  await p.waitForFunction(() => ['complete', 'error', 'unavailable', 'cancelled'].includes(window.brainDebug.state.customAnalysis.status), {}, { timeout: 120000 });
  const state = await p.evaluate(() => window.brainDebug.state.customAnalysis);
  assert.equal(state.status, 'complete', state.message);
}
async function importAtlas(p, bytes, name, space = 'MNI152') {
  await p.locator('#importButton').click();
  await p.locator('#atlasFile').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: bytes });
  await p.locator('#labelsFile').setInputFiles({ name: 'names.csv', mimeType: 'text/csv', buffer: Buffer.from(labelsCSV) });
  await p.locator('#atlasSpace').selectOption(space); await p.locator('#loadFiles').click();
  await p.waitForFunction(() => window.brainDebug.state.source === 'user' && window.brainDebug.state.regions >= 1, {}, { timeout: 120000 });
  await ready(p);
}
async function select(p, id) { if (!await p.locator('#sidebar').isVisible()) await p.locator('#mobileList').click(); await p.locator(`.region-row[data-id="${id}"]`).click(); }
async function capture(p, name) { const file = resolve(out, name + '.png'); await p.screenshot({ path: file, fullPage: true }); report.screenshots.push(file); }
async function loadBundle(p, bytes, expectSuccess = true) {
  await p.locator('#importButton').click();
  if (!await p.locator('#analysisBundleFile').isVisible()) await p.locator('#analysisBundleImport summary').click();
  await p.locator('#analysisBundleFile').setInputFiles({ name: 'saved.brainatlas.zip', mimeType: 'application/zip', buffer: bytes });
  await p.locator('#loadAnalysisBundle').click();
  if (expectSuccess) { await complete(p); await ready(p); }
}
try {
  context = await browser.newContext({ viewport: { width: 1440, height: 960 } }); page = await setup(context);
  await page.goto(origin); await ready(page);
  await page.waitForFunction(async () => (await (await fetch('/api/health')).json()).ready, {}, { timeout: 120000 });
  await importAtlas(page, input, 'user-two-rois.nii.gz', 'unknown');
  await page.waitForFunction(() => window.brainDebug.state.customAnalysis.status === 'space-required');
  assert.equal(report.posts, 0); check('Undeclared space displays the user atlas and does not start analysis');
  await page.locator('#analysisButton').click(); await page.locator('#customAnalysisSpace').selectOption('MNI152');
  await page.locator('#customAnalysisDialog form button').click(); await complete(page);
  assert.equal(report.posts, 1); assert.equal(await page.evaluate(() => window.brainDebug.state.customAnalysis.source), 'computed');
  check('Declaring MNI starts a real local Python job and completes all user parcels');
  await select(page, 502); await page.locator('#regionDetails').click();
  assert.deepEqual(await page.locator('#regionAnalysis .analysis-functions li').allTextContents(), top);
  assert.equal(await page.locator('#functionRankingTable tbody tr').count(), 41);
  assert.match(await page.locator('#regionAnalysis').textContent(), /MNI中心.*-5\.4, -92\.1, -2\.6/);
  assert.match(await page.locator('#regionAnalysis').textContent(), /82/);
  check('Custom ID502 uses its actual mask, functions, centroid and 82-test atlas family');
  await page.locator('#regionDialog form button').click(); await page.locator('#networkScheme').selectOption('yeo17');
  await page.locator('#settingsButton').click(); await page.locator('#isolate').check(); await page.keyboard.press('Escape');
  const point = await page.evaluate(() => {
    const s = window.brainDebug.scene, r = s.renderer.domElement.getBoundingClientRect();
    for (let y = 12; y < r.height - 12; y += 10) for (let x = 12; x < r.width - 12; x += 10) {
      if (s._pick({ clientX: r.left + x, clientY: r.top + y })?.id === 502) return { x: r.left + x, y: r.top + y };
    }
    return null;
  });
  assert.ok(point); await page.mouse.move(point.x, point.y); await page.waitForFunction(() => !document.getElementById('hoverLabel').hidden);
  assert.deepEqual(await page.locator('#hoverLabel .analysis-functions li').allTextContents(), top);
  const rows = await page.locator('#hoverLabel .analysis-network-row').evaluateAll(rows => rows.map(r => ({ id: Number(r.dataset.networkId), fraction: Number(r.dataset.fraction) })));
  const truth = expected.network.atlases.volume.regions['label:502'].networks.yeo17.overlaps;
  assert.equal(rows.length, truth.length);
  for (const row of rows) { assert.ok(row.fraction > 0); assert.ok(Math.abs(row.fraction - truth.find(t => t.id === row.id).fraction) < 1e-12); }
  await capture(page, 'custom-hover'); check('Actual mesh hover retains the existing card style and nonzero Yeo17 coverage');
  await page.locator('#analysisButton').click(); await page.locator('#saveAnalysisBundle').click();
  await page.waitForFunction(() => window.__analysisExports.length === 1, {}, { timeout: 30000 });
  const exported = await page.evaluate(() => window.__analysisExports[0]);
  const bundle = Buffer.from(exported.base64, 'base64'); await writeFile(resolve(out, 'saved.brainatlas.zip'), bundle);
  const files = unzipSync(bundle), manifest = JSON.parse(Buffer.from(files['manifest.json']).toString('utf8'));
  assert.deepEqual(Buffer.from(files[manifest.atlas_file]), input); assert.match(Buffer.from(files['labels.csv']).toString('utf8'), /自定义视觉区/);
  const result = JSON.parse(Buffer.from(files['analysis.json']).toString('utf8'));
  assert.equal(result.input.sha256, inputSHA); assert.equal(result.input.region_ids.length, 2);
  await writeFile(resolve(out, 'actual-service-result.json'), JSON.stringify(result));
  report.result_sha256 = sha(Buffer.from(files['analysis.json'])); report.profile_signature = result.profile.signature;
  check('The real save control exports original atlas bytes, names, results and their manifest');
  await page.locator('#customAnalysisDialog form button').click(); const posts = report.posts;
  await page.reload(); await ready(page); await importAtlas(page, input, 'same-file-new-name.nii.gz', 'unknown'); await complete(page);
  assert.equal(report.posts, posts); assert.equal(await page.evaluate(() => window.brainDebug.state.customAnalysis.source), 'cache');
  check('Reopening and importing the same bytes restores the MNI declaration and IndexedDB result without a new job');
  await context.close();
  context = await browser.newContext({ viewport: { width: 1440, height: 960 } }); page = await setup(context);
  await page.goto(origin); await ready(page); await importAtlas(page, input, 'same-file-empty-browser-cache.nii.gz'); await complete(page);
  assert.equal(await page.evaluate(() => window.brainDebug.state.customAnalysis.source), 'cache');
  check('A new browser context can reuse the verified persistent server cache');
  const volume = await parseNifti(input), affine = [...volume.affine]; affine[3] += 2;
  const shifted = Buffer.from(encodeNifti({ dims: volume.dims, data: volume.data, affine }));
  const beforePosts = report.posts; await importAtlas(page, shifted, 'same-ids-shifted-affine.nii'); await complete(page);
  assert.equal(report.posts, beforePosts + 1); assert.equal(await page.evaluate(() => window.brainDebug.state.customAnalysis.source), 'computed');
  assert.notEqual(await page.evaluate(() => window.brainDebug.state.customAnalysis.sha256), inputSHA);
  await select(page, 502); await page.locator('#regionDetails').click();
  assert.match(await page.locator('#regionAnalysis').textContent(), /MNI中心.*-3\.4, -92\.1, -2\.6/); await page.locator('#regionDialog form button').click();
  check('Changing affine while retaining label IDs invalidates the cache and changes the actual centroid');
  const cancellable = Buffer.from(input); cancellable.writeUInt32LE(Math.floor(Date.now() / 1000) + 1, 4);
  let releaseUpload, uploadEntered;
  const uploadStarted = new Promise(resolve => { uploadEntered = resolve; });
  const uploadGate = new Promise(resolve => { releaseUpload = resolve; });
  await context.route('**/api/jobs?**', async route => {
    if (route.request().url().includes('filename=cancel-pending-submit.nii.gz')) { uploadEntered(); await uploadGate; }
    return route.continue();
  });
  await importAtlas(page, cancellable, 'cancel-pending-submit.nii.gz'); await uploadStarted;
  await page.locator('#analysisButton').click();
  await page.locator('#cancelCustomAnalysis').click();
  assert.equal(await page.evaluate(() => window.brainDebug.state.customAnalysis.status), 'cancelled');
  const acceptedResponse = page.waitForResponse(response => response.request().method() === 'POST' && response.url().includes('filename=cancel-pending-submit.nii.gz'));
  releaseUpload();
  const accepted = await (await acceptedResponse).json();
  assert.ok(accepted.job_id);
  await page.waitForFunction(async id => {
    const job = await (await fetch('/api/jobs/' + id, { headers: { 'X-Brain-Token': window.__BRAIN_SERVICE__.token } })).json();
    if (job.status === 'error') throw Error(job.error);
    return job.status === 'cancelled';
  }, accepted.job_id, { timeout: 30000 });
  check('Stopping during a pending submit also cancels the actual accepted backend job');
  await page.locator('#customAnalysisDialog form button').click();
  await page.locator('#importButton').click(); await page.locator('#demoButton').click(); await ready(page);
  assert.equal(await page.evaluate(() => window.brainDebug.state.source), 'demo'); await page.waitForTimeout(800);
  assert.equal(await page.evaluate(() => window.brainDebug.state.customAnalysis.status), 'none');
  check('Cancelling and switching datasets prevents stale user-job results from overwriting the demo');
  await context.close();
  context = await browser.newContext({ viewport: { width: 1440, height: 960 } }); page = await setup(context);
  await page.goto(pathToFileURL(resolve(root, '3D_brain.html')).href); await ready(page);
  assert.equal(await page.evaluate(() => Boolean(window.__BRAIN_SERVICE__)), false);
  const offlinePosts = report.posts; await loadBundle(page, bundle); assert.equal(report.posts, offlinePosts);
  assert.equal(await page.evaluate(() => window.brainDebug.state.customAnalysis.source), 'bundle');
  await select(page, 502); await page.locator('#regionDetails').click();
  assert.deepEqual(await page.locator('#regionAnalysis .analysis-functions li').allTextContents(), top);
  assert.equal(await page.locator('#selectedName').textContent(), '自定义视觉区'); await page.locator('#regionDialog form button').click();
  check('A saved bundle restores names and functions in the standalone offline HTML without any analysis service');
  files['analysis.json'] = Buffer.from('{}'); const badBundle = Buffer.from(zipSync(files));
  const currentSHA = await page.evaluate(() => window.brainDebug.state.customAnalysis.sha256);
  await loadBundle(page, badBundle, false); await page.locator('#importError').waitFor({ state: 'visible' });
  assert.match(await page.locator('#importError').textContent(), /校验失败/);
  assert.equal(await page.evaluate(() => window.brainDebug.state.customAnalysis.sha256), currentSHA);
  await page.locator('#importDialog button[aria-label="关闭"]').click();
  check('A corrupt bundle is rejected before replacing the current atlas or its results');
  await page.setViewportSize({ width: 390, height: 844 }); await page.locator('#analysisButton').click();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.equal(await page.locator('#saveAnalysisBundle').isEnabled(), true); await capture(page, 'mobile-saved-result');
  check('The save/reload controls remain usable on mobile without page overflow');
  await page.locator('#customAnalysisDialog form button').click(); await page.locator('#nativeMode').click();
  await page.waitForFunction(() => window.brainDebug.state.mode === 'surface' && document.body.dataset.ready === 'true', {}, { timeout: 120000 });
  assert.equal(await page.locator('#analysisButton').isVisible(), false);
  check('Existing surface mode remains available and does not inherit user-volume analysis');
  assert.deepEqual(report.errors, []); assert.deepEqual(report.external_requests, []);
  report.passed = true;
} catch (error) {
  report.failure = { message: error.message, stack: error.stack };
  if (page) { try { await capture(page, 'failure'); report.last_state = await page.evaluate(() => window.brainDebug?.state); } catch {} }
  throw error;
} finally {
  await writeFile(resolve(out, 'browser-validation.json'), JSON.stringify(report, null, 2));
  await browser.close();
}
