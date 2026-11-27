// A consistent six-tetrahedra decomposition avoids an external geometry dependency.
// Binary labels are sampled at voxel centres; the isosurface lies at 0.5.
// Optional smoothVox (1..4) applies an SPM/nii_nii2atlas-style separable 3D
// Gaussian blur in voxel space before linear-interpolated marching tetrahedra.
const CORNERS = [[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]];
const TETRAHEDRA = [[0,5,1,6],[0,1,2,6],[0,2,3,6],[0,3,7,6],[0,7,4,6],[0,4,5,6]];
const MAX_TRIANGLES = 2_000_000;
const FWHM_TO_SIGMA = 1 / Math.sqrt(8 * Math.LN2);
const DEFAULT_SMOOTH_VOX_THRESH = 0.555;

export function normalizeSmoothVox(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.min(4, Math.round(n))) : 0;
}

function gaussianKernel1D(fwhm) {
  const sigma = fwhm * FWHM_TO_SIGMA;
  const radius = Math.max(1, Math.ceil(3 * sigma));
  const kernel = new Float32Array(radius * 2 + 1);
  let sum = 0;
  for (let k = -radius; k <= radius; k++) {
    const w = Math.exp(-0.5 * (k / sigma) ** 2);
    kernel[k + radius] = w;
    sum += w;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] /= sum;
  return { kernel, radius };
}

function lerpCorner(a, b, iso) {
  const denom = b.val - a.val;
  const t = Math.abs(denom) > 1e-12 ? Math.max(0, Math.min(1, (iso - a.val) / denom)) : 0.5;
  return [
    a.pt[0] + t * (b.pt[0] - a.pt[0]),
    a.pt[1] + t * (b.pt[1] - a.pt[1]),
    a.pt[2] + t * (b.pt[2] - a.pt[2]),
  ];
}

function extractSmoothedRegionMesh(volume, region, smoothVox, emit) {
  const { dims: [nx, ny, nz], data } = volume;
  const [minX, minY, minZ, maxX, maxY, maxZ] = region.bounds;
  const { kernel, radius } = gaussianKernel1D(smoothVox);
  const pad = radius + 1;
  const x0 = minX - pad, y0 = minY - pad, z0 = minZ - pad;
  const sx = (maxX - minX + 1) + 2 * pad;
  const sy = (maxY - minY + 1) + 2 * pad;
  const sz = (maxZ - minZ + 1) + 2 * pad;
  const plane = sx * sy, total = plane * sz;
  const bufA = new Float32Array(total);
  const bufB = new Float32Array(total);

  let any = false;
  for (let z = minZ; z <= maxZ; z++) {
    if (z < 0 || z >= nz) continue;
    const lz = z - z0, zOffSrc = nx * ny * z, zOffDst = plane * lz;
    for (let y = minY; y <= maxY; y++) {
      if (y < 0 || y >= ny) continue;
      const ly = y - y0, yOffSrc = zOffSrc + nx * y, yOffDst = zOffDst + sx * ly;
      for (let x = minX; x <= maxX; x++) {
        if (x < 0 || x >= nx) continue;
        if (data[yOffSrc + x] === region.id) {
          bufA[yOffDst + (x - x0)] = 1;
          any = true;
        }
      }
    }
  }
  if (!any) return;

  // Separable 3D Gaussian blur: X -> Y -> Z. Outer 1-voxel shell stays 0 for closed surfaces.
  for (let z = pad; z <= sz - 1 - pad; z++) {
    const zOff = plane * z;
    for (let y = pad; y <= sy - 1 - pad; y++) {
      const row = zOff + sx * y;
      for (let x = 1; x < sx - 1; x++) {
        const kMin = Math.max(-radius, -x), kMax = Math.min(radius, sx - 1 - x);
        let acc = 0;
        for (let k = kMin; k <= kMax; k++) acc += bufA[row + x + k] * kernel[k + radius];
        bufB[row + x] = acc;
      }
    }
  }
  bufA.fill(0);
  for (let z = pad; z <= sz - 1 - pad; z++) {
    const zOff = plane * z;
    for (let y = 1; y < sy - 1; y++) {
      const kMin = Math.max(-radius, -y), kMax = Math.min(radius, sy - 1 - y);
      const dstRow = zOff + sx * y;
      for (let x = 1; x < sx - 1; x++) {
        let acc = 0;
        for (let k = kMin; k <= kMax; k++) acc += bufB[zOff + sx * (y + k) + x] * kernel[k + radius];
        bufA[dstRow + x] = acc;
      }
    }
  }
  bufB.fill(0);
  let maxVal = 0;
  for (let z = 1; z < sz - 1; z++) {
    const kMin = Math.max(-radius, -z), kMax = Math.min(radius, sz - 1 - z);
    const dstPlane = plane * z;
    for (let y = 1; y < sy - 1; y++) {
      const rowOff = sx * y, dstRow = dstPlane + rowOff;
      for (let x = 1; x < sx - 1; x++) {
        let acc = 0;
        for (let k = kMin; k <= kMax; k++) acc += bufA[plane * (z + k) + rowOff + x] * kernel[k + radius];
        bufB[dstRow + x] = acc;
        if (acc > maxVal) maxVal = acc;
      }
    }
  }
  if (maxVal <= 1e-6) return;

  // Match nii_nii2atlas relative threshold (0.555 * peak) so tiny nuclei survive instead of vanishing.
  const iso = DEFAULT_SMOOTH_VOX_THRESH * maxVal;
  const corners = CORNERS.map(() => ({ pt: [0, 0, 0], val: 0, inside: false }));
  for (let z = 0; z < sz - 1; z++) for (let y = 0; y < sy - 1; y++) for (let x = 0; x < sx - 1; x++) {
    let occupied = 0;
    for (let c = 0; c < 8; c++) {
      const [dx, dy, dz] = CORNERS[c];
      const lx = x + dx, ly = y + dy, lz = z + dz;
      const val = bufB[lx + sx * (ly + sy * lz)];
      const inside = val >= iso;
      if (inside) occupied++;
      const slot = corners[c];
      slot.pt[0] = x0 + lx; slot.pt[1] = y0 + ly; slot.pt[2] = z0 + lz;
      slot.val = val; slot.inside = inside;
    }
    if (occupied === 0 || occupied === 8) continue;
    for (const tetra of TETRAHEDRA) {
      const inside = [], outside = [];
      for (const c of tetra) (corners[c].inside ? inside : outside).push(corners[c]);
      if (!inside.length || !outside.length) continue;
      const outward = [0, 0, 0];
      for (const p of outside) for (let axis = 0; axis < 3; axis++) outward[axis] += p.pt[axis] / outside.length;
      for (const p of inside) for (let axis = 0; axis < 3; axis++) outward[axis] -= p.pt[axis] / inside.length;
      if (inside.length === 1) {
        const a = inside[0];
        emit(lerpCorner(a, outside[0], iso), lerpCorner(a, outside[1], iso), lerpCorner(a, outside[2], iso), outward);
      } else if (inside.length === 3) {
        const a = outside[0];
        emit(lerpCorner(a, inside[0], iso), lerpCorner(a, inside[1], iso), lerpCorner(a, inside[2], iso), outward);
      } else {
        const a = lerpCorner(inside[0], outside[0], iso), b = lerpCorner(inside[0], outside[1], iso);
        const c = lerpCorner(inside[1], outside[0], iso), d = lerpCorner(inside[1], outside[1], iso);
        emit(a, b, c, outward); emit(b, d, c, outward);
      }
    }
  }
}

export function extractRegionMesh(volume, region, options = {}) {
  const smoothVox = normalizeSmoothVox(options.smoothVox);
  const { dims: [nx, ny, nz], data, affine: m } = volume;
  const [minX, minY, minZ, maxX, maxY, maxZ] = region.bounds;
  let capacity = Math.max(1024, Math.min(region.count * 18, 65536));
  let positions = new Float32Array(capacity); let length = 0;
  const reflection = m[0]*(m[5]*m[10]-m[6]*m[9])-m[1]*(m[4]*m[10]-m[6]*m[8])+m[2]*(m[4]*m[9]-m[5]*m[8]);
  function emit(p, q, r, outward) {
    // Work in voxel space for winding, then preserve outward orientation across reflections.
    const ux = q[0]-p[0], uy = q[1]-p[1], uz = q[2]-p[2];
    const vx = r[0]-p[0], vy = r[1]-p[1], vz = r[2]-p[2];
    const dot = (uy*vz-uz*vy)*outward[0] + (uz*vx-ux*vz)*outward[1] + (ux*vy-uy*vx)*outward[2];
    if ((dot < 0) !== (reflection < 0)) [q, r] = [r, q];
    if (length / 9 >= MAX_TRIANGLES) throw new Error(`脑区 ${region.id} 的网格超过 200 万个三角形，请先降低图谱分辨率。`);
    if (length + 9 > capacity) {
      capacity = Math.min(MAX_TRIANGLES * 9, Math.max(capacity * 2, length + 9));
      const larger = new Float32Array(capacity); larger.set(positions); positions = larger;
    }
    for (const point of [p,q,r]) {
      const [x,y,z] = point;
      positions[length++] = m[0]*x+m[1]*y+m[2]*z+m[3];
      positions[length++] = m[4]*x+m[5]*y+m[6]*z+m[7];
      positions[length++] = m[8]*x+m[9]*y+m[10]*z+m[11];
    }
  }
  if (smoothVox > 0) {
    extractSmoothedRegionMesh(volume, region, smoothVox, emit);
    return { id: region.id, positions: positions.slice(0, length), smoothVox };
  }
  const samples = new Array(8);
  const cornerPoints = CORNERS.map(() => [0,0,0]);
  const mid = (a,b) => [(a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2];
  for (let z = minZ - 1; z <= maxZ; z++) for (let y = minY - 1; y <= maxY; y++) for (let x = minX - 1; x <= maxX; x++) {
    let occupied = 0;
    for (let c = 0; c < 8; c++) {
      const [dx,dy,dz] = CORNERS[c]; const i=x+dx, j=y+dy, k=z+dz;
      const inside = i>=0 && j>=0 && k>=0 && i<nx && j<ny && k<nz && data[i+nx*(j+ny*k)]===region.id;
      samples[c] = inside; if (inside) occupied++;
      cornerPoints[c][0]=i; cornerPoints[c][1]=j; cornerPoints[c][2]=k;
    }
    if (occupied === 0 || occupied === 8) continue;
    for (const tetra of TETRAHEDRA) {
      const inside = [], outside = [];
      for (const c of tetra) (samples[c] ? inside : outside).push(cornerPoints[c]);
      if (!inside.length || !outside.length) continue;
      const outward = [0,0,0];
      for (const p of outside) for (let axis=0;axis<3;axis++) outward[axis] += p[axis]/outside.length;
      for (const p of inside) for (let axis=0;axis<3;axis++) outward[axis] -= p[axis]/inside.length;
      if (inside.length === 1) {
        const a=inside[0]; emit(mid(a,outside[0]),mid(a,outside[1]),mid(a,outside[2]),outward);
      } else if (inside.length === 3) {
        const a=outside[0]; emit(mid(a,inside[0]),mid(a,inside[1]),mid(a,inside[2]),outward);
      } else {
        const a=mid(inside[0],outside[0]), b=mid(inside[0],outside[1]);
        const c=mid(inside[1],outside[0]), d=mid(inside[1],outside[1]);
        emit(a,b,c,outward); emit(b,d,c,outward);
      }
    }
  }
  return { id: region.id, positions: positions.slice(0,length), smoothVox: 0 };
}
