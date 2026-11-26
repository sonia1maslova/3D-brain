import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FEEDBACK_API_ENDPOINT,
  FEEDBACK_CATEGORIES,
  formatFeedbackText,
  initFeedbackDialog,
} from '../src/feedback.js';

function createFakeElement(id = '') {
  const attrs = new Map();
  const classes = new Set();
  return {
    id,
    hidden: false,
    disabled: false,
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
}

test('formatFeedbackText formats structured text without exposing GitHub or repository details', () => {
  const { heading, body } = formatFeedbackText({
    category: 'atlas',
    title: 'AAL3 某个脑区译名建议微调',
    description: '建议将左侧蓝斑核补充英文别名 LC。',
    contact: 'user@example.com',
    includeContext: true,
    context: {
      mode: 'volume',
      atlasName: 'AAL3 解剖图谱',
      lens: 'region',
      selectedRegion: '左侧蓝斑核 (ID 167)',
      coordinate: '无',
      language: 'zh',
      viewport: '1440 × 900',
    },
  });
  assert.equal(heading, '[图谱与译名] AAL3 某个脑区译名建议微调');
  assert.match(body, /AAL3 解剖图谱/);
  assert.doesNotMatch(body, /github\.com|sonia1maslova/i);
});

test('initFeedbackDialog submits directly to /api/feedback without redirecting and supports copy fallback', async () => {
  const ids = [
    'feedbackDialog', 'feedbackForm', 'feedbackCategories', 'feedbackTitle',
    'feedbackDescription', 'feedbackContact', 'feedbackWebsite',
    'feedbackIncludeContext', 'feedbackContextPreview', 'feedbackError',
    'submitFeedbackButton', 'copyFeedbackButton',
  ];
  const map = new Map(ids.map(id => [id, createFakeElement(id)]));
  const doc = {
    getElementById: id => map.get(id) || null,
    createDocumentFragment: () => ({ children: [], append(...n) { this.children.push(...n); } }),
    createElement: () => createFakeElement(),
    body: createFakeElement('body'),
  };

  let posted = null, copied = null, lastToast = null;
  const fakeFetch = async (url, init) => {
    posted = { url, method: init.method, body: JSON.parse(init.body) };
    return new Response(JSON.stringify({ ok: true, id: 'FB-20261126-TEST01' }), { status: 200 });
  };
  const win = {
    location: { protocol: 'https:' },
    navigator: { clipboard: { async writeText(text) { copied = text; } } },
  };

  const controller = initFeedbackDialog({
    document: doc,
    window: win,
    fetchImpl: fakeFetch,
    getContext: () => ({ mode: 'volume', atlasName: 'AAL3 解剖图谱', viewport: '1280 × 800' }),
    onToast: msg => { lastToast = msg; },
  });
  assert.equal(map.get('feedbackCategories').children.length, FEEDBACK_CATEGORIES.length);

  controller.open();
  assert.equal(map.get('feedbackDialog').open, true);

  // Empty submit rejected
  await map.get('feedbackForm').onsubmit({ preventDefault() {} });
  assert.equal(map.get('feedbackError').hidden, false);
  assert.equal(posted, null);

  // Fill, copy, and submit directly in-page
  map.get('feedbackCategories').children[1].onclick();
  assert.equal(controller.state.category, 'bug');
  map.get('feedbackTitle').value = '二次点击取消测试';
  map.get('feedbackDescription').value = '体验非常好';
  await map.get('copyFeedbackButton').onclick();
  assert.match(copied, /\[问题反馈\] 二次点击取消测试/);

  await map.get('feedbackForm').onsubmit({ preventDefault() {} });
  assert.equal(posted.url, FEEDBACK_API_ENDPOINT);
  assert.equal(posted.method, 'POST');
  assert.equal(posted.body.category, 'bug');
  assert.equal(posted.body.title, '二次点击取消测试');
  assert.equal(map.get('feedbackDialog').open, false);
  assert.equal(map.get('feedbackTitle').value, '');
  assert.match(lastToast, /提交成功/);
});
