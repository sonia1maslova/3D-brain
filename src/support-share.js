import { encodeQrV3M } from './qr-v3.js';
import { UI_STRINGS } from './i18n.js';

export const CANONICAL_SITE_URL = 'https://3d-brain.pages.dev/';
export const CANONICAL_GITHUB_URL = 'https://github.com/sonia1maslova/3D-brain';
export const ZOTERO_PLUGIN_URLS = Object.freeze({
  zh: 'https://zotero-chinese.github.io/plugins/sonia1maslova/3D-brain',
  en: 'https://zoteroplugins.org/p/3d-brain',
});
export const SHARE_CARD_FILENAME = '3D_brain-share.png';
const GITHUB_STAR_CLICKED_KEY = '3d-brain-github-star-clicked-v1';

const POSTER_W = 1200;
const POSTER_H = 900;
const FONT_STACK = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif';
const MONO_STACK = 'ui-monospace, SFMono-Regular, Consolas, "SF Mono", monospace';

export function buildShareText(lang = 'zh') {
  const isEn = lang === 'en';
  if (isEn) {
    return [
      'Sharing a free, open-source interactive 3D brain atlas — 3D_brain',
      'Starting from brain atlases, a clearer way to explore the brain: 12 human, white-matter & animal atlases (AAL3, Glasser 360, HCP-1065, Mouse CCFv3, Macaque NMT v2.1), cross-atlas MNI152 lookup with synced T1w MRI slices, 8 functional network references (Yeo 7/17, DU15NET, etc.), and NeuroStore literature decoding — right in your browser, plus a Zotero 7+ PDF companion plugin.',
      '',
      `Web App: ${CANONICAL_SITE_URL}`,
      `Zotero Plugin: ${ZOTERO_PLUGIN_URLS.en}`,
      `GitHub: ${CANONICAL_GITHUB_URL}`,
    ].join('\n');
  }
  return [
    '推荐一个开源免费的在线三维脑图谱工具 —— 3D_brain',
    '一个从脑图谱出发，带你认识大脑的工具：内置 AAL3、Glasser 360、HCP-1065 白质纤维束及小鼠/猕猴等 12 套常用图谱，支持 MNI152 坐标跨图谱定位、T1w 三视图切片、Yeo/DU15NET 等 8 套功能网络参照与 NeuroStore 文献解码，浏览器打开即用；另配 Zotero 7+ 插件，读论文划选脑区或坐标即可一键联动 3D 视图。',
    '',
    `在线主站：${CANONICAL_SITE_URL}`,
    `Zotero 插件：${ZOTERO_PLUGIN_URLS.zh}`,
    `GitHub：${CANONICAL_GITHUB_URL}`,
  ].join('\n');
}

function safeGet(storage, key) {
  try { return storage?.getItem(key) || ''; } catch { return ''; }
}

function safeSet(storage, key, value) {
  try { storage?.setItem(key, value); } catch { /* ignore private mode */ }
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawQrCodeOnCanvas(ctx, url, padX, padY, modulePx = 3) {
  const qr = encodeQrV3M(url);
  const quietModules = 4;
  const totalModules = qr.size + quietModules * 2;
  const boxSize = totalModules * modulePx;

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  drawRoundedRect(ctx, padX, padY, boxSize, boxSize, 10);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.10)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = '#0f172a';
  const originX = Math.floor(padX + quietModules * modulePx);
  const originY = Math.floor(padY + quietModules * modulePx);
  for (let row = 0; row < qr.size; row += 1) {
    for (let col = 0; col < qr.size; col += 1) {
      if (qr.modules[row * qr.size + col]) {
        ctx.fillRect(
          originX + col * modulePx,
          originY + row * modulePx,
          modulePx,
          modulePx,
        );
      }
    }
  }
  ctx.restore();
  return boxSize;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

async function loadHeroImage(heroAssetUrl, win, fetchImpl, getLiveScreenshot) {
  const protocol = win?.location?.protocol || '';
  if (heroAssetUrl && protocol !== 'file:' && typeof fetchImpl === 'function') {
    try {
      const response = await fetchImpl(heroAssetUrl);
      if (response?.ok) {
        const blob = await response.blob();
        const objectUrl = URL.createObjectURL(blob);
        try {
          const img = await loadImage(objectUrl);
          return { img, isCuratedSheet: true };
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      }
    } catch {
      /* fall through to live same-origin WebGL snapshot */
    }
  }
  const fallbackSrc = typeof getLiveScreenshot === 'function' ? getLiveScreenshot() : '';
  if (fallbackSrc) {
    try {
      const img = await loadImage(fallbackSrc);
      return { img, isCuratedSheet: false };
    } catch {
      return { img: null, isCuratedSheet: false };
    }
  }
  return { img: null, isCuratedSheet: false };
}

export async function renderShareCardCanvas({
  document,
  window: win = globalThis,
  lang = 'zh',
  heroAssetUrl = './share-hero-g2b.webp',
  brandLogoSrc = '',
  fetchImpl = globalThis.fetch,
  getLiveScreenshot = null,
}) {
  const isEn = lang === 'en';
  if (document?.fonts?.ready) {
    await Promise.race([
      document.fonts.ready.catch(() => {}),
      new Promise(resolve => setTimeout(resolve, 260)),
    ]);
  }

  const [heroResult, brandImg] = await Promise.all([
    loadHeroImage(heroAssetUrl, win, fetchImpl, getLiveScreenshot),
    brandLogoSrc ? loadImage(brandLogoSrc).catch(() => null) : Promise.resolve(null),
  ]);

  const canvas = document.createElement('canvas');
  canvas.width = POSTER_W;
  canvas.height = POSTER_H;
  const ctx = canvas.getContext('2d');

  // 1. Warm Porcelain Gallery Background (G2-B)
  const bgGrad = ctx.createLinearGradient(0, 0, POSTER_W, POSTER_H);
  bgGrad.addColorStop(0, '#f8f9f8');
  bgGrad.addColorStop(0.55, '#f2f4f7');
  bgGrad.addColorStop(1, '#eaeef3');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, POSTER_W, POSTER_H);

  // Subtle top-right porcelain studio halo behind the floating glass brain
  const halo = ctx.createRadialGradient(870, 310, 40, 870, 310, 390);
  halo.addColorStop(0, 'rgba(255, 255, 255, 0.72)');
  halo.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = halo;
  ctx.fillRect(460, 0, 740, 720);

  // 2. Left Editorial Column — Brand Lockup, Slogan, Intro, Borderless 2x2 Spec Grid
  const leftX = 58;
  let cursorY = 122;

  // Brand icon (clean textless brand-mark-96 data URI)
  const logoSize = 52;
  if (brandImg) {
    ctx.save();
    ctx.shadowColor = 'rgba(15, 23, 42, 0.24)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 7;
    drawRoundedRect(ctx, leftX, cursorY, logoSize, logoSize, 13);
    ctx.fillStyle = '#0b1829';
    ctx.fill();
    ctx.restore();

    ctx.save();
    drawRoundedRect(ctx, leftX, cursorY, logoSize, logoSize, 13);
    ctx.clip();
    ctx.drawImage(brandImg, leftX, cursorY, logoSize, logoSize);
    ctx.restore();
  }

  ctx.textBaseline = 'middle';
  const titleY = cursorY + logoSize / 2 + 1;
  let tx = leftX + (brandImg ? logoSize + 15 : 0);
  ctx.font = `800 31px ${FONT_STACK}`;
  ctx.fillStyle = '#0f172a';
  ctx.fillText('3D_brain', tx, titleY);
  tx += ctx.measureText('3D_brain').width + 11;

  ctx.font = `500 28px ${FONT_STACK}`;
  ctx.fillStyle = '#94a3b8';
  ctx.fillText('·', tx, titleY);
  tx += ctx.measureText('·').width + 11;

  ctx.font = `800 ${isEn ? 26 : 30}px ${FONT_STACK}`;
  ctx.fillStyle = '#2b62ea';
  ctx.fillText(isEn ? '3D Brain Atlas' : '三维脑图谱', tx, titleY);

  // Official Slogan
  cursorY += 86;
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#0f172a';
  ctx.font = `800 ${isEn ? 34 : 38}px ${FONT_STACK}`;
  const sloganLines = isEn
    ? ['Starting from brain atlases,', 'a clearer way to see the brain']
    : ['一个从脑图谱出发，', '带你认识大脑的工具'];
  for (const line of sloganLines) {
    ctx.fillText(line, leftX, cursorY);
    cursorY += isEn ? 45 : 50;
  }

  // Concise 2-line intro
  cursorY += 10;
  ctx.font = `450 16.5px ${FONT_STACK}`;
  ctx.fillStyle = '#475569';
  const introLines = isEn
    ? [
        'Free, open-source 3D brain atlas workbench in your browser.',
        'Gray-matter parcellations, networks, MNI slices & Zotero PDF lookup.',
      ]
    : [
        '开源免费、浏览器即用的三维脑图谱工作台。',
        '涵盖常用灰质脑图谱、功能网络与文献解码，读论文划词直达 3D。',
      ];
  for (const line of introLines) {
    ctx.fillText(line, leftX, cursorY);
    cursorY += 28;
  }

  // Borderless 2x2 editorial specification grid (hairline top divider only, zero fake buttons)
  cursorY += 32;
  const specs = isEn
    ? [
        ['12 Built-In Atlases', 'AAL3 · Glasser · Tracts · Mouse/Macaque'],
        ['8 Network Taxonomies', 'Yeo 7/17 · DU15NET · CAB-NP · Gordon'],
        ['MNI152 + Literature', 'Synced T1w MRI slices · NeuroStore decoding'],
        ['Zotero 7+ Plugin', 'Highlight regions or coordinates in PDFs'],
      ]
    : [
        ['12 套常用脑图谱', 'AAL3 · Glasser 360 · 白质 · 鼠/猴脑'],
        ['8 套功能网络参照', 'Yeo 7/17 · DU15NET · CAB-NP · Gordon'],
        ['MNI 坐标 + 文献解码', 'T1w 三视图切片 · NeuroStore 文献解码'],
        ['Zotero 7+ 划词插件', '读论文选中脑区或坐标，一键联动 3D'],
      ];
  const colW = 236;
  const colGap = 24;
  const rowH = 92;
  specs.forEach(([heading, desc], idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const sx = leftX + col * (colW + colGap);
    const sy = cursorY + row * rowH;

    ctx.fillStyle = 'rgba(15, 23, 42, 0.13)';
    ctx.fillRect(sx, sy, colW, 1);

    ctx.fillStyle = '#0f172a';
    ctx.font = `700 16px ${FONT_STACK}`;
    ctx.fillText(heading, sx, sy + 14);

    ctx.fillStyle = '#64748b';
    ctx.font = `450 13px ${FONT_STACK}`;
    ctx.fillText(desc, sx, sy + 40, colW);
  });

  // 3. Right Visual Column — Seamless G2-B Frosted Glass Brain + 3x T1w Slices
  const heroBoxX = 576;
  const heroBoxY = 58;
  const heroBoxW = 568;
  const heroBoxH = 580;

  if (heroResult.img && heroResult.isCuratedSheet) {
    const scale = Math.min(heroBoxW / heroResult.img.width, heroBoxH / heroResult.img.height);
    const dw = heroResult.img.width * scale;
    const dh = heroResult.img.height * scale;
    const dx = heroBoxX + (heroBoxW - dw) / 2;
    const dy = heroBoxY + (heroBoxH - dh) / 2;
    ctx.drawImage(heroResult.img, dx, dy, dw, dh);

    // Draw crisp localized slice labels inside the bottom strip of the 3 dark T1w bezels
    const sliceLabels = isEn
      ? ['Axial · T1w', 'Coronal · T1w', 'Sagittal · T1w']
      : ['轴向 Axial · T1w', '冠状 Coronal · T1w', '矢状 Sagittal · T1w'];
    const totalSheetW = 344 * 3 + 22 * 2;
    const startSheetX = (1120 - totalSheetW) / 2;
    const labelSheetY = 730 + 244;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `500 11.5px ${FONT_STACK}`;
    ctx.fillStyle = '#9fb1c8';
    sliceLabels.forEach((label, idx) => {
      const centerSheetX = startSheetX + idx * (344 + 22) + 172;
      ctx.fillText(label, dx + centerSheetX * scale, dy + labelSheetY * scale);
    });
    ctx.restore();

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = `450 12.5px ${FONT_STACK}`;
    ctx.fillStyle = '#64748b';
    const caption = isEn
      ? 'AAL3 Gray-Matter Atlas · Left Hippocampus · Frosted Glass Brain & T1w Slices'
      : 'AAL3 灰质图谱 · 左侧海马 · 磨砂沟回玻璃脑与 T1w 三视图切片';
    ctx.fillText(caption, heroBoxX + heroBoxW / 2, dy + dh + 14);
    ctx.restore();
  } else if (heroResult.img) {
    // Offline file:// fallback: live same-origin 3D scene screenshot in a soft porcelain frame
    ctx.save();
    drawRoundedRect(ctx, heroBoxX + 16, heroBoxY + 34, heroBoxW - 32, heroBoxH - 74, 24);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.08)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.clip();
    const innerW = heroBoxW - 56;
    const innerH = heroBoxH - 98;
    const scale = Math.min(innerW / heroResult.img.width, innerH / heroResult.img.height);
    const dw = heroResult.img.width * scale;
    const dh = heroResult.img.height * scale;
    ctx.drawImage(
      heroResult.img,
      heroBoxX + (heroBoxW - dw) / 2,
      heroBoxY + 34 + (heroBoxH - 74 - dh) / 2,
      dw,
      dh,
    );
    ctx.restore();
  }

  // 4. Footer — Hairline divider, Fixed-Width Aligned Links & Real ISO V3-M QR Code
  const footY = 736;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.10)';
  ctx.fillRect(leftX, footY, POSTER_W - leftX * 2, 1);

  const linkRows = isEn
    ? [
        ['Web App', '3d-brain.pages.dev'],
        ['Zotero Plugin', 'zoteroplugins.org/p/3d-brain'],
        ['GitHub', 'github.com/sonia1maslova/3D-brain'],
      ]
    : [
        ['在线主站', '3d-brain.pages.dev'],
        ['Zotero 插件', 'zotero-chinese.github.io/plugins/sonia1maslova/3D-brain'],
        ['GitHub', 'github.com/sonia1maslova/3D-brain'],
      ];
  const labelColW = isEn ? 116 : 104;
  ctx.textBaseline = 'top';
  linkRows.forEach(([label, urlText], idx) => {
    const ry = footY + 32 + idx * 30;
    ctx.font = `600 14px ${FONT_STACK}`;
    ctx.fillStyle = '#475569';
    ctx.fillText(label, leftX, ry);

    ctx.font = `500 13.5px ${MONO_STACK}`;
    ctx.fillStyle = '#2452c7';
    ctx.fillText(urlText, leftX + labelColW, ry + 1);
  });

  // Real scannable ISO V3-M QR code (3px/module -> 111x111 px with 4-module white quiet zone)
  const qrSizePx = (29 + 8) * 3;
  const qrX = POSTER_W - leftX - qrSizePx;
  const qrY = footY + 20;
  drawQrCodeOnCanvas(ctx, CANONICAL_SITE_URL, qrX, qrY, 3);

  ctx.save();
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.font = `700 14.5px ${FONT_STACK}`;
  ctx.fillStyle = '#0f172a';
  ctx.fillText(isEn ? 'Scan to open Web App' : '扫码打开在线版', qrX - 18, qrY + 33);
  ctx.font = `450 12.5px ${FONT_STACK}`;
  ctx.fillStyle = '#64748b';
  ctx.fillText(
    isEn ? 'Free · No Login · MIT Open Source' : '免费 · 免登录 · MIT 开源',
    qrX - 18,
    qrY + 57,
  );
  ctx.restore();

  return canvas;
}

function canvasToPngBlob(canvas) {
  return new Promise(resolve => {
    if (typeof canvas?.toBlob === 'function') {
      canvas.toBlob(blob => resolve(blob || null), 'image/png');
    } else {
      resolve(null);
    }
  });
}

function triggerBlobDownload(document, blob, filename) {
  if (!blob || !document) return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function initSupportShare({
  document,
  window: win = globalThis,
  fetchImpl = globalThis.fetch,
  storage = null,
  getLanguage = () => 'zh',
  isAnimalEdition = false,
  getLiveScreenshot = null,
  onOpenDialog = null,
  onToast = () => {},
  onChime = () => {},
} = {}) {
  const button = document?.getElementById('supportButton');
  const menu = document?.getElementById('supportMenu');
  const dialog = document?.getElementById('shareCardDialog');
  if (!button || !menu || !dialog) {
    return {
      state: { githubStarred: false, ready: false },
      setLanguage() {},
      openShareDialog() {},
    };
  }

  const store = storage || (() => { try { return win.localStorage; } catch { return null; } })();
  const state = {
    githubStarred: safeGet(store, GITHUB_STAR_CLICKED_KEY) === '1',
    ready: false,
    rendering: false,
  };

  let cachedBlob = null;
  let cachedPreviewUrl = '';
  let cachedLang = '';
  let renderSeq = 0;
  let copyTextTimer = null;
  let copyImgTimer = null;

  const strings = () => UI_STRINGS[getLanguage() === 'en' ? 'en' : 'zh'];
  const heroAssetUrl = `${isAnimalEdition ? '../' : './'}share-hero-g2b.webp`;

  function revokePreviewUrl() {
    if (cachedPreviewUrl) {
      URL.revokeObjectURL(cachedPreviewUrl);
      cachedPreviewUrl = '';
    }
  }

  function syncButtonState() {
    button.classList.toggle('has-starred', state.githubStarred);
  }

  function renderMenu() {
    const s = strings();
    menu.innerHTML = [
      `<div class="popover-head">`,
      `  <h2 id="supportMenuTitle">${s.supportMenuHeading}</h2>`,
      `  <button popovertarget="supportMenu" popovertargetaction="hide" class="quiet" type="button">${s.close}</button>`,
      `</div>`,
      `<div class="download-menu-list">`,
      `  <a id="supportGithubLink" class="download-menu-item support-menu-item" href="${CANONICAL_GITHUB_URL}" target="_blank" rel="noopener noreferrer">`,
      `    <span class="download-menu-icon support-star-icon" aria-hidden="true">`,
      `      <svg viewBox="0 0 20 20" width="20" height="20" fill="${state.githubStarred ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m10 3.2 2.1 4.2 4.7.7-3.4 3.3.8 4.7-4.2-2.2-4.2 2.2.8-4.7-3.4-3.3 4.7-.7Z"/></svg>`,
      `    </span>`,
      `    <span class="download-menu-body">`,
      `      <span class="download-menu-row"><strong>${s.supportGithubLabel}</strong><span class="support-ext-cue" aria-hidden="true">↗</span></span>`,
      `      <span class="download-menu-desc">${s.supportGithubDesc}</span>`,
      `    </span>`,
      `  </a>`,
      `  <button id="supportShareAction" class="download-menu-item support-menu-item" type="button">`,
      `    <span class="download-menu-icon" aria-hidden="true">`,
      `      <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="14.5" cy="4.5" r="2.2"/><circle cx="5.5" cy="10" r="2.2"/><circle cx="14.5" cy="15.5" r="2.2"/><path d="M7.5 8.9 12.5 5.7M7.5 11.1l5 3.2"/></svg>`,
      `    </span>`,
      `    <span class="download-menu-body">`,
      `      <span class="download-menu-row"><strong>${s.supportShareLabel}</strong><span class="support-ext-cue" aria-hidden="true">›</span></span>`,
      `      <span class="download-menu-desc">${s.supportShareDesc}</span>`,
      `    </span>`,
      `  </button>`,
      `</div>`,
    ].join('');

    const ghLink = menu.querySelector('#supportGithubLink');
    ghLink?.addEventListener('click', () => {
      state.githubStarred = true;
      safeSet(store, GITHUB_STAR_CLICKED_KEY, '1');
      syncButtonState();
      onChime();
      if (menu.matches?.(':popover-open')) menu.hidePopover();
      renderMenu();
    });

    const shareBtn = menu.querySelector('#supportShareAction');
    shareBtn?.addEventListener('click', () => {
      openShareDialog();
    });
  }

  function canUseSystemFileShare(blob) {
    if (!blob || typeof win?.navigator?.share !== 'function' || typeof win?.navigator?.canShare !== 'function') {
      return false;
    }
    try {
      const file = new File([blob], SHARE_CARD_FILENAME, { type: 'image/png' });
      return Boolean(win.navigator.canShare({ files: [file] }));
    } catch {
      return false;
    }
  }

  function renderDialogChrome() {
    const s = strings();
    const canCopyImg = typeof win?.navigator?.clipboard?.write === 'function'
      && typeof win?.ClipboardItem === 'function';
    dialog.innerHTML = [
      `<form method="dialog">`,
      `  <div class="dialog-head">`,
      `    <h2 id="shareCardTitle">${s.shareDialogTitle}</h2>`,
      `    <button class="quiet" type="submit">${s.close}</button>`,
      `  </div>`,
      `</form>`,
      `<div class="share-card-grid">`,
      `  <div class="share-card-visual">`,
      `    <div class="share-card-frame">`,
      `      <img id="shareCardPreviewImg" class="share-card-img" alt="${s.shareCardAlt}" hidden />`,
      `      <div id="shareCardLoading" class="share-card-loading">${s.shareGenerating}</div>`,
      `    </div>`,
      `    <div class="share-card-img-actions">`,
      `      <button id="shareCopyImgBtn" class="${canCopyImg ? 'primary' : 'quiet'}" type="button" ${canCopyImg ? '' : 'hidden'}>${s.shareCopyImage}</button>`,
      `      <button id="shareSaveImgBtn" class="${canCopyImg ? 'quiet' : 'primary'}" type="button">${s.shareSaveImage}</button>`,
      `      <button id="shareNativeBtn" class="quiet" type="button" hidden>${s.shareSystemShare}</button>`,
      `    </div>`,
      `  </div>`,
      `  <div class="share-card-copy">`,
      `    <label class="share-copy-label" for="shareCopyText">${s.shareCopyTextHeading}</label>`,
      `    <textarea id="shareCopyText" class="share-copy-textarea" rows="8" spellcheck="false"></textarea>`,
      `    <div class="share-card-text-actions">`,
      `      <button id="shareCopyTextBtn" class="primary" type="button">${s.shareCopyTextBtn}</button>`,
      `    </div>`,
      `  </div>`,
      `</div>`,
    ].join('');

    const textarea = dialog.querySelector('#shareCopyText');
    if (textarea) textarea.value = buildShareText(getLanguage());

    const copyImgBtn = dialog.querySelector('#shareCopyImgBtn');
    const saveImgBtn = dialog.querySelector('#shareSaveImgBtn');
    const nativeBtn = dialog.querySelector('#shareNativeBtn');
    const copyTextBtn = dialog.querySelector('#shareCopyTextBtn');

    copyImgBtn?.addEventListener('click', () => {
      if (!cachedBlob) return;
      const sNow = strings();
      const clipboard = win?.navigator?.clipboard;
      const ClipboardItemCtor = win?.ClipboardItem;
      if (typeof clipboard?.write !== 'function' || typeof ClipboardItemCtor !== 'function') {
        triggerBlobDownload(document, cachedBlob, SHARE_CARD_FILENAME);
        onToast(sNow.shareImageFallbackToast);
        return;
      }
      // Call clipboard.write synchronously inside click handler to preserve Safari user gesture
      let writePromise;
      try {
        writePromise = clipboard.write([new ClipboardItemCtor({ 'image/png': cachedBlob })]);
      } catch {
        triggerBlobDownload(document, cachedBlob, SHARE_CARD_FILENAME);
        onToast(sNow.shareImageFallbackToast);
        return;
      }
      Promise.resolve(writePromise).then(() => {
        onChime();
        copyImgBtn.textContent = sNow.shareCopyImageDone;
        copyImgBtn.classList.add('is-copied');
        clearTimeout(copyImgTimer);
        copyImgTimer = setTimeout(() => {
          copyImgBtn.textContent = strings().shareCopyImage;
          copyImgBtn.classList.remove('is-copied');
        }, 2200);
      }).catch(() => {
        triggerBlobDownload(document, cachedBlob, SHARE_CARD_FILENAME);
        onToast(sNow.shareImageFallbackToast);
      });
    });

    saveImgBtn?.addEventListener('click', () => {
      if (!cachedBlob) return;
      triggerBlobDownload(document, cachedBlob, SHARE_CARD_FILENAME);
      onChime();
      onToast(strings().shareSavedToast);
    });

    nativeBtn?.addEventListener('click', async () => {
      if (!cachedBlob || typeof win?.navigator?.share !== 'function') return;
      const file = new File([cachedBlob], SHARE_CARD_FILENAME, { type: 'image/png' });
      const text = dialog.querySelector('#shareCopyText')?.value || buildShareText(getLanguage());
      try {
        await win.navigator.share({ files: [file], title: '3D_brain', text });
        onChime();
      } catch (err) {
        if (err?.name !== 'AbortError') {
          try {
            await win.navigator.share({ files: [file] });
            onChime();
          } catch (innerErr) {
            if (innerErr?.name !== 'AbortError') {
              triggerBlobDownload(document, cachedBlob, SHARE_CARD_FILENAME);
            }
          }
        }
      }
    });

    copyTextBtn?.addEventListener('click', async () => {
      const sNow = strings();
      const text = dialog.querySelector('#shareCopyText')?.value || buildShareText(getLanguage());
      let copied = false;
      try {
        if (typeof win?.navigator?.clipboard?.writeText === 'function') {
          await win.navigator.clipboard.writeText(text);
          copied = true;
        }
      } catch {
        copied = false;
      }
      if (!copied && textarea) {
        try {
          textarea.focus();
          textarea.select();
          copied = Boolean(document.execCommand?.('copy'));
        } catch {
          copied = false;
        }
      }
      if (copied) {
        onChime();
        copyTextBtn.textContent = sNow.shareCopyTextDone;
        copyTextBtn.classList.add('is-copied');
        clearTimeout(copyTextTimer);
        copyTextTimer = setTimeout(() => {
          copyTextBtn.textContent = strings().shareCopyTextBtn;
          copyTextBtn.classList.remove('is-copied');
        }, 2200);
      } else {
        onToast(sNow.shareCopyTextFallbackToast);
      }
    });
  }

  async function ensurePosterRendered() {
    const lang = getLanguage() === 'en' ? 'en' : 'zh';
    const previewImg = dialog.querySelector('#shareCardPreviewImg');
    const loadingEl = dialog.querySelector('#shareCardLoading');
    const nativeBtn = dialog.querySelector('#shareNativeBtn');

    if (cachedBlob && cachedPreviewUrl && cachedLang === lang) {
      if (previewImg) {
        previewImg.src = cachedPreviewUrl;
        previewImg.hidden = false;
      }
      if (loadingEl) loadingEl.hidden = true;
      if (nativeBtn) nativeBtn.hidden = !canUseSystemFileShare(cachedBlob);
      return;
    }

    const seq = ++renderSeq;
    state.rendering = true;
    if (previewImg) previewImg.hidden = true;
    if (loadingEl) loadingEl.hidden = false;

    const brandLogoEl = document.querySelector('.brand .brand-logo');
    const brandLogoSrc = brandLogoEl?.getAttribute('src') || '';
    try {
      const canvas = await renderShareCardCanvas({
        document,
        window: win,
        lang,
        heroAssetUrl,
        brandLogoSrc,
        fetchImpl,
        getLiveScreenshot,
      });
      const blob = await canvasToPngBlob(canvas);
      if (seq !== renderSeq) return;
      revokePreviewUrl();
      cachedBlob = blob;
      cachedLang = lang;
      state.ready = Boolean(blob);
      if (blob) {
        cachedPreviewUrl = URL.createObjectURL(blob);
        if (previewImg) {
          previewImg.src = cachedPreviewUrl;
          previewImg.hidden = false;
        }
        if (loadingEl) loadingEl.hidden = true;
        if (nativeBtn) nativeBtn.hidden = !canUseSystemFileShare(blob);
      }
    } finally {
      if (seq === renderSeq) state.rendering = false;
    }
  }

  function openShareDialog() {
    renderDialogChrome();
    if (typeof onOpenDialog === 'function') {
      onOpenDialog('shareCardDialog');
    } else if (typeof dialog.showModal === 'function') {
      dialog.showModal();
    }
    ensurePosterRendered().catch(() => {});
  }

  dialog.addEventListener('close', () => {
    clearTimeout(copyTextTimer);
    clearTimeout(copyImgTimer);
  });

  syncButtonState();
  renderMenu();

  return {
    state,
    openShareDialog,
    setLanguage() {
      syncButtonState();
      renderMenu();
      if (dialog.open) {
        renderDialogChrome();
        ensurePosterRendered().catch(() => {});
      }
    },
  };
}
