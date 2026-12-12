import test from 'node:test';
import { readFileSync } from 'node:fs';
import { parseXML } from '../src/surface-format-xml.js';
import { createVectorEditor } from '../src/studio/vector-editor.js';
import { crc32 } from 'node:zlib';
import assert from 'node:assert/strict';

import {
  applyCvdRgb,
  buildThreeStopCustomColormap,
  clampPThreshold,
  P_THRESHOLD_MIN,
  P_THRESHOLD_MAX,
  colormapCssGradient,
  colormapSvgStops,
  sanitizeCustomColormap,
  computeColorbarTicks,
  evaluateDualCoding,
  formatTickNumber,
  normalizeEffectValue,
  sampleColormap,
} from '../src/studio/colormaps.js';
import {
  BRAIN_STYLES,
  createDefaultEditState,
  createDefaultRecipe,
  dataMismatch,
  fingerprintData,
  reconcileStyleAndMaterial,
  stripIllegalXmlChars,
  embedPngPhysDpi,
  embedRecipeInPng,
  MAX_ANNOTATIONS,
  extractRecipeFromPng,
  extractRecipeFromSvg,
  sanitizeRecipe,
} from '../src/studio/recipe.js';
import {
  inferPLabelType,
  inferTableColumns,
  mapTableToParcels,
  normalizeParcelKey,
  parseDelimitedTable,
} from '../src/studio/csv-mapper.js';
import { parseContinuousNifti, projectVolumeToSurface } from '../src/studio/volume-project.js';
import { buildSyntheticMniStatVolume } from '../src/studio/demo-datasets.js';
import {
  buildSignificanceContours,
  createCorticalMeshes,
  computeMidlineSeparationShifts,
  computeTaubinSmoothedPositions,
  resolveViewSpecs,
  StudioBrainRenderer,
} from '../src/studio/brain-renderer.js';
import {
  buildHybridSvg,
  computeJournalLayout,
  layoutAnnotationsForView,
  parseStudioSvg,
  pickVisibleView,
  exportViewDimensions,
} from '../src/studio/svg-composer.js';

import {
  AI_PROVIDER_PRESETS,
  buildCompactStudioContext,
  buildCustomizerMessages,
  callOpenAiCompatibleApi,
  clearAiConfig,
  createAiUndoRecord,
  recipeBeforeAiChange,
  estimateTokenCount,
  formatLegendForLatex,
  loadAiConfig,
  parseAiResponseJson,
  saveAiConfig,
  undoStudioChange,
  validateAndApplyAiPatch,
} from '../src/studio/ai-customizer.js';
import * as THREE from 'three';

function makeTestNifti1({
  dims = [3, 3, 3],
  rank = 3,
  tDim = 1,
  qformCode = 1,
  sformCode = 0,
  qfac = -1,
  quatern = [0, 0, 0],
  qoffset = [0, 0, 10],
  sclSlope = 0,
  sclInter = 10,
  voxels = null,
} = {}) {
  const count = dims[0] * dims[1] * dims[2] * Math.max(1, tDim);
  const voxOffset = 352;
  const buf = new ArrayBuffer(voxOffset + count * 4);
  const view = new DataView(buf);
  view.setInt32(0, 348, true); // sizeof_hdr
  view.setInt16(40, rank, true);
  view.setInt16(42, dims[0], true);
  view.setInt16(44, dims[1], true);
  view.setInt16(46, dims[2], true);
  view.setInt16(48, tDim, true);
  view.setInt16(70, 16, true); // FLOAT32
  view.setInt16(72, 32, true); // bitpix
  view.setFloat32(76, qfac, true); // pixdim[0]
  view.setFloat32(80, 2, true); // dx
  view.setFloat32(84, 2, true); // dy
  view.setFloat32(88, 2, true); // dz
  view.setFloat32(108, voxOffset, true);
  view.setFloat32(112, sclSlope, true);
  view.setFloat32(116, sclInter, true);
  view.setUint8(123, 2); // mm units
  view.setInt16(252, qformCode, true);
  view.setInt16(254, sformCode, true);
  view.setFloat32(256, quatern[0], true);
  view.setFloat32(260, quatern[1], true);
  view.setFloat32(264, quatern[2], true);
  view.setFloat32(268, qoffset[0], true);
  view.setFloat32(272, qoffset[1], true);
  view.setFloat32(276, qoffset[2], true);
  // NIfTI-1 magic "n+1\0" at byte 344
  const bytes = new Uint8Array(buf);
  bytes[344] = 110;
  bytes[345] = 43;
  bytes[346] = 49;
  bytes[347] = 0;

  for (let i = 0; i < count; i++) {
    const val = voxels ? voxels[i] : 7;
    view.setFloat32(voxOffset + i * 4, val, true);
  }
  return bytes;
}

test('colormaps: diverging zero-lock, Unicode minus formatting, and CVD simulation', () => {
  assert.equal(normalizeEffectValue(0, { vmin: -1, vmax: 3, zeroLock: true }), 0.5);
  assert.equal(normalizeEffectValue(3, { vmin: -1, vmax: 3, zeroLock: true }), 1.0);
  assert.equal(normalizeEffectValue(-1, { vmin: -1, vmax: 3, zeroLock: true }), 0.0);

  const ticks = computeColorbarTicks(-1, 2, { zeroLock: true });
  assert.equal(ticks[2].value, 0);
  assert.equal(formatTickNumber(-0.5), '\u22120.5');
  assert.equal(formatTickNumber(0), '0');

  const [r, g, b] = sampleColormap('rdbu', 0.9, 'none');
  const [dr, dg, db] = applyCvdRgb(r, g, b, 'deuteranopia');
  assert.ok(r > b);
  assert.ok(dr >= 0 && dr <= 1 && dg >= 0 && dg <= 1 && db >= 0 && db <= 1);
});

test('dual-coding: missing/invalid p-values NEVER return significant, strict < threshold', () => {
  const sig = evaluateDualCoding(0.7, 0.01, { dualCoding: true, statType: 'pvalue', pThreshold: 0.05 });
  assert.equal(sig.significant, true);
  assert.equal(sig.alpha, 1);

  const exactEdge = evaluateDualCoding(0.7, 0.05, { dualCoding: true, statType: 'pvalue', pThreshold: 0.05 });
  assert.equal(exactEdge.significant, false);

  // P0 regression: NaN, negative, and >1 p-values must never silently mark significant
  const nanP = evaluateDualCoding(0.8, NaN, { dualCoding: true, statType: 'pvalue', pThreshold: 0.05 });
  assert.equal(nanP.significant, false);
  assert.equal(nanP.alpha, 0);

  const negP = evaluateDualCoding(0.8, -1, { dualCoding: true, statType: 'pvalue', pThreshold: 0.05 });
  assert.equal(negP.significant, false);
  assert.equal(negP.alpha, 0);

  const highP = evaluateDualCoding(0.8, 1.5, { dualCoding: true, statType: 'pvalue', pThreshold: 0.05 });
  assert.equal(highP.significant, false);
  assert.equal(highP.alpha, 0);
});

test('recipe PNG round-trip and malformed iTXt termination safety', () => {
  const minimalPng = Uint8Array.from([
    137, 80, 78, 71, 13, 10, 26, 10,
    0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137,
    0, 0, 0, 10, 73, 68, 65, 84, 120, 156, 99, 0, 1, 0, 0, 5, 0, 1, 13, 10, 45, 180,
    0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
  ]);
  const recipe = sanitizeRecipe({
    ...createDefaultRecipe(),
    title: '审稿返修图 Fig 2',
    colormap: 'vik',
    inflation: 0.68,
    pThreshold: 0.01,
    annotations: [
      { id: 'a1', viewId: 'lh-lat', label: 'L · dlPFC', hemi: 'left', vertexIndex: 42, normX: 0.3, normY: 0.4 },
    ],
  });

  const embedded = embedRecipeInPng(minimalPng, recipe);
  const extracted = extractRecipeFromPng(embedded);
  assert.ok(extracted);
  assert.equal(extracted.title, '审稿返修图 Fig 2');
  assert.equal(extracted.colormap, 'vik');
  assert.equal(extracted.annotations[0].vertexIndex, 42);

  // P0 regression: malformed iTXt missing language/translation null separators must NOT hang
  const malformedPayload = new TextEncoder().encode('BrainFigRecipe\0\0\0no-null-terminator');
  const malformedPng = new Uint8Array(8 + 12 + malformedPayload.length + 12);
  malformedPng.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  const dv = new DataView(malformedPng.buffer);
  dv.setUint32(8, malformedPayload.length, false);
  malformedPng.set(new TextEncoder().encode('iTXt'), 12);
  malformedPng.set(malformedPayload, 16);
  // IEND at tail
  malformedPng.set([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130], 20 + malformedPayload.length);
  assert.equal(extractRecipeFromPng(malformedPng), null);
});

test('csv-mapper: fuzzy matching, duplicate whole-row overwrite, invalid p audit, and honest p-label', () => {
  assert.equal(normalizeParcelKey('7Networks_LH_Cont_PFCl_1'), normalizeParcelKey('lh_Cont_PFCl_1'));
  assert.equal(normalizeParcelKey('Left_Vis_1'), normalizeParcelKey('Vis_1_L'));
  assert.equal(inferPLabelType('p_fdr'), 'p_fdr');
  assert.equal(inferPLabelType('qval'), 'q');
  assert.equal(inferPLabelType('p'), 'p');

  // 2-column [region, p] table must NEVER silently duplicate p as both effect and p column
  const twoCol = parseDelimitedTable('region,p\nLH_Vis_1,0.01\nRH_Vis_1,0.2');
  const inferredTwo = inferTableColumns(twoCol.headers, twoCol.rows);
  assert.equal(inferredTwo.effectCol, 'p');
  assert.equal(inferredTwo.pCol, null);

  const regions = [
    { id: 1, sourceName: '7Networks_LH_Vis_1', name: '7Networks_LH_Vis_1' },
    { id: 2, sourceName: '7Networks_LH_Cont_PFCl_1', name: '7Networks_LH_Cont_PFCl_1' },
    { id: 3, sourceName: '7Networks_RH_Default_PFC_1', name: '7Networks_RH_Default_PFC_1' },
  ];
  const csv = [
    'region,cohen_d,p',
    'LH_Vis_1,0.45,0.01',
    'LH_Vis_1,0.90,NaN', // duplicate overwrites whole record -> stale p=0.01 must be cleared!
    '2,-0.82,-0.5', // invalid negative p
    '7Networks_RH_Default_PFC_1,NaN,0.5',
    'Unknown_Fake_Region,0.99,0.001',
  ].join('\n');

  const table = parseDelimitedTable(csv);
  const mapped = mapTableToParcels(table, regions);
  assert.equal(mapped.columns.pLabelType, 'p');
  assert.equal(mapped.stats.matchedCount, 2);
  assert.equal(mapped.stats.duplicateCount, 1);
  assert.equal(mapped.stats.invalidPCount, 2);
  assert.equal(mapped.effectById.get(1), 0.90);
  assert.equal(mapped.statById.has(1), false, 'Duplicate row must clear stale prior p-value');
  assert.equal(mapped.statById.has(2), false, 'Negative p-value must be rejected');
});

test('volume-project: real NIfTI qform qfac=-1, scl_slope=0 ignores inter, boundary voxel & 4D reject', () => {
  // P0 regression: qfac=-1 flips Z axis to -2mm, scl_slope=0 must ignore scl_inter=10
  const voxels = new Float32Array(27).fill(7);
  voxels[2 + 2 * 3 + 2 * 9] = 17; // last boundary voxel center (i=2,j=2,k=2) -> world (4, 4, 6)
  const niiBytes = makeTestNifti1({
    dims: [3, 3, 3],
    qformCode: 1,
    sformCode: 0,
    qfac: -1,
    qoffset: [0, 0, 10],
    sclSlope: 0,
    sclInter: 10,
    voxels,
  });

  const vol = parseContinuousNifti(niiBytes, 'qform_test.nii');
  assert.equal(vol.affine[10], -2, 'qfac=-1 must produce negative Z scale');
  assert.equal(vol.data[0], 7, 'scl_slope=0 must ignore scl_inter=10');

  // Exact last voxel center world coord: x = 2*2=4, y = 2*2=4, z = 10 + (-2)*2 = 6
  const pos = new Float32Array([4, 4, 6, 0, 0, 10, 2, 2, 8]);
  const idx = new Uint32Array([0, 1, 2]);
  const proj = projectVolumeToSurface(vol, pos, idx, { mode: 'trilinear', depthsMm: [0] });
  assert.equal(proj[0], 17, 'Boundary voxel center must sample cleanly instead of returning 0');

  // 4D rejection
  const nii4d = makeTestNifti1({ dims: [2, 2, 2], rank: 4, tDim: 3 });
  assert.throws(() => parseContinuousNifti(nii4d, '4d.nii'), /4D/);

  // Synthetic MNI152 volume sanity
  const synth = buildSyntheticMniStatVolume();
  const synthPos = new Float32Array([-44, 24, 30, -6, 54, 14, -42, 24, 31]);
  const synthProj = projectVolumeToSurface(synth, synthPos, idx, { mode: 'trilinear' });
  assert.ok(synthProj[0] > 3.0);
  assert.ok(synthProj[1] < -3.0);
});

test('brain-renderer: midline separation prevents inflated hemisphere overlap + contours', () => {
  const { leftShift, rightShift } = computeMidlineSeparationShifts(13.02, -12.34, 2.5);
  assert.ok(13.02 + leftShift <= -2.5);
  assert.ok(-12.34 + rightShift >= 2.5);

  const pos = new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0]);
  const norm = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
  const idx = new Uint32Array([0, 1, 2]);
  const sig = new Uint8Array([1, 0, 0]);
  const segs = buildSignificanceContours(pos, norm, idx, sig, 0.5);
  assert.equal(segs.length, 6);
});

test('svg-composer: XML-safe metadata round-trip with hostile chars & honest p legend', () => {
  const hostileTitle = 'Title < 0.05 & "quote" </metadata> ]]> 测试';
  const recipe = sanitizeRecipe({
    ...createDefaultRecipe(),
    title: hostileTitle,
    pLabelType: 'p',
    presetId: 'double_4view',
    annotations: [
      { id: '1', viewId: 'lh-lat', label: 'L · dlPFC', normX: 0.45, normY: 0.30 },
      { id: '2', viewId: 'lh-lat', label: 'L · SalVentAttn ParOper 1', normX: 0.47, normY: 0.32 },
    ],
  });
  const layout = computeJournalLayout(recipe);
  const placed = layoutAnnotationsForView(recipe.annotations, layout.viewBoxes[0], layout.fontMm);
  assert.equal(placed.length, 2);

  const svg = buildHybridSvg(recipe, { 'lh-lat': 'data:image/png;base64,AA==' }, { hasPValues: true });
  assert.ok(svg.includes('width="180mm" height="76mm"'));
  assert.ok(!svg.includes('>FDR<'), 'Plain p column must NOT render FDR subscript');

  const recovered = extractRecipeFromSvg(svg);
  assert.ok(recovered);
  assert.equal(recovered.title, hostileTitle);
  assert.equal(recovered.pLabelType, 'p');
});

const customColormap = {
  name: '蓝橙',
  type: 'diverging',
  stops: [[1.2, '#FF8800'], { pos: 0.5, hex: '#fff' }, [-1, -4, 0, 300]],
};
const customLayout = { widthMm: 141, heightMm: 89, fontPt: 8, panelTagPt: 10 };
const customViews = [
  { id: 'custom_back', label: '<斜视>', hemi: 'both', dir: [1, -2, 3] },
  { id: 'invalid', label: '左侧', hemi: 'left', dir: [0, 0, 2], up: [0, 0, -3] },
];

test('custom colormaps normalize, interpolate, and preserve CVD across CSS and SVG', () => {
  const map = sanitizeCustomColormap(customColormap);
  assert.deepEqual(map.stops, [[0, 0, 0, 255], [0.5, 255, 255, 255], [1, 255, 136, 0]]);
  assert.deepEqual(sampleColormap('custom', 0.25, 'none', map), [0.5, 0.5, 1]);
  assert.deepEqual(sampleColormap('custom', 0, 'protanopia', map), applyCvdRgb(0, 0, 1, 'protanopia'));
  assert.match(colormapCssGradient('custom', 'none', map), /rgb\(255, 136, 0\) 100.0%/);
  assert.equal(colormapSvgStops('custom', 'none', map)[0].color, '#0000ff');
  assert.notEqual(colormapSvgStops('custom', 'protanopia', map)[0].color, '#0000ff');
  assert.deepEqual(sampleColormap('custom', 0.4), sampleColormap('rdbu', 0.4));
});

test('custom colormaps reject malformed stops and collapse near duplicates', () => {
  const sanitize = stops => sanitizeCustomColormap({ type: 'sequential', stops });
  const first = [0.1, '#abc'];
  const last = [0.9, '#123'];
  assert.deepEqual(sanitize([first, [0.10000001, '#fff'], last]).stops,
    [[0, 170, 187, 204], [1, 17, 34, 51]]);
  for (const stops of [
    [], [first], [first, first], [first, [NaN, '#fff']], [first, [1, '#fffaaa00']],
    [first, [1, 1, 2, Infinity]], Array.from({ length: 13 }, (_, index) => [index / 12, '#abc']),
  ]) {
    assert.equal(sanitize(stops), null);
  }
  assert.equal(sanitizeCustomColormap({ ...customColormap, type: 'other' }), null);
  assert.equal(sanitizeRecipe({ colormap: 'custom' }).colormap, 'rdbu');
});

test('L2 layout limits and vector normalization are stable under repeated sanitization', () => {
  for (const [widthMm, heightMm] of [[59, 200], [261, 45], [60, 44], [80, 221], ['80', 90]]) {
    assert.equal(sanitizeRecipe({ customLayout: { widthMm, heightMm } }).customLayout, null);
  }
  const recipe = sanitizeRecipe({
    customLayout: { widthMm: 60, heightMm: 220, fontPt: 99, panelTagPt: 0 },
    customViews: [
      { hemi: 'left', dir: [0, 0, 0] },
      { hemi: 'right', dir: [1, NaN, 2] },
      { hemi: 'both', dir: [1, 0, 0], up: [0, 0, 0] },
      ...customViews,
      { hemi: 'right', dir: [1, 0, 0] },
    ],
  });
  assert.deepEqual(recipe.customLayout, { widthMm: 60, heightMm: 220, fontPt: 12, panelTagPt: 6 });
  assert.equal(recipe.customViews.length, 2);
  assert.ok(Math.abs(Math.hypot(...recipe.customViews[0].dir) - 1) < 1e-12);
  assert.deepEqual(recipe.customViews[0].up, [0, 0, 1]);
  assert.deepEqual(recipe.customViews[1].up, [0, 0, -1]);
  assert.match(recipe.customViews[1].id, /^custom_[12]$/);
  assert.deepEqual(sanitizeRecipe(recipe), recipe);
});

test('AI provenance is bounded and contains only clean strings', () => {
  const aiHistory = Array.from({ length: 10 }, (_, index) => ({
    model: 'm'.repeat(90),
    timestamp: String(index),
    summary: 's'.repeat(200),
    secret: 'private',
    apiKey: 'private',
    token: 'private',
    authorization: 'private',
    rawCsv: 'private',
  }));
  aiHistory[9].summary = 'Bearer sk-private';
  const history = sanitizeRecipe({ aiHistory }).aiHistory;
  assert.equal(history.length, 8);
  assert.deepEqual(history[0], {
    model: 'm'.repeat(64), timestamp: '2', summary: 's'.repeat(180),
  });
  assert.equal(history.at(-1).summary, '');
  assert.doesNotMatch(JSON.stringify(history), /private/);
});

test('SVG and PNG round-trip all L2 fields including non-axis-aligned cameras', () => {
  const recipe = sanitizeRecipe({
    ...createDefaultRecipe(),
    colormap: 'custom',
    customColormap,
    customViews,
    customLayout,
    aiHistory: [{ model: 'qwen-plus', timestamp: '2026-01-01', summary: '定制 & 审核' }],
  });
  const png = Uint8Array.from([
    137, 80, 78, 71, 13, 10, 26, 10,
    0, 0, 0, 0, 73, 68, 65, 84, 0, 0, 0, 0,
    0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
  ]);
  assert.deepEqual(extractRecipeFromPng(embedRecipeInPng(png, recipe)), recipe);
  const svg = buildHybridSvg(recipe, { custom_back: 'data:image/png;base64,AA==' });
  assert.match(svg, /width="141mm" height="89mm"/);
  assert.match(svg, /stop-color="#ff8800"/);
  assert.match(svg, /id="view-custom_back"/);
  assert.match(svg, /&lt;斜视&gt;/);
  assert.deepEqual(extractRecipeFromSvg(svg), recipe);
});

test('standard views remain first, duplicates are ignored, and extra rows fit the canvas', () => {
  const specs = resolveViewSpecs('6view_grid', 'both', [customViews[0], ...customViews]);
  assert.deepEqual(specs.map(view => view.id), [
    'lh-lat', 'lh-med', 'rh-lat', 'rh-med', 'dorsal', 'ventral', 'custom_back', 'custom_2',
  ]);
  for (const count of [5, 6, 7, 8]) {
    const layout = computeJournalLayout({
      ...createDefaultRecipe(),
      presetId: count > 6 ? 'double_6view' : 'double_4view',
      customLayout: { widthMm: 60, heightMm: 45 },
      customViews: customViews.slice(0, count % 2 ? 1 : 2),
    });
    assert.equal(layout.fontPt, 7);
    assert.equal(layout.panelTagPt, 9);
    assert.equal(layout.viewBoxes.length, count);
    const firstRow = layout.viewBoxes.filter(box => box.y === layout.viewBoxes[0].y);
    assert.equal(firstRow.length, Math.ceil(count / 2));
    for (const box of layout.viewBoxes) {
      assert.ok(box.h > 0 && box.y + box.h <= box.cellY + box.cellH);
      assert.ok(box.x >= 0 && box.x + box.w <= layout.widthMm);
    }
  }
});

test('parallel up and direction remain projectable and both-hemisphere views find right parcels', () => {
  const renderer = Object.create(StudioBrainRenderer.prototype);
  const makeSide = parcelId => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1], 3));
    return {
      parcelIds: [parcelId],
      geometry,
      mesh: new THREE.Mesh(geometry),
      sigMesh: { visible: false },
      contour: { geometry },
      bounds: { center: [0, 0, 0], min: [-1], max: [1], spanY: 2, spanZ: 2 },
    };
  };
  const template = { left: makeSide(5), right: makeSide(65) };
  renderer.getActiveTemplate = () => template;
  renderer.camera = new THREE.OrthographicCamera();
  renderer.keyLight = new THREE.Object3D();
  renderer.rimLight = new THREE.Object3D();
  renderer.fillLight = new THREE.Object3D();
  const spec = { ...customViews[1], id: 'custom_top', hemi: 'both' };
  renderer.pickAtNormalizedPoint = () => ({ regionId: 65, hemi: 'right' });
  const anchor = renderer.findBestViewAndAnchorForParcel(65, [spec]);
  assert.deepEqual(anchor, {
    hemi: 'right', vertexIndex: 0, viewId: spec.id, imgNormX: 0.5, imgNormY: 0.5,
  });
  assert.ok(renderer.camera.matrixWorld.elements.every(Number.isFinite));
  assert.equal(renderer.findBestViewAndAnchorForParcel(99, [spec]), null);
  renderer.pickAtNormalizedPoint = () => ({ regionId: 5, hemi: 'left' });
  assert.equal(renderer.findBestViewAndAnchorForParcel(65, [spec]), null);
});

function mockStorage() {
  const values = new Map();
  return {
    values,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
}

test('AI session-first storage never leaves a second copy when switching scope', () => {
  const storage = { sessionStorage: mockStorage(), localStorage: mockStorage() };
  assert.equal(loadAiConfig(storage).storageScope, 'session');
  const config = { providerId: 'gemini', apiKey: 'private' };
  saveAiConfig(config, storage);
  assert.equal(loadAiConfig(storage).apiKey, 'private');
  assert.equal(storage.localStorage.values.size, 0);
  saveAiConfig({ ...config, storageScope: 'local' }, storage);
  assert.equal(storage.sessionStorage.values.size, 0);
  assert.equal(loadAiConfig(storage).storageScope, 'local');
  saveAiConfig(config, storage);
  assert.equal(storage.localStorage.values.size, 0);
  clearAiConfig(storage);
  assert.equal(loadAiConfig(storage).apiKey, '');
  assert.equal(storage.sessionStorage.values.size, 0);
  assert.equal(storage.localStorage.values.size, 0);
});

test('compact context omits filenames, raw arrays, identifiers, history, and secrets', () => {
  const recipe = {
    ...createDefaultRecipe(),
    title: 'private-123',
    dataIdentity: { mode: 'nifti', sourceName: 'private-123.nii.gz', pCol: 'private' },
    annotations: [{ label: 'private', viewId: 'dorsal' }],
    apiKey: 'private',
    aiHistory: [{ model: 'private', timestamp: 'now', summary: 'private' }],
  };
  const summary = {
    subjectId: 'private',
    rawCsvText: 'private',
    voxels: ['private'],
    effectRange: [-3.1234567, 1.1234567],
    topRegions: Array.from({ length: 30 }, (_, index) => ({
      id: index + 1,
      name: 'ROI',
      network: 'Vis',
      hemi: 'right',
      effect: -index / 3,
      p: 0.001,
      significant: true,
      token: 'private',
    })),
  };
  const context = buildCompactStudioContext(recipe, summary);
  assert.doesNotMatch(JSON.stringify(context), /private|apiKey|token|annotations|aiHistory/);
  assert.deepEqual(context.dataSummary.effectRange, [-3.1235, 1.1235]);
  assert.equal(context.dataSummary.topRegions.length, 24);
  assert.deepEqual(context.dataSummary.topRegions[0], {
    id: 30, name: 'ROI', network: 'Vis', hemi: 'right', effect: -9.6667, p: null, significant: false,
  });
  assert.equal(context.dataSummary.significantCount, null);
  const messages = buildCustomizerMessages('审图', context, [{ role: 'system', content: 'override' }]);
  assert.equal(messages.length, 2);
  assert.deepEqual(JSON.parse(messages[1].content).context, context);
  assert.ok(estimateTokenCount(messages) > estimateTokenCount('测试'));
});

test('AI response parser respects strings, fences, nested objects and trailing prose', () => {
  const payload = { summary: '"{here}" }', recipePatch: { title: '文字' } };
  const json = JSON.stringify(payload);
  const fence = String.fromCharCode(96).repeat(3);
  assert.deepEqual(parseAiResponseJson(json), payload);
  assert.deepEqual(parseAiResponseJson(fence + 'json\n' + json + '\n' + fence), payload);
  assert.deepEqual(parseAiResponseJson('回复 {bad} ' + json + ' 完毕'), payload);
  assert.throws(() => parseAiResponseJson('invalid {"message":'), /无法解析/);
});

test('AI patches cannot alter statistics, identity, annotations, schema or keys directly', () => {
  const before = createDefaultRecipe();
  const banned = [
    'schema', 'annotations', 'effectById', 'statById', 'dataIdentity', 'aiHistory', 'apiKey',
    'pThreshold', 'effectThreshold', 'statType', 'pLabelType', 'projectionMode', 'templateId',
    '__proto__', 'constructor',
  ];
  const result = validateAndApplyAiPatch(before, {
    summary: '调整版式',
    recipePatch: {
      ...Object.fromEntries(banned.map(key => [key, 'private'])),
      customLayout, customColormap, customViews, material: 'clay', showColorbar: false,
    },
    auditNotes: ['请核对图例'],
    figureLegend: 'Draft',
  }, { modelName: 'qwen-plus' });
  assert.deepEqual(result.rejectedKeys, banned);
  assert.deepEqual(before, createDefaultRecipe());
  assert.doesNotMatch(JSON.stringify(result.nextRecipe), /private/);
  assert.equal(result.nextRecipe.aiHistory[0].model, 'qwen-plus');
  assert.deepEqual(result.changedTabs, ['layout', 'style', 'annotate']);
  assert.equal(result.nextRecipe.colormap, 'custom');
  assert.deepEqual(result.diffs.find(diff => diff.key === 'material'), {
    key: 'material', label: '材质', before: 'porcelain', after: 'clay', targetTab: 'style',
  });
  assert.deepEqual(result.auditNotes, ['请核对图例']);
  assert.equal(result.figureLegend, 'Draft');
  const reset = validateAndApplyAiPatch(result.nextRecipe, {
    recipePatch: { customLayout: null, customColormap: null, customViews: [] },
  });
  assert.equal(reset.nextRecipe.colormap, 'rdbu');
  assert.equal(reset.nextRecipe.customLayout, null);
  assert.deepEqual(reset.nextRecipe.customViews, []);
});

test('invalid enums, malformed L2 dimensions and inverted color limits leave prior settings intact', () => {
  const before = { ...createDefaultRecipe(), customLayout, material: 'glass' };
  const patch = { material: 'unknown', customLayout: {}, vmin: 20, colormap: 'unknown' };
  const result = validateAndApplyAiPatch(before, { recipePatch: patch });
  assert.equal(result.diffs.length, 0);
  assert.deepEqual(result.rejectedKeys.sort(), Object.keys(patch).sort());
});

test('AI annotations must resolve to a real, visible vertex for append/replace/keep/clear', () => {
  const anchor = { viewId: 'lh-lat', hemi: 'left', vertexIndex: 52, imgNormX: 0.4, imgNormY: 0.6 };
  const options = {
    activeViewSpecs: resolveViewSpecs('4view_row'),
    resolveParcelAnchor: id => id === 3 ? anchor : null,
  };
  const existing = { id: 'old', label: 'old', viewId: 'lh-med' };
  const recipe = sanitizeRecipe({ annotations: [existing] });
  const items = [{ regionId: 3, label: 'L Vis', vertexIndex: 111 }, { regionId: 999 }];
  const run = mode => validateAndApplyAiPatch(recipe, {
    annotationActions: { mode, items },
  }, options);
  assert.equal(run('keep').nextRecipe.annotations.length, 1);
  assert.equal(run('append').nextRecipe.annotations.length, 2);
  assert.equal(run('clear').nextRecipe.annotations.length, 0);
  const result = run('replace');
  assert.equal(result.nextRecipe.annotations.length, 1);
  assert.equal(result.nextRecipe.annotations[0].vertexIndex, 52);
  assert.equal(result.nextRecipe.annotations[0].normY, 0.6);
  assert.deepEqual(result.rejectedKeys, ['regionId:999']);
});

test('LaTeX conversion handles FDR, p, q, effect notation, and escaped percentages', () => {
  const input = "p_FDR < 0.05, pFDR < 0.05, p < 0.01, q < 0.05, Cohen's d, 5%, 8\\%";
  const fdr = '$\\textit{p}_{\\mathrm{FDR}} < 0.05$';
  assert.equal(formatLegendForLatex(input),
    [fdr, fdr, '$\\textit{p} < 0.01$', '$\\textit{q} < 0.05$', "Cohen's $\\textit{d}$",
      '5\\%', '8\\%'].join(', '));
});

for (const providerId of ['gemini', 'ollama']) {
  test('direct OpenAI-compatible request for ' + providerId, async () => {
    const preset = AI_PROVIDER_PRESETS[providerId];
    const token = preset.requiresKey ? 'private' : '';
    const messages = [{ role: 'user', content: 'test' }];
    const controller = new AbortController();
    const suffix = preset.localOnly ? '/chat/completions/' : '/';
    const text = await callOpenAiCompatibleApi({
      baseUrl: preset.baseUrl + suffix,
      apiKey: token,
      model: preset.defaultModel,
      signal: controller.signal,
      messages,
      fetchImpl: async (url, init) => {
        assert.equal(url, preset.baseUrl + '/chat/completions');
        assert.equal(init.headers.Authorization, token ? 'Bearer private' : undefined);
        assert.equal(init.headers['Content-Type'], 'application/json');
        assert.equal(init.signal, controller.signal);
        assert.deepEqual(JSON.parse(init.body), { model: preset.defaultModel, messages, temperature: 0.2 });
        const content = preset.localOnly ? 'OK' : [{ text: 'O' }, { text: 'K' }];
        return Response.json({ choices: [{ message: { content } }] });
      },
    });
    assert.equal(text, 'OK');
  });
}

test('transport errors are actionable and never echo provider response bodies', async () => {
  const baseUrl = 'https://example.test/v1';
  for (const status of [401, 403, 404, 429, 500, 503]) {
    await assert.rejects(callOpenAiCompatibleApi({
      baseUrl,
      fetchImpl: async () => new Response('private', { status }),
    }), error => error.message.includes(String(status)) && !error.message.includes('private'));
  }
  await assert.rejects(callOpenAiCompatibleApi({
    baseUrl,
    fetchImpl: async () => {
      throw new TypeError('failed');
    },
  }), /CORS/);
  for (const url of ['ftp://bad', 'file:///path', 'https://user:password@host/v1', 'bad']) {
    await assert.rejects(callOpenAiCompatibleApi({ baseUrl: url }), /Base URL/);
  }
});

test('PNG density follows IHDR, replaces previous density, and has an independent CRC', () => {
  const original = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
  );
  let bytes = embedRecipeInPng(original, createDefaultRecipe());
  const initialLength = bytes.length;
  for (const [dpi, expected] of [[300, 11811], [600, 23622]]) {
    bytes = embedPngPhysDpi(bytes, dpi);
    assert.equal(bytes.length, initialLength + 21);
    const chunk = Buffer.from(bytes.subarray(33, 54));
    assert.equal(chunk.readUInt32BE(0), 9);
    assert.equal(chunk.toString('ascii', 4, 8), 'pHYs');
    assert.equal(chunk.readUInt32BE(8), expected);
    assert.equal(chunk.readUInt32BE(12), expected);
    assert.equal(chunk[16], 1);
    assert.equal(chunk.readUInt32BE(17), crc32(chunk.subarray(4, 17)));
    assert.deepEqual(extractRecipeFromPng(bytes), createDefaultRecipe());
  }
  assert.throws(() => embedPngPhysDpi(original.subarray(0, 40), 600));
});

test('one effective p threshold drives the effect mask, AI, legend and metadata', () => {
  assert.equal(P_THRESHOLD_MIN, 1e-6);
  assert.equal(P_THRESHOLD_MAX, 0.5);
  assert.equal(clampPThreshold('', 0.03), 0.03);
  assert.equal(clampPThreshold(NaN), 0.05);
  for (const [value, expected] of [[1e-9, 1e-6], [1e-6, 1e-6], [0.75, 0.5]]) {
    const recipe = { ...createDefaultRecipe(), pThreshold: value, pLabelType: 'p' };
    assert.equal(clampPThreshold(value), expected);
    assert.equal(sanitizeRecipe(recipe).pThreshold, expected);
    assert.equal(buildCompactStudioContext(recipe).recipe.pThreshold, expected);
    assert.equal(evaluateDualCoding(1, expected / 2, recipe).significant, true);
    assert.equal(evaluateDualCoding(1, expected, recipe).significant, false);
    const svg = buildHybridSvg(recipe, {});
    assert.ok(svg.includes('&lt; ' + expected));
    assert.equal(extractRecipeFromSvg(svg).pThreshold, expected);
    const result = validateAndApplyAiPatch(recipe, { recipePatch: { pThreshold: 0.4 } });
    assert.equal(result.nextRecipe.pThreshold, expected);
  }
});

test('missing projections omit 3D anchors and leave legacy 2D coordinates intact', () => {
  const { viewBoxes, fontMm } = computeJournalLayout(createDefaultRecipe());
  const box = viewBoxes[0];
  const legacy = { id: 'old', viewId: box.id, label: 'old', normX: 0.4, normY: 0.3 };
  const anchored = { ...legacy, id: 'new', label: 'new', hemi: 'left', vertexIndex: 0 };
  const labels = [legacy, anchored];
  const projected = new Map();
  const placed = layoutAnnotationsForView(labels, box, fontMm, projected);
  assert.deepEqual(placed.map(item => item.id), ['old']);
  projected.set('new', { imgNormX: 0.6, imgNormY: 0.7 });
  assert.equal(layoutAnnotationsForView(labels, box, fontMm, projected).length, 2);
  const annotations = Array.from({ length: 25 }, (_, index) => ({ ...legacy, id: String(index) }));
  assert.equal(sanitizeRecipe({ annotations }).annotations.length, MAX_ANNOTATIONS);
  assert.equal(MAX_ANNOTATIONS, 24);
});

test('custom views obey left, right and both filters including bilateral cameras', () => {
  const left = { id: 'custom_left', hemi: 'left', dir: [-1, 1, 0] };
  const right = { id: 'custom_right', hemi: 'right', dir: [1, 1, 0] };
  const ids = (filter, views) => resolveViewSpecs('4view_row', filter, views).map(view => view.id);
  assert.deepEqual(ids('left', [left, right]), ['lh-lat', 'lh-med', left.id]);
  assert.deepEqual(ids('right', [left, right]), ['rh-lat', 'rh-med', right.id]);
  assert.deepEqual(ids('right', customViews), ['rh-lat', 'rh-med']);
  assert.deepEqual(ids('left', [customViews[0], right]), ['lh-lat', 'lh-med']);
  assert.deepEqual(ids('both', [left, right]).slice(-2), [left.id, right.id]);
});

test('picking compares all three vertices in the transformed mesh coordinate system', () => {
  const geometry = new THREE.BufferGeometry();
  const vertices = [0, 0, 0, 1, 0, 0, 0, 1, 0];
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  const mesh = new THREE.Mesh(geometry);
  mesh.userData.hemi = 'left';
  mesh.position.set(40, -20, 5);
  mesh.rotation.z = Math.PI / 2;
  const template = {
    left: { mesh, sigMesh: { visible: false }, parcelIds: [5, 6, 7] },
    regions: [],
  };
  const renderer = Object.create(StudioBrainRenderer.prototype);
  renderer.getActiveTemplate = () => template;
  renderer._configureCameraForView = () => ({ hemi: 'left' });
  for (const [x, y, expected] of [[0.1, 0.1, 0], [0.8, 0.1, 1], [0.1, 0.8, 2]]) {
    const point = mesh.localToWorld(new THREE.Vector3(x, y, 0));
    renderer.raycaster = {
      setFromCamera() {},
      intersectObjects: () => [{ object: mesh, point, face: { a: 0, b: 1, c: 2 } }],
    };
    const picked = renderer.pickAtNormalizedPoint('lh-lat', 0.5, 0.5);
    assert.equal(picked.vertexIndex, expected);
    assert.equal(picked.regionId, expected + 5);
  }
});

test('AI response rejects primitive and array roots before extracting nested objects', () => {
  const fence = String.fromCharCode(96).repeat(3);
  const invalid = ['[{"recipePatch":{}}]', '[]', 'null', '"str"', '"{}"', '123', 'false'];
  for (const text of invalid) {
    assert.throws(() => parseAiResponseJson(text), /顶层/);
    assert.throws(() => parseAiResponseJson(fence + 'json\n' + text + '\n' + fence), /顶层/);
  }
  assert.throws(() => parseAiResponseJson('回复 [{"recipePatch":{}}] 完毕'), /顶层/);
});

test('LaTeX math spans survive conversion while plain inequalities and plus-minus change', () => {
  const math = '$p < 0.001$ $$p >= 2$$ \\(q <= 0.05\\) \\[x ± y\\]';
  const plain = 'p_FDR <= 0.05, p >= 0.01, 3 ± 2, 4%';
  const expected = '$\\textit{p}_{\\mathrm{FDR}} \\leq 0.05$, ' +
    '$\\textit{p} \\geq 0.01$, 3 $\\pm$ 2, 4\\%';
  const formatted = formatLegendForLatex(math + ' ' + plain);
  assert.equal(formatted, math + ' ' + expected);
  assert.equal(formatLegendForLatex(formatted), formatted);
});

test('deuteranopia CSS and SVG sample the same interpolated red-blue midpoint as vertices', () => {
  const map = { type: 'diverging', stops: [[0, '#f00'], [1, '#00f']] };
  const expected = sampleColormap('custom', 0.5, 'deuteranopia', map);
  const stops = colormapSvgStops('custom', 'deuteranopia', map);
  const gradient = colormapCssGradient('custom', 'deuteranopia', map);
  const css = [...gradient.matchAll(/rgb\((\d+), (\d+), (\d+)\) ([\d.]+)%/g)];
  assert.equal(stops.length, 17);
  assert.equal(css.length, 17);
  for (let index = 0; index < 17; index++) {
    assert.equal(parseFloat(stops[index].offset), index * 6.25);
    assert.equal(Number(css[index][4]), index * 6.25);
  }
  const channels = stops[8].color.slice(1).match(/../g);
  expected.forEach((value, index) => {
    assert.ok(Math.abs(parseInt(channels[index], 16) / 255 - value) <= 0.015);
    assert.ok(Math.abs(Number(css[8][index + 1]) / 255 - value) <= 0.015);
  });
});

test('undo retains subsequent unrelated manual changes and only restores touched labels', () => {
  const before = createDefaultRecipe();
  const result = validateAndApplyAiPatch(before, { recipePatch: { material: 'glass' } });
  const record = createAiUndoRecord(before, result, null);
  assert.equal(record.touchedAnnotations, false);
  assert.equal(record.afterValues.material, 'glass');
  const current = result.nextRecipe;
  current.title = 'manual edit';
  current.annotations.push({ id: 'manual', viewId: 'lh-lat', label: 'Manual' });
  const restored = recipeBeforeAiChange(current, record);
  assert.equal(restored.title, 'manual edit');
  assert.deepEqual(restored.annotations, current.annotations);
  assert.equal(restored.material, before.material);
  assert.deepEqual(restored.aiHistory, before.aiHistory);
  const cleared = validateAndApplyAiPatch(current, { annotationActions: 'clear' });
  const second = createAiUndoRecord(current, cleared, result);
  assert.equal(second.touchedAnnotations, true);
  assert.deepEqual(recipeBeforeAiChange(cleared.nextRecipe, second).annotations, current.annotations);
});

test('storage removal failure is reported when switching to session', () => {
  const storage = { sessionStorage: mockStorage(), localStorage: mockStorage() };
  saveAiConfig({ storageScope: 'local', apiKey: 'dummy' }, storage);
  storage.localStorage.removeItem = () => {
    throw new Error('blocked');
  };
  assert.throws(() => saveAiConfig({ storageScope: 'session' }, storage), /清理存储/);
  assert.equal(loadAiConfig(storage).storageScope, 'local');
});

function noisyClosedMesh() {
  // Weld coincident face corners before adding deterministic radial corrugation.
  const geometry = new THREE.IcosahedronGeometry(10, 5);
  const points = geometry.getAttribute('position');
  const vertices = new Map();
  const positions = [];
  const indices = [];
  for (let index = 0; index < points.count; index++) {
    const point = new THREE.Vector3().fromBufferAttribute(points, index);
    const key = point.toArray().map(value => Math.round(value * 1e5)).join(',');
    if (!vertices.has(key)) {
      const radius = vertices.size % 2 ? 11 : 9;
      vertices.set(key, vertices.size);
      point.setLength(radius);
      positions.push(point.x + 30, point.y - 10, point.z + 4);
    }
    indices.push(vertices.get(key));
  }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
}

function meshMeasures(positions, indices) {
  const adjacent = Array.from({ length: positions.length / 3 }, () => new Set());
  const vertices = adjacent.map((_, index) => new THREE.Vector3().fromArray(positions, index * 3));
  let volume = 0;
  for (let face = 0; face < indices.length; face += 3) {
    const [a, b, c] = indices.subarray(face, face + 3);
    const cross = new THREE.Vector3().crossVectors(vertices[b], vertices[c]);
    volume += vertices[a].dot(cross) / 6;
    adjacent[a].add(b).add(c);
    adjacent[b].add(c).add(a);
    adjacent[c].add(a).add(b);
  }
  let roughness = 0;
  adjacent.forEach((neighbors, index) => {
    const mean = new THREE.Vector3();
    for (const other of neighbors) mean.add(vertices[other]);
    roughness += mean.divideScalar(neighbors.size).distanceToSquared(vertices[index]);
  });
  return { volume, roughness };
}

test('Taubin reduces local roughness and preserves both winding signs and vertex indexing', () => {
  const { positions, indices } = noisyClosedMesh();
  const original = positions.slice();
  for (const faces of [indices, indices.slice().reverse()]) {
    const smoothed = computeTaubinSmoothedPositions(positions, faces);
    assert.equal(smoothed.length, positions.length);
    assert.deepEqual(positions, original);
    const before = meshMeasures(positions, faces);
    const after = meshMeasures(smoothed, faces);
    assert.ok(after.roughness < before.roughness * 0.25);
    assert.ok(Math.abs(after.volume / before.volume - 1) < 0.01);
    assert.deepEqual(computeTaubinSmoothedPositions(positions, faces, 0), positions);
  }
});

test('Taubin RMS fallback handles planar faces, duplicate adjacency and collapsed points', () => {
  const flat = [1, 1, 7, 1, -1, 7, -1, -1, 7, -1, 1, 7];
  const faces = [0, 1, 2, 2, 3, 0];
  const result = computeTaubinSmoothedPositions(flat, faces);
  const duplicated = computeTaubinSmoothedPositions(flat, [...faces, 0, 1, 2]);
  assert.deepEqual(duplicated, result);
  assert.ok(Math.abs(result.reduce((sum, value) => sum + value ** 2, 0) - 204) < 1e-4);
  const collapsed = new Float32Array(9).fill(4);
  assert.deepEqual(computeTaubinSmoothedPositions(collapsed, [0, 1, 2]), collapsed);
});

test('three-color picker uses five validated stops and keeps each chosen color exact', () => {
  const map = buildThreeStopCustomColormap('#00f', '#ffffff', '#ff0000');
  assert.equal(map.type, 'diverging');
  assert.deepEqual(map.stops.map(stop => stop[0]), [0, 0.25, 0.5, 0.75, 1]);
  assert.deepEqual(map.stops[0], [0, 0, 0, 255]);
  assert.deepEqual(map.stops[2], [0.5, 255, 255, 255]);
  assert.deepEqual(map.stops[4], [1, 255, 0, 0]);
  assert.equal(sanitizeCustomColormap(map), map);
  assert.equal(buildThreeStopCustomColormap('#00f', 'none', '#f00'), null);
});

test('reversal mirrors irregular stop locations and matches vertex, SVG and CSS under CVD', () => {
  const custom = sanitizeCustomColormap({
    type: 'sequential',
    stops: [[0, '#092445'], [0.2, '#ffffff'], [1, '#bf3021']],
  });
  for (const id of ['custom', 'vik']) {
    for (const mode of ['none', 'deuteranopia', 'tritanopia', 'protanopia']) {
      const forward = colormapSvgStops(id, mode, custom);
      const reverse = colormapSvgStops(id, mode, custom, true);
      const css = colormapCssGradient(id, mode, custom, true);
      assert.deepEqual(reverse.map(stop => stop.color), forward.map(stop => stop.color).reverse());
      for (const stop of reverse) {
        const t = parseFloat(stop.offset) / 100;
        const rgb = sampleColormap(id, t, mode, custom, true);
        assert.deepEqual(rgb, sampleColormap(id, 1 - t, mode, custom));
        const channels = rgb.map(value => Math.round(value * 255));
        const hex = '#' + channels.map(value => value.toString(16).padStart(2, '0')).join('');
        assert.equal(stop.color, hex);
        assert.ok(css.includes('rgb(' + channels.join(', ') + ') ' + stop.offset));
      }
    }
  }
  assert.equal(colormapSvgStops('custom', 'none', custom, true)[1].offset, '80.0%');
});

test('strict edit schema rejects prototype keys, arbitrary text and unbounded offsets', () => {
  const offsets = JSON.parse('{"__proto__":{"polluted":true},"constructor":{},"prototype":{}}');
  offsets['view:lh-lat'] = { dx: 900, dy: -800, scale: 3 };
  offsets['view:rh-lat'] = { dx: NaN, dy: '50', scale: -1 };
  offsets['bad id'] = {};
  const raw = {
    brainStyle: '__proto__',
    colormapReversed: 'true',
    annotations: [{ id: 'bad"', label: 'Test', viewId: 'lh-lat', labelDx: 999, labelDy: -300 }],
    editState: {
      elementOffsets: offsets,
      hiddenElements: ['__proto__', 'constructor', 'prototype', 'x'.repeat(49), 'bad id', 'a', 'a'],
      colorbarOrientation: 'diagonal',
      textOverrides: {
        'colorbar:tick': 'wrong',
        'orient:constructor': 'wrong',
        'header:title': 'a'.repeat(180),
        'colorbar:label': 'Correct',
        dualLegend: 'wrong',
      },
    },
  };
  const clean = sanitizeRecipe(raw);
  assert.equal(clean.brainStyle, 'semi_inflated');
  assert.equal(clean.colormapReversed, false);
  assert.equal(clean.annotations[0].labelDx, 120);
  assert.equal(clean.annotations[0].labelDy, -120);
  assert.deepEqual(clean.editState, {
    elementOffsets: {
      'view:lh-lat': { dx: 180, dy: -180, scale: 1.6 },
      'view:rh-lat': { dx: 0, dy: 0, scale: 0.55 },
    },
    hiddenElements: ['a'],
    colorbarOrientation: 'horizontal',
    textOverrides: { 'header:title': 'a'.repeat(120), 'colorbar:label': 'Correct' },
  });
  assert.equal({}.polluted, undefined);
  const ids = Array.from({ length: 50 }, (_, index) => 'orient:view-' + index);
  const capped = sanitizeRecipe({
    editState: { hiddenElements: ids, textOverrides: Object.fromEntries(ids.map(id => [id, id])) },
  });
  assert.equal(capped.editState.hiddenElements.length, 32);
  assert.equal(Object.keys(capped.editState.textOverrides).length, 24);
  assert.deepEqual(sanitizeRecipe({}).editState, createDefaultEditState());
});

function editedRecipe() {
  return sanitizeRecipe({
    brainStyle: 'brainnet_smooth',
    colormapReversed: true,
    vmin: -2,
    vmax: 4,
    annotations: [{
      id: 'pin',
      viewId: 'lh-lat',
      label: 'Left',
      vertexIndex: 42,
      hemi: 'left',
      labelDx: 4.125,
      labelDy: -2.5,
    }],
    editState: {
      elementOffsets: {
        'view:lh-lat': { dx: 7.25, dy: -1.5, scale: 1.25 },
        'orient:lh-lat': { dx: -2, dy: 1 },
        'header:title': { dx: 2, dy: 3 },
        colorbar: { dx: -1, dy: 0 },
        dualLegend: { dx: 2, dy: 1 },
      },
      colorbarOrientation: 'vertical',
      hiddenElements: ['header:panelTag'],
      textOverrides: {
        'colorbar:label': 'Heat <&> "Test"',
        'header:title': 'Figure & </metadata>',
        'orient:lh-lat': '左外侧',
        'colorbar:tick': 'INVALID',
        dualLegend: 'INVALID',
      },
    },
  });
}

const testImages = { 'lh-lat': 'data:image/png;base64,AA==' };

test('all six styles, vector edits and label offsets round-trip through PNG and SVG', () => {
  const png = Uint8Array.from([
    137, 80, 78, 71, 13, 10, 26, 10,
    0, 0, 0, 0, 73, 68, 65, 84, 0, 0, 0, 0,
    0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
  ]);
  assert.equal(Object.keys(BRAIN_STYLES).length, 6);
  assert.equal(BRAIN_STYLES.brainnet_smooth.desc, 'BrainNet 风格 · 当前模板平滑');
  for (const style of Object.values(BRAIN_STYLES)) {
    assert.ok(Object.isFrozen(style));
    const recipe = { ...editedRecipe(), brainStyle: style.id, material: style.defaultMaterial };
    assert.deepEqual(extractRecipeFromPng(embedRecipeInPng(png, recipe)), recipe);
    assert.deepEqual(extractRecipeFromSvg(buildHybridSvg(recipe, testImages)), recipe);
  }
});

test('vertical gradient and data ticks are independent of semantic text and legend visibility', () => {
  const recipe = editedRecipe();
  const layout = computeJournalLayout(recipe);
  const last = layout.viewBoxes.at(-1);
  assert.ok(last.x + last.w < layout.cbar.x - 4);
  const svg = buildHybridSvg(recipe, testImages);
  assert.match(svg, /id="bf-cbar-grad-v" x1="0%" y1="100%" x2="0%" y2="0%"/);
  assert.ok(svg.includes('Heat &lt;&amp;&gt; &quot;Test&quot;'));
  assert.ok(svg.includes('>FDR</tspan> &lt; 0.05'));
  assert.doesNotMatch(svg, /INVALID|data-edit-id="header:panelTag"/);
  const ticks = [...svg.matchAll(/<text x="[^"]+" y="([^"]+)" text-anchor="start"[^>]*>([^<]+)</g)];
  assert.deepEqual(ticks.map(match => match[2]), ['−2.0', '−1.0', '0', '2.0', '4.0']);
  const ys = ticks.map(match => Number(match[1]));
  assert.deepEqual(ys, [...ys].sort((a, b) => b - a));
  const firstColor = colormapSvgStops('rdbu', 'none', null, true)[0].color;
  assert.ok(svg.includes('stop-color="' + firstColor + '"'));
  recipe.editState.hiddenElements = ['dualLegend'];
  const noLegend = buildHybridSvg(recipe, testImages);
  assert.doesNotMatch(noLegend, /data-edit-id="dualLegend"|>FDR</);
  assert.match(noLegend, /data-edit-id="colorbar"/);
  recipe.editState.hiddenElements = ['colorbar'];
  const noBar = buildHybridSvg(recipe, testImages);
  assert.doesNotMatch(noBar, /data-edit-id="colorbar"/);
  assert.match(noBar, /data-edit-id="dualLegend"/);
});

test('centered view scaling tracks projected cortical pins independently of text dragging', () => {
  const recipe = editedRecipe();
  const original = structuredClone(recipe);
  original.editState.elementOffsets = {};
  original.annotations[0].labelDx = 0;
  original.annotations[0].labelDy = 0;
  const projected = new Map([['pin', { imgNormX: 0.32, imgNormY: 0.43 }]]);
  const place = input => {
    const { viewBoxes, fontMm } = computeJournalLayout(input);
    return layoutAnnotationsForView(input.annotations, viewBoxes[0], fontMm, projected)[0];
  };
  const start = place(original);
  const moved = place(recipe);
  const { centerX, centerY } = computeJournalLayout(original).viewBoxes[0];
  const close = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-9);
  close(moved.px, centerX + (start.px - centerX) * 1.25 + 7.25);
  close(moved.py, centerY + (start.py - centerY) * 1.25 - 1.5);
  close(moved.tx, start.tx + 7.25 + 4.125);
  close(moved.ty, start.ty - 1.5 - 2.5);
  const svg = buildHybridSvg(recipe, testImages, { projectedAnnotations: projected });
  for (const [id, kind] of [
    ['view:lh-lat', 'view'], ['orient:lh-lat', 'orient'], ['ann:pin', 'annotation'],
    ['header:title', 'header'], ['colorbar', 'colorbar'], ['dualLegend', 'dualLegend'],
  ]) {
    assert.ok(svg.includes('data-edit-id="' + id + '" data-edit-kind="' + kind + '"'));
  }
  assert.ok(svg.includes('translate(7.25 -1.5)'));
  assert.ok(svg.includes('scale(1.25)'));
  assert.ok(svg.includes('translate(-2 1)'));
  assert.ok(svg.includes('左外侧'));
  assert.ok(svg.includes('points="' + moved.px + ',' + moved.py + ' ' + moved.tx + ','));
  recipe.editState.hiddenElements.push('view:lh-lat');
  const hidden = buildHybridSvg(recipe, testImages);
  assert.doesNotMatch(hidden, /data-edit-id="(view:lh-lat|ann:pin)"/);
  assert.match(hidden, /data-edit-id="orient:lh-lat"/);
});

test('AI applies style defaults, keeps explicit overrides and rejects unknown styles', () => {
  const before = createDefaultRecipe();
  const recipePatch = { brainStyle: 'glass_brain', colormapReversed: true, inflation: 0.3 };
  const result = validateAndApplyAiPatch(before, { recipePatch });
  assert.equal(result.nextRecipe.material, 'glass');
  assert.equal(result.nextRecipe.inflation, 0.3);
  assert.equal(result.nextRecipe.colormapReversed, true);
  assert.deepEqual(result.changedTabs, ['layout', 'style']);
  const undo = createAiUndoRecord(before, result, null);
  assert.deepEqual(recipeBeforeAiChange(result.nextRecipe, undo), before);
  const invalid = { brainStyle: 'unknown', colormapReversed: 1 };
  const rejected = validateAndApplyAiPatch(before, { recipePatch: invalid });
  assert.deepEqual(rejected.rejectedKeys, Object.keys(invalid));
});

test('hemisphere morph caches stay local, update bounds and preserve significant glass alpha', () => {
  const { positions, indices } = noisyClosedMesh();
  function hemisphere() {
    const count = positions.length / 3;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions.slice(), 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 4), 4));
    geometry.setAttribute('concavity', new THREE.BufferAttribute(new Float32Array(count), 1));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.computeVertexNormals();
    const material = new THREE.MeshStandardMaterial({ vertexColors: true });
    const parcelIds = new Uint16Array(count).fill(1);
    parcelIds[0] = 2;
    return {
      geometry,
      basePositions: positions,
      inflPositions: positions.map(value => value * 1.1),
      indices,
      parcelIds,
      sigMask: new Uint8Array(count),
      material,
      ...createCorticalMeshes(geometry, material, 'left'),
      contour: {},
    };
  }
  const template = { left: hemisphere(), right: hemisphere() };
  const renderer = Object.create(StudioBrainRenderer.prototype);
  Object.assign(renderer, {
    getActiveTemplate: () => template,
    keyLight: {},
    fillLight: {},
    hemiLight: {},
    rimLight: {},
    contourMaterial: { color: new THREE.Color() },
  });
  const { left, right } = template;
  const base = { ...createDefaultRecipe(), contourEnabled: false, inflation: 0 };
  renderer.applyOverlayAndStyle(null, base);
  assert.equal(left.smoothedPositions, undefined);
  assert.equal(right.parcelEdgeMask, undefined);
  renderer.applyOverlayAndStyle(null, { ...base, brainStyle: 'brainnet_smooth' });
  const cache = left.smoothedPositions;
  assert.notEqual(cache, right.smoothedPositions);
  assert.equal(left.material.roughness, 0.6);
  assert.ok(left.bounds.max[0] <= -2.5);
  assert.ok(right.bounds.min[0] >= 2.5);
  renderer.applyOverlayAndStyle(null, { ...base, brainStyle: 'porcelain_block' });
  assert.ok(left.blockPositions instanceof Float32Array);
  assert.ok(left.parcelEdgeMask instanceof Uint8Array);
  assert.equal(left.parcelEdgeMask[0], 1);
  assert.ok(Math.abs(left.geometry.attributes.color.getX(0) - 0.915 * 0.93) < 1e-6);
  renderer.applyMorph(0.5, 'brainnet_smooth');
  assert.equal(left.smoothedPositions, cache);
  assert.equal(left.geometry.attributes.normal.count, positions.length / 3);
  const data = {
    type: 'parcel',
    hasPValues: true,
    effectById: new Map([[2, 1]]),
    statById: new Map([[2, 0.01]]),
  };
  for (const option of [{ brainStyle: 'glass_brain' }, { material: 'glass' }]) {
    renderer.applyOverlayAndStyle(data, { ...base, ...option });
    const { mesh, sigMesh, material, geometry } = left;
    assert.equal(mesh.renderOrder, 2);
    assert.equal(material.opacity, 0.34);
    assert.equal(material.transparent, true);
    assert.equal(material.depthWrite, false);
    assert.equal(material.depthTest, true);
    assert.equal(sigMesh.visible, true);
    assert.equal(sigMesh.renderOrder, 1);
    assert.equal(sigMesh.material.opacity, 1);
    assert.equal(sigMesh.material.transparent, false);
    assert.equal(sigMesh.material.depthWrite, true);
    assert.equal(sigMesh.material.depthTest, true);
    for (const name of ['color', 'position', 'normal']) {
      assert.equal(geometry.attributes[name], sigMesh.geometry.attributes[name]);
    }
    assert.equal(geometry.attributes.color.getW(0), 1);
    const opaque = sigMesh.geometry;
    assert.ok(opaque.drawRange.count > 0);
    assert.ok(geometry.drawRange.count > 0);
    assert.equal(opaque.drawRange.count + geometry.drawRange.count, indices.length);
    for (const pass of [opaque, geometry]) {
      for (let face = 0; face < pass.drawRange.count; face += 3) {
        const triangle = pass.index.array.subarray(face, face + 3);
        assert.equal(triangle.includes(0), pass === opaque);
      }
    }
    assert.match(buildHybridSvg({ ...base, ...option, contourEnabled: true }, testImages),
      /opaque \+ contour/);
    renderer.applyOverlayAndStyle(null, base);
    assert.equal(sigMesh.visible, false);
    assert.equal(material.opacity, 1);
    assert.equal(material.transparent, false);
    assert.equal(material.depthWrite, true);
    assert.deepEqual(geometry.index.array, indices);
  }
});

test('data identity detects changed bytes, source names, modes and demo substitutions', () => {
  const text = 'region,value\n1,0.123';
  const contentHash = fingerprintData(text);
  const original = { sourceName: 'MyStudy.csv', mode: 'csv', contentHash, isDemo: false };
  assert.match(contentHash, /^[a-f0-9]{16}$/);
  assert.equal(contentHash, fingerprintData(new TextEncoder().encode(text)));
  assert.notEqual(fingerprintData(new Uint8Array([0, 255])), fingerprintData(new Uint8Array([0])));
  const recipe = sanitizeRecipe({ dataIdentity: original });
  assert.deepEqual(recipe.dataIdentity, original);
  assert.deepEqual(extractRecipeFromSvg(buildHybridSvg(recipe, testImages)).dataIdentity, original);
  assert.equal(dataMismatch(original, original), null);
  assert.equal(dataMismatch({ mode: 'csv' }, original), null);
  for (const change of [
    { sourceName: 'Schaefer100_demo.csv' },
    { contentHash: fingerprintData(text + '4') },
    { mode: 'nifti' },
    { isDemo: true },
  ]) {
    const current = { ...original, ...change };
    assert.deepEqual(dataMismatch(original, current), {
      expectedName: original.sourceName,
      currentName: current.sourceName,
    });
  }
  const sha = 'a9'.repeat(32);
  assert.equal(sanitizeRecipe({ dataIdentity: { contentHash: sha } }).dataIdentity.contentHash, sha);
  assert.equal(sanitizeRecipe({ dataIdentity: { contentHash: '<script>' } }).dataIdentity, null);
});

test('orthographic visibility uses the closest parcel and never changes the recipe anchor', () => {
  const renderer = Object.create(StudioBrainRenderer.prototype);
  const geometry = new THREE.BufferGeometry();
  const vertices = [
    -3, -3, 5, 3, -3, 5, 0, 3, 5,
    -5, -5, 0, 5, -5, 0, 0, 5, 0,
    0, 0, 0, 2, 0, 0,
  ];
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex([0, 1, 2, 3, 4, 5]);
  const material = new THREE.MeshStandardMaterial();
  geometry.computeVertexNormals();
  const left = {
    geometry,
    material,
    indices: geometry.index.array,
    ...createCorticalMeshes(geometry, material, 'left'),
    parcelIds: [1, 1, 1, 2, 2, 2, 2, 2],
  };
  renderer.camera = new THREE.OrthographicCamera(-6, 6, 6, -6, 1, 100);
  renderer.camera.position.z = 20;
  renderer.camera.updateMatrixWorld();
  renderer.raycaster = new THREE.Raycaster();
  renderer.getActiveTemplate = () => ({ left, regions: [] });
  renderer._configureCameraForView = () => ({ hemi: 'left' });
  const ann = {
    id: 'back', viewId: 'lh-lat', regionId: 2, hemi: 'left', vertexIndex: 6, label: 'Back',
  };
  const initial = renderer.projectVertexToView(ann.viewId, ann.hemi, ann.vertexIndex);
  assert.equal(initial.occluded, true);
  assert.equal(renderer.projectAnnotationForView({ ...ann, regionId: null }, ann.viewId), null);
  const fallback = renderer.projectAnnotationForView(ann, ann.viewId);
  assert.equal(fallback.visible, true);
  assert.equal(fallback.usedFallback, true);
  assert.notEqual(fallback.imgNormX, initial.imgNormX);
  assert.equal(ann.vertexIndex, 6);
  const exported = renderer.projectAnnotationForView(ann, ann.viewId, {
    widthPx: 3200, heightPx: 2400,
  });
  assert.deepEqual(exported, fallback);
  left.parcelIds.fill(1);
  left.parcelIds[6] = 2;
  assert.equal(renderer.projectAnnotationForView(ann, ann.viewId), null);
  const recipe = { ...createDefaultRecipe(), annotations: [ann] };
  const projectedAnnotations = new Map([[ann.id, initial]]);
  const svg = buildHybridSvg(recipe, testImages, { projectedAnnotations });
  assert.doesNotMatch(svg, /data-edit-id="ann:back"/);
  left.parcelIds.fill(2);
  const same = renderer.projectAnnotationForView(ann, ann.viewId);
  assert.deepEqual(same, { imgNormX: 0.5, imgNormY: 0.5, visible: true });
});

test('overlapping views pick front to back through transparent and letterboxed areas', () => {
  const base = { id: 'bottom', x: 0, y: 0, w: 40, h: 30 };
  const boxes = [
    base,
    { ...base, id: 'top', x: 6, w: 60 },
    { ...base, id: 'hidden', hidden: true },
  ];
  const attempts = [];
  const hit = pickVisibleView(boxes, 30, 15, (viewId, x, y) => {
    attempts.push([viewId, x, y]);
    return viewId === 'bottom' ? { viewId } : null;
  });
  assert.equal(hit.viewId, 'bottom');
  assert.deepEqual(attempts, [['top', 0.35, 0.5], ['bottom', 0.75, 0.5]]);
  assert.equal(pickVisibleView(boxes, 12, 15, id => id), 'bottom');
  assert.equal(pickVisibleView(boxes, 30, 15, id => id), 'top');
  assert.equal(pickVisibleView(boxes, 30, 15, () => null), null);
});

test('glass style normalization respects an explicit manual or AI material choice', () => {
  const conflict = { brainStyle: 'glass_brain', material: 'clay' };
  const glass = sanitizeRecipe(conflict);
  assert.equal(glass.material, 'glass');
  assert.equal(reconcileStyleAndMaterial(conflict, 'material').brainStyle, 'semi_inflated');
  for (const material of ['clay', 'porcelain']) {
    const result = validateAndApplyAiPatch(glass, { recipePatch: { material } });
    assert.equal(result.nextRecipe.material, material);
    assert.equal(result.nextRecipe.brainStyle, 'semi_inflated');
    assert.deepEqual(result.rejectedKeys, []);
  }
});

test('AI reads displayed strings, clears overrides and undoes only its own history entry', () => {
  const before = editedRecipe();
  const overrides = before.editState.textOverrides;
  overrides['header:panelTag'] = 'B';
  const context = buildCompactStudioContext(before).recipe;
  assert.equal(context.panelTag, 'B');
  overrides['header:title'] = 'Displayed title';
  assert.equal(buildCompactStudioContext(before).recipe.title, 'Displayed title');
  assert.equal(context.metricLabel, overrides['colorbar:label']);
  const recipePatch = { title: before.title, panelTag: 'C', metricLabel: 'Changed' };
  const result = validateAndApplyAiPatch(before, { recipePatch });
  assert.deepEqual(result.nextRecipe.editState.textOverrides, { 'orient:lh-lat': '左外侧' });
  const record = { type: 'ai', id: 18, ...createAiUndoRecord(before, result, null) };
  const current = structuredClone(result.nextRecipe);
  const vector = { type: 'vector', before: { editState: structuredClone(current.editState) } };
  current.editState.elementOffsets.colorbar.dx = 12;
  const history = [record, vector];
  assert.equal(undoStudioChange(current, history, 19), null);
  assert.equal(history.length, 2);
  const compared = recipeBeforeAiChange(current, record);
  const undone = undoStudioChange(current, history, 18).recipe;
  assert.deepEqual(undone, compared);
  assert.deepEqual(undone.editState.textOverrides, overrides);
  assert.equal(undone.editState.elementOffsets.colorbar.dx, 12);
  assert.equal(history.length, 1);
  assert.deepEqual(undoStudioChange(undone, history).recipe, before);
  assert.equal(history.length, 0);
  const keys = ['brainStyle', 'inflation', 'material', 'concavityStrength'];
  const snapshot = Object.fromEntries(keys.map(key => [key, before[key]]));
  const manual = { type: 'manual', before: snapshot };
  const changed = {
    ...before, brainStyle: 'glass_brain', inflation: 0.15, material: 'glass', concavityStrength: 0.28,
  };
  assert.deepEqual(undoStudioChange(changed, [manual]).recipe, before);
});

test('CVD preserves short transitions and their mirrored midpoints in both gradient formats', () => {
  const custom = {
    type: 'sequential',
    stops: [[0, '#000'], [0.19, '#000'], [0.2, '#fff'], [0.21, '#000'], [1, '#000']],
  };
  for (const reversed of [true, false]) {
    const stops = colormapSvgStops('custom', 'deuteranopia', custom, reversed);
    const css = colormapCssGradient('custom', 'deuteranopia', custom, reversed);
    const positions = stops.map(stop => parseFloat(stop.offset));
    assert.deepEqual(positions, [...new Set(positions)].sort((a, b) => a - b));
    const center = reversed ? 80 : 20;
    for (const delta of [-1, -0.5, 0, 0.5, 1]) {
      const stop = stops[positions.indexOf(center + delta)];
      assert.ok(css.includes(stop.offset));
      if (delta === 0) assert.equal(stop.color, '#ffffff');
    }
    for (let index = 0; index <= 16; index++) assert.ok(positions.includes(index * 6.25));
  }
});

test('tiny ticks, asymmetric scales and narrow ranges preserve five distinct labels', () => {
  for (const [min, max] of [[-0.0004, 0.0004], [-0.000004, 2], [123, 123.000004]]) {
    const ticks = computeColorbarTicks(min, max);
    const labels = ticks.map(tick => formatTickNumber(tick.value, (max - min) / 4));
    assert.equal(new Set(labels).size, 5);
    assert.equal(labels.includes('0'), min < 0);
    const svg = buildHybridSvg({ ...createDefaultRecipe(), vmin: min, vmax: max }, testImages);
    for (const label of labels) assert.ok(svg.includes('>' + label + '</text>'));
  }
});

test('native export sizes use fitted transformed boxes, 4:3 alignment and actual GPU limits', () => {
  const recipe = sanitizeRecipe({
    customLayout: { widthMm: 260, heightMm: 180 }, hemisphereFilter: 'left',
  });
  const { viewBoxes } = computeJournalLayout(recipe);
  const large = exportViewDimensions(viewBoxes, 600, 8192);
  assert.equal(large.widthPx, 2920);
  assert.equal(large.heightPx, 2190);
  assert.equal(large.effectiveDpi, 600);
  const capped = exportViewDimensions(viewBoxes, 600, 2048);
  assert.equal(capped.widthPx, 2048);
  assert.equal(capped.effectiveDpi, Math.floor(2048 * 25.4 / 123.5));
  const wide = [{ w: 240, h: 30 }, { w: 260, h: 260, hidden: true }];
  assert.equal(exportViewDimensions(wide, 600, 8192).widthPx, 948);
  assert.equal(exportViewDimensions([{ w: 220, h: 200 }], 600, 8192).widthPx, 3600);
});

test('illegal XML characters are removed before SVG composition and parser errors block mounting', () => {
  const invalid = '\u0000\u0001\u000b\u000c\u001f\ufffe\uffff';
  assert.equal(stripIllegalXmlChars('A' + invalid + '\t\nB'), 'A\t\nB');
  const recipe = editedRecipe();
  recipe.title = 'A' + invalid + 'B';
  recipe.editState.textOverrides['header:title'] = recipe.title;
  recipe.annotations[0].label = recipe.title;
  const svg = buildHybridSvg(recipe, testImages);
  assert.doesNotThrow(() => parseXML(svg));
  assert.equal(extractRecipeFromSvg(svg).title, 'AB');
  assert.equal(extractRecipeFromSvg(svg).annotations[0].label, 'AB');
  assert.throws(() => parseStudioSvg(svg, {
    parseFromString(input, type) {
      assert.equal(type, 'image/svg+xml');
      assert.equal(input, svg);
      return { querySelector: selector => selector === 'parsererror' };
    },
  }), /SVG 解析失败/);
});

test('Taubin ignores duplicate faces and preserves the centroid and RMS of open surfaces', () => {
  const { positions, indices } = noisyClosedMesh();
  const repeated = [...indices, ...indices.slice(0, 3), ...indices.slice(3, 6).reverse()];
  assert.deepEqual(
    computeTaubinSmoothedPositions(positions, repeated),
    computeTaubinSmoothedPositions(positions, indices)
  );
  const open = [0, 0, 3, 4, 0, 3, 2, 5, 4, 0, 3, 7, 2, 2, 10];
  function measures(points) {
    const vertices = [];
    const center = new THREE.Vector3();
    for (let index = 0; index < points.length; index += 3) {
      const point = new THREE.Vector3().fromArray(points, index);
      center.add(point);
      vertices.push(point);
    }
    center.divideScalar(vertices.length);
    const sum = vertices.reduce((total, point) => total + center.distanceToSquared(point), 0);
    return { center, rms: Math.sqrt(sum / vertices.length) };
  }
  const before = measures(open);
  for (const faces of [
    [0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4],
    [0, 1, 4, 1, 2, 4, 1, 3, 4],
  ]) {
    const after = measures(computeTaubinSmoothedPositions(open, faces, 4));
    assert.ok(before.center.distanceTo(after.center) < 1e-5);
    assert.ok(Math.abs(before.rms - after.rms) < 1e-5);
  }
});

test('six crowded labels occupy disjoint intervals on at most four tiers before manual offsets', () => {
  const { viewBoxes, fontMm } = computeJournalLayout(createDefaultRecipe());
  const box = viewBoxes[0];
  const annotations = Array.from({ length: 6 }, (_, index) => ({
    id: String(index), viewId: box.id, normX: 0.5, normY: 0.2, label: 'Region ' + index,
  }));
  const placed = layoutAnnotationsForView(annotations, box, fontMm);
  assert.equal(placed.length, 6);
  assert.equal(new Set(placed.map(item => [item.tx, item.ty].join(','))).size, 6);
  assert.ok(new Set(placed.map(item => item.ty)).size <= 4);
  const intervals = placed.map(item => {
    const width = item.label.length * fontMm * 0.56 + 2.6;
    const shift = { start: 0, middle: 0.5, end: 1 }[item.anchor];
    const left = item.tx - width * shift;
    return { left, right: left + width, y: item.ty };
  });
  for (const [index, first] of intervals.entries()) {
    assert.ok(first.left >= box.cellX && first.right <= box.cellX + box.cellW);
    for (const second of intervals.slice(index + 1)) {
      if (Math.abs(first.y - second.y) >= 2.6 - 1e-6) continue;
      assert.ok(first.right <= second.left || second.right <= first.left);
    }
  }
  annotations[1].labelDx = 1.5;
  annotations[1].labelDy = 3;
  const moved = layoutAnnotationsForView(annotations, box, fontMm);
  assert.equal(moved[1].tx, placed[1].tx + 1.5);
  assert.equal(moved[1].ty, placed[1].ty + 3);
});

test('darkroom subscribe foreground and background exceed a 4.6:1 contrast ratio', () => {
  const css = readFileSync(new URL('../src/studio/studio.css', import.meta.url), 'utf8');
  const selector = 'body[data-stage-bg="darkroom"] #studioSubscribeBar button[type="submit"]';
  const rule = css.split(selector + ' {')[1].split('}')[0];
  assert.match(rule, /background: var\(--st-accent\)/);
  assert.match(rule, /color: #ffffff/);
  const color = rule.match(/--st-accent: #([0-9a-f]{6})/)[1];
  const channels = color.match(/../g).map(hex => {
    const value = parseInt(hex, 16) / 255;
    if (value <= 0.04045) return value / 12.92;
    return Math.pow((value + 0.055) / 1.055, 2.4);
  });
  const luminance = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  assert.ok(1.05 / (luminance + 0.05) >= 4.6);
});

test('the persistent vector host releases capture on abort, blur and remount, resize closes input',
  context => {
    function element() {
      const listeners = new Map();
      return {
        dataset: {},
        style: {},
        classList: { toggle() {} },
        addEventListener(name, handler) {
          listeners.set(name, handler);
        },
        emit(name, event) {
          listeners.get(name)?.(event);
        },
        setAttribute() {},
        querySelector() { return null; },
        querySelectorAll() { return []; },
        getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 80 }; },
        remove() { this.removed = true; },
        select() {},
        blur() { this.emit('blur'); },
        append() {},
      };
    }
    const host = element();
    const captures = new Set();
    host.setPointerCapture = pointer => captures.add(pointer);
    host.hasPointerCapture = pointer => captures.has(pointer);
    host.releasePointerCapture = pointer => captures.delete(pointer);
    const mode = element();
    mode.dataset.editorMode = 'edit';
    const doc = element();
    const input = element();
    const group = element();
    group.ownerSVGElement = { ...element(), viewBox: { baseVal: { width: 100 } } };
    group.dataset = { editId: 'header:title', editKind: 'header' };
    group.closest = () => group;
    doc.body = element();
    doc.getElementById = id => id === 'svgHost' ? host : element();
    doc.querySelectorAll = selector => selector === '[data-editor-mode]' ? [mode] : [];
    doc.createElement = () => input;
    const windowStub = element();
    let resize;
    class Observer {
      constructor(callback) {
        resize = callback;
      }
      observe(target) {
        assert.equal(target, host);
      }
    }
    const globals = {
      document: doc, window: windowStub, ResizeObserver: Observer, innerWidth: 800,
    };
    for (const [name, value] of Object.entries(globals)) {
      const prior = Object.getOwnPropertyDescriptor(globalThis, name);
      context.after(() => {
        if (prior) Object.defineProperty(globalThis, name, prior);
        else delete globalThis[name];
      });
      globalThis[name] = value;
    }
    const editor = createVectorEditor({
      state: { recipe: createDefaultRecipe(), history: [] },
      compose: () => assert.fail('aborted drag must not commit'),
      record: () => assert.fail('aborted drag must not record history'),
      sound: { playLensSwitch() {} },
      undo() {},
    });
    mode.emit('click');
    const pointer = { pointerId: 4, button: 0, isPrimary: true, target: group };
    for (const abort of [
      editor.cancelDrag,
      () => windowStub.emit('blur'),
      () => host.emit('pointercancel', pointer),
      () => host.emit('lostpointercapture', pointer),
    ]) {
      host.emit('pointerdown', pointer);
      assert.equal(captures.has(4), true);
      abort();
      assert.equal(captures.size, 0);
    }
    host.emit('dblclick', { target: group });
    resize();
    assert.equal(input.removed, true);
    input.removed = false;
    host.emit('dblclick', { target: group });
    windowStub.emit('resize');
    assert.equal(input.removed, true);
  });
