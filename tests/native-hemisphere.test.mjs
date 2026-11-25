import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { NativeSurfaceLayer } from '../src/native-surface.js';

const labels=new Map([1,2,3,4].map(id=>[id,{name:'Region '+id,color:['','#a12233','#226633','#3355aa','#bbaa33'][id]}]));
function part(hemisphere,x,ids){return {hemisphere,positions:Float32Array.from([x,0,0,x+2,0,0,x,2,0]),indices:Uint32Array.from([0,1,2]),vertexLabels:Int32Array.from(ids)};}
function fixture(){return new NativeSurfaceLayer({parts:[part('left',-3,[1,2,0]),part('right',1,[3,4,0])],labels});}
const ray=(x,y,z=10)=>new THREE.Raycaster(new THREE.Vector3(x,y,z),new THREE.Vector3(0,0,z>0?-1:1));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} != ${b}`);

test('hemisphere gap is a display translation and leaves source arrays, RGB and original bounds intact',()=>{
  const layer=fixture();
  try{
    const source=layer.data.positions.slice(),normals=layer.data.normals.slice(),faceLabels=layer.data.faceLabels.slice();
    const rgb=[...layer.colors].map(([id,c])=>[id,c.getHexString()]);
    assert.equal(layer._hemispherePieces,null);
    layer.setHemisphereDisplay({mode:'both',gap:40});
    assert.equal(layer.mesh.visible,false);
    assert.deepEqual(layer._hemispherePieces.map(p=>p.mesh.position.x),[-20,20]);
    assert.deepEqual(layer._hemispherePieces.map(p=>p.lines.position.x),[-20,20]);
    assert.equal(layer._hemispherePieces[0].mesh.geometry.getAttribute('position'),layer.mesh.geometry.getAttribute('position'));
    assert.deepEqual(layer.data.positions,source);assert.deepEqual(layer.data.normals,normals);assert.deepEqual(layer.data.faceLabels,faceLabels);
    assert.deepEqual([...layer.colors].map(([id,c])=>[id,c.getHexString()]),rgb);
    assert.deepEqual(layer.bounds.min.toArray(),[-3,0,0]);assert.deepEqual(layer.bounds.max.toArray(),[3,2,0]);
    assert.deepEqual(layer.displayBounds.min.toArray(),[-23,0,0]);assert.deepEqual(layer.displayBounds.max.toArray(),[23,2,0]);
    assert.deepEqual(layer.getDisplayPoint(1,[-2.8,.15,0]),[-22.8,.15,0]);
    assert.deepEqual(layer.getDisplayPoint(3,[1.2,.15,0]),[21.2,.15,0]);
    layer.setHemisphereDisplay({mode:'both',gap:0});
    assert.equal(layer.mesh.visible,true);assert.ok(layer._hemispherePieces.every(p=>!p.mesh.visible&&!p.lines.visible));
  }finally{layer.dispose();}
});

test('shifted surface picking returns original template points and clipping uses original coordinates',()=>{
  const layer=fixture();
  try{
    layer.setHemisphereDisplay({mode:'both',gap:40});
    let hit=layer.pick(ray(-22.8,.15));
    assert.equal(hit.id,1);assert.equal(hit.hemisphere,'left');near(hit.point.x,-2.8);near(hit.displayPoint.x,-22.8);
    layer.setOptions({clippingEnabled:true,clipPlane:new THREE.Plane(new THREE.Vector3(-1,0,0),-2)});
    assert.equal(layer.pick(ray(-22.8,.15)).id,1);assert.equal(layer.pick(ray(21.2,.15)),null);
    const left=layer._hemispherePieces[0];near(left.mesh.material.clippingPlanes[0].constant,-22);
    near(layer.options.clipPlane.constant,-2);
    layer.setOptions({clipPlane:new THREE.Plane(new THREE.Vector3(-1,0,0),-3.1)});
    assert.equal(layer.pick(ray(-22.8,.15)),null);
  }finally{layer.dispose();}
});

test('left and right only show the actual metadata hemisphere and do not retain split offsets',()=>{
  const layer=fixture();
  try{
    layer.setHemisphereDisplay({mode:'left',gap:80});
    assert.deepEqual(layer._hemispherePieces.map(p=>p.mesh.visible),[true,false]);
    assert.deepEqual(layer._hemispherePieces.map(p=>p.mesh.position.x),[0,0]);
    assert.equal(layer.pick(ray(-2.8,.15)).id,1);assert.equal(layer.pick(ray(1.2,.15)),null);
    assert.deepEqual(layer.displayBounds.min.toArray(),[-3,0,0]);assert.deepEqual(layer.displayBounds.max.toArray(),[-1,2,0]);
    layer.setHemisphereDisplay({mode:'right',gap:80});
    assert.deepEqual(layer._hemispherePieces.map(p=>p.mesh.visible),[false,true]);
    assert.equal(layer.pick(ray(-2.8,.15)),null);assert.equal(layer.pick(ray(1.2,.15)).id,3);
    assert.deepEqual(layer.displayBounds.min.toArray(),[1,0,0]);
  }finally{layer.dispose();}
});

test('split pieces keep unassigned triangles and boundaries, with isolate and face flipping retained',()=>{
  const layer=fixture();
  try{
    layer.setHemisphereDisplay({mode:'both',gap:20});
    for(const piece of layer._hemispherePieces){
      const index=piece.mesh.geometry.index;
      assert.ok(Array.from(index.array).some(vertex=>layer.data.faceLabels[Math.floor(vertex/3)]===0));
      assert.ok(piece.lines.visible);assert.ok(piece.lines.geometry.index.count>0);
    }
    assert.equal(layer.pick(ray(-12.8,1.6)),null);
    layer.select(1);layer.setOptions({isolate:true,wireframe:true,flipFaces:true});
    const left=layer._hemispherePieces[0],index=left.mesh.geometry.index.array;
    assert.ok(Array.from(index).every(vertex=>layer.data.faceLabels[Math.floor(vertex/3)]===1));
    assert.equal(left.mesh.material.wireframe,true);
    assert.deepEqual(Array.from(index.slice(0,3)),[0,2,1]);
    assert.equal(layer.pick(ray(-12.8,.15)),null);assert.equal(layer.pick(ray(-12.8,.15,-10)).id,1);
    assert.equal(layer._hemispherePieces[1].mesh.geometry.index.count,0);
    layer.setOptions({boundaries:false});assert.ok(layer._hemispherePieces.every(p=>!p.lines.visible));
  }finally{layer.dispose();}
});

test('OBJ export retains original template coordinates after display separation and side filtering',()=>{
  const layer=fixture();
  try{
    layer.select(1);const original=layer.exportSelected();
    layer.setHemisphereDisplay({mode:'both',gap:120});assert.equal(layer.exportSelected(),original);
    layer.setHemisphereDisplay({mode:'right',gap:120});assert.equal(layer.exportSelected(),original);
    layer.setHemisphereDisplay({mode:'left',gap:120});assert.equal(layer.exportSelected(),original);
  }finally{layer.dispose();}
});

test('hemisphere preferences clamp gap and reject non-finite values and unknown display modes',()=>{
  const layer=fixture();
  try{
    layer.setHemisphereDisplay({mode:'both',gap:200});assert.equal(layer.hemisphereDisplay.gap,120);
    layer.setHemisphereDisplay({mode:'both',gap:-1});assert.equal(layer.hemisphereDisplay.gap,0);
    assert.throws(()=>layer.setHemisphereDisplay({mode:'x',gap:10}),/无效/);
    assert.throws(()=>layer.setHemisphereDisplay({mode:'both',gap:Infinity}),/有限/);
  }finally{layer.dispose();}
});
