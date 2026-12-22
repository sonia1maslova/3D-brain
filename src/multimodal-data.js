import { gunzipSync } from 'fflate';

// Keep the matrix quantized in memory. Only the requested genes or parcel need decoding.
const archiveLimit = 32 * 1024 * 1024;
const assetCache = new Map();
const geneIndices = new WeakMap();

function decompressMatrix(input) {
  const archive = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (archive.length < 18 || archive.length > archiveLimit) {
    throw new Error('Invalid BGEX01 archive');
  }
  const footer = new DataView(archive.buffer, archive.byteOffset + archive.length - 4, 4);
  const size = footer.getUint32(0, true);
  if (size < 12 || size > archiveLimit) throw new Error('Invalid BGEX01 archive size');

  // Detect a stream longer than the declared size without unbounded allocation.
  const bytes = gunzipSync(archive, { out: new Uint8Array(size + 1) });
  if (bytes.length !== size) throw new Error('BGEX01 size mismatch');
  return bytes;
}

function validateHeader(header, payloadLength) {
  const { atlasId, nGenes, nRegions, scaleMax, missingByte, regionIds } = header;
  const counts = [header.rawSampleCounts, header.rawDonorCounts, header.mirroredDonorCounts];
  const validArray = (values) => Array.isArray(values) && values.length === nRegions &&
    values.every((value) => Number.isSafeInteger(value) && value >= 0);
  if (
    typeof atlasId !== 'string' || !atlasId ||
    !Number.isSafeInteger(nGenes) || nGenes < 1 ||
    !Number.isSafeInteger(nRegions) || nRegions < 1 ||
    nGenes * nRegions !== payloadLength ||
    scaleMax !== 250 || missingByte !== 255 ||
    !validArray(regionIds) || new Set(regionIds).size !== nRegions ||
    !counts.every(validArray)
  ) {
    throw new Error('Invalid BGEX01 header or payload length');
  }
}

export function decodeGeneMatrix(input) {
  const bytes = decompressMatrix(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  if (decoder.decode(bytes.subarray(0, 6)) !== 'BGEX01' || view.getUint16(6, true) !== 1) {
    throw new Error('Invalid BGEX01 signature or version');
  }
  const headerEnd = 12 + view.getUint32(8, true);
  const offset = Math.ceil(headerEnd / 4) * 4;
  if (offset >= bytes.length || headerEnd > 262144) throw new Error('Invalid BGEX01 header');
  const header = JSON.parse(decoder.decode(bytes.subarray(12, headerEnd)));
  const payload = bytes.subarray(offset);
  validateHeader(header, payload.length);
  for (let index = 0; index < payload.length; index += 1) {
    if (payload[index] > header.scaleMax && payload[index] !== header.missingByte) {
      throw new Error('Invalid BGEX01 expression code');
    }
  }
  return { ...header, payload };
}

async function readJson(response) {
  const data = await response.json();
  if (data.schema_version !== 1) throw new Error('Unsupported multimodal schema');
  return data;
}

async function fetchAsset(file, decode) {
  if (globalThis.location?.protocol === 'file:') {
    throw new Error('请通过 HTTP(S) 打开网站。Open this site over HTTP(S).');
  }
  const response = await fetch(`./multimodal/${file}`);
  if (!response.ok) throw new Error(`${file} HTTP ${response.status}`);
  return decode(response);
}

// Share in-flight requests across lens changes, but allow retries after a failed download.
function loadAsset(file, decode) {
  if (!assetCache.has(file)) {
    const request = fetchAsset(file, decode).catch((error) => {
      assetCache.delete(file);
      throw error;
    });
    assetCache.set(file, request);
  }
  return assetCache.get(file);
}

export function loadGeneIndex() {
  return loadAsset('genes-index.json', async (response) => {
    const index = await readJson(response);
    if (index.format !== 'BGEX01' || !Array.isArray(index.genes) ||
        index.nGenes !== index.genes.length || !index.atlases) {
      throw new Error('Invalid AHBA index');
    }
    return index;
  });
}

export function loadMapCatalog() {
  return loadAsset('reference-maps-catalog.json', async (response) => {
    const catalog = await readJson(response);
    if (!catalog.atlases || !Array.isArray(catalog.maps) || !Array.isArray(catalog.categories)) {
      throw new Error('Invalid reference map catalog');
    }
    return catalog;
  });
}

export async function loadGeneMatrix(index, atlasId) {
  const entry = index.atlases[atlasId];
  if (!entry?.file) throw new Error('Unsupported AHBA atlas');
  return loadAsset(entry.file, async (response) => {
    const matrix = decodeGeneMatrix(await response.arrayBuffer());
    if (matrix.atlasId !== atlasId || matrix.nGenes !== index.nGenes ||
        matrix.nRegions !== entry.nRegions) {
      throw new Error('BGEX01 matrix does not match the AHBA index');
    }
    return matrix;
  });
}

export async function loadAtlasMaps(catalog, atlasId) {
  const entry = catalog.atlases[atlasId];
  if (!entry?.file) throw new Error('Unsupported reference atlas');
  return loadAsset(entry.file, async (response) => {
    const data = await readJson(response);
    if (data.atlasId !== atlasId || !data.maps || !data.details) {
      throw new Error('Reference maps do not match the catalog');
    }
    return data;
  });
}

export function geneExpression(matrix, index, symbols) {
  if (!geneIndices.has(index)) {
    geneIndices.set(index, new Map(index.genes.map((symbol, position) => [symbol, position])));
  }
  const lookup = geneIndices.get(index);
  const offsets = [];
  for (const symbol of new Set(symbols)) {
    if (lookup.has(symbol)) offsets.push(lookup.get(symbol) * matrix.nRegions);
  }

  const values = new Map();
  matrix.regionIds.forEach((regionId, regionIndex) => {
    let sum = 0;
    let count = 0;
    for (const offset of offsets) {
      const code = matrix.payload[offset + regionIndex];
      if (code === matrix.missingByte) continue;
      sum += code;
      count += 1;
    }
    values.set(regionId, count ? sum / (matrix.scaleMax * count) : NaN);
  });
  return values;
}

export function topRegionGenes(matrix, index, regionId, limit = 5) {
  const regionIndex = matrix.regionIds.indexOf(regionId);
  if (regionIndex < 0 || limit <= 0) return [];
  const top = [];
  // Retain only the leaders, preserving the index order for tied quantized values.
  for (let geneIndex = 0; geneIndex < matrix.nGenes; geneIndex += 1) {
    const code = matrix.payload[geneIndex * matrix.nRegions + regionIndex];
    if (code === matrix.missingByte) continue;
    const value = code / matrix.scaleMax;
    if (top.length === limit && value <= top.at(-1).value) continue;
    let position = top.length;
    while (position > 0 && value > top[position - 1].value) position -= 1;
    top.splice(position, 0, { symbol: index.genes[geneIndex], value });
    if (top.length > limit) top.pop();
  }
  return top;
}

/** Positive maps of one ecosystem in a parcel, strongest first. Overlapping maps are all kept. */
export function topRegionMaps(data, maps, regionId, ecosystem, limit = 5) {
  return maps
    .filter((item) => item.ecosystem === ecosystem)
    .map((item) => ({ item, value: data.maps[item.id]?.[regionId] }))
    .filter(({ value }) => value > 0)
    .sort((left, right) => right.value - left.value)
    .slice(0, limit);
}

const palettes = {
  gene: [[238, 245, 242], [116, 185, 176], [42, 157, 143], [27, 73, 101]],
  sequential: [[244, 239, 232], [233, 168, 94], [198, 93, 58], [109, 31, 71]],
  diverging: [[33, 102, 172], [103, 169, 207], [243, 245, 248], [239, 138, 98], [178, 24, 43]],
};

function hexColor(channels) {
  return '#' + channels.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('');
}

function interpolate(palette, fraction) {
  const position = Math.max(0, Math.min(1, fraction)) * (palette.length - 1);
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return hexColor(palette[lower].map((channel, index) =>
    channel + (palette[upper][index] - channel) * (position - lower),
  ));
}

export function heatmapScale(values, kind) {
  const palette = kind === 'gene-set' ? palettes.gene : palettes[kind];
  const valid = [...values.values()].filter(Number.isFinite);
  let min = valid.length ? Math.min(...valid) : NaN;
  let max = valid.length ? Math.max(...valid) : NaN;
  if (kind === 'gene') {
    min = 0;
    max = 1;
  } else if (kind === 'diverging') {
    max = Math.max(Math.abs(min), Math.abs(max));
    min = -max;
  }
  const colors = new Map();
  for (const [regionId, value] of values) {
    if (!Number.isFinite(value)) continue;
    const fraction = max === min ? 0.5 : (value - min) / (max - min);
    colors.set(regionId, interpolate(palette, fraction));
  }
  const gradient = `linear-gradient(to right, ${palette.map(hexColor).join(', ')})`;
  return { min, max, colors, gradient };
}

/** Descriptive correlation only. Align by parcel ID, never by array position. */
export function spatialPearson(left, right) {
  let n = 0;
  let meanX = 0;
  let meanY = 0;
  let sumXX = 0;
  let sumYY = 0;
  let sumXY = 0;
  for (const [regionId, x] of left) {
    const y = right.get(regionId);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;

    // Center incrementally to avoid cancellation when variation is small relative to the mean.
    n += 1;
    const dx = x - meanX;
    const dy = y - meanY;
    meanX += dx / n;
    meanY += dy / n;
    sumXX += dx * (x - meanX);
    sumYY += dy * (y - meanY);
    sumXY += dx * (y - meanY);
  }
  if (n < 2 || sumXX <= 0 || sumYY <= 0) return { r: NaN, n };
  const r = sumXY / Math.sqrt(sumXX * sumYY);
  return { r: Math.max(-1, Math.min(1, r)), n };
}
