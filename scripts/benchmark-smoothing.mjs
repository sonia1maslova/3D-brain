import { readFile, writeFile, mkdir } from 'node:fs/promises';
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { parseNifti } from '../src/volume.js';
import { extractRegionMesh } from '../src/geometry.js';
import { createSmoothingData, smoothPositions } from '../src/smoothing.js';

// Previous released strongest preset, retained here only to measure the change.
function legacyHigh(data){
  const {original,offsets,neighbors,order,components}=data;
  let p=original.slice(),next=new Float32Array(p.length);
  for(let step=0;step<48;step++){
    const coefficient=step%2?-.53:.5;
    for(let vertex=0;vertex<p.length/3;vertex++){
      const start=offsets[vertex],end=offsets[vertex+1],at=vertex*3;
      for(let axis=0;axis<3;axis++){
        if(start===end){next[at+axis]=p[at+axis];continue;}
        let sum=0;for(let k=start;k<end;k++)sum+=p[neighbors[k]*3+axis];
        next[at+axis]=p[at+axis]+coefficient*(sum/(end-start)-p[at+axis]);
      }
    }
    [p,next]=[next,p];
  }
  for(const component of components){
    const {start,end,center}=component,size=end-start,drift=[0,0,0];
    for(let i=start;i<end;i++)for(let axis=0;axis<3;axis++)drift[axis]+=p[order[i]*3+axis];
    for(let axis=0;axis<3;axis++)drift[axis]=drift[axis]/size-center[axis];
    const t=Math.max(0,Math.min(1,(size-32)/512));
    const oldLimit=component.maxDisplacement*(.025+.075*t)/(.025+.325*t),limit=Math.min(data.spacing,oldLimit);
    for(let i=start;i<end;i++){
      const at=order[i]*3,delta=[0,1,2].map(axis=>p[at+axis]-drift[axis]-original[at+axis]);
      const distance=Math.hypot(...delta),scale=distance>limit?limit/distance:1;
      for(let axis=0;axis<3;axis++)p[at+axis]=original[at+axis]+delta[axis]*scale;
    }
  }
  return p;
}
function roughness(data,p){let sum=0,n=0;for(let i=0;i<p.length/3;i++){const a=data.offsets[i],b=data.offsets[i+1];if(a===b)continue;for(let k=0;k<3;k++){let mean=0;for(let j=a;j<b;j++)mean+=p[data.neighbors[j]*3+k];sum+=(p[i*3+k]-mean/(b-a))**2;}n++;}return Math.sqrt(sum/n);}
function rms(p){const c=[0,0,0];for(let i=0;i<p.length;i++)c[i%3]+=p[i]/(p.length/3);return Math.sqrt(p.reduce((sum,x,i)=>sum+(x-c[i%3])**2,0)/(p.length/3));}
const volume=await parseNifti(await readFile(new URL('../public/demo/Schaefer100_2mm.nii.gz',import.meta.url)));
const ids=process.argv.includes('--all')?volume.regions.map(r=>r.id):[1,15,16,32,50,51,97],results=[];
const started=performance.now();
for(const id of ids){
  const region=volume.regions.find(r=>r.id===id),raw=extractRegionMesh(volume,region),unindexed=new THREE.BufferGeometry();unindexed.setAttribute('position',new THREE.BufferAttribute(raw.positions,3));
  const geometry=mergeVertices(unindexed,.0001),p=geometry.attributes.position.array,indices=geometry.index.array,data=createSmoothingData(p,indices,Math.min(...volume.spacing));
  let start=performance.now();const oldHigh=legacyHigh(data);const oldMS=performance.now()-start;start=performance.now();const medium=smoothPositions(data,2);const mediumMS=performance.now()-start;start=performance.now();const high=smoothPositions(data,3);const highMS=performance.now()-start;
  results.push({id,vertices:p.length/3,rawRoughness:roughness(data,p),oldHighRoughness:roughness(data,oldHigh),mediumRoughness:roughness(data,medium),highRoughness:roughness(data,high),oldMS,mediumMS,highMS,mediumRMSRatio:rms(medium)/rms(p),highRMSRatio:rms(high)/rms(p)});
  geometry.dispose();unindexed.dispose();
}
const total={regions:ids.length,wallMS:performance.now()-started,oldMS:results.reduce((sum,r)=>sum+r.oldMS,0),mediumMS:results.reduce((sum,r)=>sum+r.mediumMS,0),highMS:results.reduce((sum,r)=>sum+r.highMS,0),meanMediumResidualRatio:results.reduce((sum,r)=>sum+r.mediumRoughness/r.oldHighRoughness,0)/results.length,meanHighResidualRatio:results.reduce((sum,r)=>sum+r.highRoughness/r.oldHighRoughness,0)/results.length,maxMediumSizeChange:Math.max(...results.map(r=>Math.abs(r.mediumRMSRatio-1))),maxHighSizeChange:Math.max(...results.map(r=>Math.abs(r.highRMSRatio-1)))};
await mkdir('test-results',{recursive:true});await writeFile('test-results/smoothing-benchmark.json',JSON.stringify({total,results},null,2));console.log(JSON.stringify(total,null,2));
