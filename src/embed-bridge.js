import { parseDeepLink, resolveAtlasId } from './deep-link.js';
import { parseCoordinateQuery } from './coordinate-search.js';
import { normalizeUiLang } from './i18n.js';

export function isEmbedMode(search = '') {
  try {
    const val = String(new URLSearchParams(search || '').get('embed') || '').trim().toLowerCase();
    return val === '1' || val === 'true' || val === 'yes';
  } catch {
    return false;
  }
}

export function parseHashCommand(hash = '', { availableAtlasIds = [] } = {}) {
  const clean = String(hash || '').replace(/^#/, '').trim();
  if (!clean) return null;
  const search = clean.startsWith('?') ? clean : `?${clean}`;
  const link = parseDeepLink(search, { availableAtlasIds });
  const lang = normalizeUiLang(new URLSearchParams(search).get('lang'));
  if (!link.hasDeepLink && !lang) return null;
  return { ...link, lang };
}

export function parseStartupCommand(search, hash, options) {
  const link = parseDeepLink(search, options);
  const command = parseHashCommand(hash, options);
  if (!command) return link;
  const targetFields = ['coordinate', 'regionId', 'regionIds', 'regionQuery', 'query'];
  if (targetFields.some(key => command[key] != null)) {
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
  const rawMode = String(data.mode || '').trim().toLowerCase();
  const mode = rawMode === 'surface' || rawMode === 'volume' ? rawMode : null;
  const rawLens = String(data.lens || '').trim().toLowerCase();
  const lens = ['region', 'network', 'probe', 'function'].includes(rawLens) ? rawLens : null;

  let coordinate = null;
  if (Array.isArray(data.mni) && data.mni.length === 3 && data.mni.every(n => Number.isFinite(Number(n)))) {
    coordinate = data.mni.map(Number);
  } else if (typeof data.mni === 'string' && data.mni.trim()) {
    const parsed = parseCoordinateQuery(data.mni);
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

  const hasDeepLink = Boolean(atlasId || coordinate || regionId !== null || regionQuery || query || mode || lens);
  if (!hasDeepLink && !lang) return null;
  return { atlasId, coordinate, regionId, regionIds, regionQuery, query, mode, lens, lang, hasDeepLink };
}

export function initEmbedBridge({
  window: win = globalThis.window,
  document: doc = globalThis.document,
  getAvailableAtlasIds = () => [],
  onCommand = () => {},
} = {}) {
  const embedded = isEmbedMode(win?.location?.search || '');
  if (embedded && doc?.documentElement) {
    doc.documentElement.dataset.embed = 'true';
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

  function notifyState(payload) {
    try {
      if (win?.parent && win.parent !== win) {
        win.parent.postMessage({ type: '3d-brain:state', ...payload }, '*');
      }
    } catch { /* ignore cross-origin restrictions */ }
  }

  return { embedded, notifyState };
}
