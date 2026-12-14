import {
  jsonResponse,
  readSmallBody,
  subscriberStorage,
  unsubscribe,
} from '../../lib/subscribers.js';
import { recordSubscriptionStat } from './subscribe-stats.js';

function validToken(value) {
  return typeof value === 'string' && /^[0-9a-f]{32,128}$/i.test(value);
}

function singleField(fields, name) {
  const values = fields.getAll(name);
  return values.length === 1 ? values[0] : null;
}

async function readAction(request) {
  const body = await readSmallBody(request);
  if (!body) return null;
  const contentType = request.headers.get('content-type') ?? '';
  const type = contentType.split(';')[0].trim().toLowerCase();
  try {
    if (type === 'application/json') {
      const payload = JSON.parse(body);
      return payload?.confirm === true ? { token: payload.token } : null;
    }
    const urlEncoded = type === 'application/x-www-form-urlencoded';
    if (!urlEncoded && type !== 'multipart/form-data') return null;
    const fields = urlEncoded
      ? new URLSearchParams(body)
      : await new Response(body, { headers: { 'Content-Type': contentType } }).formData();
    if (fields.has('List-Unsubscribe')) {
      if (singleField(fields, 'List-Unsubscribe') !== 'One-Click') return null;
      const query = new URL(request.url).searchParams;
      return { token: singleField(query, 'token') };
    }
    if (urlEncoded && singleField(fields, 'confirm') === '1') {
      return { token: singleField(fields, 'token'), human: true };
    }
    return null;
  } catch {
    return null;
  }
}

function confirmationPage(token, complete = false) {
  let content = `<h1>退订更新通知 / Unsubscribe</h1>
    <p>请使用邮件中的完整链接。<br>Please use the full link in your email.</p>`;
  if (complete) {
    content = `<h1>已退订 / Unsubscribed</h1>
      <p>你可以关闭此页面。<br>You can close this page.</p>`;
  } else if (validToken(token)) {
    content = `<h1>退订更新通知 / Unsubscribe</h1>
      <p>确认停止接收更新邮件吗？<br>Stop receiving release emails?</p>
      <form method="POST" action="/api/unsubscribe">
        <input type="hidden" name="token" value="${token}">
        <input type="hidden" name="confirm" value="1">
        <button type="submit">确认退订 / Confirm Unsubscribe</button>
      </form>`;
  }
  const html = `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>退订更新通知 · 3D_brain</title>
<style>
  body {
    display: grid;
    place-items: center;
    min-height: 100svh;
    margin: 0;
    background: #f0f3f3;
    color: #192325;
    font: 15px/1.65 system-ui, sans-serif;
  }
  main {
    margin: 16px;
    padding: 28px;
    max-width: 26rem;
    background: white;
    border: 1px solid #dce3e5;
    border-radius: 16px;
  }
  strong {
    color: #2857de;
  }
  h1 {
    font-size: 21px;
  }
  p {
    color: #4e5d62;
  }
  button {
    padding: 10px 16px;
    border: 0;
    border-radius: 8px;
    background: #2857de;
    color: white;
    font: inherit;
    cursor: pointer;
  }
</style>
<main>
  <strong>3D_brain</strong>
  ${content}
</main>
</html>`;
  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
    },
  });
}

export async function handleUnsubscribeRequest(
  request, env = {}, fetchImpl = globalThis.fetch, now = new Date(), waitUntil,
) {
  if (!['GET', 'POST'].includes(request.method)) return jsonResponse({ ok: false }, 405);
  try {
    if (request.method === 'GET') {
      return confirmationPage(singleField(new URL(request.url).searchParams, 'token'));
    }
    const action = await readAction(request);
    if (!validToken(action?.token)) return jsonResponse({ ok: false }, 400);
    const storage = subscriberStorage(env, fetchImpl);
    const result = await unsubscribe(storage, action.token.toLowerCase(), now);
    if (result.changed) {
      const task = Promise.resolve()
        .then(() => recordSubscriptionStat('unsubscribe', null, env, fetchImpl, now))
        .catch(() => null);
      if (typeof waitUntil === 'function') waitUntil(task);
      else await task;
    }
    if (action.human) return confirmationPage(null, true);
    return jsonResponse({ ok: true, unsubscribed: true });
  } catch {
    return jsonResponse({ ok: false, error: '暂时无法退订，请稍后重试。' }, 503);
  }
}

export function onRequest(context) {
  return handleUnsubscribeRequest(
    context.request, context.env, globalThis.fetch, new Date(), context.waitUntil?.bind(context),
  );
}

export { onRequest as onRequestGet, onRequest as onRequestPost };
