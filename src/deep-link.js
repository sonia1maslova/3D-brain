import { parseCoordinateQuery } from './coordinate-search.js';

export const LAST_ATLAS_STORAGE_KEY = '3d-brain-last-atlas-v1';
export const CANONICAL_APP_URL = 'https://3d-brain.pages.dev/';

const VALID_LENSES = new Set(['region', 'network', 'probe', 'function']);

export const ATLAS_ALIASES = Object.freeze({
  'anatomical-mni152': 'anatomical-mni152',
  'harvard-oxford': 'anatomical-mni152',
  harvardoxford: 'anatomical-mni152',
  ho: 'anatomical-mni152',
  anatomical: 'anatomical-mni152',
  aal: 'aal3',
  aal3: 'aal3',
  brainnetome: 'brainnetome246',
  brainnetome246: 'brainnetome246',
  bn: 'brainnetome246',
  bn246: 'brainnetome246',
  glasser: 'glasser360',
  glasser360: 'glasser360',
  'hcp-mmp1': 'glasser360',
  'hcp-mmp1.0': 'glasser360',
  mmp: 'glasser360',
  mmp1: 'glasser360',
  hcpmmp1: 'glasser360',
  brodmann: 'brodmann',
  ba: 'brodmann',
  brodmann78: 'brodmann',
  'brodmann-pijn': 'brodmann',
  schaefer: 'schaefer100',
  schaefer100: 'schaefer100',
  s100: 'schaefer100',
  schaefer200: 'schaefer200',
  s200: 'schaefer200',
  'desikan-killiany': 'desikan-killiany',
  desikan: 'desikan-killiany',
  dk: 'desikan-killiany',
  destrieux: 'destrieux2009',
  destrieux2009: 'destrieux2009',
  hcp1065: 'hcp1065-tracts',
  'hcp-1065': 'hcp1065-tracts',
  'hcp1065-tracts': 'hcp1065-tracts',
  tracts: 'hcp1065-tracts',
  streamlines: 'hcp1065-tracts',
  wm: 'hcp1065-tracts',
  'white-matter': 'hcp1065-tracts',
  mouse: 'mouse-ccfv3',
  ccfv3: 'mouse-ccfv3',
  allen: 'mouse-ccfv3',
  'allen-mouse': 'mouse-ccfv3',
  'mouse-ccfv3': 'mouse-ccfv3',
  macaque: 'macaque-nmt2',
  monkey: 'macaque-nmt2',
  nmt: 'macaque-nmt2',
  nmt2: 'macaque-nmt2',
  nmtv2: 'macaque-nmt2',
  charm: 'macaque-nmt2',
  sarm: 'macaque-nmt2',
  'macaque-nmt2': 'macaque-nmt2',
});

export function resolveAtlasId(raw, availableAtlasIds = []) {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean) return null;
  const available = new Map(availableAtlasIds.map(id => [String(id).toLowerCase(), id]));
  if (available.has(clean)) return available.get(clean);
  const aliased = ATLAS_ALIASES[clean];
  if (aliased && available.has(aliased.toLowerCase())) return available.get(aliased.toLowerCase());
  return null;
}

export function parseDeepLink(search = '', { availableAtlasIds = [] } = {}) {
  let params;
  try {
    params = new URLSearchParams(search || '');
  } catch {
    return {
      atlasId: null,
      coordinate: null,
      regionId: null,
      regionIds: null,
      regionQuery: null,
      query: null,
      mode: null,
      lens: null,
      hasDeepLink: false,
    };
  }

  const atlasId = resolveAtlasId(params.get('atlas'), availableAtlasIds);

  const rawMode = String(params.get('mode') || '').trim().toLowerCase();
  const mode = rawMode === 'surface' || rawMode === 'volume' ? rawMode : null;

  const rawLens = String(params.get('lens') || '').trim().toLowerCase();
  const lens = VALID_LENSES.has(rawLens) ? rawLens : null;

  let coordinate = null;
  const rawMni = params.get('mni') ?? params.get('coord');
  if (rawMni && rawMni.trim()) {
    const parsed = parseCoordinateQuery(rawMni);
    if (parsed.kind === 'coordinate') coordinate = parsed.point;
  }

  let regionId = null;
  let regionIds = null;
  let regionQuery = null;
  const rawRegion = String(params.get('region') || '').trim();
  if (rawRegion) {
    if (/^\d+(?:\s*,\s*\d+)+$/.test(rawRegion)) {
      const parsedIds = [...new Set(rawRegion.split(',').map(v => Number(v.trim())).filter(Number.isSafeInteger))];
      if (parsedIds.length) {
        regionId = parsedIds[0];
        regionIds = parsedIds;
      }
    } else if (/^\d+$/.test(rawRegion)) {
      regionId = Number(rawRegion);
      regionIds = [regionId];
    } else {
      regionQuery = rawRegion;
    }
  }

  let query = null;
  const rawQ = String(params.get('q') || '').trim();
  if (rawQ) {
    const parsedQ = parseCoordinateQuery(rawQ);
    if (!coordinate && parsedQ.kind === 'coordinate') {
      coordinate = parsedQ.point;
    } else if (!regionId && !regionQuery) {
      query = rawQ;
    }
  }

  const hasDeepLink = Boolean(atlasId || coordinate || regionId !== null || regionQuery || query || mode || lens);
  return { atlasId, coordinate, regionId, regionIds, regionQuery, query, mode, lens, hasDeepLink };
}

export function chooseInitialAtlasId({
  deepLinkAtlasId = null,
  storage = null,
  availableAtlasIds = [],
  fallbackId = '',
  storageKey = LAST_ATLAS_STORAGE_KEY,
} = {}) {
  if (deepLinkAtlasId && availableAtlasIds.includes(deepLinkAtlasId)) return deepLinkAtlasId;
  try {
    const stored = resolveAtlasId(storage?.getItem(storageKey), availableAtlasIds);
    if (stored) return stored;
  } catch { /* ignore storage errors */ }
  return fallbackId;
}

export function persistLastAtlasId(id, storage = null, storageKey = LAST_ATLAS_STORAGE_KEY) {
  if (!id || !storage) return;
  try { storage.setItem(storageKey, String(id)); }
  catch { /* ignore storage errors */ }
}

function formatCoordParam(point) {
  return point.map(n => {
    const rounded = Number(Number(n).toFixed(1));
    return Object.is(rounded, -0) ? '0' : String(rounded);
  }).join(',');
}

export function buildShareUrl({
  locationHref = '',
  mode = 'volume',
  atlasId = null,
  regionId = null,
  regionIds = null,
  coordinate = null,
  coordParam = 'mni',
  lens = null,
  lang = 'zh',
  canonicalOrigin = CANONICAL_APP_URL,
} = {}) {
  let base;
  try {
    const parsed = new URL(locationHref || canonicalOrigin);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      base = new URL(parsed.pathname, parsed.origin);
    } else {
      base = new URL(canonicalOrigin);
    }
  } catch {
    base = new URL(canonicalOrigin);
  }

  const params = new URLSearchParams();
  if (mode === 'surface') {
    params.set('mode', 'surface');
  } else if (atlasId) {
    params.set('atlas', atlasId);
  }

  const normalizedRegionIds = Array.isArray(regionIds) || regionIds instanceof Set
    ? [...new Set([...regionIds].map(Number).filter(Number.isFinite))]
    : [];

  if (mode !== 'surface' && Array.isArray(coordinate) && coordinate.length === 3 && coordinate.every(Number.isFinite)) {
    params.set(coordParam === 'coord' ? 'coord' : 'mni', formatCoordParam(coordinate));
  } else if (normalizedRegionIds.length > 1) {
    params.set('region', normalizedRegionIds.join(','));
  } else if (regionId !== null && regionId !== undefined && Number.isFinite(Number(regionId))) {
    params.set('region', String(regionId));
  } else if (lens && VALID_LENSES.has(lens) && lens !== 'region') {
    params.set('lens', lens);
  }

  if (lang === 'en') params.set('lang', 'en');

  const query = params.toString()
    .replace(/(?:mni|coord)=([^&]+)/, m => m.replaceAll('%2C', ','))
    .replace(/region=([^&]+)/, m => m.replaceAll('%2C', ','));
  return query ? `${base.href}?${query}` : base.href;
}
