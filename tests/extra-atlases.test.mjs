import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { parseNifti } from '../src/volume.js';
import { buildRegionCatalog, searchRegionCatalog } from '../src/region-catalog.js';
import { getRegionAnalysis, coveredNetworks, positiveAssociations } from '../src/region-analysis.js';
import { buildFunctionIndex } from '../src/function-heatmap.js';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

const NEW_ATLASES = [
  { id: 'aal3', expectedRegions: 166, sampleQuery: '蓝斑', expectDeep: true },
  { id: 'brainnetome246', expectedRegions: 246, sampleQuery: '杏仁核', expectDeep: true },
  { id: 'brodmann', expectedRegions: 78, sampleQuery: '布洛卡', expectDeep: false },
  { id: 'schaefer200', expectedRegions: 200, sampleQuery: '默认网络', expectDeep: false },
  { id: 'desikan-killiany', expectedRegions: 83, sampleQuery: '内嗅皮层', expectDeep: true },
  { id: 'destrieux2009', expectedRegions: 148, sampleQuery: '梭状回', expectDeep: false },
];

for (const spec of NEW_ATLASES) {
  test(`built-in atlas ${spec.id} passes NIfTI, SHA-256, bilingual search and Yeo coverage checks`, async () => {
    const dir = resolve('public/atlases', spec.id);
    const manifestBytes = await readFile(resolve(dir, 'atlas.json'));
    const manifest = JSON.parse(manifestBytes.toString('utf8'));
    assert.equal(manifest.id, spec.id);
    assert.equal(manifest.space, 'MNI152NLin6Asym');
    assert.equal(manifest.labels.length, spec.expectedRegions);

    const layer = manifest.layers[0];
    const niiBytes = await readFile(resolve(dir, layer.file));
    assert.equal(sha256(niiBytes), layer.sha256);

    const volume = await parseNifti(niiBytes, layer.file);
    assert.equal(volume.regions.length, spec.expectedRegions);
    assert.equal(volume.hasDeclaredCoordinates, true);

    const labelMap = new Map(manifest.labels.map(row => [row.id, {
      name: row.source_name,
      nameZh: row.name_zh,
      nameEn: row.name_en,
      aliases: row.aliases,
      relatedTerms: row.related_terms,
      hemisphere: row.hemisphere,
      color: row.color,
    }]));
    const deepCount = manifest.labels.filter(row => ['subcortex', 'subcortical', 'brainstem'].includes(row.group)).length;
    assert.equal(deepCount > 0, spec.expectDeep);

    const catalog = buildRegionCatalog(volume.regions, labelMap, { atlasName: manifest.name });
    const hits = searchRegionCatalog(catalog, spec.sampleQuery);
    assert.ok(hits.length > 0, `Expected search hits for "${spec.sampleQuery}" in ${spec.id}`);

    const analysisManifest = JSON.parse(await readFile(resolve(dir, 'analysis-manifest.json'), 'utf8'));
    assert.equal(analysisManifest.validation_passed, true);
    assert.equal(analysisManifest.atlas_sha256, sha256(manifestBytes));
    assert.match(analysisManifest.functional_sha256 || '', /^[0-9a-f]{64}$/);

    const funcBytes = await readFile(resolve(dir, 'functional-associations.json'));
    assert.ok(funcBytes.byteLength < 25 * 1024 * 1024, `${spec.id} functional-associations.json must stay under 25 MiB Cloudflare Pages limit`);
    assert.equal(sha256(funcBytes), analysisManifest.functional_sha256);
    const funcData = JSON.parse(funcBytes.toString('utf8'));
    assert.equal(funcData.analysis.database, 'NeuroStore');
    assert.equal(funcData.analysis.database_version, '2026-11');
    assert.equal(funcData.analysis.background_studies, 17977);
    assert.equal(funcData.analysis.tested_concepts, 41);
    assert.equal(Object.keys(funcData.regions).length, spec.expectedRegions);

    let totalRows = 0;
    for (const label of manifest.labels) {
      const reg = funcData.regions[`label:${label.id}`];
      assert.ok(reg, `Missing functional region label:${label.id} in ${spec.id}`);
      assert.equal(reg.label_id, label.id);
      assert.ok(['ok', 'no_roi_studies', 'no_unselected_studies'].includes(reg.status));
      totalRows += reg.rankings.length;
      if (reg.status === 'ok') {
        assert.equal(reg.rankings.length, 41);
        for (const row of reg.rankings) {
          assert.equal(row.roi_term_studies + row.roi_nonterm_studies, reg.roi_studies);
          assert.equal(row.background_term_studies + row.background_nonterm_studies, 17977 - reg.roi_studies);
          assert.equal(row.roi_term_studies + row.background_term_studies, row.total_term_studies);
          assert.ok(Number.isFinite(row.z_association_raw));
          assert.ok(row.q_association_bh >= 0 && row.q_association_bh <= 1);
          assert.ok(row.q_fisher_bh >= 0 && row.q_fisher_bh <= 1);
        }
      }
    }
    assert.equal(totalRows, funcData.analysis.atlas_wide_tests);

    const netBytes = await readFile(resolve(dir, 'network-overlap.json'));
    assert.equal(sha256(netBytes), analysisManifest.network_sha256);
    const netData = JSON.parse(netBytes.toString('utf8'));
    assert.equal(Object.keys(netData.atlases.volume.regions).length, spec.expectedRegions);

    const modelFor = region => getRegionAnalysis({
      mode: 'volume',
      source: 'atlas',
      labelId: region.id,
      canonicalName: labelMap.get(region.id)?.name || '',
      atlasResults: { functional: funcData, network: netData },
    }, null, null);

    const fnIndex = buildFunctionIndex(volume.regions, modelFor);
    assert.equal(fnIndex.concepts.length, 41);
    const positiveConcepts = fnIndex.concepts.filter(c => c.hits > 0);
    assert.ok(positiveConcepts.length >= 20, `Expected >=20 concepts with significant hits in ${spec.id}, got ${positiveConcepts.length}`);

    const firstId = manifest.labels[0].id;
    const model = modelFor(volume.regions.find(r => r.id === firstId));
    assert.equal(model.builtin, true);
    assert.ok(model.functional);
    assert.ok(Array.isArray(positiveAssociations(model.functional.rankings)));
    assert.ok(model.network);
    const yeo7 = coveredNetworks(model.network, netData.references.yeo7, 'yeo7');
    const sum7 = yeo7.reduce((acc, r) => acc + r.fraction, model.network.networks.yeo7.uncovered_fraction);
    assert.ok(Math.abs(sum7 - 1) < 1e-6);
  });
}
