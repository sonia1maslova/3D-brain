const JSON_HEADERS = Object.freeze({
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
});

const KV_KEY = 'site_stars_v1';
const STATS_ISSUE_TITLE = '[系统] 网站星标统计（请勿删除）';
const STATS_LABEL = 'site-stats';
const MARKER_RE = /<!--\s*3D_BRAIN_STARS_JSON:(\{[\s\S]*?\})\s*-->/;
const CRAWLER_RE = /googlebot|bingbot|baiduspider|yandexbot|duckduckbot|slurp|semrushbot|ahrefsbot|gptbot|bytespider|facebookexternalhit|twitterbot|petalbot/i;
const MAX_STORED_CLIENTS = 3000;
const MAX_STARS_PER_IP_HOUR = 60;
const MAX_STORED_EVENTS = 200;
const MAX_TABLE_EVENTS = 100;

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

export async function sha256Short(text) {
  const bytes = new TextEncoder().encode(String(text || ''));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
}

function hourBucket(now = new Date()) {
  return now.toISOString().slice(0, 13);
}

function beijingTimeString(now = new Date()) {
  return new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

function cleanCell(text, maxLen = 64) {
  return String(text || '').replace(/[\r\n|]+/g, ' ').trim().slice(0, maxLen);
}

function sanitizeEvent(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const t = cleanCell(entry.t, 24);
  const ip = cleanCell(entry.ip, 64) || 'unknown';
  const cid = cleanCell(entry.cid, 16);
  if (!t || !cid) return null;
  const loc = cleanCell(entry.loc, 48);
  return {
    t,
    ip,
    ...(loc ? { loc } : {}),
    cid,
    r: entry.r ? 1 : 0,
  };
}

function normalizeStore(raw, currentHour) {
  const count = Number.isSafeInteger(raw?.count) && raw.count >= 0 ? raw.count : 0;
  const clients = Array.isArray(raw?.clients)
    ? raw.clients.filter(v => typeof v === 'string' && /^[0-9a-f]{8,32}$/.test(v)).slice(-MAX_STORED_CLIENTS)
    : [];
  const rawUnique = Number.isSafeInteger(raw?.uniqueCount) && raw.uniqueCount >= 0 ? raw.uniqueCount : 0;
  const uniqueCount = Math.max(rawUnique, clients.length);
  const ipHour = {};
  if (raw?.ipHour && typeof raw.ipHour === 'object' && !Array.isArray(raw.ipHour)) {
    for (const [k, v] of Object.entries(raw.ipHour)) {
      if (k.startsWith(currentHour + ':') && Number.isSafeInteger(v) && v > 0) ipHour[k] = v;
    }
  }
  const events = Array.isArray(raw?.events)
    ? raw.events.map(sanitizeEvent).filter(Boolean).slice(-MAX_STORED_EVENTS)
    : [];
  return { count, uniqueCount, clients, ipHour, events };
}

function applyStar(store, { clientHash, ipKey, ip, loc, now, currentHour }) {
  const next = normalizeStore(store, currentHour);
  if (!clientHash) return { store: next, incremented: false, alreadyStarred: false, rateLimited: false };
  const alreadyStarred = next.clients.includes(clientHash);
  if (ipKey) {
    const used = next.ipHour[ipKey] || 0;
    if (used >= MAX_STARS_PER_IP_HOUR) {
      return { store: next, incremented: false, alreadyStarred, rateLimited: true };
    }
    next.ipHour[ipKey] = used + 1;
  }
  next.count += 1;
  if (!alreadyStarred) {
    next.uniqueCount += 1;
    next.clients.push(clientHash);
    if (next.clients.length > MAX_STORED_CLIENTS) next.clients = next.clients.slice(-MAX_STORED_CLIENTS);
  }
  next.events.push({
    t: beijingTimeString(now),
    ip: cleanCell(ip, 64) || 'unknown',
    ...(loc ? { loc: cleanCell(loc, 48) } : {}),
    cid: clientHash.slice(0, 8),
    r: alreadyStarred ? 1 : 0,
  });
  if (next.events.length > MAX_STORED_EVENTS) next.events = next.events.slice(-MAX_STORED_EVENTS);
  return { store: next, incremented: true, alreadyStarred, rateLimited: false };
}

function formatIssueBody(store, now) {
  const rows = [...(store.events || [])]
    .reverse()
    .slice(0, MAX_TABLE_EVENTS)
    .map(ev => `| ${cleanCell(ev.t, 24)} | \`${cleanCell(ev.ip, 64) || 'unknown'}\` | ${cleanCell(ev.loc, 48) || '—'} | \`${cleanCell(ev.cid, 16)}\` | ${ev.r ? '重复点星' : '首次点星'} |`);
  return [
    '此闭合条目由服务端自动维护，用于私有记录站点点星计数与明晰事件日志，请勿手动删除。',
    '',
    `- **累计点星次数（含重复点击）**：${store.count}`,
    `- **去重设备数**：${store.uniqueCount}`,
    `- **最近更新（北京时间）**：${beijingTimeString(now)}`,
    '',
    '| 时间（北京时间） | IP | 地区 | 设备标识 | 类型 |',
    '| --- | --- | --- | --- | --- |',
    ...(rows.length ? rows : ['| — | — | — | — | — |']),
    '',
    `<!-- 3D_BRAIN_STARS_JSON:${JSON.stringify(store)} -->`,
  ].join('\n');
}

function parseStoreFromBody(body, currentHour) {
  if (typeof body !== 'string') return normalizeStore(null, currentHour);
  const match = body.match(MARKER_RE);
  if (!match) return normalizeStore(null, currentHour);
  try {
    return normalizeStore(JSON.parse(match[1]), currentHour);
  } catch {
    return normalizeStore(null, currentHour);
  }
}

async function handleWithKV(kv, clientHash, ipKey, ip, loc, now, shouldWrite, currentHour) {
  const existing = await kv.get(KV_KEY, 'json');
  const current = normalizeStore(existing, currentHour);
  if (!shouldWrite) {
    return {
      count: current.count,
      uniqueCount: current.uniqueCount,
      incremented: false,
      alreadyStarred: clientHash ? current.clients.includes(clientHash) : false,
    };
  }
  const result = applyStar(current, { clientHash, ipKey, ip, loc, now, currentHour });
  if (result.incremented) await kv.put(KV_KEY, JSON.stringify(result.store));
  return {
    count: result.store.count,
    uniqueCount: result.store.uniqueCount,
    incremented: result.incremented,
    alreadyStarred: result.alreadyStarred,
    rateLimited: result.rateLimited,
  };
}

async function handleWithGitHub(repo, token, clientHash, ipKey, ip, loc, shouldWrite, currentHour, now, fetchImpl) {
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'User-Agent': '3d-brain-star-counter/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const listUrl = `https://api.github.com/repos/${repo}/issues?state=all&labels=${encodeURIComponent(STATS_LABEL)}&per_page=10`;
  const listRes = await fetchImpl(listUrl, { method: 'GET', headers });
  if (!listRes.ok) throw new Error(`Upstream list error ${listRes.status}`);
  const issues = await listRes.json();
  let statsIssue = Array.isArray(issues)
    ? issues.find(item => !item.pull_request && item.title === STATS_ISSUE_TITLE) || null
    : null;

  if (!statsIssue) {
    const allRes = await fetchImpl(`https://api.github.com/repos/${repo}/issues?state=closed&per_page=30`, { method: 'GET', headers });
    if (allRes.ok) {
      const closed = await allRes.json();
      if (Array.isArray(closed)) {
        statsIssue = closed.find(item => !item.pull_request && item.title === STATS_ISSUE_TITLE) || null;
      }
    }
  }

  const current = statsIssue ? parseStoreFromBody(statsIssue.body, currentHour) : normalizeStore(null, currentHour);
  if (!shouldWrite) {
    return {
      count: current.count,
      uniqueCount: current.uniqueCount,
      incremented: false,
      alreadyStarred: clientHash ? current.clients.includes(clientHash) : false,
    };
  }

  const result = applyStar(current, { clientHash, ipKey, ip, loc, now, currentHour });
  if (!result.incremented) {
    return {
      count: result.store.count,
      uniqueCount: result.store.uniqueCount,
      incremented: false,
      alreadyStarred: result.alreadyStarred,
      rateLimited: result.rateLimited,
    };
  }

  const body = formatIssueBody(result.store, now);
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

  return {
    count: result.store.count,
    uniqueCount: result.store.uniqueCount,
    incremented: true,
    alreadyStarred: result.alreadyStarred,
    rateLimited: false,
  };
}

export async function handleStarsRequest(request, env = {}, fetchImpl = globalThis.fetch, now = new Date()) {
  if (request.method !== 'GET' && request.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
  }

  const ua = request.headers.get('user-agent') || '';
  const isCrawler = CRAWLER_RE.test(ua);
  const currentHour = hourBucket(now);

  let clientHash = '';
  let ipKey = '';
  let ip = 'unknown';
  let loc = '';
  const shouldWrite = request.method === 'POST' && !isCrawler;
  if (shouldWrite) {
    let payload = null;
    try { payload = await request.json(); } catch { payload = null; }
    const rawClient = typeof payload?.clientId === 'string' ? payload.clientId.trim() : '';
    if (!/^[A-Za-z0-9_-]{8,80}$/.test(rawClient)) {
      return jsonResponse({ ok: false, error: 'Invalid client identifier' }, 400);
    }
    const salt = typeof env.STAR_SALT === 'string' && env.STAR_SALT ? env.STAR_SALT : '3d-brain-star-v1';
    clientHash = await sha256Short(`${salt}:client:${rawClient}`);
    const rawIp = (request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || '').split(',')[0].trim();
    ip = cleanCell(rawIp, 64) || 'unknown';
    if (rawIp) ipKey = `${currentHour}:${await sha256Short(`${salt}:ip:${rawIp}`)}`;
    const cf = request.cf;
    if (cf && typeof cf === 'object') {
      loc = cleanCell([cf.country, cf.city].filter(Boolean).join('/'), 48);
    }
  }

  try {
    if (env.VISITS_KV && typeof env.VISITS_KV.get === 'function' && typeof env.VISITS_KV.put === 'function') {
      const res = await handleWithKV(env.VISITS_KV, clientHash, ipKey, ip, loc, now, shouldWrite, currentHour);
      return jsonResponse({
        ok: true,
        count: res.count,
        uniqueCount: res.uniqueCount,
        incremented: Boolean(res.incremented),
        alreadyStarred: Boolean(res.alreadyStarred),
      }, 200);
    }

    const token = typeof env.FEEDBACK_GITHUB_TOKEN === 'string' ? env.FEEDBACK_GITHUB_TOKEN.trim() : '';
    const repo = typeof env.FEEDBACK_GITHUB_REPO === 'string' ? env.FEEDBACK_GITHUB_REPO.trim() : '';
    if (token && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
      const res = await handleWithGitHub(repo, token, clientHash, ipKey, ip, loc, shouldWrite, currentHour, now, fetchImpl);
      return jsonResponse({
        ok: true,
        count: res.count,
        uniqueCount: res.uniqueCount,
        incremented: Boolean(res.incremented),
        alreadyStarred: Boolean(res.alreadyStarred),
      }, 200);
    }

    return jsonResponse({ ok: false, error: 'Star service unavailable' }, 503);
  } catch {
    return jsonResponse({ ok: false, error: 'Star service error' }, 502);
  }
}

export async function onRequest(context) { return handleStarsRequest(context.request, context.env); }
export async function onRequestGet(context) { return handleStarsRequest(context.request, context.env); }
export async function onRequestPost(context) { return handleStarsRequest(context.request, context.env); }
