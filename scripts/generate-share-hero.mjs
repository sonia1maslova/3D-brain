import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { createReadStream, statSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');

const ROOT = resolve('.');
const DOCS = resolve(ROOT, 'docs');
const OUT_FILE = resolve(ROOT, 'public/share-hero-g2b.webp');

const MIME = {
  '.html': 'text/html;charset=utf-8',
  '.css': 'text/css;charset=utf-8',
  '.js': 'text/javascript;charset=utf-8',
  '.json': 'application/json;charset=utf-8',
  '.gz': 'application/gzip',
  '.bin': 'application/octet-stream',
  '.ttf': 'font/ttf',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain;charset=utf-8',
};

const server = createServer((req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, '');
    let full = resolve(DOCS, pathname || 'index.html');
    if (!full.startsWith(DOCS + sep) && full !== DOCS) return res.writeHead(403).end();
    let st = statSync(full);
    if (st.isDirectory()) {
      full = resolve(full, 'index.html');
      st = statSync(full);
    }
    res.writeHead(200, {
      'content-type': MIME[extname(full).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store',
    });
    createReadStream(full).pipe(res);
  } catch {
    res.writeHead(404).end();
  }
});

await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
const baseUrl = `http://127.0.0.1:${server.address().port}/`;
const chromePath = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].find(candidate => candidate && existsSync(candidate));

const browser = await chromium.launch({
  executablePath: chromePath,
  headless: true,
  args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
});

try {
  const page = await browser.newPage({ viewport: { width: 1120, height: 880 }, deviceScaleFactor: 2 });
  await page.route('**/api/visits', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: '{"ok":false}',
  }));

  // Capture AAL3 Left Hippocampus (ID 41) in sculpted Frosted Gyral Glass Brain
  await page.goto(`${baseUrl}?atlas=aal3&region=41`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => document.body.dataset.ready === 'true' && window.brainDebug?.state?.selected === 41 && window.brainDebug?.state?.glassBrain?.loaded,
    null,
    { timeout: 90000 },
  );
  await page.waitForTimeout(300);

  await page.evaluate(() => {
    const hideSelectors = [
      '.topbar', '.spatial-dock-stack', '#orientationGizmo', '#floatingCard',
      '#regionInspector', '#sidebar', '#sidebarBackdrop', '#visitBadge',
      '.bottom-left-badges', '#subscribePromptBar', '#functionLegend', '#networkLegend',
    ];
    for (const sel of hideSelectors) {
      document.querySelectorAll(sel).forEach(el => { el.style.display = 'none'; });
    }
    const sc = window.brainDebug.scene;
    sc.setBackground('#f3f5f7');
    sc.setReferenceShellOptions({ style: 'frosted', opacity: 0.30 });
    sc.camera.position.set(-282, 54, 106);
    sc.controls.target.set(0, -8, 4);
    sc.controls.update();
    sc.renderNow?.();
  });
  await page.waitForTimeout(400);
  const brainDataUrl = await page.evaluate(() => window.brainDebug.scene.screenshot());

  // Extract seamless sculpted RGBA hero cutout (1120x900) with crisp sulcal contrast
  const webpBase64 = await page.evaluate(async ({ brainSrc }) => {
    const brainImg = await new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = rej;
      img.src = brainSrc;
    });

    const out = document.createElement('canvas');
    out.width = 1120;
    out.height = 900;
    const ctx = out.getContext('2d');
    const scale = Math.min(out.width / brainImg.width, out.height / brainImg.height) * 0.96;
    const bw = brainImg.width * scale;
    const bh = brainImg.height * scale;
    const bx = Math.round((out.width - bw) / 2);
    const by = Math.round((out.height - bh) / 2);
    ctx.drawImage(brainImg, bx, by, bw, bh);

    const imgData = ctx.getImageData(0, 0, out.width, out.height);
    const px = imgData.data;
    const sampleIdx = ((Math.max(0, by + 6) * out.width) + Math.max(0, bx + 6)) * 4;
    const bgR = px[sampleIdx];
    const bgG = px[sampleIdx + 1];
    const bgB = px[sampleIdx + 2];

    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] === 0) continue;
      const r = px[i];
      const g = px[i + 1];
      const b = px[i + 2];
      const diff = Math.max(Math.abs(r - bgR), Math.abs(g - bgG), Math.abs(b - bgB));
      if (diff <= 3) {
        px[i + 3] = 0;
        continue;
      }
      if (diff < 18) {
        px[i + 3] = Math.round(((diff - 3) / 15) * 255);
      }
      // Gently deepen neutral marble-gray cortical sulci without shifting cobalt blue hippocampus
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      if (sat < 26) {
        const lum = (r + g + b) / 3;
        const factor = lum < 238 ? 0.93 : 0.975;
        px[i] = Math.max(0, Math.round(r * factor));
        px[i + 1] = Math.max(0, Math.round(g * factor));
        px[i + 2] = Math.max(0, Math.round(b * Math.min(1, factor + 0.01)));
      }
    }
    ctx.putImageData(imgData, 0, 0);
    return out.toDataURL('image/webp', 0.92).split(',')[1];
  }, { brainSrc: brainDataUrl });

  mkdirSync(resolve(ROOT, 'public'), { recursive: true });
  const bytes = Buffer.from(webpBase64, 'base64');
  writeFileSync(OUT_FILE, bytes);
  console.log(`Generated ${OUT_FILE} (${(bytes.length / 1024).toFixed(1)} KiB)`);
} finally {
  await browser.close();
  server.close();
}
