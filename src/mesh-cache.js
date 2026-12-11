const DB_NAME = '3d-brain-mesh-cache';
const DB_VERSION = 2;
const STORE_NAME = 'atlases';
const META_STORE_NAME = 'meta';
const CACHE_ALGO_VERSION = 'v1';
const MAX_CACHED_ATLASES = 4;

/** Build a deterministic cache key for verified catalog atlases, or null for custom uploads. */
export function buildMeshCacheKey(volume, { smoothVox = 0, smoothingLevel = 0, meshRetention = 1 } = {}) {
  if (!volume || meshRetention !== 1) return null;
  const entry = volume.atlasEntry;
  if (!entry?.id) return null;
  const fingerprint = entry.manifest?.sha256 || entry.grid?.sha256 || null;
  if (!fingerprint) return null;
  return `${CACHE_ALGO_VERSION}|${entry.id}|${fingerprint.slice(0, 16)}|sv=${smoothVox}|sm=${smoothingLevel}|ret=1`;
}

/** Pack per-region meshes from BrainScene into a single compact binary record for IndexedDB. */
export function packRegionMeshes(regionsIterable, { key, smoothVox = 0, smoothingLevel = 0 }) {
  const entries = [];
  let totalVertices = 0;
  let totalIndices = 0;
  for (const mesh of regionsIterable) {
    const posAttr = mesh.geometry?.getAttribute?.('position');
    const concavAttr = mesh.geometry?.getAttribute?.('concavity');
    const origPos = mesh.userData?.originalPositions;
    const origIdx = mesh.userData?.originalIndices;
    if (!posAttr?.array?.length || !origPos?.length || !origIdx?.length) continue;
    const vCount = origPos.length / 3;
    const iCount = origIdx.length;
    entries.push({
      id: mesh.userData.regionId,
      positions: posAttr.array,
      originalPositions: origPos,
      indices: origIdx,
      concavity: concavAttr?.array,
      vCount,
      iCount,
    });
    totalVertices += vCount;
    totalIndices += iCount;
  }
  if (!entries.length) return null;

  const regionIds = new Int32Array(entries.length);
  const vertexOffsets = new Uint32Array(entries.length + 1);
  const indexOffsets = new Uint32Array(entries.length + 1);
  const positions = new Float32Array(totalVertices * 3);
  const storeOriginal = smoothingLevel > 0;
  const originalPositions = storeOriginal ? new Float32Array(totalVertices * 3) : null;
  const indices = new Uint32Array(totalIndices);
  const concavity = new Uint8Array(totalVertices);

  let vCursor = 0;
  let iCursor = 0;
  for (let i = 0; i < entries.length; i++) {
    const item = entries[i];
    regionIds[i] = item.id;
    vertexOffsets[i] = vCursor;
    indexOffsets[i] = iCursor;
    positions.set(item.positions, vCursor * 3);
    if (originalPositions) originalPositions.set(item.originalPositions, vCursor * 3);
    indices.set(item.indices, iCursor);
    if (item.concavity && item.concavity.length === item.vCount) {
      concavity.set(item.concavity, vCursor);
    }
    vCursor += item.vCount;
    iCursor += item.iCount;
  }
  vertexOffsets[entries.length] = vCursor;
  indexOffsets[entries.length] = iCursor;

  return {
    key,
    updatedAt: Date.now(),
    smoothVox,
    smoothingLevel,
    regionIds,
    vertexOffsets,
    indexOffsets,
    positions,
    originalPositions,
    indices,
    concavity,
  };
}

/** Unpack a stored binary record into addRegion()-compatible region payloads. */
export function unpackRegionMeshes(record) {
  if (!record?.regionIds?.length || !record.positions || !record.indices) return null;
  const count = record.regionIds.length;
  const out = new Array(count);
  for (let i = 0; i < count; i++) {
    const vStart = record.vertexOffsets[i];
    const vEnd = record.vertexOffsets[i + 1];
    const iStart = record.indexOffsets[i];
    const iEnd = record.indexOffsets[i + 1];
    const positions = record.positions.slice(vStart * 3, vEnd * 3);
    const originalPositions = record.originalPositions
      ? record.originalPositions.slice(vStart * 3, vEnd * 3)
      : positions.slice();
    const indices = record.indices.slice(iStart, iEnd);
    const concavity = record.concavity ? record.concavity.slice(vStart, vEnd) : null;
    out[i] = {
      id: record.regionIds[i],
      positions,
      originalPositions,
      indices,
      concavity,
      smoothVox: record.smoothVox,
      smoothingLevel: record.smoothingLevel,
      welded: true,
    };
  }
  return out;
}

let dbPromise = null;

function openCacheDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise(resolve => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(META_STORE_NAME)) {
          db.createObjectStore(META_STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

export async function loadCachedAtlasMeshes(key) {
  if (!key) return null;
  const db = await openCacheDb();
  if (!db) return null;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => {
        const record = req.result;
        if (!record) { resolve(null); return; }
        resolve(unpackRegionMeshes(record));
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveCachedAtlasMeshes(record) {
  if (!record?.key) return false;
  const db = await openCacheDb();
  if (!db) return false;
  return new Promise(resolve => {
    try {
      const tx = db.transaction([STORE_NAME, META_STORE_NAME], 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const meta = tx.objectStore(META_STORE_NAME);
      store.put(record);
      meta.put({ key: record.key, updatedAt: record.updatedAt || Date.now() });
      const allMetaReq = meta.getAll();
      allMetaReq.onsuccess = () => {
        const rows = allMetaReq.result || [];
        if (rows.length <= MAX_CACHED_ATLASES) return;
        rows.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        for (const stale of rows.slice(MAX_CACHED_ATLASES)) {
          store.delete(stale.key);
          meta.delete(stale.key);
        }
      };
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}
