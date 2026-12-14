import {
  activeSubscribers,
  exportPageSize,
  formatSubscribersCsv,
  jsonResponse,
  normalizeEmail,
  readSmallBody,
  subscribe,
  subscriberStorage,
  timingSafeTokenEqual,
} from '../../lib/subscribers.js';
import { recordSubscriptionStat, SUBSCRIPTION_SOURCES } from './subscribe-stats.js';

const sources = new Set(SUBSCRIPTION_SOURCES);

async function handlePost(request, env, fetchImpl, now, waitUntil) {
  const contentType = request.headers.get('content-type') ?? '';
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    return jsonResponse({ ok: false, error: '请使用 JSON 格式提交。' }, 415);
  }
  const body = await readSmallBody(request);
  if (body === null) return jsonResponse({ ok: false, error: '请求内容为空或过长。' }, 400);
  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    return jsonResponse({ ok: false, error: '无法解析 JSON。' }, 400);
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return jsonResponse({ ok: false, error: '请提交 JSON 对象。' }, 400);
  }
  const success = { ok: true, subscribed: true };
  if (typeof payload.website === 'string' && payload.website.trim()) return jsonResponse(success);

  const email = normalizeEmail(payload.email);
  if (!email) return jsonResponse({ ok: false, error: '请输入有效的邮箱地址。' }, 400);
  const source = sources.has(payload.source) ? payload.source : 'other';
  const lang = payload.lang === 'en' ? 'en' : 'zh';
  const storage = subscriberStorage(env, fetchImpl);
  const result = await subscribe(storage, { email, source, lang }, now);
  if (result.changed) {
    const task = Promise.resolve()
      .then(() => recordSubscriptionStat('subscribe', source, env, fetchImpl, now))
      .catch(() => null);
    if (typeof waitUntil === 'function') waitUntil(task);
    else await task;
  }
  return jsonResponse(success);
}

async function handleExport(request, env, fetchImpl) {
  const expected = env.SUBSCRIBERS_ADMIN_TOKEN;
  if (typeof expected !== 'string' || expected.trim().length < 24) {
    return jsonResponse({ ok: false }, 404);
  }
  const header = request.headers.get('authorization') ?? '';
  const provided = /^Bearer +([^\s]+)$/i.exec(header)?.[1];
  if (!await timingSafeTokenEqual(provided, expected)) {
    return jsonResponse({ ok: false }, 401);
  }

  const url = new URL(request.url);
  const format = url.searchParams.get('export');
  if (!['csv', 'json'].includes(format)) return jsonResponse({ ok: false }, 400);
  const cursor = url.searchParams.get('cursor') || undefined;
  const requested = url.searchParams.get('limit') ?? String(exportPageSize);
  if (!/^[1-9]\d*$/.test(requested)) return jsonResponse({ ok: false }, 400);
  const limit = Math.min(Number(requested), exportPageSize);
  const storage = subscriberStorage(env, fetchImpl);
  const { records, nextCursor } = await storage.listActiveSubscribers({ cursor, limit });
  if (format === 'json') {
    const subscribers = activeSubscribers(records, url.origin);
    return jsonResponse({ ok: true, count: subscribers.length, subscribers, nextCursor });
  }
  return new Response(formatSubscribersCsv(records, url.origin), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="3d-brain-subscribers.csv"',
      'Cache-Control': 'no-store',
      ...(nextCursor && { 'X-Next-Cursor': nextCursor }),
    },
  });
}

export async function handleSubscribeRequest(
  request, env = {}, fetchImpl = globalThis.fetch, now = new Date(), waitUntil,
) {
  try {
    if (request.method === 'GET') return await handleExport(request, env, fetchImpl);
    if (request.method === 'POST') {
      return await handlePost(request, env, fetchImpl, now, waitUntil);
    }
    return jsonResponse({ ok: false }, 405);
  } catch {
    return jsonResponse({ ok: false, error: '订阅服务暂不可用，请稍后重试。' }, 503);
  }
}

export function onRequest(context) {
  return handleSubscribeRequest(
    context.request, context.env, globalThis.fetch, new Date(), context.waitUntil?.bind(context),
  );
}

export { onRequest as onRequestGet, onRequest as onRequestPost };
