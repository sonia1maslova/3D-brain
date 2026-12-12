import { parseDeepLink, resolveAtlasId } from './deep-link.js';
import { parseCoordinateQuery } from './coordinate-search.js';
import { normalizeUiLang } from './i18n.js';

const EMBED_TRUE_VALUES = new Set(['1', 'true', 'yes']);
const EMBED_MODES = new Set(['companion', 'mini']);

export function parseEmbedMode(search = '') {
  try {
    const val = String(new URLSearchParams(search || '').get('embed') || '').trim().toLowerCase();
    if (EMBED_MODES.has(val)) return val;
    if (EMBED_TRUE_VALUES.has(val)) return 'default';
    return null;
  } catch {
    return null;
  }
}

export function isEmbedMode(search = '') {
  return Boolean(parseEmbedMode(search));
}

export function parseEmbedHost(search = '') {
  try {
    return String(new URLSearchParams(search || '').get('host') || '').trim().toLowerCase();
  } catch {
    return '';
  }
}

export function parseEmbedTheme(search = '') {
  try {
    const val = String(new URLSearchParams(search || '').get('theme') || '').trim().toLowerCase();
    return val === 'dark' || val === 'light' ? val : null;
  } catch {
    return null;
  }
}

function formatHashCoord(point) {
  return point.map(n => {
    const rounded = Number(Number(n).toFixed(1));
    return Object.is(rounded, -0) ? '0' : String(rounded);
  }).join(',');
}

function clampText(value, maxLen) {
  const clean = String(value || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

export function serializeStateHash(payload = {}) {
  const params = new URLSearchParams();
  params.set('b', 'state');
  const ack = Number(payload.ack);
  params.set('ack', Number.isInteger(ack) && ack >= 0 ? String(ack) : '0');
  if (payload.edition === 'animal' || payload.edition === 'human') {
    params.set('ed', payload.edition);
  }
  if (payload.mode === 'surface' || payload.mode === 'volume') {
    params.set('mode', payload.mode);
  }
  if (payload.atlasId) params.set('atlas', String(payload.atlasId));
  if (payload.autoAtlas === true) params.set('aa', '1');
  if (payload.space && payload.space !== 'MNI152NLin6Asym') {
    params.set('space', String(payload.space));
  }
  if (Array.isArray(payload.coordinate) && payload.coordinate.length === 3 && payload.coordinate.every(Number.isFinite)) {
    const key = payload.coordParam === 'coord' ? 'coord' : 'mni';
    params.set(key, formatHashCoord(payload.coordinate));
  }
  const ids = Array.isArray(payload.regionIds)
    ? [...new Set(payload.regionIds.map(Number).filter(Number.isInteger))]
    : (Number.isInteger(payload.regionId) ? [payload.regionId] : []);
  if (ids.length) params.set('rid', ids.slice(0, 8).join(','));
  const rname = clampText(payload.regionName, 80);
  if (rname) params.set('rname', rname);
  const yeo7 = clampText(payload.yeo7, 48);
  if (yeo7) params.set('yeo7', yeo7);
  if (payload.lang === 'en' || payload.lang === 'zh') params.set('lang', payload.lang);

  const serialized = params.toString()
    .replace(/(?:mni|coord)=([^&]+)/, m => m.replaceAll('%2C', ','))
    .replace(/rid=([^&]+)/, m => m.replaceAll('%2C', ','));
  return `#${serialized}`;
}

export function parseHashCommand(hash = '', { availableAtlasIds = [], allowState = false } = {}) {
  const clean = String(hash || '').replace(/^#/, '').trim();
  if (!clean) return null;
  const search = clean.startsWith('?') ? clean : `?${clean}`;
  const params = new URLSearchParams(search);
  const bridgeKind = String(params.get('b') || '').trim().toLowerCase();
  if (bridgeKind === 'state' && !allowState) return null;

  const link = parseDeepLink(search, { availableAtlasIds });
  const lang = normalizeUiLang(params.get('lang'));
  const rawTheme = String(params.get('theme') || '').trim().toLowerCase();
  const theme = rawTheme === 'dark' || rawTheme === 'light' ? rawTheme : null;
  const rawSeq = params.get('seq');
  const parsedSeq = rawSeq !== null && /^\d+$/.test(rawSeq) ? Number(rawSeq) : null;
  const clearVal = String(params.get('clear') || '').trim().toLowerCase();
  const clear = clearVal === '1' || clearVal === 'true';
  const autoVal = String(params.get('auto') || '').trim().toLowerCase();
  const auto = autoVal === '1' || autoVal === 'true';

  if (bridgeKind === 'state' && !link.regionIds && params.get('rid')) {
    const ridList = params.get('rid')
      .split(',')
      .map(v => Number(v.trim()))
      .filter(Number.isSafeInteger);
    if (ridList.length) {
      link.regionId = ridList[0];
      link.regionIds = ridList;
      link.hasDeepLink = true;
    }
  }

  const hasDeepLink = Boolean(link.hasDeepLink || clear);
  if (!hasDeepLink && !lang && !theme) return null;
  return { ...link, hasDeepLink, lang, theme, seq: parsedSeq, clear, auto };
}

export function parseStartupCommand(search, hash, options) {
  const link = parseDeepLink(search, options);
  const command = parseHashCommand(hash, { ...options, allowState: true });
  if (!command) return link;
  const targetFields = ['coordinate', 'regionId', 'regionIds', 'regionQuery', 'query', 'mode'];
  if (command.clear || targetFields.some(key => command[key] != null)) {
    for (const key of targetFields) link[key] = null;
  }
  for (const [key, value] of Object.entries(command)) {
    if (value != null && key !== 'hasDeepLink') link[key] = value;
  }
  link.hasDeepLink ||= command.hasDeepLink;
  return link;
}

export function parseMessageCommand(data, { availableAtlasIds = [] } = {}) {
  if (!data || typeof data !== 'object' || data.type !== '3d-brain:query') return null;

  const atlasId = resolveAtlasId(data.atlas, availableAtlasIds);
  const lang = normalizeUiLang(data.lang);
  const rawTheme = String(data.theme || '').trim().toLowerCase();
  const theme = rawTheme === 'dark' || rawTheme === 'light' ? rawTheme : null;
  const clear = Boolean(data.clear);
  const rawMode = String(data.mode || '').trim().toLowerCase();
  const mode = rawMode === 'surface' || rawMode === 'volume' ? rawMode : null;
  const rawLens = String(data.lens || '').trim().toLowerCase();
  const lens = ['region', 'network', 'probe', 'function'].includes(rawLens) ? rawLens : null;

  let coordinate = null;
  const rawPoint = data.mni !== undefined ? data.mni : data.coord;
  if (Array.isArray(rawPoint) && rawPoint.length === 3 && rawPoint.every(n => Number.isFinite(Number(n)))) {
    coordinate = rawPoint.map(Number);
  } else if (typeof rawPoint === 'string' && rawPoint.trim()) {
    const parsed = parseCoordinateQuery(rawPoint);
    if (parsed.kind === 'coordinate') coordinate = parsed.point;
  }

  let regionId = null;
  let regionIds = null;
  let regionQuery = null;
  if (Array.isArray(data.region)) {
    const parsedIds = [...new Set(data.region.map(Number).filter(Number.isInteger))];
    if (parsedIds.length) {
      regionId = parsedIds[0];
      regionIds = parsedIds;
    }
  } else if (typeof data.region === 'number' && Number.isInteger(data.region)) {
    regionId = data.region;
    regionIds = [regionId];
  } else if (typeof data.region === 'string' && data.region.trim()) {
    const trimmed = data.region.trim();
    if (/^\d+(?:\s*,\s*\d+)+$/.test(trimmed)) {
      const parsedIds = [...new Set(trimmed.split(',').map(v => Number(v.trim())).filter(Number.isInteger))];
      if (parsedIds.length) {
        regionId = parsedIds[0];
        regionIds = parsedIds;
      }
    } else if (/^\d+$/.test(trimmed)) {
      regionId = Number(trimmed);
      regionIds = [regionId];
    } else {
      regionQuery = trimmed;
    }
  }

  let query = null;
  if (typeof data.query === 'string' && data.query.trim()) {
    const q = data.query.trim();
    const parsedQ = parseCoordinateQuery(q);
    if (!coordinate && parsedQ.kind === 'coordinate') coordinate = parsedQ.point;
    else if (regionId === null && !regionQuery) query = q;
  }

  const seq = Number.isInteger(data.seq) && data.seq >= 0 ? data.seq : null;
  const auto = Boolean(data.auto);
  const hasDeepLink = Boolean(atlasId || coordinate || regionId !== null || regionQuery || query || mode || lens || clear);
  if (!hasDeepLink && !lang && !theme) return null;
  return { atlasId, coordinate, regionId, regionIds, regionQuery, query, mode, lens, lang, theme, seq, clear, auto, hasDeepLink };
}

export function initEmbedBridge({
  window: win = globalThis.window,
  document: doc = globalThis.document,
  getAvailableAtlasIds = () => [],
  onCommand = () => {},
} = {}) {
  const search = win?.location?.search || '';
  const embedMode = parseEmbedMode(search);
  const embedded = Boolean(embedMode);
  const host = parseEmbedHost(search);
  const theme = parseEmbedTheme(search);

  if (embedded && doc?.documentElement) {
    doc.documentElement.dataset.embed = 'true';
    doc.documentElement.dataset.embedMode = embedMode;
    if (host) doc.documentElement.dataset.host = host;
  }

  if (win) {
    win.addEventListener('hashchange', () => {
      const cmd = parseHashCommand(win.location?.hash || '', { availableAtlasIds: getAvailableAtlasIds() });
      if (cmd) onCommand(cmd);
    });

    win.addEventListener('message', event => {
      const cmd = parseMessageCommand(event?.data, { availableAtlasIds: getAvailableAtlasIds() });
      if (cmd) onCommand(cmd);
    });
  }

  let stateTimer = null;
  let lastEmittedHash = '';
  let pendingHash = '';

  function flushHashState() {
    stateTimer = null;
    if (!pendingHash || pendingHash === lastEmittedHash) return;
    lastEmittedHash = pendingHash;
    try {
      if (typeof win?.history?.replaceState === 'function') {
        win.history.replaceState(null, '', pendingHash);
      }
    } catch { /* ignore history restrictions */ }
  }

  function notifyState(payload, { immediate = false } = {}) {
    try {
      if (win?.parent && win.parent !== win) {
        win.parent.postMessage({ type: '3d-brain:state', ...payload }, '*');
      }
    } catch { /* ignore cross-origin restrictions */ }

    const useHashChannel = embedded && (host === 'zotero' || host === 'zotero-sidebar' || win?.parent === win);
    if (!useHashChannel || typeof win?.history?.replaceState !== 'function') return;

    const nextHash = serializeStateHash(payload);
    if (nextHash === lastEmittedHash && !immediate) return;
    pendingHash = nextHash;
    if (immediate) {
      if (stateTimer !== null) clearTimeout(stateTimer);
      flushHashState();
      return;
    }
    if (stateTimer !== null) clearTimeout(stateTimer);
    stateTimer = setTimeout(flushHashState, 60);
  }

  return { embedded, embedMode, host, theme, notifyState };
}
