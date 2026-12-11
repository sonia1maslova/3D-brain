import { UI_STRINGS } from './i18n.js';

export function isStandaloneMode(win = globalThis.window) {
  if (!win) return false;
  try {
    if (win.navigator?.standalone === true) return true;
    return Boolean(win.matchMedia?.('(display-mode: standalone), (display-mode: window-controls-overlay)')?.matches);
  } catch {
    return false;
  }
}

export function isSwSupportedOrigin(loc = globalThis.location) {
  if (!loc) return false;
  return loc.protocol === 'https:' || loc.hostname === 'localhost' || loc.hostname === '127.0.0.1';
}

export function initPwa({
  window: win = globalThis.window,
  document: doc = globalThis.document,
  getLanguage = () => 'zh',
  onToast = () => {},
  onOpenFiles = async () => {},
  onCloseMenu = () => {},
  onTrackDownload = () => {},
  swUrl = './sw.js',
} = {}) {
  let deferredPrompt = null;
  let installed = isStandaloneMode(win);
  let swRegistered = false;

  let guideOpen = false;
  let guideReported = false;
  let installReported = false;

  function reportInstallOnce() {
    if (installReported) return;
    installReported = true;
    onTrackDownload('pwa_install');
  }

  const downloadsMenu = doc?.getElementById('downloadsMenu');
  const clientAction = doc?.getElementById('downloadClientAction');
  const clientBadge = doc?.getElementById('downloadClientBadge');
  const clientDesc = doc?.getElementById('downloadClientDesc');
  const clientGuide = doc?.getElementById('downloadClientGuide');
  const hudBtn = doc?.getElementById('installAppButton') || null;
  const helpBtn = doc?.getElementById('helpInstallButton') || null;
  const helpHint = doc?.getElementById('helpInstallHint') || null;
  const dropOverlay = doc?.getElementById('fileDropOverlay') || null;

  function getClientMode() {
    if (installed) return 'installed';
    return deferredPrompt ? 'ready' : 'guide';
  }

  function syncUi() {
    const en = getLanguage() === 'en';
    const dict = en ? UI_STRINGS.en : UI_STRINGS.zh;
    const mode = getClientMode();
    const canPrompt = mode === 'ready';
    const expanded = mode === 'guide' && guideOpen;
    const labels = {
      guide: [dict.downloadClientBadgeGuide, dict.downloadClientDescGuide],
      ready: [dict.downloadClientBadgeReady, dict.downloadClientDescReady],
      installed: [dict.downloadClientBadgeInstalled, dict.downloadClientDescInstalled],
    };
    const [badge, description] = labels[mode];
    if (clientBadge) {
      clientBadge.textContent = badge;
      clientBadge.dataset.state = mode;
    }
    if (clientDesc) clientDesc.textContent = description;
    if (clientGuide) {
      clientGuide.textContent = dict.downloadClientGuideText;
      clientGuide.hidden = !expanded;
    }
    clientAction?.setAttribute('aria-expanded', String(expanded));
    if (hudBtn) hudBtn.hidden = !canPrompt;
    if (helpBtn) helpBtn.hidden = !canPrompt;
    if (helpHint) {
      if (installed) {
        helpHint.textContent = en
          ? 'Installed as a standalone desktop app — cached for offline use and ready for direct .nii.gz file drops. To pin a Desktop shortcut anytime, open the app window menu (⋮ / ···) → Create shortcut / App settings.'
          : '当前已以独立桌面应用模式运行，支持离线秒开与直接拖入 .nii.gz 图谱；如需发送到桌面快捷方式，可在窗口右上角菜单（⋮ / ···）→「创建快捷方式 / 应用设置」中勾选。';
      } else if (canPrompt) {
        helpHint.textContent = en
          ? 'Install 3D_brain to your desktop or dock for 1-click offline launch and double-click .nii.gz opening.'
          : '一键安装到桌面或任务栏：独立窗口离线秒开，支持双击或拖入本地 .nii.gz 图谱直达查看。';
      } else {
        helpHint.textContent = en
          ? 'Tip: Use your browser menu ("Install app" / Safari "Add to Dock" or "Add to Home Screen") to launch 3D_brain offline like a native app, or drag & drop .nii.gz files directly onto the canvas.'
          : '提示：在 Chrome / Edge 地址栏点「安装」或 Safari 点「添加到程序坞 / 主屏幕」即可像原生桌面软件一样离线秒开；平时也可直接把 .nii.gz 图谱拖进窗口打开。';
      }
    }
  }

  async function promptInstall() {
    if (!deferredPrompt) return false;
    const promptEvent = deferredPrompt;
    deferredPrompt = null;
    syncUi();
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice?.outcome === 'accepted') {
        installed = true;
        reportInstallOnce();
        syncUi();
        onToast(getLanguage() === 'en'
          ? 'Installed 3D_brain as a desktop app! Use the browser prompt (or window menu ⋮ / ···) to create a Desktop shortcut if needed.'
          : '已安装为桌面应用！可在浏览器弹窗或窗口右上角菜单（⋮ / ···）中勾选「创建桌面快捷方式」。');
        return true;
      }
    } catch { /* user dismissed or unsupported */ }
    syncUi();
    return false;
  }

  downloadsMenu?.addEventListener('toggle', event => {
    if (event.newState !== 'closed') return;
    guideOpen = false;
    syncUi();
  });

  clientAction?.addEventListener('click', async () => {
    const mode = getClientMode();
    if (mode === 'guide') {
      guideOpen = !guideOpen;
      if (guideOpen && !guideReported) {
        guideReported = true;
        onTrackDownload('pwa_guide');
      }
      syncUi();
      return;
    }
    onCloseMenu();
    if (mode === 'ready') {
      await promptInstall();
      return;
    }
    const dict = getLanguage() === 'en' ? UI_STRINGS.en : UI_STRINGS.zh;
    onToast(dict.downloadClientInstalledToast);
  });

  if (hudBtn) hudBtn.addEventListener('click', promptInstall);
  if (helpBtn) helpBtn.addEventListener('click', promptInstall);

  if (win) {
    win.addEventListener('beforeinstallprompt', event => {
      event.preventDefault();
      guideOpen = false;
      deferredPrompt = event;
      syncUi();
    });
    win.addEventListener('appinstalled', () => {
      reportInstallOnce();
      deferredPrompt = null;
      guideOpen = false;
      installed = true;
      syncUi();
    });

    // Register Service Worker on HTTPS / localhost only (never on file:// offline bundles).
    if (swUrl && isSwSupportedOrigin(win.location) && win.navigator?.serviceWorker?.register) {
      win.navigator.serviceWorker.register(swUrl)
        .then(() => { swRegistered = true; })
        .catch(() => { /* ignore registration issues in restricted environments */ });
    }

    // Handle OS double-click file association when installed as a PWA.
    if (win.launchQueue?.setConsumer) {
      win.launchQueue.setConsumer(async launchParams => {
        const handles = Array.isArray(launchParams?.files) ? launchParams.files : [];
        if (!handles.length) return;
        const files = [];
        for (const handle of handles) {
          try {
            if (typeof handle?.getFile === 'function') files.push(await handle.getFile());
          } catch { /* ignore unreadable handle */ }
        }
        if (files.length) await onOpenFiles(files);
      });
    }

    // Global drag-and-drop for instant local .nii/.nii.gz/.brainatlas.zip/.gii loading.
    let dragDepth = 0;
    const hasFiles = event => Array.from(event.dataTransfer?.types || []).includes('Files');
    const setOverlay = visible => {
      if (!dropOverlay) return;
      dropOverlay.hidden = !visible;
      dropOverlay.setAttribute('aria-hidden', String(!visible));
    };

    win.addEventListener('dragenter', event => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepth += 1;
      setOverlay(true);
    });
    win.addEventListener('dragover', event => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      setOverlay(true);
    });
    win.addEventListener('dragleave', event => {
      if (!hasFiles(event)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) setOverlay(false);
    });
    win.addEventListener('drop', async event => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepth = 0;
      setOverlay(false);
      const files = [...(event.dataTransfer?.files || [])];
      if (files.length) await onOpenFiles(files);
    });
  }

  syncUi();
  return {
    get state() {
      const mode = getClientMode();
      return { installed, canPrompt: mode === 'ready', mode, guideOpen, swRegistered };
    },
    setLanguage: syncUi,
    promptInstall,
  };
}
