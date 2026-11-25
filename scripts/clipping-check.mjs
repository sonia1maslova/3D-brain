import { chromium } from 'playwright-core';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

// Reproduce the reported right-side defect with the same camera and ray pixels.
// At full visibility, smoothed cortex can extend past the ORIGINAL bounds.
const project = resolve(import.meta.dirname, '../..');
const output = resolve(import.meta.dirname, '../test-results/clipping-fix-20261102');
await mkdir(output, { recursive: true });
const entry = resolve(project, '3D_brain.html');
const report = {
  entry, html_sha256: createHash('sha256').update(await readFile(entry)).digest('hex'),
  started_at_utc: new Date().toISOString(), errors: [], checks: [], screenshots: [],
  scope: 'Full-visibility clipping regression and true UI picking; not anatomical validation.',
};
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true, args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
});
let page;
try {
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  page.on('pageerror', error => report.errors.push(error.message));
  await page.route(/^https?:\/\//, route => route.abort());
  await page.goto(pathToFileURL(entry).href);
  await page.waitForFunction(() => document.body.dataset.ready === 'true' && !window.brainDebug.state.smoothingBusy, {}, { timeout: 120000 });
  await page.evaluate(() => {
    const scene = window.brainDebug.scene;
    scene.setSurfaceVisible(false); scene.select(null);
    scene.camera.position.set(197.1770998024843, -17, 30.774167984198755);
    scene.controls.target.set(0, -17, 15); scene.controls.update();
    scene.camera.updateMatrixWorld(true); scene.needsRender = true;
  });
  const settings = async () => {
    if (!await page.locator('#displaySettings').evaluate(element => element.matches(':popover-open'))) await page.locator('#settingsButton').click();
  };
  const settle = () => page.evaluate(async () => {
    for (let frame = 0; frame < 12; frame++) await new Promise(requestAnimationFrame);
  });
  const measure = () => page.evaluate(() => {
    const scene = window.brainDebug.scene, rect = scene.renderer.domElement.getBoundingClientRect();
    return {
      clip: scene.options.clip, plane: scene.clipPlane.constant, originalBoundsMaxX: scene.bounds.max.x,
      materials: [...scene.regions.values()].map(mesh => ({ id: mesh.userData.regionId, planes: mesh.material.clippingPlanes?.length || 0 })),
      points: [[620,405], [600,370], [610,297], [640,320]].map(([x,y]) => {
        const hit = scene._pick({ clientX: rect.x + x, clientY: rect.y + y });
        return { x, y, id: hit?.id, world: hit?.point.toArray(), planeDistance: hit ? scene.clipPlane.distanceToPoint(hit.point) : null };
      }),
    };
  });
  const capture = async (name, wholePage = false) => {
    await page.mouse.move(0, 0); await settle();
    const file = resolve(output, name);
    if (wholePage) await page.screenshot({ path: file, fullPage: true });
    else await page.locator('#scene').screenshot({ path: file });
    report.screenshots.push(file);
  };
  const realPick = async name => {
    await page.locator('#scene canvas').click({ position: { x: 620, y: 405 } });
    await page.waitForFunction(() => window.brainDebug.state.pickerMode === 'position');
    const result = await page.evaluate(() => ({ ...window.brainDebug.state, originalBoundsMaxX: window.brainDebug.scene.bounds.max.x }));
    assert.equal(result.selected, 93, 'The reported pixel must pick outer cortex ID93, not punch through to deep ID51.');
    assert.equal(result.sliceSelected, 93);
    assert.ok(result.rawPickWorld[0] > result.originalBoundsMaxX, 'Actual UI picking must retain smoothed cortex beyond the original volume bounds.');
    report.checks.push({ name, selected: result.selected, sliceSelected: result.sliceSelected, rawPickWorld: result.rawPickWorld, originalBoundsMaxX: result.originalBoundsMaxX });
    await page.keyboard.press('Escape');
    await page.locator('#clearSelection').click();
    return result;
  };

  for (const level of [0,1,2,3]) {
    await settings(); await page.locator('#clip').fill('100');
    await page.locator('#smoothing').selectOption(String(level));
    await page.waitForFunction(() => !window.brainDebug.state.smoothingBusy, {}, { timeout: 120000 });
    await page.keyboard.press('Escape');
    const result = await measure();
    assert.equal(result.clip, 1);
    assert.ok(result.materials.every(row => row.planes === 0), 'Full visibility must remove GPU clipping planes.');
    assert.ok(result.points.every(point => point.world?.[0] > 65), 'Central rays must retain the outer cortex.');
    report.checks.push({ name: '100 percent no clipping', smoothing: level, ...result });
    if (level === 2) {
      assert.equal(result.points[0].id, 93); assert.equal(result.points[1].id, 93);
      await capture('right-fixed.png'); await realPick('real UI pick at 100 percent');
    }
    console.log('PASS full visibility, smoothing', level);
  }
  await settings(); await page.locator('#smoothing').selectOption('2');
  await page.waitForFunction(() => !window.brainDebug.state.smoothingBusy, {}, { timeout: 120000 });
  await page.locator('#clip').fill('80'); await page.keyboard.press('Escape');
  const cropped = await measure();
  assert.equal(cropped.clip, .8);
  assert.ok(cropped.materials.every(row => row.planes === 1), 'Partial visibility must retain GPU clipping planes.');
  assert.ok(cropped.points.some(point => point.world));
  assert.ok(cropped.points.every(point => !point.world || point.planeDistance >= -1e-6), 'Picking must agree with the active clipping plane.');
  assert.ok(cropped.points[0].world[0] < 50, '80 percent must actually remove the near-side surface.');
  report.checks.push({ name: '80 percent retains clipping', ...cropped });
  await capture('right-80-percent.png');
  await settings(); await page.locator('#clip').fill('100'); await page.keyboard.press('Escape');
  const restored = await measure();
  assert.equal(restored.points[0].id, 93);
  assert.ok(restored.points[0].world[0] > restored.originalBoundsMaxX);
  assert.ok(restored.materials.every(row => row.planes === 0));
  report.checks.push({ name: '100 percent restores outer cortex', ...restored });
  await realPick('real UI pick after 80 to 100 percent restoration');
  // Reload for the preview so the linked slices return to their initial centre,
  // rather than retaining the peripheral coordinate used by the picking test.
  await page.reload();
  await page.waitForFunction(() => document.body.dataset.ready === 'true' && !window.brainDebug.state.smoothingBusy, {}, { timeout: 120000 });
  await capture('default-page.png', true);
  assert.deepEqual(report.errors, []);
  report.passed = true;
  console.log('PASS actual UI picks ID93 beyond original bounds; partial clipping and restoration remain correct.');
} catch (error) {
  report.passed = false; report.failure = error.stack;
  if (page) await page.screenshot({ path: resolve(output, 'failure.png'), fullPage: true }).catch(() => {});
  throw error;
} finally {
  report.finished_at_utc = new Date().toISOString();
  await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2));
  await browser.close();
}
