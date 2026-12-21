import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { server } from './serve.mjs';

const output = new URL('../public/guide-assets/', import.meta.url);
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const underlay = '/underlay/mni152-t1w-1.5mm.nii.gz';
const viewport = { width: 1200, height: 760 };

async function change(page, id, value) {
  await page.locator('#' + id).evaluate((control, value) => {
    if (control.type === 'checkbox') {
      if (control.checked !== value) control.click();
      return;
    }
    control.value = value;
    control.dispatchEvent(new Event('input'));
    control.dispatchEvent(new Event('change'));
  }, value);
}

async function ready(page, id) {
  await page.waitForFunction(id => {
    const state = window.brainDebug?.state;
    return state?.ready && state.selected === id && state.meshes && !state.smoothingBusy;
  }, id, { timeout: 90000 });
}

async function prepare(page, name) {
  const id = name === 'smooth' ? 9 : 41;
  const origin = 'http://127.0.0.1:' + server.address().port;
  await page.addInitScript(() => {
    localStorage.setItem('3d-brain-mail-dismissed-v1', '1');
    localStorage.setItem('3d-brain-slice-underlay-v1', 't1w');
  });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === underlay) {
      return route.fulfill({ path: resolve(import.meta.dirname, '../public' + underlay) });
    }
    return route.continue();
  });
  await page.goto(origin + '/?atlas=aal3&region=' + id);
  await ready(page, id);
  await change(page, 'backgroundPreset', 'dark');
  await change(page, 'openInspector', name === 't1w');
  if (name === 't1w') {
    await page.locator('#slicesTab').click();
    await page.waitForFunction(() => {
      const { loaded, active } = window.brainDebug.state.sliceUnderlay;
      return loaded && active && document.querySelector('#slices').dataset.underlay === 't1w';
    });
    const samples = await page.locator('#slices canvas').evaluateAll(planes =>
      planes.map(canvas => {
        const ctx = canvas.getContext('2d');
        const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
        let dark = 0;
        let tissue = 0;
        for (let offset = 0; offset < data.length; offset += 16) {
          const gray = data[offset];
          if (data[offset + 3] !== 255) continue;
          if (gray !== data[offset + 1] || gray !== data[offset + 2]) continue;
          if (gray <= 16) dark++;
          if (gray >= 48 && gray <= 224) tissue++;
        }
        return { dark, tissue };
      }));
    console.log(samples);
    assert(samples.length === 3 && samples.every(plane => plane.dark > 10 && plane.tissue > 10));
  }
  if (name === 'smooth') {
    // Disable surface smoothing so it cannot mask the voxel steps.
    await change(page, 'smoothing', '0');
    await ready(page, 9);
    await change(page, 'isolate', true);
  } else {
    await change(page, 'depthReveal', true);
    await change(page, 'depthOpacity', '32');
    await page.waitForFunction(() => window.brainDebug.state.glassBrain.contextActive);
  }
  await page.addStyleTag({ content: `
    body * {
      visibility: hidden !important;
    }
    #scene canvas,
    #regionInspector,
    #regionInspector * {
      visibility: visible !important;
    }
  ` });
  await page.mouse.move(1, 1);
}

async function configure(page, name, variant) {
  if (name === 't1w' && variant === 'off') {
    await page.locator('#sliceUnderlayToggle').click();
    await page.waitForFunction(() => !window.brainDebug.state.sliceUnderlay.active);
  }
  if (name === 'shell') {
    await change(page, 'shellStyle', variant);
    await page.waitForFunction(style => {
      const shell = window.brainDebug.state.glassBrain;
      return shell.visible && shell.contextActive && shell.style === style;
    }, variant);
  }
  if (name === 'smooth') {
    await change(page, 'smoothVox', variant);
    await ready(page, 9);
    await page.waitForFunction(value => {
      const { scene, state } = window.brainDebug;
      return scene.options.isolate && state.smoothing === 0 && state.smoothVox === value &&
        scene.regions.get(9)?.userData.voxelSmoothed === (value > 0);
    }, Number(variant));
  }
  await page.mouse.move(1, 1);
  return page.evaluate(async name => {
    await document.fonts.ready;
    const { scene } = window.brainDebug;
    const { camera, controls } = scene;
    scene.resetView();
    const direction = camera.position.clone().set(-1.8, 0.85, 0.65).normalize();
    camera.near = 0.01;
    camera.far = 2000;
    camera.updateProjectionMatrix();
    let distance = 310;
    if (name === 'smooth') {
      // Use a fixed world-space target across both mesh rebuilds.
      controls.target.set(-45, 29, 14);
      distance = 112;
    }
    camera.position.copy(controls.target).addScaledVector(direction, distance);
    if (name === 't1w') camera.setViewOffset(1200, 760, 155, 0, 1200, 760);
    controls.update();
    scene.needsRender = true;
    for (let frame = 0; frame < 6; frame++) {
      await new Promise(requestAnimationFrame);
    }
    return [...camera.matrixWorld.elements, ...camera.projectionMatrix.elements];
  }, name);
}

async function capture(page, name, variant) {
  const camera = await configure(page, name, variant);
  const png = await page.screenshot({ animations: 'disabled' });
  const result = await page.evaluate(async base64 => {
    const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = document.createElement('canvas');
    const { width, height } = bitmap;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    const encoded = canvas.toDataURL('image/webp', 0.90);
    const decoded = new Image();
    decoded.src = encoded;
    await decoded.decode();
    ctx.drawImage(decoded, 0, 0);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const previous = window.previousGuidePixels;
    let changed = 0;
    if (previous) {
      for (let index = 0; index < pixels.length; index += 4) {
        if (Math.abs(previous[index] - pixels[index]) > 10) changed++;
      }
    }
    window.previousGuidePixels = pixels;
    return { width, height, changed, data: encoded.split(',')[1] };
  }, png.toString('base64'));
  const bytes = Buffer.from(result.data, 'base64');
  const file = 'cmp-' + name + '-' + variant + '.webp';
  console.log(file, bytes.length, result.width, result.height, result.changed);
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
  assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
  assert.equal(bytes.readUInt32LE(4), bytes.length - 8);
  assert(bytes.length > 1000 && bytes.length < 220000);
  assert.deepEqual([result.width, result.height], [1800, 1140]);
  return { camera, bytes, file, changed: result.changed };
}

async function pair(browser, name, first, second) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1.5, serviceWorkers: 'block' });
  try {
    await prepare(page, name);
    const before = await capture(page, name, first);
    const after = await capture(page, name, second);
    assert(after.changed > 5000);

    assert(before.camera.every((value, index) => Math.abs(value - after.camera[index]) < 1e-7));
    for (const image of [before, after]) {
      await writeFile(new URL(image.file, output), image.bytes);
    }
  } finally {
    await page.close();
  }
}

await mkdir(output, { recursive: true });
server.listen(0, '127.0.0.1');
await once(server, 'listening');
let browser;
try {
  browser = await chromium.launch({
    ...(existsSync(chrome) ? { executablePath: chrome } : { channel: 'msedge' }),
    args: ['--enable-webgl', '--enable-unsafe-swiftshader'],
  });
  await pair(browser, 't1w', 'on', 'off');
  await pair(browser, 'shell', 'frosted', 'xray');
  await pair(browser, 'smooth', '0', '3');
} finally {
  await browser?.close();
  server.close();
}
