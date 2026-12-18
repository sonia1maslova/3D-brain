import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { parseNifti } from './volume.js';
import { NETWORK_SCHEME_BY_ID, REQUIRED_SCHEME_IDS } from './network-schemes.js';

export const ANALYSIS_LIMITS = Object.freeze({ atlas: 256 * 1024 * 1024, result: 96 * 1024 * 1024,
  names: 8 * 1024 * 1024, manifest: 256 * 1024, archive: 320 * 1024 * 1024 });
const signaturePattern = /^[a-f0-9]{64}$/;
const knownFiles = new Set(['manifest.json', 'atlas.nii', 'atlas.nii.gz', 'labels.csv', 'analysis.json']);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const sameNumbers = (a, b, tolerance = 1e-4) => Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
  a.every((n, i) => Number.isFinite(n) && Number.isFinite(b[i]) && Math.abs(n - b[i]) <= tolerance * Math.max(1, Math.abs(n), Math.abs(b[i])));
const bytesOf = value => value instanceof Uint8Array ? value : value instanceof ArrayBuffer ? new Uint8Array(value) : null;
const abortError = () => new DOMException('分析已取消。', 'AbortError');
const numericIds = ids => [...ids].sort((a, b) => a - b);

export async function sha256Bytes(value) {
  const bytes = bytesOf(value);
  if (!bytes) throw Error('无法计算文件指纹。');
  if (!globalThis.crypto?.subtle) throw Error('当前浏览器无法校验文件指纹，请使用近期版本的Chrome或Edge。');
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, '0')).join('');
}

export async function atlasIdentity(bytes, volume, space = 'unknown') {
  const source = bytesOf(bytes);
  if (!source || !source.byteLength || source.byteLength > ANALYSIS_LIMITS.atlas) throw Error('图谱文件为空或超过256 MiB。');
  const regionIds = numericIds(volume?.regions?.map(row => row.id) || []);
  if (!regionIds.length || regionIds.length > 512 || regionIds.some(id => !Number.isSafeInteger(id) || id === 0)) throw Error('图谱标签集合无效。');
  return { sha256: await sha256Bytes(source), space, dims: [...volume.dims],
    affine_mm: Array.from({ length: 4 }, (_, i) => volume.affine.slice(i * 4, i * 4 + 4)), region_ids: regionIds };
}

export function cacheKey(identity, signature) {
  if (!signaturePattern.test(identity?.sha256 || '') || !signaturePattern.test(signature || '') || identity.space !== 'MNI152') throw Error('分析缓存身份无效。');
  return `${identity.sha256}|MNI152|${signature}`;
}

/** Validate an imported/cached result against the parsed atlas, not its filename. */
export function validateAnalysisResult(result, identity, expectedSignature = null) {
  const bad = message => { throw Error('分析结果不匹配：' + message); };
  if (!isObject(result) || result.schema_version !== 1 || result.kind !== '3d-brain-custom-analysis') bad('文件类型或版本不支持。');
  if (!isObject(result.input) || result.input.sha256 !== identity.sha256 || result.input.space !== 'MNI152' || identity.space !== 'MNI152') bad('图谱指纹或空间不同。');
  if (!sameNumbers(result.input.dims, identity.dims, 0)) bad('图谱尺寸不同。');
  const actualAffine = result.input.affine_mm?.flat(), expectedAffine = identity.affine_mm?.flat();
  if (!sameNumbers(actualAffine, expectedAffine)) bad('图谱空间矩阵不同。');
  const ids = numericIds(identity.region_ids), declared = result.input.region_ids;
  if (!Array.isArray(declared) || new Set(declared).size !== declared.length || !sameNumbers(numericIds(declared), ids, 0)) bad('脑区标签不同。');
  const profile = result.profile;
  if (!isObject(profile) || !signaturePattern.test(profile.signature || '') || expectedSignature && profile.signature !== expectedSignature) bad('数据库或分析参数版本不同。');
  const analysis = result.functional?.analysis, regions = result.functional?.regions;
  const atlas = result.network?.atlases?.volume, references = result.network?.references;
  if (!isObject(analysis) || !Number.isFinite(analysis.alpha) || analysis.alpha <= 0 || analysis.alpha >= 1 ||
      !Number.isSafeInteger(analysis.background_studies) || analysis.background_studies < 2 || !isObject(regions) || !isObject(atlas?.regions)) bad('功能或网络数据缺失。');
  for(const field of ['alpha','background_studies','min_term_studies','tested_concepts'])if(profile[field]!==analysis[field])bad('分析参数与版本记录不一致。');
  if(!Number.isSafeInteger(analysis.tested_concepts)||analysis.tested_concepts<1||analysis.tested_concepts>1024||!Number.isSafeInteger(analysis.min_term_studies)||analysis.min_term_studies<1)bad('概念筛选参数无效。');
  const keys = ids.map(id => `label:${id}`);
  if (Object.keys(regions).length !== keys.length || Object.keys(atlas.regions).length !== keys.length) bad('分区数量不同。');
  const schemes = new Map();
  const declaredSchemeKeys = isObject(references) ? Object.keys(references) : [];
  for (const requiredId of REQUIRED_SCHEME_IDS) {
    if (!declaredSchemeKeys.includes(requiredId)) bad('Yeo网络定义缺失。');
  }
  for (const scheme of declaredSchemeKeys) {
    const definitions = references?.[scheme]?.networks;
    const expectedCount = NETWORK_SCHEME_BY_ID[scheme]?.count ?? null;
    if (!Array.isArray(definitions) || !definitions.length || definitions.length > 255) {
      bad(`网络定义缺失：${scheme}。`);
    }
    if (expectedCount !== null && definitions.length !== expectedCount) {
      bad(`网络定义数量不符：${scheme}。`);
    }
    const count = definitions.length;
    const known = new Set(definitions.map(row => String(row.id)));
    if (known.size !== count || Array.from({length:count},(_,i)=>String(i+1)).some(id=>!known.has(id))) bad('网络编号无效或重复。');
    schemes.set(scheme, known);
  }
  let rankingCount=0;
  for (let index = 0; index < ids.length; index++) {
    const key = keys[index], id = ids[index], region = regions[key], network = atlas.regions[key];
    if (!isObject(region) || region.label_id !== id || !isObject(network) || network.label_id !== id) bad('分区ID不一致。');
    if (!Number.isSafeInteger(region.roi_studies) || region.roi_studies < 0 || region.roi_studies > analysis.background_studies || !Array.isArray(region.rankings) || region.rankings.length > 1024) bad('研究计数或功能排名无效。');
    if(!['ok','no_roi_studies','no_unselected_studies'].includes(region.status))bad('分区估计状态无效。');
    if ((region.roi_studies === 0 || region.roi_studies === analysis.background_studies) && region.rankings.length) bad('没有比较组的分区带有功能排名。');
    if(region.status==='ok'&&region.rankings.length!==analysis.tested_concepts||region.status!=='ok'&&region.rankings.length)bad('功能排名数量与估计状态不同。');
    rankingCount+=region.rankings.length;
    const terms = new Set();
    for (const row of region.rankings) {
      if (!isObject(row) || typeof row.concept_id !== 'string' || !row.concept_id || terms.has(row.concept_id) || typeof row.concept_name !== 'string') bad('概念ID或名称无效。');
      terms.add(row.concept_id);
      for (const field of ['z_association_raw', 'q_association_bh', 'q_fisher_bh']) if (!Number.isFinite(row[field])) bad('统计值无效。');
      for (const field of ['q_association_bh', 'q_fisher_bh']) if (row[field] < 0 || row[field] > 1) bad('校正值超出范围。');
      if (!Number.isSafeInteger(row.roi_term_studies) || row.roi_term_studies < 0 || row.roi_term_studies > region.roi_studies) bad('功能支持计数无效。');
      for(const field of ['roi_nonterm_studies','background_term_studies','background_nonterm_studies','total_term_studies'])if(!Number.isSafeInteger(row[field])||row[field]<0)bad('四格计数无效。');
      if(row.roi_term_studies+row.roi_nonterm_studies!==region.roi_studies||row.background_term_studies+row.background_nonterm_studies!==analysis.background_studies-region.roi_studies||row.roi_term_studies+row.background_term_studies!==row.total_term_studies)bad('四格计数与研究总数不同。');
      for(const field of ['p_association_raw','p_fisher_two_sided','q_association_atlas_bh','q_fisher_atlas_bh'])if(row[field]!==undefined&&(!Number.isFinite(row[field])||row[field]<0||row[field]>1))bad('统计概率值无效。');
      if (row.supporting_examples !== undefined && (!Array.isArray(row.supporting_examples) || row.supporting_examples.length > 3)) bad('文献示例数量无效。');
      for (const example of row.supporting_examples || []) {
        if (!isObject(example) || ['study_id', 'title', 'authors', 'publication', 'url', 'url_type'].some(field => typeof example[field] !== 'string') ||
            !Array.isArray(example.source_labels) || example.source_labels.some(label => typeof label !== 'string')) bad('文献示例格式无效。');
      }
    }
    if (!Array.isArray(network.center) || network.center.length !== 3 || network.center.some(n => !Number.isFinite(n)) ||
        !Number.isFinite(network.total_measure) || network.total_measure <= 0) bad('脑区中心或体积无效。');
    for (const [scheme, known] of schemes) {
      const distribution = network.networks?.[scheme], overlaps = distribution?.overlaps;
      if (!Array.isArray(overlaps) || overlaps.length > known.size || !Number.isFinite(distribution.uncovered_fraction) || distribution.uncovered_fraction < 0 || distribution.uncovered_fraction > 1 + 1e-8) bad('覆盖数据无效。');
      const seen = new Set(); let sum = distribution.uncovered_fraction;
      for (const row of overlaps) {
        const id = String(row.id);
        if (!known.has(id) || seen.has(id) || !Number.isFinite(row.fraction) || row.fraction <= 0 || row.fraction > 1 + 1e-8) bad('网络ID或覆盖比例无效。');
        seen.add(id); sum += row.fraction;
      }
      if (Math.abs(sum - 1) > 1e-6) bad('网络比例没有保留完整脑区分母。');
    }
  }
  if(analysis.atlas_wide_tests!==rankingCount)bad('全图检验数量不同。');
  return result;
}

function database() {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) { reject(Error('当前浏览器不支持本机分析缓存。')); return; }
    const request = indexedDB.open('3d-brain-custom-analysis-v1', 1);
    request.onupgradeneeded = () => { const store = request.result.createObjectStore('results', { keyPath: 'key' }); store.createIndex('inputKey', 'inputKey'); };
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error || Error('无法打开分析缓存。'));
  });
}

export const browserAnalysisCache = {
  async get(identity, signature = null) {
    const db = await database();
    try {
      return await new Promise((resolve, reject) => {
        const store = db.transaction('results', 'readonly').objectStore('results');
        const request = signature ? store.get(cacheKey(identity, signature)) : store.index('inputKey').getAll(`${identity.sha256}|${identity.space}`);
        request.onsuccess = () => { const entries = signature ? [request.result].filter(Boolean) : request.result; resolve(entries.sort((a, b) => b.savedAt.localeCompare(a.savedAt))[0]?.result || null); };
        request.onerror = () => reject(request.error || Error('无法读取分析缓存。'));
      });
    } finally { db.close(); }
  },
  async put(identity, result) {
    const db = await database();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction('results', 'readwrite');
        tx.objectStore('results').put({ key: cacheKey(identity, result.profile.signature), inputKey: `${identity.sha256}|${identity.space}`, savedAt: new Date().toISOString(), result });
        tx.oncomplete = resolve; tx.onabort = tx.onerror = () => reject(tx.error || Error('无法写入分析缓存。'));
      });
    } finally { db.close(); }
  },
};

export async function createAnalysisBundle({ bytes, name, labelsCSV, result, volume }) {
  const identity = await atlasIdentity(bytes, volume, 'MNI152'); validateAnalysisResult(result, identity);
  const source = bytesOf(bytes), atlasFile = source[0] === 31 && source[1] === 139 ? 'atlas.nii.gz' : 'atlas.nii';
  const labels = strToU8(labelsCSV || ''), analysis = strToU8(JSON.stringify(result));
  if (labels.length > ANALYSIS_LIMITS.names || analysis.length > ANALYSIS_LIMITS.result) throw Error('名称表或分析结果超过保存包限制。');
  const files = { [atlasFile]: source, 'labels.csv': labels, 'analysis.json': analysis };
  const hashes = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([key, value]) => [key, await sha256Bytes(value)])));
  const manifest = { schema_version: 1, kind: '3d-brain-analysis-bundle', mode: 'volume', space: 'MNI152',
    input_name: String(name || 'atlas.nii').slice(0, 512), atlas_file: atlasFile,
    labels_file: 'labels.csv', analysis_file: 'analysis.json', profile_signature: result.profile.signature, sha256: hashes };
  files['manifest.json'] = strToU8(JSON.stringify(manifest));
  return zipSync(files, { level: 3 });
}

export async function readAnalysisBundle(value) {
  const bytes = bytesOf(value); if (!bytes?.length || bytes.length > ANALYSIS_LIMITS.archive) throw Error('保存包为空或超过320 MiB。');
  const fileLimit = name => name === 'manifest.json' ? ANALYSIS_LIMITS.manifest : name === 'analysis.json' ? ANALYSIS_LIMITS.result : name === 'labels.csv' ? ANALYSIS_LIMITS.names : ANALYSIS_LIMITS.atlas;
  const seen = new Set(); let total = 0;
  const files = unzipSync(bytes, { filter(file) {
    const limit = fileLimit(file.name);
    if (!knownFiles.has(file.name) || seen.has(file.name) || !Number.isSafeInteger(file.originalSize) || file.originalSize < 0 || file.originalSize > limit || !Number.isSafeInteger(file.size) || file.size < 0 || file.size > bytes.length || file.compression === 0 && file.size !== file.originalSize) throw Error('保存包含不支持、重复或超限文件。');
    seen.add(file.name); total += file.originalSize;
    if (total > ANALYSIS_LIMITS.atlas + ANALYSIS_LIMITS.result + ANALYSIS_LIMITS.names + ANALYSIS_LIMITS.manifest) throw Error('保存包解压后过大。');
    return true;
  } });
  if (Object.entries(files).some(([name, data]) => data.length > fileLimit(name)) ||
      Object.values(files).reduce((sum, data) => sum + data.length, 0) > ANALYSIS_LIMITS.atlas + ANALYSIS_LIMITS.result + ANALYSIS_LIMITS.names + ANALYSIS_LIMITS.manifest) throw Error('保存包解压后过大。');
  if (!files['manifest.json']) throw Error('保存包缺少清单。');
  const manifest = JSON.parse(strFromU8(files['manifest.json']));
  if (manifest.schema_version !== 1 || manifest.kind !== '3d-brain-analysis-bundle' || manifest.mode !== 'volume' || manifest.space !== 'MNI152' || !['atlas.nii', 'atlas.nii.gz'].includes(manifest.atlas_file) || manifest.labels_file !== 'labels.csv' || manifest.analysis_file !== 'analysis.json' || !isObject(manifest.sha256) || !signaturePattern.test(manifest.profile_signature || '')) throw Error('保存包类型或版本不支持。');
  const required = [manifest.atlas_file, 'labels.csv', 'analysis.json'];
  if (seen.size !== 4 || required.some(name => !files[name]) || Object.keys(manifest.sha256).length !== 3) throw Error('保存包文件不完整。');
  for (const name of required) if (!signaturePattern.test(manifest.sha256[name] || '') || await sha256Bytes(files[name]) !== manifest.sha256[name]) throw Error('保存包校验失败：' + name);
  const volume = await parseNifti(files[manifest.atlas_file], manifest.input_name || manifest.atlas_file);
  const identity = await atlasIdentity(files[manifest.atlas_file], volume, 'MNI152');
  const result = validateAnalysisResult(JSON.parse(strFromU8(files['analysis.json'])), identity, manifest.profile_signature);
  return { bytes: files[manifest.atlas_file], name: String(manifest.input_name || manifest.atlas_file), labelsCSV: strFromU8(files['labels.csv']), volume, identity, result };
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(abortError()); return; }
    const timer = setTimeout(done, ms);
    const abort = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); reject(abortError()); };
    function done() { signal?.removeEventListener('abort', abort); resolve(); }
    signal?.addEventListener('abort', abort, { once: true });
  });
}

export function createAnalysisClient(service, { fetcher = globalThis.fetch, location = globalThis.location } = {}) {
  const local = location?.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
  if (!local || !service || typeof service.token !== 'string' || !/^[A-Za-z0-9_-]{16,256}$/.test(service.token) || service.base && service.base !== location.origin) return null;
  const endpoint = path => { if (!/^\/api\/[A-Za-z0-9_/?=&.%:+-]+$/.test(path)) throw Error('本地分析接口路径无效。'); return path; };
  async function request(path, options = {}) {
    const response = await fetcher(endpoint(path), { ...options, headers: { ...options.headers, 'X-Brain-Token': service.token } });
    const text = await response.text(); if (text.length > ANALYSIS_LIMITS.result) throw Error('分析服务返回的数据过大。');
    let data; try { data = JSON.parse(text); } catch { throw Error('本地分析服务返回了无法读取的结果。'); }
    if (!response.ok && response.status !== 202) throw Error(data.error?.message || data.error || data.message || '本地分析请求失败。');
    return { response, data };
  }
  return {
    async profile(signal) {
      const deadline = Date.now() + 120000;
      while (Date.now() < deadline) {
        const { response, data } = await request('/api/profile', { signal });
        const profile = data.profile || data;
        if (response.status !== 202 && signaturePattern.test(profile.signature || '')) return profile;
        await wait(500, signal);
      }
      throw Error('本地分析服务准备超时，可稍后重试。');
    },
    async submit(record, signal) {
      const query = new URLSearchParams({ filename: record.name, space: record.identity.space });
      const { data } = await request('/api/jobs?' + query, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: record.bytes, signal });
      if (!/^[A-Za-z0-9_-]{8,128}$/.test(data.job_id || '')) throw Error('本地分析任务编号无效。');
      return data;
    },
    async job(id, signal) { return (await request('/api/jobs/' + id, { signal })).data; },
    async result(path, signal) {
      if (!/^\/api\/results\/[a-f0-9]{64}$/.test(path || '')) throw Error('本地分析结果路径无效。');
      return (await request(path, { signal })).data;
    },
    async cancel(id) { return (await request('/api/jobs/' + id, { method: 'DELETE', signal: AbortSignal.timeout(5000) })).data; },
  };
}

/** One active atlas job; stale work cannot change a later imported dataset. */
export function createCustomAnalysisController({ client, cache = browserAnalysisCache, onChange = () => {}, getActiveVolume }) {
  let record = null, generation = 0, abort = null;
  const current = (r, version) => record === r && generation === version && getActiveVolume() === r.volume;
  function changed(r) { if (record === r) onChange(snapshot()); }
  function snapshot() { return record ? { status: record.status, message: record.message, progress: record.progress, space: record.identity?.space || record.space,
    source: record.resultSource || '', hasResult: Boolean(record.result), sha256: record.identity?.sha256 || null, profileSignature: record.result?.profile.signature || null } : { status: 'none', hasResult: false }; }
  function cancel(status = 'cancelled') {
    generation++; abort?.abort(); abort = null;
    if (record?.jobId && client) client.cancel(record.jobId).catch(() => {});
    if (record && !record.result && record.status !== 'none') { record.status = status; record.message = status === 'cancelled' ? '计算已停止，可稍后重试。' : ''; changed(record); }
  }
  function reset() { cancel('none'); record = null; onChange(snapshot()); }
  async function complete(r, result, source, version) {
    validateAnalysisResult(result, r.identity);
    if (!current(r, version)) return;
    r.result = result; r.resultSource = source; r.status = 'complete';
    r.message = source === 'bundle' ? '已载入保存结果，无需重新计算。' : source === 'cache' ? '已载入本机缓存，无需重新计算。' : source==='snapshot'?'已载入保存快照；未核对当前分析版本。':'功能关联与网络覆盖已完成。';
    r.progress = null; r.jobId = null; changed(r);
    try { await cache.put(r.identity, result); }
    catch { if (current(r, version)) { r.message += ' 浏览器缓存未写入，仍可导出保存包。'; changed(r); } }
  }
  async function run(r, version, existing = null) {
    try {
      r.identity = await atlasIdentity(r.bytes, r.volume, existing ? 'MNI152' : r.space);
      if (!current(r, version)) return;
      if (existing) { await complete(r, validateAnalysisResult(existing, r.identity), 'bundle', version); return; }
      if(r.identity.space!=='MNI152'){
        let remembered=null;
        if(r.allowStoredSpace)try{remembered=await cache.get({...r.identity,space:'MNI152'},null);}catch{}
        if(!current(r,version))return;
        if(remembered)try{validateAnalysisResult(remembered,{...r.identity,space:'MNI152'});}catch{remembered=null;}
        if(!remembered){r.status='space-required';r.message='请选择MNI152空间后自动分析；其他空间可继续查看模型。';changed(r);return;}
        // An exact-byte cache remembers the user's earlier MNI declaration.
        r.identity={...r.identity,space:'MNI152'};r.space='MNI152';
      }
      let profile = null, serviceError = null;
      const isBrowserWorker = client?.mode === 'browser-worker';
      if (client) {
        r.status = 'preparing';
        r.message = isBrowserWorker ? '正在核对云端分析索引与本机缓存…' : '正在准备本机分析服务并核对缓存…';
        changed(r);
        try { profile = await client.profile(abort.signal); }
        catch (error) { if (error.name === 'AbortError') throw error; serviceError = error; }
      }
      if (!current(r, version)) return;
      const candidateIdentity = { ...r.identity, space: 'MNI152' };
      let saved = null;
      if (r.identity.space === 'MNI152' || r.allowStoredSpace) try { saved = await cache.get(candidateIdentity, profile?.signature || null); } catch { /* Export remains available if browser storage is disabled. */ }
      if (!current(r, version)) return;
      if (saved) {
        try { validateAnalysisResult(saved, candidateIdentity, profile?.signature || null); }
        catch { saved = null; }
        if (saved) { r.identity = candidateIdentity; r.space = 'MNI152'; await complete(r, saved, profile?'cache':'snapshot', version); return; }
      }
      if (r.identity.space !== 'MNI152') { r.status = 'space-required'; r.message = '请选择MNI152空间后自动分析；其他空间可继续查看模型。'; changed(r); return; }
      if (!client || serviceError) { r.status = 'unavailable'; r.message = serviceError?.message || '自动计算需联网访问在线版或启动本地分析服务；已保存的分析包仍可直接载入。'; changed(r); return; }
      if (typeof client.analyze === 'function') {
        r.status = 'running'; r.message = '正在按需准备云端分析索引…'; r.progress = null; changed(r);
        const result = await client.analyze(r, {
          signal: abort.signal,
          onProgress: progress => {
            if (!current(r, version)) return;
            r.status = 'running';
            r.progress = progress || null;
            r.message = progress?.message || '正在浏览器本地分析图谱…';
            changed(r);
          },
        });
        if (!current(r, version)) return;
        validateAnalysisResult(result, r.identity, profile.signature);
        await complete(r, result, 'computed', version);
        return;
      }
      r.status = 'queued'; r.message = '正在提交本机分析任务…'; changed(r);
      // Keep the submission response alive after a UI cancellation: it contains
      // the server job ID needed to cancel work accepted just before that click.
      const submitted = await client.submit(r, AbortSignal.timeout(120000));
      if (!current(r, version)) { client.cancel(submitted.job_id).catch(() => {}); return; }
      r.jobId = submitted.job_id;
      while (current(r, version)) {
        const job = await client.job(r.jobId, abort.signal);
        if (!current(r, version)) return;
        if (job.status === 'complete') {
          const result = await client.result(job.result_url || `/api/results/${job.cache_key}`, abort.signal);
          validateAnalysisResult(result, r.identity, profile.signature);
          await complete(r, result, job.cached || submitted.cached ? 'cache' : 'computed', version); return;
        }
        if (job.status === 'error') throw Error(job.error?.message || job.error || '本机分析未完成，可重试。');
        if (job.status === 'cancelled') { r.status = 'cancelled'; r.message = '计算已停止，可稍后重试。'; changed(r); return; }
        r.status = job.status === 'queued' ? 'queued' : 'running'; r.progress = job.progress || null;
        r.message = job.progress?.message || (r.status === 'queued' ? '等待本机分析…' : '正在分析图谱…'); changed(r);
        await wait(650, abort.signal);
      }
    } catch (error) {
      if (!current(r, version) || error.name === 'AbortError') return;
      r.status = 'error'; r.message = error.message || String(error); r.progress = null; r.jobId = null; changed(r);
    }
  }
  function attach({ volume, bytes, name, space = 'unknown', result = null, allowStoredSpace = true }) {
    reset(); const version = ++generation; abort = new AbortController();
    record = { volume, bytes: bytesOf(bytes), name, space, allowStoredSpace, status: 'preparing', message: '正在校验图谱指纹…', progress: null, result: null };
    changed(record); void run(record, version, result); return snapshot();
  }
  return { attach, cancel, reset, get state() { return snapshot(); },
    context(volume) {
      if (!record || record.volume !== volume) return {};
      return { customResult: record.result, analysisStatus: record.status,
        analysisMessage: record.message, analysisSpace: record.identity?.space || record.space };
    },
    retry(space = record?.space) { if (!record) return; const previous = record; attach({ volume: previous.volume, bytes: previous.bytes, name: previous.name, space, allowStoredSpace: space === 'MNI152' }); },
    async bundle(labelsCSV) { if (!record?.result) throw Error('请等待分析完成后保存。'); return createAnalysisBundle({ ...record, labelsCSV }); },
  };
}
