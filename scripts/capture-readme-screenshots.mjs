import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { server } from './serve.mjs';

const output = resolve(import.meta.dirname, '../assets/screenshots');
const verification = resolve(import.meta.dirname, '../test-results/slice-verify');
const harvardOxford = '/?atlas=anatomical-mni152';
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browserOptions = existsSync(chrome) ? { executablePath: chrome } : { channel: 'msedge' };

async function showSlices(page) {
  await page.locator('#openInspector').evaluate(toggle => {
    if (!toggle.checked) toggle.click();
  });
  await page.locator('#slicesTab').click();
  await page.waitForFunction(() => {
    const slices = [...document.querySelectorAll('#slices canvas')];
    return slices.length === 3 && slices.every(canvas => canvas.width > 1 && canvas.clientWidth);
  });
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
  await page.locator('#networkPills [data-network-id="6"]').click();
  await page.waitForFunction(() => window.brainDebug.scene.networkMeta?.weights.size > 0);
  await showSlices(page);
}

async function showAnimal(page) {
  await page.waitForFunction(() => window.brainDebug.state.coordinate?.id != null);
  await showSlices(page);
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

async function showReport(page) {
  // Fit the original metrics and gallery together without the intervening 12-atlas table.
  await page.addStyleTag({ content: `
    #summary,
    #overview > :not(.lead, .metrics),
    .orientation,
    .positions,
    #gallery .panel small,
    #gallery .panel details,
    .legend {
      display: none;
    }
    body {
      zoom: 0.89;
    }
    .lead .preview,
    .lead p {
      display: none;
    }
    .lead {
      display: block;
      margin: 0;
    }
    .lead h1 {
      font-size: 36px;
    }
    #gallery .panel:not([hidden]) {
      display: grid;
      grid-template-columns: 1.12fr 1.25fr 1.03fr;
      gap: 12px 20px;
    }
    #gallery .panel > h3:first-child {
      grid-column: 1 / -1;
      margin: 0;
    }
    .viewers {
      display: contents;
    }
    #gallery .panel figure {
      display: block;
      margin: 0;
      grid-row: 2 / 5;
    }
    #gallery .panel .four-views {
      grid-column: 1;
    }
    #gallery .viewers figure:first-child {
      grid-column: 2;
      grid-row: 2;
    }
    #gallery .viewers figure:last-child {
      grid-column: 3;
    }
    #gallery .panel > h3:not(:first-child) {
      margin: 0;
      font-size: 16px;
    }
    #gallery .panel figcaption {
      font-size: 16px;
      margin-bottom: 10px;
    }
    #gallery .panel img {
      max-height: 425px;
      object-fit: contain;
    }
    #gallery .panel .zoom {
      margin: 0;
    }
  ` });
  await page.evaluate(async () => {
    const images = [...document.images].filter(image => image.getClientRects().length);
    await Promise.all(images.map(image => image.decode()));
  });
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
  ['06-four-engine-verify', '/verify.html', showReport],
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
  try {
    page.on('pageerror', error => console.error(error.message));
    await page.route('**/*', route => {
      if (new URL(route.request().url()).origin !== origin) return route.abort();
      return route.continue();
    });
    await page.goto(origin + path, { waitUntil: 'domcontentloaded' });
    if (prepare !== showReport) {
      await page.waitForFunction(() => {
        const state = window.brainDebug?.state;
        return document.body.dataset.ready === 'true' && state?.meshes && !state.smoothingBusy;
      }, null, { timeout: 90000 });
    }
    await prepare(page);
    if (await page.locator('#floatingCard:visible').count()) {
      await page.addStyleTag({ content: `
        .bottom-left-badges {
          display: none;
        }
      ` });
    }
    await page.mouse.move(1, 1);
    if (prepare !== showReport) {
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
    }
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
    await page.screenshot({ path: resolve(directory, name + '.png'), animations: 'disabled' });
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
  for (const scene of scenes) await capture(browser, origin, scene, output);
  for (const check of checks) await capture(browser, origin, check, verification);
} finally {
  await browser?.close();
  server.close();
}
