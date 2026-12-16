import test from 'node:test';
import assert from 'node:assert/strict';
import { handleStarsRequest } from '../functions/api/stars.js';
import { initStarBadge, STARRED_STORAGE_KEY, STAR_CLIENT_KEY } from '../src/star-badge.js';

function createMemoryKV(initial = null) {
  let value = initial;
  return {
    async get() { return value ? JSON.parse(value) : null; },
    async put(_k, v) { value = v; },
    raw() { return value ? JSON.parse(value) : null; },
  };
}

function createFakeStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    dump() { return Object.fromEntries(map); },
  };
}

function createFakeElement(tag = 'div') {
  const attrs = new Map();
  const classes = new Set();
  const children = [];
  const el = {
    tagName: tag.toUpperCase(),
    hidden: true,
    textContent: '',
    innerHTML: '',
    title: '',
    style: { setProperty() {} },
    classList: {
      add(...names) { names.forEach(n => classes.add(n)); },
      remove(...names) { names.forEach(n => classes.delete(n)); },
      toggle(name, force) {
        const on = force === undefined ? !classes.has(name) : Boolean(force);
        if (on) classes.add(name); else classes.delete(name);
        return on;
      },
      contains(name) { return classes.has(name); },
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    append(child) { children.push(child); },
    remove() {},
    get offsetWidth() { return 0; },
    _children: children,
  };
  return el;
}

function createStarDom() {
  const elements = {
    starBadge: createFakeElement('button'),
    starBadgeIcon: createFakeElement('span'),
    starCountText: createFakeElement('span'),
    starBlessingBubble: createFakeElement('div'),
  };
  return {
    elements,
    document: {
      getElementById(id) { return elements[id] || null; },
      createElement(tag) { return createFakeElement(tag); },
    },
  };
}

test('handleStarsRequest supports KV GET, repeat POST increments, detailed private event logging, and redacts IPs in API responses', async () => {
  const kv = createMemoryKV();
  const now1 = new Date('2026-11-28T04:00:00Z');
  const now2 = new Date('2026-11-28T04:05:12Z');
  const env = { VISITS_KV: kv, STAR_SALT: 'test-salt' };

  const res0 = await handleStarsRequest(new Request('https://3d-brain.pages.dev/api/stars'), env, fetch, now1);
  assert.equal(res0.status, 200);
  assert.deepEqual(await res0.json(), { ok: true, count: 0, uniqueCount: 0, incremented: false, alreadyStarred: false });

  // Device A first star
  const reqA = new Request('https://3d-brain.pages.dev/api/stars', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.10', 'user-agent': 'Mozilla/5.0' },
    body: JSON.stringify({ clientId: 'device_alpha_0001' }),
  });
  const resA = await handleStarsRequest(reqA, env, fetch, now1);
  const bodyA = await resA.text();
  assert.deepEqual(JSON.parse(bodyA), { ok: true, count: 1, uniqueCount: 1, incremented: true, alreadyStarred: false });
  assert.doesNotMatch(bodyA, /203\.0\.113\.10|events|device_alpha_0001/);

  // Device A clicks again -> repeat star counts too, uniqueCount stays 1
  const reqA2 = new Request('https://3d-brain.pages.dev/api/stars', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.10', 'user-agent': 'Mozilla/5.0' },
    body: JSON.stringify({ clientId: 'device_alpha_0001', repeat: true }),
  });
  const resA2 = await handleStarsRequest(reqA2, env, fetch, now2);
  assert.deepEqual(await resA2.json(), { ok: true, count: 2, uniqueCount: 1, incremented: true, alreadyStarred: true });

  // Device B on the SAME Wi-Fi IP -> count 3, uniqueCount 2
  const reqB = new Request('https://3d-brain.pages.dev/api/stars', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.10', 'user-agent': 'Mozilla/5.0' },
    body: JSON.stringify({ clientId: 'device_bravo_0002' }),
  });
  const resB = await handleStarsRequest(reqB, env, fetch, now2);
  assert.deepEqual(await resB.json(), { ok: true, count: 3, uniqueCount: 2, incremented: true, alreadyStarred: false });

  // Verify detailed private KV events contain Beijing time & IP without raw clientId
  const persisted = kv.raw();
  assert.equal(persisted.count, 3);
  assert.equal(persisted.uniqueCount, 2);
  assert.equal(persisted.events.length, 3);
  assert.equal(persisted.events[0].t, '2026-11-28 12:00:00');
  assert.equal(persisted.events[0].ip, '203.0.113.10');
  assert.equal(persisted.events[0].r, 0);
  assert.equal(persisted.events[1].t, '2026-11-28 12:05:12');
  assert.equal(persisted.events[1].r, 1);
  assert.doesNotMatch(JSON.stringify(persisted), /device_alpha_0001|device_bravo_0002/);
});

test('handleStarsRequest enforces per-IP hourly burst cap (60) and ignores crawlers', async () => {
  const kv = createMemoryKV();
  const now = new Date('2026-11-28T05:00:00Z');
  const env = { VISITS_KV: kv, STAR_SALT: 'test-salt' };

  // Crawler POST does not increment
  const botRes = await handleStarsRequest(new Request('https://3d-brain.pages.dev/api/stars', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': 'Googlebot/2.1' },
    body: JSON.stringify({ clientId: 'bot_client_123456' }),
  }), env, fetch, now);
  assert.deepEqual(await botRes.json(), { ok: true, count: 0, uniqueCount: 0, incremented: false, alreadyStarred: false });

  for (let i = 1; i <= 61; i++) {
    const res = await handleStarsRequest(new Request('https://3d-brain.pages.dev/api/stars', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.7', 'user-agent': 'Mozilla/5.0' },
      body: JSON.stringify({ clientId: `lab_pc_client_${String(i).padStart(4, '0')}` }),
    }), env, fetch, now);
    const data = await res.json();
    if (i <= 60) {
      assert.equal(data.incremented, true);
      assert.equal(data.count, i);
    } else {
      assert.equal(data.incremented, false);
      assert.equal(data.count, 60);
    }
  }
});

test('handleStarsRequest falls back to private closed GitHub stats issue with detailed table without leaking secrets', async () => {
  let issueBody = null;
  let issueNumber = null;
  const fakeFetch = async (url, init = {}) => {
    const method = init.method || 'GET';
    if (method === 'GET' && url.includes('/issues?')) {
      return new Response(JSON.stringify(issueNumber ? [{ number: issueNumber, title: '[系统] 网站星标统计（请勿删除）', body: issueBody }] : []), { status: 200 });
    }
    if (method === 'POST' && url.endsWith('/issues')) {
      const payload = JSON.parse(init.body);
      issueNumber = 99;
      issueBody = payload.body;
      return new Response(JSON.stringify({ number: 99 }), { status: 201 });
    }
    if (method === 'PATCH' && url.endsWith('/issues/99')) {
      const payload = JSON.parse(init.body);
      if (payload.body) issueBody = payload.body;
      return new Response(JSON.stringify({ number: 99, state: 'closed' }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  const env = {
    FEEDBACK_GITHUB_TOKEN: 'mock-token',
    FEEDBACK_GITHUB_REPO: 'owner/private-repo',
  };
  const postRes = await handleStarsRequest(new Request('https://3d-brain.pages.dev/api/stars', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.55', 'user-agent': 'Mozilla/5.0' },
    body: JSON.stringify({ clientId: 'gh_fallback_client_1' }),
  }), env, fakeFetch, new Date('2026-11-28T06:00:00Z'));

  const text = await postRes.text();
  assert.doesNotMatch(text, /github|owner|private-repo|mock-token|203\.0\.113\.55|events/i);
  assert.deepEqual(JSON.parse(text), { ok: true, count: 1, uniqueCount: 1, incremented: true, alreadyStarred: false });
  assert.match(issueBody, /2026-11-28 14:00:00/);
  assert.match(issueBody, /`203\.0\.113\.55`/);
  assert.match(issueBody, /首次点星/);

  const getRes = await handleStarsRequest(new Request('https://3d-brain.pages.dev/api/stars'), env, fakeFetch);
  assert.deepEqual(await getRes.json(), { ok: true, count: 1, uniqueCount: 1, incremented: false, alreadyStarred: false });
});

test('GitHub Pages hides the star button and skips all star requests', async t => {
  const { document, elements } = createStarDom();
  elements.starBadge.hidden = false;
  const fetchImpl = t.mock.fn();
  const location = new URL('https://sonia1maslova.github.io/3D-brain/');
  const badge = initStarBadge({ document, window: { location }, fetchImpl });
  await badge.ready;
  badge.setLanguage();
  await elements.starBadge.onclick?.();
  assert.equal(elements.starBadge.hidden, true);
  assert.equal(fetchImpl.mock.callCount(), 0);
});

test('initStarBadge hides numeric count, shows cute jelly star, and records both initial and repeat clicks', async () => {
  const { document, elements } = createStarDom();
  const storage = createFakeStorage();
  let lang = 'zh';
  let getCount = 0;
  let postCount = 0;
  const payloads = [];
  let chimes = 0;

  const fakeFetch = async (_url, init) => {
    if (!init || init.method === 'GET') {
      getCount++;
      return new Response(JSON.stringify({ ok: true, count: 7 }), { status: 200 });
    }
    postCount++;
    payloads.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ ok: true, count: 7 + postCount, incremented: true }), { status: 200 });
  };

  const badge = initStarBadge({
    document,
    window: { location: new URL('https://3d-brain.pages.dev/') },
    fetchImpl: fakeFetch,
    storage,
    getLanguage: () => lang,
    onChime: () => { chimes++; },
  });
  await badge.ready;

  assert.equal(getCount, 0);
  assert.equal(elements.starBadge.hidden, false);
  assert.equal(elements.starCountText.hidden, true);
  assert.equal(elements.starCountText.textContent, '');
  assert.match(elements.starBadgeIcon.innerHTML, /brainJellyGold/);
  assert.ok(storage.getItem(STAR_CLIENT_KEY));

  // First click: increments, lights up, shows exact ZH blessing, keeps count hidden
  await elements.starBadge.onclick();
  assert.equal(postCount, 1);
  assert.equal(payloads[0].repeat, false);
  assert.equal(chimes, 1);
  assert.equal(elements.starBadge.classList.contains('starred'), true);
  assert.equal(elements.starCountText.hidden, true);
  assert.equal(elements.starCountText.textContent, '');
  assert.equal(storage.getItem(STARRED_STORAGE_KEY), '1');
  assert.equal(
    elements.starBlessingBubble.textContent,
    '收到你的小星星 ✨ 愿你读懂每一处脑区，也和自己的大脑成为一辈子的好朋友！'
  );

  // Second click: STILL sends POST with repeat=true, shows echo, count still hidden
  await elements.starBadge.onclick();
  assert.equal(postCount, 2);
  assert.equal(payloads[1].repeat, true);
  assert.equal(chimes, 2);
  assert.equal(elements.starCountText.hidden, true);
  assert.equal(elements.starCountText.textContent, '');
  assert.equal(elements.starBlessingBubble.textContent, '小星星已经收好啦，大脑也在向你挥手 ✨');

  // Switch language to English and click again
  lang = 'en';
  badge.setLanguage();
  await elements.starBadge.onclick();
  assert.equal(postCount, 3);
  assert.equal(elements.starBlessingBubble.textContent, 'Star saved — your brain is waving back at you ✨');
});
