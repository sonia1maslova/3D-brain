// A consistent six-tetrahedra decomposition avoids an external geometry dependency.
// Binary labels are sampled at voxel centres; the isosurface lies at 0.5.
const CORNERS = [[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]];
const TETRAHEDRA = [[0,5,1,6],[0,1,2,6],[0,2,3,6],[0,3,7,6],[0,7,4,6],[0,4,5,6]];
const MAX_TRIANGLES = 2_000_000;

export function extractRegionMesh(volume, region) {
  const { dims: [nx, ny, nz], data, affine: m } = volume;
  const [minX, minY, minZ, maxX, maxY, maxZ] = region.bounds;
  let capacity = Math.max(1024, Math.min(region.count * 18, 65536));
  let positions = new Float32Array(capacity); let length = 0;
  const samples = new Array(8);
  const cornerPoints = CORNERS.map(() => [0,0,0]);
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
  const reflection = m[0]*(m[5]*m[10]-m[6]*m[9])-m[1]*(m[4]*m[10]-m[6]*m[8])+m[2]*(m[4]*m[9]-m[5]*m[8]);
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
  return { id: region.id, positions: positions.slice(0,length) };
}
