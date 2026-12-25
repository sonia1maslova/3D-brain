/**
 * Unified composition dispatcher for Studio v4's 9 non-3D figure archetypes.
 *
 * Keeps `studio-main.js` focused on UI orchestration while guaranteeing that
 * live preview, Hybrid/Pure SVG export, and 300/600 DPI PNG export all share
 * one deterministic millimeter layout & rendering path.
 */

import { applyCvdRgb } from './colormaps.js';
import {
  buildDemoConnectome,
  filterConnectomeForView,
  getModuleColor,
} from './connectome.js';
import { buildSyntheticMniStatVolume } from './demo-datasets.js';
import { computeArchetypeBodyBox } from './svg-composer.js';
import { getArchetype } from './archetypes/registry.js';
import {
  mapCsvToCerebellum,
  mapCsvToHippocampus,
  mapCsvToSubcortical,
  renderCerebellumFlatSvg,
  renderHippocampusUnfoldSvg,
  renderSubcortical2dSvg,
} from './archetypes/unfolded-structures.js';
import { renderConnectogramSvg } from './archetypes/connectogram-2d.js';
import { renderMatrixSvg } from './archetypes/matrix-2d.js';
import {
  buildSliceMosaicSvg,
  computeSliceMosaicSpec,
  extractMarchingSquaresContours,
  sampleT1wAndStatSlice,
} from './archetypes/slice-montage.js';
import { computeVolumeMipSlice, renderGlassMipSvg } from './archetypes/glass-mip-2d.js';

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function legendColorHex(hex, cvdMode) {
  const clean = String(hex || '#334155').replace(/^#/, '');
  if (!/^[0-9a-f]{6}$/i.test(clean)) return '#334155';
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const [cr, cg, cb] = applyCvdRgb(r, g, b, cvdMode);
  return '#' + [cr, cg, cb]
    .map(ch => Math.round(ch * 255).toString(16).padStart(2, '0'))
    .join('');
}

export function rgbaToPngDataUrl(rgba, width, height) {
  if (typeof document === 'undefined' || !rgba || !width || !height) return '';
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const imageData = ctx.createImageData(width, height);
  imageData.data.set(rgba);
  ctx.putImageData(imageData, 0, 0);
  return canvas.toDataURL('image/png');
}

function buildGraphLegendData(connectomeData, recipe) {
  const settings = recipe.connectome ?? {};
  if (!connectomeData?.nodes?.length || settings.showLegend === false) return null;
  const filtered = filterConnectomeForView(connectomeData, {
    edgeThresholdMode: settings.edgeThresholdMode ?? 'topPct',
    edgeThreshold: settings.edgeThreshold ?? 0.25,
    edgeTopPct: settings.edgeTopPct ?? 100,
  }, 'both');
  const modules = [...filtered.moduleIds]
    .sort((a, b) => a - b)
    .map(id => ({
      id,
      name: connectomeData.moduleNames?.[id] ?? `M${id}`,
      color: legendColorHex(getModuleColor(id), recipe.cvdMode),
    }));
  if (settings.nodeColorMode === 'uniform' && modules.length) {
    modules.splice(0, modules.length, {
      name: 'Nodes',
      color: legendColorHex(settings.nodeColor, recipe.cvdMode),
    });
  }
  return {
    modules,
    hasPos: filtered.posCount > 0,
    hasNeg: filtered.negCount > 0,
    posColor: legendColorHex(settings.posColor, recipe.cvdMode),
    negColor: legendColorHex(settings.negColor, recipe.cvdMode),
    edgeDashedNeg: Boolean(settings.edgeDashedNeg),
    solidFallback: false,
    edgeColorMode: settings.edgeColorMode ?? 'sign',
  };
}

function renderFlatmapBodySvg(sides, recipe, boxMm) {
  const gap = 3.5;
  const labelRoom = recipe.showOrientation ? 4.2 : 0.8;
  const count = sides.length;
  const totalSpanU = sides.reduce((sum, item) => sum + item.spanU, 0);
  const maxSpanV = Math.max(...sides.map(item => item.spanV), 1);
  const availW = Math.max(10, boxMm.w - gap * Math.max(0, count - 1));
  const availH = Math.max(10, boxMm.h - labelRoom);
  const scale = Math.min(availW / Math.max(1, totalSpanU), availH / maxSpanV);
  const usedW = totalSpanU * scale + gap * Math.max(0, count - 1);
  let cursorX = boxMm.x + (boxMm.w - usedW) * 0.5;
  const centerY = boxMm.y + availH * 0.5;
  const parts = ['<g id="archetype-cortical-flatmap">'];

  for (const side of sides) {
    const drawW = side.spanU * scale;
    const drawH = side.spanV * scale;
    const drawX = cursorX;
    const drawY = centerY - drawH * 0.5;
    const imgBox = { x: drawX, y: drawY, w: drawW, h: drawH };

    parts.push(
      `<g id="flatmap-${side.hemi}">`,
      `<image x="${drawX.toFixed(2)}" y="${drawY.toFixed(2)}" width="${drawW.toFixed(2)}" ` +
        `height="${drawH.toFixed(2)}" preserveAspectRatio="none" href="${escapeXml(side.dataUrl)}"/>`
    );

    if (recipe.flatmapShowBorders && side.buildBorderSvg) {
      const borderSvg = side.buildBorderSvg(imgBox, {
        stroke: '#334155',
        strokeWidth: 0.14,
        opacity: 0.34,
      });
      if (borderSvg) parts.push(borderSvg);
    }

    if (recipe.contourEnabled && recipe.showSurfaceOverlay !== false && side.buildSigContourSvg) {
      const sigSvg = side.buildSigContourSvg(imgBox, {
        stroke: recipe.contourColor || '#0f172a',
        strokeWidth: 0.32,
        opacity: 0.92,
      });
      if (sigSvg) parts.push(sigSvg);
    }

    if (recipe.showOrientation) {
      parts.push(
        `<text x="${(drawX + drawW * 0.5).toFixed(2)}" y="${(boxMm.y + availH + 2.8).toFixed(2)}" ` +
          `text-anchor="middle" font-size="2.35" font-weight="700" fill="#1e293b">` +
          `${escapeXml(side.label)}</text>`
      );
    }
    parts.push('</g>');
    cursorX += drawW + gap;
  }

  parts.push('</g>');
  return parts.join('\n');
}

function getNormalizedDemoStatVolume(state) {
  if (state.fallbackStatVolume) return state.fallbackStatVolume;
  const raw = buildSyntheticMniStatVolume();
  let peak = 0;
  for (let i = 0; i < raw.data.length; i++) {
    const abs = Math.abs(raw.data[i]);
    if (abs > peak) peak = abs;
  }
  if (peak > 1e-6) {
    const scaled = new Float32Array(raw.data.length);
    const inv = 1 / peak;
    for (let i = 0; i < raw.data.length; i++) {
      scaled[i] = raw.data[i] * inv;
    }
    state.fallbackStatVolume = { ...raw, data: scaled };
  } else {
    state.fallbackStatVolume = raw;
  }
  return state.fallbackStatVolume;
}

function extractCsvRows(state) {
  if (!state.parsedTable?.rows?.length || !state.csvMapping?.columns) return null;
  return {
    rows: state.parsedTable.rows,
    cols: state.csvMapping.columns,
  };
}

/**
 * Build the SVG body & sheet layout for any non-`cortical_3d` archetype.
 */
export function buildArchetypeComposition(recipe, state, renderer, options = {}) {
  const archetypeId = recipe.archetype;
  const spec = getArchetype(archetypeId);
  if (!spec || archetypeId === 'cortical_3d') return null;

  const isExport = Boolean(options.isExport);
  const toDataUrl = options.rgbaToDataUrl ?? rgbaToPngDataUrl;

  if (archetypeId === 'cortical_flatmap' || archetypeId === 'mollweide_2d') {
    const mode = archetypeId === 'mollweide_2d' ? 'mollweide' : 'flatmap';
    const sides = renderer?.renderFlatmapViews(recipe, mode, {
      longSidePx: isExport ? 2000 : 920,
    });
    const aspect = sides?.length === 1 ? 1.28 : (mode === 'mollweide' ? 2.18 : 2.08);
    const layout = computeArchetypeBodyBox(recipe, spec, {
      aspect,
      showColorbar: recipe.showSurfaceOverlay !== false,
      showDualLegend: recipe.showSurfaceOverlay !== false,
      showConnectomeLegend: false,
    });
    const bodySvg = sides?.length
      ? renderFlatmapBodySvg(sides, recipe, layout.bodyBox)
      : '<g id="archetype-cortical-flatmap"></g>';
    return {
      layout,
      hasPValues: Boolean(state.overlayData?.hasPValues),
      connectomeLegend: null,
      archetypeContent: {
        bodySvg,
        layout,
        showColorbar: layout.showBar,
        showDualLegend: layout.showDual,
        showConnectomeLegend: false,
      },
    };
  }

  if (archetypeId === 'cerebellum_flat') {
    const csv = extractCsvRows(state);
    const mapped = csv
      ? mapCsvToCerebellum(csv.rows, csv.cols.regionCol, csv.cols.effectCol, csv.cols.pCol)
      : null;
    const hasCsvMatch = mapped && Object.keys(mapped).length > 0;
    const layout = computeArchetypeBodyBox(recipe, spec, {
      aspect: 1.48,
      showColorbar: true,
      showDualLegend: true,
      showConnectomeLegend: false,
    });
    const { svg } = renderCerebellumFlatSvg(hasCsvMatch ? mapped : null, recipe, layout.bodyBox);
    return {
      layout,
      hasPValues: hasCsvMatch ? Boolean(csv.cols.pCol) : true,
      connectomeLegend: null,
      archetypeContent: {
        bodySvg: svg,
        layout,
        showColorbar: layout.showBar,
        showDualLegend: layout.showDual,
        showConnectomeLegend: false,
      },
    };
  }

  if (archetypeId === 'hippocampus_unfold') {
    const csv = extractCsvRows(state);
    const mapped = csv
      ? mapCsvToHippocampus(csv.rows, csv.cols.regionCol, csv.cols.effectCol, csv.cols.pCol)
      : null;
    const hasCsvMatch = mapped && Object.keys(mapped).length > 0;
    const layout = computeArchetypeBodyBox(recipe, spec, {
      aspect: 1.75,
      showColorbar: true,
      showDualLegend: true,
      showConnectomeLegend: false,
    });
    const { svg } = renderHippocampusUnfoldSvg(hasCsvMatch ? mapped : null, recipe, layout.bodyBox);
    return {
      layout,
      hasPValues: hasCsvMatch ? Boolean(csv.cols.pCol) : true,
      connectomeLegend: null,
      archetypeContent: {
        bodySvg: svg,
        layout,
        showColorbar: layout.showBar,
        showDualLegend: layout.showDual,
        showConnectomeLegend: false,
      },
    };
  }

  if (archetypeId === 'subcortical_2d') {
    const csv = extractCsvRows(state);
    const mapped = csv
      ? mapCsvToSubcortical(csv.rows, csv.cols.regionCol, csv.cols.effectCol, csv.cols.pCol)
      : null;
    const hasCsvMatch = mapped && Object.keys(mapped).length > 0;
    const layout = computeArchetypeBodyBox(recipe, spec, {
      aspect: 1.88,
      showColorbar: true,
      showDualLegend: true,
      showConnectomeLegend: false,
    });
    const { svg } = renderSubcortical2dSvg(hasCsvMatch ? mapped : null, recipe, layout.bodyBox);
    return {
      layout,
      hasPValues: hasCsvMatch ? Boolean(csv.cols.pCol) : true,
      connectomeLegend: null,
      archetypeContent: {
        bodySvg: svg,
        layout,
        showColorbar: layout.showBar,
        showDualLegend: layout.showDual,
        showConnectomeLegend: false,
      },
    };
  }

  if (archetypeId === 'slice_montage') {
    const axisMap = { axial: 'z', coronal: 'y', sagittal: 'x' };
    const axis = axisMap[recipe.sliceOrientation] || 'z';
    const mosaicSpec = computeSliceMosaicSpec({
      axis,
      count: recipe.sliceCount || 6,
      includeScout: axis !== 'x',
    });
    const statVol = state.activeVolume || getNormalizedDemoStatVolume(state);
    const t1Vol = state.mniT1Volume || null;
    const resolution = isExport ? 180 : 108;
    const entries = [];

    if (mosaicSpec.includeScout) {
      const scoutSample = sampleT1wAndStatSlice(t1Vol, null, 'x', 0, recipe, {
        resolution: isExport ? 160 : 96,
        bounds: mosaicSpec.scoutBounds,
        includeOverlay: false,
      });
      entries.push({
        isScout: true,
        width: scoutSample.width,
        height: scoutSample.height,
        dataUrl: toDataUrl(scoutSample.rgba, scoutSample.width, scoutSample.height),
      });
    }

    for (const coordMm of mosaicSpec.sliceCoords) {
      const sample = sampleT1wAndStatSlice(t1Vol, statVol, axis, coordMm, recipe, {
        resolution,
        bounds: mosaicSpec.bounds,
        includeOverlay: recipe.showSurfaceOverlay !== false,
      });
      const contours = recipe.contourEnabled && recipe.showSurfaceOverlay !== false
        ? extractMarchingSquaresContours(sample.sigMask, sample.width, sample.height)
        : [];
      entries.push({
        isScout: false,
        coordMm,
        width: sample.width,
        height: sample.height,
        dataUrl: toDataUrl(sample.rgba, sample.width, sample.height),
        contours,
      });
    }

    const aspect = mosaicSpec.rows === 1 ? 2.85 : 1.98;
    const layout = computeArchetypeBodyBox(recipe, spec, {
      aspect,
      showColorbar: recipe.showSurfaceOverlay !== false,
      showDualLegend: recipe.showSurfaceOverlay !== false,
      showConnectomeLegend: false,
    });
    const bodySvg = buildSliceMosaicSvg(entries, mosaicSpec, recipe, layout.bodyBox);
    return {
      layout,
      hasPValues: false,
      connectomeLegend: null,
      archetypeContent: {
        bodySvg,
        layout,
        showColorbar: layout.showBar,
        showDualLegend: layout.showDual,
        showConnectomeLegend: false,
      },
    };
  }

  if (archetypeId === 'glass_mip_2d') {
    const layoutMode = recipe.glassMipMode === 'ortho' ? 'ortho' : 'lyrz';
    const statVol = recipe.showSurfaceOverlay !== false
      ? (state.activeVolume || getNormalizedDemoStatVolume(state))
      : null;
    const connectome = state.connectomeData?.nodes?.length
      ? (recipe.connectome?.enabled !== false ? state.connectomeData : null)
      : (recipe.connectome?.enabled ? buildDemoConnectome() : null);

    const viewKeys = layoutMode === 'ortho'
      ? ['sagittalL', 'coronal', 'axial']
      : ['sagittalL', 'coronal', 'axial', 'sagittalR'];
    const mipDataUrls = {};
    if (statVol) {
      const res = isExport ? 160 : 96;
      for (const viewKey of viewKeys) {
        const mip = computeVolumeMipSlice(statVol, viewKey, recipe, { resolution: res });
        mipDataUrls[viewKey] = toDataUrl(mip.rgba, mip.width, mip.height);
      }
    }

    const showConnectomeLeg = Boolean(connectome && recipe.connectome?.showLegend !== false);
    const layout = computeArchetypeBodyBox(recipe, spec, {
      aspect: layoutMode === 'ortho' ? 2.25 : 2.85,
      showColorbar: Boolean(statVol),
      showDualLegend: false,
      showConnectomeLegend: showConnectomeLeg,
    });
    const bodySvg = renderGlassMipSvg({ mipDataUrls, connectome, layoutMode }, recipe, layout.bodyBox);
    return {
      layout,
      hasPValues: false,
      connectomeLegend: showConnectomeLeg ? buildGraphLegendData(connectome, recipe) : null,
      archetypeContent: {
        bodySvg,
        layout,
        showColorbar: layout.showBar,
        showDualLegend: false,
        showConnectomeLegend: showConnectomeLeg,
      },
    };
  }

  if (archetypeId === 'connectogram_2d') {
    const connectome = state.connectomeData?.nodes?.length
      ? state.connectomeData
      : buildDemoConnectome();
    const showConnectomeLeg = recipe.connectome?.showLegend !== false;
    const layout = computeArchetypeBodyBox(recipe, spec, {
      aspect: 1.06,
      showColorbar: false,
      showDualLegend: false,
      showConnectomeLegend: showConnectomeLeg,
    });
    const { svg } = renderConnectogramSvg(connectome, recipe, layout.bodyBox);
    return {
      layout,
      hasPValues: false,
      connectomeLegend: showConnectomeLeg ? buildGraphLegendData(connectome, recipe) : null,
      archetypeContent: {
        bodySvg: svg,
        layout,
        showColorbar: false,
        showDualLegend: false,
        showConnectomeLegend: showConnectomeLeg,
      },
    };
  }

  if (archetypeId === 'matrix_2d') {
    const connectome = state.connectomeData?.nodes?.length
      ? state.connectomeData
      : buildDemoConnectome();
    const layout = computeArchetypeBodyBox(recipe, spec, {
      aspect: 1.06,
      showColorbar: true,
      showDualLegend: false,
      showConnectomeLegend: false,
    });
    const { svg } = renderMatrixSvg(connectome, recipe, layout.bodyBox, {
      splitTriangle: recipe.matrixSplit !== false,
    });
    return {
      layout,
      hasPValues: false,
      connectomeLegend: null,
      archetypeContent: {
        bodySvg: svg,
        layout,
        showColorbar: layout.showBar,
        showDualLegend: false,
        showConnectomeLegend: false,
      },
    };
  }

  return null;
}
