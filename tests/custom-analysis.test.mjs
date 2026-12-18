import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, unzipSync, strToU8 } from 'fflate';
import { encodeNifti, parseNifti } from '../src/volume.js';
import { atlasIdentity, cacheKey, validateAnalysisResult, createAnalysisBundle, readAnalysisBundle,
  createAnalysisClient, createCustomAnalysisController, ANALYSIS_LIMITS } from '../src/custom-analysis.js';
import { getRegionAnalysis } from '../src/region-analysis.js';

// Small synthetic labels exercise identity and state handling, never real function evidence.
async function fixture(offset = 0) {
  const bytes = encodeNifti({ dims: [3, 2, 1], data: new Int32Array([0, 5, 5, -2, 0, -2]),
    affine: [2,0,0,-4 + offset, 0,2,0,-10, 0,0,2,5, 0,0,0,1] });
  const volume = await parseNifti(bytes, 'synthetic.nii');
  const identity = await atlasIdentity(bytes, volume, 'MNI152');
  const profile = { signature: 'a'.repeat(64), alpha: .05, min_term_studies: 1, tested_concepts: 1, background_studies: 100, database_version: 'test-fixture' };
  const region = label_id => ({ label_id, status: 'ok', roi_studies: 20,
    rankings: [{ concept_id: 'synthetic', concept_name: 'synthetic concept', name_zh: '合成测试概念',
      z_association_raw: 2, q_association_bh: .02, q_fisher_bh: .03,
      roi_term_studies: 5, roi_nonterm_studies: 15, background_term_studies: 10, background_nonterm_studies: 70,
      total_term_studies: 15, supporting_examples: [] }] });
  const distribution = { overlaps: [{ id: 1, fraction: .6 }, { id: 2, fraction: .2 }], uncovered_fraction: .2 };
  const network = label_id => ({ label_id, center: [offset, 0, 0], total_measure: 16,
    networks: { yeo7: structuredClone(distribution), yeo17: structuredClone(distribution) } });
  const result = { schema_version: 1, kind: '3d-brain-custom-analysis', input: structuredClone(identity), profile,
    functional: { analysis: { ...profile, atlas_wide_tests: 2 }, regions: { 'label:-2': region(-2), 'label:5': region(5) } },
    network: { references: Object.fromEntries([7, 17].map(n => ['yeo' + n, { name: 'Yeo ' + n, networks: Array.from({ length: n }, (_, i) => ({ id: i + 1, name_en: 'Network ' + (i + 1), name_zh: '网络 ' + (i + 1), color: '#4682b4' })) }])),
      atlases: { volume: { regions: { 'label:-2': network(-2), 'label:5': network(5) } } } } };
  return { bytes, volume, identity, result, profile, name: 'synthetic atlas.nii' };
}
const until = async condition => { const end = Date.now() + 3000; while (!condition()) { if (Date.now() > end) throw Error('Test state timeout'); await new Promise(resolve => setTimeout(resolve, 5)); } };

test('starting the demo can query analysis context before any volume is loaded', async () => {
  let active;
  const contexts = [];
  const controller = createCustomAnalysisController({
    client: null,
    cache: { get: async () => null, put: async () => {} },
    getActiveVolume: () => active,
    onChange: () => contexts.push(controller.context(active)),
  });
  assert.deepEqual(controller.context(active), {});
  controller.reset();
  assert.deepEqual(contexts, [{}]);

  const f = await fixture();
  active = f.volume;
  controller.attach({ ...f, space: 'MNI152' });
  await until(() => controller.state.status === 'complete');
  assert.equal(controller.context(active).customResult, f.result);
  assert.deepEqual(controller.context(undefined), {});
  controller.reset();
  assert.deepEqual(controller.context(active), {});
});

test('custom result identity uses raw bytes, parsed signed IDs, dimensions and millimetre affine', async () => {
  const f = await fixture(); assert.deepEqual(f.identity.region_ids, [-2, 5]);
  assert.equal(validateAnalysisResult(f.result, f.identity), f.result);
  for (const change of [r => { r.input.sha256 = 'b'.repeat(64); }, r => { r.input.dims[0]++; },
    r => { r.input.affine_mm[0][3] += 1; }, r => { r.input.region_ids = [-2, 6]; }]) {
    const result = structuredClone(f.result); change(result); assert.throws(() => validateAnalysisResult(result, f.identity), /不匹配/);
  }
  assert.notEqual((await fixture(1)).identity.sha256, f.identity.sha256);
});

test('analysis versions, ranking cardinality and actual four-cell totals cannot silently disagree', async () => {
  const f = await fixture();
  for (const change of [r => { r.profile.alpha = .01; }, r => { r.functional.analysis.atlas_wide_tests = 1; },
    r => { r.functional.regions['label:5'].rankings = []; }, r => { r.functional.regions['label:5'].rankings[0].roi_nonterm_studies++; },
    r => { r.functional.regions['label:5'].rankings[0].q_fisher_bh = NaN; }, r => { r.functional.regions['label:5'].roi_studies = 0; }]) {
    const result = structuredClone(f.result); change(result); assert.throws(() => validateAnalysisResult(result, f.identity));
  }
  assert.throws(() => validateAnalysisResult(f.result, f.identity, 'c'.repeat(64)), /版本/);
  assert.notEqual(cacheKey(f.identity, 'a'.repeat(64)), cacheKey(f.identity, 'b'.repeat(64)));
});

test('custom network definitions, strictly positive rows and the unassigned denominator are validated', async () => {
  const f = await fixture();
  for (const change of [r => { r.network.references.yeo7.networks[0].id = 20; },
    r => { r.network.atlases.volume.regions['label:5'].networks.yeo7.overlaps[0].fraction = 0; },
    r => { r.network.atlases.volume.regions['label:5'].networks.yeo7.uncovered_fraction = 0; }]) {
    const result = structuredClone(f.result); change(result); assert.throws(() => validateAnalysisResult(result, f.identity));
  }

  // Extended NCT schemes (e.g. DU15NET 15 networks, Shen 8) are validated with equal rigor, while legacy 2-scheme bundles remain accepted.
  const ext = structuredClone(f.result);
  ext.network.references.du15 = {
    name: 'DU15NET',
    networks: Array.from({ length: 15 }, (_, i) => ({ id: i + 1, name_en: 'DU ' + (i + 1), name_zh: 'DU ' + (i + 1), color: '#aa467d' })),
  };
  ext.network.references.shen8 = {
    name: 'Shen 8',
    networks: Array.from({ length: 8 }, (_, i) => ({ id: i + 1, name_en: 'Shen ' + (i + 1), name_zh: 'Shen ' + (i + 1), color: '#0d9488' })),
  };
  for (const key of ['label:-2', 'label:5']) {
    ext.network.atlases.volume.regions[key].networks.du15 = { overlaps: [{ id: 15, fraction: 0.7 }], uncovered_fraction: 0.3 };
    ext.network.atlases.volume.regions[key].networks.shen8 = { overlaps: [{ id: 8, fraction: 0.8 }], uncovered_fraction: 0.2 };
  }
  assert.equal(validateAnalysisResult(ext, f.identity), ext);

  const badDuCount = structuredClone(ext);
  badDuCount.network.references.du15.networks.push({ id: 16, name_en: 'NONE', name_zh: 'NONE', color: '#000000' });
  assert.throws(() => validateAnalysisResult(badDuCount, f.identity), /网络定义数量不符/);

  const badShenSum = structuredClone(ext);
  badShenSum.network.atlases.volume.regions['label:5'].networks.shen8.uncovered_fraction = 0.5;
  assert.throws(() => validateAnalysisResult(badShenSum, f.identity), /完整脑区分母/);
});

test('a portable bundle round-trips the actual atlas, names, translations and results without a service', async () => {
  const f = await fixture(), labelsCSV = 'id,name,name_zh,name_en,aliases\n5,actual_code,测试脑区,Test region,alias one|别名\n';
  const bytes = await createAnalysisBundle({ ...f, labelsCSV }); const loaded = await readAnalysisBundle(bytes);
  assert.equal(loaded.identity.sha256, f.identity.sha256); assert.deepEqual([...loaded.volume.data], [...f.volume.data]);
  assert.equal(loaded.labelsCSV, labelsCSV); assert.deepEqual(loaded.result, f.result); assert.deepEqual(loaded.bytes, f.bytes);
});

test('a bundle rejects changed atlas bytes and unsupported or traversal members', async () => {
  const f = await fixture(), packed = await createAnalysisBundle({ ...f, labelsCSV: '' });
  const files = unzipSync(packed); files['atlas.nii'][360] ^= 1;
  await assert.rejects(readAnalysisBundle(zipSync(files)), /校验失败/);
  for (const name of ['../outside.txt', '/absolute.txt', 'extra.txt']) {
    const original = unzipSync(packed); original[name] = strToU8('test');
    await assert.rejects(readAnalysisBundle(zipSync(original)), /不支持/);
  }
});

test('duplicate ZIP member names and advertised decompression bombs are rejected before extraction', async () => {
  const f = await fixture(), packed = await createAnalysisBundle({ ...f, labelsCSV: 'test' });
  const files = unzipSync(packed); files['copies.csv'] = strToU8('duplicate');
  const duplicated = zipSync(files), from = strToU8('copies.csv'), to = strToU8('labels.csv'); let replacements = 0;
  for (let i = 0; i <= duplicated.length - from.length; i++) {
    if (from.every((v, j) => duplicated[i + j] === v)) { duplicated.set(to, i); replacements++; }
  }
  assert.equal(replacements, 2); await assert.rejects(readAnalysisBundle(duplicated), /重复/);
  const bomb = packed.slice(), view = new DataView(bomb.buffer); let altered = false;
  for (let i = 0; i < bomb.length - 46; i++) if (view.getUint32(i, true) === 0x02014b50) {
    const n = view.getUint16(i + 28, true), name = new TextDecoder().decode(bomb.subarray(i + 46, i + 46 + n));
    if (name === 'labels.csv') { view.setUint32(i + 24, ANALYSIS_LIMITS.names + 1, true); altered = true; break; }
  }
  assert.ok(altered); await assert.rejects(readAnalysisBundle(bomb), /超限/);
});

test('automatic computation only uses the injected same-origin loopback service', async () => {
  const token = 'a'.repeat(32), local = new URL('http://127.0.0.1:8765/');
  assert.equal(createAnalysisClient({ token }, { location: new URL('file:///D:/app.html') }), null);
  assert.equal(createAnalysisClient({ token }, { location: new URL('https://example.org/') }), null);
  assert.equal(createAnalysisClient({ token, base: 'http://other-host/' }, { location: local }), null);
  let requested;
  const client = createAnalysisClient({ token, base: '' }, { location: local, fetcher: async (url, options) => {
    requested = { url, options }; return new Response(JSON.stringify({ job_id: 'job_12345678', status: 'queued' }), { status: 202 });
  } });
  const f = await fixture(); await client.submit({ ...f, identity: f.identity }, undefined);
  assert.match(requested.url, /filename=synthetic\+atlas.nii/); assert.equal(requested.options.headers['X-Brain-Token'], token);
  await assert.rejects(client.result('https://example.org/result'), /路径无效/);
});

test('stored ZIP entries cannot understate their actual expanded size', async () => {
  const f = await fixture(), packed = await createAnalysisBundle({ ...f, labelsCSV: 'some labels' });
  const bytes = zipSync(unzipSync(packed), { level: 0 }), view = new DataView(bytes.buffer); let altered = false;
  for (let i = 0; i < bytes.length - 46; i++) if (view.getUint32(i, true) === 0x02014b50) {
    const n = view.getUint16(i + 28, true), name = new TextDecoder().decode(bytes.subarray(i + 46, i + 46 + n));
    if (name === 'labels.csv') { view.setUint32(i + 24, 1, true); altered = true; break; }
  }
  assert.ok(altered); await assert.rejects(readAnalysisBundle(bytes), /超限文件/);
});

test('malformed supporting examples are rejected before opening the details card', async () => {
  const f = await fixture();
  for (const example of [null, 'not a paper', { study_id: 'x', title: 'test', url: 5 }]) {
    const result = structuredClone(f.result); result.functional.regions['label:5'].rankings[0].supporting_examples = [example];
    assert.throws(() => validateAnalysisResult(result, f.identity), /文献示例格式/);
  }
});

test('unconfirmed space never submits work or restores a cache when explicitly set to display only', async () => {
  const f = await fixture(); let profiles = 0, queries = 0, submissions = 0, active = f.volume;
  const client = { profile: async () => { profiles++; return f.profile; }, submit: async () => { submissions++; } };
  const cache = { get: async () => { queries++; return f.result; }, put: async () => {} };
  const controller = createCustomAnalysisController({ client, cache, getActiveVolume: () => active });
  controller.attach({ ...f, result:null, space: 'unknown', allowStoredSpace: false });
  await until(() => controller.state.status === 'space-required');
  assert.equal(profiles, 0); assert.equal(queries, 0); assert.equal(submissions, 0); controller.reset();
});

test('an exact current-profile cache skips all job submission and preserves its parameter identity', async () => {
  const f = await fixture(); let submissions = 0, key;
  const controller = createCustomAnalysisController({ getActiveVolume: () => f.volume,
    client: { profile: async () => f.profile, submit: async () => { submissions++; } },
    cache: { get: async (identity, signature) => { key = cacheKey(identity, signature); return f.result; }, put: async () => {} } });
  controller.attach({ ...f, result:null, space: 'MNI152' }); await until(() => controller.state.status === 'complete');
  assert.equal(submissions, 0); assert.equal(key, cacheKey(f.identity, f.profile.signature)); assert.equal(controller.state.source, 'cache'); controller.reset();
});

test('offline cache loading is labelled a saved snapshot rather than a verified-current version', async () => {
  const f = await fixture();
  const controller = createCustomAnalysisController({ getActiveVolume: () => f.volume, client: null,
    cache: { get: async () => f.result, put: async () => {} } });
  controller.attach({ ...f, result:null, space: 'MNI152' }); await until(() => controller.state.status === 'complete');
  assert.equal(controller.state.source, 'snapshot'); assert.match(controller.state.message, /未核对当前分析版本/); controller.reset();
});

test('a late old job cannot overwrite a new atlas or its status even when the server ignores abort', async () => {
  const old = await fixture(), next = await fixture(2); let active = old.volume, releaseOld, cancelled = [];
  const profile = old.profile;
  const client = { profile: async () => profile,
    submit: async record => ({ job_id: record.name === 'old.nii' ? 'old_job_1234' : 'new_job_1234' }),
    job: async id => id === 'old_job_1234' ? new Promise(resolve => { releaseOld = resolve; }) : { status: 'complete', result_url: '/api/results/' + '2'.repeat(64) },
    result: async path => path.endsWith('2'.repeat(64)) ? next.result : old.result,
    cancel: async id => { cancelled.push(id); } };
  const controller = createCustomAnalysisController({ client, cache: { get: async () => null, put: async () => {} }, getActiveVolume: () => active });
  controller.attach({ ...old, result:null, name: 'old.nii', space: 'MNI152' }); await until(() => Boolean(releaseOld));
  active = next.volume; controller.attach({ ...next, result:null, name: 'new.nii', space: 'MNI152' }); await until(() => controller.state.status === 'complete');
  releaseOld({ status: 'complete', result_url: '/api/results/' + '1'.repeat(64) }); await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(controller.state.sha256, next.identity.sha256); assert.equal(controller.context(active).customResult, next.result);
  assert.ok(cancelled.includes('old_job_1234')); controller.reset();
});

test('cancelling during POST still receives the task ID and cancels accepted server work', async () => {
  const f = await fixture(); let releaseSubmit, submitSignal; const cancelled = [];
  const client = createAnalysisClient({ token: 'a'.repeat(32), base: '' }, {
    location: new URL('http://127.0.0.1:8765/'),
    fetcher: async (url, options) => {
      if (url === '/api/profile') return Response.json(f.profile);
      if (url.startsWith('/api/jobs?')) {
        submitSignal = options.signal;
        return new Promise((resolve, reject) => {
          options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
          releaseSubmit = () => resolve(Response.json({ job_id: 'late_job_1234', status: 'queued' }, { status: 202 }));
        });
      }
      if (options.method === 'DELETE') { cancelled.push(url); return Response.json({ status: 'cancelled' }); }
      throw Error('A cancelled submission must never start polling');
    },
  });
  const controller = createCustomAnalysisController({ client, getActiveVolume: () => f.volume,
    cache: { get: async () => null, put: async () => {} } });
  controller.attach({ ...f, result: null, space: 'MNI152' }); await until(() => Boolean(releaseSubmit));
  controller.cancel(); assert.equal(controller.state.status, 'cancelled');
  assert.equal(submitSignal.aborted, false);
  releaseSubmit(); await until(() => cancelled.length === 1);
  assert.deepEqual(cancelled, ['/api/jobs/late_job_1234']);
  assert.equal(controller.state.status, 'cancelled'); assert.equal(controller.state.hasResult, false);
  controller.reset();
});

test('custom cards use the validated dataset statistics and never apply volume results to surface data', async () => {
  const f = await fixture();
  const model = getRegionAnalysis({ mode: 'volume', source: 'user', labelId: 5, customResult: f.result }, { analysis: { background_studies: 999 } }, {});
  assert.equal(model.functional, f.result.functional.regions['label:5']); assert.equal(model.analysis.background_studies, 100); assert.equal(model.centerLabel, 'MNI中心 mm');
  assert.equal(getRegionAnalysis({ mode: 'surface', source: 'user', labelId: 5, customResult: f.result }, {}, {}).functional, null);
});
