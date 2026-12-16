import test from 'node:test';
import assert from 'node:assert/strict';
import { createDecipheriv, createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { getEventListeners } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { ACCENT_PRESETS } from '../src/accent-theme.js';
import { MAIL_STRINGS } from '../src/i18n.js';
import { createSubscribeDwellController } from '../src/subscribe-dwell.js';
import { handleSubscribeRequest } from '../functions/api/subscribe.js';
import {
  handleSubscribeStatsRequest,
  normalizeSubscriptionSource,
  recordSubscriptionStat,
  SUBSCRIPTION_SOURCES,
} from '../functions/api/subscribe-stats.js';
import { handleUnsubscribeRequest } from '../functions/api/unsubscribe.js';
import {
  csvSafeCell,
  generateUnsubscribeToken,
  hashEmail,
  normalizeEmail,
  PrivateStorageRequiredError,
  subscribe,
  subscriberStorage,
  timingSafeTokenEqual,
  UnconfiguredSubscriberStorage,
  unsubscribe,
} from '../lib/subscribers.js';
import {
  getSubscribeState,
  initSubscribePrompt,
  markDismissed,
  markSubscribed,
  recordPromptDismiss,
  SNOOZE_DURATION_MS,
  submitEmailSubscription,
  validateEmailClient,
} from '../src/subscribe-prompt.js';

const origin = 'https://example.org';
const endpoint = origin + '/api/subscribe';
const unsubscribeUrl = origin + '/api/unsubscribe';
const email = 'researcher@example.org';
const adminToken = 'test-only-subscription-admin-token';
const now = new Date('2026-12-12T00:00:00.000Z');
const later = new Date('2026-12-13T00:00:00.000Z');
const recordKey = 'sub:v1:' + createHash('sha256').update(email).digest('hex');
const githubEnv = {
  SUBSCRIBERS_GITHUB_REPO: 'example/private-list',
  SUBSCRIBERS_GITHUB_TOKEN: 'test-only',
  SUBSCRIBERS_ENCRYPTION_KEY: 'test-only-encryption-secret',
};

function createKv() {
  const values = new Map();
  const writes = [];
  return {
    values,
    writes,
    async get(key) {
      return values.get(key) ?? null;
    },
    async put(key, value) {
      writes.push(['put', key]);
      values.set(key, value);
    },
    async delete(key) {
      writes.push(['delete', key]);
      values.delete(key);
    },
    async list({ prefix, cursor, limit }) {
      assert.equal(prefix, 'sub:v1:');
      const keys = [...values.keys()].filter(key => key.startsWith(prefix));
      const index = Number(cursor || 0);
      return {
        keys: keys.slice(index, index + limit).map(name => ({ name })),
        cursor: String(index + limit),
        list_complete: index + limit >= keys.length,
      };
    },
  };
}

function post(payload = { email }, url = endpoint) {
  return new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify(payload),
  });
}

function admin(format, token = adminToken) {
  return new Request(endpoint + '?export=' + format, {
    headers: { Authorization: 'Bearer ' + token },
  });
}

test('server and client share normalization, dot, length and control character rules', () => {
  const valid = [
    ' Example+Tag@Sub.Example.ORG ',
    'a.b-c_1@example.co.uk',
    'a'.repeat(64) + '@' + 'b'.repeat(51) + '.org',
  ];
  for (const input of valid) {
    assert.equal(normalizeEmail(input), input.trim().toLowerCase());
    assert.equal(validateEmailClient(input), true);
  }
  const invalid = [
    1, null, {}, [], '', 'a@local', 'a@-bad.org', 'a@bad-.org', 'a@bad..org',
    'a@@example.org', 'a b@example.org', 'a..b@example.org', '.a@example.org',
    'a.@example.org', email + '\r\n', email + '\nBcc: victim@example.org',
    '\t' + email, 'a\0b@example.org', 'a'.repeat(65) + '@example.org',
    'a@' + 'b'.repeat(64) + '.org', 'a'.repeat(64) + '@' + 'b'.repeat(52) + '.org',
  ];
  for (const input of invalid) {
    assert.equal(normalizeEmail(input), null);
    assert.equal(validateEmailClient(input), false);
  }
});

test('SHA-256 keys, independent random tokens and fixed-size digest comparison', async () => {
  assert.equal('sub:v1:' + await hashEmail(email), recordKey);
  const token = generateUnsubscribeToken();
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.notEqual(token, generateUnsubscribeToken());
  assert.equal(await timingSafeTokenEqual(token, token), true);
  assert.equal(await timingSafeTokenEqual(token + 'a', token), false);
  assert.equal(await timingSafeTokenEqual('', token), false);
  assert.equal(await timingSafeTokenEqual('short', 'short'), false);
});

test('CSV cells quote delimiters and neutralize spreadsheet expressions', () => {
  for (const value of ['=CMD()', '+1', '-2', '@sum', '  =foo', '\ttext', '\rtext']) {
    assert.equal(csvSafeCell(value), `"'${value}"`);
  }
  assert.equal(csvSafeCell('a,"b"'), '"a,""b"""');
});

test('subscription sources preserve allowed keys and normalize old or unknown inputs', () => {
  for (const source of SUBSCRIPTION_SOURCES) {
    assert.equal(normalizeSubscriptionSource(source), source);
  }
  assert.equal(normalizeSubscriptionSource('dwell_30s'), 'dwell_15s');
  for (const source of [undefined, null, 'unknown', 'constructor', ['dwell_15s']]) {
    assert.equal(normalizeSubscriptionSource(source), 'other');
  }
});

test('current and cached dwell requests use the same source in KV', async () => {
  for (const source of ['dwell_15s', 'dwell_30s']) {
    const kv = createKv();
    const request = post({ email, source });
    const env = { SUBSCRIBERS_KV: kv };
    const response = await handleSubscribeRequest(request, env, assert.fail, now);
    assert.equal(response.status, 200);
    assert.equal(JSON.parse(await kv.get(recordKey)).source, 'dwell_15s');
  }
});

test('KV upsert normalizes, preserves active tokens and never returns the record', async () => {
  const kv = createKv();
  const env = { SUBSCRIBERS_KV: kv, VISITS_KV: createKv(), ...githubEnv };
  const request = post({ email: email.toUpperCase(), source: 'studio_export', lang: 'en' });
  const response = await handleSubscribeRequest(request, env, assert.fail, now);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, subscribed: true });
  const first = JSON.parse(await kv.get(recordKey));
  assert.equal(first.email, email);
  assert.equal(first.active, true);
  assert.equal(first.source, 'studio_export');
  assert.equal(first.lang, 'en');
  assert.equal(first.subscribedAt, now.toISOString());
  assert.equal(await kv.get('subtok:v1:' + first.unsubToken), first.emailHash);
  kv.writes.length = 0;
  const again = await handleSubscribeRequest(post(), env, assert.fail, later);
  assert.deepEqual(await again.json(), { ok: true, subscribed: true });
  assert.deepEqual(kv.writes, []);
  const updated = JSON.parse(await kv.get(recordKey));
  assert.deepEqual(updated, first);
  assert.equal(kv.values.size, 2);
  assert.equal(env.VISITS_KV.values.size, 0);
});

test('honeypot, invalid input and the 4096 byte streaming limit run before storage', async () => {
  const kv = createKv();
  const handle = request => handleSubscribeRequest(request, { SUBSCRIBERS_KV: kv });
  const trap = await handle(post({ website: 'bot' }));
  assert.deepEqual(await trap.json(), { ok: true, subscribed: true });
  for (const payload of [null, [], 1, { email: 'invalid' }, { email, extra: '脑'.repeat(1400) }]) {
    assert.equal((await handle(post(payload))).status, 400);
  }
  const invalid = new Request(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{',
  });
  assert.equal((await handle(invalid)).status, 400);
  assert.equal((await handle(new Request(endpoint, { method: 'POST', body: '{}' }))).status, 415);
  assert.equal(kv.values.size, 0);
});

test('feedback settings alone never cause a GitHub request', async () => {
  const env = { FEEDBACK_GITHUB_REPO: 'example/public', FEEDBACK_GITHUB_TOKEN: 'feedback' };
  let calls = 0;
  const response = await handleSubscribeRequest(post(), env, () => {
    calls++;
  });
  assert.equal(response.status, 503);
  assert.equal(calls, 0);
  assert.equal((await handleSubscribeRequest(post())).status, 503);
});

const statsUrl = origin + '/api/subscribe-stats';
const zeroSources = {
  dwell_15s: 0,
  zotero_download: 0,
  pwa_install: 0,
  downloads_menu: 0,
  help_dialog: 0,
  studio_export: 0,
  animal_download: 0,
  other: 0,
};

function createStatsFixture() {
  const env = {
    SUBSCRIBERS_KV: createKv(),
    VISITS_KV: createKv(),
    FEEDBACK_GITHUB_REPO: 'example/private-repo',
    FEEDBACK_GITHUB_TOKEN: 'test-only-ops-token',
  };
  const calls = [];
  const issue = {};
  async function github(url, options) {
    calls.push({ url, ...options });
    if (options.method === 'GET') return Response.json(issue.number ? [issue] : []);
    if (options.method === 'POST') Object.assign(issue, { number: 42, state: 'open' });
    Object.assign(issue, JSON.parse(options.body));
    return Response.json(issue);
  }
  async function summary(date = now) {
    const response = await handleSubscribeStatsRequest(new Request(statsUrl), env, github, date);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return response.json();
  }
  return { env, calls, issue, github, summary };
}

test('legacy dwell events and stored daily and lifetime counts merge only once', async () => {
  const { env, issue, github, summary } = createStatsFixture();
  await recordSubscriptionStat('subscribe', 'dwell_15s', env, github, now);
  issue.body = issue.body.replaceAll('dwell_15s', 'dwell_30s');
  const legacy = await summary();
  assert.equal(legacy.sources.dwell_15s, 1);
  assert.equal(legacy.today.sources.dwell_15s, 1);
  await recordSubscriptionStat('subscribe', 'dwell_30s', env, github, now);
  await recordSubscriptionStat('subscribe', 'unknown', env, github, now);
  const stats = await summary();
  assert.equal(stats.total, 3);
  assert.deepEqual(stats.sources, { ...zeroSources, dwell_15s: 2, other: 1 });
  assert.deepEqual(stats.today.sources, stats.sources);
  assert.match(issue.body, /停留 15 秒：2/);
  assert.doesNotMatch(issue.body, /dwell_30s/);
});

test('only anonymous subscription aggregates reach the ops issue and public GET', async () => {
  const { env, calls, issue, github, summary } = createStatsFixture();
  const request = post({ email, source: 'dwell_15s' });
  const ip = '192.0.2.15';
  request.headers.set('CF-Connecting-IP', ip);
  const result = await handleSubscribeRequest(request, env, github, now);
  assert.deepEqual(await result.json(), { ok: true, subscribed: true });
  assert.equal(issue.title, '[系统] 网站邮件订阅统计（请勿删除）');
  assert.deepEqual(issue.labels, ['site-stats']);
  assert.equal(issue.state, 'closed');
  assert.match(issue.body, /<!-- 3D_BRAIN_SUBSCRIPTIONS_JSON:/);
  assert.ok(issue.body.includes(now.toISOString()));
  const sources = { ...zeroSources, dwell_15s: 1 };
  const stats = await summary();
  assert.deepEqual(stats, {
    ok: true,
    total: 1,
    unsubscribed: 0,
    active: 1,
    sources,
    today: { subscribed: 1, unsubscribed: 0, sources },
  });
  const record = JSON.parse(await env.SUBSCRIBERS_KV.get(recordKey));
  const serialized = JSON.stringify({ calls, stats });
  for (const value of [email, record.emailHash, record.unsubToken, ip]) {
    assert.ok(!serialized.includes(value));
  }
  const issues = 'https://api.github.com/repos/example/private-repo/issues';
  assert.ok(calls.every(call => call.url.startsWith(issues)));
  assert.ok(calls.every(call => call.headers.Authorization === 'Bearer test-only-ops-token'));
  assert.deepEqual(calls.map(call => call.method), ['GET', 'GET', 'POST', 'PATCH', 'GET']);
  assert.equal(env.VISITS_KV.values.size, 0);
});

test('only state changes count, including reactivation after Beijing midnight', async () => {
  const { env, calls, github, summary } = createStatsFixture();
  const tasks = [];
  const waitUntil = task => tasks.push(task);
  const midnight = new Date('2026-12-12T16:00:00Z');
  const first = post({ email, source: 'help_dialog' });
  await handleSubscribeRequest(first, env, github, now, waitUntil);
  assert.equal(tasks.length, 1);
  await tasks[0];
  const beforeDuplicate = calls.length;
  const duplicate = await handleSubscribeRequest(post(), env, github, now, waitUntil);
  assert.deepEqual(await duplicate.json(), { ok: true, subscribed: true });
  assert.equal(calls.length, beforeDuplicate);
  assert.equal(tasks.length, 1);
  assert.equal((await summary()).total, 1);

  const record = JSON.parse(await env.SUBSCRIBERS_KV.get(recordKey));
  const cancel = token => handleUnsubscribeRequest(
    post({ token, confirm: true }, unsubscribeUrl), env, github, midnight, waitUntil,
  );
  const response = await cancel(record.unsubToken);
  assert.deepEqual(await response.json(), { ok: true, unsubscribed: true });
  assert.equal(tasks.length, 2);
  await tasks[1];
  const beforeRepeat = calls.length;
  assert.equal((await cancel(record.unsubToken)).status, 200);
  assert.equal((await cancel('a'.repeat(64))).status, 200);
  assert.equal((await cancel('invalid')).status, 400);
  assert.equal(calls.length, beforeRepeat);
  assert.equal(tasks.length, 2);
  assert.deepEqual(await summary(midnight), {
    ok: true,
    total: 1,
    unsubscribed: 1,
    active: 0,
    sources: { ...zeroSources, help_dialog: 1 },
    today: { subscribed: 0, unsubscribed: 1, sources: zeroSources },
  });

  await handleSubscribeRequest(post({ email, source: email }), env, github, midnight);
  const stats = await summary(later);
  assert.deepEqual(stats, {
    ok: true,
    total: 2,
    unsubscribed: 1,
    active: 1,
    sources: { ...zeroSources, help_dialog: 1, other: 1 },
    today: { subscribed: 1, unsubscribed: 1, sources: { ...zeroSources, other: 1 } },
  });
  const serialized = JSON.stringify({ calls, stats });
  for (const value of [email, record.emailHash, record.unsubToken]) {
    assert.ok(!serialized.includes(value));
  }
  assert.equal(env.VISITS_KV.values.size, 0);
});

test('a storage retry that finds the requested state does not report a change', async () => {
  const token = 'a'.repeat(64);
  const active = { active: true, unsubToken: token };
  const storage = {
    async update(key, change) {
      const previous = key.token ? active : null;
      const concurrent = change(previous);
      assert.ok(concurrent);
      assert.ok(!change(concurrent));
    },
  };
  assert.equal((await subscribe(storage, { email }, now)).changed, false);
  assert.equal((await unsubscribe(storage, token, now)).changed, false);
});

test('GitHub errors never fail subscription or cancellation', async () => {
  for (const failure of [502, 429, 'offline']) {
    const { env } = createStatsFixture();
    let calls = 0;
    const unavailable = () => {
      calls++;
      if (failure === 'offline') throw new Error('offline');
      return new Response(null, { status: failure });
    };
    const response = await handleSubscribeRequest(post(), env, unavailable, now);
    assert.equal(response.status, 200);
    const { unsubToken } = JSON.parse(await env.SUBSCRIBERS_KV.get(recordKey));
    const request = post({ token: unsubToken, confirm: true }, unsubscribeUrl);
    assert.equal((await handleUnsubscribeRequest(request, env, unavailable, later)).status, 200);
    assert.equal(JSON.parse(await env.SUBSCRIBERS_KV.get(recordKey)).active, false);
    assert.equal(calls, 2);
    assert.equal(env.VISITS_KV.values.size, 0);
  }
});

test('stats GET cannot write and missing credentials never fall back to visits KV', async () => {
  const { env, github, calls, summary } = createStatsFixture();
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS']) {
    const request = new Request(statsUrl, { method });
    assert.equal((await handleSubscribeStatsRequest(request, env, github)).status, 405);
  }
  assert.equal(await recordSubscriptionStat('invalid', email, env, github), null);
  for (const key of ['FEEDBACK_GITHUB_REPO', 'FEEDBACK_GITHUB_TOKEN']) {
    const missing = { ...env, [key]: '  ' };
    assert.equal(await recordSubscriptionStat('subscribe', null, missing, github), null);
    const response = await handleSubscribeStatsRequest(new Request(statsUrl), missing, github);
    assert.equal(response.status, 503);
  }
  assert.equal(calls.length, 0);
  assert.deepEqual((await summary()).today, {
    subscribed: 0, unsubscribed: 0, sources: zeroSources,
  });
  assert.ok(calls.every(call => call.method === 'GET'));
  assert.equal(env.VISITS_KV.values.size, 0);
  const failed = await handleSubscribeStatsRequest(new Request(statsUrl), env, () => {
    throw new Error(email);
  });
  assert.equal(failed.status, 502);
  assert.ok(!(await failed.text()).includes(email));
});

test('the issue retains 90 Beijing days and displays only the latest 30 days', async () => {
  const { env, github, issue } = createStatsFixture();
  const end = new Date('2026-12-12T16:00:00Z');
  for (const offset of [90, 89, 30, 29, 0]) {
    const date = new Date(end.getTime() - offset * 86400000);
    await recordSubscriptionStat('subscribe', 'pwa_install', env, github, date);
  }
  const [table, hidden] = issue.body.split('<!-- 3D_BRAIN_SUBSCRIPTIONS_JSON:');
  const stats = JSON.parse(hidden.split('-->')[0]);
  assert.equal(stats.total, 5);
  assert.deepEqual(Object.keys(stats.days), [
    '2026-12-13', '2026-11-14', '2026-11-13', '2026-09-15',
  ]);
  assert.ok(table.includes('| 2026-12-13 | 1 | 0 |'));
  assert.ok(table.includes('| 2026-11-14 | 1 | 0 |'));
  assert.ok(!table.includes('2026-11-13'));
});

function checkPageHeaders(response) {
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/html/);
  assert.equal(response.headers.get('x-robots-tag'), 'noindex');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(
    response.headers.get('content-security-policy'),
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
  );
}

test('GET is read-only, human POST confirms and reactivation rotates the token', async () => {
  const kv = createKv();
  const env = { VISITS_KV: kv };
  await handleSubscribeRequest(post({ email, source: 'fake', lang: 'fr' }), env);
  const record = JSON.parse(await kv.get(recordKey));
  assert.equal(record.source, 'other');
  assert.equal(record.lang, 'zh');
  const token = record.unsubToken;
  const link = unsubscribeUrl + '?token=' + token;
  kv.writes.length = 0;
  const page = await handleUnsubscribeRequest(new Request(link), env);
  checkPageHeaders(page);
  const html = await page.text();
  assert.ok(!html.includes(email));
  assert.ok(html.includes('<form method="POST" action="/api/unsubscribe">'));
  assert.ok(html.includes('<input type="hidden" name="token" value="' + token + '">'));
  assert.ok(html.includes('<input type="hidden" name="confirm" value="1">'));
  assert.ok(html.includes('确认退订 / Confirm Unsubscribe'));
  for (const value of ['', 'a'.repeat(31), 'a'.repeat(129), '"><script>alert(1)</script>']) {
    const request = new Request(unsubscribeUrl + '?token=' + encodeURIComponent(value));
    const neutral = await handleUnsubscribeRequest(request);
    checkPageHeaders(neutral);
    assert.doesNotMatch(await neutral.text(), /<form|<script/);
  }
  assert.deepEqual(kv.writes, []);
  assert.deepEqual(JSON.parse(await kv.get(recordKey)), record);
  const body = new URLSearchParams({ token, confirm: '1' });
  const request = new Request(unsubscribeUrl, { method: 'POST', body });
  const result = await handleUnsubscribeRequest(request, env, assert.fail, later);
  checkPageHeaders(result);
  assert.match(await result.text(), /已退订 \/ Unsubscribed/);
  const inactive = JSON.parse(await kv.get(recordKey));
  assert.equal(inactive.active, false);
  assert.equal(inactive.unsubscribedAt, later.toISOString());
  assert.equal(await kv.get('subtok:v1:' + token), null);

  kv.writes.length = 0;
  const response = await handleSubscribeRequest(post(), env);
  assert.deepEqual(await response.json(), { ok: true, subscribed: true });
  const reactivated = JSON.parse(await kv.get(recordKey));
  assert.notEqual(reactivated.unsubToken, token);
  assert.equal(reactivated.unsubscribedAt, null);
  assert.deepEqual(kv.writes, [
    ['put', 'subtok:v1:' + reactivated.unsubToken],
    ['put', recordKey],
    ['delete', 'subtok:v1:' + token],
  ]);
  await kv.put('subtok:v1:' + token, record.emailHash);
  await handleUnsubscribeRequest(post({ token, confirm: true }, unsubscribeUrl), env);
  assert.equal(JSON.parse(await kv.get(recordKey)).active, true);
});

test('one-click accepts both form encodings and JSON requires explicit confirmation', async () => {
  const kv = createKv();
  const env = { SUBSCRIBERS_KV: kv };
  for (const mode of ['urlencoded', 'multipart', 'json']) {
    await handleSubscribeRequest(post(), env);
    const token = JSON.parse(await kv.get(recordKey)).unsubToken;
    const link = unsubscribeUrl + '?token=' + token.toUpperCase();
    const body = mode === 'multipart' ? new FormData() : new URLSearchParams();
    body.set('List-Unsubscribe', 'One-Click');
    const confirmed = () => post({ token, confirm: true }, unsubscribeUrl);
    const first = mode === 'json' ? confirmed() : new Request(link, { method: 'POST', body });
    for (const request of [first, confirmed()]) {
      const result = await handleUnsubscribeRequest(request, env);
      assert.equal(result.status, 200);
      assert.deepEqual(await result.json(), { ok: true, unsubscribed: true });
    }
    assert.equal(JSON.parse(await kv.get(recordKey)).active, false);
    assert.equal(await kv.get('subtok:v1:' + token), null);
  }
});

test('missing, invalid or oversized confirmations never deactivate a record', async () => {
  const kv = createKv();
  const env = { SUBSCRIBERS_KV: kv };
  await handleSubscribeRequest(post(), env);
  const token = JSON.parse(await kv.get(recordKey)).unsubToken;
  const link = unsubscribeUrl + '?token=' + token;
  const form = fields => new Request(link, { method: 'POST', body: new URLSearchParams(fields) });
  const click = { 'List-Unsubscribe': 'One-Click' };
  const multipart = new FormData();
  multipart.set('token', token);
  multipart.set('confirm', '1');
  kv.writes.length = 0;
  for (const request of [
    new Request(link, { method: 'POST' }),
    new Request(link, { method: 'POST', body: 'List-Unsubscribe=One-Click' }),
    new Request(unsubscribeUrl, { method: 'POST', body: new URLSearchParams(click) }),
    new Request(unsubscribeUrl, { method: 'POST', body: multipart }),
    form({ token }),
    form({ confirm: '1' }),
    form({ token, confirm: '0' }),
    form({ 'List-Unsubscribe': 'no' }),
    form({ ...click, padding: 'a'.repeat(4096) }),
    post({ token }, link),
    post({ token, confirm: 'true' }, link),
    post({ token: 'abc', confirm: true }, link),
    post({ token: [token], confirm: true }, link),
  ]) {
    assert.equal((await handleUnsubscribeRequest(request, env)).status, 400);
    if (request.body) assert.equal(request.bodyUsed, true);
  }
  assert.deepEqual(kv.writes, []);
  const encoded = new URLSearchParams({ ...click, padding: '' }).toString();
  const padding = 'a'.repeat(4096 - encoded.length);
  assert.equal((await handleUnsubscribeRequest(form({ ...click, padding }), env)).status, 200);
  assert.equal(JSON.parse(await kv.get(recordKey)).active, false);
});

test('export is invisible without a long secret and requires Bearer authorization', async () => {
  assert.equal((await handleSubscribeRequest(admin('csv'))).status, 404);
  const short = { SUBSCRIBERS_ADMIN_TOKEN: 'short' };
  assert.equal((await handleSubscribeRequest(admin('csv', 'short'), short)).status, 404);
  const env = { SUBSCRIBERS_ADMIN_TOKEN: adminToken };
  assert.equal((await handleSubscribeRequest(admin('csv', 'wrong'), env)).status, 401);
  assert.equal((await handleSubscribeRequest(new Request(endpoint), env)).status, 401);
  assert.equal((await handleSubscribeRequest(admin('other'), env)).status, 400);
});

test('paginated exports include active addresses with newest first and unique links', async () => {
  const kv = createKv();
  const env = { SUBSCRIBERS_KV: kv, SUBSCRIBERS_ADMIN_TOKEN: adminToken };
  await handleSubscribeRequest(post(), env);
  const token = JSON.parse(await kv.get(recordKey)).unsubToken;
  await handleUnsubscribeRequest(post({ token, confirm: true }, unsubscribeUrl), env);
  await handleSubscribeRequest(post({ email: 'old@example.org' }), env, assert.fail, now);
  await handleSubscribeRequest(post({ email: '+new@example.org' }), env, assert.fail, later);
  const json = await handleSubscribeRequest(admin('json'), env);
  assert.equal(json.status, 200);
  assert.equal(json.headers.get('cache-control'), 'no-store');
  const { count, subscribers } = await json.json();
  assert.equal(count, 2);
  assert.deepEqual(subscribers.map(row => row.email), ['+new@example.org', 'old@example.org']);
  const csv = await handleSubscribeRequest(admin('csv'), env);
  assert.equal(csv.status, 200);
  assert.equal(csv.headers.get('cache-control'), 'no-store');
  assert.equal(csv.headers.get('content-type'), 'text/csv; charset=utf-8');
  assert.equal(
    csv.headers.get('content-disposition'),
    'attachment; filename="3d-brain-subscribers.csv"',
  );
  const text = await csv.text();
  assert.ok(!text.includes(email) && !text.includes(token));
  assert.ok(text.includes("'+new@example.org"));
  assert.equal(text.trimEnd().split('\r\n').length, 3);
  for (const row of subscribers) {
    const url = new URL(row.unsubscribeUrl);
    assert.equal(url.origin + url.pathname, unsubscribeUrl);
    const hash = await kv.get('subtok:v1:' + url.searchParams.get('token'));
    assert.equal(hash, await hashEmail(row.email));
    assert.ok(text.includes(row.unsubscribeUrl));
  }
});

test('GitHub rejects public, ambiguous and failed checks before accessing files', async () => {
  for (const response of [
    Response.json({ private: false }),
    Response.json({ private: 'true' }),
    new Response(null, { status: 403 }),
    null,
  ]) {
    const urls = [];
    const result = await handleSubscribeRequest(post(), githubEnv, async url => {
      urls.push(url);
      if (!response) throw new Error('offline');
      return response;
    });
    assert.equal(result.status, 503);
    assert.deepEqual(urls, ['https://api.github.com/repos/example/private-list']);
  }
});

test('GitHub fails closed when a repository becomes public between read and write', async () => {
  let checks = 0;
  const methods = [];
  const result = await handleSubscribeRequest(post(), githubEnv, async (url, options) => {
    methods.push(options.method);
    if (url.endsWith('/subscribers.json')) return new Response(null, { status: 404 });
    checks++;
    return Response.json({ private: checks === 1 });
  });
  assert.equal(result.status, 503);
  assert.deepEqual(methods, ['GET', 'GET', 'GET']);
});

test('bulk export reads 1,001 records in 14 KV calls and follows opaque cursors', async () => {
  const kv = createKv();
  const env = { SUBSCRIBERS_KV: kv, SUBSCRIBERS_ADMIN_TOKEN: adminToken };
  for (let index = 0; index < 1001; index++) {
    kv.values.set('sub:v1:' + index, JSON.stringify({
      email: index + '@example.org',
      active: true,
      subscribedAt: now.toISOString(),
      unsubToken: index.toString(16).padStart(64, '0'),
      source: 'other',
      lang: 'en',
    }));
  }
  const list = kv.list;
  const batches = [];
  let listCalls = 0;
  kv.list = async options => {
    listCalls++;
    assert.ok(options.limit <= 500);
    return list(options);
  };
  kv.get = async keys => {
    if (!Array.isArray(keys)) {
      batches.push(1);
      return kv.values.get(keys);
    }
    batches.push(keys.length);
    return new Map(keys.map(key => [key, kv.values.get(key)]));
  };
  let cursor;
  const emails = new Set();
  do {
    const request = admin('json' + (cursor ? '&cursor=' + cursor : ''));
    const response = await handleSubscribeRequest(request, env);
    assert.equal(response.status, 200);
    const page = await response.json();
    assert.equal(page.count, page.nextCursor ? 500 : 1);
    for (const row of page.subscribers) emails.add(row.email);
    cursor = page.nextCursor;
  } while (cursor);
  assert.equal(emails.size, 1001);
  assert.deepEqual(batches, [...Array(10).fill(100), 1]);
  assert.equal(listCalls + batches.length, 14);

  const csv = await handleSubscribeRequest(admin('csv&limit=2'), env);
  assert.equal(csv.headers.get('x-next-cursor'), '2');
  assert.equal((await csv.text()).trimEnd().split('\r\n').length, 3);
  const last = await handleSubscribeRequest(admin('csv&cursor=1000&limit=9999'), env);
  assert.equal(last.headers.get('x-next-cursor'), null);
  assert.match(await last.text(), /1000@example\.org/);
  for (const limit of ['-1', '0', '1.5', 'no']) {
    assert.equal((await handleSubscribeRequest(admin('csv&limit=' + limit), env)).status, 400);
  }
});

test('GitHub needs a separate repository and a long encryption key before network I/O', () => {
  const shared = {
    ...githubEnv,
    SUBSCRIBERS_GITHUB_REPO: ' Example/Private-List ',
    FEEDBACK_GITHUB_REPO: ' EXAMPLE/private-list ',
  };
  assert.throws(() => subscriberStorage(shared, assert.fail), PrivateStorageRequiredError);
  for (const secret of [undefined, '', 'a'.repeat(23), ' '.repeat(24), 42]) {
    const env = { ...githubEnv, SUBSCRIBERS_ENCRYPTION_KEY: secret };
    assert.throws(() => subscriberStorage(env, assert.fail), UnconfiguredSubscriberStorage);
  }
});

function decodeCommit(content) {
  const text = Buffer.from(content, 'base64').toString();
  assert.ok(!text.includes(email));
  const envelope = JSON.parse(text);
  assert.deepEqual(Object.keys(envelope).sort(), ['alg', 'ciphertext', 'iv', 'version']);
  assert.equal(envelope.version, 2);
  assert.equal(envelope.alg, 'AES-256-GCM');
  const iv = Buffer.from(envelope.iv, 'base64');
  assert.equal(iv.length, 12);
  const bytes = Buffer.from(envelope.ciphertext, 'base64');
  const key = createHash('sha256').update(githubEnv.SUBSCRIBERS_ENCRYPTION_KEY).digest();
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(bytes.subarray(-16));
  const plaintext = Buffer.concat([decipher.update(bytes.subarray(0, -16)), decipher.final()]);
  return { iv: envelope.iv, data: JSON.parse(plaintext.toString()) };
}

for (const conflict of [409, 422]) {
  test('GitHub merges a create race, encrypts every write and retries ' + conflict, async () => {
    let file;
    let checked = false;
    const commits = [];
    const env = { ...githubEnv, SUBSCRIBERS_ADMIN_TOKEN: adminToken };
    const fetchImpl = async (url, options) => {
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Authorization, 'Bearer test-only');
      if (!url.endsWith('/contents/subscribers.json')) {
        checked = true;
        return Response.json({ private: true });
      }
      assert.equal(checked, true);
      checked = false;
      if (options.method === 'GET') {
        return file ? Response.json(file) : new Response(null, { status: 404 });
      }
      assert.equal(options.method, 'PUT');
      const { sha, content } = JSON.parse(options.body);
      assert.equal(sha, file?.sha);
      commits.push(decodeCommit(content));
      if (commits.length === 1) {
        const other = { active: false, note: '保留' };
        const concurrent = { version: 1, subscribers: { other } };
        const encoded = Buffer.from(JSON.stringify(concurrent)).toString('base64');
        file = { sha: 'latest', content: encoded.replace(/.{12}/g, '$&\r\n \t') };
        return new Response(null, { status: conflict });
      }
      file = { content, sha: 'version-' + commits.length };
      return Response.json({});
    };
    const response = await handleSubscribeRequest(post(), env, fetchImpl);
    assert.equal(response.status, 200);
    assert.equal(commits.length, 2);
    const data = commits[1].data;
    assert.equal(data.subscribers.other.note, '保留');
    const record = data.subscribers[await hashEmail(email)];
    assert.equal(record.email, email);
    const wrongKey = { ...env, SUBSCRIBERS_ENCRYPTION_KEY: 'x'.repeat(24) };
    assert.equal((await handleSubscribeRequest(post(), wrongKey, fetchImpl)).status, 503);
    assert.equal(commits.length, 2);
    const request = post({ token: record.unsubToken, confirm: true }, unsubscribeUrl);
    assert.equal((await handleUnsubscribeRequest(request, env, fetchImpl)).status, 200);
    assert.equal(new Set(commits.map(commit => commit.iv)).size, 3);
    const result = await handleSubscribeRequest(admin('json'), env, fetchImpl);
    assert.equal((await result.json()).count, 0);
  });
}

test('GitHub stops after a failed create without SHA or a non-create 422', async () => {
  for (const existing of [true, false]) {
    let reads = 0;
    let writes = 0;
    const fetchImpl = async (url, options) => {
      if (!url.endsWith('subscribers.json')) return Response.json({ private: true });
      if (options.method === 'PUT') {
        writes++;
        return new Response(null, { status: 422 });
      }
      reads++;
      if (!existing) return new Response(null, { status: 404 });
      const content = Buffer.from('{"version":1,"subscribers":{}}').toString('base64');
      return Response.json({ sha: 'existing', content });
    };
    assert.equal((await handleSubscribeRequest(post(), githubEnv, fetchImpl)).status, 503);
    assert.equal(writes, 1);
    assert.equal(reads, existing ? 1 : 2);
  }
});

test('GitHub rechecks privacy and reads large encrypted files through raw blobs', async () => {
  const env = { ...githubEnv, SUBSCRIBERS_ADMIN_TOKEN: adminToken };
  const legacy = {
    version: 1,
    subscribers: { other: { active: false, note: 'x'.repeat(1024 * 1024) } },
  };
  let raw = JSON.stringify(legacy);
  const calls = [];
  const fetchImpl = async (url, options) => {
    if (url.endsWith('/git/blobs/abc123')) {
      assert.equal(options.headers.Accept, 'application/vnd.github.raw+json');
      calls.push('blob');
      return new Response(raw);
    }
    if (!url.endsWith('subscribers.json')) {
      calls.push('privacy');
      return Response.json({ private: true });
    }
    if (options.method === 'PUT') {
      calls.push('write');
      raw = Buffer.from(JSON.parse(options.body).content, 'base64').toString();
      return Response.json({});
    }
    calls.push('metadata');
    return Response.json({ sha: 'abc123', content: '' });
  };
  assert.equal((await handleSubscribeRequest(post(), env, fetchImpl)).status, 200);
  assert.equal(JSON.parse(raw).version, 2);
  assert.ok(raw.length > 1024 * 1024 && !raw.includes(email));
  assert.deepEqual(calls, ['privacy', 'metadata', 'privacy', 'blob', 'privacy', 'write']);
  calls.length = 0;
  const page = await handleSubscribeRequest(admin('json'), env, fetchImpl);
  assert.equal((await page.json()).subscribers[0].email, email);
  assert.deepEqual(calls, ['privacy', 'metadata', 'privacy', 'blob']);
});

test('browser flags persist without an email and tolerate restricted storage', () => {
  const items = new Map();
  const storage = {
    getItem: key => items.get(key),
    setItem: (key, value) => items.set(key, value),
  };
  markDismissed(storage);
  assert.deepEqual(getSubscribeState(storage), { subscribed: false, dismissed: true });
  markSubscribed(storage);
  assert.equal(getSubscribeState(storage).subscribed, true);
  assert.deepEqual([...items.values()], ['1', '1']);
  const denied = () => {
    throw new Error('Restricted storage');
  };
  const restricted = { getItem: denied, setItem: denied };
  markSubscribed(restricted);
  markDismissed(restricted);
  assert.deepEqual(getSubscribeState(restricted), { subscribed: false, dismissed: false });
});

test('first dismissal expires after exactly 30 days and second dismissal is permanent', () => {
  const items = new Map();
  const storage = {
    getItem: key => items.get(key),
    setItem: (key, value) => items.set(key, value),
  };
  const start = now.getTime();
  const expiry = start + 30 * 86400000;
  recordPromptDismiss(storage, start);
  assert.equal(items.get('3d-brain-mail-snooze-until-v1'), String(expiry));
  assert.equal(items.get('3d-brain-mail-dismiss-count-v1'), '1');
  assert.deepEqual(getSubscribeState(storage, expiry - 1), {
    subscribed: false,
    dismissed: false,
    snoozed: true,
    snoozeUntil: expiry,
    dismissCount: 1,
  });
  assert.equal(getSubscribeState(storage, expiry).snoozed, false);
  recordPromptDismiss(storage, expiry);
  assert.equal(items.get('3d-brain-mail-dismissed-v1'), '1');
  assert.equal(getSubscribeState(storage, expiry + SNOOZE_DURATION_MS).dismissed, true);
  assert.equal(getSubscribeState(storage, expiry).dismissCount, 2);
});

function createDwellFixture(options = {}) {
  const windowObj = new EventTarget();
  const documentObj = new EventTarget();
  documentObj.visibilityState = 'visible';
  let clock = 0;
  let pendingTimer = null;
  const triggers = [];
  const controller = createSubscribeDwellController({
    windowObj,
    documentObj,
    now: () => clock,
    setTimeoutFn(callback, delay) {
      assert.equal(pendingTimer, null, 'only one timer should be scheduled');
      pendingTimer = { callback, due: clock + delay };
      return pendingTimer;
    },
    clearTimeoutFn(timer) {
      if (timer === pendingTimer) pendingTimer = null;
    },
    onTrigger() {
      triggers.push(clock);
      return true;
    },
    ...options,
  });
  function advance(milliseconds) {
    const end = clock + milliseconds;
    while (pendingTimer && pendingTimer.due <= end) {
      const { callback, due } = pendingTimer;
      pendingTimer = null;
      clock = due;
      callback();
    }
    clock = end;
  }
  function visibility(state) {
    documentObj.visibilityState = state;
    documentObj.dispatchEvent(new Event('visibilitychange'));
  }
  function activity(type, pointerId = 1) {
    windowObj.dispatchEvent(Object.assign(new Event(type), { pointerId }));
  }
  controller.start();
  return {
    controller,
    triggers,
    advance,
    visibility,
    activity,
    hasTimer: () => !!pendingTimer,
    listenerCount: type => getEventListeners(windowObj, type).length,
  };
}

test('dwell counts 10s of reading plus 5s after a minute in the background', () => {
  const dwell = createDwellFixture();
  dwell.advance(10000);
  dwell.visibility('hidden');
  dwell.advance(60000);
  assert.equal(dwell.controller.getState().elapsedMs, 10000);
  dwell.visibility('visible');
  dwell.advance(4999);
  assert.deepEqual(dwell.triggers, []);
  dwell.advance(1);
  assert.deepEqual(dwell.triggers, [75000]);
  dwell.activity('blur');
  dwell.activity('focus');
  dwell.visibility('visible');
  dwell.controller.start();
  dwell.advance(60000);
  assert.equal(dwell.controller.getState().phase, 'triggered');
  assert.equal(dwell.listenerCount('pointerdown'), 0);
  assert.equal(dwell.hasTimer(), false);
  assert.deepEqual(dwell.triggers, [75000]);
});

test('window blur pauses dwell, clears lost pointers and requires focus to resume', () => {
  const dwell = createDwellFixture();
  dwell.advance(10000);
  dwell.activity('pointerdown');
  dwell.activity('blur');
  dwell.visibility('visible');
  dwell.advance(30000);
  assert.equal(dwell.controller.getState().activePointers, 0);
  assert.equal(dwell.controller.getState().elapsedMs, 10000);
  dwell.activity('focus');
  dwell.advance(5000);
  assert.deepEqual(dwell.triggers, [45000]);
});

test('dwell waits for all drag pointers and 1.5 seconds of calm after the last action', () => {
  const dwell = createDwellFixture();
  dwell.advance(14000);
  dwell.activity('pointerdown', 1);
  dwell.activity('pointerdown', 2);
  dwell.advance(3000);
  dwell.activity('pointercancel', 2);
  dwell.advance(2000);
  assert.equal(dwell.controller.getState().phase, 'pending');
  assert.equal(dwell.controller.getState().activePointers, 1);
  dwell.activity('pointerup', 1);
  dwell.advance(1400);
  dwell.activity('wheel');
  dwell.advance(1400);
  dwell.activity('keydown');
  dwell.advance(1499);
  assert.deepEqual(dwell.triggers, []);
  dwell.advance(1);
  assert.deepEqual(dwell.triggers, [23300]);
});

test('a busy overlay delays the invitation until it closes without further input', () => {
  let busy = true;
  const dwell = createDwellFixture({ isBusy: () => busy });
  dwell.advance(20000);
  assert.deepEqual(dwell.triggers, []);
  busy = false;
  dwell.advance(500);
  assert.deepEqual(dwell.triggers, [20500]);
});

test('manual or download cancellation stops both counting and pending timers permanently', () => {
  for (const elapsed of [10000, 16000]) {
    let busy = true;
    const dwell = createDwellFixture({ isBusy: () => busy });
    dwell.advance(elapsed);
    dwell.controller.cancel();
    busy = false;
    dwell.controller.start();
    dwell.visibility('visible');
    dwell.activity('focus');
    dwell.advance(90000);
    assert.equal(dwell.hasTimer(), false);
    assert.equal(dwell.listenerCount('wheel'), 0);
    assert.deepEqual(dwell.triggers, []);
    assert.equal(dwell.controller.getState().phase, 'cancelled');
  }
});

test('submission sends only the expected fields and reports localized errors', async () => {
  const result = await submitEmailSubscription({
    email: email.toUpperCase(),
    source: 'studio_export',
    lang: 'en',
    endpoint: '../api/subscribe',
    fetchImpl: async (url, options) => {
      assert.equal(url, '../api/subscribe');
      assert.equal(options.method, 'POST');
      assert.equal(options.redirect, 'error');
      assert.deepEqual(JSON.parse(options.body), {
        email, source: 'studio_export', lang: 'en', website: '',
      });
      return Response.json({ ok: true, subscribed: true });
    },
  });
  assert.equal(result.ok, true);
  for (const [status, pattern] of [[400, /邮箱/], [503, /暂不可用/], [200, /暂不可用/]]) {
    const fetchImpl = async () => new Response('not json', { status });
    const failure = await submitEmailSubscription({ email, fetchImpl });
    assert.equal(failure.ok, false);
    assert.match(failure.message, pattern);
  }
  const fetchImpl = async () => {
    throw new TypeError('Network unavailable');
  };
  const offline = await submitEmailSubscription({ email, lang: 'en', fetchImpl });
  assert.match(offline.message, /network/);
});

function relativeLuminance(channels) {
  const [red, green, blue] = channels.map(channel => {
    const value = channel / 255;
    if (value <= 0.04045) return value / 12.92;
    return ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

test('all five subscription button presets meet AA on light and AAA on dark', async () => {
  const css = await readFile('src/styles.css', 'utf8');
  const lightRule = css.split('#subscribeSubmitBtn {')[1];
  assert.match(lightRule, /background: var\(--accent-ink\);\s*color: #ffffff/);
  const darkRule = css.split('html[data-canvas-tone="dark"] #subscribeSubmitBtn')[1];
  assert.match(darkRule, /^\s*\{\s*background: var\(--accent-dark-ink\);\s*color: #151a1d/);
  function luminance(hex) {
    return relativeLuminance(hex.slice(1).match(/../g).map(pair => parseInt(pair, 16)));
  }
  assert.equal(Object.keys(ACCENT_PRESETS).length, 5);
  for (const preset of Object.values(ACCENT_PRESETS)) {
    const light = (luminance('#ffffff') + 0.05) / (luminance(preset.ink) + 0.05);
    const dark = (luminance(preset.darkInk) + 0.05) / (luminance('#151a1d') + 0.05);
    assert.ok(light >= 4.5, preset.id + ' light contrast ' + light);
    assert.ok(dark >= 7, preset.id + ' dark contrast ' + dark);
  }
});

test('envelope icons retain 4.5:1 contrast on the dark button across all accents', () => {
  // The lightest stop of the dark porcelain gradient is 14% white over #262e38.
  const background = [38, 46, 56].map(channel => channel * 0.86 + 255 * 0.14);
  for (const preset of Object.values(ACCENT_PRESETS)) {
    const color = preset.darkInk.slice(1).match(/../g).map(hex => parseInt(hex, 16));
    const ratio = (relativeLuminance(color) + 0.05) / (relativeLuminance(background) + 0.05);
    assert.ok(ratio >= 4.5, preset.id + ' contrast ' + ratio);
  }
});

test('download cards share porcelain surfaces and inherit the dark menu palette', async () => {
  const [appCss, workbenchCss] = await Promise.all([
    readFile('src/styles.css', 'utf8'),
    readFile('src/taste-workbench.css', 'utf8'),
  ]);
  const layout = workbenchCss.match(/^\.download-menu-item\s*\{([^}]+)\}/m)?.[1];
  assert.ok(layout, 'downloads card layout');

  const porcelain = workbenchCss.match(/^\.download-menu-item,[^{}]*\{([^}]+)\}/m)?.[1];
  assert.ok(porcelain, 'shared porcelain rule for download cards');
  assert.doesNotMatch(`${layout}\n${porcelain}`, /\bbackground(?:-color)?:\s*white\b/i);
  assert.match(porcelain, /background-color:\s*var\(--tactile-bg-color\)/);
  assert.match(porcelain, /background-image:\s*var\(--tactile-bg\)/);
  assert.match(porcelain, /box-shadow:\s*var\(--tactile-shadow\)/);

  const darkMenuSelector = /html\[data-canvas-tone="dark"\]\s+:is\([^)]*#downloadsMenu[^)]*\)/;
  const darkMenuStart = appCss.match(darkMenuSelector)?.index;
  assert.notEqual(darkMenuStart, undefined, 'dark palette selector includes the downloads menu');
  const darkPalette = appCss.slice(darkMenuStart).split('}', 1)[0];
  for (const token of ['text', 'muted', 'border', 'control']) {
    assert.match(darkPalette, new RegExp(`--${token}:\\s*[^;]+;`));
  }
  assert.match(darkPalette, /--accent-ink:\s*var\(--accent-dark-ink\)/);
});

const browserPath = [
  chromium.executablePath(),
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find(path => existsSync(path));

test('prompt clears the compass and mobile sheets', { skip: !browserPath }, async t => {
  const browser = await chromium.launch({ executablePath: browserPath, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  const template = await readFile('templates/app.html', 'utf8');
  const bar = template.match(/<aside id="subscribePromptBar"[\s\S]*?<\/aside>/)[0];
  await page.setContent(
    '<div class="spatial-app">' +
      '<div class="orientation-gizmo"></div>' +
      '<aside class="floating-card" data-expanded="true" hidden></aside>' +
      '<aside class="inspector floating-drawer" hidden></aside>' +
    '</div>' + bar,
  );
  await page.addStyleTag({ path: 'src/styles.css' });
  await page.addStyleTag({ path: 'src/taste-workbench.css' });
  await page.evaluate(strings => {
    document.querySelector('#subscribePromptBar').hidden = false;
    document.querySelector('[data-subscribe-intro]').textContent = strings.subscribeDownload;
    document.querySelector('#subscribeStatus').textContent = strings.subscribeUnavailable;
    document.querySelector('.floating-card').style.height = '76dvh';
  }, MAIL_STRINGS.en);
  for (const [width, height] of [[1280, 720], [390, 844], [320, 568], [640, 360]]) {
    await page.setViewportSize({ width, height });
    for (const selector of ['none', '.floating-card', '.floating-drawer']) {
      await page.evaluate(active => {
        for (const sheet of document.querySelectorAll('.floating-card, .floating-drawer')) {
          sheet.hidden = !sheet.matches(active);
        }
      }, selector);
      const prompt = await page.locator('#subscribePromptBar').boundingBox();
      assert.ok(prompt.y >= 64 && prompt.height > 0);
      for (const hud of ['.orientation-gizmo', '.floating-card', '.floating-drawer']) {
        const box = await page.locator(hud).boundingBox();
        if (!box) continue;
        const clear = prompt.x + prompt.width <= box.x || prompt.x >= box.x + box.width
          || prompt.y + prompt.height <= box.y || prompt.y >= box.y + box.height;
        assert.ok(clear, width + 'px ' + hud + ' ' + JSON.stringify({ prompt, box }));
      }
    }
  }
});

async function openPromptPage(t, options = {}) {
  const browser = await chromium.launch({ executablePath: browserPath, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce', hasTouch: true, ...options });
  const template = await readFile('templates/app.html', 'utf8');
  const bar = template.match(/<aside id="subscribePromptBar"[\s\S]*?<\/aside>/)[0];
  const downloads = template.match(/<div id="downloadsMenu"[\s\S]*?\n<\/div>/)[0];
  const help = template.match(/<dialog id="helpDialog"[\s\S]*?<\/dialog>/)[0];
  const html = `<!doctype html>
    <meta charset="utf-8">
    <div class="spatial-app">
      <div class="orientation-gizmo"></div>
      <aside class="floating-card" data-expanded="true" hidden></aside>
      <aside class="inspector floating-drawer" hidden></aside>
      <div id="networkDockStrip" hidden></div>
      <div id="mobileMoreMenu" hidden></div>
      <button id="originalFocus">Canvas controls</button>
    </div>
    ${downloads}
    ${help}
    ${bar}`;
  await page.route('**/*', route => route.abort());
  await page.route(origin + '/', route => route.fulfill({ contentType: 'text/html', body: html }));
  const modules = ['src/hosting.js', 'src/i18n.js', 'src/subscribe-prompt.js', 'lib/subscribers.js'];
  for (const path of modules) {
    await page.route(origin + '/' + path, route => route.fulfill({
      contentType: 'text/javascript',
      path,
    }));
  }
  await page.goto(origin);
  await page.addStyleTag({ path: 'src/styles.css' });
  await page.addStyleTag({ path: 'src/taste-workbench.css' });
  await page.evaluate(async () => {
    const { initSubscribePrompt } = await import('/src/subscribe-prompt.js');
    const { applyStaticI18n } = await import('/src/i18n.js');
    const bar = document.querySelector('#subscribePromptBar');
    window.mailPrompt = initSubscribePrompt({
      bar,
      getLanguage: () => document.documentElement.lang === 'en' ? 'en' : 'zh',
      onToast: message => {
        window.toastMessage = message;
      },
    });
    window.translatePrompt = language => {
      applyStaticI18n(document, language);
      window.mailPrompt.refresh();
    };
    window.translatePrompt('zh');
    document.querySelector('#originalFocus').focus();
  });
  return page;
}

function inspectButton(button) {
  for (const animation of button.getAnimations({ subtree: true })) animation.finish();
  const style = getComputedStyle(button);
  const matrix = new DOMMatrixReadOnly(style.transform);
  const chevron = button.querySelector('.subscribe-chevron');
  const envelope = button.querySelector('.subscribe-envelope');
  return {
    border: style.borderTopWidth,
    borderColor: style.borderTopColor,
    radius: style.borderRadius,
    background: style.backgroundColor,
    gradient: style.backgroundImage,
    shadow: style.boxShadow,
    offset: matrix.m42,
    scale: matrix.a,
    chevronOffset: chevron ? new DOMMatrixReadOnly(getComputedStyle(chevron).transform).m41 : 0,
    envelopeColor: envelope ? getComputedStyle(envelope).color : null,
    iconWidths: [...button.querySelectorAll('svg')].map(icon => icon.getBoundingClientRect().width),
    overflow: button.scrollWidth - button.clientWidth,
  };
}

async function checkButtonFeedback(page, button, { isDownload = false } = {}) {
  await page.mouse.move(0, 0);
  const rest = await button.evaluate(inspectButton);
  assert.equal(rest.border, '1px');
  assert.notEqual(rest.borderColor, 'rgba(0, 0, 0, 0)');
  assert.notEqual(rest.background, 'rgba(0, 0, 0, 0)');
  assert.match(rest.gradient, /linear-gradient/);
  assert.notEqual(rest.shadow, 'none');
  assert.equal(rest.overflow, 0);
  assert.equal(rest.radius, isDownload ? '10px' : '999px');
  await button.hover();
  const hover = await button.evaluate(inspectButton);
  assert.equal(hover.offset, -0.75);
  assert.notEqual(hover.borderColor, rest.borderColor);
  assert.notEqual(hover.shadow, rest.shadow);
  if (isDownload) assert.equal(hover.chevronOffset, 2);
  await page.mouse.down();
  const press = await button.evaluate(inspectButton);
  assert.equal(press.offset, 1.25);
  assert.equal(press.scale, 0.986);
  assert.notEqual(press.shadow, hover.shadow);
  await page.mouse.move(0, 0);
  await page.mouse.up();
  return rest;
}

test('both manual entries keep their icons and porcelain feedback after language changes', {
  skip: !browserPath,
}, async t => {
  const page = await openPromptPage(t, { hasTouch: false, reducedMotion: 'no-preference' });
  const downloads = page.locator('#downloadsMenu');
  const help = page.locator('#helpDialog');
  const downloadButton = downloads.locator('#downloadsSubscribeBtn');
  const helpButton = help.locator('#helpSubscribeBtn');
  // In the full app the toolbar anchor sets the popover position on opening.
  await downloads.evaluate(menu => {
    menu.style.top = '68px';
    menu.style.right = '18px';
  });
  for (const button of [downloadButton, helpButton]) {
    assert.equal(await button.getAttribute('data-i18n'), null);
    assert.ok(await button.evaluate(element => element.hidden));
    await button.evaluate(element => {
      element.hidden = false;
    });
  }
  for (const theme of ['light', 'dark']) {
    await page.evaluate(tone => {
      document.documentElement.dataset.canvasTone = tone;
    }, theme);
    const iconColor = theme === 'dark' ? 'rgb(158, 192, 255)' : 'rgb(36, 77, 199)';
    for (const language of ['zh', 'en', 'zh']) {
      await page.evaluate(lang => window.translatePrompt(lang), language);
      const strings = MAIL_STRINGS[language];
      await downloads.evaluate(menu => menu.showPopover());
      assert.equal(await downloadButton.locator('strong').innerText(), strings.subscribeMenu);
      const description = downloadButton.locator('.download-menu-desc');
      assert.equal(await description.innerText(), strings.subscribeMenuDesc);
      const row = await checkButtonFeedback(page, downloadButton, { isDownload: true });
      assert.deepEqual(row.iconWidths, [20, 16]);
      assert.equal(row.envelopeColor, iconColor);
      await downloads.evaluate(menu => menu.hidePopover());
      await help.evaluate(dialog => dialog.showModal());
      assert.equal(await helpButton.locator('span').innerText(), strings.subscribeHelp);
      const pill = await checkButtonFeedback(page, helpButton);
      assert.deepEqual(pill.iconWidths, [14]);
      assert.equal(pill.envelopeColor, iconColor);
      assert.equal(pill.background, row.background);
      await help.evaluate(dialog => dialog.close());
    }
    await page.evaluate(() => window.mailPrompt.openManual('help_dialog'));
    await checkButtonFeedback(page, page.locator('.subscribe-snooze-btn'));
    await page.locator('.subscribe-snooze-btn').click();
    assert.ok(await page.locator('#subscribePromptBar').isHidden());
  }
});

test('dwell opens the form directly and respects focus, overlay priority and cooldown', {
  skip: !browserPath,
}, async t => {
  const page = await openPromptPage(t);
  await page.clock.setFixedTime(now);
  const bar = page.locator('#subscribePromptBar');
  const openDwell = () => page.evaluate(() => window.mailPrompt.openAuto('dwell_15s'));
  assert.equal(await openDwell(), true);
  assert.equal(await bar.getAttribute('data-stage'), 'expanded');
  assert.ok(await bar.locator('#subscribeEmailInput').isVisible());
  assert.ok(await bar.locator('[data-subscribe-points]').isVisible());
  assert.equal(await page.evaluate(() => document.activeElement.id), 'originalFocus');
  await page.locator('.floating-card').evaluate(card => {
    card.hidden = false;
  });
  await page.keyboard.press('Escape');
  assert.ok(await bar.isVisible());
  await page.evaluate(() => {
    document.querySelector('.floating-card').hidden = true;
    document.querySelector('#mobileMoreMenu').hidden = false;
  });
  await page.keyboard.press('Escape');
  assert.ok(await bar.isVisible());
  await page.evaluate(() => {
    document.querySelector('#mobileMoreMenu').hidden = true;
  });
  await page.keyboard.press('Escape');
  assert.ok(await bar.isHidden());
  await page.clock.setFixedTime(now.getTime() + SNOOZE_DURATION_MS - 1);
  assert.equal(await openDwell(), false);
  await page.clock.setFixedTime(now.getTime() + SNOOZE_DURATION_MS);
  assert.equal(await openDwell(), true);
  await bar.locator('.subscribe-close-btn').click();
  await page.clock.setFixedTime(now.getTime() + 2 * SNOOZE_DURATION_MS);
  assert.equal(await openDwell(), false);
  assert.equal(await page.evaluate(() => window.mailPrompt.openManual('help_dialog')), true);
  assert.equal(await bar.getAttribute('data-stage'), 'expanded');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'subscribeEmailInput');
  await bar.locator('.subscribe-snooze-btn').click();
  assert.ok(await bar.isHidden());
});

test('submitting the dwell form preserves its source and suppresses future auto offers', {
  skip: !browserPath,
}, async t => {
  const page = await openPromptPage(t);
  let payload;
  await page.route(endpoint, route => {
    payload = route.request().postDataJSON();
    return route.fulfill({ json: { ok: true, subscribed: true } });
  });
  await page.evaluate(() => window.mailPrompt.openAuto('dwell_15s'));
  await page.locator('#subscribeEmailInput').fill(email);
  await page.locator('#subscribeSubmitBtn').click();
  await page.locator('#subscribePromptBar').waitFor({ state: 'hidden' });
  assert.equal(payload.source, 'dwell_15s');
  assert.equal(await page.evaluate(() => window.toastMessage), MAIL_STRINGS.zh.subscribeSuccess);
  const flag = await page.evaluate(() => localStorage.getItem('3d-brain-mail-subscribed-v1'));
  assert.equal(flag, '1');
  assert.equal(await page.evaluate(() => window.mailPrompt.openAuto('pwa_install')), false);
  assert.equal(await page.evaluate(() => window.mailPrompt.openManual('downloads_menu')), true);
});

test('contextual offers go directly to the form and retain their own introduction', {
  skip: !browserPath,
}, async t => {
  const page = await openPromptPage(t);
  const bar = page.locator('#subscribePromptBar');
  let currentTime = now.getTime();
  for (const [source, key] of [
    ['pwa_install', 'subscribeInstall'],
    ['zotero_download', 'subscribeDownload'],
    ['studio_export', 'subscribeExport'],
  ]) {
    await page.clock.setFixedTime(currentTime);
    await page.evaluate(trigger => {
      window.translatePrompt('en');
      document.querySelector('#originalFocus').focus();
      window.mailPrompt.openAuto(trigger);
    }, source);
    assert.equal(await bar.getAttribute('data-stage'), 'expanded');
    assert.ok(await bar.locator('[data-subscribe-points]').isHidden());
    const intro = bar.locator('[data-subscribe-intro]');
    assert.ok(await intro.isVisible());
    assert.equal(await intro.textContent(), MAIL_STRINGS.en[key]);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'originalFocus');
    await bar.locator('.subscribe-close-btn').click();
    await page.evaluate(() => localStorage.clear());
    currentTime += SNOOZE_DURATION_MS;
  }
});

function inspectPromptLayout() {
  const bar = document.querySelector('#subscribePromptBar');
  const rect = bar.getBoundingClientRect();
  const obstacles = document.querySelectorAll(
    '.orientation-gizmo, .floating-card, .floating-drawer',
  );
  const collisions = [];
  for (const element of obstacles) {
    if (element.hidden) continue;
    const box = element.getBoundingClientRect();
    const clear = rect.right <= box.left || rect.left >= box.right
      || rect.bottom <= box.top || rect.top >= box.bottom;
    if (!clear) collisions.push(element.className);
  }
  const hitTargets = [];
  for (const button of bar.querySelectorAll('button, input[type="email"]')) {
    const box = button.getBoundingClientRect();
    if (!box.width) continue;
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    if (button.contains(hit)) hitTargets.push(button.id || button.className);
  }
  const closeBox = bar.querySelector('.subscribe-close-btn').getBoundingClientRect();
  const foot = bar.querySelector('.subscribe-foot');
  return {
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
    left: rect.left,
    overflow: bar.scrollWidth - bar.clientWidth,
    footOverflow: foot.scrollWidth - foot.clientWidth,
    closeSize: Math.min(closeBox.width, closeBox.height),
    collisions,
    hitTargets,
  };
}

function showPromptWithSheet({ selector, error }) {
  const card = document.querySelector('.floating-card');
  card.style.height = innerHeight < 420 ? '38dvh' : '60dvh';
  if (innerHeight >= 720) card.style.height = '76dvh';
  const panels = document.querySelectorAll('.floating-card, .floating-drawer, #networkDockStrip');
  for (const panel of panels) panel.hidden = !panel.matches(selector);
  document.querySelector('#subscribeStatus').textContent = error;
  document.querySelector('#subscribePromptBar').scrollTop = 0;
}

test('direct card clears the HUD and accepts taps in both languages with and without errors', {
  skip: !browserPath,
}, async t => {
  const page = await openPromptPage(t);
  const viewports = [[1280, 720], [1024, 768], [390, 844], [320, 568], [640, 360]];
  const snooze = page.locator('.subscribe-snooze-btn');
  await page.evaluate(() => window.mailPrompt.openAuto('dwell_15s'));
  for (const [width, height] of viewports) {
    await page.setViewportSize({ width, height });
    const sheets = ['none', '.floating-card', '.floating-drawer', '#networkDockStrip'];
    if (width > 760) sheets.push('.floating-card, .floating-drawer');
    for (const language of ['zh', 'en']) {
      await page.evaluate(lang => window.translatePrompt(lang), language);
      const label = language === 'en' ? 'No, thanks' : '不用了，谢谢';
      assert.equal(await snooze.textContent(), label);
      assert.ok(await snooze.isVisible());
      for (const selector of sheets) {
        for (const error of ['', MAIL_STRINGS[language].subscribeUnavailable]) {
          await page.evaluate(showPromptWithSheet, { selector, error });
          const layout = await page.evaluate(inspectPromptLayout);
          const context = [width, height, language, selector, error].join(' ');
          const detail = context + ' ' + JSON.stringify(layout);
          assert.ok(layout.top >= 64 && layout.bottom <= height, detail);
          assert.ok(layout.left >= 0 && layout.right <= width, detail);
          if (width > 760) {
            assert.equal(layout.top, width > 1160 ? 68 : 106, detail);
            const inset = selector.includes('.floating-drawer') ? 332 : 18;
            assert.equal(layout.right, width - inset, detail);
          }
          assert.ok(layout.closeSize >= 40, detail);
          assert.equal(layout.overflow, 0, detail);
          assert.equal(layout.footOverflow, 0, detail);
          assert.deepEqual(layout.collisions, [], detail);
          assert.ok(layout.hitTargets.includes('subscribe-close-btn'), detail);
          assert.ok(layout.hitTargets.includes('subscribeEmailInput'), detail);
          assert.ok(layout.hitTargets.includes('subscribeSubmitBtn'), detail);
          // Short landscape sheets intentionally keep the footer inside the scrollable card.
          await snooze.scrollIntoViewIfNeeded();
          const footer = await page.evaluate(inspectPromptLayout);
          assert.ok(footer.hitTargets.includes('subscribe-snooze-btn'), detail);
        }
      }
    }
  }
});

test('export CLI enforces HTTPS and follows local cursors without proxy routing', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'mail-export-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const output = join(directory, 'list.csv');
  const requests = [];
  const server = createServer((request, response) => {
    requests.push({ url: request.url, authorization: request.headers.authorization });
    const url = new URL(request.url, origin);
    const cursor = url.searchParams.get('cursor');
    if (!cursor) response.setHeader('X-Next-Cursor', 'abc+/=');
    const row = cursor ? 'two@example.org' : 'one@example.org';
    response.end('email,subscribedAt,source,lang,unsubscribeUrl\r\n' + row + ',,,,\r\n');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const localUrl = 'http://localhost:' + server.address().port + '/api/subscribe?export=csv';
  const proxy = 'http://127.0.0.1:1';
  const env = {
    ...process.env,
    SUBSCRIBERS_ADMIN_TOKEN: adminToken,
    HTTP_PROXY: proxy,
    HTTPS_PROXY: proxy,
    http_proxy: proxy,
    https_proxy: proxy,
    NO_PROXY: '',
    no_proxy: '',
    NODE_USE_ENV_PROXY: '1',
  };
  const run = (url, ...flags) => promisify(execFile)(process.execPath, [
    'scripts/export-subscribers.mjs', '--url', url, '--out', output, ...flags,
  ], { env, timeout: 10000 });
  const allow = '--allow-insecure-local';
  for (const url of [localUrl, 'http://127.0.0.1', 'http://[::1]']) {
    await assert.rejects(run(url), /请使用 HTTPS/);
  }
  for (const url of ['http://example.org', 'http://localhost.example', 'ftp://localhost',
    'http://127.1', 'http://localhost@example.org']) {
    await assert.rejects(run(url, allow), /请使用 HTTPS/);
  }
  assert.equal(requests.length, 0);
  const { stdout } = await run(localUrl, allow);
  assert.match(stdout, /已导出 2 个有效订阅/);
  assert.ok(!stdout.includes(adminToken));
  assert.equal(requests.length, 2);
  assert.ok(requests.every(request => request.authorization === 'Bearer ' + adminToken));
  const second = new URL(requests[1].url, origin);
  assert.equal(second.searchParams.get('cursor'), 'abc+/=');
  assert.equal(second.searchParams.get('export'), 'csv');
  const csv = await readFile(output, 'utf8');
  assert.deepEqual(csv.trimEnd().split('\r\n'), [
    'email,subscribedAt,source,lang,unsubscribeUrl',
    'one@example.org,,,,',
    'two@example.org,,,,',
  ]);
});

function createPromptFixture(id) {
  const dismiss = new EventTarget();
  const input = {
    value: '',
    focus() {
      this.focused = true;
    },
  };
  const submit = { disabled: false };
  const status = {};
  const intro = {};
  const form = {
    elements: { email: input, website: { value: '' } },
    querySelector: () => submit,
    addEventListener(type, handler) {
      assert.equal(type, 'submit');
      this.submit = () => handler(new Event('submit', { cancelable: true }));
    },
    reset() {
      input.value = '';
    },
  };
  const elements = {
    form,
    '[role="status"]': status,
    '[data-subscribe-intro]': intro,
    '[data-subscribe-dismiss]': dismiss,
  };
  const bar = { id, hidden: true, querySelector: selector => elements[selector] };
  return { bar, input, form, status, intro, dismiss };
}

test('GitHub Pages suppresses subscription prompts and direct submissions', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', {
    value: new URL('https://sonia1maslova.github.io/3D-brain/'),
    configurable: true,
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'location', previous);
    else delete globalThis.location;
  });
  const { bar } = createPromptFixture('subscribePromptBar');
  const prompt = initSubscribePrompt({ bar });
  assert.equal(prompt.openManual('help_dialog'), false);
  assert.equal(prompt.openAuto('dwell_15s'), false);
  assert.equal(bar.hidden, true);
  const fetchImpl = t.mock.fn();
  const result = await submitEmailSubscription({ email, fetchImpl });
  assert.equal(result.ok, false);
  assert.equal(fetchImpl.mock.callCount(), 0);
});

test('both prompts defer for dialogs, translate feedback, capture Esc and reopen', async t => {
  const saved = new Map();
  const install = (key, value) => {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true });
  };
  t.after(() => {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  install('location', new URL(origin));
  install('fetch', async () => Response.json({ ok: true, subscribed: true }));
  for (const id of ['subscribePromptBar', 'studioSubscribeBar']) {
    const items = new Map();
    install('localStorage', {
      getItem: key => items.get(key),
      setItem: (key, value) => items.set(key, value),
    });
    let dialog = new EventTarget();
    const listeners = new Set();
    install('document', {
      querySelector: () => dialog,
      addEventListener(type, listener, capture) {
        assert.equal(type, 'keydown');
        assert.equal(capture, true);
        listeners.add(listener);
      },
      removeEventListener(type, listener, capture) {
        assert.equal(type, 'keydown');
        assert.equal(capture, true);
        listeners.delete(listener);
      },
    });
    const { bar, input, form, status, intro, dismiss } = createPromptFixture(id);
    let language = 'zh';
    const toasts = [];
    const prompt = initSubscribePrompt({
      bar,
      getLanguage: () => language,
      onToast: text => toasts.push(text),
    });
    assert.equal(prompt.openAuto('studio_export'), false);
    assert.equal(bar.hidden, true);
    const blocker = dialog;
    dialog = null;
    blocker.dispatchEvent(new Event('close'));
    assert.equal(bar.hidden, false);
    assert.equal(intro.textContent, MAIL_STRINGS.zh.subscribeExport);
    input.value = 'invalid';
    await form.submit();
    assert.equal(status.textContent, MAIL_STRINGS.zh.subscribeInvalid);
    language = 'en';
    prompt.refresh();
    assert.equal(status.textContent, MAIL_STRINGS.en.subscribeInvalid);
    assert.equal(intro.textContent, MAIL_STRINGS.en.subscribeExport);
    language = 'zh';
    prompt.refresh();
    assert.equal(status.textContent, MAIL_STRINGS.zh.subscribeInvalid);
    input.value = email;
    await form.submit();
    assert.deepEqual(toasts, [MAIL_STRINGS.zh.subscribeSuccess]);
    assert.equal(listeners.size, 0);
    assert.equal(bar.hidden, true);
    assert.equal(prompt.openAuto('pwa_install'), false);
    assert.equal(prompt.openManual('downloads_menu'), true);
    assert.equal(input.focused, true);
    assert.equal(input.value, '');
    assert.equal(status.textContent, '');
    assert.equal(listeners.size, 1);
    let stopped = false;
    const [handleKey] = listeners;
    handleKey({ key: 'Enter' });
    assert.equal(bar.hidden, false);
    handleKey({
      key: 'Escape',
      stopPropagation() {
        stopped = true;
      },
    });
    assert.equal(stopped, true);
    assert.equal(bar.hidden, true);
    assert.equal(listeners.size, 0);
    assert.equal(prompt.openManual('help_dialog'), true);
    dismiss.dispatchEvent(new Event('click'));
    assert.equal(listeners.size, 0);
  }
});
