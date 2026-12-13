/** Capture only the built viewer's WebGL buffer. All appearance changes die with the page. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { chromium } from 'playwright-core';

const docs = resolve(import.meta.dirname, '../docs');
const report = resolve(import.meta.dirname, '../.cache/verify_report');
const output = resolve(report, 'unified_3d');
const spec = JSON.parse(await readFile(resolve(import.meta.dirname, 'verify-visual-spec.json')));
const views = [
  { axis: 'left', zh: '左外侧', en: 'Left Lateral' },
  { axis: 'right', zh: '右外侧', en: 'Right Lateral' },
  { axis: 'top', zh: '背侧俯视', en: 'Dorsal' },
  { axis: null, zh: '3/4 立体透视', en: 'Oblique' },
];
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain',
};

async function serve(request, response) {
  try {
    const url = new URL(request.url, 'http://localhost');
    // The static capture server has no analytics backend.
    if (url.pathname === '/api/visits') return response.writeHead(204).end();
    const path = resolve(docs, '.' + decodeURIComponent(url.pathname));
    if (!path.startsWith(docs + sep)) return response.writeHead(403).end();
    const data = await readFile(path);
    response.writeHead(200, {
      'content-type': types[extname(path)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    }).end(data);
  } catch {
    console.warn('Missing local resource', request.url);
    response.writeHead(404).end();
  }
}

function composePanel({ settings, palette, views }) {
  const viewer = window.brainDebug.scene;
  const ids = settings.rois.map(roi => roi.id);
  viewer.setBackground('#f5f6f3');
  viewer.setOptions({ colorStyle: 'ivory', opacity: 1 });
  viewer.setNetworkRegions(ids, { dimOthers: true });
  const materials = ids.map((id, index) => {
    const mesh = viewer.regions.get(id);
    if (!mesh?.visible) throw Error('Missing ROI mesh ' + id);
    const material = mesh.material;
    material.color.set(palette[index].hex);
    // Draw the landmarks after the translucent cortex to retain deep structures.
    material.transparent = true;
    material.opacity = 1;
    material.depthWrite = true;
    material.emissive.copy(material.color);
    material.emissiveIntensity = 0.22;
    // Retain the viewer's concavity and shadow cues, but keep specular highlights
    // from washing the reference colour out to white.
    const shadeSurface = material.onBeforeCompile;
    material.onBeforeCompile = shader => {
      shadeSurface(shader);
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        'outgoingLight = min(outgoingLight, diffuse);\n#include <opaque_fragment>',
      );
    };
    material.needsUpdate = true;
    return '#' + material.color.getHexString().toUpperCase();
  });

  const panel = document.createElement('canvas');
  panel.width = 1600;
  panel.height = 1080;
  const ctx = panel.getContext('2d');
  ctx.fillStyle = '#f5f6f3';
  ctx.fillRect(0, 0, panel.width, panel.height);
  ctx.imageSmoothingQuality = 'high';

  function label(text, x, y, size, colour, weight = 400) {
    ctx.fillStyle = colour;
    ctx.font = weight + ' ' + size + 'px "Microsoft YaHei", sans-serif';
    ctx.fillText(text, x, y);
    return ctx.measureText(text).width;
  }

  label(settings.title, 38, 41, 27, '#20333e', 700);
  ctx.textAlign = 'right';
  label('3D_brain    /    ' + settings.space, 1562, 40, 21, '#516973');
  ctx.textAlign = 'left';
  settings.rois.forEach((roi, index) => {
    const x = 40 + index * 516;
    ctx.beginPath();
    ctx.arc(x + 13, 90, 13, 0, Math.PI * 2);
    ctx.fillStyle = palette[index].hex;
    ctx.fill();
    label(roi.zh, x + 42, 84, 23, '#233741', 600);
    label(roi.en + '    ·    ID ' + roi.id, x + 42, 114, 18, '#536972');
  });
  ctx.fillStyle = '#d9dfdd';
  ctx.fillRect(36, 138, 1528, 2);
  ctx.fillRect(800, 162, 1, 894);
  ctx.fillRect(36, 610, 1528, 1);

  // Trim the actual projected silhouette instead of zooming a fixed 3D bounding sphere.
  const source = viewer.renderer.domElement;
  const scratch = document.createElement('canvas');
  scratch.width = source.width;
  scratch.height = source.height;
  const buffer = scratch.getContext('2d', { willReadFrequently: true });
  const directions = views.map((view, index) => {
    viewer.resetView(view.axis ?? undefined);
    viewer.renderer.render(viewer.scene, viewer.camera);
    buffer.drawImage(source, 0, 0);
    const { width, height } = scratch;
    const pixels = buffer.getImageData(0, 0, width, height).data;
    let left = width;
    let right = 0;
    let top = height;
    let bottom = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const offset = (y * width + x) * 4;
        if (pixels[offset] >= 241 && pixels[offset + 1] >= 242 && pixels[offset + 2] >= 239) {
          continue;
        }
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
    if (right <= left || bottom <= top) throw Error('Empty view ' + view.en);
    const cropWidth = right - left + 1;
    const cropHeight = bottom - top + 1;
    const scale = Math.min(710 / cropWidth, 394 / cropHeight);
    const x = (index % 2) * 800;
    const y = 140 + Math.floor(index / 2) * 470;
    const targetWidth = scale * cropWidth;
    const targetHeight = scale * cropHeight;
    ctx.drawImage(
      scratch, left, top, cropWidth, cropHeight,
      x + (800 - targetWidth) / 2, y + 253 - targetHeight / 2, targetWidth, targetHeight,
    );
    const labelWidth = label(view.zh, x + 40, y + 39, 21, '#304953', 600);
    label(view.en, x + 56 + labelWidth, y + 39, 19, '#627780');
    return viewer.camera.position.clone().sub(viewer.controls.target).normalize().toArray();
  });
  // Count pixels below the legend so a missing mesh cannot pass on its swatch alone.
  const body = ctx.getImageData(0, 140, panel.width, panel.height - 140).data;
  const counts = {};
  for (const { hex } of palette) {
    const rgb = Number.parseInt(hex.slice(1), 16);
    let matches = 0;
    for (let offset = 0; offset < body.length; offset += 4) {
      const value = (body[offset] << 16) | (body[offset + 1] << 8) | body[offset + 2];
      if (value === rgb) matches++;
    }
    if (!matches) throw Error('Missing landmark colour ' + hex);
    counts[hex] = matches;
  }
  return { png: panel.toDataURL(), directions, materials, counts };
}

async function capture(browser, origin, atlas, settings) {
  const page = await browser.newPage({
    viewport: { width: 1400, height: 900 },
    deviceScaleFactor: 2,
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  try {
    const url = new URL(settings.animal ? '/animal/index.html' : '/index.html', origin);
    url.searchParams.set('atlas', atlas);
    await page.route('**/*', route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      return route.fulfill({ status: 204 });
    });
    await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(id => {
      const state = window.brainDebug?.state;
      return state?.ready && document.body.dataset.ready === 'true'
        && window.brainAtlasDebug?.()?.id === id && state.meshes > 0 && !state.smoothingBusy;
    }, atlas, { timeout: 120000 });
    await page.addStyleTag({ content: [
      'body * {',
      '  visibility: hidden !important;',
      '}',
      'canvas {',
      '  visibility: visible !important;',
      '}',
    ].join('\n') });
    await page.evaluate(() => document.fonts.ready);
    const { png, materials, directions, counts } = await page.evaluate(composePanel, {
      settings, palette: spec.palette, views,
    });
    assert.deepEqual(materials, spec.palette.map(colour => colour.hex));
    assert.equal(new Set(directions.map(String)).size, 4);
    assert.deepEqual(errors, []);
    const bytes = Buffer.from(png.split(',')[1], 'base64');
    await writeFile(resolve(output, atlas + '.png'), bytes);
    return {
      route: url.pathname + url.search,
      ids: settings.rois.map(roi => roi.id),
      materials, directions, errors, size: [1600, 1080], rgb_counts: counts,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  } finally {
    await page.close();
  }
}

async function contactSheet(browser) {
  const page = await browser.newPage();
  const images = [];
  for (const id of Object.keys(spec.atlases)) {
    const bytes = await readFile(resolve(output, id + '.png'));
    images.push('data:image/png;base64,' + bytes.toString('base64'));
  }
  const png = await page.evaluate(async sources => {
    const sheet = document.createElement('canvas');
    sheet.width = 1624;
    sheet.height = 2200;
    const ctx = sheet.getContext('2d');
    ctx.fillStyle = '#d9dfdd';
    ctx.fillRect(0, 0, sheet.width, sheet.height);
    ctx.imageSmoothingQuality = 'high';
    for (const [index, src] of sources.entries()) {
      const image = new Image();
      image.src = src;
      await image.decode();
      const x = index === sources.length - 1 ? 412 : 8 + (index % 2) * 808;
      ctx.drawImage(image, x, 8 + Math.floor(index / 2) * 548, 800, 540);
    }
    return sheet.toDataURL();
  }, images);
  await page.close();
  const bytes = Buffer.from(png.split(',')[1], 'base64');
  await writeFile(resolve(report, 'unified_3d_sheet.png'), bytes);
}

await mkdir(output, { recursive: true });
const server = createServer(serve);
server.listen(0, 'localhost');
await once(server, 'listening');
let browser;
try {
  const origin = 'http://localhost:' + server.address().port;
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const manifest = {};
  for (const [atlas, settings] of Object.entries(spec.atlases)) {
    manifest[atlas] = await capture(browser, origin, atlas, settings);
    console.log(atlas, manifest[atlas].materials, manifest[atlas].errors);
  }
  await contactSheet(browser);
  await writeFile(resolve(report, 'unified_3d_manifest.json'), JSON.stringify(manifest, null, 2));
} finally {
  await browser?.close();
  server.close();
}
