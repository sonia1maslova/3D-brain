/**
 * Original MIT-licensed 100% pure-vector SVG unfolded & subcortical brain archetypes:
 * 1. Cerebellar Unfolded Lobular Flatmap (SUIT-style butterfly map: I-X, Crus I/II, Vermis)
 * 2. Hippocampal Unfolded AP x PD Canonical Map (HippUnfold-style: Sub, CA1-4, DG + 3D inset)
 * 3. Subcortical 14-Nuclei 2D Silhouettes (ENIGMA / aseg-style coronal + axial layout)
 *
 * Every renderer honors Studio's perceptually uniform colormaps, Taylor (2023) dual-coding,
 * significance contours, Machado (2009) CVD simulation, bold typography, and XML safety.
 */

import {
  evaluateDualCoding,
  normalizeEffectValue,
  sampleColormap,
} from '../colormaps.js';
import { stripIllegalXmlChars } from '../recipe.js';

function escapeXml(str) {
  return stripIllegalXmlChars(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function rgbArrayToHex(rgb) {
  return '#' + rgb
    .map(ch => Math.round(Math.max(0, Math.min(1, ch)) * 255).toString(16).padStart(2, '0'))
    .join('');
}

function resolveRegionPaint(entry, recipe) {
  const neutralFill = '#e9ecef';
  if (!entry || !Number.isFinite(entry.effect)) {
    return { fill: neutralFill, opacity: 1, significant: false };
  }
  const t = normalizeEffectValue(entry.effect, {
    vmin: recipe.vmin,
    vmax: recipe.vmax,
    zeroLock: recipe.zeroLock,
  });
  const rgb = sampleColormap(
    recipe.colormap,
    t,
    recipe.cvdMode,
    recipe.customColormap,
    recipe.colormapReversed
  );
  const dual = evaluateDualCoding(entry.effect, entry.pVal, {
    dualCoding: recipe.dualCoding,
    statType: Number.isFinite(entry.pVal) ? 'pvalue' : 'effect',
    pThreshold: recipe.pThreshold,
    effectThreshold: recipe.effectThreshold,
  });
  return {
    fill: rgbArrayToHex(rgb),
    opacity: dual.alpha,
    significant: dual.significant,
  };
}

function normalizeKey(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

// ---------------------------------------------------------------------------
// 1. CEREBELLAR UNFOLDED LOBULAR FLATMAP (SUIT-style schematic, viewBox 240x160)
// ---------------------------------------------------------------------------

export const CEREBELLUM_REGIONS = Object.freeze([
  // Anterior lobe (I-IV, V)
  { id: 'L_I_IV', label: 'I–IV', aliases: ['left_i_iv', 'lh_i_iv', 'l_i_iv', 'culmen_l'],
    path: 'M72,26 C88,18 106,18 114,22 L114,38 L66,40 C64,34 67,29 72,26 Z', lx: 90, ly: 32 },
  { id: 'R_I_IV', label: 'I–IV', aliases: ['right_i_iv', 'rh_i_iv', 'r_i_iv', 'culmen_r'],
    path: 'M168,26 C152,18 134,18 126,22 L126,38 L174,40 C176,34 173,29 168,26 Z', lx: 150, ly: 32 },
  { id: 'L_V', label: 'V', aliases: ['left_v', 'lh_v', 'l_v'],
    path: 'M52,42 C60,36 82,36 114,38 L114,52 L44,54 C42,48 46,45 52,42 Z', lx: 78, ly: 47 },
  { id: 'R_V', label: 'V', aliases: ['right_v', 'rh_v', 'r_v'],
    path: 'M188,42 C180,36 158,36 126,38 L126,52 L196,54 C198,48 194,45 188,42 Z', lx: 162, ly: 47 },

  // Posterior superior (VI, Crus I, Crus II)
  { id: 'L_VI', label: 'VI', aliases: ['left_vi', 'lh_vi', 'l_vi'],
    path: 'M32,56 C46,51 78,50 114,52 L114,68 L26,72 C24,64 26,59 32,56 Z', lx: 68, ly: 63 },
  { id: 'R_VI', label: 'VI', aliases: ['right_vi', 'rh_vi', 'r_vi'],
    path: 'M208,56 C194,51 162,50 126,52 L126,68 L214,72 C216,64 214,59 208,56 Z', lx: 172, ly: 63 },
  { id: 'L_CrusI', label: 'Crus I', aliases: ['left_crus_i', 'left_crusi', 'l_crus1', 'crus1_l'],
    path: 'M18,74 C36,68 78,67 114,68 L114,88 L18,90 C13,84 14,78 18,74 Z', lx: 62, ly: 81 },
  { id: 'R_CrusI', label: 'Crus I', aliases: ['right_crus_i', 'right_crusi', 'r_crus1', 'crus1_r'],
    path: 'M222,74 C204,68 162,67 126,68 L126,88 L222,90 C227,84 226,78 222,74 Z', lx: 178, ly: 81 },
  { id: 'L_CrusII', label: 'Crus II', aliases: ['left_crus_ii', 'left_crusii', 'l_crus2', 'crus2_l'],
    path: 'M22,92 L114,90 L114,106 L30,108 C21,104 19,98 22,92 Z', lx: 66, ly: 100 },
  { id: 'R_CrusII', label: 'Crus II', aliases: ['right_crus_ii', 'right_crusii', 'r_crus2', 'crus2_r'],
    path: 'M218,92 L126,90 L126,106 L210,108 C219,104 221,98 218,92 Z', lx: 174, ly: 100 },

  // Posterior inferior (VIIb, VIIIa, VIIIb, IX, X)
  { id: 'L_VIIb', label: 'VIIb', aliases: ['left_viib', 'l_viib', 'l_7b'],
    path: 'M34,110 L114,108 L114,120 L44,122 C37,119 33,115 34,110 Z', lx: 74, ly: 116 },
  { id: 'R_VIIb', label: 'VIIb', aliases: ['right_viib', 'r_viib', 'r_7b'],
    path: 'M206,110 L126,108 L126,120 L196,122 C203,119 207,115 206,110 Z', lx: 166, ly: 116 },
  { id: 'L_VIIIa', label: 'VIIIa', aliases: ['left_viiia', 'l_viiia', 'l_8a'],
    path: 'M48,123 L114,121 L114,132 L58,134 C51,131 48,127 48,123 Z', lx: 82, ly: 129 },
  { id: 'R_VIIIa', label: 'VIIIa', aliases: ['right_viiia', 'r_viiia', 'r_8a'],
    path: 'M192,123 L126,121 L126,132 L182,134 C189,131 192,127 192,123 Z', lx: 158, ly: 129 },
  { id: 'L_VIIIb', label: 'VIIIb', aliases: ['left_viiib', 'l_viiib', 'l_8b'],
    path: 'M62,135 L114,133 L114,142 L74,144 C66,142 62,139 62,135 Z', lx: 89, ly: 140 },
  { id: 'R_VIIIb', label: 'VIIIb', aliases: ['right_viiib', 'r_viiib', 'r_8b'],
    path: 'M178,135 L126,133 L126,142 L166,144 C174,142 178,139 178,135 Z', lx: 151, ly: 140 },
  { id: 'L_IX', label: 'IX', aliases: ['left_ix', 'l_ix', 'l_9'],
    path: 'M78,145 L114,143 L114,151 L90,152 C83,151 79,148 78,145 Z', lx: 96, ly: 149 },
  { id: 'R_IX', label: 'IX', aliases: ['right_ix', 'r_ix', 'r_9'],
    path: 'M162,145 L126,143 L126,151 L150,152 C157,151 161,148 162,145 Z', lx: 144, ly: 149 },
  { id: 'L_X', label: 'X', aliases: ['left_x', 'l_x', 'flocculus_l'],
    path: 'M56,144 C62,144 69,147 71,152 C66,155 56,154 53,149 Z', lx: 62, ly: 150 },
  { id: 'R_X', label: 'X', aliases: ['right_x', 'r_x', 'flocculus_r'],
    path: 'M184,144 C178,144 171,147 169,152 C174,155 184,154 187,149 Z', lx: 178, ly: 150 },

  // Vermis midline strip
  { id: 'Vermis_Ant', label: 'V·A', aliases: ['vermis_ant', 'vermis_1_5', 'vermis_iv_v'],
    path: 'M115,22 L125,22 L125,52 L115,52 Z', lx: 120, ly: 39 },
  { id: 'Vermis_VI', label: 'V·VI', aliases: ['vermis_vi', 'vermis_6'],
    path: 'M115,52 L125,52 L125,68 L115,68 Z', lx: 120, ly: 62 },
  { id: 'Vermis_Crus', label: 'V·VII', aliases: ['vermis_vii', 'vermis_crus', 'vermis_7'],
    path: 'M115,68 L125,68 L125,120 L115,120 Z', lx: 120, ly: 96 },
  { id: 'Vermis_Post', label: 'V·VIII-X', aliases: ['vermis_post', 'vermis_viii', 'vermis_ix', 'vermis_x'],
    path: 'M115,120 L125,120 L125,151 L115,151 Z', lx: 120, ly: 138 },
]);

export const DEMO_CEREBELLUM_DATASET = Object.freeze({
  L_I_IV: { effect: -0.22, pVal: 0.24 },
  R_I_IV: { effect: -0.18, pVal: 0.31 },
  L_V: { effect: 0.28, pVal: 0.09 },
  R_V: { effect: 0.31, pVal: 0.07 },
  L_VI: { effect: 0.78, pVal: 0.002 },
  R_VI: { effect: 0.84, pVal: 0.001 },
  L_CrusI: { effect: 0.92, pVal: 0.0004 },
  R_CrusI: { effect: 0.88, pVal: 0.0008 },
  L_CrusII: { effect: 0.68, pVal: 0.009 },
  R_CrusII: { effect: 0.74, pVal: 0.004 },
  L_VIIb: { effect: 0.56, pVal: 0.022 },
  R_VIIb: { effect: 0.61, pVal: 0.016 },
  L_VIIIa: { effect: -0.34, pVal: 0.08 },
  R_VIIIa: { effect: -0.29, pVal: 0.12 },
  L_VIIIb: { effect: -0.58, pVal: 0.018 },
  R_VIIIb: { effect: -0.62, pVal: 0.012 },
  L_IX: { effect: -0.74, pVal: 0.004 },
  R_IX: { effect: -0.71, pVal: 0.006 },
  L_X: { effect: -0.16, pVal: 0.38 },
  R_X: { effect: -0.12, pVal: 0.45 },
  Vermis_Ant: { effect: 0.14, pVal: 0.42 },
  Vermis_VI: { effect: 0.64, pVal: 0.011 },
  Vermis_Crus: { effect: 0.48, pVal: 0.036 },
  Vermis_Post: { effect: -0.52, pVal: 0.028 },
});

export function mapCsvToCerebellum(rows, regionCol, effectCol, pCol = null) {
  const lookup = new Map();
  for (const item of CEREBELLUM_REGIONS) {
    lookup.set(normalizeKey(item.id), item.id);
    for (const alias of item.aliases) lookup.set(normalizeKey(alias), item.id);
  }
  const result = {};
  for (const row of rows ?? []) {
    const key = lookup.get(normalizeKey(row?.[regionCol]));
    const effect = Number(row?.[effectCol]);
    if (!key || !Number.isFinite(effect)) continue;
    const pVal = pCol ? Number(row?.[pCol]) : NaN;
    result[key] = { effect, pVal: Number.isFinite(pVal) ? pVal : null };
  }
  return result;
}

export function renderCerebellumFlatSvg(dataByKey, recipe, boxMm, options = {}) {
  const data = dataByKey && Object.keys(dataByKey).length ? dataByKey : DEMO_CEREBELLUM_DATASET;
  const vbW = 240;
  const vbH = 162;
  const scale = Math.min(boxMm.w / vbW, boxMm.h / vbH);
  const ox = boxMm.x + (boxMm.w - vbW * scale) * 0.5;
  const oy = boxMm.y + (boxMm.h - vbH * scale) * 0.5;
  const showLabels = options.showLabels !== false;
  const contourColor = recipe.contourColor || '#0f172a';
  const parts = [
    `<g id="archetype-cerebellum-flat" transform="translate(${ox.toFixed(2)} ${oy.toFixed(2)}) scale(${scale.toFixed(4)})">`,
  ];

  // Neutral base silhouette + colored dual-coded overlays
  for (const reg of CEREBELLUM_REGIONS) {
    const paint = resolveRegionPaint(data[reg.id], recipe);
    parts.push(
      `<path d="${reg.path}" fill="#ebeef0" stroke="#94a3b8" stroke-width="0.65" stroke-linejoin="round"/>`,
      `<path data-region-id="${reg.id}" d="${reg.path}" fill="${paint.fill}" ` +
        `fill-opacity="${paint.opacity.toFixed(3)}" ` +
        `stroke="${paint.significant && recipe.contourEnabled ? contourColor : '#64748b'}" ` +
        `stroke-width="${paint.significant && recipe.contourEnabled ? '1.35' : '0.45'}" ` +
        'stroke-linejoin="round"/>'
    );
  }

  // Major anatomical fissures (Primary, Horizontal, Prepyramidal)
  parts.push(
    '<path d="M44,53 Q120,50 196,53" fill="none" stroke="#334155" stroke-width="1.0" stroke-dasharray="2.4 1.6"/>',
    '<path d="M18,90 Q120,88 222,90" fill="none" stroke="#0f172a" stroke-width="1.15"/>',
    '<path d="M48,122 Q120,120 192,122" fill="none" stroke="#334155" stroke-width="0.85" stroke-dasharray="2.2 1.6"/>'
  );

  // Hemisphere & Anterior/Posterior anatomical orientation markers
  parts.push(
    '<text x="16" y="18" font-size="7.5" font-weight="700" fill="#0f172a">L</text>',
    '<text x="224" y="18" text-anchor="end" font-size="7.5" font-weight="700" fill="#0f172a">R</text>',
    '<text x="120" y="12" text-anchor="middle" font-size="5.6" font-weight="700" fill="#475569">Anterior · Primary Fissure (dashed)</text>',
    '<text x="120" y="160" text-anchor="middle" font-size="5.6" font-weight="700" fill="#475569">Posterior · SUIT-Style Lobular Unfolding</text>'
  );

  if (showLabels) {
    for (const reg of CEREBELLUM_REGIONS) {
      if (reg.id.startsWith('Vermis_')) continue;
      parts.push(
        `<text x="${reg.lx}" y="${reg.ly}" text-anchor="middle" font-size="5.2" font-weight="700" ` +
          'fill="#0f172a" paint-order="stroke" stroke="#ffffff" stroke-width="1.2" stroke-linejoin="round">' +
          `${escapeXml(reg.label)}</text>`
      );
    }
  }
  parts.push('</g>');
  return { svg: parts.join('\n'), regionCount: CEREBELLUM_REGIONS.length };
}

// ---------------------------------------------------------------------------
// 2. HIPPOCAMPAL UNFOLDED AP x PD CANONICAL MAP (HippUnfold-style, viewBox 240x132)
// ---------------------------------------------------------------------------

const HIPP_SUBFIELDS = Object.freeze([
  { key: 'Sub', label: 'Sub', y: 18, h: 17 },
  { key: 'CA1', label: 'CA1', y: 35, h: 24 },
  { key: 'CA2', label: 'CA2', y: 59, h: 12 },
  { key: 'CA3', label: 'CA3', y: 71, h: 15 },
  { key: 'CA4', label: 'CA4', y: 86, h: 12 },
  { key: 'DG', label: 'DG', y: 102, h: 14 },
]);

const HIPP_SEGMENTS = Object.freeze([
  { key: 'Head', label: 'Anterior (Head)', u0: 0, u1: 0.34 },
  { key: 'Body', label: 'Body', u0: 0.34, u1: 0.72 },
  { key: 'Tail', label: 'Posterior (Tail)', u0: 0.72, u1: 1.0 },
]);

export const DEMO_HIPPOCAMPUS_DATASET = Object.freeze({
  L_Sub_Head: { effect: -0.78, pVal: 0.002 },
  L_Sub_Body: { effect: -0.44, pVal: 0.031 },
  L_Sub_Tail: { effect: -0.18, pVal: 0.28 },
  L_CA1_Head: { effect: -0.91, pVal: 0.0005 },
  L_CA1_Body: { effect: -0.66, pVal: 0.006 },
  L_CA1_Tail: { effect: -0.32, pVal: 0.09 },
  L_CA2_Head: { effect: -0.25, pVal: 0.19 },
  L_CA2_Body: { effect: 0.14, pVal: 0.42 },
  L_CA2_Tail: { effect: 0.38, pVal: 0.06 },
  L_CA3_Head: { effect: 0.22, pVal: 0.21 },
  L_CA3_Body: { effect: 0.62, pVal: 0.011 },
  L_CA3_Tail: { effect: 0.76, pVal: 0.003 },
  L_CA4_Head: { effect: 0.18, pVal: 0.34 },
  L_CA4_Body: { effect: 0.54, pVal: 0.019 },
  L_CA4_Tail: { effect: 0.68, pVal: 0.007 },
  L_DG_Head: { effect: 0.34, pVal: 0.08 },
  L_DG_Body: { effect: 0.71, pVal: 0.004 },
  L_DG_Tail: { effect: 0.85, pVal: 0.0009 },
  R_Sub_Head: { effect: -0.72, pVal: 0.004 },
  R_Sub_Body: { effect: -0.39, pVal: 0.044 },
  R_Sub_Tail: { effect: -0.14, pVal: 0.36 },
  R_CA1_Head: { effect: -0.84, pVal: 0.001 },
  R_CA1_Body: { effect: -0.59, pVal: 0.012 },
  R_CA1_Tail: { effect: -0.26, pVal: 0.14 },
  R_CA2_Head: { effect: -0.19, pVal: 0.29 },
  R_CA2_Body: { effect: 0.19, pVal: 0.31 },
  R_CA2_Tail: { effect: 0.42, pVal: 0.041 },
  R_CA3_Head: { effect: 0.28, pVal: 0.16 },
  R_CA3_Body: { effect: 0.58, pVal: 0.016 },
  R_CA3_Tail: { effect: 0.72, pVal: 0.005 },
  R_CA4_Head: { effect: 0.21, pVal: 0.27 },
  R_CA4_Body: { effect: 0.49, pVal: 0.027 },
  R_CA4_Tail: { effect: 0.64, pVal: 0.009 },
  R_DG_Head: { effect: 0.31, pVal: 0.11 },
  R_DG_Body: { effect: 0.67, pVal: 0.006 },
  R_DG_Tail: { effect: 0.81, pVal: 0.0014 },
});

export function mapCsvToHippocampus(rows, regionCol, effectCol, pCol = null) {
  const result = {};
  for (const row of rows ?? []) {
    const raw = normalizeKey(row?.[regionCol]);
    const effect = Number(row?.[effectCol]);
    if (!raw || !Number.isFinite(effect)) continue;
    const pVal = pCol ? Number(row?.[pCol]) : NaN;
    const hemi = raw.startsWith('r') || raw.includes('right') ? 'R' : 'L';
    const sub = HIPP_SUBFIELDS.find(item => raw.includes(item.key.toLowerCase()));
    if (!sub) continue;
    const seg = HIPP_SEGMENTS.find(item => raw.includes(item.key.toLowerCase()));
    const entry = { effect, pVal: Number.isFinite(pVal) ? pVal : null };
    if (seg) {
      result[`${hemi}_${sub.key}_${seg.key}`] = entry;
    } else {
      for (const s of HIPP_SEGMENTS) result[`${hemi}_${sub.key}_${s.key}`] = entry;
    }
  }
  return result;
}

export function renderHippocampusUnfoldSvg(dataByKey, recipe, boxMm) {
  const data = dataByKey && Object.keys(dataByKey).length ? dataByKey : DEMO_HIPPOCAMPUS_DATASET;
  const vbW = 240;
  const vbH = 132;
  const scale = Math.min(boxMm.w / vbW, boxMm.h / vbH);
  const ox = boxMm.x + (boxMm.w - vbW * scale) * 0.5;
  const oy = boxMm.y + (boxMm.h - vbH * scale) * 0.5;
  const contourColor = recipe.contourColor || '#0f172a';
  const parts = [
    `<g id="archetype-hippocampus-unfold" transform="translate(${ox.toFixed(2)} ${oy.toFixed(2)}) scale(${scale.toFixed(4)})">`,
  ];

  const panels = [
    { hemi: 'L', title: 'L · Unfolded Hippocampus', x: 24, w: 86 },
    { hemi: 'R', title: 'R · Unfolded Hippocampus', x: 136, w: 86 },
  ];

  for (const panel of panels) {
    parts.push(
      `<text x="${panel.x + panel.w * 0.5}" y="11" text-anchor="middle" ` +
        'font-size="6.4" font-weight="700" fill="#0f172a">' +
        `${escapeXml(panel.title)}</text>`
    );
    for (const sub of HIPP_SUBFIELDS) {
      for (const seg of HIPP_SEGMENTS) {
        const key = `${panel.hemi}_${sub.key}_${seg.key}`;
        const paint = resolveRegionPaint(data[key], recipe);
        const rx = panel.x + seg.u0 * panel.w;
        const rw = (seg.u1 - seg.u0) * panel.w;
        parts.push(
          `<rect x="${rx.toFixed(2)}" y="${sub.y}" width="${rw.toFixed(2)}" height="${sub.h}" ` +
            'fill="#ebeef0" stroke="#cbd5e1" stroke-width="0.4"/>',
          `<rect data-region-id="${key}" x="${rx.toFixed(2)}" y="${sub.y}" ` +
            `width="${rw.toFixed(2)}" height="${sub.h}" fill="${paint.fill}" ` +
            `fill-opacity="${paint.opacity.toFixed(3)}" ` +
            `stroke="${paint.significant && recipe.contourEnabled ? contourColor : '#64748b'}" ` +
            `stroke-width="${paint.significant && recipe.contourEnabled ? '1.15' : '0.35'}"/>`
        );
      }
    }
    // Outer frames around archicortex (Sub-CA4) and DG ribbon
    parts.push(
      `<rect x="${panel.x}" y="18" width="${panel.w}" height="80" fill="none" stroke="#0f172a" stroke-width="0.9"/>`,
      `<rect x="${panel.x}" y="102" width="${panel.w}" height="14" fill="none" stroke="#0f172a" stroke-width="0.9"/>`,
      `<text x="${panel.x}" y="126" font-size="5.2" font-weight="700" fill="#475569">Anterior (Head)</text>`,
      `<text x="${panel.x + panel.w}" y="126" text-anchor="end" font-size="5.2" font-weight="700" fill="#475569">Posterior (Tail)</text>`
    );
  }

  // Left PD subfield axis labels
  for (const sub of HIPP_SUBFIELDS) {
    parts.push(
      `<text x="20" y="${sub.y + sub.h * 0.5 + 2}" text-anchor="end" ` +
        `font-size="5.5" font-weight="700" fill="#1e293b">${sub.label}</text>`
    );
  }

  // Center minimalist 3D folded spiral orientation inset
  parts.push(
    '<g transform="translate(123 64)">',
    '<path d="M-7,16 C-10,2 -7,-16 0,-18 C7,-18 9,-6 4,4 C1,10 -3,8 -2,2 C-1,-2 2,-1 1,3" ' +
      'fill="none" stroke="#0f6c78" stroke-width="1.6" stroke-linecap="round"/>',
    '<text x="0" y="25" text-anchor="middle" font-size="4.6" font-weight="700" fill="#64748b">3D Fold</text>',
    '</g>'
  );

  parts.push('</g>');
  return { svg: parts.join('\n'), regionCount: HIPP_SUBFIELDS.length * HIPP_SEGMENTS.length * 2 };
}

// ---------------------------------------------------------------------------
// 3. SUBCORTICAL 14-NUCLEI 2D SILHOUETTES (ENIGMA / aseg-style, viewBox 240x124)
// ---------------------------------------------------------------------------

export const SUBCORTICAL_REGIONS = Object.freeze([
  // Coronal panel (left half: x in 10..124)
  { id: 'L_Caudate', label: 'Caud', view: 'coronal', aliases: ['left_caudate', 'lh_caudate'],
    path: 'M48,26 C55,24 61,32 60,44 C59,52 53,54 48,48 C44,41 44,30 48,26 Z', lx: 52, ly: 40 },
  { id: 'R_Caudate', label: 'Caud', view: 'coronal', aliases: ['right_caudate', 'rh_caudate'],
    path: 'M86,26 C79,24 73,32 74,44 C75,52 81,54 86,48 C90,41 90,30 86,26 Z', lx: 82, ly: 40 },
  { id: 'L_Putamen', label: 'Put', view: 'coronal', aliases: ['left_putamen', 'lh_putamen'],
    path: 'M24,42 C32,34 40,40 40,56 C40,68 32,74 24,68 C18,62 18,48 24,42 Z', lx: 29, ly: 56 },
  { id: 'R_Putamen', label: 'Put', view: 'coronal', aliases: ['right_putamen', 'rh_putamen'],
    path: 'M110,42 C102,34 94,40 94,56 C94,68 102,74 110,68 C116,62 116,48 110,42 Z', lx: 105, ly: 56 },
  { id: 'L_Pallidum', label: 'Pal', view: 'coronal', aliases: ['left_pallidum', 'lh_pallidum', 'left_globus_pallidus'],
    path: 'M41,49 C47,47 50,53 49,61 C47,66 42,66 41,60 Z', lx: 45, ly: 58 },
  { id: 'R_Pallidum', label: 'Pal', view: 'coronal', aliases: ['right_pallidum', 'rh_pallidum', 'right_globus_pallidus'],
    path: 'M93,49 C87,47 84,53 85,61 C87,66 92,66 93,60 Z', lx: 89, ly: 58 },
  { id: 'L_Thalamus', label: 'Thal', view: 'coronal', aliases: ['left_thalamus', 'lh_thalamus'],
    path: 'M51,48 C59,45 66,51 66,64 C66,74 58,78 51,73 C47,68 47,54 51,48 Z', lx: 57, ly: 63 },
  { id: 'R_Thalamus', label: 'Thal', view: 'coronal', aliases: ['right_thalamus', 'rh_thalamus'],
    path: 'M83,48 C75,45 68,51 68,64 C68,74 76,78 83,73 C87,68 87,54 83,48 Z', lx: 77, ly: 63 },
  { id: 'L_Accumbens', label: 'NAc', view: 'coronal', aliases: ['left_accumbens', 'lh_accumbens', 'l_nac'],
    path: 'M43,69 C48,68 51,72 49,77 C45,80 40,77 41,72 Z', lx: 45, ly: 75 },
  { id: 'R_Accumbens', label: 'NAc', view: 'coronal', aliases: ['right_accumbens', 'rh_accumbens', 'r_nac'],
    path: 'M91,69 C86,68 83,72 85,77 C89,80 94,77 93,72 Z', lx: 89, ly: 75 },
  { id: 'L_Amygdala', label: 'Amyg', view: 'coronal', aliases: ['left_amygdala', 'lh_amygdala'],
    path: 'M32,78 C39,75 45,81 43,89 C40,94 31,93 29,86 Z', lx: 36, ly: 86 },
  { id: 'R_Amygdala', label: 'Amyg', view: 'coronal', aliases: ['right_amygdala', 'rh_amygdala'],
    path: 'M102,78 C95,75 89,81 91,89 C94,94 103,93 105,86 Z', lx: 98, ly: 86 },
  { id: 'L_Hippocampus', label: 'Hipp', view: 'coronal', aliases: ['left_hippocampus', 'lh_hippocampus'],
    path: 'M24,90 C32,87 42,93 46,102 C42,107 30,106 23,99 Z', lx: 34, ly: 99 },
  { id: 'R_Hippocampus', label: 'Hipp', view: 'coronal', aliases: ['right_hippocampus', 'rh_hippocampus'],
    path: 'M110,90 C102,87 92,93 88,102 C92,107 104,106 111,99 Z', lx: 100, ly: 99 },
  { id: 'Brainstem', label: 'Stem', view: 'coronal', aliases: ['brain_stem', 'brainstem'],
    path: 'M59,80 L75,80 L73,110 C69,114 65,114 61,110 Z', lx: 67, ly: 97 },
]);

export const DEMO_SUBCORTICAL_DATASET = Object.freeze({
  L_Thalamus: { effect: 0.42, pVal: 0.036 },
  R_Thalamus: { effect: 0.38, pVal: 0.048 },
  L_Caudate: { effect: 0.68, pVal: 0.004 },
  R_Caudate: { effect: 0.72, pVal: 0.002 },
  L_Putamen: { effect: 0.56, pVal: 0.012 },
  R_Putamen: { effect: 0.52, pVal: 0.018 },
  L_Pallidum: { effect: 0.24, pVal: 0.19 },
  R_Pallidum: { effect: 0.21, pVal: 0.24 },
  L_Accumbens: { effect: 0.84, pVal: 0.0008 },
  R_Accumbens: { effect: 0.79, pVal: 0.0014 },
  L_Amygdala: { effect: -0.76, pVal: 0.002 },
  R_Amygdala: { effect: -0.69, pVal: 0.006 },
  L_Hippocampus: { effect: -0.92, pVal: 0.0003 },
  R_Hippocampus: { effect: -0.86, pVal: 0.0007 },
  Brainstem: { effect: -0.15, pVal: 0.38 },
});

export function mapCsvToSubcortical(rows, regionCol, effectCol, pCol = null) {
  const lookup = new Map();
  for (const item of SUBCORTICAL_REGIONS) {
    lookup.set(normalizeKey(item.id), item.id);
    for (const alias of item.aliases) lookup.set(normalizeKey(alias), item.id);
  }
  const result = {};
  for (const row of rows ?? []) {
    const key = lookup.get(normalizeKey(row?.[regionCol]));
    const effect = Number(row?.[effectCol]);
    if (!key || !Number.isFinite(effect)) continue;
    const pVal = pCol ? Number(row?.[pCol]) : NaN;
    result[key] = { effect, pVal: Number.isFinite(pVal) ? pVal : null };
  }
  return result;
}

export function renderSubcortical2dSvg(dataByKey, recipe, boxMm) {
  const data = dataByKey && Object.keys(dataByKey).length ? dataByKey : DEMO_SUBCORTICAL_DATASET;
  const vbW = 240;
  const vbH = 124;
  const scale = Math.min(boxMm.w / vbW, boxMm.h / vbH);
  const ox = boxMm.x + (boxMm.w - vbW * scale) * 0.5;
  const oy = boxMm.y + (boxMm.h - vbH * scale) * 0.5;
  const contourColor = recipe.contourColor || '#0f172a';
  const parts = [
    `<g id="archetype-subcortical-2d" transform="translate(${ox.toFixed(2)} ${oy.toFixed(2)}) scale(${scale.toFixed(4)})">`,
    // Subtle outer brain silhouette context on left coronal view
    '<path d="M67,10 C32,10 10,36 12,68 C14,92 26,108 46,110 L88,110 C108,108 120,92 122,68 C124,36 102,10 67,10 Z" ' +
      'fill="#f8fafc" stroke="#cbd5e1" stroke-width="0.9"/>',
    '<text x="16" y="20" font-size="6.8" font-weight="700" fill="#0f172a">L</text>',
    '<text x="118" y="20" text-anchor="end" font-size="6.8" font-weight="700" fill="#0f172a">R</text>',
    '<text x="67" y="121" text-anchor="middle" font-size="5.6" font-weight="700" fill="#475569">Coronal Subcortical Array</text>',
  ];

  for (const reg of SUBCORTICAL_REGIONS) {
    const paint = resolveRegionPaint(data[reg.id], recipe);
    parts.push(
      `<path d="${reg.path}" fill="#ebeef0" stroke="#94a3b8" stroke-width="0.6"/>`,
      `<path data-region-id="${reg.id}" d="${reg.path}" fill="${paint.fill}" ` +
        `fill-opacity="${paint.opacity.toFixed(3)}" ` +
        `stroke="${paint.significant && recipe.contourEnabled ? contourColor : '#475569'}" ` +
        `stroke-width="${paint.significant && recipe.contourEnabled ? '1.3' : '0.45'}"/>`,
      `<text x="${reg.lx}" y="${reg.ly}" text-anchor="middle" font-size="4.4" font-weight="700" ` +
        'fill="#0f172a" paint-order="stroke" stroke="#ffffff" stroke-width="1.0" stroke-linejoin="round">' +
        `${escapeXml(reg.label)}</text>`
    );
  }

  // Right half: Clean ENIGMA-style bilateral effect-size dot/bar comparison summary
  const pairs = [
    ['Accumbens', 'L_Accumbens', 'R_Accumbens'],
    ['Caudate', 'L_Caudate', 'R_Caudate'],
    ['Putamen', 'L_Putamen', 'R_Putamen'],
    ['Thalamus', 'L_Thalamus', 'R_Thalamus'],
    ['Pallidum', 'L_Pallidum', 'R_Pallidum'],
    ['Amygdala', 'L_Amygdala', 'R_Amygdala'],
    ['Hippocampus', 'L_Hippocampus', 'R_Hippocampus'],
  ];
  const chartX = 196;
  const halfW = 34;
  const maxAbs = Math.max(Math.abs(recipe.vmin || -1), Math.abs(recipe.vmax || 1), 0.1);
  parts.push(
    `<text x="184" y="16" text-anchor="middle" font-size="5.8" font-weight="700" fill="#0f172a">Bilateral Effect Profile (L / R)</text>`,
    `<line x1="${chartX}" y1="22" x2="${chartX}" y2="108" stroke="#94a3b8" stroke-width="0.7" stroke-dasharray="2 1.5"/>`
  );
  pairs.forEach(([name, leftKey, rightKey], idx) => {
    const rowY = 29 + idx * 12;
    const leftEntry = data[leftKey];
    const rightEntry = data[rightKey];
    const leftPaint = resolveRegionPaint(leftEntry, recipe);
    const rightPaint = resolveRegionPaint(rightEntry, recipe);
    parts.push(
      `<text x="159" y="${rowY + 2}" text-anchor="end" font-size="5.0" font-weight="700" fill="#334155">${name}</text>`
    );
    for (const [entry, paint, dy] of [[leftEntry, leftPaint, -2.6], [rightEntry, rightPaint, 1.4]]) {
      if (!entry || !Number.isFinite(entry.effect)) continue;
      const frac = Math.max(-1, Math.min(1, entry.effect / maxAbs));
      const bw = Math.abs(frac) * halfW;
      const bx = frac >= 0 ? chartX : chartX - bw;
      parts.push(
        `<rect x="${bx.toFixed(2)}" y="${(rowY + dy).toFixed(2)}" width="${Math.max(1.2, bw).toFixed(2)}" ` +
          `height="3.2" rx="0.8" fill="${paint.fill}" fill-opacity="${paint.opacity.toFixed(3)}" ` +
          `stroke="${paint.significant && recipe.contourEnabled ? contourColor : 'none'}" stroke-width="0.55"/>`
      );
    }
  });
  parts.push(
    `<text x="184" y="121" text-anchor="middle" font-size="5.2" font-weight="700" fill="#475569">Top bar = L · Bottom bar = R</text>`,
    '</g>'
  );
  return { svg: parts.join('\n'), regionCount: SUBCORTICAL_REGIONS.length };
}
