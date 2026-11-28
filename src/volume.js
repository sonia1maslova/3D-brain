import * as nifti from 'nifti-reader-js';

// Conservative browser limits: no labels or disconnected components are dropped.
export const LIMITS = Object.freeze({ maxVoxels: 32 * 1024 * 1024, maxRegions: 512, maxBytes: 256 * 1024 * 1024 });

function transform(matrix, [x, y, z]) {
  return [matrix[0] * x + matrix[1] * y + matrix[2] * z + matrix[3],
    matrix[4] * x + matrix[5] * y + matrix[6] * z + matrix[7],
    matrix[8] * x + matrix[9] * y + matrix[10] * z + matrix[11]];
}

export const voxelToWorld = (volume, ijk) => transform(volume.affine, ijk);
export const worldToVoxel = (volume, xyz) => transform(volume.inverseAffine, xyz);

export const regionLabelData = (volume, id) => volume.dataByRegion?.get(id) || volume.data;

export function volumeLayerLabels(volume, index) {
  return (volume.layers || [volume]).map(layer => layer.data[index] || 0).filter(Boolean);
}

export function composeLayeredVolume(name, layers) {
  const [base] = layers;
  if (!base) throw Error('图谱没有可用的标签层。');
  const data = new Int32Array(base.data.length), dataByRegion = new Map(), regions = [];
  for (const layer of layers) {
    if (!layer.dims.every((size, axis) => size === base.dims[axis]) || !layer.affine.every((n, axis) => n === base.affine[axis])) {
      throw Error('图谱的标签层使用不同的体素网格。');
    }
    for (const region of layer.regions) {
      if (dataByRegion.has(region.id)) throw Error('不同标签层使用了相同的应用编号。');
      dataByRegion.set(region.id, layer.data);
      regions.push(region);
    }
    // Slice colour has one slot per voxel. Later layers take precedence in that view only.
    layer.data.forEach((id, index) => { if (id) data[index] = id; });
  }
  if (regions.length > LIMITS.maxRegions) throw Error('图谱超出可显示的脑区数量上限。');
  return { ...base, name, data, dataByRegion, regions: regions.sort((a, b) => a.id - b.id), layers,
    warnings: [...new Set(layers.flatMap(layer => layer.warnings))] };
}

function determinant(m) {
  return m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);
}

function invertAffine(m) {
  const d = determinant(m);
  if (!m.every(Number.isFinite) || !Number.isFinite(d) || Math.abs(d) < 1e-12) {
    throw new Error('空间变换矩阵无效或不可逆，无法确定脑区的位置。');
  }
  const r = [
    (m[5] * m[10] - m[6] * m[9]) / d, (m[2] * m[9] - m[1] * m[10]) / d, (m[1] * m[6] - m[2] * m[5]) / d, 0,
    (m[6] * m[8] - m[4] * m[10]) / d, (m[0] * m[10] - m[2] * m[8]) / d, (m[2] * m[4] - m[0] * m[6]) / d, 0,
    (m[4] * m[9] - m[5] * m[8]) / d, (m[1] * m[8] - m[0] * m[9]) / d, (m[0] * m[5] - m[1] * m[4]) / d, 0,
    0, 0, 0, 1,
  ];
  for (let row = 0; row < 3; row++) r[row * 4 + 3] = -(r[row * 4] * m[3] + r[row * 4 + 1] * m[7] + r[row * 4 + 2] * m[11]);
  return r;
}

function createVolume(name, dims, data, affine, warnings = []) {
  const inverseAffine = invertAffine(affine);
  const stats = new Map();
  const [nx, ny, nz] = dims;
  for (let k = 0, p = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++, p++) {
        const id = data[p];
        if (id === 0) continue;
        let region = stats.get(id);
        if (!region) {
          if (stats.size >= LIMITS.maxRegions) throw new Error(`脑区数量超过 ${LIMITS.maxRegions} 个。请先提取所需脑区后再导入。`);
          region = { id, count: 0, center: [0, 0, 0], bounds: [i, j, k, i, j, k] };
          stats.set(id, region);
        }
        region.count++;
        region.center[0] += i; region.center[1] += j; region.center[2] += k;
        const b = region.bounds;
        b[0] = Math.min(b[0], i); b[1] = Math.min(b[1], j); b[2] = Math.min(b[2], k);
        b[3] = Math.max(b[3], i); b[4] = Math.max(b[4], j); b[5] = Math.max(b[5], k);
      }
    }
  }
  const regions = [...stats.values()].sort((a, b) => a.id - b.id);
  for (const region of regions) region.center = region.center.map(x => x / region.count);
  if (!regions.length) throw new Error('图谱仅包含背景值 0，没有可显示的脑区。');
  const spacing = [Math.hypot(affine[0], affine[4], affine[8]), Math.hypot(affine[1], affine[5], affine[9]), Math.hypot(affine[2], affine[6], affine[10])];
  return { name, dims, data, affine, inverseAffine, regions, spacing, voxelVolume: Math.abs(determinant(affine)), warnings };
}

async function decompressBounded(buffer) {
  if (typeof DecompressionStream !== 'undefined') {
    const reader = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    const chunks = []; let size = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > LIMITS.maxBytes) throw new Error('解压后的文件超过 256 MiB，请先裁剪或降低分辨率。');
        chunks.push(value);
      }
    } catch (error) {
      await reader.cancel().catch(() => {});
      throw error;
    }
    const result = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
    return result.buffer;
  }
  const trailerSize = new DataView(buffer).getUint32(buffer.byteLength - 4, true);
  if (trailerSize > LIMITS.maxBytes) throw new Error('解压后的文件超过 256 MiB，请先裁剪或降低分辨率。');
  const result = nifti.decompress(buffer);
  if (result.byteLength > LIMITS.maxBytes) throw new Error('解压后的文件超过 256 MiB。');
  return result;
}

function readAffine(header, buffer, warnings) {
  let m;
  if (header.sform_code > 0) {
    // Read srow directly: versions of nifti-reader-js differ in qform/sform precedence.
    const view = new DataView(buffer); const isV2 = nifti.isNIFTI2(buffer);
    const start = isV2 ? 400 : 280; const bytes = isV2 ? 8 : 4;
    m = new Array(16).fill(0); m[15] = 1;
    for (let p = 0; p < 12; p++) m[p] = isV2 ? view.getFloat64(start + bytes * p, header.littleEndian) : view.getFloat32(start + bytes * p, header.littleEndian);
  } else if (header.qform_code > 0) {
    let b = header.quatern_b, c = header.quatern_c, d = header.quatern_d;
    if (![b, c, d, header.qoffset_x, header.qoffset_y, header.qoffset_z].every(Number.isFinite)) throw new Error('qform 空间参数包含无效数值。');
    const norm = Math.hypot(b, c, d);
    let a;
    if (norm > 1) {
      b /= norm; c /= norm; d /= norm; a = 0;
      if (norm > 1.00001) warnings.push('qform 四元数已按 NIfTI 规则归一化，请检查图谱方向。');
    } else a = Math.sqrt(1 - norm * norm);
    const [dx, dy, dz] = header.pixDims.slice(1, 4).map(Math.abs);
    if (![dx, dy, dz].every(x => Number.isFinite(x) && x > 0)) throw new Error('体素尺寸无效。');
    const qfac = header.pixDims[0] < 0 ? -1 : 1;
    m = [
      (a*a+b*b-c*c-d*d)*dx, 2*(b*c-a*d)*dy, 2*(b*d+a*c)*dz*qfac, header.qoffset_x,
      2*(b*c+a*d)*dx, (a*a+c*c-b*b-d*d)*dy, 2*(c*d-a*b)*dz*qfac, header.qoffset_y,
      2*(b*d-a*c)*dx, 2*(c*d+a*b)*dy, (a*a+d*d-c*c-b*b)*dz*qfac, header.qoffset_z,
      0, 0, 0, 1,
    ];
  } else {
    const [dx, dy, dz] = header.pixDims.slice(1, 4).map(Math.abs);
    if (![dx, dy, dz].every(x => Number.isFinite(x) && x > 0)) throw new Error('图谱没有空间变换，且体素尺寸无效。');
    m = [dx,0,0,0, 0,dy,0,0, 0,0,dz,0, 0,0,0,1];
    warnings.push('未声明 qform/sform，已按体素尺寸显示；不能据此确认解剖方向或模板空间。');
  }
  const units = header.xyzt_units & 7;
  if (![0,1,2,3].includes(units)) throw new Error(`不支持的 NIfTI 空间单位代码：${units}。`);
  const unitScale = units === 1 ? 1000 : units === 3 ? 0.001 : 1;
  if (units === 0) warnings.push('未声明空间单位，暂按毫米读取；请核对体素尺寸。');
  for (let i = 0; i < 12; i++) m[i] *= unitScale;
  return m;
}

/** Load a deterministic label map. 0 is background; IDs retain their original values. */
export async function parseNifti(arrayBuffer, name = 'atlas.nii') {
  let buffer = ArrayBuffer.isView(arrayBuffer) ? arrayBuffer.buffer.slice(arrayBuffer.byteOffset, arrayBuffer.byteOffset + arrayBuffer.byteLength) : arrayBuffer;
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 4) throw new Error('文件为空或不完整。请选择 .nii 或 .nii.gz 文件。');
  if (buffer.byteLength > LIMITS.maxBytes) throw new Error('文件超过 256 MiB，请先裁剪或降低分辨率。');
  if (new Uint8Array(buffer, 0, 2)[0] === 31 && new Uint8Array(buffer, 0, 2)[1] === 139) {
    try { buffer = await decompressBounded(buffer); }
    catch (error) { throw new Error(`无法读取 gzip 文件：${error.message}`); }
  }
  if (!nifti.isNIFTI(buffer)) throw new Error('不是有效的单文件 NIfTI-1/2 图谱。当前不支持 .hdr/.img 文件对。');
  let header;
  try { header = nifti.readHeader(buffer); }
  catch (error) { throw new Error(`NIfTI 文件头不完整或无效：${error.message}`); }
  const rank = header.dims[0];
  if (!Number.isInteger(rank) || rank < 3 || rank > 7 || header.dims.slice(4, rank + 1).some(x => x !== 1)) {
    throw new Error('只支持三维离散标签图谱，不支持时间序列或多通道概率图谱。');
  }
  const dims = header.dims.slice(1, 4);
  if (!dims.every(x => Number.isSafeInteger(x) && x > 0 && x <= 2048)) throw new Error('图谱的三维尺寸无效或单轴超过 2048。');
  const count = dims.reduce((a, b) => a * b, 1);
  if (count > LIMITS.maxVoxels) throw new Error('图谱超过 33,554,432 个体素。请先裁剪或降低分辨率。');
  const getters = {
    2: [1, 'getUint8'], 4: [2, 'getInt16'], 8: [4, 'getInt32'], 16: [4, 'getFloat32'], 64: [8, 'getFloat64'],
    256: [1, 'getInt8'], 512: [2, 'getUint16'], 768: [4, 'getUint32'], 1024: [8, 'getBigInt64'], 1280: [8, 'getBigUint64'],
  };
  const format = getters[header.datatypeCode];
  if (!format) throw new Error(`不支持的数据类型 ${header.datatypeCode}。请选择单通道数值标签图谱。`);
  const [bytes, getter] = format;
  if (header.numBitsPerVoxel !== bytes * 8) throw new Error('文件头中的数据类型和每体素位数不一致。');
  const minOffset = nifti.isNIFTI2(buffer) ? 544 : 352;
  const offset = header.vox_offset;
  if (!Number.isSafeInteger(offset) || offset < minOffset || offset + count * bytes > buffer.byteLength) throw new Error('NIfTI 数据段不完整，或 vox_offset 无效。');
  const warnings = [];
  const affine = readAffine(header, buffer, warnings);
  invertAffine(affine); // Reject invalid transforms before allocating volume data.
  const slopeDefined = Number.isFinite(header.scl_slope) && header.scl_slope !== 0;
  const slope = slopeDefined ? header.scl_slope : 1;
  const intercept = slopeDefined ? header.scl_inter : 0;
  if (!Number.isFinite(intercept)) throw new Error('NIfTI 标签缩放偏移 scl_inter 无效。');
  const view = new DataView(buffer, offset, count * bytes); const data = new Int32Array(count);
  for (let p = 0; p < count; p++) {
    const raw = Number(view[getter](p * bytes, header.littleEndian));
    const value = raw * slope + intercept; const integer = Math.round(value);
    if (!Number.isFinite(value) || Math.abs(value - integer) > 0.00001 || integer < -2147483648 || integer > 2147483647) {
      throw new Error(`第 ${p + 1} 个体素不是有效的 32 位整数标签。概率图或统计图需先转换为离散标签图谱。`);
    }
    data[p] = integer;
  }
  if (slope !== 1 || intercept !== 0) warnings.push(`已应用标签缩放：原值 × ${slope} + ${intercept}。名称表应使用缩放后的 ID。`);
  const volume = createVolume(name, dims, data, affine, warnings);
  volume.hasSpatialTransform = Boolean(header.sform_code > 0 || header.qform_code > 0);
  volume.hasDeclaredCoordinates = Boolean(volume.hasSpatialTransform && (header.xyzt_units & 7));
  return volume;
}

function csvRows(text, delimiter) {
  const rows = []; let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') { field += '"'; i++; }
      else if (quoted || !field.trim()) quoted = !quoted;
      else field += c;
    } else if (!quoted && (c === delimiter || c === '\n' || c === '\r')) {
      row.push(field.trim()); field = '';
      if (c !== delimiter) { if (row.some(Boolean)) rows.push(row); row = []; if (c === '\r' && text[i + 1] === '\n') i++; }
    } else field += c;
  }
  if (quoted) throw new Error('名称表的双引号未闭合。');
  row.push(field.trim()); if (row.some(Boolean)) rows.push(row);
  return rows;
}

/** Parse id,name,color tables, nii2mesh semicolon lists, or a FreeSurfer LUT. */
export function parseLabels(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('名称表为空。');
  if (text.length > 8 * 1024 * 1024) throw new Error('名称表超过 8 MiB。');
  const content = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => !/^\s*#/.test(line) && line.trim()).join('\n');
  const first = content.split('\n')[0] || '';
  const delimiter = first.includes('\t') ? '\t' : first.includes(';') ? ';' : first.includes(',') ? ',' : null;
  const rows = delimiter ? csvRows(content, delimiter) : content.split('\n').map(line => line.trim().split(/\s+/));
  if (!rows.length) throw new Error('名称表没有可读取的记录。');
  const normalized = rows[0].map(x => x.toLowerCase().replace(/[\s_\-]/g, ''));
  const idNames = ['id','index','label','labelid','value','编号','标签','标签值','脑区id'];
  const nameNames = ['name','labelname','region','regionname','名称','脑区','脑区名称'];
  let idColumn = normalized.findIndex(x => idNames.includes(x));
  let nameColumn = normalized.findIndex(x => nameNames.includes(x));
  const hasHeader = idColumn >= 0 && nameColumn >= 0;
  const colorColumn = hasHeader ? normalized.findIndex(x => ['color','colour','hex','颜色'].includes(x)) : 2;
  const zhColumn = hasHeader ? normalized.findIndex(x => ['namezh','chinesename','中文名','中文名称'].includes(x)) : -1;
  const enColumn = hasHeader ? normalized.findIndex(x => ['nameen','englishname','英文名','英文名称'].includes(x)) : -1;
  const aliasColumn = hasHeader ? normalized.findIndex(x => ['aliases','alias','synonyms','别名','同义名','同义词'].includes(x)) : -1;
  if (!hasHeader) { idColumn = 0; nameColumn = 1; }
  const labels = new Map();
  for (let r = hasHeader ? 1 : 0; r < rows.length; r++) {
    const row = rows[r]; const id = Number(row[idColumn]); const name = row[nameColumn]?.trim();
    if (!row[idColumn] || !Number.isSafeInteger(id) || id < -2147483648 || id > 2147483647 || !name) throw new Error(`名称表第 ${r + 1} 行缺少有效的整数 ID 或名称。`);
    if (labels.has(id)) throw new Error(`名称表中的 ID ${id} 重复。请保留每个 ID 的唯一记录。`);
    let color;
    const colorText = colorColumn >= 0 ? row[colorColumn] : null;
    if (colorText && /^#?[0-9a-f]{6}$/i.test(colorText)) color = '#' + colorText.replace(/^#/, '');
    else if (colorText && /^#[0-9a-f]{3}$/i.test(colorText)) color = '#' + colorText.slice(1).split('').map(x => x + x).join('');
    else if (!hasHeader && (!delimiter || delimiter === '\t') && row.length >= 5 && row.slice(2, 5).every(x => /^\d+$/.test(x) && Number(x) <= 255)) color = '#' + row.slice(2,5).map(x => Number(x).toString(16).padStart(2,'0')).join('');
    else if (hasHeader && colorColumn >= 0 && colorText) throw new Error(`名称表第 ${r + 1} 行的颜色格式无效，请使用 #RRGGBB。`);
    const label = color ? { name, color } : { name };
    if(zhColumn>=0&&row[zhColumn]?.trim())label.nameZh=row[zhColumn].trim();
    if(enColumn>=0&&row[enColumn]?.trim())label.nameEn=row[enColumn].trim();
    if(aliasColumn>=0&&row[aliasColumn]?.trim())label.aliases=[...new Set(row[aliasColumn].split('|').map(value=>value.trim()).filter(Boolean))];
    labels.set(id, label);
  }
  if (!labels.size) throw new Error('名称表没有脑区记录。');
  return labels;
}

/** A deliberately synthetic, anatomically unvalidated atlas for interaction demos. */
export function makeSyntheticAtlas() {
  const dims = [72, 90, 72]; const [nx, ny, nz] = dims; const data = new Int32Array(nx * ny * nz);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = (i - (nx - 1) / 2) * 2.5, y = (j - (ny - 1) / 2) * 2.5, z = (k - (nz - 1) / 2) * 2.5;
    const side = x < 0 ? 0 : 1;
    const hemisphere = ((Math.abs(x) - 36) / 37)**2 + (y / 91)**2 + ((z - 13) / 65)**2;
    const groove = 0.025 * Math.sin(y * 0.24 + z * 0.14) * Math.sin(z * 0.25 - x * 0.16);
    let id = 0;
    if (Math.abs(x) > 2 && hemisphere < 1 + groove) {
      const deep = ((Math.abs(x) - 22) / 14)**2 + ((y + 5) / 25)**2 + ((z + 2) / 17)**2 < 1;
      if (deep) id = 9 + side;
      else if (z < -9 && y < 14 && y > -55) id = 7 + side;
      else if (y < -43) id = 5 + side;
      else if (y > 14) id = 1 + side;
      else id = 3 + side;
    }
    if ((x/47)**2 + ((y+56)/30)**2 + ((z+48)/22)**2 < 1) id = 11;
    if ((x/12)**2 + ((y+19)/17)**2 + ((z+54)/29)**2 < 1) id = 12;
    data[i + nx * (j + ny * k)] = id;
  }
  const affine = [2.5,0,0,-88.75, 0,2.5,0,-111.25, 0,0,2.5,-88.75, 0,0,0,1];
  const volume = createVolume('交互演示 · 合成图谱', dims, data, affine, ['合成示意数据，区域形状及边界未经解剖学验证；不可用于科研或诊断。']);
  const names = ['左额部示意区','右额部示意区','左顶部示意区','右顶部示意区','左枕部示意区','右枕部示意区','左颞部示意区','右颞部示意区','左深部示意区','右深部示意区','后下部示意区','中下部示意区'];
  const colors = ['#d99b6b','#d4aa82','#79a49b','#94b6a7','#a9a4c1','#beb7d0','#c89086','#d3aaa0','#d4bd77','#c5b169','#8fabc2','#a7b88f'];
  volume.labels = new Map(names.map((name, i) => [i + 1, { name, color: colors[i] }]));
  volume.synthetic = true;
  return volume;
}

/** Export label IDs and the current millimetre sform as an uncompressed NIfTI-1. */
export function encodeNifti(volume) {
  const { dims, data, affine } = volume;
  if (dims.some(x => x > 32767) || data.length !== dims.reduce((a,b) => a*b, 1)) throw new Error('无法导出：体积尺寸无效。');
  const bytes = new Uint8Array(352 + data.length * 4); const view = new DataView(bytes.buffer);
  view.setInt32(0, 348, true); view.setInt16(40, 3, true);
  for (let i = 0; i < 7; i++) view.setInt16(42 + i * 2, dims[i] || 1, true);
  view.setInt16(68, 1002, true); // NIFTI_INTENT_LABEL
  view.setInt16(70, 8, true); view.setInt16(72, 32, true);
  view.setFloat32(76, 1, true);
  for (let i = 0; i < 3; i++) view.setFloat32(80 + i * 4, Math.hypot(affine[i], affine[4 + i], affine[8 + i]), true);
  view.setFloat32(108, 352, true); view.setFloat32(112, 1, true); view.setUint8(123, 2);
  view.setInt16(254, 2, true);
  for (let i = 0; i < 12; i++) view.setFloat32(280 + i * 4, affine[i], true);
  bytes.set(new TextEncoder().encode(volume.synthetic ? 'Synthetic atlas - NOT anatomically validated' : '3D_brain label atlas').slice(0, 79), 148);
  bytes.set([110,43,49,0],344);
  for (let i = 0; i < data.length; i++) view.setInt32(352 + i * 4, data[i], true);
  return bytes;
}
