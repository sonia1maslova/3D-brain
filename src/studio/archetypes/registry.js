/**
 * Declarative, zero-DOM figure archetype registry for 3D_brain Studio v4.
 *
 * Centralizes metadata, default sheet geometry, inspector section visibility,
 * and warm-stone porcelain inline SVG thumbnails for all 10 live archetypes.
 */

export const ARCHETYPE_GROUPS = Object.freeze({
  cortical: Object.freeze({
    id: 'cortical',
    order: 1,
    name: '皮层与展开',
    nameEn: 'Cortical & Unfolded',
    desc: '3D 多视角皮层渲染、平面展平图与等面积球面投影',
  }),
  anatomy: Object.freeze({
    id: 'anatomy',
    order: 2,
    name: '全脑与深部',
    nameEn: 'Subcortical & Unfolded Structures',
    desc: '小脑展平图、海马 AP×PD 展开与 14 个皮层下核团轮廓',
  }),
  volumetric: Object.freeze({
    id: 'volumetric',
    order: 3,
    name: '切片与玻璃脑',
    nameEn: 'Slices & Glass Brain',
    desc: 'T1w 多片层双编码马赛克与 2D 正交玻璃脑投影',
  }),
  connectome: Object.freeze({
    id: 'connectome',
    order: 4,
    name: '连接组与矩阵',
    nameEn: 'Connectome & Matrix',
    desc: '环形分层捆绑连接图与模块化邻接矩阵热图',
  }),
});

export const ARCHETYPE_GROUP_LIST = Object.freeze(
  Object.values(ARCHETYPE_GROUPS).sort((first, second) => first.order - second.order)
);

function buildThumbnailSvg(bodyMarkup) {
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 44 26"',
    ' width="44" height="26" fill="none" aria-hidden="true" focusable="false">',
    bodyMarkup,
    '</svg>',
  ].join('');
}

// Inline thumbnails deliberately avoid <defs> IDs so all 10 cards can mount
// concurrently in the Archetype Switcher Gallery without SVG ID collisions.
const ICON_CORTICAL_3D = buildThumbnailSvg(
  '<rect x="1" y="1" width="42" height="24" rx="4" fill="#f6f3ee" stroke="#dcd6cc" stroke-width="1"/>' +
  '<path d="M7.5 14.5c0-4.2 3.1-7.3 7.6-7.3 3.7 0 6.2 2 6.5 4.9.2 2.2-1 4-2.8 4.9' +
  '-.9.4-1.5 1.1-1.9 2.1-.6 1.3-2 1.8-3.4 1.2-1.1-.5-1.6-1.5-2.6-1.8' +
  '-2-.6-3.4-2-3.4-4Z" fill="#ebe6dc" stroke="#364248" stroke-width="1.15" stroke-linejoin="round"/>' +
  '<path d="M11 10.6c1.5-.8 3.2-.6 4.4.4" stroke="#b9543c" stroke-width="1.6" stroke-linecap="round"/>' +
  '<path d="M15.4 15.1c1.2-.3 2.3-1 3.1-1.9" stroke="#3c6e9e" stroke-width="1.5" stroke-linecap="round"/>' +
  '<path d="M36.5 14.5c0-4.2-3.1-7.3-7.6-7.3-3.7 0-6.2 2-6.5 4.9-.2 2.2 1 4 2.8 4.9' +
  '.9.4 1.5 1.1 1.9 2.1.6 1.3 2 1.8 3.4 1.2 1.1-.5 1.6-1.5 2.6-1.8' +
  ' 2-.6 3.4-2 3.4-4Z" fill="#ebe6dc" stroke="#364248" stroke-width="1.15" stroke-linejoin="round"/>' +
  '<path d="M33 10.6c-1.5-.8-3.2-.6-4.4.4" stroke="#b9543c" stroke-width="1.6" stroke-linecap="round"/>' +
  '<path d="M28.6 15.1c-1.2-.3-2.3-1-3.1-1.9" stroke="#3c6e9e" stroke-width="1.5" stroke-linecap="round"/>'
);

const ICON_CORTICAL_FLATMAP = buildThumbnailSvg(
  '<rect x="1" y="1" width="42" height="24" rx="4" fill="#f6f3ee" stroke="#dcd6cc" stroke-width="1"/>' +
  '<path d="M5.5 13c.4-4.8 3.9-7.6 8.3-7.4 3.4.1 6.2 2.4 6.7 5.7.5 3.6-1.3 7.6-5.2 8.9' +
  '-4.4 1.4-10.2-1.8-9.8-7.2Z" fill="#ebe6dc" stroke="#364248" stroke-width="1.1"/>' +
  '<path d="M9.4 9.5c2.2.2 4.1 1.5 5.1 3.5M8.2 15.2c2.4-.5 4.9.1 6.9 1.6"' +
  ' stroke="#7d898e" stroke-width="0.9" stroke-linecap="round"/>' +
  '<ellipse cx="14.2" cy="11.2" rx="2.4" ry="1.7" fill="#c45c40" fill-opacity="0.72"/>' +
  '<path d="M38.5 13c-.4-4.8-3.9-7.6-8.3-7.4-3.4.1-6.2 2.4-6.7 5.7-.5 3.6 1.3 7.6 5.2 8.9' +
  ' 4.4 1.4 10.2-1.8 9.8-7.2Z" fill="#ebe6dc" stroke="#364248" stroke-width="1.1"/>' +
  '<path d="M34.6 9.5c-2.2.2-4.1 1.5-5.1 3.5M35.8 15.2c-2.4-.5-4.9.1-6.9 1.6"' +
  ' stroke="#7d898e" stroke-width="0.9" stroke-linecap="round"/>' +
  '<ellipse cx="30.2" cy="14.4" rx="2.5" ry="1.7" fill="#3c6e9e" fill-opacity="0.72"/>'
);

const ICON_MOLLWEIDE_2D = buildThumbnailSvg(
  '<rect x="1" y="1" width="42" height="24" rx="4" fill="#f6f3ee" stroke="#dcd6cc" stroke-width="1"/>' +
  '<ellipse cx="13" cy="13" rx="8.4" ry="5.6" fill="#ebe6dc" stroke="#364248" stroke-width="1.1"/>' +
  '<path d="M13 7.4v11.2M8.8 8.3c1.6 3 1.6 6.4 0 9.4M17.2 8.3c-1.6 3-1.6 6.4 0 9.4M4.8 13h16.4"' +
  ' stroke="#9aa3a7" stroke-width="0.7"/>' +
  '<ellipse cx="10.8" cy="11.6" rx="2.2" ry="1.4" fill="#c45c40" fill-opacity="0.75"/>' +
  '<ellipse cx="31" cy="13" rx="8.4" ry="5.6" fill="#ebe6dc" stroke="#364248" stroke-width="1.1"/>' +
  '<path d="M31 7.4v11.2M26.8 8.3c1.6 3 1.6 6.4 0 9.4M35.2 8.3c-1.6 3-1.6 6.4 0 9.4M22.8 13h16.4"' +
  ' stroke="#9aa3a7" stroke-width="0.7"/>' +
  '<ellipse cx="33" cy="14.2" rx="2.3" ry="1.4" fill="#3c6e9e" fill-opacity="0.75"/>'
);

const ICON_CEREBELLUM_FLAT = buildThumbnailSvg(
  '<rect x="1" y="1" width="42" height="24" rx="4" fill="#f6f3ee" stroke="#dcd6cc" stroke-width="1"/>' +
  '<path d="M22 4.8c4.4 0 8.5 1.8 10.6 5.2 1.2 1.9 1.1 4.4-.2 6.3-2 2.9-5.8 4.9-10.4 4.9' +
  '-4.6 0-8.4-2-10.4-4.9-1.3-1.9-1.4-4.4-.2-6.3C13.5 6.6 17.6 4.8 22 4.8Z"' +
  ' fill="#ebe6dc" stroke="#364248" stroke-width="1.1"/>' +
  '<path d="M12.2 10.2c3.2 1 16.4 1 19.6 0M11.3 13.4c3.5.8 17.9.8 21.4 0' +
  'M13.6 16.7c2.8.7 14 .7 16.8 0" stroke="#7d898e" stroke-width="0.85"/>' +
  '<path d="M22 5.2v15.6" stroke="#8e989c" stroke-width="0.75" stroke-dasharray="1.5 1.5"/>' +
  '<path d="M14.2 10.9c2.2.4 4.4.5 6.4.4v1.7c-2.2.1-4.5 0-6.8-.4Z" fill="#c45c40" fill-opacity="0.76"/>' +
  '<path d="M23.4 13.8c2.1 0 4.3-.1 6.3-.4l-.7 2.2c-1.8.3-3.7.4-5.6.4Z" fill="#3c6e9e" fill-opacity="0.76"/>'
);

const ICON_HIPPOCAMPUS_UNFOLD = buildThumbnailSvg(
  '<rect x="1" y="1" width="42" height="24" rx="4" fill="#f6f3ee" stroke="#dcd6cc" stroke-width="1"/>' +
  '<rect x="5.5" y="6" width="21" height="14" rx="1.6" fill="#ebe6dc" stroke="#364248" stroke-width="1.05"/>' +
  '<rect x="6" y="6.5" width="20" height="3.2" fill="#3c6e9e" fill-opacity="0.28"/>' +
  '<rect x="6" y="9.7" width="20" height="3.6" fill="#c45c40" fill-opacity="0.58"/>' +
  '<rect x="6" y="13.3" width="20" height="3.2" fill="#df9a7e" fill-opacity="0.34"/>' +
  '<path d="M5.5 9.7h21M5.5 13.3h21M5.5 16.5h21" stroke="#626f75" stroke-width="0.75"/>' +
  '<path d="M31.5 16.8c-.4-3.6 1.5-7.4 4.4-8.8 1.5-.7 2.8.2 2.4 1.7-.4 1.6-1.8 2.6-1.8 4.4' +
  ' 0 1.4.9 2.6 2 3.1" stroke="#364248" stroke-width="1.35" stroke-linecap="round"/>' +
  '<circle cx="35.3" cy="10.8" r="1.3" fill="#c45c40"/>'
);

const ICON_SUBCORTICAL_2D = buildThumbnailSvg(
  '<rect x="1" y="1" width="42" height="24" rx="4" fill="#f6f3ee" stroke="#dcd6cc" stroke-width="1"/>' +
  '<path d="M17.2 8.2c-2.8.3-5.1 2.2-5.4 5-.2 2.3 1.2 4.6 3.5 5.2" stroke="#364248" stroke-width="1.1" stroke-linecap="round"/>' +
  '<path d="M26.8 8.2c2.8.3 5.1 2.2 5.4 5 .2 2.3-1.2 4.6-3.5 5.2" stroke="#364248" stroke-width="1.1" stroke-linecap="round"/>' +
  '<ellipse cx="18.2" cy="12.6" rx="2.7" ry="3.8" fill="#c45c40" fill-opacity="0.75" stroke="#364248" stroke-width="0.9"/>' +
  '<ellipse cx="25.8" cy="12.6" rx="2.7" ry="3.8" fill="#3c6e9e" fill-opacity="0.75" stroke="#364248" stroke-width="0.9"/>' +
  '<ellipse cx="13.5" cy="13.8" rx="1.6" ry="2.8" fill="#ebe6dc" stroke="#364248" stroke-width="0.9"/>' +
  '<ellipse cx="30.5" cy="13.8" rx="1.6" ry="2.8" fill="#ebe6dc" stroke="#364248" stroke-width="0.9"/>' +
  '<circle cx="16.4" cy="18.2" r="1.4" fill="#df967c" stroke="#364248" stroke-width="0.8"/>' +
  '<circle cx="27.6" cy="18.2" r="1.4" fill="#6d92b8" stroke="#364248" stroke-width="0.8"/>'
);

const ICON_SLICE_MONTAGE = buildThumbnailSvg(
  '<rect x="1" y="1" width="42" height="24" rx="4" fill="#f6f3ee" stroke="#dcd6cc" stroke-width="1"/>' +
  '<rect x="4.5" y="5.5" width="9.5" height="15" rx="1.8" fill="#2c353a"/>' +
  '<path d="M6.8 14.5c0-2.6 1.5-4.4 3.5-4.4 1.6 0 2.5 1.2 2.5 2.8 0 1.9-1.1 3.1-2.7 3.1' +
  '-1.8 0-3.3-.6-3.3-1.5Z" fill="#778288"/>' +
  '<path d="M5.4 9.5h7.6M5.4 12.8h7.6M5.4 16.1h7.6" stroke="#d98a6c" stroke-width="0.7"/>' +
  '<rect x="16" y="5.5" width="7.2" height="15" rx="1.6" fill="#2c353a"/>' +
  '<ellipse cx="19.6" cy="13" rx="2.4" ry="4.4" fill="#7e888d"/>' +
  '<circle cx="20.4" cy="11.3" r="1.2" fill="#d96b4d"/>' +
  '<rect x="24.5" y="5.5" width="7.2" height="15" rx="1.6" fill="#2c353a"/>' +
  '<ellipse cx="28.1" cy="13" rx="2.6" ry="4.7" fill="#7e888d"/>' +
  '<circle cx="27.2" cy="14.5" r="1.3" fill="#5b91c4"/>' +
  '<rect x="33" y="5.5" width="6.5" height="15" rx="1.6" fill="#2c353a"/>' +
  '<ellipse cx="36.2" cy="13" rx="2.1" ry="4" fill="#7e888d"/>' +
  '<circle cx="36.6" cy="11.6" r="1.1" fill="#d96b4d"/>'
);

const ICON_GLASS_MIP_2D = buildThumbnailSvg(
  '<rect x="1" y="1" width="42" height="24" rx="4" fill="#f6f3ee" stroke="#dcd6cc" stroke-width="1"/>' +
  '<path d="M5.5 14c0-3.4 2.5-5.8 6-5.8 3 0 5.2 1.8 5.2 4.5 0 2.4-1.6 4.1-4.1 4.4' +
  '-2.6.3-7.1-.3-7.1-3.1Z" fill="#faf8f4" stroke="#627077" stroke-width="1"/>' +
  '<circle cx="10.2" cy="11.8" r="1.4" fill="#c45c40"/>' +
  '<circle cx="13.8" cy="14.2" r="1.2" fill="#3c6e9e"/>' +
  '<path d="M10.2 11.8L13.8 14.2" stroke="#364248" stroke-width="0.75"/>' +
  '<ellipse cx="23" cy="13" rx="4.4" ry="5.5" fill="#faf8f4" stroke="#627077" stroke-width="1"/>' +
  '<circle cx="21.5" cy="11.5" r="1.2" fill="#c45c40"/>' +
  '<circle cx="24.6" cy="14.1" r="1.2" fill="#3c6e9e"/>' +
  '<path d="M21.5 11.5L24.6 14.1" stroke="#364248" stroke-width="0.75"/>' +
  '<ellipse cx="34.2" cy="13" rx="4.6" ry="5.8" fill="#faf8f4" stroke="#627077" stroke-width="1"/>' +
  '<circle cx="32.7" cy="10.8" r="1.2" fill="#c45c40"/>' +
  '<circle cx="35.8" cy="14.8" r="1.2" fill="#3c6e9e"/>' +
  '<path d="M32.7 10.8L35.8 14.8" stroke="#364248" stroke-width="0.75"/>'
);

const ICON_CONNECTOGRAM_2D = buildThumbnailSvg(
  '<rect x="1" y="1" width="42" height="24" rx="4" fill="#f6f3ee" stroke="#dcd6cc" stroke-width="1"/>' +
  '<path d="M22 4.3a8.7 8.7 0 0 1 7.8 4.8" stroke="#c45c40" stroke-width="2" stroke-linecap="round"/>' +
  '<path d="M30.4 11.3a8.7 8.7 0 0 1-3.1 8.8" stroke="#3c6e9e" stroke-width="2" stroke-linecap="round"/>' +
  '<path d="M25.1 21.1a8.7 8.7 0 0 1-9.4-1.7" stroke="#4c7d6c" stroke-width="2" stroke-linecap="round"/>' +
  '<path d="M14.1 17a8.7 8.7 0 0 1 5.8-12.5" stroke="#8b7355" stroke-width="2" stroke-linecap="round"/>' +
  '<path d="M16.5 8.5Q22 13 28.4 15.8" stroke="#c45c40" stroke-width="1" stroke-opacity="0.85"/>' +
  '<path d="M27.6 8.6Q22 13 17.2 18.4" stroke="#3c6e9e" stroke-width="1" stroke-opacity="0.85"/>' +
  '<path d="M14.6 13.6Q22 13 29.2 11.5" stroke="#556268" stroke-width="0.9" stroke-opacity="0.75"/>'
);

const ICON_MATRIX_2D = buildThumbnailSvg(
  '<rect x="1" y="1" width="42" height="24" rx="4" fill="#f6f3ee" stroke="#dcd6cc" stroke-width="1"/>' +
  '<rect x="14" y="5" width="16" height="16" rx="1.2" fill="#faf8f4" stroke="#364248" stroke-width="1"/>' +
  '<rect x="14.5" y="5.5" width="3.7" height="3.7" fill="#c45c40"/>' +
  '<rect x="18.2" y="5.5" width="3.7" height="3.7" fill="#e5b09b"/>' +
  '<rect x="21.9" y="5.5" width="3.7" height="3.7" fill="#dce5ee"/>' +
  '<rect x="25.6" y="5.5" width="3.9" height="3.7" fill="#6d92b8"/>' +
  '<rect x="14.5" y="9.2" width="3.7" height="3.7" fill="#e5b09b"/>' +
  '<rect x="18.2" y="9.2" width="3.7" height="3.7" fill="#c45c40"/>' +
  '<rect x="21.9" y="9.2" width="3.7" height="3.7" fill="#f1ece4"/>' +
  '<rect x="25.6" y="9.2" width="3.9" height="3.7" fill="#aac3db"/>' +
  '<rect x="14.5" y="12.9" width="3.7" height="3.7" fill="#dce5ee"/>' +
  '<rect x="18.2" y="12.9" width="3.7" height="3.7" fill="#f1ece4"/>' +
  '<rect x="21.9" y="12.9" width="3.7" height="3.7" fill="#3c6e9e"/>' +
  '<rect x="25.6" y="12.9" width="3.9" height="3.7" fill="#6d92b8"/>' +
  '<rect x="14.5" y="16.6" width="3.7" height="3.9" fill="#6d92b8"/>' +
  '<rect x="18.2" y="16.6" width="3.7" height="3.9" fill="#aac3db"/>' +
  '<rect x="21.9" y="16.6" width="3.7" height="3.9" fill="#6d92b8"/>' +
  '<rect x="25.6" y="16.6" width="3.9" height="3.9" fill="#3c6e9e"/>' +
  '<path d="M14 12.9h16M21.9 5v16" stroke="#2f3a40" stroke-width="0.9"/>'
);

function defineArchetype(entry) {
  return Object.freeze({
    ...entry,
    acceptedInputs: Object.freeze([...entry.acceptedInputs]),
    inspectorGroups: Object.freeze([...entry.inspectorGroups]),
  });
}

export const ARCHETYPES = Object.freeze({
  cortical_3d: defineArchetype({
    id: 'cortical_3d',
    group: 'cortical',
    name: '3D 皮层多视角',
    nameEn: '3D Cortical Multi-View',
    shortTag: '3D 多视角',
    desc: 'BrainNet 1/2/4/6/8 视角渲染，支持磨砂玻璃壳与 3D 连接组叠加',
    outputKind: 'hybrid-svg',
    acceptedInputs: ['csv', 'nifti', 'gifti', 'connectome'],
    defaultPaperWidthMm: 180,
    defaultAspect: 2.57,
    inspectorGroups: [
      'layout',
      'surface',
      'colormap',
      'dualCoding',
      'connectome',
      'annotations',
      'export',
    ],
    iconSvg: ICON_CORTICAL_3D,
  }),
  cortical_flatmap: defineArchetype({
    id: 'cortical_flatmap',
    group: 'cortical',
    name: '皮层展开图 (Flatmap)',
    nameEn: '2D Cortical Flatmap',
    shortTag: '2D 展开',
    desc: '双半球皮层平面展开，保留沟回底纹与矢量 ROI 显著性轮廓',
    outputKind: 'hybrid-svg',
    acceptedInputs: ['csv', 'nifti', 'gifti'],
    defaultPaperWidthMm: 180,
    defaultAspect: 2.0,
    inspectorGroups: ['layout', 'flatmap', 'colormap', 'dualCoding', 'annotations', 'export'],
    iconSvg: ICON_CORTICAL_FLATMAP,
  }),
  mollweide_2d: defineArchetype({
    id: 'mollweide_2d',
    group: 'cortical',
    name: '球面等面积投影',
    nameEn: 'Equal-Area Mollweide',
    shortTag: '等面积投影',
    desc: '无切口球面 Mollweide 等面积皮层投影，精确保持表面积比例',
    outputKind: 'hybrid-svg',
    acceptedInputs: ['csv', 'nifti', 'gifti'],
    defaultPaperWidthMm: 180,
    defaultAspect: 2.05,
    inspectorGroups: ['layout', 'projection', 'colormap', 'dualCoding', 'annotations', 'export'],
    iconSvg: ICON_MOLLWEIDE_2D,
  }),
  cerebellum_flat: defineArchetype({
    id: 'cerebellum_flat',
    group: 'anatomy',
    name: '小脑展开图 (SUIT 风格)',
    nameEn: 'Cerebellar Lobular Flatmap',
    shortTag: '纯矢量 · 小脑',
    desc: 'SUIT 风格纯矢量小脑展平图，含 I–X 小叶、Crus I/II 与主要裂隙线',
    outputKind: 'pure-svg',
    acceptedInputs: ['csv', 'nifti'],
    defaultPaperWidthMm: 120,
    defaultAspect: 1.15,
    inspectorGroups: ['layout', 'anatomy', 'colormap', 'dualCoding', 'annotations', 'export'],
    iconSvg: ICON_CEREBELLUM_FLAT,
  }),
  hippocampus_unfold: defineArchetype({
    id: 'hippocampus_unfold',
    group: 'anatomy',
    name: '海马展开图 (AP×PD)',
    nameEn: 'Hippocampal Unfolded Map',
    shortTag: '纯矢量 · 海马',
    desc: 'HippUnfold 风格 AP×PD 纯矢量海马展平图，含 Sub/CA1–4/DG 亚区与 3D 示意插图',
    outputKind: 'pure-svg',
    acceptedInputs: ['csv'],
    defaultPaperWidthMm: 130,
    defaultAspect: 1.55,
    inspectorGroups: ['layout', 'anatomy', 'colormap', 'dualCoding', 'annotations', 'export'],
    iconSvg: ICON_HIPPOCAMPUS_UNFOLD,
  }),
  subcortical_2d: defineArchetype({
    id: 'subcortical_2d',
    group: 'anatomy',
    name: '皮层下 14 核团 (2D)',
    nameEn: 'Subcortical 2D Silhouettes',
    shortTag: '纯矢量 · 核团',
    desc: 'ENIGMA/aseg 风格 14 个皮层下核团纯矢量冠状与轴位轮廓图',
    outputKind: 'pure-svg',
    acceptedInputs: ['csv'],
    defaultPaperWidthMm: 140,
    defaultAspect: 1.65,
    inspectorGroups: ['layout', 'anatomy', 'colormap', 'dualCoding', 'annotations', 'export'],
    iconSvg: ICON_SUBCORTICAL_2D,
  }),
  slice_montage: defineArchetype({
    id: 'slice_montage',
    group: 'volumetric',
    name: 'T1w 多片层马赛克',
    nameEn: 'Dual-Coded Slice Mosaic',
    shortTag: '片层马赛克',
    desc: 'MNI152 T1w 多切片马赛克，附矢状定位线与双编码矢量显著性轮廓',
    outputKind: 'hybrid-svg',
    acceptedInputs: ['nifti'],
    defaultPaperWidthMm: 180,
    defaultAspect: 1.95,
    inspectorGroups: ['layout', 'slices', 'colormap', 'dualCoding', 'annotations', 'export'],
    iconSvg: ICON_SLICE_MONTAGE,
  }),
  glass_mip_2d: defineArchetype({
    id: 'glass_mip_2d',
    group: 'volumetric',
    name: '2D 玻璃脑 (MIP)',
    nameEn: '2D Orthographic Glass Brain',
    shortTag: '玻璃脑 MIP',
    desc: 'Nilearn 风格 lyrz/ortho 正交玻璃脑轮廓，支持最大密度投影与连接组叠加',
    outputKind: 'hybrid-svg',
    acceptedInputs: ['nifti', 'connectome'],
    defaultPaperWidthMm: 180,
    defaultAspect: 2.5,
    inspectorGroups: [
      'layout',
      'glassMip',
      'colormap',
      'dualCoding',
      'connectome',
      'annotations',
      'export',
    ],
    iconSvg: ICON_GLASS_MIP_2D,
  }),
  connectogram_2d: defineArchetype({
    id: 'connectogram_2d',
    group: 'connectome',
    name: '2D 环形连接图',
    nameEn: 'Circular Connectogram',
    shortTag: '纯矢量 · 环形',
    desc: '纯矢量分层捆绑弦图与模块外环，清晰呈现全脑网络间强连接模式',
    outputKind: 'pure-svg',
    acceptedInputs: ['connectome', 'matrix'],
    defaultPaperWidthMm: 120,
    defaultAspect: 1.0,
    inspectorGroups: ['layout', 'connectome', 'colormap', 'annotations', 'export'],
    iconSvg: ICON_CONNECTOGRAM_2D,
  }),
  matrix_2d: defineArchetype({
    id: 'matrix_2d',
    group: 'connectome',
    name: '模块连接矩阵',
    nameEn: 'Modular Adjacency Matrix',
    shortTag: '纯矢量 · 矩阵',
    desc: '纯矢量 Yeo/模块分块邻接热图，支持上下三角拆分对比与模块边框标注',
    outputKind: 'pure-svg',
    acceptedInputs: ['connectome', 'matrix'],
    defaultPaperWidthMm: 115,
    defaultAspect: 1.05,
    inspectorGroups: ['layout', 'matrix', 'colormap', 'dualCoding', 'annotations', 'export'],
    iconSvg: ICON_MATRIX_2D,
  }),
});

export const ARCHETYPE_LIST = Object.freeze(Object.values(ARCHETYPES));

/**
 * Return whether an archetype ID belongs to the registered live catalog.
 */
export function isValidArchetype(id) {
  return typeof id === 'string' && Object.hasOwn(ARCHETYPES, id);
}

/**
 * Look up a registered archetype definition by ID, returning null if unknown.
 */
export function getArchetype(id) {
  if (!isValidArchetype(id)) {
    return null;
  }
  return ARCHETYPES[id];
}

/**
 * Return archetypes grouped in canonical family order, or only the archetypes
 * for a specific group when `groupId` is provided.
 */
export function getArchetypesByGroup(groupId = null) {
  if (groupId !== null && groupId !== undefined) {
    if (typeof groupId !== 'string' || !Object.hasOwn(ARCHETYPE_GROUPS, groupId)) {
      return Object.freeze([]);
    }
    return Object.freeze(
      ARCHETYPE_LIST.filter(archetype => archetype.group === groupId)
    );
  }

  return Object.freeze(
    ARCHETYPE_GROUP_LIST.map(group => Object.freeze({
      ...group,
      group,
      archetypes: Object.freeze(
        ARCHETYPE_LIST.filter(archetype => archetype.group === group.id)
      ),
    }))
  );
}
