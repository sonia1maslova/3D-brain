import { Gunzip } from 'fflate';
import * as THREE from 'three';
import { getSelectionColor, normalizeColorStyle } from './mesh-style.js';
import {
  hemisphereOffset,
  hemisphereVisible,
  normalizeHemisphereDisplay,
} from './hemisphere-layout.js';
import { computeExplodeAnchors, explodeOffset } from './explode-layout.js';

const MAX_TRACT_BYTES = 64 * 1024 * 1024;
export const DEFAULT_TRACT_RADIUS_MM = 0.16;
export const MIN_TRACT_RADIUS_MM = 0.08;
export const MAX_TRACT_RADIUS_MM = 0.42;

const IVORY_HEX = '#e7eae5';
const FADE_MIST_LIGHT_HEX = '#8d9ba8';
const FADE_MIST_DARK_HEX = '#8fa0b2';

const PSEUDOTUBE_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <clipping_planes_pars_vertex>
attribute vec3 aTangent;
attribute float aSide;
attribute vec3 aColor;
attribute float aAo;

uniform float uRadius;
uniform float uViewportHeight;
uniform float uTanHalfFov;

varying float vAcross;
varying vec3 vViewTan;
varying vec3 vViewPos;
varying vec3 vColor;
varying float vAo;
varying float vCoverage;

void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vec3 viewTan = normalize(mat3(modelViewMatrix) * aTangent);
  vec3 viewDir = normalize(-mvPosition.xyz);
  vec3 perp = cross(viewDir, viewTan);
  float perpLen = length(perp);
  perp = perpLen > 1e-4 ? (perp / perpLen) : vec3(1.0, 0.0, 0.0);

  float sideSign = aSide >= 0.0 ? 1.0 : -1.0;
  float worldR = uRadius * abs(aSide);
  float depth = max(-mvPosition.z, 0.1);
  float mmPerPx = (depth * 2.0 * uTanHalfFov) / max(uViewportHeight, 1.0);
  float minR = mmPerPx * 0.58;
  float effR = max(worldR, minR);
  vCoverage = clamp(worldR / effR, 0.40, 1.0);

  mvPosition.xyz += perp * (sideSign * effR);
  vAcross = sideSign;
  vViewTan = viewTan;
  vViewPos = -mvPosition.xyz;
  vColor = aColor;
  vAo = aAo;

  #include <clipping_planes_vertex>
  gl_Position = projectionMatrix * mvPosition;
}
`;

const PSEUDOTUBE_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <clipping_planes_pars_fragment>
uniform vec3 uBaseColor;
uniform vec3 uEmissive;
uniform float uEmissiveIntensity;
uniform float uUseVertexColor;
uniform float uOpacity;
uniform float uAoStrength;
uniform float uIsDark;
uniform float uHighlightMix;

varying float vAcross;
varying vec3 vViewTan;
varying vec3 vViewPos;
varying vec3 vColor;
varying float vAo;
varying float vCoverage;

void main() {
  #include <clipping_planes_fragment>
  float u = clamp(vAcross, -1.0, 1.0);
  float u2 = u * u;
  float zCyl = sqrt(max(1.0 - u2, 0.0001));

  vec3 T = normalize(vViewTan);
  vec3 V = normalize(vViewPos);
  vec3 B = cross(V, T);
  float bLen = length(B);
  B = bLen > 1e-4 ? (B / bLen) : vec3(1.0, 0.0, 0.0);
  vec3 Nfront = normalize(cross(T, B));
  vec3 N = normalize(B * u + Nfront * zCyl);

  // Studio 3-point + headlamp view-space lighting (DSI Studio / MRtrix3 silk aesthetic)
  vec3 L1 = normalize(vec3(0.36, 0.62, 0.70));
  vec3 L2 = normalize(vec3(-0.62, -0.24, 0.74));
  float nDotL1 = max(dot(N, L1), 0.0);
  float nDotL2 = max(dot(N, L2), 0.0);
  float wrap1 = clamp(dot(N, L1) * 0.45 + 0.55, 0.0, 1.0);

  // Smooth cylindrical specular highlight along curved fiber trajectory
  vec3 H1 = normalize(L1 + V);
  float specGain = uIsDark > 0.5 ? 0.30 : 0.24;
  float spec = pow(max(dot(N, H1), 0.0), 34.0) * specGain;

  // Subtle cylindrical rim darkening separates densely packed adjacent hair fibers
  float edgeSep = mix(0.80, 1.0, zCyl);
  float aoCurve = mix(0.34, 1.06, clamp(vAo, 0.0, 1.0));
  float aoFactor = mix(1.0, aoCurve, uAoStrength);

  vec3 albedo = uUseVertexColor > 0.5 ? (vColor * uBaseColor) : uBaseColor;
  float ambient = uIsDark > 0.5 ? 0.34 : 0.30;
  float diffuse = 0.46 * nDotL1 + 0.24 * wrap1 + 0.22 * nDotL2;
  vec3 lit = albedo * (ambient + diffuse) * aoFactor * edgeSep + vec3(spec * aoFactor);
  lit += uEmissive * uEmissiveIntensity;
  if (uHighlightMix > 0.001) {
    float cylRim = pow(clamp(1.0 - zCyl, 0.0, 1.0), 1.85);
    vec3 rimTint = mix(vec3(1.0), uEmissive, 0.62);
    lit += rimTint * (cylRim * uHighlightMix * 0.85) + albedo * (uHighlightMix * 0.16);
  }

  float alpha = uOpacity;
  if (uOpacity < 0.999) {
    alpha *= vCoverage * smoothstep(1.0, 0.52, abs(u));
  }

  gl_FragColor = vec4(lit, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function normalizeTractRadius(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return DEFAULT_TRACT_RADIUS_MM;
  return Math.max(MIN_TRACT_RADIUS_MM, Math.min(MAX_TRACT_RADIUS_MM, num));
}

/**
 * Decode a BRNTRK01 or BRNTRK02 gzipped binary streamline bundle archive into
 * MNI152 RAS mm polylines plus optional per-point baked volumetric Fiber AO.
 */
export function decodeTractBinary(input) {
  const compressed = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (compressed.length < 24 || compressed.length > MAX_TRACT_BYTES) {
    throw new Error('纤维流线压缩文件尺寸无效。');
  }
  const footerSize = new DataView(
    compressed.buffer,
    compressed.byteOffset + compressed.length - 4,
    4,
  ).getUint32(0, true);
  if (footerSize < 24 || footerSize > MAX_TRACT_BYTES) {
    throw new Error('纤维流线解压尺寸超过支持范围。');
  }

  const chunks = [];
  let total = 0;
  let expected = null;
  let formatVersion = 1;
  let headerLength = 0;
  const header = new Uint8Array(24);
  const unzip = new Gunzip((chunk) => {
    total += chunk.length;
    if (total > MAX_TRACT_BYTES) {
      throw new Error('纤维流线解压尺寸超过支持范围。');
    }
    if (headerLength < 24) {
      const copyCount = Math.min(24 - headerLength, chunk.length);
      header.set(chunk.subarray(0, copyCount), headerLength);
      headerLength += copyCount;
    }
    if (expected === null && headerLength === 24) {
      const magic = new TextDecoder().decode(header.subarray(0, 8));
      if (magic === 'BRNTRK01') {
        formatVersion = 1;
      } else if (magic === 'BRNTRK02') {
        formatVersion = 2;
      } else {
        throw new Error('纤维流线二进制格式无效。');
      }
      const view = new DataView(header.buffer);
      const bundleCount = view.getUint32(8, true);
      const streamlineCount = view.getUint32(12, true);
      const pointCount = view.getUint32(16, true);
      if (!bundleCount || !streamlineCount || !pointCount || pointCount > 2_000_000) {
        throw new Error('纤维流线头信息无效。');
      }
      const aoSize = formatVersion === 2 ? pointCount : 0;
      expected = 24 + streamlineCount * 4 + pointCount * 6 + aoSize;
    }
    if (expected !== null && total > expected) {
      throw new Error('纤维流线数据超出声明长度。');
    }
    chunks.push(chunk);
  });

  for (let offset = 0; offset < compressed.length; offset += 4096) {
    unzip.push(compressed.subarray(offset, offset + 4096), offset + 4096 >= compressed.length);
  }
  if (total !== expected || total !== footerSize) {
    throw new Error('纤维流线数据不完整。');
  }

  const raw = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of chunks) {
    raw.set(chunk, cursor);
    cursor += chunk.length;
  }

  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const bundleCount = view.getUint32(8, true);
  const streamlineCount = view.getUint32(12, true);
  const pointCount = view.getUint32(16, true);
  const scaleMm = view.getFloat32(20, true);
  if (!Number.isFinite(scaleMm) || scaleMm <= 0) {
    throw new Error('纤维流线坐标缩放比例无效。');
  }

  const idsOffset = 24;
  const countsOffset = idsOffset + streamlineCount * 2;
  const coordsOffset = countsOffset + streamlineCount * 2;
  const aoOffset = coordsOffset + pointCount * 6;
  const hasAo = formatVersion === 2;

  const bundles = new Map();
  const bundleAo = new Map();
  let pointIndex = 0;

  for (let s = 0; s < streamlineCount; s++) {
    const bundleId = view.getUint16(idsOffset + s * 2, true);
    const nPts = view.getUint16(countsOffset + s * 2, true);
    if (nPts < 2 || pointIndex + nPts > pointCount) {
      throw new Error('纤维流线顶点数量无效。');
    }
    const pts = new Float32Array(nPts * 3);
    const ao = new Float32Array(nPts);
    let qx = 0;
    let qy = 0;
    let qz = 0;
    for (let i = 0; i < nPts; i++) {
      const byteAt = coordsOffset + (pointIndex + i) * 6;
      const dx = view.getInt16(byteAt, true);
      const dy = view.getInt16(byteAt + 2, true);
      const dz = view.getInt16(byteAt + 4, true);
      if (i === 0) {
        qx = dx;
        qy = dy;
        qz = dz;
      } else {
        qx += dx;
        qy += dy;
        qz += dz;
      }
      pts[i * 3] = qx * scaleMm;
      pts[i * 3 + 1] = qy * scaleMm;
      pts[i * 3 + 2] = qz * scaleMm;
      ao[i] = hasAo ? raw[aoOffset + pointIndex + i] / 255 : 1.0;
    }
    pointIndex += nPts;

    let list = bundles.get(bundleId);
    if (!list) {
      list = [];
      bundles.set(bundleId, list);
    }
    list.push(pts);

    let aoList = bundleAo.get(bundleId);
    if (!aoList) {
      aoList = [];
      bundleAo.set(bundleId, aoList);
    }
    aoList.push(ao);
  }
  if (pointIndex !== pointCount) {
    throw new Error('纤维流线总点数与清单不一致。');
  }
  return {
    formatVersion,
    hasAo,
    bundleCount,
    streamlineCount,
    pointCount,
    scaleMm,
    bundles,
    bundleAo,
  };
}

/**
 * Build a camera-facing GPU pseudotube ribbon BufferGeometry (2 verts/pt, 2 tris/seg)
 * plus a compact per-streamline AABB cache for fast analytical ray-segment picking.
 */
function buildBundlePseudotubeGeometry(streamlines, aoList = null) {
  let totalPoints = 0;
  let totalSegments = 0;
  for (const pts of streamlines) {
    const n = pts.length / 3;
    if (n < 2) continue;
    totalPoints += n;
    totalSegments += n - 1;
  }

  const vertexCount = totalPoints * 2;
  const positions = new Float32Array(vertexCount * 3);
  const tangents = new Float32Array(vertexCount * 3);
  const sides = new Float32Array(vertexCount);
  const colors = new Float32Array(vertexCount * 3);
  const aos = new Float32Array(vertexCount);
  const indices = new Uint32Array(totalSegments * 6);
  const pickBoxes = new Float32Array(streamlines.length * 6);

  const colorTmp = new THREE.Color();
  let vCursor = 0;
  let iCursor = 0;

  for (let sIdx = 0; sIdx < streamlines.length; sIdx++) {
    const pts = streamlines[sIdx];
    const aoArr = aoList?.[sIdx] || null;
    const n = pts.length / 3;
    if (n < 2) continue;
    const baseVertex = vCursor;

    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;

    for (let i = 0; i < n; i++) {
      const px = pts[i * 3];
      const py = pts[i * 3 + 1];
      const pz = pts[i * 3 + 2];
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
      if (pz < minZ) minZ = pz;
      if (pz > maxZ) maxZ = pz;

      const prev = Math.max(0, i - 1) * 3;
      const next = Math.min(n - 1, i + 1) * 3;
      let tx = pts[next] - pts[prev];
      let ty = pts[next + 1] - pts[prev + 1];
      let tz = pts[next + 2] - pts[prev + 2];
      const tLen = Math.hypot(tx, ty, tz) || 1;
      tx /= tLen;
      ty /= tLen;
      tz /= tLen;

      // Smooth organic taper at cortical termination tips
      const endDist = Math.min(i, n - 1 - i);
      const taper = endDist === 0 ? 0.36 : endDist === 1 ? 0.72 : endDist === 2 ? 0.90 : 1.0;

      // Standard Pajevic & Pierpaoli (1999, MRM) DTI Direction-Encoded Color (DEC):
      // (R, G, B) = (|tx|, |ty|, |tz|) in display sRGB (Red=L-R, Green=A-P, Blue=S-I).
      colorTmp.setRGB(Math.abs(tx), Math.abs(ty), Math.abs(tz), THREE.SRGBColorSpace);

      const aoVal = aoArr ? aoArr[i] : 1.0;

      for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
        const sign = sideIdx === 0 ? -1 : 1;
        const out = vCursor * 3;
        positions[out] = px;
        positions[out + 1] = py;
        positions[out + 2] = pz;
        tangents[out] = tx;
        tangents[out + 1] = ty;
        tangents[out + 2] = tz;
        sides[vCursor] = sign * taper;
        colors[out] = colorTmp.r;
        colors[out + 1] = colorTmp.g;
        colors[out + 2] = colorTmp.b;
        aos[vCursor] = aoVal;
        vCursor++;
      }
    }

    const boxOffset = sIdx * 6;
    pickBoxes[boxOffset] = minX;
    pickBoxes[boxOffset + 1] = minY;
    pickBoxes[boxOffset + 2] = minZ;
    pickBoxes[boxOffset + 3] = maxX;
    pickBoxes[boxOffset + 4] = maxY;
    pickBoxes[boxOffset + 5] = maxZ;

    for (let seg = 0; seg < n - 1; seg++) {
      const a0 = baseVertex + seg * 2;
      const a1 = a0 + 1;
      const b0 = a0 + 2;
      const b1 = a0 + 3;
      indices[iCursor++] = a0;
      indices[iCursor++] = b0;
      indices[iCursor++] = b1;
      indices[iCursor++] = a0;
      indices[iCursor++] = b1;
      indices[iCursor++] = a1;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aTangent', new THREE.BufferAttribute(tangents, 3));
  geometry.setAttribute('aSide', new THREE.BufferAttribute(sides, 1));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aAo', new THREE.BufferAttribute(aos, 1));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingBox();
  if (geometry.boundingBox) {
    geometry.boundingBox.expandByScalar(MAX_TRACT_RADIUS_MM);
  }
  geometry.computeBoundingSphere();
  return { geometry, pickBoxes };
}

function createPseudotubeMaterial(radiusMm) {
  return new THREE.ShaderMaterial({
    vertexShader: PSEUDOTUBE_VERTEX_SHADER,
    fragmentShader: PSEUDOTUBE_FRAGMENT_SHADER,
    uniforms: {
      uRadius: { value: radiusMm },
      uViewportHeight: { value: 900 },
      uTanHalfFov: { value: Math.tan(THREE.MathUtils.degToRad(17)) },
      uBaseColor: { value: new THREE.Color('#ffffff') },
      uEmissive: { value: new THREE.Color(0x000000) },
      uEmissiveIntensity: { value: 0 },
      uUseVertexColor: { value: 1 },
      uOpacity: { value: 1 },
      uAoStrength: { value: 0.84 },
      uIsDark: { value: 0 },
      uHighlightMix: { value: 0 },
    },
    clipping: true,
    transparent: false,
    depthWrite: true,
    side: THREE.DoubleSide,
  });
}

function pointToSegmentDistSq(px, py, pz, ax, ay, az, bx, by, bz) {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const apx = px - ax;
  const apy = py - ay;
  const apz = pz - az;
  const abLenSq = abx * abx + aby * aby + abz * abz;
  let t = abLenSq > 1e-12 ? (apx * abx + apy * aby + apz * abz) / abLenSq : 0;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const dx = ax + t * abx - px;
  const dy = ay + t * aby - py;
  const dz = az + t * abz - pz;
  return dx * dx + dy * dy + dz * dz;
}

/** Fast allocation-free ray vs. padded AABB slab test. */
function rayIntersectsPaddedBox(ox, oy, oz, invDx, invDy, invDz, boxes, offset, pad) {
  const minX = boxes[offset] - pad;
  const minY = boxes[offset + 1] - pad;
  const minZ = boxes[offset + 2] - pad;
  const maxX = boxes[offset + 3] + pad;
  const maxY = boxes[offset + 4] + pad;
  const maxZ = boxes[offset + 5] + pad;

  const tx1 = (minX - ox) * invDx;
  const tx2 = (maxX - ox) * invDx;
  let tMin = Math.min(tx1, tx2);
  let tMax = Math.max(tx1, tx2);

  const ty1 = (minY - oy) * invDy;
  const ty2 = (maxY - oy) * invDy;
  tMin = Math.max(tMin, Math.min(ty1, ty2));
  tMax = Math.min(tMax, Math.max(ty1, ty2));

  const tz1 = (minZ - oz) * invDz;
  const tz2 = (maxZ - oz) * invDz;
  tMin = Math.max(tMin, Math.min(tz1, tz2));
  tMax = Math.min(tMax, Math.max(tz1, tz2));

  return tMax >= Math.max(tMin, 0);
}

/** Pure MNI152 coordinate proximity lookup across decoded streamline bundles (in mm). */
export function sampleStreamlineBundles(bundles, worldPoint, { hitRadiusMm = 4.5 } = {}) {
  if (!bundles || !Array.isArray(worldPoint) || worldPoint.length !== 3) return null;
  const [px, py, pz] = worldPoint;
  if (![px, py, pz].every(Number.isFinite)) return null;
  const hitSq = hitRadiusMm * hitRadiusMm;
  const hits = [];

  for (const [bundleId, streamlines] of bundles) {
    let bestSq = Infinity;
    for (const pts of streamlines) {
      const n = pts.length / 3;
      for (let i = 0; i < n - 1; i++) {
        const dSq = pointToSegmentDistSq(
          px, py, pz,
          pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2],
          pts[(i + 1) * 3], pts[(i + 1) * 3 + 1], pts[(i + 1) * 3 + 2],
        );
        if (dSq < bestSq) bestSq = dSq;
      }
    }
    if (bestSq <= hitSq) {
      hits.push({ id: bundleId, distSq: bestSq });
    }
  }
  hits.sort((a, b) => a.distSq - b.distSq || a.id - b.id);
  const ids = hits.map((item) => item.id);
  return { id: ids[0] ?? null, ids };
}

/**
 * First-class 3D white-matter streamline tractography layer rendered via GPU camera-facing
 * analytical cylinder impostors (MRtrix3-style Pseudotubes) with DTI DEC RGB coloring,
 * baked volumetric Fiber AO, interactive fiber thickness, ray-segment picking, and clipping.
 */
export class TractStreamlineLayer {
  constructor({
    bundles,
    bundleAo = null,
    labels,
    regions,
    clipPlane,
    hemiClipLeft,
    hemiClipRight,
  }) {
    this.group = new THREE.Group();
    this.group.name = 'hcp1065-tract-streamlines';
    this.meshes = new Map();
    this.bundleStreamlines = bundles;
    this.bundleBounds = new Map();
    this.bundlePickBoxes = new Map();
    this.baseColors = new Map();
    this.hemispheres = new Map();
    this.clipPlane = clipPlane;
    this.hemiClipLeft = hemiClipLeft;
    this.hemiClipRight = hemiClipRight;
    this.bounds = new THREE.Box3();
    this.selected = null;
    this.selectedIds = new Set();
    this.hovered = null;
    this.networkRegions = new Set();
    this.networkDimOthers = false;
    this.hemisphereDisplay = normalizeHemisphereDisplay();
    this.explode = 0;
    this.isDarkBackground = false;
    this._viewportHeight = 900;
    this._tanHalfFov = Math.tan(THREE.MathUtils.degToRad(17));
    this.options = {
      opacity: 1,
      depthOpacity: 0.14,
      tractRadius: DEFAULT_TRACT_RADIUS_MM,
      isolate: false,
      wireframe: false,
      clip: 1,
      colorStyle: 'atlas',
      depthReveal: false,
      searchFocusReveal: false,
      suppressAutoFade: false,
    };

    for (const region of regions) {
      const streamlines = bundles.get(region.id);
      if (!streamlines?.length) continue;
      const label = labels.get(region.id);
      const baseColor = new THREE.Color(label?.color || '#6d8fb3');
      this.baseColors.set(region.id, baseColor);
      if (label?.hemisphere === 'left' || label?.hemisphere === 'right') {
        this.hemispheres.set(region.id, label.hemisphere);
      }

      const aoList = bundleAo?.get?.(region.id) || null;
      const { geometry, pickBoxes } = buildBundlePseudotubeGeometry(streamlines, aoList);
      this.bundleBounds.set(region.id, geometry.boundingBox.clone());
      this.bundlePickBoxes.set(region.id, pickBoxes);
      this.bounds.union(geometry.boundingBox);

      const material = createPseudotubeMaterial(this.options.tractRadius);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.userData.regionId = region.id;
      this.meshes.set(region.id, mesh);
      this.group.add(mesh);
    }

    this._explodeAnchors = computeExplodeAnchors(
      regions.filter((r) => this.meshes.has(r.id)),
      (center) => center,
    );
    this._updateAll();
  }

  get displayBounds() {
    const out = new THREE.Box3();
    for (const mesh of this.meshes.values()) {
      if (!mesh.visible) continue;
      const box = this.bundleBounds.get(mesh.userData.regionId);
      if (box) out.union(box.clone().translate(mesh.position));
    }
    return out.isEmpty() ? this.bounds.clone() : out;
  }

  setVisible(visible) {
    this.group.visible = Boolean(visible);
  }

  setViewport(heightPx, fovDeg = 34) {
    const nextHeight = Math.max(1, Number(heightPx) || 900);
    const nextTan = Math.tan(THREE.MathUtils.degToRad((Number(fovDeg) || 34) * 0.5));
    if (
      Math.abs(nextHeight - this._viewportHeight) < 0.5 &&
      Math.abs(nextTan - this._tanHalfFov) < 1e-5
    ) {
      return;
    }
    this._viewportHeight = nextHeight;
    this._tanHalfFov = nextTan;
    for (const mesh of this.meshes.values()) {
      mesh.material.uniforms.uViewportHeight.value = nextHeight;
      mesh.material.uniforms.uTanHalfFov.value = nextTan;
    }
  }

  setBackgroundTone(isDark) {
    const next = Boolean(isDark);
    if (next === this.isDarkBackground) return;
    this.isDarkBackground = next;
    this._updateAll();
  }

  select(id, extraIds = null) {
    const nextIds = new Set();
    let nextPrimary = null;
    if (id instanceof Set || Array.isArray(id)) {
      for (const item of id) {
        const num = Number(item);
        if (Number.isFinite(num)) {
          nextIds.add(num);
          nextPrimary = num;
        }
      }
    } else if (id !== null && id !== undefined && Number.isFinite(Number(id))) {
      nextPrimary = Number(id);
      nextIds.add(nextPrimary);
    }
    if (extraIds) {
      for (const item of extraIds) {
        const num = Number(item);
        if (Number.isFinite(num)) {
          nextIds.add(num);
          if (nextPrimary === null) nextPrimary = num;
        }
      }
    }
    this.selected = nextPrimary;
    this.selectedIds = nextIds;
    this._updateAll();
  }

  setHovered(id) {
    const next = id === null || id === undefined ? null : Number(id);
    if (next === this.hovered) return;
    this.hovered = next;
    this._updateAll();
  }

  setNetworkRegions(ids, dimOthers = false) {
    this.networkRegions = new Set(ids || []);
    this.networkDimOthers = Boolean(dimOthers && this.networkRegions.size);
    this._updateAll();
  }

  setHemisphereDisplay(settings) {
    this.hemisphereDisplay = normalizeHemisphereDisplay(settings);
    this._updateAll();
  }

  setExplode(factor) {
    this.explode = Math.max(0, Math.min(1, Number(factor) || 0));
    this._updateAll();
  }

  setOptions(options = {}) {
    Object.assign(this.options, options);
    this.options.tractRadius = normalizeTractRadius(this.options.tractRadius);
    this._updateAll();
  }

  _displayOffset(id) {
    const side = this.hemispheres.get(id);
    const hx = hemisphereOffset(side, this.hemisphereDisplay);
    if (!this.explode || !this._explodeAnchors) return [hx, 0, 0];
    const [ex, ey, ez] = explodeOffset(id, this.explode, this._explodeAnchors);
    return [hx + ex, ey, ez];
  }

  getDisplayPoint(id, worldPoint) {
    const [ox, oy, oz] = this._displayOffset(id);
    return [worldPoint[0] + ox, worldPoint[1] + oy, worldPoint[2] + oz];
  }

  _updateAll() {
    for (const mesh of this.meshes.values()) {
      this._updateMesh(mesh);
    }
  }

  _updateMesh(mesh) {
    const id = mesh.userData.regionId;
    const side = this.hemispheres.get(id);
    const isSelected = this.selectedIds.has(id);
    const hasSelection = this.selectedIds.size > 0;
    const isHovered = this.hovered === id;
    const hasHover = this.hovered !== null;
    const isInFamily = this.networkRegions.has(id);

    const [ox, oy, oz] = this._displayOffset(id);
    mesh.position.set(ox, oy, oz);

    const visibleByHemi = hemisphereVisible(side, this.hemisphereDisplay);
    mesh.visible = visibleByHemi && (!this.options.isolate || !hasSelection || isSelected);

    const material = mesh.material;
    const uniforms = material.uniforms;
    const style = normalizeColorStyle(this.options.colorStyle);
    const useDec = style === 'atlas';
    const accentHex = getSelectionColor();

    // Fade surrounding bundles on selection, family filter, or idle hover spotlight.
    const autoFadeOnSelection =
      hasSelection &&
      !isSelected &&
      (!this.options.suppressAutoFade || this.options.depthReveal || this.options.searchFocusReveal);
    const familyFaded = this.networkDimOthers && !isInFamily && !isSelected;
    const selectionOrFamilyFaded = autoFadeOnSelection || familyFaded;
    const hoverPreviewLift = selectionOrFamilyFaded && isHovered;
    const hoverSpotlightDim = !hasSelection && !this.networkDimOthers && hasHover && !isHovered;
    const isFaded = (selectionOrFamilyFaded && !isHovered) || hoverSpotlightDim;

    // Faded background fibers drop out of rainbow DEC into neutral silver mist so the
    // hovered bundle, selected bundle, or active fiber family pops clearly in 3D.
    const wantVertexColors = useDec && !isFaded;
    uniforms.uUseVertexColor.value = wantVertexColors ? 1 : 0;

    if (isFaded) {
      const mistHex = this.isDarkBackground ? FADE_MIST_DARK_HEX : FADE_MIST_LIGHT_HEX;
      uniforms.uBaseColor.value.set(mistHex);
    } else if (useDec) {
      uniforms.uBaseColor.value.set(isSelected || isHovered ? '#ffffff' : '#f8f9fa');
    } else if (style === 'soft') {
      const base = this.baseColors.get(id) || new THREE.Color('#6d8fb3');
      if (isSelected) {
        uniforms.uBaseColor.value.set(accentHex);
      } else {
        uniforms.uBaseColor.value.copy(base);
        if (isHovered) uniforms.uBaseColor.value.lerp(new THREE.Color(accentHex), 0.36);
      }
    } else {
      // Ivory highlight style
      if (isSelected) {
        uniforms.uBaseColor.value.set(accentHex);
      } else {
        uniforms.uBaseColor.value.set(IVORY_HEX);
        if (isHovered) uniforms.uBaseColor.value.lerp(new THREE.Color(accentHex), 0.42);
      }
    }

    const rawDepthOpacity = Number.isFinite(this.options.depthOpacity)
      ? this.options.depthOpacity
      : 0.14;
    const scaledSelectionFade = Math.max(0.035, Math.min(0.32, rawDepthOpacity * 0.52));
    const fadeTarget = hoverSpotlightDim
      ? 0.22
      : familyFaded
        ? 0.055
        : scaledSelectionFade;
    const nextOpacity = isFaded
      ? Math.min(this.options.opacity, fadeTarget)
      : hoverPreviewLift
        ? Math.min(this.options.opacity, 0.96)
        : this.options.opacity;

    const radiusScale = isHovered
      ? (hoverPreviewLift ? 1.16 : 1.24)
      : isSelected
        ? 1.18
        : hoverSpotlightDim
          ? 0.92
          : 1.0;

    uniforms.uRadius.value = this.options.tractRadius * radiusScale;
    uniforms.uViewportHeight.value = this._viewportHeight;
    uniforms.uTanHalfFov.value = this._tanHalfFov;
    uniforms.uOpacity.value = nextOpacity;
    uniforms.uIsDark.value = this.isDarkBackground ? 1 : 0;
    uniforms.uAoStrength.value = isSelected
      ? 0.26
      : isHovered
        ? 0.28
        : isFaded
          ? 0.28
          : 0.84;

    if (isHovered && !isSelected) {
      uniforms.uEmissive.value.set(accentHex);
      uniforms.uEmissiveIntensity.value = hoverPreviewLift ? 0.20 : 0.14;
      uniforms.uHighlightMix.value = hoverPreviewLift ? 0.40 : 0.36;
    } else if (isSelected) {
      uniforms.uEmissive.value.set(accentHex);
      uniforms.uEmissiveIntensity.value = useDec ? 0.12 : 0.18;
      uniforms.uHighlightMix.value = isHovered ? 0.30 : 0.18;
    } else {
      uniforms.uEmissive.value.set(0x000000);
      uniforms.uEmissiveIntensity.value = 0;
      uniforms.uHighlightMix.value = 0;
    }

    let needsMaterialUpdate = false;
    const nextTransparent = nextOpacity < 1;
    material.opacity = nextOpacity;
    if (material.transparent !== nextTransparent) {
      material.transparent = nextTransparent;
      needsMaterialUpdate = true;
    }
    material.depthWrite = !nextTransparent;
    material.wireframe = Boolean(this.options.wireframe);

    const planes = [];
    if (this.options.clip < 1) {
      if (ox || oy || oz) {
        const shifted =
          mesh.userData.shiftedClipPlane ||
          (mesh.userData.shiftedClipPlane = this.clipPlane.clone());
        shifted.copy(this.clipPlane);
        shifted.constant -= shifted.normal.x * ox + shifted.normal.y * oy + shifted.normal.z * oz;
        planes.push(shifted);
      } else {
        planes.push(this.clipPlane);
      }
    }
    // Clip midline crossing bundles (e.g. Corpus Callosum, MCP) cleanly at x = 0 in single-hemisphere view.
    if (!side && this.hemisphereDisplay.mode === 'left' && this.hemiClipLeft) {
      planes.push(this.hemiClipLeft);
    } else if (!side && this.hemisphereDisplay.mode === 'right' && this.hemiClipRight) {
      planes.push(this.hemiClipRight);
    }
    const prevClipCount = material.clippingPlanes?.length || 0;
    material.clippingPlanes = planes;
    if (prevClipCount !== planes.length) {
      needsMaterialUpdate = true;
    }
    if (needsMaterialUpdate) {
      material.needsUpdate = true;
    }
    mesh.renderOrder = isHovered || isSelected ? 3 : (this.networkDimOthers && isInFamily ? 2 : 0);
  }

  /**
   * Fast AABB-accelerated analytical ray-to-segment picking across fine 3D streamlines.
   * Gives responsive hover/click even on ultra-fine hair-width fibers while preferring
   * active foreground bundles over faded background ghosts.
   */
  pick(raycaster) {
    if (!this.group.visible || !raycaster?.ray) return null;
    const hitRadius = Math.max(this.options.tractRadius * 6.5, 1.5);
    const hitRadiusSq = hitRadius * hitRadius;

    const worldOrigin = raycaster.ray.origin;
    const dir = raycaster.ray.direction;
    const invDx = Math.abs(dir.x) > 1e-9 ? 1 / dir.x : 1e12;
    const invDy = Math.abs(dir.y) > 1e-9 ? 1 / dir.y : 1e12;
    const invDz = Math.abs(dir.z) > 1e-9 ? 1 / dir.z : 1e12;

    const localRay = new THREE.Ray();
    localRay.direction.copy(dir);
    const paddedBundleBox = new THREE.Box3();
    const vA = new THREE.Vector3();
    const vB = new THREE.Vector3();
    const ptOnRay = new THREE.Vector3();
    const ptOnSeg = new THREE.Vector3();

    let bestPrimary = null;
    let bestPrimaryDepthSq = Infinity;
    let bestFallback = null;
    let bestFallbackDepthSq = Infinity;

    for (const [id, mesh] of this.meshes) {
      if (!mesh.visible) continue;
      const box = this.bundleBounds.get(id);
      if (!box) continue;

      const ox = mesh.position.x;
      const oy = mesh.position.y;
      const oz = mesh.position.z;
      localRay.origin.set(worldOrigin.x - ox, worldOrigin.y - oy, worldOrigin.z - oz);

      paddedBundleBox.copy(box).expandByScalar(hitRadius);
      if (!localRay.intersectsBox(paddedBundleBox)) continue;

      const streamlines = this.bundleStreamlines.get(id);
      const pickBoxes = this.bundlePickBoxes.get(id);
      if (!streamlines || !pickBoxes) continue;

      const side = this.hemispheres.get(id);
      const isDimmed =
        (this.selectedIds.size > 0 && !this.selectedIds.has(id) && !this.options.suppressAutoFade) ||
        (this.networkDimOthers && !this.networkRegions.has(id) && !this.selectedIds.has(id));

      const lox = localRay.origin.x;
      const loy = localRay.origin.y;
      const loz = localRay.origin.z;

      for (let sIdx = 0; sIdx < streamlines.length; sIdx++) {
        if (!rayIntersectsPaddedBox(lox, loy, loz, invDx, invDy, invDz, pickBoxes, sIdx * 6, hitRadius)) {
          continue;
        }
        const pts = streamlines[sIdx];
        const n = pts.length / 3;
        for (let i = 0; i < n - 1; i++) {
          vA.set(pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]);
          vB.set(pts[(i + 1) * 3], pts[(i + 1) * 3 + 1], pts[(i + 1) * 3 + 2]);
          const distSq = localRay.distanceSqToSegment(vA, vB, ptOnRay, ptOnSeg);
          if (distSq > hitRadiusSq) continue;

          // Ignore points behind the camera
          const alongRay =
            (ptOnRay.x - lox) * dir.x + (ptOnRay.y - loy) * dir.y + (ptOnRay.z - loz) * dir.z;
          if (alongRay < 0) continue;

          if (this.options.clip < 1 && this.clipPlane.distanceToPoint(ptOnSeg) < 0) continue;
          if (!side && this.hemisphereDisplay.mode === 'left' && ptOnSeg.x > 0) continue;
          if (!side && this.hemisphereDisplay.mode === 'right' && ptOnSeg.x < 0) continue;

          const depthSq = alongRay * alongRay + distSq * 4;
          if (!isDimmed) {
            if (depthSq < bestPrimaryDepthSq) {
              bestPrimaryDepthSq = depthSq;
              bestPrimary = {
                id,
                point: ptOnSeg.clone(),
                displayPoint: new THREE.Vector3(ptOnSeg.x + ox, ptOnSeg.y + oy, ptOnSeg.z + oz),
              };
            }
          } else if (depthSq < bestFallbackDepthSq) {
            bestFallbackDepthSq = depthSq;
            bestFallback = {
              id,
              point: ptOnSeg.clone(),
              displayPoint: new THREE.Vector3(ptOnSeg.x + ox, ptOnSeg.y + oy, ptOnSeg.z + oz),
            };
          }
        }
      }
    }

    return bestPrimary || bestFallback;
  }

  /** Find nearest fiber bundles to an MNI152 world coordinate (in mm). */
  lookupCoordinate(worldPoint, { hitRadiusMm = 4.5, nearbyRadiusMm = 12.0 } = {}) {
    if (!Array.isArray(worldPoint) || worldPoint.length !== 3) return null;
    const [px, py, pz] = worldPoint;
    if (![px, py, pz].every(Number.isFinite)) return null;
    const expanded = this.bounds.clone().expandByScalar(nearbyRadiusMm);
    if (!expanded.containsPoint(new THREE.Vector3(px, py, pz))) return null;

    const hitSq = hitRadiusMm * hitRadiusMm;
    const nearbySq = nearbyRadiusMm * nearbyRadiusMm;
    const matches = [];

    for (const [bundleId, streamlines] of this.bundleStreamlines) {
      const box = this.bundleBounds.get(bundleId);
      if (!box) continue;
      if (
        px < box.min.x - nearbyRadiusMm || px > box.max.x + nearbyRadiusMm ||
        py < box.min.y - nearbyRadiusMm || py > box.max.y + nearbyRadiusMm ||
        pz < box.min.z - nearbyRadiusMm || pz > box.max.z + nearbyRadiusMm
      ) {
        continue;
      }
      let bestSq = Infinity;
      let bestPt = null;
      for (const pts of streamlines) {
        const n = pts.length / 3;
        for (let i = 0; i < n - 1; i++) {
          const ax = pts[i * 3];
          const ay = pts[i * 3 + 1];
          const az = pts[i * 3 + 2];
          const bx = pts[(i + 1) * 3];
          const by = pts[(i + 1) * 3 + 1];
          const bz = pts[(i + 1) * 3 + 2];
          const dSq = pointToSegmentDistSq(px, py, pz, ax, ay, az, bx, by, bz);
          if (dSq < bestSq) {
            bestSq = dSq;
            bestPt = [(ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5];
          }
        }
      }
      if (bestSq <= nearbySq) {
        matches.push({
          id: bundleId,
          distanceMM: Math.sqrt(bestSq),
          hit: bestSq <= hitSq,
          point: bestPt || [...worldPoint],
        });
      }
    }

    matches.sort((a, b) => a.distanceMM - b.distanceMM || a.id - b.id);
    const hits = matches.filter((m) => m.hit);
    const candidates = matches.slice(0, 8).map((m) => ({
      id: m.id,
      relation: m.hit ? 'contains' : 'nearby',
      distanceMM: m.distanceMM,
      point: m.point,
    }));
    return {
      point: [...worldPoint],
      id: hits[0]?.id ?? null,
      ids: hits.map((m) => m.id),
      candidates,
    };
  }

  /** Export all selected bundles as genuine 3D 4-sided cylindrical tubes in Wavefront OBJ format. */
  exportSelected() {
    const ids = this.selectedIds.size ? [...this.selectedIds] : (this.selected !== null ? [this.selected] : []);
    const entries = ids.map(id => [id, this.bundleStreamlines.get(id)]).filter(([, sls]) => Boolean(sls?.length));
    if (!entries.length) return '';
    const radius = this.options.tractRadius || DEFAULT_TRACT_RADIUS_MM;
    const sides = 4;
    const cosTable = [1, 0, -1, 0];
    const sinTable = [0, 1, 0, -1];
    const lines = [
      `# 3D_brain white-matter tract bundle ${ids.join(',')}; MNI152NLin6Asym world RAS mm`,
    ];
    let vBase = 1;
    for (const [bundleId, streamlines] of entries) {
      lines.push(`o tract_${bundleId}`);
      for (const pts of streamlines) {
        const n = pts.length / 3;
        if (n < 2) continue;
        let nx = 0;
        let ny = 0;
        let nz = 1;
        for (let i = 0; i < n; i++) {
          const px = pts[i * 3];
          const py = pts[i * 3 + 1];
          const pz = pts[i * 3 + 2];
          const prev = Math.max(0, i - 1) * 3;
          const next = Math.min(n - 1, i + 1) * 3;
          let tx = pts[next] - pts[prev];
          let ty = pts[next + 1] - pts[prev + 1];
          let tz = pts[next + 2] - pts[prev + 2];
          const tLen = Math.hypot(tx, ty, tz) || 1;
          tx /= tLen;
          ty /= tLen;
          tz /= tLen;
          if (i === 0) {
            const ux = Math.abs(tx) < 0.85 ? 1 : 0;
            const uy = Math.abs(tx) < 0.85 ? 0 : 1;
            nx = -tz * uy;
            ny = tz * ux;
            nz = tx * uy - ty * ux;
            const nLen = Math.hypot(nx, ny, nz) || 1;
            nx /= nLen;
            ny /= nLen;
            nz /= nLen;
          } else {
            const dot = nx * tx + ny * ty + nz * tz;
            nx -= dot * tx;
            ny -= dot * ty;
            nz -= dot * tz;
            const nLen = Math.hypot(nx, ny, nz);
            if (nLen > 1e-6) {
              nx /= nLen;
              ny /= nLen;
              nz /= nLen;
            }
          }
          const bx = ty * nz - tz * ny;
          const by = tz * nx - tx * nz;
          const bz = tx * ny - ty * nx;
          const endDist = Math.min(i, n - 1 - i);
          const r = radius * (endDist === 0 ? 0.45 : endDist === 1 ? 0.78 : 1.0);
          for (let s = 0; s < sides; s++) {
            const rx = cosTable[s] * nx + sinTable[s] * bx;
            const ry = cosTable[s] * ny + sinTable[s] * by;
            const rz = cosTable[s] * nz + sinTable[s] * bz;
            lines.push(`v ${(px + r * rx).toFixed(3)} ${(py + r * ry).toFixed(3)} ${(pz + r * rz).toFixed(3)}`);
          }
        }
        for (let seg = 0; seg < n - 1; seg++) {
          const rA = vBase + seg * sides;
          const rB = rA + sides;
          for (let s = 0; s < sides; s++) {
            const ns = (s + 1) % sides;
            lines.push(`f ${rA + s} ${rB + s} ${rB + ns}`);
            lines.push(`f ${rA + s} ${rB + ns} ${rA + ns}`);
          }
        }
        vBase += n * sides;
      }
    }
    return lines.join('\n') + '\n';
  }

  dispose() {
    for (const mesh of this.meshes.values()) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.meshes.clear();
    this.bundlePickBoxes.clear();
    this.group.clear();
    this.group.removeFromParent();
  }
}
