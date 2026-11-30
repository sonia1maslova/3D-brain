import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { chromium } from 'playwright-core';

const ROOT = resolve(import.meta.dirname, '..');
const DOCS_DIR = resolve(ROOT, 'docs');
const TEST_ATLAS = resolve(ROOT, 'public/atlases/aal3/aal3.nii.gz');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.gz': 'application/octet-stream',
  '.ttf': 'font/ttf',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

function startStaticServer(rootDir) {
  const requestedUrls = [];
  const server = http.createServer(async (req, res) => {
    const cleanPath = decodeURIComponent((req.url || '/').split('?')[0]);
    requestedUrls.push(cleanPath);
    if (cleanPath === '/api/visits') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, total: 100, today: 5 }));
      return;
    }
    if (cleanPath === '/api/stars') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, count: 1, incremented: false, alreadyStarred: false }));
      return;
    }
    const filePath = resolve(rootDir, cleanPath === '/' ? 'index.html' : cleanPath.replace(/^\/+/, ''));
    if (!filePath.startsWith(rootDir)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    try {
      const info = await stat(filePath);
      if (info.isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const bytes = await readFile(filePath);
      res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] || 'application/octet-stream' });
      res.end(bytes);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
  });
  return new Promise(resolvePromise => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolvePromise({ server, url: `http://127.0.0.1:${port}/`, requestedUrls });
    });
  });
}

function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ].filter(Boolean);
  return candidates;
}

async function launchBrowser() {
  for (const executablePath of findBrowserExecutable()) {
    try {
      return await chromium.launch({ headless: true, executablePath, args: ['--use-gl=angle', '--use-angle=swiftshader'] });
    } catch {}
  }
  return chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader'] });
}

const { server, url, requestedUrls } = await startStaticServer(DOCS_DIR);
let browser;
try {
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });

  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.brainDebug?.state?.ready === true, null, { timeout: 30000 });

  // 1. Assert ZERO decoder AND ZERO surface assets are fetched on initial homepage load
  const initialDecoderHits = requestedUrls.filter(u => u.includes('/analysis/decoder/'));
  const initialSurfaceHits = requestedUrls.filter(u => u.includes('/surface/'));
  if (initialDecoderHits.length !== 0) {
    throw new Error(`Decoder assets were eagerly loaded on homepage: ${initialDecoderHits.join(', ')}`);
  }
  if (initialSurfaceHits.length !== 0) {
    throw new Error(`Surface assets were eagerly loaded on homepage: ${initialSurfaceHits.join(', ')}`);
  }
  console.log('[E2E] Homepage loaded with 0 decoder requests and 0 surface requests (100% lazy).');

  // 1b. Switch to Surface mode and confirm lazy fetch of fsLR32k templates + demo labels
  await page.click('#nativeMode');
  await page.waitForFunction(() => window.brainDebug?.state?.mode === 'surface' && window.brainDebug?.state?.ready === true, null, { timeout: 30000 });
  const surfaceHits = requestedUrls.filter(u => u.includes('/surface/'));
  for (const needed of ['fsLR32k-left.bin.gz', 'fsLR32k-right.bin.gz', 'Schaefer100_fsLR32k.dlabel.nii']) {
    if (!surfaceHits.some(u => u.endsWith(needed))) {
      throw new Error(`Expected lazy surface fetch of ${needed}, got: ${surfaceHits.join(', ')}`);
    }
  }
  const surfRegions = await page.evaluate(() => window.brainDebug?.state?.regions);
  if (surfRegions !== 100) throw new Error(`Expected 100 surface parcels, got ${surfRegions}`);
  console.log(`[E2E] Lazy surface mode loaded cleanly (${surfRegions} parcels, ${surfaceHits.length} requests).`);
  await page.click('#volumeMode');
  await page.waitForFunction(() => window.brainDebug?.state?.mode === 'volume', null, { timeout: 10000 });

  // 2. Upload custom MNI152 atlas (AAL3, 166 regions) with NO local Python server
  await page.click('#importButton');
  await page.waitForSelector('#importDialog[open]');
  await page.setInputFiles('#atlasFile', TEST_ATLAS);
  await page.selectOption('#atlasSpace', 'MNI152');

  const t0 = Date.now();
  await page.click('#loadFiles');

  await page.waitForFunction(
    () => window.brainDebug?.state?.customAnalysis?.status === 'complete',
    null,
    { timeout: 30000 }
  );
  const firstRunMs = Date.now() - t0;

  const state1 = await page.evaluate(() => window.brainDebug.state);
  if (!state1.customAnalysis.hasResult || state1.customAnalysis.source !== 'computed') {
    throw new Error(`Unexpected first-run customAnalysis state: ${JSON.stringify(state1.customAnalysis)}`);
  }
  console.log(`[E2E] Custom AAL3 (166 regions) browser-side decoding completed in ${firstRunMs} ms (source=${state1.customAnalysis.source}).`);

  const decoderHits = requestedUrls.filter(u => u.includes('/analysis/decoder/'));
  for (const needed of ['manifest.json', 'neurostore-index-2026-11.bin.gz', 'neurostore-bib-2026-11.json.gz', 'yeo7-1mm.nii.gz', 'yeo17-1mm.nii.gz']) {
    if (!decoderHits.some(u => u.endsWith(needed))) {
      throw new Error(`Expected lazy fetch of ${needed}, got: ${decoderHits.join(', ')}`);
    }
  }
  console.log(`[E2E] Verified lazy fetch of all 5 decoder assets (${decoderHits.length} requests).`);

  // 3. Select region 1 (Precentral_L in AAL3) via search and verify functional + Yeo + supporting studies render
  await page.click('#mobileList');
  await page.fill('#search', '1');
  await page.locator('#regionList button').first().click();
  await page.waitForTimeout(300);

  const cardData = await page.evaluate(() => {
    const summary = document.getElementById('regionSummary')?.textContent || '';
    const funcItems = document.querySelectorAll('#regionSummary .analysis-functions li').length;
    const netItems = document.querySelectorAll('#regionSummary .analysis-network-row').length;
    return { summary, funcItems, netItems };
  });
  if (cardData.funcItems < 1 || cardData.netItems < 1) {
    throw new Error(`Expected functional terms & Yeo network bars in card, got: ${JSON.stringify(cardData)}`);
  }
  console.log(`[E2E] Region profile card shows ${cardData.funcItems} functional terms & ${cardData.netItems} Yeo network bars.`);

  // Open full details dialog and verify clickable supporting study links
  await page.click('#regionDetails');
  await page.waitForSelector('#regionDialog[open]');
  const detailLinks = await page.evaluate(() =>
    [...document.querySelectorAll('#regionAnalysis a[href^="https://"]')].map(a => a.href)
  );
  if (detailLinks.length < 1) {
    throw new Error('Expected clickable PubMed/NeuroStore supporting literature links in #regionDialog');
  }
  console.log(`[E2E] Region details dialog shows ${detailLinks.length} real supporting literature links (e.g. ${detailLinks[0]}).`);
  await page.keyboard.press('Escape');

  // 4. Verify Function Explorer reverse-inference heatmap works on the custom atlas
  await page.click('#lensFunction');
  await page.waitForSelector('#regionList .function-option');
  const conceptCount = await page.locator('#regionList .function-option').count();
  if (conceptCount < 10) {
    throw new Error(`Expected significant cognitive concepts in Function Explorer, got ${conceptCount}`);
  }
  await page.locator('#regionList .function-option').first().click();
  await page.waitForTimeout(250);
  const heatState = await page.evaluate(() => window.brainDebug?.state?.functions);
  if (!heatState?.conceptId || !heatState?.matches?.length) {
    throw new Error(`Expected function heatmap to activate on custom atlas, got: ${JSON.stringify(heatState)}`);
  }
  console.log(`[E2E] Function Explorer works on custom atlas (${conceptCount} concepts, active=${heatState.conceptId}, ${heatState.matches.length} significant regions).`);

  // 5. Verify Yeo Network pills work on the custom atlas
  await page.click('#lensNetwork');
  await page.waitForSelector('#networkPills .network-pill');
  const pillCount = await page.locator('#networkPills .network-pill').count();
  if (pillCount < 8) throw new Error(`Expected >= 8 network pills (All + Yeo 7), got ${pillCount}`);
  console.log(`[E2E] Yeo Network Explorer works on custom atlas (${pillCount} pills).`);

  // 6. Re-upload the same atlas and confirm IndexedDB cache hit with 0 extra computation
  const beforeReuploadReqs = requestedUrls.length;
  await page.click('#importButton');
  await page.waitForSelector('#importDialog[open]');
  await page.setInputFiles('#atlasFile', TEST_ATLAS);
  await page.selectOption('#atlasSpace', 'MNI152');
  const tCache = Date.now();
  await page.click('#loadFiles');
  await page.waitForFunction(
    () => window.brainDebug?.state?.customAnalysis?.status === 'complete' && window.brainDebug?.state?.customAnalysis?.source === 'cache',
    null,
    { timeout: 15000 }
  );
  const cacheMs = Date.now() - tCache;
  const extraDecoderReqs = requestedUrls.slice(beforeReuploadReqs).filter(u => u.includes('/analysis/decoder/'));
  console.log(`[E2E] Re-upload hit IndexedDB cache in ${cacheMs} ms (extra decoder requests: ${extraDecoderReqs.length}).`);

  // 7. Verify English UI toggle on custom analysis dialog (select a region so #analysisButton is visible inside #profileSelection)
  await page.click('#mobileList');
  await page.locator('#regionList button').first().click();
  await page.waitForTimeout(200);
  await page.click('#uiLangToggle');
  await page.click('#analysisButton');
  await page.waitForSelector('#customAnalysisDialog[open]');
  const enTitle = await page.locator('#customAnalysisDialog h2').textContent();
  if (enTitle !== 'Atlas Analysis') throw new Error(`Expected English dialog title, got: ${enTitle}`);
  await page.keyboard.press('Escape');

  if (errors.length) {
    throw new Error(`Console/page errors detected:\n${errors.join('\n')}`);
  }
  console.log('[E2E] ALL CHECKS PASSED WITH 0 ERRORS!');
} finally {
  if (browser) await browser.close();
  server.close();
}
