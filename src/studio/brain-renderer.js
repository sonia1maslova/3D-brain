/**
 * Single-WebGLRenderer offscreen multi-view cortical renderer for 3D_brain Studio.
 *
 * Key engineering invariants:
 * - Only ONE THREE.WebGLRenderer exists across the entire app (avoids WebGL Context Lost).
 * - Sulcal concavity AO is baked once from the anatomical midthickness mesh and preserved
 *   smoothly across midthickness <-> semi-inflated <-> inflated vertex morphing.
 * - Dynamic midline separation prevents left/right hemisphere overlap at all inflation levels.
 * - Supports transparent-threshold dual-coding plus Marching-Triangles significance contours.
 * - Supports 3D vertex picking and camera re-projection so leader-line annotations stay locked
 *   to the exact cortical vertex across every layout preset and inflation morph.
 */

import { sanitizeConnectomeState, sanitizeCustomViews } from './recipe.js';
import { filterConnectomeForView, getModuleColor, MAX_EDGE_INSTANCES } from './connectome.js';
import {
  buildCutSeamFlatmapBuffers,
  buildFlatmapBorderSvg,
  measureCutSeamFlatmap,
} from './archetypes/cortical-flatmap.js';
import * as THREE from 'three';
import { decodeSurfaceTemplate } from '../surface-data.js';
import { parseSurfaceLabelFile } from '../surface-formats.js';
import { computeCorticalShadingFields, meshConcavity } from '../mesh-concavity.js';
import {
  buildParcelSplitTopology,
  extractContinuousIsoContourChains,
  extractParcelBoundaryChains,
  syncSplitGeometryAttributes,
} from './parcel-mesh-splitter.js';
import {
  buildContourRibbonGeometry,
  createContourRibbonMaterial,
} from './contour-ribbon.js';
import {
  createPublicationCorticalMaterial,
  createPublicationFlatmapMaterial,
  createPublicationGlassPasses,
  createSsaaDownsampler,
  updatePublicationMaterial,
} from './publication-shaders.js';
import {
  applyCvdRgb,
  evaluateDualCoding,
  normalizeEffectValue,
  sampleColormap,
} from './colormaps.js';

// The material lighting is calibrated to these vertex weights. Three.js outputs sRGB.
// Applying another transfer function here would also darken the neutral Porcelain surface.
const BASE_CORTEX_RGB = Object.freeze({
  porcelain: [0.895, 0.905, 0.918],
  clay: [0.855, 0.850, 0.842],
  glass: [0.845, 0.880, 0.925],
});

const MATERIAL_CONFIGS = Object.freeze({
  porcelain: {
    roughness: 0.78,
    metalness: 0.02,
    opacity: 1.0,
    transparent: false,
    concavityScale: 0.44,
    keyIntensity: 0.92,
    fillIntensity: 0.56,
    hemiIntensity: 0.92,
  },
  clay: {
    roughness: 0.92,
    metalness: 0.0,
    opacity: 1.0,
    transparent: false,
    concavityScale: 0.62,
    keyIntensity: 1.04,
    fillIntensity: 0.42,
    hemiIntensity: 0.82,
  },
  glass: {
    roughness: 0.36,
    metalness: 0.05,
    opacity: 1,
    transparent: false,
    concavityScale: 0.34,
    keyIntensity: 0.88,
    fillIntensity: 0.65,
    hemiIntensity: 0.98,
  },
});

export const VIEW_SPECS = Object.freeze({
  'lh-lat': { id: 'lh-lat', label: 'L · Lateral', hemi: 'left', dir: [-1, 0, 0], up: [0, 0, 1] },
  'lh-med': { id: 'lh-med', label: 'L · Medial', hemi: 'left', dir: [1, 0, 0], up: [0, 0, 1] },
  'rh-lat': { id: 'rh-lat', label: 'R · Lateral', hemi: 'right', dir: [1, 0, 0], up: [0, 0, 1] },
  'rh-med': { id: 'rh-med', label: 'R · Medial', hemi: 'right', dir: [-1, 0, 0], up: [0, 0, 1] },
  dorsal: {
    id: 'dorsal', label: 'Dorsal', hemi: 'both',
    dir: [0, 0, 1], up: [0, 1, 0], laterality: ['L', 'R'],
  },
  ventral: {
    id: 'ventral', label: 'Ventral', hemi: 'both',
    dir: [0, 0, -1], up: [0, 1, 0], laterality: ['R', 'L'],
  },
  anterior: {
    id: 'anterior', label: 'Anterior', hemi: 'both',
    dir: [0, 1, 0], up: [0, 0, 1], laterality: ['R', 'L'],
  },
  posterior: {
    id: 'posterior', label: 'Posterior', hemi: 'both',
    dir: [0, -1, 0], up: [0, 0, 1], laterality: ['L', 'R'],
  },
});

export function getActiveViewIds(viewsPreset, hemisphereFilter = 'both', singleViewId = 'lh-lat') {
  if (viewsPreset === 'single') {
    return [Object.hasOwn(VIEW_SPECS, singleViewId) ? singleViewId : 'lh-lat'];
  }
  if (hemisphereFilter === 'left') return ['lh-lat', 'lh-med'];
  if (hemisphereFilter === 'right') return ['rh-lat', 'rh-med'];
  if (viewsPreset === 'dual') return ['lh-lat', 'rh-lat'];
  if (viewsPreset === '4view_grid') return ['lh-lat', 'rh-lat', 'lh-med', 'rh-med'];
  if (viewsPreset === '8view_grid') {
    return [
      'lh-lat', 'dorsal', 'anterior', 'rh-lat',
      'lh-med', 'ventral', 'posterior', 'rh-med',
    ];
  }
  if (viewsPreset === '6view_grid') {
    return ['lh-lat', 'dorsal', 'rh-lat', 'lh-med', 'ventral', 'rh-med'];
  }
  return ['lh-lat', 'lh-med', 'rh-lat', 'rh-med'];
}

export function resolveViewSpecs(
  viewsPreset, hemisphereFilter = 'both', customViews = [], singleViewId = 'lh-lat'
) {
  const ids = getActiveViewIds(viewsPreset, hemisphereFilter, singleViewId);
  const standard = ids.map(id => VIEW_SPECS[id]);
  const custom = sanitizeCustomViews(customViews).filter(
    view => hemisphereFilter === 'both' || view.hemi === hemisphereFilter
  );
  return [...standard, ...custom];
}

function viewSpecForId(viewId, customViews) {
  if (Object.hasOwn(VIEW_SPECS, viewId)) return VIEW_SPECS[viewId];
  return sanitizeCustomViews(customViews).find(view => view.id === viewId);
}

/**
 * Compute dynamic inter-hemispheric X shifts from morphed left/right extents so the
 * two hemispheres never overlap along the midline in dorsal/ventral views.
 */
export function computeMidlineSeparationShifts(leftMaxX, rightMinX, minHalfGapMm = 2.5) {
  const leftShift = leftMaxX > -minHalfGapMm ? -(leftMaxX + minHalfGapMm) : 0;
  const rightShift = rightMinX < minHalfGapMm ? minHalfGapMm - rightMinX : 0;
  return { leftShift, rightShift };
}

/**
 * Compute smooth Marching-Triangles iso-contour segments along significance boundaries.
 */
export function buildSignificanceContours(positions, normals, indices, sigMask, normalOffset = 0.32) {
  const segs = [];

  function pushMid(v1, v2) {
    const i1 = v1 * 3;
    const i2 = v2 * 3;
    const nx = (normals[i1] + normals[i2]) * 0.5;
    const ny = (normals[i1 + 1] + normals[i2 + 1]) * 0.5;
    const nz = (normals[i1 + 2] + normals[i2 + 2]) * 0.5;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    const ox = (nx / nLen) * normalOffset;
    const oy = (ny / nLen) * normalOffset;
    const oz = (nz / nLen) * normalOffset;
    segs.push(
      (positions[i1] + positions[i2]) * 0.5 + ox,
      (positions[i1 + 1] + positions[i2 + 1]) * 0.5 + oy,
      (positions[i1 + 2] + positions[i2 + 2]) * 0.5 + oz
    );
  }

  for (let f = 0; f < indices.length; f += 3) {
    const a = indices[f];
    const b = indices[f + 1];
    const c = indices[f + 2];
    const sa = sigMask[a] ? 1 : 0;
    const sb = sigMask[b] ? 1 : 0;
    const sc = sigMask[c] ? 1 : 0;
    const sum = sa + sb + sc;
    if (sum === 0 || sum === 3) continue;

    if ((sum === 1 && sa === 1) || (sum === 2 && sa === 0)) {
      pushMid(a, b);
      pushMid(a, c);
    } else if ((sum === 1 && sb === 1) || (sum === 2 && sb === 0)) {
      pushMid(b, a);
      pushMid(b, c);
    } else {
      pushMid(c, a);
      pushMid(c, b);
    }
  }
  return new Float32Array(segs);
}

/**
 * Shorten verbose Schaefer / FreeSurfer parcel names into concise journal-ready labels.
 */
export function formatShortParcelName(rawName, hemisphere) {
  let prefix = '';
  if (hemisphere === 'left') prefix = 'L · ';
  else if (hemisphere === 'right') prefix = 'R · ';
  if (!rawName) return `${prefix}Region`;
  let clean = String(rawName)
    .replace(/^7Networks_/i, '')
    .replace(/^17Networks_/i, '')
    .replace(/^(?:LH|RH)_/i, '')
    .replace(/_/g, ' ')
    .trim();
  if (clean.length > 22) clean = clean.slice(0, 22).trim();
  return `${prefix}${clean}`;
}

// Coordinates are centered once. The signed tetrahedron sum is then stable even
// when a template is stored far from the world origin.
function signedVolume(points, indices) {
  let sum = 0;
  for (let face = 0; face < indices.length; face += 3) {
    const a = indices[face] * 3;
    const b = indices[face + 1] * 3;
    const c = indices[face + 2] * 3;
    sum += points[a] * (points[b + 1] * points[c + 2] - points[b + 2] * points[c + 1])
      + points[a + 1] * (points[b + 2] * points[c] - points[b] * points[c + 2])
      + points[a + 2] * (points[b] * points[c + 1] - points[b + 1] * points[c]);
  }
  return sum / 6;
}

function laplacianPass(source, target, neighbors, weight) {
  for (let vertex = 0; vertex < neighbors.length; vertex++) {
    const adjacent = neighbors[vertex];
    const start = vertex * 3;
    let x = 0;
    let y = 0;
    let z = 0;
    for (const offset of adjacent) {
      x += source[offset];
      y += source[offset + 1];
      z += source[offset + 2];
    }
    if (!adjacent.size) continue;
    target[start] = source[start] + weight * (x / adjacent.size - source[start]);
    target[start + 1] = source[start + 1] + weight * (y / adjacent.size - source[start + 1]);
    target[start + 2] = source[start + 2] + weight * (z / adjacent.size - source[start + 2]);
  }
}

export function computeTaubinSmoothedPositions(
  positions, indices, iterations = 18, lambda = 0.5, mu = -0.53
) {
  return smoothMesh(positions, indices, iterations, lambda, mu);
}

export function computeEnvelopeSmoothedPositions(
  positions, indices, iterations = 96, lambda = 0.5
) {
  if (iterations <= 0 || positions.length === 0) return new Float32Array(positions);
  return smoothMesh(positions, indices, iterations, lambda);
}

function smoothMesh(positions, indices, iterations, lambda, mu) {
  const count = positions.length / 3;
  const centroid = [0, 0, 0];
  const faces = new Set();
  const uniqueIndices = [];
  const edgeCounts = new Map();
  const neighbors = Array.from({ length: count }, () => new Set());
  for (let index = 0; index < positions.length; index++) {
    centroid[index % 3] += positions[index] / count;
  }
  for (let face = 0; face < indices.length; face += 3) {
    const triangle = [indices[face], indices[face + 1], indices[face + 2]];
    const [a, b, c] = [...triangle].sort((first, second) => first - second);
    const key = (a * count + b) * count + c;
    if (a === b || b === c || faces.has(key)) continue;
    faces.add(key);
    uniqueIndices.push(...triangle);
    for (let edge = 0; edge < 3; edge++) {
      const first = triangle[edge];
      const second = triangle[(edge + 1) % 3];
      const edgeKey = Math.min(first, second) * count + Math.max(first, second);
      edgeCounts.set(edgeKey, (edgeCounts.get(edgeKey) ?? 0) + 1);
      neighbors[first].add(second * 3);
      neighbors[second].add(first * 3);
    }
  }

  let points = Float64Array.from(positions, (value, index) => value - centroid[index % 3]);
  let scratch = points.slice();
  const closed = faces.size > 0 && [...edgeCounts.values()].every(uses => uses === 2);
  const originalVolume = closed ? signedVolume(points, uniqueIndices) : 0;
  const squaredRadius = values => values.reduce((sum, value) => sum + value * value, 0);
  const originalRadius = squaredRadius(points);
  for (let step = 0; step < iterations; step++) {
    laplacianPass(points, scratch, neighbors, lambda);
    if (mu === undefined) {
      // The envelope retains the positive pass so narrow folds gradually close.
      const previous = points;
      points = scratch;
      scratch = previous;
    } else {
      laplacianPass(scratch, points, neighbors, mu);
    }
  }

  // Unequal vertex degrees can move the centroid during normalized Laplacian passes.
  const drift = [0, 0, 0];
  for (let index = 0; index < points.length; index++) {
    drift[index % 3] += points[index] / count;
  }
  for (let index = 0; index < points.length; index++) {
    points[index] -= drift[index % 3];
  }
  const newVolume = closed ? signedVolume(points, uniqueIndices) : 0;
  let scale;
  if (Math.abs(originalVolume) > 1e-6 && Math.abs(newVolume) > 1e-6 &&
      Math.sign(originalVolume) === Math.sign(newVolume)) {
    scale = Math.cbrt(originalVolume / newVolume);
  } else {
    // Open or collapsed meshes can have no usable volume. Vertex count cancels in RMS ratio.
    const newRadius = squaredRadius(points);
    if (newRadius <= Number.EPSILON) return new Float32Array(positions);
    scale = Math.sqrt(originalRadius / newRadius);
  }
  return Float32Array.from(points, (value, index) => centroid[index % 3] + value * scale);
}

function morphSource(bundle, style) {
  const { basePositions, indices } = bundle;
  const vertexCount = basePositions.length / 3;
  if (style === 'glass_brain') {
    const glassIterations = vertexCount >= 1000
      ? Math.max(16, Math.round(52 * (vertexCount / 32492)))
      : 6;
    bundle.glassPositions ??= computeEnvelopeSmoothedPositions(
      basePositions, indices, glassIterations, 0.5
    );
    return bundle.glassPositions;
  }
  if (style === 'brainnet_smooth') {
    const smoothIterations = vertexCount >= 1000
      ? Math.max(24, Math.round(96 * (vertexCount / 32492)))
      : 8;
    bundle.smoothedPositions ??= computeEnvelopeSmoothedPositions(
      basePositions, indices, smoothIterations, 0.5
    );
    return bundle.smoothedPositions;
  }
  if (style === 'porcelain_block') {
    bundle.blockPositions ??= computeTaubinSmoothedPositions(basePositions, indices, 6);
    return bundle.blockPositions;
  }
  return basePositions;
}

function parcelEdges({ basePositions, indices, parcelIds }) {
  const mask = new Uint8Array(basePositions.length / 3);
  if (!parcelIds) return mask;
  for (let face = 0; face < indices.length; face += 3) {
    const a = indices[face];
    const b = indices[face + 1];
    const c = indices[face + 2];
    if (parcelIds[a] === parcelIds[b] && parcelIds[b] === parcelIds[c]) continue;
    mask[a] = 1;
    mask[b] = 1;
    mask[c] = 1;
  }
  return mask;
}

// Both depth and color passes must calculate clip coordinates with identical rounding.
const GLASS_VERTEX_SHADER = `
  attribute float concavity;
  attribute vec4 color;
  attribute float aSubStrength;
  varying vec3 vColor;
  varying float vSubStrength;
  varying vec3 vNormal;
  varying float vConc;

  void main() {
    vNormal = normalMatrix * normal;
    vConc = concavity;
    vColor = color.rgb;
    vSubStrength = aSubStrength;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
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
  varying float vConc;

  void main() {
    vec3 N = normalize(vNormal);
    // Orthographic rays are parallel in view space, including at the frame edges.
    vec3 V = vec3(0.0, 0.0, 1.0);
    float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
    float t = clamp(uGlassOpacity, 0.0, 1.0);
    float fadeOut = smoothstep(0.0, 0.03, t);
    float minA = mix(0.02, 0.22, pow(t, 1.65));
    float maxA = mix(0.26, 0.80, pow(t, 0.75));
    float rimPow = mix(2.85, 1.55, t);
    float sulcK = mix(0.05, 0.22, t);
    float specK = mix(0.14, 0.30, smoothstep(0.0, 0.85, t));
    float sulcusMask = smoothstep(0.42, 0.84, vConc);
    float rimAtten = mix(1.0, 0.32, sulcusMask);
    float fresnel = pow(1.0 - ndotv, rimPow) * rimAtten;

    vec3 L1 = normalize(vec3(-0.35, 0.65, 0.72));
    vec3 L2 = normalize(vec3(0.45, -0.35, 0.65));
    float highlight = pow(max(dot(N, normalize(L1 + V)), 0.0), 36.0)
      + 0.5 * pow(max(dot(N, normalize(L2 + V)), 0.0), 52.0);
    float specular = specK * highlight * rimAtten;
    vec3 col = mix(uBaseColor, uRimColor, fresnel);
    col *= 1.0 - sulcK * sulcusMask;
    col = mix(col, uSpecColor, specular);
    col = mix(col, vColor, vSubStrength * 0.52);
    float alpha = mix(minA, maxA, fresnel) + specular * 0.24 + vSubStrength * 0.18;
    gl_FragColor = vec4(col, fadeOut * clamp(alpha, 0.0, 1.0));
    #include <colorspace_fragment>
  }
`;

function createGlassPasses(geometry, hemi) {
  const glassPrepassMaterial = new THREE.ShaderMaterial({
    vertexShader: GLASS_VERTEX_SHADER,
    fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }',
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
      uBaseColor: { value: new THREE.Color('#c4d5e6') },
      uRimColor: { value: new THREE.Color('#6c85a1') },
      uSpecColor: { value: new THREE.Color('#e2eefb') },
      uGlassOpacity: { value: 0.45 },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    depthFunc: THREE.LessEqualDepth,
    side: THREE.FrontSide,
    // Straight RGB must be weighted by alpha only once when exporting a transparent PNG.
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
  return { glassPrepassMesh, glassShellMesh, glassShaderMaterial };
}

// Keep the full topology for morph normals. Reuse both GPU index buffers across edits.
export function createCorticalMeshes(geometry, material, hemi) {
  const strengths = new Float32Array(geometry.getAttribute('position').count);
  geometry.setAttribute('aSubStrength', new THREE.BufferAttribute(strengths, 1));
  const indices = geometry.index.array;
  const fullIndex = geometry.index;
  const renderIndex = new THREE.BufferAttribute(indices.slice(), 1);
  geometry.setIndex(renderIndex.setUsage(THREE.DynamicDrawUsage));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.userData = { hemi };
  mesh.renderOrder = 2;
  const sigGeometry = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'color']) {
    sigGeometry.setAttribute(name, geometry.getAttribute(name));
  }
  const sigMaterial = material.clone();
  sigMaterial.transparent = false;
  sigMaterial.opacity = 1;
  sigMaterial.depthWrite = true;
  sigMaterial.depthTest = true;
  const sigMesh = new THREE.Mesh(sigGeometry, sigMaterial);
  sigMesh.userData = { hemi };
  sigMesh.renderOrder = 1;
  sigMesh.visible = false;
  const opaque = new THREE.BufferAttribute(new indices.constructor(indices.length), 1);
  sigGeometry.setIndex(opaque.setUsage(THREE.DynamicDrawUsage));
  sigGeometry.setDrawRange(0, 0);
  return { mesh, sigMesh, fullIndex, ...createGlassPasses(geometry, hemi) };
}

function clampValue(value, min, max) {
  if (!Number.isFinite(value)) return min;
  if (value <= min) return min;
  if (value >= max) return max;
  return value;
}

function buildSplitSurface(hemi, base, shading, splitTopology, baseNormals = null) {
  const hasTopology = Boolean(splitTopology);
  const vCount = hasTopology ? splitTopology.vertexCount : base.positions.length / 3;
  const indices = hasTopology ? splitTopology.indices : base.indices;
  const splitLabels = hasTopology ? splitTopology.splitLabels : null;

  const positions = new Float32Array(vCount * 3);
  const normals = new Float32Array(vCount * 3);
  const colors = new Float32Array(vCount * 4);
  const sulc = new Float32Array(vCount);
  const curv = new Float32Array(vCount);
  const ao = new Float32Array(vCount);
  const medialWall = new Float32Array(vCount);
  const subStrength = new Float32Array(vCount);

  const splitTargets = { positions, normals, sulc, curv, ao };

  if (hasTopology) {
    syncSplitGeometryAttributes(
      splitTopology,
      {
        positions: base.positions,
        normals: baseNormals || undefined,
        sulc: shading?.sulc,
        curv: shading?.curv,
        ao: shading?.ao,
      },
      splitTargets
    );
    for (let v = 0; v < vCount; v++) {
      medialWall[v] = splitLabels[v] === 0 ? 1 : 0;
    }
  } else {
    positions.set(base.positions);
    if (baseNormals) normals.set(baseNormals);
    if (shading?.sulc) sulc.set(shading.sulc);
    if (shading?.curv) curv.set(shading.curv);
    if (shading?.ao) ao.set(shading.ao);
  }

  const splitGeo = new THREE.BufferGeometry();
  splitGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  splitGeo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  splitGeo.setAttribute('color', new THREE.BufferAttribute(colors, 4));
  splitGeo.setAttribute('aSulc', new THREE.BufferAttribute(sulc, 1));
  splitGeo.setAttribute('aAo', new THREE.BufferAttribute(ao, 1));
  splitGeo.setAttribute('aMedialWall', new THREE.BufferAttribute(medialWall, 1));
  splitGeo.setAttribute('aSubStrength', new THREE.BufferAttribute(subStrength, 1));

  const fullIndex = new THREE.BufferAttribute(indices, 1);
  const renderIndex = new THREE.BufferAttribute(indices.slice(), 1);
  renderIndex.setUsage(THREE.DynamicDrawUsage);
  splitGeo.setIndex(renderIndex);

  if (!baseNormals) {
    splitGeo.setIndex(fullIndex);
    splitGeo.computeVertexNormals();
    splitGeo.setIndex(renderIndex);
  }

  const pubMaterial = createPublicationCorticalMaterial();
  const pubMesh = new THREE.Mesh(splitGeo, pubMaterial);
  pubMesh.userData = { hemi };
  pubMesh.renderOrder = 2;
  pubMesh.layers.set(1);

  const sigGeo = new THREE.BufferGeometry();
  for (const attrName of ['position', 'normal', 'color', 'aSulc', 'aAo', 'aMedialWall']) {
    sigGeo.setAttribute(attrName, splitGeo.getAttribute(attrName));
  }
  const opaqueIndex = new THREE.BufferAttribute(new indices.constructor(indices.length), 1);
  opaqueIndex.setUsage(THREE.DynamicDrawUsage);
  sigGeo.setIndex(opaqueIndex);
  sigGeo.setDrawRange(0, 0);

  const sigMaterial = pubMaterial.clone();
  const sigMesh = new THREE.Mesh(sigGeo, sigMaterial);
  sigMesh.userData = { hemi };
  sigMesh.renderOrder = 1;
  sigMesh.layers.set(1);
  sigMesh.visible = false;

  const glassPasses = createPublicationGlassPasses(splitGeo, hemi);
  glassPasses.glassPrepassMesh.layers.set(1);
  glassPasses.glassShellMesh.layers.set(1);

  const sigRibbonMat = createContourRibbonMaterial({
    color: '#0f172a',
    opacity: 0.92,
    widthPx: 2.0,
    depthBias: 0.38,
  });
  const sigRibbonMesh = new THREE.Mesh(buildContourRibbonGeometry([]), sigRibbonMat);
  sigRibbonMesh.userData = { hemi };
  sigRibbonMesh.renderOrder = 5;
  sigRibbonMesh.layers.set(1);
  sigRibbonMesh.frustumCulled = false;
  sigRibbonMesh.visible = false;

  const borderRibbonMat = createContourRibbonMaterial({
    color: '#06090f',
    opacity: 0.94,
    widthPx: 2.0,
    depthBias: 0.42,
  });
  const borderRibbonMesh = new THREE.Mesh(buildContourRibbonGeometry([]), borderRibbonMat);
  borderRibbonMesh.userData = { hemi };
  borderRibbonMesh.renderOrder = 4;
  borderRibbonMesh.layers.set(1);
  borderRibbonMesh.frustumCulled = false;
  borderRibbonMesh.visible = false;

  return {
    hemi,
    topology: splitTopology,
    geometry: splitGeo,
    fullIndex,
    indices,
    splitLabels,
    medialWall,
    splitTargets,
    sigMask: new Uint8Array(vCount),
    sigByLabel: new Set(),
    pubMaterial,
    pubMesh,
    sigMesh,
    ...glassPasses,
    sigRibbonMat,
    sigRibbonMesh,
    borderRibbonMat,
    borderRibbonMesh,
    borderRibbonDirty: true,
    hasBorderRibbon: false,
    hasSigRibbon: false,
    wantBorders: false,
    glass: false,
  };
}

function sampleSplitScalar(arr, v, topology) {
  if (!arr) return NaN;
  if (!topology || v < topology.origVertexCount) {
    return v < arr.length ? arr[v] : NaN;
  }
  const a = topology.srcA[v];
  const b = topology.srcB[v];
  const c = topology.srcC[v];
  const wa = topology.wA[v];
  const wb = topology.wB[v];
  const wc = 1 - wa - wb;

  let sum = 0;
  let weightSum = 0;
  if (wa > 1e-6 && a < arr.length && Number.isFinite(arr[a])) {
    sum += wa * arr[a];
    weightSum += wa;
  }
  if (wb > 1e-6 && b < arr.length && Number.isFinite(arr[b])) {
    sum += wb * arr[b];
    weightSum += wb;
  }
  if (wc > 1e-6 && c < arr.length && Number.isFinite(arr[c])) {
    sum += wc * arr[c];
    weightSum += wc;
  }
  return weightSum > 1e-6 ? sum / weightSum : NaN;
}

function updateSplitGlassPasses(ss, glass, opacity) {
  const { geometry, sigMesh, indices, sigMask } = ss;
  const hullIndex = geometry.index;
  const wasGlass = ss.glass;
  ss.glass = glass;
  if (!glass) {
    if (wasGlass) {
      hullIndex.array.set(indices);
      hullIndex.needsUpdate = true;
    }
    geometry.setDrawRange(0, indices.length);
    sigMesh.geometry.setDrawRange(0, 0);
    return;
  }

  ss.glassShaderMaterial.uniforms.uGlassOpacity.value = opacity;
  const opaque = sigMesh.geometry.index;
  let opaqueCount = 0;
  let hullCount = 0;
  for (let face = 0; face < indices.length; face += 3) {
    const a = indices[face];
    const b = indices[face + 1];
    const c = indices[face + 2];
    const significant = sigMask[a] || sigMask[b] || sigMask[c];
    const target = significant ? opaque : hullIndex;
    const offset = significant ? opaqueCount : hullCount;
    target.array[offset] = a;
    target.array[offset + 1] = b;
    target.array[offset + 2] = c;
    if (significant) opaqueCount += 3;
    else hullCount += 3;
  }
  opaque.needsUpdate = true;
  hullIndex.needsUpdate = true;
  geometry.setDrawRange(0, hullCount);
  sigMesh.geometry.setDrawRange(0, opaqueCount);
}

function rebuildSplitBorderRibbon(ss) {
  if (!ss?.topology) {
    ss.hasBorderRibbon = false;
    ss.borderRibbonDirty = false;
    return;
  }
  const splitPos = ss.geometry.getAttribute('position').array;
  const splitNorm = ss.geometry.getAttribute('normal').array;
  const borderChains = extractParcelBoundaryChains(
    ss.topology,
    splitPos,
    splitNorm,
    (la, lb) => la !== lb && (la > 0 || lb > 0)
  );
  ss.borderRibbonMesh.geometry.dispose();
  const nextGeo = buildContourRibbonGeometry(borderChains);
  ss.borderRibbonMesh.geometry = nextGeo;
  ss.hasBorderRibbon = Boolean(nextGeo.index && nextGeo.index.count > 0);
  ss.borderRibbonDirty = false;
}

function buildSplitFlatmapSeamSvg(
  topology,
  positions3D,
  flatNormals,
  halfW,
  halfH,
  boxMm,
  predicate,
  mode,
  { stroke = '#1e293b', strokeWidth = 0.16, opacity = 0.42, isCutSeam = false } = {}
) {
  if (!topology || !positions3D || !boxMm || halfW <= 0 || halfH <= 0) return '';
  const chains = extractParcelBoundaryChains(topology, positions3D, flatNormals, predicate);
  if (!chains.length) return '';

  const maxJumpX = isCutSeam ? Infinity : halfW * (mode === 'mollweide' ? 0.64 : 0.48);
  const maxJumpY = isCutSeam ? Infinity : halfH * (mode === 'mollweide' ? 0.70 : 0.48);
  const invSpanX = 1 / (2 * halfW);
  const invSpanY = 1 / (2 * halfH);
  const projectX = px => boxMm.x + (px + halfW) * invSpanX * boxMm.w;
  const projectY = py => boxMm.y + (halfH - py) * invSpanY * boxMm.h;

  const pathParts = [];
  for (let c = 0; c < chains.length; c++) {
    const chain = chains[c];
    const pts = chain.positions;
    const count = Math.floor(pts.length / 3);
    if (count < 2) continue;

    let brokeChain = false;
    let subPath = '';
    let subCount = 0;

    for (let i = 0; i < count; i++) {
      const px = pts[i * 3];
      const py = pts[i * 3 + 1];
      if (i > 0) {
        const prevX = pts[(i - 1) * 3];
        const prevY = pts[(i - 1) * 3 + 1];
        if (Math.abs(px - prevX) > maxJumpX || Math.abs(py - prevY) > maxJumpY) {
          if (subCount >= 2) pathParts.push(subPath);
          subPath = `M${projectX(px).toFixed(2)} ${projectY(py).toFixed(2)}`;
          subCount = 1;
          brokeChain = true;
          continue;
        }
      }
      if (subCount === 0) {
        subPath = `M${projectX(px).toFixed(2)} ${projectY(py).toFixed(2)}`;
      } else {
        subPath += `L${projectX(px).toFixed(2)} ${projectY(py).toFixed(2)}`;
      }
      subCount++;
    }

    if (subCount >= 2) {
      if (chain.closed && !brokeChain) {
        const lastX = pts[(count - 1) * 3];
        const lastY = pts[(count - 1) * 3 + 1];
        if (
          Math.abs(pts[0] - lastX) <= maxJumpX &&
          Math.abs(pts[1] - lastY) <= maxJumpY
        ) {
          subPath += 'Z';
        }
      }
      pathParts.push(subPath);
    }
  }

  if (!pathParts.length) return '';
  return `<path d="${pathParts.join('')}" fill="none" stroke="${stroke}" ` +
    `stroke-width="${strokeWidth}" stroke-opacity="${opacity}" ` +
    'stroke-linecap="round" stroke-linejoin="round"/>';
}

function setSurfaceVisibility(bundle, visible, contoursOn) {
  const glass = Boolean(bundle.glass);
  bundle.mesh.visible = visible && !glass;
  bundle.sigMesh.visible = visible && glass && bundle.sigMesh.geometry.drawRange.count > 0;
  if (bundle.glassShellMesh) {
    bundle.glassPrepassMesh.visible = visible && glass;
    bundle.glassShellMesh.visible = visible && glass;
  }
  bundle.contour.visible = Boolean(visible && contoursOn &&
    bundle.contour.geometry.getAttribute('position').count > 0);

  const ss = bundle.splitSurface;
  if (ss) {
    const ssGlass = Boolean(ss.glass);
    ss.pubMesh.visible = visible && !ssGlass;
    ss.sigMesh.visible = visible && ssGlass && ss.sigMesh.geometry.drawRange.count > 0;
    ss.glassPrepassMesh.visible = visible && ssGlass;
    ss.glassShellMesh.visible = visible && ssGlass;
    ss.sigRibbonMesh.visible = Boolean(visible && contoursOn && ss.hasSigRibbon);
    ss.borderRibbonMesh.visible = Boolean(
      visible && !ssGlass && ss.wantBorders && ss.hasBorderRibbon
    );
  }
}

function updateGlassPasses(bundle, glass, opacity) {
  const { geometry, sigMesh, indices, sigMask } = bundle;
  const hullIndex = geometry.index;
  const wasGlass = bundle.glass;
  bundle.glass = glass;
  bundle.contour.renderOrder = glass ? 2 : 3;
  if (!glass) {
    if (wasGlass) {
      hullIndex.array.set(indices);
      hullIndex.needsUpdate = true;
    }
    geometry.setDrawRange(0, indices.length);
    return;
  }

  bundle.glassShaderMaterial.uniforms.uGlassOpacity.value = opacity;
  const opaque = sigMesh.geometry.index;
  let opaqueCount = 0;
  let hullCount = 0;
  for (let face = 0; face < indices.length; face += 3) {
    const a = indices[face];
    const b = indices[face + 1];
    const c = indices[face + 2];
    const significant = sigMask[a] || sigMask[b] || sigMask[c];
    const target = significant ? opaque : hullIndex;
    const offset = significant ? opaqueCount : hullCount;
    target.array[offset] = a;
    target.array[offset + 1] = b;
    target.array[offset + 2] = c;
    if (significant) opaqueCount += 3;
    else hullCount += 3;
  }
  opaque.needsUpdate = true;
  hullIndex.needsUpdate = true;
  geometry.setDrawRange(0, hullCount);
  sigMesh.geometry.setDrawRange(0, opaqueCount);
  sigMesh.material.roughness = bundle.material.roughness;
  sigMesh.material.metalness = bundle.material.metalness;
}

function resolveHitSurface(bundle) {
  const ss = bundle.splitSurface;
  if (ss?.pubMesh && ss.indices && ss.geometry) {
    return {
      geometry: ss.geometry,
      mesh: ss.pubMesh,
      indices: ss.indices,
      fullIndex: ss.fullIndex,
      splitSurface: ss,
    };
  }
  return {
    geometry: bundle.geometry,
    mesh: bundle.mesh,
    indices: bundle.indices,
    fullIndex: bundle.fullIndex,
    splitSurface: null,
  };
}

// Hidden parcels may require hundreds of rays. Bin triangles by projected bounds,
// then let Three.js test the exact triangles under each ray on the rendered surface.
function buildRaycastGrid(template, camera, spec) {
  const size = 32;
  const tile = value => Math.max(0, Math.min(size - 1, Math.floor((value + 1) * size / 2)));
  const grids = [];
  for (const side of ['left', 'right']) {
    if (spec.hemi !== 'both' && spec.hemi !== side) continue;
    const { geometry, mesh, indices, splitSurface } = resolveHitSurface(template[side]);
    const positions = geometry.attributes.position;
    const tilesX = new Uint8Array(positions.count);
    const tilesY = new Uint8Array(positions.count);
    const point = new THREE.Vector3();
    const matrix = new THREE.Matrix4().multiplyMatrices(
      camera.projectionMatrix, camera.matrixWorldInverse
    ).multiply(mesh.matrixWorld);
    for (let index = 0; index < positions.count; index++) {
      point.fromBufferAttribute(positions, index).applyMatrix4(matrix);
      tilesX[index] = tile(point.x);
      tilesY[index] = tile(point.y);
    }
    const buckets = Array.from({ length: size * size }, () => []);
    for (let face = 0; face < indices.length; face += 3) {
      const a = indices[face];
      const b = indices[face + 1];
      const c = indices[face + 2];
      const maxX = Math.max(tilesX[a], tilesX[b], tilesX[c]);
      const maxY = Math.max(tilesY[a], tilesY[b], tilesY[c]);
      for (let y = Math.min(tilesY[a], tilesY[b], tilesY[c]); y <= maxY; y++) {
        for (let x = Math.min(tilesX[a], tilesX[b], tilesX[c]); x <= maxX; x++) {
          buckets[y * size + x].push(a, b, c);
        }
      }
    }
    const subset = new THREE.BufferGeometry();
    subset.setAttribute('position', positions);
    const target = new THREE.Mesh(subset, mesh.material);
    target.userData.hemi = side;
    target.userData.isSplitPick = Boolean(splitSurface);
    target.matrixAutoUpdate = false;
    target.matrix.copy(mesh.matrixWorld);
    target.updateMatrixWorld(true);
    grids.push({ target, buckets });
  }
  return ndc => {
    const key = tile(ndc.y) * size + tile(ndc.x);
    return grids.map(({ target, buckets }) => {
      if (Array.isArray(buckets[key])) {
        buckets[key] = new THREE.Uint32BufferAttribute(buckets[key], 1);
      }
      target.geometry.setIndex(buckets[key]);
      return target;
    });
  };
}

function cameraBasis(spec) {
  const direction = new THREE.Vector3(...spec.dir).normalize();
  const upVec = new THREE.Vector3(...spec.up).normalize();
  if (Math.abs(direction.dot(upVec)) > 0.98) {
    upVec.set(0, 1, 0);
    if (Math.abs(direction.y) > 0.98) upVec.set(1, 0, 0);
  }
  const forward = direction.clone().negate();
  const rightVec = new THREE.Vector3().crossVectors(forward, upVec).normalize();
  upVec.crossVectors(rightVec, forward).normalize();
  return { direction, rightVec, upVec };
}

// Pad the shorter axis instead of stretching the image. The 4 m cap accommodates
// even the diagonal of the accepted ±1000 mm cube, including node radii.
export function boundedViewSpans(spanU, spanV) {
  const width = Math.min(4000, Math.max(0.001, spanU));
  const height = Math.min(4000, Math.max(0.001, spanV));
  return { spanU: Math.max(width, height / 10), spanV: Math.max(height, width / 10) };
}

function projectedBounds(template, spec, nodes) {
  const { direction, rightVec, upVec } = cameraBasis(spec);
  const bounds = new THREE.Box3();
  const point = new THREE.Vector3();
  const projected = new THREE.Vector3();
  const project = () => projected.set(point.dot(rightVec), point.dot(upVec), point.dot(direction));
  for (const side of ['left', 'right']) {
    if (spec.hemi !== 'both' && spec.hemi !== side) continue;
    const positions = template[side].geometry.getAttribute('position');
    for (let index = 0; index < positions.count; index++) {
      point.fromBufferAttribute(positions, index);
      bounds.expandByPoint(project());
    }
  }
  for (const node of nodes) {
    const radius = node.radius ?? node.nodeRadius ?? 0;
    point.set(node.x, node.y, node.z);
    bounds.expandByPoint(project().addScalar(radius));
    bounds.expandByPoint(projected.addScalar(-2 * radius));
  }

  // One world-space margin for the entire template preserves scale between hemispheres.
  const left = template.left.bounds;
  const right = template.right.bounds;
  const spans = [0, 1, 2].map(axis =>
    Math.max(left.max[axis], right.max[axis]) - Math.min(left.min[axis], right.min[axis])
  );
  const margin = 0.02 * Math.max(1, ...spans.filter(Number.isFinite));
  const mid = bounds.getCenter(new THREE.Vector3());
  const center = rightVec.clone().multiplyScalar(mid.x)
    .addScaledVector(upVec, mid.y)
    .addScaledVector(direction, mid.z);
  const size = bounds.getSize(new THREE.Vector3());
  const { spanU, spanV } = boundedViewSpans(size.x + 2 * margin, size.y + 2 * margin);
  const aspect = spanU / Math.max(1e-3, spanV);
  return { center, spanU, spanV, aspect, depth: size.z, direction, rightVec, upVec };
}

function simulatedColor(hex, mode) {
  const rgb = new THREE.Color(hex).convertLinearToSRGB();
  const [r, g, b] = applyCvdRgb(rgb.r, rgb.g, rgb.b, mode);
  return new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
}

function prepareNodes(nodes, settings, mode) {
  return nodes.map(node => {
    const hex = settings.nodeColorMode === 'uniform'
      ? settings.nodeColor
      : getModuleColor(node.module);
    const radius = settings.nodeScale * Math.min(10, Math.max(1, node.size ?? 1));
    return { ...node, radius, color: simulatedColor(hex, mode) };
  });
}

function buildNodeInstances(geometry, nodes) {
  const material = new THREE.MeshPhysicalMaterial({
    roughness: 0.24,
    metalness: 0.04,
    clearcoat: 0.68,
    clearcoatRoughness: 0.16,
  });
  const spheres = new THREE.InstancedMesh(geometry, material, nodes.length);
  spheres.layers.enable(1);
  spheres.renderOrder = 2;
  const matrix = new THREE.Matrix4();
  nodes.forEach(({ x, y, z, radius, color }, index) => {
    matrix.makeScale(radius, radius, radius).setPosition(x, y, z);
    spheres.setMatrixAt(index, matrix);
    spheres.setColorAt(index, color);
  });
  return spheres;
}

const DASH_LENGTH = 3.2;
const DASH_GAP = 2.2;

function segmentCount(edge, positions, settings) {
  const length = positions[edge.i].distanceTo(positions[edge.j]);
  if (!Number.isFinite(length) || length < 1e-6) return 0;
  if (edge.weight > 0 || !settings.edgeDashedNeg) return 1;
  // Bound work on malformed coordinates far outside MNI space.
  return Math.min(128, Math.ceil(length / (DASH_LENGTH + DASH_GAP)));
}

function buildEdgeInstances(geometry, edges, nodes, settings, mode) {
  const positions = nodes.map(node => new THREE.Vector3(node.x, node.y, node.z));
  const counts = edges.map(edge => segmentCount(edge, positions, settings));
  let count = counts.reduce((sum, value) => sum + value, 0);
  const dashedFallback = count > MAX_EDGE_INSTANCES;
  if (dashedFallback) {
    count = 0;
    for (let index = 0; index < counts.length; index++) {
      if (!counts[index]) continue;
      counts[index] = 1;
      count++;
    }
  }
  const material = new THREE.MeshPhysicalMaterial({
    roughness: 0.30,
    metalness: 0.04,
    clearcoat: 0.42,
    clearcoatRoughness: 0.22,
  });
  const cylinders = new THREE.InstancedMesh(geometry, material, count);
  cylinders.layers.enable(1);
  cylinders.renderOrder = 1;
  const positive = simulatedColor(settings.posColor, mode);
  const negative = settings.edgeColorMode === 'uniform'
    ? positive
    : simulatedColor(settings.negColor, mode);
  const matrix = new THREE.Matrix4();
  const axis = new THREE.Vector3(0, 1, 0);
  const direction = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const center = new THREE.Vector3();
  const scale = new THREE.Vector3();
  let instance = 0;
  edges.forEach(({ i, j, weight }, index) => {
    const segments = counts[index];
    if (!segments) return;
    const start = positions[i];
    direction.subVectors(positions[j], start);
    const length = direction.length();
    direction.normalize();
    rotation.setFromUnitVectors(axis, direction);
    const radius = settings.edgeThickness * (0.32 + 0.66 * Math.min(1, Math.abs(weight)));
    const segmentLength = (length - (segments - 1) * DASH_GAP) / segments;
    scale.set(radius, segmentLength, radius);
    for (let segment = 0; segment < segments; segment++) {
      const distance = segment * (segmentLength + DASH_GAP) + segmentLength / 2;
      center.copy(start).addScaledVector(direction, distance);
      cylinders.setMatrixAt(instance, matrix.compose(center, rotation, scale));
      cylinders.setColorAt(instance, weight < 0 ? negative : positive);
      instance++;
    }
  });
  return { cylinders, dashedFallback };
}

export class StudioBrainRenderer {
  constructor({ surfaceBaseUrl = '../surface/' } = {}) {
    this.surfaceBaseUrl = surfaceBaseUrl;
    this.manifest = null;
    this.templates = new Map();
    this.pendingTemplates = new Map();
    this.activeTemplateId = null;
    this.activeData = null;
    this.currentInflation = 0.42;
    this._contoursOn = true;

    this.scene = new THREE.Scene();
    this.connectomeGroup = new THREE.Group();
    this.connectomeGroup.visible = false;
    this.connectomeGroup.layers.enable(1);
    this.scene.add(this.connectomeGroup);
    this.connectomeData = null;
    this.connectomeSettings = null;
    this._unitSphereGeo = new THREE.SphereGeometry(1, 32, 24);
    this._unitCylinderGeo = new THREE.CylinderGeometry(1, 1, 1, 20);
    this._connectomeViews = new Map();
    this._viewFrustums = new Map();
    this.camera = new THREE.OrthographicCamera(-90, 90, 75, -75, 1, 1000);
    this.raycaster = new THREE.Raycaster();

    this.hemiLight = new THREE.HemisphereLight(0xffffff, 0xcad2dc, 0.92);
    this.keyLight = new THREE.DirectionalLight(0xffffff, 0.92);
    this.fillLight = new THREE.DirectionalLight(0xeef4ff, 0.56);
    this.rimLight = new THREE.DirectionalLight(0xffffff, 0.24);
    this.hemiLight.layers.enable(1);
    this.keyLight.layers.enable(1);
    this.fillLight.layers.enable(1);
    this.rimLight.layers.enable(1);
    this.scene.add(this.hemiLight, this.keyLight, this.fillLight, this.rimLight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setClearColor(0x000000, 0);

    this._ssaa = createSsaaDownsampler();
    this._flatPubMaterial = createPublicationFlatmapMaterial();
    this._activeRecipe = null;

    this.hemiMeshes = { left: null, right: null };
    this.contourLines = { left: null, right: null };
    this.contourMaterial = new THREE.LineBasicMaterial({
      color: 0x0f172a,
      transparent: true,
      opacity: 0.92,
      depthTest: true,
      depthWrite: false,
    });

    this._flatScene = new THREE.Scene();
    this._flatCamera = new THREE.OrthographicCamera(-80, 80, 60, -60, 0.1, 200);
    this._flatCamera.position.set(0, 0, 50);
    this._flatCamera.lookAt(0, 0, 0);
    this._flatMaterial = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
    });
  }

  async fetchBytes(relPath) {
    const url = new URL(relPath, new URL(this.surfaceBaseUrl, window.location.href)).href;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`无法加载表面资源 ${relPath} (HTTP ${res.status})`);
    return new Uint8Array(await res.arrayBuffer());
  }

  async ensureManifest() {
    if (this.manifest) return this.manifest;
    const url = new URL('manifest.json', new URL(this.surfaceBaseUrl, window.location.href)).href;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`无法加载表面清单 manifest.json (HTTP ${res.status})`);
    this.manifest = await res.json();
    return this.manifest;
  }

  async loadTemplate(templateId = 'fsLR32k', { activate = true } = {}) {
    if (this.templates.has(templateId)) {
      if (activate) {
        this.activateTemplate(templateId);
      }
      return this.templates.get(templateId);
    }

    if (!this.pendingTemplates.has(templateId)) {
      const loadPromise = this._fetchAndBuildTemplate(templateId).finally(() => {
        this.pendingTemplates.delete(templateId);
      });
      this.pendingTemplates.set(templateId, loadPromise);
    }

    const bundle = await this.pendingTemplates.get(templateId);
    if (activate) {
      this.activateTemplate(bundle.id);
    }
    return bundle;
  }

  async _fetchAndBuildTemplate(templateId) {
    const manifest = await this.ensureManifest();
    const meta = manifest.templates.find(t => t.id === templateId) || manifest.templates[0];
    if (!meta) throw new Error('未找到可用的皮层表面模板。');

    const [
      lhBaseBytes,
      rhBaseBytes,
      lhInflBytes,
      rhInflBytes,
      lhVeryInflBytes,
      rhVeryInflBytes,
      lhFlatBytes,
      rhFlatBytes,
      lhLabelBytes,
      rhLabelBytes,
    ] = await Promise.all([
      this.fetchBytes(meta.hemispheres.left.file),
      this.fetchBytes(meta.hemispheres.right.file),
      meta.optionalShapes?.inflated?.left
        ? this.fetchBytes(meta.optionalShapes.inflated.left.file)
        : Promise.resolve(null),
      meta.optionalShapes?.inflated?.right
        ? this.fetchBytes(meta.optionalShapes.inflated.right.file)
        : Promise.resolve(null),
      meta.optionalShapes?.very_inflated?.left
        ? this.fetchBytes(meta.optionalShapes.very_inflated.left.file)
        : Promise.resolve(null),
      meta.optionalShapes?.very_inflated?.right
        ? this.fetchBytes(meta.optionalShapes.very_inflated.right.file)
        : Promise.resolve(null),
      meta.optionalShapes?.flat?.left
        ? this.fetchBytes(meta.optionalShapes.flat.left.file)
        : Promise.resolve(null),
      meta.optionalShapes?.flat?.right
        ? this.fetchBytes(meta.optionalShapes.flat.right.file)
        : Promise.resolve(null),
      meta.demoLabels?.left
        ? this.fetchBytes(meta.demoLabels.left.file)
        : Promise.resolve(null),
      meta.demoLabels?.right
        ? this.fetchBytes(meta.demoLabels.right.file)
        : Promise.resolve(null),
    ]);

    const lhBase = decodeSurfaceTemplate(lhBaseBytes);
    const rhBase = decodeSurfaceTemplate(rhBaseBytes);
    const lhInfl = lhInflBytes ? decodeSurfaceTemplate(lhInflBytes) : lhBase;
    const rhInfl = rhInflBytes ? decodeSurfaceTemplate(rhInflBytes) : rhBase;
    const lhVeryInfl = lhVeryInflBytes ? decodeSurfaceTemplate(lhVeryInflBytes) : null;
    const rhVeryInfl = rhVeryInflBytes ? decodeSurfaceTemplate(rhVeryInflBytes) : null;
    const lhFlat = lhFlatBytes ? decodeSurfaceTemplate(lhFlatBytes) : null;
    const rhFlat = rhFlatBytes ? decodeSurfaceTemplate(rhFlatBytes) : null;

    const lhConcavity = meshConcavity(lhBase.positions, lhBase.indices);
    const rhConcavity = meshConcavity(rhBase.positions, rhBase.indices);
    const lhShading = computeCorticalShadingFields(lhBase.positions, lhBase.indices);
    const rhShading = computeCorticalShadingFields(rhBase.positions, rhBase.indices);

    const labelMap = { left: null, right: null };
    const regions = [];

    if (lhLabelBytes) {
      const parsedL = await parseSurfaceLabelFile(lhLabelBytes, {
        name: meta.demoLabels.left.file,
        hemisphere: 'left',
      });
      const mapL = parsedL.maps[0];
      const valsL = mapL.hemispheres.left || mapL.unassigned;
      labelMap.left = valsL;
      const seenL = new Set();
      for (let i = 0; i < valsL.length; i++) {
        const id = valsL[i];
        if (id > 0 && !seenL.has(id)) {
          seenL.add(id);
          const info = mapL.labels.get(id);
          regions.push({
            id,
            hemisphere: 'left',
            sourceName: info?.name || `LH_Parcel_${id}`,
            name: info?.name || `LH_Parcel_${id}`,
          });
        }
      }
    }

    if (rhLabelBytes) {
      const parsedR = await parseSurfaceLabelFile(rhLabelBytes, {
        name: meta.demoLabels.right.file,
        hemisphere: 'right',
      });
      const mapR = parsedR.maps[0];
      const valsR = mapR.hemispheres.right || mapR.unassigned;
      labelMap.right = valsR;
      const seenR = new Set();
      for (let i = 0; i < valsR.length; i++) {
        const id = valsR[i];
        if (id > 0 && !seenR.has(id)) {
          seenR.add(id);
          const info = mapR.labels.get(id);
          regions.push({
            id,
            hemisphere: 'right',
            sourceName: info?.name || `RH_Parcel_${id}`,
            name: info?.name || `RH_Parcel_${id}`,
          });
        }
      }
    }

    regions.sort((a, b) => a.id - b.id);

    const buildHemiBundle = (
      hemi, base, infl, veryInfl, flatMesh, concavityBytes, shading, parcelIds
    ) => {
      const vCount = base.positions.length / 3;
      const morphed = new Float32Array(base.positions);
      const concavityFloat = new Float32Array(vCount);
      for (let i = 0; i < vCount; i++) {
        concavityFloat[i] = concavityBytes[i] / 255;
      }
      const colors = new Float32Array(vCount * 4);
      colors.fill(0.9);

      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(morphed, 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4));
      geometry.setAttribute('concavity', new THREE.BufferAttribute(concavityFloat, 1));
      geometry.setIndex(new THREE.BufferAttribute(base.indices, 1));
      geometry.computeVertexNormals();

      const material = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.78,
        metalness: 0.02,
        side: THREE.FrontSide,
      });

      const meshes = createCorticalMeshes(geometry, material, hemi);

      const contourGeo = new THREE.BufferGeometry();
      contourGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3));
      const contour = new THREE.LineSegments(contourGeo, this.contourMaterial);
      contour.visible = false;
      contour.renderOrder = 3;

      const hasMatchingParcels = Boolean(
        parcelIds && infl?.positions && parcelIds.length * 3 === infl.positions.length
      );
      const splitTopology = hasMatchingParcels
        ? buildParcelSplitTopology(base.indices, parcelIds, infl.positions)
        : null;
      const baseNormals = geometry.getAttribute('normal').array;
      const splitSurface = buildSplitSurface(hemi, base, shading, splitTopology, baseNormals);

      return {
        hemi,
        basePositions: base.positions,
        inflPositions: infl.positions,
        veryInflPositions: veryInfl?.positions || null,
        flatPositions: flatMesh?.positions || null,
        flatIndices: flatMesh?.indices || null,
        indices: base.indices,
        parcelIds,
        shading,
        concavity: concavityFloat.slice(),
        splitSurface,
        geometry,
        material,
        ...meshes,
        contour,
        sigMask: new Uint8Array(vCount),
        bounds: null,
      };
    };

    const bundle = {
      id: meta.id,
      name: meta.name,
      shape: meta.shape || 'midthickness',
      hasVeryInflated: Boolean(lhVeryInfl && rhVeryInfl),
      hasCutSeamFlatmap: Boolean(lhFlat && rhFlat),
      regions,
      left: buildHemiBundle(
        'left', lhBase, lhInfl, lhVeryInfl, lhFlat, lhConcavity, lhShading, labelMap.left
      ),
      right: buildHemiBundle(
        'right', rhBase, rhInfl, rhVeryInfl, rhFlat, rhConcavity, rhShading, labelMap.right
      ),
    };

    this.templates.set(meta.id, bundle);
    return bundle;
  }

  activateTemplate(templateId, inflation = this.currentInflation) {
    if (!this.templates.has(templateId)) throw new Error('模板尚未加载。');
    this._activateTemplate(templateId);
    this.applyMorph(inflation, this.currentBrainStyle);
  }

  _activateTemplate(templateId) {
    if (this.activeTemplateId === templateId) return;
    const prevTpl = this.getActiveTemplate();
    for (const side of ['left', 'right']) {
      const previous = prevTpl?.[side];
      if (previous) {
        this.scene.remove(previous.sigMesh, previous.glassPrepassMesh, previous.glassShellMesh);
        const prevSplit = previous.splitSurface;
        if (prevSplit) {
          this.scene.remove(
            prevSplit.pubMesh,
            prevSplit.sigMesh,
            prevSplit.glassPrepassMesh,
            prevSplit.glassShellMesh,
            prevSplit.sigRibbonMesh,
            prevSplit.borderRibbonMesh
          );
        }
      }
      if (this.hemiMeshes[side]) this.scene.remove(this.hemiMeshes[side]);
      if (this.contourLines[side]) this.scene.remove(this.contourLines[side]);
    }
    const tpl = this.templates.get(templateId);
    this.activeTemplateId = templateId;
    for (const side of ['left', 'right']) {
      this.hemiMeshes[side] = tpl[side].mesh;
      this.contourLines[side] = tpl[side].contour;
      this.scene.add(tpl[side].mesh, tpl[side].sigMesh);
      this.scene.add(tpl[side].glassPrepassMesh, tpl[side].glassShellMesh);
      this.scene.add(tpl[side].contour);
      const nextSplit = tpl[side].splitSurface;
      if (nextSplit) {
        this.scene.add(
          nextSplit.pubMesh,
          nextSplit.sigMesh,
          nextSplit.glassPrepassMesh,
          nextSplit.glassShellMesh,
          nextSplit.sigRibbonMesh,
          nextSplit.borderRibbonMesh
        );
      }
    }
  }

  getActiveTemplate() {
    return this.templates.get(this.activeTemplateId) || null;
  }

  hasCutSeamFlatmap() {
    const tpl = this.getActiveTemplate();
    return Boolean(tpl?.left?.flatPositions && tpl?.left?.flatIndices &&
      tpl?.right?.flatPositions && tpl?.right?.flatIndices);
  }

  /**
   * Apply vertex morphing between base (0) and inflated / HCP very_inflated (1),
   * enforcing dynamic midline clearance so hemispheres never intersect in dorsal/ventral views.
   */
  applyMorph(inflation, brainStyle = 'semi_inflated') {
    const tpl = this.getActiveTemplate();
    if (!tpl) return;
    const t = Math.max(0, Math.min(1, Number(inflation) || 0));
    this.currentInflation = t;

    this.currentBrainStyle = brainStyle;
    this.raycastGrid = null;
    this._viewFrustums?.clear();
    const sources = {
      left: morphSource(tpl.left, brainStyle),
      right: morphSource(tpl.right, brainStyle),
    };
    const targets = {
      left: brainStyle === 'very_inflated' && tpl.left.veryInflPositions
        ? tpl.left.veryInflPositions
        : tpl.left.inflPositions,
      right: brainStyle === 'very_inflated' && tpl.right.veryInflPositions
        ? tpl.right.veryInflPositions
        : tpl.right.inflPositions,
    };
    let leftRawMaxX = -Infinity;
    let rightRawMinX = Infinity;
    for (let i = 0; i < sources.left.length; i += 3) {
      const x = sources.left[i] + (targets.left[i] - sources.left[i]) * t;
      if (x > leftRawMaxX) leftRawMaxX = x;
    }
    for (let i = 0; i < sources.right.length; i += 3) {
      const x = sources.right[i] + (targets.right[i] - sources.right[i]) * t;
      if (x < rightRawMinX) rightRawMinX = x;
    }

    const { leftShift, rightShift } = computeMidlineSeparationShifts(leftRawMaxX, rightRawMinX, 2.5);

    for (const side of ['left', 'right']) {
      const h = tpl[side];
      const pos = h.geometry.getAttribute('position').array;
      const base = sources[side];
      const isEnvelope = brainStyle === 'brainnet_smooth';
      if (isEnvelope && h.shading) {
        h.smoothedShading ??= computeCorticalShadingFields(base, h.indices);
      }
      if (isEnvelope && h.concavity) {
        // Match the normalized float attribute used by the anatomical mesh.
        h.smoothedConcavity ??= Float32Array.from(
          meshConcavity(base, h.indices), value => value / 255
        );
      }
      const activeShading = isEnvelope && h.smoothedShading ? h.smoothedShading : h.shading;
      const activeConcavity = isEnvelope && h.smoothedConcavity
        ? h.smoothedConcavity
        : h.concavity;
      const concavityAttr = h.geometry.getAttribute('concavity');
      if (activeConcavity && concavityAttr && h._activeConcavityRef !== activeConcavity) {
        concavityAttr.array.set(activeConcavity);
        concavityAttr.needsUpdate = true;
        h._activeConcavityRef = activeConcavity;
      }

      const infl = targets[side];
      const xShift = side === 'left' ? leftShift : rightShift;

      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;

      for (let i = 0; i < pos.length; i += 3) {
        const x = base[i] + (infl[i] - base[i]) * t + xShift;
        const y = base[i + 1] + (infl[i + 1] - base[i + 1]) * t;
        const z = base[i + 2] + (infl[i + 2] - base[i + 2]) * t;
        pos[i] = x;
        pos[i + 1] = y;
        pos[i + 2] = z;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
      h.geometry.getAttribute('position').needsUpdate = true;
      const renderIndex = h.geometry.index;
      h.geometry.setIndex(h.fullIndex);
      h.geometry.computeVertexNormals();
      h.geometry.setIndex(renderIndex);
      h.sigMesh.geometry.boundingSphere = null;
      h.geometry.computeBoundingSphere();

      if (h.splitSurface) {
        const ss = h.splitSurface;
        const norm = h.geometry.getAttribute('normal').array;
        const splitPosAttr = ss.geometry.getAttribute('position');
        const splitNormAttr = ss.geometry.getAttribute('normal');
        const splitSulcAttr = ss.geometry.getAttribute('aSulc');
        const splitAoAttr = ss.geometry.getAttribute('aAo');

        if (ss.topology) {
          syncSplitGeometryAttributes(
            ss.topology,
            {
              positions: pos,
              normals: norm,
              sulc: activeShading?.sulc,
              curv: activeShading?.curv,
              ao: activeShading?.ao,
            },
            ss.splitTargets
          );
        } else {
          splitPosAttr.array.set(pos);
          splitNormAttr.array.set(norm);
          if (activeShading?.sulc) splitSulcAttr.array.set(activeShading.sulc);
          if (activeShading?.ao) splitAoAttr.array.set(activeShading.ao);
        }

        splitPosAttr.needsUpdate = true;
        splitNormAttr.needsUpdate = true;
        splitSulcAttr.needsUpdate = true;
        splitAoAttr.needsUpdate = true;
        ss.sigMesh.geometry.boundingSphere = null;
        ss.geometry.computeBoundingSphere();
        ss.borderRibbonDirty = true;
      }

      h.bounds = {
        min: [minX, minY, minZ],
        max: [maxX, maxY, maxZ],
        center: [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5],
        spanY: maxY - minY,
        spanZ: maxZ - minZ,
        spanX: maxX - minX,
      };
    }
  }

  /**
   * Paint vertex colors and rebuild smooth significance contour lines from parcel or vertex data.
   */
  applyOverlayAndStyle(overlayData, recipe) {
    const tpl = this.getActiveTemplate();
    if (!tpl) return;
    const style = recipe.brainStyle ?? 'semi_inflated';
    const inflation = recipe.inflation ?? this.currentInflation;
    if (!tpl.left.bounds || !tpl.right.bounds || this.currentBrainStyle !== style ||
        this.currentInflation !== inflation) {
      this.applyMorph(inflation, style);
    }
    this._activeRecipe = recipe;
    this.activeData = overlayData;
    if (recipe.showSurfaceOverlay === false) overlayData = null;
    this._contoursOn = Boolean(recipe.contourEnabled && recipe.showSurfaceOverlay !== false);
    const glass = style === 'glass_brain' || recipe.material === 'glass';
    const block = style === 'porcelain_block';
    const satin = style === 'brainnet_smooth';
    const material = glass ? 'glass' : recipe.material;
    const matCfg = { ...(MATERIAL_CONFIGS[material] || MATERIAL_CONFIGS.porcelain) };
    if (satin) matCfg.roughness = 0.60;
    if (block) matCfg.roughness = 0.72;
    if (glass) {
      matCfg.roughness = 0.32;
    }
    this.rimLight.intensity = satin ? 0.38 : 0.24;
    const rawBase = block
      ? [0.915, 0.922, 0.928]
      : BASE_CORTEX_RGB[material] || BASE_CORTEX_RGB.porcelain;
    const baseRgb = applyCvdRgb(rawBase[0], rawBase[1], rawBase[2], recipe.cvdMode);

    this.hemiLight.intensity = matCfg.hemiIntensity;
    this.keyLight.intensity = matCfg.keyIntensity;
    this.fillLight.intensity = matCfg.fillIntensity;
    this.contourMaterial.color.set(recipe.contourColor || '#0f172a');

    for (const side of ['left', 'right']) {
      const h = tpl[side];
      if (block) h.parcelEdgeMask ??= parcelEdges(h);
      h.material.roughness = matCfg.roughness;
      h.material.metalness = matCfg.metalness;
      h.material.transparent = matCfg.transparent;
      h.material.opacity = matCfg.opacity;
      h.material.depthWrite = !matCfg.transparent;
      h.material.depthTest = true;
      h.material.needsUpdate = true;

      const vCount = h.basePositions.length / 3;
      const colors = h.geometry.getAttribute('color').array;
      const subStrength = h.geometry.getAttribute('aSubStrength');
      subStrength.array.fill(0);
      const sigMask = h.sigMask;
      sigMask.fill(0);

      const concavityAttr = h.geometry.getAttribute('concavity').array;
      const aoStrength = Math.max(
        0,
        Math.min(0.85, matCfg.concavityScale * (recipe.concavityStrength ?? 0.52) * 1.5)
      );

      for (let v = 0; v < vCount; v++) {
        let eff = NaN;
        let stat = NaN;

        if (overlayData?.type === 'parcel') {
          const pid = h.parcelIds ? h.parcelIds[v] : 0;
          if (pid > 0 && overlayData.effectById.has(pid)) {
            eff = overlayData.effectById.get(pid);
            stat = overlayData.statById?.has(pid) ? overlayData.statById.get(pid) : NaN;
          }
        } else if (overlayData?.type === 'vertex') {
          const effArr = side === 'left' ? overlayData.leftEffect : overlayData.rightEffect;
          const statArr = side === 'left' ? overlayData.leftStat : overlayData.rightStat;
          if (effArr && v < effArr.length) {
            const val = effArr[v];
            if (Number.isFinite(val) && Math.abs(val) > 1e-6) {
              eff = val;
              stat = statArr && v < statArr.length ? statArr[v] : Math.abs(val);
            }
          }
        }

        let colored = false;
        let r = baseRgb[0];
        let g = baseRgb[1];
        let b = baseRgb[2];

        if (Number.isFinite(eff)) {
          const { alpha, significant } = evaluateDualCoding(eff, stat, {
            dualCoding: recipe.dualCoding,
            unthresholded: Boolean(recipe.unthresholded),
            statType: overlayData?.hasPValues ? 'pvalue' : 'magnitude',
            pThreshold: recipe.pThreshold,
            effectThreshold: recipe.effectThreshold,
          });
          if (significant) sigMask[v] = 1;

          if (alpha > 0.001) {
            colored = true;
            if (!significant) subStrength.array[v] = alpha;
            const u = normalizeEffectValue(eff, {
              vmin: recipe.vmin,
              vmax: recipe.vmax,
              zeroLock: recipe.zeroLock,
            });
            const [cr, cg, cb] = sampleColormap(
              recipe.colormap, u, recipe.cvdMode, recipe.customColormap, recipe.colormapReversed
            );
            r = baseRgb[0] * (1 - alpha) + cr * alpha;
            g = baseRgb[1] * (1 - alpha) + cg * alpha;
            b = baseRgb[2] * (1 - alpha) + cb * alpha;
          }
        }

        const seam = block && !colored && h.parcelEdgeMask[v] ? 0.93 : 1;
        const shade = glass && sigMask[v] ? 1 : (1 - aoStrength * concavityAttr[v]) * seam;
        const at = v * 4;
        colors[at + 3] = 1;
        colors[at] = r * shade;
        colors[at + 1] = g * shade;
        colors[at + 2] = b * shade;
      }

      h.geometry.getAttribute('color').needsUpdate = true;
      subStrength.needsUpdate = true;
      updateGlassPasses(h, glass, recipe.glassOpacity ?? 0.45);

      if (this._contoursOn) {
        const pos = h.geometry.getAttribute('position').array;
        const norm = h.geometry.getAttribute('normal').array;
        const segVerts = buildSignificanceContours(pos, norm, h.indices, sigMask, 0.34);
        h.contour.geometry.dispose();
        const nextGeo = new THREE.BufferGeometry();
        nextGeo.setAttribute('position', new THREE.BufferAttribute(segVerts, 3));
        h.contour.geometry = nextGeo;
      }

      if (h.splitSurface) {
        this._updateSplitSurfaceStyle(h, side, overlayData, recipe, glass);
      }

      setSurfaceVisibility(h, true, this._contoursOn);
    }
  }

  _updateSplitSurfaceStyle(h, side, overlayData, recipe, glass) {
    const ss = h.splitSurface;
    const cvdFn = (r, g, b) => applyCvdRgb(r, g, b, recipe.cvdMode);
    const resolved = updatePublicationMaterial(ss.pubMaterial, recipe, cvdFn);
    updatePublicationMaterial(ss.sigMesh.material, recipe, cvdFn);

    ss.glassShaderMaterial.uniforms.uBaseColor.value.copy(
      simulatedColor(resolved.glassBaseColor, recipe.cvdMode)
    );
    ss.glassShaderMaterial.uniforms.uRimColor.value.copy(
      simulatedColor(resolved.glassRimColor, recipe.cvdMode)
    );
    ss.glassShaderMaterial.uniforms.uSpecColor.value.copy(
      simulatedColor(resolved.glassSpecColor, recipe.cvdMode)
    );
    ss.glassShaderMaterial.uniforms.uGlassOpacity.value = recipe.glassOpacity ?? 0.45;

    const dualOpts = {
      dualCoding: recipe.dualCoding,
      unthresholded: Boolean(recipe.unthresholded),
      statType: overlayData?.hasPValues ? 'pvalue' : 'magnitude',
      pThreshold: recipe.pThreshold,
      effectThreshold: recipe.effectThreshold,
    };
    const normOpts = {
      vmin: recipe.vmin,
      vmax: recipe.vmax,
      zeroLock: recipe.zeroLock,
    };

    const sigByLabel = ss.sigByLabel;
    sigByLabel.clear();
    if (overlayData?.type === 'parcel') {
      for (const [pid, effVal] of overlayData.effectById.entries()) {
        if (pid <= 0 || !Number.isFinite(effVal)) continue;
        const statVal = overlayData.statById?.has(pid) ? overlayData.statById.get(pid) : NaN;
        if (evaluateDualCoding(effVal, statVal, dualOpts).significant) {
          sigByLabel.add(pid);
        }
      }
    }

    const splitColorAttr = ss.geometry.getAttribute('color');
    const splitColors = splitColorAttr.array;
    const splitSubAttr = ss.geometry.getAttribute('aSubStrength');
    const splitSub = splitSubAttr.array;
    splitSub.fill(0);
    ss.sigMask.fill(0);

    const vCount = splitSub.length;
    const effArr = overlayData?.type === 'vertex'
      ? (side === 'left' ? overlayData.leftEffect : overlayData.rightEffect)
      : null;
    const statArr = overlayData?.type === 'vertex'
      ? (side === 'left' ? overlayData.leftStat : overlayData.rightStat)
      : null;
    const parcelLookup = ss.splitLabels || h.parcelIds;

    for (let v = 0; v < vCount; v++) {
      const at = v * 4;
      if (ss.medialWall[v] > 0.5) {
        splitColors[at] = 0;
        splitColors[at + 1] = 0;
        splitColors[at + 2] = 0;
        splitColors[at + 3] = 0;
        splitSub[v] = 0;
        ss.sigMask[v] = 0;
        continue;
      }

      let eff = NaN;
      let stat = NaN;

      if (overlayData?.type === 'parcel') {
        const pid = parcelLookup ? parcelLookup[v] : 0;
        if (pid > 0 && overlayData.effectById.has(pid)) {
          eff = overlayData.effectById.get(pid);
          stat = overlayData.statById?.has(pid) ? overlayData.statById.get(pid) : NaN;
        }
      } else if (overlayData?.type === 'vertex' && effArr) {
        const val = sampleSplitScalar(effArr, v, ss.topology);
        if (Number.isFinite(val) && Math.abs(val) > 1e-6) {
          eff = val;
          stat = statArr ? sampleSplitScalar(statArr, v, ss.topology) : Math.abs(val);
        }
      }

      if (Number.isFinite(eff)) {
        const { alpha, significant } = evaluateDualCoding(eff, stat, dualOpts);
        if (significant) ss.sigMask[v] = 1;
        if (alpha > 0.001) {
          if (!significant) splitSub[v] = alpha;
          const u = normalizeEffectValue(eff, normOpts);
          const [cr, cg, cb] = sampleColormap(
            recipe.colormap, u, recipe.cvdMode, recipe.customColormap, recipe.colormapReversed
          );
          splitColors[at] = cr;
          splitColors[at + 1] = cg;
          splitColors[at + 2] = cb;
          splitColors[at + 3] = alpha;
          continue;
        }
      }

      splitColors[at] = 0;
      splitColors[at + 1] = 0;
      splitColors[at + 2] = 0;
      splitColors[at + 3] = 0;
    }

    splitColorAttr.needsUpdate = true;
    splitSubAttr.needsUpdate = true;
    updateSplitGlassPasses(ss, glass, recipe.glassOpacity ?? 0.45);

    const splitPos = ss.geometry.getAttribute('position').array;
    const splitNorm = ss.geometry.getAttribute('normal').array;

    if (this._contoursOn && overlayData) {
      let chains = [];
      if (overlayData.type === 'parcel' && ss.topology) {
        chains = extractParcelBoundaryChains(
          ss.topology,
          splitPos,
          splitNorm,
          (la, lb) => sigByLabel.has(la) !== sigByLabel.has(lb)
        );
      } else if (overlayData.type === 'vertex' && effArr) {
        const canonicalPos = h.geometry.getAttribute('position').array;
        const canonicalNorm = h.geometry.getAttribute('normal').array;
        if (overlayData.hasPValues && statArr) {
          const maskedStat = new Float32Array(statArr.length);
          for (let i = 0; i < statArr.length; i++) {
            const pVal = statArr[i];
            const isMedial = h.parcelIds && h.parcelIds[i] === 0;
            maskedStat[i] = !isMedial && Number.isFinite(pVal) && pVal >= 0 && pVal <= 1
              ? -pVal
              : -Infinity;
          }
          chains = extractContinuousIsoContourChains(
            canonicalPos,
            canonicalNorm,
            h.indices,
            maskedStat,
            -(recipe.pThreshold ?? 0.05),
            { signed: true }
          );
        } else {
          const thresh = Math.max(1e-6, recipe.effectThreshold ?? 0.25);
          let field = effArr;
          if (h.parcelIds) {
            field = new Float32Array(effArr.length);
            for (let i = 0; i < effArr.length; i++) {
              field[i] = h.parcelIds[i] === 0 ? 0 : effArr[i];
            }
          }
          chains = extractContinuousIsoContourChains(
            canonicalPos,
            canonicalNorm,
            h.indices,
            field,
            thresh
          );
        }
      } else {
        const canonicalPos = h.geometry.getAttribute('position').array;
        const canonicalNorm = h.geometry.getAttribute('normal').array;
        chains = extractContinuousIsoContourChains(
          canonicalPos,
          canonicalNorm,
          h.indices,
          h.sigMask,
          0.5
        );
      }

      ss.sigRibbonMesh.geometry.dispose();
      const nextRibbonGeo = buildContourRibbonGeometry(chains);
      ss.sigRibbonMesh.geometry = nextRibbonGeo;
      ss.hasSigRibbon = Boolean(nextRibbonGeo.index && nextRibbonGeo.index.count > 0);

      const contourHex = recipe.contourColor ||
        (recipe.paperTone === 'dark' ? '#f8fafc' : '#0f172a');
      ss.sigRibbonMat.uniforms.uColor.value.copy(simulatedColor(contourHex, recipe.cvdMode));
    } else {
      ss.sigRibbonMesh.geometry.dispose();
      ss.sigRibbonMesh.geometry = buildContourRibbonGeometry([]);
      ss.hasSigRibbon = false;
    }

    const wantBorders = Boolean(recipe.parcelBorder === 'hairline' && !glass && ss.topology);
    ss.wantBorders = wantBorders;
    if (wantBorders && (ss.borderRibbonDirty || !ss.hasBorderRibbon)) {
      rebuildSplitBorderRibbon(ss);
    }

    const isFlatStyle = recipe.shadingMode === 'flat' || resolved.flatUnlit > 0.5;
    const isWorkbenchRig = resolved.rigId === 'workbench_crisp';
    const borderHex = isFlatStyle
      ? '#ffffff'
      : recipe.paperTone === 'dark'
        ? '#e2e8f0'
        : isWorkbenchRig
          ? '#06090f'
          : '#1e293b';
    ss.borderRibbonMat.uniforms.uColor.value.copy(simulatedColor(borderHex, recipe.cvdMode));
    ss.borderRibbonMat.uniforms.uOpacity.value = isFlatStyle
      ? 0.94
      : isWorkbenchRig
        ? 0.94
        : 0.66;
  }

  _clearConnectome() {
    this.connectomeGroup.clear();
    for (const view of this._connectomeViews.values()) {
      for (const mesh of view.meshes ?? []) {
        mesh.material.dispose();
        mesh.dispose();
      }
    }
    this._connectomeViews.clear();
    this._viewFrustums.clear();
    this.raycastGrid = null;
  }

  applyConnectome(connectomeData, recipe) {
    this._clearConnectome();
    this.connectomeStats = { dashedFallback: false, truncatedEdges: 0 };
    this.connectomeData = connectomeData;
    this.connectomeSettings = sanitizeConnectomeState(recipe.connectome);
    this._connectomeCvd = recipe.cvdMode ?? 'none';
    this.connectomeGroup.visible = Boolean(
      this.connectomeSettings.enabled && connectomeData?.nodes?.length
    );
  }

  effectiveViewHemi(spec) {
    // A medial view must expose the ipsilateral wall, even in whole-brain X-ray mode.
    if (spec.id !== 'lh-lat' && spec.id !== 'rh-lat') return spec.hemi;
    const whole = this.connectomeGroup?.visible &&
      this.connectomeSettings?.sideViewScope === 'whole' && this.getActiveTemplate()?.left.glass;
    return whole ? 'both' : spec.hemi;
  }

  _activeViewSpec(viewId, customViews) {
    const spec = viewSpecForId(viewId, customViews);
    if (!spec) return null;
    return { ...spec, hemi: this.effectiveViewHemi(spec) };
  }

  _connectomeForView(hemi) {
    if (!this.connectomeGroup?.visible || !this.connectomeData) return null;
    if (!this._connectomeViews.has(hemi)) {
      const settings = this.connectomeSettings;
      const selection = filterConnectomeForView(this.connectomeData, settings, hemi);
      const nodes = prepareNodes(selection.visibleNodes, settings, this._connectomeCvd);
      this._connectomeViews.set(hemi, { nodes, edges: selection.visibleEdges, selection });
    }
    return this._connectomeViews.get(hemi);
  }

  connectomeSelection(hemi) {
    const view = this._connectomeForView(hemi);
    if (!view) return null;
    return { ...view.selection, dashedFallback: Boolean(view.dashedFallback) };
  }

  _showConnectome(hemi) {
    const view = this._connectomeForView(hemi);
    if (!view) return;
    // A top-percent cutoff depends on the hemisphere. Cache the three possible selections.
    if (!view.meshes) {
      view.meshes = [];
      if (view.nodes.length) view.meshes.push(buildNodeInstances(this._unitSphereGeo, view.nodes));
      if (view.edges.length) {
        const { cylinders, dashedFallback } = buildEdgeInstances(
          this._unitCylinderGeo,
          view.edges,
          this.connectomeData.nodes,
          this.connectomeSettings,
          this._connectomeCvd
        );
        view.dashedFallback = dashedFallback;
        view.meshes.push(cylinders);
      }
    }
    this.connectomeStats.dashedFallback ||= Boolean(view.dashedFallback);
    this.connectomeStats.truncatedEdges = Math.max(
      this.connectomeStats.truncatedEdges, view.selection.truncatedEdges
    );
    this.connectomeGroup.clear();
    for (const mesh of view.meshes) this.connectomeGroup.add(mesh);
  }

  computeViewFrustum(viewId, customViews = [], connectomeBounds = null) {
    const spec = this._activeViewSpec(viewId, customViews);
    const template = this.getActiveTemplate();
    if (!spec || !template) return null;
    if (!template.left.bounds || !template.right.bounds) {
      this.applyMorph(this.currentInflation, this.currentBrainStyle);
    }
    if (connectomeBounds) return projectedBounds(template, spec, connectomeBounds);
    const key = JSON.stringify([spec.hemi, spec.dir, spec.up]);
    const cached = this._viewFrustums?.get(key);
    if (cached) return cached;
    const nodes = this._connectomeForView(spec.hemi)?.nodes ?? [];
    const frustum = projectedBounds(template, spec, nodes);
    this._viewFrustums?.set(key, frustum);
    return frustum;
  }

  getViewMetrics(viewIds, recipe) {
    const metrics = {};
    for (const viewId of viewIds) {
      const frustum = this.computeViewFrustum(viewId, recipe.customViews);
      if (!frustum) continue;
      const { spanU, spanV, aspect } = frustum;
      metrics[viewId] = { spanU, spanV, aspect };
    }
    return metrics;
  }

  _configureCameraForView(viewId, widthPx, heightPx, customViews = []) {
    // Pixel dimensions are retained for existing callers. Only world coordinates define the camera.
    const spec = this._activeViewSpec(viewId, customViews);
    const frustum = this.computeViewFrustum(viewId, customViews);
    if (!frustum) return null;
    const template = this.getActiveTemplate();
    for (const side of ['left', 'right']) {
      const visible = spec.hemi === 'both' || spec.hemi === side;
      setSurfaceVisibility(template[side], visible, this._contoursOn);
    }
    this._showConnectome(spec.hemi);

    const { center, spanU, spanV, direction, rightVec, upVec, depth } = frustum;
    const distance = Math.max(340, depth / 2 + 20);
    this.camera.left = -spanU / 2;
    this.camera.right = spanU / 2;
    this.camera.top = spanV / 2;
    this.camera.bottom = -spanV / 2;
    this.camera.near = 1;
    this.camera.far = distance + depth / 2 + 20;
    this.camera.position.copy(center).addScaledVector(direction, distance);
    this.camera.up.copy(upVec);
    this.camera.lookAt(center);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();

    this.keyLight.position.copy(center)
      .addScaledVector(direction, 280)
      .addScaledVector(upVec, 190)
      .addScaledVector(rightVec, -130);
    this.fillLight.position.copy(center)
      .addScaledVector(direction, 220)
      .addScaledVector(upVec, -90)
      .addScaledVector(rightVec, 210);
    this.rimLight.position.copy(center)
      .addScaledVector(direction, -180)
      .addScaledVector(upVec, 150);
    return spec;
  }

  projectConnectomeNodesToView(viewId, recipe, options = {}) {
    if (!recipe.connectome?.enabled || !this.connectomeData) return [];
    const { widthPx, heightPx, customViews = recipe.customViews } = options;
    const spec = this._configureCameraForView(viewId, widthPx, heightPx, customViews);
    if (!spec) return [];
    const view = this._connectomeForView(spec.hemi);
    if (!view) return [];
    const point = new THREE.Vector3();
    return view.nodes.map(({ id, label, x, y, z, module, color }) => {
      point.set(x, y, z).project(this.camera);
      return {
        id,
        label,
        imgNormX: (point.x + 1) / 2,
        imgNormY: (1 - point.y) / 2,
        module,
        color: '#' + color.getHexString(),
      };
    });
  }

  /**
   * Project a 3D mesh vertex onto normalized [0..1, 0..1] coordinates of a specific camera view.
   */
  projectVertexToView(viewId, hemi, vertexIndex, options = {}) {
    const { widthPx = 640, heightPx = 480, customViews = [] } = options;
    const tpl = this.getActiveTemplate();
    if (!tpl || !hemi || !Number.isInteger(vertexIndex)) return null;
    const h = tpl[hemi];
    if (!h) return null;
    const pos = h.geometry.getAttribute('position').array;
    const at = vertexIndex * 3;
    if (at < 0 || at + 2 >= pos.length) return null;

    const spec = this._configureCameraForView(viewId, widthPx, heightPx, customViews);
    if (!spec || (spec.hemi !== 'both' && spec.hemi !== hemi)) return null;

    return this._projectConfiguredVertex(viewId, hemi, vertexIndex, spec, options);
  }

  _projectConfiguredVertex(viewId, hemi, vertexIndex, spec, options, grid = null) {
    const bundle = this.getActiveTemplate()[hemi];
    const position = bundle.geometry.getAttribute('position');
    const point = new THREE.Vector3().fromBufferAttribute(position, vertexIndex);
    bundle.mesh.localToWorld(point);
    // An orthographic ray starts on the camera plane, not at the camera's centre.
    const depth = -point.applyMatrix4(this.camera.matrixWorldInverse).z;
    point.applyMatrix4(this.camera.projectionMatrix);
    const imgNormX = (point.x + 1) / 2;
    const imgNormY = (1 - point.y) / 2;
    if (imgNormX < 0 || imgNormX > 1 || imgNormY < 0 || imgNormY > 1) return null;
    const hit = this.pickAtNormalizedPoint(viewId, imgNormX, imgNormY, options, spec, grid);
    const parcel = bundle.parcelIds?.[vertexIndex];
    const sameParcel = parcel > 0 && hit?.hemi === hemi && hit.regionId === parcel;
    const occluded = !hit || (!sameParcel && hit.distance + 2.5 < depth);
    return { imgNormX, imgNormY, occluded, sameParcel };
  }

  projectAnnotationForView(annotation, viewId, options = {}) {
    const { hemi, vertexIndex, regionId } = annotation;
    const first = this.projectVertexToView(viewId, hemi, vertexIndex, options);
    if (!first) return null;
    const bundle = this.getActiveTemplate()[hemi];
    const matches = !regionId || bundle.parcelIds?.[vertexIndex] === regionId;
    if (!first.occluded && matches) {
      return { imgNormX: first.imgNormX, imgNormY: first.imgNormY, visible: true };
    }
    if (!regionId || !bundle.parcelIds) return null;

    // Test nearby anchors first. A hidden parcel can require checking every vertex.
    const spec = this._activeViewSpec(viewId, options.customViews);
    const position = bundle.geometry.getAttribute('position');
    const original = new THREE.Vector3().fromBufferAttribute(position, vertexIndex);
    const point = new THREE.Vector3();
    const candidates = [];
    for (let index = 0; index < position.count; index++) {
      if (bundle.parcelIds[index] !== regionId || index === vertexIndex) continue;
      point.fromBufferAttribute(position, index);
      candidates.push({ index, distance: point.distanceToSquared(original) });
    }
    candidates.sort((first, second) => first.distance - second.distance);
    const key = JSON.stringify([
      spec, this.camera.projectionMatrix.elements, this.camera.matrixWorldInverse.elements,
    ]);
    if (this.raycastGrid?.key !== key) {
      const grid = buildRaycastGrid(this.getActiveTemplate(), this.camera, spec);
      this.raycastGrid = { key, grid };
    }
    for (const { index } of candidates) {
      const projected = this._projectConfiguredVertex(
        viewId, hemi, index, spec, options, this.raycastGrid.grid
      );
      if (!projected?.sameParcel || projected.occluded) continue;
      const { imgNormX, imgNormY } = projected;
      return { imgNormX, imgNormY, visible: true, usedFallback: true };
    }
    return null;
  }

  /**
   * Find the most camera-facing cortical vertex of a parcel ID for accurate default annotations.
   */
  findParcelAnchorVertex(parcelId, viewId, customViews = []) {
    const tpl = this.getActiveTemplate();
    const spec = this._activeViewSpec(viewId, customViews);
    if (!tpl || !spec) return null;
    let hemi = spec.hemi;
    if (hemi === 'both') {
      hemi = tpl.right.parcelIds?.includes(parcelId) ? 'right' : 'left';
    }
    const h = tpl[hemi];
    if (!h || !h.parcelIds) return null;

    const pos = h.geometry.getAttribute('position').array;
    const norm = h.geometry.getAttribute('normal').array;
    const [dx, dy, dz] = spec.dir;

    let sumX = 0;
    let sumY = 0;
    let sumZ = 0;
    let count = 0;
    const candidates = [];

    for (let v = 0; v < h.parcelIds.length; v++) {
      if (h.parcelIds[v] !== parcelId) continue;
      const at = v * 3;
      const facing = norm[at] * dx + norm[at + 1] * dy + norm[at + 2] * dz;
      if (facing > 0.15) {
        sumX += pos[at];
        sumY += pos[at + 1];
        sumZ += pos[at + 2];
        count++;
        candidates.push(v);
      }
    }
    if (!count) return null;

    const cx = sumX / count;
    const cy = sumY / count;
    const cz = sumZ / count;
    let bestVertex = candidates[0];
    let bestDist2 = Infinity;

    for (const v of candidates) {
      const at = v * 3;
      const d2 = (pos[at] - cx) ** 2 + (pos[at + 1] - cy) ** 2 + (pos[at + 2] - cz) ** 2;
      if (d2 < bestDist2) {
        bestDist2 = d2;
        bestVertex = v;
      }
    }
    return { hemi, vertexIndex: bestVertex };
  }

  findBestViewAndAnchorForParcel(parcelId, activeViewSpecs) {
    const tpl = this.getActiveTemplate();
    if (!tpl || !Number.isInteger(parcelId) || parcelId <= 0) return null;
    const hemi = ['left', 'right'].find(side => tpl[side].parcelIds?.includes(parcelId));
    if (!hemi) return null;

    // The mean of dot products equals the dot product with the unnormalized mean normal.
    const { geometry, parcelIds } = tpl[hemi];
    const normals = geometry.getAttribute('normal').array;
    const mean = new THREE.Vector3();
    const normal = new THREE.Vector3();
    let count = 0;
    for (let index = 0; index < parcelIds.length; index++) {
      if (parcelIds[index] !== parcelId) continue;
      mean.add(normal.fromArray(normals, index * 3));
      count++;
    }
    mean.divideScalar(count);
    const customViews = activeViewSpecs.filter(view => !Object.hasOwn(VIEW_SPECS, view.id));
    const ranked = activeViewSpecs
      .filter(view => view.hemi === hemi || view.hemi === 'both')
      .map(view => ({
        viewId: view.id,
        score: mean.dot(new THREE.Vector3(...view.dir).normalize()) + (view.hemi === hemi ? 0.05 : 0),
      }))
      .sort((first, second) => second.score - first.score);

    for (const { viewId } of ranked) {
      const anchor = this.findParcelAnchorVertex(parcelId, viewId, customViews);
      if (!anchor) continue;
      const { vertexIndex } = anchor;
      const projected = this.projectVertexToView(viewId, hemi, vertexIndex, { customViews });
      if (!projected?.sameParcel || projected.occluded) continue;
      const { imgNormX, imgNormY } = projected;
      return { viewId, hemi, vertexIndex, imgNormX, imgNormY };
    }
    return null;
  }

  /**
   * Render all requested views offscreen using the single WebGLRenderer.
   */
  renderViews(viewIds, recipe, options = {}) {
    this.connectomeStats = { dashedFallback: false, truncatedEdges: 0 };
    const { customViews = recipe.customViews, viewDims = options.perView } = options;
    this._contoursOn = Boolean(recipe.contourEnabled && recipe.showSurfaceOverlay !== false);
    const activeRecipe = recipe || this._activeRecipe || {};
    const tpl = this.getActiveTemplate();
    const usePubLayer = Boolean(
      this._ssaa && tpl?.left?.splitSurface && tpl?.right?.splitSurface
    );

    if (usePubLayer) {
      for (const side of ['left', 'right']) {
        const ss = tpl[side].splitSurface;
        if (ss.wantBorders && (ss.borderRibbonDirty || !ss.hasBorderRibbon)) {
          rebuildSplitBorderRibbon(ss);
        }
      }
    }

    const metrics = this.getViewMetrics(viewIds, { customViews });
    const longestSpan = Math.max(1, ...Object.values(metrics).map(
      metric => Math.max(metric.spanU, metric.spanV)
    ));
    const maxPixels = Math.max(options.widthPx ?? 0, options.heightPx ?? 0) || 640;
    const pixels = span => Math.max(2, 2 * Math.round(span * maxPixels / longestSpan / 2));
    this.renderer.setPixelRatio(1);

    const images = {};
    for (const viewId of viewIds) {
      if (!metrics[viewId]) continue;
      const widthPx = viewDims?.[viewId]?.widthPx ?? pixels(metrics[viewId].spanU);
      const heightPx = viewDims?.[viewId]?.heightPx ?? pixels(metrics[viewId].spanV);
      this._configureCameraForView(viewId, widthPx, heightPx, customViews);

      if (usePubLayer) {
        const maxTex = Math.min(this.getMaxTextureSize(), 4096);
        const target = this._ssaa.ensureTarget(this.renderer, widthPx, heightPx, maxTex);
        const spanV = Math.max(1e-3, metrics[viewId].spanV);
        const pxPerMm = target.height / spanV;
        const sigWidthPx = clampValue(0.62 * pxPerMm, 2.4, 9.0);

        for (const side of ['left', 'right']) {
          const ss = tpl[side].splitSurface;
          const isFlat = activeRecipe.shadingMode === 'flat' ||
            (ss.pubMaterial?.uniforms?.uFlatUnlit?.value ?? 0) > 0.5;
          const isWorkbench = activeRecipe.lightingRig === 'workbench_crisp';
          const borderStrokeMm = isFlat ? 0.44 : isWorkbench ? 0.48 : 0.34;
          const borderWidthPx = clampValue(borderStrokeMm * pxPerMm, 2.2, 6.8);

          ss.sigRibbonMat.uniforms.uWidthPx.value = sigWidthPx;
          ss.sigRibbonMat.uniforms.uViewport.value.set(target.width, target.height);
          ss.borderRibbonMat.uniforms.uWidthPx.value = borderWidthPx;
          ss.borderRibbonMat.uniforms.uViewport.value.set(target.width, target.height);
        }

        try {
          this.camera.layers.set(1);
          this.renderer.setRenderTarget(target);
          this.renderer.clear();
          this.renderer.render(this.scene, this.camera);
          this._ssaa.downsampleToScreen(this.renderer, widthPx, heightPx);
        } finally {
          this.renderer.setRenderTarget(null);
          this.camera.layers.set(0);
        }
      } else {
        this.renderer.setSize(widthPx, heightPx, false);
        this.renderer.clear();
        this.renderer.render(this.scene, this.camera);
      }

      images[viewId] = this.renderer.domElement.toDataURL('image/png');
    }
    return images;
  }

  /**
   * Raycast a normalized click (0..1, 0..1) inside the view's natural image rectangle.
   * Always intersects the exact rendered split-parcel surface when present so picked
   * parcel IDs and occlusion tests agree 100% with displayed parcel boundaries.
   */
  pickAtNormalizedPoint(viewId, normX, normY, options = {}, configuredView = null, grid = null) {
    const { widthPx = 640, heightPx = 480, customViews = [] } = options;
    const spec = configuredView ??
      this._configureCameraForView(viewId, widthPx, heightPx, customViews);
    const tpl = this.getActiveTemplate();
    if (!spec || !tpl) return null;

    const ndc = new THREE.Vector2(normX * 2 - 1, -(normY * 2 - 1));
    this.raycaster.setFromCamera(ndc, this.camera);

    const targets = [];
    const savedIndexState = [];
    if (!grid) {
      for (const side of ['left', 'right']) {
        if (spec.hemi !== 'both' && spec.hemi !== side) continue;
        const h = tpl[side];
        const ss = h.splitSurface;
        if (ss?.pubMesh && ss.fullIndex && ss.geometry) {
          const prevIndex = ss.geometry.index;
          const prevDrawStart = ss.geometry.drawRange.start;
          const prevDrawCount = ss.geometry.drawRange.count;
          savedIndexState.push({
            geometry: ss.geometry,
            prevIndex,
            prevDrawStart,
            prevDrawCount,
          });
          ss.geometry.setIndex(ss.fullIndex);
          ss.geometry.setDrawRange(0, ss.fullIndex.count);
          ss.pubMesh.userData.isSplitPick = true;
          targets.push(ss.pubMesh);
        } else {
          targets.push(h.glass ? h.glassShellMesh : h.mesh);
          if (h.sigMesh.visible) targets.push(h.sigMesh);
        }
      }
    }

    let hits;
    try {
      hits = this.raycaster.intersectObjects(grid ? grid(ndc) : targets, false);
    } finally {
      for (const saved of savedIndexState) {
        saved.geometry.setIndex(saved.prevIndex);
        saved.geometry.setDrawRange(saved.prevDrawStart, saved.prevDrawCount);
      }
    }
    if (!hits.length) return null;

    const hit = hits[0];
    const hemi = hit.object.userData.hemi;
    const h = tpl[hemi];
    if (!hit.face) return null;

    const isSplitPick = Boolean(hit.object.userData.isSplitPick && h.splitSurface);
    const ss = isSplitPick ? h.splitSurface : null;
    const localPoint = hit.object.worldToLocal(hit.point.clone());
    const positions = hit.object.geometry.getAttribute('position');
    const vertex = new THREE.Vector3();
    let hitCorner = hit.face.a;
    let closestDistance = Infinity;
    for (const index of [hit.face.a, hit.face.b, hit.face.c]) {
      vertex.fromBufferAttribute(positions, index);
      const distance = vertex.distanceToSquared(localPoint);
      if (distance < closestDistance) {
        closestDistance = distance;
        hitCorner = index;
      }
    }

    // Split triangles are 100% label-homogeneous; map split vertices back to an authentic
    // original-mesh vertex index in the same parcel so saved annotations round-trip cleanly.
    const parcelId = ss?.splitLabels
      ? ss.splitLabels[hit.face.a]
      : (h.parcelIds ? h.parcelIds[hitCorner] : 0);

    let vertexIndex = hitCorner;
    if (ss?.topology && hitCorner >= ss.topology.origVertexCount) {
      const origPos = h.geometry.getAttribute('position');
      const sources = [
        ss.topology.srcA[hitCorner],
        ss.topology.srcB[hitCorner],
        ss.topology.srcC[hitCorner],
      ];
      let bestOrig = sources[0];
      let bestDist2 = Infinity;
      let matchedSameParcel = false;
      for (const src of sources) {
        if (!Number.isInteger(src) || src < 0 || src >= origPos.count) continue;
        const sameLabel = !h.parcelIds || h.parcelIds[src] === parcelId;
        vertex.fromBufferAttribute(origPos, src);
        const dist2 = vertex.distanceToSquared(localPoint);
        if (
          (sameLabel && !matchedSameParcel) ||
          (sameLabel === matchedSameParcel && dist2 < bestDist2)
        ) {
          matchedSameParcel = sameLabel;
          bestDist2 = dist2;
          bestOrig = src;
        }
      }
      vertexIndex = bestOrig;
    }

    const region = tpl.regions.find(region => region.id === parcelId);

    let effectVal = NaN;
    if (this.activeData?.type === 'parcel' && parcelId > 0) {
      effectVal = this.activeData.effectById.get(parcelId);
    } else if (this.activeData?.type === 'vertex') {
      const arr = hemi === 'left' ? this.activeData.leftEffect : this.activeData.rightEffect;
      effectVal = arr ? arr[vertexIndex] : NaN;
    }

    return {
      viewId,
      hemi,
      vertexIndex,
      regionId: parcelId || null,
      distance: hit.distance,
      label: region
        ? formatShortParcelName(region.sourceName, hemi)
        : `${hemi === 'left' ? 'L' : 'R'} · Cortex`,
      fullName: region?.sourceName || '',
      effectVal: Number.isFinite(effectVal) ? effectVal : null,
      imgNormX: normX,
      imgNormY: normY,
    };
  }

  /**
   * Render authentic HCP cut-seam 2D cortical flatmaps via the single shared WebGLRenderer.
   * Uses real cut-seam geometry (`optionalShapes.flat`) and builds a label-homogeneous
   * split topology directly on the flat mesh so zero parcel overlap or cross-seam streaking occurs.
   */
  renderFlatmapViews(recipe, mode = 'flatmap', options = {}) {
    const tpl = this.getActiveTemplate();
    if (!tpl) return null;
    if (!this.hasCutSeamFlatmap()) {
      return [];
    }
    const sides = recipe.hemisphereFilter === 'left'
      ? ['left']
      : recipe.hemisphereFilter === 'right'
        ? ['right']
        : ['left', 'right'];
    const targetLongPx = Math.max(480, Math.min(2400, Number(options.longSidePx) || 960));
    const results = [];

    // Share one physical mm-to-world scale across both hemispheres so L and R flatmaps
    // maintain exact anatomical proportions relative to each other.
    if (!tpl._sharedFlatMaxHalfSpan) {
      let maxHalf = 1e-6;
      for (const side of ['left', 'right']) {
        const hb = tpl[side];
        if (!hb?.flatPositions || !hb?.flatIndices) continue;
        const { bounds } = measureCutSeamFlatmap(hb.flatPositions, hb.flatIndices);
        maxHalf = Math.max(maxHalf, bounds.spanU * 0.5, bounds.spanV * 0.5);
      }
      tpl._sharedFlatMaxHalfSpan = maxHalf;
    }

    const cvdFn = (r, g, b) => applyCvdRgb(r, g, b, recipe.cvdMode);
    if (this._flatPubMaterial) {
      updatePublicationMaterial(this._flatPubMaterial, recipe, cvdFn);
    }

    const overlayData = recipe.showSurfaceOverlay === false ? null : this.activeData;
    const dualOpts = {
      dualCoding: recipe.dualCoding,
      unthresholded: Boolean(recipe.unthresholded),
      statType: overlayData?.hasPValues ? 'pvalue' : 'magnitude',
      pThreshold: recipe.pThreshold,
      effectThreshold: recipe.effectThreshold,
    };
    const normOpts = {
      vmin: recipe.vmin,
      vmax: recipe.vmax,
      zeroLock: recipe.zeroLock,
    };

    this.renderer.setPixelRatio(1);

    for (const side of sides) {
      const h = tpl[side];
      if (!h?.flatPositions || !h?.flatIndices) continue;
      const usePubFlat = Boolean(this._ssaa && this._flatPubMaterial);

      h._flatPubCache ??= {};
      if (!h._flatPubCache.cutSeam) {
        const built = buildCutSeamFlatmapBuffers(
          h.flatPositions,
          h.flatIndices,
          side,
          { sharedMaxHalfSpan: tpl._sharedFlatMaxHalfSpan }
        );
        const hasParcels = Boolean(
          h.parcelIds && h.parcelIds.length * 3 === built.positions3D.length
        );
        const flatTopology = hasParcels
          ? buildParcelSplitTopology(built.indices, h.parcelIds, built.positions3D)
          : null;
        const vCount = flatTopology ? flatTopology.vertexCount : built.positions3D.length / 3;
        const flatPos = new Float32Array(vCount * 3);
        const flatSulc = new Float32Array(vCount);
        const flatAo = new Float32Array(vCount);
        const flatMedialWall = new Float32Array(vCount);

        if (flatTopology) {
          syncSplitGeometryAttributes(
            flatTopology,
            {
              positions: built.positions3D,
              sulc: h.shading?.sulc,
              ao: h.shading?.ao,
            },
            {
              positions: flatPos,
              sulc: flatSulc,
              ao: flatAo,
            }
          );
          for (let v = 0; v < vCount; v++) {
            flatMedialWall[v] = flatTopology.splitLabels[v] === 0 ? 1 : 0;
          }
        } else {
          flatPos.set(built.positions3D);
          if (h.shading?.sulc) flatSulc.set(h.shading.sulc);
          if (h.shading?.ao) flatAo.set(h.shading.ao);
        }

        const flatIndices = flatTopology ? flatTopology.indices : built.indices;
        const flatGeo = new THREE.BufferGeometry();
        flatGeo.setAttribute('position', new THREE.BufferAttribute(flatPos, 3));
        flatGeo.setAttribute(
          'color',
          new THREE.BufferAttribute(new Float32Array(vCount * 4), 4)
        );
        flatGeo.setAttribute('aSulc', new THREE.BufferAttribute(flatSulc, 1));
        flatGeo.setAttribute('aAo', new THREE.BufferAttribute(flatAo, 1));
        flatGeo.setAttribute('aMedialWall', new THREE.BufferAttribute(flatMedialWall, 1));
        flatGeo.setIndex(new THREE.BufferAttribute(flatIndices, 1));

        const flatNormals = new Float32Array(vCount * 3);
        for (let i = 0; i < vCount; i++) flatNormals[i * 3 + 2] = 1;

        const flatMesh = new THREE.Mesh(
          flatGeo,
          usePubFlat ? this._flatPubMaterial : this._flatMaterial
        );

        h._flatPubCache.cutSeam = {
          ...built,
          topology: flatTopology,
          splitLabels: flatTopology ? flatTopology.splitLabels : h.parcelIds,
          splitIndices: flatIndices,
          positions3D: flatPos,
          medialWall: flatMedialWall,
          sigMask: new Uint8Array(vCount),
          flatNormals,
          geometry: flatGeo,
          mesh: flatMesh,
        };
      }

      const cached = h._flatPubCache.cutSeam;
      const colorAttr = cached.geometry.getAttribute('color');
      const colors = colorAttr.array;
      cached.sigMask.fill(0);
      const sigByLabel = new Set();

      if (overlayData?.type === 'parcel') {
        for (const [pid, effVal] of overlayData.effectById.entries()) {
          if (pid <= 0 || !Number.isFinite(effVal)) continue;
          const statVal = overlayData.statById?.has(pid) ? overlayData.statById.get(pid) : NaN;
          if (evaluateDualCoding(effVal, statVal, dualOpts).significant) {
            sigByLabel.add(pid);
          }
        }
      }

      const effArr = overlayData?.type === 'vertex'
        ? (side === 'left' ? overlayData.leftEffect : overlayData.rightEffect)
        : null;
      const statArr = overlayData?.type === 'vertex'
        ? (side === 'left' ? overlayData.leftStat : overlayData.rightStat)
        : null;
      const vCount = cached.sigMask.length;

      for (let v = 0; v < vCount; v++) {
        const at = v * 4;
        if (cached.medialWall[v] > 0.5) {
          colors[at] = 0;
          colors[at + 1] = 0;
          colors[at + 2] = 0;
          colors[at + 3] = 0;
          continue;
        }
        let eff = NaN;
        let stat = NaN;
        if (overlayData?.type === 'parcel') {
          const pid = cached.splitLabels ? cached.splitLabels[v] : 0;
          if (pid > 0 && overlayData.effectById.has(pid)) {
            eff = overlayData.effectById.get(pid);
            stat = overlayData.statById?.has(pid) ? overlayData.statById.get(pid) : NaN;
          }
        } else if (overlayData?.type === 'vertex' && effArr) {
          const val = sampleSplitScalar(effArr, v, cached.topology);
          if (Number.isFinite(val) && Math.abs(val) > 1e-6) {
            eff = val;
            stat = statArr ? sampleSplitScalar(statArr, v, cached.topology) : Math.abs(val);
          }
        }

        if (Number.isFinite(eff)) {
          const { alpha, significant } = evaluateDualCoding(eff, stat, dualOpts);
          if (significant) cached.sigMask[v] = 1;
          if (alpha > 0.001) {
            const u = normalizeEffectValue(eff, normOpts);
            const [cr, cg, cb] = sampleColormap(
              recipe.colormap, u, recipe.cvdMode, recipe.customColormap, recipe.colormapReversed
            );
            colors[at] = cr;
            colors[at + 1] = cg;
            colors[at + 2] = cb;
            colors[at + 3] = alpha;
            continue;
          }
        }
        colors[at] = 0;
        colors[at + 1] = 0;
        colors[at + 2] = 0;
        colors[at + 3] = 0;
      }
      colorAttr.needsUpdate = true;

      const pad = 1.04;
      const halfW = (cached.spanU * 0.5) * pad;
      const halfH = (cached.spanV * 0.5) * pad;
      const aspect = halfW / Math.max(1e-6, halfH);
      const widthPx = aspect >= 1
        ? targetLongPx
        : Math.max(2, Math.round(targetLongPx * aspect));
      const heightPx = aspect >= 1
        ? Math.max(2, Math.round(targetLongPx / aspect))
        : targetLongPx;

      this._flatCamera.left = -halfW;
      this._flatCamera.right = halfW;
      this._flatCamera.top = halfH;
      this._flatCamera.bottom = -halfH;
      this._flatCamera.updateProjectionMatrix();

      this._flatScene.clear();
      this._flatScene.add(cached.mesh);

      if (usePubFlat) {
        const maxTex = Math.min(this.getMaxTextureSize(), 4096);
        const target = this._ssaa.ensureTarget(this.renderer, widthPx, heightPx, maxTex);
        try {
          this.renderer.setRenderTarget(target);
          this.renderer.clear();
          this.renderer.render(this._flatScene, this._flatCamera);
          this._ssaa.downsampleToScreen(this.renderer, widthPx, heightPx);
        } finally {
          this.renderer.setRenderTarget(null);
        }
      } else {
        this.renderer.setSize(widthPx, heightPx, false);
        this.renderer.clear();
        this.renderer.render(this._flatScene, this._flatCamera);
      }

      const dataUrl = this.renderer.domElement.toDataURL('image/png');
      const padMarginU = cached.bounds.spanU * (pad - 1) * 0.5;
      const padMarginV = cached.bounds.spanV * (pad - 1) * 0.5;
      const paddedBounds = {
        minU: cached.bounds.minU - padMarginU,
        maxU: cached.bounds.maxU + padMarginU,
        minV: cached.bounds.minV - padMarginV,
        maxV: cached.bounds.maxV + padMarginV,
        spanU: cached.bounds.spanU * pad,
        spanV: cached.bounds.spanV * pad,
      };

      const buildBorderSvg = cached.topology
        ? (boxMm, opts) => buildSplitFlatmapSeamSvg(
          cached.topology,
          cached.positions3D,
          cached.flatNormals,
          halfW,
          halfH,
          boxMm,
          (la, lb) => la !== lb && (la > 0 || lb > 0),
          mode,
          { ...opts, isCutSeam: true }
        )
        : (boxMm, opts) => buildFlatmapBorderSvg(
          cached.uv,
          cached.indices,
          h.parcelIds,
          paddedBounds,
          boxMm,
          opts
        );

      const sigSnapshot = cached.topology ? new Set(sigByLabel) : null;
      const isParcelData = overlayData?.type === 'parcel';
      const buildSigContourSvg = cached.topology && isParcelData
        ? (boxMm, opts) => buildSplitFlatmapSeamSvg(
          cached.topology,
          cached.positions3D,
          cached.flatNormals,
          halfW,
          halfH,
          boxMm,
          (la, lb) => sigSnapshot.has(la) !== sigSnapshot.has(lb),
          mode,
          { ...opts, isCutSeam: true }
        )
        : (boxMm, opts) => buildFlatmapBorderSvg(
          cached.uv,
          cached.indices,
          cached.sigMask,
          paddedBounds,
          boxMm,
          opts
        );

      results.push({
        hemi: side,
        isCutSeam: true,
        label: side === 'left'
          ? 'Left Hemisphere (HCP Flatmap)'
          : 'Right Hemisphere (HCP Flatmap)',
        dataUrl,
        spanU: cached.spanU * pad,
        spanV: cached.spanV * pad,
        aspect,
        uv: cached.uv,
        indices: cached.indices,
        bounds: cached.bounds,
        parcelIds: cached.splitLabels,
        sigMask: cached.sigMask,
        buildBorderSvg,
        buildSigContourSvg,
      });
    }

    this._flatScene.clear();
    return results;
  }

  getMaxTextureSize() {
    return this.renderer.capabilities.maxTextureSize;
  }

  dispose() {
    this._clearConnectome();
    this._unitSphereGeo.dispose();
    this._unitCylinderGeo.dispose();
    this.scene.remove(this.connectomeGroup);
    for (const tpl of this.templates.values()) {
      for (const side of ['left', 'right']) {
        const bundle = tpl[side];
        if (bundle._flatCache) {
          for (const entry of Object.values(bundle._flatCache)) {
            entry.geometry.dispose();
          }
          bundle._flatCache = null;
        }
        if (bundle._flatPubCache) {
          for (const entry of Object.values(bundle._flatPubCache)) {
            entry.geometry.dispose();
          }
          bundle._flatPubCache = null;
        }
        const ss = bundle.splitSurface;
        if (ss) {
          this.scene.remove(
            ss.pubMesh,
            ss.sigMesh,
            ss.glassPrepassMesh,
            ss.glassShellMesh,
            ss.sigRibbonMesh,
            ss.borderRibbonMesh
          );
          ss.sigMesh.geometry.dispose();
          ss.sigMesh.material.dispose();
          ss.glassPrepassMesh.material.dispose();
          ss.glassShellMesh.material.dispose();
          ss.geometry.dispose();
          ss.pubMaterial.dispose();
          ss.sigRibbonMesh.geometry.dispose();
          ss.sigRibbonMat.dispose();
          ss.borderRibbonMesh.geometry.dispose();
          ss.borderRibbonMat.dispose();
        }
        bundle.sigMesh.geometry.dispose();
        bundle.sigMesh.material.dispose();
        bundle.glassPrepassMesh.material.dispose();
        bundle.glassShellMesh.material.dispose();
        bundle.geometry.dispose();
        tpl[side].material.dispose();
        tpl[side].contour.geometry.dispose();
      }
    }
    this.raycastGrid = null;
    this.templates.clear();
    this.contourMaterial.dispose();
    this._flatMaterial.dispose();
    this._flatPubMaterial?.dispose();
    this._ssaa?.dispose();
    this.renderer.dispose();
  }
}
