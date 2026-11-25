import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { NativeSurfaceLayer, buildNativeSurfaceGeometry } from '../src/native-surface.js';

const table=new Map([[1,{name:'Area one',color:'#ff0000'}],[2,{name:'Area two',color:'#008800'}],[7,{name:'Area seven',color:'#1122ff'}]]);
const triangle=(labels=[1,2,1],z=0,hemisphere='left')=>({hemisphere,
  positions:Float32Array.from([0,0,z,2,0,z,0,2,z]),indices:Uint32Array.from([0,1,2]),vertexLabels:Int32Array.from(labels)});
const ray=(x,y)=>new THREE.Raycaster(new THREE.Vector3(x,y,10),new THREE.Vector3(0,0,-1));

test('categorical dual cells preserve a one-vertex parcel, total area, and matching boundary geometry',()=>{
  const part=triangle([1,2,1]),before={positions:part.positions.slice(),indices:part.indices.slice(),labels:part.vertexLabels.slice()};
  const result=buildNativeSurfaceGeometry([part],table);
  assert.equal(result.renderTriangles,6);assert.equal(result.segments,2);
  assert.equal(result.regions.find(region=>region.id===1).vertexCount,2);
  assert.equal(result.regions.find(region=>region.id===2).vertexCount,1);
  assert.ok(Math.abs(result.regions.find(region=>region.id===1).areaMM2-4/3)<1e-6);
  assert.ok(Math.abs(result.regions.find(region=>region.id===2).areaMM2-2/3)<1e-6);
  assert.deepEqual([...new Set(result.faceLabels)],[1,2]);
  assert.ok(result.boundaryLabels.every(id=>id===1||id===2));
  assert.deepEqual(result.regions.find(region=>region.id===1).neighborIds,[2]);
  assert.deepEqual(result.regions.find(region=>region.id===2).neighborIds,[1]);
  assert.deepEqual(part.positions,before.positions);assert.deepEqual(part.indices,before.indices);assert.deepEqual(part.vertexLabels,before.labels);
  for(let at=0;at<result.boundaryPositions.length;at+=6){
    assert.ok(Math.abs(result.boundaryPositions[at+3]-2/3)<1e-6);
    assert.ok(Math.abs(result.boundaryPositions[at+4]-2/3)<1e-6);
  }
});

test('uniform triangles add no parcel boundary and all three-label branches are explicit',()=>{
  const uniform=buildNativeSurfaceGeometry([triangle([1,1,1])],table);
  assert.equal(uniform.renderTriangles,1);assert.equal(uniform.segments,0);
  assert.ok(Math.abs(uniform.regions[0].areaMM2-2)<1e-6);
  const mixed=buildNativeSurfaceGeometry([triangle([1,2,7])],table);
  assert.equal(mixed.renderTriangles,6);assert.equal(mixed.segments,3);
  assert.deepEqual(mixed.regions.map(region=>region.id),[1,2,7]);
  for(const region of mixed.regions)assert.deepEqual(region.neighborIds,[1,2,7].filter(id=>id!==region.id));
  for(const region of mixed.regions)assert.ok(Math.abs(region.areaMM2-2/3)<1e-6);
});

test('actual mesh picking agrees with the visible categorical cells rather than majority voting',()=>{
  const layer=new NativeSurfaceLayer({parts:[triangle()],labels:table});
  try{
    assert.equal(layer.pick(ray(.1,.1)).id,1);
    const small=layer.pick(ray(1.7,.1));
    assert.equal(small.id,2);assert.equal(small.hemisphere,'left');assert.equal(small.vertexIndex,1);
    assert.equal(layer.pick(ray(.1,1.7)).id,1);
    assert.equal(layer.pick(ray(1.8,1.8)),null);
    const position=layer.mesh.geometry.attributes.position,color=layer.mesh.geometry.attributes.color;
    for(let face=0;face<layer.data.faceLabels.length;face++){
      for(let vertex=1;vertex<3;vertex++){
        for(let axis=0;axis<3;axis++)assert.equal(color.array[face*9+axis],color.array[face*9+vertex*3+axis]);
      }
    }
    assert.equal(position.count,18);assert.equal(layer.boundaryLines.geometry.attributes.position.count,4);
  }finally{layer.dispose();}
});

test('a nearest unassigned surface blocks farther labels until it is deliberately cropped or isolated away',()=>{
  const layer=new NativeSurfaceLayer({parts:[triangle([0,0,0],1,'left'),triangle([7,7,7],0,'right')],labels:table});
  try{
    assert.equal(layer.pick(ray(.2,.2)),null);
    const plane=new THREE.Plane(new THREE.Vector3(0,0,-1),.5);
    layer.setOptions({clippingEnabled:true,clipPlane:plane});
    assert.equal(layer.pick(ray(.2,.2)).id,7);
    layer.setOptions({clippingEnabled:false});
    assert.equal(layer.pick(ray(.2,.2)),null);
    layer.select(7);layer.setOptions({isolate:true});
    assert.equal(layer.pick(ray(.2,.2)).id,7);
  }finally{layer.dispose();}
});

test('selection, clipping, boundaries and reversible face winding do not change source coordinates or label identity',()=>{
  const part=triangle(),layer=new NativeSurfaceLayer({parts:[part],labels:table,metadata:{space:'fixture'}});
  const source=part.positions.slice(),display=layer.mesh.geometry.attributes.position.array.slice();
  try{
    layer.select(2);layer.setOptions({isolate:true});
    assert.equal(layer.pick(ray(.1,.1)),null);assert.equal(layer.pick(ray(1.7,.1)).id,2);
    assert.equal(layer.mesh.geometry.index.count,6);
    layer.setOptions({isolate:false,boundaries:false});assert.equal(layer.boundaryLines.visible,false);
    const plane=new THREE.Plane(new THREE.Vector3(-1,0,0),.5);
    layer.setOptions({clippingEnabled:true,clipPlane:plane,boundaries:true});
    assert.deepEqual(layer.mesh.material.clippingPlanes,[plane]);assert.equal(layer.pick(ray(1.7,.1)),null);
    layer.setOptions({clippingEnabled:false,flipFaces:true});
    assert.deepEqual(layer.mesh.material.clippingPlanes,[]);
    assert.equal(layer.pick(ray(1.7,.1)),null,'front-only picking must respect the reversed face');
    layer.setOptions({flipFaces:false});assert.equal(layer.pick(ray(1.7,.1)).id,2);
    assert.deepEqual(part.positions,source);assert.deepEqual(layer.mesh.geometry.attributes.position.array,display);
    const obj=layer.exportSelected();assert.match(obj,/native surface region 2/);assert.match(obj,/Surface patch only/);
    assert.equal(obj.split('\n').filter(line=>line.startsWith('f ')).length,2);
  }finally{layer.dispose();}
});

test('invalid label correspondence, IDs and indices are rejected before constructing a scene',()=>{
  const part=triangle();
  assert.throws(()=>new NativeSurfaceLayer({parts:[{...part,vertexLabels:Int32Array.from([1,2])}],labels:table}),/标签数量/);
  assert.throws(()=>new NativeSurfaceLayer({parts:[{...part,indices:Uint32Array.from([0,1,20])}],labels:table}),/不存在/);
  assert.throws(()=>new NativeSurfaceLayer({parts:[{...part,vertexLabels:Int32Array.from([1,8,1])}],labels:table}),/缺少名称/);
  assert.throws(()=>new NativeSurfaceLayer({parts:[part,{...part}],labels:table}),/半球/);
});

test('same colors leave GPU buffers alone and batched changes update the buffer once',()=>{
  const layer=new NativeSurfaceLayer({parts:[triangle()],labels:table});
  try{
    const attribute=layer.mesh.geometry.getAttribute('color'),positions=layer.data.positions.slice();
    const version=attribute.version;
    assert.equal(layer.setRegionColor(1,table.get(1).color),false);
    assert.equal(layer.setRegionColors([...table].map(([id,label])=>[id,label.color])),false);
    assert.equal(attribute.version,version,'Reapplying the current name-library colors must not upload the full buffer.');
    assert.equal(layer.setRegionColors([[1,'#112233'],[2,'#aabbcc']]),true);
    assert.equal(attribute.version,version+1,'One batch must cause one buffer revision.');
    const a=new THREE.Color('#112233'),b=new THREE.Color('#aabbcc');
    for(let face=0;face<layer.data.faceLabels.length;face++){
      const expected=layer.data.faceLabels[face]===1?a:b;
      for(let vertex=0;vertex<3;vertex++)for(let axis=0;axis<3;axis++)
        assert.ok(Math.abs(attribute.array[face*9+vertex*3+axis]-[expected.r,expected.g,expected.b][axis])<1e-7);
    }
    assert.equal(layer.setRegionColor(1,new THREE.Color('#112233')),false);
    assert.equal(attribute.version,version+1);assert.deepEqual(layer.data.positions,positions);
  }finally{layer.dispose();}
});
