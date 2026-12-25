/**
 * Pure-JS anatomical parcel mesh splitter and continuous iso-contour extractor.
 *
 * Splits parcel-straddling triangles along constrained-faired sub-edge cuts and
 * duplicates seam vertices with identical barycentric weights so every emitted
 * triangle is 100% label-homogeneous, watertight, and lighting-crack-free while
 * preserving exact anatomical vertex-to-parcel mapping.
 */

const DEFAULT_FAIRING_PASSES = 3;
const DEFAULT_MIN_T = 0.22;
const DEFAULT_MAX_T = 0.78;
const DEFAULT_ISO_MIN_T = 0.12;
const DEFAULT_ISO_MAX_T = 0.88;
const ONE_THIRD = 1 / 3;

function clamp(value, minValue, maxValue) {
  if (value < minValue) return minValue;
  if (value > maxValue) return maxValue;
  return value;
}

function defaultBoundaryPredicate(labelA, labelB) {
  return labelA !== labelB && (labelA > 0 || labelB > 0);
}

/**
 * Constrained 1D edge-sliding Jacobi fairing: slides each unpinned boundary cut
 * point along its host triangle edge toward the midpoint of its two neighbor cut
 * points, then clamps to [minT, maxT] so no sub-triangle can collapse or flip.
 */
function runConstrainedEdgeFairing(
  edgeU,
  edgeV,
  edgeT,
  edgePinned,
  edgeAdj0,
  edgeAdj1,
  edgeAdjCount,
  positions,
  passes,
  minT,
  maxT
) {
  const edgeCount = edgeU.length;
  if (edgeCount === 0 || passes <= 0) return;

  let currentT = edgeT;
  let nextT = new Float32Array(edgeCount);

  for (let pass = 0; pass < passes; pass++) {
    for (let edge = 0; edge < edgeCount; edge++) {
      if (edgePinned[edge] === 1 || edgeAdjCount[edge] !== 2) {
        nextT[edge] = currentT[edge];
        continue;
      }

      const nbr0 = edgeAdj0[edge];
      const nbr1 = edgeAdj1[edge];
      const t0 = currentT[nbr0];
      const t1 = currentT[nbr1];

      const u0 = edgeU[nbr0] * 3;
      const v0 = edgeV[nbr0] * 3;
      const p0x = positions[u0] + t0 * (positions[v0] - positions[u0]);
      const p0y = positions[u0 + 1] + t0 * (positions[v0 + 1] - positions[u0 + 1]);
      const p0z = positions[u0 + 2] + t0 * (positions[v0 + 2] - positions[u0 + 2]);

      const u1 = edgeU[nbr1] * 3;
      const v1 = edgeV[nbr1] * 3;
      const p1x = positions[u1] + t1 * (positions[v1] - positions[u1]);
      const p1y = positions[u1 + 1] + t1 * (positions[v1 + 1] - positions[u1 + 1]);
      const p1z = positions[u1 + 2] + t1 * (positions[v1 + 2] - positions[u1 + 2]);

      const targetX = 0.5 * (p0x + p1x);
      const targetY = 0.5 * (p0y + p1y);
      const targetZ = 0.5 * (p0z + p1z);

      const uAt = edgeU[edge] * 3;
      const vAt = edgeV[edge] * 3;
      const ux = positions[uAt];
      const uy = positions[uAt + 1];
      const uz = positions[uAt + 2];
      const dx = positions[vAt] - ux;
      const dy = positions[vAt + 1] - uy;
      const dz = positions[vAt + 2] - uz;
      const lenSq = dx * dx + dy * dy + dz * dz;

      if (lenSq <= 1e-12) {
        nextT[edge] = currentT[edge];
        continue;
      }

      const dotProd =
        (targetX - ux) * dx +
        (targetY - uy) * dy +
        (targetZ - uz) * dz;
      const tProjected = dotProd / lenSq;
      const tDamped = 0.5 * currentT[edge] + 0.5 * tProjected;
      nextT[edge] = clamp(tDamped, minT, maxT);
    }

    const swap = currentT;
    currentT = nextT;
    nextT = swap;
  }

  if (currentT !== edgeT) {
    edgeT.set(currentT);
  }
}

/**
 * Chain undirected graph segments into maximal continuous polylines (both open
 * chains terminating at endpoints/junctions and pure closed loops) using a
 * zero-Map typed-array forward-star adjacency list for sub-millisecond speed.
 */
function chainUndirectedSegments(segA, segB, segCount, nodeCount, getPosition, getNormal) {
  if (segCount === 0 || nodeCount === 0) return [];

  const head = new Int32Array(nodeCount);
  head.fill(-1);
  const degree = new Uint16Array(nodeCount);
  const edgeSeg = new Uint32Array(segCount * 2);
  const edgeNext = new Int32Array(segCount * 2);
  const activeNodes = new Uint32Array(Math.min(nodeCount, segCount * 2));
  const visited = new Uint8Array(segCount);

  let edgePos = 0;
  let activeCount = 0;

  for (let seg = 0; seg < segCount; seg++) {
    const a = segA[seg];
    const b = segB[seg];
    if (a === b) {
      visited[seg] = 1;
      continue;
    }

    // Deduplicate identical undirected segments directly via node a's short incidence list.
    let duplicate = false;
    for (let e = head[a]; e !== -1; e = edgeNext[e]) {
      const existing = edgeSeg[e];
      if (segA[existing] === b || segB[existing] === b) {
        duplicate = true;
        break;
      }
    }
    if (duplicate) {
      visited[seg] = 1;
      continue;
    }

    if (degree[a] === 0) activeNodes[activeCount++] = a;
    if (degree[b] === 0) activeNodes[activeCount++] = b;

    edgeSeg[edgePos] = seg;
    edgeNext[edgePos] = head[a];
    head[a] = edgePos++;
    degree[a]++;

    edgeSeg[edgePos] = seg;
    edgeNext[edgePos] = head[b];
    head[b] = edgePos++;
    degree[b]++;
  }

  const chains = [];

  function emitChain(nodeIds, closed) {
    const count = nodeIds.length;
    if (count < 2) return;
    if (closed && count < 3) return;

    const positions = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const nodeId = nodeIds[i];
      const out = i * 3;
      getPosition(nodeId, positions, out);
      getNormal(nodeId, normals, out);
    }
    chains.push({ positions, normals, closed });
  }

  function findNextUnvisitedSegment(nodeId) {
    for (let e = head[nodeId]; e !== -1; e = edgeNext[e]) {
      const segIdx = edgeSeg[e];
      if (!visited[segIdx]) return segIdx;
    }
    return -1;
  }

  // Pass 1: Trace all open paths and junction-anchored branches from degree !== 2 nodes.
  for (let i = 0; i < activeCount; i++) {
    const startNode = activeNodes[i];
    if (degree[startNode] === 2) continue;

    for (let e = head[startNode]; e !== -1; e = edgeNext[e]) {
      const firstSeg = edgeSeg[e];
      if (visited[firstSeg]) continue;

      const nodeIds = [startNode];
      let curSeg = firstSeg;
      let curNode = startNode;

      while (curSeg !== -1) {
        visited[curSeg] = 1;
        const nextNode = segA[curSeg] === curNode ? segB[curSeg] : segA[curSeg];
        nodeIds.push(nextNode);
        curNode = nextNode;

        if (degree[curNode] !== 2) {
          break;
        }
        curSeg = findNextUnvisitedSegment(curNode);
      }

      const lastIndex = nodeIds.length - 1;
      if (nodeIds.length >= 4 && nodeIds[0] === nodeIds[lastIndex]) {
        nodeIds.pop();
        emitChain(nodeIds, true);
      } else {
        emitChain(nodeIds, false);
      }
    }
  }

  // Pass 2: All remaining unvisited edges belong exclusively to pure degree-2 closed cycles.
  for (let seg = 0; seg < segCount; seg++) {
    if (visited[seg]) continue;

    const startNode = segA[seg];
    const nodeIds = [startNode];
    let curSeg = seg;
    let curNode = startNode;
    let closed = false;

    while (curSeg !== -1) {
      visited[curSeg] = 1;
      const nextNode = segA[curSeg] === curNode ? segB[curSeg] : segA[curSeg];
      if (nextNode === startNode) {
        closed = true;
        break;
      }
      nodeIds.push(nextNode);
      curNode = nextNode;
      curSeg = findNextUnvisitedSegment(curNode);
    }

    emitChain(nodeIds, closed && nodeIds.length >= 3);
  }

  return chains;
}

/**
 * Build a split, label-homogeneous cortical mesh topology with constrained-faired
 * parcel boundaries and pre-indexed seam segments for fast contour extraction.
 */
export function buildParcelSplitTopology(indices, parcelIds, fairingPositions, options = {}) {
  if (!indices || indices.length % 3 !== 0) {
    throw new Error('分区网格切分需要完整的三角形索引数组。');
  }
  if (!parcelIds || !fairingPositions || fairingPositions.length !== parcelIds.length * 3) {
    throw new Error('分区标签与网格顶点坐标数量不一致。');
  }

  const origVertexCount = parcelIds.length;
  const fairingPasses = Math.max(0, Math.floor(options.fairingPasses ?? DEFAULT_FAIRING_PASSES));
  const minT = clamp(options.minT ?? DEFAULT_MIN_T, 0.01, 0.49);
  const maxT = clamp(options.maxT ?? DEFAULT_MAX_T, 0.51, 0.99);

  const edgeMap = new Map();
  const edgeUList = [];
  const edgeVList = [];
  const edgePinnedList = [];
  const edgeAdj0List = [];
  const edgeAdj1List = [];
  const edgeAdjCountList = [];

  function getOrCreateCutEdge(v1, v2) {
    const u = v1 < v2 ? v1 : v2;
    const v = v1 < v2 ? v2 : v1;
    const key = u * origVertexCount + v;
    const existing = edgeMap.get(key);
    if (existing !== undefined) return existing;

    const edgeId = edgeUList.length;
    edgeMap.set(key, edgeId);
    edgeUList.push(u);
    edgeVList.push(v);
    edgePinnedList.push(0);
    edgeAdj0List.push(-1);
    edgeAdj1List.push(-1);
    edgeAdjCountList.push(0);
    return edgeId;
  }

  function addEdgeAdjacency(edgeA, edgeB) {
    if (edgeA === edgeB) return;
    const count = edgeAdjCountList[edgeA];
    if (count === 0) {
      edgeAdj0List[edgeA] = edgeB;
    } else if (count === 1) {
      if (edgeAdj0List[edgeA] === edgeB) return;
      edgeAdj1List[edgeA] = edgeB;
    }
    edgeAdjCountList[edgeA] = count + 1;
  }

  // Classify every face in one pass and record straddling face tuples compactly.
  const faceCount = indices.length / 3;
  const faceKind = new Uint8Array(faceCount);
  const twoParcelData = [];
  const tripleFaceData = [];
  let homogeneousCount = 0;

  for (let f = 0; f < faceCount; f++) {
    const base = f * 3;
    const a = indices[base];
    const b = indices[base + 1];
    const c = indices[base + 2];
    const la = parcelIds[a];
    const lb = parcelIds[b];
    const lc = parcelIds[c];

    if (la === lb && lb === lc) {
      faceKind[f] = 1;
      homogeneousCount++;
      continue;
    }

    if (la !== lb && lb !== lc && lc !== la) {
      faceKind[f] = 3;
      const eAB = getOrCreateCutEdge(a, b);
      const eBC = getOrCreateCutEdge(b, c);
      const eCA = getOrCreateCutEdge(c, a);
      edgePinnedList[eAB] = 1;
      edgePinnedList[eBC] = 1;
      edgePinnedList[eCA] = 1;
      tripleFaceData.push(a, b, c, eAB, eBC, eCA);
      continue;
    }

    // 2-parcel straddling: cyclically permute to CCW (apex, p1, p2) with label(p1) === label(p2).
    faceKind[f] = 2;
    let apex;
    let p1;
    let p2;
    if (lb === lc) {
      apex = a;
      p1 = b;
      p2 = c;
    } else if (lc === la) {
      apex = b;
      p1 = c;
      p2 = a;
    } else {
      apex = c;
      p1 = a;
      p2 = b;
    }

    const e1 = getOrCreateCutEdge(apex, p1);
    const e2 = getOrCreateCutEdge(apex, p2);
    addEdgeAdjacency(e1, e2);
    addEdgeAdjacency(e2, e1);
    twoParcelData.push(apex, p1, p2, e1, e2);
  }

  const cutEdgeCount = edgeUList.length;
  const twoParcelCount = twoParcelData.length / 5;
  const tripleCount = tripleFaceData.length / 6;

  const edgeU = Uint32Array.from(edgeUList);
  const edgeV = Uint32Array.from(edgeVList);
  const edgePinned = Uint8Array.from(edgePinnedList);
  const edgeAdj0 = Int32Array.from(edgeAdj0List);
  const edgeAdj1 = Int32Array.from(edgeAdj1List);
  const edgeAdjCount = Uint8Array.from(edgeAdjCountList);
  const edgeT = new Float32Array(cutEdgeCount);
  edgeT.fill(0.5);

  runConstrainedEdgeFairing(
    edgeU,
    edgeV,
    edgeT,
    edgePinned,
    edgeAdj0,
    edgeAdj1,
    edgeAdjCount,
    fairingPositions,
    fairingPasses,
    minT,
    maxT
  );

  // Allocate seam-duplicated split vertex metadata: original + 2 per cut edge + 3 per triple face.
  const vertexCount = origVertexCount + 2 * cutEdgeCount + 3 * tripleCount;
  const srcA = new Uint32Array(vertexCount);
  const srcB = new Uint32Array(vertexCount);
  const srcC = new Uint32Array(vertexCount);
  const wA = new Float32Array(vertexCount);
  const wB = new Float32Array(vertexCount);
  const splitLabels = new Int32Array(vertexCount);

  for (let v = 0; v < origVertexCount; v++) {
    srcA[v] = v;
    srcB[v] = v;
    srcC[v] = v;
    wA[v] = 1;
    wB[v] = 0;
    splitLabels[v] = parcelIds[v];
  }

  for (let e = 0; e < cutEdgeCount; e++) {
    const u = edgeU[e];
    const v = edgeV[e];
    const t = edgeT[e];
    const oneMinusT = 1 - t;
    const vU = origVertexCount + 2 * e;
    const vV = vU + 1;

    srcA[vU] = u;
    srcB[vU] = v;
    srcC[vU] = u;
    wA[vU] = oneMinusT;
    wB[vU] = t;
    splitLabels[vU] = parcelIds[u];

    srcA[vV] = u;
    srcB[vV] = v;
    srcC[vV] = u;
    wA[vV] = oneMinusT;
    wB[vV] = t;
    splitLabels[vV] = parcelIds[v];
  }

  const tripleVertexBase = origVertexCount + 2 * cutEdgeCount;
  for (let k = 0; k < tripleCount; k++) {
    const off = k * 6;
    const a = tripleFaceData[off];
    const b = tripleFaceData[off + 1];
    const c = tripleFaceData[off + 2];
    const gA = tripleVertexBase + 3 * k;
    const gB = gA + 1;
    const gC = gA + 2;

    srcA[gA] = a;
    srcB[gA] = b;
    srcC[gA] = c;
    wA[gA] = ONE_THIRD;
    wB[gA] = ONE_THIRD;
    splitLabels[gA] = parcelIds[a];

    srcA[gB] = a;
    srcB[gB] = b;
    srcC[gB] = c;
    wA[gB] = ONE_THIRD;
    wB[gB] = ONE_THIRD;
    splitLabels[gB] = parcelIds[b];

    srcA[gC] = a;
    srcB[gC] = b;
    srcC[gC] = c;
    wA[gC] = ONE_THIRD;
    wB[gC] = ONE_THIRD;
    splitLabels[gC] = parcelIds[c];
  }

  function splitVertexForEndpoint(edgeId, endpointVertex) {
    const base = origVertexCount + 2 * edgeId;
    return endpointVertex === edgeU[edgeId] ? base : base + 1;
  }

  const totalSplitTriangles = homogeneousCount + 3 * twoParcelCount + 6 * tripleCount;
  const splitIndices = new Uint32Array(totalSplitTriangles * 3);
  const seamCount = twoParcelCount + 3 * tripleCount;
  const seamV0 = new Uint32Array(seamCount);
  const seamV1 = new Uint32Array(seamCount);
  const seamLabelA = new Int32Array(seamCount);
  const seamLabelB = new Int32Array(seamCount);

  let idxPos = 0;
  let seamPos = 0;

  // Emit intact homogeneous triangles.
  for (let f = 0; f < faceCount; f++) {
    if (faceKind[f] !== 1) continue;
    const base = f * 3;
    splitIndices[idxPos++] = indices[base];
    splitIndices[idxPos++] = indices[base + 1];
    splitIndices[idxPos++] = indices[base + 2];
  }

  // Emit 2-parcel split triangles (3 CCW sub-triangles + 1 seam segment per face).
  for (let i = 0; i < twoParcelCount; i++) {
    const off = i * 5;
    const apex = twoParcelData[off];
    const p1 = twoParcelData[off + 1];
    const p2 = twoParcelData[off + 2];
    const e1 = twoParcelData[off + 3];
    const e2 = twoParcelData[off + 4];

    const m1Apex = splitVertexForEndpoint(e1, apex);
    const m2Apex = splitVertexForEndpoint(e2, apex);
    const m1Base = splitVertexForEndpoint(e1, p1);
    const m2Base = splitVertexForEndpoint(e2, p2);

    // Apex triangle: (apex, m1, m2)
    splitIndices[idxPos++] = apex;
    splitIndices[idxPos++] = m1Apex;
    splitIndices[idxPos++] = m2Apex;

    // Base quad split into 2 CCW triangles: (m1, p1, p2) and (m1, p2, m2)
    splitIndices[idxPos++] = m1Base;
    splitIndices[idxPos++] = p1;
    splitIndices[idxPos++] = p2;

    splitIndices[idxPos++] = m1Base;
    splitIndices[idxPos++] = p2;
    splitIndices[idxPos++] = m2Base;

    // Canonical seam endpoints (vU side of each cut edge) guarantee shared integer IDs.
    seamV0[seamPos] = origVertexCount + 2 * e1;
    seamV1[seamPos] = origVertexCount + 2 * e2;
    seamLabelA[seamPos] = parcelIds[apex];
    seamLabelB[seamPos] = parcelIds[p1];
    seamPos++;
  }

  // Emit 3-parcel triple-junction triangles (6 CCW sub-triangles + 3 seam segments per face).
  for (let k = 0; k < tripleCount; k++) {
    const off = k * 6;
    const a = tripleFaceData[off];
    const b = tripleFaceData[off + 1];
    const c = tripleFaceData[off + 2];
    const eAB = tripleFaceData[off + 3];
    const eBC = tripleFaceData[off + 4];
    const eCA = tripleFaceData[off + 5];

    const gA = tripleVertexBase + 3 * k;
    const gB = gA + 1;
    const gC = gA + 2;

    const mABa = splitVertexForEndpoint(eAB, a);
    const mABb = splitVertexForEndpoint(eAB, b);
    const mBCb = splitVertexForEndpoint(eBC, b);
    const mBCc = splitVertexForEndpoint(eBC, c);
    const mCAc = splitVertexForEndpoint(eCA, c);
    const mCAa = splitVertexForEndpoint(eCA, a);

    // Parcel A: (a, mAB_a, gA), (a, gA, mCA_a)
    splitIndices[idxPos++] = a;
    splitIndices[idxPos++] = mABa;
    splitIndices[idxPos++] = gA;
    splitIndices[idxPos++] = a;
    splitIndices[idxPos++] = gA;
    splitIndices[idxPos++] = mCAa;

    // Parcel B: (b, mBC_b, gB), (b, gB, mAB_b)
    splitIndices[idxPos++] = b;
    splitIndices[idxPos++] = mBCb;
    splitIndices[idxPos++] = gB;
    splitIndices[idxPos++] = b;
    splitIndices[idxPos++] = gB;
    splitIndices[idxPos++] = mABb;

    // Parcel C: (c, mCA_c, gC), (c, gC, mBC_c)
    splitIndices[idxPos++] = c;
    splitIndices[idxPos++] = mCAc;
    splitIndices[idxPos++] = gC;
    splitIndices[idxPos++] = c;
    splitIndices[idxPos++] = gC;
    splitIndices[idxPos++] = mBCc;

    const la = parcelIds[a];
    const lb = parcelIds[b];
    const lc = parcelIds[c];

    seamV0[seamPos] = origVertexCount + 2 * eAB;
    seamV1[seamPos] = gA;
    seamLabelA[seamPos] = la;
    seamLabelB[seamPos] = lb;
    seamPos++;

    seamV0[seamPos] = origVertexCount + 2 * eBC;
    seamV1[seamPos] = gA;
    seamLabelA[seamPos] = lb;
    seamLabelB[seamPos] = lc;
    seamPos++;

    seamV0[seamPos] = origVertexCount + 2 * eCA;
    seamV1[seamPos] = gA;
    seamLabelA[seamPos] = lc;
    seamLabelB[seamPos] = la;
    seamPos++;
  }

  return {
    vertexCount,
    origVertexCount,
    srcA,
    srcB,
    srcC,
    wA,
    wB,
    splitLabels,
    indices: splitIndices,
    seamSegments: {
      v0: seamV0,
      v1: seamV1,
      labelA: seamLabelA,
      labelB: seamLabelB,
      count: seamPos,
    },
  };
}

/**
 * Interpolate canonical per-vertex geometry attributes (positions, renormalized
 * normals, and shading scalars) onto the split mesh topology. Coincident seam
 * vertices share exact barycentric recipes so shading stays 100% crack-free.
 */
export function syncSplitGeometryAttributes(topology, canonical, targets = {}) {
  const { vertexCount, origVertexCount, srcA, srcB, srcC, wA, wB } = topology;

  if (canonical.positions) {
    const srcPos = canonical.positions;
    if (!targets.positions || targets.positions.length !== vertexCount * 3) {
      targets.positions = new Float32Array(vertexCount * 3);
    }
    const dstPos = targets.positions;
    dstPos.set(srcPos.subarray(0, origVertexCount * 3), 0);

    for (let i = origVertexCount; i < vertexCount; i++) {
      const a = srcA[i] * 3;
      const b = srcB[i] * 3;
      const c = srcC[i] * 3;
      const wa = wA[i];
      const wb = wB[i];
      const wc = 1 - wa - wb;
      const out = i * 3;
      dstPos[out] = wa * srcPos[a] + wb * srcPos[b] + wc * srcPos[c];
      dstPos[out + 1] = wa * srcPos[a + 1] + wb * srcPos[b + 1] + wc * srcPos[c + 1];
      dstPos[out + 2] = wa * srcPos[a + 2] + wb * srcPos[b + 2] + wc * srcPos[c + 2];
    }
  }

  if (canonical.normals) {
    const srcNorm = canonical.normals;
    if (!targets.normals || targets.normals.length !== vertexCount * 3) {
      targets.normals = new Float32Array(vertexCount * 3);
    }
    const dstNorm = targets.normals;
    dstNorm.set(srcNorm.subarray(0, origVertexCount * 3), 0);

    for (let i = origVertexCount; i < vertexCount; i++) {
      const a = srcA[i] * 3;
      const b = srcB[i] * 3;
      const c = srcC[i] * 3;
      const wa = wA[i];
      const wb = wB[i];
      const wc = 1 - wa - wb;
      const nx = wa * srcNorm[a] + wb * srcNorm[b] + wc * srcNorm[c];
      const ny = wa * srcNorm[a + 1] + wb * srcNorm[b + 1] + wc * srcNorm[c + 1];
      const nz = wa * srcNorm[a + 2] + wb * srcNorm[b + 2] + wc * srcNorm[c + 2];
      const length = Math.hypot(nx, ny, nz);
      const out = i * 3;
      if (length > 1e-12) {
        const invLength = 1 / length;
        dstNorm[out] = nx * invLength;
        dstNorm[out + 1] = ny * invLength;
        dstNorm[out + 2] = nz * invLength;
      } else {
        dstNorm[out] = 0;
        dstNorm[out + 1] = 0;
        dstNorm[out + 2] = 1;
      }
    }
  }

  const scalarKeys = ['sulc', 'curv', 'ao', 'concavity'];
  for (let k = 0; k < scalarKeys.length; k++) {
    const key = scalarKeys[k];
    const srcScalar = canonical[key];
    if (!srcScalar) continue;

    const isUint8 = srcScalar instanceof Uint8Array;
    if (!targets[key] || targets[key].length !== vertexCount) {
      targets[key] = isUint8 ? new Uint8Array(vertexCount) : new Float32Array(vertexCount);
    }
    const dstScalar = targets[key];
    const dstIsUint8 = dstScalar instanceof Uint8Array;
    dstScalar.set(srcScalar.subarray(0, origVertexCount), 0);

    for (let i = origVertexCount; i < vertexCount; i++) {
      const wa = wA[i];
      const wb = wB[i];
      const wc = 1 - wa - wb;
      const value =
        wa * srcScalar[srcA[i]] +
        wb * srcScalar[srcB[i]] +
        wc * srcScalar[srcC[i]];
      dstScalar[i] = dstIsUint8 ? Math.round(value) : value;
    }
  }

  return targets;
}

/**
 * Filter pre-indexed parcel seam segments by predicate and chain them into
 * continuous polylines for ribbon rendering.
 */
export function extractParcelBoundaryChains(
  topology,
  splitPositions,
  splitNormals,
  predicate = defaultBoundaryPredicate
) {
  const seam = topology?.seamSegments;
  if (!seam || seam.count === 0) return [];

  const { v0, v1, labelA, labelB, count } = seam;
  const filteredA = new Uint32Array(count);
  const filteredB = new Uint32Array(count);
  let filteredCount = 0;

  for (let s = 0; s < count; s++) {
    if (!predicate(labelA[s], labelB[s])) continue;
    const a = v0[s];
    const b = v1[s];
    if (a === b) continue;

    filteredA[filteredCount] = a;
    filteredB[filteredCount] = b;
    filteredCount++;
  }

  return chainUndirectedSegments(
    filteredA,
    filteredB,
    filteredCount,
    topology.vertexCount,
    (nodeId, out, offset) => {
      const at = nodeId * 3;
      out[offset] = splitPositions[at];
      out[offset + 1] = splitPositions[at + 1];
      out[offset + 2] = splitPositions[at + 2];
    },
    (nodeId, out, offset) => {
      const at = nodeId * 3;
      const nx = splitNormals[at];
      const ny = splitNormals[at + 1];
      const nz = splitNormals[at + 2];
      const len = Math.hypot(nx, ny, nz);
      if (len > 1e-12) {
        const invLen = 1 / len;
        out[offset] = nx * invLen;
        out[offset + 1] = ny * invLen;
        out[offset + 2] = nz * invLen;
      } else {
        out[offset] = 0;
        out[offset + 1] = 0;
        out[offset + 2] = 1;
      }
    }
  );
}

/**
 * Extract smooth sub-triangle iso-contour polylines from a continuous vertex
 * scalar field using linear edge-crossing interpolation, 1-pass constrained
 * fairing, and polyline chaining.
 */
export function extractContinuousIsoContourChains(
  positions,
  normals,
  indices,
  scalarField,
  threshold,
  options = {}
) {
  if (!positions || !indices || !scalarField || !Number.isFinite(threshold)) {
    return [];
  }

  const vertexCount = positions.length / 3;
  if (vertexCount === 0 || indices.length < 3) return [];

  const signed = Boolean(options.signed);
  const fairingPasses = Math.max(0, Math.floor(options.fairingPasses ?? 1));
  const minT = clamp(options.minT ?? DEFAULT_ISO_MIN_T, 0.01, 0.49);
  const maxT = clamp(options.maxT ?? DEFAULT_ISO_MAX_T, 0.51, 0.99);

  const values = new Float32Array(vertexCount);
  for (let v = 0; v < vertexCount; v++) {
    const raw = scalarField[v];
    if (!Number.isFinite(raw)) {
      values[v] = -Infinity;
    } else {
      values[v] = signed ? raw : Math.abs(raw);
    }
  }

  const edgeMap = new Map();
  const edgeUList = [];
  const edgeVList = [];
  const edgeTList = [];
  const edgeAdj0List = [];
  const edgeAdj1List = [];
  const edgeAdjCountList = [];
  const segAList = [];
  const segBList = [];

  function getOrCreateIsoEdge(v1, v2) {
    const u = v1 < v2 ? v1 : v2;
    const v = v1 < v2 ? v2 : v1;
    const key = u * vertexCount + v;
    const existing = edgeMap.get(key);
    if (existing !== undefined) return existing;

    const valU = values[u];
    const valV = values[v];
    const denom = valV - valU;
    let rawT = 0.5;
    if (Number.isFinite(denom) && Math.abs(denom) > 1e-12) {
      rawT = (threshold - valU) / denom;
    }

    const edgeId = edgeUList.length;
    edgeMap.set(key, edgeId);
    edgeUList.push(u);
    edgeVList.push(v);
    edgeTList.push(clamp(rawT, minT, maxT));
    edgeAdj0List.push(-1);
    edgeAdj1List.push(-1);
    edgeAdjCountList.push(0);
    return edgeId;
  }

  function addEdgeAdjacency(edgeA, edgeB) {
    if (edgeA === edgeB) return;
    const count = edgeAdjCountList[edgeA];
    if (count === 0) {
      edgeAdj0List[edgeA] = edgeB;
    } else if (count === 1) {
      if (edgeAdj0List[edgeA] === edgeB) return;
      edgeAdj1List[edgeA] = edgeB;
    }
    edgeAdjCountList[edgeA] = count + 1;
  }

  for (let face = 0; face < indices.length; face += 3) {
    const a = indices[face];
    const b = indices[face + 1];
    const c = indices[face + 2];
    const inA = values[a] >= threshold ? 1 : 0;
    const inB = values[b] >= threshold ? 1 : 0;
    const inC = values[c] >= threshold ? 1 : 0;
    const sum = inA + inB + inC;
    if (sum === 0 || sum === 3) continue;

    let apex;
    let p1;
    let p2;
    if ((sum === 1 && inA === 1) || (sum === 2 && inA === 0)) {
      apex = a;
      p1 = b;
      p2 = c;
    } else if ((sum === 1 && inB === 1) || (sum === 2 && inB === 0)) {
      apex = b;
      p1 = c;
      p2 = a;
    } else {
      apex = c;
      p1 = a;
      p2 = b;
    }

    const e1 = getOrCreateIsoEdge(apex, p1);
    const e2 = getOrCreateIsoEdge(apex, p2);
    if (e1 === e2) continue;

    addEdgeAdjacency(e1, e2);
    addEdgeAdjacency(e2, e1);
    segAList.push(e1);
    segBList.push(e2);
  }

  const edgeCount = edgeUList.length;
  if (edgeCount === 0 || segAList.length === 0) return [];

  const edgeU = Uint32Array.from(edgeUList);
  const edgeV = Uint32Array.from(edgeVList);
  const edgeT = Float32Array.from(edgeTList);
  const edgePinned = new Uint8Array(edgeCount);
  const edgeAdj0 = Int32Array.from(edgeAdj0List);
  const edgeAdj1 = Int32Array.from(edgeAdj1List);
  const edgeAdjCount = Uint8Array.from(edgeAdjCountList);

  runConstrainedEdgeFairing(
    edgeU,
    edgeV,
    edgeT,
    edgePinned,
    edgeAdj0,
    edgeAdj1,
    edgeAdjCount,
    positions,
    fairingPasses,
    minT,
    maxT
  );

  const edgePositions = new Float32Array(edgeCount * 3);
  const edgeNormals = new Float32Array(edgeCount * 3);
  for (let e = 0; e < edgeCount; e++) {
    const uAt = edgeU[e] * 3;
    const vAt = edgeV[e] * 3;
    const t = edgeT[e];
    const oneMinusT = 1 - t;
    const out = e * 3;

    edgePositions[out] = oneMinusT * positions[uAt] + t * positions[vAt];
    edgePositions[out + 1] = oneMinusT * positions[uAt + 1] + t * positions[vAt + 1];
    edgePositions[out + 2] = oneMinusT * positions[uAt + 2] + t * positions[vAt + 2];

    if (normals) {
      const nx = oneMinusT * normals[uAt] + t * normals[vAt];
      const ny = oneMinusT * normals[uAt + 1] + t * normals[vAt + 1];
      const nz = oneMinusT * normals[uAt + 2] + t * normals[vAt + 2];
      const len = Math.hypot(nx, ny, nz);
      if (len > 1e-12) {
        const invLen = 1 / len;
        edgeNormals[out] = nx * invLen;
        edgeNormals[out + 1] = ny * invLen;
        edgeNormals[out + 2] = nz * invLen;
      } else {
        edgeNormals[out] = 0;
        edgeNormals[out + 1] = 0;
        edgeNormals[out + 2] = 1;
      }
    } else {
      edgeNormals[out] = 0;
      edgeNormals[out + 1] = 0;
      edgeNormals[out + 2] = 1;
    }
  }

  return chainUndirectedSegments(
    Uint32Array.from(segAList),
    Uint32Array.from(segBList),
    segAList.length,
    edgeCount,
    (edgeId, out, offset) => {
      const at = edgeId * 3;
      out[offset] = edgePositions[at];
      out[offset + 1] = edgePositions[at + 1];
      out[offset + 2] = edgePositions[at + 2];
    },
    (edgeId, out, offset) => {
      const at = edgeId * 3;
      out[offset] = edgeNormals[at];
      out[offset + 1] = edgeNormals[at + 1];
      out[offset + 2] = edgeNormals[at + 2];
    }
  );
}
