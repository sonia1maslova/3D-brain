/**
 * Screen-space anti-aliased variable-width polyline ribbon renderer for cortical
 * parcel boundaries and continuous significance iso-contours.
 */

import * as THREE from 'three';

const MIN_POINT_DIST_SQ = 1e-10;

const CONTOUR_RIBBON_VERTEX_SHADER = `
  attribute vec3 aPrev;
  attribute vec3 aNext;
  attribute vec3 aNormal;
  attribute float aSide;
  attribute float aCap;

  uniform float uWidthPx;
  uniform vec2 uViewport;
  uniform float uDepthBias;

  varying float vAcrossPx;
  varying float vFacing;

  void main() {
    vec3 rawViewNormal = normalMatrix * aNormal;
    float normalLen = length(rawViewNormal);
    vec3 viewNormal = normalLen > 1e-5 ? (rawViewNormal / normalLen) : vec3(0.0, 0.0, 1.0);
    vFacing = dot(viewNormal, vec3(0.0, 0.0, 1.0));

    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vec4 mvPrev = modelViewMatrix * vec4(aPrev, 1.0);
    vec4 mvNext = modelViewMatrix * vec4(aNext, 1.0);

    // Subtle outward normal lift + view-space Z bias avoids z-fighting on folded sulci.
    vec3 lift = viewNormal * 0.06;
    mvPos.xyz += lift;
    mvPrev.xyz += lift;
    mvNext.xyz += lift;
    mvPos.z += uDepthBias;
    mvPrev.z += uDepthBias;
    mvNext.z += uDepthBias;

    vec4 clipPos = projectionMatrix * mvPos;
    vec4 clipPrev = projectionMatrix * mvPrev;
    vec4 clipNext = projectionMatrix * mvNext;

    vec2 viewport = max(uViewport, vec2(1.0));
    float wPos = abs(clipPos.w) > 1e-5 ? clipPos.w : 1.0;
    float wPrev = abs(clipPrev.w) > 1e-5 ? clipPrev.w : 1.0;
    float wNext = abs(clipNext.w) > 1e-5 ? clipNext.w : 1.0;

    vec2 screenPos = (clipPos.xy / wPos) * 0.5 * viewport;
    vec2 screenPrev = (clipPrev.xy / wPrev) * 0.5 * viewport;
    vec2 screenNext = (clipNext.xy / wNext) * 0.5 * viewport;

    vec2 deltaPrev = screenPos - screenPrev;
    vec2 deltaNext = screenNext - screenPos;
    float lenPrev = length(deltaPrev);
    float lenNext = length(deltaNext);

    bool hasPrev = aCap > -0.5 && lenPrev > 1e-4;
    bool hasNext = aCap < 0.5 && lenNext > 1e-4;

    vec2 dirPrev = hasPrev ? (deltaPrev / lenPrev) : vec2(1.0, 0.0);
    vec2 dirNext = hasNext ? (deltaNext / lenNext) : vec2(1.0, 0.0);

    vec2 miterDir;
    float miterScale = 1.0;

    if (hasPrev && hasNext) {
      vec2 normalPrev = vec2(-dirPrev.y, dirPrev.x);
      vec2 tangent = dirPrev + dirNext;
      float tangentLen = length(tangent);
      if (tangentLen > 1e-4) {
        tangent /= tangentLen;
        miterDir = vec2(-tangent.y, tangent.x);
        float denom = max(abs(dot(miterDir, normalPrev)), 0.15);
        miterScale = min(1.0 / denom, 1.8);
      } else {
        miterDir = normalPrev;
        miterScale = 1.0;
      }
    } else if (hasNext) {
      miterDir = vec2(-dirNext.y, dirNext.x);
    } else if (hasPrev) {
      miterDir = vec2(-dirPrev.y, dirPrev.x);
    } else {
      miterDir = vec2(0.0, 1.0);
    }

    float halfTotalPx = uWidthPx * 0.5 + 1.15;
    vec2 offsetPx = miterDir * (halfTotalPx * miterScale * aSide);

    clipPos.xy += (offsetPx * 2.0 / viewport) * clipPos.w;
    vAcrossPx = halfTotalPx * aSide;
    gl_Position = clipPos;
  }
`;

const CONTOUR_RIBBON_FRAGMENT_SHADER = `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uWidthPx;

  varying float vAcrossPx;
  varying float vFacing;

  void main() {
    float halfW = max(uWidthPx * 0.5, 0.25);
    float cov = 1.0 - smoothstep(halfW - 0.85, halfW + 0.85, abs(vAcrossPx));
    float facingFade = smoothstep(-0.08, 0.16, vFacing);
    float alpha = clamp(uOpacity * cov * facingFade, 0.0, 1.0);
    if (alpha <= 0.002) discard;

    gl_FragColor = vec4(uColor, alpha);
    #include <colorspace_fragment>
  }
`;

function sanitizeChainPoints(chain) {
  if (!chain || !chain.positions || chain.positions.length < 6) return null;

  const rawPos = chain.positions;
  const rawNorm = chain.normals;
  const rawCount = Math.floor(rawPos.length / 3);
  const cleanPos = [];
  const cleanNorm = [];

  for (let i = 0; i < rawCount; i++) {
    const at = i * 3;
    const x = rawPos[at];
    const y = rawPos[at + 1];
    const z = rawPos[at + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      continue;
    }

    const keptCount = cleanPos.length;
    if (keptCount >= 3) {
      const dx = x - cleanPos[keptCount - 3];
      const dy = y - cleanPos[keptCount - 2];
      const dz = z - cleanPos[keptCount - 1];
      if (dx * dx + dy * dy + dz * dz < MIN_POINT_DIST_SQ) {
        continue;
      }
    }

    let nx = 0;
    let ny = 0;
    let nz = 1;
    if (rawNorm && at + 2 < rawNorm.length) {
      const rx = rawNorm[at];
      const ry = rawNorm[at + 1];
      const rz = rawNorm[at + 2];
      const len = Math.hypot(rx, ry, rz);
      if (Number.isFinite(len) && len > 1e-12) {
        const invLen = 1 / len;
        nx = rx * invLen;
        ny = ry * invLen;
        nz = rz * invLen;
      }
    }

    cleanPos.push(x, y, z);
    cleanNorm.push(nx, ny, nz);
  }

  let count = cleanPos.length / 3;
  let closed = Boolean(chain.closed);

  // Drop duplicated closing endpoint on closed loops so the closing segment has non-zero length.
  if (closed && count > 2) {
    const last = (count - 1) * 3;
    const dx = cleanPos[last] - cleanPos[0];
    const dy = cleanPos[last + 1] - cleanPos[1];
    const dz = cleanPos[last + 2] - cleanPos[2];
    if (dx * dx + dy * dy + dz * dz < MIN_POINT_DIST_SQ) {
      cleanPos.length = last;
      cleanNorm.length = last;
      count--;
    }
  }

  if (count < 2) return null;
  if (closed && count < 3) {
    closed = false;
  }

  return {
    positions: cleanPos,
    normals: cleanNorm,
    count,
    closed,
  };
}

/**
 * Convert an array of chained cortical polylines into a single indexed
 * THREE.BufferGeometry suitable for screen-space anti-aliased ribbon extrusion.
 */
export function buildContourRibbonGeometry(chains) {
  const geometry = new THREE.BufferGeometry();
  const prepared = [];
  let totalVertices = 0;
  let totalIndices = 0;

  if (Array.isArray(chains)) {
    for (let i = 0; i < chains.length; i++) {
      const sanitized = sanitizeChainPoints(chains[i]);
      if (!sanitized) continue;
      prepared.push(sanitized);
      totalVertices += sanitized.count * 2;
      const segmentCount = sanitized.closed ? sanitized.count : sanitized.count - 1;
      totalIndices += segmentCount * 6;
    }
  }

  if (totalVertices === 0) {
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(0), 3));
    geometry.setAttribute('aPrev', new THREE.Float32BufferAttribute(new Float32Array(0), 3));
    geometry.setAttribute('aNext', new THREE.Float32BufferAttribute(new Float32Array(0), 3));
    geometry.setAttribute('aNormal', new THREE.Float32BufferAttribute(new Float32Array(0), 3));
    geometry.setAttribute('aSide', new THREE.Float32BufferAttribute(new Float32Array(0), 1));
    geometry.setAttribute('aCap', new THREE.Float32BufferAttribute(new Float32Array(0), 1));
    geometry.setIndex(new THREE.Uint32BufferAttribute(new Uint32Array(0), 1));
    geometry.setDrawRange(0, 0);
    return geometry;
  }

  const posArray = new Float32Array(totalVertices * 3);
  const prevArray = new Float32Array(totalVertices * 3);
  const nextArray = new Float32Array(totalVertices * 3);
  const normArray = new Float32Array(totalVertices * 3);
  const sideArray = new Float32Array(totalVertices);
  const capArray = new Float32Array(totalVertices);
  const indexArray = new Uint32Array(totalIndices);

  let vertOffset = 0;
  let idxOffset = 0;

  for (let c = 0; c < prepared.length; c++) {
    const { positions, normals, count, closed } = prepared[c];
    const baseVertex = vertOffset;

    for (let i = 0; i < count; i++) {
      const prevIdx = closed ? (i - 1 + count) % count : Math.max(0, i - 1);
      const nextIdx = closed ? (i + 1) % count : Math.min(count - 1, i + 1);

      let cap = 0;
      if (!closed && i === 0) {
        cap = -1;
      } else if (!closed && i === count - 1) {
        cap = 1;
      }

      const curAt = i * 3;
      const prevAt = prevIdx * 3;
      const nextAt = nextIdx * 3;

      for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
        const out3 = vertOffset * 3;
        posArray[out3] = positions[curAt];
        posArray[out3 + 1] = positions[curAt + 1];
        posArray[out3 + 2] = positions[curAt + 2];

        prevArray[out3] = positions[prevAt];
        prevArray[out3 + 1] = positions[prevAt + 1];
        prevArray[out3 + 2] = positions[prevAt + 2];

        nextArray[out3] = positions[nextAt];
        nextArray[out3 + 1] = positions[nextAt + 1];
        nextArray[out3 + 2] = positions[nextAt + 2];

        normArray[out3] = normals[curAt];
        normArray[out3 + 1] = normals[curAt + 1];
        normArray[out3 + 2] = normals[curAt + 2];

        sideArray[vertOffset] = sideIdx === 0 ? -1 : 1;
        capArray[vertOffset] = cap;
        vertOffset++;
      }
    }

    const segmentCount = closed ? count : count - 1;
    for (let seg = 0; seg < segmentCount; seg++) {
      const nextSeg = (seg + 1) % count;
      const v0 = baseVertex + seg * 2;
      const v1 = v0 + 1;
      const v2 = baseVertex + nextSeg * 2;
      const v3 = v2 + 1;

      indexArray[idxOffset++] = v0;
      indexArray[idxOffset++] = v1;
      indexArray[idxOffset++] = v2;

      indexArray[idxOffset++] = v1;
      indexArray[idxOffset++] = v3;
      indexArray[idxOffset++] = v2;
    }
  }

  geometry.setAttribute('position', new THREE.Float32BufferAttribute(posArray, 3));
  geometry.setAttribute('aPrev', new THREE.Float32BufferAttribute(prevArray, 3));
  geometry.setAttribute('aNext', new THREE.Float32BufferAttribute(nextArray, 3));
  geometry.setAttribute('aNormal', new THREE.Float32BufferAttribute(normArray, 3));
  geometry.setAttribute('aSide', new THREE.Float32BufferAttribute(sideArray, 1));
  geometry.setAttribute('aCap', new THREE.Float32BufferAttribute(capArray, 1));
  geometry.setIndex(new THREE.Uint32BufferAttribute(indexArray, 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  return geometry;
}

/**
 * Create a screen-space anti-aliased variable-width polyline ribbon ShaderMaterial
 * with straight-RGBA transparent-export-safe CustomBlending.
 */
export function createContourRibbonMaterial({
  color = '#0f172a',
  opacity = 0.92,
  widthPx = 2.0,
  depthBias = 0.35,
} = {}) {
  return new THREE.ShaderMaterial({
    vertexShader: CONTOUR_RIBBON_VERTEX_SHADER,
    fragmentShader: CONTOUR_RIBBON_FRAGMENT_SHADER,
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: opacity },
      uWidthPx: { value: widthPx },
      uViewport: { value: new THREE.Vector2(1024, 1024) },
      uDepthBias: { value: depthBias },
    },
    transparent: true,
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    // Straight RGB weighted by alpha once for clean transparent PNG export.
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendEquationAlpha: THREE.AddEquation,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
}
