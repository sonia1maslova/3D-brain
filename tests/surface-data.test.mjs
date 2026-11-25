import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'fflate';
import { createSurfaceDataset,decodeSurfaceTemplate } from '../src/surface-data.js';
const mesh={positions:new Float32Array([0,0,0,1,0,0,0,1,0]),indices:new Uint32Array([0,1,2])};
const template={id:'fixture',name:'Fixture',hemispheres:{left:mesh,right:mesh}};

test('surface identities separate source IDs by hemisphere and preserve meaningful source zero',()=>{
  const parsed={format:'cifti-label',name:'fixture',maps:[{labels:new Map([[0,{name:'V1'}],[-3,{name:'Area A'}]]),hemispheres:{left:Int32Array.from([0,-3,0]),right:Int32Array.from([-3,0,0])},vertexMasks:{left:Uint8Array.from([1,1,0]),right:Uint8Array.from([1,0,0])},subcorticalCount:2}]};
  const data=createSurfaceDataset([{parsed}],template);
  assert.equal(data.labels.size,3);assert.equal(data.parts[0].vertexLabels[2],0);assert.equal(data.parts[1].vertexLabels[1],0);
  assert.notEqual(data.parts[0].vertexLabels[1],data.parts[1].vertexLabels[0]);
  assert.equal(data.regionSources.get(data.parts[0].vertexLabels[0]).sourceLabelId,0);assert.equal(data.warnings.length,1);
});
test('GIfTI hemisphere and template compatibility are explicit, failed imports never mutate data',()=>{
  const source={name:'unknown.label.gii',maps:[{labels:new Map([[1,{name:'Area'}]]),unassigned:Int32Array.from([1,1,1])}]};
  assert.throws(()=>createSurfaceDataset([{parsed:source}],template),/指定/);
  assert.equal(createSurfaceDataset([{parsed:source,hemisphere:'left'}],template).parts[1].vertexLabels.every(value=>value===0),true);
  assert.throws(()=>createSurfaceDataset([{parsed:source,hemisphere:'left'},{parsed:source,hemisphere:'left'}],template),/同一半球/);
  assert.throws(()=>createSurfaceDataset([{parsed:source,hemisphere:'left'}],{hemispheres:{left:{...mesh,positions:new Float32Array(12)}}}),/不匹配/);
  assert.deepEqual(source.maps[0].unassigned,Int32Array.from([1,1,1]));
});

test('declared surface spaces and geometric hemisphere metadata must match, while unknown space stays explicit',()=>{
  const source=space=>({name:'labels',metadata:space?{SurfaceSpace:space}:{},maps:[{labels:new Map([[1,{name:'Area'}]]),hemispheres:{left:Int32Array.from([1,1,1])}}]});
  const standard={...template,id:'fsLR32k',family:'fs_LR',density:'32k'};
  assert.throws(()=>createSurfaceDataset([{parsed:source('fsaverage5')}],standard),/表面空间.*不匹配/);
  assert.throws(()=>createSurfaceDataset([{parsed:source('fs_LR164k')}],standard),/表面空间.*不匹配/);
  assert.throws(()=>createSurfaceDataset([{parsed:source('native')}],standard),/表面空间.*不匹配/);
  assert.equal(createSurfaceDataset([{parsed:source('fs_LR_32k')}],standard).warnings.length,0);
  assert.match(createSurfaceDataset([{parsed:source()}],standard).warnings.join(' '),/顶点数量一致不能证明顶点顺序/);
  assert.match(createSurfaceDataset([{parsed:source('unrecognized-space')}],standard).warnings.join(' '),/无法完整核对/);
  assert.throws(()=>createSurfaceDataset([{parsed:source('fs_LR32k'),hemisphere:'right'}],standard),/指定半球/);
  assert.throws(()=>createSurfaceDataset([{parsed:source('fs_LR32k')}],{...standard,hemispheres:{left:{...mesh,hemisphere:'right'}}}),/另一侧/);
  const custom={id:'custom',family:'custom',hemispheres:{left:{...mesh,metadata:{SurfaceSpace:'fsaverage5'}}}};
  assert.throws(()=>createSurfaceDataset([{parsed:source('fs_LR32k')}],custom),/表面空间.*不匹配/);
});

test('CIFTI masks cannot silently omit labels by having the wrong length or invalid membership',()=>{
  const parsed={name:'labels',maps:[{labels:new Map([[1,{name:'Area'}]]),hemispheres:{left:Int32Array.from([1,1,1])},vertexMasks:{left:Uint8Array.from([1,1])}}]};
  assert.throws(()=>createSurfaceDataset([{parsed}],template),/顶点有效范围/);
  parsed.maps[0].vertexMasks.left=Uint8Array.from([1,2,1]);
  assert.throws(()=>createSurfaceDataset([{parsed}],template),/顶点有效范围/);
});

test('template decompression rejects untrusted gzip sizes, truncated bytes and payload larger than geometry header',()=>{
  const raw=new Uint8Array(16+mesh.positions.byteLength+mesh.indices.byteLength),view=new DataView(raw.buffer);
  raw.set(new TextEncoder().encode('BRAINSM1'));view.setUint32(8,3,true);view.setUint32(12,1,true);
  raw.set(new Uint8Array(mesh.positions.buffer),16);raw.set(new Uint8Array(mesh.indices.buffer),16+mesh.positions.byteLength);
  const valid=gzipSync(raw);assert.deepEqual(decodeSurfaceTemplate(valid),mesh);
  const oversized=valid.slice();new DataView(oversized.buffer).setUint32(oversized.length-4,0xffffffff,true);
  assert.throws(()=>decodeSurfaceTemplate(oversized),/解压尺寸超过/);
  assert.throws(()=>decodeSurfaceTemplate(valid.subarray(0,valid.length-1)));
  const extra=new Uint8Array(64*1024);extra.set(raw);
  assert.throws(()=>decodeSurfaceTemplate(gzipSync(extra)),/尺寸无效或数据不完整/);
  const emptyHeader=raw.slice();new DataView(emptyHeader.buffer).setUint32(8,0,true);
  assert.throws(()=>decodeSurfaceTemplate(gzipSync(emptyHeader)),/尺寸无效/);
});
test('both embedded standard surface geometries have the declared counts and valid indices',async()=>{
  const manifest=JSON.parse(await readFile(new URL('../public/surface/manifest.json',import.meta.url),'utf8'));
  for(const template of manifest.templates)for(const item of Object.values(template.hemispheres)){
    const mesh=decodeSurfaceTemplate(await readFile(new URL('../public/surface/'+item.file,import.meta.url)));
    assert.equal(mesh.positions.length/3,item.vertexCount);assert.equal(mesh.indices.length/3,item.triangleCount);
  }
});
