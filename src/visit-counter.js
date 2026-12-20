import { isGitHubPages } from './hosting.js';
import { isStandaloneMode } from './pwa.js';

export const VISITS_API_ENDPOINT = '/api/visits';
export const REMOTE_VISITS_API_ENDPOINT = 'https://3d-brain.pages.dev/api/visits';
const OFFICIAL_GH_PAGES_HOST = 'sonia1maslova.github.io';
const SEEN_DAY_KEY = '3d-brain-seen-day-v1';
const SESSION_KEY = '3d-brain-visit-day-v1';
const LOOKUP_DAY_KEY = '3d-brain-zotero-lookup-day-v1';
export const VISIT_EXCLUDE_KEY = '3d-brain-exclude-visits-v1';
const LOOKUP_PARAM_KEYS = ['region', 'mni', 'coord', 'q', 'search', 'query', 'term', 'function'];

export function isOfficialGitHubPages(location) {
  return String(location?.hostname || '').trim().toLowerCase() === OFFICIAL_GH_PAGES_HOST;
}

export function hasZoteroLookupParams(location) {
  const rawSearch = String(location?.search || '');
  const rawHash = String(location?.hash || '').replace(/^#/, '');
  const searchParams = new URLSearchParams(rawSearch);
  const hashParams = new URLSearchParams(rawHash);
  return LOOKUP_PARAM_KEYS.some(key => Boolean(searchParams.get(key) || hashParams.get(key)));
}

export function beijingDayKey(now = new Date()) {
  const bj = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  return bj.toISOString().slice(0, 10);
}

export function isLocalVisitHost(location) {
  const host = String(location?.hostname || '').trim().toLowerCase();
  return host === 'localhost'
    || host === '127.0.0.1'
    || host === '::1'
    || host === '[::1]'
    || host.endsWith('.localhost');
}

function safeGet(storage, key) {
  try { return storage?.getItem(key) || ''; } catch { return ''; }
}

function safeSet(storage, key, value) {
  try { storage?.setItem(key, value); } catch { /* ignore storage restrictions */ }
}

function safeRemove(storage, key) {
  try { storage?.removeItem?.(key); } catch { /* ignore storage restrictions */ }
}

export function formatVisitBadge(total, today, lang = 'zh') {
  const totalNum = Number.isSafeInteger(total) && total >= 0 ? total : null;
  if (totalNum === null) return '';
  const locale = lang === 'en' ? 'en-US' : 'zh-CN';
  const totalStr = totalNum.toLocaleString(locale);
  if (Number.isSafeInteger(today) && today >= 0) {
    const todayStr = today.toLocaleString(locale);
    return lang === 'en'
      ? `Visits ${totalStr} · Today ${todayStr}`
      : `访问 ${totalStr} · 今日 ${todayStr}`;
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
  const noop = {
    state: { total: null, today: null },
    ready: Promise.resolve(null),
    setLanguage() {},
  };
  const badge = document?.getElementById('visitBadge') || null;
  const textEl = document?.getElementById('visitCountText') || null;
  const protocol = window?.location?.protocol || '';
  const onGhPages = isGitHubPages(window?.location);
  const onOfficialGhPages = isOfficialGitHubPages(window?.location);
  if (badge) badge.hidden = true;
  if (textEl) textEl.textContent = '';
  if (protocol === 'file:'
      || (onGhPages && !onOfficialGhPages)
      || isLocalVisitHost(window?.location)
      || window?.navigator?.webdriver === true
      || typeof fetchImpl !== 'function') {
    return noop;
  }
  const targetEndpoint = onOfficialGhPages && endpoint === VISITS_API_ENDPOINT
    ? REMOTE_VISITS_API_ENDPOINT
    : endpoint;
  const crossOrigin = onOfficialGhPages && targetEndpoint.startsWith('https://');

  function browserStorage(name) {
    try {
      return window?.[name];
    } catch {
      return null;
    }
  }
  const store = storage || browserStorage('sessionStorage');
  const history = localStorage || browserStorage('localStorage');
  const params = new URLSearchParams(window?.location?.search || '');
  const noTrackParam = String(params.get('notrack') || '').trim().toLowerCase();
  if (noTrackParam === '1' || noTrackParam === 'true') {
    safeSet(history, VISIT_EXCLUDE_KEY, '1');
    safeSet(store, VISIT_EXCLUDE_KEY, '1');
  } else if (noTrackParam === '0' || noTrackParam === 'false') {
    safeRemove(history, VISIT_EXCLUDE_KEY);
    safeRemove(store, VISIT_EXCLUDE_KEY);
  }
  const isSelfExcluded = safeGet(history, VISIT_EXCLUDE_KEY) === '1'
    || safeGet(store, VISIT_EXCLUDE_KEY) === '1';
  if (isSelfExcluded) {
    return noop;
  }

  const embedVal = String(params.get('embed') || '').trim().toLowerCase();
  const embedded = ['1', 'true', 'yes', 'companion', 'mini'].includes(embedVal);
  let source = 'web';
  if (embedded) source = 'zotero';
  else if (isStandaloneMode(window)) source = 'pwa';

  const day = beijingDayKey(now());
  const sourceSessionKey = source === 'web' ? SESSION_KEY : `${SESSION_KEY}:${source}`;
  const alreadyCounted = safeGet(history, sourceSessionKey) === day
    || safeGet(store, sourceSessionKey) === day;
  let alreadyCountedLookup = safeGet(history, LOOKUP_DAY_KEY) === day
    || safeGet(store, LOOKUP_DAY_KEY) === day;
  const seenDay = safeGet(history, SEEN_DAY_KEY);
  const validSeenDay = /^\d{4}-\d{2}-\d{2}$/.test(seenDay);
  const returning = validSeenDay && seenDay < day;
  if (!validSeenDay) safeSet(history, SEEN_DAY_KEY, day);
  const initialLookup = source === 'zotero' && hasZoteroLookupParams(window?.location);
  const state = { total: null, today: null };

  async function postVisit(lookupFlag) {
    try {
      const headers = crossOrigin
        ? { 'Content-Type': 'text/plain;charset=UTF-8' }
        : { Accept: 'application/json', 'Content-Type': 'application/json' };
      const body = lookupFlag
        ? { source, returning, lookup: true }
        : { source, returning };
      const response = await fetchImpl(targetEndpoint, {
        method: 'POST',
        ...(crossOrigin ? { mode: 'cors' } : {}),
        headers,
        body: JSON.stringify(body),
      });
      if (!response?.ok) return null;
      const data = await response.json();
      if (!data?.ok || !Number.isSafeInteger(data.total)) return null;
      state.total = data.total;
      state.today = Number.isSafeInteger(data.today) ? data.today : null;
      safeSet(store, sourceSessionKey, day);
      safeSet(history, sourceSessionKey, day);
      if (lookupFlag) {
        alreadyCountedLookup = true;
        safeSet(store, LOOKUP_DAY_KEY, day);
        safeSet(history, LOOKUP_DAY_KEY, day);
      }
      if (badge) badge.hidden = true;
      if (textEl) textEl.textContent = '';
      return { ...state };
    } catch {
      return null;
    }
  }

  const shouldPostInitial = !alreadyCounted || (initialLookup && !alreadyCountedLookup);
  const ready = shouldPostInitial
    ? postVisit(initialLookup)
    : Promise.resolve(null);

  if (source === 'zotero' && !initialLookup && !alreadyCountedLookup
      && typeof window?.addEventListener === 'function') {
    const onHashLookup = () => {
      if (alreadyCountedLookup || !hasZoteroLookupParams(window?.location)) return;
      alreadyCountedLookup = true;
      window.removeEventListener?.('hashchange', onHashLookup);
      void postVisit(true);
    };
    window.addEventListener('hashchange', onHashLookup);
  }

  return {
    state,
    ready,
    setLanguage() {
      if (badge) badge.hidden = true;
      if (textEl) textEl.textContent = '';
    },
  };
}
