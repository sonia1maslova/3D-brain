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
 * Measure the tight 2D bounding box over only vertices referenced by valid
 * front-facing triangles (`crossZ > 1e-4`) of a true HCP cut-seam flat surface.
 */
export function measureCutSeamFlatmap(positions, indices) {
  const kept = [];
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;

  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t];
    const b = indices[t + 1];
    const c = indices[t + 2];
    const ax = positions[a * 3];
    const ay = positions[a * 3 + 1];
    const bx = positions[b * 3];
    const by = positions[b * 3 + 1];
    const cx = positions[c * 3];
    const cy = positions[c * 3 + 1];

    // Drop zero-area and tiny negative-area slit slivers along the cut margin
    // so the resulting 2D flatmap is strictly non-overlapping (0.00% foldover).
    const crossZ = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (!Number.isFinite(crossZ) || crossZ <= 1e-4) continue;

    kept.push(a, b, c);
    for (const v of [a, b, c]) {
      const u = positions[v * 3];
      const w = positions[v * 3 + 1];
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (w < minV) minV = w;
      if (w > maxV) maxV = w;
    }
  }

  const spanU = Math.max(1e-6, maxU - minU);
  const spanV = Math.max(1e-6, maxV - minV);
  return {
    keptIndices: Uint32Array.from(kept),
    bounds: { minU, maxU, minV, maxV, spanU, spanV },
  };
}

/**
 * Build flat 3D BufferGeometry arrays (z = 0) from an authentic cut-seam HCP
 * `32k_fs_LR` flat surface (`fsLR32k-{left,right}-flat.bin.gz`).
 * Pass `sharedMaxHalfSpan` to preserve identical mm-to-pixel scale across both hemispheres.
 */
export function buildCutSeamFlatmapBuffers(
  positions,
  indices,
  hemi = 'left',
  { sharedMaxHalfSpan = null } = {}
) {
  const vertexCount = Math.floor(positions.length / 3);
  const { keptIndices, bounds } = measureCutSeamFlatmap(positions, indices);
  const uv = new Float32Array(vertexCount * 2);
  const positions3D = new Float32Array(vertexCount * 3);
  const centerU = (bounds.minU + bounds.maxU) * 0.5;
  const centerV = (bounds.minV + bounds.maxV) * 0.5;
  const halfSpan = Number.isFinite(sharedMaxHalfSpan) && sharedMaxHalfSpan > 1e-6
    ? sharedMaxHalfSpan
    : Math.max(bounds.spanU * 0.5, bounds.spanV * 0.5, 1e-6);
  const targetHalfSpan = 72;
  const normScale = targetHalfSpan / halfSpan;

  for (let i = 0; i < vertexCount; i++) {
    const u = positions[i * 3];
    const v = positions[i * 3 + 1];
    uv[i * 2] = u;
    uv[i * 2 + 1] = v;
    positions3D[i * 3] = (u - centerU) * normScale;
    positions3D[i * 3 + 1] = (v - centerV) * normScale;
    positions3D[i * 3 + 2] = 0;
  }

  return {
    hemi,
    isCutSeam: true,
    positions3D,
    uv,
    indices: keptIndices,
    spanU: bounds.spanU * normScale,
    spanV: bounds.spanV * normScale,
    normScale,
    bounds,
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
 * Chain an undirected segment graph into maximal continuous polylines (open chains between
 * degree != 2 endpoints/junctions, plus pure degree-2 closed loops) in O(V + E).
 */
function chainContourSegments(nodeCount, segA, segB) {
  const segCount = segA.length;
  const adjacency = Array.from({ length: nodeCount }, () => []);
  for (let segIdx = 0; segIdx < segCount; segIdx++) {
    adjacency[segA[segIdx]].push(segIdx);
    adjacency[segB[segIdx]].push(segIdx);
  }

  const visited = new Uint8Array(segCount);
  const chains = [];

  // Pass 1: Trace all chains anchored at endpoints (deg 1) or triple junctions (deg >= 3).
  for (let startNode = 0; startNode < nodeCount; startNode++) {
    const incident = adjacency[startNode];
    if (incident.length === 0 || incident.length === 2) continue;

    for (let k = 0; k < incident.length; k++) {
      const startSeg = incident[k];
      if (visited[startSeg]) continue;

      const nodes = [startNode];
      let curSeg = startSeg;
      let curNode = startNode;

      while (true) {
        visited[curSeg] = 1;
        const nextNode = segA[curSeg] === curNode ? segB[curSeg] : segA[curSeg];
        nodes.push(nextNode);
        curNode = nextNode;

        const nextIncident = adjacency[curNode];
        if (nextIncident.length !== 2) break;

        const seg0 = nextIncident[0];
        const seg1 = nextIncident[1];
        const nextSeg = !visited[seg0] ? seg0 : (!visited[seg1] ? seg1 : -1);
        if (nextSeg === -1) break;
        curSeg = nextSeg;
      }

      chains.push({ nodes, closed: false });
    }
  }

  // Pass 2: Any remaining unvisited segments belong strictly to pure degree-2 closed loops.
  for (let startSeg = 0; startSeg < segCount; startSeg++) {
    if (visited[startSeg]) continue;

    const startNode = segA[startSeg];
    const nodes = [startNode];
    let curSeg = startSeg;
    let curNode = startNode;
    let isClosed = false;

    while (true) {
      visited[curSeg] = 1;
      const nextNode = segA[curSeg] === curNode ? segB[curSeg] : segA[curSeg];
      curNode = nextNode;
      if (curNode === startNode) {
        isClosed = true;
        break;
      }
      nodes.push(curNode);

      const nextIncident = adjacency[curNode];
      let nextSeg = -1;
      for (let k = 0; k < nextIncident.length; k++) {
        if (!visited[nextIncident[k]]) {
          nextSeg = nextIncident[k];
          break;
        }
      }
      if (nextSeg === -1) break;
      curSeg = nextSeg;
    }

    chains.push({ nodes, closed: isClosed && nodes.length >= 3 });
  }

  return chains;
}

/**
 * Apply 1 pass of [0.25, 0.5, 0.25] midpoint-blend fairing to interior degree-2 vertices
 * (keeping open endpoints & triple-junction vertices fixed) to remove triangular sawtooth.
 */
function formatFairedPolylineSvg(nodes, closed, nodeX, nodeY) {
  const count = nodes.length;
  if (count < 2) return '';

  const xs = new Float64Array(count);
  const ys = new Float64Array(count);

  if (closed && count >= 3) {
    for (let i = 0; i < count; i++) {
      const prevNode = nodes[(i - 1 + count) % count];
      const curNode = nodes[i];
      const nextNode = nodes[(i + 1) % count];
      xs[i] = 0.25 * nodeX[prevNode] + 0.5 * nodeX[curNode] + 0.25 * nodeX[nextNode];
      ys[i] = 0.25 * nodeY[prevNode] + 0.5 * nodeY[curNode] + 0.25 * nodeY[nextNode];
    }
  } else {
    xs[0] = nodeX[nodes[0]];
    ys[0] = nodeY[nodes[0]];
    for (let i = 1; i < count - 1; i++) {
      const prevNode = nodes[i - 1];
      const curNode = nodes[i];
      const nextNode = nodes[i + 1];
      xs[i] = 0.25 * nodeX[prevNode] + 0.5 * nodeX[curNode] + 0.25 * nodeX[nextNode];
      ys[i] = 0.25 * nodeY[prevNode] + 0.5 * nodeY[curNode] + 0.25 * nodeY[nextNode];
    }
    xs[count - 1] = nodeX[nodes[count - 1]];
    ys[count - 1] = nodeY[nodes[count - 1]];
  }

  let pathCmd = `M${xs[0].toFixed(2)} ${ys[0].toFixed(2)}`;
  for (let i = 1; i < count; i++) {
    pathCmd += `L${xs[i].toFixed(2)} ${ys[i].toFixed(2)}`;
  }
  if (closed) {
    pathCmd += 'Z';
  }
  return pathCmd;
}

/**
 * Extract crisp pure-vector SVG parcel boundary polylines on top of a 2D flatmap
 * using Marching-Triangles dual cut-edge contours (for pycortex-style ROI outlines).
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

  const vertexStride = Math.floor(uv.length / 2) + 1;
  const edgeMidpointNodes = new Map();
  const nodeX = [];
  const nodeY = [];
  const segA = [];
  const segB = [];

  const projectX = u => offsetX + (u - minU) * scale;
  const projectY = v => offsetY + (maxV - v) * scale;

  // Canonical undirected edge key ensures neighboring triangles share exact midpoint nodes.
  const getEdgeMidpointNode = (v1, v2) => {
    const lo = v1 < v2 ? v1 : v2;
    const hi = v1 < v2 ? v2 : v1;
    const key = lo * vertexStride + hi;
    const existing = edgeMidpointNodes.get(key);
    if (existing !== undefined) return existing;

    const midU = (uv[v1 * 2] + uv[v2 * 2]) * 0.5;
    const midV = (uv[v1 * 2 + 1] + uv[v2 * 2 + 1]) * 0.5;
    const nodeId = nodeX.length;
    nodeX.push(projectX(midU));
    nodeY.push(projectY(midV));
    edgeMidpointNodes.set(key, nodeId);
    return nodeId;
  };

  for (let t = 0; t < keptIndices.length; t += 3) {
    const a = keptIndices[t];
    const b = keptIndices[t + 1];
    const c = keptIndices[t + 2];
    const la = labels[a] || 0;
    const lb = labels[b] || 0;
    const lc = labels[c] || 0;
    if (la === lb && lb === lc) continue;

    if (la !== lb && lb !== lc && lc !== la) {
      // Triple junction: connect all 3 cut-edge midpoints to the triangle centroid.
      const centU = (uv[a * 2] + uv[b * 2] + uv[c * 2]) / 3;
      const centV = (uv[a * 2 + 1] + uv[b * 2 + 1] + uv[c * 2 + 1]) / 3;
      const centerNode = nodeX.length;
      nodeX.push(projectX(centU));
      nodeY.push(projectY(centV));

      const midAB = getEdgeMidpointNode(a, b);
      const midBC = getEdgeMidpointNode(b, c);
      const midCA = getEdgeMidpointNode(c, a);
      segA.push(midAB, midBC, midCA);
      segB.push(centerNode, centerNode, centerNode);
      continue;
    }

    // Two-label triangle: cut between the two edges incident to the lone apex vertex.
    let apex = a;
    let base1 = b;
    let base2 = c;
    if (lb !== la && la === lc) {
      apex = b;
      base1 = c;
      base2 = a;
    } else if (lc !== la && la === lb) {
      apex = c;
      base1 = a;
      base2 = b;
    }

    const n1 = getEdgeMidpointNode(apex, base1);
    const n2 = getEdgeMidpointNode(apex, base2);
    if (n1 !== n2) {
      segA.push(n1);
      segB.push(n2);
    }
  }

  if (!segA.length) return '';

  const chains = chainContourSegments(nodeX.length, segA, segB);
  const pathParts = [];
  for (let i = 0; i < chains.length; i++) {
    const chain = chains[i];
    const subPath = formatFairedPolylineSvg(chain.nodes, chain.closed, nodeX, nodeY);
    if (subPath) pathParts.push(subPath);
  }

  if (!pathParts.length) return '';
  return `<path d="${pathParts.join('')}" fill="none" stroke="${stroke}" ` +
    `stroke-width="${strokeWidth}" stroke-opacity="${opacity}" ` +
    'stroke-linecap="round" stroke-linejoin="round"/>';
}
