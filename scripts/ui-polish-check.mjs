import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const root = resolve(import.meta.dirname, '..');
const output = resolve(root, 'test-results/spatial-ui-20261125');
const manifest = JSON.parse(await readFile(resolve(root, 'dist/atlases/anatomical-mni152/atlas.json'), 'utf8'));
const hippocampus = manifest.labels.find(row => row.hemisphere === 'left' && /\bhippocampus\b/i.test(row.source_name));
const port = Number(process.env.BRAIN_UI_TEST_PORT || 4186), base = 'http://127.0.0.1:' + port;
const report = { passed: false, checks: [], images: [], errors: [] };
let server, browser, page;
await mkdir(output, { recursive: true });

const at = id => page.locator('#' + id);
const state = () => page.evaluate(() => brainDebug.state);
const ready = (id, count) => page.waitForFunction(({ id, count }) => {
  const view = brainDebug.state, atlas = brainAtlasDebug();
  return document.body.dataset.ready === 'true' && !view.smoothingBusy && view.regions === count && !atlas.pending && (id === null || atlas.id === id);
}, { id, count }, { timeout: 120000 });
const pass = msg => { report.checks.push(msg); console.log('PASS ' + msg); };
async function shot(name) {
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  const file = name + '.png';
  await page.screenshot({ path: resolve(output, file), animations: 'disabled' });
  report.images.push(file);
}
async function search(q) {
  if (await at('mobileList').getAttribute('aria-expanded') !== 'true') await at('mobileList').click();
  await at('searchMode').click();
  await at('search').fill(q);
}

try {
  server = spawn(process.execPath, ['scripts/serve.mjs'], { cwd: root, env: { ...process.env, PORT: String(port) }, windowsHide: true });
  let up = false;
  server.stdout.on('data', chunk => { up ||= chunk.toString().includes(base); });
  for (let i = 0; !up && i < 80; i++) await pause(100);
  assert.equal(up, true, 'Static test server started');

  browser = await chromium.launch({
    executablePath: process.env.BRAIN_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--renderer-process-limit=1']
  });
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', e => report.errors.push(e.message));
  page.on('crash', () => report.errors.push('Browser page crashed'));
  page.on('console', m => { if (m.type() === 'error') report.errors.push(m.text()); });
  await page.route(/^https?:\/\//, route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  await page.emulateMedia({ reducedMotion: 'reduce' });

  // 1. Full-bleed spatial canvas initial state: slices CLOSED by default, 4-lens dock visible
  await page.goto(base + '/');
  await ready(manifest.id, manifest.labels.length);
  assert.equal(await at('floatingCard').isVisible(), false);
  assert.equal(await at('regionInspector').isVisible(), false, 'Slices drawer must start closed');
  assert.deepEqual(
    await page.locator('#lensDock .dock-btn span').allInnerTexts(),
    ['从脑区开始', '从网络开始', '从坐标点开始', '从功能开始']
  );
  await shot('01-desktop-spatial-clean');
  pass('全屏空间舞台初始态：切片抽屉默认收起、底部四模式 Dock（从脑区/网络/坐标点/功能开始）就位');

  // 2. Toggle voxel slices drawer open & closed
  await at('openInspector').click();
  assert.equal(await at('regionInspector').isVisible(), true);
  assert.equal(await at('slicesPanel').isVisible(), true);
  await shot('02-desktop-slices-drawer');
  await at('closeInspector').click();
  assert.equal(await at('regionInspector').isVisible(), false);
  pass('右上角「切片」按钮可随时打开和关闭右侧悬浮毛玻璃体素切片抽屉');

  // 3. Sound toggle
  const soundBefore = (await state()).sound;
  await at('soundToggle').click();
  assert.equal((await state()).sound, !soundBefore);
  await at('soundToggle').click();
  assert.equal((await state()).sound, soundBefore);
  pass('交互音效开关可正常静音/恢复');

  // 4. Select Left Hippocampus -> floating frosted card + translucent cortex reveal + bright slices comparison
  await search('左海马');
  await at('regionList').locator('[data-id="' + hippocampus.id + '"]').click();
  assert.equal(await at('floatingCard').isVisible(), true);
  assert.match(await at('selectedName').innerText(), /海马/);
  await at('openInspector').click();
  await shot('03-desktop-hippocampus-depth');
  await at('closeInspector').click();
  pass('选中左海马：全屏皮层透视 + 晴空钴蓝高亮 + 浅色通透三向切片 + 左侧悬浮毛玻璃卡片');

  // 5. Decluttered Display Settings hierarchy + accent swatch picker + bilateral subgroup + depthOpacity + QEM meshRetention
  await at('settingsButton').click();
  assert.equal((await state()).accent.id, 'cobalt');
  const colorStyleOptions = await page.locator('#colorStyle option').allTextContents();
  assert.deepEqual(colorStyleOptions, ['素白高亮', '柔和分区', '图谱原色']);
  assert.equal(await at('bilateralSubgroup').isVisible(), true);
  await at('geometrySettings').locator('summary').click();
  await shot('04-desktop-settings-hierarchy');

  await page.locator('#accentSwatches [data-accent="coral"]').click();
  assert.equal((await state()).accent.id, 'coral');
  await page.locator('#accentSwatches [data-accent="cobalt"]').click();
  assert.equal((await state()).accent.id, 'cobalt');

  await at('hemisphereDisplay').selectOption('left');
  assert.equal(await at('bilateralSubgroup').isVisible(), false, 'Bilateral subgroup must hide on single hemisphere');
  await at('hemisphereDisplay').selectOption('both');
  assert.equal(await at('bilateralSubgroup').isVisible(), true, 'Bilateral subgroup must return on both');

  await at('depthOpacity').fill('32');
  await at('depthOpacity').dispatchEvent('input');
  assert.equal((await state()).depthOpacity, 0.32);
  assert.equal(await at('depthOpacityValue').innerText(), '32%');

  const fullTriangles = (await state()).meshStats.originalTriangles;
  assert.ok(fullTriangles > 10000, 'Expected full atlas triangle count');
  await at('meshRetention').selectOption('0.5');
  await page.waitForFunction(() => !brainDebug.state.smoothingBusy && brainDebug.state.meshRetention === 0.5, null, { timeout: 60000 });
  const halfTriangles = (await state()).meshStats.simplifiedTriangles;
  assert.ok(halfTriangles < fullTriangles * 0.85, `Expected triangle reduction: ${halfTriangles} vs ${fullTriangles}`);
  await at('meshRetention').selectOption('1');
  await page.waitForFunction(() => !brainDebug.state.smoothingBusy && brainDebug.state.meshRetention === 1, null, { timeout: 60000 });
  assert.equal((await state()).meshStats.simplifiedTriangles, fullTriangles);
  await page.keyboard.press('Escape');
  pass(`显示设置重构通过：着色风格移除热图、单侧隐藏双侧子组、透视周围不透明度实时可调、QEM 网格简化 ${fullTriangles} → ${halfTriangles} → ${fullTriangles}`);

  // 6. Network Lens: 从网络开始 (Yeo 17 躯体运动网络 A — coverage gradient in Yeo network color + legend)
  await at('lensNetwork').click();
  assert.equal((await state()).lens, 'network');
  assert.equal(await at('networkDockStrip').isVisible(), true);
  await at('networkScheme').selectOption('yeo17');
  await page.locator('#networkPills .network-pill[data-network-id="3"]').click();
  assert.equal((await state()).analysis.highlight, '3');
  assert.equal(await at('networkLegend').isVisible(), true);
  await shot('05-desktop-network-lens');
  pass('「从网络开始」一级模式：Yeo 17 躯体运动网络 A 按空间覆盖比例以网络原色深浅渐变着色并展示左下角覆盖色标');

  // 7. Point Probe Lens: 从坐标点开始
  await at('lensProbe').click();
  assert.equal((await state()).lens, 'probe');
  assert.equal(await at('probeDockHint').isVisible(), true);
  // Click directly on the 3D brain stage center
  const box = await at('scene').boundingBox();
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.46);
  await page.waitForFunction(() => Boolean(brainDebug.state.coordinate) && brainAtlasDebug().comparison?.rows?.length === 2, null, { timeout: 15000 });
  assert.equal(await at('coordinateProfile').isVisible(), true);
  assert.equal(await at('crossAtlasProfile').isVisible(), true);
  assert.match(await at('floatingCardKicker').innerText(), /坐标探针/);
  assert.match(await at('regionSummary').innerText(), /所属脑区功能参考（非单点局部解码）/);
  assert.equal(await at('probeSwitchToRegion').isVisible(), true);
  await shot('06-desktop-point-probe');
  await at('probeSwitchToRegion').click();
  assert.equal((await state()).lens, 'region');
  assert.equal((await state()).coordinate, null);
  pass('「从坐标点开始」一级模式：点击大脑落下坐标针，自动展开同点图谱对照并明确标注“所属脑区功能参考”，可一键切回完整脑区');

  // 8. Function Lens: 从功能开始
  await at('lensFunction').click();
  await at('functionSearch').fill('visual perception');
  await at('regionList').locator('[data-concept-id="trm_4a3fd79d0b4b5"]').click();
  assert.equal((await state()).lens, 'function');
  assert.equal(await at('functionResultsPanel').isVisible(), true);
  assert.equal(await at('functionLegend').isVisible(), true);
  await at('functionResults').locator('.function-result-row').first().click();
  assert.equal(await at('floatingCard').isVisible(), true);
  await shot('07-desktop-function-lens');
  const overlap = await page.evaluate(() => {
    const card = document.getElementById('floatingCard').getBoundingClientRect();
    const legend = document.getElementById('functionLegend').getBoundingClientRect();
    const dock = document.getElementById('lensDock').getBoundingClientRect();
    return (card.bottom > legend.top + 1 && card.left < legend.right) || (card.right > dock.left + 1 && card.bottom > dock.top + 1);
  });
  assert.equal(overlap, false, 'Floating card must not overlap legend or bottom dock');
  await at('exitFunctionHeatmap').click();
  assert.equal((await state()).lens, 'region');
  pass('「从功能开始」一级模式：独立热图解码、右侧功能排名抽屉与左下角图例/左侧卡片/底部 Dock 零重叠');

  // 9. Obsidian Dark Canvas Auto-Theme
  await at('settingsButton').click();
  await at('backgroundPreset').selectOption('dark');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.canvasTone), 'dark');
  await page.keyboard.press('Escape');
  await search('左海马');
  await at('regionList').locator('[data-id="' + hippocampus.id + '"]').click();
  await at('openInspector').click();
  await shot('08-desktop-obsidian-dark');
  await at('closeInspector').click();
  await at('settingsButton').click();
  await at('backgroundPreset').selectOption('light');
  await page.keyboard.press('Escape');
  pass('曜石深色画布自动切换暗色毛玻璃 HUD 皮肤，文字对比度与卡片层次清晰');

  // 10. Native Surface Full-Bleed Mode
  await at('nativeMode').click();
  await page.waitForFunction(() => brainDebug.state.mode === 'surface' && brainDebug.state.regions === 100, null, { timeout: 120000 });
  assert.equal(await at('regionInspector').isVisible(), false);
  await search('7Networks_LH_Vis_5');
  await at('regionList').locator('.region-row').first().click();
  assert.equal(await at('floatingCard').isVisible(), true);
  await shot('09-desktop-surface-gallery');
  pass('原生皮层表面模式全景画廊与悬浮卡片正常');

  // 11. Mobile 390px & 320px
  await at('volumeMode').click();
  await page.waitForFunction(() => brainDebug.state.mode === 'volume', null, { timeout: 30000 });
  await at('clearSelection').click();
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('10-mobile-390-spatial');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await search('-42, 18, 24');
  await at('search').press('Enter');
  await page.waitForFunction(() => brainAtlasDebug().comparison?.rows?.length === 2);
  assert.equal(await at('floatingCard').isVisible(), true);
  await shot('11-mobile-390-probe-card');
  await page.setViewportSize({ width: 320, height: 740 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  pass('手机端 390px / 320px：零横向溢出，底部四模式 Dock 与探针悬浮卡片布局紧凑清晰');

  // 12. Single-file offline dist/index.html
  await page.goto(pathToFileURL(resolve(root, 'dist/index.html')).href);
  await ready(null, 100);
  await search('7Networks_LH_Vis_5');
  await at('regionList').locator('[data-id="5"]').click();
  assert.equal(await at('floatingCard').isVisible(), true);
  assert.match(await at('regionSummary').innerText(), /视觉知觉/);
  pass('单文件离线版 index.html 正常运行，零控制台/页面错误');

  assert.deepEqual(report.errors, []);
  report.passed = true;
} finally {
  await browser?.close();
  server?.kill();
  await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
}
