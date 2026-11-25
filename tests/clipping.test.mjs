import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BrainScene } from '../src/scene.js';

function sceneWithoutRenderer() {
  const scene=Object.create(BrainScene.prototype);
  Object.assign(scene,{
    scene:new THREE.Scene(),roiGroup:new THREE.Group(),regions:new Map(),colors:new Map(),
    volume:{dims:[5,5,5],data:new Int32Array(125).fill(7),regions:[{id:7}],spacing:[1,1,1]},
    inverseAffine:new THREE.Matrix4().makeTranslation(2,2,2),
    options:{clip:1,opacity:1,isolate:false,wireframe:false,smoothing:2,flipFaces:false},
    selected:null,surface:null,surfaceVisible:false,_smoothingRequest:0,_atlasSmoothing:null,
    bounds:new THREE.Box3(new THREE.Vector3(-1,-1,-1),new THREE.Vector3(1,1,1)),
    clipPlane:new THREE.Plane(new THREE.Vector3(-1,0,0),1.001),
    raycaster:new THREE.Raycaster(),pointer:new THREE.Vector2(),
    renderer:{domElement:{getBoundingClientRect:()=>({left:0,top:0,width:100,height:100})}},
    camera:new THREE.PerspectiveCamera(34,1,.01,100)
  });
  scene.scene.add(scene.roiGroup);
  scene.camera.position.set(5,0,0);scene.camera.lookAt(0,0,0);scene.camera.updateMatrixWorld(true);
  return scene;
}

function pickCenter(scene) {
  scene.scene.updateMatrixWorld(true);
  return scene._pick({clientX:50,clientY:50});
}

test('100 percent keeps ROI display geometry beyond the source bounds; active clipping still hides it',()=>{
  const scene=sceneWithoutRenderer();
  // Extraction bounds remain x<=1 while a display operation can move its
  // outermost face outward. This reproduces the clipping trigger independently
  // of which smoothing algorithm produced the new positions.
  scene.addRegion({id:7,positions:Float32Array.from([1,-1,-1,1,1,-1,1,0,1])},'#749e94');
  const mesh=scene.regions.get(7),positions=mesh.geometry.getAttribute('position');
  const original=mesh.userData.originalPositions.slice();
  for(let vertex=0;vertex<positions.count;vertex++)positions.setX(vertex,1.2);
  positions.needsUpdate=true;mesh.geometry.computeBoundingSphere();
  try{
    scene.setOptions({clip:1});
    assert.equal(mesh.material.clippingPlanes.length,0,'100 percent must disable GPU clipping');
    let hit=pickCenter(scene);
    assert.equal(hit?.id,7,'the displayed outer face must remain pickable');
    assert.ok(hit.point.x>scene.bounds.max.x);
    assert.ok(scene.clipPlane.distanceToPoint(hit.point)<0,'this hit would be lost by the old always-on filter');
    scene.setOptions({clip:.8});
    assert.deepEqual(mesh.material.clippingPlanes,[scene.clipPlane]);
    assert.equal(pickCenter(scene),null,'an intentionally cropped outer face must not be selectable');
    scene.setOptions({clip:1});
    assert.equal(mesh.material.clippingPlanes.length,0);
    assert.equal(pickCenter(scene)?.id,7,'restoring 100 percent must restore selection');
    assert.deepEqual(mesh.userData.originalPositions,original,'clipping must not alter source mesh positions');
  }finally{scene.clearRegions();}
});

test('100 percent keeps external surface geometry beyond atlas bounds while partial clipping picks the retained face',async()=>{
  const scene=sceneWithoutRenderer();
  const voxels=scene.volume.data.slice();
  const file=new File([
    'v 1.2 -1 -1\nv 1.2 1 -1\nv 1.2 0 1\n',
    'v 0 -1 -1\nv 0 1 -1\nv 0 0 1\n',
    'f 1 2 3\nf 4 5 6\n'
  ],'outside-bounds.obj');
  try{
    await scene.setSurface(file);
    assert.equal(scene.surface.material.clippingPlanes.length,0);
    let hit=pickCenter(scene);
    assert.equal(hit?.id,7);assert.ok(Math.abs(hit.point.x-1.2)<1e-5);
    assert.ok(scene.clipPlane.distanceToPoint(hit.point)<0);
    scene.setOptions({clip:.8});
    assert.deepEqual(scene.surface.material.clippingPlanes,[scene.clipPlane]);
    hit=pickCenter(scene);
    assert.equal(hit?.id,7);assert.ok(Math.abs(hit.point.x)<1e-5,'a cropped near face must allow the retained deeper face');
    scene.setOptions({clip:0});
    assert.equal(pickCenter(scene),null);
    scene.setOptions({clip:1});
    assert.equal(scene.surface.material.clippingPlanes.length,0);
    assert.ok(Math.abs(pickCenter(scene).point.x-1.2)<1e-5);
    assert.deepEqual(scene.volume.data,voxels);
  }finally{scene.clearRegions();}
});
