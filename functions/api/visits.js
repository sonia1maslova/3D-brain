import {
  accessStats, beijingDateKey, countsFor, increment, isCrawlerUserAgent,
  jsonResponse, recentDays, safeCount, storageErrorResponse,
} from '../../lib/site-stats.js';

export { beijingDateKey };

const SOURCE_KEYS = ['web', 'zotero', 'pwa'];
const sourceCounts = raw => countsFor(SOURCE_KEYS, raw);

function normalizeStats(raw) {
  return {
    total: safeCount(raw?.total),
    days: recentDays(raw?.days, safeCount),
    sources: sourceCounts(raw?.sources),
    daySources: recentDays(raw?.daySources, sourceCounts),
    returningTotal: safeCount(raw?.returningTotal),
    returningDays: recentDays(raw?.returningDays, safeCount),
  };
}

function recordVisit(stats, day, source, returning) {
  stats.total = increment(stats.total);
  stats.days[day] = increment(stats.days[day]);
  stats.sources[source] = increment(stats.sources[source]);
  const todaySources = stats.daySources[day] ??= sourceCounts();
  todaySources[source] = increment(todaySources[source]);
  if (returning) {
    stats.returningTotal = increment(stats.returningTotal);
    stats.returningDays[day] = increment(stats.returningDays[day]);
  }
  return stats;
}

function formatStatsIssueBody(stats, updatedIso) {
  const rows = Object.entries(stats.days).slice(0, 30).map(([day, count]) => {
    const { web, zotero, pwa } = stats.daySources[day] || sourceCounts();
    const returning = stats.returningDays[day] || 0;
    return `| ${day} | ${count} | ${web} | ${zotero} | ${pwa} | ${returning} |`;
  });
  const { web, zotero, pwa } = stats.sources;
  return [
    `累计访问：${stats.total}`,
    `网页：${web} · Zotero 侧栏：${zotero} · 桌面客户端：${pwa} · 老访客回访：${stats.returningTotal}`,
    `最近更新（UTC）：${updatedIso}`,
    '',
    '| 日期（北京时间） | 访问人次 | 网页 | Zotero 侧栏 | 桌面客户端 | 老访客回访 |',
    '| --- | ---: | ---: | ---: | ---: | ---: |',
    ...rows,
    '',
    `<!-- 3D_BRAIN_VISITS_JSON:${JSON.stringify(stats)} -->`,
  ].join('\n');
}

const visitStore = {
  kvKey: 'site_visits_v1',
  title: '[系统] 网站访问统计（请勿删除）',
  marker: /<!--\s*3D_BRAIN_VISITS_JSON:(\{[\s\S]*?\})\s*-->/,
  normalize: normalizeStats,
  format: formatStatsIssueBody,
};

export async function handleVisitsRequest(
  request, env = {}, fetchImpl = globalThis.fetch, now = new Date(),
) {
  const { method } = request;
  if (method !== 'GET' && method !== 'POST') {
    return jsonResponse({ ok: false, error: '仅支持 GET 或 POST 请求。' }, 405);
  }
  const day = beijingDateKey(now);
  try {
    let update;
    if (method === 'POST' && !isCrawlerUserAgent(request.headers.get('user-agent'))) {
      const payload = await request.json().catch(() => null);
      const source = SOURCE_KEYS.includes(payload?.source) ? payload.source : 'web';
      update = stats => recordVisit(stats, day, source, Boolean(payload?.returning));
    }
    const stats = await accessStats(visitStore, env, fetchImpl, now, update);
    const summary = { ok: true, total: stats.total, today: stats.days[day] || 0 };
    if (method === 'GET' && new URL(request.url).searchParams.get('detail') === '1') {
      return jsonResponse({
        ...summary,
        sources: stats.sources,
        todaySources: stats.daySources[day] || sourceCounts(),
        returningTotal: stats.returningTotal,
        todayReturning: stats.returningDays[day] || 0,
      });
    }
    return jsonResponse(summary);
  } catch (error) {
    return storageErrorResponse(error);
  }
}

export function onRequest(context) {
  return handleVisitsRequest(context.request, context.env);
}

export { onRequest as onRequestGet, onRequest as onRequestPost };
