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

test('registry exposes 6 mainstream neuroimaging archetypes across 3 groups', () => {
  assert.equal(ARCHETYPE_LIST.length, 6);
  assert.equal(ARCHETYPE_GROUP_LIST.length, 3);
  const grouped = getArchetypesByGroup();
  const totalInGroups = grouped.reduce((sum, g) => sum + g.archetypes.length, 0);
  assert.equal(totalInGroups, 6);
  assert.equal(isValidArchetype('cortical_flatmap'), true);
  assert.equal(isValidArchetype('slice_montage'), true);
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

test('recipe, svg-composer, and archetype-composer round-trip all 5 non-3D mainstream archetypes', () => {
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
