/**
 * Boundary-preserving Quadric Error Metric (QEM) mesh simplification on a
 * unified multi-region atlas graph. Display-only: source voxels, volumes,
 * coordinates and region identities are never modified.
 */

export const SIMPLIFY_LEVELS = Object.freeze([1, 0.75, 0.5, 0.25]);

export function normalizeMeshRetention(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n >= 0.99) return 1;
  if (n <= 0.25) return 0.25;
  let best = 1, diff = Infinity;
  for (const level of SIMPLIFY_LEVELS) {
    const d = Math.abs(level - n);
    if (d < diff) { diff = d; best = level; }
  }
  return best;
}

function evalQuadric(Q, base, x, y, z) {
  const q0 = Q[base], q1 = Q[base + 1], q2 = Q[base + 2], q3 = Q[base + 3];
  const q4 = Q[base + 4], q5 = Q[base + 5], q6 = Q[base + 6];
  const q7 = Q[base + 7], q8 = Q[base + 8], q9 = Q[base + 9];
  const val =
    q0 * x * x + 2 * q1 * x * y + 2 * q2 * x * z + 2 * q3 * x +
    q4 * y * y + 2 * q5 * y * z + 2 * q6 * y +
    q7 * z * z + 2 * q8 * z + q9;
  return val < 0 ? 0 : val;
}

function sumQuadricErr(Q, bu, bv, x, y, z) {
  return evalQuadric(Q, bu, x, y, z) + evalQuadric(Q, bv, x, y, z);
}

class EdgeMinHeap {
  constructor(initialCapacity = 1024) {
    let cap = Math.max(64, initialCapacity);
    this.err = new Float64Array(cap);
    this.u = new Int32Array(cap);
    this.v = new Int32Array(cap);
    this.vu = new Int32Array(cap);
    this.vv = new Int32Array(cap);
    this.size = 0;
  }
  _grow() {
    const next = this.err.length * 2;
    const grow = (arr, Ctor) => { const out = new Ctor(next); out.set(arr); return out; };
    this.err = grow(this.err, Float64Array);
    this.u = grow(this.u, Int32Array);
    this.v = grow(this.v, Int32Array);
    this.vu = grow(this.vu, Int32Array);
    this.vv = grow(this.vv, Int32Array);
  }
  push(err, u, v, vu, vv) {
    if (this.size >= this.err.length) this._grow();
    let i = this.size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.err[p] <= err) break;
      this.err[i] = this.err[p];
      this.u[i] = this.u[p]; this.v[i] = this.v[p];
      this.vu[i] = this.vu[p]; this.vv[i] = this.vv[p];
      i = p;
    }
    this.err[i] = err; this.u[i] = u; this.v[i] = v; this.vu[i] = vu; this.vv[i] = vv;
  }
  pop() {
    if (this.size === 0) return null;
    const out = { err: this.err[0], u: this.u[0], v: this.v[0], vu: this.vu[0], vv: this.vv[0] };
    const n = --this.size;
    if (n > 0) {
      const err = this.err[n], u = this.u[n], v = this.v[n], vu = this.vu[n], vv = this.vv[n];
      let i = 0;
      while (true) {
        let l = (i << 1) + 1, r = l + 1, best = i;
        if (l < n && this.err[l] < err) best = l;
        if (r < n && this.err[r] < (best === i ? err : this.err[l])) best = r;
        if (best === i) break;
        this.err[i] = this.err[best];
        this.u[i] = this.u[best]; this.v[i] = this.v[best];
        this.vu[i] = this.vu[best]; this.vv[i] = this.vv[best];
        i = best;
      }
      this.err[i] = err; this.u[i] = u; this.v[i] = v; this.vu[i] = vu; this.vv[i] = vv;
    }
    return out;
  }
}

/**
 * Simplify a multi-region atlas given unified global positions and per-region
 * global triangle arrays. Adjacent parcels share boundary vertices cleanly.
 */
export function simplifyAtlasMeshes(globalPositions, regionTriangles, retention) {
  const targetRatio = normalizeMeshRetention(retention);
  const vCount = globalPositions.length / 3;
  let totalTriangles = 0;
  for (const tris of regionTriangles.values()) totalTriangles += tris.length / 3;

  if (targetRatio >= 1 || totalTriangles < 8 || vCount < 4) {
    const regions = new Map();
    for (const [id, tris] of regionTriangles) {
      regions.set(id, compactRegion(globalPositions, tris));
    }
    return { regions, originalTriangles: totalTriangles, simplifiedTriangles: totalTriangles };
  }

  const pos = Float64Array.from(globalPositions);
  const Q = new Float64Array(vCount * 10);
  const regA = new Int32Array(vCount).fill(-1);
  const regB = new Int32Array(vCount).fill(-1);
  const regCount = new Uint8Array(vCount);
  const locked = new Uint8Array(vCount);

  // Flatten all triangles across regions
  const triA = new Int32Array(totalTriangles);
  const triB = new Int32Array(totalTriangles);
  const triC = new Int32Array(totalTriangles);
  const triRegion = new Int32Array(totalTriangles);
  const triDead = new Uint8Array(totalTriangles);
  const vTriCount = new Int32Array(vCount);

  const regionIds = [...regionTriangles.keys()];
  let tIdx = 0;
  for (let rIndex = 0; rIndex < regionIds.length; rIndex++) {
    const tris = regionTriangles.get(regionIds[rIndex]);
    // Track per-region edge usage to lock open boundaries
    const localEdges = new Map();
    const recordLocalEdge = (x, y) => {
      const lo = x < y ? x : y, hi = x < y ? y : x;
      const key = lo * 4294967296 + hi;
      localEdges.set(key, (localEdges.get(key) || 0) + 1);
    };

    for (let i = 0; i < tris.length; i += 3) {
      const a = tris[i], b = tris[i + 1], c = tris[i + 2];
      if (a === b || b === c || c === a) { triDead[tIdx] = 1; tIdx++; continue; }
      triA[tIdx] = a; triB[tIdx] = b; triC[tIdx] = c; triRegion[tIdx] = rIndex;
      vTriCount[a]++; vTriCount[b]++; vTriCount[c]++;
      recordLocalEdge(a, b); recordLocalEdge(b, c); recordLocalEdge(c, a);

      for (const v of [a, b, c]) {
        if (regCount[v] === 0) { regA[v] = rIndex; regCount[v] = 1; }
        else if (regCount[v] === 1 && regA[v] !== rIndex) { regB[v] = rIndex; regCount[v] = 2; }
        else if (regCount[v] === 2 && regA[v] !== rIndex && regB[v] !== rIndex) { regCount[v] = 3; locked[v] = 1; }
      }

      // Accumulate plane quadric
      const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
      const bx = pos[b * 3] - ax, by = pos[b * 3 + 1] - ay, bz = pos[b * 3 + 2] - az;
      const cx = pos[c * 3] - ax, cy = pos[c * 3 + 1] - ay, cz = pos[c * 3 + 2] - az;
      let nx = by * cz - bz * cy, ny = bz * cx - bx * cz, nz = bx * cy - by * cx;
      const len = Math.hypot(nx, ny, nz);
      if (len > 1e-12) {
        nx /= len; ny /= len; nz /= len;
        const d = -(nx * ax + ny * ay + nz * az);
        const q0 = nx * nx, q1 = nx * ny, q2 = nx * nz, q3 = nx * d;
        const q4 = ny * ny, q5 = ny * nz, q6 = ny * d;
        const q7 = nz * nz, q8 = nz * d, q9 = d * d;
        for (const v of [a, b, c]) {
          const base = v * 10;
          Q[base] += q0; Q[base + 1] += q1; Q[base + 2] += q2; Q[base + 3] += q3;
          Q[base + 4] += q4; Q[base + 5] += q5; Q[base + 6] += q6;
          Q[base + 7] += q7; Q[base + 8] += q8; Q[base + 9] += q9;
        }
      }
      tIdx++;
    }
    for (const [key, count] of localEdges) {
      if (count !== 2) {
        const hi = key % 4294967296, lo = (key - hi) / 4294967296;
        locked[lo] = 1; locked[hi] = 1;
      }
    }
  }

  // Vertex -> dynamic list of incident triangle indices
  const vTris = Array.from({ length: vCount }, (_, i) => {
    const arr = new Array(vTriCount[i]);
    arr.length = 0;
    return arr;
  });
  for (let t = 0; t < totalTriangles; t++) {
    if (triDead[t]) continue;
    vTris[triA[t]].push(t); vTris[triB[t]].push(t); vTris[triC[t]].push(t);
  }

  // Region membership check: can `from` collapse into `to` without breaking seams?
  function containsRegions(sup, sub) {
    if (regCount[sub] === 0) return true;
    if (regCount[sup] < regCount[sub]) return false;
    if (regCount[sub] === 1) {
      return regA[sup] === regA[sub] || (regCount[sup] >= 2 && regB[sup] === regA[sub]) || regCount[sup] >= 3;
    }
    if (regCount[sub] === 2) {
      if (regCount[sup] >= 3) return false;
      return (regA[sup] === regA[sub] && regB[sup] === regB[sub]) || (regA[sup] === regB[sub] && regB[sup] === regA[sub]);
    }
    return false;
  }

  function evaluateCollapse(u, v) {
    const uCanMove = !locked[u] && containsRegions(v, u);
    const vCanMove = !locked[v] && containsRegions(u, v);
    if (!uCanMove && !vCanMove) return null;
    const bu = u * 10, bv = v * 10;
    const ux = pos[u * 3], uy = pos[u * 3 + 1], uz = pos[u * 3 + 2];
    const vx = pos[v * 3], vy = pos[v * 3 + 1], vz = pos[v * 3 + 2];
    if (uCanMove && !vCanMove) {
      return { x: vx, y: vy, z: vz, err: sumQuadricErr(Q, bu, bv, vx, vy, vz), keep: v, drop: u };
    }
    if (vCanMove && !uCanMove) {
      return { x: ux, y: uy, z: uz, err: sumQuadricErr(Q, bu, bv, ux, uy, uz), keep: u, drop: v };
    }
    const mx = (ux + vx) * 0.5, my = (uy + vy) * 0.5, mz = (uz + vz) * 0.5;
    const eu = sumQuadricErr(Q, bu, bv, ux, uy, uz);
    const ev = sumQuadricErr(Q, bu, bv, vx, vy, vz);
    const em = sumQuadricErr(Q, bu, bv, mx, my, mz);
    if (em <= eu && em <= ev) return { x: mx, y: my, z: mz, err: em, keep: v, drop: u };
    if (ev <= eu) return { x: vx, y: vy, z: vz, err: ev, keep: v, drop: u };
    return { x: ux, y: uy, z: uz, err: eu, keep: u, drop: v };
  }

  const parent = new Int32Array(vCount);
  const version = new Int32Array(vCount);
  for (let i = 0; i < vCount; i++) parent[i] = i;
  const find = x => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    while (parent[x] !== r) { const p = parent[x]; parent[x] = r; x = p; }
    return r;
  };

  // Seed initial unique edges
  const heap = new EdgeMinHeap(totalTriangles * 2);
  const seenEdges = new Set();
  const pushEdge = (a, b) => {
    const lo = a < b ? a : b, hi = a < b ? b : a;
    if (lo === hi) return;
    const key = lo * 4294967296 + hi;
    if (seenEdges.has(key)) return;
    seenEdges.add(key);
    const ev = evaluateCollapse(lo, hi);
    if (ev) heap.push(ev.err, lo, hi, 0, 0);
  };
  for (let t = 0; t < totalTriangles; t++) {
    if (triDead[t]) continue;
    pushEdge(triA[t], triB[t]); pushEdge(triB[t], triC[t]); pushEdge(triC[t], triA[t]);
  }
  seenEdges.clear();

  function wouldFlip(vertex, other, nx, ny, nz) {
    const list = vTris[vertex];
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (triDead[t]) continue;
      const a = triA[t], b = triB[t], c = triC[t];
      if (a === other || b === other || c === other) continue;
      const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
      const bx = pos[b * 3], by = pos[b * 3 + 1], bz = pos[b * 3 + 2];
      const cx = pos[c * 3], cy = pos[c * 3 + 1], cz = pos[c * 3 + 2];
      const o1x = bx - ax, o1y = by - ay, o1z = bz - az;
      const o2x = cx - ax, o2y = cy - ay, o2z = cz - az;
      const onx = o1y * o2z - o1z * o2y, ony = o1z * o2x - o1x * o2z, onz = o1x * o2y - o1y * o2x;
      const olen = Math.hypot(onx, ony, onz);
      if (olen <= 1e-12) continue;
      const nax = a === vertex ? nx : ax, nay = a === vertex ? ny : ay, naz = a === vertex ? nz : az;
      const nbx = b === vertex ? nx : bx, nby = b === vertex ? ny : by, nbz = b === vertex ? nz : bz;
      const ncx = c === vertex ? nx : cx, ncy = c === vertex ? ny : cy, ncz = c === vertex ? nz : cz;
      const n1x = nbx - nax, n1y = nby - nay, n1z = nbz - naz;
      const n2x = ncx - nax, n2y = ncy - nay, n2z = ncz - naz;
      const nnx = n1y * n2z - n1z * n2y, nny = n1z * n2x - n1x * n2z, nnz = n1x * n2y - n1y * n2x;
      const nlen = Math.hypot(nnx, nny, nnz);
      if (nlen <= 1e-12) return true;
      if ((onx * nnx + ony * nny + onz * nnz) / (olen * nlen) < 0.2) return true;
    }
    return false;
  }

  const targetTriangles = Math.max(4, Math.round(totalTriangles * targetRatio));
  let aliveTriangles = totalTriangles;
  const maxSteps = totalTriangles * 3;
  let steps = 0;

  while (aliveTriangles > targetTriangles && heap.size > 0 && steps++ < maxSteps) {
    const item = heap.pop();
    const u = find(item.u), v = find(item.v);
    if (u === v || version[u] !== item.vu || version[v] !== item.vv) continue;
    const ev = evaluateCollapse(u, v);
    if (!ev) continue;
    const { keep, drop, x, y, z } = ev;
    if (wouldFlip(drop, keep, x, y, z) || wouldFlip(keep, drop, x, y, z)) continue;

    // Commit collapse: drop -> keep
    parent[drop] = keep;
    pos[keep * 3] = x; pos[keep * 3 + 1] = y; pos[keep * 3 + 2] = z;
    const bk = keep * 10, bd = drop * 10;
    for (let k = 0; k < 10; k++) Q[bk + k] += Q[bd + k];
    version[keep]++;
    version[drop]++;

    // Remap triangles incident to drop
    const dropTris = vTris[drop];
    const keepTris = vTris[keep];
    for (let i = 0; i < dropTris.length; i++) {
      const t = dropTris[i];
      if (triDead[t]) continue;
      if (triA[t] === drop) triA[t] = keep;
      if (triB[t] === drop) triB[t] = keep;
      if (triC[t] === drop) triC[t] = keep;
      const a = triA[t], b = triB[t], c = triC[t];
      if (a === b || b === c || c === a) {
        triDead[t] = 1;
        aliveTriangles--;
      } else {
        keepTris.push(t);
      }
    }
    vTris[drop] = [];

    // Compact keepTris and push refreshed edges to unique neighbors
    const neighbors = new Set();
    let write = 0;
    for (let i = 0; i < keepTris.length; i++) {
      const t = keepTris[i];
      if (triDead[t]) continue;
      keepTris[write++] = t;
      const a = triA[t], b = triB[t], c = triC[t];
      if (a !== keep) neighbors.add(a);
      if (b !== keep) neighbors.add(b);
      if (c !== keep) neighbors.add(c);
    }
    keepTris.length = write;
    for (const nb of neighbors) {
      const next = evaluateCollapse(keep, nb);
      if (next) heap.push(next.err, keep, nb, version[keep], version[nb]);
    }
  }

  // Gather surviving triangles per region and compact local buffers
  const perRegion = regionIds.map(() => []);
  let finalCount = 0;
  for (let t = 0; t < totalTriangles; t++) {
    if (triDead[t]) continue;
    const a = find(triA[t]), b = find(triB[t]), c = find(triC[t]);
    if (a === b || b === c || c === a) continue;
    perRegion[triRegion[t]].push(a, b, c);
    finalCount++;
  }

  const regions = new Map();
  for (let rIndex = 0; rIndex < regionIds.length; rIndex++) {
    regions.set(regionIds[rIndex], compactRegion(pos, perRegion[rIndex]));
  }
  return { regions, originalTriangles: totalTriangles, simplifiedTriangles: finalCount };
}

function compactRegion(globalPos, globalIndices) {
  const map = new Map();
  const localPos = [];
  const indices = new Uint32Array(globalIndices.length);
  for (let i = 0; i < globalIndices.length; i++) {
    const g = globalIndices[i];
    let local = map.get(g);
    if (local === undefined) {
      local = map.size;
      map.set(g, local);
      localPos.push(globalPos[g * 3], globalPos[g * 3 + 1], globalPos[g * 3 + 2]);
    }
    indices[i] = local;
  }
  return { positions: new Float32Array(localPos), indices };
}
