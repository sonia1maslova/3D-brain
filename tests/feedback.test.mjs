import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FEEDBACK_CATEGORIES,
  FEEDBACK_REPO_ISSUES_URL,
  formatFeedbackMarkdown,
  buildGitHubIssueUrl,
  initFeedbackDialog,
} from '../src/feedback.js';

function createFakeElement(id = '') {
  const attrs = new Map();
  const classes = new Set();
  const el = {
    id,
    hidden: false,
    checked: true,
    value: '',
    textContent: '',
    dataset: {},
    style: {},
    children: [],
    open: false,
    focused: false,
    className: '',
    classList: {
      toggle(name, force) { force ? classes.add(name) : classes.delete(name); },
      contains(name) { return classes.has(name); },
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.get(k); },
    replaceChildren(...nodes) { this.children = nodes.flatMap(n => n.children || [n]); },
    append(...nodes) { this.children.push(...nodes); },
    focus() { this.focused = true; },
    showModal() { this.open = true; },
    close() { this.open = false; },
  };
  return el;
}

test('formatFeedbackMarkdown formats category, description, contact and context cleanly', () => {
  const { issueTitle, body, ghLabel } = formatFeedbackMarkdown({
    category: 'atlas',
    title: 'AAL3 某个脑区译名建议微调',
    description: '建议将左侧蓝斑核补充英文别名 LC。',
    contact: 'test@example.com',
    includeContext: true,
    context: {
      mode: 'volume',
      atlasName: 'AAL3 解剖图谱',
      lens: 'region',
      selectedRegion: '左侧蓝斑核 (ID 167)',
      coordinate: '无',
      language: 'zh',
      viewport: '1440 × 900',
      pageUrl: 'https://3d-brain.pages.dev/',
    },
  });
  assert.equal(issueTitle, '[图谱与译名] AAL3 某个脑区译名建议微调');
  assert.equal(ghLabel, 'atlas');
  assert.match(body, /图谱与译名/);
  assert.match(body, /左侧蓝斑核/);
  assert.match(body, /test@example\.com/);
  assert.match(body, /AAL3 解剖图谱/);
});

test('buildGitHubIssueUrl targets repository issues endpoint and bounds long bodies', () => {
  const shortUrl = buildGitHubIssueUrl({ category: 'bug', title: '切换视角卡顿', description: '步骤 123', includeContext: false });
  assert.ok(shortUrl.startsWith(FEEDBACK_REPO_ISSUES_URL));
  const parsed = new URL(shortUrl);
  assert.equal(parsed.searchParams.get('labels'), 'bug');
  assert.equal(parsed.searchParams.get('title'), '[问题反馈] 切换视角卡顿');

  const hugeUrl = buildGitHubIssueUrl({ category: 'feature', title: '长内容测试', description: '甲'.repeat(5000), includeContext: false });
  assert.ok(hugeUrl.length <= 7200);
  assert.match(new URL(hugeUrl).searchParams.get('body'), /内容过长已截断/);
});

test('initFeedbackDialog validates empty input, opens prefilled GitHub URL, and copies feedback', async () => {
  const ids = [
    'feedbackDialog', 'feedbackForm', 'feedbackCategories', 'feedbackTitle',
    'feedbackDescription', 'feedbackContact', 'feedbackIncludeContext',
    'feedbackContextPreview', 'feedbackError', 'copyFeedbackButton',
  ];
  const map = new Map(ids.map(id => [id, createFakeElement(id)]));
  const doc = {
    getElementById: id => map.get(id) || null,
    createDocumentFragment: () => ({ children: [], append(...n) { this.children.push(...n); } }),
    createElement: () => createFakeElement(),
    body: createFakeElement('body'),
  };
  let openedUrl = null, copied = null, lastToast = null;
  const win = {
    open(url) { openedUrl = url; return {}; },
    navigator: { clipboard: { async writeText(text) { copied = text; } } },
  };
  const controller = initFeedbackDialog({
    document: doc,
    window: win,
    getContext: () => ({ mode: 'volume', atlasName: 'AAL3 解剖图谱', viewport: '1280 × 800' }),
    onToast: msg => { lastToast = msg; },
  });
  assert.equal(map.get('feedbackCategories').children.length, FEEDBACK_CATEGORIES.length);

  controller.open();
  assert.equal(map.get('feedbackDialog').open, true);
  assert.match(map.get('feedbackContextPreview').textContent, /AAL3/);

  // Empty submit rejected
  map.get('feedbackForm').onsubmit({ preventDefault() {} });
  assert.equal(map.get('feedbackError').hidden, false);
  assert.equal(openedUrl, null);

  // Fill content, switch category to bug, copy and submit
  map.get('feedbackCategories').children[1].onclick();
  assert.equal(controller.state.category, 'bug');
  map.get('feedbackTitle').value = '按钮对比度';
  map.get('feedbackDescription').value = '卡片关闭按钮很明显了';
  await map.get('copyFeedbackButton').onclick();
  assert.match(copied, /\[问题反馈\] 按钮对比度/);
  assert.match(lastToast, /剪贴板/);

  map.get('feedbackForm').onsubmit({ preventDefault() {} });
  assert.ok(openedUrl.startsWith(FEEDBACK_REPO_ISSUES_URL));
  assert.equal(map.get('feedbackDialog').open, false);
});
