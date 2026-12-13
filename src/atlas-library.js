import { composeLayeredVolume, parseLabels, parseNifti } from './volume.js';
import { sha256Bytes } from './custom-analysis.js';
import { sampleCoordinateLabels } from './coordinate-search.js';
import { buildVersionedAssetUrl, fetchVerifiedAssetBytes } from './verified-fetch.js';
import { decodeTractBinary, sampleStreamlineBundles } from './tract-layer.js';

export const REFERENCE_SPACE = 'MNI152NLin6Asym';
export const ANATOMICAL_ATLAS = 'anatomical-mni152';
export const SCHAEFER_ATLAS = 'schaefer100';
export const SCHAEFER_FILENAME = 'Schaefer100_2mm.nii.gz';

// Keep the menu and download handler in sync without building a ZIP to render the menu.
export function getAtlasExport(volume) {
  const assets = volume?.verifiedAssets;
  if (assets?.length === 1 && assets[0].kind === 'nifti') {
    const name = assets[0].name;
    const bytes = volume.originalFiles?.[name];
    if (bytes) return { name, bytes, extension: '.nii.gz' };
  }
  if (volume?.demoOriginalBytes) {
    return { name: SCHAEFER_FILENAME, bytes: volume.demoOriginalBytes, extension: '.nii.gz' };
  }
  if (volume?.originalFiles) {
    return { name: `${volume.atlasEntry.id}.zip`, files: volume.originalFiles, extension: '.zip' };
  }
  return { name: 'brain_atlas.nii', extension: '.nii' };
}

export function createAtlasLibrary(
  entries,
  { fetcher = globalThis.fetch, location = globalThis.location } = {}
) {
  const definitions = new Map(entries.map(entry => [entry.id, entry]));
  const volumes = new Map();
  const networkResults = new Map();
  const functionalResults = new Map();
  const results = new Map();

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

  async function readDataAsset(asset, kind, name) {
    const bytes = await readBytes(asset);
    const sha256 = asset.sha256 || await sha256Bytes(bytes);
    const metadata = { name, file: asset.file, sha256, bytes: bytes.byteLength, kind };
    return { bytes, metadata };
  }

  async function readVolume(entry) {
    if (entry.id === SCHAEFER_ATLAS) {
      const [grid, table, sources, license] = await Promise.all([
        readDataAsset(entry.grid, 'nifti', SCHAEFER_FILENAME),
        readBytes(entry.labels),
        entry.sources && readBytes(entry.sources),
        entry.license && readBytes(entry.license),
      ]);
      const { bytes, metadata } = grid;
      const originalFiles = {
        [SCHAEFER_FILENAME]: bytes,
        'Schaefer100_labels.txt': table,
        ...(sources ? { 'sources.md': sources } : {}),
        ...(license ? { 'CBIG-LICENSE.txt': license } : {}),
      };
      const volume = await parseNifti(bytes, entry.title);
      volume.warnings.push('Schaefer 100 仅覆盖大脑皮层。');
      const labels = parseLabels(decodeText(table));
      return { entry, volume, labels, originalFiles, verifiedAssets: [metadata] };
    }

    const [manifestBytes, sources, license] = await Promise.all([readBytes(entry.manifest), readBytes(entry.sources), readBytes(entry.license)]);
    const manifest = JSON.parse(decodeText(manifestBytes));
    if (manifest.id !== entry.id || manifest.space !== entry.space || manifest.version !== entry.version) throw Error('图谱版本与目录不一致。');
    const originalFiles = { 'atlas.json': manifestBytes, 'SOURCES.md': sources, 'LICENSE.txt': license };
    const tissue = manifest.tissue || entry.tissue || 'gray-matter';
    const anatomyOnly = Boolean(manifest.anatomy_only || entry.anatomyOnly || tissue === 'white-matter');
    const species = manifest.species || entry.species || 'human';
    const spaceLabelZh = manifest.space_label_zh || entry.spaceLabelZh || null;
    const spaceLabelEn = manifest.space_label_en || entry.spaceLabelEn || null;
    const labels = new Map(manifest.labels.map((row) => [row.id, {
      name: row.source_name,
      sourceId: row.source_id,
      nameZh: row.name_zh,
      nameEn: row.name_en,
      aliases: row.aliases,
      hemisphere: row.hemisphere,
      group: row.group,
      deep: Boolean(row.deep),
      pathwayZh: row.pathway_zh,
      pathwayEn: row.pathway_en,
      relatedTerms: row.related_terms,
      color: row.color,
      streamlineCount: row.streamline_count ?? null,
      meanLengthMm: row.mean_length_mm ?? null,
    }]));

    if (manifest.format === 'streamlines') {
      const trkMeta = manifest.streamlines;
      if (!trkMeta?.file || !trkMeta?.sha256) throw Error('纤维流线图谱清单缺少二进制文件描述。');
      const { bytes, metadata } = await readDataAsset(
        { file: entry.directory + trkMeta.file, sha256: trkMeta.sha256 },
        'streamlines',
        trkMeta.file
      );
      originalFiles[trkMeta.file] = bytes;
      const decoded = decodeTractBinary(bytes);
      const regions = manifest.labels.map((row) => ({
        id: row.id,
        count: row.streamline_count || decoded.bundles.get(row.id)?.length || 0,
        meanLengthMm: row.mean_length_mm || 0,
        center: Array.isArray(row.mni) ? [...row.mni] : [0, 0, 0],
        worldCenter: Array.isArray(row.mni) ? [...row.mni] : [0, 0, 0],
      }));
      const volume = {
        name: entry.title,
        format: 'streamlines',
        tissue,
        anatomyOnly,
        species,
        spaceLabelZh,
        spaceLabelEn,
        tractFamilies: Array.isArray(manifest.tract_families) ? manifest.tract_families : null,
        streamlines: decoded,
        regions,
        dims: [0, 0, 0],
        spacing: [1, 1, 1],
        voxelVolume: 0,
        warnings: [],
        deepRegionIds: new Set(),
        hasSpatialTransform: true,
        hasDeclaredCoordinates: true,
      };
      return { entry, volume, labels, originalFiles, verifiedAssets: [metadata] };
    }

    const loadedLayers = await Promise.all(manifest.layers.map(async layer => {
      const { bytes, metadata } = await readDataAsset(
        { file: entry.directory + layer.file, sha256: layer.sha256 },
        'nifti',
        layer.file
      );
      const parsed = await parseNifti(bytes, layer.file);
      const readIds = new Set(parsed.regions.map(region => region.id));
      if (readIds.size !== layer.label_ids.length || !layer.label_ids.every(id => readIds.has(id))) throw Error(`标签层编号与清单不一致：${layer.file}`);
      return { metadata, bytes, parsed };
    }));
    const layers = loadedLayers.map(item => {
      originalFiles[item.metadata.name] = item.bytes;
      return item.parsed;
    });
    const volume = composeLayeredVolume(entry.title, layers);
    volume.tissue = tissue;
    volume.anatomyOnly = anatomyOnly;
    volume.species = species;
    volume.spaceLabelZh = spaceLabelZh;
    volume.spaceLabelEn = spaceLabelEn;
    volume.tractFamilies = Array.isArray(manifest.tract_families) ? manifest.tract_families : null;
    if (labels.size !== volume.regions.length || !volume.regions.every(region => labels.has(region.id))) throw Error('标签名称与体素编号不一致。');
    volume.deepRegionIds = tissue === 'white-matter'
      ? new Set()
      : new Set(
          manifest.labels
            .filter(row => row.deep === true || ['subcortex', 'subcortical', 'brainstem'].includes(row.group))
            .map(row => row.id)
        );
    const verifiedAssets = loadedLayers.map(item => item.metadata);
    return { entry, volume, labels, originalFiles, verifiedAssets };
  }

  const getVolume = id => fromCache(volumes, id, readVolume);
  const getNetworkResults = id => fromCache(networkResults, id, async entry => {
    if (!entry.results?.network) return null;
    return readJSON(entry.results.network);
  });
  const getFunctionalResults = id => fromCache(functionalResults, id, async entry => {
    if (!entry.results?.functional) return null;
    return readJSON(entry.results.functional);
  });
  const getResults = id => fromCache(results, id, async entry => {
    if (!entry.results) return null;
    const [functional, network] = await Promise.all([
      getFunctionalResults(entry.id),
      getNetworkResults(entry.id),
    ]);
    return { functional, network };
  });

  async function compare(point, space) {
    const sameSpaceEntries = entries.filter(entry => entry.space === space);
    if (!space || sameSpaceEntries.length < 2) return [];
    return Promise.all(sameSpaceEntries.map(async entry => {
      try {
        const { volume, labels } = await getVolume(entry.id);
        if (volume.format === 'streamlines') {
          const sampled = sampleStreamlineBundles(volume.streamlines.bundles, point);
          return { entry, inside: true, ids: sampled?.ids || [], labels };
        }
        const located = sampleCoordinateLabels(volume, point);
        return { entry, inside: located !== null, ids: located?.ids || [], labels };
      } catch {
        return { entry, unavailable: true, ids: [] };
      }
    }));
  }

  return { entries, getVolume, getNetworkResults, getFunctionalResults, getResults, compare };
}
