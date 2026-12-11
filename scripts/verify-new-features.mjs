import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { createReadStream, statSync, existsSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const root = resolve('docs');
const shotDir = process.argv[2] ? resolve(process.argv[2]) : null;
const types = {
  '.xpi': 'application/x-xpinstall',
  '.html': 'text/html;charset=utf-8',
  '.css': 'text/css;charset=utf-8',
  '.js': 'text/javascript;charset=utf-8',
  '.json': 'application/json;charset=utf-8',
  '.webmanifest': 'application/manifest+json;charset=utf-8',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.xml': 'application/xml;charset=utf-8',
  '.txt': 'text/plain;charset=utf-8',
  '.md': 'text/plain;charset=utf-8',
};

const server = createServer((req, res) => {
  try {
    const rel = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, '');
    let path = resolve(root, rel || 'index.html');
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    let st = statSync(path);
    if (st.isDirectory()) {
      path = resolve(path, 'index.html');
      st = statSync(path);
    }
    if (!st.isFile()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': types[extname(path)] || 'application/octet-stream', 'content-length': st.size, 'cache-control': 'no-store' });
    createReadStream(path).pipe(res);
  } catch { res.writeHead(404).end(); }
});

await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const url = `http://127.0.0.1:${port}/`;

const chromeCandidates = [
  process.env.CHROME_PATH,
  ...[process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean).flatMap(base => [
    resolve(base, 'Google/Chrome/Application/chrome.exe'), resolve(base, 'Microsoft/Edge/Application/msedge.exe'),
  ]),
].filter(Boolean);
const executablePath = chromeCandidates.find(p => existsSync(p));
assert.ok(executablePath, 'No Chromium/Edge executable found');

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
});

async function interceptDownloads(page) {
  const events = [];
  await page.route('**/api/downloads', async route => {
    const request = route.request();
    events.push({ method: request.method(), payload: request.postDataJSON() });
    await route.fulfill({ json: { ok: true, recorded: true } });
  });
  return events;
}

async function assertMenuInViewport(page) {
  await page.waitForFunction(() => {
    const menu = document.getElementById('downloadsMenu');
    const bounds = menu.getBoundingClientRect();
    return menu.matches(':popover-open') && bounds.width > 0 && bounds.height > 0
      && bounds.left >= 0 && bounds.top >= 0
      && bounds.right <= innerWidth && bounds.bottom <= innerHeight;
  });
}

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

  const downloadEvents = await interceptDownloads(page);
  let visitPostCount = 0;
  let starCount = 12;
  let starPostCount = 0;
  let lastStarClientId = '';
  await page.route('**/api/visits', async route => {
    if (route.request().method() === 'POST') visitPostCount++;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, total: 256, today: 18 }) });
  });
  await page.route('**/api/stars', async route => {
    if (route.request().method() === 'POST') {
      starPostCount++;
      const payload = JSON.parse(route.request().postData() || '{}');
      lastStarClientId = payload.clientId || '';
      starCount += 1;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, count: starCount, incremented: true, alreadyStarred: false }) });
    } else {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, count: starCount, incremented: false, alreadyStarred: false }) });
    }
  });
  // Simulate a browser without a native install prompt for the manual guide check.
  await page.addInitScript(() => {
    window.addEventListener('beforeinstallprompt', event => {
      event.preventDefault();
      event.stopImmediatePropagation();
    }, { capture: true });
  });
  await page.goto(`${url}?lang=zh`);
  await page.waitForFunction(() => document.body.dataset.ready === 'true', {}, { timeout: 60000 });
  await page.waitForSelector('#starBadge:not([hidden])', { timeout: 10000 });
  await page.waitForTimeout(100);
  assert.equal(await page.locator('#visitBadge').isVisible(), false);
  assert.equal(await page.locator('#visitCountText').textContent(), '');
  assert.ok(visitPostCount >= 1, 'Expected silent background visit POST');
  console.log('Visit counter badge hidden & background POST verified:', { visitPostCount });

  // 0. Verify decluttered topbar (切片 & 拆解 moved to Display Settings, 说明 merged into Help, EN switch added)
  assert.equal(await page.locator('#moreInfo').count(), 0, '#moreInfo should be removed from topbar');
  assert.equal(await page.locator('#explodeToggle').count(), 0, '#explodeToggle should be removed from topbar');
  assert.equal(await page.locator('#importButton').evaluate(el => el.classList.contains('primary')), false);
  const brandLogo = await page.locator('.brand .brand-logo').evaluate(el => ({ complete: el.complete, naturalWidth: el.naturalWidth }));
  assert.equal(brandLogo.complete, true);
  assert.ok(brandLogo.naturalWidth > 0, 'Expected .brand .brand-logo to load cleanly');
  assert.equal(await page.locator('#uiLangToggle').isVisible(), true);
  assert.equal(await page.locator('#uiLangToggle').textContent(), 'EN');
  assert.equal(await page.locator('#displaySettings #openInspector[type="checkbox"]').count(), 1, '#openInspector should live inside #displaySettings');

  const downloadsButton = page.locator('#downloadsButton');
  assert.equal(await page.locator('#installAppButton').count(), 0);
  assert.equal(await downloadsButton.isVisible(), true);
  assert.equal((await downloadsButton.textContent()).trim(), '下载');
  await downloadsButton.click();
  await assertMenuInViewport(page);
  const guideButton = page.locator('#downloadClientAction');
  await Promise.all([page.waitForResponse('**/api/downloads'), guideButton.click()]);
  await guideButton.click();
  await guideButton.click();
  const guide = page.locator('#downloadClientGuide');
  assert.equal(await guide.isVisible(), true);
  assert.ok((await guide.textContent()).trim());
  await assertMenuInViewport(page);

  assert.deepEqual(downloadEvents, [{ method: 'POST', payload: { event: 'pwa_guide' } }]);
  const filename = '3d-brain-zotero.xpi';
  const downloadPath = './downloads/' + filename;
  const pluginLink = page.locator('#downloadZoteroAction');
  assert.equal(await pluginLink.getAttribute('href'), downloadPath);
  assert.equal(await pluginLink.getAttribute('download'), filename);
  assert.match(await pluginLink.innerText(), /v1\.1\.1 · Zotero 7–11/);
  const archive = await page.evaluate(async path => {
    const response = await fetch(path);
    const bytes = new Uint8Array(await response.arrayBuffer());
    return { status: response.status, signature: Array.from(bytes.slice(0, 4)) };
  }, downloadPath);
  assert.equal(archive.status, 200);
  assert.deepEqual(archive.signature, [0x50, 0x4b, 0x03, 0x04]);
  await page.keyboard.press('Escape');
  console.log('Desktop download menu, install guide and Zotero XPI verified.');

  // Verify Help dialog is concise (4 items) and links cleanly to Atlas Info
  await page.locator('#helpButton').click();
  assert.equal(await page.locator('#helpDialog').evaluate(d => d.open), true);
  assert.equal(await page.locator('#helpDialog .help-list li').count(), 4);
  await page.locator('#infoButton').click();
  assert.equal(await page.locator('#infoDialog').evaluate(d => d.open), true);
  await page.locator('#infoDialog button[class="quiet"]').click();
  console.log('Decluttered topbar and merged Help dialog verified.');

  // 0b. Verify Cute Smiling Jelly Star widget + blessing + repeat count POST (public count hidden)
  assert.equal(await page.locator('#starCountText').isVisible(), false);
  assert.equal(await page.locator('#starCountText').textContent(), '');
  assert.equal(await page.locator('#starBadge').getAttribute('aria-pressed'), 'false');
  await page.locator('#starBadge').click();
  await page.waitForTimeout(160);
  assert.equal(await page.locator('#starBadge').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#starCountText').isVisible(), false);
  assert.equal(await page.locator('#starCountText').textContent(), '');
  assert.equal(starPostCount, 1);
  assert.ok(lastStarClientId.length >= 8);
  assert.equal(await page.locator('#starBlessingBubble').isVisible(), true);
  assert.equal(
    await page.locator('#starBlessingBubble').textContent(),
    '收到你的小星星 ✨ 愿你读懂每一处脑区，也和自己的大脑成为一辈子的好朋友！'
  );
  if (shotDir) await page.screenshot({ path: resolve(shotDir, '0-star-blessing-zh.png') });
  // Second click replays animation/echo AND also counts repeat click privately
  await page.locator('#starBadge').click();
  await page.waitForTimeout(120);
  assert.equal(starPostCount, 2);
  assert.equal(await page.locator('#starCountText').isVisible(), false);
  assert.equal(await page.locator('#starCountText').textContent(), '');
  assert.equal(await page.locator('#starBlessingBubble').textContent(), '小星星已经收好啦，大脑也在向你挥手 ✨');
  console.log('Cute star badge, hidden public count, blessing bubble, and repeat POST verified.');

  // 0c. Verify Bilingual UI switch (ZH -> EN -> ZH)
  await page.locator('#uiLangToggle').click();
  await page.waitForTimeout(120);
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'en');
  assert.equal(await page.locator('#uiLangToggle').textContent(), '中文');
  assert.equal(await page.locator('#settingsButton span').textContent(), 'Display');
  assert.equal(await page.locator('#helpButton').textContent(), 'Help');
  assert.equal(await downloadsButton.isVisible(), true);
  assert.equal((await downloadsButton.textContent()).trim(), 'Download');
  assert.equal(await page.locator('#lensRegion span').textContent(), 'Regions');
  assert.equal(await page.locator('#visitBadge').isVisible(), false);
  await page.locator('#starBadge').click();
  await page.waitForTimeout(100);
  assert.equal(await page.locator('#starBlessingBubble').textContent(), 'Star saved — your brain is waving back at you ✨');
  if (shotDir) await page.screenshot({ path: resolve(shotDir, '0b-bilingual-en.png') });
  await page.locator('#uiLangToggle').click();
  await page.waitForTimeout(120);
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'zh-CN');
  assert.equal(await page.locator('#visitBadge').isVisible(), false);
  console.log('Full bilingual UI switch (ZH <-> EN) verified.');

  // 1. Check all 10 built-in atlases are present in #atlasChoice under 2 optgroups,
  // and verify the topbar hides the redundant [Volume | Surface] switch in normal volume mode.
  assert.equal(await page.locator('#dataModeSwitch').isVisible(), false, 'Topbar surface switch should stay hidden in volume mode');
  const optgroups = await page.locator('#atlasChoice optgroup').evaluateAll(els => els.map(e => e.label));
  assert.equal(optgroups.length, 2, 'Expected gray-matter and white-matter optgroups');
  const options = await page.locator('#atlasChoice option').evaluateAll(els => els.map(e => ({ v: e.value, t: e.textContent })).filter(o => o.v));
  console.log('Atlases in dropdown:', options.map(o => `${o.v}(${o.t})`).join(', '));
  assert.deepEqual(
    options.map(o => o.v),
    ['anatomical-mni152', 'aal3', 'brainnetome246', 'glasser360', 'brodmann', 'schaefer100', 'schaefer200', 'desikan-killiany', 'destrieux2009', 'hcp1065-tracts']
  );

  // 2. Test hover preview on the 3D canvas
  const canvasBox = await page.locator('#scene canvas').boundingBox();
  let hitPos = null;
  for (let dx = -120; dx <= 120 && !hitPos; dx += 20) {
    for (let dy = -80; dy <= 80 && !hitPos; dy += 20) {
      const x = canvasBox.x + canvasBox.width / 2 + dx;
      const y = canvasBox.y + canvasBox.height / 2 + dy;
      await page.mouse.move(x, y);
      await page.waitForTimeout(70);
      const st = await page.evaluate(() => window.brainDebug.state);
      if (st.hoveredPreviewId !== null) {
        hitPos = { x, y, id: st.hoveredPreviewId };
      }
    }
  }
  assert.ok(hitPos, 'Should hit a brain region on hover');
  console.log('Hover preview hit:', hitPos);
  assert.equal(await page.locator('#floatingCard').isVisible(), true);
  assert.equal(await page.locator('#floatingCard').getAttribute('data-preview'), 'true');
  assert.equal(await page.locator('#floatingPreviewBadge').isVisible(), true);
  assert.equal(await page.locator('#closeFloatingCard').isVisible(), false);
  assert.equal(await page.evaluate(() => window.brainDebug.state.selected), null);
  if (shotDir) await page.screenshot({ path: resolve(shotDir, '1-hover-preview.png') });

  // Move mouse to empty corner -> hover preview must vanish automatically
  await page.mouse.move(canvasBox.x + 12, canvasBox.y + canvasBox.height - 12);
  await page.waitForTimeout(100);
  assert.equal(await page.locator('#floatingCard').isVisible(), false);
  assert.equal(await page.evaluate(() => window.brainDebug.state.hoveredPreviewId), null);
  console.log('Hover preview dismissed cleanly on leave.');

  // 3. Click the region to pin it, click the SAME region again to toggle-deselect, then re-pin and test close button
  await page.mouse.move(hitPos.x, hitPos.y);
  await page.waitForTimeout(70);
  await page.mouse.click(hitPos.x, hitPos.y);
  await page.waitForTimeout(150);
  const pinnedState = await page.evaluate(() => window.brainDebug.state);
  assert.equal(pinnedState.selected, hitPos.id);
  assert.equal(await page.locator('#floatingCard').isVisible(), true);
  assert.equal(await page.locator('#floatingCard').getAttribute('data-preview'), 'false');
  assert.equal(await page.locator('#closeFloatingCard').isVisible(), true);
  if (shotDir) await page.screenshot({ path: resolve(shotDir, '2-pinned-card.png') });

  // Clicking the SAME selected region again deselects it and hides the card cleanly
  await page.mouse.click(hitPos.x, hitPos.y);
  await page.waitForTimeout(120);
  const afterSecondClick = await page.evaluate(() => window.brainDebug.state);
  assert.equal(afterSecondClick.selected, null);
  assert.equal(await page.locator('#floatingCard').isVisible(), false);
  console.log('Second click on selected region cleanly deselected it.');

  // Click again to re-select, then test prominent close button
  await page.mouse.click(hitPos.x, hitPos.y);
  await page.waitForTimeout(120);
  assert.equal(await page.evaluate(() => window.brainDebug.state.selected), hitPos.id);

  const closeStyle = await page.locator('#closeFloatingCard').evaluate(el => {
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, border: cs.borderTopWidth, w: cs.width, h: cs.height };
  });
  console.log('Close button computed style:', closeStyle);
  assert.notEqual(closeStyle.bg, 'rgba(0, 0, 0, 0)');
  assert.equal(closeStyle.border, '1px');

  await page.locator('#closeFloatingCard').click();
  await page.waitForTimeout(80);
  const afterClose = await page.evaluate(() => window.brainDebug.state);
  assert.equal(afterClose.selected, null);
  assert.equal(await page.locator('#floatingCard').isVisible(), false);
  assert.equal(await page.locator('#reopenCardChip').isVisible(), false);
  console.log('Close button closed card AND deselected region.');

  // 3b. Test Voxel Slices checkbox & Exploded Brain View inside Display Settings
  await page.locator('#settingsButton').click();
  assert.equal(await page.locator('#openInspector').isChecked(), false);
  await page.locator('#openInspector').click();
  await page.waitForTimeout(100);
  assert.equal(await page.locator('#regionInspector').isVisible(), true);
  await page.locator('#openInspector').click();
  await page.waitForTimeout(100);
  assert.equal(await page.locator('#regionInspector').isVisible(), false);
  console.log('Slices panel toggle inside Display Settings verified.');

  await page.locator('#explodeOpenBtn').click();
  await page.waitForFunction(() => {
    const e = window.brainDebug.state.explode;
    return e && e.factor > 0.4 && Math.abs(e.current - e.factor) < 1e-3;
  }, {}, { timeout: 15000 });
  await page.waitForTimeout(100);
  const explodedInfo = await page.evaluate(() => {
    const sc = window.brainDebug.scene;
    const offsets = [...sc.regions.values()].map(m => Math.hypot(m.position.x, m.position.y, m.position.z));
    return {
      state: window.brainDebug.state.explode,
      maxOffset: Math.max(...offsets),
      nonZero: offsets.filter(d => d > 1).length,
    };
  });
  assert.ok(explodedInfo.state.factor > 0.4, `Expected explode factor ~0.45, got ${explodedInfo.state.factor}`);
  assert.ok(explodedInfo.maxOffset > 15, `Expected meshes to separate >15mm, got ${explodedInfo.maxOffset}`);
  assert.ok(explodedInfo.nonZero > 100, `Expected >100 displaced regions, got ${explodedInfo.nonZero}`);
  if (shotDir) await page.screenshot({ path: resolve(shotDir, '2b-exploded-brain.png') });
  console.log(`Exploded view verified: factor=${explodedInfo.state.factor}, maxOffset=${explodedInfo.maxOffset.toFixed(1)}mm, displaced=${explodedInfo.nonZero} regions`);

  await page.locator('#explodeCloseBtn').click();
  await page.waitForFunction(() => {
    const e = window.brainDebug.state.explode;
    return e && e.factor === 0 && e.current < 1e-4;
  }, {}, { timeout: 15000 });
  await page.waitForTimeout(100);
  const restoredMaxOffset = await page.evaluate(() => {
    const sc = window.brainDebug.scene;
    return Math.max(...[...sc.regions.values()].map(m => Math.hypot(m.position.x, m.position.y, m.position.z)));
  });
  assert.ok(restoredMaxOffset < 1e-4, `Expected meshes restored to 0 offset, got ${restoredMaxOffset}`);
  console.log('Exploded view collapsed cleanly back to 0 offset.');

  // 3c. Verify smoothVox defaults to 3 vox (0-4, step 1) and switches cleanly (3 -> 0 -> 3)
  await page.locator('#geometrySettings summary').click();
  assert.equal(await page.locator('#smoothVox').getAttribute('min'), '0');
  assert.equal(await page.locator('#smoothVox').getAttribute('max'), '4');
  assert.equal(await page.locator('#smoothVox').getAttribute('step'), '1');
  assert.equal(await page.locator('#smoothVoxValue').textContent(), '3 vox');
  const defaultState = await page.evaluate(() => ({
    smoothVox: window.brainDebug.state.smoothVox,
    meshes: window.brainDebug.state.meshes,
    tris: window.brainDebug.state.meshStats.originalTriangles,
  }));
  assert.equal(defaultState.smoothVox, 3);
  assert.equal(defaultState.meshes, 139);
  if (shotDir) await page.screenshot({ path: resolve(shotDir, '2b-smoothvox3-default.png') });
  await page.locator('#smoothVox').evaluate(el => { el.value = '0'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForFunction(() => document.body.dataset.ready === 'true' && window.brainDebug.state.smoothVox === 0 && !window.brainDebug.state.smoothingBusy, {}, { timeout: 60000 });
  const sv0State = await page.evaluate(() => ({
    smoothVox: window.brainDebug.state.smoothVox,
    meshes: window.brainDebug.state.meshes,
    tris: window.brainDebug.state.meshStats.originalTriangles,
    label: document.getElementById('smoothVoxValue').textContent,
  }));
  assert.equal(sv0State.smoothVox, 0);
  assert.equal(sv0State.meshes, 139);
  assert.equal(sv0State.label, '关闭');
  assert.ok(sv0State.tris > 0 && sv0State.tris !== defaultState.tris, `Expected binary triangle count (${sv0State.tris}) to differ from default smoothVox=3 (${defaultState.tris})`);
  await page.locator('#smoothVox').evaluate(el => { el.value = '3'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForFunction(() => document.body.dataset.ready === 'true' && window.brainDebug.state.smoothVox === 3 && !window.brainDebug.state.smoothingBusy, {}, { timeout: 60000 });
  const restoredTris = await page.evaluate(() => window.brainDebug.state.meshStats.originalTriangles);
  assert.equal(restoredTris, defaultState.tris, 'Restoring smoothVox=3 must restore exact default triangle count');
  await page.locator('#displaySettings button[popovertargetaction="hide"]').click();
  console.log(`smoothVox verified (default 3 -> 0 -> 3): smoothVox3Tris=${defaultState.tris}, binaryTris=${sv0State.tris}, regions=${defaultState.meshes}`);

  // 4. Switch to AAL3 atlas, verify 166 regions, Yeo network pills, and NeuroStore functional associations
  await page.locator('#atlasChoice').selectOption('aal3');
  await page.waitForFunction(() => window.brainAtlasDebug().id === 'aal3' && document.body.dataset.ready === 'true' && !window.brainAtlasDebug().pending, {}, { timeout: 60000 });
  const aalState = await page.evaluate(() => window.brainDebug.state);
  assert.equal(aalState.regions, 166);
  await page.locator('#lensNetwork').click();
  const netPillCount = await page.locator('#networkPills .network-pill').count();
  assert.ok(netPillCount >= 8, `Expected Yeo7 pills in AAL3, got ${netPillCount}`);
  await page.locator('#networkPills .network-pill[data-network-id="7"]').click();
  await page.waitForTimeout(120);
  if (shotDir) await page.screenshot({ path: resolve(shotDir, '3-aal3-yeo.png') });
  console.log('AAL3 loaded (166 regions) with Yeo 7 pills:', netPillCount);

  // Verify AAL3 Function Explorer loads all 41 NeuroStore concepts with real positive hits
  await page.locator('#lensFunction').click();
  await page.waitForSelector('#regionList .function-option', { timeout: 15000 });
  const aalConceptCount = await page.locator('#regionList .function-option').count();
  assert.equal(aalConceptCount, 41, `Expected 41 cognitive concepts in AAL3, got ${aalConceptCount}`);
  await page.locator('#regionList .function-option[data-concept-id="trm_4aae62e4ad209"]').click();
  await page.waitForSelector('#functionResults .function-result-row', { timeout: 10000 });
  const aalCogHits = await page.locator('#functionResults .function-result-row').count();
  assert.ok(aalCogHits > 0, `Expected positive cognitive control hits in AAL3, got ${aalCogHits}`);
  console.log(`AAL3 functional associations verified: 41 concepts, cognitive control hits=${aalCogHits}`);
  await page.locator('#lensRegion').click();

  for (const [aid, expectedCount] of [['glasser360', 360], ['brodmann', 78], ['brainnetome246', 246], ['schaefer200', 200], ['desikan-killiany', 83], ['destrieux2009', 148]]) {
    await page.locator('#atlasChoice').selectOption(aid);
    await page.waitForFunction((target) => window.brainAtlasDebug().id === target && document.body.dataset.ready === 'true' && !window.brainAtlasDebug().pending, aid, { timeout: 60000 });
    const count = await page.evaluate(() => window.brainDebug.state.regions);
    assert.equal(count, expectedCount, `${aid} region count`);
    await page.locator('#lensFunction').click();
    await page.waitForSelector('#regionList .function-option', { timeout: 15000 });
    const cCount = await page.locator('#regionList .function-option').count();
    assert.equal(cCount, 41, `${aid} concept count`);
    await page.locator('#regionList .function-option[data-concept-id="trm_4aae62e4ad209"]').click();
    await page.waitForSelector('#functionResults .function-result-row', { timeout: 10000 });
    const cogHits = await page.locator('#functionResults .function-result-row').count();
    assert.ok(cogHits > 0, `Expected positive cognitive control hits in ${aid}`);
    await page.locator('#lensRegion').click();
    console.log(`Atlas ${aid} loaded cleanly: ${count} regions, ${cCount} concepts, cognitive control hits=${cogHits}`);
  }

  // 5. Test Feedback Dialog (in-page POST /api/feedback, zero GitHub exposure)
  let capturedFeedbackBody = null;
  await page.route('**/api/feedback', async route => {
    capturedFeedbackBody = JSON.parse(route.request().postData() || '{}');
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, id: 'FB-TEST' }) });
  });
  await page.locator('#feedbackButton').click();
  assert.equal(await page.locator('#feedbackDialog').evaluate(d => d.open), true);
  const dialogText = await page.locator('#feedbackDialog').textContent();
  assert.doesNotMatch(dialogText, /github|issue/i);
  const ctxText = await page.locator('#feedbackContextPreview').textContent();
  assert.match(ctxText, /Destrieux/);
  await page.locator('#feedbackTitle').fill('测试反馈标题');
  await page.locator('#feedbackDescription').fill('测试反馈描述内容');
  if (shotDir) await page.screenshot({ path: resolve(shotDir, '4-feedback-dialog.png') });
  await page.locator('#submitFeedbackButton').click();
  await page.waitForTimeout(150);
  assert.ok(capturedFeedbackBody && capturedFeedbackBody.title === '测试反馈标题');
  assert.equal(await page.locator('#feedbackDialog').evaluate(d => d.open), false);
  assert.doesNotMatch(await page.content(), /github\.com\/[\w.-]+\/[\w.-]+\/issues/i);
  console.log('In-page feedback submission verified with zero GitHub exposure.');

  async function selectAtlas(id){
    await page.locator('#atlasChoice').selectOption(id);
    await page.waitForFunction(id=>window.brainAtlasDebug().id===id && document.body.dataset.ready==='true' && !window.brainAtlasDebug().pending,id,{timeout:60000});
  }
  async function searchFromHarvard(term){
    await selectAtlas('anatomical-mni152');
    await page.locator('#globalSearchButton').click();
    assert.equal(await page.locator('#globalSearchDialog').isVisible(),true);
    await page.locator('#globalSearchInput').fill(term);
  }
  async function expectGlasserRsc(target){
    await target.waitForFunction(()=>window.brainAtlasDebug()?.id==='glasser360' && window.brainDebug.state.selected===14 && document.body.dataset.ready==='true',undefined,{timeout:60000});
    assert.equal(await target.locator('#sidebar').evaluate(el=>el.classList.contains('open')),false);
    assert.equal(await target.evaluate(()=>window.brainDebug.state.coordinate),null);
  }
  await page.locator('#mobileList').click();
  assert.equal(await page.locator('#sidebar').evaluate(el=>el.classList.contains('open')),true);
  assert.equal(await page.locator('#globalSearchDialog').isVisible(),false);
  await page.locator('#closeList').click();
  await searchFromHarvard('retrosplenial cortex');
  await page.locator('.cross-result[data-atlas="glasser360"][data-region="14"]').click();
  await expectGlasserRsc(page);
  const checkFocus=async enabled=>{
    const meshes=await page.evaluate(()=>{
      const {scene,state}=window.brainDebug;
      return {focus:state.searchFocusReveal,selected:state.selected,opacity:scene.regions.get(14).material.opacity,
        context:[...scene.regions].filter(([id])=>id!==14).map(([,mesh])=>mesh.material.opacity)};
    });
    assert.equal(meshes.focus,enabled);
    assert.equal(meshes.selected,14);
    assert.equal(meshes.opacity,1);
    assert.ok(meshes.context.length && meshes.context.every(value=>enabled?value<0.5:value===1));
  };
  await checkFocus(true);
  await page.locator('#toggleFocusReveal').click();
  await checkFocus(false);
  await page.locator('#clearSelection').click();
  assert.equal(await page.evaluate(()=>window.brainDebug.state.searchFocusReveal),false);
  console.log('Harvard–Oxford → Glasser 360 search selected L_RSC (14).');
  await page.locator('#globalSearchButton').click();
  await page.locator('#globalSearchInput').fill('BA44');
  const ba44Left=page.locator('#globalSearchResults .atlas-match-card .hemi-pick-btn[data-atlas="brodmann"]').first();
  await ba44Left.waitFor({timeout:15000});
  assert.ok((await page.locator('#globalSearchResults .atlas-match-card .hemi-pick-btn[data-atlas="brodmann"]').count()) >= 2);
  await page.locator('#closeGlobalSearch').click();
  console.log('Global search BA44 interactive Brodmann L/R buttons verified.');
  await searchFromHarvard('VWFA');
  const vwfa=page.locator('.concept-result').filter({hasText:'视觉词形区'}).first();
  assert.match(await vwfa.textContent(),/文献经验参考坐标/);
  await vwfa.getByRole('button',{name:/-46, -54, -20/}).click();
  assert.deepEqual(await page.evaluate(()=>window.brainDebug.state.coordinate.point),[-46,-54,-20]);
  assert.equal(await page.evaluate(()=>window.brainDebug.state.searchFocusReveal),true);
  assert.equal(await page.locator('#nomenclatureNotice').isVisible(),true);
  console.log('VWFA placed NeuroQuery reference pin at [-46,-54,-20].');

  // 6. Verify ?lang=en opens directly in English UI with English first-star blessing
  const enPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  enPage.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  enPage.on('pageerror', e => errors.push(e.message));
  await interceptDownloads(enPage);
  await enPage.route('**/api/visits', async route => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, total: 256, today: 18 }) });
  });
  await enPage.route('**/api/stars', async route => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, count: route.request().method() === 'POST' ? 14 : 13, incremented: route.request().method() === 'POST' }) });
  });
  await enPage.goto(`${url}?lang=en`);
  await enPage.waitForFunction(() => document.body.dataset.ready === 'true', {}, { timeout: 60000 });
  assert.equal(await enPage.evaluate(() => document.documentElement.lang), 'en');
  assert.equal(await enPage.locator('#settingsButton span').textContent(), 'Display');
  assert.equal(await enPage.locator('#visitBadge').isVisible(), false);
  await enPage.locator('#starBadge').click();
  await enPage.waitForTimeout(120);
  assert.equal(
    await enPage.locator('#starBlessingBubble').textContent(),
    'Got your star ✨ May you understand every brain region and be lifelong friends with your brain!'
  );
  for(const width of [320,820,390]){
    await enPage.setViewportSize({width,height:844});
    for(const id of ['mobileList','atlasPickerBtn','globalSearchButton','settingsButton']){
      const clickable=await enPage.locator('#'+id).evaluate(el=>{
        const rect=el.getBoundingClientRect();
        return rect.width>0 && rect.left>=0 && rect.right<=innerWidth && el.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2));
      });
      assert.ok(clickable,id+' at '+width+'px');
    }
    const dockFits=await enPage.locator('#lensDock').evaluate(el=>{
      const r=el.getBoundingClientRect();
      return r.left>=0 && r.right<=innerWidth && el.scrollWidth<=el.clientWidth+1;
    });
    assert.ok(dockFits,'lensDock fits at '+width+'px');
  }
  assert.ok(await enPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await enPage.locator('#mobileMoreButton').click();
  await enPage.locator('#mobileMoreDownloads').click();
  await assertMenuInViewport(enPage);
  await enPage.keyboard.press('Escape');
  console.log('320/390/820px mobile single-header, atlas picker, dock & download menu verified.');
  await enPage.keyboard.press('Control+k');
  assert.equal(await enPage.locator('#globalSearchInput').evaluate(el=>el===document.activeElement),true);
  await enPage.locator('#globalSearchResults').getByRole('button',{name:'retrosplenial cortex',exact:true}).click();
  const mobileParcel=enPage.locator('#globalSearchResults [data-atlas="glasser360"][data-region="14"]');
  await mobileParcel.waitFor();
  for(const width of [320,390,820]){
    await enPage.setViewportSize({width,height:844});
    for(const tone of ['light','dark']){
      await enPage.evaluate(tone=>{document.documentElement.dataset.canvasTone=tone;},tone);
      const promptLines=await enPage.locator('#globalSearchPrompt').evaluate(el=>{
        const range=document.createRange();
        range.selectNodeContents(el);
        return range.getClientRects().length;
      });
      assert.equal(promptLines,1,'Picker prompt should fit on one line at '+width);
      const overflow=await enPage.locator('#globalSearchDialog button:visible').evaluateAll(buttons=>
      buttons.filter(el=>el.scrollHeight>el.clientHeight+1||el.scrollWidth>el.clientWidth+1).map(el=>el.textContent));
      assert.deepEqual(overflow,[],'Picker button overflow at '+width+' / '+tone);
      if(shotDir && width===320)await enPage.screenshot({path:resolve(shotDir,'picker-320-'+tone+'.png')});
    }
  }
  await enPage.locator('#globalSearchInput').fill('bilateral hippocampus');
  const chips=enPage.locator('#globalAtlasFilters [data-filter]:not([data-filter="all"])');
  const atlasCount=await chips.count();
  assert.ok(atlasCount>=5);
  await chips.first().click();
  assert.equal(await enPage.locator('.atlas-match-card').count(),1);
  await enPage.locator('#globalAtlasFilters [data-filter="all"]').click();
  assert.equal(await enPage.locator('.atlas-match-card').count(),atlasCount);
  await enPage.locator('#globalSearchInput').fill('retrosplenial cortex');
  await enPage.locator('#globalHemispheres [data-side=right]').click();
  await enPage.locator('#globalSearchResults [data-atlas="glasser360"][data-region="194"]').waitFor();
  assert.equal(await enPage.locator('#globalSearchResults [data-atlas="glasser360"][data-region="14"]').count(),0);
  await enPage.keyboard.press('ArrowDown');
  assert.equal(await enPage.evaluate(()=>document.activeElement.closest('#globalSearchResults')!==null),true);
  await enPage.keyboard.press('ArrowUp');
  await enPage.keyboard.press('Escape');
  await enPage.keyboard.press('/');
  await enPage.locator('#globalSearchInput').fill('-42, 18, 24');
  await enPage.keyboard.press('Enter');
  await enPage.waitForFunction(()=>window.brainDebug.state.coordinate?.point[0]===-42);
  const cameraTarget=await enPage.evaluate(()=>window.brainDebug.scene.controls.target.toArray());
  assert.ok(cameraTarget.every((value,i)=>Math.abs(value-[-42,18,24][i])<1e-6));
  assert.equal(await enPage.evaluate(()=>window.brainDebug.state.searchFocusReveal),true);
  assert.equal(await enPage.locator('#globalSearchDialog').isVisible(),false);
  await enPage.close();
  console.log('?lang=en startup and English first-star blessing verified.');

  // 7. Verify PWA manifest, OpenSearch, Service Worker, URL deep links (?atlas=aal3&mni=-42,18,24), and Share Link button
  const deepPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  deepPage.on('pageerror', e => errors.push(e.message));
  deepPage.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await interceptDownloads(deepPage);
  await deepPage.route('**/api/visits', async route => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, total: 256, today: 18 }) });
  });
  await deepPage.route('**/api/stars', async route => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, count: 14, incremented: false }) });
  });
  await deepPage.goto(`${url}?atlas=aal3&mni=-42,18,24&lang=en`);
  await deepPage.waitForFunction(() => {
    const st = window.brainDebug?.state;
    return st && document.body.dataset.ready === 'true' && st.coordinate && window.brainAtlasDebug?.()?.id === 'aal3';
  }, {}, { timeout: 60000 });
  const deepState = await deepPage.evaluate(() => ({
    atlasId: window.brainAtlasDebug()?.id,
    coord: window.brainDebug.state.coordinate?.point,
    shareUrl: window.brainDebug.state.shareUrl,
    copyVisible: !document.getElementById('copyShareLink')?.hidden,
    manifestHref: document.querySelector('link[rel="manifest"]')?.getAttribute('href'),
    openSearchHref: document.querySelector('link[rel="search"]')?.getAttribute('href'),
  }));
  assert.equal(deepState.atlasId, 'aal3');
  assert.deepEqual(deepState.coord, [-42, 18, 24]);
  assert.equal(deepState.copyVisible, true);
  assert.match(deepState.shareUrl, /\?atlas=aal3&mni=-42,18,24&lang=en$/);
  assert.equal(deepState.manifestHref, './manifest.webmanifest');
  assert.equal(deepState.openSearchHref, './opensearch.xml');
  const [manifestRes, swRes, osRes] = await Promise.all([
    deepPage.evaluate(() => fetch('./manifest.webmanifest').then(async r => ({ ok: r.ok, json: await r.json() }))),
    deepPage.evaluate(() => fetch('./sw.js').then(async r => ({ ok: r.ok, text: await r.text() }))),
    deepPage.evaluate(() => fetch('./opensearch.xml').then(async r => ({ ok: r.ok, text: await r.text() }))),
  ]);
  assert.equal(manifestRes.ok, true);
  assert.equal(manifestRes.json.short_name, '3D_brain');
  assert.ok(Array.isArray(manifestRes.json.file_handlers) && manifestRes.json.file_handlers.length >= 1);
  assert.equal(swRes.ok, true);
  assert.ok(!swRes.text.includes('__CACHE_VERSION__'), 'sw.js cache version should be stamped');
  assert.ok(swRes.text.includes("if (url.pathname.includes('/downloads/')) return;"));
  const headers = await readFile(resolve(root, '_headers'), 'utf8');
  assert.match(headers, /\/downloads\/\*\r?\n  Cache-Control: public, max-age=300/);
  assert.equal(osRes.ok, true);
  assert.match(osRes.text, /\?q=\{searchTerms\}/);
  await deepPage.close();
  console.log('PWA manifest/SW/OpenSearch and ?atlas=aal3&mni=-42,18,24 deep link verified.');

  // 8. Verify ?embed=1 compact mode and zero-reload #hash coordinate jump (for Zotero 7/8 & Side Panels)
  const embedPage = await browser.newPage({ serviceWorkers:'block', viewport: { width: 960, height: 700 } });
  embedPage.on('pageerror', e => errors.push(e.message));
  embedPage.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await interceptDownloads(embedPage);
  await embedPage.route('**/api/visits', async route => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, total: 256, today: 18 }) });
  });
  await embedPage.route('**/api/stars', async route => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, count: 14, incremented: false }) });
  });
  const visitRequest = embedPage.waitForRequest('**/api/visits');
  await embedPage.goto(`${url}?embed=1&atlas=aal3&mni=-42,18,24`);
  const embedVisit = await visitRequest;
  assert.equal(embedVisit.method(), 'POST');
  assert.equal(embedVisit.postDataJSON().source, 'zotero');
  await embedPage.waitForFunction(() => {
    const st = window.brainDebug?.state;
    return st && document.body.dataset.ready === 'true' && st.embedded === true && st.coordinate;
  }, {}, { timeout: 60000 });
  assert.equal(await embedPage.evaluate(() => document.documentElement.dataset.embed), 'true');
  assert.equal(await embedPage.locator('#feedbackButton').isVisible(), false);
  assert.equal(await embedPage.locator('#downloadsButton').isVisible(), false);
  assert.equal(await embedPage.locator('#helpButton').isVisible(), false);
  await embedPage.locator('#globalSearchButton').click();
  await embedPage.keyboard.press('Escape');
  assert.equal(await embedPage.evaluate(()=>window.brainDebug.state.searchFocusReveal),true);
  // Trigger live zero-reload hash jump to a second MNI coordinate
  await embedPage.evaluate(() => { location.hash = '#atlas=aal3&mni=12,-52,26&_=1'; });
  await embedPage.waitForFunction(() => {
    const pt = window.brainDebug?.state?.coordinate?.point;
    return pt && pt[0] === 12 && pt[1] === -52 && pt[2] === 26;
  }, {}, { timeout: 10000 });
  await embedPage.goto(url+'?embed=1&atlas=anatomical-mni152&q=retrosplenial+cortex');
  const notice=embedPage.locator('#nomenclatureNotice');
  const picker=embedPage.locator('#globalSearchDialog');
  const parcel=id=>picker.locator('.atlas-match-card .hemi-pick-btn[data-atlas="glasser360"][data-region="'+id+'"]');
  await parcel(14).waitFor({timeout:60000});
  if(shotDir)await embedPage.screenshot({path:resolve(shotDir,'picker-embed.png')});
  assert.equal(await parcel(194).isVisible(),true);
  await picker.locator('#globalAtlasFilters [data-filter="glasser360"]').click();
  await parcel(14).click();
  await expectGlasserRsc(embedPage);
  assert.equal(await embedPage.evaluate(()=>window.brainDebug.state.searchFocusReveal),true);
  await notice.getByRole('button').first().click();
  assert.equal(await picker.locator('#globalSearchInput').inputValue(),'retrosplenial cortex');
  await parcel(194).click();
  await embedPage.waitForFunction(()=>window.brainDebug.state.selected===194 && window.brainDebug.state.searchFocusReveal);
  await embedPage.evaluate(()=>{
    location.hash='atlas=aal3&q=hippocampus&_=2';
    location.hash='atlas=glasser360&q=R.+RSC&_=3';
  });
  await parcel(194).waitFor();
  assert.equal(await picker.locator('#globalSearchInput').inputValue(),'R. RSC');
  assert.equal(await picker.locator('[data-side=right]').getAttribute('aria-pressed'),'true');
  assert.equal(await parcel(14).count(),0);
  console.log('Zotero picker selected Glasser L_RSC (14), reopened for R_RSC (194), and applied the latest hash.');
  // Hold the first atlas request while a newer postMessage arrives during boot.
  let releaseAtlas;
  const gate=new Promise(resolve=>{releaseAtlas=resolve;});
  const isAal3Manifest = url => url.pathname.endsWith('/atlases/aal3/atlas.json');
  await embedPage.route(isAal3Manifest, async route => {
    await gate;
    await route.continue();
  });
  const atlasRequested = embedPage.waitForRequest(
    request => isAal3Manifest(new URL(request.url())),
    { timeout: 30000 }
  );
  await embedPage.goto(url+'?embed=1&atlas=aal3&mni=12,13,14#q=hippocampus',{waitUntil:'domcontentloaded'});
  await atlasRequested;
  await embedPage.evaluate(()=>window.postMessage({type:'3d-brain:query',query:'retrosplenial cortex (RSC)'},location.origin));
  releaseAtlas();
  await parcel(14).waitFor({timeout:60000});
  assert.equal(await picker.locator('#globalSearchInput').inputValue(),'retrosplenial cortex (RSC)');
  assert.equal(await embedPage.evaluate(()=>window.brainDebug.state.coordinate),null);
  await embedPage.close();
  console.log('?embed=1 compact mode and zero-reload #hash coordinate jump verified.');

  // 14. White-matter atlas (HCP-1065 3D streamlines + gyral MNI152 glass brain + pure-anatomy card)
  await page.selectOption('#atlasChoice', 'hcp1065-tracts');
  await page.waitForFunction(() => window.brainAtlasDebug?.()?.id === 'hcp1065-tracts' && document.body.dataset.ready === 'true', {}, { timeout: 60000 });
  await page.waitForFunction(() => window.brainDebug?.state?.glassBrain?.loaded === true && window.brainDebug?.state?.glassBrain?.visible === true, {}, { timeout: 15000 });
  assert.equal(await page.evaluate(() => window.brainDebug.state.format), 'streamlines');
  assert.equal(await page.evaluate(() => window.brainDebug.state.tissue), 'white-matter');
  assert.equal(await page.evaluate(() => window.brainDebug.state.regions), 46);
  assert.equal(await page.evaluate(() => window.brainDebug.state.meshes), 46);
  assert.equal(await page.locator('#lensFunction').isVisible(), false, 'Function lens must stay hidden on white-matter atlases');
  assert.equal(await page.locator('#lensRegion span').textContent(), '从纤维束开始');
  assert.equal(await page.locator('#lensNetwork span').textContent(), '按纤维分类');

  // Verify HCP-1065 fiber-family pills (All + 4 families) and hidden Yeo controls
  await page.locator('#lensNetwork').click();
  await page.waitForTimeout(120);
  assert.equal(await page.locator('#networkScheme').isVisible(), false);
  assert.equal(await page.locator('#networkFilterBtn').isVisible(), false);
  assert.equal(await page.locator('#networkPills .network-pill').count(), 5);
  await page.locator('#networkPills .network-pill[data-tract-family="commissural"]').click();
  await page.waitForTimeout(120);
  assert.equal(await page.evaluate(() => window.brainDebug.scene.networkDimOthers), true);
  assert.equal(await page.locator('#networkLegend').isVisible(), false);

  // Test gyral glass brain toggle & tract radius slider in Display Settings
  await page.locator('#settingsButton').click();
  await page.waitForTimeout(120);
  assert.equal(await page.locator('#glassBrainSetting').isVisible(), true);
  assert.equal(await page.locator('#tractRadiusSetting').isVisible(), true);
  await page.locator('#glassBrainVisible').uncheck();
  await page.waitForTimeout(80);
  assert.equal(await page.evaluate(() => window.brainDebug.state.glassBrain.visible), false);
  await page.locator('#glassBrainVisible').check();
  await page.waitForTimeout(80);
  assert.equal(await page.evaluate(() => window.brainDebug.state.glassBrain.visible), true);
  await page.keyboard.press('Escape');

  // Test white-matter global search ("钩束") & pure-anatomy card + contralateral multi-select
  await page.locator('#globalSearchButton').click();
  await page.locator('#globalSearchInput').fill('钩束');
  const ufPick = page.locator('#globalSearchResults .hemi-pick-btn[data-atlas="hcp1065-tracts"]').first();
  await ufPick.waitFor({ timeout: 20000 });
  await ufPick.click();
  await page.waitForFunction(() => window.brainDebug.state.selected !== null && document.getElementById('regionSummary').textContent.includes('解剖走行与连通结构'), {}, { timeout: 10000 });
  const wmCardText = await page.locator('#regionSummary').textContent();
  assert.match(wmCardText, /联络纤维/);
  assert.doesNotMatch(wmCardText, /关联功能/);
  assert.doesNotMatch(wmCardText, /Yeo 7 覆盖/);

  // Add contralateral white-matter tract via one-click button and confirm both bundles stay highlighted
  assert.equal(await page.locator('#addContralateralBtn').isVisible(), true);
  await page.locator('#addContralateralBtn').click();
  await page.waitForFunction(() => window.brainDebug.state.selectedIds.length === 2, {}, { timeout: 5000 });
  assert.equal(await page.locator('#selectedChips .selected-chip').count(), 2);
  assert.equal(await page.evaluate(() => window.brainDebug.scene.tractLayer.selectedIds.size), 2);
  assert.match(await page.evaluate(() => window.brainDebug.state.shareUrl), /region=\d+,\d+/);

  // Switch back to gray matter and confirm glass brain disappears & function/Yeo restore
  await page.selectOption('#atlasChoice', 'anatomical-mni152');
  await page.waitForFunction(() => window.brainAtlasDebug?.()?.id === 'anatomical-mni152' && document.body.dataset.ready === 'true', {}, { timeout: 60000 });
  assert.equal(await page.evaluate(() => window.brainDebug.state.tissue), 'gray-matter');
  assert.equal(await page.evaluate(() => window.brainDebug.state.glassBrain.visible), false);
  assert.equal(await page.locator('#lensFunction').isVisible(), true);
  assert.equal(await page.locator('#lensRegion span').textContent(), '从脑区开始');
  assert.equal(await page.locator('#lensNetwork span').textContent(), '从网络开始');
  console.log('White-matter atlas (HCP-1065 streamlines), gyral glass brain shell, fiber-family pills & pure-anatomy cards verified.');

  // 15. Multi-region selection in gray-matter atlas: bilateral search pick, chips focus/remove, multi-select mode, and ?region=a,b deep link
  await page.locator('#globalSearchButton').click();
  await page.locator('#globalSearchInput').fill('hippocampus');
  const bilateralHipp = page.locator('#globalSearchResults .bilateral-pick-btn[data-atlas="anatomical-mni152"]').first();
  await bilateralHipp.waitFor({ timeout: 20000 });
  await bilateralHipp.click();
  await page.waitForFunction(() => window.brainDebug.state.selectedIds.length === 2, {}, { timeout: 10000 });
  const bilateralState = await page.evaluate(() => ({
    selected: window.brainDebug.state.selected,
    selectedIds: window.brainDebug.state.selectedIds,
    sceneIds: [...window.brainDebug.scene.selectedIds],
    shareUrl: window.brainDebug.state.shareUrl,
  }));
  assert.equal(bilateralState.selectedIds.length, 2);
  assert.deepEqual(bilateralState.sceneIds, bilateralState.selectedIds);
  assert.match(bilateralState.shareUrl, /atlas=anatomical-mni152&region=\d+,\d+/);
  assert.equal(await page.locator('#selectedChips .selected-chip').count(), 2);

  // Remove one chip -> other region remains selected; contralateral button reappears
  await page.locator('#selectedChips .selected-chip .selected-chip-remove').first().click();
  await page.waitForFunction(() => window.brainDebug.state.selectedIds.length === 1, {}, { timeout: 5000 });
  assert.equal(await page.locator('#selectedChips').isVisible(), false);
  assert.equal(await page.locator('#addContralateralBtn').isVisible(), true);

  // Toggle multi-select mode, pick another region from atlas directory -> 2 regions selected and sidebar stays open
  await page.locator('#multiSelectToggle').click();
  assert.equal(await page.locator('#multiSelectToggle').getAttribute('aria-pressed'), 'true');
  await page.locator('#mobileList').click();
  await page.waitForSelector('#regionList .region-row', { timeout: 10000 });
  const unselectedRow = page.locator('#regionList .region-row:not(.selected)').first();
  await unselectedRow.click();
  await page.waitForFunction(() => window.brainDebug.state.selectedIds.length === 2, {}, { timeout: 5000 });
  assert.equal(await page.locator('#sidebar').evaluate(el => el.classList.contains('open')), true);
  await page.locator('#closeList').click();

  // Verify multi-region deep-link restores both selected regions on boot
  const multiLinkPage = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1180, height: 780 } });
  multiLinkPage.on('pageerror', e => errors.push(e.message));
  multiLinkPage.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await multiLinkPage.route('**/api/visits', async route => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, total: 256, today: 18 }) });
  });
  await multiLinkPage.route('**/api/stars', async route => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, count: 14, incremented: false }) });
  });
  await multiLinkPage.goto(`${url}?atlas=glasser360&region=14,194`);
  await multiLinkPage.waitForFunction(() => {
    const st = window.brainDebug?.state;
    return st && document.body.dataset.ready === 'true' && st.selectedIds?.length === 2;
  }, {}, { timeout: 60000 });
  const multiDeepIds = await multiLinkPage.evaluate(() => window.brainDebug.state.selectedIds);
  assert.deepEqual(multiDeepIds, [14, 194]);
  assert.equal(await multiLinkPage.locator('#selectedChips .selected-chip').count(), 2);
  await multiLinkPage.close();
  console.log('Multi-region selection (bilateral pick, chips, multi-select mode, WM contralateral & ?region=14,194 deep link) verified.');

  // 16. Scheme C Animal Edition (/animal/): shared engine, Mouse Allen CCFv3 & Macaque NMT v2.1
  assert.equal(await page.locator('#editionSwitch').isVisible(), true);
  assert.equal(await page.locator('#editionSwitch').getAttribute('href'), './animal/');
  const animalPage = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1280, height: 800 } });
  animalPage.on('pageerror', e => errors.push(e.message));
  animalPage.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await animalPage.route('**/api/visits', async route => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, total: 256, today: 18 }) });
  });
  await animalPage.route('**/api/stars', async route => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, count: 14, incremented: false }) });
  });
  await animalPage.goto(`${url}animal/`);
  await animalPage.waitForFunction(() => {
    const st = window.brainDebug?.state;
    return st && st.edition === 'animal' && st.species === 'mouse' && document.body.dataset.ready === 'true' && st.meshes === 146;
  }, {}, { timeout: 60000 });
  if (shotDir) await animalPage.screenshot({ path: resolve(shotDir, 'animal-mouse-idle.png') });
  assert.equal(await animalPage.locator('#editionSwitch').getAttribute('href'), '../');
  assert.equal(await animalPage.locator('#lensFunction').isVisible(), false);
  assert.equal(await animalPage.locator('#downloadsButton').isVisible(), false);
  assert.equal(await animalPage.locator('#lensNetwork span').textContent(), '按解剖大类');
  const animalAtlasValues = await animalPage.locator('#atlasChoice option[value]:not([value=""])').evaluateAll(opts => opts.map(o => o.value));
  assert.deepEqual(animalAtlasValues, ['mouse-ccfv3', 'macaque-nmt2']);

  // Verify Mouse division pills (All + 7 divisions)
  await animalPage.locator('#lensNetwork').click();
  await animalPage.waitForTimeout(120);
  assert.equal(await animalPage.locator('#networkPills .network-pill').count(), 8);
  await animalPage.locator('#networkPills .network-pill[data-tract-family="hippocampus"]').click();
  await animalPage.waitForTimeout(120);
  assert.equal(await animalPage.evaluate(() => window.brainDebug.scene.networkDimOthers), true);
  await animalPage.locator('#lensRegion').click();

  // Search CA1 in Mouse CCFv3 and pick bilateral L+R -> pure anatomy card + Bregma coordinates
  await animalPage.locator('#globalSearchButton').click();
  await animalPage.locator('#globalSearchInput').fill('CA1');
  const mouseCa1Both = animalPage.locator('#globalSearchResults .bilateral-pick-btn[data-atlas="mouse-ccfv3"]').first();
  await mouseCa1Both.waitFor({ timeout: 20000 });
  await mouseCa1Both.click();
  await animalPage.waitForFunction(() => window.brainDebug.state.selectedIds.length === 2, {}, { timeout: 10000 });
  await animalPage.waitForTimeout(180);
  if (shotDir) await animalPage.screenshot({ path: resolve(shotDir, 'animal-mouse-ca1-bilateral.png') });
  const mouseCard = await animalPage.locator('#regionSummary').textContent();
  assert.match(mouseCard, /Bregma 立体定位 mm/);
  assert.match(mouseCard, /海马结构/);
  assert.doesNotMatch(mouseCard, /Yeo 7/);
  assert.doesNotMatch(mouseCard, /关联功能/);

  // Switch to Macaque NMT v2.1 (174 regions) and search dlPFC
  await animalPage.selectOption('#atlasChoice', 'macaque-nmt2');
  await animalPage.waitForFunction(() => {
    const st = window.brainDebug?.state;
    return st && window.brainAtlasDebug?.()?.id === 'macaque-nmt2' && st.species === 'macaque' && document.body.dataset.ready === 'true' && st.meshes === 174;
  }, {}, { timeout: 60000 });
  await animalPage.waitForTimeout(180);
  if (shotDir) await animalPage.screenshot({ path: resolve(shotDir, 'animal-macaque-idle.png') });
  await animalPage.locator('#globalSearchButton').click();
  await animalPage.locator('#globalSearchInput').fill('dlPFC');
  const macDlpfcBoth = animalPage.locator('#globalSearchResults .bilateral-pick-btn[data-atlas="macaque-nmt2"]').first();
  await macDlpfcBoth.waitFor({ timeout: 20000 });
  await macDlpfcBoth.click();
  await animalPage.waitForFunction(() => window.brainDebug.state.selectedIds.length === 2, {}, { timeout: 10000 });
  await animalPage.waitForTimeout(180);
  if (shotDir) await animalPage.screenshot({ path: resolve(shotDir, 'animal-macaque-dlpfc-bilateral.png') });
  const macCard = await animalPage.locator('#regionSummary').textContent();
  assert.match(macCard, /NMT v2\.1 立体定位 mm/);
  assert.match(macCard, /额叶皮层/);
  assert.doesNotMatch(macCard, /Yeo 7/);
  await animalPage.close();
  console.log('Scheme C Animal Edition (/animal/: Mouse Allen CCFv3 146 & Macaque NMT v2.1 174) verified.');

  assert.deepEqual(errors, [], 'Page errors should be empty');
  console.log('Page and console errors: '+errors.length);
  console.log('ALL E2E CHECKS PASSED!');
} finally {
  await browser.close();
  server.close();
}
