import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseXML } from '../src/surface-format-xml.js';
import { decodeSurfaceTemplate } from '../src/surface-data.js';
import {
  auditColormapUniformity,
  CATEGORICAL_PALETTES,
  COLORMAP_LIST,
  COLORMAPS,
  sampleColormap,
} from '../src/studio/colormaps.js';
import {
  createDefaultRecipe,
  extractRecipeFromSvg,
  JOURNAL_WIDTH_PRESETS,
  PAPER_THEMES,
  sanitizeRecipe,
} from '../src/studio/recipe.js';
import {
  ARCHETYPE_GROUP_LIST,
  ARCHETYPE_LIST,
  getArchetype,
  getArchetypesByGroup,
  isValidArchetype,
} from '../src/studio/archetypes/registry.js';
import {
  buildFlatmapBorderSvg,
  buildFlatmapBuffers,
  projectHemisphereTo2D,
} from '../src/studio/archetypes/cortical-flatmap.js';
import { renderConnectogramSvg } from '../src/studio/archetypes/connectogram-2d.js';
import { renderMatrixSvg } from '../src/studio/archetypes/matrix-2d.js';
import {
  buildParcelStatVolume,
  buildSliceMosaicSvg,
  computeSliceMosaicSpec,
  extractMarchingSquaresContours,
  sampleT1wAndStatSlice,
} from '../src/studio/archetypes/slice-montage.js';
import {
  computeVolumeMipSlice,
  GLASS_BRAIN_OUTLINES_MM,
  renderGlassMipSvg,
} from '../src/studio/archetypes/glass-mip-2d.js';
import { buildArchetypeComposition } from '../src/studio/archetype-composer.js';
import { buildHybridSvg, computeArchetypeBodyBox } from '../src/studio/svg-composer.js';
import {
  generateBibtexCitations,
  generateMethodsText,
  resolveColormapCitation,
} from '../src/studio/methods-generator.js';
import { buildDemoConnectome } from '../src/studio/connectome.js';
import { buildSyntheticMniStatVolume } from '../src/studio/demo-datasets.js';

test('registry exposes 4 pure anatomical brain-map archetypes across 2 groups', () => {
  assert.equal(ARCHETYPE_LIST.length, 4);
  assert.equal(ARCHETYPE_GROUP_LIST.length, 2);
  const grouped = getArchetypesByGroup();
  const totalInGroups = grouped.reduce((sum, g) => sum + g.archetypes.length, 0);
  assert.equal(totalInGroups, 4);
  assert.equal(isValidArchetype('cortical_3d'), true);
  assert.equal(isValidArchetype('cortical_flatmap'), true);
  assert.equal(isValidArchetype('slice_montage'), true);
  assert.equal(isValidArchetype('glass_mip_2d'), true);
  assert.equal(isValidArchetype('connectogram_2d'), false);
  assert.equal(isValidArchetype('matrix_2d'), false);
  assert.equal(isValidArchetype('nonexistent_plot'), false);
  assert.equal(getArchetype('unknown'), null);
  for (const item of ARCHETYPE_LIST) {
    assert.ok(item.pillLabel && item.pillLabel.length <= 8);
    assert.ok(item.iconSvg.includes('<svg') && item.iconSvg.includes('</svg>'));
    assert.ok(!item.iconSvg.includes('<defs'));
    assert.doesNotThrow(() => parseXML(item.iconSvg));
  }
});

test('colormaps: 17 perceptual palettes, zero jet/rainbow, Oklab audit & categorical palettes', () => {
  assert.equal(COLORMAP_LIST.length, 17);
  for (const id of [
    'roma', 'bam', 'icefire', 'lipari', 'magma', 'cividis', 'vik', 'rdbu',
    'brainchart', 'sa_axis', 'berlin',
  ]) {
    assert.ok(Object.hasOwn(COLORMAPS, id), `Expected palette ${id}`);
    const rgb = sampleColormap(id, 0.5, 'none');
    assert.equal(rgb.length, 3);
    assert.ok(rgb.every(ch => Number.isFinite(ch) && ch >= 0 && ch <= 1));
  }
  assert.equal(Object.hasOwn(COLORMAPS, 'jet'), false);
  assert.equal(Object.hasOwn(COLORMAPS, 'rainbow'), false);

  assert.equal(CATEGORICAL_PALETTES.yeo7_official.length, 7);
  assert.equal(CATEGORICAL_PALETTES.yeo7_porcelain.length, 7);
  assert.equal(CATEGORICAL_PALETTES.okabe_ito.length, 8);

  const goodAudit = auditColormapUniformity(COLORMAPS.viridis.stops, 'sequential');
  assert.equal(goodAudit.ok, true);
  const badJet = auditColormapUniformity([
    [0, 0, 0, 255],
    [0.25, 0, 255, 255],
    [0.5, 0, 255, 0],
    [0.75, 255, 255, 0],
    [1, 255, 0, 0],
  ], 'sequential');
  assert.equal(badJet.ok, false);
  assert.ok(typeof badJet.warning === 'string' && badJet.warning.length > 0);
});

test('cortical-flatmap: real fsLR32k inflated mesh unfolds cleanly with vector parcel borders', () => {
  const bytes = new Uint8Array(
    readFileSync(new URL('../public/surface/fsLR32k-left-inflated.bin.gz', import.meta.url))
  );
  const mesh = decodeSurfaceTemplate(bytes);
  const origTris = mesh.indices.length / 3;

  const flat = buildFlatmapBuffers(mesh.positions, mesh.indices, 'left', 'flatmap');
  const flatTris = flat.indices.length / 3;
  assert.ok(flatTris > origTris * 0.95);
  assert.ok(flat.spanU > 80 && flat.spanV > 60);

  const labels = new Uint16Array(mesh.positions.length / 3);
  for (let i = 0; i < labels.length; i++) labels[i] = (i % 7) + 1;
  const proj = projectHemisphereTo2D(mesh.positions, mesh.indices, 'left', 'flatmap');
  const borderSvg = buildFlatmapBorderSvg(proj.uv, proj.keptIndices, labels, proj.bounds, {
    x: 0, y: 0, w: 80, h: 60,
  });
  assert.match(borderSvg, /^<path d="M/);
});

test('connectogram-2d and matrix-2d produce clean XML and honor split-triangle and color settings', () => {
  const recipe = createDefaultRecipe();
  recipe.connectome.enabled = true;
  recipe.connectome.posColor = '#c0392b';
  recipe.connectome.negColor = '#1f618d';
  const demo = buildDemoConnectome();
  const box = { x: 4, y: 10, w: 100, h: 100 };

  const conn = renderConnectogramSvg(demo, recipe, box);
  assert.doesNotThrow(() => parseXML(`<svg xmlns="http://www.w3.org/2000/svg">${conn.svg}</svg>`));
  assert.match(conn.svg, /#c0392b/);
  assert.match(conn.svg, /#1f618d/);

  const mat = renderMatrixSvg(demo, recipe, box, { splitTriangle: true });
  assert.doesNotThrow(() => parseXML(`<svg xmlns="http://www.w3.org/2000/svg">${mat.svg}</svg>`));
  assert.equal(mat.stats.nodeCount, 18);
});

test('slice-montage and glass-mip-2d sample synthetic MNI152 volume and extract vector contours', () => {
  const recipe = { ...createDefaultRecipe(), vmin: -4, vmax: 4, effectThreshold: 1.5 };
  const vol = buildSyntheticMniStatVolume();
  const spec = computeSliceMosaicSpec({ axis: 'z', count: 6 });
  assert.equal(spec.sliceCoords.length, 6);
  assert.equal(spec.includeScout, true);

  const sagSpec = computeSliceMosaicSpec({ axis: 'x', count: 6 });
  assert.equal(sagSpec.includeScout, false);

  const sample = sampleT1wAndStatSlice(null, vol, 'z', 24, recipe, { resolution: 64 });
  const contours = extractMarchingSquaresContours(sample.sigMask, sample.width, sample.height);
  assert.ok(contours.length > 10);

  // Verify buildParcelStatVolume maps cortical parcels cleanly with zero background spillover.
  const tinyAtlas = {
    name: 'tiny.nii.gz',
    dims: [4, 4, 4],
    affine: [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1],
    inverseAffine: [0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 1],
    data: new Float32Array(64),
  };
  tinyAtlas.data[21] = 7;
  tinyAtlas.data[22] = 12;
  const mapped = buildParcelStatVolume(
    tinyAtlas,
    new Map([[7, 0.85], [12, -0.6]]),
    new Map([[7, 0.002], [12, 0.2]]),
    true
  );
  assert.equal(mapped.isParcelMapped, true);
  assert.equal(mapped.hasPValues, true);
  assert.equal(mapped.maskData[21], 1);
  assert.equal(mapped.maskData[0], 0);
  assert.ok(Math.abs(mapped.data[21] - 0.85) < 1e-5);
  assert.ok(Math.abs(mapped.statData[21] - 0.002) < 1e-5);

  // Verify flood-fill exterior mask keeps dark interior sulcal/ventricular pixels opaque.
  const ringT1 = {
    dims: [16, 16, 4],
    affine: [10, 0, 0, -75, 0, 10, 0, -75, 0, 0, 10, -15, 0, 0, 0, 1],
    inverseAffine: [0.1, 0, 0, 7.5, 0, 0.1, 0, 7.5, 0, 0, 0.1, 1.5, 0, 0, 0, 1],
    data: new Float32Array(16 * 16 * 4),
    maxVal: 100,
  };
  for (let k = 0; k < 4; k++) {
    for (let j = 3; j <= 12; j++) {
      for (let i = 3; i <= 12; i++) {
        // Leave a dark interior hole at (7..8, 7..8) representing CSF / sulcus
        const isDarkInterior = i >= 7 && i <= 8 && j >= 7 && j <= 8;
        ringT1.data[i + j * 16 + k * 256] = isDarkInterior ? 2 : 90;
      }
    }
  }
  const ringSlice = sampleT1wAndStatSlice(ringT1, null, 'z', 0, recipe, {
    resolution: 32,
    bounds: { uMin: -75, uMax: 75, vMin: -75, vMax: 75 },
    includeOverlay: false,
  });
  const centerIdx = (Math.floor(ringSlice.height / 2) * ringSlice.width + Math.floor(ringSlice.width / 2)) * 4;
  assert.equal(ringSlice.rgba[centerIdx + 3], 255, 'Dark interior sulcus/CSF must remain opaque');
  assert.equal(ringSlice.rgba[3], 0, 'Exterior air corner must remain transparent');

  const mosaicSvg = buildSliceMosaicSvg(
    spec.sliceCoords.map(coordMm => ({
      isScout: false,
      coordMm,
      width: sample.width,
      height: sample.height,
      dataUrl: 'data:image/png;base64,AA==',
      contours,
    })),
    spec,
    recipe,
    { x: 4, y: 10, w: 170, h: 80 }
  );
  assert.doesNotThrow(() => parseXML(`<svg xmlns="http://www.w3.org/2000/svg">${mosaicSvg}</svg>`));

  assert.equal(Object.keys(GLASS_BRAIN_OUTLINES_MM).length, 4);
  const mip = computeVolumeMipSlice(vol, 'axial', recipe, { resolution: 48 });
  assert.equal(mip.width, 48);
  const glassSvg = renderGlassMipSvg(
    { mipDataUrls: { axial: 'data:image/png;base64,AA==' }, connectome: buildDemoConnectome(), layoutMode: 'lyrz' },
    recipe,
    { x: 4, y: 10, w: 170, h: 64 }
  );
  assert.doesNotThrow(() => parseXML(`<svg xmlns="http://www.w3.org/2000/svg">${glassSvg}</svg>`));
});

test('recipe, svg-composer, and archetype-composer round-trip all 3 non-3D brain-map archetypes', () => {
  assert.ok(JOURNAL_WIDTH_PRESETS.length >= 5);
  for (const [labelType, token] of [['p_fwe', '>FWE</tspan>'], ['p_spin', '>spin</tspan>']]) {
    const r = sanitizeRecipe({ ...createDefaultRecipe(), pLabelType: labelType });
    assert.equal(r.pLabelType, labelType);
    const svg = buildHybridSvg(r, {});
    assert.ok(svg.includes(token));
    assert.equal(extractRecipeFromSvg(svg).pLabelType, labelType);
  }

  const fakeRenderer = {
    renderFlatmapViews: () => [{
      hemi: 'left',
      label: 'Left Hemisphere (Flatmap)',
      dataUrl: 'data:image/png;base64,AA==',
      spanU: 140,
      spanV: 100,
    }],
  };

  for (const item of ARCHETYPE_LIST) {
    if (item.id === 'cortical_3d') continue;
    const recipe = sanitizeRecipe({ ...createDefaultRecipe(), archetype: item.id });
    const box = computeArchetypeBodyBox(recipe, item);
    assert.ok(box.widthMm >= 60 && box.heightMm >= 58);

    const comp = buildArchetypeComposition(
      recipe,
      { overlayData: { hasPValues: true }, connectomeData: buildDemoConnectome() },
      fakeRenderer,
      { rgbaToDataUrl: () => 'data:image/png;base64,AA==' }
    );
    assert.ok(comp);
    const svg = buildHybridSvg(recipe, {}, {
      archetypeContent: comp.archetypeContent,
      hasPValues: comp.hasPValues,
      connectomeLegend: comp.connectomeLegend,
    });
    assert.doesNotThrow(() => parseXML(svg));
    assert.equal(extractRecipeFromSvg(svg).archetype, item.id);
  }
});

test('methods-generator produces honest EN/ZH COBIDAS text and deduplicated BibTeX citations', () => {
  const recipe = sanitizeRecipe({
    ...createDefaultRecipe(),
    archetype: 'glass_mip_2d',
    colormap: 'roma',
    dualCoding: true,
    cvdMode: 'deuteranopia',
  });
  const en = generateMethodsText(recipe, {}, 'en');
  const zh = generateMethodsText(recipe, {}, 'zh');
  const bib = generateBibtexCitations(recipe, {});

  assert.match(en, /3D_brain Studio/);
  assert.match(en, /Crameri/);
  assert.match(zh, /3D_brain Studio/);
  assert.match(bib, /@article\{crameri2020/i);
  assert.match(bib, /@article\{taylor2023/i);
  assert.match(bib, /@article\{abraham2014/i);
  assert.equal(resolveColormapCitation('roma').citationKey, 'crameri2020');
});

test('Codex P0 regressions: zero fallback fabrication, exact parcel slice/Float64 p/zero, full-voxel MIP, unclipped glass & honest methods', () => {
  // P0-1: Real CSV mode without loaded Schaefer atlas must NEVER fabricate synthetic Gaussians
  const sliceRecipe = sanitizeRecipe({ ...createDefaultRecipe(), archetype: 'slice_montage' });
  const incompleteState = {
    mode: 'csv',
    isDemoData: false,
    mniT1Volume: { dims: [2, 2, 2], affine: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], inverseAffine: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], data: new Float32Array(8).fill(100), maxVal: 100 },
    parcelStatVolume: null,
    schaeferAtlasLoading: true,
    overlayData: { hasPValues: true },
  };
  const previewComp = buildArchetypeComposition(sliceRecipe, incompleteState, null, { isExport: false });
  assert.equal(previewComp.missingAsset, 'schaefer_atlas');
  assert.throws(
    () => buildArchetypeComposition(sliceRecipe, incompleteState, null, { isExport: true }),
    /Schaefer 100/
  );

  // P0-2: Parcel slice must NEVER blend opposite-sign neighbors, NEVER round p=0.01 to Float32 < 0.01, and preserve exact 0
  const atlas = {
    name: 'two_parcel.nii.gz',
    dims: [4, 2, 2],
    affine: [10, 0, 0, -15, 0, 10, 0, -5, 0, 0, 10, -5, 0, 0, 0, 1],
    inverseAffine: [0.1, 0, 0, 1.5, 0, 0.1, 0, 0.5, 0, 0, 0.1, 0.5, 0, 0, 0, 1],
    data: new Float32Array(16),
  };
  for (let k = 0; k < 2; k++) {
    for (let j = 0; j < 2; j++) {
      atlas.data[0 + j * 4 + k * 8] = 1; // x = -15: effect +1, p = 0.01 (NOT < 0.01!)
      atlas.data[1 + j * 4 + k * 8] = 2; // x = -5:  effect -1, p = 0.001 (significant)
      atlas.data[2 + j * 4 + k * 8] = 3; // x = +5:  effect 0,  p = 0.001 (exact zero parcel!)
    }
  }
  const parcelVol = buildParcelStatVolume(
    atlas,
    new Map([[1, 1.0], [2, -1.0], [3, 0.0]]),
    new Map([[1, 0.01], [2, 0.001], [3, 0.001]]),
    true
  );
  const t1 = { ...atlas, data: new Float32Array(16).fill(180), maxVal: 200 };
  const exactP01Recipe = sanitizeRecipe({
    ...createDefaultRecipe(),
    vmin: -1,
    vmax: 1,
    pThreshold: 0.01,
    dualCoding: false,
    unthresholded: false,
  });
  const slice = sampleT1wAndStatSlice(t1, parcelVol, 'z', 0, exactP01Recipe, {
    resolution: 40,
    bounds: { uMin: -20, uMax: 20, vMin: -10, vMax: 10 },
  });
  const midRow = Math.floor(slice.height / 2);
  // x = -15 => uFrac = 5/40 => px = 5: p === 0.01 is NOT < 0.01!
  assert.equal(slice.sigMask[midRow * slice.width + 5], 0, 'Float64 p=0.01 must NOT trigger p < 0.01');
  // x = -5 => uFrac = 15/40 => px = 15: p = 0.001 IS significant!
  assert.equal(slice.sigMask[midRow * slice.width + 15], 1, 'Parcel 2 with p=0.001 must be significant');
  // x = +5 => uFrac = 25/40 => px = 25: exact zero effect with p = 0.001 MUST NOT be deleted!
  assert.equal(slice.sigMask[midRow * slice.width + 25], 1, 'Exact zero parcel must remain valid');

  // P0-3: Full-voxel MIP never misses single 2mm voxel and hard-thresholds BEFORE max-abs
  const mipVol = {
    name: 'single_voxel_test.nii.gz',
    dims: [3, 3, 20],
    affine: [2, 0, 0, -2, 0, 2, 0, -2, 0, 0, 2, -20, 0, 0, 0, 1],
    inverseAffine: [0.5, 0, 0, 1, 0, 0.5, 0, 1, 0, 0, 0.5, 10, 0, 0, 0, 1],
    data: new Float32Array(3 * 3 * 20),
    statData: new Float32Array(3 * 3 * 20).fill(1),
    hasPValues: true,
    isParcelMapped: false,
  };
  // Place a huge INSIGNIFICANT voxel (val=5, p=0.8) and a smaller SIGNIFICANT voxel (val=1.5, p=0.001) on same axial ray!
  const insigIdx = 1 + 1 * 3 + 3 * 9;
  const sigIdx = 1 + 1 * 3 + 12 * 9;
  mipVol.data[insigIdx] = 5.0;
  mipVol.statData[insigIdx] = 0.8;
  mipVol.data[sigIdx] = 1.5;
  mipVol.statData[sigIdx] = 0.001;
  const hardMipRecipe = sanitizeRecipe({
    ...createDefaultRecipe(),
    vmin: -2,
    vmax: 2,
    pThreshold: 0.05,
    dualCoding: false,
    unthresholded: false,
  });
  const mip = computeVolumeMipSlice(mipVol, 'axial', hardMipRecipe, { resolution: 160 });
  const centerPx = Math.floor((0 - GLASS_BRAIN_OUTLINES_MM.axial.bounds.uMin) / (GLASS_BRAIN_OUTLINES_MM.axial.bounds.uMax - GLASS_BRAIN_OUTLINES_MM.axial.bounds.uMin) * mip.width);
  const centerPy = Math.floor((1 - (0 - GLASS_BRAIN_OUTLINES_MM.axial.bounds.vMin) / (GLASS_BRAIN_OUTLINES_MM.axial.bounds.vMax - GLASS_BRAIN_OUTLINES_MM.axial.bounds.vMin)) * mip.height);
  const centerAlpha = mip.rgba[(centerPy * mip.width + centerPx) * 4 + 3];
  assert.ok(centerAlpha > 200, 'Hard-threshold MIP must keep smaller significant voxel instead of letting large insignificant voxel mask it');

  // P0-4: Glass MIP SVG has NO <clipPath>, respects dark paper theme, and doesn't clamp nodes to 8%..92%
  const glassSvgDark = renderGlassMipSvg(
    { mipDataUrls: { axial: 'data:image/png;base64,AA==' }, connectome: buildDemoConnectome(), layoutMode: 'ortho' },
    hardMipRecipe,
    { x: 4, y: 10, w: 170, h: 64 },
    PAPER_THEMES.dark
  );
  assert.equal(glassSvgDark.includes('<clipPath'), false, 'Glass MIP must never clip statistical data');
  assert.ok(glassSvgDark.includes(PAPER_THEMES.dark.inkPrimary), 'Glass MIP must honor dark paper theme');
  assert.ok(glassSvgDark.includes('>Sagittal<'), 'Ortho mode sagittal panel must label whole-brain Sagittal');

  // P0-9: Sagittal slice labels P/A + mm units
  const sagSpec = computeSliceMosaicSpec({ axis: 'x', count: 4 });
  const sagSvg = buildSliceMosaicSvg(
    sagSpec.sliceCoords.map(coordMm => ({ isScout: false, coordMm, width: 64, height: 64, dataUrl: 'data:image/png;base64,AA==', contours: [] })),
    sagSpec,
    sliceRecipe,
    { x: 4, y: 10, w: 170, h: 60 }
  );
  assert.ok(sagSvg.includes('>P<') && sagSvg.includes('>A<'), 'Sagittal mosaic must label P/A');
  assert.ok(sagSvg.includes(' mm<'), 'Slice coordinate labels must include mm unit');

  // P0-7: Unthresholded + contour shows contour legend; p_bonf renders Bonf; methods honors hidden overlay, asymmetric range, sagittal no-scout & demo disclosure
  const unthreshContour = sanitizeRecipe({
    ...createDefaultRecipe(),
    unthresholded: true,
    contourEnabled: true,
    pLabelType: 'p_bonf',
  });
  const contourSvg = buildHybridSvg(unthreshContour, {});
  assert.ok(contourSvg.includes('>Bonf</tspan>') && contourSvg.includes('(contour)'), 'Unthresholded contour map must explain significance contours');
  assert.equal(contourSvg.includes('subthreshold faded'), false);

  const hiddenOverlayMethods = generateMethodsText(
    sanitizeRecipe({ ...createDefaultRecipe(), showSurfaceOverlay: false, connectome: { enabled: true } }),
    { isDemo: true, widthMm: 180, heightMm: 72, effectiveDpi: 450 },
    'en'
  );
  assert.equal(hiddenOverlayMethods.includes('mapped using'), false, 'Methods must not describe hidden overlay');
  assert.match(hiddenOverlayMethods, /180 mm × 72 mm/);
  assert.match(hiddenOverlayMethods, /450 DPI/);
  assert.match(hiddenOverlayMethods, /simulated demonstration dataset/);

  const asymMethods = generateMethodsText(
    sanitizeRecipe({ ...createDefaultRecipe(), vmin: -1, vmax: 3, zeroLock: true, archetype: 'slice_montage', sliceOrientation: 'sagittal' }),
    {},
    'en'
  );
  assert.equal(asymMethods.includes('symmetrically anchored at zero'), false);
  assert.match(asymMethods, /neutral colormap midpoint/);
  assert.equal(asymMethods.includes('sagittal scout'), false);
  assert.match(asymMethods, /86% overlay opacity/);
});
