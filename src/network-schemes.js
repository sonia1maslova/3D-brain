/**
 * Single source of truth for the 8 built-in functional network reference taxonomies.
 * Shared across the frontend UI, browser custom-atlas decoder, validator, and build pipeline.
 */

export const NETWORK_SCHEMES = Object.freeze([
  Object.freeze({
    id: 'yeo7',
    count: 7,
    group: 'classic',
    name: 'Yeo 7',
    year: 2011,
    scope: 'cortical',
    descZh: 'Yeo 2011 · 经典 7 大皮层网络',
    descEn: 'Yeo 2011 · Classic 7 cortical networks',
    citation: 'Yeo et al. (2011), J Neurophysiol',
    sourceUrl: 'https://github.com/ThomasYeoLab/CBIG/tree/master/stable_projects/brain_parcellation/Yeo2011_fcMRI_clustering',
    resolutionNoteZh: 'Yeo 2011 原始 1 mm LiberalMask（皮层扩张掩码）',
    resolutionNoteEn: 'Original Yeo 2011 1 mm LiberalMask (dilated cortical mask)',
  }),
  Object.freeze({
    id: 'yeo17',
    count: 17,
    group: 'classic',
    name: 'Yeo 17',
    year: 2011,
    scope: 'cortical',
    descZh: 'Yeo 2011 · 经典 17 套细化皮层网络',
    descEn: 'Yeo 2011 · Classic 17 refined cortical networks',
    citation: 'Yeo et al. (2011), J Neurophysiol',
    sourceUrl: 'https://github.com/ThomasYeoLab/CBIG/tree/master/stable_projects/brain_parcellation/Yeo2011_fcMRI_clustering',
    resolutionNoteZh: 'Yeo 2011 原始 1 mm LiberalMask（皮层扩张掩码）',
    resolutionNoteEn: 'Original Yeo 2011 1 mm LiberalMask (dilated cortical mask)',
  }),
  Object.freeze({
    id: 'du15',
    count: 15,
    group: 'extended',
    name: 'DU15NET',
    year: 2024,
    scope: 'cortical',
    descZh: 'Du 2024 (Buckner) · 个体化精细 15 网络',
    descEn: 'Du 2024 (Buckner) · Precision 15 cortical networks',
    citation: 'Du et al. (2024), J Neurophysiol (Buckner Lab)',
    sourceUrl: 'https://github.com/Buckner-Lab/PrecisionNetworkMapping',
    resolutionNoteZh: 'NCT v1.1.0 FSLMNI2mm（2 mm，标签 16 NONE 归入未覆盖低信噪比皮层）',
    resolutionNoteEn: 'NCT v1.1.0 FSLMNI2mm (2 mm; label 16 NONE mapped to uncovered low-SNR cortex)',
  }),
  Object.freeze({
    id: 'cabnp12',
    count: 12,
    group: 'extended',
    name: 'CAB-NP 12',
    year: 2019,
    scope: 'cortical',
    descZh: 'Ji 2019 · Glasser 360 皮层 12 网络',
    descEn: 'Ji 2019 · Cole–Anticevic 12 cortical networks',
    citation: 'Ji et al. (2019), NeuroImage (MG360J12)',
    sourceUrl: 'https://github.com/ColeLab/ColeAnticevicNetPartition',
    resolutionNoteZh: 'NCT v1.1.0 FSLMNI2mm（2 mm，基于 Glasser 360 的皮层投影，不含皮层下）',
    resolutionNoteEn: 'NCT v1.1.0 FSLMNI2mm (2 mm; cortical-only Glasser 360 projection)',
  }),
  Object.freeze({
    id: 'kong17',
    count: 17,
    group: 'extended',
    name: 'Kong 17',
    year: 2021,
    scope: 'cortical',
    descZh: 'Kong 2021 · 含语言与听觉 17 皮层网络',
    descEn: 'Kong 2021 · 17 networks with Language & Auditory',
    citation: 'Kong et al. (2021), Cereb Cortex (AS400K17)',
    sourceUrl: 'https://github.com/ThomasYeoLab/CBIG/tree/master/stable_projects/brain_parcellation/Kong2022_ArealMSHBM',
    resolutionNoteZh: 'NCT v1.1.0 FSLMNI2mm（2 mm，Schaefer 400 映射至 Kong 17 皮层网络；拆分语言与听觉，不单设边缘网络）',
    resolutionNoteEn: 'NCT v1.1.0 FSLMNI2mm (2 mm; Schaefer 400 assigned to Kong 17 cortical networks; no separate Limbic network)',
  }),
  Object.freeze({
    id: 'gordon17',
    count: 17,
    group: 'extended',
    name: 'Gordon 17',
    year: 2017,
    scope: 'cortical',
    descZh: 'Gordon 2017 (MSC) · 含顶叶记忆与手/面/足运动',
    descEn: 'Gordon 2017 (MSC) · 17 networks incl. PMN & Hand/Face/Foot',
    citation: 'Gordon et al. (2017), Neuron (EG17)',
    sourceUrl: 'https://github.com/rubykong/cbig_network_correspondence',
    resolutionNoteZh: 'NCT v1.1.0 FSLMNI2mm（2 mm，Gordon 2017 MSC 皮层网络）',
    resolutionNoteEn: 'NCT v1.1.0 FSLMNI2mm (2 mm; Gordon 2017 MSC cortical networks)',
  }),
  Object.freeze({
    id: 'shen8',
    count: 8,
    group: 'extended',
    name: 'Shen 8',
    year: 2013,
    scope: 'whole-brain',
    descZh: 'Shen 2013 · 全脑 8 网络（含显著/皮层下与小脑）',
    descEn: 'Shen 2013 · Whole-brain 8 networks (incl. salience, subcortex & cerebellum)',
    citation: 'Shen et al. (2013), NeuroImage; Finn et al. (2015), Nat Neurosci (XS268_8)',
    sourceUrl: 'https://github.com/rubykong/cbig_network_correspondence',
    resolutionNoteZh: 'NCT v1.1.0 FSLMNI2mm（2 mm，保留未裁切全脑范围；SalSubcor 合并了显著性皮层、皮层下核团与小脑共 90 分区）',
    resolutionNoteEn: 'NCT v1.1.0 FSLMNI2mm (2 mm; unmasked whole-brain reference; SalSubcor combines salience cortex, subcortex & cerebellum)',
  }),
  Object.freeze({
    id: 'shirer13',
    count: 13,
    group: 'extended',
    name: 'Shirer 13',
    year: 2012,
    scope: 'cortico-cerebellar',
    descZh: 'Shirer 2012 (FIND) · 13 套网络（含小脑，不含基底节）',
    descEn: 'Shirer 2012 (FIND) · 13 networks (incl. cerebellum; no basal ganglia)',
    citation: 'Shirer et al. (2012), Cereb Cortex (NCT WS90_14)',
    sourceUrl: 'https://findlab.stanford.edu/functional_ROIs.html',
    resolutionNoteZh: 'NCT v1.1.0 FSLMNI2mm（2 mm；NCT 整理版含 13 个 FIND 网络，含小脑与部分丘脑节点，不含基底节）',
    resolutionNoteEn: 'NCT v1.1.0 FSLMNI2mm (2 mm; NCT set contains 13 FIND networks incl. cerebellar/thalamic ROIs, omitting Basal Ganglia)',
  }),
]);

export const REQUIRED_SCHEME_IDS = Object.freeze(['yeo7', 'yeo17']);

export const ALL_SCHEME_IDS = Object.freeze(NETWORK_SCHEMES.map((item) => item.id));

export const NCT_SCHEME_IDS = Object.freeze(
  NETWORK_SCHEMES.filter((item) => item.group === 'extended').map((item) => item.id),
);

export const NETWORK_SCHEME_BY_ID = Object.freeze(
  Object.fromEntries(NETWORK_SCHEMES.map((item) => [item.id, item])),
);

export const NCT_TOOLBOX_URL = 'https://github.com/rubykong/cbig_network_correspondence';

export function getNetworkSchemeMeta(schemeId) {
  return NETWORK_SCHEME_BY_ID[schemeId] || null;
}

export function orderedSchemeIds(references) {
  if (!references || typeof references !== 'object') return [...ALL_SCHEME_IDS];
  const present = ALL_SCHEME_IDS.filter((id) => Boolean(references[id]));
  const extras = Object.keys(references).filter((id) => !NETWORK_SCHEME_BY_ID[id]);
  return [...present, ...extras];
}
