/**
 * Analytical 2D Cortical Unfolded Flatmap & Equal-Area Mollweide Projection.
 *
 * Projects existing closed inflated cortical meshes (fs_LR 32k / fsaverage5,
 * Euler characteristic = 2) directly onto 2D publication planes with zero extra
 * static mesh downloads:
 * - 'flatmap': Lateral-pole-centered azimuthal equidistant cortical unfolding
 *   placing the medial wall along the outer rim with smooth peripheral relaxation.
 * - 'mollweide': Exact analytical equal-area Mollweide cartographic projection
 *   solving 2*theta + sin(2*theta) = pi * sin(phi) via Newton-Raphson.
 */

function computeCentroidAndRadii(positions) {
  const vertexCount = Math.floor(positions.length / 3);
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (let i = 0; i < vertexCount; i++) {
    cx += positions[i * 3];
    cy += positions[i * 3 + 1];
    cz += positions[i * 3 + 2];
  }
  const invCount = vertexCount > 0 ? 1 / vertexCount : 1;
  cx *= invCount;
  cy *= invCount;
  cz *= invCount;

  let sx = 0;
  let sy = 0;
  let sz = 0;
  for (let i = 0; i < vertexCount; i++) {
    const dx = Math.abs(positions[i * 3] - cx);
    const dy = Math.abs(positions[i * 3 + 1] - cy);
    const dz = Math.abs(positions[i * 3 + 2] - cz);
    if (dx > sx) sx = dx;
    if (dy > sy) sy = dy;
    if (dz > sz) sz = dz;
  }
  return {
    cx,
    cy,
    cz,
    rx: sx > 1e-6 ? sx : 1,
    ry: sy > 1e-6 ? sy : 1,
    rz: sz > 1e-6 ? sz : 1,
  };
}

function solveMollweideTheta(sinPhi) {
  const target = Math.PI * sinPhi;
  if (Math.abs(sinPhi) >= 0.999999) {
    return (Math.PI * 0.5) * Math.sign(sinPhi);
  }
  let theta = Math.asin(sinPhi);
  for (let iter = 0; iter < 8; iter++) {
    const f = 2 * theta + Math.sin(2 * theta) - target;
    const df = 2 + 2 * Math.cos(2 * theta);
    if (Math.abs(df) < 1e-9) break;
    const delta = f / df;
    theta -= delta;
    if (Math.abs(delta) < 1e-7) break;
  }
  return theta;
}

/**
 * Project one inflated hemisphere onto 2D coordinates (u, v) and drop triangles
 * that cross the medial cut meridian so zero streaking artifacts appear.
 */
export function projectHemisphereTo2D(positions, indices, hemi = 'left', mode = 'flatmap') {
  const vertexCount = Math.floor(positions.length / 3);
  const { cx, cy, cz, rx, ry, rz } = computeCentroidAndRadii(positions);
  const uv = new Float32Array(vertexCount * 2);
  const isLeft = hemi === 'left';
  // Left lateral faces -X; right lateral faces +X.
  const lateralSign = isLeft ? -1 : 1;

  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;

  for (let i = 0; i < vertexCount; i++) {
    // Normalize onto a smooth anatomical ellipsoid sphere before projection.
    const nx = (positions[i * 3] - cx) / rx;
    const ny = (positions[i * 3 + 1] - cy) / ry;
    const nz = (positions[i * 3 + 2] - cz) / rz;
    const len = Math.hypot(nx, ny, nz) || 1;
    const sx = nx / len;
    const sy = ny / len;
    const sz = nz / len;

    // Coordinates in the lateral-centered frame:
    // forward (+L) points straight out the lateral pole;
    // medial wall lies opposite (-L), cleanly forming the cut boundary.
    const forward = sx * lateralSign;
    // Flip anterior-posterior horizontally between L and R so both flatmaps sit
    // symmetrically facing each other (anterior toward the outer/top flanks).
    const horiz = isLeft ? -sy : sy;
    const vert = sz;

    let u = 0;
    let v = 0;

    if (mode === 'mollweide') {
      const sinPhi = Math.max(-1, Math.min(1, vert));
      const lambda = Math.atan2(horiz, forward);
      const theta = solveMollweideTheta(sinPhi);
      const root2 = Math.SQRT2;
      u = (2 * root2 / Math.PI) * lambda * Math.cos(theta);
      v = root2 * Math.sin(theta);
    } else {
      // Azimuthal equidistant cortical unfolding centered on lateral convexity
      // with gentle horizontal elongation matching HCP flatmap proportions.
      const clampedFwd = Math.max(-1, Math.min(1, forward));
      const angularDist = Math.acos(clampedFwd);
      const planarLen = Math.hypot(horiz, vert);
      const radius = angularDist / Math.PI;
      if (planarLen > 1e-8) {
        const relaxed = Math.pow(radius, 0.92);
        u = (horiz / planarLen) * relaxed * 1.28;
        v = (vert / planarLen) * relaxed * 0.96;
      }
    }

    uv[i * 2] = u;
    uv[i * 2 + 1] = v;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }

  // Filter out triangles crossing the cut seam or overly stretched peripheral edges.
  const spanU = Math.max(1e-6, maxU - minU);
  const spanV = Math.max(1e-6, maxV - minV);
  const seamJumpU = mode === 'mollweide' ? spanU * 0.32 : spanU * 0.24;
  const seamJumpV = mode === 'mollweide' ? spanV * 0.35 : spanV * 0.24;
  const kept = [];

  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t];
    const b = indices[t + 1];
    const c = indices[t + 2];
    const ua = uv[a * 2];
    const va = uv[a * 2 + 1];
    const ub = uv[b * 2];
    const vb = uv[b * 2 + 1];
    const uc = uv[c * 2];
    const vc = uv[c * 2 + 1];

    const maxDu = Math.max(Math.abs(ua - ub), Math.abs(ub - uc), Math.abs(uc - ua));
    const maxDv = Math.max(Math.abs(va - vb), Math.abs(vb - vc), Math.abs(vc - va));
    if (maxDu > seamJumpU || maxDv > seamJumpV) continue;

    // Ensure consistent front-facing winding in 2D (+Z normal toward orthographic camera).
    const crossZ = (ub - ua) * (vc - va) - (vb - va) * (uc - ua);
    if (crossZ >= 0) {
      kept.push(a, b, c);
    } else {
      kept.push(a, c, b);
    }
  }

  return {
    uv,
    keptIndices: Uint32Array.from(kept),
    bounds: { minU, maxU, minV, maxV, spanU, spanV },
  };
}

/**
 * Build flat 3D BufferGeometry arrays (z = 0) centered at origin and scaled to
 * physical-friendly span for rendering through Studio's single offscreen WebGLRenderer.
 */
export function buildFlatmapBuffers(positions, indices, hemi = 'left', mode = 'flatmap') {
  const projected = projectHemisphereTo2D(positions, indices, hemi, mode);
  const { uv, keptIndices, bounds } = projected;
  const vertexCount = Math.floor(uv.length / 2);
  const centerU = (bounds.minU + bounds.maxU) * 0.5;
  const centerV = (bounds.minV + bounds.maxV) * 0.5;
  const targetHalfSpan = 72;
  const normScale = targetHalfSpan / Math.max(bounds.spanU * 0.5, bounds.spanV * 0.5, 1e-6);

  const positions3D = new Float32Array(vertexCount * 3);
  for (let i = 0; i < vertexCount; i++) {
    positions3D[i * 3] = (uv[i * 2] - centerU) * normScale;
    positions3D[i * 3 + 1] = (uv[i * 2 + 1] - centerV) * normScale;
    positions3D[i * 3 + 2] = 0;
  }

  return {
    positions3D,
    uv,
    indices: keptIndices,
    spanU: bounds.spanU * normScale,
    spanV: bounds.spanV * normScale,
    bounds,
  };
}

/**
 * Extract crisp pure-vector SVG parcel boundary polylines on top of a 2D flatmap
 * (for pycortex-style ROI outlines overlaid in Hybrid SVG exports).
 */
export function buildFlatmapBorderSvg(
  uv,
  keptIndices,
  labels,
  bounds,
  boxMm,
  { stroke = '#1e293b', strokeWidth = 0.16, opacity = 0.42 } = {}
) {
  if (!uv || !keptIndices || !labels || !boxMm) return '';
  const { minU, spanU, maxV, spanV } = bounds;
  const scaleX = boxMm.w / Math.max(spanU, 1e-6);
  const scaleY = boxMm.h / Math.max(spanV, 1e-6);
  const scale = Math.min(scaleX, scaleY);
  const offsetX = boxMm.x + (boxMm.w - spanU * scale) * 0.5;
  const offsetY = boxMm.y + (boxMm.h - spanV * scale) * 0.5;

  const toX = vertex => (offsetX + (uv[vertex * 2] - minU) * scale).toFixed(2);
  const toY = vertex => (offsetY + (maxV - uv[vertex * 2 + 1]) * scale).toFixed(2);

  const edgeSegments = [];
  const seenEdges = new Set();

  for (let t = 0; t < keptIndices.length; t += 3) {
    const tri = [keptIndices[t], keptIndices[t + 1], keptIndices[t + 2]];
    const la = labels[tri[0]] || 0;
    const lb = labels[tri[1]] || 0;
    const lc = labels[tri[2]] || 0;
    if (la === lb && lb === lc) continue;

    // Collect edges shared between two differently labeled vertices (or medial wall edge).
    const pairs = [[tri[0], tri[1]], [tri[1], tri[2]], [tri[2], tri[0]]];
    for (const [v1, v2] of pairs) {
      const l1 = labels[v1] || 0;
      const l2 = labels[v2] || 0;
      if (l1 === l2) continue;
      const lo = Math.min(v1, v2);
      const hi = Math.max(v1, v2);
      const key = lo * 100000 + hi;
      if (seenEdges.has(key)) continue;
      seenEdges.add(key);
      // Draw tiny midpoint-connected tick along boundary vertices for clean crisp lines.
      edgeSegments.push(`M${toX(v1)} ${toY(v1)}L${toX(v2)} ${toY(v2)}`);
      if (edgeSegments.length >= 6000) break;
    }
    if (edgeSegments.length >= 6000) break;
  }

  if (!edgeSegments.length) return '';
  return `<path d="${edgeSegments.join('')}" fill="none" stroke="${stroke}" ` +
    `stroke-width="${strokeWidth}" stroke-opacity="${opacity}" ` +
    'stroke-linecap="round" stroke-linejoin="round"/>';
}
