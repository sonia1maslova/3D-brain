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

export function formatVisitBadge(total, today, lang = 'zh') {
  const totalNum = Number.isSafeInteger(total) && total >= 0 ? total : null;
  if (totalNum === null) return '';
  const locale = lang === 'en' ? 'en-US' : 'zh-CN';
  const totalStr = totalNum.toLocaleString(locale);
  if (Number.isSafeInteger(today) && today >= 0) {
    const todayStr = today.toLocaleString(locale);
    return lang === 'en' ? `Visits ${totalStr} · Today ${todayStr}` : `访问 ${totalStr} · 今日 ${todayStr}`;
  }
  return lang === 'en' ? `Visits ${totalStr}` : `访问 ${totalStr}`;
}

export function initVisitCounter({
  document,
  window = globalThis,
  fetchImpl = globalThis.fetch,
  storage = null,
  endpoint = VISITS_API_ENDPOINT,
  now = () => new Date(),
  getLanguage = () => 'zh',
} = {}) {
  const badge = document?.getElementById('visitBadge');
  const textEl = document?.getElementById('visitCountText');
  if (!badge || !textEl) return { state: { total: null, today: null }, ready: Promise.resolve(null), setLanguage() {} };

  const protocol = window?.location?.protocol || '';
  if (protocol === 'file:' || typeof fetchImpl !== 'function') {
    badge.hidden = true;
    return { state: { total: null, today: null }, ready: Promise.resolve(null), setLanguage() {} };
  }

  const store = storage || (() => { try { return window.sessionStorage; } catch { return null; } })();
  const day = beijingDayKey(now());
  const alreadyCounted = safeGet(store, SESSION_KEY) === day;
  const state = { total: null, today: null };

  function render() {
    if (state.total === null) return;
    const lang = getLanguage() === 'en' ? 'en' : 'zh';
    const locale = lang === 'en' ? 'en-US' : 'zh-CN';
    const label = formatVisitBadge(state.total, state.today, lang);
    if (label) {
      textEl.textContent = label;
      const totalStr = state.total.toLocaleString(locale);
      const todayStr = state.today !== null ? state.today.toLocaleString(locale) : null;
      badge.title = lang === 'en'
        ? `Total visits: ${totalStr}${todayStr !== null ? ` · Today: ${todayStr}` : ''} (deduplicated per session)`
        : `累计访问 ${totalStr} 人次${todayStr !== null ? ` · 今日 ${todayStr} 人次` : ''}（同一浏览会话不重复计数）`;
      badge.hidden = false;
    }
  }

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
      render();
      return { ...state };
    } catch {
      return null;
    }
  })();

  return { state, ready, setLanguage() { render(); } };
}
