import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BrainScene } from '../src/scene.js';
import { inferHemisphere, normalizeHemisphereDisplay } from '../src/hemisphere-layout.js';

function fixture() {
  const s=Object.create(BrainScene.prototype),camera=new THREE.PerspectiveCamera(34,1,.01,1000);
  camera.up.set(0,0,1);camera.position.set(10,10,12);
  const bounds=new THREE.Box3(new THREE.Vector3(-5,-2,-1),new THREE.Vector3(5,2,1));
  Object.assign(s,{scene:new THREE.Scene(),regions:new Map(),colors:new Map(),roiGroup:new THREE.Group(),
    volume:{regions:[{id:1},{id:2},{id:3}],spacing:[1,1,1]},selected:null,surface:null,surfaceVisible:false,nativeLayer:null,nativeVisible:false,
    options:{opacity:1,isolate:false,wireframe:false,clip:1,smoothing:0,flipFaces:false},
    bounds,volumeBounds:bounds.clone(),clipPlane:new THREE.Plane(new THREE.Vector3(-1,0,0),5.001),
    hemisphereDisplay:normalizeHemisphereDisplay(),regionHemispheres:new Map(),camera,
    raycaster:new THREE.Raycaster(),pointer:new THREE.Vector2(),
    renderer:{domElement:{getBoundingClientRect:()=>({left:0,top:0,width:100,height:100})}},
    controls:{target:new THREE.Vector3(),update(){camera.lookAt(this.target);camera.updateMatrixWorld(true);}},
    _smoothingRequest:0,_atlasSmoothing:null});
  s.scene.add(s.roiGroup);
  for(const [id,x]of [[1,-3],[2,3],[3,0]])s.addRegion({id,positions:Float32Array.from([x-1,-1,0,x+1,-1,0,x,1,0])},'#4682b4');
  s.setRegionHemispheres(new Map([[1,'left'],[2,'right']]));
  return s;
}
function pick(s,x,fromBelow=false){
  s.camera.up.set(0,1,0);
  s.camera.position.set(x,0,fromBelow?-20:20);s.camera.lookAt(x,0,0);s.camera.updateMatrixWorld(true);
  s.scene.updateMatrixWorld(true);return s._pick({clientX:50,clientY:50});
}

test('hemisphere metadata and names identify sides without ID or coordinate guesses',()=>{
  for(const label of [{hemisphere:'left'},{name:'7Networks_LH_Vis_1'},{nameZh:'左·视觉网络'},{nameEn:'Left visual'}])assert.equal(inferHemisphere(label),'left');
  for(const label of [{hemisphere:'RH'},{name:'7Networks_RH_Vis_1'},{name_zh:'右侧额叶'},{name_en:'Right visual'}])assert.equal(inferHemisphere(label),'right');
  for(const label of [{id:2,x:100},{name:'左右联合区域'},{name:'left_right_region'},{name:'bright area'},{}])assert.equal(inferHemisphere(label),null);
  assert.equal(inferHemisphere({hemisphere:'left',name:'right alias'}),'left','explicit metadata has priority');
  assert.deepEqual(normalizeHemisphereDisplay({gap:500}),{mode:'both',gap:120});
  assert.deepEqual(normalizeHemisphereDisplay({gap:-2}),{mode:'both',gap:0});
  assert.throws(()=>normalizeHemisphereDisplay({mode:'middle'}));assert.throws(()=>normalizeHemisphereDisplay({gap:Infinity}));
});

test('ROI display offsets and single-side visibility preserve source geometry, options and export',()=>{
  const s=fixture();
  try{
    s.select(1);const obj=s.exportSelected(),source=s.regions.get(1).geometry.attributes.position.array.slice(),options={...s.options};
    s.setHemisphereDisplay({mode:'both',gap:40});
    assert.equal(s.regions.get(1).position.x,-20);assert.equal(s.regions.get(2).position.x,20);assert.equal(s.regions.get(3).position.x,0);
    assert.deepEqual(s.getDisplayPoint(1,[-3,0,0]),[-23,0,0]);assert.deepEqual(s.getDisplayPoint(2,[3,0,0]),[23,0,0]);
    assert.equal(s.exportSelected(),obj);assert.deepEqual(s.regions.get(1).geometry.attributes.position.array,source);assert.deepEqual(s.options,options);
    s.setHemisphereDisplay({mode:'left'});
    assert.equal(s.regions.get(1).visible,true);assert.equal(s.regions.get(2).visible,false);assert.equal(s.regions.get(3).visible,false);assert.equal(s.regions.get(1).position.x,0);
    s.setHemisphereDisplay({mode:'right'});assert.equal(s.regions.get(1).visible,false);assert.equal(s.regions.get(2).visible,true);
    s.setRegionHemispheres(new Map());assert.equal(s.hemisphereState.supported,false);
    assert.equal(s.hemisphereState.mode,'right','requested preference survives unknown atlas');
    assert.equal(s.hemisphereState.effectiveMode,'both');assert.equal(s.regions.get(3).visible,true,'unknown atlas must remain visible');
    s.setHemisphereDisplay({mode:'both',gap:0});assert.equal(s.regions.get(3).visible,true);
  }finally{s.clearRegions();}
});

test('separated ROI picking returns original world coordinates and keeps clipping in source space',()=>{
  const s=fixture();
  try{
    s.setHemisphereDisplay({mode:'both',gap:40});let hit=pick(s,-23);
    assert.equal(hit?.id,1);assert.ok(hit.point.distanceTo(new THREE.Vector3(-3,0,0))<1e-6);assert.ok(hit.displayPoint.distanceTo(new THREE.Vector3(-23,0,0))<1e-6);
    s.setOptions({clip:.5});assert.equal(pick(s,-23)?.id,1);assert.equal(pick(s,23),null);
    assert.ok(Math.abs(s.regions.get(1).material.clippingPlanes[0].constant-(-19.999))<1e-6);
    assert.ok(Math.abs(s.regions.get(2).material.clippingPlanes[0].constant-20.001)<1e-6);
    s.setFaceOrientation(true);hit=pick(s,-23,true);assert.equal(hit?.id,1);assert.ok(Math.abs(hit.point.x+3)<1e-6);
    s.setFaceOrientation(false);s.setOptions({clip:1});assert.equal(pick(s,23)?.id,2);
  }finally{s.clearRegions();}
});

test('camera fits the visible displaced bounds while original clipping bounds remain unchanged',()=>{
  const s=fixture();
  try{
    const source=s.bounds.clone();s.setHemisphereDisplay({mode:'both',gap:120});
    assert.ok(s.displayBounds.min.x<=-64&&s.displayBounds.max.x>=64);assert.deepEqual(s.bounds,source);
    s.resetView('front');const b=s.displayBounds;
    for(const x of [b.min.x,b.max.x])for(const y of [b.min.y,b.max.y])for(const z of [b.min.z,b.max.z]){
      const p=new THREE.Vector3(x,y,z).project(s.camera);assert.ok(Math.abs(p.x)<=1.001&&Math.abs(p.y)<=1.001);
    }
    s.setHemisphereDisplay({mode:'left'});assert.ok(s.controls.target.x<0);assert.deepEqual(s.bounds,source);
  }finally{s.clearRegions();}
});

test('unsplit external surfaces suspend hemisphere display and retain the preference for ROI return',()=>{
  const s=fixture();
  try{
    s.setHemisphereDisplay({mode:'both',gap:40});
    const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute([-1,-1,0,1,-1,0,0,1,0],3));geometry.computeVertexNormals();
    geometry.setAttribute('color',new THREE.Float32BufferAttribute(new Float32Array(9),3));
    s.surface=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial());s.surface.userData.faceLabels=Int32Array.of(1);s.surface.userData.originalNormals=geometry.attributes.normal.array.slice();s.scene.add(s.surface);
    s.setSurfaceVisible(true);assert.equal(s.hemisphereState.supported,false);assert.equal(s.hemisphereState.reason,'external-surface');
    assert.equal(s.regions.get(1).position.x,0);assert.deepEqual(s.getDisplayPoint(1,[-3,0,0]),[-3,0,0]);
    s.setSurfaceVisible(false);assert.equal(s.regions.get(1).position.x,-20);assert.equal(s.hemisphereState.gap,40);
  }finally{s.clearRegions();}
});

test('display bounds include requested sides before their worker meshes arrive',()=>{
  const s=fixture();
  try{
    s.affine=new THREE.Matrix4();
    s.volume.regions=[{id:1,bounds:[-4,-1,0,-2,1,0]},{id:2,bounds:[2,-1,0,4,1,0]}];
    s._removeRegion(2);s.setHemisphereDisplay({mode:'both',gap:120});
    assert.ok(s.displayBounds.max.x>=64.5,'missing right mesh must still contribute its shifted source bounds');
    s.setHemisphereDisplay({mode:'right'});assert.ok(s.controls.target.x>0);
    assert.ok(s.displayBounds.min.x>=1.5&&s.displayBounds.max.x>=4.5);
  }finally{s.clearRegions();}
});

test('native dataset and mode switches receive the global preference and original-coordinate bridge',()=>{
  const s=fixture();
  const parts=[['left',-3,1],['right',3,2]].map(([hemisphere,x,id])=>({hemisphere,positions:Float32Array.from([x-1,-1,0,x+1,-1,0,x,1,0]),indices:Uint32Array.of(0,1,2),vertexLabels:Int32Array.of(id,id,id)}));
  try{
    s.setHemisphereDisplay({mode:'both',gap:40});
    s.setNativeDataset({parts,labels:new Map([[1,{color:'#4682b4'}],[2,{color:'#ab8e78'}]]),template:{family:'synthetic',name:'test'}});
    assert.deepEqual(s.getDisplayPoint(1,[-3,0,0]),[-23,0,0]);assert.ok(s.displayBounds.min.x<=-24);
    const nativeBounds=s.bounds.clone();s.setHemisphereDisplay({mode:'right'});assert.equal(s.hemisphereState.supported,true);assert.ok(s.displayBounds.min.x>0);assert.deepEqual(s.bounds,nativeBounds);
    s.setNativeVisible(false);assert.equal(s.hemisphereState.mode,'right');assert.equal(s.regions.get(1).visible,false);assert.equal(s.regions.get(2).visible,true);
    s.setNativeVisible(true);assert.ok(s.displayBounds.min.x>0);
  }finally{s.clearRegions();s.nativeLayer?.dispose();}
});

test('an unlabelled template hemisphere cannot count as an available atlas side',()=>{
  const s=fixture();
  const parts=[['left',-3,1],['right',3,0]].map(([hemisphere,x,id])=>({hemisphere,positions:Float32Array.from([x-1,-1,0,x+1,-1,0,x,1,0]),indices:Uint32Array.of(0,1,2),vertexLabels:Int32Array.of(id,id,id)}));
  try{
    s.setHemisphereDisplay({mode:'right'});
    s.setNativeDataset({parts,labels:new Map([[1,{color:'#4682b4'}]]),template:{family:'synthetic',name:'left-only labels'}});
    assert.deepEqual(s.hemisphereState.counts,{left:1,right:0,unknown:0});
    assert.equal(s.nativeLayer.parts.length,2,'the grey reference template remains available in both-side display');
    s.setHemisphereDisplay({mode:'both'});
    assert.ok(!s.displayBounds.isEmpty());
    assert.deepEqual([...parts[1].vertexLabels],[0,0,0],'display availability never fills in missing labels');
  }finally{s.clearRegions();s.nativeLayer?.dispose();}
});
