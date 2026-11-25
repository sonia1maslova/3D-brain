import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { createSmoothingData, smoothPositions } from '../src/smoothing.js';
import { parseNifti } from '../src/volume.js';
import { extractRegionMesh } from '../src/geometry.js';

// A corrugated open sheet: neighbouring heights alternate, simulating voxel
// steps. Its boundary and topology remain present through smoothing.
function sheet(){
  const n=14,positions=[],indices=[];
  for(let y=0;y<n;y++)for(let x=0;x<n;x++)positions.push(x,y,((x+y)%2?1:-1)*.3);
  for(let y=0;y<n-1;y++)for(let x=0;x<n-1;x++){const a=x+y*n;indices.push(a,a+1,a+n,a+1,a+n+1,a+n);}
  return {positions:Float32Array.from(positions),indices:Uint32Array.from(indices)};
}
test('medium smoothing removes corrugation without changing source coordinates or connectivity',()=>{
  const {positions,indices}=sheet(),original=positions.slice(),topology=indices.slice();
  const data=createSmoothingData(positions,indices,1),medium=smoothPositions(data,2);
  assert.deepEqual(positions,original);assert.deepEqual(indices,topology);assert.equal(medium.length,positions.length);assert.ok(medium.every(Number.isFinite));
  const energy=p=>{let sum=0;for(let i=2;i<p.length;i+=3)sum+=p[i]**2;return sum;};
  assert.ok(energy(medium)<energy(positions)*.1,'alternating step heights should largely disappear');
  assert.deepEqual(smoothPositions(data,0),original,'raw level restores the exact source geometry');
  for(let i=0;i<positions.length;i+=3)assert.ok(Math.hypot(...[0,1,2].map(a=>medium[i+a]-positions[i+a]))<=1.80001);
});
test('a tiny closed island retains its size and a disconnected isolated vertex stays fixed',()=>{
  const p=new Float32Array([1,1,1,-1,-1,1,-1,1,-1,1,-1,-1,100,100,100]);
  const triangles=new Uint32Array([0,2,1,0,1,3,0,3,2,1,2,3]),data=createSmoothingData(p,triangles,2);
  const smooth=smoothPositions(data,3);
  assert.deepEqual(smooth.slice(12),p.slice(12));
  const radius=values=>Math.sqrt(values.slice(0,12).reduce((s,v)=>s+v*v,0)/4);
  assert.ok(radius(smooth)>.95*radius(p),'a very small component must not collapse');
  assert.ok(smooth.every(Number.isFinite));
});

function neighborResidual(data,positions){
  let sum=0,count=0;
  for(let vertex=0;vertex<positions.length/3;vertex++){
    const start=data.offsets[vertex],end=data.offsets[vertex+1];if(start===end)continue;
    for(let axis=0;axis<3;axis++){
      let mean=0;for(let p=start;p<end;p++)mean+=positions[data.neighbors[p]*3+axis];
      sum+=(positions[vertex*3+axis]-mean/(end-start))**2;
    }
    count++;
  }
  return Math.sqrt(sum/count);
}

function radius(positions){
  const center=[0,0,0],count=positions.length/3;
  for(let i=0;i<positions.length;i++)center[i%3]+=positions[i]/count;
  return Math.sqrt(positions.reduce((sum,x,i)=>sum+(x-center[i%3])**2,0)/count);
}

test('real atlas medium preset is materially smoother than the previous strongest preset without size collapse',async()=>{
  const volume=await parseNifti(await readFile(new URL('../public/demo/Schaefer100_2mm.nii.gz',import.meta.url)));
  // Recorded from the shipped 24-cycle, .5/-.53 strongest preset before this
  // change. Its small movement cap is why merely renaming it was insufficient.
  const priorHighResiduals=new Map([[1,.1590104946],[15,.1458870517],[51,.1487464677]]);
  for(const [id,priorHigh]of priorHighResiduals){
    const region=volume.regions.find(r=>r.id===id),mesh=extractRegionMesh(volume,region);
    const unindexed=new THREE.BufferGeometry();unindexed.setAttribute('position',new THREE.BufferAttribute(mesh.positions,3));
    const geometry=mergeVertices(unindexed,.0001),positions=geometry.getAttribute('position').array;
    const data=createSmoothingData(positions,geometry.index.array,Math.min(...volume.spacing));
    const medium=smoothPositions(data,2),high=smoothPositions(data,3);
    assert.ok(neighborResidual(data,medium)<priorHigh*.75,`region ${id} must be visibly smoother than old high`);
    assert.ok(neighborResidual(data,high)<neighborResidual(data,medium)*.9,`region ${id} strongest must differ from medium`);
    assert.ok(Math.abs(radius(medium)/radius(positions)-1)<.02,`region ${id} must retain its overall size`);
    assert.ok(Math.abs(radius(high)/radius(positions)-1)<.02,`region ${id} strong must retain its overall size`);
    assert.deepEqual(smoothPositions(data,0),positions);
    geometry.dispose();unindexed.dispose();
  }
});
