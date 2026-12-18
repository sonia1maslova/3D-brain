import * as nifti from 'nifti-reader-js';

const SQRT2 = Math.SQRT2;
const SQRT_2_OVER_PI = Math.sqrt(2 / Math.PI);
const MIN_POSITIVE_NORMAL = 2.2250738585072014e-308; // np.finfo(np.float64).tiny

/** Exact IEEE-754 round-half-to-even, matching NumPy np.rint. */
export function rint(x) {
  const f = Math.floor(x);
  const d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

/**
 * Scaled complementary error function erfcx(x) = exp(x^2) * erfc(x) for x >= 0,
 * and complementary error function erfc(x) for any finite x.
 * Uses W. J. Cody's rational Chebyshev approximation (1969), matching Cephes/SciPy
 * to ~1e-15 relative accuracy across the full IEEE-754 float64 range.
 */
const A = [
  3.16112374387056560e00, 1.13864154151050156e02,
  3.77485237685302021e02, 3.20937758913846947e03,
  1.85777706184603153e-1,
];
const B = [
  2.36012909523441209e01, 2.44024637934444173e02,
  1.28261652607737228e03, 2.84423683343917062e03,
];
const C = [
  5.64188496988670089e-1, 8.88314979438837594e00,
  6.61191906371416295e01, 2.98635138197400131e02,
  8.81952221241769090e02, 1.71204761263407058e03,
  2.05107837782607147e03, 1.23033935479799725e03,
  2.15311535474403846e-8,
];
const D = [
  1.57449261107098347e01, 1.17693950891312499e02,
  5.37181101862009858e02, 1.62138957456669019e03,
  3.29079923573345963e03, 4.36261909014324716e03,
  3.43936767414372164e03, 1.23033935480374942e03,
];
const P = [
  3.05326634961232344e-1, 3.60344899949804439e-1,
  1.25781726111229246e-1, 1.60837851487422766e-2,
  6.58749161529837803e-4, 1.63153871373020978e-2,
];
const Q = [
  2.56852019228982242e00, 1.87295284992346047e00,
  5.27905102951428412e-1, 6.05183413124413191e-2,
  2.33520497626869185e-3,
];
const INV_SQRT_PI = 0.56418958354775628695;

export function erfcx(x) {
  if (x <= 0.46875) {
    const ysq = x * x;
    let xnum = A[4] * ysq;
    let xden = ysq;
    for (let i = 0; i < 3; i++) {
      xnum = (xnum + A[i]) * ysq;
      xden = (xden + B[i]) * ysq;
    }
    const erfVal = x * (xnum + A[3]) / (xden + B[3]);
    return Math.exp(ysq) * (1 - erfVal);
  }
  if (x <= 4.0) {
    let xnum = C[8] * x;
    let xden = x;
    for (let i = 0; i < 7; i++) {
      xnum = (xnum + C[i]) * x;
      xden = (xden + D[i]) * x;
    }
    return (xnum + C[7]) / (xden + D[7]);
  }
  const ysq = 1 / (x * x);
  let xnum = P[5] * ysq;
  let xden = ysq;
  for (let i = 0; i < 4; i++) {
    xnum = (xnum + P[i]) * ysq;
    xden = (xden + Q[i]) * ysq;
  }
  return (INV_SQRT_PI - ysq * (xnum + P[4]) / (xden + Q[4])) / x;
}

export function erfc(x) {
  if (!Number.isFinite(x)) return x > 0 ? 0 : 2;
  if (x < 0) return 2 - erfc(-x);
  if (x <= 0.46875) {
    const ysq = x * x;
    let xnum = A[4] * ysq;
    let xden = ysq;
    for (let i = 0; i < 3; i++) {
      xnum = (xnum + A[i]) * ysq;
      xden = (xden + B[i]) * ysq;
    }
    return 1 - x * (xnum + A[3]) / (xden + B[3]);
  }
  if (x > 27.3) return 0;
  // Split x into exact 1/16th part to avoid exp(-x^2) rounding error (Cody 1969)
  const y16 = Math.trunc(x * 16) / 16;
  const del = (x - y16) * (x + y16);
  return Math.exp(-y16 * y16) * Math.exp(-del) * erfcx(x);
}

/**
 * Inverse survival function of standard normal distribution: normIsf(p) = Phi^{-1}(1 - p).
 * Uses Acklam rational approximation followed by log-space Newton refinement using erfcx,
 * achieving full IEEE-754 double precision (< 1e-14) all the way down to p = 2.225e-308.
 */
export function normIsf(p) {
  if (p <= 0) return Infinity;
  if (p >= 1) return -Infinity;
  if (p === 0.5) return 0;
  if (p > 0.5) return -normIsf(1 - p);

  // Initial guess: Acklam rational approximation for p in (0, 0.5]
  let z;
  if (p >= 0.02425) {
    const q = p - 0.5;
    const r = q * q;
    z = -(
      ((((-3.969683028665376e1 * r + 2.209460984245205e2) * r - 2.759285104469687e2) * r + 1.383577518672690e2) * r - 3.066479806614716e1) * r + 2.506628277459239e0
    ) * q / (
      ((((-5.447609879822406e1 * r + 1.615858368580409e2) * r - 1.556989798598866e2) * r + 6.680131188771972e1) * r - 1.328068155288572e1) * r + 1
    );
  } else {
    const q = Math.sqrt(-2 * Math.log(p));
    z = -(
      ((((-7.784894002430293e-3 * q - 3.223964580411365e-1) * q - 2.400758277161838e0) * q - 2.549732539343734e0) * q + 4.374664141464968e0) * q + 2.938163982698783e0
    ) / (
      (((7.784695709041462e-3 * q + 3.224671290700398e-1) * q + 2.445134137142996e0) * q + 3.754408661907416e0) * q + 1
    );
  }

  // Two log-space Newton steps using overflow/underflow-free erfcx:
  // logSf(z) = -0.5 * z^2 + ln(0.5 * erfcx(z / sqrt(2)))
  // d/dz logSf(z) = -sqrt(2 / pi) / erfcx(z / sqrt(2))
  const logP = Math.log(p);
  for (let iter = 0; iter < 3; iter++) {
    const ex = erfcx(z / SQRT2);
    const f = -0.5 * z * z + Math.log(0.5 * ex) - logP;
    const fp = -SQRT_2_OVER_PI / ex;
    const step = f / fp;
    z -= step;
    if (Math.abs(step) <= 1e-15 * Math.max(1, Math.abs(z))) break;
  }
  return z;
}

export function twoSidedZFromP(p, sign) {
  if (sign === 0 || p >= 1) return 0;
  const pClip = Math.max(p, MIN_POSITIVE_NORMAL);
  return sign * normIsf(pClip / 2);
}

export function buildLogFactorialTable(maxN) {
  const table = new Float64Array(maxN + 1);
  table[0] = 0;
  for (let i = 1; i <= maxN; i++) table[i] = table[i - 1] + Math.log(i);
  return table;
}

/**
 * Exact two-sided Fisher exact test matching scipy.stats.fisher_exact([[a,b],[c,d]], 'two-sided').
 */
export function fisherExactTwoSided(a, b, c, d, logFact) {
  const n1 = a + b;
  const n2 = c + d;
  const k1 = a + c;
  const n = n1 + n2;
  const lo = Math.max(0, n1 + k1 - n);
  const hi = Math.min(n1, k1);
  if (lo === hi) return 1;

  const logConst = logFact[n1] + logFact[n2] + logFact[k1] + logFact[n - k1] - logFact[n];
  const baseOffset = n - n1 - k1;
  const logObs = logConst - logFact[a] - logFact[n1 - a] - logFact[k1 - a] - logFact[baseOffset + a];
  // Match SciPy's two-sided probability comparison tolerance (1 + 1e-7)
  const threshold = logObs + 1e-7;

  // Walk inward from both tails (hypergeometric PMF is unimodal)
  let sum = 0;
  const mode = Math.floor(((n1 + 1) * (k1 + 1)) / (n + 2));

  if (a <= mode) {
    // Entire left tail [lo..a] is <= p(a)
    for (let k = lo; k <= a; k++) {
      const lp = logConst - logFact[k] - logFact[n1 - k] - logFact[k1 - k] - logFact[baseOffset + k];
      sum += Math.exp(lp);
    }
    // Check right tail from hi downward until > threshold
    for (let k = hi; k > mode; k--) {
      const lp = logConst - logFact[k] - logFact[n1 - k] - logFact[k1 - k] - logFact[baseOffset + k];
      if (lp <= threshold) sum += Math.exp(lp);
      else break;
    }
    // Also check any near-tie just to the right of a up to mode (rare edge case when a == mode)
    for (let k = a + 1; k <= mode; k++) {
      const lp = logConst - logFact[k] - logFact[n1 - k] - logFact[k1 - k] - logFact[baseOffset + k];
      if (lp <= threshold) sum += Math.exp(lp);
      else break;
    }
  } else {
    // Entire right tail [a..hi] is <= p(a)
    for (let k = a; k <= hi; k++) {
      const lp = logConst - logFact[k] - logFact[n1 - k] - logFact[k1 - k] - logFact[baseOffset + k];
      sum += Math.exp(lp);
    }
    // Check left tail from lo upward until > threshold
    for (let k = lo; k < mode; k++) {
      const lp = logConst - logFact[k] - logFact[n1 - k] - logFact[k1 - k] - logFact[baseOffset + k];
      if (lp <= threshold) sum += Math.exp(lp);
      else break;
    }
    for (let k = a - 1; k >= mode; k--) {
      const lp = logConst - logFact[k] - logFact[n1 - k] - logFact[k1 - k] - logFact[baseOffset + k];
      if (lp <= threshold) sum += Math.exp(lp);
      else break;
    }
  }
  return sum > 1 ? 1 : sum;
}

/** Exact Benjamini-Hochberg FDR adjustment matching association.py bh(). */
export function benjaminiHochberg(pvalues) {
  const n = pvalues.length;
  if (!n) return new Float64Array(0);
  const order = Array.from({ length: n }, (_, i) => i);
  order.sort((i, j) => pvalues[i] - pvalues[j] || i - j);
  const q = new Float64Array(n);
  let minSoFar = 1;
  for (let rank = n; rank >= 1; rank--) {
    const idx = order[rank - 1];
    const val = (pvalues[idx] * n) / rank;
    if (val < minSoFar) minSoFar = val;
    q[idx] = minSoFar < 0 ? 0 : minSoFar > 1 ? 1 : minSoFar;
  }
  return q;
}

function popcount32(v) {
  v = v - ((v >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/** Zero-copy parse of neurostore-index-2026-11.bin (decompressed). */
export function parseNeurostoreIndex(buffer) {
  const buf = ArrayBuffer.isView(buffer)
    ? buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
    : buffer;
  if (!(buf instanceof ArrayBuffer) || buf.byteLength < 24) {
    throw new Error('NeuroStore 索引文件不完整。');
  }
  const view = new DataView(buf);
  const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  if (magic !== 'NSI1') throw new Error(`不支持的 NeuroStore 索引格式：${magic}`);
  const studyCount = view.getUint32(4, true);
  const conceptCount = view.getUint32(8, true);
  const int8CoordCount = view.getUint32(12, true);
  const f64CoordCount = view.getUint32(16, true);
  const bitsetWords = view.getUint32(20, true);

  let offset = 24;
  const xyzF64 = new Float64Array(buf, offset, f64CoordCount * 3);
  offset += f64CoordCount * 3 * 8;
  const conceptBitsets = new Uint32Array(buf, offset, conceptCount * bitsetWords);
  offset += conceptCount * bitsetWords * 4;
  const countsI8 = new Uint16Array(buf, offset, studyCount);
  offset += studyCount * 2;
  const studyIdxF64 = new Uint16Array(buf, offset, f64CoordCount);
  offset += f64CoordCount * 2;
  const xI8 = new Int8Array(buf, offset, int8CoordCount);
  offset += int8CoordCount;
  const yI8 = new Int8Array(buf, offset, int8CoordCount);
  offset += int8CoordCount;
  const zI8 = new Int8Array(buf, offset, int8CoordCount);
  offset += int8CoordCount;

  if (offset !== buf.byteLength) {
    throw new Error(`NeuroStore 索引长度不匹配（预期 ${offset}，实际 ${buf.byteLength}）。`);
  }
  return {
    studyCount, conceptCount, int8CoordCount, f64CoordCount, bitsetWords,
    xyzF64, conceptBitsets, countsI8, studyIdxF64, xI8, yI8, zI8,
  };
}

/** Parse compact bibliography JSON into an O(1) studyIdx-indexed table. */
export function parseNeurostoreBib(payload, studyCount) {
  if (!payload || !Array.isArray(payload.v) || !Array.isArray(payload.s)) {
    throw new Error('NeuroStore 文献索引格式无效。');
  }
  const byStudy = new Array(studyCount);
  for (const row of payload.s) {
    byStudy[row[0]] = row;
  }
  return { vocab: payload.v, byStudy };
}

function invertAffine4(m) {
  const d =
    m[0] * (m[5] * m[10] - m[6] * m[9]) -
    m[1] * (m[4] * m[10] - m[6] * m[8]) +
    m[2] * (m[4] * m[9] - m[5] * m[8]);
  if (!Number.isFinite(d) || Math.abs(d) < 1e-12) throw new Error('参照图谱仿射矩阵不可逆。');
  const r = [
    (m[5] * m[10] - m[6] * m[9]) / d, (m[2] * m[9] - m[1] * m[10]) / d, (m[1] * m[6] - m[2] * m[5]) / d, 0,
    (m[6] * m[8] - m[4] * m[10]) / d, (m[0] * m[10] - m[2] * m[8]) / d, (m[2] * m[4] - m[0] * m[6]) / d, 0,
    (m[4] * m[9] - m[5] * m[8]) / d, (m[1] * m[8] - m[0] * m[9]) / d, (m[0] * m[5] - m[1] * m[4]) / d, 0,
    0, 0, 0, 1,
  ];
  for (let row = 0; row < 3; row++) {
    r[row * 4 + 3] = -(r[row * 4] * m[3] + r[row * 4 + 1] * m[7] + r[row * 4 + 2] * m[11]);
  }
  return r;
}

/** Lightweight parser for decompressed Yeo 2011 1 mm NIfTI reference volume. */
export function parseYeoReferenceNifti(buffer) {
  const buf = ArrayBuffer.isView(buffer)
    ? buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
    : buffer;
  if (!nifti.isNIFTI(buf)) throw new Error('Yeo 参照 NIfTI 文件无效。');
  const header = nifti.readHeader(buf);
  const dims = [header.dims[1], header.dims[2], header.dims[3]];
  const count = dims[0] * dims[1] * dims[2];

  let affine;
  if (header.sform_code > 0) {
    const view = new DataView(buf);
    const isV2 = nifti.isNIFTI2(buf);
    const start = isV2 ? 400 : 280;
    const step = isV2 ? 8 : 4;
    affine = new Array(16).fill(0);
    affine[15] = 1;
    for (let p = 0; p < 12; p++) {
      affine[p] = isV2
        ? view.getFloat64(start + step * p, header.littleEndian)
        : view.getFloat32(start + step * p, header.littleEndian);
    }
  } else if (header.qform_code > 0) {
    let b = header.quatern_b, c = header.quatern_c, d = header.quatern_d;
    const norm = Math.hypot(b, c, d);
    const a = norm > 1 ? 0 : Math.sqrt(1 - norm * norm);
    if (norm > 1) { b /= norm; c /= norm; d /= norm; }
    const [dx, dy, dz] = header.pixDims.slice(1, 4).map(Math.abs);
    const qfac = header.pixDims[0] < 0 ? -1 : 1;
    affine = [
      (a * a + b * b - c * c - d * d) * dx, 2 * (b * c - a * d) * dy, 2 * (b * d + a * c) * dz * qfac, header.qoffset_x,
      2 * (b * c + a * d) * dx, (a * a + c * c - b * b - d * d) * dy, 2 * (c * d - a * b) * dz * qfac, header.qoffset_y,
      2 * (b * d - a * c) * dx, 2 * (c * d + a * b) * dy, (a * a + d * d - c * c - b * b) * dz * qfac, header.qoffset_z,
      0, 0, 0, 1,
    ];
  } else {
    throw new Error('Yeo 参照文件缺少空间变换矩阵。');
  }
  const units = header.xyzt_units & 7;
  const unitScale = units === 1 ? 1000 : units === 3 ? 0.001 : 1;
  for (let i = 0; i < 12; i++) affine[i] *= unitScale;

  const offset = header.vox_offset;
  let data;
  if (header.datatypeCode === 2) {
    data = new Uint8Array(buf, offset, count);
  } else if (header.datatypeCode === 4 || header.datatypeCode === 512) {
    const view = new DataView(buf, offset, count * 2);
    data = new Uint8Array(count);
    const getter = header.datatypeCode === 4 ? 'getInt16' : 'getUint16';
    for (let i = 0; i < count; i++) data[i] = view[getter](i * 2, header.littleEndian);
  } else if (header.datatypeCode === 8 || header.datatypeCode === 16) {
    const view = new DataView(buf, offset, count * 4);
    data = new Uint8Array(count);
    const getter = header.datatypeCode === 8 ? 'getInt32' : 'getFloat32';
    for (let i = 0; i < count; i++) data[i] = Math.round(view[getter](i * 4, header.littleEndian));
  } else {
    throw new Error(`不支持的 Yeo 参照数据类型：${header.datatypeCode}`);
  }
  return { dims, data, affine, inverseAffine: invertAffine4(affine) };
}

function hydrateStudyExample(row, conceptIdx, vocab) {
  const [, sid, title, authors, publication, linkType, linkId, wordsMap] = row;
  let url, urlType;
  if (linkType === 1) {
    url = `https://pubmed.ncbi.nlm.nih.gov/${linkId}/`;
    urlType = 'pmid_from_local_metadata';
  } else if (linkType === 2) {
    url = `https://doi.org/${linkId}`;
    urlType = 'doi_from_local_metadata';
  } else if (linkType === 3) {
    url = `https://pmc.ncbi.nlm.nih.gov/articles/${linkId}/`;
    urlType = 'pmcid_from_local_metadata';
  } else {
    url = `https://neurostore.org/api/studies/${sid}?nested=true`;
    urlType = 'neurostore_record';
  }
  const wordIndices = wordsMap[String(conceptIdx)] || [];
  const sourceLabels = wordIndices.map(wi => vocab[wi]);
  return {
    study_id: sid,
    title,
    authors,
    publication,
    url,
    url_type: urlType,
    source_labels: sourceLabels,
  };
}

function beijingTimestamp() {
  const now = new Date(Date.now() + 8 * 3600 * 1000);
  return now.toISOString().replace('Z', '+08:00');
}

/**
 * Execute full Yeo 7/17 network coverage + NeuroStore 2026-11 functional association decoding
 * on a parsed MNI152 volume atlas, returning a schema-validated `3d-brain-custom-analysis` object.
 */
export async function runBrowserAnalysis({
  volume,
  identity,
  manifest,
  index,
  bib,
  networkVolumes = null,
  yeo7 = null,
  yeo17 = null,
  onProgress = () => {},
  isCancelled = () => false,
  yieldStep = null,
}) {
  const startedMs = performance.now();
  const checkCancel = () => {
    if (isCancelled()) throw new DOMException('分析已取消。', 'AbortError');
  };

  const regionIds = [...identity.region_ids].sort((a, b) => a - b);
  const R = regionIds.length;
  const idToRoi = new Map();
  let maxSmallId = 0;
  let allSmallPositive = true;
  for (let i = 0; i < R; i++) {
    const id = regionIds[i];
    idToRoi.set(id, i);
    if (id < 0 || id > 65535) allSmallPositive = false;
    else if (id > maxSmallId) maxSmallId = id;
  }
  const fastRoiLut = allSmallPositive ? new Int16Array(maxSmallId + 1).fill(-1) : null;
  if (fastRoiLut) {
    for (let i = 0; i < R; i++) fastRoiLut[regionIds[i]] = i;
  }
  const roiIndexOf = lid => {
    if (fastRoiLut) return lid >= 0 && lid <= maxSmallId ? fastRoiLut[lid] : -1;
    const idx = idToRoi.get(lid);
    return idx === undefined ? -1 : idx;
  };

  // Phase 1: Functional network spatial overlap (Yeo 7/17 + NCT 2 mm templates) & native ROI geometry
  checkCancel();
  const resolvedVolumes = networkVolumes
    ? { ...networkVolumes }
    : { ...(yeo7 ? { yeo7 } : {}), ...(yeo17 ? { yeo17 } : {}) };
  const refDefs = manifest.network_references || {};
  const schemeKeys = Object.keys(refDefs).filter((key) => Boolean(resolvedVolumes[key]));
  if (!schemeKeys.length) {
    throw new Error('缺少网络参照体素数据，无法计算网络覆盖。');
  }

  const [nx, ny, nz] = volume.dims;
  const aff = volume.affine;
  const voxelVol = volume.voxelVolume;
  const data = volume.data;

  const a00 = aff[0], a01 = aff[1], a02 = aff[2], a03 = aff[3];
  const a10 = aff[4], a11 = aff[5], a12 = aff[6], a13 = aff[7];
  const a20 = aff[8], a21 = aff[9], a22 = aff[10], a23 = aff[11];

  // Group network templates that share identical dimensions & inverse affine so each grid is sampled once per voxel.
  const gridGroups = [];
  const gridGroupByKey = new Map();
  const schemeStates = [];
  for (const key of schemeKeys) {
    const refVol = resolvedVolumes[key];
    const netCount = refDefs[key]?.networks?.length || 0;
    if (netCount < 1) throw new Error(`网络参照定义无效：${key}`);
    const stride = netCount + 1;
    const state = {
      key,
      netCount,
      stride,
      data: refVol.data,
      bins: new Uint32Array(R * stride),
      outside: 0,
    };
    schemeStates.push(state);
    const gridKey = `${refVol.dims[0]}x${refVol.dims[1]}x${refVol.dims[2]}|${refVol.inverseAffine.join(',')}`;
    let group = gridGroupByKey.get(gridKey);
    if (!group) {
      group = {
        inv: refVol.inverseAffine,
        nx: refVol.dims[0],
        ny: refVol.dims[1],
        nz: refVol.dims[2],
        nxy: refVol.dims[0] * refVol.dims[1],
        schemes: [],
      };
      gridGroupByKey.set(gridKey, group);
      gridGroups.push(group);
    }
    group.schemes.push(state);
  }

  const counts = new Float64Array(R);
  const sums = new Float64Array(R * 3);
  const groupCount = gridGroups.length;
  const progressLabel = schemeKeys.length > 2
    ? `正在计算 ${schemeKeys.length} 套功能网络覆盖…`
    : '正在计算 Yeo 7/17 网络覆盖…';

  onProgress({ phase: 'networks', completed: 0, total: nz, message: progressLabel });

  for (let k = 0, p = 0; k < nz; k++) {
    if ((k & 7) === 0) {
      checkCancel();
      if (yieldStep && k > 0) await yieldStep();
      onProgress({ phase: 'networks', completed: k, total: nz, message: progressLabel });
    }
    const baseWx = a02 * k + a03;
    const baseWy = a12 * k + a13;
    const baseWz = a22 * k + a23;

    for (let j = 0; j < ny; j++) {
      const rowWx = a01 * j + baseWx;
      const rowWy = a11 * j + baseWy;
      const rowWz = a21 * j + baseWz;
      for (let i = 0; i < nx; i++, p++) {
        const lid = data[p];
        if (lid === 0) continue;
        const r = roiIndexOf(lid);
        if (r < 0) continue;

        const wx = a00 * i + rowWx;
        const wy = a10 * i + rowWy;
        const wz = a20 * i + rowWz;
        counts[r] += 1;
        const sOff = r * 3;
        sums[sOff] += wx;
        sums[sOff + 1] += wy;
        sums[sOff + 2] += wz;

        for (let g = 0; g < groupCount; g++) {
          const group = gridGroups[g];
          const gInv = group.inv;
          const cx = gInv[0] * wx + gInv[1] * wy + gInv[2] * wz + gInv[3];
          const cy = gInv[4] * wx + gInv[5] * wy + gInv[6] * wz + gInv[7];
          const cz = gInv[8] * wx + gInv[9] * wy + gInv[10] * wz + gInv[11];

          let inBounds = false;
          let gIdx = -1;
          if (cx >= -1 && cx <= group.nx && cy >= -1 && cy <= group.ny && cz >= -1 && cz <= group.nz) {
            const gi = rint(cx);
            const gj = rint(cy);
            const gk = rint(cz);
            if (gi >= 0 && gi < group.nx && gj >= 0 && gj < group.ny && gk >= 0 && gk < group.nz) {
              inBounds = true;
              gIdx = gi + gj * group.nx + gk * group.nxy;
            }
          }

          const gSchemes = group.schemes;
          for (let s = 0; s < gSchemes.length; s++) {
            const st = gSchemes[s];
            const baseBin = r * st.stride;
            if (inBounds) {
              const val = st.data[gIdx];
              st.bins[baseBin + (val <= st.netCount ? val : 0)] += 1;
            } else {
              st.bins[baseBin] += 1;
              st.outside += 1;
            }
          }
        }
      }
    }
  }
  onProgress({ phase: 'networks', completed: nz, total: nz, message: `${schemeKeys.length} 套功能网络覆盖计算完成` });

  const networkRegions = {};
  for (let r = 0; r < R; r++) {
    const lid = regionIds[r];
    const count = counts[r];
    if (count <= 0) throw new Error(`脑区 ${lid} 不包含有效体素。`);
    const sOff = r * 3;
    const center = [sums[sOff] / count, sums[sOff + 1] / count, sums[sOff + 2] / count];

    const buildScheme = (bins, stride, netCount) => {
      const base = r * stride;
      const overlaps = [];
      for (let nid = 1; nid <= netCount; nid++) {
        const cnt = bins[base + nid];
        if (cnt > 0) {
          overlaps.push({ id: nid, fraction: cnt / count, measure: cnt * voxelVol });
        }
      }
      overlaps.sort((a, b) => b.fraction - a.fraction || a.id - b.id);
      const uncoveredCnt = bins[base];
      const uncovered = uncoveredCnt / count;
      return {
        overlaps,
        covered_fraction: 1 - uncovered,
        uncovered_fraction: uncovered,
        uncovered_measure: uncoveredCnt * voxelVol,
      };
    };

    const networksObj = {};
    for (const st of schemeStates) {
      networksObj[st.key] = buildScheme(st.bins, st.stride, st.netCount);
    }

    networkRegions[`label:${lid}`] = {
      label_id: lid,
      center,
      coordinate_space: 'MNI152',
      center_definition: 'Mean of native ROI voxel centres in world millimetres',
      total_measure: count * voxelVol,
      voxel_count: count,
      networks: networksObj,
    };
  }
  const outsideByScheme = Object.fromEntries(schemeStates.map((st) => [st.key, st.outside]));
  const includedReferences = Object.fromEntries(
    schemeKeys.map((key) => [key, structuredClone(refDefs[key])]),
  );

  // Phase 2: Map 512,379 NeuroStore MNI coordinates into the user's atlas voxel grid
  checkCancel();
  onProgress({ phase: 'coordinates', completed: 0, total: 1, message: '正在将 512,379 个文献坐标映射到图谱体素…' });

  const N = index.studyCount;
  const C = index.conceptCount;
  const words = index.bitsetWords;
  const roiBitsets = Array.from({ length: R }, () => new Uint32Array(words));
  const roiCoordCounts = new Uint32Array(R);

  const inv = volume.inverseAffine;
  const i00 = inv[0], i01 = inv[1], i02 = inv[2], i03 = inv[3];
  const i10 = inv[4], i11 = inv[5], i12 = inv[6], i13 = inv[7];
  const i20 = inv[8], i21 = inv[9], i22 = inv[10], i23 = inv[11];
  const nxy = nx * ny;
  let coordsOutside = 0;

  // 2a. Int8 fast path (498,385 coords grouped by priority-sorted study index)
  const { countsI8, xI8, yI8, zI8 } = index;
  let coordCursor = 0;
  for (let s = 0; s < N; s++) {
    const cnt = countsI8[s];
    if (cnt === 0) continue;
    const wordIdx = s >>> 5;
    const bitMask = 1 << (s & 31);
    const end = coordCursor + cnt;
    for (; coordCursor < end; coordCursor++) {
      const x = xI8[coordCursor], y = yI8[coordCursor], z = zI8[coordCursor];
      const cx = i00 * x + i01 * y + i02 * z + i03;
      const cy = i10 * x + i11 * y + i12 * z + i13;
      const cz = i20 * x + i21 * y + i22 * z + i23;
      if (cx >= -1 && cx <= nx && cy >= -1 && cy <= ny && cz >= -1 && cz <= nz) {
        const vx = rint(cx), vy = rint(cy), vz = rint(cz);
        if (vx >= 0 && vx < nx && vy >= 0 && vy < ny && vz >= 0 && vz < nz) {
          const lid = data[vx + vy * nx + vz * nxy];
          if (lid !== 0) {
            const r = roiIndexOf(lid);
            if (r >= 0) {
              roiBitsets[r][wordIdx] |= bitMask;
              roiCoordCounts[r] += 1;
            }
          }
          continue;
        }
      }
      coordsOutside += 1;
    }
  }

  // 2b. Exact Float64 fallback path (13,994 non-int8 coordinates)
  const { f64CoordCount, studyIdxF64, xyzF64 } = index;
  for (let k = 0; k < f64CoordCount; k++) {
    const off = k * 3;
    const x = xyzF64[off], y = xyzF64[off + 1], z = xyzF64[off + 2];
    const cx = i00 * x + i01 * y + i02 * z + i03;
    const cy = i10 * x + i11 * y + i12 * z + i13;
    const cz = i20 * x + i21 * y + i22 * z + i23;
    if (cx >= -1 && cx <= nx && cy >= -1 && cy <= ny && cz >= -1 && cz <= nz) {
      const vx = rint(cx), vy = rint(cy), vz = rint(cz);
      if (vx >= 0 && vx < nx && vy >= 0 && vy < ny && vz >= 0 && vz < nz) {
        const lid = data[vx + vy * nx + vz * nxy];
        if (lid !== 0) {
          const r = roiIndexOf(lid);
          if (r >= 0) {
            const s = studyIdxF64[k];
            roiBitsets[r][s >>> 5] |= 1 << (s & 31);
            roiCoordCounts[r] += 1;
          }
        }
        continue;
      }
    }
    coordsOutside += 1;
  }

  onProgress({ phase: 'coordinates', completed: 1, total: 1, message: '文献坐标映射完成，开始功能关联检验…' });
  if (yieldStep) await yieldStep();

  // Phase 3: Contingency tables, Pearson chi-square, exact Fisher, within-ROI & atlas-wide BH FDR
  checkCancel();
  const alpha = manifest.profile.alpha;
  const concepts = manifest.concepts;
  const conceptBitsets = index.conceptBitsets;
  const logFact = buildLogFactorialTable(N);
  const fisherCache = new Map();

  const functionalRegions = {};
  const allRows = [];

  for (let r = 0; r < R; r++) {
    if ((r & 15) === 0) {
      checkCancel();
      if (yieldStep && r > 0) await yieldStep();
      onProgress({
        phase: 'functions',
        completed: r,
        total: R,
        message: `功能关联已完成 ${r}/${R} 个脑区`,
      });
    }

    const lid = regionIds[r];
    const key = `label:${lid}`;
    const rBits = roiBitsets[r];
    let nRoi = 0;
    for (let w = 0; w < words; w++) nRoi += popcount32(rBits[w]);
    const nBg = N - nRoi;

    let status;
    let rankings;
    if (nRoi === 0) {
      status = 'no_roi_studies';
      rankings = [];
    } else if (nRoi === N) {
      status = 'no_unselected_studies';
      rankings = [];
    } else {
      status = 'ok';
      const rows = new Array(C);
      const pAssocList = new Float64Array(C);
      const pFisherList = new Float64Array(C);

      for (let c = 0; c < C; c++) {
        const cOff = c * words;
        let a = 0;
        for (let w = 0; w < words; w++) {
          const hit = rBits[w] & conceptBitsets[cOff + w];
          if (hit !== 0) a += popcount32(hit);
        }
        const totalTerm = concepts[c].total_studies;
        const b = nRoi - a;
        const cVal = totalTerm - a;
        const d = nBg - cVal;

        // Pearson chi-square without Yates correction (df = 1)
        const e00 = (nRoi * totalTerm) / N;
        const e01 = (nRoi * (N - totalTerm)) / N;
        const e10 = (nBg * totalTerm) / N;
        const e11 = (nBg * (N - totalTerm)) / N;
        const chi2 =
          ((a - e00) * (a - e00)) / e00 +
          ((b - e01) * (b - e01)) / e01 +
          ((cVal - e10) * (cVal - e10)) / e10 +
          ((d - e11) * (d - e11)) / e11;

        const pRaw = erfc(Math.sqrt(chi2 * 0.5));
        const fracRoi = a / nRoi;
        const fracBg = cVal / nBg;
        const sign = fracRoi > fracBg ? 1 : fracRoi < fracBg ? -1 : 0;
        const zRaw = twoSidedZFromP(pRaw, sign);
        const orHa = ((a + 0.5) * (d + 0.5)) / ((b + 0.5) * (cVal + 0.5));
        const minExp = Math.min(e00, e01, e10, e11);

        const cacheKey = `${a},${b},${cVal},${d}`;
        let pFisher = fisherCache.get(cacheKey);
        if (pFisher === undefined) {
          pFisher = fisherExactTwoSided(a, b, cVal, d, logFact);
          fisherCache.set(cacheKey, pFisher);
        }

        pAssocList[c] = pRaw;
        pFisherList[c] = pFisher;

        // Extract top 3 supporting studies directly via priority-sorted bitset!
        const examples = [];
        if (a > 0 && bib) {
          for (let w = 0; w < words && examples.length < 3; w++) {
            let hit = (rBits[w] & conceptBitsets[cOff + w]) >>> 0;
            while (hit !== 0 && examples.length < 3) {
              const lsb = (hit & -hit) >>> 0;
              const bitIdx = 31 - Math.clz32(lsb);
              const studyIdx = (w << 5) + bitIdx;
              const bibRow = bib.byStudy[studyIdx];
              if (bibRow) examples.push(hydrateStudyExample(bibRow, c, bib.vocab));
              hit = (hit ^ lsb) >>> 0;
            }
          }
        }

        rows[c] = {
          rank: 0,
          concept_id: concepts[c].id,
          concept_name: concepts[c].name,
          name_zh: concepts[c].name_zh,
          z_association_raw: zRaw,
          p_association_raw: pRaw,
          q_association_bh: 1,
          z_association_bh: 0,
          p_fisher_two_sided: pFisher,
          q_fisher_bh: 1,
          roi_term_studies: a,
          roi_nonterm_studies: b,
          background_term_studies: cVal,
          background_nonterm_studies: d,
          total_term_studies: totalTerm,
          roi_total_studies: nRoi,
          unselected_total_studies: nBg,
          term_fraction_in_roi: fracRoi,
          term_fraction_in_unselected: fracBg,
          odds_ratio_haldane_anscombe: orHa,
          smallest_expected_cell: minExp,
          pearson_expected_cell_below_5: minExp < 5,
          positive_association: zRaw > 0,
          positive_q_below_alpha_both_tests: false,
          q_association_atlas_bh: 1,
          q_fisher_atlas_bh: 1,
          positive_q_below_alpha_atlas_both_tests: false,
          supporting_examples: examples,
          _sign: sign,
        };
      }

      const qAssoc = benjaminiHochberg(pAssocList);
      const qFisher = benjaminiHochberg(pFisherList);
      for (let c = 0; c < C; c++) {
        const row = rows[c];
        row.q_association_bh = qAssoc[c];
        row.q_fisher_bh = qFisher[c];
        row.z_association_bh = twoSidedZFromP(qAssoc[c], row._sign);
        row.positive_q_below_alpha_both_tests = Boolean(
          row.positive_association && qAssoc[c] < alpha && qFisher[c] < alpha
        );
        delete row._sign;
      }

      rows.sort((x, y) =>
        y.z_association_raw - x.z_association_raw ||
        (x.concept_name < y.concept_name ? -1 : x.concept_name > y.concept_name ? 1 : 0)
      );
      for (let i = 0; i < C; i++) {
        rows[i].rank = i + 1;
        allRows.push(rows[i]);
      }
      rankings = rows;
    }

    const netReg = networkRegions[key];
    functionalRegions[key] = {
      label_id: lid,
      status,
      roi_studies: nRoi,
      roi_unique_coordinates: roiCoordCounts[r],
      center: netReg.center,
      coordinate_space: 'MNI152',
      voxel_count: netReg.voxel_count,
      volume_mm3: netReg.total_measure,
      rankings,
    };
  }

  // Atlas-wide Benjamini-Hochberg FDR across all estimable ROI x concept cells
  if (allRows.length) {
    const allPAssoc = new Float64Array(allRows.length);
    const allPFisher = new Float64Array(allRows.length);
    for (let i = 0; i < allRows.length; i++) {
      allPAssoc[i] = allRows[i].p_association_raw;
      allPFisher[i] = allRows[i].p_fisher_two_sided;
    }
    const atlasQAssoc = benjaminiHochberg(allPAssoc);
    const atlasQFisher = benjaminiHochberg(allPFisher);
    for (let i = 0; i < allRows.length; i++) {
      const row = allRows[i];
      row.q_association_atlas_bh = atlasQAssoc[i];
      row.q_fisher_atlas_bh = atlasQFisher[i];
      row.positive_q_below_alpha_atlas_both_tests = Boolean(
        row.positive_association && atlasQAssoc[i] < alpha && atlasQFisher[i] < alpha
      );
    }
  }

  const profile = structuredClone(manifest.profile);
  const elapsedSec = Math.round((performance.now() - startedMs)) / 1000;

  onProgress({ phase: 'complete', completed: R, total: R, message: '功能关联与网络覆盖已完成' });

  return {
    schema_version: 1,
    kind: '3d-brain-custom-analysis',
    input: structuredClone(identity),
    profile,
    functional: {
      analysis: {
        method: profile.method,
        database: profile.database,
        database_version: profile.database_version,
        background_studies: profile.background_studies,
        min_term_studies: profile.min_term_studies,
        tested_concepts: profile.tested_concepts,
        alpha: profile.alpha,
        decoder: 'browser.study-level-association (NeuroStore 2026-11 parity)',
        atlas_wide_tests: allRows.length,
        fdr_scope: 'Each estimable ROI separately; a second set of BH values covers every computed ROI-concept test in this atlas.',
        display_rule: 'Positive signed z and both separate per-ROI BH q values below alpha.',
        evidence_scope: 'Paper-level concept and pooled ROI coordinate coexist; not verified same contrast.',
        negative_definition: 'Concept not recorded among extracted eligible tasks; not verified functional absence.',
      },
      regions: functionalRegions,
    },
    network: {
      references: includedReferences,
      atlases: {
        volume: {
          coordinate_space: 'MNI152',
          measure_unit: 'mm3',
          label_file_sha256: identity.sha256,
          reference_variant: schemeKeys.length > 2
            ? 'Yeo2011 1 mm LiberalMask + NCT v1.1.0 FSLMNI2mm; no boundary peeling'
            : 'Original Yeo2011 MNI152 LiberalMask; no boundary peeling',
          regions: networkRegions,
        },
      },
    },
    provenance: {
      input_unchanged_sha256: identity.sha256,
      corpus_identity: profile.corpus_identity,
      coordinates_outside_input_grid: coordsOutside,
      roi_voxel_centres_outside_reference_grid: outsideByScheme,
      network_denominator: 'Entire native ROI, including reference-unassigned or out-of-field voxel centres.',
      surface_use: 'This result is for a declared MNI volume atlas; no surface-to-volume transform is inferred.',
      scope: 'Exploratory study-level literature association, not validated functional ground truth.',
    },
    completed_at_beijing: beijingTimestamp(),
    elapsed_seconds_after_imports: elapsedSec,
  };
}
