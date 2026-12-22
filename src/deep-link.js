import { parseCoordinateQuery } from './coordinate-search.js';

export const LAST_ATLAS_STORAGE_KEY = '3d-brain-last-atlas-v1';
export const CANONICAL_APP_URL = 'https://3d-brain.pages.dev/';

const VALID_LENSES = new Set(['region', 'network', 'probe', 'function', 'gene', 'maps']);

export const VIEW_STATE_VERSION = 1;
export const MAX_SHARED_STATE_POINTS = 25;
export const MAX_ENCODED_STATE_LENGTH = 1600;

function safeString(value, limit) {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f-\u009f<>"']/.test(value)) return null;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= limit ? trimmed : null;
}

function validVector(value) {
  return Array.isArray(value) && value.length === 3
    && [value[0], value[1], value[2]].every(Number.isFinite);
}

function cameraVector(value) {
  if (!validVector(value) || value.some(axis => Math.abs(axis) > 1e5)) return null;
  return value.map(axis => Number(axis.toFixed(1)) + 0);
}

function validMni(xyz) {
  return validVector(xyz) && Math.abs(xyz[0]) <= 120
    && Math.abs(xyz[1]) <= 140 && Math.abs(xyz[2]) <= 120;
}

function shellPreset(value) {
  return value === 'frosted' || value === 'xray' ? value : null;
}

function normalizeZoom(value) {
  if (!Number.isFinite(value) || value <= 0 || value > 100) return 1;
  if (Math.abs(value - 1) < 0.005) return 1;
  return Math.max(0.01, Number(value.toFixed(2)));
}

function clampExplode(value) {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

function compactView(state) {
  const wire = { v: VIEW_STATE_VERSION };
  const position = cameraVector(state.position);
  const target = cameraVector(state.target);
  const zoom = normalizeZoom(state.zoom);
  const background = safeString(state.background, 32);
  const shellStyle = shellPreset(state.shellStyle);
  const explode = Number(clampExplode(state.explode).toFixed(2));
  const networkId = safeString(state.networkId, 64);
  const functionId = safeString(state.functionId, 64);

  if (position) wire.p = position;
  if (target) wire.t = target;
  if (zoom !== 1) wire.z = zoom;
  if (background) wire.bg = background;
  if (shellStyle) wire.sh = shellStyle;
  if (explode > 0) wire.ex = explode;
  if (state.linkedTracts === true) wire.lt = 1;
  if (networkId) wire.nw = networkId;
  if (functionId) wire.fn = functionId;
  return wire;
}

function compactPoint(point, keepLabel) {
  const tuple = [...point.xyz];
  const label = keepLabel && typeof point.label === 'string' ? point.label.trim() : '';
  if (Number.isFinite(point.stat)) {
    const type = ['t', 'z'].includes(point.statType) ? point.statType : 's';
    tuple.push(label, point.stat, type);
  } else if (label) {
    tuple.push(label);
  }
  return tuple;
}

function encodeWire(wire, limit) {
  if (Object.keys(wire).length === 1) return null;
  const json = JSON.stringify(wire);
  // Skip base64 conversion for oversized labels, including large pasted text.
  if (json.length > limit) return null;
  const bytes = new TextEncoder().encode(json);
  if (Math.ceil(bytes.length * 4 / 3) > limit) return null;
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function encodeViewState(state, {
  maxPoints = MAX_SHARED_STATE_POINTS,
  maxEncodedLength = MAX_ENCODED_STATE_LENGTH,
} = {}) {
  const wire = compactView(state ?? {});
  const valid = Array.isArray(state?.points)
    ? state.points.filter(point => validMni(point?.xyz))
    : [];
  const points = valid.slice(0, Math.max(0, maxPoints));
  let truncatedPoints = valid.length - points.length;
  if (points.length) wire.pts = points.map(point => compactPoint(point, true));
  let encoded = encodeWire(wire, maxEncodedLength);
  const exceededLimit = !encoded && Object.keys(wire).length > 1;

  // Preserve all coordinates and statistics before sacrificing any trailing points.
  if (exceededLimit && points.length) {
    wire.pts = points.map(point => compactPoint(point, false));
    encoded = encodeWire(wire, maxEncodedLength);
    while (!encoded && wire.pts?.length) {
      wire.pts.pop();
      truncatedPoints++;
      if (!wire.pts.length) delete wire.pts;
      encoded = encodeWire(wire, maxEncodedLength);
    }
  }
  return { encoded, truncatedPoints, exceededLimit };
}

function decodePoints(tuples) {
  if (!Array.isArray(tuples)) return null;
  const points = [];
  for (const tuple of tuples) {
    if (!Array.isArray(tuple) || tuple.length > 6) continue;
    const xyz = tuple.slice(0, 3);
    if (!validMni(xyz)) continue;
    const label = typeof tuple[3] === 'string' ? tuple[3].trim() : '';
    const stat = Number.isFinite(tuple[4]) ? tuple[4] + 0 : null;
    let statType = null;
    if (stat !== null) statType = ['t', 'z'].includes(tuple[5]) ? tuple[5] : 'stat';
    points.push({
      id: 'pt-' + (points.length + 1),
      xyz: xyz.map(axis => axis + 0),
      label,
      stat,
      statType,
    });
    if (points.length === MAX_SHARED_STATE_POINTS) break;
  }
  return points.length ? points : null;
}

export function decodeViewState(encoded) {
  if (typeof encoded !== 'string' || encoded.length > MAX_ENCODED_STATE_LENGTH * 4) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(encoded) || encoded.length % 4 === 1) return null;
  try {
    const binary = atob(encoded.replaceAll('-', '+').replaceAll('_', '/'));
    const bytes = Uint8Array.from(binary, symbol => symbol.charCodeAt(0));
    const json = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const wire = JSON.parse(json);
    if (wire?.v !== VIEW_STATE_VERSION || Array.isArray(wire)) return null;
    return {
      v: VIEW_STATE_VERSION,
      position: cameraVector(wire.p),
      target: cameraVector(wire.t),
      zoom: normalizeZoom(wire.z),
      background: safeString(wire.bg, 32),
      shellStyle: shellPreset(wire.sh),
      explode: clampExplode(wire.ex),
      linkedTracts: wire.lt === 1 || wire.lt === true,
      networkId: safeString(wire.nw, 64),
      functionId: safeString(wire.fn, 64),
      points: decodePoints(wire.pts),
    };
  } catch {
    // A damaged optional payload must not prevent opening the original deep link.
    return null;
  }
}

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
      state: null,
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
      const ids = rawRegion.split(',').map(Number).filter(Number.isSafeInteger);
      const parsedIds = [...new Set(ids)];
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

  const state = decodeViewState(params.get('vstate'));
  const hasDeepLink = Boolean(
    atlasId || coordinate || regionId !== null || regionQuery || query || mode || lens || state,
  );
  return {
    atlasId, coordinate, regionId, regionIds, regionQuery, query, mode, lens, state, hasDeepLink,
  };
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

export function buildShareUrl(options) {
  return buildShareUrlWithMeta(options).url;
}

export function buildShareUrlWithMeta({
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
  state = null,
  maxPoints,
  maxEncodedLength,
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

  if (mode !== 'surface' && validVector(coordinate)) {
    params.set(coordParam === 'coord' ? 'coord' : 'mni', formatCoordParam(coordinate));
  } else if (normalizedRegionIds.length >= 1) {
    params.set('region', normalizedRegionIds.join(','));
  } else if (regionId !== null && regionId !== undefined && Number.isFinite(Number(regionId))) {
    params.set('region', String(regionId));
  }
  if (lens && VALID_LENSES.has(lens) && lens !== 'region') {
    params.set('lens', lens);
  }

  if (lang === 'en') params.set('lang', 'en');
  const { encoded, truncatedPoints, exceededLimit } = encodeViewState(state, {
    maxPoints,
    maxEncodedLength,
  });
  if (encoded) params.set('vstate', encoded);

  const query = params.toString()
    .replace(/(?:mni|coord|region)=([^&]+)/g, match => match.replaceAll('%2C', ','));
  const url = query ? `${base.href}?${query}` : base.href;
  return { url, truncatedPoints, exceededLimit };
}
