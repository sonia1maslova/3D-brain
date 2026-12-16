import { isGitHubPages } from './hosting.js';
export const FEEDBACK_API_ENDPOINT = '/api/feedback';

export const FEEDBACK_CATEGORIES = Object.freeze([
  { id: 'feature', label: '功能建议', labelEn: 'Feature Idea', prefix: '功能建议' },
  { id: 'bug', label: '问题反馈', labelEn: 'Bug Report', prefix: '问题反馈' },
  { id: 'atlas', label: '图谱与译名', labelEn: 'Atlas & Labels', prefix: '图谱与译名' },
  { id: 'other', label: '其他意见', labelEn: 'Other', prefix: '反馈' },
]);

export function getFeedbackCategory(id) {
  return FEEDBACK_CATEGORIES.find(item => item.id === id) || FEEDBACK_CATEGORIES[0];
}

export function formatFeedbackText({ category = 'feature', title = '', description = '', contact = '', includeContext = true, context = {} } = {}) {
  const cat = getFeedbackCategory(category);
  const cleanTitle = String(title || '').trim();
  const cleanDesc = String(description || '').trim();
  const cleanContact = String(contact || '').trim();
  const lines = [
    `反馈类型：${cat.label}`,
    cleanTitle ? `标题：${cleanTitle}` : null,
    '',
    '详细描述：',
    cleanDesc || '（未填写）',
  ].filter(line => line !== null);
  if (cleanContact) {
    lines.push('', `联系方式：${cleanContact}`);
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
    ];
    lines.push('', '页面环境信息（不含本地上传文件）：');
    for (const [k, v] of ctxRows) lines.push(`- ${k}：${v}`);
  }
  const heading = `[${cat.prefix}] ${cleanTitle || cleanDesc.slice(0, 42) || '3D_brain 使用反馈'}`;
  return { heading, body: lines.join('\n') };
}

export function initFeedbackDialog({
  document,
  window: win = globalThis.window,
  fetchImpl = globalThis.fetch,
  endpoint = FEEDBACK_API_ENDPOINT,
  getContext = () => ({}),
  getLanguage = () => 'zh',
  onToast = () => {},
}) {
  const byId = id => document.getElementById(id);
  const dialog = byId('feedbackDialog');
  const form = byId('feedbackForm');
  const categoryHost = byId('feedbackCategories');
  const titleInput = byId('feedbackTitle');
  const descInput = byId('feedbackDescription');
  const contactInput = byId('feedbackContact');
  const websiteInput = byId('feedbackWebsite');
  const includeCtx = byId('feedbackIncludeContext');
  const ctxPreview = byId('feedbackContextPreview');
  const errorEl = byId('feedbackError');
  const submitBtn = byId('submitFeedbackButton');
  const copyBtn = byId('copyFeedbackButton');
  if (!dialog || !form || !categoryHost) return null;

  let activeCategory = FEEDBACK_CATEGORIES[0].id;
  let submitting = false;
  const en = () => getLanguage() === 'en';

  function renderCategories() {
    const frag = document.createDocumentFragment();
    for (const item of FEEDBACK_CATEGORIES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'feedback-cat-btn' + (activeCategory === item.id ? ' active' : '');
      btn.dataset.category = item.id;
      btn.setAttribute('aria-pressed', String(activeCategory === item.id));
      btn.textContent = en() ? item.labelEn : item.label;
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
      website: websiteInput?.value || '',
      includeContext: Boolean(includeCtx?.checked),
      context: getContext(),
    };
  }

  function updateContextPreview() {
    if (!ctxPreview) return;
    const ctx = getContext();
    const parts = en()
      ? [
          `Mode: ${ctx.mode === 'surface' ? 'Surface' : 'Volume'}`,
          `Atlas: ${ctx.atlasName || '—'}`,
          ctx.selectedRegion ? `Region: ${ctx.selectedRegion}` : null,
          ctx.coordinate ? `Coord: ${ctx.coordinate}` : null,
          ctx.viewport ? `Viewport: ${ctx.viewport}` : null,
        ].filter(Boolean)
      : [
          `模式：${ctx.mode === 'surface' ? '表面' : '体素'}`,
          `图谱：${ctx.atlasName || '—'}`,
          ctx.selectedRegion ? `脑区：${ctx.selectedRegion}` : null,
          ctx.coordinate ? `坐标：${ctx.coordinate}` : null,
          ctx.viewport ? `视口：${ctx.viewport}` : null,
        ].filter(Boolean);
    ctxPreview.textContent = parts.join(' · ');
  }

  function showError(message) {
    if (!errorEl) return;
    errorEl.textContent = message;
    errorEl.hidden = !message;
  }

  function validate() {
    const desc = (descInput?.value || '').trim();
    const title = (titleInput?.value || '').trim();
    if (!desc && !title) {
      showError(en() ? 'Please enter a title or details.' : '请至少填写反馈标题或详细说明。');
      descInput?.focus();
      return false;
    }
    showError('');
    return true;
  }

  function setBusy(next) {
    submitting = Boolean(next);
    if (submitBtn) {
      submitBtn.disabled = submitting;
      submitBtn.textContent = submitting
        ? (en() ? 'Submitting…' : '正在提交…')
        : (en() ? 'Submit Feedback' : '提交反馈');
    }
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

  form.onsubmit = async event => {
    event.preventDefault();
    if (submitting || !validate()) return;
    if (win?.location?.protocol === 'file:') {
      showError('离线本地文件模式无法直接提交，请在线访问后提交，或点击“复制反馈内容”。');
      return;
    }
    if (isGitHubPages(win?.location) || typeof fetchImpl !== 'function') {
      showError('当前环境不支持在线提交，请点击“复制反馈内容”。');
      return;
    }
    setBusy(true);
    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(currentPayload()),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok) {
        showError(data?.error || '提交失败，请稍后重试或点击“复制反馈内容”。');
        return;
      }
      if (titleInput) titleInput.value = '';
      if (descInput) descInput.value = '';
      if (websiteInput) websiteInput.value = '';
      showError('');
      dialog.close();
      onToast('提交成功，感谢你的反馈！');
    } catch {
      showError('网络异常，未能发送反馈，请稍后重试或点击“复制反馈内容”。');
    } finally {
      setBusy(false);
    }
  };

  if (copyBtn) {
    copyBtn.onclick = async () => {
      if (!validate()) return;
      const { heading, body } = formatFeedbackText(currentPayload());
      try {
        const ok = await copyText(`${heading}\n\n${body}`);
        onToast(ok ? '已复制反馈内容到剪贴板。' : '无法写入剪贴板，请手动复制。');
      } catch {
        onToast('无法写入剪贴板，请手动复制。');
      }
    };
  }

  renderCategories();

  return {
    open() {
      showError('');
      setBusy(false);
      updateContextPreview();
      renderCategories();
      dialog.showModal();
      titleInput?.focus();
    },
    setLanguage() {
      renderCategories();
      updateContextPreview();
      if (!submitting && submitBtn) submitBtn.textContent = en() ? 'Submit Feedback' : '提交反馈';
    },
    get state() { return { category: activeCategory, submitting }; },
  };
}
