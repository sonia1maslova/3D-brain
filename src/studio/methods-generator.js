/**
 * Publication-ready Methods paragraph and BibTeX citation generator for 3D_brain Studio.
 *
 * Produces honest, self-contained English and Chinese reporting text that strictly reflects
 * the active archetype, template, colormap provenance, thresholding/dual-coding state, and
 * experimental NIfTI volume-to-surface approximation disclosure when applicable.
 */

import { COLORMAPS } from './colormaps.js';
import { BRAIN_STYLES, JOURNAL_PRESETS, createDefaultRecipe } from './recipe.js';
import { getArchetype } from './archetypes/registry.js';

const CRAMERI_COLORMAP_IDS = new Set([
  'vik',
  'batlow',
  'roma',
  'bam',
  'lipari',
  'berlin',
  'broc',
  'cork',
  'vanimo',
  'lajolla',
  'oslo',
  'navia',
  'hawaii',
]);

const MATPLOTLIB_PERCEPTUAL_IDS = new Set([
  'viridis',
  'plasma',
  'inferno',
  'magma',
]);

const COLORBREWER_DIVERGING_IDS = new Set([
  'rdbu',
  'prgn',
]);

const SURFACE_ARCHETYPE_IDS = new Set([
  'cortical_3d',
  'cortical_flatmap',
  'mollweide_2d',
]);

const ATLAS_LABELS = Object.freeze({
  schaefer100: {
    en: 'Schaefer 100-parcel cortical atlas',
    zh: 'Schaefer 100 脑区皮层图谱',
  },
  schaefer200: {
    en: 'Schaefer 200-parcel cortical atlas',
    zh: 'Schaefer 200 脑区皮层图谱',
  },
  schaefer400: {
    en: 'Schaefer 400-parcel cortical atlas',
    zh: 'Schaefer 400 脑区皮层图谱',
  },
  desikan: {
    en: 'Desikan-Killiany cortical atlas',
    zh: 'Desikan-Killiany 皮层图谱',
  },
  dk: {
    en: 'Desikan-Killiany cortical atlas',
    zh: 'Desikan-Killiany 皮层图谱',
  },
  destrieux: {
    en: 'Destrieux cortical atlas',
    zh: 'Destrieux 皮层图谱',
  },
  glasser: {
    en: 'HCP-MMP 1.0 (Glasser 360) cortical atlas',
    zh: 'HCP-MMP 1.0（Glasser 360）皮层图谱',
  },
  mmp: {
    en: 'HCP-MMP 1.0 (Glasser 360) cortical atlas',
    zh: 'HCP-MMP 1.0（Glasser 360）皮层图谱',
  },
  aal: {
    en: 'AAL anatomical parcellation',
    zh: 'AAL 解剖分区图谱',
  },
  yeo7: {
    en: 'Yeo 7-network functional parcellation',
    zh: 'Yeo 7 功能网络分区',
  },
  yeo17: {
    en: 'Yeo 17-network functional parcellation',
    zh: 'Yeo 17 功能网络分区',
  },
});

const PROJECTION_MODE_LABELS = Object.freeze({
  trilinear: {
    en: 'multi-depth trilinear cortical ribbon sampling',
    zh: '多深度三线性皮层带采样（trilinear）',
  },
  maxabs: {
    en: 'multi-depth maximum-absolute-value cortical ribbon sampling',
    zh: '多深度最大绝对值皮层带采样（maxabs）',
  },
  nearest: {
    en: 'nearest-neighbor cortical ribbon sampling',
    zh: '最近邻皮层带采样（nearest）',
  },
});

const CVD_MODE_LABELS = Object.freeze({
  deuteranopia: { en: 'deuteranopia', zh: '绿色盲（deuteranopia）' },
  protanopia: { en: 'protanopia', zh: '红色盲（protanopia）' },
  tritanopia: { en: 'tritanopia', zh: '蓝色盲（tritanopia）' },
});

const BIBTEX_ENTRIES = Object.freeze({
  threeDBrainStudio: [
    '@software{threeDBrainStudio,',
    '  title = {3D\\_brain Studio: Client-Side Publication Neuroimaging Figure Workbench},',
    '  author = {{3D\\_brain Contributors}},',
    '  year = {2026},',
    '  note = {Local browser-based figure rendering with embedded .brainfig.json recipes}',
    '}',
  ].join('\n'),
  crameri2020: [
    '@article{crameri2020misuse,',
    '  title = {The misuse of colour in science communication},',
    '  author = {Crameri, Fabio and Shephard, Grace E. and Heron, Philip J.},',
    '  journal = {Nature Communications},',
    '  volume = {11},',
    '  number = {1},',
    '  pages = {5444},',
    '  year = {2020},',
    '  doi = {10.1038/s41467-020-19160-7}',
    '}',
  ].join('\n'),
  nunez2018: [
    '@article{nunez2018optimizing,',
    '  title = {Optimizing colormaps with consideration for color vision deficiency to enable accurate interpretation of scientific data},',
    '  author = {Nu{\\~n}ez, Jamie R. and Anderton, Christopher R. and Renslow, Ryan S.},',
    '  journal = {PLoS ONE},',
    '  volume = {13},',
    '  number = {7},',
    '  pages = {e0199239},',
    '  year = {2018},',
    '  doi = {10.1371/journal.pone.0199239}',
    '}',
  ].join('\n'),
  taylor2023: [
    '@article{taylor2023highlight,',
    '  title = {Highlight results, don\'t hide them: Enhance interpretation, reduce biases and improve reproducibility},',
    '  author = {Taylor, Paul A. and Reynolds, Richard C. and Calhoun, Vince and Gonzalez-Castillo, Javier and Handwerker, Daniel A. and Bandettini, Peter A. and Mejia, Amanda F. and Chen, Gang},',
    '  journal = {NeuroImage},',
    '  volume = {274},',
    '  pages = {120138},',
    '  year = {2023},',
    '  doi = {10.1016/j.neuroimage.2023.120138}',
    '}',
  ].join('\n'),
  allen2012: [
    '@article{allen2012data,',
    '  title = {Data visualization in the neurosciences: overcoming the curse of dimensionality},',
    '  author = {Allen, Elena A. and Erhardt, Erik B. and Calhoun, Vince D.},',
    '  journal = {Neuron},',
    '  volume = {74},',
    '  number = {4},',
    '  pages = {603--608},',
    '  year = {2012},',
    '  doi = {10.1016/j.neuron.2012.05.001}',
    '}',
  ].join('\n'),
  machado2009: [
    '@article{machado2009physiologically,',
    '  title = {A physiologically-based model for simulation of color vision deficiency},',
    '  author = {Machado, Gustavo M. and Oliveira, Manuel M. and Fernandes, Leandro A. F.},',
    '  journal = {IEEE Transactions on Visualization and Computer Graphics},',
    '  volume = {15},',
    '  number = {6},',
    '  pages = {1291--1298},',
    '  year = {2009},',
    '  doi = {10.1109/TVCG.2009.113}',
    '}',
  ].join('\n'),
  vanEssen2012: [
    '@article{vanessen2012parcellations,',
    '  title = {Parcellations and hemispheric asymmetries of human cerebral cortex analyzed on surface-based atlases},',
    '  author = {Van Essen, David C. and Glasser, Matthew F. and Dierker, Donna L. and Harwell, John and Coalson, Timothy},',
    '  journal = {Cerebral Cortex},',
    '  volume = {22},',
    '  number = {10},',
    '  pages = {2241--2262},',
    '  year = {2012},',
    '  doi = {10.1093/cercor/bhr291}',
    '}',
  ].join('\n'),
  fischl2012: [
    '@article{fischl2012freesurfer,',
    '  title = {FreeSurfer},',
    '  author = {Fischl, Bruce},',
    '  journal = {NeuroImage},',
    '  volume = {62},',
    '  number = {2},',
    '  pages = {774--781},',
    '  year = {2012},',
    '  doi = {10.1016/j.neuroimage.2012.01.021}',
    '}',
  ].join('\n'),
  diedrichsen2015: [
    '@article{diedrichsen2015suit,',
    '  title = {Surface-based display of volume-averaged cerebellar imaging data},',
    '  author = {Diedrichsen, J{\\"o}rn and Zotow, Ewa},',
    '  journal = {PLoS ONE},',
    '  volume = {10},',
    '  number = {7},',
    '  pages = {e0133402},',
    '  year = {2015},',
    '  doi = {10.1371/journal.pone.0133402}',
    '}',
  ].join('\n'),
  dekraker2022: [
    '@article{dekraker2022hippunfold,',
    '  title = {Automated hippocampal unfolding for morphometry and subfield segmentation with HippUnfold},',
    '  author = {DeKraker, Jordan and Haast, Roy A. M. and Yousif, Mohamed D. and Karat, Bradley and Lau, Jonathan C. and K{\\"o}hler, Stefan and Khan, Ali R.},',
    '  journal = {eLife},',
    '  volume = {11},',
    '  pages = {e77945},',
    '  year = {2022},',
    '  doi = {10.7554/eLife.77945}',
    '}',
  ].join('\n'),
  lariviere2021: [
    '@article{lariviere2021enigma,',
    '  title = {The ENIGMA Toolbox: multiscale neural contextualization of multisite neuroimaging datasets},',
    '  author = {Larivi{\\`e}re, Sara and Paquola, Casey and Park, Bo-yong and Royer, Jessica and Wang, Yezhou and Benkarim, Oualid and Vos de Wael, Reinder and Valk, Sofie L. and Thomopoulos, Sophia I. and Kirschner, Matthias and others},',
    '  journal = {Nature Methods},',
    '  volume = {18},',
    '  number = {7},',
    '  pages = {698--700},',
    '  year = {2021},',
    '  doi = {10.1038/s41592-021-01186-4}',
    '}',
  ].join('\n'),
  abraham2014: [
    '@article{abraham2014nilearn,',
    '  title = {Machine learning for neuroimaging with scikit-learn},',
    '  author = {Abraham, Alexandre and Pedregosa, Fabian and Eickenberg, Michael and Gervais, Philippe and Mueller, Andreas and Kossaifi, Jean and Gramfort, Alexandre and Thirion, Bertrand and Varoquaux, Ga{\\"e}l},',
    '  journal = {Frontiers in Neuroinformatics},',
    '  volume = {8},',
    '  pages = {14},',
    '  year = {2014},',
    '  doi = {10.3389/fninf.2014.00014}',
    '}',
  ].join('\n'),
  bethlehem2022: [
    '@article{bethlehem2022brain,',
    '  title = {Brain charts for the human lifespan},',
    '  author = {Bethlehem, Richard A. I. and Seidlitz, Jakob and White, Simon R. and Vogel, Jacob W. and Anderson, Kevin M. and Adamson, Chris and others},',
    '  journal = {Nature},',
    '  volume = {604},',
    '  number = {7906},',
    '  pages = {525--533},',
    '  year = {2022},',
    '  doi = {10.1038/s41586-022-04554-y}',
    '}',
  ].join('\n'),
  sydnor2023: [
    '@article{sydnor2023intrinsic,',
    '  title = {Intrinsic activity development unfolds along a sensorimotor--association cortical axis in youth},',
    '  author = {Sydnor, Valerie J. and Larsen, Bart and Seidlitz, Jakob and Adebimpe, Azeez and Alexander-Bloch, Aaron F. and Bassett, Dani S. and Bertolero, Maxwell A. and Cieslak, Matthew and others},',
    '  journal = {Nature Neuroscience},',
    '  volume = {26},',
    '  number = {4},',
    '  pages = {638--649},',
    '  year = {2023},',
    '  doi = {10.1038/s41593-023-01282-y}',
    '}',
  ].join('\n'),
});

function isChineseLocale(lang) {
  return typeof lang === 'string' && lang.trim().toLowerCase().startsWith('zh');
}

function formatCleanNumber(value, fallback = '0') {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return fallback;
  }
  const absValue = Math.abs(numeric);
  if (absValue === 0) {
    return '0';
  }
  if (absValue < 0.001 || absValue >= 1e6) {
    return numeric.toExponential(2).replace(/\.?0+e/, 'e');
  }
  const rounded = Number(numeric.toFixed(4));
  return String(rounded);
}

function resolveMergedRecipe(rawRecipe) {
  const defaults = createDefaultRecipe();
  if (!rawRecipe || typeof rawRecipe !== 'object') {
    return defaults;
  }
  return {
    ...defaults,
    ...rawRecipe,
    connectome: {
      ...defaults.connectome,
      ...(rawRecipe.connectome && typeof rawRecipe.connectome === 'object'
        ? rawRecipe.connectome
        : {}),
    },
  };
}

function resolveActiveArchetype(recipe, context) {
  const candidateId =
    context?.archetypeId ||
    context?.archetype ||
    recipe?.archetype ||
    recipe?.archetypeId ||
    'cortical_3d';
  return getArchetype(candidateId) || getArchetype('cortical_3d');
}

function resolvePhysicalDimensions(recipe, archetype, context) {
  if (
    Number.isFinite(Number(context?.widthMm)) &&
    Number.isFinite(Number(context?.heightMm)) &&
    Number(context.widthMm) > 0 &&
    Number(context.heightMm) > 0
  ) {
    return {
      widthMm: Number(context.widthMm),
      heightMm: Number(context.heightMm),
    };
  }

  if (
    recipe.customLayout &&
    Number.isFinite(Number(recipe.customLayout.widthMm)) &&
    Number.isFinite(Number(recipe.customLayout.heightMm))
  ) {
    return {
      widthMm: Number(recipe.customLayout.widthMm),
      heightMm: Number(recipe.customLayout.heightMm),
    };
  }

  const preset = JOURNAL_PRESETS[recipe.presetId] || JOURNAL_PRESETS.quad_row;
  if (archetype.id === 'cortical_3d') {
    const widthMm = Number.isFinite(Number(recipe.paperWidthMm)) && Number(recipe.paperWidthMm) > 0
      ? Number(recipe.paperWidthMm)
      : preset.widthMm;
    const scale = widthMm / preset.widthMm;
    return {
      widthMm: Math.round(widthMm * 10) / 10,
      heightMm: Math.round(preset.heightMm * scale * 10) / 10,
    };
  }

  const widthMm = Number.isFinite(Number(recipe.paperWidthMm)) && Number(recipe.paperWidthMm) > 0
    ? Number(recipe.paperWidthMm)
    : archetype.defaultPaperWidthMm;
  const aspect = Number.isFinite(archetype.defaultAspect) && archetype.defaultAspect > 0
    ? archetype.defaultAspect
    : 1.6;
  const heightMm = Math.round((widthMm / aspect) * 10) / 10;
  return {
    widthMm: Math.round(widthMm * 10) / 10,
    heightMm,
  };
}

function resolveAtlasDescription(atlasId, isZh) {
  if (!atlasId || typeof atlasId !== 'string') {
    return null;
  }
  const normalized = atlasId.trim().toLowerCase();
  if (Object.hasOwn(ATLAS_LABELS, normalized)) {
    return isZh ? ATLAS_LABELS[normalized].zh : ATLAS_LABELS[normalized].en;
  }
  return atlasId.trim();
}

function resolveTemplateSummary(recipe, archetype, context, isZh) {
  const atlasLabel = resolveAtlasDescription(context?.atlasId || recipe.atlasId, isZh);

  if (SURFACE_ARCHETYPE_IDS.has(archetype.id)) {
    const templateId = context?.templateId || recipe.templateId || 'fsLR32k';
    const isFsAverage = templateId === 'fsaverage5';
    const templateTextEn = isFsAverage
      ? 'FreeSurfer fsaverage5 cortical surface template (Fischl, 2012)'
      : 'fs_LR 32k standard cortical surface mesh (Van Essen et al., 2012)';
    const templateTextZh = isFsAverage
      ? 'FreeSurfer fsaverage5 标准皮层表面模板（Fischl, 2012）'
      : 'fs_LR 32k 标准皮层表面网格（Van Essen et al., 2012）';

    if (archetype.id === 'cortical_3d') {
      const preset = JOURNAL_PRESETS[recipe.presetId] || JOURNAL_PRESETS.quad_row;
      const viewCount = preset.cols * preset.rows;
      const styleInfo = BRAIN_STYLES[recipe.brainStyle] || BRAIN_STYLES.semi_inflated;
      const inflationPercent = Math.round(
        Math.max(0, Math.min(1, Number(recipe.inflation) || 0)) * 100
      );
      const shadingLabelsEn = {
        sharp: 'sharp parcel-boundary shading',
        flat: 'unlit flat editorial shading',
      };
      const shadingLabelsZh = {
        sharp: '锐利分区边界着色',
        flat: '无光照扁平编辑着色',
      };
      const styleNotesEn = [];
      const styleNotesZh = [];
      if (Object.hasOwn(shadingLabelsEn, recipe.shadingMode)) {
        styleNotesEn.push(shadingLabelsEn[recipe.shadingMode]);
        styleNotesZh.push(shadingLabelsZh[recipe.shadingMode]);
      }
      if (recipe.parcelBorder === 'hairline') {
        styleNotesEn.push('hairline parcel boundaries');
        styleNotesZh.push('极细分区界线');
      }
      if (isZh) {
        const atlasClause = atlasLabel ? `（分区图谱：${atlasLabel}）` : '';
        const extraClause = styleNotesZh.length ? `，启用${styleNotesZh.join('与')}` : '';
        return (
          `采用 3D 皮层多视角布局（${viewCount} 个标准视角，表面风格为「${styleInfo.name}」，` +
          `膨胀系数 ${inflationPercent}%${extraClause}），基于 ${templateTextZh}${atlasClause}呈现皮层分布。`
        );
      }
      const atlasClause = atlasLabel ? ` parcellated with the ${atlasLabel}` : '';
      const extraClause = styleNotesEn.length ? `, with ${styleNotesEn.join(' and ')}` : '';
      return (
        `Cortical maps were displayed as a ${viewCount}-view 3D multi-view layout ` +
        `on the ${templateTextEn}${atlasClause} ` +
        `(surface style: ${recipe.brainStyle}, inflation: ${inflationPercent}%${extraClause}).`
      );
    }

    if (archetype.id === 'cortical_flatmap') {
      if (isZh) {
        const atlasClause = atlasLabel ? `（分区图谱：${atlasLabel}）` : '';
        return (
          `采用双半球 2D 皮层展开图（Flatmap），基于 ${templateTextZh}${atlasClause}` +
          '呈现连续皮层统计图，并保留沟回深度底纹与矢量 ROI 边界轮廓。'
        );
      }
      const atlasClause = atlasLabel ? ` (${atlasLabel})` : '';
      return (
        `Cortical maps were rendered as a bilateral 2D cortical flatmap on the ` +
        `${templateTextEn}${atlasClause}, preserving sulcal-depth shading and vector ROI contours.`
      );
    }

    if (isZh) {
      const atlasClause = atlasLabel ? `（分区图谱：${atlasLabel}）` : '';
      return (
        `采用无切口球面 Mollweide 等面积投影，基于 ${templateTextZh}${atlasClause}` +
        '呈现全皮层分布，在二维平面上保持各脑区表面积比例不变。'
      );
    }
    const atlasClause = atlasLabel ? ` (${atlasLabel})` : '';
    return (
      `Cortical maps were projected onto an equal-area, cut-free spherical Mollweide ` +
      `projection derived from the ${templateTextEn}${atlasClause}, preserving relative ` +
      'cortical surface area across the hemisphere.'
    );
  }

  if (archetype.id === 'cerebellum_flat') {
    if (isZh) {
      return (
        '小脑统计分布采用 SUIT 风格纯矢量小脑小叶展平图（参照 Diedrichsen & Zotow, 2015），' +
        '完整呈现小叶 I–X、Crus I/II 及主要小脑裂隙解剖界标。'
      );
    }
    return (
      'Cerebellar maps were rendered on a SUIT-style pure-vector cerebellar lobular flatmap ' +
      '(following Diedrichsen & Zotow, 2015), depicting lobules I–X, Crus I/II, and major fissures.'
    );
  }

  if (archetype.id === 'hippocampus_unfold') {
    if (isZh) {
      return (
        '海马亚区分布采用 HippUnfold 风格 AP×PD 纯矢量海马展开图（参照 DeKraker et al., 2022），' +
        '按前–后轴（AP）与近–远端轴（PD）清晰划分 Sub、CA1–CA4 与 DG 亚区，并附三维定位示意插图。'
      );
    }
    return (
      'Hippocampal subfield data were displayed on a HippUnfold-style pure-vector AP×PD ' +
      'unfolded coordinate map (following DeKraker et al., 2022) covering Sub, CA1–CA4, and DG ' +
      'with an accompanying 3D anatomical reference inset.'
    );
  }

  if (archetype.id === 'subcortical_2d') {
    if (isZh) {
      return (
        '皮层下结构结果采用 ENIGMA/FreeSurfer aseg 风格纯矢量 2D 核团轮廓图' +
        '（参照 Larivière et al., 2021），以冠状位与轴位视图展示双侧 14 个皮层下核团。'
      );
    }
    return (
      'Subcortical results were rendered using an ENIGMA/FreeSurfer aseg-style pure-vector ' +
      '2D silhouette display (following Larivière et al., 2021) across 14 bilateral subcortical ' +
      'nuclei in coronal and axial projections.'
    );
  }

  if (archetype.id === 'slice_montage') {
    if (isZh) {
      return (
        '体素级三维统计图采用 MNI152 T1 加权标准脑模板多片层马赛克布局呈现，' +
        '配套矢状位切片定位线及矢量显著性轮廓叠加。'
      );
    }
    return (
      'Volumetric statistical maps were displayed as a multi-slice mosaic overlaid on the ' +
      'MNI152 T1-weighted anatomical template with a sagittal scout locator panel and vector ' +
      'significance contours.'
    );
  }

  if (archetype.id === 'glass_mip_2d') {
    if (isZh) {
      return (
        '三维统计分布与网络拓扑采用 Nilearn 风格 2D 正交玻璃脑轮廓' +
        '（lyrz/ortho 矢量外框，参照 Abraham et al., 2014），以最大密度投影（MIP）' +
        '及/或连接组边叠加方式展示全脑空间定位。'
      );
    }
    return (
      'Whole-brain spatial distributions were rendered on Nilearn-style 2D orthographic ' +
      'glass-brain outlines (lyrz/ortho vector silhouettes, following Abraham et al., 2014) ' +
      'using maximum-intensity projection (MIP) and/or connectome overlays.'
    );
  }

  if (archetype.id === 'connectogram_2d') {
    if (isZh) {
      return (
        '全脑连接组拓扑采用纯矢量 2D 环形连接图呈现，外环按功能/解剖模块分段排布，' +
        '内部以分层捆绑贝塞尔弦线展示节点间连接强度与方向。'
      );
    }
    return (
      'Whole-brain connectivity patterns were depicted as a pure-vector 2D circular ' +
      'connectogram with module-grouped outer ring segments and hierarchically bundled chords.'
    );
  }

  if (isZh) {
    return (
      '脑网络连接矩阵采用纯矢量模块化邻接热图呈现，按功能网络模块分块并辅以模块边界标识。'
    );
  }
  return (
    'Brain connectivity matrices were rendered as a pure-vector modular adjacency heatmap ' +
    'grouped by functional network blocks with explicit module boundary annotations.'
  );
}

/**
 * Resolve human-readable colormap metadata and provenance citation.
 */
export function resolveColormapCitation(colormapId, customColormap = null) {
  const rawId = typeof colormapId === 'string' ? colormapId.trim() : 'rdbu';
  const lowerId = rawId.toLowerCase();

  if (lowerId === 'custom') {
    const customName = customColormap?.name ? String(customColormap.name) : 'custom colormap';
    const customType = customColormap?.type === 'sequential' ? 'sequential' : 'diverging';
    return {
      id: 'custom',
      displayName: customName,
      type: customType,
      citationKey: null,
      citationEn: 'a user-defined custom colormap',
      citationZh: `自定义${customType === 'sequential' ? '单向' : '双向'}色带（${customName}）`,
    };
  }

  const catalogEntry = Object.hasOwn(COLORMAPS, rawId) ? COLORMAPS[rawId] : null;
  const displayName = catalogEntry ? catalogEntry.nameEn : rawId;
  const mapType = catalogEntry?.type || (lowerId === 'cividis' ? 'sequential' : 'diverging');

  if (CRAMERI_COLORMAP_IDS.has(lowerId)) {
    return {
      id: lowerId,
      displayName,
      type: mapType,
      citationKey: 'crameri2020',
      citationEn:
        `the perceptually uniform Scientific Colour Map "${rawId}" ` +
        '(Crameri et al., 2020, Nature Communications)',
      citationZh:
        `感知均匀的 Scientific Colour Maps 色带「${rawId}」` +
        '（Crameri et al., 2020, Nature Communications）',
    };
  }

  if (lowerId === 'brainchart') {
    return {
      id: 'brainchart',
      displayName,
      type: 'diverging',
      citationKey: 'bethlehem2022',
      citationEn:
        'a perceptually uniform teal–coral diverging colormap ("BrainChart", ' +
        'inspired by Bethlehem et al., 2022, Nature)',
      citationZh:
        '感知均匀的青–珊瑚双向发散色带「BrainChart」' +
        '（灵感源自 Bethlehem et al., 2022, Nature）',
    };
  }

  if (lowerId === 'sa_axis') {
    return {
      id: 'sa_axis',
      displayName,
      type: 'diverging',
      citationKey: 'sydnor2023',
      citationEn:
        'a perceptually uniform gold–purple diverging colormap ("S–A Axis", ' +
        'inspired by Sydnor et al., 2023, Nature Neuroscience)',
      citationZh:
        '感知均匀的金–紫双向发散色带「S–A Axis」' +
        '（灵感源自 Sydnor et al., 2023, Nature Neuroscience）',
    };
  }

  if (lowerId === 'cividis') {
    return {
      id: 'cividis',
      displayName: 'Cividis',
      type: 'sequential',
      citationKey: 'nunez2018',
      citationEn:
        'the perceptually uniform, color-vision-deficiency-optimized "cividis" colormap ' +
        '(Nuñez et al., 2018, PLoS ONE)',
      citationZh:
        '感知均匀且面向色觉缺陷优化的「cividis」色带（Nuñez et al., 2018, PLoS ONE）',
    };
  }

  if (MATPLOTLIB_PERCEPTUAL_IDS.has(lowerId)) {
    return {
      id: lowerId,
      displayName,
      type: 'sequential',
      citationKey: null,
      citationEn: `the perceptually uniform sequential "${displayName}" colormap`,
      citationZh: `感知均匀的单向顺序色带「${displayName}」`,
    };
  }

  if (COLORBREWER_DIVERGING_IDS.has(lowerId)) {
    return {
      id: lowerId,
      displayName,
      type: 'diverging',
      citationKey: null,
      citationEn: `the diverging "${displayName}" colormap`,
      citationZh: `双向发散色带「${displayName}」`,
    };
  }

  return {
    id: lowerId,
    displayName,
    type: mapType,
    citationKey: null,
    citationEn: `the "${displayName}" colormap`,
    citationZh: `「${displayName}」色带`,
  };
}

function resolveThresholdCriterion(recipe, isZh) {
  if (recipe.statType === 'magnitude') {
    const symbol = (recipe.metricSymbol && String(recipe.metricSymbol).trim()) || 'effect';
    const threshold = formatCleanNumber(recipe.effectThreshold, '0.25');
    return {
      en: `|${symbol}| >= ${threshold}`,
      zh: `|${symbol}| >= ${threshold}`,
      kind: 'magnitude',
    };
  }

  const pValueText = formatCleanNumber(recipe.pThreshold, '0.05');
  const labelType = typeof recipe.pLabelType === 'string'
    ? recipe.pLabelType.trim().toLowerCase()
    : 'p_fdr';

  const pMap = {
    p: {
      en: `uncorrected p < ${pValueText}`,
      zh: `未校正 p < ${pValueText}`,
    },
    p_fdr: {
      en: `FDR-corrected p_FDR < ${pValueText}`,
      zh: `FDR 校正 p_FDR < ${pValueText}`,
    },
    q: {
      en: `FDR q < ${pValueText}`,
      zh: `FDR 校正 q < ${pValueText}`,
    },
    p_fwe: {
      en: `FWE-corrected p_FWE < ${pValueText}`,
      zh: `FWE 校正 p_FWE < ${pValueText}`,
    },
    p_spin: {
      en: `spatial-autocorrelation-preserving spin-test p_spin < ${pValueText}`,
      zh: `空间自相关校正旋转检验 p_spin < ${pValueText}`,
    },
  };

  const matched = Object.hasOwn(pMap, labelType) ? pMap[labelType] : pMap.p_fdr;
  return {
    en: matched.en,
    zh: matched.zh,
    kind: 'pvalue',
  };
}

function buildColormapAndThresholdSentence(recipe, isZh) {
  const cmapInfo = resolveColormapCitation(recipe.colormap, recipe.customColormap);
  const vminText = formatCleanNumber(recipe.vmin, '-1');
  const vmaxText = formatCleanNumber(recipe.vmax, '1');
  const metricText = recipe.metricLabel
    ? `${recipe.metricLabel}${recipe.metricSymbol ? ` (${recipe.metricSymbol})` : ''}`
    : (recipe.metricSymbol || (isZh ? '效应量' : 'effect values'));
  const reversedNoteEn = recipe.colormapReversed ? ' (reversed polarity)' : '';
  const reversedNoteZh = recipe.colormapReversed ? '（反向极性）' : '';
  const zeroLockNoteEn = recipe.zeroLock && Number(recipe.vmin) < 0 && Number(recipe.vmax) > 0
    ? ', symmetrically anchored at zero'
    : '';
  const zeroLockNoteZh = recipe.zeroLock && Number(recipe.vmin) < 0 && Number(recipe.vmax) > 0
    ? '，并以零点为中心对称锚定'
    : '';

  const colorSentence = isZh
    ? `统计指标「${metricText}」使用${cmapInfo.citationZh}${reversedNoteZh}进行颜色映射，` +
      `显示范围为 [${vminText}, ${vmaxText}]${zeroLockNoteZh}。`
    : `Statistical values (${metricText}) were mapped using ${cmapInfo.citationEn}` +
      `${reversedNoteEn} over the range [${vminText}, ${vmaxText}]${zeroLockNoteEn}.`;

  const criterion = resolveThresholdCriterion(recipe, isZh);
  let thresholdSentence = '';

  if (recipe.unthresholded) {
    const contourClauseEn = recipe.contourEnabled
      ? ` with significance contours highlighting ${criterion.en}`
      : '';
    const contourClauseZh = recipe.contourEnabled
      ? `，并叠加轮廓线标注满足 ${criterion.zh} 的显著区域`
      : '';
    thresholdSentence = isZh
      ? `全脑所有脑区均以不设阈值的连续全皮层填色方式呈现${contourClauseZh}。`
      : `Unthresholded continuous statistical values were displayed across all cortical ` +
        `parcels at full opacity${contourClauseEn}.`;
  } else if (recipe.dualCoding) {
    const contourClauseEn = recipe.contourEnabled
      ? ' and outlined with crisp significance contours'
      : '';
    const contourClauseZh = recipe.contourEnabled
      ? '并辅以显著性轮廓线勾勒'
      : '';
    thresholdSentence = isZh
      ? `统计显著性与效应量采用透明阈值双编码策略呈现（Allen et al., 2012, Neuron；` +
        `Taylor et al., 2023, NeuroImage）：颜色编码效应量大小，不透明度编码统计显著性；` +
        `满足 ${criterion.zh} 的区域以完全不透明显示${contourClauseZh}，` +
        '亚阈值区域则按平滑幂律衰减透明度保留于背景中，以避免硬阈值截断造成的信息损失。'
      : 'Effect magnitude and statistical significance were jointly visualized using ' +
        'transparent-threshold dual coding (Allen et al., 2012, Neuron; Taylor et al., 2023, ' +
        `NeuroImage), in which color encodes effect size and opacity encodes statistical ` +
        `evidence: regions meeting ${criterion.en} were displayed at full opacity` +
        `${contourClauseEn}, whereas subthreshold regions remained softly visible with ` +
        'smoothly attenuated opacity rather than being hard-masked.';
  } else {
    const contourClauseEn = recipe.contourEnabled
      ? ' with vector significance contours'
      : '';
    const contourClauseZh = recipe.contourEnabled
      ? '并叠加显著性边界轮廓'
      : '';
    thresholdSentence = isZh
      ? `显著性显示采用标准硬阈值截断：仅满足 ${criterion.zh} 的区域以完全不透明呈现` +
        `${contourClauseZh}，未达阈值区域予以隐藏。`
      : `Standard hard thresholding was applied such that only regions meeting ` +
        `${criterion.en} were displayed at full opacity${contourClauseEn}, while subthreshold ` +
        'regions were masked out.';
  }

  let cvdSentence = '';
  if (recipe.cvdMode && recipe.cvdMode !== 'none' && Object.hasOwn(CVD_MODE_LABELS, recipe.cvdMode)) {
    const cvdLabel = CVD_MODE_LABELS[recipe.cvdMode];
    cvdSentence = isZh
      ? `色觉可访问性采用 Machado et al. (2009) 生理模拟矩阵进行了${cvdLabel.zh}视角核查。`
      : `Color accessibility was inspected under a physiologically based ${cvdLabel.en} ` +
        'simulation matrix (Machado et al., 2009).';
  }

  return [colorSentence, thresholdSentence, cvdSentence].filter(Boolean).join(isZh ? '' : ' ');
}

function buildConnectomeSentence(recipe, archetype, isZh) {
  const isConnectomeArchetype =
    archetype.id === 'connectogram_2d' || archetype.id === 'matrix_2d';
  if (!isConnectomeArchetype && !recipe.connectome?.enabled) {
    return '';
  }

  const conn = recipe.connectome || {};
  const edgeFilterEn = conn.edgeThresholdMode === 'topPct'
    ? `retaining the top ${formatCleanNumber(conn.edgeTopPct, '20')}% strongest connections`
    : `retaining connections with |weight| >= ${formatCleanNumber(conn.edgeThreshold, '0')}`;
  const edgeFilterZh = conn.edgeThresholdMode === 'topPct'
    ? `保留权重最强的 Top ${formatCleanNumber(conn.edgeTopPct, '20')}% 连接`
    : `保留 |权重| >= ${formatCleanNumber(conn.edgeThreshold, '0')} 的连接`;

  if (isZh) {
    return (
      `连接组可视化${edgeFilterZh}，边颜色按` +
      `${conn.edgeColorMode === 'uniform' ? '统一色调' : '正/负连接符号'}编码，` +
      `节点按${conn.nodeColorMode === 'uniform' ? '统一配色' : '所属功能模块'}着色。`
    );
  }
  return (
    `Connectome edges were filtered by ${edgeFilterEn}, with edges colored by ` +
    `${conn.edgeColorMode === 'uniform' ? 'a uniform palette' : 'connection sign'} and nodes ` +
    `colored by ${conn.nodeColorMode === 'uniform' ? 'a uniform accent' : 'network module'}.`
  );
}

function usesExperimentalVolumeProjection(recipe, archetype, context) {
  if (context?.usedVolumeProjection === true || context?.volumeProjectionApproximation === true) {
    return true;
  }
  if (!SURFACE_ARCHETYPE_IDS.has(archetype.id)) {
    return false;
  }
  const inputMode = context?.inputMode || recipe?.dataIdentity?.mode;
  return inputMode === 'nifti';
}

function buildVolumeProjectionDisclosure(recipe, archetype, context, isZh) {
  if (!usesExperimentalVolumeProjection(recipe, archetype, context)) {
    return '';
  }
  const modeKey = Object.hasOwn(PROJECTION_MODE_LABELS, recipe.projectionMode)
    ? recipe.projectionMode
    : 'trilinear';
  const modeLabel = PROJECTION_MODE_LABELS[modeKey];

  if (isZh) {
    return (
      `需特别说明的是，三维 NIfTI 体素统计图到模板皮层表面的映射采用了 3D_brain Studio ` +
      `的实验性${modeLabel.zh}近似方法；该方法适用于客户端快速可视化展示，不等同于基于` +
      '个体解剖皮层带的 FreeSurfer 或 Connectome Workbench（wb_command）精确体素-表面配准。'
    );
  }
  return (
    'Note that volumetric NIfTI maps were projected onto the template cortical surface using ' +
    `3D_brain Studio's experimental ${modeLabel.en} approximation; this browser-side ` +
    'projection is intended for rapid visualization and is not equivalent to subject-specific ' +
    'anatomical ribbon mapping performed in FreeSurfer or Connectome Workbench.'
  );
}

function buildSoftwareAndExportSentence(recipe, archetype, dimensions, isZh) {
  const widthText = formatCleanNumber(dimensions.widthMm, '180');
  const heightText = formatCleanNumber(dimensions.heightMm, '70');
  const dpi = Number.isFinite(Number(recipe.exportDpi)) ? Number(recipe.exportDpi) : 600;
  const isPureSvg = archetype.outputKind === 'pure-svg';

  if (isZh) {
    const formatText = isPureSvg
      ? `纯矢量 SVG（并可按 ${dpi} DPI 栅格化导出 PNG）`
      : `混合矢量/位图 SVG（嵌入式栅格渲染分辨率 ${dpi} DPI）与 ${dpi} DPI PNG`;
    return (
      `所有神经影像可视化图表均在本地浏览器端使用 3D_brain Studio（无原始数据上传至外部服务器）生成，` +
      `按期刊物理版面尺寸 ${widthText} mm × ${heightText} mm 排版并导出为${formatText}，` +
      '同时在导出文件元数据中无损嵌入 .brainfig.json 配方以确保图表完全可复现。'
    );
  }

  const formatText = isPureSvg
    ? `pure scalable vector graphics (SVG; optionally rasterized to PNG at ${dpi} DPI)`
    : `hybrid vector-annotated SVG (with ${dpi} DPI embedded raster layers) and ${dpi} DPI PNG`;
  return (
    'Neuroimaging figures were generated locally on the client side using 3D_brain Studio ' +
    '(with all processing performed in-browser and no raw data transmitted to external servers), ' +
    `typeset to exact physical publication dimensions of ${widthText} mm × ${heightText} mm, ` +
    `and exported as ${formatText} with lossless embedded .brainfig.json recipe metadata for ` +
    'exact visual reproducibility.'
  );
}

/**
 * Generate a ready-to-paste publication Methods paragraph in English ('en') or Chinese ('zh').
 */
export function generateMethodsText(recipeInput, context = {}, lang = 'en') {
  const recipe = resolveMergedRecipe(recipeInput);
  const safeContext = context && typeof context === 'object' ? context : {};
  const isZh = isChineseLocale(lang);
  const archetype = resolveActiveArchetype(recipe, safeContext);
  const dimensions = resolvePhysicalDimensions(recipe, archetype, safeContext);

  const sentences = [
    buildSoftwareAndExportSentence(recipe, archetype, dimensions, isZh),
    resolveTemplateSummary(recipe, archetype, safeContext, isZh),
    buildColormapAndThresholdSentence(recipe, isZh),
    buildConnectomeSentence(recipe, archetype, isZh),
    buildVolumeProjectionDisclosure(recipe, archetype, safeContext, isZh),
  ].filter(Boolean);

  return sentences.join(isZh ? '' : ' ');
}

/**
 * Generate deduplicated BibTeX citations matching the exact methods active in `recipe` / `context`.
 */
export function generateBibtexCitations(recipeInput, context = {}) {
  const recipe = resolveMergedRecipe(recipeInput);
  const safeContext = context && typeof context === 'object' ? context : {};
  const archetype = resolveActiveArchetype(recipe, safeContext);
  const keys = new Set(['threeDBrainStudio']);

  if (SURFACE_ARCHETYPE_IDS.has(archetype.id)) {
    const templateId = safeContext.templateId || recipe.templateId || 'fsLR32k';
    keys.add(templateId === 'fsaverage5' ? 'fischl2012' : 'vanEssen2012');
  } else if (archetype.id === 'cerebellum_flat') {
    keys.add('diedrichsen2015');
  } else if (archetype.id === 'hippocampus_unfold') {
    keys.add('dekraker2022');
  } else if (archetype.id === 'subcortical_2d') {
    keys.add('lariviere2021');
  } else if (archetype.id === 'glass_mip_2d') {
    keys.add('abraham2014');
  }

  const cmapInfo = resolveColormapCitation(recipe.colormap, recipe.customColormap);
  if (cmapInfo.citationKey) {
    keys.add(cmapInfo.citationKey);
  }

  if (!recipe.unthresholded && recipe.dualCoding) {
    keys.add('allen2012');
    keys.add('taylor2023');
  }

  if (recipe.cvdMode && recipe.cvdMode !== 'none' && Object.hasOwn(CVD_MODE_LABELS, recipe.cvdMode)) {
    keys.add('machado2009');
  }

  return Array.from(keys)
    .map(key => BIBTEX_ENTRIES[key])
    .filter(Boolean)
    .join('\n\n');
}
