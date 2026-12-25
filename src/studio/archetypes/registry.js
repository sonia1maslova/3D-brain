/**
 * Declarative, zero-DOM figure archetype registry for 3D_brain Studio v4.
 *
 * Focused exclusively on the 6 mainstream publication neuroimaging archetypes:
 * 3D Cortical Multi-View, 2D Cortical Flatmap, MNI152 T1w Slice Mosaic,
 * 2D Orthographic Glass Brain (MIP), Circular Connectogram, and Modular Matrix.
 */

export const ARCHETYPE_GROUPS = Object.freeze({
  cortical: Object.freeze({
    id: 'cortical',
    order: 1,
    name: '皮层表面',
    nameEn: 'Cortical Surface',
    desc: '3D 多视角皮层渲染与 2D 平面展开图',
  }),
  volumetric: Object.freeze({
    id: 'volumetric',
    order: 2,
    name: '体素与玻璃脑',
    nameEn: 'Volumetric & Glass Brain',
    desc: 'MNI152 T1w 多片层马赛克与 2D 正交玻璃脑 MIP',
  }),
  connectome: Object.freeze({
    id: 'connectome',
    order: 3,
    name: '连接组网络',
    nameEn: 'Connectome & Matrix',
    desc: '2D 环形捆绑连接图与模块化邻接矩阵热图',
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
    pillLabel: '3D 皮层',
    name: '3D 皮层多视角',
    nameEn: '3D Cortical Multi-View',
    shortTag: '3D 多视角',
    desc: 'BrainNet 1/2/4/6/8 视角渲染，支持磨砂玻璃壳与 3D 连接组叠加',
    outputKind: 'hybrid-svg',
    acceptedInputs: ['csv', 'nifti', 'gifti', 'connectome'],
    defaultPaperWidthMm: 180,
    defaultAspect: 2.57,
    inspectorGroups: ['layout', 'surface', 'colormap', 'dualCoding', 'connectome', 'annotations'],
    iconSvg: ICON_CORTICAL_3D,
  }),
  cortical_flatmap: defineArchetype({
    id: 'cortical_flatmap',
    group: 'cortical',
    pillLabel: '皮层展开',
    name: '皮层展开图 (Flatmap)',
    nameEn: '2D Cortical Flatmap',
    shortTag: '2D 展开',
    desc: '双半球皮层平面展开，保留沟回底纹与矢量 ROI 显著性轮廓',
    outputKind: 'hybrid-svg',
    acceptedInputs: ['csv', 'nifti', 'gifti'],
    defaultPaperWidthMm: 180,
    defaultAspect: 2.0,
    inspectorGroups: ['layout', 'flatmap', 'colormap', 'dualCoding'],
    iconSvg: ICON_CORTICAL_FLATMAP,
  }),
  slice_montage: defineArchetype({
    id: 'slice_montage',
    group: 'volumetric',
    pillLabel: 'T1w 切片',
    name: 'T1w 多片层马赛克',
    nameEn: 'Dual-Coded Slice Mosaic',
    shortTag: 'T1w 片层',
    desc: 'MNI152 T1w 多切片马赛克，附矢状定位线与双编码矢量显著性轮廓',
    outputKind: 'hybrid-svg',
    acceptedInputs: ['nifti'],
    defaultPaperWidthMm: 180,
    defaultAspect: 1.95,
    inspectorGroups: ['layout', 'slices', 'colormap', 'dualCoding'],
    iconSvg: ICON_SLICE_MONTAGE,
  }),
  glass_mip_2d: defineArchetype({
    id: 'glass_mip_2d',
    group: 'volumetric',
    pillLabel: '玻璃脑',
    name: '2D 玻璃脑 (MIP)',
    nameEn: '2D Orthographic Glass Brain',
    shortTag: '玻璃脑 MIP',
    desc: 'Nilearn 风格 lyrz/ortho 正交玻璃脑，支持统计图 MIP 与连接组叠加',
    outputKind: 'hybrid-svg',
    acceptedInputs: ['nifti', 'connectome'],
    defaultPaperWidthMm: 180,
    defaultAspect: 2.5,
    inspectorGroups: ['layout', 'glassMip', 'colormap', 'dualCoding', 'connectome'],
    iconSvg: ICON_GLASS_MIP_2D,
  }),
  connectogram_2d: defineArchetype({
    id: 'connectogram_2d',
    group: 'connectome',
    pillLabel: '环形连接',
    name: '2D 环形连接图',
    nameEn: 'Circular Connectogram',
    shortTag: '纯矢量 · 环形',
    desc: '纯矢量分层捆绑弦图与模块外环，清晰呈现全脑网络强连接',
    outputKind: 'pure-svg',
    acceptedInputs: ['connectome', 'matrix'],
    defaultPaperWidthMm: 120,
    defaultAspect: 1.0,
    inspectorGroups: ['layout', 'connectome'],
    iconSvg: ICON_CONNECTOGRAM_2D,
  }),
  matrix_2d: defineArchetype({
    id: 'matrix_2d',
    group: 'connectome',
    pillLabel: '连接矩阵',
    name: '模块连接矩阵',
    nameEn: 'Modular Adjacency Matrix',
    shortTag: '纯矢量 · 矩阵',
    desc: '纯矢量模块分块邻接热图，支持上下三角原始/阈值拆分对比',
    outputKind: 'pure-svg',
    acceptedInputs: ['connectome', 'matrix'],
    defaultPaperWidthMm: 115,
    defaultAspect: 1.05,
    inspectorGroups: ['layout', 'matrix', 'colormap'],
    iconSvg: ICON_MATRIX_2D,
  }),
});

export const ARCHETYPE_LIST = Object.freeze(Object.values(ARCHETYPES));

export function isValidArchetype(id) {
  return typeof id === 'string' && Object.hasOwn(ARCHETYPES, id);
}

export function getArchetype(id) {
  if (!isValidArchetype(id)) {
    return null;
  }
  return ARCHETYPES[id];
}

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
