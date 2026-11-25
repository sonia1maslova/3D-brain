export const FEEDBACK_REPO_ISSUES_URL = 'https://github.com/sonia1maslova/3D-brain/issues/new';

export const FEEDBACK_CATEGORIES = Object.freeze([
  { id: 'feature', label: '功能建议', ghLabel: 'enhancement', prefix: '功能建议' },
  { id: 'bug', label: '问题反馈', ghLabel: 'bug', prefix: '问题反馈' },
  { id: 'atlas', label: '图谱与译名', ghLabel: 'atlas', prefix: '图谱与译名' },
  { id: 'other', label: '其他意见', ghLabel: 'feedback', prefix: '反馈' },
]);

const MAX_URL_LENGTH = 7200;

export function getFeedbackCategory(id) {
  return FEEDBACK_CATEGORIES.find(item => item.id === id) || FEEDBACK_CATEGORIES[0];
}

export function formatFeedbackMarkdown({ category = 'feature', title = '', description = '', contact = '', includeContext = true, context = {} } = {}) {
  const cat = getFeedbackCategory(category);
  const cleanTitle = String(title || '').trim();
  const cleanDesc = String(description || '').trim();
  const cleanContact = String(contact || '').trim();
  const lines = [
    `## 反馈类型`,
    cat.label,
    '',
    `## 详细描述`,
    cleanDesc || '（未填写）',
  ];
  if (cleanContact) {
    lines.push('', '## 联系方式（可选）', cleanContact);
  }
  if (includeContext && context && typeof context === 'object') {
    const ctxRows = [
      ['数据模式', context.mode === 'surface' ? '表面模式' : '体素模式'],
      ['当前图谱', context.atlasName || '—'],
      ['探索视角', context.lens || '—'],
      ['当前脑区', context.selectedRegion || '未选择'],
      ['坐标落点', context.coordinate || '无'],
      ['显示语言', context.language === 'en' ? 'English' : '中文'],
      ['视口尺寸', context.viewport || '—'],
      ['页面地址', context.pageUrl || '—'],
    ];
    lines.push('', '## 页面上下文（自动附带，不含本地数据）');
    for (const [k, v] of ctxRows) lines.push(`- **${k}**：${v}`);
  }
  const issueTitle = `[${cat.prefix}] ${cleanTitle || cleanDesc.slice(0, 42) || '3D_brain 使用反馈'}`;
  return { issueTitle, body: lines.join('\n'), ghLabel: cat.ghLabel };
}

export function buildGitHubIssueUrl(payload, baseUrl = FEEDBACK_REPO_ISSUES_URL) {
  const { issueTitle, body, ghLabel } = formatFeedbackMarkdown(payload);
  const url = new URL(baseUrl);
  url.searchParams.set('title', issueTitle);
  url.searchParams.set('labels', ghLabel);
  url.searchParams.set('body', body);
  if (url.toString().length > MAX_URL_LENGTH) {
    const suffix = '\n\n…（内容过长已截断，完整内容可使用“复制反馈内容”粘贴）';
    let lo = 0, hi = body.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      url.searchParams.set('body', body.slice(0, mid) + suffix);
      if (url.toString().length <= MAX_URL_LENGTH) lo = mid;
      else hi = mid - 1;
    }
    url.searchParams.set('body', body.slice(0, lo) + suffix);
  }
  return url.toString();
}

export function initFeedbackDialog({ document, window: win = globalThis.window, getContext = () => ({}), onToast = () => {} }) {
  const byId = id => document.getElementById(id);
  const dialog = byId('feedbackDialog');
  const form = byId('feedbackForm');
  const categoryHost = byId('feedbackCategories');
  const titleInput = byId('feedbackTitle');
  const descInput = byId('feedbackDescription');
  const contactInput = byId('feedbackContact');
  const includeCtx = byId('feedbackIncludeContext');
  const ctxPreview = byId('feedbackContextPreview');
  const errorEl = byId('feedbackError');
  const copyBtn = byId('copyFeedbackButton');
  if (!dialog || !form || !categoryHost) return null;

  let activeCategory = FEEDBACK_CATEGORIES[0].id;

  function renderCategories() {
    const frag = document.createDocumentFragment();
    for (const item of FEEDBACK_CATEGORIES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'feedback-cat-btn' + (activeCategory === item.id ? ' active' : '');
      btn.dataset.category = item.id;
      btn.setAttribute('aria-pressed', String(activeCategory === item.id));
      btn.textContent = item.label;
      btn.onclick = () => {
        activeCategory = item.id;
        renderCategories();
      };
      frag.append(btn);
    }
    categoryHost.replaceChildren(frag);
  }

  function currentPayload() {
    return {
      category: activeCategory,
      title: titleInput?.value || '',
      description: descInput?.value || '',
      contact: contactInput?.value || '',
      includeContext: Boolean(includeCtx?.checked),
      context: getContext(),
    };
  }

  function updateContextPreview() {
    if (!ctxPreview) return;
    const ctx = getContext();
    const parts = [
      `模式：${ctx.mode === 'surface' ? '表面' : '体素'}`,
      `图谱：${ctx.atlasName || '—'}`,
      ctx.selectedRegion ? `脑区：${ctx.selectedRegion}` : null,
      ctx.coordinate ? `坐标：${ctx.coordinate}` : null,
      ctx.viewport ? `视口：${ctx.viewport}` : null,
    ].filter(Boolean);
    ctxPreview.textContent = parts.join(' · ');
  }

  function validate() {
    const desc = (descInput?.value || '').trim();
    const title = (titleInput?.value || '').trim();
    if (!desc && !title) {
      if (errorEl) {
        errorEl.textContent = '请至少填写反馈标题或详细说明。';
        errorEl.hidden = false;
      }
      descInput?.focus();
      return false;
    }
    if (errorEl) errorEl.hidden = true;
    return true;
  }

  async function copyText(text) {
    if (win?.navigator?.clipboard?.writeText) {
      await win.navigator.clipboard.writeText(text);
      return true;
    }
    const area = document.createElement('textarea');
    area.value = text;
    area.style.cssText = 'position:fixed;opacity:0;pointer-events:none;';
    document.body.append(area);
    area.select();
    const ok = document.execCommand?.('copy');
    area.remove();
    return Boolean(ok);
  }

  form.onsubmit = event => {
    event.preventDefault();
    if (!validate()) return;
    const url = buildGitHubIssueUrl(currentPayload());
    const opened = win?.open?.(url, '_blank', 'noopener,noreferrer');
    if (opened) {
      dialog.close();
      onToast('已打开 GitHub 反馈页面并自动填好内容。');
    } else {
      onToast('浏览器拦截了新标签页，可点击“复制反馈内容”手动发送。');
    }
  };

  if (copyBtn) {
    copyBtn.onclick = async () => {
      if (!validate()) return;
      const { issueTitle, body } = formatFeedbackMarkdown(currentPayload());
      try {
        const ok = await copyText(`# ${issueTitle}\n\n${body}`);
        onToast(ok ? '已复制完整反馈内容到剪贴板，可直接粘贴发送。' : '无法写入剪贴板，请手动复制。');
      } catch {
        onToast('无法写入剪贴板，请手动复制。');
      }
    };
  }

  renderCategories();

  return {
    open() {
      if (errorEl) errorEl.hidden = true;
      updateContextPreview();
      renderCategories();
      dialog.showModal();
      titleInput?.focus();
    },
    get state() { return { category: activeCategory }; },
  };
}
