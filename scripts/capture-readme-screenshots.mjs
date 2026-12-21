import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { server } from './serve.mjs';

const output = resolve(import.meta.dirname, '../assets/screenshots');
const verification = resolve(import.meta.dirname, '../test-results/slice-verify');
const reportChecks = resolve(import.meta.dirname, '../test-results/verify-page');
const offlineReport = pathToFileURL(resolve(
  import.meta.dirname,
  '../docs/downloads/3D_brain-verification-report.html'
));
const harvardOxford = '/?atlas=anatomical-mni152';
const t1wUnderlayPath = '/underlay/mni152-t1w-1.5mm.nii.gz';
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browserOptions = existsSync(chrome) ? { executablePath: chrome } : { channel: 'msedge' };

async function showSlices(page, { expectT1w = true } = {}) {
  await page.locator('#openInspector').evaluate((toggle, expectT1w) => {
    // The function lens can reveal the drawer without running the underlay load callback.
    if (toggle.checked && expectT1w && !window.brainDebug.state.sliceUnderlay.loaded) {
      toggle.click();
    }
    if (!toggle.checked) toggle.click();
  }, expectT1w);
  await page.locator('#slicesTab').click();
  await page.waitForFunction(() => {
    const slices = [...document.querySelectorAll('#slices canvas')];
    return slices.length === 3 && slices.every(canvas => canvas.width > 1 && canvas.clientWidth);
  });
  if (!expectT1w) return;

  await page.waitForFunction(() => {
    const { loaded, active } = window.brainDebug.state.sliceUnderlay;
    return loaded && active && document.querySelector('#slices').dataset.underlay === 't1w';
  }, null, { timeout: 60000 });

  const planeSamples = await page.locator('#slices canvas').evaluateAll(canvases => {
    // Require both the dark air around the head and gray tissue within it on each plane.
    return canvases.map(canvas => {
      const ctx = canvas.getContext('2d');
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      let dark = 0;
      let tissue = 0;
      for (let offset = 0; offset < data.length; offset += 32) {
        const gray = data[offset];
        const opaqueGray = data[offset + 1] === gray && data[offset + 2] === gray
          && data[offset + 3] === 255;
        if (!opaqueGray) continue;
        if (gray <= 16) dark++;
        if (gray >= 48 && gray <= 224) tissue++;
      }
      return { dark, tissue };
    });
  });
  console.log('MNI152 T1w canvas samples (dark/tissue):', planeSamples);
  assert.equal(planeSamples.length, 3);
  assert.ok(
    planeSamples.every(({ dark, tissue }) => dark >= 100 && tissue >= 100),
    'Each MNI152 T1w slice must contain dark background and gray tissue pixels',
  );
}

async function showLandmark(page) {
  // Choosing from the unfiltered list keeps the cortex opaque and uses its voxel anchor.
  const landmark = page.locator('.region-row[data-id="7"]').filter({ hasText: '左侧额中回' });
  await landmark.evaluate(row => row.click());
  await page.waitForFunction(() => {
    const { scene, state } = window.brainDebug;
    return state.selected === 7 && !scene.isDepthRevealed()
      && [...scene.regions.values()].every(mesh => mesh.material.opacity === 1);
  });
  await page.locator('#regionSummary .analysis-network-row').first().waitFor();
  await showSlices(page);
}

async function showDarkLandmark(page) {
  await page.locator('#backgroundPreset').evaluate(select => {
    select.value = 'dark';
    select.dispatchEvent(new Event('change'));
  });
  await page.waitForFunction(() => window.brainDebug.state.background.color === '#151a1f');
  await showLandmark(page);
}

async function showNetwork(page) {
  await page.locator('#lensNetwork').click();
  await page.locator('#networkSchemeBtn').click();
  const schemeMenu = page.locator('#networkSchemeMenu');
  await schemeMenu.waitFor();
  assert.equal(await schemeMenu.getByRole('option').count(), 8);
  await page.keyboard.press('Escape');
  await schemeMenu.waitFor({ state: 'hidden' });
  console.log('Network reference selector: 8 schemes');
  await page.locator('#networkPills [data-network-id="6"]').click();
  await page.waitForFunction(() => window.brainDebug.scene.networkMeta?.weights.size > 0);
  await showSlices(page);
}

async function showAnimal(page) {
  await page.waitForFunction(() => window.brainDebug.state.coordinate?.id != null);
  await showSlices(page, { expectT1w: false });
}

async function explode(page) {
  await page.locator('#explodeFactor').evaluate(slider => {
    slider.value = '68';
    slider.dispatchEvent(new Event('input'));
  });
  await page.waitForFunction(() => window.brainDebug.state.explode.factor === 0.68);
}

async function showHeatmap(page) {
  await page.locator('#lensFunction').click();
  await page.locator('.function-option').filter({ hasText: '工作记忆' }).first().click();
  await page.locator('.function-result-row').first().waitFor();
}

async function showSelectedHeatmap(page) {
  await showHeatmap(page);
  await page.locator('.function-result-row[data-region-id="7"]').click();
  await page.waitForFunction(() => {
    const { scene, state } = window.brainDebug;
    return state.selected === 7 && scene.functionColors?.has(7);
  });
  await showSlices(page);
}

async function checkViewport(page) {
  const dimensions = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert.ok(dimensions.scrollWidth <= dimensions.innerWidth, JSON.stringify(dimensions));
  return dimensions;
}

async function reportShot(page, name) {
  await page.mouse.move(1, 1);
  await page.evaluate(async () => {
    await document.fonts.ready;
    const visible = [...document.images].filter(image => image.getClientRects().length);
    await Promise.all(visible.map(image => image.decode()));
  });
  console.log(name, await checkViewport(page));
  return page.screenshot({ path: resolve(reportChecks, name + '.png'), animations: 'disabled' });
}

async function checkLightbox(page) {
  const dialog = page.getByRole('dialog');
  const viewer = dialog.locator('#viewer');
  await page.locator('.zoom:visible').first().click();
  assert.equal(await viewer.innerText(), '3D_brain · 四视角立体');
  assert.equal(await dialog.locator('li').count(), 3);
  await page.keyboard.press('Space');
  assert.equal(await viewer.innerText(), 'MRIcroGL · 3D 多视角');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await viewer.innerText(), '3D_brain · 四视角立体');
  await page.keyboard.press('ArrowRight');
  assert.equal(await viewer.innerText(), 'MRIcroGL · 3D 多视角');
  await dialog.locator('.blink').click();
  assert.equal(await viewer.innerText(), '3D_brain · 四视角立体');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
}

async function captureReport(browser, origin) {
  const errors = [];
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    locale: 'zh-CN',
    reducedMotion: 'reduce',
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('response', response => {
    if (!response.ok()) errors.push(response.status() + ' ' + response.url());
  });
  try {
    await mkdir(reportChecks, { recursive: true });
    await page.goto(origin + '/verify.html');
    await reportShot(page, 'verify-desktop-part1');
    await page.locator('[data-source="anatomical-mni152"] th a').click();
    await page.waitForFunction(() =>
      document.querySelector('#compare').getBoundingClientRect().top < 90
    );
    const comparison = await reportShot(page, 'verify-desktop-part2-3d');
    await checkLightbox(page);
    await page.getByRole('button', { name: '切面对照', exact: true }).click();
    await reportShot(page, 'verify-desktop-part2-slices');
    await page.locator('.zoom:visible').last().click();
    assert.equal(await page.locator('#viewer').innerText(), 'MRIcroGL · 切面对照');
    await page.getByRole('button', { name: '关闭' }).click();
    await page.keyboard.press('ArrowRight');
    assert.ok(page.url().endsWith('#compare=aal3'));
    await page.keyboard.press('ArrowLeft');
    assert.ok(page.url().endsWith('#compare=anatomical-mni152'));

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(origin + '/verify.html#compare');
    await page.reload();
    await reportShot(page, 'verify-mobile');
    await page.locator('select').selectOption('mouse-ccfv3');
    assert.ok(page.url().endsWith('#compare=mouse-ccfv3'));
    await checkLightbox(page);
    await page.locator('details summary').click();
    for (const width of [320, 390, 719, 720, 760, 768, 919, 920, 1024, 1180]) {
      await page.setViewportSize({ width, height: 844 });
      await checkViewport(page);
    }
    await page.context().setOffline(true);
    await page.goto(offlineReport.href + '#compare=macaque-nmt2');
    await page.locator('[data-panel="macaque-nmt2"]').waitFor();
    await checkLightbox(page);
    await page.evaluate(async () => {
      const images = [...document.querySelectorAll('article img')];
      for (const image of images) {
        image.loading = 'eager';
        await image.decode();
      }
    });
    assert.deepEqual(errors, []);
    await writeFile(resolve(output, '06-verify-comparison.png'), comparison);
    console.log('06-verify-comparison: all offline images decoded, no browser errors');
  } finally {
    await page.close();
  }
}

const scenes = [
  ['01-main-atlas-slices', harvardOxford, showLandmark],
  ['02-exploded-view', '/?atlas=aal3', explode],
  ['03-hcp1065-white-matter', '/?atlas=hcp1065-tracts', async page => {
    await page.waitForFunction(() => {
      const { glassBrain, regions } = window.brainDebug.state;
      return glassBrain.visible && regions === 46;
    });
  }],
  ['04-functional-heatmap', harvardOxford, showHeatmap],
  ['05-animal-brain', '/animal/?atlas=mouse-ccfv3&coord=-2.7,-2.6,-2.8', showAnimal],
];

const checks = [
  ['slice-dark-ivory', harvardOxford, showDarkLandmark],
  ['slice-glasser360-ivory', '/?atlas=glasser360', showSlices],
  ['slice-yeo-network', harvardOxford, showNetwork],
  ['slice-function-heatmap', harvardOxford, showSelectedHeatmap],
];

async function capture(browser, origin, [name, path, prepare], directory) {
  console.log(name);
  // Give the full ranking and long evidence cards room without scrolling through a row.
  let viewport = { width: 1440, height: 900 };
  if (prepare === showAnimal || prepare === showSelectedHeatmap) {
    viewport = { width: 1728, height: 1080 };
  }
  if (prepare === showHeatmap) viewport = { width: 1920, height: 1200 };
  const page = await browser.newPage({
    viewport,
    deviceScaleFactor: 1,
    locale: 'zh-CN',
    serviceWorkers: 'block',
  });
  const errors = [];
  try {
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.addInitScript(() => {
      localStorage.setItem('3d-brain-mail-dismissed-v1', '1');
      localStorage.setItem('3d-brain-slice-underlay-v1', 't1w');
    });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === t1wUnderlayPath) {
        // The static server uses dist, but the build copies this asset to docs only.
        const path = resolve(import.meta.dirname, '../public' + t1wUnderlayPath);
        return route.fulfill({ path });
      }
      return route.continue();
    });
    await page.goto(origin + path, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => {
      const state = window.brainDebug?.state;
      return document.body.dataset.ready === 'true' && state?.meshes && !state.smoothingBusy;
    }, null, { timeout: 90000 });
    await prepare(page);
    await page.mouse.move(1, 1);
    await page.evaluate(({ slices, heatmap }) => {
      const { scene } = window.brainDebug;
      scene.resetView();
      const { camera, controls } = scene;
      const distance = camera.position.distanceTo(controls.target);
      const direction = camera.position.clone().set(-1.8, 0.85, 0.85).normalize();
      const scale = window.brainDebug.state.edition === 'animal' ? 0.96 : 0.81;
      camera.position.copy(controls.target).addScaledVector(direction, distance * scale);
      // Leave room for the ranking drawer on the right.
      const width = window.innerWidth;
      const height = window.innerHeight;
      if (heatmap) camera.setViewOffset(width, height, 145, 0, width, height);
      if (slices) camera.setViewOffset(width, height, -12, 0, width, height);
      controls.update();
    }, {
      slices: await page.locator('#slices canvas').first().isVisible(),
      heatmap: prepare === showHeatmap,
    });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(document.getAnimations().filter(animation =>
        animation.effect.getTiming().iterations !== Infinity
      ).map(animation => animation.finished.catch(() => {})));
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
    const overflow = await page.evaluate(() => {
      const panels = document.querySelectorAll('#profilePanel, #functionResults');
      return [...panels]
        .filter(panel => panel.clientHeight && panel.scrollHeight > panel.clientHeight)
        .map(panel => panel.id);
    });
    if (overflow.length) throw new Error(`Clipped content in ${name}: ${overflow.join(', ')}`);
    assert.equal(await page.locator('#subscribePromptBar').isVisible(), false);
    assert.equal(await page.locator('#betaLabMenu:popover-open').count(), 0);
    const screenshot = await page.screenshot({ animations: 'disabled' });
    assert.deepEqual(errors, [], `Browser errors in ${name}:\n${errors.join('\n')}`);
    await writeFile(resolve(directory, name + '.png'), screenshot);
    console.log(`${name}: no console or page errors`);
  } finally {
    await page.close();
  }
}

await mkdir(output, { recursive: true });
await mkdir(verification, { recursive: true });
server.listen(0, '127.0.0.1');
await once(server, 'listening');
let browser;
try {
  const origin = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({
    ...browserOptions,
    headless: true,
    args: ['--enable-webgl', '--enable-unsafe-swiftshader'],
  });
  if (!process.argv.includes('--verify-only')) {
    for (const scene of scenes) await capture(browser, origin, scene, output);
    for (const check of checks) await capture(browser, origin, check, verification);
  }
  await captureReport(browser, origin);
} finally {
  await browser?.close();
  server.close();
}
