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
    const rel = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, '');
    const full = resolve(DOCS, rel || 'index.html');
    if (!full.startsWith(DOCS + sep)) { res.writeHead(403).end(); return; }
    const st = statSync(full);
    if (!st.isFile()) { res.writeHead(404).end(); return; }
    res.writeHead(200, {
      'content-type': MIME[extname(full)] || 'application/octet-stream',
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
  const page = await browser.newPage({ viewport: { width: 1080, height: 840 }, deviceScaleFactor: 2 });
  await page.route('**/api/visits', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: '{"ok":false}',
  }));

  // Capture AAL3 Left Hippocampus (ID 41) in native Frosted Gyral Glass Brain + real MNI152 T1w slices
  await page.goto(`${baseUrl}?atlas=aal3&region=41`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => document.body.dataset.ready === 'true' && window.brainDebug?.state?.selected === 41,
    null,
    { timeout: 90000 },
  );
  await page.locator('#settingsButton').click();
  await page.locator('#openInspector').check();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1800);

  const sliceDataUrls = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('#slices canvas'))
      .slice(0, 3)
      .map(canvas => canvas.toDataURL('image/png'));
  });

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
    sc.setReferenceShellOptions({ style: 'frosted', opacity: 0.25 });
    sc.camera.position.set(-268, 52, 98);
    sc.controls.target.set(0, -6, 4);
    sc.controls.update();
    sc.renderNow?.();
  });
  await page.waitForTimeout(350);
  const brainDataUrl = await page.evaluate(() => window.brainDebug.scene.screenshot());

  // Composite a clean 1120x1020 transparent-edge hero sheet (brain + 3 crisp T1w slices, zero text)
  const webpBase64 = await page.evaluate(async ({ brainSrc, slices }) => {
    const loadImg = src => new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = rej;
      img.src = src;
    });
    const brainImg = await loadImg(brainSrc);
    const sliceImgs = await Promise.all(slices.map(loadImg));

    // Step 1: Extract clean seamless alpha for the frosted glass brain on #f3f5f7
    // Pixels identical to background (#f3f5f7) become fully transparent; glass/hippo stay crisp
    const tmp = document.createElement('canvas');
    tmp.width = 1120;
    tmp.height = 720;
    const tctx = tmp.getContext('2d');
    const scale = Math.min(tmp.width / brainImg.width, tmp.height / brainImg.height) * 0.98;
    const bw = brainImg.width * scale;
    const bh = brainImg.height * scale;
    const bx = Math.round((tmp.width - bw) / 2);
    const by = Math.round((tmp.height - bh) / 2);
    tctx.drawImage(brainImg, bx, by, bw, bh);
    const imgData = tctx.getImageData(0, 0, tmp.width, tmp.height);
    const px = imgData.data;
    // Sample inside the drawn WebGL image corner so we read the exact #f3f5f7 backdrop color
    const sampleIdx = ((Math.max(0, by + 6) * tmp.width) + Math.max(0, bx + 6)) * 4;
    const bgR = px[sampleIdx];
    const bgG = px[sampleIdx + 1];
    const bgB = px[sampleIdx + 2];
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] === 0) continue;
      const dr = Math.abs(px[i] - bgR);
      const dg = Math.abs(px[i + 1] - bgG);
      const db = Math.abs(px[i + 2] - bgB);
      const diff = Math.max(dr, dg, db);
      if (diff <= 3) {
        px[i + 3] = 0;
      } else if (diff < 18) {
        px[i + 3] = Math.round(((diff - 3) / 15) * 255);
      }
    }
    tctx.putImageData(imgData, 0, 0);

    // Step 2: Compose final hero sheet (1120x1020 RGBA): top 700px brain, bottom 280px 3x T1w slices
    const out = document.createElement('canvas');
    out.width = 1120;
    out.height = 1020;
    const ctx = out.getContext('2d');
    ctx.drawImage(tmp, 0, 0);

    const cardW = 344;
    const cardH = 270;
    const gap = 22;
    const totalW = cardW * 3 + gap * 2;
    const startX = Math.round((out.width - totalW) / 2);
    const startY = 730;
    const r = 24;

    const roundRect = (x, y, w, h, rad) => {
      ctx.beginPath();
      ctx.moveTo(x + rad, y);
      ctx.lineTo(x + w - rad, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
      ctx.lineTo(x + w, y + h - rad);
      ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
      ctx.lineTo(x + rad, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
      ctx.lineTo(x, y + rad);
      ctx.quadraticCurveTo(x, y, x + rad, y);
      ctx.closePath();
    };

    sliceImgs.forEach((sImg, idx) => {
      const x = startX + idx * (cardW + gap);
      const y = startY;
      ctx.save();
      ctx.shadowColor = 'rgba(15, 23, 42, 0.22)';
      ctx.shadowBlur = 24;
      ctx.shadowOffsetY = 10;
      roundRect(x, y, cardW, cardH, r);
      ctx.fillStyle = '#030508';
      ctx.fill();
      ctx.restore();

      ctx.save();
      roundRect(x, y, cardW, cardH, r);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.clip();
      const padX = 14;
      const padTop = 14;
      const availW = cardW - padX * 2;
      const availH = cardH - padTop - 48;
      const sScale = Math.min(availW / sImg.width, availH / sImg.height);
      const sw = sImg.width * sScale;
      const sh = sImg.height * sScale;
      ctx.drawImage(sImg, x + (cardW - sw) / 2, y + padTop + (availH - sh) / 2, sw, sh);
      ctx.restore();
    });

    const dataUrl = out.toDataURL('image/webp', 0.90);
    return dataUrl.split(',')[1];
  }, { brainSrc: brainDataUrl, slices: sliceDataUrls });

  mkdirSync(resolve(ROOT, 'public'), { recursive: true });
  const bytes = Buffer.from(webpBase64, 'base64');
  writeFileSync(OUT_FILE, bytes);
  console.log(`Generated ${OUT_FILE} (${(bytes.length / 1024).toFixed(1)} KiB)`);
} finally {
  await browser.close();
  server.close();
}
