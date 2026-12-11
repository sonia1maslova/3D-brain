import { Color } from 'three';

export const DEFAULT_COLOR_STYLE = 'ivory';
export const SELECTION_COLOR = '#3b6cf6';
export const DEPTH_OPACITY = 0.18;
const IVORY = new Color('#eceee9');
const ACCENT = new Color(SELECTION_COLOR);
let activeSelectionHex = SELECTION_COLOR;
const UNASSIGNED = new Color('#c9d0d6');
const IVORY_UNASSIGNED = new Color('#dce0e3');
const shadingUniforms = new WeakMap();

export function getSelectionColor() {
  return activeSelectionHex;
}

export function setSelectionColor(hex) {
  if (typeof hex !== 'string' || !/^#[0-9a-f]{6}$/i.test(hex)) return activeSelectionHex;
  activeSelectionHex = hex.toLowerCase();
  ACCENT.set(activeSelectionHex);
  return activeSelectionHex;
}

export function normalizeColorStyle(value) {
  return value === 'soft' || value === 'atlas' || value === 'function' ? value : DEFAULT_COLOR_STYLE;
}

/** Preserve Yeo network hue while ensuring very pale colors (e.g. Limbic #dcf8a4) stay legible on ivory. */
export function networkBaseColor(hex, target = new Color()) {
  target.set(/^#[0-9a-f]{6}$/i.test(hex || '') ? hex : getSelectionColor());
  const hsl = {};
  target.getHSL(hsl);
  if (hsl.l > 0.64) {
    target.setHSL(hsl.h, Math.min(1, Math.max(hsl.s, 0.58)), 0.52);
  }
  return target;
}

/** Map [0, 1] spatial network coverage to a continuous sRGB gradient from ivory to the network's hue. */
export function networkCoverageColor(target, networkHex, fraction) {
  const clamped = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0;
  target.copy(IVORY);
  if (clamped <= 0) return target;
  const peak = networkBaseColor(networkHex, new Color());
  const weight = Math.pow(clamped, 0.65);
  const start = {}, end = {};
  IVORY.getRGB(start, 'srgb');
  peak.getRGB(end, 'srgb');
  return target.setRGB(
    start.r + (end.r - start.r) * weight,
    start.g + (end.g - start.g) * weight,
    start.b + (end.b - start.b) * weight,
    'srgb'
  );
}

export function regionDisplayColor(target, base, style, { selected, hovered, unassigned, heat, networkColor } = {}) {
  if (style === 'function') return target.copy(heat || IVORY);
  if (selected) return target.copy(ACCENT);
  if (networkColor) {
    target.copy(networkColor);
    if (hovered) target.lerp(ACCENT, 0.14);
    return target;
  }
  if (style === 'ivory') target.copy(unassigned ? IVORY_UNASSIGNED : IVORY);
  else {
    target.copy(base || UNASSIGNED);
    if (style === 'soft' && !unassigned) target.lerp(IVORY, 0.44);
  }
  if (hovered) target.lerp(ACCENT, 0.18);
  return target;
}

/** Shade indexed and split surface meshes without adding or moving any positions. */
export function attachConcavityShading(material) {
  const strength = { value: 0 };
  shadingUniforms.set(material, strength);
  material.onBeforeCompile = shader => {
    shader.uniforms.concavityStrength = strength;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float concavity;\nvarying float displayConcavity;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ndisplayConcavity = concavity;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float concavityStrength;\nvarying float displayConcavity;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= 1.0 - concavityStrength * displayConcavity;');
  };
}

export function setConcavityStyle(material, style, surface = false) {
  const strength = shadingUniforms.get(material);
  if (strength) strength.value = style === 'ivory' ? (surface ? 0.16 : 0.10) : 0;
}

/** For non-indexed faces whose source label never changes when recolored. */
export function paintFaceColors(attribute, faceLabels, baseColors, { style, selected, selectedIds = null, network, networkColors, hovered, background, functionColors }, changedIds = null) {
  const cache = new Map();
  const hasSelection = selectedIds?.size ? true : selected !== null;
  let first = faceLabels.length, end = 0;
  for (let face = 0; face < faceLabels.length; face++) {
    const id = faceLabels[face];
    if (changedIds && !changedIds.has(id)) continue;
    if (!cache.has(id)) {
      const isSelected = id !== 0 && (selectedIds?.size ? selectedIds.has(id) : selected === id);
      const flatNetwork = id !== 0 && !networkColors && network?.has(id);
      const netColor = id !== 0 && !isSelected ? networkColors?.get(id) || null : null;
      const lit = isSelected || flatNetwork || Boolean(netColor);
      const display = regionDisplayColor(new Color(), baseColors.get(id), style, {
        selected: isSelected || flatNetwork,
        networkColor: netColor,
        hovered: id !== 0 && hovered === id,
        unassigned: id === 0,
        heat: functionColors?.get(id)
      });
      if (style === 'atlas' && background && hasSelection && !lit) display.lerp(background, 0.22);
      cache.set(id, display);
    }
    const color = cache.get(id);
    for (let vertex = face * 3; vertex < face * 3 + 3; vertex++) attribute.setXYZ(vertex, color.r, color.g, color.b);
    first = Math.min(first, face);
    end = face + 1;
  }
  if (!end) return;
  if (changedIds) attribute.addUpdateRange(first * 9, (end - first) * 9);
  else {
    attribute.clearUpdateRanges();
    attribute.addUpdateRange(0, attribute.array.length);
  }
  attribute.needsUpdate = true;
}
