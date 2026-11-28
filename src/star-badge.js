import { UI_STRINGS } from './i18n.js';

export const STARS_API_ENDPOINT = '/api/stars';
export const STARRED_STORAGE_KEY = '3d-brain-starred-v1';
export const STAR_CLIENT_KEY = '3d-brain-star-client-v1';

const SPARK_COLORS = ['#FFCA3A', '#FF8FA3', '#5B8DEF', '#4CB89C', '#FFB347', '#A78BFA'];

const CUTE_STAR_SVG = `<svg class="jelly-star-svg" viewBox="0 0 64 64" aria-hidden="true">
  <defs>
    <linearGradient id="brainJellyGold" x1="20%" y1="6%" x2="78%" y2="96%">
      <stop offset="0%" stop-color="#FFF2A6"/>
      <stop offset="35%" stop-color="#FFD24C"/>
      <stop offset="80%" stop-color="#FFA71F"/>
      <stop offset="100%" stop-color="#F2890F"/>
    </linearGradient>
  </defs>
  <path class="jelly-star-body" d="M32 6.8 C34.8 6.8 36.9 10.6 39.2 15.6 C40.1 17.5 41.3 18.6 43.4 18.9 C48.9 19.7 54.4 20.6 55.4 23.4 C56.4 26.2 52.5 29.8 48.6 33.4 C47.1 34.8 46.5 36.3 46.9 38.4 C47.9 43.9 48.9 49.4 46.5 51.2 C44.1 53.0 39.2 50.2 34.4 47.6 C32.8 46.7 31.2 46.7 29.6 47.6 C24.8 50.2 19.9 53.0 17.5 51.2 C15.1 49.4 16.1 43.9 17.1 38.4 C17.5 36.3 16.9 34.8 15.4 33.4 C11.5 29.8 7.6 26.2 8.6 23.4 C9.6 20.6 15.1 19.7 20.6 18.9 C22.7 18.6 23.9 17.5 24.8 15.6 C27.1 10.6 29.2 6.8 32 6.8 Z"/>
  <path class="jelly-star-gloss" d="M25.4 18.2 C27.4 14.3 29.6 11.2 31.7 11.0 C33.3 10.9 34.2 12.6 34.9 14.2 C32.6 13.5 30.2 15.1 28.3 18.4 C27.3 20.2 24.5 20.0 25.4 18.2 Z" fill="#FFFFFF"/>
  <circle class="jelly-star-gloss" cx="21.0" cy="23.2" r="2.1" fill="#FFFFFF"/>
  <g class="jelly-face-idle">
    <circle cx="26.0" cy="32.0" r="1.9" fill="#6f7b86"/>
    <circle cx="38.0" cy="32.0" r="1.9" fill="#6f7b86"/>
    <path d="M29.6 35.8 Q32 37.6 34.4 35.8" fill="none" stroke="#6f7b86" stroke-width="1.8" stroke-linecap="round"/>
  </g>
  <g class="jelly-face-happy">
    <ellipse cx="22.4" cy="36.2" rx="3.5" ry="2.0" fill="#FF6B8B" opacity="0.54"/>
    <ellipse cx="41.6" cy="36.2" rx="3.5" ry="2.0" fill="#FF6B8B" opacity="0.54"/>
    <path d="M23.0 32.8 Q26.0 28.4 29.0 32.8" fill="none" stroke="#6A3500" stroke-width="2.5" stroke-linecap="round"/>
    <path d="M35.0 32.8 Q38.0 28.4 41.0 32.8" fill="none" stroke="#6A3500" stroke-width="2.5" stroke-linecap="round"/>
    <path d="M29.2 36.2 Q32 39.4 34.8 36.2" fill="none" stroke="#6A3500" stroke-width="2.2" stroke-linecap="round"/>
  </g>
</svg>`;

function safeGet(storage, key) {
  try { return storage?.getItem(key) || ''; } catch { return ''; }
}

function safeSet(storage, key, value) {
  try { storage?.setItem(key, value); } catch { /* ignore private mode */ }
}

function generateClientId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `sb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

function spawnSparks(document, host) {
  if (!document || !host) return;
  for (let i = 0; i < 9; i++) {
    const angle = (Math.PI * 2 * i) / 9 + (Math.random() - 0.5) * 0.35;
    const dist = 34 + Math.random() * 24;
    const dx = Math.cos(angle) * dist;
    const dy = Math.sin(angle) * dist - 8;
    const el = document.createElement('span');
    el.className = 'star-spark';
    const color = SPARK_COLORS[i % SPARK_COLORS.length];
    const isStar = i % 2 === 0;
    const size = isStar ? 9 + Math.random() * 4 : 4.5 + Math.random() * 3.5;
    el.style.setProperty('--dx', `${dx.toFixed(1)}px`);
    el.style.setProperty('--dy', `${dy.toFixed(1)}px`);
    el.style.setProperty('--rot', `${((Math.random() - 0.5) * 160).toFixed(0)}deg`);
    el.innerHTML = isStar
      ? `<svg width="${size}" height="${size}" viewBox="0 0 16 16"><path d="M8 0 L9.8 6.2 L16 8 L9.8 9.8 L8 16 L6.2 9.8 L0 8 L6.2 6.2 Z" fill="${color}"/></svg>`
      : `<span style="display:block;width:${size}px;height:${size}px;border-radius:50%;background:${color}"></span>`;
    host.append(el);
    setTimeout(() => el.remove(), 740);
  }
}

export function initStarBadge({
  document,
  window: win = globalThis,
  fetchImpl = globalThis.fetch,
  storage = null,
  endpoint = STARS_API_ENDPOINT,
  getLanguage = () => 'zh',
  onChime = () => {},
} = {}) {
  const btn = document?.getElementById('starBadge');
  const iconHost = document?.getElementById('starBadgeIcon');
  const countEl = document?.getElementById('starCountText');
  const bubbleEl = document?.getElementById('starBlessingBubble');
  if (!btn || !iconHost || !countEl) {
    return { state: { count: null, starred: false }, ready: Promise.resolve(null), setLanguage() {} };
  }

  iconHost.innerHTML = CUTE_STAR_SVG;
  const store = storage || (() => { try { return win.localStorage; } catch { return null; } })();
  const protocol = win?.location?.protocol || '';
  const online = protocol !== 'file:' && typeof fetchImpl === 'function';

  let clientId = safeGet(store, STAR_CLIENT_KEY);
  if (!clientId) {
    clientId = generateClientId();
    safeSet(store, STAR_CLIENT_KEY, clientId);
  }

  const state = {
    count: null,
    starred: safeGet(store, STARRED_STORAGE_KEY) === '1',
    pending: false,
    lastMessage: '',
  };

  let bubbleTimer = null;

  function strings() {
    return UI_STRINGS[getLanguage() === 'en' ? 'en' : 'zh'];
  }

  function render(bump = false) {
    const s = strings();
    btn.classList.toggle('starred', state.starred);
    btn.setAttribute('aria-pressed', String(state.starred));
    btn.title = state.starred ? s.starTooltipLit : s.starTooltipUnlit;
    btn.hidden = false;
    if (state.count !== null) {
      countEl.textContent = state.count.toLocaleString(getLanguage() === 'en' ? 'en-US' : 'zh-CN');
      countEl.hidden = false;
    } else {
      countEl.textContent = '';
      countEl.hidden = true;
    }
    if (bump) {
      countEl.classList.remove('star-count-bump');
      void countEl.offsetWidth;
      countEl.classList.add('star-count-bump');
    }
  }

  function showBubble(message, ms = 4200) {
    state.lastMessage = message;
    if (!bubbleEl) return;
    bubbleEl.textContent = message;
    bubbleEl.hidden = false;
    bubbleEl.classList.add('show');
    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(() => {
      bubbleEl.classList.remove('show');
      bubbleTimer = setTimeout(() => { bubbleEl.hidden = true; }, 220);
    }, ms);
  }

  function triggerAnimation() {
    btn.classList.remove('star-pop');
    void btn.offsetWidth;
    btn.classList.add('star-pop');
    spawnSparks(document, btn);
    onChime();
  }

  btn.onclick = async () => {
    const s = strings();
    if (state.starred) {
      triggerAnimation();
      showBubble(s.starEcho, 2600);
      return;
    }
    if (state.pending) return;

    // Optimistic cute visual response right away
    state.starred = true;
    safeSet(store, STARRED_STORAGE_KEY, '1');
    if (state.count !== null) state.count += 1;
    render(true);
    triggerAnimation();
    showBubble(s.starBlessing, 4500);

    if (!online) return;
    state.pending = true;
    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ clientId }),
      });
      if (response?.ok) {
        const data = await response.json().catch(() => null);
        if (data?.ok && Number.isSafeInteger(data.count)) {
          state.count = data.count;
          render(false);
        }
      }
    } catch {
      /* keep local lit state cleanly */
    } finally {
      state.pending = false;
    }
  };

  render(false);

  const ready = (async () => {
    if (!online) return { ...state };
    try {
      const response = await fetchImpl(endpoint, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (!response?.ok) return { ...state };
      const data = await response.json().catch(() => null);
      if (data?.ok && Number.isSafeInteger(data.count)) {
        state.count = data.count;
        render(false);
      }
      return { ...state };
    } catch {
      return { ...state };
    }
  })();

  return {
    state,
    ready,
    setLanguage() { render(false); },
  };
}
