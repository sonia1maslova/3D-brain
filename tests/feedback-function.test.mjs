import test from 'node:test';
import assert from 'node:assert/strict';
import { handleFeedbackRequest } from '../functions/api/feedback.js';

function makeReq(body, { method = 'POST', contentType = 'application/json' } = {}) {
  return new Request('https://3d-brain.pages.dev/api/feedback', {
    method,
    headers: contentType ? { 'content-type': contentType } : {},
    body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  });
}

test('feedback worker relays valid feedback to GitHub Issues silently without leaking repo metadata', async () => {
  let upstreamCall = null;
  const fakeFetch = async (url, init) => {
    upstreamCall = { url, init, payload: JSON.parse(init.body) };
    return new Response(JSON.stringify({
      id: 999,
      number: 42,
      html_url: 'https://github.com/private-owner/private-repo/issues/42',
    }), { status: 201 });
  };
  const env = {
    FEEDBACK_GITHUB_TOKEN: 'mock-token',
    FEEDBACK_GITHUB_REPO: 'private-owner/private-repo',
  };

  const res = await handleFeedbackRequest(makeReq({
    category: 'atlas',
    title: 'AAL3 小脑译名建议',
    description: '希望能补充常见英文缩写。',
    contact: 'researcher@lab.edu',
    includeContext: true,
    context: { mode: 'volume', atlasName: 'AAL3 解剖图谱', lens: 'region', selectedRegion: '左侧蓝斑核 (ID 167)' },
  }), env, fakeFetch);

  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.ok, true);
  assert.match(json.id, /^FB-/);
  assert.doesNotMatch(JSON.stringify(json), /private-owner|private-repo|github/i);

  assert.equal(upstreamCall.url, 'https://api.github.com/repos/private-owner/private-repo/issues');
  assert.equal(upstreamCall.init.headers.Authorization, 'Bearer mock-token');
  assert.equal(upstreamCall.payload.title, '[图谱与译名] AAL3 小脑译名建议');
  assert.deepEqual(upstreamCall.payload.labels, ['atlas']);
  assert.match(upstreamCall.payload.body, /AAL3 解剖图谱/);
});

test('feedback worker silently drops honeypot bots and retries without labels on 422', async () => {
  let called = 0;
  const fakeFetch = async () => { called++; return new Response('{}', { status: 201 }); };
  const env = { FEEDBACK_GITHUB_TOKEN: 'tok', FEEDBACK_GITHUB_REPO: 'owner/repo' };

  const botRes = await handleFeedbackRequest(makeReq({
    title: 'spam',
    description: 'buy now',
    website: 'https://spam.example',
  }), env, fakeFetch);
  assert.equal(botRes.status, 200);
  assert.equal(called, 0);

  // 422 label error retries without labels
  const calls = [];
  const retryFetch = async (url, init) => {
    calls.push(JSON.parse(init.body));
    return calls.length === 1
      ? new Response('{"message":"Validation Failed"}', { status: 422 })
      : new Response('{"number":1}', { status: 201 });
  };
  const okRes = await handleFeedbackRequest(makeReq({ category: 'bug', title: '问题', description: '详情' }), env, retryFetch);
  assert.equal(okRes.status, 200);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].labels, ['bug']);
  assert.equal(calls[1].labels, undefined);
});

test('feedback worker rejects empty input and hides server config details when secrets missing', async () => {
  const emptyRes = await handleFeedbackRequest(makeReq({ title: '  ', description: '' }), { FEEDBACK_GITHUB_TOKEN: 't', FEEDBACK_GITHUB_REPO: 'o/r' });
  assert.equal(emptyRes.status, 400);

  const noEnvRes = await handleFeedbackRequest(makeReq({ title: 'hello', description: 'world' }), {});
  assert.equal(noEnvRes.status, 503);
  const body = await noEnvRes.text();
  assert.doesNotMatch(body, /github|token|secret/i);
});
