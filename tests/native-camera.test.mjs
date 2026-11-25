import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BrainScene } from '../src/scene.js';

test('native template stays inside a narrow resized canvas without resetting its orientation',()=>{
  const camera=new THREE.PerspectiveCamera(34,2,.01,10000);
  const scene=Object.create(BrainScene.prototype);
  Object.assign(scene,{nativeVisible:true,camera,
    bounds:new THREE.Box3(new THREE.Vector3(-80,-100,-60),new THREE.Vector3(80,100,100)),
    controls:{target:new THREE.Vector3(),update(){camera.lookAt(this.target);camera.updateMatrixWorld(true);}},
    container:{clientWidth:1400,clientHeight:700},renderer:{setSize(){}}});
  scene.resetView();
  const direction=camera.position.clone().sub(scene.controls.target).normalize();
  const checkFit=()=>{
    scene.controls.update();
    for(const x of [-80,80])for(const y of [-100,100])for(const z of [-60,100]){
      const p=new THREE.Vector3(x,y,z).project(camera);
      assert.ok(Math.abs(p.x)<=1&&Math.abs(p.y)<=1,'fitted geometry must remain within the canvas');
    }
    assert.ok(camera.position.clone().sub(scene.controls.target).normalize().distanceTo(direction)<1e-6);
  };
  checkFit();scene.container={clientWidth:354,clientHeight:524};scene.resize();checkFit();
  scene.container={clientWidth:720,clientHeight:700};scene.resize();checkFit();
  scene.container={clientWidth:1400,clientHeight:700};scene.resize();checkFit();
});
