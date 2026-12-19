// Visits and downloads share persistence but own distinct KV keys and issue titles.
const crawlerPattern = new RegExp([
  'googlebot|bingbot|baiduspider|yandexbot|duckduckbot|slurp|semrushbot',
  'ahrefsbot|gptbot|bytespider|facebookexternalhit|twitterbot|petalbot',
].join('|'), 'i');

export function isCrawlerUserAgent(userAgent = '') {
  return crawlerPattern.test(userAgent);
}

export function beijingDateKey(now = new Date()) {
  return new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 10);
}

export function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

export function increment(value) {
  return Math.min(safeCount(value) + 1, Number.MAX_SAFE_INTEGER);
}

export function countsFor(keys, raw) {
  return Object.fromEntries(keys.map(key => [key, safeCount(raw?.[key])]));
}

export function recentDays(raw, normalize) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const dates = Object.keys(raw).filter(date => /^\d{4}-\d{2}-\d{2}$/.test(date));
  return Object.fromEntries(dates.sort().reverse().slice(0, 90).map(date => [
    date, normalize(raw[date]),
  ]));
}

export function jsonResponse(data, status = 200) {
  return Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
}

class UnconfiguredStorage extends Error {}

export function storageErrorResponse(error) {
  if (error instanceof UnconfiguredStorage) {
    return jsonResponse({ ok: false, error: '统计服务暂未配置。' }, 503);
  }
  return jsonResponse({ ok: false, error: '统计服务暂时不可用。' }, 502);
}

function parseIssue(body, marker) {
  const match = body?.match(marker);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

export async function accessStats(config, env, fetchImpl, now, update) {
  const { kvKey, title, marker, normalize, format } = config;
  const kv = env.VISITS_KV;
  if (typeof kv?.get === 'function' && typeof kv.put === 'function') {
    const current = normalize(await kv.get(kvKey, 'json'));
    if (!update) return current;
    const updated = update(current);
    if (!updated) return current;
    const next = normalize(updated);
    await kv.put(kvKey, JSON.stringify(next));
    return next;
  }

  const repo = env.FEEDBACK_GITHUB_REPO?.trim();
  const token = env.FEEDBACK_GITHUB_TOKEN?.trim();
  if (!token || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo || '')) {
    throw new UnconfiguredStorage('Stats storage unconfigured');
  }

  const endpoint = `https://api.github.com/repos/${repo}/issues`;
  function issueRequest(method, suffix, payload) {
    const options = {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': '3d-brain-site-stats',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    };
    if (payload !== undefined) options.body = JSON.stringify(payload);
    return fetchImpl(endpoint + suffix, options);
  }

  async function findIssue(query) {
    const response = await issueRequest('GET', query);
    if (!response.ok) throw new Error('Issue lookup failed');
    const issues = await response.json();
    if (!Array.isArray(issues)) return null;
    return issues.find(issue => !issue.pull_request && issue.title === title) || null;
  }

  const issue = await findIssue('?state=all&labels=site-stats&per_page=10')
    || await findIssue('?state=closed&per_page=30');
  const current = normalize(parseIssue(issue?.body, marker));
  if (!update) return current;
  const updated = update(current);
  if (!updated) return current;
  const next = normalize(updated);
  const body = format(next, now.toISOString());
  if (issue) {
    const patched = await issueRequest('PATCH', '/' + issue.number, { state: 'closed', body });
    if (!patched.ok) throw new Error('Issue update failed');
    return next;
  }

  let created = await issueRequest('POST', '', { title, body, labels: ['site-stats'] });
  if ([403, 422].includes(created.status)) {
    created = await issueRequest('POST', '', { title, body });
  }
  if (!created.ok) throw new Error('Issue creation failed');
  const { number } = await created.json();
  const closed = await issueRequest('PATCH', '/' + number, { state: 'closed' });
  if (!closed.ok) throw new Error('Issue close failed');
  return next;
}
