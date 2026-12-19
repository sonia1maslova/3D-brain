import test from 'node:test';
import assert from 'node:assert/strict';
import {
  handleVisitsRequest,
  beijingDateKey,
  extractClientIp,
  isExcludedIp,
} from '../functions/api/visits.js';
import {
  formatVisitBadge,
  initVisitCounter,
  VISIT_EXCLUDE_KEY,
} from '../src/visit-counter.js';

test('legacy totals survive breakdown tracking across Beijing dates', async () => {
  const endpoint = 'https://example.org/api/visits';
  const env = { VISITS_KV: makeKV({ total: 10, days: { '2026-12-04': 3 } }) };
  async function visit(body, time, detail = false) {
    const options = body === null ? {} : { method: 'POST', body };
    const request = new Request(endpoint + (detail ? '?detail=1' : ''), options);
    const response = await handleVisitsRequest(request, env, undefined, new Date(time));
    return response.json();
  }
  const first = '2026-12-04T15:59:00Z';
  const next = '2026-12-04T16:00:00Z';
  await visit(JSON.stringify({ source: 'zotero', returning: true }), first);
  await visit(JSON.stringify({ source: 'pwa', returning: false }), next);
  await visit('malformed', next);
  assert.deepEqual(await visit(null, next), { ok: true, total: 13, today: 2 });
  assert.deepEqual(await visit(null, next, true), {
    ok: true, total: 13, today: 2,
    sources: { web: 1, zotero: 1, pwa: 1 },
    todaySources: { web: 1, zotero: 0, pwa: 1 },
    zoteroLookups: 0, todayZoteroLookups: 0,
    returningTotal: 1, todayReturning: 0,
  });
  assert.equal((await visit(null, first, true)).todayReturning, 1);
});

test('visit reporting distinguishes embed, standalone and an earlier first visit', async () => {
  const data = new Map();
  const localStorage = {
    getItem: key => data.get(key),
    setItem: (key, value) => data.set(key, value),
  };
  const payloads = [];
  const badge = { hidden: false };
  const label = { textContent: 'old' };
  const document = { getElementById: id => id === 'visitBadge' ? badge : label };
  for (const [search, date] of [['?embed=1', '2026-12-04'], ['', '2026-12-05']]) {
    const counter = initVisitCounter({
      document, localStorage,
      window: { location: { search }, navigator: { standalone: true } },
      now: () => new Date(date),
      fetchImpl: async (url, options) => {
        assert.equal(options.headers['Content-Type'], 'application/json');
        payloads.push(JSON.parse(options.body));
        return Response.json({ ok: true, total: 1, today: 1 });
      },
    });
    await counter.ready;
    assert.equal(badge.hidden, true);
    assert.equal(label.textContent, '');
    assert.equal(data.get('3d-brain-seen-day-v1'), '2026-12-04');
  }
  assert.deepEqual(payloads, [
    { source: 'zotero', returning: false },
    { source: 'pwa', returning: true },
  ]);
});

function makeKV(initial = null) {
  let store = initial ? JSON.stringify(initial) : null;
  return {
    async get(_key, type) {
      if (!store) return null;
      return type === 'json' ? JSON.parse(store) : store;
    },
    async put(_key, val) {
      store = val;
    },
  };
}

test('visits worker increments and reads counts via KV without leaking server metadata', async () => {
  const kv = makeKV({ total: 10, days: { '2026-11-27': 3 } });
  const now = new Date('2026-11-27T06:00:00Z'); // 14:00 Beijing

  const res1 = await handleVisitsRequest(new Request('https://3d-brain.pages.dev/api/visits', { method: 'GET' }), { VISITS_KV: kv }, undefined, now);
  assert.equal(res1.status, 200);
  assert.deepEqual(await res1.json(), { ok: true, total: 10, today: 3 });

  const res2 = await handleVisitsRequest(new Request('https://3d-brain.pages.dev/api/visits', {
    method: 'POST',
    headers: { 'User-Agent': 'Mozilla/5.0 Chrome/130' },
  }), { VISITS_KV: kv }, undefined, now);
  assert.equal(res2.status, 200);
  const body2 = await res2.text();
  assert.doesNotMatch(body2, /github|issue|sonia1maslova/i);
  assert.deepEqual(JSON.parse(body2), { ok: true, total: 11, today: 4 });

  // Search crawler POST does not inflate visit count
  const resBot = await handleVisitsRequest(new Request('https://3d-brain.pages.dev/api/visits', {
    method: 'POST',
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' },
  }), { VISITS_KV: kv }, undefined, now);
  assert.deepEqual(await resBot.json(), { ok: true, total: 11, today: 4 });
});

test('visits worker falls back to private closed GitHub stats issue when KV is not bound', async () => {
  const now = new Date('2026-11-27T17:00:00Z'); // 2026-11-28 01:00 Beijing
  assert.equal(beijingDateKey(now), '2026-11-28');

  let storedBody = '<!-- 3D_BRAIN_VISITS_JSON:{"total":41,"days":{"2026-11-27":9}} -->';
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null });
    if (init.method === 'GET' && url.includes('labels=site-stats')) {
      return new Response(JSON.stringify([{ number: 2, title: '[系统] 网站访问统计（请勿删除）', state: 'closed', body: storedBody }]), { status: 200 });
    }
    if (init.method === 'PATCH') {
      storedBody = JSON.parse(init.body).body;
      return new Response(JSON.stringify({ number: 2, state: 'closed' }), { status: 200 });
    }
    throw new Error(`Unexpected call ${init.method} ${url}`);
  };

  const res = await handleVisitsRequest(
    new Request('https://3d-brain.pages.dev/api/visits', { method: 'POST', headers: { 'User-Agent': 'Mozilla/5.0' } }),
    { FEEDBACK_GITHUB_TOKEN: 'mock-token', FEEDBACK_GITHUB_REPO: 'owner/private-repo' },
    fakeFetch,
    now
  );
  assert.equal(res.status, 200);
  const raw = await res.text();
  assert.doesNotMatch(raw, /owner|private-repo|github/i);
  assert.deepEqual(JSON.parse(raw), { ok: true, total: 42, today: 1 });
  assert.equal(calls.some(c => c.method === 'PATCH' && c.body.state === 'closed'), true);
});

test('third-party GitHub Pages forks skip visit reporting before accessing browser storage', async t => {
  const fetchImpl = t.mock.fn();
  const badge = { hidden: false };
  const text = { textContent: 'old count' };
  const elements = { visitBadge: badge, visitCountText: text };
  const location = new URL('https://some-fork.github.io/3D-brain/?embed=1');
  const getItem = t.mock.fn();
  const counter = initVisitCounter({
    document: { getElementById: id => elements[id] },
    window: { location },
    storage: { getItem },
    fetchImpl,
  });
  await counter.ready;
  assert.equal(getItem.mock.callCount(), 0);
  assert.equal(fetchImpl.mock.callCount(), 0);
  assert.equal(badge.hidden, true);
  assert.equal(text.textContent, '');
});

test('official GitHub Pages Zotero embed reports anonymous daily visit and active lookup via CORS simple POST', async () => {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url, init, body: JSON.parse(init.body) });
    return { ok: true, json: async () => ({ ok: true, total: 864, today: 14 }) };
  };
  const makeStorage = () => {
    const map = new Map();
    return { getItem: k => map.get(k) || null, setItem: (k, v) => map.set(k, v) };
  };
  const fixedNow = () => new Date('2026-12-19T09:30:00Z');

  // Case 1: Zotero opens directly with coordinate/region lookup param
  const store1 = makeStorage();
  const c1 = initVisitCounter({
    document: { getElementById: () => null },
    window: { location: new URL('https://sonia1maslova.github.io/3D-brain/?embed=mini&mni=-24,-22,-14') },
    storage: store1,
    localStorage: store1,
    fetchImpl,
    now: fixedNow,
  });
  await c1.ready;
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://3d-brain.pages.dev/api/visits');
  assert.equal(requests[0].init.mode, 'cors');
  assert.equal(requests[0].init.headers['Content-Type'], 'text/plain;charset=UTF-8');
  assert.deepEqual(requests[0].body, { source: 'zotero', returning: false, lookup: true });

  // Case 2: Zotero opens blank panel first, then triggers PDF highlight via hashchange
  const listeners = new Map();
  const store2 = makeStorage();
  const win2 = {
    location: new URL('https://sonia1maslova.github.io/3D-brain/?embed=mini'),
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type) { listeners.delete(type); },
  };
  const c2 = initVisitCounter({
    document: { getElementById: () => null },
    window: win2,
    storage: store2,
    localStorage: store2,
    fetchImpl,
    now: fixedNow,
  });
  await c2.ready;
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1].body, { source: 'zotero', returning: false });
  win2.location = new URL('https://sonia1maslova.github.io/3D-brain/?embed=mini#atlas=aal3&region=41');
  listeners.get('hashchange')?.();
  await new Promise(r => setTimeout(r, 10));
  assert.equal(requests.length, 3);
  assert.deepEqual(requests[2].body, { source: 'zotero', returning: false, lookup: true });
});

test('visits worker enforces strict CORS allowlist and tracks daily deduplicated Zotero lookups without inflating total', async () => {
  let storedRaw = JSON.stringify({ total: 10, days: { '2026-12-19': 1 } });
  const kv = {
    async get(_k, type) { return type === 'json' ? JSON.parse(storedRaw) : storedRaw; },
    async put(_k, v) { storedRaw = v; },
  };
  const env = { VISITS_KV: kv, VISITS_SALT: 'cors-test-salt' };
  const now = new Date('2026-12-19T09:30:00Z');

  // Allowlisted OPTIONS preflight
  const preflightOk = await handleVisitsRequest(new Request('https://3d-brain.pages.dev/api/visits', {
    method: 'OPTIONS',
    headers: { Origin: 'https://sonia1maslova.github.io' },
  }), env, undefined, now);
  assert.equal(preflightOk.status, 204);
  assert.equal(preflightOk.headers.get('access-control-allow-origin'), 'https://sonia1maslova.github.io');

  // Untrusted origin OPTIONS rejected
  const preflightBad = await handleVisitsRequest(new Request('https://3d-brain.pages.dev/api/visits', {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example' },
  }), env, undefined, now);
  assert.equal(preflightBad.status, 403);
  assert.equal(preflightBad.headers.get('access-control-allow-origin'), null);

  // Same IP first visits web, then uses Zotero lookup -> total only +1, zoteroLookups +1
  await handleVisitsRequest(new Request('https://3d-brain.pages.dev/api/visits', {
    method: 'POST',
    headers: { 'cf-connecting-ip': '203.0.113.88', 'User-Agent': 'Mozilla/5.0' },
    body: JSON.stringify({ source: 'web', returning: false }),
  }), env, undefined, now);

  const zRes = await handleVisitsRequest(new Request('https://3d-brain.pages.dev/api/visits', {
    method: 'POST',
    headers: {
      Origin: 'https://sonia1maslova.github.io',
      'Content-Type': 'text/plain;charset=UTF-8',
      'cf-connecting-ip': '203.0.113.88',
      'User-Agent': 'Mozilla/5.0',
    },
    body: JSON.stringify({ source: 'zotero', returning: false, lookup: true }),
  }), env, undefined, now);
  assert.equal(zRes.headers.get('access-control-allow-origin'), 'https://sonia1maslova.github.io');
  assert.deepEqual(await zRes.json(), { ok: true, total: 11, today: 2 });

  // Repeat Zotero lookup from same IP same day is deduplicated
  await handleVisitsRequest(new Request('https://3d-brain.pages.dev/api/visits', {
    method: 'POST',
    headers: { 'cf-connecting-ip': '203.0.113.88', 'User-Agent': 'Mozilla/5.0' },
    body: JSON.stringify({ source: 'zotero', returning: false, lookup: true }),
  }), env, undefined, now);

  const detailRes = await handleVisitsRequest(
    new Request('https://3d-brain.pages.dev/api/visits?detail=1'),
    env,
    undefined,
    now,
  );
  const detail = await detailRes.json();
  assert.equal(detail.total, 11);
  assert.equal(detail.zoteroLookups, 1);
  assert.equal(detail.todayZoteroLookups, 1);
});

test('initVisitCounter hides public badge, tracks once per session via silent POST, and skips on file://', async () => {
  assert.equal(formatVisitBadge(1234, 56), '访问 1,234 · 今日 56');
  const badge = { hidden: true, title: '' };
  const textEl = { textContent: '' };
  const doc = { getElementById: id => id === 'visitBadge' ? badge : id === 'visitCountText' ? textEl : null };

  // file:// skips remote call
  const fileCounter = initVisitCounter({ document: doc, window: { location: { protocol: 'file:' } }, fetchImpl: () => { throw Error('should not fetch'); } });
  await fileCounter.ready;
  assert.equal(badge.hidden, true);
  assert.equal(textEl.textContent, '');

  // First visit -> POST silently in background; second call in same session -> skips redundant GET; badge stays hidden
  const storeMap = new Map();
  const storage = { getItem: k => storeMap.get(k) || null, setItem: (k, v) => storeMap.set(k, v) };
  const methods = [];
  const fakeFetch = async (_url, opts) => {
    methods.push(opts.method);
    return { ok: true, json: async () => ({ ok: true, total: 100, today: 12 }) };
  };
  const win = { location: new URL('https://3d-brain.pages.dev/') };
  const fixedNow = () => new Date('2026-11-27T08:00:00Z');

  const first = initVisitCounter({ document: doc, window: win, fetchImpl: fakeFetch, storage, now: fixedNow });
  await first.ready;
  assert.equal(badge.hidden, true);
  assert.equal(textEl.textContent, '');
  assert.deepEqual(first.state, { total: 100, today: 12 });

  const second = initVisitCounter({ document: doc, window: win, fetchImpl: fakeFetch, storage, now: fixedNow });
  await second.ready;
  assert.equal(badge.hidden, true);
  assert.equal(textEl.textContent, '');
  assert.deepEqual(methods, ['POST']);
});

test('visits worker deduplicates repeated POSTs from the same IP within a Beijing day and resets next day', async () => {
  let putCount = 0;
  let storedRaw = JSON.stringify({ total: 20, days: { '2026-12-18': 5 } });
  const kv = {
    async get(_key, type) {
      return type === 'json' ? JSON.parse(storedRaw) : storedRaw;
    },
    async put(_key, val) {
      putCount += 1;
      storedRaw = val;
    },
  };
  const env = { VISITS_KV: kv, VISITS_SALT: 'unit-test-salt' };
  const dayOne = new Date('2026-12-18T10:00:00Z'); // 2026-12-18 18:00 Beijing
  const dayTwo = new Date('2026-12-18T16:05:00Z'); // 2026-12-19 00:05 Beijing

  const postFromIp = (ip, now, body = { source: 'web', returning: false }) => handleVisitsRequest(
    new Request('https://3d-brain.pages.dev/api/visits', {
      method: 'POST',
      headers: {
        'User-Agent': 'Mozilla/5.0 Chrome/131',
        'cf-connecting-ip': ip,
      },
      body: JSON.stringify(body),
    }),
    env,
    undefined,
    now,
  ).then(res => res.json());

  assert.deepEqual(await postFromIp('203.0.113.10', dayOne), { ok: true, total: 21, today: 6 });
  assert.equal(putCount, 1);

  // Same IP on the same Beijing day must NOT increment or write to KV again
  assert.deepEqual(await postFromIp('203.0.113.10', dayOne, { source: 'zotero', returning: true }), {
    ok: true, total: 21, today: 6,
  });
  assert.equal(putCount, 1);

  // Different IP on the same Beijing day DOES count once
  assert.deepEqual(await postFromIp('203.0.113.11', dayOne), { ok: true, total: 22, today: 7 });
  assert.equal(putCount, 2);

  // Raw IPs must never be persisted
  assert.doesNotMatch(storedRaw, /203\.0\.113\.10|203\.0\.113\.11/);
  const parsedDayOne = JSON.parse(storedRaw);
  assert.equal(parsedDayOne.seenDay, '2026-12-18');
  assert.equal(parsedDayOne.seenIpHashes.length, 2);

  // Next Beijing day resets daily IP hashes so the same IP counts once on the new day
  assert.deepEqual(await postFromIp('203.0.113.10', dayTwo), { ok: true, total: 23, today: 1 });
  assert.equal(putCount, 3);
  const parsedDayTwo = JSON.parse(storedRaw);
  assert.equal(parsedDayTwo.seenDay, '2026-12-19');
  assert.equal(parsedDayTwo.seenIpHashes.length, 1);
});

test('visits worker excludes owner IPs configured in VISITS_EXCLUDE_IPS without writing', async () => {
  assert.equal(extractClientIp(new Request('https://3d-brain.pages.dev/api/visits', {
    headers: { 'x-forwarded-for': ' 198.51.100.42 , 10.0.0.1 ' },
  })), '198.51.100.42');
  assert.equal(isExcludedIp('198.51.100.42', '198.51.100.42, 240e:471:'), true);
  assert.equal(isExcludedIp('240e:471:24a0::1', '198.51.100.42, 240e:471:'), true);
  assert.equal(isExcludedIp('198.51.100.99', '198.51.100.42, 240e:471:'), false);

  let patchCount = 0;
  const storedBody = '<!-- 3D_BRAIN_VISITS_JSON:{"total":850,"days":{"2026-12-18":22}} -->';
  const fakeFetch = async (url, init) => {
    if (init.method === 'GET' && url.includes('labels=site-stats')) {
      return new Response(JSON.stringify([{
        number: 1,
        title: '[系统] 网站访问统计（请勿删除）',
        state: 'closed',
        body: storedBody,
      }]), { status: 200 });
    }
    if (init.method === 'PATCH') {
      patchCount += 1;
      return new Response(JSON.stringify({ number: 1, state: 'closed' }), { status: 200 });
    }
    throw new Error(`Unexpected call ${init.method} ${url}`);
  };
  const res = await handleVisitsRequest(
    new Request('https://3d-brain.pages.dev/api/visits', {
      method: 'POST',
      headers: {
        'User-Agent': 'Mozilla/5.0 Chrome/131',
        'cf-connecting-ip': '240e:471:24a0:325d::1',
      },
    }),
    {
      FEEDBACK_GITHUB_TOKEN: 'mock-token',
      FEEDBACK_GITHUB_REPO: 'owner/ops',
      VISITS_EXCLUDE_IPS: '198.51.100.42, 240e:471:24a0:',
    },
    fakeFetch,
    new Date('2026-12-18T12:00:00Z'),
  );
  assert.deepEqual(await res.json(), { ok: true, total: 850, today: 22 });
  assert.equal(patchCount, 0);
});

test('initVisitCounter skips localhost, webdriver, ?notrack=1 opt-out, and duplicate tabs on the same day', async () => {
  const badge = { hidden: true };
  const textEl = { textContent: '' };
  const doc = { getElementById: id => id === 'visitBadge' ? badge : id === 'visitCountText' ? textEl : null };
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return { ok: true, json: async () => ({ ok: true, total: 100, today: 1 }) };
  };
  const makeStorage = () => {
    const map = new Map();
    return {
      getItem: k => map.get(k) || null,
      setItem: (k, v) => map.set(k, v),
      removeItem: k => map.delete(k),
    };
  };

  // Localhost and automated webdriver skip completely
  await initVisitCounter({
    document: doc,
    window: { location: new URL('http://127.0.0.1:4175/') },
    fetchImpl,
  }).ready;
  await initVisitCounter({
    document: doc,
    window: { location: new URL('https://3d-brain.pages.dev/'), navigator: { webdriver: true } },
    fetchImpl,
  }).ready;
  assert.equal(calls, 0);

  // ?notrack=1 persists opt-out in localStorage so later visits without query param stay excluded
  const sharedLocal = makeStorage();
  await initVisitCounter({
    document: doc,
    window: { location: new URL('https://3d-brain.pages.dev/?notrack=1') },
    localStorage: sharedLocal,
    storage: makeStorage(),
    fetchImpl,
  }).ready;
  assert.equal(sharedLocal.getItem(VISIT_EXCLUDE_KEY), '1');
  await initVisitCounter({
    document: doc,
    window: { location: new URL('https://3d-brain.pages.dev/') },
    localStorage: sharedLocal,
    storage: makeStorage(),
    fetchImpl,
  }).ready;
  assert.equal(calls, 0);

  // ?notrack=0 re-enables; second new tab on the same day deduplicates via shared localStorage
  const fixedNow = () => new Date('2026-12-18T10:00:00Z');
  await initVisitCounter({
    document: doc,
    window: { location: new URL('https://3d-brain.pages.dev/?notrack=0') },
    localStorage: sharedLocal,
    storage: makeStorage(),
    fetchImpl,
    now: fixedNow,
  }).ready;
  assert.equal(sharedLocal.getItem(VISIT_EXCLUDE_KEY), null);
  assert.equal(calls, 1);

  await initVisitCounter({
    document: doc,
    window: { location: new URL('https://3d-brain.pages.dev/') },
    localStorage: sharedLocal,
    storage: makeStorage(), // brand-new tab sessionStorage
    fetchImpl,
    now: fixedNow,
  }).ready;
  assert.equal(calls, 1);
});
