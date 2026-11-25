import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright-core';
import { parseSurfaceLabelFile } from '../src/surface-formats.js';
import { createSurfaceDataset, decodeSurfaceTemplate } from '../src/surface-data.js';

// Run against the actual standalone delivery, with all network access blocked.
// Geometry/parser unit tests provide the independent small-fixture checks;
// this script verifies that real bundled files survive the browser/UI pipeline.
const sourceRoot = resolve(import.meta.dirname, '..');
const assetRoot = resolve(sourceRoot, 'public/surface');
const outputRoot = resolve(sourceRoot, 'test-results/native-surface-20261102');
const entry = resolve(sourceRoot, '../3D_brain.html');
const entryURL = process.env.BRAIN_TEST_URL || pathToFileURL(entry).href;
await mkdir(outputRoot, { recursive: true });
const manifest = JSON.parse(await readFile(resolve(assetRoot, 'manifest.json'), 'utf8'));
const definition = manifest.templates.find(template => template.id === manifest.demo.templateId);
const template = { ...definition, hemispheres: {} };
for (const [side, item] of Object.entries(definition.hemispheres)) {
  template.hemispheres[side] = decodeSurfaceTemplate(await readFile(resolve(assetRoot, item.file)));
}
const ciftiPath = resolve(assetRoot, manifest.demo.file);
const giftiPaths = ['left', 'right'].map(side => resolve(assetRoot, definition.demoLabels[side].file));
const cifti = await parseSurfaceLabelFile(await readFile(ciftiPath), { name: manifest.demo.file });
const giftis = await Promise.all(giftiPaths.map(async (file, index) => ({
  parsed: await parseSurfaceLabelFile(await readFile(file), { name: definition.demoLabels[['left', 'right'][index]].file }),
  hemisphere: ['left', 'right'][index],
})));
const expectedCifti = createSurfaceDataset([{ parsed: cifti }], template);
const expectedGifti = createSurfaceDataset(giftis, template);
const fingerprint = values => {
  let hash = 2166136261;
  for (const value of values) { hash ^= value; hash = Math.imul(hash, 16777619); }
  return (hash >>> 0).toString(16).padStart(8, '0');
};
const expectedParts = expectedCifti.parts.map(part => ({
  hemisphere: part.hemisphere,
  vertices: part.vertexLabels.length,
  labelsHash: fingerprint(part.vertexLabels),
  geometryHash: fingerprint(new Uint32Array(part.positions.buffer, part.positions.byteOffset, part.positions.length)),
}));
assert.deepEqual(expectedGifti.parts.map(part => fingerprint(part.vertexLabels)), expectedParts.map(part => part.labelsHash),
  'Real paired GIfTI and real CIFTI must assign identical labels at every vertex before browser testing.');
const report = {
  schema: '3d-brain-native-surface-browser-check-v1', started_at_utc: new Date().toISOString(),
  entry, html_sha256: createHash('sha256').update(await readFile(entry)).digest('hex'),
  network_policy: 'HTTP and HTTPS blocked; standalone file and user-provided local files only',
  expected: { templateId: definition.id, regions: expectedCifti.labels.size, parts: expectedParts },
  checks: [], screenshots: [], page_errors: [], blocked_requests: [],
  scope: 'Real-file browser integration and categorical display consistency; not independent anatomical validation.',
};
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true, args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
});
let page;
try {
  report.browser_version = browser.version();
  page = await browser.newPage({ viewport: { width: 1440, height: 960 }, deviceScaleFactor: 1 });
  page.on('pageerror', error => report.page_errors.push(error.message));
  await page.route(/^https?:\/\//, route => { report.blocked_requests.push(route.request().url()); return route.abort(); });
  const state = () => page.evaluate(() => window.brainDebug.state);
  const ready = () => page.waitForFunction(() => document.body.dataset.ready === 'true', {}, { timeout: 120000 });
  const nativeReady = () => page.waitForFunction(() => document.body.dataset.ready === 'true'
    && window.brainDebug.scene.nativeVisible && window.brainDebug.scene.nativeLayer, {}, { timeout: 120000 });
  const snapshot = () => page.evaluate(() => {
    const layer = window.brainDebug.scene.nativeLayer;
    const hash = values => { let h = 2166136261; for (const value of values) { h ^= value; h = Math.imul(h, 16777619); } return (h >>> 0).toString(16).padStart(8, '0'); };
    return {
      metadata: layer.metadata, selected: layer.selected, visible: layer.group.visible,
      regions: layer.regions.map(region => ({ id: region.id, count: region.count, areaMM2: region.areaMM2,
        neighborIds: region.neighborIds, renderedTriangleCount: region.renderedTriangleCount })),
      labels: [...layer.labels].map(([id, label]) => ({ id, name: label.name, hemisphere: label.hemisphere })),
      parts: layer.parts.map(part => ({ hemisphere: part.hemisphere, vertices: part.vertexLabels.length,
        labelsHash: hash(part.vertexLabels), geometryHash: hash(new Uint32Array(part.positions.buffer, part.positions.byteOffset, part.positions.length)) })),
      boundaries: layer.boundaryLines.visible, boundarySegments: layer.data.segments,
      displayFaces: layer.data.renderTriangles, drawFaces: layer.mesh.geometry.index?.count / 3 || layer.data.renderTriangles,
      clipPlanes: layer.mesh.material.clippingPlanes.length, flipFaces: layer.options.flipFaces,
    };
  });
  const check = (name, details = {}) => { report.checks.push({ name, passed: true, ...details }); console.log('PASS', name); };
  const capture = async name => {
    await page.mouse.move(1, 1);
    await page.evaluate(async () => { await document.fonts.ready; for (let frame = 0; frame < 5; frame++) await new Promise(requestAnimationFrame); });
    const file = resolve(outputRoot, name + '.png'); await page.screenshot({ path: file, fullPage: true }); report.screenshots.push({ file, viewport: page.viewportSize() });
  };
  const closePicker = async () => { if (await page.locator('#sidebar').isVisible()) await page.keyboard.press('Escape'); };
  const picker = async () => { if (!await page.locator('#sidebar').isVisible()) await page.locator('#mobileList').click(); };
  const settings = async () => { await closePicker(); if (!await page.locator('#displaySettings').evaluate(el => el.matches(':popover-open'))) await page.locator('#settingsButton').click(); };
  const assertNativeParts = async name => {
    const actual = await snapshot(); assert.deepEqual(actual.parts, expectedParts, name + ': every vertex label and template coordinate is preserved');
    assert.equal(actual.regions.length, 100); assert.ok(actual.regions.every(region => region.areaMM2 > 0 && region.count > 0));
    assert.deepEqual(actual.labels, [...expectedCifti.labels].map(([id, label]) => ({ id, name: label.name, hemisphere: label.hemisphere })));
    return actual;
  };
  const importLabels = async (files, templateId = definition.id) => {
    await closePicker(); await page.locator('#importButton').click();
    await page.locator('#nativeTemplate').selectOption(templateId);
    await page.locator('#nativeLabels').setInputFiles(files);
    await page.waitForFunction(() => !document.getElementById('nativeMap').disabled, {}, { timeout: 30000 });
    const assignments = await page.locator('#nativeFileAssignments select[data-file-index]').all();
    for (const assignment of assignments) {
      const index = Number(await assignment.getAttribute('data-file-index'));
      await assignment.selectOption(index === 0 ? 'left' : 'right');
    }
    await page.locator('#loadNativeFiles').click();
  };

  await page.goto(entryURL); await ready();
  const originalVolume = await state(); assert.equal(originalVolume.regions, 100);
  await page.locator('#nativeMode').click(); await nativeReady();
  const initialNative = await assertNativeParts('Bundled CIFTI demo');
  assert.equal(await page.locator('#slicesPanel').isVisible(), false);
  assert.equal(await page.locator('#volumeViews').isVisible(), false);
  assert.equal(initialNative.clipPlanes, 0); assert.ok(initialNative.boundarySegments > 0); assert.equal(initialNative.boundaries, true);
  check('Offline native demo preserves real CIFTI labels and template vertices', { parts: initialNative.parts, regions: initialNative.regions.length, border_segments: initialNative.boundarySegments });
  await capture('integrated-surface-desktop');

  await picker(); await page.locator('#search').fill(expectedCifti.labels.get(15).name);
  await page.locator('.region-row[data-id="15"]').click(); assert.equal((await state()).selected, 15);
  assert.equal((await snapshot()).selected, 15);
  await page.locator('#regionDetails').click();
  assert.match(await page.locator('#countCaption').textContent(), /顶点/); assert.match(await page.locator('#sizeCaption').textContent(), /mm²/);
  assert.equal(Number((await page.locator('#voxelCount').textContent()).replaceAll(',', '')), initialNative.regions.find(region => region.id === 15).count);
  assert.ok(Number((await page.locator('#regionVolume').textContent()).replaceAll(',', '')) > 0);
  await page.locator('#regionDialog button[aria-label="关闭脑区详情"]').click();
  await picker(); await page.locator('[data-language="en"]').click();
  assert.ok((await page.locator('#selectedName').textContent()).length > 0);
  await page.locator('#search').fill(''); await page.locator('#hemisphere').selectOption('left');
  assert.equal(await page.locator('.region-row').count(), 50);
  await page.locator('#hemisphere').selectOption('right'); assert.equal(await page.locator('.region-row').count(), 50);
  await page.locator('#hemisphere').selectOption('all'); await page.locator('[data-language="zh"]').click(); await closePicker();
  check('Name matching, selection, hemisphere filters and surface-only statistics');
  await capture('integrated-surface-selected');

  await settings(); await page.locator('#nativeBoundaries').uncheck(); assert.equal((await snapshot()).boundaries, false);
  await page.locator('#nativeBoundaries').check(); assert.equal((await snapshot()).boundaries, true);
  await page.locator('#isolate').check();
  assert.equal((await snapshot()).drawFaces, initialNative.regions.find(region => region.id === 15).renderedTriangleCount);
  await page.locator('#isolate').uncheck(); await page.locator('#opacity').fill('70');
  await page.locator('#clip').fill('70'); assert.equal((await snapshot()).clipPlanes, 1);
  await page.locator('#clip').fill('100'); assert.equal((await snapshot()).clipPlanes, 0);
  await page.locator('#opacity').fill('100'); await page.locator('#flipFaces').check(); assert.equal((await snapshot()).flipFaces, true);
  await page.locator('#flipFaces').uncheck(); await page.keyboard.press('Escape');
  await assertNativeParts('Reversible display controls'); check('Boundaries, isolation, crop and face flip preserve labels and coordinates');

  await page.locator('#clearSelection').click();
  const canvas = page.locator('#scene canvas'), bounds = await canvas.boundingBox(); let picked = null;
  for (const [x, y] of [[.5, .5], [.4, .5], [.6, .45], [.5, .65], [.45, .4]]) {
    await canvas.click({ position: { x: bounds.width * x, y: bounds.height * y } });
    if ((await state()).selected !== null) { picked = await state(); break; }
  }
  assert.ok(picked, 'A visible colored surface parcel can be selected by a real browser click.');
  assert.equal(picked.pickerMode, 'position'); assert.ok(picked.rawPickWorld?.length === 3);
  const hitRegion = initialNative.regions.find(region => region.id === picked.selected);
  assert.ok(picked.candidateIds.includes(picked.selected));
  assert.ok(picked.candidateIds.every(id => id === picked.selected || hitRegion.neighborIds.includes(id)), 'Candidates come from actual label adjacency, not arbitrary Euclidean proximity.');
  await closePicker(); check('Actual surface click selects a visible region and offers adjacent labels', { hit_id: picked.selected, candidate_ids: picked.candidateIds });

  await importLabels(giftiPaths); await page.waitForFunction(() => !document.getElementById('nativeImportDialog').open, {}, { timeout: 120000 }); await nativeReady();
  await assertNativeParts('Paired GIfTI import'); check('Real paired GIfTI import exactly matches CIFTI at every vertex');
  await importLabels([ciftiPath]); await page.waitForFunction(() => !document.getElementById('nativeImportDialog').open, {}, { timeout: 120000 }); await nativeReady();
  const beforeInvalid = await assertNativeParts('CIFTI reimport'); check('Real CIFTI import retains source names and categorical labels');

  await importLabels([ciftiPath], 'fsaverage5');
  await page.waitForFunction(() => !document.getElementById('nativeImportError').hidden, {}, { timeout: 30000 });
  assert.match(await page.locator('#nativeImportError').textContent(), /顶点|不匹配|模板/);
  assert.deepEqual((await snapshot()).parts, beforeInvalid.parts); assert.equal((await snapshot()).regions.length, beforeInvalid.regions.length);
  await page.locator('#nativeImportDialog button[aria-label="关闭表面标签导入"]').click();
  check('Incompatible fsaverage template is rejected while current native data survives');

  await page.locator('#volumeMode').click(); await ready(); assert.equal(await page.locator('#slicesPanel').isVisible(), true);
  assert.equal((await state()).regions, originalVolume.regions); assert.equal((await state()).meshes, originalVolume.meshes);
  assert.equal(await page.evaluate(() => window.brainDebug.scene.nativeVisible), false);
  await page.locator('#nativeMode').click(); await nativeReady(); await assertNativeParts('Switch back to surface');
  check('Voxel and native surface modes both survive switching');

  // Re-enter an already retained native dataset while a fresh volume worker is
  // still building. Its late messages must not replace surface labels or mode.
  await page.locator('#volumeMode').click(); await ready();
  await page.locator('#importButton').click(); await page.locator('#demoButton').click();
  await page.waitForFunction(() => document.body.dataset.ready === 'building'
    && window.brainDebug.state.generated < window.brainDebug.state.total, {}, { timeout: 30000 });
  const duringVolumeBuild = await state(); assert.equal(duringVolumeBuild.mode, 'volume');
  await page.locator('#nativeMode').click(); await nativeReady();
  await assertNativeParts('Switch while the volume worker is running');
  assert.equal((await state()).mode, 'surface'); assert.equal((await state()).generated, (await state()).total);
  check('Native geometry and labels survive switching during an active volume worker', {generated_at_switch:duringVolumeBuild.generated,total:duringVolumeBuild.total});

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(async () => { for (let frame = 0; frame < 3; frame++) await new Promise(requestAnimationFrame); });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const projected = await page.evaluate(() => {
    const scene=window.brainDebug.scene,layer=scene.nativeLayer;
    scene.camera.updateMatrixWorld(true);layer.group.updateMatrixWorld(true);
    const point=scene.camera.position.clone(),extent={minX:Infinity,maxX:-Infinity,minY:Infinity,maxY:-Infinity};
    for(const part of layer.parts)for(let at=0;at<part.positions.length;at+=3){
      point.fromArray(part.positions,at).applyMatrix4(layer.mesh.matrixWorld).project(scene.camera);
      extent.minX=Math.min(extent.minX,point.x);extent.maxX=Math.max(extent.maxX,point.x);
      extent.minY=Math.min(extent.minY,point.y);extent.maxY=Math.max(extent.maxY,point.y);
    }
    return extent;
  });
  assert.ok(projected.minX>=-1.01&&projected.maxX<=1.01&&projected.minY>=-1.01&&projected.maxY<=1.01,
    `After the responsive resize the complete template must remain inside the canvas: ${JSON.stringify(projected)}`);
  await picker(); assert.ok(await page.locator('.region-row').count() > 0); await page.locator('#closeList').click();
  await settings(); const box = await page.locator('#displaySettings').boundingBox(); assert.ok(box.x >= 0 && box.x + box.width <= 391);
  await page.keyboard.press('Escape'); await capture('integrated-surface-mobile');
  check('390 px layout retains name selection, controls and the entire brain without clipping', {projected_template_bounds:projected});
  assert.deepEqual(report.page_errors, []); assert.deepEqual(report.blocked_requests, []);
  report.passed = true;
} catch (error) {
  report.passed = false; report.failure = { message: error.message, stack: error.stack };
  if (page) { try { await page.screenshot({ path: resolve(outputRoot, 'integrated-failure.png'), fullPage: true }); report.state_at_failure = await page.evaluate(() => window.brainDebug?.state); } catch {} }
  throw error;
} finally {
  await writeFile(resolve(outputRoot, 'integrated-browser-report.json'), JSON.stringify(report, null, 2) + '\n');
  await browser.close();
}
