/** Run after the static site build and the MRIcroGL probe manifest are complete. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { chromium } from 'playwright-core';

const docs = resolve(import.meta.dirname, '../docs');
const report = resolve(import.meta.dirname, '../.cache/verify_report');
const output = resolve(report, 'ui_shots');
const probes = JSON.parse(await readFile(resolve(report, 'mricrogl_manifest.json'), 'utf8'));
const truth = JSON.parse(await readFile(resolve(report, 'coord_ground_truth.json'), 'utf8'));
const types = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.wasm': 'application/wasm', '.txt': 'text/plain',
};

async function serve(request, response) {
  try {
    const url = new URL(request.url, 'http://localhost');
    const path = resolve(docs, '.' + decodeURIComponent(url.pathname));
    if (!path.startsWith(docs + sep)) return response.writeHead(403).end();
    const data = await readFile(path);
    response.writeHead(200, {
      'content-type': types[extname(path)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    }).end(data);
  } catch {
    response.writeHead(404).end();
  }
}

async function capture(browser, origin, atlas, probe) {
  const { point, animal } = probe;
  const expected = truth.atlases[atlas].samples.find(sample =>
    sample.kind === 'landmark' && sample.point.every((value, axis) => value === point[axis])
  );
  assert.ok(expected, 'Missing SimpleITK probe for ' + atlas);
  const page = await browser.newPage({
    viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1, serviceWorkers: 'block',
  });
  try {
    const url = new URL(animal ? '/animal/index.html' : '/index.html', origin);
    url.searchParams.set('atlas', atlas);
    url.searchParams.set(animal ? 'coord' : 'mni', point.join(','));
    await page.route('**/*', route => {
      const target = new URL(route.request().url());
      if (target.origin !== origin) return route.abort();
      return route.continue();
    });
    await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(({ atlas, point }) => {
      const state = window.brainDebug?.state;
      const active = window.brainAtlasDebug?.()?.id;
      const matches = values => values && point.every((value, axis) => value === values[axis]);
      return document.body.dataset.ready === 'true' && active === atlas
        && matches(state?.coordinate?.point) && matches(state?.world) && !state.smoothingBusy;
    }, { atlas, point }, { timeout: 90000 });
    // Use the application's checkbox handler even when the settings menu is closed.
    await page.locator('#openInspector').evaluate(toggle => {
      if (!toggle.checked) toggle.click();
    });
    await page.locator('#slicesTab').click();
    await page.waitForFunction(() => {
      const canvases = [...document.querySelectorAll('#slices canvas')];
      return canvases.length === 3 && canvases.every(canvas =>
        canvas.width > 1 && canvas.height > 1 && canvas.getBoundingClientRect().width > 1
      );
    });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(900);
    const state = await page.evaluate(() => {
      const { coordinate, world } = window.brainDebug.state;
      return { point: coordinate.point, id: coordinate.id, world };
    });
    assert.deepEqual(state.point, point);
    assert.deepEqual(state.world, point);
    assert.equal(state.id, expected.ids.at(-1) ?? null);
    const bytes = await page.screenshot({
      path: resolve(output, atlas + '.png'), animations: 'disabled',
    });
    return {
      ...state, route: url.pathname + url.search, voxel: expected.voxel,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  } finally {
    await page.close();
  }
}

assert.equal(Object.keys(probes).length, 7);
await mkdir(output, { recursive: true });
const server = createServer(serve);
server.listen(0, '127.0.0.1');
await once(server, 'listening');
let browser;
try {
  const origin = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const manifest = {};
  for (const [atlas, probe] of Object.entries(probes)) {
    manifest[atlas] = await capture(browser, origin, atlas, probe);
    console.log(atlas, manifest[atlas].point);
  }
  await writeFile(resolve(report, 'ui_shots_manifest.json'), JSON.stringify(manifest, null, 2));
} finally {
  await browser?.close();
  server.close();
}
