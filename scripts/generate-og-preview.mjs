import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { createReadStream, statSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';

const root = resolve('docs');
const types = {
  '.html': 'text/html;charset=utf-8',
  '.css': 'text/css;charset=utf-8',
  '.js': 'text/javascript;charset=utf-8',
  '.json': 'application/json;charset=utf-8',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain;charset=utf-8',
  '.md': 'text/plain;charset=utf-8',
};

const server = createServer((req, res) => {
  try {
    const rel = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, '');
    const path = resolve(root, rel || 'index.html');
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    const st = statSync(path);
    if (!st.isFile()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': types[extname(path)] || 'application/octet-stream', 'content-length': st.size, 'cache-control': 'no-store' });
    createReadStream(path).pipe(res);
  } catch { res.writeHead(404).end(); }
});

await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

const executablePath = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean).find(p => existsSync(p));

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
});

try {
  // 1. Capture a clean studio render of the real 3D brain (soft-color + gently exploded so every parcel shines!)
  const page = await browser.newPage({ viewport: { width: 960, height: 960 }, deviceScaleFactor: 2 });
  await page.route('**/api/visits', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":false}' }));
  await page.goto(url);
  await page.waitForFunction(() => document.body.dataset.ready === 'true', {}, { timeout: 60000 });
  await page.evaluate(() => {
    const sc = window.brainDebug.scene;
    sc.setOptions({ colorStyle: 'soft' });
    sc.setExplode(0.28, { animate: false });
    sc.resetView();
    // Hide all HUD chrome cleanly for a pure studio brain shot
    for (const sel of ['.topbar', '.spatial-dock-stack', '#orientationGizmo', '#floatingCard', '#visitBadge', '#reopenCardChip']) {
      document.querySelectorAll(sel).forEach(el => { el.style.display = 'none'; });
    }
  });
  await page.waitForTimeout(250);
  const brainDataUrl = await page.evaluate(() => window.brainDebug.scene.screenshot());

  // 2. Compose crisp 1200x630 Open Graph / social card
  const cardPage = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  const cardHtml = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      width: 1200px; height: 630px; overflow: hidden;
      background: radial-gradient(circle at 74% 52%, #ffffff 0%, #f3f4f0 48%, #e9ece9 100%);
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif;
      color: #151a1d;
      display: grid; grid-template-columns: 640px 560px; align-items: center;
      position: relative;
    }
    .left { padding: 56px 24px 56px 68px; display: flex; flex-direction: column; gap: 22px; z-index: 2; }
    .brand { display: inline-flex; align-items: center; gap: 12px; }
    .brand-icon {
      width: 44px; height: 44px; border-radius: 13px; background: #151a1d; color: #fff;
      display: grid; place-items: center; box-shadow: 0 8px 20px -8px rgba(21,26,29,.4);
    }
    .brand-name { font-size: 26px; font-weight: 750; letter-spacing: -0.02em; }
    .free-pill {
      margin-left: 6px; padding: 4px 12px; border-radius: 999px;
      background: rgba(59,108,246,.12); color: #244dc7; font-size: 14px; font-weight: 650;
    }
    h1 { font-size: 46px; line-height: 1.18; font-weight: 800; letter-spacing: -0.025em; color: #12171a; }
    .sub { font-size: 21px; line-height: 1.55; color: #4b555d; font-weight: 450; }
    .tags { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 4px; }
    .tag {
      padding: 7px 14px; border-radius: 999px;
      background: rgba(255,255,255,.88); border: 1px solid rgba(21,26,29,.1);
      font-size: 15px; font-weight: 600; color: #1f282d;
      box-shadow: 0 2px 8px rgba(21,26,29,.05);
    }
    .url { font-size: 17px; font-weight: 600; color: #0f6c78; letter-spacing: 0.01em; margin-top: 6px; }
    .right {
      height: 630px; display: flex; align-items: center; justify-content: center;
      position: relative; padding-right: 22px;
    }
    .brain-wrap {
      width: 520px; height: 520px; border-radius: 36px; overflow: hidden;
      background: #f0f2f2;
      border: 1px solid rgba(255,255,255,.95);
      box-shadow: 0 24px 60px -20px rgba(18,26,29,.22), inset 0 0 0 1px rgba(20,26,29,.06);
      display: grid; place-items: center;
    }
    .brain-wrap img { width: 108%; height: 108%; object-fit: cover; }
  </style></head><body>
    <div class="left">
      <div class="brand">
        <div class="brand-icon">
          <svg viewBox="0 0 32 32" width="26" height="26"><path d="M15 7C10 1 3 8 6 12C0 17 5 25 10 23C11 29 16 27 16 23V9M17 7C22 1 29 8 26 12C32 17 27 25 22 23C21 29 16 27 16 23M8 13C13 11 15 15 12 18M24 13C19 11 17 15 20 18M9 23C8 19 11 18 12 18M23 23C24 19 21 18 20 18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>
        </div>
        <span class="brand-name">3D_brain</span>
        <span class="free-pill">免费 · 免安装</span>
      </div>
      <h1>交互式三维脑图谱<br>与文献功能工作台</h1>
      <p class="sub">输入 MNI152 坐标跨图谱查脑区，一键拆解立体脑区，探索 Yeo 脑网络与 17,977 篇文献功能热图。</p>
      <div class="tags">
        <span class="tag">AAL3 · 166区</span>
        <span class="tag">Brainnetome 246</span>
        <span class="tag">Schaefer 100/200</span>
        <span class="tag">Harvard–Oxford</span>
        <span class="tag">Yeo 7 / 17</span>
        <span class="tag">NeuroStore 解码</span>
      </div>
      <div class="url">3d-brain.pages.dev</div>
    </div>
    <div class="right">
      <div class="brain-wrap"><img src="${brainDataUrl}" alt="3D brain exploded atlas render"></div>
    </div>
  </body></html>`;
  await cardPage.setContent(cardHtml, { waitUntil: 'load' });
  await cardPage.waitForTimeout(100);
  const png = await cardPage.screenshot({ type: 'png' });
  writeFileSync(resolve('docs/og-preview.png'), png);
  writeFileSync(resolve('public/og-preview.png'), png);
  console.log(`Generated og-preview.png (${(png.length / 1024).toFixed(1)} KiB)`);
} finally {
  await browser.close();
  server.close();
}
