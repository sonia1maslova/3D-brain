import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const candidates = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);
const executablePath = candidates.find(p => existsSync(p));
if (!executablePath) throw new Error('No Chromium/Edge executable found for icon generation.');

function makeSvg(size, maskable) {
  const rx = maskable ? 0 : Math.round(size * 112 / 512);
  const scale = maskable ? (size * 8.0 / 512) : (size * 10.5 / 512);
  const offset = (size - 32 * scale) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#1b2328"/>
      <stop offset="100%" stop-color="#111619"/>
    </linearGradient>
    <radialGradient id="glow" cx="50%" cy="44%" r="48%">
      <stop offset="0%" stop-color="#45b5a8" stop-opacity="0.30"/>
      <stop offset="100%" stop-color="#45b5a8" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${size}" height="${size}" rx="${rx}" fill="url(#bg)"/>
  <rect width="${size}" height="${size}" rx="${rx}" fill="url(#glow)"/>
  <g transform="translate(${offset.toFixed(2)} ${offset.toFixed(2)}) scale(${scale.toFixed(4)})" fill="none" stroke="#f4f7f8" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
    <path d="M15 7C10 1 3 8 6 12C0 17 5 25 10 23C11 29 16 27 16 23V9"/>
    <path d="M17 7C22 1 29 8 26 12C32 17 27 25 22 23C21 29 16 27 16 23"/>
    <path d="M8 13C13 11 15 15 12 18" stroke="#7fe0d3"/>
    <path d="M24 13C19 11 17 15 20 18" stroke="#7fe0d3"/>
    <path d="M9 23C8 19 11 18 12 18"/>
    <path d="M23 23C24 19 21 18 20 18"/>
  </g>
</svg>`;
}

const outDir = resolve('public/icons');
await mkdir(outDir, { recursive: true });
const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
try {
  const targets = [
    ['icon-192.png', 192, false],
    ['icon-512.png', 512, false],
    ['icon-maskable-512.png', 512, true],
    ['apple-touch-icon.png', 180, true],
  ];
  for (const [name, size, maskable] of targets) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent;overflow:hidden">${makeSvg(size, maskable)}</body></html>`);
    await page.screenshot({ path: resolve(outDir, name), omitBackground: !maskable });
    await page.close();
  }
  console.log('Generated PWA icons:', targets.map(t => t[0]).join(', '));
} finally {
  await browser.close();
}
