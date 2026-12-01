import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const candidates = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);
const executablePath = candidates.find(p => existsSync(p));
if (!executablePath) throw new Error('No Chromium/Edge executable found for icon generation.');

const root = resolve(import.meta.dirname, '..');
const masterPath = resolve(root, 'scripts/assets/logo-r4.png');
const masterBase64 = (await readFile(masterPath)).toString('base64');
const masterDataUrl = `data:image/png;base64,${masterBase64}`;

const outDir = resolve(root, 'public/icons');
await mkdir(outDir, { recursive: true });

const BG = '#041b30';

// Crop coordinates for R4's colorful brain (excluding bottom "3D BRAIN" text at y >= 806).
const BRAIN_CROP = { sx: 96, sy: 86, sw: 832, sh: 716 };

const targets = [
  { name: 'icon-512.png', size: 512, radius: 112, scale: 1.0, opaqueBg: false, crop: null },
  { name: 'icon-192.png', size: 192, radius: 42, scale: 1.0, opaqueBg: false, crop: null },
  { name: 'icon-maskable-512.png', size: 512, radius: 0, scale: 0.86, opaqueBg: true, crop: null },
  { name: 'apple-touch-icon.png', size: 180, radius: 0, scale: 0.92, opaqueBg: true, crop: null },
  { name: 'favicon-64.png', size: 64, radius: 14, scale: 0.94, opaqueBg: false, crop: BRAIN_CROP },
  { name: 'brand-mark-96.png', size: 96, radius: 22, scale: 0.94, opaqueBg: false, crop: BRAIN_CROP },
];

const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 512, height: 512 }, deviceScaleFactor: 1 });
  await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent;overflow:hidden">
    <img id="src" src="${masterDataUrl}" />
  </body></html>`);
  await page.waitForFunction(() => {
    const img = document.getElementById('src');
    return img && img.complete && img.naturalWidth > 0;
  });

  for (const spec of targets) {
    const dataUrl = await page.evaluate(({ spec, bg }) => {
      const img = document.getElementById('src');

      // Prepare source canvas (either full 1024x1024 or cropped brain region)
      const srcW = spec.crop ? spec.crop.sw : img.naturalWidth;
      const srcH = spec.crop ? spec.crop.sh : img.naturalHeight;
      const sx = spec.crop ? spec.crop.sx : 0;
      const sy = spec.crop ? spec.crop.sy : 0;

      // Stepped halving keeps downscaled lines crisp at 64px/96px/192px.
      let workCanvas = document.createElement('canvas');
      workCanvas.width = srcW;
      workCanvas.height = srcH;
      let wctx = workCanvas.getContext('2d');
      wctx.drawImage(img, sx, sy, srcW, srcH, 0, 0, srcW, srcH);

      const boxW = spec.size * spec.scale;
      const aspect = srcH / srcW;
      const dstW = aspect <= 1 ? boxW : boxW / aspect;
      const dstH = dstW * aspect;

      if (spec.scale < 1) {
        // Softly feather the outermost margin so subtle source vignette blends seamlessly into #041b30.
        const imgData = wctx.getImageData(0, 0, srcW, srcH);
        const d = imgData.data;
        const pad = spec.crop ? 20 : 40;
        for (let y = 0; y < srcH; y++) {
          const fy = Math.min(y, srcH - 1 - y) / pad;
          if (fy >= 1) {
            for (let x = 0; x < pad; x++) {
              const alphaL = x / pad;
              const iL = (y * srcW + x) * 4 + 3;
              d[iL] = Math.round(d[iL] * alphaL);
              const xR = srcW - 1 - x;
              const iR = (y * srcW + xR) * 4 + 3;
              d[iR] = Math.round(d[iR] * alphaL);
            }
          } else {
            for (let x = 0; x < srcW; x++) {
              const fx = Math.min(x, srcW - 1 - x) / pad;
              const f = Math.max(0, Math.min(1, Math.min(fx, fy)));
              const idx = (y * srcW + x) * 4 + 3;
              d[idx] = Math.round(d[idx] * f);
            }
          }
        }
        wctx.putImageData(imgData, 0, 0);
      }

      while (workCanvas.width * 0.5 >= dstW * 1.5 && workCanvas.height * 0.5 >= dstH * 1.5) {
        const nextW = Math.round(workCanvas.width * 0.5);
        const nextH = Math.round(workCanvas.height * 0.5);
        const nextCanvas = document.createElement('canvas');
        nextCanvas.width = nextW;
        nextCanvas.height = nextH;
        const nctx = nextCanvas.getContext('2d');
        nctx.imageSmoothingEnabled = true;
        nctx.imageSmoothingQuality = 'high';
        nctx.drawImage(workCanvas, 0, 0, workCanvas.width, workCanvas.height, 0, 0, nextW, nextH);
        workCanvas = nextCanvas;
      }

      const out = document.createElement('canvas');
      out.width = spec.size;
      out.height = spec.size;
      const ctx = out.getContext('2d');

      if (!spec.opaqueBg && spec.radius > 0) {
        ctx.beginPath();
        ctx.roundRect(0, 0, spec.size, spec.size, spec.radius);
        ctx.clip();
      }

      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, spec.size, spec.size);

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      const dx = (spec.size - dstW) / 2;
      const dy = (spec.size - dstH) / 2;
      ctx.drawImage(workCanvas, 0, 0, workCanvas.width, workCanvas.height, dx, dy, dstW, dstH);

      return out.toDataURL('image/png');
    }, { spec, bg: BG });

    const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
    await writeFile(resolve(outDir, spec.name), Buffer.from(base64, 'base64'));
  }

  const icon192B64 = (await readFile(resolve(outDir, 'icon-192.png'))).toString('base64');
  const iconSvg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">',
    '  <defs>',
    '    <clipPath id="squircle">',
    '      <rect width="512" height="512" rx="112"/>',
    '    </clipPath>',
    '  </defs>',
    `  <image width="512" height="512" clip-path="url(#squircle)" href="data:image/png;base64,${icon192B64}"/>`,
    '</svg>',
    '',
  ].join('\n');
  await writeFile(resolve(outDir, 'icon.svg'), iconSvg, 'utf8');

  console.log('Generated PWA icons:', [...targets.map(t => t.name), 'icon.svg'].join(', '));
} finally {
  await browser.close();
}
