import { Gunzip } from 'fflate';
import { regionName } from './region-names.js';

const sides=['left','right'];
const missingName=name=>/^(?:unknown|unassigned|unlabeled|unlabelled|background|medial[\s._-]*wall|\?+|背景|未分配)$/i.test((name||'').trim());
const templateByteLimit=16+2_000_000*12+1_500_000*12;
const surfaceSpace=metadata=>metadata?.SurfaceSpace||metadata?.surfaceSpace||metadata?.surface_space||'';
function spaceIdentity(value){
  const key=String(value||'').toLowerCase().replace(/[^a-z0-9]/g,'');
  const lr=key.match(/^fslr(?:(\d+)k)?$/);
  if(lr)return {family:'fslr',density:lr[1]?`${lr[1]}k`:null};
  const average=key.match(/^fsaverage([3-7])?$/);
  if(average)return {family:'fsaverage',density:average[1]||null};
  return key==='native'||key==='subjectnative'?{family:'native',density:null}:null;
}
function templateIdentity(template,mesh){
  return spaceIdentity(surfaceSpace(mesh.metadata))||spaceIdentity(template.id)||spaceIdentity(template.family);
}
function checkCorrespondence(parsed,map,template,mesh,side,warnings){
  if(mesh.hemisphere&&mesh.hemisphere!==side)throw Error(`${side==='left'?'左':'右'}半球位置所选的表面文件声明属于另一侧，请更换表面文件。`);
  const declared=surfaceSpace(map.metadata)||surfaceSpace(parsed.metadata),labelSpace=spaceIdentity(declared),target=templateIdentity(template,mesh);
  if(labelSpace&&target&&(labelSpace.family!==target.family||(labelSpace.density&&target.density&&labelSpace.density!==target.density)))throw Error(`标签声明的表面空间 ${declared} 与所选模板不匹配。请使用相同体系和密度的配套模板。`);
  if(target||template.id==='custom'||template.family==='custom'){
    if(!labelSpace||!target||!labelSpace.density||!target.density)warnings.push(declared?`标签声明的表面空间为 ${declared}，无法完整核对顶点对应；请确认模板体系和顶点顺序配套。`:'标签未声明可核对的表面空间；顶点数量一致不能证明顶点顺序配套，请确认标签与模板来自同一表面空间。');
  }
}

/** Decode a project-generated template; labels never determine geometry. */
export function decodeSurfaceTemplate(input){
  const compressed=input instanceof Uint8Array?input:new Uint8Array(input);
  if(compressed.length<18||compressed.length>256*1024*1024)throw Error('内置表面模板压缩文件尺寸无效。');
  const footerSize=new DataView(compressed.buffer,compressed.byteOffset+compressed.length-4,4).getUint32(0,true);
  if(footerSize<16||footerSize>templateByteLimit)throw Error('表面模板解压尺寸超过支持范围。');
  const chunks=[];let total=0,expected=null,headerLength=0;const header=new Uint8Array(16);
  const unzip=new Gunzip(chunk=>{
    total+=chunk.length;
    if(total>templateByteLimit)throw Error('表面模板解压尺寸超过支持范围。');
    if(headerLength<16){const count=Math.min(16-headerLength,chunk.length);header.set(chunk.subarray(0,count),headerLength);headerLength+=count;}
    if(expected===null&&headerLength===16){
      if(new TextDecoder().decode(header.subarray(0,8))!=='BRAINSM1')throw Error('内置表面模板格式无效。');
      const view=new DataView(header.buffer),vertices=view.getUint32(8,true),faces=view.getUint32(12,true);
      if(!vertices||vertices>2_000_000||!faces||faces>1_500_000)throw Error('表面模板尺寸无效或数据不完整。');
      expected=16+vertices*12+faces*12;
    }
    if(expected!==null&&total>expected)throw Error('表面模板尺寸无效或数据不完整。');
    chunks.push(chunk);
  });
  // The gzip footer is untrusted. Stream in bounded pieces rather than letting
  // gunzipSync allocate an output buffer using its declared ISIZE.
  for(let at=0;at<compressed.length;at+=4096)unzip.push(compressed.subarray(at,at+4096),at+4096>=compressed.length);
  if(total!==expected||total!==footerSize)throw Error('表面模板尺寸无效或数据不完整。');
  const bytes=new Uint8Array(total);let at=0;for(const chunk of chunks){bytes.set(chunk,at);at+=chunk.length;}
  if(bytes.length<16||new TextDecoder().decode(bytes.subarray(0,8))!=='BRAINSM1')throw Error('内置表面模板格式无效。');
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),vertices=view.getUint32(8,true),faces=view.getUint32(12,true);
  if(!vertices||vertices>2_000_000||!faces||faces>1_500_000||bytes.length!==16+vertices*12+faces*12)throw Error('表面模板尺寸无效或数据不完整。');
  const positions=new Float32Array(vertices*3),indices=new Uint32Array(faces*3);
  for(let i=0;i<positions.length;i++)positions[i]=view.getFloat32(16+i*4,true);
  for(let i=0;i<indices.length;i++)indices[i]=view.getUint32(16+positions.length*4+i*4,true);
  if(!positions.every(Number.isFinite)||!indices.every(value=>value<vertices))throw Error('表面模板包含无效坐标或索引。');
  return {positions,indices};
}

/** Adapter gives every hemisphere/source-label pair a unique application ID.
 * Missing CIFTI vertices stay gray even if source label zero is meaningful.
 */
export function createSurfaceDataset(inputs,template,{name='',mapIndex=0}={}){
  if(!inputs?.length||!template?.hemispheres)throw Error('请选择标签和配套表面模板。');
  const sources={},warnings=[],sourceFiles=[];
  for(const input of inputs){
    const parsed=input.parsed||input,map=parsed.maps?.[mapIndex];
    if(!map)throw Error('所选标签图层在文件中不存在。');
    const hemispheres={...map.hemispheres};
    if(input.hemisphere&&!sides.includes(input.hemisphere))throw Error('指定的左右半球无效。');
    const declaredSides=sides.filter(side=>hemispheres[side]);
    if(input.hemisphere&&declaredSides.length===1&&declaredSides[0]!==input.hemisphere)throw Error('指定半球与标签文件声明的半球不一致。');
    if(map.unassigned){
      if(!sides.includes(input.hemisphere))throw Error(`请指定 ${parsed.name||'GIfTI文件'} 属于左半球还是右半球。`);
      if(hemispheres[input.hemisphere])throw Error('同一标签图层重复声明了已知半球和待指定半球。');
      hemispheres[input.hemisphere]=map.unassigned;
    }
    for(const side of sides){
      const values=hemispheres[side];if(!values)continue;
      if(sources[side])throw Error('同一半球有两份标签，请分别选择左、右半球文件。');
      const mesh=template.hemispheres[side];
      if(!mesh||mesh.positions.length/3!==values.length)throw Error(`${side==='left'?'左':'右'}半球标签有 ${values.length} 个顶点，与所选模板不匹配。请更换配套模板。`);
      const mask=map.vertexMasks?.[side];
      if(mask&&(mask.length!==values.length||!mask.every(value=>value===0||value===1)))throw Error('CIFTI顶点有效范围与半球标签不一致。');
      checkCorrespondence(parsed,map,template,mesh,side,warnings);
      sources[side]={values,mask:map.vertexMasks?.[side],labels:map.labels,mesh};
    }
    if(map.subcorticalCount)warnings.push(`文件还含 ${map.subcorticalCount.toLocaleString('zh-CN')} 个皮层下体素位置；表面模式仅显示皮层，不把它们贴到表面。`);
    warnings.push(...(parsed.warnings||[]));
    if(input.sourceFile)sourceFiles.push(input.sourceFile);
  }
  if(!Object.keys(sources).length)throw Error('文件没有可显示的左右皮层顶点标签。');
  const labels=new Map(),regionSources=new Map(),parts=[];let nextId=1;
  for(const side of sides){
    const mesh=template.hemispheres[side];if(!mesh)continue;
    const source=sources[side],vertexLabels=new Int32Array(mesh.positions.length/3);
    if(source){
      const keys=[...new Set([...source.values].filter((_,i)=>!source.mask||source.mask[i]))].sort((a,b)=>a-b);
      const mapping=new Map();
      for(const sourceLabelId of keys){
        const original=source.labels?.get(sourceLabelId),sourceName=original?.name?.trim();
        if(missingName(sourceName)||(!sourceName&&sourceLabelId===0))continue;
        if(nextId>4096)throw Error('表面分区超过4096个，请选择较少分区的标签图层。');
        const id=nextId++,base={...original,name:sourceName||`Label ${sourceLabelId}`};mapping.set(sourceLabelId,id);
        const prefix=side==='left'?['左','Left']:['右','Right'];
        const zh=regionName(base,sourceLabelId,'zh'),en=regionName(base,sourceLabelId,'en');
        labels.set(id,{...base,hemisphere:side,nameZh:/^(?:左|右)/.test(zh)?zh:`${prefix[0]} · ${zh}`,nameEn:/^(?:Left|Right)\b/.test(en)?en:`${prefix[1]} · ${en}`});
        regionSources.set(id,{sourceLabelId,sourceName:base.name,hemisphere:side});
      }
      for(let i=0;i<vertexLabels.length;i++)if(!source.mask||source.mask[i])vertexLabels[i]=mapping.get(source.values[i])||0;
    }
    parts.push({hemisphere:side,positions:mesh.positions,indices:mesh.indices,vertexLabels});
  }
  if(!labels.size)throw Error('所选图层只有背景或未分配顶点，没有可选择的脑区。');
  return {name:name||inputs.map(input=>(input.parsed||input).name).join(' + '),template,parts,labels,regionSources,sourceFiles,
    mapIndex,format:inputs.length===1?(inputs[0].parsed||inputs[0]).format:'gifti-label-pair',warnings:[...new Set(warnings)],regions:[]};
}
