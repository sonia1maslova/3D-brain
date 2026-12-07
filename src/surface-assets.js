import { decodeSurfaceTemplate } from './surface-data.js';
import { sha256Bytes } from './custom-analysis.js';
import { buildVersionedAssetUrl, fetchVerifiedAssetBytes } from './verified-fetch.js';

function collectDeclaredHashes(manifest) {
  const hashes = new Map();
  const record = item => {
    if (item && typeof item.file === 'string' && typeof item.sha256 === 'string') {
      hashes.set(item.file, item.sha256);
    }
  };
  record(manifest?.demo);
  for (const item of Object.values(manifest?.demo?.giftiLabels || {})) record(item);
  for (const template of manifest?.templates || []) {
    for (const item of Object.values(template.hemispheres || {})) record(item);
    for (const item of Object.values(template.demoLabels || {})) record(item);
    for (const shape of Object.values(template.optionalShapes || {})) {
      for (const item of Object.values(shape || {})) record(item);
    }
  }
  return hashes;
}

/**
 * Supports both embedded Base64 assets (single-file offline builds) and
 * lazy SHA-256-verified HTTP fetching (online web builds, keeping initial JS lean).
 */
export function createSurfaceAssetStore(
  bundle,
  { fetcher = globalThis.fetch, location = globalThis.location } = {}
) {
  const templateCache = new Map();
  const bytesCache = new Map();
  const declaredHashes = collectDeclaredHashes(bundle?.manifest);
  const embedded = bundle?.files || null;
  const basePath = bundle?.baseUrl || './surface/';

  async function loadBytes(name) {
    if (embedded && embedded[name]) {
      return Uint8Array.from(atob(embedded[name]), value => value.charCodeAt(0));
    }
    if (typeof fetcher !== 'function') {
      throw Error('未找到内置表面资源：' + name);
    }
    const base = location?.href ? new URL(basePath, location.href) : new URL(basePath);
    const expected = declaredHashes.get(name);
    const url = buildVersionedAssetUrl(name, base.href, expected);
    return fetchVerifiedAssetBytes({
      url,
      expectedSha256: expected,
      computeSha256: globalThis.crypto?.subtle ? sha256Bytes : async () => null,
      fetcher,
      formatHttpError: status => `无法读取表面资源 ${name}（HTTP ${status}）`,
      formatHashError: () => `表面资源校验失败：${name}`,
    });
  }

  function bytes(name) {
    if (!bytesCache.has(name)) {
      const promise = loadBytes(name).catch(error => {
        bytesCache.delete(name);
        throw error;
      });
      bytesCache.set(name, promise);
    }
    return bytesCache.get(name);
  }

  return {
    manifest: bundle.manifest,
    bytes,
    async file(name) {
      const raw = await bytes(name);
      return new File([raw], name, { type: 'application/octet-stream' });
    },
    template(id) {
      if (templateCache.has(id)) return templateCache.get(id);
      const metadata = bundle.manifest.templates.find(item => item.id === id);
      if (!metadata) return Promise.reject(Error('请选择有效的标准表面模板。'));
      const promise = Promise.all(
        Object.entries(metadata.hemispheres).map(async ([side, item]) => [
          side,
          decodeSurfaceTemplate(await bytes(item.file)),
        ])
      )
        .then(entries => ({ ...metadata, hemispheres: Object.fromEntries(entries) }))
        .catch(error => {
          templateCache.delete(id);
          throw error;
        });
      templateCache.set(id, promise);
      return promise;
    },
  };
}
