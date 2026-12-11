import * as THREE from 'three';
import { meshConcavity } from './mesh-concavity.js';
import { attachConcavityShading, normalizeColorStyle, paintFaceColors, setConcavityStyle } from './mesh-style.js';

const BACKGROUND = new THREE.Color('#f0f2f2');
const BOUNDARY = new THREE.Color('#273b40');
const MAX_SOURCE_TRIANGLES = 1_500_000;
const MAX_RENDER_TRIANGLES = 2_500_000;
const BOUNDARY_OFFSET_MM = 0.035;
const validId = id => Number.isSafeInteger(id) && id >= 0 && id <= 2147483647;
const midpoint = (a,b) => [(a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2];
const average3 = (a,b,c) => [(a[0]+b[0]+c[0])/3,(a[1]+b[1]+c[1])/3,(a[2]+b[2]+c[2])/3];
const normalized = value => {
  const length=Math.hypot(...value);
  return length>0 ? value.map(component=>component/length) : [0,0,0];
};

function validateParts(parts, labels) {
  if(!Array.isArray(parts)||!parts.length)throw new Error('请提供至少一个半球的表面网格与标签。');
  let sourceTriangles=0,renderTriangles=0,segments=0;
  const hemispheres=new Set();
  for(const part of parts){
    if(!['left','right'].includes(part.hemisphere)||hemispheres.has(part.hemisphere))throw new Error('表面的左右半球标记无效或重复。');
    hemispheres.add(part.hemisphere);
    const {positions,indices,vertexLabels}=part;
    if(!positions?.length||positions.length%3||!positions.every(Number.isFinite))throw new Error('表面顶点必须是有限的三维坐标。');
    if(!indices?.length||indices.length%3)throw new Error('表面三角形索引无效。');
    if(!vertexLabels||vertexLabels.length!==positions.length/3)throw new Error('标签数量与表面顶点数量不一致，不能直接对应。');
    const count=positions.length/3;
    for(const id of vertexLabels){
      if(!validId(id))throw new Error('表面标签必须是非负32位整数。');
      if(id!==0&&!labels.has(id))throw new Error(`表面标签 ${id} 缺少名称表记录。`);
    }
    for(const index of indices)if(!Number.isInteger(index)||index<0||index>=count)throw new Error('表面三角形引用了不存在的顶点。');
    sourceTriangles+=indices.length/3;
    for(let at=0;at<indices.length;at+=3){
      const a=vertexLabels[indices[at]],b=vertexLabels[indices[at+1]],c=vertexLabels[indices[at+2]];
      renderTriangles+=a===b&&a===c?1:6;
      segments+=Number(a!==b)+Number(b!==c)+Number(c!==a);
    }
  }
  if(sourceTriangles>MAX_SOURCE_TRIANGLES||renderTriangles>MAX_RENDER_TRIANGLES)throw new Error('表面网格过大，请使用较低密度的配套模板。');
  return {sourceTriangles,renderTriangles,segments};
}

/**
 * A categorical vertex label covers its barycentric dual cell in each source
 * triangle. Mixed triangles are split into six exact planar subtriangles.
 * Borders, picking and per-label area use that SAME partition. Labels are never
 * numerically interpolated, and a one-vertex parcel is not lost by majority vote.
 */
export function buildNativeSurfaceGeometry(parts, labels) {
  if(!(labels instanceof Map))throw new Error('表面名称表必须是标签Map。');
  const sizes=validateParts(parts,labels);
  const positions=new Float32Array(sizes.renderTriangles*9);
  const normals=new Float32Array(positions.length);
  const concavity=new Uint8Array(sizes.renderTriangles*3);
  const faceLabels=new Int32Array(sizes.renderTriangles);
  const faceParts=new Uint8Array(sizes.renderTriangles);
  const sourceVertices=new Uint32Array(sizes.renderTriangles);
  const boundaryPositions=new Float32Array(sizes.segments*6);
  const boundaryNormals=new Float32Array(boundaryPositions.length);
  const boundaryLabels=new Int32Array(sizes.segments*2);
  const boundaryParts=new Uint8Array(sizes.segments);
  const regionMap=new Map(),neighbors=new Map(),bounds=new THREE.Box3();
  let outputFace=0,outputSegment=0;
  const record=id=>{
    if(!regionMap.has(id))regionMap.set(id,{id,count:0,vertexCount:0,areaMM2:0,renderedTriangleCount:0,hemispheres:[],neighborIds:[],center:[0,0,0],anchor:null,vertexIndex:null,hemisphere:null});
    return regionMap.get(id);
  };
  for(let partIndex=0;partIndex<parts.length;partIndex++){
    const part=parts[partIndex],source=Float32Array.from(part.positions);
    const indexed=new THREE.BufferGeometry();
    indexed.setAttribute('position',new THREE.BufferAttribute(source,3));
    indexed.setIndex(new THREE.BufferAttribute(Uint32Array.from(part.indices),1));
    indexed.computeVertexNormals();
    const sourceNormals=indexed.getAttribute('normal').array;
    const sourceConcavity=meshConcavity(source,indexed.index.array);
    for(let vertex=0;vertex<part.vertexLabels.length;vertex++){
      const at=vertex*3,point=source.subarray(at,at+3);
      bounds.expandByPoint(new THREE.Vector3().fromArray(point));
      const id=part.vertexLabels[vertex];
      if(id===0)continue;
      const item=record(id);item.count++;item.vertexCount++;
      if(!item.hemispheres.includes(part.hemisphere))item.hemispheres.push(part.hemisphere);
      for(let axis=0;axis<3;axis++)item.center[axis]+=point[axis];
    }
    const emit=(triangle,triangleNormals,triangleConcavity,id,sourceVertex)=>{
      const at=outputFace*9;
      for(let vertex=0;vertex<3;vertex++){
        positions.set(triangle[vertex],at+vertex*3);
        normals.set(normalized(triangleNormals[vertex]),at+vertex*3);
        concavity[outputFace*3+vertex]=Math.round(triangleConcavity[vertex]);
      }
      faceLabels[outputFace]=id;faceParts[outputFace]=partIndex;sourceVertices[outputFace]=sourceVertex;
      if(id!==0){
        const a=new THREE.Vector3().fromArray(triangle[0]),b=new THREE.Vector3().fromArray(triangle[1]),c=new THREE.Vector3().fromArray(triangle[2]);
        const area=b.sub(a).cross(c.sub(a)).length()/2;
        const item=record(id);item.areaMM2+=area;item.renderedTriangleCount++;
      }
      outputFace++;
    };
    for(let at=0;at<part.indices.length;at+=3){
      const vertices=Array.from(part.indices.subarray?part.indices.subarray(at,at+3):part.indices.slice(at,at+3));
      const points=vertices.map(vertex=>Array.from(source.subarray(vertex*3,vertex*3+3)));
      const ns=vertices.map(vertex=>Array.from(sourceNormals.subarray(vertex*3,vertex*3+3)));
      const ids=vertices.map(vertex=>part.vertexLabels[vertex]);
      const depths=vertices.map(vertex=>sourceConcavity[vertex]);
      if(ids[0]===ids[1]&&ids[0]===ids[2]){emit(points,ns,depths,ids[0],vertices[0]);continue;}
      const centre=average3(...points),centreNormal=normalized(average3(...ns));
      const mids=points.map((point,i)=>midpoint(point,points[(i+1)%3]));
      const midNormals=ns.map((normal,i)=>normalized(midpoint(normal,ns[(i+1)%3])));
      const centerDepth=(depths[0]+depths[1]+depths[2])/3;
      const midDepths=depths.map((depth,i)=>(depth+depths[(i+1)%3])/2);
      for(let i=0;i<3;i++){
        const previous=(i+2)%3;
        emit([points[i],mids[i],centre],[ns[i],midNormals[i],centreNormal],[depths[i],midDepths[i],centerDepth],ids[i],vertices[i]);
        emit([points[i],centre,mids[previous]],[ns[i],centreNormal,midNormals[previous]],[depths[i],centerDepth,midDepths[previous]],ids[i],vertices[i]);
        if(ids[i]!==ids[(i+1)%3]){
          const lineAt=outputSegment*6;
          boundaryPositions.set(mids[i],lineAt);boundaryPositions.set(centre,lineAt+3);
          boundaryNormals.set(midNormals[i],lineAt);boundaryNormals.set(centreNormal,lineAt+3);
          boundaryLabels.set([ids[i],ids[(i+1)%3]],outputSegment*2);boundaryParts[outputSegment]=partIndex;outputSegment++;
          if(ids[i]!==0&&ids[(i+1)%3]!==0){
            for(const [a,b] of [[ids[i],ids[(i+1)%3]],[ids[(i+1)%3],ids[i]]]){
              if(!neighbors.has(a))neighbors.set(a,new Set());neighbors.get(a).add(b);
            }
          }
        }
      }
    }
    indexed.dispose();
  }
  for(const item of regionMap.values()){
    for(let axis=0;axis<3;axis++)item.center[axis]/=item.vertexCount;
    item.neighborIds=[...(neighbors.get(item.id)||[])].sort((a,b)=>a-b);
  }
  // Anchors are actual labeled vertices, never a centroid floating off the sheet.
  const distances=new Map();
  for(const part of parts)for(let vertex=0;vertex<part.vertexLabels.length;vertex++){
    const id=part.vertexLabels[vertex];if(id===0)continue;
    const item=regionMap.get(id),at=vertex*3;
    const distance=item.center.reduce((sum,value,axis)=>sum+(part.positions[at+axis]-value)**2,0);
    if(!distances.has(id)||distance<distances.get(id)){
      distances.set(id,distance);item.anchor=Array.from(part.positions.slice(at,at+3));item.vertexIndex=vertex;item.hemisphere=part.hemisphere;
    }
  }
  return {positions,normals,concavity,faceLabels,faceParts,sourceVertices,boundaryPositions,boundaryNormals,boundaryLabels,boundaryParts,
    regions:[...regionMap.values()].sort((a,b)=>a.id-b.id),bounds,...sizes};
}

/** Native surface geometry has display coordinates; no voxel/MNI claim is made. */
export class NativeSurfaceLayer {
  constructor({parts,labels,metadata={},background=BACKGROUND,colorStyle='atlas'}){
    this.parts=parts;this.labels=labels;this.metadata={...metadata};
    this.background=new THREE.Color(background);
    this.data=buildNativeSurfaceGeometry(parts,labels);
    this.regions=this.data.regions;this.regionMap=new Map(this.regions.map(region=>[region.id,region]));
    this.bounds=this.data.bounds.clone();this.displayBounds=this.bounds.clone();this.selected=null;this.selectedIds=new Set();
    this.hovered=null;
    this.hemisphereDisplay={mode:'both',gap:0};
    this._partBounds=parts.map(part=>{
      const box=new THREE.Box3();
      for(let i=0;i<part.positions.length;i+=3)box.expandByPoint(new THREE.Vector3().fromArray(part.positions,i));
      return box;
    });
    this._hemispherePieces=null;
    this.options={opacity:1,isolate:false,wireframe:false,flipFaces:false,boundaries:true,clippingEnabled:false,clipPlane:null,colorStyle};
    this.colors=new Map([...labels].map(([id,label])=>[id,new THREE.Color(label.color||'#789ca7')]));
    this._colorRevision=0;
    this.group=new THREE.Group();this.group.name='native-surface-labels';
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.BufferAttribute(this.data.positions,3));
    geometry.setAttribute('normal',new THREE.BufferAttribute(this.data.normals.slice(),3));
    geometry.setAttribute('color',new THREE.BufferAttribute(new Float32Array(this.data.positions.length),3));
    geometry.setAttribute('concavity',new THREE.BufferAttribute(this.data.concavity,1,true));
    geometry.computeBoundingSphere();
    const material=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.74,metalness:.02,side:THREE.FrontSide,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1});
    attachConcavityShading(material);
    this.mesh=new THREE.Mesh(geometry,material);this.mesh.name='native-label-geometry';this.group.add(this.mesh);
    const boundaryGeometry=new THREE.BufferGeometry();
    boundaryGeometry.setAttribute('position',new THREE.BufferAttribute(this.data.boundaryPositions.slice(),3));
    const boundaryMaterial=new THREE.LineBasicMaterial({color:BOUNDARY,transparent:true,opacity:.78,depthTest:true,depthWrite:false});
    this.boundaryLines=new THREE.LineSegments(boundaryGeometry,boundaryMaterial);this.boundaryLines.name='parcel-boundaries';this.boundaryLines.renderOrder=3;
    this.group.add(this.boundaryLines);this._updateAppearance();
  }

  setOptions(options={}){
    Object.assign(this.options,options);
    const opacity=Number(this.options.opacity);this.options.opacity=Number.isFinite(opacity)?THREE.MathUtils.clamp(opacity,0,1):1;
    this._updateAppearance();
  }

  select(id, extraIds = null) {
    const nextIds = new Set();
    let nextPrimary = null;
    if (id instanceof Set || Array.isArray(id)) {
      for (const item of id) {
        const num = Number(item);
        if (this.regionMap.has(num)) {
          nextIds.add(num);
          nextPrimary = num;
        }
      }
    } else if (id !== null && id !== undefined && this.regionMap.has(Number(id))) {
      nextPrimary = Number(id);
      nextIds.add(nextPrimary);
    }
    if (extraIds) {
      for (const item of extraIds) {
        const num = Number(item);
        if (this.regionMap.has(num)) {
          nextIds.add(num);
          if (nextPrimary === null) nextPrimary = num;
        }
      }
    }
    this.selected = nextPrimary;
    this.selectedIds = nextIds;
    this._updateAppearance();
  }

  _selectionKey() {
    if (!this.selectedIds.size) return 'none';
    return [...this.selectedIds].sort((a, b) => a - b).join(',');
  }

  setHovered(id) {
    const next = this.regionMap.has(id) ? id : null;
    if (this.hovered === next) return;
    const changedIds = new Set([this.hovered, next]);
    this.hovered = next;
    this._paintColors(changedIds);
  }

  _paintColors(changedIds) {
    paintFaceColors(this.mesh.geometry.getAttribute('color'), this.data.faceLabels, this.colors, {
      style: normalizeColorStyle(this.options.colorStyle), selected: this.selected, selectedIds: this.selectedIds,
      network: this.options.networkRegions, networkColors: this.options.networkColors,
      hovered: this.hovered, background: this.background,
      functionColors: this.options.functionColors
    }, changedIds);
  }

  setBackground(value){
    if(!value?.isColor&&(typeof value!=='string'||!/^#[0-9a-f]{6}$/i.test(value)))throw Error('背景颜色需要有效的六位十六进制颜色。');
    const next=new THREE.Color(value);
    if(this.background.equals(next))return;
    this.background.copy(next);
    if (this.options.colorStyle === 'atlas' && this.selectedIds.size > 0) {
      this._colorRevision++;
      this._updateAppearance();
    }
  }

  setRegionColor(id,color){return this.setRegionColors([[id,color]]);}

  /** Accept [regionId,color] entries; recolor the full buffer at most once. */
  setRegionColors(entries){
    let changed=false;
    for(const [id,value] of entries){
      const key=Number(id),color=new THREE.Color(value);
      if(this.colors.get(key)?.equals(color))continue;
      this.colors.set(key,color);changed=true;
    }
    if(changed){this._colorRevision++;this._updateAppearance();}
    return changed;
  }

  setVisible(visible){this.group.visible=Boolean(visible);}

  /** Display translations never alter template geometry, labels or coordinates. */
  setHemisphereDisplay({mode='both',gap=0}={}){
    if(!['both','left','right'].includes(mode))throw Error('半球显示方式无效。');
    gap=Number(gap);if(!Number.isFinite(gap))throw Error('半球间距必须是有限数值。');
    this.hemisphereDisplay={mode,gap:THREE.MathUtils.clamp(gap,0,120)};
    this._updateAppearance();
  }

  _hemisphereOffset(hemisphere){
    return this.hemisphereDisplay.mode==='both'?(hemisphere==='left'?-1:1)*this.hemisphereDisplay.gap/2:0;
  }

  getDisplayPoint(id,worldArray){
    const result=Array.from(worldArray),region=this.regionMap.get(Number(id));
    if(!region)return result;
    let hemisphere=region.hemisphere;
    // Applications normally use distinct left/right IDs. For an ID spanning
    // parts, resolve the actual point against those parts' original bounds.
    if(region.hemispheres.length>1){
      const point=new THREE.Vector3().fromArray(result);let best=Infinity;
      for(let i=0;i<this.parts.length;i++){
        if(!region.hemispheres.includes(this.parts[i].hemisphere))continue;
        const distance=this._partBounds[i].distanceToPoint(point);
        if(distance<best){best=distance;hemisphere=this.parts[i].hemisphere;}
      }
    }
    result[0]+=this._hemisphereOffset(hemisphere);return result;
  }

  _ensureHemispherePieces(){
    if(this._hemispherePieces)return;
    this._hemispherePieces=this.parts.map((part,partIndex)=>{
      const geometry=new THREE.BufferGeometry();
      for(const name of ['position','normal','color','concavity'])geometry.setAttribute(name,this.mesh.geometry.getAttribute(name));
      geometry.boundingSphere=this.mesh.geometry.boundingSphere?.clone()||null;
      const mesh=new THREE.Mesh(geometry,this.mesh.material.clone());
      attachConcavityShading(mesh.material);
      mesh.name=`native-hemisphere-${part.hemisphere}`;mesh.userData.hemisphere=part.hemisphere;mesh.userData.partIndex=partIndex;
      const lineGeometry=new THREE.BufferGeometry();
      lineGeometry.setAttribute('position',this.boundaryLines.geometry.getAttribute('position'));
      const lines=new THREE.LineSegments(lineGeometry,this.boundaryLines.material.clone());
      lines.name=`native-boundaries-${part.hemisphere}`;lines.renderOrder=3;
      this.group.add(mesh,lines);
      return {partIndex,hemisphere:part.hemisphere,mesh,lines,indexState:null};
    });
  }

  _updateHemispherePresentation(){
    const {mode,gap}=this.hemisphereDisplay;
    this.displayBounds.makeEmpty();
    for(let i=0;i<this.parts.length;i++){
      const side=this.parts[i].hemisphere;
      if(mode!=='both'&&mode!==side)continue;
      this.displayBounds.union(this._partBounds[i].clone().translate(new THREE.Vector3(this._hemisphereOffset(side),0,0)));
    }
    const split=mode!=='both'||gap!==0;
    const showBoundaries=this.boundaryLines.visible;
    this.mesh.visible=!split;
    if(split)this._ensureHemispherePieces();
    if(!this._hemispherePieces)return;
    this.boundaryLines.visible=showBoundaries&&!split;
    const {faceParts,faceLabels,boundaryParts,boundaryLabels}=this.data;
    const isolate=this.options.isolate&&this.selectedIds.size>0&&this.options.colorStyle!=='function';
    const selKey=isolate?this._selectionKey():'all';
    const state=`${selKey}|${Boolean(this.options.flipFaces)}`;
    for(const piece of this._hemispherePieces){
      const visible=split&&(mode==='both'||mode===piece.hemisphere),offset=this._hemisphereOffset(piece.hemisphere);
      piece.mesh.visible=visible;piece.mesh.position.x=offset;piece.lines.position.x=offset;
      if(split&&piece.indexState!==state){
        let faces=0,segments=0;
        for(let face=0;face<faceParts.length;face++)if(faceParts[face]===piece.partIndex&&(!isolate||this.selectedIds.has(faceLabels[face])))faces++;
        for(let segment=0;segment<boundaryParts.length;segment++)if(boundaryParts[segment]===piece.partIndex&&(!isolate||this.selectedIds.has(boundaryLabels[segment*2])||this.selectedIds.has(boundaryLabels[segment*2+1])))segments++;
        const indices=new Uint32Array(faces*3),lineIndices=new Uint32Array(segments*2);let at=0,lineAt=0;
        for(let face=0;face<faceParts.length;face++){
          if(faceParts[face]!==piece.partIndex||isolate&&!this.selectedIds.has(faceLabels[face]))continue;
          indices[at++]=face*3;indices[at++]=face*3+(this.options.flipFaces?2:1);indices[at++]=face*3+(this.options.flipFaces?1:2);
        }
        for(let segment=0;segment<boundaryParts.length;segment++){
          if(boundaryParts[segment]!==piece.partIndex||isolate&&!this.selectedIds.has(boundaryLabels[segment*2])&&!this.selectedIds.has(boundaryLabels[segment*2+1]))continue;
          lineIndices[lineAt++]=segment*2;lineIndices[lineAt++]=segment*2+1;
        }
        piece.mesh.geometry.setIndex(new THREE.BufferAttribute(indices,1));
        piece.lines.geometry.setIndex(new THREE.BufferAttribute(lineIndices,1));
        piece.indexState=state;
      }
      piece.mesh.material.copy(this.mesh.material);piece.lines.material.copy(this.boundaryLines.material);
      setConcavityStyle(piece.mesh.material, normalizeColorStyle(this.options.colorStyle), true);
      const shifted=this.mesh.material.clippingPlanes.map(plane=>{
        const next=plane.clone();next.constant-=next.normal.x*offset;return next;
      });
      piece.mesh.material.clippingPlanes=shifted;piece.lines.material.clippingPlanes=shifted;
      piece.mesh.material.needsUpdate=true;piece.lines.material.needsUpdate=true;
      piece.lines.visible=visible&&showBoundaries&&Boolean(piece.lines.geometry.index?.count);
    }
  }

  _updateAppearance(){
    const {geometry,material}=this.mesh,options=this.options;
    const {faceLabels,boundaryLabels,boundaryPositions,boundaryNormals}=this.data;
    const style=normalizeColorStyle(options.colorStyle);
    const selKey=this._selectionKey();
    if(this._lastColorSelected!==selKey||this._lastColorRevision!==this._colorRevision||
        this._lastColorStyle!==style||this._lastNetworkRegions!==options.networkRegions||
        this._lastNetworkColors!==options.networkColors||this._lastFunctionColors!==options.functionColors){
      this._paintColors();
      this._lastColorSelected=selKey;this._lastColorRevision=this._colorRevision;
      this._lastColorStyle=style;this._lastNetworkRegions=options.networkRegions;
      this._lastNetworkColors=options.networkColors;this._lastFunctionColors=options.functionColors;
    }
    setConcavityStyle(material,style,true);
    const isolate=options.isolate&&this.selectedIds.size>0&&style!=='function',indexState=`${isolate?selKey:'all'}|${Boolean(options.flipFaces)}`;
    if(this._indexState!==indexState){
      if(isolate||options.flipFaces){
        const active=[];
        for(let face=0;face<faceLabels.length;face++)if(!isolate||this.selectedIds.has(faceLabels[face]))active.push(face*3,face*3+(options.flipFaces?2:1),face*3+(options.flipFaces?1:2));
        geometry.setIndex(active);
      }else geometry.setIndex(null);
      this._indexState=indexState;
    }
    const sign=options.flipFaces?-1:1,normals=geometry.getAttribute('normal');
    const boundaryAttribute=this.boundaryLines.geometry.getAttribute('position');
    if(this._normalSign!==sign){
      for(let i=0;i<this.data.normals.length;i++)normals.array[i]=this.data.normals[i]*sign;
      for(let i=0;i<boundaryPositions.length;i++)boundaryAttribute.array[i]=boundaryPositions[i]+boundaryNormals[i]*BOUNDARY_OFFSET_MM*sign;
      normals.needsUpdate=true;boundaryAttribute.needsUpdate=true;this._normalSign=sign;
    }
    material.opacity=options.opacity;material.transparent=options.opacity<1;material.wireframe=Boolean(options.wireframe);
    material.clippingPlanes=options.clippingEnabled&&options.clipPlane?[options.clipPlane]:[];material.needsUpdate=true;
    const boundaryState=isolate?selKey:'all';
    if(this._boundaryState!==boundaryState){
      if(isolate){
        const indices=[];
        for(let segment=0;segment<boundaryLabels.length/2;segment++)if(this.selectedIds.has(boundaryLabels[segment*2])||this.selectedIds.has(boundaryLabels[segment*2+1]))indices.push(segment*2,segment*2+1);
        this.boundaryLines.geometry.setIndex(indices);
        this._visibleBoundarySegments=indices.length/2;
      }else{this.boundaryLines.geometry.setIndex(null);this._visibleBoundarySegments=boundaryLabels.length/2;}
      this._boundaryState=boundaryState;
    }
    this.boundaryLines.visible=Boolean(options.boundaries&&this._visibleBoundarySegments);
    this.boundaryLines.material.opacity=((style==='ivory'||style==='function')?0.20:0.78)*options.opacity;
    this.boundaryLines.material.clippingPlanes=material.clippingPlanes;this.boundaryLines.material.needsUpdate=true;
    this._updateHemispherePresentation();
  }

  /** The nearest retained gray triangle blocks labels behind it. */
  pick(raycaster){
    if(!this.group.visible)return null;
    this.group.updateMatrixWorld(true);
    const meshes=this.mesh.visible?[this.mesh]:(this._hemispherePieces||[]).filter(piece=>piece.mesh.visible).map(piece=>piece.mesh);
    const hits=meshes.flatMap(mesh=>raycaster.intersectObject(mesh,false)).sort((a,b)=>a.distance-b.distance);
    for(const hit of hits){
      const originalPoint=hit.object.worldToLocal(hit.point.clone());
      if(this.options.clippingEnabled&&this.options.clipPlane?.distanceToPoint(originalPoint)<0)continue;
      const face=Math.floor(hit.face.a/3),id=this.data.faceLabels[face];
      if(id===0)return null;
      const partIndex=this.data.faceParts[face],part=this.parts[partIndex],vertexIndex=this.data.sourceVertices[face];
      return {id,point:originalPoint,displayPoint:hit.point.clone(),hemisphere:part.hemisphere,vertexIndex,partIndex,faceIndex:face};
    }
    return null;
  }

  exportSelected(){
    if(!this.selectedIds.size)return '';
    const ids=[...this.selectedIds];
    const lines=[`# 3D_brain native surface region ${ids.join(',')}`,`# Coordinate space: ${this.metadata.space||this.metadata.template||'native surface display coordinates'}; no automatic voxel transform`,
      '# Surface patch only; not a volumetric mask',`o surface_region_${ids.join('_')}`];
    let vertex=1;
    for(let face=0;face<this.data.faceLabels.length;face++){
      if(!this.selectedIds.has(this.data.faceLabels[face]))continue;
      const at=face*9;
      for(const offset of (this.options.flipFaces?[0,6,3]:[0,3,6]))lines.push(`v ${this.data.positions[at+offset]} ${this.data.positions[at+offset+1]} ${this.data.positions[at+offset+2]}`);
      lines.push(`f ${vertex} ${vertex+1} ${vertex+2}`);vertex+=3;
    }
    return lines.join('\n')+'\n';
  }

  dispose(){
    for(const piece of this._hemispherePieces||[]){piece.mesh.geometry.dispose();piece.mesh.material.dispose();piece.lines.geometry.dispose();piece.lines.material.dispose();}
    this.group.removeFromParent();this.mesh.geometry.dispose();this.mesh.material.dispose();
    this.boundaryLines.geometry.dispose();this.boundaryLines.material.dispose();this.group.clear();
  }
}
