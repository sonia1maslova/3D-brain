import {
  accessStats,
  beijingDateKey,
  countsFor,
  increment,
  jsonResponse,
  recentDays,
  safeCount,
  storageErrorResponse,
} from '../../lib/site-stats.js';

const sourceLabels = {
  dwell_15s: '停留 15 秒',
  zotero_download: 'Zotero 下载',
  pwa_install: '应用安装',
  downloads_menu: '下载菜单',
  help_dialog: '帮助对话框',
  studio_export: 'Studio 导出',
  animal_download: '动物脑下载',
  other: '其他',
};
export const SUBSCRIPTION_SOURCES = Object.freeze(Object.keys(sourceLabels));

export function normalizeSubscriptionSource(raw) {
  if (raw === 'dwell_30s') return 'dwell_15s';
  return SUBSCRIPTION_SOURCES.includes(raw) ? raw : 'other';
}

function normalizeSourceCounts(raw) {
  const counts = countsFor(SUBSCRIPTION_SOURCES, raw);
  // Older issues store both lifetime and daily dwell counts under the previous key.
  const dwellTotal = counts.dwell_15s + safeCount(raw?.dwell_30s);
  counts.dwell_15s = Math.min(dwellTotal, Number.MAX_SAFE_INTEGER);
  return counts;
}

// Only the ops repository receives aggregates. Never use the visits KV fallback.
function statsEnvFor(env) {
  return {
    FEEDBACK_GITHUB_REPO: env?.FEEDBACK_GITHUB_REPO,
    FEEDBACK_GITHUB_TOKEN: env?.FEEDBACK_GITHUB_TOKEN,
  };
}

function normalizeDay(raw) {
  return {
    subscribed: safeCount(raw?.subscribed),
    unsubscribed: safeCount(raw?.unsubscribed),
    sources: normalizeSourceCounts(raw?.sources),
  };
}

function activeCount(stats) {
  return Math.max(0, stats.total - stats.unsubscribed);
}

function firstDayInWindow(now, length) {
  const start = new Date(now);
  start.setUTCDate(start.getUTCDate() - (length - 1));
  return beijingDateKey(start);
}

const subscriptionStatsStore = {
  kvKey: 'site_subscriptions_v1',
  title: '[系统] 网站邮件订阅统计（请勿删除）',
  marker: /<!--\s*3D_BRAIN_SUBSCRIPTIONS_JSON:(\{[\s\S]*?\})\s*-->/,
  normalize(raw) {
    return {
      total: safeCount(raw?.total),
      unsubscribed: safeCount(raw?.unsubscribed),
      sources: normalizeSourceCounts(raw?.sources),
      days: recentDays(raw?.days, normalizeDay),
    };
  },
  format(stats, updatedIso) {
    const firstDay = firstDayInWindow(updatedIso, 30);
    const rows = Object.entries(stats.days)
      .filter(([day]) => day >= firstDay)
      .map(([day, counts]) => {
        const sources = SUBSCRIPTION_SOURCES.map(source => counts.sources[source]);
        const cells = [day, counts.subscribed, counts.unsubscribed, ...sources];
        return `| ${cells.join(' | ')} |`;
      });
    return [
      `- 累计订阅：${stats.total}`,
      `- 累计退订：${stats.unsubscribed}`,
      `- 净有效订阅：${activeCount(stats)}`,
      `- 最近更新（UTC）：${updatedIso}`,
      '',
      '### 各来源累计订阅',
      '',
      ...SUBSCRIPTION_SOURCES.map(source => `- ${sourceLabels[source]}：${stats.sources[source]}`),
      '',
      '### 近 30 天每日明细（北京时间）',
      '',
      `| 日期 | 订阅 | 退订 | ${Object.values(sourceLabels).join(' | ')} |`,
      '| --- | ---: | ---: |' + ' ---: |'.repeat(SUBSCRIPTION_SOURCES.length),
      ...rows,
      '',
      `<!-- 3D_BRAIN_SUBSCRIPTIONS_JSON:${JSON.stringify(stats)} -->`,
    ].join('\n');
  },
};

export async function recordSubscriptionStat(
  eventType, source, env = {}, fetchImpl = globalThis.fetch, now = new Date(),
) {
  if (!env?.FEEDBACK_GITHUB_REPO?.trim() || !env?.FEEDBACK_GITHUB_TOKEN?.trim()) return null;
  if (eventType !== 'subscribe' && eventType !== 'unsubscribe') return null;

  const day = beijingDateKey(now);
  return accessStats(subscriptionStatsStore, statsEnvFor(env), fetchImpl, now, current => {
    // Sparse activity can span more than 90 calendar days even with fewer than 90 entries.
    const firstDay = firstDayInWindow(now, 90);
    for (const date of Object.keys(current.days)) {
      if (date < firstDay) delete current.days[date];
    }
    const today = current.days[day] ??= normalizeDay();
    if (eventType === 'unsubscribe') {
      current.unsubscribed = increment(current.unsubscribed);
      today.unsubscribed = increment(today.unsubscribed);
      return current;
    }
    const safeSource = normalizeSubscriptionSource(source);
    current.total = increment(current.total);
    current.sources[safeSource] = increment(current.sources[safeSource]);
    today.subscribed = increment(today.subscribed);
    today.sources[safeSource] = increment(today.sources[safeSource]);
    return current;
  });
}

export async function handleSubscribeStatsRequest(
  request, env = {}, fetchImpl = globalThis.fetch, now = new Date(),
) {
  if (request.method !== 'GET') {
    return jsonResponse({ ok: false, error: '仅支持 GET 请求。' }, 405);
  }
  try {
    const stats = await accessStats(subscriptionStatsStore, statsEnvFor(env), fetchImpl, now);
    return jsonResponse({
      ok: true,
      total: stats.total,
      unsubscribed: stats.unsubscribed,
      active: activeCount(stats),
      sources: stats.sources,
      today: stats.days[beijingDateKey(now)] || normalizeDay(),
    });
  } catch (error) {
    return storageErrorResponse(error);
  }
}

export function onRequest(context) {
  return handleSubscribeStatsRequest(context.request, context.env);
}

export { onRequest as onRequestGet };
