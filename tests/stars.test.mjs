import test from 'node:test';
import assert from 'node:assert/strict';
import { handleStarsRequest } from '../functions/api/stars.js';

function createMemoryKV(initial = null) {
  let value = initial;
  return {
    async get() { return value ? JSON.parse(value) : null; },
    async put(_k, v) { value = v; },
    raw() { return value ? JSON.parse(value) : null; },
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
