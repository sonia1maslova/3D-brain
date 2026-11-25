import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const root = resolve(import.meta.dirname, '../..');
const workbench = process.argv.includes('--workbench');
const out = resolve(root, workbench ? 'source/test-results/unslop-workbench-20261104' : 'source/test-results/unslop-20261104');
const before = process.argv.includes('--before');
const entry = before ? resolve(out, 'before/3D_brain.html') : resolve(root, '3D_brain.html');
await mkdir(out, { recursive: true });
const report = { passed: false, scope: 'Visual and retained interface checks using builtin data; no local analysis service or scientific computation.', html_sha256: createHash('sha256').update(await readFile(entry)).digest('hex'), checks: [], screenshots: [], errors: [], requests: [] };
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });
let page;
const check = name => { report.checks.push({ name, passed: true }); console.log('PASS', name); };
const ready = () => page.waitForFunction(() => document.body.dataset.ready === 'true' && !window.brainDebug.state.smoothingBusy, null, { timeout: 120000 });
async function capture(name) { const file = resolve(out, name + '.png'); await page.screenshot({ path: file, fullPage: true }); report.screenshots.push(file); }
async function fits(name) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ' overflows');
  assert.ok(await page.locator('#mobileList').isVisible());
  assert.ok(await page.locator('#importButton').isVisible());
  check(name + ' retains visible primary controls without page overflow');
}
async function sliceAspect() {
  const ratios = await page.locator('.slice canvas').evaluateAll(nodes => nodes.map(c => {
    const r = c.getBoundingClientRect(); return { shown: r.width / r.height, data: c.width / c.height, width: r.width, height: r.height };
  }));
  for (const ratio of ratios) {
    assert.ok(ratio.width > 10 && ratio.height > 10, 'Slice canvas collapsed');
    assert.ok(Math.abs(ratio.shown / ratio.data - 1) < .01, 'Slice image rectangle changes coordinate aspect ratio');
  }
}
try {
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on('pageerror', e => report.errors.push(e.message));
  await page.route(/^https?:\/\//, route => { report.requests.push(route.request().url()); return route.abort(); });
  await page.goto(pathToFileURL(entry).href); await ready();
  assert.equal(await page.evaluate(() => window.brainDebug.state.meshes), 100);
  if (workbench && !before) {
    const model = await page.locator('.model-panel').boundingBox(), planes = await page.locator('#slicesPanel').boundingBox();
    assert.ok(model.x + model.width <= planes.x + 2, 'Slices must sit to the right of the model');
    assert.ok(model.height > 600 && model.y + model.height <= 1002, 'Model must fill the desktop work area');
    const images = await page.locator('.slice-image').evaluateAll(nodes => nodes.map(n => { const r=n.getBoundingClientRect(); return {x:r.x,y:r.y}; }));
    assert.equal(images.length, 3); assert.ok(images.every(p => Math.abs(p.x-images[0].x)<1));
    assert.ok(images[0].y < images[1].y && images[1].y < images[2].y);
    assert.equal(await page.evaluate(() => window.brainDebug.scene.scene.background.getHexString()), 'f0f2f2');
    await sliceAspect(); check('Desktop retains a large model field with selectable background beside three real slices');
  }
  await page.mouse.move(1, 1); await fits('Desktop'); await capture(before ? 'before-desktop' : 'after-desktop');
  if (!before) {
    await page.locator('#mobileList').click(); await page.locator('#search').fill('视觉');
    assert.ok(await page.locator('.region-row').count() > 0);
    await page.locator('.region-row[data-id="5"]').click();
    assert.equal(await page.evaluate(() => window.brainDebug.state.selected), 5);
    check('Name matching still selects an actual brain parcel');
    await page.locator('#mobileList').click(); await page.locator('[data-language="en"]').click();
    assert.match(await page.locator('#selectedName').textContent(), /Left/);
    await page.locator('[data-language="zh"]').click();
    await capture('after-name-picker'); await page.keyboard.press('Escape');
    check('The drawer and bilingual names remain available');
    await page.locator('#regionDetails').click();
    assert.equal(await page.locator('#functionRankingTable tbody tr').count(), 41);
    assert.ok(await page.locator('#regionAnalysis .analysis-functions li').count() > 0);
    await page.locator('#regionDialog form button').click();
    if (workbench) {
      await page.locator('#clearSelection').click(); await page.mouse.move(1, 1);
      const hit = await page.evaluate(() => {
        const s=window.brainDebug.scene, r=s.renderer.domElement.getBoundingClientRect();
        for(const [x,y] of [[.5,.5],[.45,.5],[.55,.5],[.5,.4],[.5,.6],[.4,.4]]) {
          const p={x:r.left+r.width*x,y:r.top+r.height*y}; const picked=s._pick({clientX:p.x,clientY:p.y});
          if(picked)return {...p,id:picked.id};
        }
        return null;
      });
      assert.ok(hit,'Real model must remain pickable'); await page.mouse.move(hit.x,hit.y); await page.mouse.click(hit.x,hit.y);
      await page.locator('#hoverLabel').waitFor({state:'visible'});
      assert.ok(await page.locator('#hoverLabel .analysis-center').count());
      await capture('after-hover'); await page.mouse.move(1,1);
      check('The real viewer retains picking and the selected information card');
    }
    await page.locator('#networkScheme').selectOption('yeo17');
    await page.locator('#settingsButton').click();
    assert.ok(await page.locator('#smoothing').isVisible());
    assert.ok(await page.locator('#flipFaces').isVisible());
    await capture('after-settings'); await page.keyboard.press('Escape');
    await page.locator('#exportButton').click();
    for (const id of ['exportMesh', 'exportLabels', 'screenshot', 'downloadAtlas', 'exportAnalysisBundle']) assert.ok(await page.locator('#' + id).isVisible());
    await page.keyboard.press('Escape');
    check('Statistics details, network selection, settings and export entries are retained');
    if (workbench) {
      await page.locator('#importButton').click();
      assert.ok(await page.locator('#atlasFile').isVisible()); assert.ok(await page.locator('#atlasSpace').isVisible());
      await page.locator('#analysisBundleImport summary').click(); assert.ok(await page.locator('#analysisBundleFile').isVisible());
      await page.locator('#importDialog button[aria-label="关闭"]').click();
      check('Volume import, MNI declaration and saved-analysis import are retained');
      await page.setViewportSize({width:1440,height:1200}); await sliceAspect();
      check('Tall work areas keep slice image and click-coordinate aspect ratios consistent');
    }
    for (const viewport of [{ width: 768, height: 1024 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport); await fits(viewport.width + 'px');
      if(workbench)await sliceAspect();
      await page.mouse.move(1, 1); await capture('after-' + viewport.width);
      await page.locator('#mobileList').click(); assert.ok(await page.locator('#search').isVisible());
      await page.keyboard.press('Escape');
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('#nativeMode').click(); await ready();
    assert.equal(await page.evaluate(() => window.brainDebug.state.mode), 'surface');
    assert.equal(await page.locator('#slicesPanel').isVisible(), false);
    if (workbench) {
      const box=await page.locator('.model-panel').boundingBox();
      assert.ok(box.width>1400 && box.y+box.height<=1002,'Surface viewer must use the full width without a clipped footer');
    }
    assert.ok(await page.locator('#mobileList').isVisible()); await capture('after-surface');
    check('The existing surface mode remains accessible');
    await page.locator('#importButton').click(); assert.ok(await page.locator('#nativeLabels').isVisible());
    check('Surface file import remains accessible');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.requests, []);
  }
  report.passed = true;
} catch (error) {
  report.failure = { message: error.message, stack: error.stack };
  if (page) { try { await capture(before ? 'before-failure' : 'after-failure'); } catch {} }
  throw error;
} finally {
  await writeFile(resolve(out, before ? 'before-validation.json' : 'style-validation.json'), JSON.stringify(report, null, 2));
  await browser.close();
}
