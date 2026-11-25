import { Gunzip, Unzlib } from 'fflate';
import { parseXML, children, child, textOf, metadataOf } from './surface-format-xml.js';

export const SURFACE_FORMAT_LIMITS = Object.freeze({ maxBytes: 256 * 1024 * 1024, maxVertices: 2_000_000, maxMaps: 256, maxLabels: 65536 });
const { maxBytes, maxVertices, maxMaps, maxLabels } = SURFACE_FORMAT_LIMITS;
const decoder = new TextDecoder('utf-8', { fatal: true });
const fail = message => { throw new Error(message); };
const integer = (value, name, min = 0, max = Number.MAX_SAFE_INTEGER) => {
  const number = Number(value);
  if (value === undefined || String(value).trim() === '' || !Number.isSafeInteger(number) || number < min || number > max) fail(`${name}不是有效整数。`);
  return number;
};
const labelValue = value => integer(value, '标签值', -2147483648, 2147483647);
const countProduct = dimensions => {
  const count = dimensions.reduce((a, b) => a * b, 1);
  if (!Number.isSafeInteger(count) || count > maxBytes / 8) fail('表面数组展开后超过256 MiB限制。');
  return count;
};

async function bytesOf(input) {
  if (typeof input === 'string') {
    if (input.length > maxBytes) fail('表面文件超过256 MiB限制。');
    input = new TextEncoder().encode(input);
  }
  if (input?.arrayBuffer) {
    if (Number.isFinite(input.size) && input.size > maxBytes) fail('表面文件超过256 MiB限制。');
    input = await input.arrayBuffer();
  }
  const bytes = input instanceof ArrayBuffer ? new Uint8Array(input) : ArrayBuffer.isView(input) ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength) : null;
  if (!bytes || !bytes.byteLength) fail('表面标签文件为空或格式无效。');
  if (bytes.byteLength > maxBytes) fail('表面文件超过256 MiB限制。');
  return bytes;
}

async function decompress(bytes, format) {
  const chunks = []; let total = 0;
  const collect = value => { total += value.byteLength; if (total > maxBytes) fail('表面文件解压后超过256 MiB限制。'); chunks.push(value); };
  if (typeof DecompressionStream !== 'undefined') {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format));
    const reader = stream.getReader();
    try { while (true) { const item = await reader.read(); if (item.done) break; collect(item.value); } }
    catch (error) { await reader.cancel().catch(() => {}); throw error; }
  } else {
    const Inflate = format === 'gzip' ? Gunzip : Unzlib;
    const stream = new Inflate((chunk) => collect(chunk));
    for (let at = 0; at < bytes.length; at += 65536) stream.push(bytes.subarray(at, at + 65536), at + 65536 >= bytes.length);
  }
  const result = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
  return result;
}

function hemisphereOf(value) {
  const text = String(value || '').toLowerCase().replace(/[^a-z]/g, '');
  if (['left', 'lh', 'cortexleft', 'ciftistructurecortexleft'].includes(text)) return 'left';
  if (['right', 'rh', 'cortexright', 'ciftistructurecortexright'].includes(text)) return 'right';
  return null;
}

function labelTable(node) {
  const labels = new Map(); if (!node) return labels;
  for (const entry of children(node, 'Label')) {
    const id = labelValue(entry.attrs.Key);
    if (labels.has(id)) fail(`标签表中编号${id}重复。`);
    if (labels.size >= maxLabels) fail('表面标签表条目过多。');
    const label = { name: textOf(entry).trim() || `Label ${id}` };
    const names = ['Red', 'Green', 'Blue', 'Alpha'];
    if (entry.attrs.Alpha !== undefined) {
      const alpha = Number(entry.attrs.Alpha);
      if (!Number.isFinite(alpha) || alpha < 0 || alpha > 1) fail(`标签${id}的Alpha颜色无效。`);
      label.alpha = alpha;
    }
    if (names.slice(0, 3).some(key => entry.attrs[key] !== undefined)) {
      const rgba = names.map((key, index) => entry.attrs[key] === undefined && index === 3 ? 1 : Number(entry.attrs[key]));
      if (!rgba.every(value => Number.isFinite(value) && value >= 0 && value <= 1)) fail(`标签${id}的RGBA颜色无效。`);
      label.color = '#' + rgba.slice(0, 3).map(value => Math.round(value * 255).toString(16).padStart(2, '0')).join('');
      label.rgba = rgba; label.alpha = rgba[3];
    }
    labels.set(id, label);
  }
  return labels;
}

const dataTypes = {
  2: [1, 'getUint8'], 4: [2, 'getInt16'], 8: [4, 'getInt32'], 16: [4, 'getFloat32'],
  64: [8, 'getFloat64'], 256: [1, 'getInt8'], 512: [2, 'getUint16'], 768: [4, 'getUint32'],
  1024: [8, 'getBigInt64'], 1280: [8, 'getBigUint64'],
};
const typeCodes = { UINT8: 2, INT16: 4, INT32: 8, FLOAT32: 16, FLOAT64: 64, INT8: 256, UINT16: 512, UINT32: 768, INT64: 1024, UINT64: 1280 };
function typeCode(value) { return /^\d+$/.test(value || '') ? Number(value) : typeCodes[String(value).replace(/^NIFTI_TYPE_/, '')]; }
function intentCode(value) { return /^\d+$/.test(value || '') ? Number(value) : ({ LABEL: 1002, POINTSET: 1008, TRIANGLE: 1009 })[String(value).replace(/^NIFTI_INTENT_/, '')]; }

function decodeValues(bytes, type, count, littleEndian) {
  const definition = dataTypes[type]; if (!definition) fail(`不支持的数据类型：${type}。`);
  const [size, getter] = definition;
  if (bytes.byteLength !== count * size) fail('表面数组字节数与维度不一致。');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), values = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const value = Number(view[getter](i * size, littleEndian));
    if (!Number.isFinite(value)) fail('表面数组包含非有限数值。');
    values[i] = value;
  }
  return values;
}

async function giftiArrays(root) {
  if (root.name !== 'GIFTI') fail('不是GIfTI文件。');
  const nodes = children(root, 'DataArray');
  if (!nodes.length || nodes.length > 1024) fail('GIfTI数据数组数量无效。');
  if (root.attrs.NumberOfDataArrays !== undefined && integer(root.attrs.NumberOfDataArrays, '数组数量') !== nodes.length) fail('GIfTI声明的数组数量与内容不一致。');
  let expandedBytes = 0;
  const arrays = [];
  for (const node of nodes) {
    const rank = integer(node.attrs.Dimensionality, '数组维数', 1, 6);
    const dimensions = Array.from({ length: rank }, (_, index) => integer(node.attrs[`Dim${index}`], '数组尺寸', 1));
    const count = countProduct(dimensions); expandedBytes += count * 8;
    if (expandedBytes > maxBytes) fail('表面数组展开后总大小超过256 MiB限制。');
    const order = node.attrs.ArrayIndexingOrder || 'RowMajorOrder';
    if (!['RowMajorOrder', 'ColumnMajorOrder'].includes(order)) fail('GIfTI数组索引顺序无效。');
    const encoding = node.attrs.Encoding, raw = textOf(child(node, 'Data')).trim();
    if (!raw) fail('GIfTI数据段为空。');
    let values;
    if (encoding === 'ASCII') {
      const tokens = raw.split(/\s+/); if (tokens.length !== count) fail('GIfTI ASCII数值数量与维度不一致。');
      values = Float64Array.from(tokens, Number); if (!values.every(Number.isFinite)) fail('GIfTI包含无效数值。');
      if (!dataTypes[typeCode(node.attrs.DataType)]) fail('不支持的GIfTI数据类型。');
    } else if (encoding === 'Base64Binary' || encoding === 'GZipBase64Binary') {
      const base64 = raw.replace(/\s/g, '');
      if (base64.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) fail('GIfTI Base64数据无效。');
      let data;
      try { data = Uint8Array.from(atob(base64), char => char.charCodeAt(0)); }
      catch { fail('无法解码GIfTI Base64。'); }
      if (encoding === 'GZipBase64Binary') {
        try { data = await decompress(data, data[0] === 31 && data[1] === 139 ? 'gzip' : 'deflate'); }
        catch (error) { throw new Error(`无法解压GIfTI数组：${error.message}`); }
      }
      if (!['LittleEndian', 'BigEndian'].includes(node.attrs.Endian)) fail('GIfTI二进制数组缺少有效端序。');
      values = decodeValues(data, typeCode(node.attrs.DataType), count, node.attrs.Endian === 'LittleEndian');
    } else fail(`暂不支持GIfTI编码${encoding || '(未声明)'}；请使用ASCII、Base64Binary或GZipBase64Binary。`);
    const transforms = children(node, 'CoordinateSystemTransformMatrix').map(transform => ({
      dataSpace: textOf(child(transform, 'DataSpace')).trim(), transformedSpace: textOf(child(transform, 'TransformedSpace')).trim(),
      matrix: textOf(child(transform, 'MatrixData')).trim().split(/\s+/).map(Number),
    }));
    for (const transform of transforms) if (transform.matrix.length !== 16 || !transform.matrix.every(Number.isFinite)) fail('GIfTI坐标变换矩阵无效。');
    arrays.push({ intent: intentCode(node.attrs.Intent), dimensions, order, values, metadata: metadataOf(node), transforms });
  }
  return arrays;
}

async function parseGiftiLabels(root, name, explicitHemisphere) {
  const metadata = metadataOf(root), arrays = await giftiArrays(root), table = labelTable(child(root, 'LabelTable'));
  const maps = [];
  for (const array of arrays) {
    if (array.intent !== 1002) continue;
    const [vertexCount, ...extra] = array.dimensions, mapCount = extra.length ? extra[0] : 1;
    if (extra.length > 1 || vertexCount > maxVertices || maps.length + mapCount > maxMaps) fail('GIfTI标签的顶点数或标签图维度超出支持范围。');
    const combined = { ...metadata, ...array.metadata };
    const detected = hemisphereOf(combined.AnatomicalStructurePrimary), requested = hemisphereOf(explicitHemisphere);
    if (explicitHemisphere && !requested) fail('指定的左右半球无效。');
    if (detected && requested && detected !== requested) fail('指定半球与GIfTI文件中的半球信息不一致。');
    const hemisphere = requested || detected;
    for (let map = 0; map < mapCount; map++) {
      const values = new Int32Array(vertexCount);
      for (let vertex = 0; vertex < vertexCount; vertex++) values[vertex] = labelValue(array.values[array.order === 'ColumnMajorOrder' ? map * vertexCount + vertex : vertex * mapCount + map]);
      const title = combined.Name || combined.MapName || `标签图${maps.length + 1}`;
      maps.push({ name: mapCount > 1 ? `${title} · ${map + 1}` : title, labels: new Map(table), hemispheres: hemisphere ? { [hemisphere]: values } : {}, ...(hemisphere ? {} : { unassigned: values }), metadata: combined, subcorticalCount: 0 });
    }
  }
  if (!maps.length) fail('该GIfTI不包含LABEL标签数组；请使用.label.gii文件。');
  return { format: 'gifti-label', name, maps, metadata, warnings: table.size ? [] : ['文件未提供标签名称表，将按编号显示。'] };
}

/** Parse geometry without assuming that its coordinate system is MNI. */
export async function parseGiftiSurface(input, { name = '' } = {}) {
  let bytes = await bytesOf(input); if (bytes[0] === 31 && bytes[1] === 139) bytes = await decompress(bytes, 'gzip');
  const root = parseXML(decoder.decode(bytes)), arrays = await giftiArrays(root);
  const points = arrays.filter(array => array.intent === 1008), faces = arrays.filter(array => array.intent === 1009);
  if (points.length !== 1 || faces.length !== 1) fail('表面GIfTI需要一个POINTSET数组和一个TRIANGLE数组。');
  const p = points[0], f = faces[0];
  if (p.dimensions.length !== 2 || p.dimensions[1] !== 3 || f.dimensions.length !== 2 || f.dimensions[1] !== 3) fail('表面顶点和三角形数组必须为N×3。');
  if (p.dimensions[0] > maxVertices) fail('表面顶点数超过支持范围。');
  const positions = new Float32Array(p.values.length), indices = new Uint32Array(f.values.length);
  for (let row = 0; row < p.dimensions[0]; row++) for (let axis = 0; axis < 3; axis++) positions[row * 3 + axis] = p.values[p.order === 'ColumnMajorOrder' ? axis * p.dimensions[0] + row : row * 3 + axis];
  if (!positions.every(Number.isFinite)) fail('表面坐标超出Float32范围。');
  for (let row = 0; row < f.dimensions[0]; row++) for (let axis = 0; axis < 3; axis++) indices[row * 3 + axis] = integer(f.values[f.order === 'ColumnMajorOrder' ? axis * f.dimensions[0] + row : row * 3 + axis], '三角形顶点索引', 0, p.dimensions[0] - 1);
  for (let at = 0; at < indices.length; at += 3) if (indices[at] === indices[at + 1] || indices[at] === indices[at + 2] || indices[at + 1] === indices[at + 2]) fail('表面包含重复顶点编号的退化三角形。');
  const metadata = { ...metadataOf(root), ...p.metadata, coordinateSystemTransforms: p.transforms };
  return { name: name || input?.name || 'surface.surf.gii', positions, indices, metadata, hemisphere: hemisphereOf(metadata.AnatomicalStructurePrimary) };
}

function numbers(node, expected, label, min = 0, max = Number.MAX_SAFE_INTEGER) {
  const text = textOf(node).trim(), tokens = text ? text.split(/\s+/) : [];
  if (tokens.length !== expected) fail(`${label}数量与声明不一致。`);
  return tokens.map(value => integer(value, label, min, max));
}

function readNifti2(bytes) {
  if (bytes.byteLength < 544) fail('CIFTI文件头不完整。');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const little = view.getInt32(0, true) === 540;
  if (!little && view.getInt32(0, false) !== 540) fail('CIFTI-2标签需要NIfTI-2容器，不是普通三维NIfTI。');
  if (String.fromCharCode(...bytes.subarray(4, 7)) !== 'n+2') fail('不支持的NIfTI-2容器标记。');
  const get64 = offset => { const value = Number(view.getBigInt64(offset, little)); if (!Number.isSafeInteger(value)) fail('CIFTI整数头字段超出安全范围。'); return value; };
  const dimensions = Array.from({ length: 8 }, (_, i) => get64(16 + i * 8));
  if (dimensions[0] < 5 || dimensions[0] > 7 || dimensions.slice(1, 5).some(value => value !== 1) || dimensions.slice(7, dimensions[0] + 1).some(value => value !== 1)) fail('仅支持二维矩阵形式的CIFTI标签。');
  const matrixShape = [dimensions[5], dimensions[0] >= 6 ? dimensions[6] : 1];
  matrixShape.forEach(value => integer(value, 'CIFTI矩阵尺寸', 1)); const count = countProduct(matrixShape);
  const offset = get64(168), type = view.getInt16(12, little), definition = dataTypes[type];
  if (!definition || view.getInt16(14, little) !== definition[0] * 8) fail('不支持或不一致的CIFTI数值类型。');
  if (offset < 544 || offset + count * definition[0] > bytes.length) fail('CIFTI数据段截断或偏移无效。');
  if (!bytes[540]) fail('CIFTI缺少XML扩展。');
  let xml = null;
  for (let at = 544; at < offset;) {
    if (at + 8 > offset) fail('CIFTI扩展头截断。');
    const size = view.getInt32(at, little), code = view.getInt32(at + 4, little);
    if (size < 16 || size % 16 || at + size > offset) fail('CIFTI扩展长度无效。');
    if (code === 32) { if (xml !== null) fail('CIFTI XML扩展重复。'); xml = decoder.decode(bytes.subarray(at + 8, at + size)); }
    at += size;
  }
  if (!xml) fail('CIFTI缺少ecode=32的XML映射。');
  const slopeValue = view.getFloat64(176, little), slopeDefined = Number.isFinite(slopeValue) && slopeValue !== 0, slope = slopeDefined ? slopeValue : 1;
  const intercept = slopeDefined ? view.getFloat64(184, little) : 0;
  if (!Number.isFinite(intercept)) fail('CIFTI缩放参数无效。');
  const values = decodeValues(bytes.subarray(offset, offset + count * definition[0]), type, count, little);
  for (let i = 0; i < values.length; i++) values[i] = labelValue(values[i] * slope + intercept);
  return { xml, matrixShape, values };
}

function parseCiftiLabels(bytes, name) {
  const { xml, matrixShape, values } = readNifti2(bytes), root = parseXML(xml);
  if (root.name !== 'CIFTI' || !/^2(?:\.|$)/.test(root.attrs.Version || '')) fail('仅支持CIFTI-2标签XML。');
  const matrix = child(root, 'Matrix'); if (!matrix) fail('CIFTI缺少Matrix。');
  const mappings = children(matrix, 'MatrixIndicesMap');
  const labelMaps = mappings.filter(node => node.attrs.IndicesMapToDataType === 'CIFTI_INDEX_TYPE_LABELS');
  const denseMaps = mappings.filter(node => node.attrs.IndicesMapToDataType === 'CIFTI_INDEX_TYPE_BRAIN_MODELS');
  if (mappings.length !== 2 || labelMaps.length !== 1 || denseMaps.length !== 1) fail('该CIFTI不是密集标签.dlabel；需要LABELS与BRAIN_MODELS两种映射。');
  const labelAxis = integer(labelMaps[0].attrs.AppliesToMatrixDimension, '标签轴', 0, 1), brainAxis = integer(denseMaps[0].attrs.AppliesToMatrixDimension, '脑位置轴', 0, 1);
  if (labelAxis === brainAxis) fail('CIFTI标签轴与脑位置轴重复。');
  const namedMaps = children(labelMaps[0], 'NamedMap'), mapCount = matrixShape[labelAxis], brainCount = matrixShape[brainAxis];
  if (mapCount > maxMaps || namedMaps.length !== mapCount) fail('CIFTI标签图数量与矩阵尺寸不一致或过多。');
  const volumeNode = child(denseMaps[0], 'Volume');
  let volume = null;
  if (volumeNode) {
    const dimensions = (volumeNode.attrs.VolumeDimensions || '').split(',').map(value => integer(value.trim(), 'CIFTI体积尺寸', 1, 2147483647));
    if (dimensions.length !== 3) fail('CIFTI体积尺寸必须有三个轴。');
    const transform = child(volumeNode, 'TransformationMatrixVoxelIndicesIJKtoXYZ');
    const matrixValues = textOf(transform).trim().split(/\s+/).map(Number);
    if (!transform || matrixValues.length !== 16 || !matrixValues.every(Number.isFinite)) fail('CIFTI体积坐标矩阵无效。');
    volume = { dimensions, affine: matrixValues, meterExponent: integer(transform.attrs.MeterExponent, 'CIFTI体积单位指数', -20, 20) };
  }
  const models = [], claimed = new Uint8Array(brainCount), hemisphereSizes = {}, vertexMasks = {}, assigned = {};
  let subcorticalCount = 0;
  for (const node of children(denseMaps[0], 'BrainModel')) {
    const offset = integer(node.attrs.IndexOffset, 'BrainModel偏移'), count = integer(node.attrs.IndexCount, 'BrainModel数量', 1);
    if (offset + count > brainCount) fail('BrainModel范围超出CIFTI矩阵。');
    for (let index = offset; index < offset + count; index++) { if (claimed[index]) fail('BrainModel范围重叠。'); claimed[index] = 1; }
    const structure = node.attrs.BrainStructure || '', modelType = node.attrs.ModelType, hemisphere = hemisphereOf(structure);
    const model = { structure, modelType, indexOffset: offset, indexCount: count, hemisphere };
    if (modelType === 'CIFTI_MODEL_TYPE_SURFACE') {
      const size = integer(node.attrs.SurfaceNumberOfVertices, '表面顶点总数', 1, maxVertices);
      const vertexIndices = numbers(child(node, 'VertexIndices'), count, 'VertexIndices', 0, size - 1);
      model.numberOfVertices = size; model.vertexIndices = Uint32Array.from(vertexIndices);
      if (hemisphere) {
        if (hemisphereSizes[hemisphere] && hemisphereSizes[hemisphere] !== size) fail('同一半球的顶点总数不一致。');
        if (!hemisphereSizes[hemisphere]) { hemisphereSizes[hemisphere] = size; vertexMasks[hemisphere] = new Uint8Array(size); assigned[hemisphere] = new Set(); }
        for (const vertex of vertexIndices) { if (assigned[hemisphere].has(vertex)) fail('同一半球的VertexIndices重复。'); assigned[hemisphere].add(vertex); vertexMasks[hemisphere][vertex] = 1; }
      }
    } else if (modelType === 'CIFTI_MODEL_TYPE_VOXELS') {
      if (!volume) fail('CIFTI体素BrainModel缺少Volume坐标信息。');
      const ijk = numbers(child(node, 'VoxelIndicesIJK'), count * 3, 'VoxelIndicesIJK', 0, 2147483647);
      for (let i = 0; i < ijk.length; i++) if (ijk[i] >= volume.dimensions[i % 3]) fail('CIFTI体素索引超出Volume尺寸。');
      model.voxelIndicesIJK = Uint32Array.from(ijk);
      subcorticalCount += count;
    } else fail(`不支持的BrainModel类型：${modelType}。`);
    models.push(model);
  }
  if (!models.length || claimed.some(value => !value)) fail('BrainModels未完整覆盖CIFTI脑位置轴。');
  const expanded = Object.values(hemisphereSizes).reduce((sum, size) => sum + size, 0) * (mapCount * 4 + 1);
  if (expanded > maxBytes) fail('还原后的皮层标签超过256 MiB限制。');
  const maps = namedMaps.map((node, mapIndex) => {
    const hemispheres = Object.fromEntries(Object.entries(hemisphereSizes).map(([side, size]) => [side, new Int32Array(size)]));
    const counts = new Map();
    for (const model of models) for (let position = 0; position < model.indexCount; position++) {
      const denseIndex = model.indexOffset + position;
      const index = labelAxis === 0 ? mapIndex + matrixShape[0] * denseIndex : denseIndex + matrixShape[0] * mapIndex;
      const value = values[index];
      if (model.hemisphere && model.vertexIndices) hemispheres[model.hemisphere][model.vertexIndices[position]] = value;
      else if (model.modelType === 'CIFTI_MODEL_TYPE_VOXELS') counts.set(value, (counts.get(value) || 0) + 1);
    }
    return { name: textOf(child(node, 'MapName')).trim() || `标签图${mapIndex + 1}`, labels: labelTable(child(node, 'LabelTable')), hemispheres, vertexMasks, brainModels: models, subcorticalCount, subcorticalLabelCounts: counts, metadata: metadataOf(node) };
  });
  const warnings = [];
  if (subcorticalCount) warnings.push(`该CIFTI另含${subcorticalCount}个皮层下体素，表面模式只展示皮层标签。`);
  if (models.some(model => model.modelType === 'CIFTI_MODEL_TYPE_SURFACE' && !model.hemisphere)) warnings.push('文件包含非左右皮层的表面结构，未映射到皮层模板。');
  return { format: 'cifti-label', name, maps, metadata: { ...metadataOf(matrix), ciftiVersion: root.attrs.Version, matrixShape, labelAxis, brainAxis, ...(volume ? { volume } : {}) }, warnings };
}

/** Labels retain their source IDs. Missing CIFTI vertices use a separate mask. */
export async function parseSurfaceLabelFile(input, { name = '', hemisphere = null } = {}) {
  name = name || input?.name || 'surface-label';
  let bytes = await bytesOf(input);
  if (bytes[0] === 31 && bytes[1] === 139) bytes = await decompress(bytes, 'gzip');
  const prefix = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 256))).replace(/^\uFEFF/, '').trimStart();
  if (prefix.startsWith('<')) return parseGiftiLabels(parseXML(decoder.decode(bytes)), name, hemisphere);
  return parseCiftiLabels(bytes, name);
}
