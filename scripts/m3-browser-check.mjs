// Run one Chromium page after checking available physical memory and Windows commit.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { composeLayeredVolume, parseNifti } from '../src/volume.js';
import { sampleCoordinateLabels } from '../src/coordinate-search.js';
import { positiveAssociations } from '../src/region-analysis.js';

const root = resolve(import.meta.dirname, '..');
const output = resolve(process.env.BRAIN_CHECK_OUT || resolve(root, 'test-results/m3-20261124'));
const anatomyPath = resolve(root, 'public/atlases/anatomical-mni152');
const manifest = JSON.parse(await readFile(resolve(anatomyPath, 'atlas.json'), 'utf8'));
const functions = JSON.parse(await readFile(resolve(anatomyPath, 'functional-associations.json'), 'utf8'));
const network = JSON.parse(await readFile(resolve(anatomyPath, 'network-overlap.json'), 'utf8'));
const anatomy = composeLayeredVolume(manifest.name, await Promise.all(manifest.layers.map(async layer =>
  parseNifti(await readFile(resolve(anatomyPath, layer.file)), layer.id))));
const schaefer = await parseNifti(await readFile(resolve(root, 'public/demo/Schaefer100_2mm.nii.gz')), 'Schaefer 100');
const hippocampus = manifest.labels.find(row => row.hemisphere === 'left' && /\bhippocampus\b/i.test(row.source_name));
assert.ok(hippocampus);
const report = { passed:false, browser:null, checks:[], images:[], errors:[], requests:[],
  sha256:createHash('sha256').update(await readFile(resolve(root, 'dist/multi-atlas.html'))).digest('hex') };
const port = Number(process.env.BRAIN_M3_TEST_PORT || 4183), base = 'http://127.0.0.1:' + port;
let server, browser, page;
await mkdir(output, { recursive:true });

const at = id => page.locator('#' + id);
const state = () => page.evaluate(() => brainDebug.state);
const comparison = async () => {
  await page.waitForFunction(() => brainAtlasDebug().comparison?.rows?.length === 2);
  return page.evaluate(() => brainAtlasDebug().comparison);
};
const ready = (id, count) => page.waitForFunction(({ id, count }) => {
  const view = brainDebug.state, atlas = brainAtlasDebug();
  return document.body.dataset.ready === 'true' && !view.smoothingBusy && view.regions === count && !atlas.pending && (id === null || atlas.id === id);
}, { id, count }, { timeout:120000 });
const pass = message => { report.checks.push(message); console.log('PASS ' + message); };
async function screenshot(name) {
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  const filename = name + '.png';
  await page.screenshot({ path:resolve(output, filename), animations:'disabled' });
  report.images.push(filename);
}

async function search(query) {
  if (await at('mobileList').getAttribute('aria-expanded') !== 'true') await at('mobileList').click();
  await at('searchMode').click();
  await at('search').fill(query);
}

async function findClick() {
  return page.evaluate(() => {
    const scene = brainDebug.scene, canvas = scene.renderer.domElement, rect = canvas.getBoundingClientRect();
    for (const y of [0.44, 0.34, 0.55, 0.64]) for (const x of [0.5, 0.42, 0.58, 0.34, 0.66]) {
      const clientX = rect.left + rect.width * x, clientY = rect.top + rect.height * y;
      if (document.elementFromPoint(clientX, clientY) !== canvas) continue;
      const hit = scene._pick({ clientX, clientY });
      if (hit) return { clientX, clientY, id:hit.id };
    }
    return null;
  });
}

function checkSamples(result, point) {
  assert.equal(result.space, 'MNI152NLin6Asym');
  assert.deepEqual(result.point, point);
  const sampling = { 'anatomical-mni152':anatomy, schaefer100:schaefer };
  for (const row of result.rows) {
    assert.equal(Boolean(row.unavailable), false);
    assert.deepEqual(row.ids, sampleCoordinateLabels(sampling[row.id], point)?.ids || []);
  }
}

try {
  server = spawn(process.execPath, ['scripts/serve.mjs'], { cwd:root, env:{ ...process.env, PORT:String(port) }, windowsHide:true });
  let address = false;
  server.stdout.on('data', chunk => { address ||= chunk.toString().includes(base); });
  for (let elapsed = 0; !address && elapsed < 80; elapsed++) await pause(100);
  assert.equal(address, true, 'Static test server started');
  browser = await chromium.launch({ executablePath:process.env.BRAIN_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless:true, args:['--no-sandbox', '--enable-unsafe-swiftshader', '--renderer-process-limit=1'] });
  report.browser = browser.version();
  page = await browser.newPage({ viewport:{ width:1440, height:900 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => report.errors.push(error.message));
  page.on('crash', () => report.errors.push('Browser page crashed'));
  page.on('console', message => { if (message.type() === 'error') report.errors.push(message.text()); });
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.origin === base) report.requests.push({ path:url.pathname, status:response.status() });
  });
  await page.route(/^https?:\/\//, route => {
    if (new URL(route.request().url()).origin === base) return route.continue();
    report.errors.push('Unexpected external request ' + route.request().url());
    return route.abort();
  });
  await page.emulateMedia({ reducedMotion:'reduce' });
  await page.goto(base + '/');
  await ready(manifest.id, manifest.labels.length);
  assert.equal(await at('atlasChoice').inputValue(), manifest.id);
  assert.equal((await state()).meshes, manifest.labels.length);
  assert.ok(report.requests.some(row => row.path.includes(manifest.id + '/functional-associations.json') && row.status === 200));
  assert.ok(!report.requests.some(row => /\/demo\/Schaefer|^\/analysis\//.test(row.path)));
  assert.equal(await at('profileSelection').isVisible(), false);
  pass('默认解剖图谱生成所有网格，统计按当前图谱加载');

  await search('左海马');
  await at('regionList').locator('[data-id="' + hippocampus.id + '"]').click();
  assert.match(await at('selectedName').innerText(), /海马/);
  const rightNow = await page.evaluate(id => {
    const scene = brainDebug.scene, mesh = scene.regions.get(id);
    const other = [...scene.regions.values()].find(row => row.userData.regionId !== id && row.visible);
    return { selected:mesh.material.opacity, other:other.material.opacity };
  }, hippocampus.id);
  assert.equal(rightNow.selected, 1);
  assert.ok(rightNow.other >= .15 && rightNow.other <= .22);
  const roiNetwork = network.atlases.volume.regions['label:' + hippocampus.id];
  if (roiNetwork.networks.yeo7.overlaps.length === 0) assert.match(await at('regionSummary').innerText(), /无重叠/);
  const roiFunctions = functions.regions['label:' + hippocampus.id];
  const top = positiveAssociations(roiFunctions.rankings)[0];
  if (top) assert.ok((await at('regionSummary').innerText()).includes(top.name_zh || top.concept_name));
  await screenshot('anatomy-desktop');
  pass('中文名称选中左海马、自动透视、呈现该区真实功能统计');

  const zero = manifest.labels.find(row => row.group === 'cerebellum' &&
    network.atlases.volume.regions['label:' + row.id].networks.yeo17.overlaps.length === 0);
  assert.ok(zero, 'The cortical Yeo atlas has at least one genuine zero-overlap cerebellar ROI');
  await search(String(zero.id));
  await at('regionList').locator('[data-id="' + zero.id + '"]').click();
  await at('networkScheme').selectOption('yeo17');
  assert.match(await at('regionSummary').innerText(), /无重叠/);
  await at('networkScheme').selectOption('yeo7');
  pass('小脑无覆盖区域显示零重叠说明');

  const visual = 'trm_4a3fd79d0b4b5';
  const expectedVisual = Object.values(functions.regions).flatMap(region =>
    positiveAssociations(region.rankings, { limit:Infinity }).filter(row => row.concept_id === visual)
      .map(row => ({ id:region.label_id, z:row.z_association_raw })))
    .sort((a, b) => b.z - a.z || a.id - b.id);
  assert.ok(expectedVisual.length);
  await at('mobileList').click();
  await at('functionMode').click();
  assert.equal(await at('regionList').locator('.function-option').count(), 41);
  await at('functionSearch').fill('visual perception');
  await at('regionList').locator('[data-concept-id="' + visual + '"]').click();
  assert.deepEqual((await state()).functions.matches, expectedVisual.map(row => row.id));
  await at('exitFunctionHeatmap').click();
  pass('功能热图使用解剖图谱的真实预计算排名');

  await at('clearSelection').click();
  const hit = await findClick();
  assert.ok(hit);
  await page.mouse.click(hit.clientX, hit.clientY);
  const click = await comparison();
  assert.equal((await state()).selected, hit.id);
  assert.ok((await state()).rawPickWorld.every((value, index) => Math.abs(value - click.point[index]) < 1e-8));
  checkSamples(click, click.point);
  assert.ok(report.requests.some(row => row.path === '/demo/Schaefer100_2mm.nii.gz'));
  assert.ok(!report.requests.some(row => row.path.startsWith('/analysis/')));
  pass('点击对照采用原始世界坐标，只取未激活图谱的标签文件');

  await search('18, 2, -20');
  await at('search').press('Enter');
  const stacked = await comparison();
  assert.deepEqual(stacked.rows.find(row => row.id === manifest.id).ids, [68, 120]);
  assert.deepEqual(stacked.rows.find(row => row.id === 'schaefer100').ids, []);

  assert.equal(anatomy.affine.join(), schaefer.affine.join());
  const point = [-42, 18, 24];
  assert.equal(manifest.labels.find(row => row.id === sampleCoordinateLabels(anatomy, point).id).name_zh, '左侧额下回盖部');
  assert.deepEqual(sampleCoordinateLabels(schaefer, point).ids, [35]);
  await page.setViewportSize({ width:390, height:844 });
  await search(point.join(', '));
  await at('search').press('Enter');
  checkSamples(await comparison(), point);
  assert.match(await at('crossAtlasRows').innerText(), /Harvard–Oxford[\s\S]+Schaefer 100/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await at('expandInspector').click();
  await screenshot('same-point-mobile');
  await page.setViewportSize({ width:320, height:740 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  pass('手机端的同点对照显示两个图谱的版本和真实命中，页面无横向溢出');

  await page.setViewportSize({ width:1440, height:900 });
  await at('atlasChoice').selectOption('schaefer100');
  await ready('schaefer100', 100);
  assert.ok(report.requests.some(row => row.path === '/analysis/functional-associations.json'));
  assert.ok(report.requests.some(row => row.path === '/analysis/network-overlap.json'));
  assert.equal(await at('crossAtlasProfile').isVisible(), false);
  await at('nativeMode').click();
  await page.waitForFunction(() => brainDebug.state.mode === 'surface' && brainDebug.state.regions === 100, null, { timeout:120000 });
  assert.equal(await at('atlasControl').isVisible(), false);
  await search(point.join(', '));
  await at('search').press('Enter');
  assert.equal((await state()).mode, 'volume');
  checkSamples(await comparison(), point);
  pass('切换 Schaefer 后按需加载其统计，原生表面坐标查询显式回到体素');

  const staticLoads = report.requests.length;
  await page.goto(pathToFileURL(resolve(root, 'dist/index.html')).href);
  await ready(null, 100);
  assert.equal((await state()).source, 'demo');
  assert.equal(await at('atlasControl').isVisible(), false);
  await search('7Networks_LH_Vis_1');
  await at('regionList').locator('[data-id="1"]').click();
  assert.match(await at('regionSummary').innerText(), /Yeo 7/);
  assert.equal(report.requests.length, staticLoads);
  pass('单文件离线页仍可直接打开并读取原有预计算结果');
  assert.deepEqual(report.errors, []);
  report.passed = true;
} finally {
  await browser?.close();
  server?.kill();
  await writeFile(resolve(output, 'browser-validation.json'), JSON.stringify(report, null, 2) + '\n');
}
