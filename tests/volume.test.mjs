import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { parseNifti, parseLabels, makeSyntheticAtlas, encodeNifti, voxelToWorld, worldToVoxel } from '../src/volume.js';
import { extractRegionMesh } from '../src/geometry.js';

function fixture() {
  const volume = { name:'fixture', dims:[3,2,2], data:new Int32Array([1,0,2,0,0,0,0,0,0,0,0,1]), affine:[0,-2,0,10, 3,0,0,-6, 0,0,-4,20, 0,0,0,1] };
  return { volume, bytes: encodeNifti(volume) };
}

test('NIfTI round trip preserves IDs, non-canonical affine, regions, and inverse coordinates', async () => {
  const { bytes, volume }=fixture(); const read=await parseNifti(bytes,'fixture.nii');
  assert.deepEqual(read.dims,volume.dims); assert.deepEqual(read.data,volume.data); assert.deepEqual(read.affine,volume.affine);
  assert.deepEqual(read.regions.map(r=>[r.id,r.count]),[[1,2],[2,1]]);
  assert.deepEqual(read.regions[0].bounds,[0,0,0,2,1,1]);
  assert.deepEqual(voxelToWorld(read,[1,1,1]),[8,-3,16]);
  worldToVoxel(read,[8,-3,16]).forEach((x,i)=>assert.ok(Math.abs(x-[1,1,1][i])<1e-10));
  assert.equal(read.voxelVolume,24);
});

test('gzip compressed NIfTI loads without changing labels', async()=> {
  const {bytes,volume}=fixture(); const compressed=gzipSync(bytes);
  const read=await parseNifti(compressed,'fixture.nii.gz'); assert.deepEqual(read.data,volume.data);
});

test('big endian, slope/intercept, and metre units are applied',async()=> {
  const {volume}=fixture(); const src=encodeNifti(volume); const bytes=new Uint8Array(src.length); const view=new DataView(bytes.buffer);
  bytes.set(src); const little=new DataView(src.buffer);
  for(const offset of [0])view.setInt32(offset,little.getInt32(offset,true),false);
  for(const offset of [40,42,44,46,48,50,52,54,68,70,72,252,254])view.setInt16(offset,little.getInt16(offset,true),false);
  for(const offset of [76,80,84,88,108,112,116,280,284,288,292,296,300,304,308,312,316,320,324])view.setFloat32(offset,little.getFloat32(offset,true),false);
  for(let i=0;i<volume.data.length;i++)view.setInt32(352+i*4,volume.data[i],false);
  view.setFloat32(112,2,false); view.setFloat32(116,0,false); view.setUint8(123,1);
  const read=await parseNifti(bytes); assert.deepEqual(read.regions.map(r=>r.id),[2,4]);
  assert.deepEqual(voxelToWorld(read,[0,0,0]),[10000,-6000,20000]);
});

test('invalid noninteger labels, truncated arrays, and actual 4D input are rejected',async()=> {
  const {bytes}=fixture(); const float=bytes.slice(); const v=new DataView(float.buffer);
  v.setInt16(70,16,true);v.setFloat32(352,0.25,true);
  await assert.rejects(parseNifti(float),/整数标签/);
  await assert.rejects(parseNifti(bytes.slice(0,-1)),/数据段不完整/);
  const four=bytes.slice(); const fv=new DataView(four.buffer);fv.setInt16(40,4,true);fv.setInt16(48,2,true);
  await assert.rejects(parseNifti(four),/三维离散/);
});

test('label tables support quotes, semicolon lists, Unicode, and FreeSurfer colors',()=> {
  assert.deepEqual(parseLabels('id,name,color\n7,"区域, 左侧",#aabbcc').get(7),{name:'区域, 左侧',color:'#aabbcc'});
  assert.equal(parseLabels('1;pu;putamen\n2;cd;caudate').get(2).name,'cd');
  assert.deepEqual(parseLabels('# comment\n1 Cortex 255 128 0 0').get(1),{name:'Cortex',color:'#ff8000'});
  assert.throws(()=>parseLabels('id\tname\n1\tA\n1\tB'),/重复/);
  assert.deepEqual(parseLabels('id,name,name_zh,name_en,color\n7,original,海马,Hippocampus,#aabbcc').get(7),{name:'original',nameZh:'海马',nameEn:'Hippocampus',color:'#aabbcc'});
});

test('mesh retains disconnected components, half-voxel extents and reflected affine winding',async()=> {
  const {bytes}=fixture();const volume=await parseNifti(bytes);const mesh=extractRegionMesh(volume,volume.regions[0]);
  assert.ok(mesh.positions.length>0);assert.equal(mesh.positions.length%9,0);
  let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
  for(let i=0;i<mesh.positions.length;i+=3){minX=Math.min(minX,mesh.positions[i]);maxX=Math.max(maxX,mesh.positions[i]);minY=Math.min(minY,mesh.positions[i+1]);maxY=Math.max(maxY,mesh.positions[i+1]);}
  assert.equal(minX,7);assert.equal(maxX,11);assert.equal(minY,-7.5);assert.equal(maxY,1.5);
  // Signed volume must be positive for outward-facing triangles, even after reflection.
  let signed=0;const p=mesh.positions;
  for(let i=0;i<p.length;i+=9)signed+=(p[i]*(p[i+4]*p[i+8]-p[i+5]*p[i+7])+p[i+1]*(p[i+5]*p[i+6]-p[i+3]*p[i+8])+p[i+2]*(p[i+3]*p[i+7]-p[i+4]*p[i+6]))/6;
  assert.ok(signed>0);
});

test('demo is explicitly synthetic and is a reusable NIfTI plus label map',async()=> {
  const volume=makeSyntheticAtlas();assert.equal(volume.synthetic,true);assert.equal(volume.labels.size,12);assert.match(volume.warnings[0],/未经解剖/);
  const read=await parseNifti(encodeNifti(volume));assert.equal(read.regions.length,12);assert.deepEqual(read.data,volume.data);
});
