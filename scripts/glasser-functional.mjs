import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { parseNifti } from '../src/volume.js';
import { benjaminiHochberg, parseNeurostoreIndex, parseNeurostoreBib, parseYeoReferenceNifti, runBrowserAnalysis } from '../src/browser-analysis-core.js';

const dir = (process.argv[3] || 'public/atlases/glasser360').replace(/\/?$/, '/');
const decoder = 'public/analysis/decoder/';
const readJson = async path => JSON.parse(await readFile(path, 'utf8'));
const hash = data => createHash('sha256').update(data).digest('hex');
const manifest = await readJson(decoder+'manifest.json');
const raw = {};
for (const key of ['index','bib','yeo7','yeo17']) {
  const spec = manifest.files[key];
  const bytes = await readFile(decoder+spec.file);
  if (hash(bytes) !== spec.sha256) throw Error('Decoder checksum mismatch for '+key);
  raw[key] = gunzipSync(bytes);
}
const index = parseNeurostoreIndex(raw.index);
const atlas = await readJson(dir+'atlas.json');
const layer = atlas.layers[0];
const volume = await parseNifti(await readFile(dir+layer.file));
const result = await runBrowserAnalysis({
  manifest, volume, index, identity:{region_ids:layer.label_ids, sha256:layer.sha256},
  bib:parseNeurostoreBib(JSON.parse(raw.bib), index.studyCount),
  yeo7:parseYeoReferenceNifti(raw.yeo7), yeo17:parseYeoReferenceNifti(raw.yeo17),
});
const network = await readJson(dir+'network-overlap.json');
const payload = {schema_version:1, completed_at_beijing:result.completed_at_beijing, atlas:network.atlas, ...result.functional};
payload.analysis.corpus_identity = manifest.profile.corpus_identity;
// Use the frozen release's log-gamma summation and near-tie handling for
// Fisher probabilities. Browser recurrence rounding can exceed 1e-12.
const regions = Object.values(payload.regions);
const rows = regions.flatMap(r=>r.rankings);
const tables = rows.map(r=>[r.roi_term_studies,r.roi_nonterm_studies,r.background_term_studies,r.background_nonterm_studies]);
const fisher = JSON.parse(execFileSync(process.argv[2] || 'python',['scripts/prepare-glasser360.py','--fisher'],{
  input:JSON.stringify(tables),encoding:'utf8',maxBuffer:4*1024**2,
}));
const atlasQ = benjaminiHochberg(fisher);
const alpha = payload.analysis.alpha;
rows.forEach((row,i)=>{
  row.p_fisher_two_sided = fisher[i];
  row.q_fisher_atlas_bh = atlasQ[i];
  row.positive_q_below_alpha_atlas_both_tests = row.positive_association && row.q_association_atlas_bh<alpha && atlasQ[i]<alpha;
});
for (const region of regions) {
  const q = benjaminiHochberg(region.rankings.map(r=>r.p_fisher_two_sided));
  region.rankings.forEach((r,i)=>{
    r.q_fisher_bh = q[i];
    r.positive_q_below_alpha_both_tests = r.positive_association && r.q_association_bh<alpha && q[i]<alpha;
  });
}
for (const label of atlas.labels) {
  const region = payload.regions['label:'+label.id];
  Object.assign(region,{source_name:label.source_name, layer:label.layer, coordinate_space:atlas.space});
}
let json = JSON.stringify(payload);
if (Buffer.byteLength(json) >= 24*1024**2) {
  for (const r of Object.values(payload.regions)) for (const row of r.rankings) {
    if (!row.positive_q_below_alpha_both_tests && row.rank > 5) row.supporting_examples = [];
  }
  json = JSON.stringify(payload);
}
if (Buffer.byteLength(json) >= 25*1024**2) throw Error('Functional asset exceeds delivery limit');
await writeFile(dir+'functional-associations.json',json);
const analysis = await readJson(dir+'analysis-manifest.json');
analysis.functional_sha256 = hash(json);
analysis.association_tables = payload.analysis.atlas_wide_tests;
await writeFile(dir+'analysis-manifest.json',JSON.stringify(analysis));

