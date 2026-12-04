import {
  accessStats, beijingDateKey, countsFor, increment, isCrawlerUserAgent,
  jsonResponse, recentDays, storageErrorResponse,
} from '../../lib/site-stats.js';

export { beijingDateKey, isCrawlerUserAgent };

const EVENT_KEYS = ['zotero_xpi', 'zotero_xpi_update', 'pwa_install', 'pwa_guide'];
const CLIENT_ALLOWED_EVENTS = new Set(['pwa_install', 'pwa_guide']);
const eventCounts = raw => countsFor(EVENT_KEYS, raw);

const downloadStore = {
  kvKey: 'site_downloads_v1',
  title: '[系统] 网站下载与安装统计（请勿删除）',
  marker: /<!--\s*3D_BRAIN_DOWNLOADS_JSON:(\{[\s\S]*?\})\s*-->/,
  normalize(raw) {
    return { totals: eventCounts(raw?.totals), days: recentDays(raw?.days, eventCounts) };
  },
  format(stats, updatedIso) {
    const labels = ['Zotero 插件下载', 'Zotero 自动更新', '桌面端安装', '手动安装指引'];
    const rows = Object.entries(stats.days).slice(0, 30).map(([day, counts]) => {
      return `| ${day} | ${EVENT_KEYS.map(key => counts[key]).join(' | ')} |`;
    });
    return [
      ...EVENT_KEYS.map((key, index) => `- 累计${labels[index]}：${stats.totals[key]}`),
      `- 最近更新（UTC）：${updatedIso}`,
      '',
      `| 日期（北京时间） | ${labels.join(' | ')} |`,
      '| --- | ---: | ---: | ---: | ---: |',
      ...rows,
      '',
      `<!-- 3D_BRAIN_DOWNLOADS_JSON:${JSON.stringify(stats)} -->`,
    ].join('\n');
  },
};

function summary(stats, day) {
  return { totals: stats.totals, today: stats.days[day] || eventCounts() };
}

export async function recordDownloadEvent(
  eventKey, env = {}, fetchImpl = globalThis.fetch, now = new Date(),
) {
  if (!EVENT_KEYS.includes(eventKey)) throw new Error('Invalid download event');
  const day = beijingDateKey(now);
  const stats = await accessStats(downloadStore, env, fetchImpl, now, current => {
    current.totals[eventKey] = increment(current.totals[eventKey]);
    const today = current.days[day] ??= eventCounts();
    today[eventKey] = increment(today[eventKey]);
    return current;
  });
  return summary(stats, day);
}

export async function handleDownloadsRequest(
  request, env = {}, fetchImpl = globalThis.fetch, now = new Date(),
) {
  if (!['GET', 'POST'].includes(request.method)) {
    return jsonResponse({ ok: false, error: '仅支持 GET 或 POST 请求。' }, 405);
  }
  try {
    const posting = request.method === 'POST';
    if (posting && !isCrawlerUserAgent(request.headers.get('user-agent'))) {
      const payload = await request.json().catch(() => null);
      if (!CLIENT_ALLOWED_EVENTS.has(payload?.event)) {
        return jsonResponse({ ok: false, error: '无效的下载事件。' }, 400);
      }
      const counts = await recordDownloadEvent(payload.event, env, fetchImpl, now);
      return jsonResponse({ ok: true, ...counts, recorded: true });
    }
    const stats = await accessStats(downloadStore, env, fetchImpl, now);
    const counts = summary(stats, beijingDateKey(now));
    if (posting) return jsonResponse({ ok: true, ...counts, recorded: false });
    return jsonResponse({ ok: true, ...counts });
  } catch (error) {
    return storageErrorResponse(error);
  }
}

export function onRequest(context) {
  return handleDownloadsRequest(context.request, context.env);
}

export { onRequest as onRequestGet, onRequest as onRequestPost };
