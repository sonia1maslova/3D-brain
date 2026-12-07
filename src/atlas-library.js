import { composeLayeredVolume, parseLabels, parseNifti } from './volume.js';
import { sha256Bytes } from './custom-analysis.js';
import { sampleCoordinateLabels } from './coordinate-search.js';
import { buildVersionedAssetUrl, fetchVerifiedAssetBytes } from './verified-fetch.js';

export const REFERENCE_SPACE = 'MNI152NLin6Asym';
export const ANATOMICAL_ATLAS = 'anatomical-mni152';
export const SCHAEFER_ATLAS = 'schaefer100';

export function createAtlasLibrary(
  entries,
  { fetcher = globalThis.fetch, location = globalThis.location } = {}
) {
  const definitions = new Map(entries.map(entry => [entry.id, entry]));
  const volumes = new Map(), results = new Map();

  const fromCache = (cache, id, read) => {
    if (!definitions.has(id)) throw Error('找不到所选图谱。');
    if (!cache.has(id)) cache.set(id, read(definitions.get(id)).catch(error => { cache.delete(id); throw error; }));
    return cache.get(id);
  };

  async function readBytes(asset) {
    const url = buildVersionedAssetUrl(asset.file, location?.href, asset.sha256);
    return fetchVerifiedAssetBytes({
      url,
      expectedSha256: asset.sha256,
      computeSha256: sha256Bytes,
      fetcher,
      formatHttpError: status => `无法读取 ${asset.file}（${status}）`,
      formatHashError: () => `图谱文件校验失败：${asset.file}`,
    });
  }
  const decodeText = bytes => new TextDecoder().decode(bytes);
  const readJSON = async asset => JSON.parse(decodeText(await readBytes(asset)));

  async function readVolume(entry) {
    if (entry.id === SCHAEFER_ATLAS) {
      const [bytes, table] = await Promise.all([readBytes(entry.grid), readBytes(entry.labels)]);
      const volume = await parseNifti(bytes, entry.title);
      volume.warnings.push('Schaefer 100 仅覆盖大脑皮层。');
      return { entry, volume, labels: parseLabels(decodeText(table)) };
    }

    const [manifestBytes, sources, license] = await Promise.all([readBytes(entry.manifest), readBytes(entry.sources), readBytes(entry.license)]);
    const manifest = JSON.parse(decodeText(manifestBytes));
    if (manifest.id !== entry.id || manifest.space !== entry.space || manifest.version !== entry.version) throw Error('图谱版本与目录不一致。');
    const originalFiles = { 'atlas.json': manifestBytes, 'SOURCES.md': sources, 'LICENSE.txt': license };
    const loadedLayers = await Promise.all(manifest.layers.map(async layer => {
      const bytes = await readBytes({ ...layer, file: entry.directory + layer.file });
      const parsed = await parseNifti(bytes, layer.file);
      const readIds = new Set(parsed.regions.map(region => region.id));
      if (readIds.size !== layer.label_ids.length || !layer.label_ids.every(id => readIds.has(id))) throw Error(`标签层编号与清单不一致：${layer.file}`);
      return { file: layer.file, bytes, parsed };
    }));
    const layers = loadedLayers.map(item => {
      originalFiles[item.file] = item.bytes;
      return item.parsed;
    });
    const volume = composeLayeredVolume(entry.title, layers);
    const labels = new Map(manifest.labels.map(row => [row.id, {
      name: row.source_name, nameZh: row.name_zh, nameEn: row.name_en, aliases: row.aliases,
      hemisphere: row.hemisphere, relatedTerms: row.related_terms, color: row.color,
    }]));
    if (labels.size !== volume.regions.length || !volume.regions.every(region => labels.has(region.id))) throw Error('标签名称与体素编号不一致。');
    volume.deepRegionIds = new Set(manifest.labels.filter(row => ['subcortex', 'subcortical', 'brainstem'].includes(row.group)).map(row => row.id));
    return { entry, volume, labels, originalFiles };
  }

  const getVolume = id => fromCache(volumes, id, readVolume);
  const getResults = id => fromCache(results, id, async entry => {
    if (!entry.results) return null;
    const [functional, network] = await Promise.all([
      entry.results.functional ? readJSON(entry.results.functional) : Promise.resolve(null),
      entry.results.network ? readJSON(entry.results.network) : Promise.resolve(null),
    ]);
    return { functional, network };
  });

  async function compare(point, space) {
    if (space !== REFERENCE_SPACE) return [];
    return Promise.all(entries.filter(entry => entry.space === space).map(async entry => {
      try {
        const { volume, labels } = await getVolume(entry.id);
        const located = sampleCoordinateLabels(volume, point);
        return { entry, inside: located !== null, ids: located?.ids || [], labels };
      } catch {
        return { entry, unavailable: true, ids: [] };
      }
    }));
  }

  return { entries, getVolume, getResults, compare };
}
