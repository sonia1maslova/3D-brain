export const VISITS_API_ENDPOINT = '/api/visits';
const SESSION_KEY = '3d-brain-visit-day-v1';

function beijingDayKey(now = new Date()) {
  const bj = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  return bj.toISOString().slice(0, 10);
}

function safeGet(storage, key) {
  try { return storage?.getItem(key) || ''; } catch { return ''; }
}

function safeSet(storage, key, value) {
  try { storage?.setItem(key, value); } catch { /* ignore storage restrictions */ }
}

export function formatVisitBadge(total, today) {
  const totalNum = Number.isSafeInteger(total) && total >= 0 ? total : null;
  if (totalNum === null) return '';
  const totalStr = totalNum.toLocaleString('zh-CN');
  if (Number.isSafeInteger(today) && today >= 0) {
    return `访问 ${totalStr} · 今日 ${today.toLocaleString('zh-CN')}`;
  }
  return `访问 ${totalStr}`;
}

export function initVisitCounter({
  document,
  window = globalThis,
  fetchImpl = globalThis.fetch,
  storage = null,
  endpoint = VISITS_API_ENDPOINT,
  now = () => new Date(),
} = {}) {
  const badge = document?.getElementById('visitBadge');
  const textEl = document?.getElementById('visitCountText');
  if (!badge || !textEl) return { state: { total: null, today: null }, ready: Promise.resolve(null) };

  const protocol = window?.location?.protocol || '';
  if (protocol === 'file:' || typeof fetchImpl !== 'function') {
    badge.hidden = true;
    return { state: { total: null, today: null }, ready: Promise.resolve(null) };
  }

  const store = storage || (() => { try { return window.sessionStorage; } catch { return null; } })();
  const day = beijingDayKey(now());
  const alreadyCounted = safeGet(store, SESSION_KEY) === day;
  const state = { total: null, today: null };

  const ready = (async () => {
    try {
      const response = await fetchImpl(endpoint, {
        method: alreadyCounted ? 'GET' : 'POST',
        headers: { Accept: 'application/json' },
      });
      if (!response?.ok) return null;
      const data = await response.json();
      if (!data?.ok || !Number.isSafeInteger(data.total)) return null;
      state.total = data.total;
      state.today = Number.isSafeInteger(data.today) ? data.today : null;
      if (!alreadyCounted) safeSet(store, SESSION_KEY, day);
      const label = formatVisitBadge(state.total, state.today);
      if (label) {
        textEl.textContent = label;
        badge.title = `累计访问 ${state.total.toLocaleString('zh-CN')} 人次${state.today !== null ? ` · 今日 ${state.today.toLocaleString('zh-CN')} 人次` : ''}（同一浏览会话不重复计数）`;
        badge.hidden = false;
      }
      return { ...state };
    } catch {
      return null;
    }
  })();

  return { state, ready };
}
