import { BrainScene } from './scene.js';
import { SliceViews } from './slices.js';
import { parseNifti, parseLabels, makeSyntheticAtlas, encodeNifti, regionLabelData, voxelToWorld, worldToVoxel } from './volume.js';
import { regionName } from './region-names.js';
import { buildRegionCatalog, searchRegionCatalog } from './region-catalog.js';
import { locationCandidates } from './location-candidates.js';
import { parseSurfaceLabelFile, parseGiftiSurface } from './surface-formats.js';
import { createSurfaceDataset } from './surface-data.js';
import { createSurfaceAssetStore } from './surface-assets.js';
import { createRegionAnalysisUI, getRegionAnalysis } from './region-analysis.js';
import { createRegionInspector } from './region-inspector.js';
import { createFunctionExplorer } from './function-explorer.js';
import { parseCoordinateQuery, lookupCoordinate } from './coordinate-search.js';
import { mountOrientationGizmo } from './orientation-gizmo.js';
import { getSelectionColor, normalizeColorStyle } from './mesh-style.js';
import { createAnalysisClient, createCustomAnalysisController, readAnalysisBundle } from './custom-analysis.js';
import { initViewerBackground } from './viewer-background.js';
import { initAccentTheme } from './accent-theme.js';
import { initHemisphereControls } from './hemisphere-controls.js';
import { inferHemisphere } from './hemisphere-layout.js';
import { EXPLODE_PRESET } from './explode-layout.js';
import { normalizeSmoothVox } from './geometry.js';
import { ANATOMICAL_ATLAS, SCHAEFER_ATLAS, createAtlasLibrary } from './atlas-library.js';
import { createSoundEngine } from './sound-engine.js';
import { initFeedbackDialog } from './feedback.js';
import { initVisitCounter } from './visit-counter.js';
import { zipSync } from 'fflate';

const $=id=>document.getElementById(id);
const demoCredit=$('credit').getAttribute('href');
const palette=['#5b8def','#e67e6e','#4cb89c','#9b7ee8','#e5a84b','#54b2d4','#d977a8','#7fb36e'];
let volume,labels=new Map(),selected=null,hoveredPreviewId=null,suppressedHoverId=null,worker,ready=false,hasSurface=false,toastTimer,loadToken=0,language='zh',smoothingBusy=false,smoothingRequest=0,smoothVox=3;
let catalog=[],pickerMode='search',nearbyCandidates=[],rawPickWorld=null,candidateIds=[];
let coordinateFocus=null, baseColorStyle='ivory', activeLens='region';
let crossAtlas=null;
let mode='volume',nativeSession=null,volumeSession=null,nativePending=[],nativeParseToken=0;
const sound=createSoundEngine({window});
const surfaceAssets=createSurfaceAssetStore(__SURFACE_ASSETS__);
const functionalAssociations=__BUILTIN_FUNCTIONAL__,networkOverlap=__BUILTIN_NETWORKS__;
const atlasLibrary=__ATLAS_CATALOG__.length&&location.protocol!=='file:'?createAtlasLibrary(__ATLAS_CATALOG__):null;
const state={generated:0,total:0,source:'demo'};
const activeRegions=()=>mode==='surface'?(nativeSession?.dataset.regions||[]):(volume?.regions||[]);
const activeName=()=>mode==='surface'?nativeSession?.dataset.name:volume?.name;
const canExport=id=>mode==='surface'?Boolean(scene?.nativeLayer?.regionMap.has(id)):Boolean(scene?.regions.has(id));
const nameFor=id=>labels.get(id)?.name||`脑区 ${id}`;
const colorFor=id=>labels.get(id)?.color||palette[Math.abs(id)%palette.length];
const displayName=id=>regionName(labels.get(id),id,language);
function toast(message){$('toast').textContent=message;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,6000);}
function errorAt(id,error){$(id).hidden=false;$(id).textContent=error.message||String(error);}
function download(data,name,type='text/plain'){const url=typeof data==='string'&&data.startsWith('data:')?data:URL.createObjectURL(new Blob([data],{type}));const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();if(url.startsWith('blob:'))setTimeout(()=>URL.revokeObjectURL(url),60000);}
function labelsCSV(){const quote=s=>'"'+String(s).replaceAll('"','""')+'"';return '\uFEFFid,name,color,name_zh,name_en,aliases'+(mode==='surface'?',source_label_id,hemisphere':'')+'\n'+activeRegions().map(r=>[r.id,quote(nameFor(r.id)),colorFor(r.id),quote(regionName(labels.get(r.id),r.id,'zh')),quote(regionName(labels.get(r.id),r.id,'en')),quote((labels.get(r.id)?.aliases||[]).join('|')),...(mode==='surface'?[r.sourceLabelId,r.hemisphere]:[])].join(',')).join('\n');}
let scene,analysisUI,customAnalysis,functionExplorer,feedbackDialog;
function clearSelectionAndFocus(){
  hoveredPreviewId=null;
  clearCoordinate();
  selectRegion(null);
  rawPickWorld=null;
  nearbyCandidates=[];
  if(pickerMode==='position')setPickerMode('position');
}
const inspector=createRegionInspector(document,{onDrawerToggle:opening=>sound.playDrawerToggle(opening),onCloseCard:clearSelectionAndFocus});
function syncSoundToggle(){
  const btn=$('soundToggle');if(!btn)return;
  btn.setAttribute('aria-pressed',String(sound.enabled));
  btn.title=sound.enabled?'交互音效已开启（点击静音）':'交互音效已静音（点击开启）';
}
function playRegionSound(id){
  if(id===null||id===undefined)return;
  const regions=activeRegions(),r=regions.find(row=>row.id===id);
  const hemisphere=mode==='surface'?r?.hemisphere:inferHemisphere(labels.get(id));
  const isDeep=Boolean(mode==='volume'&&volume?.deepRegionIds?.has(id));
  let sizeRatio=0.5;
  if(r){
    const size=mode==='surface'?r.vertexCount:r.count;
    const maxSize=regions.reduce((m,row)=>Math.max(m,mode==='surface'?(row.vertexCount||0):(row.count||0)),1);
    if(Number.isFinite(size)&&maxSize>0)sizeRatio=Math.sqrt(Math.max(0,size)/maxSize);
  }
  sound.playRegionSelect({id,hemisphere,isDeep,sizeRatio});
}
const LENS_BUTTONS={region:'lensRegion',network:'lensNetwork',probe:'lensProbe',function:'lensFunction'};
function syncLensUI(){
  document.body.dataset.lens=activeLens;
  for(const [lens,btnId] of Object.entries(LENS_BUTTONS)){
    const btn=$(btnId);if(!btn)continue;
    const on=activeLens===lens;btn.classList.toggle('active',on);btn.setAttribute('aria-pressed',String(on));
  }
  $('networkDockStrip').hidden=activeLens!=='network';
  $('probeDockHint').hidden=activeLens!=='probe'||Boolean(coordinateFocus);
  $('probeSwitchToRegion').hidden=!(activeLens==='probe'&&selected!==null);
}
function setLens(next,{silent=false,openPicker=true}={}){
  const valid=Object.hasOwn(LENS_BUTTONS,next)?next:'region';
  const changed=activeLens!==valid;
  activeLens=valid;
  if(activeLens!=='function'&&functionExplorer?.active)functionExplorer.clear();
  if(activeLens!=='network'&&analysisUI?.state.highlight)analysisUI.clearHighlight();
  if(activeLens==='network'){
    clearCoordinate();
    if(mode==='volume'&&selected!==null&&volume?.deepRegionIds?.has(selected))selectRegion(null);
  }
  syncLensUI();updateSelectedSwatch();analysisUI?.refresh();
  if(activeLens==='function'&&openPicker&&!functionExplorer?.active)openFunctionPicker();
  if(changed&&!silent)sound.playLensSwitch();
}
try{
  const gizmo=mountOrientationGizmo($('orientationGizmo'),view=>scene?.alignView(view));
  scene=new BrainScene($('scene'),{onSelect:(id,point)=>pickLocation(id,point,true),onHover:id=>handleHoverPreview(id),onViewChange:q=>gizmo.update(q)});
  $('orientationGizmo').hidden=false;
}
catch(e){$('loading').hidden=true;errorAt('meshStatus',e);$('scene').textContent=e.message;}
let slices,accentTheme;
const viewerBackground=initViewerBackground({document,scene,onChange:()=>slices?.render()});
const hemisphereControls=initHemisphereControls({document,scene,onChange:()=>{
  const view=hemisphereControls.state.effectiveMode;
  if(selected!==null&&view!=='both'){
    const side=mode==='surface'?nativeSession?.dataset.regions.find(r=>r.id===selected)?.hemisphere:inferHemisphere(labels.get(selected));
    if(side!==view){selectRegion(null);scene?.resetView(undefined,{preserveDirection:true});}
  }
}});
slices=new SliceViews($('slices'),{onSelect:(id,point)=>pickLocation(id,point,true),colorFor,getTone:()=>document.documentElement.dataset.canvasTone||'light',getAccent:()=>getSelectionColor()});
function regionContext(id,region=id===null?null:activeRegions().find(row=>row.id===id)){
  return {mode,labelId:id,source:mode==='surface'?nativeSession?.source:state.source,
    templateId:mode==='surface'?nativeSession?.dataset.template.id:null,
    atlasResults:mode==='surface'?nativeSession?.dataset.atlasResults:volume?.atlasResults,
    analysisStatus:mode==='volume'&&volume?.atlasPending?'running':null,
    canonicalName:mode==='surface'?region?.sourceName:volume?.analysisNames?.get(id),
    fallbackCenter:region?.center?(mode==='surface'?[...region.center]:voxelToWorld(volume,region.center)):null,
    ...(mode==='volume'?customAnalysis?.context(volume):{})};
}
analysisUI=createRegionAnalysisUI({document,functionalData:functionalAssociations,networkData:networkOverlap,
  getLanguage:()=>language,getSelected:()=>selected,getRegions:activeRegions,onHighlight:(ids,meta)=>scene?.setNetworkRegions(ids,meta),
  getContext:regionContext,getActiveConcept:()=>functionExplorer?.active,
  isProbeMode:()=>activeLens==='probe'||Boolean(coordinateFocus),
  onNetworkSelect:(netId,idx)=>{if(netId)sound.playNetworkGlow(idx);else sound.playLensSwitch();}});
functionExplorer=createFunctionExplorer({document,getRegions:activeRegions,getLanguage:()=>language,getName:displayName,getSelected:()=>selected,
  modelFor:region=>getRegionAnalysis(regionContext(region.id,region),functionalAssociations,networkOverlap),
  onHeatmap:(colors,{reveal})=>{
    scene?.setFunctionHeatmap(colors,baseColorStyle);
    $('colorStyle').disabled=Boolean(colors);
    $('colorStyle').value=baseColorStyle;
    $('isolate').disabled=$('depthReveal').disabled=$('depthOpacity').disabled=Boolean(colors);
    if(colors){
      if(activeLens!=='function')activeLens='function';
      if(reveal)sound.playHeatmapActivate();
    }else if(activeLens==='function'){
      activeLens='region';
    }
    syncLensUI();
    inspector.setFunctionResults(Boolean(colors),{reveal});
    updateSelectedSwatch();
    analysisUI.refresh();
  },
  onChoose:()=>{setSidebar(false);$('functionResultsTab').focus();},
  onSelect:id=>{
    clearCoordinate();
    playRegionSound(id);
    const point=selectRegion(id,undefined,true);
    if(point)scene?.focusRegion(id,point);
    inspector.focusCard();
  }});
customAnalysis=createCustomAnalysisController({client:createAnalysisClient(window.__BRAIN_SERVICE__),getActiveVolume:()=>volume,
  onChange:()=>{
    if(coordinateFocus&&!coordinateVolume())clearCoordinate();
    analysisUI.updateHighlightOptions();functionExplorer.refresh();analysisUI.refresh();renderCustomAnalysis();
    if($('sidebar').classList.contains('open'))renderList();
  }});
function updateSelectedSwatch(){
  const activeId=selected!==null?selected:hoveredPreviewId;
  const previewOnly=selected===null&&!coordinateFocus&&!crossAtlas&&hoveredPreviewId!==null;
  const color=scene?.functionColors?.get(activeId);
  const bg=activeId===null?'var(--control)':functionExplorer?.active
    ?(color?'#'+color.getHexString():'#eceee9'):previewOnly?colorFor(activeId):getSelectionColor();
  $('selectedColor').style.background=bg;
  $('reopenCardColor').style.background=bg;
  $('reopenCardName').textContent=selected!==null?displayName(selected):coordinateFocus?`${mode==='surface'?'表面':'MNI'} ${formatPoint(coordinateFocus.point)}`:'查看选区卡片';
  $('floatingCardKicker').textContent=previewOnly
    ?(activeLens==='probe'?'悬停预览 · 坐标探针':mode==='surface'?'悬停预览 · 表面分区':'悬停预览')
    :coordinateFocus?'坐标探针 · 精确定位':mode==='surface'?'表面分区':'脑区档案';
  const badge=$('floatingPreviewBadge');
  if(badge)badge.textContent=activeLens==='probe'?'点击落点':'点击固定';
}
function clearHoverPreview(){
  if(hoveredPreviewId===null)return;
  hoveredPreviewId=null;
  inspector.setHoverPreview(null);
  if(selected===null&&!coordinateFocus&&!crossAtlas){
    $('selectedId').textContent='未选择';
    $('selectedName').textContent=language==='zh'?'选择一个脑区':'Select a region';
    analysisUI?.refresh();
  }
  updateSelectedSwatch();
}
function handleHoverPreview(id){
  if(id!==suppressedHoverId)suppressedHoverId=null;
  if(id!==null&&id!==undefined&&id===suppressedHoverId){clearHoverPreview();return;}
  if(selected!==null||coordinateFocus||crossAtlas){clearHoverPreview();return;}
  if($('sidebar').classList.contains('open')||document.querySelector('dialog[open],:popover-open')){clearHoverPreview();return;}
  if(id===null||id===undefined){clearHoverPreview();return;}
  const r=activeRegions().find(row=>row.id===id);
  if(!r){clearHoverPreview();return;}
  hoveredPreviewId=id;
  $('selectedId').textContent=`ID ${id}`;
  $('selectedName').textContent=displayName(id);
  updateSelectedSwatch();
  inspector.setHoverPreview(id);
  analysisUI?.refresh(id);
}
accentTheme=initAccentTheme({document,scene,onChange:()=>{updateSelectedSwatch();slices?.render();}});
function renderCustomAnalysis(){
  const current=customAnalysis?.state||{status:'none',hasResult:false},active=mode==='volume'&&state.source==='user'&&current.status!=='none';
  $('analysisButton').hidden=!active;$('exportAnalysisBundle').disabled=!active||!current.hasResult;
  $('customAnalysisStatus').textContent=current.message||'导入MNI152标签图谱后自动分析。';
  $('customAnalysisSpace').value=current.space==='MNI152'?'MNI152':'unknown';
  const busy=['preparing','queued','running'].includes(current.status);
  $('analysisButton').textContent=busy?'分析中':'分析';$('cancelCustomAnalysis').hidden=!busy;
  $('retryCustomAnalysis').disabled=!active||busy;$('saveAnalysisBundle').disabled=!active||!current.hasResult;
  $('customAnalysisSpace').disabled=!active||busy;
  const progress=$('customAnalysisProgress'),total=current.progress?.total,completed=current.progress?.completed;
  progress.hidden=!busy;
  if(Number.isFinite(total)&&total>0&&Number.isFinite(completed)){progress.max=total;progress.value=Math.max(0,Math.min(total,completed));}else progress.removeAttribute('value');
  $('customAnalysisIdentity').textContent=current.sha256?`文件指纹：${current.sha256.slice(0,16)}…${current.hasResult?' · 结果按原图谱保存':''}`:'';
}
function cancelActiveCustomAnalysis(){if(['preparing','queued','running'].includes(customAnalysis?.state.status))customAnalysis.cancel();}
async function saveCustomAnalysis(){
  try{const bytes=await customAnalysis.bundle(labelsCSV());download(bytes,'3D_brain-analysis.brainatlas.zip','application/zip');hidePopovers();}
  catch(error){toast(error.message);}
}

function setPickerMode(value){
  pickerMode=value==='position'||value==='function'?value:'search';
  $('searchMode').setAttribute('aria-pressed',String(pickerMode==='search'));
  $('functionMode').setAttribute('aria-pressed',String(pickerMode==='function'));
  $('positionMode').setAttribute('aria-pressed',String(pickerMode==='position'));
  $('nameSearchControls').hidden=pickerMode!=='search';$('positionContext').hidden=pickerMode!=='position';
  $('functionSearchControls').hidden=pickerMode!=='function';
  $('positionContext').querySelector('span').textContent=coordinateFocus?'MNI152 坐标':mode==='surface'?'模板表面坐标':'点击位置';
  $('pickCoordinates').textContent=rawPickWorld?(coordinateFocus?formatPoint(rawPickWorld):rawPickWorld.map(value=>value.toFixed(1)).join(', '))+' mm':'尚未点击位置';
  renderList();
}
function nativePositionCandidates(id){
  const regions=nativeSession?.dataset.regions||[],region=regions.find(r=>r.id===id);
  if(!region)return [];
  return [region,...region.neighborIds.map(id=>regions.find(r=>r.id===id)).filter(Boolean).slice(0,8)]
    .map((r,index)=>({id:r.id,relation:index?'surface-neighbor':'hit',point:[...r.anchor]}));
}
function selectNativeRegion(id,point,reveal=false){
  if(!nativeSession)return;
  if(id!==null&&id!==undefined)hoveredPreviewId=null;
  const r=nativeSession.dataset.regions.find(r=>r.id===id);if(r)hemisphereControls.ensureVisible(r.hemisphere);selected=r?id:null;
  nativeSession.selected=selected;nativeSession.point=r?[...(point||r.anchor)]:null;scene?.select(selected);
  if(r){
    $('selectedId').textContent=`ID ${id}`;$('selectedName').textContent=displayName(id);$('detailName').textContent=displayName(id);$('detailId').textContent=id;
    $('selectionHint').textContent=`原始名称：${r.sourceName}；源标签 ${r.sourceLabelId}；${r.hemisphere==='left'?'左':'右'}半球。`;
    $('detailAliases').textContent=[...new Set([labels.get(id)?.nameZh,labels.get(id)?.nameEn,...(labels.get(id)?.aliases||[])].filter(Boolean))].join(' · ')||'未提供其他名称';
    $('voxelCount').textContent=r.vertexCount.toLocaleString('zh-CN');
    $('regionVolume').textContent=r.areaMM2.toLocaleString('zh-CN',{maximumFractionDigits:1});$('worldCoord').textContent=nativeSession.point.map(n=>n.toFixed(1)).join(', ');
  }else{
    $('selectedId').textContent='未选择';$('selectedName').textContent=language==='zh'?'选择一个脑区':'Select a region';$('detailName').textContent='—';$('detailId').textContent='—';$('selectionHint').textContent='—';$('detailAliases').textContent='—';
    for(const key of ['voxelCount','regionVolume','worldCoord'])$(key).textContent='—';$('selectedColor').style.background='var(--control)';
  }
  for(const key of ['clearSelection','regionDetails','relatedRegions'])$(key).disabled=!r;
  $('exportMesh').disabled=!r||!canExport(id);
  document.querySelectorAll('.region-row').forEach(b=>{const active=Number(b.dataset.id)===selected;b.classList.toggle('selected',active);b.setAttribute('aria-pressed',String(active));});
  updateSelectedSwatch();syncLensUI();inspector.select(selected,{reveal});analysisUI.refresh();functionExplorer.renderResults();
  return nativeSession.point;
}
function updateModeUI(){
  const native=mode==='surface';document.body.dataset.mode=mode;
  $('volumeMode').setAttribute('aria-pressed',String(!native));$('nativeMode').setAttribute('aria-pressed',String(native));
  inspector.setMode(mode);
  $('atlasControl').hidden=native||!atlasLibrary;
  $('atlasChoice').value=volume?.atlasEntry?.id||'';
  $('volumeViews').hidden=native;$('nativeTemplateTitle').hidden=!native;$('nativeBoundarySetting').hidden=!native;
  updateDepthReveal();
  $('importButton').textContent=native?'导入表面标签':'导入图谱';$('smoothing').disabled=native||Boolean(scene?.surfaceVisible)||smoothingBusy||Boolean(worker);
  $('smoothingHint').textContent=native?'使用模板原有形状，保持顶点与标签对应。':'调整三维外观，体素与体积统计保持原始值。';
  $('idCaption').textContent=native?'应用编号':'标签 ID';$('countCaption').textContent=native?'顶点数':'体素数';$('sizeCaption').textContent=native?'表面积 mm²':'体积 mm³';$('coordinateCaption').textContent=native?'模板坐标 mm':'定位坐标 mm';
  $('statsFootnote').textContent=native?'表面积按当前模板上的标签分区计算。坐标是模板表面坐标，不声明为MNI152坐标；纯表面标签不计算mm³体积。':'体积根据原始标签体素计算，平滑与简化只影响三维模型的外观。';
  $('dimensionsCaption').textContent=native?'左右顶点数':'图谱尺寸';$('spacingCaption').textContent=native?'配套模板':'体素间距 mm';
  $('exportNote').textContent=native?'导出选中分区的表面片；保留模板坐标。':'模型保留当前平滑与简化效果。';
  $('downloadAtlas').replaceChildren(document.createTextNode(native?'原始表面标签 ':'原始标签图谱 '));const suffix=document.createElement('span');suffix.textContent=native?'.gii / .nii / .zip':volume?.originalFiles?'.zip':'.nii';$('downloadAtlas').append(suffix);
  $('volumeSmoothingNote').hidden=native;
  renderCustomAnalysis();
  hemisphereControls.refresh();
  syncExplodeUI();
  updateSmoothingStatus();
  updateSmoothVoxUI();
  updateMeshRetentionUI();
}
function refreshDatasetInfo(){
  if(mode==='surface'){
    const d=nativeSession.dataset;$('datasetName').textContent=d.name;$('regionCount').textContent=d.regions.length;
    $('nativeTemplateTitle').textContent=d.template.name;$('meshStatus').textContent=`${d.regions.length} 个表面分区`;
    $('dimensions').textContent=['left','right'].map(side=>d.parts.find(p=>p.hemisphere===side)?.vertexLabels.length.toLocaleString('zh-CN')||'—').join(' / ');
    $('spacing').textContent=d.template.name;$('notice').textContent=d.warnings.join(' ')||'标签与模板在本机浏览器中处理。';
    $('surfaceNote').textContent='标签按顶点编号贴到配套模板上；暗线表示脑区边界，灰色表示未分配区域。纯表面数据不生成体素切片。';$('credit').hidden=nativeSession.source!=='demo';
  }else if(volume){
    $('datasetName').textContent=volume.name;$('regionCount').textContent=volume.regions.length;$('dimensions').textContent=volume.dims.join(' × ');$('spacing').textContent=volume.spacing.map(n=>n.toFixed(2)).join(' × ');
    $('meshStatus').textContent=`${scene?.regions.size||0} / ${volume.regions.length} 个脑区`;$('notice').textContent=volume.warnings.join(' ')||'图谱在本机显示；分析结果可缓存并导出保存。';
    $('surfaceNote').textContent=scene?.surface?'可切换到已载入的皮层表面；标签使用最近邻体素采样。':'脑区外壳来自图谱体素边界，包含薄层及图谱空缺。完整皮层表面需要另行载入已对齐模型。';$('credit').hidden=state.source!=='demo';
  }
  const credit=$('credit'),atlasSource=mode==='volume'?volume?.atlasEntry?.sources:null;
  credit.href=atlasSource?.file||demoCredit;
  credit.textContent=atlasSource?'解剖图谱来源与许可':'Schaefer 2018 · 演示数据来源';
  if(atlasSource)credit.hidden=false;
}
function viewSnapshot(){const {smoothing,smoothVox: _sv,meshRetention,colorStyle,depthReveal,depthOpacity,...view}=scene.options;return view;}
function restoreView(view){
  scene.setOptions(view);scene.setFaceOrientation(Boolean(view.flipFaces));
  $('opacity').value=Math.round(view.opacity*100);$('opacityValue').textContent=$('opacity').value+'%';$('clip').value=Math.round(view.clip*100);
  for(const key of ['isolate','wireframe','flipFaces'])$(key).checked=Boolean(view[key]);$('nativeBoundaries').checked=view.boundaries!==false;
}
function resetPicker(){clearCoordinate();rawPickWorld=null;nearbyCandidates=[];$('search').value='';$('hemisphere').value='all';setPickerMode('search');}
function rememberVolume(){
  if(mode==='volume'&&volume)volumeSession={labels,selected,point:[...slices.world],source:state.source,ready,view:viewSnapshot()};
}
function showVolume(){
  if(mode==='volume')return;
  clearHoverPreview();
  ++loadToken;
  nativeSession.labels=labels;nativeSession.view=viewSnapshot();mode='volume';scene.setNativeVisible(false);
  if(!volume){if(atlasLibrary)loadCatalogAtlas(ANATOMICAL_ATLAS);else loadDemo();return;}
  const saved=volumeSession;labels=saved?.labels||new Map();selected=saved?.selected??null;ready=Boolean(saved?.ready);state.source=saved?.source||'demo';
  if(saved?.view)restoreView(saved.view);updateModeUI();refreshDatasetInfo();resetPicker();updateLabels();selectRegion(selected,saved?.point);slices.render();document.body.dataset.ready=ready?'true':'partial';
}
async function showNative(){
  if(mode==='surface')return;
  clearHoverPreview();
  cancelActiveCustomAnalysis();
  if(!nativeSession){loadNativeDemo();return;}
  const token=++loadToken;
  while(worker||smoothingBusy){await new Promise(resolve=>setTimeout(resolve,25));if(token!==loadToken)return;}
  if(token!==loadToken)return;
  rememberVolume();mode='surface';labels=nativeSession.labels||nativeSession.dataset.labels;selected=nativeSession.selected;ready=true;state.source=nativeSession.source;
  scene.setNativeVisible(true);restoreView(nativeSession.view);updateModeUI();refreshDatasetInfo();resetPicker();updateLabels();selectNativeRegion(selected,nativeSession.point);document.body.dataset.ready='true';
}
async function commitNative(dataset,source,token){
  if(!scene)throw Error('三维视图无法启动，不能显示表面标签。');
  while(worker||smoothingBusy){await new Promise(resolve=>setTimeout(resolve,25));if(token!==loadToken)return false;}
  if(token!==loadToken)return false;
  cancelActiveCustomAnalysis();
  rememberVolume();
  // Construct and validate before replacing the active surface. Rejected imports
  // leave the current labels, geometry and selection available.
  const regions=scene.setNativeDataset(dataset);dataset.regions=regions.map(r=>({...r,...dataset.regionSources.get(r.id)}));
  const view={opacity:1,isolate:false,wireframe:false,flipFaces:false,clip:1,boundaries:true};
  nativeSession={dataset,labels:dataset.labels,selected:null,point:null,view,source};mode='surface';labels=dataset.labels;selected=null;ready=true;state.source=source;
  restoreView(view);updateModeUI();refreshDatasetInfo();resetPicker();updateLabels();selectNativeRegion(null);$('loading').hidden=true;document.body.dataset.ready='true';return true;
}
async function loadNativeDemo(){
  const token=++loadToken;$('nativeMode').disabled=true;$('nativeDemo').disabled=true;
  try{
    const definition=surfaceAssets.manifest.demo,templateId=$('nativeTemplate').value||definition.templateId;
    const templateDefinition=surfaceAssets.manifest.templates.find(item=>item.id===templateId);
    if(!templateDefinition)throw Error('请先选择一个内置标准模板，再载入配套演示。');
    const template=surfaceAssets.template(templateId);let inputs;
    if(templateId===definition.templateId){
      const file=surfaceAssets.file(definition.file),parsed=await parseSurfaceLabelFile(file);
      inputs=[{parsed,sourceFile:{name:file.name,bytes:surfaceAssets.bytes(definition.file)}}];
    }else{
      const files=Object.entries(templateDefinition.demoLabels||{});
      if(!files.length)throw Error('所选模板没有配套的内置演示标签。');
      inputs=await Promise.all(files.map(async([hemisphere,item])=>{
        const file=surfaceAssets.file(item.file),parsed=await parseSurfaceLabelFile(file);
        return {parsed,hemisphere,sourceFile:{name:file.name,bytes:surfaceAssets.bytes(item.file)}};
      }));
    }
    const dataset=createSurfaceDataset(inputs,template,{name:templateId===definition.templateId?definition.name:`Schaefer 2018 · 100 分区 · ${template.name}`});
    if(atlasLibrary)dataset.atlasResults=await atlasLibrary.getResults(SCHAEFER_ATLAS).catch(()=>{if(token===loadToken)toast('表面标签已读取，文献和网络结果暂时无法载入。');return null;});
    if(await commitNative(dataset,'demo',token))$('nativeImportDialog').close();
  }catch(e){toast(`表面演示读取失败：${e.message}`);}finally{$('nativeMode').disabled=false;$('nativeDemo').disabled=false;}
}
async function previewNativeFiles(){
  const token=++nativeParseToken,files=[...$('nativeLabels').files];nativePending=[];$('nativeImportError').hidden=true;$('nativeMap').disabled=true;$('loadNativeFiles').disabled=true;$('nativeFileAssignments').replaceChildren();
  try{
    if(!files.length)return;if(files.length>2)throw Error('请选择一个CIFTI文件，或最多两个左右GIfTI标签文件。');
    const pending=await Promise.all(files.map(async file=>{if(file.size>256*1024*1024)throw Error('标签文件超过256 MiB。');const bytes=new Uint8Array(await file.arrayBuffer());return {parsed:await parseSurfaceLabelFile(bytes,{name:file.name}),sourceFile:{name:file.name,bytes}};}));
    if(token!==nativeParseToken)return;
    if(pending.length>1&&pending.some(input=>input.parsed.format!=='gifti-label'))throw Error('CIFTI已包含半球映射，请单独载入，不与其他标签文件混选。');
    if(pending.some(input=>input.parsed.maps.length!==pending[0].parsed.maps.length))throw Error('左右标签文件的图层数量不同，请选择配套文件。');
    nativePending=pending;
    for(let index=0;index<pending.length;index++){
      const input=pending[index];if(!input.parsed.maps.some(map=>map.unassigned))continue;
      const row=document.createElement('label');row.className='native-assignment';const name=document.createElement('span');name.textContent=input.sourceFile.name;
      const select=document.createElement('select');select.dataset.fileIndex=index;select.setAttribute('aria-label',input.sourceFile.name+'所属半球');
      for(const [value,text] of [['','指定半球'],['left','左半球'],['right','右半球']]){const option=document.createElement('option');option.value=value;option.textContent=text;select.append(option);}
      row.append(name,select);$('nativeFileAssignments').append(row);
    }
    $('nativeMap').replaceChildren(...pending[0].parsed.maps.map((map,index)=>{const option=document.createElement('option');option.value=index;option.textContent=map.name||`图层 ${index+1}`;return option;}));$('nativeMap').disabled=false;
    $('nativeImportNote').textContent=`已读取 ${files.length} 个文件，${pending[0].parsed.maps.length} 个图层。请确认模板和半球配套。`;
  }catch(e){if(token===nativeParseToken)errorAt('nativeImportError',e);}finally{if(token===nativeParseToken)$('loadNativeFiles').disabled=false;}
}
async function importNativeFiles(){
  $('nativeImportError').hidden=true;const button=$('loadNativeFiles');button.disabled=true;button.textContent='正在载入…';const token=++loadToken;
  try{
    if(!nativePending.length)throw Error('请先选择表面标签文件，并等待读取完成。');
    let template;
    if($('nativeTemplate').value==='custom'){
      const hemispheres={};for(const [side,id] of [['left','nativeLeftMesh'],['right','nativeRightMesh']]){const file=$(id).files[0];if(file){if(file.size>256*1024*1024)throw Error('表面文件超过256 MiB。');const mesh=await parseGiftiSurface(file);if(mesh.hemisphere&&mesh.hemisphere!==side)throw Error(file.name+' 声明的半球与所选文件槽不一致。');hemispheres[side]=mesh;}}
      if(!Object.keys(hemispheres).length)throw Error('请提供标签对应的左半球或右半球.surf.gii表面。');
      template={id:'custom',name:'自带表面',family:'custom',hemispheres};
    }else template=surfaceAssets.template($('nativeTemplate').value);
    const inputs=nativePending.map((input,index)=>({...input,hemisphere:$('nativeFileAssignments').querySelector(`select[data-file-index="${index}"]`)?.value}));
    const dataset=createSurfaceDataset(inputs,template,{mapIndex:Number($('nativeMap').value),name:inputs.map(input=>input.sourceFile.name).join(' + ')});
    if(await commitNative(dataset,'user',token))$('nativeImportDialog').close();
  }catch(e){errorAt('nativeImportError',e);}finally{button.disabled=false;button.textContent='载入表面标签';}
}
function pickLocation(id,point,reveal=false){
  if(activeLens!=='probe'&&id!==null&&id!==undefined&&selected===id){
    suppressedHoverId=id;
    sound.playLensSwitch();
    clearSelectionAndFocus();
    return;
  }
  suppressedHoverId=null;
  if(activeLens==='probe'&&Array.isArray(point)){
    const side=mode==='surface'
      ?nativeSession?.dataset.regions.find(r=>r.id===id)?.hemisphere
      :inferHemisphere(labels.get(id))||(point[0]<0?'left':point[0]>0?'right':null);
    sound.playPointProbe({hemisphere:side});
    if(mode==='surface'){
      if(!nativeSession)return;
      coordinateFocus={point:[...point],id:id??null,ids:id?[id]:[],candidates:nativePositionCandidates(id),surface:true};
      rawPickWorld=[...point];nearbyCandidates=coordinateFocus.candidates;
      renderCoordinateProfile(true);
      selectRegion(id,point,true);
      scene?.setCoordinateMarker(point,id);
      syncLensUI();setPickerMode('position');setSidebar(false);return;
    }
    if(!volume)return;
    let probePoint=[...point];
    let located=lookupCoordinate(volume,probePoint);
    if((!located||located.id===null)&&id!==null&&id!==undefined){
      const ijk=worldToVoxel(volume,probePoint).map(Math.round),d=volume.dims,data=regionLabelData(volume,id);
      let best=Infinity,inside=null;
      for(let z=ijk[2]-2;z<=ijk[2]+2;z++)for(let y=ijk[1]-2;y<=ijk[1]+2;y++)for(let x=ijk[0]-2;x<=ijk[0]+2;x++){
        if(x<0||y<0||z<0||x>=d[0]||y>=d[1]||z>=d[2]||data[x+d[0]*(y+d[1]*z)]!==id)continue;
        const candidate=voxelToWorld(volume,[x,y,z]),dist=candidate.reduce((sum,n,axis)=>sum+(n-probePoint[axis])**2,0);
        if(dist<best){best=dist;inside=candidate;}
      }
      if(inside){probePoint=inside;located=lookupCoordinate(volume,probePoint);}
    }
    const hitId=located?.id??id??null;
    const hitIds=located?.ids?.length?located.ids:(id?[id]:[]);
    coordinateFocus={point:probePoint,id:hitId,ids:hitIds,candidates:locationCandidates(volume,probePoint,{hitId})};
    rawPickWorld=[...probePoint];nearbyCandidates=coordinateFocus.candidates;
    compareAtPoint(probePoint,true);
    renderCoordinateProfile(true);
    selectRegion(hitId,probePoint,true);
    scene?.setCoordinateMarker(probePoint,hitId);
    syncLensUI();setPickerMode('position');setSidebar(false);return;
  }
  clearCoordinate();
  if(mode==='surface'){
    if(!nativeSession||!Array.isArray(point))return;
    playRegionSound(id);
    rawPickWorld=[...point];nearbyCandidates=nativePositionCandidates(id);selectRegion(id,point,reveal);setPickerMode('position');setSidebar(false);return;
  }
  if(!volume||!Array.isArray(point))return;
  playRegionSound(id);
  rawPickWorld=[...point];nearbyCandidates=locationCandidates(volume,rawPickWorld,{hitId:id});
  compareAtPoint(point);
  selectRegion(id,point,reveal||Boolean(crossAtlas));setPickerMode('position');setSidebar(false);
}
function openPositionCandidates(){
  if(mode==='surface'){
    if(!rawPickWorld&&selected!==null){rawPickWorld=[...nativeSession.dataset.regions.find(r=>r.id===selected).anchor];nearbyCandidates=nativePositionCandidates(selected);}
    setPickerMode('position');setSidebar(true);return;
  }
  if(!volume)return;
  if(!rawPickWorld&&selected!==null){rawPickWorld=[...slices.world];nearbyCandidates=locationCandidates(volume,rawPickWorld,{hitId:selected});}
  setPickerMode('position');setSidebar(true);
}

const formatPoint=point=>point.map(n=>Number(n.toFixed(1))).join(', ');
function coordinateVolume(){
  if(!volume)return null;
  const source=mode==='volume'?state.source:volumeSession?.source;
  if(source==='demo'||source==='atlas')return volume;
  return source==='user'&&volume.hasDeclaredCoordinates&&customAnalysis.context(volume).analysisSpace==='MNI152'?volume:null;
}

function updateCoordinateInput(parsed){
  const query=parsed.kind!=='name', allowed=query&&Boolean(coordinateVolume());
  $('hemisphere').hidden=query;
  $('locateCoordinate').hidden=!query;
  $('locateCoordinate').disabled=!allowed||parsed.kind!=='coordinate';
  $('locateCoordinate').textContent=mode==='surface'?'切到体素并定位':'定位';
  $('search').setAttribute('aria-invalid',String(parsed.kind==='invalid'));
  $('coordinateHint').textContent=parsed.kind==='invalid'?'请用逗号或空格分隔三个数值，单位为 MNI152 mm。'
    :!query?'坐标采用 MNI152 mm，例如 −42, 18, 24。'
    :allowed?`${formatPoint(parsed.point)} mm · MNI152`
    :'请先打开带空间坐标的 MNI152 体素图谱。导入时可声明已配准的空间。';
}

function locateFromSearch(){
  const parsed=parseCoordinateQuery($('search').value), target=coordinateVolume();
  if(parsed.kind!=='coordinate'||!target)return;
  const located=lookupCoordinate(target,parsed.point);
  if(!located){
    $('coordinateHint').textContent='该坐标超出当前图谱范围。请核对 MNI152 mm 数值。';
    $('search').setAttribute('aria-invalid','true');
    return;
  }
  if(mode==='surface')showVolume();
  activeLens='probe';
  sound.playPointProbe({hemisphere:located.point[0]<0?'left':located.point[0]>0?'right':null});
  coordinateFocus=located;rawPickWorld=[...located.point];nearbyCandidates=located.candidates;
  compareAtPoint(located.point,true);
  renderCoordinateProfile(true);
  selectRegion(located.id,located.point,true);
  scene?.setCoordinateMarker(located.point,located.id);scene?.revealCoordinate();
  syncLensUI();setPickerMode('position');setSidebar(false);inspector.focusCard();
}

function renderCoordinateProfile(open=false){
  $('coordinateProfile').hidden=!coordinateFocus;
  inspector.setCoordinate(Boolean(coordinateFocus||crossAtlas),{reveal:open});
  updateSelectedSwatch();syncLensUI();
  if(!coordinateFocus)return;
  const focus=coordinateFocus, nearby=focus.candidates.filter(candidate=>candidate.relation==='nearby'||candidate.relation==='surface-neighbor');
  $('coordinateHeadingTitle').textContent=focus.surface||mode==='surface'?'模板表面坐标落点':'MNI152 坐标落点';
  $('coordinatePoint').textContent=formatPoint(focus.point)+' mm';
  $('coordinateHit').textContent=focus.id===null?'该点未命中图谱标签。':`命中 ${focus.ids.map(displayName).join('、')}`;
  $('coordinateNearbyLabel').textContent=nearby.length?`局部邻近候选（${nearby.length}）`:'局部没有其他候选';
  if(open)$('coordinateNearby').open=nearby.length>0&&!crossAtlas;
  const fragment=document.createDocumentFragment();
  for(const candidate of nearby){
    const button=document.createElement('button');button.type='button';button.className='coordinate-candidate';
    const name=document.createElement('span'),distance=document.createElement('span');
    name.textContent=displayName(candidate.id);distance.textContent=Number.isFinite(candidate.distanceMM)?candidate.distanceMM.toFixed(1)+' mm':'相邻';
    button.append(name,distance);
    button.onclick=()=>{
      clearCoordinate();
      playRegionSound(candidate.id);
      selectRegion(candidate.id,candidate.point,true);
      inspector.focusCard();
    };
    fragment.append(button);
  }
  $('coordinateCandidates').replaceChildren(fragment);
}

function clearCoordinate(){
  if(crossAtlas){crossAtlas=null;renderCrossAtlas();inspector.setCoordinate(Boolean(coordinateFocus));}
  if(!coordinateFocus){syncLensUI();return;}
  coordinateFocus=null;rawPickWorld=null;nearbyCandidates=[];
  scene?.setCoordinateMarker(null);renderCoordinateProfile();syncLensUI();
}

function renderCrossAtlas(){
  const section=$('crossAtlasProfile'),list=$('crossAtlasRows');
  section.hidden=!crossAtlas;
  list.replaceChildren();
  if(!crossAtlas)return;
  const coordinate=crossAtlas.point.map(n=>Number(n.toFixed(2))).join(', ');
  $('crossAtlasPoint').textContent=coordinateFocus?crossAtlas.space:`${coordinate} mm · ${crossAtlas.space}`;
  if(!crossAtlas.rows){list.textContent='正在查找该点…';return;}
  for(const row of crossAtlas.rows){
    const item=document.createElement('div'),name=document.createElement('dt'),hit=document.createElement('dd');
    name.textContent=`${row.entry.title} · ${row.entry.version}`;
    hit.textContent=row.unavailable?'图谱暂时无法读取':!row.inside?'该点超出图谱范围':row.ids.length
      ?row.ids.map(id=>regionName(row.labels.get(id),id,language)).join('、'):'该点无标签';
    item.append(name,hit);list.append(item);
  }
}

function compareAtPoint(point,open=false){
  const space=volume?.atlasEntry?.space;
  if(!atlasLibrary||mode!=='volume'||!space||!atlasLibrary.entries.some(entry=>entry.id!==volume.atlasEntry.id&&entry.space===space))return;
  const query={point:[...point],space,rows:null};
  crossAtlas=query;renderCrossAtlas();$('crossAtlasProfile').open=open;inspector.setCoordinate(true);
  atlasLibrary.compare(point,space).then(rows=>{if(crossAtlas===query){query.rows=rows;renderCrossAtlas();}});
}

function renderList(){
  if(pickerMode==='function'){candidateIds=[];functionExplorer.renderPicker();return;}
  const query=$('search').value.trim(), parsed=parseCoordinateQuery(query);
  if(pickerMode==='search'){
    updateCoordinateInput(parsed);
    if(parsed.kind!=='name'){
      candidateIds=[];$('regionList').replaceChildren();$('listCount').textContent='';
      return;
    }
  }
  if(!activeRegions().length)return;
  const rows=pickerMode==='search'?searchRegionCatalog(catalog,query,{hemisphere:$('hemisphere').value,limit:mode==='surface'?4096:512}):nearbyCandidates.map(candidate=>({entry:catalog.find(entry=>entry.id===candidate.id),location:candidate})).filter(row=>row.entry);
  candidateIds=rows.map(row=>row.entry.id);
  const fragment=document.createDocumentFragment();
  rows.forEach(row=>{const r=row.entry,b=document.createElement('button');b.className='region-row'+(selected===r.id?' selected':'');b.dataset.id=r.id;b.setAttribute('aria-pressed',String(selected===r.id));b.style.setProperty('--region-color',colorFor(r.id));
    const dot=document.createElement('span');dot.className='swatch';const label=document.createElement('span'),name=document.createElement('span');name.className='name';name.textContent=displayName(r.id);label.append(name);
    const explanation=row.location?(row.location.relation==='hit'?'点击区域':row.location.relation==='contains'?'所在体素':row.location.relation==='surface-neighbor'?'相邻分区':'附近脑区'):
      !query?'':row.kind==='alias'?`别名：${row.matchedText}`:row.matchScope==='network'?'网络相关分区':row.matchScope==='component'?'名称片段相关':row.matchScope==='anatomical-related'?'相关解剖分区':row.kind==='fuzzy'?'近似名称':row.kind==='partial'?'名称相关':'名称匹配';
    if(explanation){const reason=document.createElement('span');reason.className='match-reason';reason.textContent=explanation;label.append(reason);}
    b.title=`${r.canonicalName} · ID ${r.id}${row.matchedText?'\n匹配词：'+row.matchedText:''}`;
    const id=document.createElement('span');id.className='id';id.textContent=r.id;b.append(dot,label,id);b.onclick=()=>{
      const point=coordinateFocus&&row.location?.relation==='contains'?coordinateFocus.point:row.location?.point;
      if(!row.location||row.location.relation!=='contains')clearCoordinate();
      if(!row.location){rawPickWorld=null;nearbyCandidates=[];}
      playRegionSound(r.id);
      const chosen=selectRegion(r.id,point,true);
      if(!row.location&&chosen)scene?.focusRegion(r.id,chosen);
      setSidebar(false);
    };fragment.append(b);
  });
  $('regionList').replaceChildren(fragment);if(!rows.length){const p=document.createElement('p');p.className='candidate-empty';p.textContent=pickerMode==='position'?'点击模型或切片，查看位置候选。':'当前图谱没有匹配项。可更换名称，或导入相应图谱和名称表。';$('regionList').append(p);}
  $('listCount').textContent=pickerMode==='position'?`${rows.length} 个位置候选`:`${rows.length} 个${query?'匹配候选':'可选脑区'}`;
}
function closestVoxel(region){
  if(region.anchor)return region.anchor;
  const d=volume.dims,b=region.bounds,c=region.center,data=regionLabelData(volume,region.id);let best=Infinity,result=c;
  for(let z=b[2];z<=b[5];z++)for(let y=b[1];y<=b[4];y++)for(let x=b[0];x<=b[3];x++)if(data[x+d[0]*(y+d[1]*z)]===region.id){const dist=(x-c[0])**2+(y-c[1])**2+(z-c[2])**2;if(dist<best){best=dist;result=[x,y,z];}}
  region.anchor=result;return result;
}
function selectRegion(id,point,reveal=false){
  if(mode==='surface')return selectNativeRegion(id,point,reveal);
  if(!volume)return;
  if(id!==null&&id!==undefined)hoveredPreviewId=null;
  const r=volume.regions.find(r=>r.id===id);if(r)hemisphereControls.ensureVisible(inferHemisphere(labels.get(id)));selected=r?id:null;scene?.select(selected);
  if(r){
    if(point&&slices.sample(point,id)!==id){
      const ijk=worldToVoxel(volume,point).map(Math.round),d=volume.dims,data=regionLabelData(volume,id);let best=Infinity,inside;
      for(let z=ijk[2]-2;z<=ijk[2]+2;z++)for(let y=ijk[1]-2;y<=ijk[1]+2;y++)for(let x=ijk[0]-2;x<=ijk[0]+2;x++){
        if(x<0||y<0||z<0||x>=d[0]||y>=d[1]||z>=d[2]||data[x+d[0]*(y+d[1]*z)]!==id)continue;
        const candidate=voxelToWorld(volume,[x,y,z]),dist=candidate.reduce((sum,n,axis)=>sum+(n-point[axis])**2,0);if(dist<best){best=dist;inside=candidate;}
      }
      point=inside||voxelToWorld(volume,closestVoxel(r));
    }
    point=point||voxelToWorld(volume,closestVoxel(r));$('selectedId').textContent=`ID ${id}`;$('selectedName').textContent=displayName(id);$('detailName').textContent=displayName(id);$('detailId').textContent=id;$('selectionHint').textContent=labels.has(id)?`图谱原始名称：${nameFor(id)}`:'此标签没有匹配名称，可导入名称表。';$('detailAliases').textContent=[...new Set([labels.get(id)?.nameZh,labels.get(id)?.nameEn,...(labels.get(id)?.aliases||[])].filter(Boolean))].join(' · ')||'未提供其他名称';$('voxelCount').textContent=r.count.toLocaleString('zh-CN');$('regionVolume').textContent=(r.count*volume.voxelVolume).toLocaleString('zh-CN',{maximumFractionDigits:1});$('worldCoord').textContent=point.map(n=>n.toFixed(1)).join(', ');
  }else{$('selectedId').textContent='未选择';$('selectedName').textContent=language==='zh'?'选择一个脑区':'Select a region';$('detailName').textContent='—';$('detailId').textContent='—';$('selectionHint').textContent='—';for(const key of ['voxelCount','regionVolume','worldCoord'])$(key).textContent='—';$('selectedColor').style.background='var(--control)';}
  $('clearSelection').disabled=!r;$('regionDetails').disabled=!r;$('relatedRegions').disabled=!r;
  slices.select(selected,point);$('exportMesh').disabled=!r||!canExport(id)||smoothingBusy;
  document.querySelectorAll('.region-row').forEach(b=>{const active=Number(b.dataset.id)===selected;b.classList.toggle('selected',active);b.setAttribute('aria-pressed',String(active));});
  updateSelectedSwatch();syncLensUI();inspector.select(selected,{reveal});analysisUI.refresh();functionExplorer.renderResults();
  return point;
}
function updateLabels(){
  const regions=activeRegions();if(!regions.length)return;
  catalog=buildRegionCatalog(regions,labels,{atlasName:activeName()});
  if(mode==='volume')scene?.setRegionHemispheres(new Map(regions.map(r=>[r.id,inferHemisphere(labels.get(r.id))]).filter(([,side])=>side)));
  hemisphereControls.refresh();
  if(mode==='surface'){scene?.nativeLayer?.setRegionColors(regions.map(r=>[r.id,colorFor(r.id)]));if(scene)scene.needsRender=true;}else regions.forEach(r=>scene?.setRegionColor(r.id,colorFor(r.id)));if(mode==='volume')slices.render();
  const matched=regions.filter(r=>labels.has(r.id)).length,extra=[...labels.keys()].filter(id=>id!==0&&!regions.some(r=>r.id===id)).length;
  $('labelMatch').textContent=`${matched}/${regions.length}`;
  if(selected!==null)selectRegion(selected,mode==='surface'?nativeSession.point:slices.world);
  analysisUI?.updateHighlightOptions();
  functionExplorer.refresh();renderList();renderCoordinateProfile();
  if(matched<regions.length||extra)toast(`名称表匹配 ${matched}/${regions.length} 个脑区${extra?`；另有 ${extra} 个编号未出现在图谱中`:''}。`);
}
function updateDepthReveal(){
  const hidden=mode!=='volume'||Boolean(scene?.surfaceVisible);
  $('depthRevealSetting').hidden=hidden;
}
function syncExplodeUI(){
  const st=scene?.explodeState||{factor:0,supported:false,reason:'no-regions'};
  const pct=Math.round((st.factor||0)*100);
  const active=st.supported&&pct>0;
  const toggle=$('explodeToggle');
  if(toggle){
    toggle.hidden=!st.supported;
    toggle.classList.toggle('active',active);
    toggle.setAttribute('aria-pressed',String(active));
    toggle.title=active?`已拆解 ${pct}%（点击合拢恢复）`:'将脑区按原形态向四周拆开或合拢';
  }
  const slider=$('explodeFactor'),val=$('explodeFactorValue'),openBtn=$('explodeOpenBtn'),closeBtn=$('explodeCloseBtn'),note=$('explodeNote');
  if(slider){slider.value=String(pct);slider.disabled=!st.supported;}
  if(val)val.textContent=`${pct}%`;
  if(openBtn)openBtn.disabled=!st.supported;
  if(closeBtn)closeBtn.disabled=!st.supported||pct===0;
  if(note){
    note.textContent=st.supported
      ?'按全脑原形态均匀拉开各脑区间距，便于看清深部结构与相邻边界；原始坐标与统计不变。'
      :st.reason==='native-surface'?'表面模式为连续皮层网格，暂不支持按脑区拆解；请切回体素模式。':'外部曲面为整体网格，请切回脑区外壳以使用拆解视图。';
  }
}
function applyExplode(factor,{animate=false,playSound=false}={}){
  if(!scene)return;
  const prev=scene.explodeState.factor>0;
  scene.setExplode(factor,{animate});
  const next=scene.explodeState.factor>0;
  syncExplodeUI();
  if(playSound&&prev!==next)sound.playDrawerToggle(next);
}
function surfaceMode(enabled){if(mode!=='volume')return;hasSurface=hasSurface||Boolean(scene?.surface);scene?.setSurfaceVisible(enabled);$('roiTab').classList.toggle('active',!enabled);$('surfaceTab').classList.toggle('active',enabled);$('roiTab').setAttribute('aria-pressed',String(!enabled));$('surfaceTab').setAttribute('aria-pressed',String(enabled));$('smoothing').disabled=enabled;$('smoothingHint').textContent=enabled?'当前显示已载入的皮层表面，平滑设置仅用于脑区外壳。':'调整三维外观，体素与体积统计保持原始值。';updateDepthReveal();updateSmoothingStatus();updateSmoothVoxUI();updateMeshRetentionUI();hemisphereControls.refresh();syncExplodeUI();}
function stopWorker(){if(worker){worker.terminate();worker=null;}ready=false;smoothingRequest++;smoothingBusy=false;$('loading').hidden=true;$('smoothing').disabled=Boolean(scene?.surfaceVisible);updateSmoothVoxUI();updateMeshRetentionUI();$('cancelBuild').disabled=false;}
function buildVolumeMeshes(v,{preserveState=false}={}){
  if(!scene||!v)return;
  stopWorker();
  if(preserveState)scene.resetRegionMeshes();
  state.generated=0;state.total=v.regions.length;
  scene.options.smoothVox=smoothVox;
  const prefix=smoothVox>0?`体素平滑 ${smoothVox} vox · 生成脑区网格`:'生成脑区网格';
  $('loading').hidden=false;$('smoothing').disabled=true;$('meshRetention').disabled=true;if($('smoothVox'))$('smoothVox').disabled=true;$('exportMesh').disabled=true;
  $('progress').value=0;$('loadingText').textContent=`${prefix} 0 / ${v.regions.length}`;
  const blob=new Blob([__WORKER_SOURCE__],{type:'text/javascript'}),url=URL.createObjectURL(blob);worker=new Worker(url);URL.revokeObjectURL(url);
  const currentWorker=worker,buildSmoothVox=smoothVox;
  worker.onmessage=async({data:m})=>{
    if(worker!==currentWorker)return;
    if(m.type==='mesh'){scene.addRegion(m,colorFor(m.id));if(selected===m.id)$('exportMesh').disabled=false;}
    if(m.type==='progress'){state.generated=m.done;$('loadingText').textContent=`${prefix} ${m.done} / ${m.total}`;$('meshStatus').textContent=`${m.done} / ${m.total} 个脑区`;$('progress').value=m.done/m.total*100;}
    if(m.type==='done'){
      worker.terminate();worker=null;$('cancelBuild').disabled=true;$('loadingText').textContent='正在平滑脑区';
      const smoothed=await applySmoothingLevel();
      if(volume!==v||smoothVox!==buildSmoothVox)return;
      ready=Boolean(smoothed);$('loading').hidden=true;$('cancelBuild').disabled=false;$('smoothing').disabled=Boolean(scene?.surfaceVisible);updateSmoothVoxUI();updateMeshRetentionUI();
      $('exportMesh').disabled=selected===null||!canExport(selected);
      $('meshStatus').textContent=`${v.regions.length} 个脑区${ready?'':' · 平滑未完成'}`;document.body.dataset.ready=ready?'true':'partial';
    }
    if(m.type==='error'){stopWorker();$('meshStatus').textContent=`生成中断 · ${state.generated}/${state.total}`;toast(m.message);$('notice').textContent=m.message+' 已完成的脑区网格仍可查看，切片保留完整图谱。';document.body.dataset.ready='partial';}
  };
  worker.onerror=e=>{stopWorker();toast(`网格生成失败：${e.message}`);};document.body.dataset.ready='building';
  const {dims,data,dataByRegion,affine,regions}=v;
  worker.postMessage({type:'build',volume:{dims,data,dataByRegion,affine,regions},smoothVox:buildSmoothVox});
}
async function loadVolume(v,newLabels,source='user'){
  clearHoverPreview();
  clearCoordinate();
  customAnalysis?.reset();
  mode='volume';scene?.setNativeVisible(false);
  stopWorker();volume=v;labels=newLabels||new Map();selected=null;hasSurface=false;state.source=source;state.generated=0;state.total=v.regions.length;
  updateModeUI();
  // Capture the frozen demo's original keys before users replace its name table.
  v.analysisNames=source==='demo'||source==='atlas'?new Map([...labels].map(([id,label])=>[id,label.name])):null;
  rawPickWorld=null;nearbyCandidates=[];pickerMode='search';
  scene?.clearRegions();scene?.setVolume(v);scene?.setOptions({clip:1});$('clip').value=100;surfaceMode(false);slices.setVolume(v);$('search').value='';$('hemisphere').value='all';
  updateLabels();selectRegion(null);setPickerMode('search');
  refreshDatasetInfo();
  if(!scene){toast('三维视图无法启动，体素切片仍可使用。');return;}
  buildVolumeMeshes(v,{preserveState:false});
}

async function loadCatalogAtlas(id){
  const token=++loadToken;
  if(!volume){$('loadingText').textContent='正在读取图谱';$('cancelBuild').disabled=true;$('loading').hidden=false;}
  try{
    const resource=await atlasLibrary.getVolume(id);
    if(token!==loadToken)return;
    const v={...resource.volume,atlasEntry:resource.entry,originalFiles:resource.originalFiles,atlasPending:true};
    await loadVolume(v,resource.labels,id===SCHAEFER_ATLAS?'demo':'atlas');
    try{v.atlasResults=await atlasLibrary.getResults(id);}
    catch(error){if(volume===v&&mode==='volume')toast(`图谱已显示，预计算结果读取失败：${error.message}`);}
    v.atlasPending=false;
    if(volume===v&&mode==='volume'){analysisUI.updateHighlightOptions();functionExplorer.refresh();analysisUI.refresh();renderList();}
  }catch(error){
    if(token!==loadToken)return;
    if(!volume)$('loading').hidden=true;
    $('atlasChoice').value=volume?.atlasEntry?.id||'';
    toast(`图谱读取失败：${error.message}`);
  }
}

async function loadDemo(){
  if(atlasLibrary)return loadCatalogAtlas(SCHAEFER_ATLAS);
  if(__ATLAS_CATALOG__.length){toast('多图谱版请通过本地服务器打开。');return;}
  const token=++loadToken;
  try{
    const bytes=Uint8Array.from(atob(__DEMO_NIFTI__),c=>c.charCodeAt(0));
    const v=await parseNifti(bytes.buffer,'Schaefer 2018 · 100 分区 · MNI152 · 2 mm');
    v.warnings.push('内置演示仅覆盖大脑皮层，不含小脑和皮层下区域。');
    if(token===loadToken)await loadVolume(v,parseLabels(__DEMO_LABELS__),'demo');
  }catch(error){
    toast(`演示数据读取失败：${error.message}`);
    if(token===loadToken){const v=makeSyntheticAtlas();await loadVolume(v,v.labels,'synthetic');}
  }
}

function hidePopovers(){for(const id of ['displaySettings','exportMenu','networkFilterPopover'])if($(id)?.matches(':popover-open'))$(id).hidePopover();}
function openDialog(id){clearHoverPreview();hidePopovers();setSidebar(false);if(id==='regionDialog')analysisUI.renderDetails();for(const dialog of document.querySelectorAll('dialog[open]'))if(dialog.id!==id)dialog.close();$(id).showModal();}
function setSidebar(open){
  if(open){clearHoverPreview();hidePopovers();}
  const wasOpen=$('sidebar').classList.contains('open');$('sidebar').classList.toggle('open',open);$('sidebarBackdrop').hidden=!open;$('mobileList').setAttribute('aria-expanded',String(open));document.body.style.overflow=open?'hidden':'';
  if(open){$('sidebar').setAttribute('role','dialog');$('sidebar').setAttribute('aria-modal','true');$(pickerMode==='search'?'search':pickerMode==='function'?'functionSearch':'positionMode').focus();}else{$('sidebar').removeAttribute('role');$('sidebar').removeAttribute('aria-modal');if(wasOpen)$('mobileList').focus();}
}
function openFunctionPicker(){setPickerMode('function');setSidebar(true);}
for(const [id,anchorId,preferAbove] of [['displaySettings','settingsButton',false],['exportMenu','exportButton',false],['networkFilterPopover','networkFilterBtn',true]]){
  const popover=$(id),anchor=$(anchorId);if(!popover||!anchor)continue;
  anchor.setAttribute('aria-expanded','false');
  const position=()=>{const r=anchor.getBoundingClientRect(),bounds=popover.getBoundingClientRect();popover.style.left=`${Math.max(12,Math.min(r.right-bounds.width,innerWidth-bounds.width-12))}px`;const top=preferAbove?r.top-bounds.height-8:r.bottom+8;popover.style.top=`${Math.max(12,Math.min(top,innerHeight-bounds.height-12))}px`;};
  popover.addEventListener('toggle',e=>{anchor.setAttribute('aria-expanded',String(e.newState==='open'));if(e.newState==='open'){clearHoverPreview();position();}});window.addEventListener('resize',()=>{if(popover.matches(':popover-open'))position();});
  // Expanding settings must keep the whole panel inside a short viewport.
  new ResizeObserver(()=>{if(popover.matches(':popover-open'))position();}).observe(popover);
}
function updateSmoothingStatus(){const levels=['原始外壳','轻度平滑','中等平滑','较强平滑'];$('smoothingStatus').textContent=mode==='surface'?'标准表面':scene?.surfaceVisible?'皮层表面':smoothingBusy?'正在处理几何…':levels[Number($('smoothing').value)];}
function updateSmoothVoxUI(){
  const input=$('smoothVox'),val=$('smoothVoxValue'),setting=$('smoothVoxSetting'),hint=$('smoothVoxHint');
  if(!input)return;
  const hidden=mode!=='volume'||Boolean(scene?.surfaceVisible);
  if(setting)setting.hidden=hidden;
  if(hint)hint.hidden=hidden;
  input.disabled=hidden||smoothingBusy||Boolean(worker);
  input.value=String(smoothVox);
  if(val)val.textContent=smoothVox>0?`${smoothVox} vox`:'关闭';
}
function updateMeshRetentionUI(){
  const hidden=mode!=='volume'||Boolean(scene?.surfaceVisible);
  $('meshRetentionSetting').hidden=hidden;$('meshRetentionStats').hidden=hidden;
  $('meshRetention').disabled=hidden||smoothingBusy||Boolean(worker);
  if(hidden)return;
  const stats=scene?.meshStats;
  if(smoothingBusy){
    $('meshRetentionStats').textContent='正在重算网格几何（保持跨脑区边界无缝）…';
  }else if(stats&&stats.originalTriangles>0){
    const pct=Math.round(stats.simplifiedTriangles/stats.originalTriangles*100);
    $('meshRetentionStats').textContent=stats.simplifiedTriangles<stats.originalTriangles
      ?`当前 ${stats.simplifiedTriangles.toLocaleString('zh-CN')} / ${stats.originalTriangles.toLocaleString('zh-CN')} 个三角面（保留 ${pct}% · 共同边界无缝；体素与统计不变）。`
      :`完整网格 ${stats.originalTriangles.toLocaleString('zh-CN')} 个三角面（参考 nii2mesh QEM 简化，不改变体素与统计）。`;
  }else{
    $('meshRetentionStats').textContent='参考 nii2mesh 边折叠简化（QEM），跨脑区共同边界保持无缝；不改变体素与统计。';
  }
}
async function applySmoothingLevel(){
  if(mode!=='volume')return false;
  const request=++smoothingRequest,level=Number($('smoothing').value),retention=Number($('meshRetention').value);
  smoothingBusy=true;updateSmoothingStatus();updateSmoothVoxUI();updateMeshRetentionUI();$('exportMesh').disabled=true;
  try{
    if(scene)scene.options.meshRetention=retention;
    return await scene?.setSmoothing(level);
  }catch(e){toast(`网格处理失败：${e.message}`);return false;}
  finally{
    if(request===smoothingRequest){
      smoothingBusy=false;updateSmoothingStatus();updateSmoothVoxUI();updateMeshRetentionUI();
      $('exportMesh').disabled=selected===null||!canExport(selected);
    }
  }
}
$('smoothing').onchange=applySmoothingLevel;
$('meshRetention').onchange=applySmoothingLevel;
if($('smoothVox')){
  $('smoothVox').oninput=()=>{
    const preview=normalizeSmoothVox($('smoothVox').value);
    if($('smoothVoxValue'))$('smoothVoxValue').textContent=preview>0?`${preview} vox`:'关闭';
  };
  $('smoothVox').onchange=()=>{
    const next=normalizeSmoothVox($('smoothVox').value);
    if(next===smoothVox){updateSmoothVoxUI();return;}
    smoothVox=next;
    updateSmoothVoxUI();
    if(mode==='volume'&&volume&&scene&&!scene.surfaceVisible)buildVolumeMeshes(volume,{preserveState:true});
  };
}
updateSmoothVoxUI();
syncSoundToggle();
$('soundToggle').onclick=()=>{sound.toggle();syncSoundToggle();};
for(const [lens,btnId] of Object.entries(LENS_BUTTONS)){
  $(btnId).onclick=()=>{
    if(lens==='function'&&activeLens==='function'&&!functionExplorer?.active){openFunctionPicker();return;}
    setLens(lens);
  };
}
$('probeSwitchToRegion').onclick=()=>{
  const keepId=selected;
  clearCoordinate();setLens('region',{silent:true});
  if(keepId!==null){playRegionSound(keepId);selectRegion(keepId,undefined,true);}
};
syncLensUI();
document.querySelectorAll('[data-language]').forEach(button=>button.onclick=()=>{language=button.dataset.language;document.querySelectorAll('[data-language]').forEach(b=>{b.classList.toggle('active',b===button);b.setAttribute('aria-pressed',String(b===button));});renderList();selectRegion(selected,mode==='surface'?nativeSession.point:slices.volume?slices.world:undefined);analysisUI.languageChanged();renderCoordinateProfile();renderCrossAtlas();if(hoveredPreviewId!==null)handleHoverPreview(hoveredPreviewId);});
feedbackDialog=initFeedbackDialog({document,window,onToast:toast,getContext:()=>({
  mode,
  atlasName:activeName()||(mode==='volume'?volume?.atlasEntry?.title:'—'),
  lens:activeLens,
  selectedRegion:selected!==null?`${displayName(selected)} (ID ${selected})`:'未选择',
  coordinate:coordinateFocus?`${formatPoint(coordinateFocus.point)} mm`:'无',
  language,
  viewport:`${window.innerWidth} × ${window.innerHeight}`,
  pageUrl:location.protocol==='file:'?'离线本地文件':location.href,
})});
const openFeedback=()=>{clearHoverPreview();hidePopovers();setSidebar(false);for(const dialog of document.querySelectorAll('dialog[open]'))if(dialog.id!=='feedbackDialog')dialog.close();feedbackDialog?.open();};
if($('feedbackButton'))$('feedbackButton').onclick=openFeedback;
if($('helpFeedbackButton'))$('helpFeedbackButton').onclick=openFeedback;
const visitCounter=initVisitCounter({document,window});
$('importButton').onclick=()=>openDialog(mode==='surface'?'nativeImportDialog':'importDialog');$('helpButton').onclick=()=>openDialog('helpDialog');$('infoButton').onclick=$('moreInfo').onclick=()=>openDialog('infoDialog');$('regionDetails').onclick=()=>openDialog('regionDialog');$('labelsButton').onclick=()=>{setSidebar(false);$('labelOnlyFile').click();};$('mobileList').onclick=()=>{if($('sidebar').classList.contains('open'))setSidebar(false);else{setPickerMode('search');setSidebar(true);}};$('closeList').onclick=$('sidebarBackdrop').onclick=()=>setSidebar(false);
$('searchMode').onclick=()=>{setPickerMode('search');$('search').focus();};$('positionMode').onclick=openPositionCandidates;$('relatedRegions').onclick=openPositionCandidates;$('matchingInfo').onclick=()=>openDialog('matchingDialog');
$('functionMode').onclick=$('changeFunction').onclick=openFunctionPicker;
$('functionSearch').oninput=renderList;
$('exitFunctionHeatmap').onclick=()=>{functionExplorer.clear();$('lensRegion')?.focus();};
$('nameSearchControls').onsubmit=event=>{event.preventDefault();locateFromSearch();};
$('clearCoordinate').onclick=()=>{clearCoordinate();if(pickerMode==='position')setPickerMode('position');};
$('search').oninput=renderList;$('hemisphere').onchange=renderList;$('clearSelection').onclick=clearSelectionAndFocus;$('demoButton').onclick=()=>{$('importDialog').close();loadDemo();};
$('cancelBuild').onclick=()=>{stopWorker();$('meshStatus').textContent=`已停止 · ${state.generated}/${state.total}`;$('notice').textContent='网格生成已停止。切片仍使用完整图谱，可重新导入或载入演示后继续。';document.body.dataset.ready='partial';applySmoothingLevel();};
$('loadFiles').onclick=async()=>{
  const button=$('loadFiles'),file=$('atlasFile').files[0],labelFile=$('labelsFile').files[0];$('importError').hidden=true;
  if(!file){errorAt('importError',new Error('请先选择一个 .nii 或 .nii.gz 图谱文件。'));return;}
  const token=++loadToken;button.disabled=true;button.textContent='正在读取文件…';
  try{if(file.size>256*1024*1024)throw Error('文件超过 256 MiB。');const newLabels=labelFile?parseLabels(await labelFile.text()):new Map();const bytes=new Uint8Array(await file.arrayBuffer()),v=await parseNifti(bytes,file.name);if(token!==loadToken)return;await loadVolume(v,newLabels);customAnalysis.attach({volume:v,bytes,name:file.name,space:$('atlasSpace').value});$('importDialog').close();}catch(e){errorAt('importError',e);}finally{button.disabled=false;button.textContent='载入并生成模型';}
};
$('analysisButton').onclick=()=>{renderCustomAnalysis();openDialog('customAnalysisDialog');};
$('cancelCustomAnalysis').onclick=()=>customAnalysis.cancel();
$('retryCustomAnalysis').onclick=()=>customAnalysis.retry($('customAnalysisSpace').value);
$('customAnalysisSpace').onchange=()=>customAnalysis.retry($('customAnalysisSpace').value);
$('saveAnalysisBundle').onclick=$('exportAnalysisBundle').onclick=saveCustomAnalysis;
$('loadAnalysisBundle').onclick=async()=>{
  const file=$('analysisBundleFile').files[0],button=$('loadAnalysisBundle');$('importError').hidden=true;
  if(!file){errorAt('importError',Error('请先选择一个.brainatlas.zip保存包。'));return;}
  const token=++loadToken;button.disabled=true;button.textContent='正在校验保存包…';
  try{if(file.size>320*1024*1024)throw Error('保存包超过320 MiB。');const bundle=await readAnalysisBundle(new Uint8Array(await file.arrayBuffer()));if(token!==loadToken)return;await loadVolume(bundle.volume,bundle.labelsCSV.trim()?parseLabels(bundle.labelsCSV):new Map());customAnalysis.attach({...bundle,space:'MNI152'});$('importDialog').close();toast('已载入保存包，功能关联与网络覆盖无需重新计算。');}
  catch(error){errorAt('importError',error);}finally{button.disabled=false;button.textContent='载入保存包';}
};
$('labelOnlyFile').onchange=async e=>{try{const f=e.target.files[0];if(f){const table=parseLabels(await f.text());if(mode==='surface'){for(const [id,label] of table)if(labels.has(id))table.set(id,{...label,hemisphere:labels.get(id).hemisphere});nativeSession.labels=table;}labels=table;updateLabels();toast('名称表已更新。');}}catch(err){toast(err.message);}finally{e.target.value='';}};
$('roiTab').onclick=()=>{surfaceMode(false);hidePopovers();};$('surfaceTab').onclick=()=>{if(hasSurface){surfaceMode(true);hidePopovers();}else openDialog('surfaceDialog');};$('replaceSurface').onclick=()=>openDialog('surfaceDialog');
$('useBuiltinSurface').onclick=()=>{ $('surfaceDialog').close(); if(!surfaceAssets.manifest.templates.some(t=>t.id===$('nativeTemplate').value))$('nativeTemplate').value=surfaceAssets.manifest.demo.templateId; loadNativeDemo(); };
$('loadSurface').onclick=async()=>{
  const file=$('surfaceFile').files[0];$('surfaceError').hidden=true;
  if(!file){errorAt('surfaceError',new Error('请先选择一个表面网格文件。'));return;}
  if(!scene||!volume){errorAt('surfaceError',new Error('请先载入图谱并启动三维视图。'));return;}
  const button=$('loadSurface');button.disabled=true;button.textContent='正在映射标签…';
  try{if(file.size>128*1024*1024)throw Error('表面文件超过 128 MiB，请先减少三角形数量。');await new Promise(r=>setTimeout(r,40));const stats=await scene.setSurface(file,volume);hasSurface=true;surfaceMode(true);$('surfaceNote').textContent=`模板：${file.name}；${(stats.coverage*100).toFixed(1)}% 的三角面采样到标签。灰色区域未匹配。`;$('surfaceDialog').close();}catch(e){errorAt('surfaceError',e);}finally{button.disabled=false;button.textContent='载入并映射标签';}
};
['opacity','isolate','wireframe','clip'].forEach(id=>$(id).oninput=()=>{$('opacityValue').textContent=$('opacity').value+'%';scene?.setOptions({opacity:$('opacity').value/100,isolate:$('isolate').checked,wireframe:$('wireframe').checked,clip:$('clip').value/100});});
$('depthOpacity').oninput=()=>{const pct=Number($('depthOpacity').value);$('depthOpacityValue').textContent=`${pct}%`;scene?.setOptions({depthOpacity:pct/100});};
if($('explodeFactor'))$('explodeFactor').oninput=()=>applyExplode(Number($('explodeFactor').value)/100,{animate:false});
if($('explodeOpenBtn'))$('explodeOpenBtn').onclick=()=>applyExplode(EXPLODE_PRESET,{animate:true,playSound:true});
if($('explodeCloseBtn'))$('explodeCloseBtn').onclick=()=>applyExplode(0,{animate:true,playSound:true});
if($('explodeToggle'))$('explodeToggle').onclick=()=>applyExplode((scene?.explodeState.factor||0)>0?0:EXPLODE_PRESET,{animate:true,playSound:true});
syncExplodeUI();
$('flipFaces').onchange=()=>scene?.setFaceOrientation($('flipFaces').checked);
$('colorStyle').onchange=()=>{
  baseColorStyle=normalizeColorStyle($('colorStyle').value);
  if(functionExplorer.active)functionExplorer.clear();
  else scene?.setOptions({colorStyle:baseColorStyle});
};
$('depthReveal').onchange=()=>scene?.setOptions({depthReveal:$('depthReveal').checked});
$('resetView').onclick=()=>scene?.resetView();
$('screenshot').onclick=()=>{if(scene)download(scene.screenshot(),'3D_brain.png');hidePopovers();};$('exportMesh').onclick=()=>{const obj=scene?.exportSelected();if(obj)download(obj,`region_${selected}.obj`);hidePopovers();};$('exportLabels').onclick=()=>{if(activeRegions().length)download(labelsCSV(),'brain_labels.csv','text/csv;charset=utf-8');hidePopovers();};$('downloadAtlas').onclick=()=>{
  if(mode==='surface'){
    const files=nativeSession.dataset.sourceFiles;if(files.length===1)download(files[0].bytes,files[0].name,'application/octet-stream');
    else if(files.length)download(zipSync(Object.fromEntries(files.map(file=>[file.name,file.bytes]))),'surface_labels.zip','application/zip');
  }else if(volume?.originalFiles)download(zipSync(volume.originalFiles,{level:0}),`${volume.atlasEntry.id}.zip`,'application/zip');
  else if(volume)download(encodeNifti(volume),'brain_atlas.nii','application/octet-stream');hidePopovers();
};$('sampleLabels').onclick=()=>download('\uFEFFid,name,name_zh,name_en,color,aliases\n1,Region_1,左侧脑区,Left region,#749e94,左侧区域|left area\n2,Region_2,右侧脑区,Right region,#9b8a78,右侧区域|right area\n','labels_example.csv','text/csv;charset=utf-8');
for(const template of surfaceAssets.manifest.templates){const option=document.createElement('option');option.value=template.id;option.textContent=template.name;$('nativeTemplate').append(option);}
{const option=document.createElement('option');option.value='custom';option.textContent='自带表面 · .surf.gii';$('nativeTemplate').append(option);}
$('nativeTemplate').onchange=()=>{$('nativeCustomGeometry').hidden=$('nativeTemplate').value!=='custom';};
$('nativeLabels').onchange=previewNativeFiles;$('loadNativeFiles').onclick=importNativeFiles;$('nativeDemo').onclick=loadNativeDemo;
$('volumeMode').onclick=showVolume;$('nativeMode').onclick=showNative;
$('nativeBoundaries').onchange=()=>scene?.setOptions({boundaries:$('nativeBoundaries').checked});
$('nativeSamples').onclick=()=>{
  const id=$('nativeTemplate').value,template=surfaceAssets.manifest.templates.find(item=>item.id===id)||surfaceAssets.manifest.templates[0],names=Object.values(template.demoLabels||{}).map(item=>item.file);
  if(template.id===surfaceAssets.manifest.demo.templateId)names.push(surfaceAssets.manifest.demo.file);
  download(zipSync(Object.fromEntries(names.map(name=>[name,surfaceAssets.bytes(name)]))),template.id+'_surface_label_examples.zip','application/zip');
};
document.addEventListener('keydown',e=>{
  const sidebarOpen=$('sidebar').classList.contains('open');
  if(e.key==='Escape'){
    if(sidebarOpen)setSidebar(false);
    else if(!document.querySelector('dialog[open],:popover-open')){
      if(inspector.state.cardOpen)inspector.dismissCard($('floatingCard').contains(document.activeElement));
      else if(inspector.state.visible)inspector.dismiss($('regionInspector').contains(document.activeElement));
    }
  }
  if(e.key==='Tab'&&sidebarOpen){const focusable=[...$('sidebar').querySelectorAll('button:not(:disabled),input,select')].filter(el=>el.getClientRects().length),first=focusable[0],last=focusable.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}}
});
// Read-only state used by browser integration tests, without storing user data.
window.brainAtlasDebug=()=>({
  id:mode==='volume'?volume?.atlasEntry?.id:null,
  pending:Boolean(volume?.atlasPending),
  comparison:crossAtlas?{point:[...crossAtlas.point],space:crossAtlas.space,rows:crossAtlas.rows?.map(({entry,inside,ids,unavailable})=>({id:entry.id,inside,ids:[...ids],unavailable}))}:null,
});
window.brainDebug={get scene(){return scene;},get state(){return {...state,mode,lens:activeLens,sound:sound.enabled,accent:accentTheme?.state,ready,selected,hoveredPreviewId,background:viewerBackground.state,hemispheres:hemisphereControls.state,explode:scene?.explodeState,visits:{...visitCounter.state},analysis:analysisUI.state,inspector:inspector.state,customAnalysis:customAnalysis.state,functions:functionExplorer.state,coordinate:coordinateFocus?{id:coordinateFocus.id,point:[...coordinateFocus.point],candidateIds:coordinateFocus.candidates.map(row=>row.id)}:null,regions:activeRegions().length,meshes:mode==='surface'?1:scene?.regions.size,surface:hasSurface,flipFaces:scene?.options.flipFaces,smoothing:scene?.options.smoothing,smoothVox,meshRetention:scene?.options.meshRetention,meshStats:scene?.meshStats,depthOpacity:scene?.options.depthOpacity,smoothingBusy,language,world:mode==='surface'?[...(nativeSession?.point||[0,0,0])]:[...slices.world],sliceSelected:mode==='surface'?null:slices.selected,pickerMode,catalogSize:catalog.length,candidateIds:[...candidateIds],rawPickWorld:rawPickWorld?[...rawPickWorld]:null,native:nativeSession?{templateId:nativeSession.dataset.template.id,sourceIds:nativeSession.dataset.regions.map(({id,sourceLabelId,hemisphere})=>({id,sourceLabelId,hemisphere}))}:null};}};
if(atlasLibrary){
  for(const entry of atlasLibrary.entries)$('atlasChoice').append(new Option(entry.title,entry.id));
  $('atlasChoice').onchange=()=>{const id=$('atlasChoice').value;if(id)loadCatalogAtlas(id);else $('atlasChoice').value=volume?.atlasEntry?.id||'';};
  $('atlasControl').hidden=false;
  $('atlasChoice').value=ANATOMICAL_ATLAS;
  loadCatalogAtlas(ANATOMICAL_ATLAS);
}else if(__ATLAS_CATALOG__.length){
  $('loading').hidden=true;
  const link=document.createElement('a');link.href='index.html';link.textContent='打开单文件离线演示';
  $('scene').replaceChildren('多图谱版请通过本地服务器打开。',link);
}else loadDemo();
