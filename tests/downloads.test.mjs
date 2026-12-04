import test from 'node:test';
import assert from 'node:assert/strict';
import { handleDownloadsRequest, recordDownloadEvent } from '../functions/api/downloads.js';
import { handleDownloadsMiddleware } from '../functions/downloads/_middleware.js';

const now = new Date('2026-12-04T17:00:00Z');
const endpoint = 'https://example.org/api/downloads';
const zero = { zotero_xpi: 0, zotero_xpi_update: 0, pwa_install: 0, pwa_guide: 0 };

function memoryKV() {
  let stored = null;
  return {
    async get(key, type) {
      assert.equal(key, 'site_downloads_v1');
      assert.equal(type, 'json');
      return JSON.parse(stored);
    },
    async put(key, value) {
      assert.equal(key, 'site_downloads_v1');
      stored = value;
    },
  };
}

function post(event, agent = 'Chrome') {
  return new Request(endpoint, {
    method: 'POST', headers: { 'User-Agent': agent }, body: JSON.stringify({ event }),
  });
}

test('download API accepts only client installation events and ignores crawlers', async () => {
  const env = { VISITS_KV: memoryKV() };
  const handle = request => handleDownloadsRequest(request, env, undefined, now);
  const initial = await handle(new Request(endpoint));
  assert.equal(initial.status, 200);
  assert.equal(initial.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await initial.json(), { ok: true, totals: zero, today: zero });
  const expected = { ...zero };
  for (const event of ['pwa_install', 'pwa_guide']) {
    expected[event] += 1;
    const response = await handle(post(event));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      ok: true, totals: expected, today: expected, recorded: true,
    });
  }
  for (const event of ['zotero_xpi', 'zotero_xpi_update', 'unknown']) {
    const response = await handle(post(event));
    assert.equal(response.status, 400);
    assert.equal((await response.json()).ok, false);
  }
  const ignored = await handle(post('pwa_guide', 'Googlebot'));
  assert.deepEqual(await ignored.json(), {
    ok: true, totals: expected, today: expected, recorded: false,
  });
  const stored = await env.VISITS_KV.get('site_downloads_v1', 'json');
  assert.deepEqual(stored, { totals: expected, days: { '2026-12-05': expected } });
  assert.equal((await handle(new Request(endpoint, { method: 'PUT' }))).status, 405);
  assert.equal((await handleDownloadsRequest(new Request(endpoint))).status, 503);
  await assert.rejects(recordDownloadEvent('pwa_install'), /Stats storage unconfigured/);
  await assert.rejects(recordDownloadEvent('bad', env), /Invalid download event/);
});

for (const labelError of [403, 422]) {
  test(`GitHub handles label error ${labelError}, closes and updates its issue`, async () => {
    let issue;
    const methods = [];
    const env = { FEEDBACK_GITHUB_TOKEN: 'secret-token', FEEDBACK_GITHUB_REPO: 'private/repo' };
    async function github(url, options) {
      const { method } = options;
      methods.push(method);
      if (url.includes('labels=site-stats')) {
        return Response.json([{ title: '[系统] 网站访问统计（请勿删除）', number: 3 }]);
      }
      if (url.endsWith('state=closed&per_page=30')) return Response.json(issue ? [issue] : []);
      const payload = JSON.parse(options.body);
      if (method === 'POST' && payload.labels) {
        assert.deepEqual(payload.labels, ['site-stats']);
        return new Response(null, { status: labelError });
      }
      if (method === 'POST') {
        assert.equal(payload.title, '[系统] 网站下载与安装统计（请勿删除）');
        issue = { ...payload, number: 5, state: 'open' };
      } else {
        assert.equal(method, 'PATCH');
        assert.ok(url.endsWith('/issues/5'));
        Object.assign(issue, payload);
      }
      return Response.json(issue);
    }
    for (const count of [1, 2]) {
      const response = await handleDownloadsRequest(post('pwa_guide'), env, github, now);
      const body = await response.text();
      assert.doesNotMatch(body, /secret-token|private\/repo|github|clientId/i);
      assert.equal(response.status, 200);
      assert.equal(JSON.parse(body).today.pwa_guide, count);
      assert.equal(issue.state, 'closed');
    }
    assert.deepEqual(methods, ['GET', 'GET', 'POST', 'POST', 'PATCH', 'GET', 'GET', 'PATCH']);
    assert.match(issue.body, /<!-- 3D_BRAIN_DOWNLOADS_JSON:/);
    assert.ok(issue.body.includes('| 日期（北京时间） | Zotero 插件下载 | Zotero 自动更新 | 桌面端安装 | 手动安装指引 |'));
    assert.ok(issue.body.includes('| 2026-12-05 | 0 | 0 | 0 | 2 |'));
    const failed = await handleDownloadsRequest(post('pwa_guide'), env, () => {
      throw new Error('secret-token private/repo');
    }, now);
    assert.equal(failed.status, 502);
    assert.doesNotMatch(await failed.text(), /secret-token|private\/repo/);
  });
}

test('middleware counts only successful XPI transfers and preserves the response', async () => {
  const env = { VISITS_KV: memoryKV() };
  const xpi = '/downloads/3d-brain-zotero.xpi';
  const cases = [
    [xpi, 'GET', 200, 'Mozilla Chrome'],
    [xpi, 'GET', 200, 'Mozilla Zotero/7'],
    [xpi, 'GET', 200, 'Bingbot'],
    [xpi, 'HEAD', 200, 'Mozilla'],
    [xpi, 'GET', 206, 'Mozilla'],
    [xpi, 'GET', 404, 'Mozilla'],
    ['/downloads/zotero-updates.json', 'GET', 200, 'Zotero'],
  ];
  const pending = [];
  for (const [path, method, status, agent] of cases) {
    const request = new Request(new URL(path, endpoint), {
      method, headers: { 'User-Agent': agent },
    });
    const response = new Response('archive', { status });
    const context = { request, env, next: async () => response };
    if (agent.includes('Chrome')) context.waitUntil = promise => pending.push(promise);
    assert.equal(await handleDownloadsMiddleware(context, undefined, now), response);
    await Promise.all(pending);
  }
  assert.equal(pending.length, 1);
  const stored = await env.VISITS_KV.get('site_downloads_v1', 'json');
  assert.deepEqual(stored.totals, { ...zero, zotero_xpi: 1, zotero_xpi_update: 1 });
  const response = new Response('archive');
  const context = { request: new Request(new URL(xpi, endpoint)), next: () => response };
  assert.equal(await handleDownloadsMiddleware(context), response);
  assert.equal(await response.text(), 'archive');
});
