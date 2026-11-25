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

export function regionDisplayColor(target, base, style, { selected, hovered, unassigned, heat } = {}) {
  if (style === 'function') return target.copy(heat || IVORY);
  if (selected) return target.copy(ACCENT);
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
export function paintFaceColors(attribute, faceLabels, baseColors, { style, selected, network, hovered, background, functionColors }, changedIds = null) {
  const cache = new Map();
  let first = faceLabels.length, end = 0;
  for (let face = 0; face < faceLabels.length; face++) {
    const id = faceLabels[face];
    if (changedIds && !changedIds.has(id)) continue;
    if (!cache.has(id)) {
      const lit = id !== 0 && (selected === id || network?.has(id));
      const display = regionDisplayColor(new Color(), baseColors.get(id), style, {
        selected: lit,
        hovered: id !== 0 && hovered === id,
        unassigned: id === 0,
        heat: functionColors?.get(id)
      });
      if (style === 'atlas' && background && selected !== null && !lit) display.lerp(background, 0.22);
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
