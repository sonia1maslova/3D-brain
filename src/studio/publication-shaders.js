/**
 * Publication-grade WebGL2 cortical shaders, calibrated journal lighting rigs,
 * crystal Fresnel glass brain passes, 2D flatmap shading, and 2x RGSS SSAA downsampling.
 *
 * Color pipeline invariant:
 * - Vertex attribute `color` (vec4) carries sRGB statistical RGB in `.rgb` and dual-coding
 *   overlay alpha in `.a` (`0` = bare cortex, `0..1` = statistical blend).
 * - Cortical & flatmap lighting uniforms (`uBaseCortex`, `uMedialWall`, `uWarmShadow`, light
 *   colors) store explicit sRGB [0..1] triplets in THREE.Vector3 and decode once via exact
 *   piecewise `srgbToLinear()` in GLSL.
 * - All sulcal shading, AO, lighting, and soft-knee rolloff happen in linear light, and
 *   `#include <colorspace_fragment>` encodes linear -> sRGB exactly once at output.
 */

import * as THREE from 'three';

export const DEFAULT_LIGHTING_RIG_ID = 'gallery_softbox';

const DEFAULT_GLASS_BASE_HEX = '#f2f4f8';
const DEFAULT_GLASS_RIM_HEX = '#6a809c';
const DEFAULT_GLASS_SPEC_HEX = '#ffffff';
const FLAT_SILHOUETTE_RGB = Object.freeze([0.20, 0.25, 0.32]);
const FLAT_SILHOUETTE_DARK_RGB = Object.freeze([0.78, 0.83, 0.90]);

function freezeRig(rig) {
  const frozen = {};
  for (const [key, value] of Object.entries(rig)) {
    frozen[key] = Array.isArray(value) ? Object.freeze([...value]) : value;
  }
  return Object.freeze(frozen);
}

/**
 * Six top-journal calibrated camera-space lighting rigs (orthographic view vector V = (0, 0, 1)).
 * All colors are calibrated sRGB triplets in [0..1] for non-clipping editorial output.
 */
export const LIGHTING_RIG_PRESETS = Object.freeze({
  gallery_softbox: freezeRig({
    id: 'gallery_softbox',
    name: 'Gallery Softbox (Nature Editorial Porcelain)',
    baseCortex: [0.894, 0.902, 0.916],
    medialWall: [0.878, 0.886, 0.898],
    keyDir: [-0.35, 0.67, 0.65],
    keyColor: [1.0, 0.992, 0.973],
    keyInt: 0.76,
    fillDir: [0.80, -0.21, 0.56],
    fillColor: [0.945, 0.965, 1.0],
    fillInt: 0.26,
    rimDir: [0.38, 0.42, -0.82],
    rimColor: [1.0, 1.0, 1.0],
    rimInt: 0.08,
    hemiSky: [1.0, 1.0, 1.0],
    hemiGround: [0.82, 0.84, 0.88],
    hemiInt: 0.30,
    wrap: 0.24,
    specInt: 0.07,
    specPow: 24.0,
    sulcBareFloor: 0.78,
    sulcDataStrength: 0.18,
    aoBareStrength: 0.40,
    aoDataStrength: 0.18,
    sulcStep: 0.0,
    flatUnlit: 0.0,
    silhouetteDarken: 0.22,
    warmShadow: [0.92, 0.94, 0.98],
    glassBaseColor: DEFAULT_GLASS_BASE_HEX,
    glassRimColor: DEFAULT_GLASS_RIM_HEX,
    glassSpecColor: DEFAULT_GLASS_SPEC_HEX,
  }),

  workbench_crisp: freezeRig({
    id: 'workbench_crisp',
    name: 'Workbench Crisp (HCP wb_view OpenGL Headlight)',
    baseCortex: [0.855, 0.862, 0.872],
    medialWall: [0.906, 0.910, 0.914],
    keyDir: [-0.03, 0.12, 0.992],
    keyColor: [1.0, 1.0, 1.0],
    keyInt: 0.90,
    fillDir: [0.42, -0.22, 0.88],
    fillColor: [0.98, 0.99, 1.0],
    fillInt: 0.06,
    rimDir: [0.0, 0.0, 1.0],
    rimColor: [1.0, 1.0, 1.0],
    rimInt: 0.0,
    hemiSky: [0.98, 0.99, 1.0],
    hemiGround: [0.76, 0.78, 0.82],
    hemiInt: 0.22,
    wrap: 0.02,
    specInt: 0.0,
    specPow: 16.0,
    sulcBareFloor: 0.74,
    sulcDataStrength: 0.08,
    aoBareStrength: 0.36,
    aoDataStrength: 0.08,
    sulcStep: 0.0,
    flatUnlit: 0.0,
    silhouetteDarken: 0.46,
    warmShadow: [0.86, 0.88, 0.92],
    glassBaseColor: DEFAULT_GLASS_BASE_HEX,
    glassRimColor: DEFAULT_GLASS_RIM_HEX,
    glassSpecColor: DEFAULT_GLASS_SPEC_HEX,
  }),

  brainnet_matlab: freezeRig({
    id: 'brainnet_matlab',
    name: 'BrainNet Viewer (MATLAB Dull / camlight right)',
    baseCortex: [0.932, 0.937, 0.944],
    medialWall: [0.905, 0.912, 0.920],
    keyDir: [0.52, 0.28, 0.80],
    keyColor: [1.0, 1.0, 1.0],
    keyInt: 0.80,
    fillDir: [-0.55, -0.18, 0.81],
    fillColor: [0.96, 0.97, 1.0],
    fillInt: 0.20,
    rimDir: [0.0, 0.0, 1.0],
    rimColor: [1.0, 1.0, 1.0],
    rimInt: 0.0,
    hemiSky: [1.0, 1.0, 1.0],
    hemiGround: [0.85, 0.87, 0.90],
    hemiInt: 0.34,
    wrap: 0.18,
    specInt: 0.035,
    specPow: 18.0,
    sulcBareFloor: 0.84,
    sulcDataStrength: 0.08,
    aoBareStrength: 0.22,
    aoDataStrength: 0.08,
    sulcStep: 0.0,
    flatUnlit: 0.0,
    silhouetteDarken: 0.14,
    warmShadow: [0.92, 0.93, 0.96],
    glassBaseColor: DEFAULT_GLASS_BASE_HEX,
    glassRimColor: DEFAULT_GLASS_RIM_HEX,
    glassSpecColor: DEFAULT_GLASS_SPEC_HEX,
  }),

  freesurfer_even: freezeRig({
    id: 'freesurfer_even',
    name: 'FreeSurfer Even (Smooth Inflated Ribbons)',
    baseCortex: [0.835, 0.840, 0.850],
    medialWall: [0.860, 0.868, 0.880],
    keyDir: [-0.14, 0.45, 0.88],
    keyColor: [1.0, 1.0, 1.0],
    keyInt: 0.76,
    fillDir: [0.76, -0.24, 0.60],
    fillColor: [0.96, 0.97, 1.0],
    fillInt: 0.22,
    rimDir: [0.0, 0.0, 1.0],
    rimColor: [1.0, 1.0, 1.0],
    rimInt: 0.04,
    hemiSky: [1.0, 1.0, 1.0],
    hemiGround: [0.80, 0.82, 0.86],
    hemiInt: 0.28,
    wrap: 0.22,
    specInt: 0.03,
    specPow: 16.0,
    sulcBareFloor: 0.58,
    sulcDataStrength: 0.26,
    aoBareStrength: 0.36,
    aoDataStrength: 0.20,
    sulcStep: 0.62,
    flatUnlit: 0.0,
    silhouetteDarken: 0.44,
    warmShadow: [0.90, 0.91, 0.94],
    glassBaseColor: DEFAULT_GLASS_BASE_HEX,
    glassRimColor: DEFAULT_GLASS_RIM_HEX,
    glassSpecColor: DEFAULT_GLASS_SPEC_HEX,
  }),

  blender_clay: freezeRig({
    id: 'blender_clay',
    name: 'Blender Clay (Cell / Quanta Sculpted Clay)',
    baseCortex: [0.910, 0.878, 0.836],
    medialWall: [0.855, 0.828, 0.794],
    keyDir: [-0.42, 0.62, 0.66],
    keyColor: [1.0, 0.976, 0.935],
    keyInt: 0.78,
    fillDir: [0.80, -0.30, 0.52],
    fillColor: [0.90, 0.915, 1.0],
    fillInt: 0.26,
    rimDir: [0.45, 0.37, -0.81],
    rimColor: [1.0, 0.93, 0.84],
    rimInt: 0.16,
    hemiSky: [1.0, 0.985, 0.96],
    hemiGround: [0.82, 0.76, 0.72],
    hemiInt: 0.30,
    wrap: 0.36,
    specInt: 0.04,
    specPow: 14.0,
    sulcBareFloor: 0.68,
    sulcDataStrength: 0.30,
    aoBareStrength: 0.62,
    aoDataStrength: 0.42,
    sulcStep: 0.0,
    flatUnlit: 0.0,
    silhouetteDarken: 0.26,
    warmShadow: [0.78, 0.68, 0.62],
    glassBaseColor: DEFAULT_GLASS_BASE_HEX,
    glassRimColor: DEFAULT_GLASS_RIM_HEX,
    glassSpecColor: DEFAULT_GLASS_SPEC_HEX,
  }),

  glass_studio: freezeRig({
    id: 'glass_studio',
    name: 'Glass Studio (Airy Translucent Crystal)',
    baseCortex: [0.93, 0.94, 0.96],
    medialWall: [0.88, 0.90, 0.92],
    keyDir: [0.48, 0.34, 0.81],
    keyColor: [1.0, 1.0, 1.0],
    keyInt: 0.76,
    fillDir: [-0.55, -0.25, 0.79],
    fillColor: [0.93, 0.96, 1.0],
    fillInt: 0.24,
    rimDir: [0.0, 0.45, -0.89],
    rimColor: [1.0, 1.0, 1.0],
    rimInt: 0.18,
    hemiSky: [1.0, 1.0, 1.0],
    hemiGround: [0.86, 0.89, 0.94],
    hemiInt: 0.32,
    wrap: 0.24,
    specInt: 0.14,
    specPow: 28.0,
    sulcBareFloor: 0.84,
    sulcDataStrength: 0.18,
    aoBareStrength: 0.28,
    aoDataStrength: 0.20,
    sulcStep: 0.0,
    flatUnlit: 0.0,
    silhouetteDarken: 0.12,
    warmShadow: [0.92, 0.95, 1.0],
    glassBaseColor: DEFAULT_GLASS_BASE_HEX,
    glassRimColor: DEFAULT_GLASS_RIM_HEX,
    glassSpecColor: DEFAULT_GLASS_SPEC_HEX,
  }),

  flat_editorial: freezeRig({
    id: 'flat_editorial',
    name: 'Flat Editorial (ggseg Zero-Shading-Bias)',
    baseCortex: [0.905, 0.912, 0.924],
    medialWall: [0.870, 0.878, 0.890],
    keyDir: [0.0, 0.0, 1.0],
    keyColor: [1.0, 1.0, 1.0],
    keyInt: 0.0,
    fillDir: [0.0, 0.0, 1.0],
    fillColor: [1.0, 1.0, 1.0],
    fillInt: 0.0,
    rimDir: [0.0, 0.0, 1.0],
    rimColor: [1.0, 1.0, 1.0],
    rimInt: 0.0,
    hemiSky: [1.0, 1.0, 1.0],
    hemiGround: [1.0, 1.0, 1.0],
    hemiInt: 1.0,
    wrap: 0.0,
    specInt: 0.0,
    specPow: 1.0,
    sulcBareFloor: 0.90,
    sulcDataStrength: 0.0,
    aoBareStrength: 0.08,
    aoDataStrength: 0.0,
    sulcStep: 0.0,
    flatUnlit: 1.0,
    silhouetteDarken: 0.0,
    warmShadow: [0.94, 0.95, 0.97],
    glassBaseColor: DEFAULT_GLASS_BASE_HEX,
    glassRimColor: DEFAULT_GLASS_RIM_HEX,
    glassSpecColor: DEFAULT_GLASS_SPEC_HEX,
  }),
});

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  if (value <= min) return min;
  if (value >= max) return max;
  return value;
}

function clamp01(value) {
  return clamp(value, 0, 1);
}

function normalizeDir(vec) {
  const x = vec[0];
  const y = vec[1];
  const z = vec[2];
  const len = Math.hypot(x, y, z);
  if (len <= 1e-8) return [0, 0, 1];
  return [x / len, y / len, z / len];
}

function inferLightingRigId(recipe) {
  const explicit = recipe?.lightingRig;
  if (typeof explicit === 'string' && Object.hasOwn(LIGHTING_RIG_PRESETS, explicit)) {
    return explicit;
  }
  const material = recipe?.material;
  const brainStyle = recipe?.brainStyle;
  if (material === 'glass' || brainStyle === 'glass_brain') {
    return 'glass_studio';
  }
  if (material === 'clay') {
    return 'blender_clay';
  }
  if (brainStyle === 'very_inflated') {
    return 'workbench_crisp';
  }
  if (brainStyle === 'inflated') {
    return 'freesurfer_even';
  }
  if (brainStyle === 'brainnet_smooth') {
    return 'brainnet_matlab';
  }
  return DEFAULT_LIGHTING_RIG_ID;
}

function resolveShadingMode(recipe) {
  const mode = recipe?.shadingMode;
  if (mode === 'sharp' || mode === 'flat' || mode === 'smooth') {
    return mode;
  }
  return 'smooth';
}

/**
 * Resolve high-level Studio recipe shading parameters into concrete uniform values
 * ready for `updatePublicationMaterial`.
 */
export function resolveShadingUniforms(recipe = {}) {
  const rigId = inferLightingRigId(recipe);
  const rig = LIGHTING_RIG_PRESETS[rigId];
  const shadingMode = resolveShadingMode(recipe);

  const rawConcavity = recipe?.concavityStrength;
  const concavity = Number.isFinite(Number(rawConcavity))
    ? clamp01(Number(rawConcavity))
    : 0.5;
  // Map concavityStrength smoothly: 0 -> 0.0, 0.5 -> 1.0 (rig baseline), 1.0 -> 1.55.
  const concavityScale = concavity <= 0.5
    ? concavity * 2.0
    : 1.0 + (concavity - 0.5) * 1.1;

  const rawInflation = recipe?.inflation;
  const inflation = Number.isFinite(Number(rawInflation))
    ? clamp01(Number(rawInflation))
    : 0.42;
  // Gently ease crevice AO on highly inflated surfaces while keeping baseline at 0.42.
  const aoInflationFactor = clamp(1.0 + 0.14 * (0.42 - inflation), 0.86, 1.08);

  let specInt = rig.specInt;
  let specPow = rig.specPow;
  let wrap = rig.wrap;
  let flatUnlit = rig.flatUnlit;
  let sulcContrastBoost = 1.0;

  if (shadingMode === 'sharp') {
    specInt = rig.specInt * 1.35;
    specPow = rig.specPow * 1.25;
    wrap = rig.wrap * 0.72;
    sulcContrastBoost = 1.15;
  } else if (shadingMode === 'flat') {
    flatUnlit = 1.0;
  }

  const isFlat = flatUnlit > 0.5;
  const bareSulcDepth = 1.0 - rig.sulcBareFloor;
  let sulcBareFloor = clamp(
    1.0 - bareSulcDepth * concavityScale * sulcContrastBoost,
    0.28,
    1.0
  );
  let sulcDataStrength = clamp(
    rig.sulcDataStrength * concavityScale * sulcContrastBoost,
    0.0,
    0.72
  );
  let aoBare = clamp(
    rig.aoBareStrength * concavityScale * aoInflationFactor * sulcContrastBoost,
    0.0,
    0.85
  );
  let aoData = clamp(
    rig.aoDataStrength * concavityScale * aoInflationFactor * sulcContrastBoost,
    0.0,
    0.65
  );

  if (isFlat) {
    sulcDataStrength = 0.0;
    aoData = 0.0;
    if (rig.flatUnlit <= 0.5) {
      sulcBareFloor = Math.max(sulcBareFloor, 0.86);
      aoBare = Math.min(aoBare * 0.25, 0.10);
    }
  }

  const isDarkPaper = recipe?.paperTone === 'dark';
  let silhouetteDarken = isFlat ? 0.0 : clamp01(rig.silhouetteDarken ?? 0.22);
  let rimDir = normalizeDir(rig.rimDir);
  let rimColor = [...rig.rimColor];
  let rimInt = rig.rimInt;
  if (isDarkPaper && !isFlat) {
    // Prevent dark limb falloff from swallowing cortical silhouettes against dark paper.
    silhouetteDarken = Math.min(silhouetteDarken, 0.16);
    if (rimInt < 0.20) {
      rimDir = normalizeDir([0.12, 0.36, -0.92]);
      rimColor = [0.88, 0.93, 1.0];
      rimInt = 0.24;
    }
  }

  return {
    rigId,
    shadingMode,
    baseCortex: [...rig.baseCortex],
    medialWall: [...rig.medialWall],
    warmShadow: [...rig.warmShadow],
    silhouetteColor: isDarkPaper ? [...FLAT_SILHOUETTE_DARK_RGB] : [...FLAT_SILHOUETTE_RGB],
    keyDir: normalizeDir(rig.keyDir),
    keyColor: [...rig.keyColor],
    keyInt: rig.keyInt,
    fillDir: normalizeDir(rig.fillDir),
    fillColor: [...rig.fillColor],
    fillInt: rig.fillInt,
    rimDir,
    rimColor,
    rimInt,
    hemiSky: [...rig.hemiSky],
    hemiGround: [...rig.hemiGround],
    hemiInt: rig.hemiInt,
    wrap,
    specInt,
    specPow,
    sulcBareFloor,
    sulcDataStrength,
    aoBare,
    aoData,
    sulcStep: rig.sulcStep,
    flatUnlit,
    silhouetteDarken,
    glassBaseColor: rig.glassBaseColor,
    glassRimColor: rig.glassRimColor,
    glassSpecColor: rig.glassSpecColor,
  };
}

// --- Shared GLSL Helpers (GLSL ES 1.00 & 3.00 compatible) ---

const GLSL_SRGB_TO_LINEAR = `
  vec3 srgbToLinear(vec3 c) {
    vec3 clamped = clamp(c, 0.0, 1.0);
    vec3 low = clamped / 12.92;
    vec3 high = pow((clamped + 0.055) / 1.055, vec3(2.4));
    return mix(high, low, step(clamped, vec3(0.04045)));
  }
`;

const GLSL_ALBEDO_UNDERLAY = `
  vec3 computeCorticalAlbedo(
    vec3 statRgb,
    float dataAlpha,
    float sulc,
    float ao,
    float medialWall,
    vec3 baseCortexSrgb,
    vec3 medialWallSrgb,
    vec3 warmShadowSrgb,
    float sulcBareFloor,
    float sulcDataStrength,
    float aoBare,
    float aoData,
    float sulcStep
  ) {
    float sulcLinear = clamp(0.5 - 0.5 * sulc, 0.0, 1.0);
    float sulcStepped = smoothstep(0.32, 0.68, sulcLinear);
    float sNorm = mix(sulcLinear, sulcStepped, clamp(sulcStep, 0.0, 1.0));
    float aoClamped = clamp(ao, 0.0, 1.0);

    vec3 baseLin = srgbToLinear(baseCortexSrgb);
    float bareSulcMod = mix(sulcBareFloor, 1.03, sNorm);
    vec3 aoTint = mix(
      srgbToLinear(warmShadowSrgb),
      vec3(1.0),
      clamp(1.0 - aoClamped * aoBare, 0.0, 1.0)
    );
    vec3 bareAlbedo = baseLin * bareSulcMod * aoTint;

    vec3 statLin = srgbToLinear(statRgb);
    float sulcMod = mix(1.0, mix(0.68, 1.04, sNorm), clamp(sulcDataStrength, 0.0, 1.0));
    float aoMod = clamp(1.0 - aoClamped * aoData, 0.35, 1.0);
    vec3 shadedStat = statLin * sulcMod * aoMod;
    shadedStat = mix(shadedStat, statLin, 0.12 * (1.0 - sNorm));

    vec3 albedo = mix(bareAlbedo, shadedStat, clamp(dataAlpha, 0.0, 1.0));
    if (medialWall > 0.5) {
      // Cool pearl medial wall: keep Workbench very_inflated silky-clean while preserving
      // sculpted callosal concavity on higher-AO rigs.
      float mwAoWeight = mix(0.14, 1.0, clamp(aoBare * 2.4, 0.0, 1.0));
      float mwRimShade = mix(1.0, 0.72, clamp(aoClamped * mwAoWeight, 0.0, 1.0));
      albedo = srgbToLinear(medialWallSrgb) * mwRimShade;
    }
    return albedo;
  }
`;

// --- 3D Publication Cortical Shader ---

const CORTICAL_VERTEX_SHADER = `
  attribute vec4 color;
  attribute float aSulc;
  attribute float aAo;
  attribute float aMedialWall;

  varying vec3 vNormal;
  varying vec3 vStatRgb;
  varying float vDataAlpha;
  varying float vSulc;
  varying float vAo;
  varying float vMedialWall;

  void main() {
    vNormal = normalize(normalMatrix * normal);
    vStatRgb = color.rgb;
    vDataAlpha = color.a;
    vSulc = aSulc;
    vAo = aAo;
    vMedialWall = aMedialWall;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const CORTICAL_FRAGMENT_SHADER = `
  uniform vec3 uBaseCortex;
  uniform vec3 uMedialWall;
  uniform vec3 uWarmShadow;
  uniform vec3 uSilhouetteColor;
  uniform vec3 uKeyDir;
  uniform vec3 uKeyColor;
  uniform float uKeyInt;
  uniform vec3 uFillDir;
  uniform vec3 uFillColor;
  uniform float uFillInt;
  uniform vec3 uRimDir;
  uniform vec3 uRimColor;
  uniform float uRimInt;
  uniform vec3 uHemiSky;
  uniform vec3 uHemiGround;
  uniform float uHemiInt;
  uniform float uWrap;
  uniform float uSpecInt;
  uniform float uSpecPow;
  uniform float uSulcBareFloor;
  uniform float uSulcDataStrength;
  uniform float uAoBare;
  uniform float uAoData;
  uniform float uSulcStep;
  uniform float uFlatUnlit;
  uniform float uSilhouetteDarken;

  varying vec3 vNormal;
  varying vec3 vStatRgb;
  varying float vDataAlpha;
  varying float vSulc;
  varying float vAo;
  varying float vMedialWall;

  ${GLSL_SRGB_TO_LINEAR}
  ${GLSL_ALBEDO_UNDERLAY}

  float wrappedLambert(vec3 n, vec3 l, float wrap) {
    float safeWrap = max(wrap, 0.0);
    return clamp((dot(n, l) + safeWrap) / (1.0 + safeWrap), 0.0, 1.0);
  }

  // Exact positive-branch tanh via exp(-2u) so both GLSL ES 1.00 and 3.00 compile cleanly.
  float softKneeChannel(float x) {
    if (x <= 0.90) {
      return x;
    }
    float u = min((x - 0.90) / 0.12, 20.0);
    float e = exp(-2.0 * u);
    float t = (1.0 - e) / (1.0 + e);
    return 0.90 + 0.10 * t;
  }

  vec3 softKneeRolloff(vec3 c) {
    return vec3(
      softKneeChannel(c.r),
      softKneeChannel(c.g),
      softKneeChannel(c.b)
    );
  }

  void main() {
    vec3 N = normalize(vNormal);
    if (!gl_FrontFacing) {
      N = -N;
    }

    vec3 albedo = computeCorticalAlbedo(
      vStatRgb,
      vDataAlpha,
      vSulc,
      vAo,
      vMedialWall,
      uBaseCortex,
      uMedialWall,
      uWarmShadow,
      uSulcBareFloor,
      uSulcDataStrength,
      uAoBare,
      uAoData,
      uSulcStep
    );

    if (uFlatUnlit > 0.5) {
      float edgeMask = 1.0 - smoothstep(0.13, 0.24, abs(N.z));
      vec3 outlineLin = srgbToLinear(uSilhouetteColor);
      vec3 flatOut = mix(albedo, outlineLin, edgeMask * 0.85);
      gl_FragColor = vec4(clamp(flatOut, 0.0, 1.0), 1.0);
      #include <colorspace_fragment>
      return;
    }

    // Orthographic camera view vector is constant across the full frame.
    const vec3 V = vec3(0.0, 0.0, 1.0);
    float ndotv = clamp(dot(N, V), 0.0, 1.0);
    float aoClamped = clamp(vAo, 0.0, 1.0);
    float sulcLinear = clamp(0.5 - 0.5 * vSulc, 0.0, 1.0);
    float sNorm = mix(
      sulcLinear,
      smoothstep(0.32, 0.68, sulcLinear),
      clamp(uSulcStep, 0.0, 1.0)
    );

    vec3 Lkey = normalize(uKeyDir);
    vec3 Lfill = normalize(uFillDir);
    vec3 Lrim = normalize(uRimDir);

    float diffKey = wrappedLambert(N, Lkey, uWrap);
    float diffFill = wrappedLambert(N, Lfill, uWrap);
    vec3 keyContrib = srgbToLinear(uKeyColor) * (uKeyInt * diffKey);
    vec3 fillContrib = srgbToLinear(uFillColor) * (uFillInt * diffFill);

    float hemiMix = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 hemiColor = mix(srgbToLinear(uHemiGround), srgbToLinear(uHemiSky), hemiMix);
    vec3 hemiContrib = hemiColor * uHemiInt;

    vec3 diffuseLit = albedo * (keyContrib + fillContrib + hemiContrib);

    // AO-attenuated Blinn-Phong sheen calibrated to preserve delicate porcelain highlight rolloff.
    vec3 Hkey = normalize(Lkey + V);
    float ndoth = max(dot(N, Hkey), 0.0);
    float specLobe = pow(ndoth, max(uSpecPow, 1.0));
    float specGate = smoothstep(-0.10, 0.25, dot(N, Lkey));
    float specMask = clamp(1.0 - aoClamped * 0.85, 0.15, 1.0) * mix(0.65, 1.0, sNorm);
    if (vMedialWall > 0.5) {
      specMask *= 0.45;
    }
    vec3 specContrib = srgbToLinear(uKeyColor) * (uSpecInt * specLobe * specMask * specGate);

    // Back-directed rim light acts as a grazing Fresnel kicker; front rim acts as soft headlight.
    float fresnel = pow(1.0 - ndotv, 2.4);
    float isBackRim = 1.0 - smoothstep(-0.15, 0.15, Lrim.z);
    float rimDirection = smoothstep(-0.30, 0.65, dot(N, Lrim));
    float backRimFactor = fresnel
      * mix(0.25, 1.0, rimDirection)
      * clamp(1.0 - aoClamped * 0.65, 0.25, 1.0);
    float frontHeadlight = wrappedLambert(N, Lrim, uWrap) * 0.60 + fresnel * 0.25;
    float rimFactor = mix(frontHeadlight, backRimFactor, isBackRim);
    vec3 rimTint = mix(albedo, mix(albedo, vec3(1.0), 0.55), isBackRim);
    vec3 rimContrib = srgbToLinear(uRimColor) * (uRimInt * rimFactor) * rimTint;

    // VTK / Workbench matte limb darkening and dark grazing silhouette contour on light paper.
    float grazingRim = 1.0 - smoothstep(0.03, 0.25, ndotv);
    float limbCurve = 0.44 * pow(1.0 - ndotv, 1.75) + 0.56 * grazingRim;
    float limbStrength = vMedialWall > 0.5 ? uSilhouetteDarken * 0.48 : uSilhouetteDarken;
    float limbShade = clamp(1.0 - limbStrength * limbCurve, 0.20, 1.0);

    vec3 finalLin = softKneeRolloff(
      max((diffuseLit + specContrib + rimContrib) * limbShade, vec3(0.0))
    );
    gl_FragColor = vec4(finalLin, 1.0);
    #include <colorspace_fragment>
  }
`;

function createCorticalUniforms(resolved) {
  return {
    uBaseCortex: { value: new THREE.Vector3(...resolved.baseCortex) },
    uMedialWall: { value: new THREE.Vector3(...resolved.medialWall) },
    uWarmShadow: { value: new THREE.Vector3(...resolved.warmShadow) },
    uSilhouetteColor: { value: new THREE.Vector3(...resolved.silhouetteColor) },
    uKeyDir: { value: new THREE.Vector3(...resolved.keyDir) },
    uKeyColor: { value: new THREE.Vector3(...resolved.keyColor) },
    uKeyInt: { value: resolved.keyInt },
    uFillDir: { value: new THREE.Vector3(...resolved.fillDir) },
    uFillColor: { value: new THREE.Vector3(...resolved.fillColor) },
    uFillInt: { value: resolved.fillInt },
    uRimDir: { value: new THREE.Vector3(...resolved.rimDir) },
    uRimColor: { value: new THREE.Vector3(...resolved.rimColor) },
    uRimInt: { value: resolved.rimInt },
    uHemiSky: { value: new THREE.Vector3(...resolved.hemiSky) },
    uHemiGround: { value: new THREE.Vector3(...resolved.hemiGround) },
    uHemiInt: { value: resolved.hemiInt },
    uWrap: { value: resolved.wrap },
    uSpecInt: { value: resolved.specInt },
    uSpecPow: { value: resolved.specPow },
    uSulcBareFloor: { value: resolved.sulcBareFloor },
    uSulcDataStrength: { value: resolved.sulcDataStrength },
    uAoBare: { value: resolved.aoBare },
    uAoData: { value: resolved.aoData },
    uSulcStep: { value: resolved.sulcStep },
    uFlatUnlit: { value: resolved.flatUnlit },
    uSilhouetteDarken: { value: resolved.silhouetteDarken },
  };
}

/**
 * Create a calibrated 3D publication cortical ShaderMaterial.
 *
 * Expected BufferGeometry attributes:
 * - `position` (vec3), `normal` (vec3)
 * - `color` (vec4): `.rgb` = sRGB statistical color, `.a` = overlay alpha in [0, 1]
 * - `aSulc` (float): [-1, +1] (+1 = deep sulcus, -1 = gyral crown)
 * - `aAo` (float): [0, 1] (1 = deep crevice)
 * - `aMedialWall` (float): 0 = cortex, 1 = medial wall
 */
export function createPublicationCorticalMaterial(options = {}) {
  const initial = resolveShadingUniforms(options.recipe || {});
  return new THREE.ShaderMaterial({
    vertexShader: CORTICAL_VERTEX_SHADER,
    fragmentShader: CORTICAL_FRAGMENT_SHADER,
    uniforms: createCorticalUniforms(initial),
    side: options.side ?? THREE.FrontSide,
    transparent: false,
    depthWrite: true,
    depthTest: true,
  });
}

function applyOptionalCvd(rgb, cvdAdjustFn) {
  if (typeof cvdAdjustFn !== 'function') {
    return rgb;
  }
  const adjusted = cvdAdjustFn.length === 1
    ? cvdAdjustFn(rgb)
    : cvdAdjustFn(rgb[0], rgb[1], rgb[2]);
  if (Array.isArray(adjusted) && adjusted.length >= 3) {
    return [
      clamp01(adjusted[0]),
      clamp01(adjusted[1]),
      clamp01(adjusted[2]),
    ];
  }
  return rgb;
}

function setVec3Uniform(uniforms, name, rgb) {
  if (!uniforms[name]) return;
  uniforms[name].value.set(rgb[0], rgb[1], rgb[2]);
}

function setScalarUniform(uniforms, name, value) {
  if (!uniforms[name]) return;
  uniforms[name].value = value;
}

/**
 * Update a cortical or flatmap publication ShaderMaterial from a Studio recipe
 * and optional CVD color transform function.
 */
export function updatePublicationMaterial(material, recipe = {}, cvdAdjustFn = null) {
  const resolved = resolveShadingUniforms(recipe);
  const uniforms = material?.uniforms;
  if (!uniforms) return resolved;

  const baseCortex = applyOptionalCvd(resolved.baseCortex, cvdAdjustFn);
  const medialWall = applyOptionalCvd(resolved.medialWall, cvdAdjustFn);
  const warmShadow = applyOptionalCvd(resolved.warmShadow, cvdAdjustFn);
  const silhouetteColor = applyOptionalCvd(resolved.silhouetteColor, cvdAdjustFn);
  const keyColor = applyOptionalCvd(resolved.keyColor, cvdAdjustFn);
  const fillColor = applyOptionalCvd(resolved.fillColor, cvdAdjustFn);
  const rimColor = applyOptionalCvd(resolved.rimColor, cvdAdjustFn);
  const hemiSky = applyOptionalCvd(resolved.hemiSky, cvdAdjustFn);
  const hemiGround = applyOptionalCvd(resolved.hemiGround, cvdAdjustFn);

  setVec3Uniform(uniforms, 'uBaseCortex', baseCortex);
  setVec3Uniform(uniforms, 'uMedialWall', medialWall);
  setVec3Uniform(uniforms, 'uWarmShadow', warmShadow);
  setVec3Uniform(uniforms, 'uSilhouetteColor', silhouetteColor);
  setVec3Uniform(uniforms, 'uKeyDir', resolved.keyDir);
  setVec3Uniform(uniforms, 'uKeyColor', keyColor);
  setScalarUniform(uniforms, 'uKeyInt', resolved.keyInt);
  setVec3Uniform(uniforms, 'uFillDir', resolved.fillDir);
  setVec3Uniform(uniforms, 'uFillColor', fillColor);
  setScalarUniform(uniforms, 'uFillInt', resolved.fillInt);
  setVec3Uniform(uniforms, 'uRimDir', resolved.rimDir);
  setVec3Uniform(uniforms, 'uRimColor', rimColor);
  setScalarUniform(uniforms, 'uRimInt', resolved.rimInt);
  setVec3Uniform(uniforms, 'uHemiSky', hemiSky);
  setVec3Uniform(uniforms, 'uHemiGround', hemiGround);
  setScalarUniform(uniforms, 'uHemiInt', resolved.hemiInt);
  setScalarUniform(uniforms, 'uWrap', resolved.wrap);
  setScalarUniform(uniforms, 'uSpecInt', resolved.specInt);
  setScalarUniform(uniforms, 'uSpecPow', resolved.specPow);
  setScalarUniform(uniforms, 'uSulcBareFloor', resolved.sulcBareFloor);
  setScalarUniform(uniforms, 'uSulcDataStrength', resolved.sulcDataStrength);
  setScalarUniform(uniforms, 'uAoBare', resolved.aoBare);
  setScalarUniform(uniforms, 'uAoData', resolved.aoData);
  setScalarUniform(uniforms, 'uSulcStep', resolved.sulcStep);
  setScalarUniform(uniforms, 'uFlatUnlit', resolved.flatUnlit);
  setScalarUniform(uniforms, 'uSilhouetteDarken', resolved.silhouetteDarken);

  return resolved;
}

// --- 2D Publication Flatmap Shader ---

const FLATMAP_VERTEX_SHADER = `
  attribute vec4 color;
  attribute float aSulc;
  attribute float aAo;
  attribute float aMedialWall;

  varying vec3 vStatRgb;
  varying float vDataAlpha;
  varying float vSulc;
  varying float vAo;
  varying float vMedialWall;

  void main() {
    vStatRgb = color.rgb;
    vDataAlpha = color.a;
    vSulc = aSulc;
    vAo = aAo;
    vMedialWall = aMedialWall;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const FLATMAP_FRAGMENT_SHADER = `
  uniform vec3 uBaseCortex;
  uniform vec3 uMedialWall;
  uniform vec3 uWarmShadow;
  uniform float uSulcBareFloor;
  uniform float uSulcDataStrength;
  uniform float uAoBare;
  uniform float uAoData;
  uniform float uSulcStep;

  varying vec3 vStatRgb;
  varying float vDataAlpha;
  varying float vSulc;
  varying float vAo;
  varying float vMedialWall;

  ${GLSL_SRGB_TO_LINEAR}
  ${GLSL_ALBEDO_UNDERLAY}

  void main() {
    vec3 albedo = computeCorticalAlbedo(
      vStatRgb,
      vDataAlpha,
      vSulc,
      vAo,
      vMedialWall,
      uBaseCortex,
      uMedialWall,
      uWarmShadow,
      uSulcBareFloor,
      uSulcDataStrength,
      uAoBare,
      uAoData,
      uSulcStep
    );
    gl_FragColor = vec4(clamp(albedo, 0.0, 1.0), 1.0);
    #include <colorspace_fragment>
  }
`;

/**
 * Create a crisp 2D flatmap ShaderMaterial with decoupled non-muddy sulcal underlay
 * and zero 3D directional shadow distortion.
 */
export function createPublicationFlatmapMaterial(options = {}) {
  const initial = resolveShadingUniforms(options.recipe || {});
  return new THREE.ShaderMaterial({
    vertexShader: FLATMAP_VERTEX_SHADER,
    fragmentShader: FLATMAP_FRAGMENT_SHADER,
    uniforms: {
      uBaseCortex: { value: new THREE.Vector3(...initial.baseCortex) },
      uMedialWall: { value: new THREE.Vector3(...initial.medialWall) },
      uWarmShadow: { value: new THREE.Vector3(...initial.warmShadow) },
      uSulcBareFloor: { value: initial.sulcBareFloor },
      uSulcDataStrength: { value: initial.sulcDataStrength },
      uAoBare: { value: initial.aoBare },
      uAoData: { value: initial.aoData },
      uSulcStep: { value: initial.sulcStep },
    },
    side: THREE.DoubleSide,
    transparent: false,
    depthWrite: true,
    depthTest: true,
  });
}

// --- Crystal Airy Glass Brain Dual-Pass Shader ---

// Both depth prepass and Fresnel color pass share identical clip-space math to avoid Z-fighting.
const GLASS_VERTEX_SHADER = `
  attribute float aSulc;
  attribute vec4 color;
  attribute float aSubStrength;

  varying vec3 vColor;
  varying float vSubStrength;
  varying vec3 vNormal;
  varying float vSulc;

  void main() {
    vNormal = normalize(normalMatrix * normal);
    vSulc = aSulc;
    vColor = color.rgb;
    vSubStrength = aSubStrength;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const GLASS_PREPASS_FRAGMENT_SHADER = `
  void main() {
    gl_FragColor = vec4(0.0);
  }
`;

const GLASS_FRAGMENT_SHADER = `
  uniform vec3 uBaseColor;
  uniform vec3 uRimColor;
  uniform vec3 uSpecColor;
  uniform float uGlassOpacity;

  varying vec3 vColor;
  varying float vSubStrength;
  varying vec3 vNormal;
  varying float vSulc;

  ${GLSL_SRGB_TO_LINEAR}

  void main() {
    vec3 N = normalize(vNormal);
    const vec3 V = vec3(0.0, 0.0, 1.0);
    float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
    float t = clamp(uGlassOpacity, 0.0, 1.0);
    float fadeOut = smoothstep(0.0, 0.03, t);

    // Keep the center crystal-clear so internal connectome nodes & edges read sharply.
    float minA = mix(0.02, 0.14, pow(t, 1.55));
    float maxA = mix(0.28, 0.78, pow(t, 0.78));
    float rimPow = mix(3.0, 1.65, t);
    float sulcK = mix(0.04, 0.16, t);
    float specK = mix(0.18, 0.38, smoothstep(0.0, 0.85, t));

    // Smooth sulcal depth attenuation (vSulc in [-1, +1], +1 = sulcus).
    float sulcusMask = smoothstep(0.05, 0.78, vSulc);
    float rimAtten = mix(1.0, 0.42, sulcusMask);
    float fresnel = pow(1.0 - ndotv, rimPow) * rimAtten;

    // Dual crystal clearcoat highlights for crisp silhouette & surface curvature cues.
    vec3 L1 = normalize(vec3(-0.38, 0.64, 0.67));
    vec3 L2 = normalize(vec3(0.48, -0.32, 0.82));
    float spec1 = pow(max(dot(N, normalize(L1 + V)), 0.0), 48.0);
    float spec2 = 0.55 * pow(max(dot(N, normalize(L2 + V)), 0.0), 76.0);
    float specular = specK * (spec1 + spec2) * rimAtten;

    vec3 col = mix(uBaseColor, uRimColor, fresnel);
    col *= 1.0 - sulcK * sulcusMask;
    col = mix(col, uSpecColor, clamp(specular, 0.0, 1.0));

    float subGlow = clamp(vSubStrength, 0.0, 1.0);
    vec3 subLin = srgbToLinear(vColor);
    col = mix(col, subLin, subGlow * 0.55);

    float alpha = mix(minA, maxA, fresnel) + specular * 0.26 + subGlow * 0.20;
    gl_FragColor = vec4(clamp(col, 0.0, 1.0), fadeOut * clamp(alpha, 0.0, 1.0));
    #include <colorspace_fragment>
  }
`;

/**
 * Create the dual-pass Crystal Airy Glass Brain meshes (depth prepass + front-face Fresnel shell).
 * Uses `aSulc` for noise-free sulcal contour cues and decodes subthreshold `color` from sRGB.
 */
export function createPublicationGlassPasses(geometry, hemi) {
  const glassPreset = LIGHTING_RIG_PRESETS.glass_studio;

  const glassPrepassMaterial = new THREE.ShaderMaterial({
    vertexShader: GLASS_VERTEX_SHADER,
    fragmentShader: GLASS_PREPASS_FRAGMENT_SHADER,
    colorWrite: false,
    depthWrite: true,
    depthTest: true,
    side: THREE.FrontSide,
    polygonOffset: true,
    polygonOffsetFactor: 0.5,
    polygonOffsetUnits: 1,
  });

  const glassShaderMaterial = new THREE.ShaderMaterial({
    vertexShader: GLASS_VERTEX_SHADER,
    fragmentShader: GLASS_FRAGMENT_SHADER,
    uniforms: {
      uBaseColor: { value: new THREE.Color(glassPreset.glassBaseColor) },
      uRimColor: { value: new THREE.Color(glassPreset.glassRimColor) },
      uSpecColor: { value: new THREE.Color(glassPreset.glassSpecColor) },
      uGlassOpacity: { value: 0.45 },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    depthFunc: THREE.LessEqualDepth,
    side: THREE.FrontSide,
    // Straight RGB weighted by alpha once so transparent PNG exports carry zero dark halos.
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendEquationAlpha: THREE.AddEquation,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });

  const glassPrepassMesh = new THREE.Mesh(geometry, glassPrepassMaterial);
  const glassShellMesh = new THREE.Mesh(geometry, glassShaderMaterial);
  glassPrepassMesh.renderOrder = 3;
  glassShellMesh.renderOrder = 4;

  for (const pass of [glassPrepassMesh, glassShellMesh]) {
    pass.userData.hemi = hemi;
    pass.visible = false;
  }

  return {
    glassPrepassMesh,
    glassShellMesh,
    glassShaderMaterial,
    glassPrepassMaterial,
  };
}

// --- 2x MSAA -> RGSS 4-Tap GPU Downsampler ---

const SSAA_VERTEX_SHADER = `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const SSAA_FRAGMENT_SHADER = `
  uniform sampler2D tDiffuse;
  uniform vec2 uRgssStep;
  uniform float uPremultiplyOutput;

  varying vec2 vUv;

  void main() {
    vec2 o0 = vec2(-0.125, -0.375) * uRgssStep;
    vec2 o1 = vec2( 0.375, -0.125) * uRgssStep;
    vec2 o2 = vec2( 0.125,  0.375) * uRgssStep;
    vec2 o3 = vec2(-0.375,  0.125) * uRgssStep;

    vec4 s0 = texture2D(tDiffuse, clamp(vUv + o0, 0.0, 1.0));
    vec4 s1 = texture2D(tDiffuse, clamp(vUv + o1, 0.0, 1.0));
    vec4 s2 = texture2D(tDiffuse, clamp(vUv + o2, 0.0, 1.0));
    vec4 s3 = texture2D(tDiffuse, clamp(vUv + o3, 0.0, 1.0));

    // Average premultiplied linear samples from the MSAA render target, then un-premultiply
    // before sRGB encoding so transparent silhouettes & glass have zero gamma/fringe bias.
    vec4 acc = 0.25 * (s0 + s1 + s2 + s3);
    float alpha = clamp(acc.a, 0.0, 1.0);
    vec3 straightLin = alpha > 1e-4
      ? clamp(acc.rgb / alpha, 0.0, 1.0)
      : vec3(0.0);

    gl_FragColor = vec4(straightLin, alpha);
    #include <colorspace_fragment>
    if (uPremultiplyOutput > 0.5) {
      gl_FragColor.rgb *= gl_FragColor.a;
    }
  }
`;

/**
 * Create a pooled 2x MSAA supersampling render target paired with a fullscreen-triangle
 * 4-tap rotated-grid bilinear (RGSS) GPU downsampler.
 */
export function createSsaaDownsampler() {
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)
  );
  geometry.setAttribute(
    'uv',
    new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2)
  );

  const material = new THREE.ShaderMaterial({
    vertexShader: SSAA_VERTEX_SHADER,
    fragmentShader: SSAA_FRAGMENT_SHADER,
    uniforms: {
      tDiffuse: { value: null },
      uRgssStep: { value: new THREE.Vector2(0, 0) },
      uPremultiplyOutput: { value: 1.0 },
    },
    blending: THREE.NoBlending,
    depthTest: false,
    depthWrite: false,
    transparent: false,
  });

  const quad = new THREE.Mesh(geometry, material);
  quad.frustumCulled = false;
  scene.add(quad);

  let renderTarget = null;

  function ensureTarget(renderer, targetW, targetH, maxSize = 4096) {
    const safeW = Math.max(1, Math.round(Number(targetW) || 1));
    const safeH = Math.max(1, Math.round(Number(targetH) || 1));
    const gpuMax = renderer?.capabilities?.maxTextureSize || 4096;
    const reqMax = Number.isFinite(maxSize) && maxSize > 0 ? maxSize : 4096;
    const clampMax = Math.max(2, Math.min(gpuMax, reqMax));

    const desiredW = safeW * 2;
    const desiredH = safeH * 2;
    const scale = Math.min(1, clampMax / Math.max(desiredW, desiredH));
    const ssaaW = Math.max(1, Math.round(desiredW * scale));
    const ssaaH = Math.max(1, Math.round(desiredH * scale));

    if (!renderTarget) {
      const isWebGL2 = renderer?.capabilities?.isWebGL2 !== false;
      const capSamples = renderer?.capabilities?.maxSamples;
      const samples = isWebGL2
        ? (Number.isFinite(capSamples) ? Math.min(4, Math.max(0, capSamples)) : 4)
        : 0;
      renderTarget = new THREE.WebGLRenderTarget(ssaaW, ssaaH, {
        samples,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        type: THREE.UnsignedByteType,
        depthBuffer: true,
        stencilBuffer: false,
      });
    } else if (renderTarget.width !== ssaaW || renderTarget.height !== ssaaH) {
      renderTarget.setSize(ssaaW, ssaaH);
    }

    return renderTarget;
  }

  function downsampleToScreen(renderer, targetW, targetH) {
    if (!renderTarget || !renderer) return;
    const safeW = Math.max(1, Math.round(Number(targetW) || renderTarget.width));
    const safeH = Math.max(1, Math.round(Number(targetH) || renderTarget.height));

    const spreadX = clamp(renderTarget.width / safeW - 1, 0, 1);
    const spreadY = clamp(renderTarget.height / safeH - 1, 0, 1);
    const ctxAttrs = renderer.getContextAttributes?.();
    const premultiplyOutput = ctxAttrs?.premultipliedAlpha !== false ? 1.0 : 0.0;

    material.uniforms.tDiffuse.value = renderTarget.texture;
    material.uniforms.uRgssStep.value.set(spreadX / safeW, spreadY / safeH);
    material.uniforms.uPremultiplyOutput.value = premultiplyOutput;

    renderer.setRenderTarget(null);
    renderer.setSize(safeW, safeH, false);
    renderer.clear();
    renderer.render(scene, camera);
  }

  function dispose() {
    if (renderTarget) {
      renderTarget.dispose();
      renderTarget = null;
    }
    material.uniforms.tDiffuse.value = null;
    geometry.dispose();
    material.dispose();
  }

  return {
    ensureTarget,
    downsampleToScreen,
    dispose,
  };
}
