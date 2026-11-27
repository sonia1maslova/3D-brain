const JSON_HEADERS = Object.freeze({
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
});

const KV_KEY = 'site_visits_v1';
const STATS_ISSUE_TITLE = '[系统] 网站访问统计（请勿删除）';
const STATS_LABEL = 'site-stats';
const MARKER_RE = /<!--\s*3D_BRAIN_VISITS_JSON:(\{[\s\S]*?\})\s*-->/;
const CRAWLER_RE = /googlebot|bingbot|baiduspider|yandexbot|duckduckbot|slurp|semrushbot|ahrefsbot|gptbot|bytespider|facebookexternalhit|twitterbot|petalbot/i;

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

export function beijingDateKey(now = new Date()) {
  const bj = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  return bj.toISOString().slice(0, 10);
}

function normalizeStats(raw) {
  const total = Number.isSafeInteger(raw?.total) && raw.total >= 0 ? raw.total : 0;
  const days = {};
  if (raw?.days && typeof raw.days === 'object' && !Array.isArray(raw.days)) {
    const entries = Object.entries(raw.days)
      .filter(([k, v]) => /^\d{4}-\d{2}-\d{2}$/.test(k) && Number.isSafeInteger(v) && v >= 0)
      .sort(([a], [b]) => b.localeCompare(a))
      .slice(0, 90);
    for (const [k, v] of entries) days[k] = v;
  }
  return { total, days };
}

function incrementStats(stats, dayKey) {
  const next = normalizeStats(stats);
  next.total += 1;
  next.days[dayKey] = (next.days[dayKey] || 0) + 1;
  return normalizeStats(next);
}

function formatStatsIssueBody(stats, updatedIso) {
  const rows = Object.entries(stats.days)
    .sort(([a], [b]) => b.localeCompare(a))
    .slice(0, 30)
    .map(([day, count]) => `| ${day} | ${count} |`);
  return [
    '此闭合条目由服务端自动维护，用于持久化记录站点访问量，请勿手动删除。',
    '',
    `- **累计访问**：${stats.total}`,
    `- **最近更新 (UTC)**：${updatedIso}`,
    '',
    '| 日期（北京时间） | 访问人次 |',
    '| --- | ---: |',
    ...(rows.length ? rows : ['| — | 0 |']),
    '',
    `<!-- 3D_BRAIN_VISITS_JSON:${JSON.stringify(stats)} -->`,
  ].join('\n');
}

function parseStatsFromBody(body) {
  if (typeof body !== 'string') return { total: 0, days: {} };
  const match = body.match(MARKER_RE);
  if (!match) return { total: 0, days: {} };
  try {
    return normalizeStats(JSON.parse(match[1]));
  } catch {
    return { total: 0, days: {} };
  }
}

async function handleWithKV(kv, shouldIncrement, dayKey) {
  const existing = await kv.get(KV_KEY, 'json');
  const current = normalizeStats(existing);
  if (!shouldIncrement) {
    return { total: current.total, today: current.days[dayKey] || 0 };
  }
  const next = incrementStats(current, dayKey);
  await kv.put(KV_KEY, JSON.stringify(next));
  return { total: next.total, today: next.days[dayKey] || 0 };
}

async function handleWithGitHub(repo, token, shouldIncrement, dayKey, now, fetchImpl) {
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'User-Agent': '3d-brain-visit-counter/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const listUrl = `https://api.github.com/repos/${repo}/issues?state=all&labels=${encodeURIComponent(STATS_LABEL)}&per_page=10`;
  const listRes = await fetchImpl(listUrl, { method: 'GET', headers });
  if (!listRes.ok) throw new Error(`Upstream list error ${listRes.status}`);
  const issues = await listRes.json();
  let statsIssue = Array.isArray(issues)
    ? issues.find(item => !item.pull_request && item.title === STATS_ISSUE_TITLE) || issues.find(item => !item.pull_request)
    : null;

  // Fallback search by title if label was not attached on creation
  if (!statsIssue) {
    const allRes = await fetchImpl(`https://api.github.com/repos/${repo}/issues?state=closed&per_page=30`, { method: 'GET', headers });
    if (allRes.ok) {
      const closed = await allRes.json();
      if (Array.isArray(closed)) {
        statsIssue = closed.find(item => !item.pull_request && item.title === STATS_ISSUE_TITLE) || null;
      }
    }
  }

  const current = statsIssue ? parseStatsFromBody(statsIssue.body) : { total: 0, days: {} };
  if (!shouldIncrement) {
    return { total: current.total, today: current.days[dayKey] || 0 };
  }

  const next = incrementStats(current, dayKey);
  const body = formatStatsIssueBody(next, now.toISOString());

  if (statsIssue) {
    const patchRes = await fetchImpl(`https://api.github.com/repos/${repo}/issues/${statsIssue.number}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ body, state: 'closed' }),
    });
    if (!patchRes.ok) throw new Error(`Upstream patch error ${patchRes.status}`);
  } else {
    let createRes = await fetchImpl(`https://api.github.com/repos/${repo}/issues`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ title: STATS_ISSUE_TITLE, body, labels: [STATS_LABEL] }),
    });
    if (createRes.status === 422 || createRes.status === 403) {
      createRes = await fetchImpl(`https://api.github.com/repos/${repo}/issues`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ title: STATS_ISSUE_TITLE, body }),
      });
    }
    if (!createRes.ok) throw new Error(`Upstream create error ${createRes.status}`);
    const created = await createRes.json();
    if (created?.number) {
      await fetchImpl(`https://api.github.com/repos/${repo}/issues/${created.number}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ state: 'closed' }),
      });
    }
  }

  return { total: next.total, today: next.days[dayKey] || 0 };
}

export async function handleVisitsRequest(request, env = {}, fetchImpl = globalThis.fetch, now = new Date()) {
  if (request.method !== 'GET' && request.method !== 'POST') {
    return jsonResponse({ ok: false, error: '仅支持 GET 或 POST 请求。' }, 405);
  }

  const ua = request.headers.get('user-agent') || '';
  const shouldIncrement = request.method === 'POST' && !CRAWLER_RE.test(ua);
  const dayKey = beijingDateKey(now);

  try {
    if (env.VISITS_KV && typeof env.VISITS_KV.get === 'function' && typeof env.VISITS_KV.put === 'function') {
      const counts = await handleWithKV(env.VISITS_KV, shouldIncrement, dayKey);
      return jsonResponse({ ok: true, total: counts.total, today: counts.today }, 200);
    }

    const token = typeof env.FEEDBACK_GITHUB_TOKEN === 'string' ? env.FEEDBACK_GITHUB_TOKEN.trim() : '';
    const repo = typeof env.FEEDBACK_GITHUB_REPO === 'string' ? env.FEEDBACK_GITHUB_REPO.trim() : '';
    if (token && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
      const counts = await handleWithGitHub(repo, token, shouldIncrement, dayKey, now, fetchImpl);
      return jsonResponse({ ok: true, total: counts.total, today: counts.today }, 200);
    }

    return jsonResponse({ ok: false, error: '统计服务暂未配置。' }, 503);
  } catch {
    return jsonResponse({ ok: false, error: '统计服务暂时不可用。' }, 502);
  }
}

export async function onRequest(context) {
  return handleVisitsRequest(context.request, context.env);
}

export async function onRequestGet(context) {
  return handleVisitsRequest(context.request, context.env);
}

export async function onRequestPost(context) {
  return handleVisitsRequest(context.request, context.env);
}
