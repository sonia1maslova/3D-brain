import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { extractRegionMesh } from '../src/geometry.js';
import { createSmoothingData, smoothPositions } from '../src/smoothing.js';
import { BrainScene } from '../src/scene.js';

const affines = [
  [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1],
  [-2,0,0,10, 0,3,0,-5, 0,0,4,2, 0,0,0,1],
  [0,-2,.3,10, 3,0,.2,-5, 0,0,-4,2, 0,0,0,1],
];

function singleVoxel(affine) {
  const data=new Int32Array(27);data[13]=7;
  const volume={dims:[3,3,3],data,affine};
  const region={id:7,count:1,bounds:[1,1,1,1,1,1]};
  return {volume,mesh:extractRegionMesh(volume,region)};
}

function triangleChecks(positions,center) {
  let signedVolume=0,faces=0;
  const a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3(),normal=new THREE.Vector3(),radial=new THREE.Vector3();
  for(let p=0;p<positions.length;p+=9){
    a.fromArray(positions,p);b.fromArray(positions,p+3);c.fromArray(positions,p+6);
    normal.crossVectors(b.clone().sub(a),c.clone().sub(a));
    radial.copy(a).add(b).add(c).multiplyScalar(1/3).sub(center);
    assert.ok(normal.dot(radial)>0,`face ${p/9} points towards the convex label interior`);
    signedVolume+=a.dot(b.clone().cross(c))/6;faces++;
  }
  assert.ok(signedVolume>0);return {signedVolume,faces};
}

test('ROI triangle winding is outward for normal, reflected and sheared world affines',()=>{
  for(const affine of affines){
    const {mesh}=singleVoxel(affine),center=new THREE.Vector3(1,1,1).applyMatrix4(new THREE.Matrix4().set(...affine));
    triangleChecks(mesh.positions,center);
    // Every edge belongs to two triangles, traversed in opposite directions.
    const edges=new Map(),key=p=>[p[0],p[1],p[2]].join(',');
    for(let p=0;p<mesh.positions.length;p+=9){
      const v=[0,3,6].map(offset=>key(mesh.positions.subarray(p+offset,p+offset+3)));
      for(let i=0;i<3;i++){
        const a=v[i],b=v[(i+1)%3],edge=a<b?a+'|'+b:b+'|'+a,sign=a<b?1:-1;
        const stat=edges.get(edge)||{count:0,balance:0};stat.count++;stat.balance+=sign;edges.set(edge,stat);
      }
    }
    for(const stat of edges.values()){assert.equal(stat.count,2);assert.equal(stat.balance,0);}
  }
});

test('Three normal recomputation and default smoothing retain outward convex ROI normals',()=>{
  const {mesh}=singleVoxel(affines[0]),base=new THREE.BufferGeometry();
  base.setAttribute('position',new THREE.BufferAttribute(mesh.positions,3));
  const geometry=mergeVertices(base,.0001),attribute=geometry.getAttribute('position');
  const data=createSmoothingData(attribute.array,geometry.index.array,1);
  attribute.array.set(smoothPositions(data,2));geometry.computeVertexNormals();
  const center=new THREE.Vector3(1,1,1),v=new THREE.Vector3(),normal=new THREE.Vector3();
  const normals=geometry.getAttribute('normal');
  for(let i=0;i<attribute.count;i++){
    v.fromBufferAttribute(attribute,i).sub(center);normal.fromBufferAttribute(normals,i);
    assert.ok(v.dot(normal)>0,`vertex ${i} normal points inward`);
  }
  const nonIndexed=geometry.toNonIndexed();triangleChecks(nonIndexed.getAttribute('position').array,center);
  base.dispose();geometry.dispose();nonIndexed.dispose();
});

function sceneWithoutRenderer(){
  const scene=Object.create(BrainScene.prototype);
  const data=new Int32Array(125).fill(1);
  scene.volume={dims:[5,5,5],data};scene.inverseAffine=new THREE.Matrix4().makeTranslation(2,2,2);
  scene.scene=new THREE.Scene();scene.regions=new Map();scene.colors=new Map([[1,new THREE.Color('#749e94')]]);
  scene.options={isolate:false,opacity:1,wireframe:false};scene.selected=null;scene.surface=null;scene.surfaceVisible=false;
  scene.clipPlane=new THREE.Plane(new THREE.Vector3(-1,0,0),1000);
  return scene;
}

function surfaceFile(ext,reversed=false){
  const vertices='0 0 0\n1 0 0\n0 1 0';
  if(ext==='obj')return new File([`v 0 0 0\nv 1 0 0\nv 0 1 0\nvn 0 0 ${reversed?1:-1}\nf 1//1 ${reversed?'3//1 2//1':'2//1 3//1'}\n`],'fixture.obj');
  if(ext==='ply')return new File([`ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nproperty float nx\nproperty float ny\nproperty float nz\nelement face 1\nproperty list uchar int vertex_indices\nend_header\n${vertices.split('\n').map(v=>v+` 0 0 ${reversed?1:-1}`).join('\n')}\n3 0 ${reversed?'2 1':'1 2'}\n`],'fixture.ply');
  return new File([`solid fixture\nfacet normal 0 0 ${reversed?1:-1}\nouter loop\nvertex 0 0 0\nvertex ${reversed?'0 1 0':'1 0 0'}\nvertex ${reversed?'1 0 0':'0 1 0'}\nendloop\nendfacet\nendsolid fixture\n`],'fixture.stl');
}

test('PLY, OBJ and STL surface import recomputes normals from preserved vertex winding',async()=>{
  for(const ext of ['ply','obj','stl'])for(const reversed of [false,true]){
    const scene=sceneWithoutRenderer();await scene.setSurface(surfaceFile(ext,reversed));
    const normal=scene.surface.geometry.getAttribute('normal');
    for(let i=0;i<normal.count;i++){assert.ok(Math.abs(normal.getX(i))<1e-6);assert.ok(Math.abs(normal.getY(i))<1e-6);assert.equal(normal.getZ(i),reversed?-1:1);}
    assert.equal(scene.surface.userData.faceLabels[0],1);
    scene._removeSurface();
  }
});

test('face reversal swaps winding and normals without mirroring coordinates and can be undone',async()=>{
  const scene=sceneWithoutRenderer();scene.options.flipFaces=false;
  const geometry=new THREE.BoxGeometry(2,3,4),mesh=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({side:THREE.FrontSide}));
  mesh.userData.regionId=1;mesh.userData.flippedFaces=false;
  scene.regions.set(1,mesh);scene.selected=1;
  const positions=geometry.getAttribute('position').array.slice(),indices=geometry.index.array.slice(),normals=geometry.getAttribute('normal').array.slice();
  scene.setFaceOrientation(true);
  assert.deepEqual(geometry.getAttribute('position').array,positions);
  for(let i=0;i<indices.length;i+=3){assert.equal(geometry.index.array[i],indices[i]);assert.equal(geometry.index.array[i+1],indices[i+2]);assert.equal(geometry.index.array[i+2],indices[i+1]);}
  for(let i=0;i<normals.length;i++)assert.ok(Math.abs(geometry.getAttribute('normal').array[i]+normals[i])<1e-6);
  assert.equal(scene.selected,1);
  scene.setFaceOrientation(false);assert.deepEqual(geometry.index.array,indices);assert.deepEqual(geometry.getAttribute('position').array,positions);
  await scene.setSurface(surfaceFile('obj'));
  const surfacePositions=scene.surface.geometry.getAttribute('position').array.slice();
  scene.setFaceOrientation(true);scene.options.isolate=true;scene._updateSurfaceAppearance();
  assert.deepEqual(Array.from(scene.surface.geometry.index.array),[0,2,1]);
  assert.deepEqual(scene.surface.geometry.getAttribute('position').array,surfacePositions);
  assert.equal(scene.surface.geometry.getAttribute('normal').getZ(0),-1);
  scene.setFaceOrientation(false);assert.deepEqual(Array.from(scene.surface.geometry.index.array),[0,1,2]);
  scene._removeSurface();geometry.dispose();mesh.material.dispose();
});
