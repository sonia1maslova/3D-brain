/** Compare real app sampling with SimpleITK on preselected physical RAS points. */
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import { composeLayeredVolume, parseNifti, voxelToWorld } from '../src/volume.js';
import { sampleCoordinateLabels } from '../src/coordinate-search.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const report = resolve(root, '.cache/verify_report');
const readJson = async path => JSON.parse(await readFile(path, 'utf8'));
const truth = await readJson(resolve(report, 'coord_ground_truth.json'));

async function labelMetadata(atlas) {
  if (atlas === 'schaefer100') {
    const file = resolve(root, 'public/demo/Schaefer100_labels.txt');
    const lines = (await readFile(file, 'utf8')).trim().split(/\r?\n/);
    return new Map(lines.map(line => {
      const [id, name] = line.trim().split(/\s+/);
      const hemisphere = name.includes('_LH_') ? 'left' : 'right';
      return [Number(id), { name, hemisphere }];
    }));
  }
  const data = await readJson(resolve(root, 'public/atlases', atlas, 'atlas.json'));
  return new Map(data.labels.map(label => [
    label.id, { name: label.name_en, hemisphere: label.hemisphere },
  ]));
}

async function verify(atlas, { files, samples }) {
  const layers = await Promise.all(files.map(async file =>
    parseNifti(await readFile(resolve(root, file)), file)
  ));
  const volume = composeLayeredVolume(atlas, layers);
  const labels = await labelMetadata(atlas);
  const mismatches = [];
  const landmarks = [];
  let indexErrors = 0;
  let labelErrors = 0;
  let signErrors = 0;

  for (const sample of samples) {
    const actual = sampleCoordinateLabels(volume, sample.point);
    const indexOk = isDeepStrictEqual(actual?.voxel, sample.voxel);
    const layerIds = layers.map(layer => sampleCoordinateLabels(layer, sample.point)?.id ?? 0);
    const idsOk = isDeepStrictEqual(actual?.ids, sample.ids)
      && isDeepStrictEqual(layerIds, sample.layer_ids)
      && actual?.id === (sample.ids.at(-1) ?? null);
    let sideOk = true;
    if (sample.kind === 'landmark' && actual) {
      const side = sample.name.split(' ')[0].toLowerCase();
      const world = voxelToWorld(volume, actual.voxel);
      // Some anatomical probes fall in background. Check their physical hemisphere
      // even when there is no parcel whose hemisphere can be checked.
      if (side !== 'midline') {
        const sign = side === 'left' ? -1 : 1;
        sideOk = Math.sign(sample.point[0]) === sign && Math.sign(world[0]) === sign
          && actual.ids.every(id => [side, 'midline', 'bilateral'].includes(
            labels.get(id)?.hemisphere
          ));
      }
      landmarks.push({
        name: sample.name, point: sample.point, voxel: actual.voxel, ids: actual.ids,
        voxelCenterX: world[0], sideOk,
        labelSides: actual.ids.map(id => labels.get(id)?.hemisphere),
        sampledNames: actual.ids.map(id => labels.get(id)?.name),
      });
    }
    if (!indexOk) indexErrors++;
    if (!idsOk) labelErrors++;
    if (!sideOk) signErrors++;
    if (!indexOk || !idsOk || !sideOk) mismatches.push({ sample, actual, layerIds, sideOk });
  }
  const total = samples.length;
  return {
    total, indexErrors, labelErrors, signErrors, mismatches, landmarks,
    exactPercent: 100 * (total - mismatches.length) / total,
  };
}

const audit = {
  seed: truth.seed, total: 0, mismatches: 0, atlases: {},
  scope: 'Probe names describe the requested coordinates. Actual labels are in sampledNames.',
};
for (const [atlas, probes] of Object.entries(truth.atlases)) {
  const result = await verify(atlas, probes);
  audit.atlases[atlas] = result;
  audit.total += result.total;
  audit.mismatches += result.mismatches.length;
  console.log(atlas, result.total, result.exactPercent.toFixed(3) + '%');
}
audit.exactPercent = 100 * (audit.total - audit.mismatches) / audit.total;
await writeFile(resolve(report, 'audit_js_coords.json'), JSON.stringify(audit, null, 2));
console.log(audit.total, 'points,', audit.mismatches, 'mismatches');
assert.equal(Object.keys(audit.atlases).length, 11);
assert.equal(audit.total, 9 * 226 + 2 * 223);
assert.equal(audit.mismatches, 0);
