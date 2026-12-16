import { isGitHubPages } from './hosting.js';
import { isStandaloneMode } from './pwa.js';

export const VISITS_API_ENDPOINT = '/api/visits';
const SEEN_DAY_KEY = '3d-brain-seen-day-v1';
const SESSION_KEY = '3d-brain-visit-day-v1';

export function beijingDayKey(now = new Date()) {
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
  localStorage = null,
  endpoint = VISITS_API_ENDPOINT,
  now = () => new Date(),
  getLanguage = () => 'zh',
} = {}) {
  const badge = document?.getElementById('visitBadge');
  const textEl = document?.getElementById('visitCountText');
  if (!badge || !textEl) return { state: { total: null, today: null }, ready: Promise.resolve(null), setLanguage() {} };

  const protocol = window?.location?.protocol || '';
  badge.hidden = true;
  textEl.textContent = '';
  if (protocol === 'file:' || isGitHubPages(window?.location)
      || typeof fetchImpl !== 'function') {
    return { state: { total: null, today: null }, ready: Promise.resolve(null), setLanguage() {} };
  }

  function browserStorage(name) {
    try {
      return window?.[name];
    } catch {
      return null;
    }
  }
  const store = storage || browserStorage('sessionStorage');
  const history = localStorage || browserStorage('localStorage');
  const day = beijingDayKey(now());
  const alreadyCounted = safeGet(store, SESSION_KEY) === day;
  const seenDay = safeGet(history, SEEN_DAY_KEY);
  const validSeenDay = /^\d{4}-\d{2}-\d{2}$/.test(seenDay);
  const returning = validSeenDay && seenDay < day;
  if (!validSeenDay) safeSet(history, SEEN_DAY_KEY, day);
  const embedVal = String(new URLSearchParams(window?.location?.search || '').get('embed') || '').trim().toLowerCase();
  const embedded = ['1', 'true', 'yes', 'companion', 'mini'].includes(embedVal);
  let source = 'web';
  if (embedded) source = 'zotero';
  else if (isStandaloneMode(window)) source = 'pwa';
  const state = { total: null, today: null };

  const ready = alreadyCounted
    ? Promise.resolve(null)
    : (async () => {
        try {
          const response = await fetchImpl(endpoint, {
            method: 'POST',
            headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
            body: JSON.stringify({ source, returning }),
          });
          if (!response?.ok) return null;
          const data = await response.json();
          if (!data?.ok || !Number.isSafeInteger(data.total)) return null;
          state.total = data.total;
          state.today = Number.isSafeInteger(data.today) ? data.today : null;
          safeSet(store, SESSION_KEY, day);
          badge.hidden = true;
          textEl.textContent = '';
          return { ...state };
        } catch {
          return null;
        }
      })();

  return { state, ready, setLanguage() { badge.hidden = true; textEl.textContent = ''; } };
}
