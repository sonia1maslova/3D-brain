import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BrainScene } from '../src/scene.js';
import { encodeNifti, parseNifti } from '../src/volume.js';
import { extractRegionMesh } from '../src/geometry.js';

test('scene smoothing keeps adjacent meshes joined through rapid changes, face reversal and raw restoration', async () => {
  const dims=[6,4,4],data=Int32Array.from({length:96},(_,i)=>i%6<3?1:2);
  const volume=await parseNifti(encodeNifti({dims,data,affine:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]}));
  const scene=Object.create(BrainScene.prototype);
  Object.assign(scene,{regions:new Map(),colors:new Map(),roiGroup:new THREE.Group(),volume,
    options:{opacity:1,isolate:false,wireframe:false,clip:1,smoothing:2,flipFaces:false},
    selected:null,surface:null,surfaceVisible:false,_smoothingRequest:0,_atlasSmoothing:null,
    clipPlane:new THREE.Plane(new THREE.Vector3(-1,0,0),1000)});
  for(const region of volume.regions)scene.addRegion(extractRegionMesh(volume,region));
  const owners=new Map(),pairs=[];
  for(const mesh of scene.regions.values()){
    const source=mesh.userData.originalPositions;
    for(let at=0;at<source.length;at+=3){
      const key=Array.from(source.slice(at,at+3)).join(',');
      if(owners.has(key))pairs.push([owners.get(key),{mesh,at}]);
      else owners.set(key,{mesh,at});
    }
  }
  assert.ok(pairs.length>20);
  const assertJoined=()=>{
    for(const [a,b] of pairs)assert.deepEqual(
      a.mesh.geometry.attributes.position.array.slice(a.at,a.at+3),
      b.mesh.geometry.attributes.position.array.slice(b.at,b.at+3),
      'actual rendered meshes must keep their shared interface coordinates');
  };
  try{
    assert.equal(await scene.setSmoothing(2),true);assertJoined();
    const medium=new Map([...scene.regions].map(([id,mesh])=>[id,mesh.geometry.attributes.position.array.slice()]));
    assert.deepEqual(await Promise.all([scene.setSmoothing(3),scene.setSmoothing(0),scene.setSmoothing(2)]),[false,false,true]);
    assertJoined();
    for(const [id,mesh] of scene.regions)assert.deepEqual(mesh.geometry.attributes.position.array,medium.get(id));
    scene.setFaceOrientation(true);await scene.setSmoothing(3);assertJoined();
    for(const mesh of scene.regions.values())assert.equal(mesh.userData.flippedFaces,true);
    await scene.setSmoothing(0);assertJoined();
    for(const mesh of scene.regions.values())assert.deepEqual(mesh.geometry.attributes.position.array,mesh.userData.originalPositions);
    assert.deepEqual(volume.data,data);
  }finally{scene.clearRegions();}
});
