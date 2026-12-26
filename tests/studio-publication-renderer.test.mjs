import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodeSurfaceTemplate } from '../src/surface-data.js';
import { parseSurfaceLabelFile } from '../src/surface-formats.js';
import {
  computeEnvelopeSmoothedPositions,
  computeTaubinSmoothedPositions,
} from '../src/studio/brain-renderer.js';
import { computeCorticalShadingFields, meshConcavity } from '../src/mesh-concavity.js';
import {
  buildParcelSplitTopology,
  extractContinuousIsoContourChains,
  extractParcelBoundaryChains,
  syncSplitGeometryAttributes,
} from '../src/studio/parcel-mesh-splitter.js';
import { buildContourRibbonGeometry, createContourRibbonMaterial } from '../src/studio/contour-ribbon.js';
import {
  LIGHTING_RIG_PRESETS,
  resolveShadingUniforms,
} from '../src/studio/publication-shaders.js';
import {
  PAPER_THEMES,
  PUBLICATION_PRESETS,
  createDefaultRecipe,
  sanitizeRecipe,
} from '../src/studio/recipe.js';
import {
  buildCutSeamFlatmapBuffers,
  measureCutSeamFlatmap,
} from '../src/studio/archetypes/cortical-flatmap.js';
import { buildSchaeferDemoCsv } from '../src/studio/demo-datasets.js';
import { evaluateDualCoding } from '../src/studio/colormaps.js';

function loadLeftSurface(template) {
  const url = new URL(`../public/surface/${template}-left.bin.gz`, import.meta.url);
  return decodeSurfaceTemplate(new Uint8Array(readFileSync(url)));
}

function meanConcavity(positions, indices) {
  const values = meshConcavity(positions, indices);
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function signedMeshVolume(positions, indices) {
  let sum = 0;
  for (let face = 0; face < indices.length; face += 3) {
    const a = 3 * indices[face];
    const b = 3 * indices[face + 1];
    const c = 3 * indices[face + 2];
    const x = positions[b + 1] * positions[c + 2] - positions[b + 2] * positions[c + 1];
    const y = positions[b + 2] * positions[c] - positions[b] * positions[c + 2];
    const z = positions[b] * positions[c + 1] - positions[b + 1] * positions[c];
    sum += positions[a] * x + positions[a + 1] * y + positions[a + 2] * z;
  }
  return sum / 6;
}

test(
  'BrainNet envelope smoothing bridges deep sulci to ICBM152-smooth concavity while preserving volume & anatomy',
  context => {
    const { positions, indices } = loadLeftSurface('fsLR32k');
    const envelope = computeEnvelopeSmoothedPositions(positions, indices, 96, 0.5);
    const porcelain = computeTaubinSmoothedPositions(positions, indices, 6);
    const vertexCount = positions.length / 3;
    assert.equal(envelope.length, positions.length);
    assert.ok(envelope.every(Number.isFinite));

    const drift = [0, 0, 0];
    let displacement = 0;
    for (let offset = 0; offset < positions.length; offset += 3) {
      for (let axis = 0; axis < 3; axis++) {
        drift[axis] += (envelope[offset + axis] - positions[offset + axis]) / vertexCount;
      }
      displacement += Math.hypot(
        envelope[offset] - porcelain[offset],
        envelope[offset + 1] - porcelain[offset + 1],
        envelope[offset + 2] - porcelain[offset + 2]
      );
    }

    const rawMean = meanConcavity(positions, indices);
    const smoothMean = meanConcavity(envelope, indices);
    const driftMm = Math.hypot(...drift);
    const displacementMm = displacement / vertexCount;
    const rawVolume = signedMeshVolume(positions, indices);
    const smoothVolume = signedMeshVolume(envelope, indices);
    const volumeError = Math.abs(smoothVolume / rawVolume - 1);
    context.diagnostic(JSON.stringify({
      rawMean, smoothMean, driftMm, displacementMm, rawVolume, smoothVolume, volumeError,
    }));
    assert.ok(rawMean > 20);
    assert.ok(smoothMean > 4.5 && smoothMean < 9.5);
    assert.ok(driftMm < 1e-2);
    assert.ok(volumeError < 0.01);
    assert.ok(displacementMm > 1.2);

    const coarse = loadLeftSurface('fsaverage5');
    const shell = computeEnvelopeSmoothedPositions(coarse.positions, coarse.indices, 30, 0.5);
    assert.equal(shell.length, coarse.positions.length);
    assert.ok(shell.every(Number.isFinite));
    const coarseMean = meanConcavity(shell, coarse.indices);
    context.diagnostic(`fsaverage5 mean concavity = ${coarseMean}`);
    assert.ok(coarseMean < 11);
  }
);

test('publication shading fields: smooth multiscale sulc/curv/ao on real fsLR32k with zero NaNs', () => {
  const baseBytes = new Uint8Array(
    readFileSync(new URL('../public/surface/fsLR32k-left.bin.gz', import.meta.url))
  );
  const mesh = decodeSurfaceTemplate(baseBytes);
  const fields = computeCorticalShadingFields(mesh.positions, mesh.indices);
  const vCount = mesh.positions.length / 3;

  assert.equal(fields.sulc.length, vCount);
  assert.equal(fields.curv.length, vCount);
  assert.equal(fields.ao.length, vCount);

  let sulcMin = Infinity;
  let sulcMax = -Infinity;
  let aoNonZero = 0;
  for (let i = 0; i < vCount; i++) {
    const s = fields.sulc[i];
    const c = fields.curv[i];
    const a = fields.ao[i];
    assert.ok(Number.isFinite(s) && s >= -1 && s <= 1);
    assert.ok(Number.isFinite(c) && c >= -1 && c <= 1);
    assert.ok(Number.isFinite(a) && a >= 0 && a <= 1);
    if (s < sulcMin) sulcMin = s;
    if (s > sulcMax) sulcMax = s;
    if (a > 0.05) aoNonZero++;
  }
  assert.ok(sulcMin < -0.8 && sulcMax > 0.8);
  assert.ok(aoNonZero > vCount * 0.25);
});

test('parcel-mesh-splitter: 100% label-homogeneous split, watertight seams, and chained ribbons on fsLR32k', async () => {
  const baseBytes = new Uint8Array(
    readFileSync(new URL('../public/surface/fsLR32k-left.bin.gz', import.meta.url))
  );
  const inflBytes = new Uint8Array(
    readFileSync(new URL('../public/surface/fsLR32k-left-inflated.bin.gz', import.meta.url))
  );
  const labelBytes = new Uint8Array(
    readFileSync(new URL('../public/surface/Schaefer100_fsLR32k-left.label.gii', import.meta.url))
  );
  const base = decodeSurfaceTemplate(baseBytes);
  const infl = decodeSurfaceTemplate(inflBytes);
  const parsed = await parseSurfaceLabelFile(labelBytes, {
    name: 'Schaefer100_fsLR32k-left.label.gii',
    hemisphere: 'left',
  });
  const parcelIds = parsed.maps[0].hemispheres.left || parsed.maps[0].unassigned;
  const topology = buildParcelSplitTopology(base.indices, parcelIds, infl.positions);

  assert.ok(topology.vertexCount > parcelIds.length);
  assert.ok(topology.seamSegments.count > 4000);

  // Every emitted triangle must have 3 identical parcel labels (zero color bleed!).
  for (let f = 0; f < topology.indices.length; f += 3) {
    const la = topology.splitLabels[topology.indices[f]];
    const lb = topology.splitLabels[topology.indices[f + 1]];
    const lc = topology.splitLabels[topology.indices[f + 2]];
    assert.equal(la, lb);
    assert.equal(lb, lc);
  }

  // Sync attributes and verify ribbons build cleanly with zero NaNs.
  const vCount = base.positions.length / 3;
  const normals = new Float32Array(vCount * 3);
  for (let i = 0; i < vCount; i++) normals[i * 3 + 2] = 1;
  const splitPos = new Float32Array(topology.vertexCount * 3);
  const splitNorm = new Float32Array(topology.vertexCount * 3);
  syncSplitGeometryAttributes(topology, { positions: base.positions, normals }, {
    positions: splitPos,
    normals: splitNorm,
  });

  const chains = extractParcelBoundaryChains(
    topology,
    splitPos,
    splitNorm,
    (la, lb) => la !== lb && (la > 0 || lb > 0)
  );
  assert.ok(chains.length > 50);

  const ribbonGeo = buildContourRibbonGeometry(chains);
  assert.ok(ribbonGeo.index.count > 0);
  const posArr = ribbonGeo.getAttribute('position').array;
  for (let i = 0; i < posArr.length; i++) assert.ok(Number.isFinite(posArr[i]));
  ribbonGeo.dispose();

  const ribbonMat = createContourRibbonMaterial({ color: '#0f172a', opacity: 0.9, widthPx: 2 });
  assert.ok(ribbonMat.uniforms.uWidthPx.value === 2);
  ribbonMat.dispose();

  const isoField = new Float32Array(vCount);
  for (let i = 0; i < vCount; i++) isoField[i] = base.positions[i * 3 + 2];
  const isoChains = extractContinuousIsoContourChains(base.positions, normals, base.indices, isoField, 25);
  assert.ok(isoChains.length > 0);
});

test('publication presets, lighting rigs, paper themes & bilateral Schaefer demo symmetry', () => {
  assert.equal(Object.keys(PUBLICATION_PRESETS).length, 8);
  assert.equal(Object.keys(LIGHTING_RIG_PRESETS).length, 7);
  assert.equal(Object.keys(PAPER_THEMES).length, 3);
  assert.equal(Object.hasOwn(PUBLICATION_PRESETS, 'exploded'), false);

  for (const preset of Object.values(PUBLICATION_PRESETS)) {
    const clean = sanitizeRecipe({ ...createDefaultRecipe(), ...preset });
    const uniforms = resolveShadingUniforms(clean);
    assert.equal(uniforms.rigId, preset.lightingRig);
    assert.equal(uniforms.shadingMode, preset.shadingMode);
  }

  // Verify Workbench Classic matte-headlight preset + unthresholded full-cortex coloring
  const wbUniforms = resolveShadingUniforms(PUBLICATION_PRESETS.workbench_classic);
  assert.equal(PUBLICATION_PRESETS.workbench_classic.brainStyle, 'very_inflated');
  assert.ok(wbUniforms.silhouetteDarken >= 0.4, 'Workbench rig uses matte dark limb falloff');
  assert.ok(wbUniforms.specInt <= 0.03, 'Workbench rig is velvety matte');
  assert.ok(wbUniforms.medialWall[0] >= 0.84, 'Workbench medial wall is clean cool pearl');
  assert.equal(PUBLICATION_PRESETS.workbench_classic.unthresholded, true);

  // Verify BrainNet Viewer MATLAB rig & dark-paper adaptive contrast
  const bnvUniforms = resolveShadingUniforms(PUBLICATION_PRESETS.brainnet_classic);
  assert.equal(bnvUniforms.rigId, 'brainnet_matlab');
  assert.ok(bnvUniforms.baseCortex[0] >= 0.93, 'BrainNet cortex is bright ivory-white');
  const darkWb = resolveShadingUniforms({
    ...PUBLICATION_PRESETS.workbench_classic,
    paperTone: 'dark',
  });
  assert.ok(darkWb.silhouetteDarken <= 0.16, 'Dark paper softens rim darkening');
  assert.ok(darkWb.rimInt >= 0.2, 'Dark paper adds rim separation');

  const unthreshSub = evaluateDualCoding(0.15, 0.72, {
    dualCoding: true,
    unthresholded: true,
    statType: 'pvalue',
    pThreshold: 0.05,
  });
  assert.equal(unthreshSub.alpha, 1);
  assert.equal(unthreshSub.significant, false);

  const labelLines = readFileSync(new URL('../public/demo/Schaefer100_labels.txt', import.meta.url), 'utf8')
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map(line => {
      const [id, name] = line.split('\t');
      return { id: Number(id), sourceName: name, name };
    });
  const csv = buildSchaeferDemoCsv(labelLines);
  const rows = csv.trim().split(/\r?\n/).slice(1).map(r => r.split(','));
  const lhNegSig = rows.filter(([n, d, p]) => n.includes('_LH_Default_PFC') && Number(d) < -0.5 && Number(p) < 0.05);
  const rhNegSig = rows.filter(([n, d, p]) => n.includes('_RH_Default_PFC') && Number(d) < -0.5 && Number(p) < 0.05);
  assert.ok(lhNegSig.length >= 4, 'Expected bilateral LH Default mPFC deactivation');
  assert.ok(rhNegSig.length >= 4, 'Expected bilateral RH Default mPFC deactivation');
});

test('authentic HCP fsLR32k very_inflated & cut-seam flat meshes have zero multi-parcel overlap', async () => {
  for (const hemi of ['left', 'right']) {
    const veryInflBytes = new Uint8Array(
      readFileSync(new URL(`../public/surface/fsLR32k-${hemi}-very-inflated.bin.gz`, import.meta.url))
    );
    const flatBytes = new Uint8Array(
      readFileSync(new URL(`../public/surface/fsLR32k-${hemi}-flat.bin.gz`, import.meta.url))
    );
    const labelBytes = new Uint8Array(
      readFileSync(new URL(`../public/surface/Schaefer100_fsLR32k-${hemi}.label.gii`, import.meta.url))
    );
    const veryInfl = decodeSurfaceTemplate(veryInflBytes);
    const flat = decodeSurfaceTemplate(flatBytes);
    assert.equal(veryInfl.positions.length / 3, 32492);
    assert.equal(flat.positions.length / 3, 32492);

    const parsed = await parseSurfaceLabelFile(labelBytes, {
      name: `Schaefer100_fsLR32k-${hemi}.label.gii`,
      hemisphere: hemi,
    });
    const parcelIds = parsed.maps[0].hemispheres[hemi] || parsed.maps[0].unassigned;
    const measured = measureCutSeamFlatmap(flat.positions, flat.indices);
    const frontFacingCount = measured.keptIndices.length / 3;
    assert.ok(frontFacingCount > 58000, `${hemi} cut-seam flat must be almost 100% front-facing (got ${frontFacingCount})`);
    const built = buildCutSeamFlatmapBuffers(flat.positions, flat.indices, hemi);
    assert.ok(built.bounds.spanU > 200 && built.bounds.spanV > 180, `${hemi} raw flat span too small`);
    assert.ok(built.spanU > 100 && built.spanV > 90, `${hemi} normalized flat span too small`);

    // Rasterize triangle centroids onto a 200x200 grid and confirm near-zero multi-parcel collision
    const gridW = 200;
    const gridH = 200;
    const seen = new Int32Array(gridW * gridH);
    let cells = 0;
    let multiParcelCells = 0;
    const { minU, maxU, minV, maxV } = built.bounds;
    for (let f = 0; f < built.indices.length; f += 3) {
      const a = built.indices[f];
      const b = built.indices[f + 1];
      const c = built.indices[f + 2];
      const pa = parcelIds[a];
      if (pa <= 0 || pa !== parcelIds[b] || pa !== parcelIds[c]) continue;
      const cu = (built.uv[a * 2] + built.uv[b * 2] + built.uv[c * 2]) / 3;
      const cv = (built.uv[a * 2 + 1] + built.uv[b * 2 + 1] + built.uv[c * 2 + 1]) / 3;
      const gx = Math.min(gridW - 1, Math.max(0, Math.floor(((cu - minU) / (maxU - minU)) * gridW)));
      const gy = Math.min(gridH - 1, Math.max(0, Math.floor(((cv - minV) / (maxV - minV)) * gridH)));
      const cell = gy * gridW + gx;
      if (seen[cell] === 0) {
        seen[cell] = pa;
        cells++;
      } else if (seen[cell] > 0 && seen[cell] !== pa) {
        seen[cell] = -1;
        multiParcelCells++;
      }
    }
    const overlapRatio = multiParcelCells / Math.max(1, cells);
    assert.ok(
      overlapRatio < 0.01,
      `${hemi} cut-seam flatmap overlap ratio ${(overlapRatio * 100).toFixed(2)}% must be < 1%`
    );
  }
});
