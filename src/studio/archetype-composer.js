/**
 * Unified composition dispatcher for Studio's 3 non-3D anatomical brain-map archetypes:
 * cortical_flatmap, slice_montage, and glass_mip_2d.
 */

import { applyCvdRgb } from './colormaps.js';
import {
  buildDemoConnectome,
  filterConnectomeForView,
  getModuleColor,
} from './connectome.js';
import { buildSyntheticMniStatVolume } from './demo-datasets.js';
import { PAPER_THEMES } from './recipe.js';
import { computeArchetypeBodyBox } from './svg-composer.js';
import { getArchetype } from './archetypes/registry.js';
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

function renderFlatmapBodySvg(sides, recipe, boxMm, theme = PAPER_THEMES.white) {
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
  const borderStroke = theme.id === 'dark' ? '#cbd5e1' : '#334155';
  const borderOpacity = theme.id === 'dark' ? 0.36 : 0.34;
  const labelInk = theme.inkSecondary;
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
        stroke: borderStroke,
        strokeWidth: 0.14,
        opacity: borderOpacity,
      });
      if (borderSvg) parts.push(borderSvg);
    }

    if (recipe.contourEnabled && recipe.showSurfaceOverlay !== false && side.buildSigContourSvg) {
      const sigSvg = side.buildSigContourSvg(imgBox, {
        stroke: recipe.contourColor || theme.contourDefault,
        strokeWidth: 0.32,
        opacity: 0.92,
      });
      if (sigSvg) parts.push(sigSvg);
    }

    if (recipe.showOrientation) {
      parts.push(
        `<text x="${(drawX + drawW * 0.5).toFixed(2)}" y="${(boxMm.y + availH + 2.8).toFixed(2)}" ` +
          `text-anchor="middle" font-size="2.35" font-weight="700" fill="${labelInk}">` +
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

function renderMissingAssetPlaceholderSvg(id, message, boxMm, theme) {
  const cx = (boxMm.x + boxMm.w * 0.5).toFixed(2);
  const cy = (boxMm.y + boxMm.h * 0.5).toFixed(2);
  const stroke = escapeXml(theme.hairline || '#cbd5e1');
  const ink = escapeXml(theme.inkSecondary || '#475569');
  return [
    `<g id="${escapeXml(id)}">`,
    `<rect x="${boxMm.x.toFixed(2)}" y="${boxMm.y.toFixed(2)}" width="${boxMm.w.toFixed(2)}" ` +
      `height="${boxMm.h.toFixed(2)}" rx="2" fill="none" stroke="${stroke}" ` +
      'stroke-width="0.35" stroke-dasharray="1.5 1.2"/>',
    `<text x="${cx}" y="${cy}" text-anchor="middle" font-size="2.8" font-weight="600" ` +
      `fill="${ink}">${escapeXml(message)}</text>`,
    '</g>',
  ].join('\n');
}

function resolveStatVolumeForState(state, options) {
  const allowSynthetic = options.allowDemoFallback === true || state?.mode == null;
  if (state?.mode === 'nifti') {
    if (state.activeVolume) return { volume: state.activeVolume, missingAsset: null };
    return {
      volume: null,
      missingAsset: 'nifti_volume',
      message: '请导入有效的 3D NIfTI (.nii / .nii.gz) 统计影像。',
    };
  }
  if (state?.mode === 'csv') {
    if (state.parcelStatVolume) return { volume: state.parcelStatVolume, missingAsset: null };
    return {
      volume: null,
      missingAsset: 'schaefer_atlas',
      message: state.schaeferAtlasLoading
        ? '正在加载 Schaefer 100 3D 脑图谱体素模板…'
        : 'Schaefer 100 3D 脑图谱体素模板加载失败，请刷新或直接导入 NIfTI。',
    };
  }
  if (state?.activeVolume) return { volume: state.activeVolume, missingAsset: null };
  if (state?.parcelStatVolume) return { volume: state.parcelStatVolume, missingAsset: null };
  if (allowSynthetic) {
    return { volume: getNormalizedDemoStatVolume(state || {}), missingAsset: null };
  }
  return {
    volume: null,
    missingAsset: 'stat_volume',
    message: '未加载可投影的 3D 统计体素数据。',
  };
}

/**
 * Build the SVG body & sheet layout for any mainstream non-`cortical_3d` archetype.
 * Never silently fabricates synthetic statistical volumes when real user/CSV data is active,
 * and computes export raster dimensions directly from physical layout mm × exportDpi.
 */
export function buildArchetypeComposition(recipe, state, renderer, options = {}) {
  const archetypeId = recipe.archetype;
  const spec = getArchetype(archetypeId);
  if (!spec || archetypeId === 'cortical_3d') return null;

  const isExport = Boolean(options.isExport);
  const exportDpi = Number.isFinite(Number(recipe.exportDpi)) ? Number(recipe.exportDpi) : 600;
  const toDataUrl = options.rgbaToDataUrl ?? rgbaToPngDataUrl;
  const theme = Object.hasOwn(PAPER_THEMES, recipe.paperTone)
    ? PAPER_THEMES[recipe.paperTone]
    : PAPER_THEMES.white;

  if (archetypeId === 'cortical_flatmap') {
    const hemiCount = recipe.hemisphereFilter === 'both' ? 2 : 1;
    const aspect = hemiCount === 1 ? 1.28 : 2.08;
    const layout = computeArchetypeBodyBox(recipe, spec, {
      aspect,
      showColorbar: recipe.showSurfaceOverlay !== false,
      showDualLegend: recipe.showSurfaceOverlay !== false,
      showConnectomeLegend: false,
    });
    const gap = hemiCount === 2 ? 3.5 : 0;
    const labelRoom = recipe.showOrientation ? 4.2 : 0.8;
    const estHemiW = (layout.bodyBox.w - gap) / hemiCount;
    const estHemiH = Math.max(10, layout.bodyBox.h - labelRoom);
    const maxDrawMm = Math.max(estHemiW, estHemiH);
    const targetLongPx = Math.ceil((maxDrawMm / 25.4) * exportDpi);
    const maxFlatPx = Math.min(2048, renderer?.getMaxTextureSize?.() || 2048);
    const longSidePx = isExport
      ? Math.min(maxFlatPx, Math.max(800, targetLongPx))
      : 1120;
    const effectiveDpi = isExport && longSidePx < targetLongPx
      ? Math.floor((longSidePx * 25.4) / maxDrawMm)
      : exportDpi;

    const sides = renderer?.renderFlatmapViews(recipe, 'flatmap', { longSidePx });
    if (!sides?.length) {
      const msg = '当前表面模板不含真实切缝皮层展开网格（Flatmap 仅支持 fs_LR 32k）。';
      if (isExport) throw new Error(msg);
      return {
        layout,
        effectiveDpi,
        missingAsset: 'flatmap_mesh',
        missingAssetMessage: msg,
        hasPValues: Boolean(state?.overlayData?.hasPValues),
        connectomeLegend: null,
        archetypeContent: {
          bodySvg: renderMissingAssetPlaceholderSvg('archetype-cortical-flatmap', msg, layout.bodyBox, theme),
          layout,
          showColorbar: layout.showBar,
          showDualLegend: layout.showDual,
          showConnectomeLegend: false,
        },
      };
    }

    const bodySvg = renderFlatmapBodySvg(sides, recipe, layout.bodyBox, theme);
    return {
      layout,
      effectiveDpi,
      missingAsset: null,
      hasPValues: Boolean(state?.overlayData?.hasPValues),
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

  if (archetypeId === 'slice_montage') {
    const axisMap = { axial: 'z', coronal: 'y', sagittal: 'x' };
    const axis = axisMap[recipe.sliceOrientation] || 'z';
    const mosaicSpec = computeSliceMosaicSpec({
      axis,
      count: recipe.sliceCount || 6,
      includeScout: axis !== 'x',
    });
    const aspect = mosaicSpec.rows === 1 ? 2.85 : 1.98;
    const layout = computeArchetypeBodyBox(recipe, spec, {
      aspect,
      showColorbar: recipe.showSurfaceOverlay !== false,
      showDualLegend: recipe.showSurfaceOverlay !== false,
      showConnectomeLegend: false,
    });

    const allowSyntheticT1 = options.allowDemoFallback === true || state?.mode == null;
    const t1Vol = state?.mniT1Volume || null;
    if (!t1Vol && !allowSyntheticT1) {
      const msg = state?.mniT1Loading
        ? '正在加载 MNI152 T1w 1.5mm 解剖底图…'
        : 'MNI152 T1w 1.5mm 解剖底图加载失败，无法渲染真实切片。';
      if (isExport) throw new Error(msg);
      return {
        layout,
        effectiveDpi: exportDpi,
        missingAsset: 'mni_t1',
        missingAssetMessage: msg,
        hasPValues: Boolean(state?.overlayData?.hasPValues),
        connectomeLegend: null,
        archetypeContent: {
          bodySvg: renderMissingAssetPlaceholderSvg('archetype-slice-montage', msg, layout.bodyBox, theme),
          layout,
          showColorbar: layout.showBar,
          showDualLegend: layout.showDual,
          showConnectomeLegend: false,
        },
      };
    }

    let statVol = null;
    if (recipe.showSurfaceOverlay !== false) {
      const resolved = resolveStatVolumeForState(state, options);
      if (resolved.missingAsset) {
        if (isExport) throw new Error(resolved.message);
        return {
          layout,
          effectiveDpi: exportDpi,
          missingAsset: resolved.missingAsset,
          missingAssetMessage: resolved.message,
          hasPValues: Boolean(state?.overlayData?.hasPValues),
          connectomeLegend: null,
          archetypeContent: {
            bodySvg: renderMissingAssetPlaceholderSvg(
              'archetype-slice-montage',
              resolved.message,
              layout.bodyBox,
              theme
            ),
            layout,
            showColorbar: layout.showBar,
            showDualLegend: layout.showDual,
            showConnectomeLegend: false,
          },
        };
      }
      statVol = resolved.volume;
    }

    // Derive exact pixel width per slice tile directly from its rendered mm width × DPI.
    const gap = 1.6;
    const scoutW = mosaicSpec.includeScout ? Math.min(34, layout.bodyBox.w * 0.22) : 0;
    const scoutGap = mosaicSpec.includeScout ? 3.0 : 0;
    const gridW = Math.max(12, layout.bodyBox.w - scoutW - scoutGap);
    const cellW = (gridW - gap * (mosaicSpec.cols - 1)) / mosaicSpec.cols;
    const targetTilePx = Math.ceil((cellW / 25.4) * exportDpi);
    const maxSlicePx = 1040;
    const resolution = isExport ? Math.min(maxSlicePx, Math.max(240, targetTilePx)) : 210;
    const effectiveDpi = isExport && resolution < targetTilePx
      ? Math.floor((resolution * 25.4) / cellW)
      : exportDpi;
    const scoutTargetPx = Math.ceil((Math.max(12, scoutW) / 25.4) * exportDpi);
    const scoutResolution = isExport ? Math.min(720, Math.max(180, scoutTargetPx)) : 148;

    const entries = [];
    if (mosaicSpec.includeScout) {
      const scoutSample = sampleT1wAndStatSlice(t1Vol, null, 'x', 0, recipe, {
        resolution: scoutResolution,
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
        includeOverlay: recipe.showSurfaceOverlay !== false && Boolean(statVol),
      });
      const contours = recipe.contourEnabled && recipe.showSurfaceOverlay !== false && Boolean(statVol)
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

    const bodySvg = buildSliceMosaicSvg(entries, mosaicSpec, recipe, layout.bodyBox, theme);
    return {
      layout,
      effectiveDpi,
      missingAsset: null,
      hasPValues: Boolean(statVol?.hasPValues),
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
    const viewKeys = layoutMode === 'ortho'
      ? ['sagittalL', 'coronal', 'axial']
      : ['sagittalL', 'coronal', 'axial', 'sagittalR'];

    const allowSyntheticConn = options.allowDemoFallback === true || state?.mode == null;
    const connectome = state?.connectomeData?.nodes?.length
      ? (recipe.connectome?.enabled !== false ? state.connectomeData : null)
      : (allowSyntheticConn && recipe.connectome?.enabled ? buildDemoConnectome() : null);

    let statVol = null;
    let missing = null;
    if (recipe.showSurfaceOverlay !== false) {
      const resolved = resolveStatVolumeForState(state, options);
      if (resolved.missingAsset) {
        if (isExport) throw new Error(resolved.message);
        missing = resolved;
      } else {
        statVol = resolved.volume;
      }
    }

    const showConnectomeLeg = Boolean(connectome && recipe.connectome?.showLegend !== false);
    const hasStatLayer = Boolean(statVol && recipe.showSurfaceOverlay !== false);
    const layout = computeArchetypeBodyBox(recipe, spec, {
      aspect: layoutMode === 'ortho' ? 2.25 : 2.85,
      showColorbar: hasStatLayer,
      showDualLegend: hasStatLayer,
      showConnectomeLegend: showConnectomeLeg,
      hasContours: false,
    });

    if (missing && !connectome) {
      return {
        layout,
        effectiveDpi: exportDpi,
        missingAsset: missing.missingAsset,
        missingAssetMessage: missing.message,
        hasPValues: Boolean(state?.overlayData?.hasPValues),
        connectomeLegend: null,
        archetypeContent: {
          bodySvg: renderMissingAssetPlaceholderSvg(
            'archetype-glass-mip-2d',
            missing.message,
            layout.bodyBox,
            theme
          ),
          layout,
          showColorbar: false,
          showDualLegend: false,
          showConnectomeLegend: false,
        },
      };
    }

    const gap = 3.2;
    const cellW = (layout.bodyBox.w - gap * (viewKeys.length - 1)) / viewKeys.length;
    const targetViewPx = Math.ceil((cellW / 25.4) * exportDpi);
    const maxMipPx = 1040;
    const res = isExport ? Math.min(maxMipPx, Math.max(240, targetViewPx)) : 200;
    const effectiveDpi = isExport && hasStatLayer && res < targetViewPx
      ? Math.floor((res * 25.4) / cellW)
      : exportDpi;

    const mipDataUrls = {};
    if (hasStatLayer) {
      for (const viewKey of viewKeys) {
        const mip = computeVolumeMipSlice(statVol, viewKey, recipe, {
          resolution: res,
          layoutMode,
        });
        mipDataUrls[viewKey] = toDataUrl(mip.rgba, mip.width, mip.height);
      }
    }

    const bodySvg = renderGlassMipSvg(
      { mipDataUrls, connectome, layoutMode },
      recipe,
      layout.bodyBox,
      theme
    );
    return {
      layout,
      effectiveDpi,
      missingAsset: missing?.missingAsset ?? null,
      missingAssetMessage: missing?.message ?? null,
      hasPValues: Boolean(statVol?.hasPValues),
      connectomeLegend: showConnectomeLeg ? buildGraphLegendData(connectome, recipe) : null,
      archetypeContent: {
        bodySvg,
        layout,
        showColorbar: layout.showBar,
        showDualLegend: layout.showDual,
        showConnectomeLegend: showConnectomeLeg,
        hasContours: false,
      },
    };
  }

  return null;
}
