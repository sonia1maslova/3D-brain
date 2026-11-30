import test from 'node:test';
import assert from 'node:assert/strict';
import { handleVisitsRequest, beijingDateKey } from '../functions/api/visits.js';
import { formatVisitBadge, initVisitCounter } from '../src/visit-counter.js';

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
    { FEEDBACK_GITHUB_TOKEN: 'github_pat_test', FEEDBACK_GITHUB_REPO: 'owner/private-repo' },
    fakeFetch,
    now
  );
  assert.equal(res.status, 200);
  const raw = await res.text();
  assert.doesNotMatch(raw, /owner|private-repo|github/i);
  assert.deepEqual(JSON.parse(raw), { ok: true, total: 42, today: 1 });
  assert.equal(calls.some(c => c.method === 'PATCH' && c.body.state === 'closed'), true);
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
  const win = { location: { protocol: 'https:' } };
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
