import { isGitHubPages } from './hosting.js';
import { BrainScene } from './scene.js';
import { SliceViews } from './slices.js';
import { parseNifti, parseLabels, makeSyntheticAtlas, encodeNifti, regionLabelData, voxelToWorld, worldToVoxel } from './volume.js';
import { regionName } from './region-names.js';
import { buildRegionCatalog, searchRegionCatalog } from './region-catalog.js';
import {
  createNomenclatureStore,
  searchBrainNomenclature,
  groupNomenclatureMatches,
  parseNomenclatureQuery,
  resolveSmartAutoLocateTarget,
} from './nomenclature-search.js';
import { locationCandidates } from './location-candidates.js';
import { parseSurfaceLabelFile, parseGiftiSurface } from './surface-formats.js';
import { createSurfaceDataset, decodeSurfaceTemplate } from './surface-data.js';
import { createSurfaceAssetStore } from './surface-assets.js';
import { createRegionAnalysisUI, getRegionAnalysis, coveredNetworks } from './region-analysis.js';
import { getNetworkSchemeMeta } from './network-schemes.js';
import { createRegionInspector } from './region-inspector.js';
import { createMultimodalExplorer, isMultimodalLens } from './multimodal-explorer.js';
import { createFunctionExplorer } from './function-explorer.js';
import { parseCoordinateQuery, lookupCoordinate } from './coordinate-search.js';
import { mountOrientationGizmo } from './orientation-gizmo.js';
import { getSelectionColor, normalizeColorStyle } from './mesh-style.js';
import { createAnalysisClient, createCustomAnalysisController, readAnalysisBundle, sha256Bytes } from './custom-analysis.js';
import { buildVersionedAssetUrl, fetchVerifiedAssetBytes } from './verified-fetch.js';
import { createBrowserAnalysisClient } from './browser-analysis-client.js';
import { initViewerBackground } from './viewer-background.js';
import { initAccentTheme } from './accent-theme.js';
import { initHemisphereControls } from './hemisphere-controls.js';
import { inferHemisphere } from './hemisphere-layout.js';
import { EXPLODE_PRESET } from './explode-layout.js';
import { normalizeSmoothVox } from './geometry.js';
import { buildMeshCacheKey, loadCachedAtlasMeshes, packRegionMeshes, saveCachedAtlasMeshes } from './mesh-cache.js';
import {
  ANATOMICAL_ATLAS,
  SCHAEFER_ATLAS,
  SCHAEFER_FILENAME,
  createAtlasLibrary,
  getAtlasExport,
} from './atlas-library.js';
import { DEFAULT_TRACT_RADIUS_MM, normalizeTractRadius } from './tract-layer.js';
import { createSoundEngine } from './sound-engine.js';
import { createTactileSettingsController } from './tactile-settings.js';
import { createAtlasPickerController } from './atlas-picker.js';
import { initFeedbackDialog } from './feedback.js';
import { beijingDayKey, initVisitCounter } from './visit-counter.js';
import { initSupportShare } from './support-share.js';
import {
  chooseInitialAtlasId,
  persistLastAtlasId,
  buildShareUrl,
  buildShareUrlWithMeta,
} from './deep-link.js';
import { createGmWmLinkageUI } from './gm-wm-linkage.js';
import { createCoordTableUI } from './coord-table-ui.js';
import { mountExportMenuExtras } from './export-menu-v2.js';
import { mountBetaLabMenu } from './beta-lab-menu.js';
import { initPwa } from './pwa.js';
import { initEmbedBridge, isEmbedMode, parseStartupCommand, parseEmbedTheme } from './embed-bridge.js';
import { initSubscribePrompt } from './subscribe-prompt.js';
import { createSubscribeDwellController } from './subscribe-dwell.js';
import { UI_STRINGS, UI_LANG_STORAGE_KEY, detectInitialUiLanguage, atlasTitleForLanguage, atlasVersionForLanguage, applyStaticI18n } from './i18n.js';
import { zipSync } from 'fflate';

const $=id=>document.getElementById(id);
const demoCredit=$('credit').getAttribute('href');
const palette=['#5b8def','#e67e6e','#4cb89c','#9b7ee8','#e5a84b','#54b2d4','#d977a8','#7fb36e'];
const safeLocalStorage=(()=>{try{return window.localStorage;}catch{return null;}})();
let uiLanguage=detectInitialUiLanguage({search:location.search,storage:safeLocalStorage,navigatorLanguage:navigator.language});
const t=()=>UI_STRINGS[uiLanguage==='en'?'en':'zh'];
const localeCode=()=>uiLanguage==='en'?'en-US':'zh-CN';
const editionConfig = (typeof window !== 'undefined' && window.__BRAIN_EDITION__) || null;
const isAnimalEdition = editionConfig?.id === 'animal';
const activeAtlasCatalog = Array.isArray(editionConfig?.catalog)
  ? editionConfig.catalog
  : __ATLAS_CATALOG__;
const defaultAtlasId = editionConfig?.defaultAtlasId || ANATOMICAL_ATLAS;
const atlasStorageKey = editionConfig?.storageKey || undefined;
const nomenclatureUrl = editionConfig?.nomenclatureUrl || 'nomenclature/brain-nomenclature.json';
document.body.dataset.edition = isAnimalEdition ? 'animal' : 'human';
let volume,labels=new Map(),selected=null,selectedIds=new Set(),multiSelectMode=false,hoveredPreviewId=null,suppressedHoverId=null,worker,ready=false,hasSurface=false,toastTimer,loadToken=0,language=uiLanguage,smoothingBusy=false,smoothingRequest=0,smoothVox=isAnimalEdition?2:3;
let catalog=[],pickerMode='search',nearbyCandidates=[],rawPickWorld=null,candidateIds=[];
let coordinateFocus=null, baseColorStyle='ivory', activeLens='region';
const tissueColorStyles={'gray-matter':'ivory','animal-gray-matter':'ivory','white-matter':'ivory','white-matter-streamlines':'atlas'};
let lastAppliedStyleKey='gray-matter';
let crossAtlas=null, pwa=null, embedBridge=null, copyLinkTimer=null;
let mode='volume',nativeSession=null,volumeSession=null,nativePending=[],nativeParseToken=0;
const glassBrainAsset=typeof __GLASS_BRAIN_ASSET__!=='undefined'?__GLASS_BRAIN_ASSET__:null;
const t1wUnderlayAsset=typeof __T1W_UNDERLAY_ASSET__!=='undefined'?__T1W_UNDERLAY_ASSET__:null;
const SLICE_UNDERLAY_STORAGE_KEY = '3d-brain-slice-underlay-v1';
function loadSavedSliceUnderlayMode() {
  try {
    return localStorage.getItem(SLICE_UNDERLAY_STORAGE_KEY) === 'atlas' ? 'atlas' : 't1w';
  } catch {
    return 't1w';
  }
}
function saveSliceUnderlayMode(modeValue) {
  try {
    localStorage.setItem(SLICE_UNDERLAY_STORAGE_KEY, modeValue === 'atlas' ? 'atlas' : 't1w');
  } catch {}
}
let t1wUnderlayPromise = null;
let t1wUnderlayVolume = null;
let sliceUnderlayMode = loadSavedSliceUnderlayMode();
const SHELL_STYLE_STORAGE_KEY = '3d-brain-shell-style-v1';
function loadSavedShellStyle() {
  try {
    return localStorage.getItem(SHELL_STYLE_STORAGE_KEY) === 'xray' ? 'xray' : 'frosted';
  } catch {
    return 'frosted';
  }
}
function saveShellStyle(style) {
  try {
    localStorage.setItem(SHELL_STYLE_STORAGE_KEY, style === 'xray' ? 'xray' : 'frosted');
  } catch {}
}
let glassBrainPromise=null,glassBrainMesh=null,glassBrainVisible=true,glassBrainOpacity=0.18;
let glassBrainStyle = loadSavedShellStyle();
let tractRadius=DEFAULT_TRACT_RADIUS_MM;
const isWhiteMatterVolume=()=>mode==='volume'&&volume?.tissue==='white-matter';
const isPureAnatomyVolume=()=>mode==='volume'&&Boolean(volume?.anatomyOnly||volume?.tissue==='white-matter'||isAnimalEdition);
const isStreamlineVolume=()=>mode==='volume'&&volume?.format==='streamlines';
const activeStyleKey=()=>isStreamlineVolume()?'white-matter-streamlines':isWhiteMatterVolume()?'white-matter':isAnimalEdition?'animal-gray-matter':'gray-matter';
const sound=createSoundEngine({window});
const surfaceAssets=createSurfaceAssetStore(__SURFACE_ASSETS__);
const functionalAssociations=__BUILTIN_FUNCTIONAL__,networkOverlap=__BUILTIN_NETWORKS__;
const atlasLibrary=activeAtlasCatalog.length&&location.protocol!=='file:'?createAtlasLibrary(activeAtlasCatalog):null;
const nomenclatureStore=createNomenclatureStore({url:nomenclatureUrl});
let namedReference=null;
nomenclatureStore.load().then(data=>{if(data && $('search').value && $('sidebar').classList.contains('open'))renderList();});
const state={generated:0,total:0,source:'demo'};
const activeRegions=()=>mode==='surface'?(nativeSession?.dataset.regions||[]):(volume?.regions||[]);
const activeName=()=>mode==='surface'?nativeSession?.dataset.name:volume?.name;
const canExport=id=>mode==='surface'?Boolean(scene?.nativeLayer?.regionMap.has(id)):isStreamlineVolume()?Boolean(scene?.tractLayer?.meshes.has(id)):Boolean(scene?.regions.has(id));
const canExportSelection=()=>[...selectedIds].some(id=>canExport(id));
const regionHemisphere=id=>{
  if(id===null||id===undefined)return null;
  if(mode==='surface')return nativeSession?.dataset.regions.find(row=>row.id===id)?.hemisphere||null;
  return inferHemisphere(labels.get(id));
};
function normalizeBaseRegionKey(text){
  return String(text||'')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[（(]\s*(?:left|right|lh|rh|cl|cr|sl|sr|l|r|左|右|左侧|右侧|左半球|右半球)\s*[)）]/giu,' ')
    .replace(/(^|[\s_.-])(?:left|right|lh|rh|cl|cr|sl|sr|l|r)(?=$|[\s_.-])/gi,'$1')
    .replace(/[左右](?:侧|半球)?/gu,' ')
    .replace(/[^\p{L}\p{N}]+/gu,' ')
    .trim();
}
function findContralateralRegion(id){
  if(id===null||id===undefined)return null;
  const side=regionHemisphere(id);
  if(side!=='left'&&side!=='right')return null;
  const opposite=side==='left'?'right':'left';
  const regions=activeRegions();
  const currentRegion=regions.find(row=>row.id===id);
  const currentLabel=labels.get(id);
  const targetKeys=new Set([
    currentLabel?.name,
    currentLabel?.nameEn,
    currentLabel?.nameZh,
    currentRegion?.sourceName,
  ].map(normalizeBaseRegionKey).filter(Boolean));
  if(!targetKeys.size)return null;
  for(const candidate of regions){
    if(candidate.id===id||selectedIds.has(candidate.id))continue;
    if(regionHemisphere(candidate.id)!==opposite)continue;
    const candLabel=labels.get(candidate.id);
    const candKeys=[
      candLabel?.name,
      candLabel?.nameEn,
      candLabel?.nameZh,
      candidate.sourceName,
    ].map(normalizeBaseRegionKey).filter(Boolean);
    if(candKeys.some(key=>targetKeys.has(key))){
      return {id:candidate.id,side:opposite};
    }
  }
  return null;
}
function ensureSelectedHemispheresVisible(ids){
  let hasLeft=false;
  let hasRight=false;
  for(const id of ids){
    const side=regionHemisphere(id);
    if(side==='left')hasLeft=true;
    else if(side==='right')hasRight=true;
  }
  if(hasLeft&&hasRight)hemisphereControls.ensureVisible('both');
  else if(hasLeft)hemisphereControls.ensureVisible('left');
  else if(hasRight)hemisphereControls.ensureVisible('right');
}
function resolveSelectionSet(id,validIds,{additive=false,ids=null,keepSelection=false}={}){
  if(ids!==null&&ids!==undefined){
    const incoming=[...ids].filter(rid=>validIds.has(rid));
    const nextIds=additive
      ? new Set([...selectedIds].filter(rid=>validIds.has(rid)))
      : new Set();
    for(const rid of incoming)nextIds.add(rid);
    const nextPrimary=id!==null&&id!==undefined&&nextIds.has(id)
      ? id
      : (incoming.at(-1)??[...nextIds].at(-1)??null);
    return {nextPrimary,nextIds};
  }
  if(id===null||id===undefined){
    return {nextPrimary:null,nextIds:new Set()};
  }
  if(!validIds.has(id)){
    if(additive||keepSelection){
      const kept=new Set([...selectedIds].filter(rid=>validIds.has(rid)));
      const nextPrimary=kept.has(selected)?selected:([...kept].at(-1)??null);
      return {nextPrimary,nextIds:kept};
    }
    return {nextPrimary:null,nextIds:new Set()};
  }
  if(keepSelection){
    const nextIds=new Set([...selectedIds].filter(rid=>validIds.has(rid)));
    nextIds.add(id);
    return {nextPrimary:id,nextIds};
  }
  if(additive){
    const nextIds=new Set([...selectedIds].filter(rid=>validIds.has(rid)));
    if(nextIds.has(id)){
      nextIds.delete(id);
      if(!nextIds.size)return {nextPrimary:null,nextIds};
      const nextPrimary=selected===id?[...nextIds].at(-1):selected;
      return {nextPrimary:nextIds.has(nextPrimary)?nextPrimary:[...nextIds].at(-1),nextIds};
    }
    nextIds.add(id);
    return {nextPrimary:id,nextIds};
  }
  return {nextPrimary:id,nextIds:new Set([id])};
}
function syncMultiSelectUI(){
  const s=t();
  const toggleBtn=$('multiSelectToggle');
  if(toggleBtn){
    toggleBtn.classList.toggle('active',multiSelectMode);
    toggleBtn.setAttribute('aria-pressed',String(multiSelectMode));
    toggleBtn.title=s.multiSelectTitle;
    toggleBtn.textContent=s.multiSelectToggle;
  }
  const clearBtn=$('clearSelection');
  if(clearBtn){
    clearBtn.textContent=selectedIds.size>1
      ? s.clearAllSelection(selectedIds.size)
      : s.clearSelection;
  }
  const contraBtn=$('addContralateralBtn');
  if(contraBtn){
    const twin=selected!==null?findContralateralRegion(selected):null;
    if(twin){
      contraBtn.hidden=false;
      contraBtn.dataset.targetId=String(twin.id);
      contraBtn.textContent=twin.side==='left'?s.addLeftHemisphere:s.addRightHemisphere;
      contraBtn.title=displayName(twin.id);
    }else{
      contraBtn.hidden=true;
      delete contraBtn.dataset.targetId;
    }
  }
  const chipsContainer=$('selectedChips');
  if(!chipsContainer)return;
  if(selectedIds.size<=1){
    chipsContainer.hidden=true;
    chipsContainer.replaceChildren();
    return;
  }
  chipsContainer.hidden=false;
  const fragment=document.createDocumentFragment();
  const header=document.createElement('div');
  header.className='selected-chips-head';
  const countLabel=document.createElement('span');
  countLabel.textContent=s.selectedCount(selectedIds.size);
  header.append(countLabel);
  fragment.append(header);

  const list=document.createElement('div');
  list.className='selected-chips-list';
  for(const chipId of selectedIds){
    const isPrimary=chipId===selected;
    const chip=document.createElement('div');
    chip.className='selected-chip'+(isPrimary?' active':'');
    chip.dataset.regionId=String(chipId);

    const focusBtn=document.createElement('button');
    focusBtn.type='button';
    focusBtn.className='selected-chip-focus';
    if(isPrimary)focusBtn.setAttribute('aria-current','true');
    const dot=document.createElement('span');
    dot.className='selected-chip-dot';
    dot.style.background=isPrimary?getSelectionColor():colorFor(chipId);
    const labelSpan=document.createElement('span');
    labelSpan.className='selected-chip-name';
    labelSpan.textContent=displayName(chipId);
    focusBtn.title=displayName(chipId);
    focusBtn.append(dot,labelSpan);
    focusBtn.onclick=()=>{
      playRegionSound(chipId);
      selectRegion(chipId,undefined,true,{keepSelection:true});
    };

    const removeBtn=document.createElement('button');
    removeBtn.type='button';
    removeBtn.className='selected-chip-remove';
    removeBtn.setAttribute('aria-label',s.removeRegionChip(displayName(chipId)));
    removeBtn.title=s.removeRegionChip(displayName(chipId));
    removeBtn.textContent='×';
    removeBtn.onclick=event=>{
      event.stopPropagation();
      sound.playLensSwitch();
      selectRegion(chipId,undefined,true,{additive:true});
    };

    chip.append(focusBtn,removeBtn);
    list.append(chip);
  }
  fragment.append(list);
  chipsContainer.replaceChildren(fragment);
}
const nameFor=id=>labels.get(id)?.name||(uiLanguage==='en'?`Region ${id}`:`脑区 ${id}`);
const colorFor=id=>labels.get(id)?.color||palette[Math.abs(id)%palette.length];
const displayName=id=>regionName(labels.get(id),id,language);
function toast(message){$('toast').textContent=message;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,6000);}
function errorAt(id,error){$(id).hidden=false;$(id).textContent=error.message||String(error);}
function download(data,name,type='text/plain'){const url=typeof data==='string'&&data.startsWith('data:')?data:URL.createObjectURL(new Blob([data],{type}));const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();if(url.startsWith('blob:'))setTimeout(()=>URL.revokeObjectURL(url),60000);}
function labelsCSV(){const quote=s=>'"'+String(s).replaceAll('"','""')+'"';return '\uFEFFid,name,color,name_zh,name_en,aliases'+(mode==='surface'?',source_label_id,hemisphere':'')+'\n'+activeRegions().map(r=>[r.id,quote(nameFor(r.id)),colorFor(r.id),quote(regionName(labels.get(r.id),r.id,'zh')),quote(regionName(labels.get(r.id),r.id,'en')),quote((labels.get(r.id)?.aliases||[]).join('|')),...(mode==='surface'?[r.sourceLabelId,r.hemisphere]:[])].join(',')).join('\n');}
let scene,analysisUI,customAnalysis,functionExplorer,feedbackDialog,visitCounter,supportShare;
let coordTableUI = null;
let gmWmUI = null;
let exportMenuExtras = null;
let betaLabMenu = null;
let multimodal = null;
const enableMultimodal = !isAnimalEdition && !isEmbedMode(location.search);
let gmWmConnectivityData = null;
let gmWmConnectivityPromise = null;
let tractLabelsLite = null;
let overlayTractRecord = null;
let overlayTractPromise = null;
let overlayTractRequestId = 0;
function clearSelectionAndFocus(){
  hoveredPreviewId=null;
  multiSelectMode=false;
  clearCoordinate();
  selectRegion(null);
  rawPickWorld=null;
  nearbyCandidates=[];
  if(pickerMode==='position')setPickerMode('position');
}
const inspector=createRegionInspector(document,{
  enableMultimodal,
  onDrawerToggle:opening=>{
    sound.playDrawerToggle(opening);
    syncSliceUnderlayUI({loadIfOpen:opening});
  },
  onCloseCard:clearSelectionAndFocus,
  getLanguage:()=>uiLanguage,
});
function syncSoundToggle(){
  const btn=$('soundToggle');if(!btn)return;
  btn.setAttribute('aria-pressed',String(sound.enabled));
  btn.title=sound.enabled?t().soundOnTitle:t().soundOffTitle;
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
function setSearchReveal(enabled){
  if(!scene)return;
  scene.suppressDeepReveal=false;
  scene.setOptions({searchFocusReveal:enabled});
}
function syncRevealButton(){
  const button=$('toggleFocusReveal');
  button.hidden=mode!=='volume'||selected===null;
  const on=Boolean(scene?.isDepthRevealed());
  button.textContent=t().fadeOthers;
  button.title=on?t().opaqueBrain:t().fadeOthers;
  button.setAttribute('aria-pressed',String(on));
  tactileSettings?.syncDepthOpacityGroup(on);
  syncShellStylePlacement();
}
function isMobileViewport(){
  return (window.innerWidth||document.documentElement?.clientWidth||1280)<=760;
}
function syncLensUI(){
  syncRevealButton();
  const wm=isWhiteMatterVolume();
  const pureAnatomy=isPureAnatomyVolume();
  const compact=isMobileViewport();
  const s=t();
  document.body.dataset.lens=activeLens;
  document.body.dataset.tissue=wm?'white-matter':'gray-matter';
  $('lensFunction').hidden=pureAnatomy;
  $('functionMode').hidden=pureAnatomy;
  if($('downloadsButton'))$('downloadsButton').hidden=isAnimalEdition;
  const regionSpan=$('lensRegion')?.querySelector('span');
  if(regionSpan)regionSpan.textContent=compact?(wm?s.lensTractShort:s.lensRegionShort):(wm?s.lensTract:s.lensRegion);
  const networkSpan=$('lensNetwork')?.querySelector('span');
  if(networkSpan)networkSpan.textContent=compact
    ?(wm?s.lensTractFamilyShort:pureAnatomy?s.lensDivisionShort:s.lensNetworkShort)
    :(wm?s.lensTractFamily:pureAnatomy?s.lensDivision:s.lensNetwork);
  const probeSpan=$('lensProbe')?.querySelector('span');
  if(probeSpan)probeSpan.textContent=compact?s.lensProbeShort:s.lensProbe;
  const funcSpan=$('lensFunction')?.querySelector('span');
  if(funcSpan)funcSpan.textContent=compact?s.lensFunctionShort:s.lensFunction;
  const probeHintSpan=$('probeDockHint')?.querySelector('span[data-i18n]');
  if(probeHintSpan)probeHintSpan.textContent=wm?s.probeHintWhiteMatter:isAnimalEdition?s.probeHintAnimal:s.probeHint;
  for(const [lens,btnId] of Object.entries(LENS_BUTTONS)){
    const btn=$(btnId);if(!btn)continue;
    const on=activeLens===lens;btn.classList.toggle('active',on);btn.setAttribute('aria-pressed',String(on));
  }
  $('networkDockStrip').hidden=activeLens!=='network';
  $('probeDockHint').hidden=activeLens!=='probe'||Boolean(coordinateFocus);
  $('probeSwitchToRegion').hidden=!(activeLens==='probe'&&selected!==null);
  coordTableUI?.refresh();
  exportMenuExtras?.syncState();
}
function setLens(next,{silent=false,openPicker=true}={}){
  const experimental = isMultimodalLens(next);
  if (experimental && (!multimodal || embedBridge?.embedded)) return;
  const requested = experimental || Object.hasOwn(LENS_BUTTONS, next) ? next : 'region';
  const valid=requested==='function'&&isPureAnatomyVolume()?'region':requested;
  const changed=activeLens!==valid;
  activeLens=valid;
  if (!experimental) multimodal?.exit();
  if(activeLens!=='function'&&functionExplorer?.active)functionExplorer.clear();
  if(activeLens!=='network'&&analysisUI?.state.highlight)analysisUI.clearHighlight();
  analysisUI?.closeSchemeMenu?.();
  if (experimental) {
    clearCoordinate();
    setSearchReveal(false);
    setSidebar(false);
    if (isMobileViewport() && inspector.state.cardOpen) inspector.minimizeCard();
    multimodal.activate(valid);
  }
  if(activeLens==='network'){
    clearCoordinate();
    if(!isPureAnatomyVolume()&&mode==='volume'&&selected!==null&&volume?.deepRegionIds?.has(selected))selectRegion(null);
    if(isMobileViewport()&&inspector?.state?.cardOpen)inspector.minimizeCard();
  }
  syncLensUI();updateSelectedSwatch();analysisUI?.refresh();
  if(activeLens==='function'){ensureFunctionalResults();if(openPicker&&!functionExplorer?.active)openFunctionPicker();}
  if(changed&&!silent)sound.playLensSwitch();
}
function loadGlassBrainShell({ silent = false } = {}) {
  if (glassBrainMesh) return Promise.resolve(glassBrainMesh);
  if (!glassBrainAsset || location.protocol === 'file:') return Promise.resolve(null);
  if (!glassBrainPromise) {
    const url = buildVersionedAssetUrl(glassBrainAsset.file, location.href, glassBrainAsset.sha256);
    glassBrainPromise = fetchVerifiedAssetBytes({
      url,
      expectedSha256: glassBrainAsset.sha256,
      computeSha256: sha256Bytes,
      formatHttpError: status => `无法读取玻璃脑参考外壳（${status}）`,
      formatHashError: () => '玻璃脑参考外壳文件校验失败',
    })
      .then(bytes => {
        glassBrainMesh = decodeSurfaceTemplate(bytes);
        return glassBrainMesh;
      })
      .catch(error => {
        glassBrainPromise = null;
        if (!silent) toast(error.message);
        return null;
      });
  }
  return glassBrainPromise;
}
function supportsGlassContextShell() {
  if (isAnimalEdition || mode !== 'volume' || !volume?.atlasEntry) return false;
  if (isWhiteMatterVolume() || scene?.surfaceVisible) return false;
  if (!glassBrainAsset || location.protocol === 'file:') return false;
  return volume.species !== 'mouse' && volume.species !== 'macaque';
}
function supportsT1wUnderlay() {
  if (isAnimalEdition || mode !== 'volume' || !volume) return false;
  if (isStreamlineVolume() || !t1wUnderlayAsset || location.protocol === 'file:') return false;
  if (volume.species === 'mouse' || volume.species === 'macaque') return false;
  if (volume.atlasEntry) return true;
  // Also allow custom human MNI152 NIfTI uploads whose world span overlaps MNI152 head bounds.
  const bounds = slices?._volumeBounds?.(volume);
  if (!bounds) return false;
  const spanX = bounds.max[0] - bounds.min[0];
  const spanY = bounds.max[1] - bounds.min[1];
  const spanZ = bounds.max[2] - bounds.min[2];
  return (
    spanX >= 60 && spanY >= 60 && spanZ >= 50 &&
    bounds.min[0] <= 20 && bounds.max[0] >= -20 &&
    bounds.min[1] <= 30 && bounds.max[1] >= -40 &&
    bounds.min[2] <= 40 && bounds.max[2] >= -40
  );
}
function loadT1wUnderlay() {
  if (t1wUnderlayVolume) return Promise.resolve(t1wUnderlayVolume);
  if (!t1wUnderlayAsset || location.protocol === 'file:') return Promise.resolve(null);
  if (!t1wUnderlayPromise) {
    const url = buildVersionedAssetUrl(t1wUnderlayAsset.file, location.href, t1wUnderlayAsset.sha256);
    t1wUnderlayPromise = fetchVerifiedAssetBytes({
      url,
      expectedSha256: t1wUnderlayAsset.sha256,
      computeSha256: sha256Bytes,
      formatHttpError: status => `无法读取 MNI152 T1w 底图（${status}）`,
      formatHashError: () => 'MNI152 T1w 底图校验失败',
    })
      .then(bytes => parseNifti(bytes, 'mni152-t1w-1.5mm.nii.gz'))
      .then(parsed => {
        t1wUnderlayVolume = parsed;
        return parsed;
      })
      .catch(() => {
        t1wUnderlayPromise = null;
        return null;
      });
  }
  return t1wUnderlayPromise;
}
function syncSliceUnderlayUI({ loadIfOpen = false } = {}) {
  const button = $('sliceUnderlayToggle');
  const supported = supportsT1wUnderlay();
  const s = t();
  const active = supported && sliceUnderlayMode === 't1w';
  if (button) {
    button.dataset.supported = String(supported);
    button.setAttribute('aria-pressed', String(active));
    button.textContent = active ? s.sliceUnderlayT1w : s.sliceUnderlayAtlas;
    button.title = s.sliceUnderlayTitle;
    const onSlicesTab = $('slicesTab')?.getAttribute('aria-selected') !== 'false';
    button.hidden = !(supported && onSlicesTab && mode === 'volume');
  }
  if (!slices) return;
  if (!supported) {
    slices.setUnderlay(null);
    return;
  }
  slices.setUnderlayMode(sliceUnderlayMode);
  if (t1wUnderlayVolume) {
    slices.setUnderlay(t1wUnderlayVolume);
    return;
  }
  if (sliceUnderlayMode === 't1w' && (loadIfOpen || inspector?.state?.panelOpen)) {
    loadT1wUnderlay().then(underlayVol => {
      if (!underlayVol || !supportsT1wUnderlay()) return;
      slices.setUnderlayMode(sliceUnderlayMode);
      slices.setUnderlay(underlayVol);
    });
  }
}
function syncTractRadiusUI(){
  const setting=$('tractRadiusSetting');
  const input=$('tractRadius');
  const out=$('tractRadiusValue');
  const show=isStreamlineVolume()&&!scene?.surfaceVisible;
  if(setting)setting.hidden=!show;
  if(input)input.value=tractRadius.toFixed(2);
  if(out)out.textContent=`${tractRadius.toFixed(2)} mm`;
}
function syncShellStylePlacement() {
  const control = $('shellStyleControl');
  const select = $('shellStyle');
  const depthGroup = $('depthOpacityGroup');
  const depthHint = $('depthRevealHint');
  const wmSubgroup = $('glassBrainSubgroup');
  if (!control || !select) return;
  const canShowWm = (
    isWhiteMatterVolume() &&
    !scene?.surfaceVisible &&
    Boolean(glassBrainAsset) &&
    location.protocol !== 'file:'
  );
  const allowContext = supportsGlassContextShell();
  const hemispheres = scene?._effectiveHemisphereDisplay?.() || { gap: 0 };
  const separated = hemispheres.gap > 0 || (scene?.explodeState?.current || 0) > 0;
  if (wmSubgroup) {
    wmSubgroup.hidden = !canShowWm || !glassBrainVisible;
  }
  select.value = glassBrainStyle;
  if (canShowWm) {
    if (wmSubgroup && control.parentElement !== wmSubgroup) {
      wmSubgroup.appendChild(control);
    }
    control.hidden = !glassBrainVisible || separated;
  } else if (allowContext) {
    if (depthGroup && control.parentElement !== depthGroup) {
      depthGroup.insertBefore(control, depthHint || null);
    }
    control.hidden = separated;
  } else {
    control.hidden = true;
  }
  tactileSettings?.syncSegmented();
}
function syncGlassBrainUI() {
  syncTractRadiusUI();
  const wm = isWhiteMatterVolume();
  const setting = $('glassBrainSetting');
  const visibleInput = $('glassBrainVisible');
  const opacityInput = $('glassBrainOpacity');
  const opacityOut = $('glassBrainOpacityValue');
  const canShowWhiteMatterShell = (
    wm &&
    !scene?.surfaceVisible &&
    Boolean(glassBrainAsset) &&
    location.protocol !== 'file:'
  );
  const allowContextShell = supportsGlassContextShell();
  if (setting) setting.hidden = !canShowWhiteMatterShell;
  tactileSettings?.syncWhiteMatterCard();
  if (visibleInput) visibleInput.checked = glassBrainVisible;
  if (opacityInput) {
    opacityInput.value = String(Math.round(glassBrainOpacity * 100));
    opacityInput.disabled = !glassBrainVisible;
  }
  if (opacityOut) opacityOut.textContent = `${Math.round(glassBrainOpacity * 100)}%`;
  syncShellStylePlacement();
  if (!scene) return;
  if (!canShowWhiteMatterShell && !allowContextShell) {
    scene.setReferenceShellOptions({
      visible: false,
      opacity: glassBrainOpacity,
      allowContextShell: false,
      style: glassBrainStyle,
    });
    return;
  }
  if (glassBrainMesh) {
    if (!scene.referenceShell) scene.setReferenceShell(glassBrainMesh);
    scene.setReferenceShellOptions({
      visible: canShowWhiteMatterShell && glassBrainVisible,
      opacity: glassBrainOpacity,
      allowContextShell,
      style: glassBrainStyle,
    });
    return;
  }
  scene.setReferenceShellOptions({
    visible: canShowWhiteMatterShell && glassBrainVisible,
    opacity: glassBrainOpacity,
    allowContextShell,
    style: glassBrainStyle,
  });
  loadGlassBrainShell({ silent: !canShowWhiteMatterShell }).then(mesh => {
    if (!mesh || !scene) return;
    if (!scene.referenceShell) scene.setReferenceShell(mesh);
    const wmNow = isWhiteMatterVolume() && !scene.surfaceVisible;
    const contextNow = supportsGlassContextShell();
    scene.setReferenceShellOptions({
      visible: wmNow && glassBrainVisible,
      opacity: glassBrainOpacity,
      allowContextShell: contextNow,
      style: glassBrainStyle,
    });
    syncShellStylePlacement();
    if (wmNow && glassBrainVisible) scene.resetView(undefined, { preserveDirection: true });
  });
}
try{
  const gizmo=mountOrientationGizmo($('orientationGizmo'),view=>scene?.alignView(view));
  const hasOpenOverlay = () => Boolean(
    $('sidebar')?.classList.contains('open') ||
    document.querySelector('dialog[open], :popover-open, [data-open="true"]'),
  );
  const handleEmptyCanvasClick = () => {
    if (multiSelectMode) return;
    if (selected === null && selectedIds.size === 0 && !coordinateFocus && !crossAtlas) {
      return;
    }
    clearSelectionAndFocus();
  };
  scene = new BrainScene($('scene'), {
    onSelect: (id, point, opts) => {
      setSearchReveal(false);
      pickLocation(id, point, true, opts);
    },
    onSelectCoordinatePoint: (pointId, xyz) => {
      coordTableUI?.setSelectedId(pointId);
      scene?.setSelectedCoordinatePoint(pointId);
      if (Array.isArray(xyz) && xyz.length === 3 && !isStreamlineVolume()) {
        slices?.select?.(selected, xyz, selectedIds);
      }
      if (embedBridge?.embedMode !== 'mini') {
        inspector.setCoordTableResults(true, { reveal: true });
      }
      sound.playLensSwitch();
    },
    onClearSelection: handleEmptyCanvasClick,
    isOverlayOpen: hasOpenOverlay,
    onHover: id => handleHoverPreview(id),
    onViewChange: q => gizmo.update(q),
  });
  $('orientationGizmo').hidden=false;
}
catch(e){$('loading').hidden=true;errorAt('meshStatus',e);$('scene').textContent=e.message;}
let slices,accentTheme,tactileSettings,atlasPicker;
let lastCompletedBridgeSeq = 0;
let suppressBridgeEmit = false;
let lastAtlasChangeAuto = false;
const viewerBackground=initViewerBackground({document,scene,initialTheme:parseEmbedTheme(location.search),onChange:()=>{slices?.render();tactileSettings?.syncBackgroundTiles();}});
const hemisphereControls=initHemisphereControls({document,scene,getLanguage:()=>uiLanguage,onChange:()=>{
  const view=hemisphereControls.state.effectiveMode;
  if(selectedIds.size>0&&view!=='both'){
    const remaining=[...selectedIds].filter(id=>regionHemisphere(id)===view);
    if(!remaining.length){
      selectRegion(null);
      scene?.resetView(undefined,{preserveDirection:true});
    }else if(remaining.length!==selectedIds.size){
      const nextPrimary=remaining.includes(selected)?selected:remaining.at(-1);
      selectRegion(nextPrimary,undefined,false,{ids:remaining});
    }
  }
  syncShellStylePlacement();
  tactileSettings?.syncSegmented();
}});
tactileSettings=createTactileSettingsController({
  document,
  getLanguage:()=>uiLanguage,
  getTranslations:t,
  onTick:()=>sound.playLensSwitch(),
  onDrawerToggle:opening=>sound.playDrawerToggle(opening),
});
atlasPicker=createAtlasPickerController({
  document,
  window,
  getEntries:()=>atlasLibrary?.entries||[],
  getEditionLink:()=>{
    if(embedBridge?.embedded||location.protocol==='file:'||!activeAtlasCatalog.length)return null;
    const s=t();
    return isAnimalEdition
      ? {href:editionConfig?.humanUrl||'../',label:s.atlasSwitchToHuman,title:s.humanEditionTitle}
      : {href:'./animal/',label:s.atlasSwitchToAnimal,title:s.animalEditionTitle};
  },
  getLanguage:()=>uiLanguage,
  getTranslations:t,
  onTick:()=>sound.playLensSwitch(),
  onOpenChange:isOpen=>{if(isOpen){clearHoverPreview();hidePopovers({keepAtlas:true});}},
});
window.addEventListener('resize',()=>{syncLensUI();});
slices = new SliceViews($('slices'), {
  onSelect: (id, point, opts) => pickLocation(id, point, true, opts),
  colorFor,
  getTone: () => document.documentElement.dataset.canvasTone || 'light',
  getAccent: () => getSelectionColor(),
  getAppearance: () => ({
    style: scene?.options?.colorStyle || baseColorStyle,
    networkColors: scene?.networkColors || null,
    networkMeta: scene?.networkMeta || null,
    networkRegions: scene?.networkRegions || null,
    networkDimOthers: scene?.networkDimOthers || false,
    functionColors: scene?.functionColors || null
  })
});
function regionContext(id,region=id===null?null:activeRegions().find(row=>row.id===id)){
  const tissue=mode==='volume'?(volume?.tissue||'gray-matter'):'gray-matter';
  const anatomyOnly=isPureAnatomyVolume();
  const species=mode==='volume'?(volume?.species||'human'):'human';
  const spaceLabelZh=mode==='volume'?(volume?.spaceLabelZh||null):null;
  const spaceLabelEn=mode==='volume'?(volume?.spaceLabelEn||null):null;
  const tractFamilies=mode==='volume'?(volume?.tractFamilies||null):null;
  let tractMeta=null;
  if(anatomyOnly&&id!==null&&id!==undefined){
    const labelRow=labels.get(id);
    if(labelRow){
      const family=(tractFamilies||[]).find(row=>row.id===labelRow.group)||null;
      tractMeta={
        group:labelRow.group||null,
        family,
        aliases:labelRow.aliases||[],
        nameZh:labelRow.nameZh||'',
        nameEn:labelRow.nameEn||'',
        pathwayZh:labelRow.pathwayZh||'',
        pathwayEn:labelRow.pathwayEn||'',
        sourceName:labelRow.name||'',
        sourceId:labelRow.sourceId??null,
        layerCount:volume?.layers?.length||1,
        isStreamlines:volume?.format==='streamlines',
        streamlineCount:labelRow.streamlineCount??null,
        meanLengthMm:labelRow.meanLengthMm??null,
      };
    }
  }
  return {mode,labelId:id,tissue,anatomyOnly,species,spaceLabelZh,spaceLabelEn,tractFamilies,tractMeta,
    atlasId:activeAtlasId(),atlasName:activeName()||'',
    source:mode==='surface'?nativeSession?.source:state.source,
    templateId:mode==='surface'?nativeSession?.dataset.template.id:null,
    atlasResults:mode==='surface'?nativeSession?.dataset.atlasResults:volume?.atlasResults,
    analysisStatus:mode==='volume'?(volume?.atlasPending?'running':volume?.functionalPending?'loading-functional':null):(nativeSession?.functionalPending?'loading-functional':null),
    canonicalName:mode==='surface'?region?.sourceName:volume?.analysisNames?.get(id),
    fallbackCenter:region?.center?(mode==='surface'||volume?.format==='streamlines'?[...region.center]:voxelToWorld(volume,region.center)):null,
    ...(mode==='volume'?customAnalysis?.context(volume):{})};
}
analysisUI=createRegionAnalysisUI({document,functionalData:functionalAssociations,networkData:networkOverlap,
  getLanguage: () => language,
  getSelected: () => selected,
  getRegions: activeRegions,
  onHighlight: (ids, meta) => {
    scene?.setNetworkRegions(ids, meta);
    slices?.render();
  },
  getContext:regionContext,getActiveConcept:()=>functionExplorer?.active,
  isProbeMode:()=>activeLens==='probe'||Boolean(coordinateFocus),
  onNetworkSelect:(netId,idx)=>{if(netId)sound.playNetworkGlow(idx);else sound.playLensSwitch();},
  onSchemeChange:()=>{sound.playLensSwitch();},
  onSchemeMenuOpen:()=>{clearHoverPreview();hidePopovers({keepNetworkScheme:true});},
  onOpenNeuromark:enableMultimodal?()=>multimodal?.openCategory('neuromark'):null});
function applyHeatmap(colors) {
  scene?.setFunctionHeatmap(colors, baseColorStyle);
  slices?.render();
  $('colorStyle').value = baseColorStyle;
  for (const id of ['colorStyle', 'isolate', 'depthReveal', 'depthOpacity']) {
    $(id).disabled = Boolean(colors);
  }
}

function selectHeatmapRegion(id) {
  clearCoordinate();
  playRegionSound(id);
  const point = selectRegion(id, undefined, true);
  if (point) scene?.focusRegion(id, point);
  inspector.focusCard();
}

functionExplorer=createFunctionExplorer({document,getRegions:activeRegions,getLanguage:()=>language,getName:displayName,getSelected:()=>selected,
  isPending:()=>Boolean(mode==='volume'?(volume?.atlasPending||volume?.functionalPending):nativeSession?.functionalPending),
  modelFor:region=>getRegionAnalysis(regionContext(region.id,region),functionalAssociations,networkOverlap),
  onHeatmap:(colors,{reveal})=>{
    if (colors) multimodal?.exit();
    applyHeatmap(colors);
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
  onSelect: selectHeatmapRegion,
});

if (enableMultimodal) {
  multimodal = createMultimodalExplorer({
    document,
    inspector,
    getLanguage: () => uiLanguage,
    getAtlasId: () => scene?.surfaceVisible ? '' : activeAtlasId(),
    getRegions: activeRegions,
    getName: displayName,
    getSelected: () => selected,
    onSelect(id) {
      if (isMobileViewport()) inspector.setPanelOpen(false);
      selectHeatmapRegion(id);
    },
    onLens: setLens,
    onHeatmap(colors) {
      applyHeatmap(colors);
      updateSelectedSwatch();
    },
    onAtlas: (id, stillRequested) => loadSearchAtlas(id, true, stillRequested),
    onNotice: toast,
  });
}
const analysisClient=createAnalysisClient(window.__BRAIN_SERVICE__)
  ||createBrowserAnalysisClient({workerSource:typeof __ANALYSIS_WORKER_SOURCE__==='string'?__ANALYSIS_WORKER_SOURCE__:''});
customAnalysis=createCustomAnalysisController({client:analysisClient,getActiveVolume:()=>volume,
  onChange:()=>{
    if(coordinateFocus&&!coordinateVolume())clearCoordinate();
    analysisUI.updateHighlightOptions();functionExplorer.refresh();analysisUI.refresh();renderCustomAnalysis();
    if($('sidebar').classList.contains('open'))renderList();
  }});
function updateSelectedSwatch(){
  const en=uiLanguage==='en',s=t();
  const activeId=selected!==null?selected:hoveredPreviewId;
  const previewOnly=selected===null&&!coordinateFocus&&!crossAtlas&&hoveredPreviewId!==null;
  const color=scene?.functionColors?.get(activeId);
  let bg = 'var(--control)';
  if (activeId !== null) {
    if (functionExplorer?.active || multimodal?.hasOverlay) {
      bg = color ? '#' + color.getHexString() : '#eceee9';
    } else {
      bg = previewOnly ? colorFor(activeId) : getSelectionColor();
    }
  }
  $('selectedColor').style.background=bg;
  $('reopenCardColor').style.background=bg;
  $('reopenCardName').textContent=selected!==null?(selectedIds.size>1?`${displayName(selected)} +${selectedIds.size-1}`:displayName(selected)):coordinateFocus?`${mode==='surface'?(en?'Surface':'表面'):'MNI'} ${formatPoint(coordinateFocus.point)}`:s.reopenCard;
  const wm=isWhiteMatterVolume();
  const pureAnatomy=isPureAnatomyVolume();
  $('floatingCardKicker').textContent=previewOnly
    ?(activeLens==='probe'?(en?'Preview · Coordinate Probe':'悬停预览 · 坐标探针'):mode==='surface'?(en?'Preview · Surface Parcel':'悬停预览 · 表面分区'):wm?(en?'Preview · White-Matter Tract':'悬停预览 · 白质纤维束'):(en?'Hover Preview':'悬停预览'))
    :coordinateFocus?s.kickerProbe:mode==='surface'?(en?'Surface Parcel':'表面分区'):activeLens==='network'?(wm?s.kickerTractFamily:pureAnatomy?s.kickerDivision:s.kickerNetwork):activeLens==='function'?s.kickerFunction:(wm?s.kickerTract:s.kickerRegion);
  const badge=$('floatingPreviewBadge');
  if(badge)badge.textContent=activeLens==='probe'?(en?'Click to drop pin':'点击落点'):s.clickToPin;
}
function setHoverRegionPill(id) {
  const pill = $('hoverRegionPill');
  if (!pill) return;
  if (id === null || id === undefined) {
    pill.hidden = true;
    return;
  }
  const dot = $('hoverRegionDot');
  const label = $('hoverRegionName');
  if (dot) dot.style.background = getSelectionColor();
  if (label) label.textContent = displayName(id);
  pill.hidden = false;
}
function clearHoverPreview() {
  setHoverRegionPill(null);
  if (hoveredPreviewId === null) return;
  hoveredPreviewId = null;
  inspector.setHoverPreview(null);
  if (selected === null && !coordinateFocus && !crossAtlas) {
    $('selectedId').textContent = t().unselected;
    $('selectedName').textContent = t().selectARegion;
    analysisUI?.refresh();
  }
  updateSelectedSwatch();
}
function handleHoverPreview(id) {
  if (id !== suppressedHoverId) suppressedHoverId = null;
  if (id !== null && id !== undefined && id === suppressedHoverId) {
    clearHoverPreview();
    return;
  }
  const hasOverlay = (
    $('sidebar').classList.contains('open') ||
    Boolean(document.querySelector('dialog[open],:popover-open,[data-open="true"]'))
  );
  if (hasOverlay || id === null || id === undefined) {
    clearHoverPreview();
    return;
  }
  const region = activeRegions().find(row => row.id === id);
  if (!region) {
    clearHoverPreview();
    return;
  }
  if (selected !== null || coordinateFocus || crossAtlas) {
    if (hoveredPreviewId !== null) {
      hoveredPreviewId = null;
      inspector.setHoverPreview(null);
    }
    const isAlreadySelected = selectedIds.has(id);
    setHoverRegionPill(isAlreadySelected ? null : id);
    return;
  }
  setHoverRegionPill(null);
  hoveredPreviewId = id;
  ensureFunctionalResults();
  $('selectedId').textContent = `ID ${id}`;
  $('selectedName').textContent = displayName(id);
  updateSelectedSwatch();
  inspector.setHoverPreview(id);
  analysisUI?.refresh(id);
}
let accentThemeReady=false;
accentTheme=initAccentTheme({document,scene,onChange:()=>{
  updateSelectedSwatch();syncMultiSelectUI();slices?.render();
  if(accentThemeReady)sound.playLensSwitch();
}});
accentThemeReady=true;
function renderCustomAnalysis(){
  const en=uiLanguage==='en';
  const current=customAnalysis?.state||{status:'none',hasResult:false},active=mode==='volume'&&state.source==='user'&&current.status!=='none';
  $('analysisButton').hidden=!active;$('exportAnalysisBundle').disabled=!active||!current.hasResult;
  $('customAnalysisStatus').textContent=current.message||(en?'Automatically runs functional & network decoding for MNI152 atlases.':'导入MNI152标签图谱后自动分析。');
  $('customAnalysisSpace').value=current.space==='MNI152'?'MNI152':'unknown';
  const busy=['preparing','queued','running'].includes(current.status);
  $('analysisButton').textContent=busy?(en?'Analyzing…':'分析中'):(en?'Analysis':'分析');$('cancelCustomAnalysis').hidden=!busy;
  $('retryCustomAnalysis').disabled=!active||busy;$('saveAnalysisBundle').disabled=!active||!current.hasResult;
  $('customAnalysisSpace').disabled=!active||busy;
  const progress=$('customAnalysisProgress'),total=current.progress?.total,completed=current.progress?.completed;
  progress.hidden=!busy;
  if(Number.isFinite(total)&&total>0&&Number.isFinite(completed)){progress.max=total;progress.value=Math.max(0,Math.min(total,completed));}else progress.removeAttribute('value');
  $('customAnalysisIdentity').textContent=current.sha256?(en?`SHA-256: ${current.sha256.slice(0,16)}…${current.hasResult?' · Saved per atlas bytes':''}`:`文件指纹：${current.sha256.slice(0,16)}…${current.hasResult?' · 结果按原图谱保存':''}`):'';
}
function cancelActiveCustomAnalysis(){if(['preparing','queued','running'].includes(customAnalysis?.state.status))customAnalysis.cancel();}
async function saveCustomAnalysis(){
  try{const bytes=await customAnalysis.bundle(labelsCSV());download(bytes,'3D_brain-analysis.brainatlas.zip','application/zip');hidePopovers();}
  catch(error){toast(error.message);}
}

function setPickerMode(value){
  const en=uiLanguage==='en',s=t();
  const requested=value==='position'||value==='function'?value:'search';
  pickerMode=requested==='function'&&isPureAnatomyVolume()?'search':requested;
  $('searchMode').setAttribute('aria-pressed',String(pickerMode==='search'));
  $('functionMode').setAttribute('aria-pressed',String(pickerMode==='function'));
  $('positionMode').setAttribute('aria-pressed',String(pickerMode==='position'));
  $('nameSearchControls').hidden=pickerMode!=='search';$('positionContext').hidden=pickerMode!=='position';
  $('functionSearchControls').hidden=pickerMode!=='function';
  if(pickerMode==='function')ensureFunctionalResults();
  const spaceCoordLabel=isAnimalEdition?(en?(volume?.spaceLabelEn||s.coordTitleAnimal):(volume?.spaceLabelZh||s.coordTitleAnimal)):(en?'MNI152 Coordinate':'MNI152 坐标');
  $('positionContext').querySelector('span').textContent=coordinateFocus?spaceCoordLabel:mode==='surface'?(en?'Surface Coordinate':'模板表面坐标'):s.pickedPosition;
  $('pickCoordinates').textContent=rawPickWorld?(coordinateFocus?formatPoint(rawPickWorld):rawPickWorld.map(value=>value.toFixed(1)).join(', '))+' mm':s.notPickedYet;
  renderList();
}
function nativePositionCandidates(id){
  const regions=nativeSession?.dataset.regions||[],region=regions.find(r=>r.id===id);
  if(!region)return [];
  return [region,...region.neighborIds.map(id=>regions.find(r=>r.id===id)).filter(Boolean).slice(0,8)]
    .map((r,index)=>({id:r.id,relation:index?'surface-neighbor':'hit',point:[...r.anchor]}));
}
function selectNativeRegion(id,point,reveal=false,{additive=false,ids=null,keepSelection=false}={}){
  if(!nativeSession)return;
  const en=uiLanguage==='en',s=t(),loc=localeCode();
  const validIds=new Set(nativeSession.dataset.regions.map(row=>row.id));
  const {nextPrimary,nextIds}=resolveSelectionSet(id,validIds,{additive,ids,keepSelection});
  if(nextPrimary!==null)hoveredPreviewId=null;
  const r=nextPrimary!==null?nativeSession.dataset.regions.find(row=>row.id===nextPrimary):null;
  selected=r?nextPrimary:null;
  selectedIds=r?nextIds:new Set();
  if(selectedIds.size>0)ensureSelectedHemispheresVisible(selectedIds);
  nativeSession.selected=selected;
  nativeSession.selectedIds=new Set(selectedIds);
  nativeSession.point=r?[...(point||r.anchor)]:null;
  scene?.select(selected,selectedIds);
  if(r){
    $('selectedId').textContent=`ID ${selected}`;$('selectedName').textContent=displayName(selected);$('detailName').textContent=displayName(selected);$('detailId').textContent=selected;
    $('selectionHint').textContent=en
      ?`Canonical name: ${r.sourceName}; source ID ${r.sourceLabelId}; ${r.hemisphere==='left'?'Left':'Right'} hemisphere.`
      :`原始名称：${r.sourceName}；源标签 ${r.sourceLabelId}；${r.hemisphere==='left'?'左':'右'}半球。`;
    $('detailAliases').textContent=[...new Set([labels.get(selected)?.nameZh,labels.get(selected)?.nameEn,...(labels.get(selected)?.aliases||[])].filter(Boolean))].join(' · ')||s.noAliases;
    $('voxelCount').textContent=r.vertexCount.toLocaleString(loc);
    $('regionVolume').textContent=r.areaMM2.toLocaleString(loc,{maximumFractionDigits:1});$('worldCoord').textContent=nativeSession.point.map(n=>n.toFixed(1)).join(', ');
  }else{
    $('selectedId').textContent=s.unselected;$('selectedName').textContent=s.selectARegion;$('detailName').textContent='—';$('detailId').textContent='—';$('selectionHint').textContent='—';$('detailAliases').textContent='—';
    for(const key of ['voxelCount','regionVolume','worldCoord'])$(key).textContent='—';$('selectedColor').style.background='var(--control)';
  }
  if(r)ensureFunctionalResults();
  for(const key of ['clearSelection','regionDetails','relatedRegions'])$(key).disabled=!r;
  $('exportMesh').disabled=!r||!canExportSelection();
  document.querySelectorAll('.region-row').forEach(b=>{const active=selectedIds.has(Number(b.dataset.id));b.classList.toggle('selected',active);b.setAttribute('aria-pressed',String(active));});
  syncMultiSelectUI();updateSelectedSwatch();syncLensUI();inspector.select(selected,{reveal});analysisUI.refresh();functionExplorer.renderResults();syncShareLinkButton();
  return nativeSession.point;
}
function updateModeUI(){
  const native=mode==='surface',streamlines=isStreamlineVolume(),en=uiLanguage==='en',s=t();document.body.dataset.mode=mode;
  const modeSwitch=$('dataModeSwitch');if(modeSwitch)modeSwitch.hidden=!native;
  $('volumeMode').setAttribute('aria-pressed',String(!native));$('nativeMode').setAttribute('aria-pressed',String(native));
  inspector.setMode(streamlines?'surface':mode);
  $('atlasControl').hidden=native||!atlasLibrary;
  $('atlasChoice').value=volume?.atlasEntry?.id||'';
  atlasPicker?.sync();
  $('volumeViews').hidden=native||streamlines;$('nativeTemplateTitle').hidden=!native;$('nativeBoundarySetting').hidden=!native;
  const atlasColorOption=$('colorStyle')?.querySelector('option[value="atlas"]');
  if(atlasColorOption)atlasColorOption.textContent=streamlines?s.colorDec:s.colorAtlas;
  updateDepthReveal();
  syncGlassBrainUI();
  syncLensUI();
  $('importButton').textContent=native?s.importSurface:s.importVolume;$('smoothing').disabled=native||streamlines||Boolean(scene?.surfaceVisible)||smoothingBusy||Boolean(worker);
  $('smoothingHint').textContent=native?s.smoothingHintNative:streamlines?s.smoothingHintStreamlines:scene?.surfaceVisible?s.smoothingHintSurface:s.smoothingHintVolume;
  $('idCaption').textContent=native?s.idSurface:s.idVolume;$('countCaption').textContent=native?s.countSurface:streamlines?s.countStreamlines:s.countVolume;$('sizeCaption').textContent=native?s.sizeSurface:streamlines?s.sizeStreamlines:s.sizeVolume;$('coordinateCaption').textContent=native?s.coordSurface:s.coordVolume;
  $('statsFootnote').textContent=native
    ?(en?'Surface area is computed on the template parcel. Coordinates are template surface coordinates, not MNI152 mm; pure surface labels have no voxel volume.':'表面积按当前模板上的标签分区计算。坐标是模板表面坐标，不声明为MNI152坐标；纯表面标签不计算mm³体积。')
    :streamlines
      ?(en?'Streamline count reflects representative MNI152NLin6Asym fibers; mean length is computed from the full HCP-1065 bundle.':'流线数为 MNI152 空间中的代表性纤维条数，平均长度根据 HCP-1065 原始群体平均纤维束统计。')
      :(en?'Volume is computed from raw label voxels; smoothing and decimation affect 3D display appearance only.':'体积根据原始标签体素计算，平滑与简化只影响三维模型的外观。');
  $('dimensionsCaption').textContent=native?s.dimensionsSurface:streamlines?s.dimensionsStreamlines:s.dimensionsVolume;$('spacingCaption').textContent=native?s.spacingSurface:streamlines?s.spacingStreamlines:s.spacingVolume;
  $('exportNote').textContent=native?s.exportNoteSurface:streamlines?s.exportNoteStreamlines:s.exportNoteVolume;
  const atlasButton = $('downloadAtlas');
  const volumeLabel = streamlines ? s.exportAtlasStreamlines : s.exportAtlasVolume;
  atlasButton.firstElementChild.textContent = native ? s.exportAtlasSurface : volumeLabel;
  atlasButton.lastElementChild.textContent = native
    ? '.gii / .nii / .zip'
    : getAtlasExport(volume).extension;
  $('downloadProvenanceZip').hidden = native || !volume?.originalFiles;
  $('volumeSmoothingNote').hidden=native||streamlines;
  renderCustomAnalysis();
  hemisphereControls.refresh();
  syncExplodeUI();
  updateSmoothingStatus();
  updateSmoothVoxUI();
  updateMeshRetentionUI();
  tactileSettings?.syncAll({isRevealed:Boolean(scene?.isDepthRevealed())});
}

let integrityToastTimer;

async function copyAssetHash(hash) {
  // A modal dialog is above the page toast, so keep feedback inside the dialog.
  const feedback = $('integrityToast');
  try {
    await navigator.clipboard.writeText(hash);
    feedback.textContent = t().hashCopied;
  } catch {
    feedback.textContent = t().hashCopyFailed;
  }
  clearTimeout(integrityToastTimer);
  integrityToastTimer = setTimeout(() => {
    feedback.textContent = '';
  }, 3000);
}

function verifiedFileRow(asset, bytes) {
  const row = document.createElement('li');
  const filename = document.createElement('strong');
  filename.textContent = asset.name;
  const size = document.createElement('span');
  size.textContent = `${(asset.bytes / 1024).toFixed(1)} KiB`;
  const hash = document.createElement('code');
  hash.textContent = asset.sha256;

  const copyButton = document.createElement('button');
  copyButton.type = 'button';
  copyButton.textContent = t().copyHash;
  copyButton.setAttribute('aria-label', `${t().copyHash} · ${asset.name}`);
  copyButton.onclick = () => copyAssetHash(asset.sha256);

  const downloadButton = document.createElement('button');
  downloadButton.type = 'button';
  const suffix = asset.kind === 'streamlines' ? '.bin.gz' : '.nii.gz';
  downloadButton.textContent = `${t().downloadLayer} ${suffix}`;
  downloadButton.setAttribute('aria-label', `${t().downloadLayer} ${asset.name}`);
  downloadButton.disabled = !bytes;
  downloadButton.onclick = () => download(bytes, asset.name, 'application/gzip');
  row.append(filename, size, copyButton, downloadButton, hash);
  return row;
}

function refreshIntegrityInfo() {
  const assets = mode === 'volume' ? volume?.verifiedAssets : null;
  const verified = Boolean(assets?.length);
  const source = mode === 'volume' ? state.source : nativeSession?.source;
  $('integritySection').hidden = !verified && source !== 'user';
  $('verifiedIcon').toggleAttribute('hidden', !verified);
  $('integrityStatus').textContent = verified ? t().integrityVerified : t().integrityLocal;
  $('integrityToast').textContent = '';
  const list = $('verifiedFilesList');
  list.replaceChildren();
  for (const asset of assets || []) {
    const bytes = volume.originalFiles?.[asset.name] || volume.demoOriginalBytes;
    list.append(verifiedFileRow(asset, bytes));
  }
}

function refreshDatasetInfo(){
  refreshIntegrityInfo();
  const en=uiLanguage==='en',s=t(),loc=localeCode();
  if(mode==='surface'&&nativeSession){
    const d=nativeSession.dataset;$('datasetName').textContent=d.name;$('regionCount').textContent=d.regions.length;
    $('nativeTemplateTitle').textContent=d.template.name;$('meshStatus').textContent=s.surfaceRegionsUnit(d.regions.length);
    $('dimensions').textContent=['left','right'].map(side=>d.parts.find(p=>p.hemisphere===side)?.vertexLabels.length.toLocaleString(loc)||'—').join(' / ');
    $('spacing').textContent=d.template.name;$('notice').textContent=d.warnings.join(' ')||(en?'Labels and surface templates are processed locally in your browser.':'标签与模板在本机浏览器中处理。');
    $('surfaceNote').textContent=en?'Labels are mapped onto the matching template vertices; dark borders mark parcels and gray indicates unlabelled cortex.':'标签按顶点编号贴到配套模板上；暗线表示脑区边界，灰色表示未分配区域。纯表面数据不生成体素切片。';$('credit').hidden=nativeSession.source!=='demo';
  }else if(volume&&volume.format==='streamlines'){
    $('datasetName').textContent=volume.atlasEntry?atlasTitleForLanguage(volume.atlasEntry,uiLanguage):volume.name;
    $('regionCount').textContent=volume.regions.length;
    $('dimensions').textContent=`${volume.streamlines.streamlineCount.toLocaleString(loc)} ${en?'strands':'条流线'}`;
    $('spacing').textContent='MNI152NLin6Asym';
    $('meshStatus').textContent=en?`${volume.regions.length} fiber bundles`:`${volume.regions.length} 条纤维束`;
    $('notice').textContent=en?'Real population-averaged human white-matter streamlines rendered locally in your browser.':'真实人脑群体平均白质纤维流线，全部在本机浏览器中三维渲染。';
    $('surfaceNote').textContent=en?'3D micro-tube streamlines colored by local fiber orientation (Red=L–R, Green=A–P, Blue=S–I) or tract family.':'三维细纤维管流线，默认按局部纤维走向着色（红=左右、绿=前后、蓝=上下），也可切换为按纤维分类柔和色。';
    $('credit').hidden=false;
  }else if(volume){
    $('datasetName').textContent=volume.atlasEntry?atlasTitleForLanguage(volume.atlasEntry,uiLanguage):volume.name;
    $('regionCount').textContent=volume.regions.length;$('dimensions').textContent=volume.dims.join(' × ');$('spacing').textContent=volume.spacing.map(n=>n.toFixed(2)).join(' × ');
    $('meshStatus').textContent=`${scene?.regions.size||0} / ${s.regionsUnit(volume.regions.length)}`;$('notice').textContent=volume.warnings.join(' ')||(en?'Atlas is rendered locally in your browser; no files are uploaded.':'图谱在本机显示；分析结果可缓存并导出保存。');
    $('surfaceNote').textContent=scene?.surface?(en?'Switchable to imported cortical surface via nearest-neighbor label sampling.':'可切换到已载入的皮层表面；标签使用最近邻体素采样。'):(en?'Region shells are extracted from voxel label boundaries. Load an aligned cortical mesh if needed.':'脑区外壳来自图谱体素边界，包含薄层及图谱空缺。完整皮层表面需要另行载入已对齐模型。');$('credit').hidden=state.source!=='demo';
  }
  const credit=$('credit'),atlasSource=mode==='volume'?volume?.atlasEntry?.sources:null;
  credit.href=atlasSource?.file||demoCredit;
  credit.textContent=atlasSource?(en?'Atlas Sources & Licenses':'解剖图谱来源与许可'):(en?'Schaefer 2018 · Demo Source':'Schaefer 2018 · 演示数据来源');
  if(atlasSource)credit.hidden=false;
}
function viewSnapshot(){const {smoothing,smoothVox: _sv,meshRetention,colorStyle,depthReveal,searchFocusReveal,depthOpacity,...view}=scene.options;return view;}
function restoreView(view){
  scene.setOptions(view);scene.setFaceOrientation(Boolean(view.flipFaces));
  $('opacity').value=Math.round(view.opacity*100);$('opacityValue').textContent=$('opacity').value+'%';$('clip').value=Math.round(view.clip*100);
  for(const key of ['isolate','wireframe','flipFaces'])$(key).checked=Boolean(view[key]);$('nativeBoundaries').checked=view.boundaries!==false;
}
function resetPicker(){clearCoordinate();rawPickWorld=null;nearbyCandidates=[];$('search').value='';$('hemisphere').value='all';setPickerMode('search');}
function rememberVolume(){
  if(mode==='volume'&&volume)volumeSession={labels,selected,selectedIds:new Set(selectedIds),point:[...slices.world],source:state.source,ready,view:viewSnapshot()};
}
function showVolume(){
  if(mode==='volume')return;
  clearHoverPreview();
  ++loadToken;
  nativeSession.labels=labels;nativeSession.selectedIds=new Set(selectedIds);nativeSession.view=viewSnapshot();mode='volume';scene.setNativeVisible(false);
  if(!volume){if(atlasLibrary)loadCatalogAtlas(ANATOMICAL_ATLAS);else loadDemo();return;}
  const saved=volumeSession;labels=saved?.labels||new Map();selected=saved?.selected??null;selectedIds=new Set(saved?.selectedIds||[]);ready=Boolean(saved?.ready);state.source=saved?.source||'demo';
  if(saved?.view)restoreView(saved.view);updateModeUI();refreshDatasetInfo();resetPicker();updateLabels();selectRegion(selected,saved?.point,false,{ids:selectedIds});slices.render();document.body.dataset.ready=ready?'true':'partial';
}
async function showNative(){
  if(mode==='surface')return;
  clearHoverPreview();
  cancelActiveCustomAnalysis();
  if(!nativeSession){loadNativeDemo();return;}
  const token=++loadToken;
  while(worker||smoothingBusy){await new Promise(resolve=>setTimeout(resolve,25));if(token!==loadToken)return;}
  if(token!==loadToken)return;
  rememberVolume();mode='surface';labels=nativeSession.labels||nativeSession.dataset.labels;selected=nativeSession.selected;selectedIds=new Set(nativeSession.selectedIds||[]);ready=true;state.source=nativeSession.source;
  scene.setNativeVisible(true);restoreView(nativeSession.view);updateModeUI();refreshDatasetInfo();resetPicker();updateLabels();selectNativeRegion(selected,nativeSession.point,false,{ids:selectedIds});document.body.dataset.ready='true';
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
  nativeSession={dataset,labels:dataset.labels,selected:null,selectedIds:new Set(),point:null,view,source};mode='surface';labels=dataset.labels;selected=null;selectedIds=new Set();multiSelectMode=false;ready=true;state.source=source;
  restoreView(view);updateModeUI();refreshDatasetInfo();resetPicker();updateLabels();selectNativeRegion(null);$('loading').hidden=true;document.body.dataset.ready='true';return true;
}
async function loadNativeDemo(){
  const token=++loadToken;$('nativeMode').disabled=true;$('nativeDemo').disabled=true;
  const hadLoading=!$('loading').hidden;
  if(!hadLoading){$('loadingText').textContent=uiLanguage==='en'?'Loading surface template…':'正在载入表面模板…';$('progress').removeAttribute('value');$('cancelBuild').disabled=true;$('loading').hidden=false;}
  try{
    const definition=surfaceAssets.manifest.demo,templateId=$('nativeTemplate').value||definition.templateId;
    const templateDefinition=surfaceAssets.manifest.templates.find(item=>item.id===templateId);
    if(!templateDefinition)throw Error('请先选择一个内置标准模板，再载入配套演示。');
    const templatePromise=surfaceAssets.template(templateId);
    const inputsPromise=templateId===definition.templateId
      ? (async()=>{
          const raw=await surfaceAssets.bytes(definition.file);
          const file=new File([raw],definition.file,{type:'application/octet-stream'});
          const parsed=await parseSurfaceLabelFile(file);
          return [{parsed,sourceFile:{name:file.name,bytes:raw}}];
        })()
      : (async()=>{
          const files=Object.entries(templateDefinition.demoLabels||{});
          if(!files.length)throw Error('所选模板没有配套的内置演示标签。');
          return Promise.all(files.map(async([hemisphere,item])=>{
            const raw=await surfaceAssets.bytes(item.file);
            const file=new File([raw],item.file,{type:'application/octet-stream'});
            const parsed=await parseSurfaceLabelFile(file);
            return {parsed,hemisphere,sourceFile:{name:file.name,bytes:raw}};
          }));
        })();
    const networkPromise=atlasLibrary
      ? atlasLibrary.getNetworkResults(SCHAEFER_ATLAS).catch(()=>{if(token===loadToken)toast('表面标签已读取，网络结果暂时无法载入。');return null;})
      : Promise.resolve(null);
    const [template,inputs,network]=await Promise.all([templatePromise,inputsPromise,networkPromise]);
    if(token!==loadToken)return;
    const dataset=createSurfaceDataset(inputs,template,{name:templateId===definition.templateId?definition.name:`Schaefer 2018 · 100 分区 · ${template.name}`});
    if(network)dataset.atlasResults={network,functional:null};
    if(await commitNative(dataset,'demo',token))$('nativeImportDialog').close();
  }catch(e){if(token===loadToken&&!hadLoading)$('loading').hidden=true;toast(`表面演示读取失败：${e.message}`);}
  finally{$('nativeMode').disabled=false;$('nativeDemo').disabled=false;$('cancelBuild').disabled=false;}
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
    }else template=await surfaceAssets.template($('nativeTemplate').value);
    const inputs=nativePending.map((input,index)=>({...input,hemisphere:$('nativeFileAssignments').querySelector(`select[data-file-index="${index}"]`)?.value}));
    const dataset=createSurfaceDataset(inputs,template,{mapIndex:Number($('nativeMap').value),name:inputs.map(input=>input.sourceFile.name).join(' + ')});
    if(await commitNative(dataset,'user',token))$('nativeImportDialog').close();
  }catch(e){errorAt('nativeImportError',e);}finally{button.disabled=false;button.textContent='载入表面标签';}
}
function pickLocation(id,point,reveal=false,{additive=false}={}){
  namedReference=null;renderNameNotice();
  const isAdditive=Boolean(additive||multiSelectMode);
  if(activeLens!=='probe'&&!isAdditive&&id!==null&&id!==undefined&&selectedIds.size===1&&selected===id){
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
    if(isStreamlineVolume()){
      const located=scene?.tractLayer?.lookupCoordinate(probePoint)||{point:probePoint,id:id??null,ids:id?[id]:[],candidates:[]};
      const hitId=id??located.id??null;
      const hitIds=located.ids?.length?(hitId&&!located.ids.includes(hitId)?[hitId,...located.ids]:located.ids):(hitId?[hitId]:[]);
      coordinateFocus={point:probePoint,id:hitId,ids:hitIds,candidates:located.candidates||[]};
      rawPickWorld=[...probePoint];nearbyCandidates=coordinateFocus.candidates;
      compareAtPoint(probePoint,true);
      renderCoordinateProfile(true);
      selectRegion(hitId,probePoint,true);
      scene?.setCoordinateMarker(probePoint,hitId);
      syncLensUI();setPickerMode('position');setSidebar(false);return;
    }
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
    const removing=isAdditive&&selectedIds.has(id);
    if(removing)sound.playLensSwitch();else playRegionSound(id);
    rawPickWorld=[...point];nearbyCandidates=nativePositionCandidates(id);
    selectRegion(id,point,reveal,{additive:isAdditive});
    if(removing&&selected===null)suppressedHoverId=id;
    setPickerMode('position');setSidebar(false);return;
  }
  if(!volume||!Array.isArray(point))return;
  const removing=isAdditive&&selectedIds.has(id);
  if(removing)sound.playLensSwitch();else playRegionSound(id);
  rawPickWorld=[...point];
  nearbyCandidates=isStreamlineVolume()?(scene?.tractLayer?.lookupCoordinate(rawPickWorld)?.candidates||[]):locationCandidates(volume,rawPickWorld,{hitId:id});
  if(!removing)compareAtPoint(point);
  selectRegion(id,point,reveal||Boolean(crossAtlas),{additive:isAdditive});
  if(removing&&selected===null)suppressedHoverId=id;
  setPickerMode('position');setSidebar(false);
}
function openPositionCandidates(){
  if(mode==='surface'){
    if(!rawPickWorld&&selected!==null){rawPickWorld=[...nativeSession.dataset.regions.find(r=>r.id===selected).anchor];nearbyCandidates=nativePositionCandidates(selected);}
    setPickerMode('position');setSidebar(true);return;
  }
  if(!volume)return;
  if(!rawPickWorld&&selected!==null){
    if(isStreamlineVolume()){
      const selReg=volume.regions.find(r=>r.id===selected);
      rawPickWorld=selReg?[...selReg.center]:[0,0,0];
      nearbyCandidates=scene?.tractLayer?.lookupCoordinate(rawPickWorld)?.candidates||[];
    }else{
      rawPickWorld=[...slices.world];nearbyCandidates=locationCandidates(volume,rawPickWorld,{hitId:selected});
    }
  }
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
  const s=t(),query=parsed.kind!=='name', allowed=query&&Boolean(coordinateVolume());
  const activeSpaceTag=isAnimalEdition?(volume?.atlasEntry?.space||'Stereotaxic'):'MNI152';
  $('hemisphere').hidden=query;
  tactileSettings?.syncSegmented();
  $('locateCoordinate').hidden=!query;
  $('locateCoordinate').disabled=!allowed||parsed.kind!=='coordinate';
  $('locateCoordinate').textContent=mode==='surface'?s.locateSwitchVolume:s.locate;
  $('search').setAttribute('aria-invalid',String(parsed.kind==='invalid'));
  $('coordinateHint').textContent=parsed.kind==='invalid'?s.coordHintInvalid
    :!query?(isAnimalEdition?s.coordHintAnimal:s.coordHintDefault)
    :allowed?`${formatPoint(parsed.point)} mm · ${activeSpaceTag}`
    :s.coordHintNeedMni;
}

function currentShareUrl(){
  if(mode==='surface'){
    if(nativeSession?.source!=='demo'||selected===null)return null;
    return buildShareUrl({locationHref:location.href,mode:'surface',regionId:selected,regionIds:[...selectedIds],lang:uiLanguage});
  }
  if(!volume||(state.source!=='atlas'&&state.source!=='demo'))return null;
  if(!coordinateFocus&&selected===null)return null;
  const atlasId=volume?.atlasEntry?.id||(state.source==='demo'?SCHAEFER_ATLAS:null);
  const coordParam=volume?.atlasEntry?.space&&volume.atlasEntry.space!=='MNI152NLin6Asym'?'coord':'mni';
  return buildShareUrl({
    locationHref:location.href,
    mode:'volume',
    atlasId,
    regionId:selected,
    regionIds:[...selectedIds],
    coordinate:coordinateFocus?.point||null,
    coordParam,
    lens:activeLens,
    lang:uiLanguage,
  });
}

function topYeo7Summary(){
  if(selected===null||isPureAnatomyVolume()||isAnimalEdition)return null;
  try{
    const analysis=getRegionAnalysis(regionContext(selected),functionalAssociations,networkOverlap);
    const rows=analysis?.network?.rows?.yeo7;
    if(!Array.isArray(rows)||!rows.length)return null;
    const top=rows[0];
    const name=uiLanguage==='en'?(top.name_en||`Network ${top.id}`):(top.name_zh||top.name_en||`网络 ${top.id}`);
    const pct=Number.isFinite(top.fraction)?`${Math.round(Math.min(1,top.fraction)*100)}%`:'';
    return pct?`${name} ${pct}`:name;
  }catch{return null;}
}

function emitEmbedState({immediate=false}={}){
  if(!embedBridge||suppressBridgeEmit)return;
  const label=selected!==null?labels.get(selected):null;
  const atlasId=mode==='volume'?volume?.atlasEntry?.id||(state.source==='demo'?SCHAEFER_ATLAS:null):null;
  const space=mode==='volume'?(volume?.atlasEntry?.space||'MNI152NLin6Asym'):null;
  const coordParam=space&&space!=='MNI152NLin6Asym'?'coord':'mni';
  embedBridge.notifyState({
    ack:lastCompletedBridgeSeq,
    autoAtlas: lastAtlasChangeAuto,
    edition:isAnimalEdition?'animal':'human',
    mode,
    atlasId,
    atlasTitle:mode==='volume'?(volume?.atlasEntry?atlasTitleForLanguage(volume.atlasEntry,uiLanguage):volume?.name||null):nativeSession?.dataset?.name||null,
    space,
    coordParam,
    regionId:selected,
    regionIds:[...selectedIds],
    regionName:selected!==null?displayName(selected):null,
    regionNameZh:label?.nameZh||null,
    regionNameEn:label?.nameEn||label?.name||null,
    yeo7:topYeo7Summary(),
    coordinate:coordinateFocus?.point?[...coordinateFocus.point]:null,
    shareUrl:currentShareUrl(),
    lang:uiLanguage,
    crossAtlas:crossAtlas?.rows?crossAtlas.rows.map(row=>({
      atlasId:row.entry.id,
      atlasTitle:atlasTitleForLanguage(row.entry,uiLanguage),
      hits:row.ids.length?row.ids.map(id=>regionName(row.labels.get(id),id,language)):[],
    })):null,
  },{immediate});
}

function syncShareLinkButton(){
  const btn=$('copyShareLink');
  if(!btn)return;
  const url=currentShareUrl();
  btn.hidden=!url;
  if(!btn.classList.contains('copied'))btn.textContent=t().copyLinkBtn;
  emitEmbedState();
}

async function copyCurrentShareLink(){
  const url=currentShareUrl();
  if(!url)return;
  let copied=false;
  try{
    if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(url);copied=true;}
  }catch{/* fallback below */}
  if(!copied){
    try{
      const ta=document.createElement('textarea');
      ta.value=url;ta.setAttribute('readonly','');ta.style.cssText='position:fixed;top:-9999px;opacity:0';
      document.body.append(ta);ta.select();copied=document.execCommand('copy');ta.remove();
    }catch{/* ignore */}
  }
  const btn=$('copyShareLink');
  if(copied){
    sound.playLensSwitch();
    if(btn){
      clearTimeout(copyLinkTimer);
      btn.classList.add('copied');btn.textContent=t().copyLinkCopied;
      copyLinkTimer=setTimeout(()=>{btn.classList.remove('copied');btn.textContent=t().copyLinkBtn;},1600);
    }
    toast(t().copyLinkToast);
  }else{
    toast(url);
  }
}

function locateCoordinatePoint(point,{silent=false}={}){
  const target=coordinateVolume();
  if(!target||!Array.isArray(point)||point.length!==3)return false;
  const located=target.format==='streamlines'
    ? scene?.tractLayer?.lookupCoordinate(point)
    : lookupCoordinate(target,point);
  if(!located)return false;
  namedReference=null;
  if(mode==='surface')showVolume();
  multimodal?.exit();
  activeLens='probe';
  if(!silent)sound.playPointProbe({hemisphere:located.point[0]<0?'left':located.point[0]>0?'right':null});
  coordinateFocus=located;rawPickWorld=[...located.point];nearbyCandidates=located.candidates;
  compareAtPoint(located.point,true);
  renderCoordinateProfile(true);
  selectRegion(located.id,located.point,true);
  setSearchReveal(true);
  scene?.setCoordinateMarker(located.point,located.id);scene?.revealCoordinate();
  syncLensUI();setPickerMode('position');setSidebar(false);inspector.focusCard();
  return true;
}

function locateFromSearch(){
  const parsed=parseCoordinateQuery($('search').value), target=coordinateVolume();
  if(parsed.kind!=='coordinate'||!target)return;
  if(!locateCoordinatePoint(parsed.point)){
    $('coordinateHint').textContent=t().coordOutOfBounds;
    $('search').setAttribute('aria-invalid','true');
  }
}

function renderCoordinateProfile(open=false){
  const s=t(),sep=uiLanguage==='en'?', ':'、';
  renderNameNotice();
  $('coordinateProfile').hidden=!coordinateFocus;
  inspector.setCoordinate(Boolean(coordinateFocus||crossAtlas),{reveal:open});
  updateSelectedSwatch();syncLensUI();syncShareLinkButton();
  if(!coordinateFocus)return;
  const focus=coordinateFocus, nearby=focus.candidates.filter(candidate=>candidate.relation==='nearby'||candidate.relation==='surface-neighbor');
  const animalCoordHeading=uiLanguage==='en'?(volume?.spaceLabelEn||s.coordTitleAnimal):(volume?.spaceLabelZh||s.coordTitleAnimal);
  $('coordinateHeadingTitle').textContent=focus.surface||mode==='surface'?s.coordTitleSurface:isAnimalEdition?animalCoordHeading:s.coordTitle;
  $('coordinatePoint').textContent=formatPoint(focus.point)+' mm';
  $('coordinateHit').textContent=focus.id===null?s.noHitLabel:s.hitLabel(focus.ids.map(displayName).join(sep));
  $('coordinateNearbyLabel').textContent=s.nearbyCount(nearby.length);
  if(open)$('coordinateNearby').open=nearby.length>0&&!crossAtlas;
  const fragment=document.createDocumentFragment();
  for(const candidate of nearby){
    const button=document.createElement('button');button.type='button';button.className='coordinate-candidate';
    const name=document.createElement('span'),distance=document.createElement('span');
    name.textContent=displayName(candidate.id);distance.textContent=Number.isFinite(candidate.distanceMM)?candidate.distanceMM.toFixed(1)+' mm':s.neighborTag;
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
  namedReference=null;renderNameNotice();
  if(crossAtlas){crossAtlas=null;renderCrossAtlas();inspector.setCoordinate(Boolean(coordinateFocus));}
  if(!coordinateFocus){syncLensUI();return;}
  if(selected===null)setSearchReveal(false);
  coordinateFocus=null;rawPickWorld=null;nearbyCandidates=[];
  scene?.setCoordinateMarker(null);renderCoordinateProfile();syncLensUI();
}

function renderCrossAtlas(){
  const s=t(),sep=uiLanguage==='en'?', ':'、';
  const section=$('crossAtlasProfile'),list=$('crossAtlasRows'),meta=$('crossAtlasMeta');
  section.hidden=!crossAtlas;
  list.replaceChildren();
  if(!crossAtlas){if(meta)meta.textContent='';return;}
  if(meta)meta.textContent=crossAtlas.rows?s.crossAtlasCount(crossAtlas.rows.length):'…';
  const coordinate=crossAtlas.point.map(n=>Number(n.toFixed(2))).join(', ');
  $('crossAtlasPoint').textContent=coordinateFocus?crossAtlas.space:`${coordinate} mm · ${crossAtlas.space}`;
  if(!crossAtlas.rows){list.textContent=s.searchingPoint;return;}
  for(const row of crossAtlas.rows){
    const item=document.createElement('div'),name=document.createElement('dt'),hit=document.createElement('dd');
    name.textContent=`${atlasTitleForLanguage(row.entry,uiLanguage)} · ${atlasVersionForLanguage(row.entry,uiLanguage)}`;
    if(row.entry.tissue==='white-matter'){
      const badge=document.createElement('span');
      badge.className='cross-atlas-tissue-tag';
      badge.textContent=s.whiteMatterTag;
      name.append(badge);
    }
    hit.textContent=row.unavailable?s.atlasUnavailable:!row.inside?s.outOfAtlas:row.ids.length
      ?row.ids.map(id=>regionName(row.labels.get(id),id,language)).join(sep):s.unlabelledPoint;
    item.append(name,hit);list.append(item);
  }
  emitEmbedState();
}

function compareAtPoint(point,open=false){
  const space=volume?.atlasEntry?.space;
  if(!atlasLibrary||mode!=='volume'||!space||!atlasLibrary.entries.some(entry=>entry.id!==volume.atlasEntry.id&&entry.space===space))return;
  const query={point:[...point],space,rows:null};
  crossAtlas=query;renderCrossAtlas();$('crossAtlasProfile').open=open;inspector.setCoordinate(true);
  atlasLibrary.compare(point,space).then(rows=>{if(crossAtlas===query){query.rows=rows;renderCrossAtlas();}});
}

function activeAtlasId(){
  return mode==='volume' ? volume?.atlasEntry?.id || '' : '';
}
function atlasBadge(id){
  if(id==='glasser360')return 'Glasser 360';
  if(id==='brodmann')return 'Brodmann';
  return atlasTitleForLanguage(atlasLibrary?.entries.find(entry=>entry.id===id),uiLanguage)||id;
}
function nameElement(tag,text,className){
  const el=document.createElement(tag);
  el.textContent=text;
  if(className)el.className=className;
  return el;
}
function actionButton(text,action){
  const button=nameElement('button',text);
  button.type='button';
  button.onclick=action;
  return button;
}
function focusNamedRegion(id,{additive=false,ids=null}={}){
  clearCoordinate();
  setSearchReveal(true);
  setLens('region',{silent:true});
  const point=selectRegion(id,undefined,true,{additive,ids});
  if(point&&selectedIds.size<=1)scene?.focusRegion(selected,point);
  setSidebar(false);
}
async function loadSearchAtlas(atlasId, autoAtlas, stillRequested) {
  lastAtlasChangeAuto = Boolean(autoAtlas);
  $('atlasChoice').value = atlasId;
  if (!lastAtlasChangeAuto) persistLastAtlasId(atlasId, safeLocalStorage, atlasStorageKey);
  atlasPicker?.sync();
  await loadCatalogAtlas(atlasId, stillRequested);
}
async function openNamedParcel(row, { additive = false } = {}) {
  const sameAtlas = activeAtlasId() === row.atlasId;
  if (!sameAtlas) await loadSearchAtlas(row.atlasId, embedBridge?.embedded);
  if(activeAtlasId()!==row.atlasId)return false;
  focusNamedRegion(row.id,{additive:sameAtlas&&additive});
  return true;
}
async function openNamedParcels(rows,{additive=false}={}){
  const valid=(rows||[]).filter(Boolean);
  if(!valid.length)return false;
  const atlasId=valid[0].atlasId;
  const sameAtlas=activeAtlasId()===atlasId;
  if (!sameAtlas) await loadSearchAtlas(atlasId, embedBridge?.embedded);
  if(activeAtlasId()!==atlasId)return false;
  const ids=valid.map(row=>row.id);
  focusNamedRegion(ids[0],{additive:sameAtlas&&additive,ids});
  return true;
}
function isGlobalAdditivePick(event,atlasId){
  if(atlasId!==activeAtlasId()||selectedIds.size===0)return false;
  return Boolean(event?.shiftKey||event?.ctrlKey||event?.metaKey||$('globalAdditiveToggle')?.checked||multiSelectMode);
}
function bilingual(row){
  return [row.zh||row.nameZh,row.en||row.nameEn].filter(Boolean).join(' · ');
}
function refPoints(concept,side='all'){
  const rows=concept.atlasMatches.length?concept.atlasMatches:concept.peaks;
  const sides=new Set();
  return rows.filter(row=>{
    if(!row.mni || side!=='all'&&row.hemisphere!==side || sides.has(row.hemisphere))return false;
    sides.add(row.hemisphere);
    return true;
  });
}
function pointLabel(row){
  const side=row.hemisphere==='left'?t().hemiLeft:row.hemisphere==='right'?t().hemiRight:'MNI152';
  return side+' · '+row.mni.join(', ');
}
function pinReference(concept,row){
  if(!locateCoordinatePoint(row.mni))return false;
  namedReference={concept,row};
  renderNameNotice();
  return true;
}
function renderNameNotice() {
  const box = $('nomenclatureNotice');
  box.hidden = !namedReference;
  box.replaceChildren();
  if (!namedReference) return;
  const { concept, row, picker, autoSwitchedTo } = namedReference;
  if (autoSwitchedTo) {
    const prefix = uiLanguage === 'en' ? 'Auto-switched to ' : '已自动切换至 ';
    box.append(nameElement('small', prefix + atlasBadge(autoSwitchedTo)));
  }
  if (picker) {
    const label = '「' + picker.query + '」 · ' + t().switchCandidate;
    box.append(actionButton(label, () => {
      setPickerQuery(picker.query);
      globalAtlas = picker.atlas;
      setGlobalSide(picker.side);
      openGlobalSearch();
    }));
  }
  if (!concept || !row) return;
  const source = row.atlasId
    ? t().centroid.replace('NAME', atlasBadge(row.atlasId))
    : concept.mniSource === 'curated'
      ? (uiLanguage === 'en'
        ? `${concept.noteEn || t().curatedLandmark} (Beta)`
        : `${concept.noteZh || t().curatedLandmark}（测试）`)
      : t().empirical;
  const score = Number.isFinite(row.z) ? ' · Z = ' + row.z.toFixed(2) : '';
  box.append(nameElement('strong', bilingual(concept)), nameElement('small', source + score));
  const points = picker ? [] : refPoints(concept);
  if (points.length > 1) {
    for (const other of points) {
      const button = actionButton(pointLabel(other), () => pinReference(concept, other));
      button.setAttribute('aria-pressed', String(other.hemisphere === row.hemisphere));
      box.append(button);
    }
  }
  const target = [row, ...(concept.atlasMatches || [])].find(parcel =>
    parcel?.atlasId && parcel.atlasId !== activeAtlasId() &&
    Number.isInteger(parcel.id) &&
    (!row.hemisphere || row.hemisphere === 'all' || parcel.hemisphere === row.hemisphere)
  );
  if (target) {
    const label = t().exactParcel.replace('NAME', atlasBadge(target.atlasId));
    box.append(actionButton(label, () => openNamedParcel(target)));
  }
}
async function globalCoordinateAction(locate){
  if(!coordinateVolume()&&atlasLibrary){
    $('atlasChoice').value=ANATOMICAL_ATLAS;
    atlasPicker?.sync();
    await loadCatalogAtlas(ANATOMICAL_ATLAS);
  }
  const located=locate();
  if(!located)toast(t().coordOutOfBounds);
  return located;
}
function pickCandidate(action){
  return async event=>{
    const picker={query:globalInput.value,side:globalSide,atlas:globalAtlas};
    if(await action(event)){
      namedReference={...namedReference,picker};
      renderNameNotice();
    }
  };
}
function renderGlobalMatches(fragment,result){
  const s=t(), current=activeAtlasId();
  const groups=groupNomenclatureMatches(result,{atlasOrder:atlasLibrary?.entries.map(e=>e.id),currentAtlasId:current});
  const filters=$('globalAtlasFilters');
  if(!groups.some(group=>group.atlasId===globalAtlas))globalAtlas=null;
  function chip(id,label){
    const button=actionButton(label,()=>{
      globalAtlas=id;
      renderGlobalSearch();
      filters.querySelector('[aria-pressed=true]')?.focus();
    });
    button.dataset.filter=id??'all';
    button.setAttribute('aria-pressed',String(id===globalAtlas));
    filters.append(button);
  }
  if(groups.length)chip(null,s.allAtlases);
  for(const group of groups){
    const {atlasId,count}=group;
    const badge=atlasId?atlasBadge(atlasId):activeName();
    chip(atlasId,badge+' · '+count);
    if(globalAtlas!==null && globalAtlas!==atlasId)continue;
    const card=nameElement('div','','atlas-match-card');
    const head=nameElement('header','');
    head.append(nameElement('strong',badge),nameElement('small',String(count),'atlas-badge'));
    if(atlasId===current)head.append(nameElement('small',s.currentAtlas,'atlas-badge'));
    card.append(head);
    for(const row of group.rows){
      const el=nameElement('div','','parcel-pair-row');
      const text=nameElement('div','','parcel-title');
      text.append(nameElement('strong',row.labelZh||row.sourceBase),nameElement('span',row.labelEn||row.sourceBase),
        nameElement('small',row.matchKind==='partial'?s.partialName:row.matchKind==='exact'?s.exactMatch:s.synonym));
      const buttons=nameElement('div','','parcel-actions');
      for(const [side,label] of [['left','L · '+s.hemiLeft],['right','R · '+s.hemiRight],['midline',s.locate]]){
        const parcel=row[side];
        if(!parcel)continue;
        const button=actionButton(label,pickCandidate(event=>openNamedParcel(parcel,{additive:isGlobalAdditivePick(event,atlasId)})));
        button.className='hemi-pick-btn cross-result';
        button.dataset.atlas=atlasId;
        button.dataset.region=parcel.id;
        button.title=parcel.sourceName+' ('+parcel.id+')';
        buttons.append(button);
      }
      if(row.left&&row.right){
        const bilateralBtn=actionButton(s.bilateralPick,pickCandidate(event=>openNamedParcels([row.left,row.right],{additive:isGlobalAdditivePick(event,atlasId)})));
        bilateralBtn.className='hemi-pick-btn cross-result bilateral-pick-btn';
        bilateralBtn.dataset.atlas=atlasId;
        bilateralBtn.dataset.regions=`${row.left.id},${row.right.id}`;
        bilateralBtn.title=`${row.left.sourceName} + ${row.right.sourceName}`;
        buttons.append(bilateralBtn);
      }
      el.append(text,buttons);
      card.append(el);
    }
    fragment.append(card);
  }
  $('globalSearchStatus').textContent=s.pickerStatus(globalInput.value,groups.length);
  if(globalAtlas!==null)return;
  for(const concept of result.conceptMatches){
    const item=nameElement('div','','name-result concept-result concept-match-card');
    item.append(nameElement('strong',bilingual(concept)),nameElement('small',s.synonym+' · '+concept.matchedText));
    if(concept.partOf.length)item.append(nameElement('small',s.partOf+' · '+concept.partOf.join(' / ')));
    const points=refPoints(concept,result.hemisphere);
    const provenance = [
      concept.uberonId && s.ontology,
      points[0]?.atlasId && s.centroid.replace('NAME', atlasBadge(points[0].atlasId)),
      concept.mniSource === 'curated' &&
        (uiLanguage === 'en'
          ? `${concept.noteEn || s.curatedLandmark} (Beta)`
          : `${concept.noteZh || s.curatedLandmark}（测试）`),
      concept.mniSource === 'neuroquery' && s.empirical,
    ].filter(Boolean);
    item.append(nameElement('small',provenance.join(' · '),'atlas-badge'));
    for(const p of points){
      const button=actionButton((p.hemisphere==='left'?'L · ':p.hemisphere==='right'?'R · ':'')+s.refPoint+' ('+p.mni.join(', ')+')',pickCandidate(()=>globalCoordinateAction(()=>pinReference(concept,p))));
      item.append(button);
    }
    if(!points.length){
      const parents=concept.parentFallback.filter(p=>result.hemisphere==='all'||result.hemisphere===p.hemisphere);
      const parent=parents.find(p=>p.atlasId===activeAtlasId())||parents[0];
      if(parent)item.append(actionButton(s.partOf+' · '+bilingual(parent),pickCandidate(()=>openNamedParcel(parent))));
    }
    fragment.append(item);
  }
}

function renderList(){
  const template=activeAtlasId()?atlasBadge(activeAtlasId()):activeName();
  $('sidebarAtlasSubtitle').textContent=template?t().templatePrefix+template:'';
  const en=uiLanguage==='en',s=t();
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
  const names=pickerMode==='search' && query && nomenclatureStore.data
    ?searchBrainNomenclature(nomenclatureStore.data,query,{currentAtlasId:activeAtlasId(),hemisphere:$('hemisphere').value}):null;
  const existingIds=new Set(rows.map(r=>r.entry.id));
  for(const match of names?.currentAtlasMatches||[]){
    if(existingIds.has(match.id))continue;
    const entry=catalog.find(r=>r.id===match.id);
    if(entry)rows.push({entry,kind:'synonym',matchedText:match.matchedText});
  }
  candidateIds=rows.map(row=>row.entry.id);
  const fragment=document.createDocumentFragment();
  rows.forEach(row=>{const r=row.entry,b=document.createElement('button'),isSelected=selectedIds.has(r.id);b.className='region-row'+(isSelected?' selected':'');b.dataset.id=r.id;b.setAttribute('aria-pressed',String(isSelected));b.style.setProperty('--region-color',colorFor(r.id));
    const dot=document.createElement('span');dot.className='swatch';const label=document.createElement('span'),name=document.createElement('span');name.className='name';name.textContent=displayName(r.id);label.append(name);
    const explanation=row.location
      ?(row.location.relation==='hit'?(en?'Clicked parcel':'点击区域'):row.location.relation==='contains'?(en?'Containing voxel':'所在体素'):row.location.relation==='surface-neighbor'?(en?'Adjacent parcel':'相邻分区'):(en?'Nearby region':'附近脑区'))
      :!query?'':row.kind==='synonym'?s.synonym+' · '+row.matchedText:row.kind==='alias'?(en?`Alias: ${row.matchedText}`:`别名：${row.matchedText}`):row.matchScope==='network'?(en?'Network parcel':'网络相关分区'):row.matchScope==='component'?(en?'Component match':'名称片段相关'):row.matchScope==='anatomical-related'?(en?'Related anatomy':'相关解剖分区'):row.kind==='fuzzy'?(en?'Approximate match':'近似名称'):row.kind==='partial'?(en?'Partial match':'名称相关'):(en?'Name match':'名称匹配');
    if(explanation){const reason=document.createElement('span');reason.className='match-reason';reason.textContent=explanation;label.append(reason);}
    b.title=`${r.canonicalName} · ID ${r.id}${row.matchedText?(en?'\nMatched: ':'\n匹配词：')+row.matchedText:''}`;
    const id=document.createElement('span');id.className='id';id.textContent=r.id;b.append(dot,label,id);b.onclick=event=>{
      const isAdditive=Boolean(event?.shiftKey||event?.ctrlKey||event?.metaKey||multiSelectMode);
      const point=coordinateFocus&&row.location?.relation==='contains'?coordinateFocus.point:row.location?.point;
      if(!row.location||row.location.relation!=='contains')clearCoordinate();
      if(!row.location){rawPickWorld=null;nearbyCandidates=[];}
      const removing=isAdditive&&selectedIds.has(r.id);
      if(removing)sound.playLensSwitch();else playRegionSound(r.id);
      if(pickerMode==='search')setSearchReveal(Boolean(query));
      const chosen=selectRegion(r.id,point,true,{additive:isAdditive});
      if(!row.location&&chosen&&!isAdditive)scene?.focusRegion(r.id,chosen);
      if(!isAdditive)setSidebar(false);
    };fragment.append(b);
  });

  $('regionList').replaceChildren(fragment);if(!rows.length){const p=document.createElement('p');p.className='candidate-empty';p.textContent=pickerMode==='position'?s.emptyPosition:s.emptySearch;$('regionList').append(p);}
  $('listCount').textContent=pickerMode==='position'?s.listCountPosition(rows.length):s.listCountMatch(rows.length,Boolean(query));
}
function closestVoxel(region){
  if(region.anchor)return region.anchor;
  const d=volume.dims,b=region.bounds,c=region.center,data=regionLabelData(volume,region.id);let best=Infinity,result=c;
  for(let z=b[2];z<=b[5];z++)for(let y=b[1];y<=b[4];y++)for(let x=b[0];x<=b[3];x++)if(data[x+d[0]*(y+d[1]*z)]===region.id){const dist=(x-c[0])**2+(y-c[1])**2+(z-c[2])**2;if(dist<best){best=dist;result=[x,y,z];}}
  region.anchor=result;return result;
}
function selectRegion(id,point,reveal=false,{additive=false,ids=null,keepSelection=false}={}){
  if(mode==='surface')return selectNativeRegion(id,point,reveal,{additive,ids,keepSelection});
  if(!volume)return;
  const validIds=new Set(volume.regions.map(row=>row.id));
  const {nextPrimary,nextIds}=resolveSelectionSet(id,validIds,{additive,ids,keepSelection});
  if(nextPrimary===null)setSearchReveal(false);
  else hoveredPreviewId=null;
  setHoverRegionPill(null);
  const r=nextPrimary!==null?volume.regions.find(row=>row.id===nextPrimary):null;
  selected=r?nextPrimary:null;
  selectedIds=r?nextIds:new Set();
  if(selectedIds.size>0)ensureSelectedHemispheresVisible(selectedIds);
  scene?.select(selected,selectedIds);
  if(r){
    const s=t(),loc=localeCode();
    if(isStreamlineVolume()){
      point=point||[...r.center];
      $('selectedId').textContent=`ID ${selected}`;$('selectedName').textContent=displayName(selected);$('detailName').textContent=displayName(selected);$('detailId').textContent=selected;$('selectionHint').textContent=labels.has(selected)?s.originalNamePrefix(nameFor(selected)):s.noLabelHint;$('detailAliases').textContent=[...new Set([labels.get(selected)?.nameZh,labels.get(selected)?.nameEn,...(labels.get(selected)?.aliases||[])].filter(Boolean))].join(' · ')||s.noAliases;
      $('voxelCount').textContent=(r.count||0).toLocaleString(loc);
      $('regionVolume').textContent=Number.isFinite(r.meanLengthMm)?`${r.meanLengthMm.toFixed(1)} mm`:'—';
      $('worldCoord').textContent=point.map(n=>n.toFixed(1)).join(', ');
    }else{
      if(point&&slices.sample(point,selected)!==selected){
        const ijk=worldToVoxel(volume,point).map(Math.round),d=volume.dims,data=regionLabelData(volume,selected);let best=Infinity,inside;
        for(let z=ijk[2]-2;z<=ijk[2]+2;z++)for(let y=ijk[1]-2;y<=ijk[1]+2;y++)for(let x=ijk[0]-2;x<=ijk[0]+2;x++){
          if(x<0||y<0||z<0||x>=d[0]||y>=d[1]||z>=d[2]||data[x+d[0]*(y+d[1]*z)]!==selected)continue;
          const candidate=voxelToWorld(volume,[x,y,z]),dist=candidate.reduce((sum,n,axis)=>sum+(n-point[axis])**2,0);if(dist<best){best=dist;inside=candidate;}
        }
        point=inside||voxelToWorld(volume,closestVoxel(r));
      }
      point=point||voxelToWorld(volume,closestVoxel(r));$('selectedId').textContent=`ID ${selected}`;$('selectedName').textContent=displayName(selected);$('detailName').textContent=displayName(selected);$('detailId').textContent=selected;$('selectionHint').textContent=labels.has(selected)?s.originalNamePrefix(nameFor(selected)):s.noLabelHint;$('detailAliases').textContent=[...new Set([labels.get(selected)?.nameZh,labels.get(selected)?.nameEn,...(labels.get(selected)?.aliases||[])].filter(Boolean))].join(' · ')||s.noAliases;$('voxelCount').textContent=r.count.toLocaleString(loc);$('regionVolume').textContent=(r.count*volume.voxelVolume).toLocaleString(loc,{maximumFractionDigits:1});$('worldCoord').textContent=point.map(n=>n.toFixed(1)).join(', ');
    }
  }else{const s=t();$('selectedId').textContent=s.unselected;$('selectedName').textContent=s.selectARegion;$('detailName').textContent='—';$('detailId').textContent='—';$('selectionHint').textContent='—';for(const key of ['voxelCount','regionVolume','worldCoord'])$(key).textContent='—';$('selectedColor').style.background='var(--control)';}
  if(r)ensureFunctionalResults();
  $('clearSelection').disabled=!r;$('regionDetails').disabled=!r;$('relatedRegions').disabled=!r;
  if(!isStreamlineVolume())slices.select(selected,point,selectedIds);
  $('exportMesh').disabled=!r||!canExportSelection()||smoothingBusy;
  document.querySelectorAll('.region-row').forEach(b=>{const active=selectedIds.has(Number(b.dataset.id));b.classList.toggle('selected',active);b.setAttribute('aria-pressed',String(active));});
  syncMultiSelectUI();updateSelectedSwatch();syncLensUI();inspector.select(selected,{reveal});analysisUI.refresh();functionExplorer.renderResults();syncShareLinkButton();
  if (r && !isAnimalEdition && !isWhiteMatterVolume()) {
    loadGmWmConnectivity();
  }
  multimodal?.syncSelection();
  gmWmUI?.refresh();
  return point;
}
function updateLabels(){
  multimodal?.atlasChanged();
  const regions=activeRegions();if(!regions.length)return;
  catalog=buildRegionCatalog(regions,labels,{atlasName:activeName()});
  if(mode==='volume')scene?.setRegionHemispheres(new Map(regions.map(r=>[r.id,inferHemisphere(labels.get(r.id))]).filter(([,side])=>side)));
  hemisphereControls.refresh();
  if(mode==='surface'){scene?.nativeLayer?.setRegionColors(regions.map(r=>[r.id,colorFor(r.id)]));if(scene)scene.needsRender=true;}
  else if(!isStreamlineVolume()){regions.forEach(r=>scene?.setRegionColor(r.id,colorFor(r.id)));slices.render();}
  const matched=regions.filter(r=>labels.has(r.id)).length,extra=[...labels.keys()].filter(id=>id!==0&&!regions.some(r=>r.id===id)).length;
  $('labelMatch').textContent=`${matched}/${regions.length}`;
  if(selected!==null)selectRegion(selected,mode==='surface'?nativeSession.point:isStreamlineVolume()?undefined:slices.world,false,{keepSelection:true});
  analysisUI?.updateHighlightOptions();
  functionExplorer.refresh();renderList();renderCoordinateProfile();
  if(matched<regions.length||extra)toast(`名称表匹配 ${matched}/${regions.length} 个脑区${extra?`；另有 ${extra} 个编号未出现在图谱中`:''}。`);
}
function updateDepthReveal(){
  const hidden=mode!=='volume'||Boolean(scene?.surfaceVisible);
  $('depthRevealSetting').hidden=hidden;
}
function syncExplodeUI(){
  const s=t();
  const st=scene?.explodeState||{factor:0,supported:false,reason:'no-regions'};
  const pct=Math.round((st.factor||0)*100);
  const active=st.supported&&pct>0;
  const toggle=$('explodeToggle');
  if(toggle){
    toggle.hidden=!st.supported;
    toggle.classList.toggle('active',active);
    toggle.setAttribute('aria-pressed',String(active));
    toggle.title=active?(uiLanguage==='en'?`Exploded ${pct}% (click to collapse)`:`已拆解 ${pct}%（点击合拢恢复）`):(uiLanguage==='en'?'Explode or collapse parcels':'将脑区按原形态向四周拆开或合拢');
  }
  const slider=$('explodeFactor'),val=$('explodeFactorValue'),openBtn=$('explodeOpenBtn'),closeBtn=$('explodeCloseBtn'),note=$('explodeNote');
  if(slider){slider.value=String(pct);slider.disabled=!st.supported;}
  if(val)val.textContent=`${pct}%`;
  if(openBtn)openBtn.disabled=!st.supported;
  if(closeBtn)closeBtn.disabled=!st.supported||pct===0;
  if(note){
    note.hidden=st.supported;
    note.textContent=st.supported
      ?s.explodeNote
      :st.reason==='native-surface'?s.explodeNoteSurface:s.explodeNoteExternal;
  }
  const explodeBlock=$('explodeControlBlock');
  if(explodeBlock)explodeBlock.title=st.supported?s.explodeNote:'';
  syncShellStylePlacement();
}
function applyExplode(factor,{animate=false,playSound=false}={}){
  if(!scene)return;
  const prev=scene.explodeState.factor>0;
  scene.setExplode(factor,{animate});
  const next=scene.explodeState.factor>0;
  syncExplodeUI();
  gmWmUI?.refresh();
  coordTableUI?.refresh();
  if(playSound&&prev!==next)sound.playDrawerToggle(next);
}
function surfaceMode(enabled) {
  if (mode !== 'volume') return;
  hasSurface = hasSurface || Boolean(scene?.surface);
  scene?.setSurfaceVisible(enabled);
  $('roiTab').classList.toggle('active', !enabled);
  $('surfaceTab').classList.toggle('active', enabled);
  $('roiTab').setAttribute('aria-pressed', String(!enabled));
  $('surfaceTab').setAttribute('aria-pressed', String(enabled));
  $('smoothing').disabled = enabled;
  $('smoothingHint').textContent = enabled ? t().smoothingHintSurface : t().smoothingHintVolume;
  updateDepthReveal();
  syncGlassBrainUI();
  updateSmoothingStatus();
  updateSmoothVoxUI();
  updateMeshRetentionUI();
  hemisphereControls.refresh();
  syncExplodeUI();
  multimodal?.atlasChanged();
}
let meshBuildToken=0;
function partitionRegionsForWorkers(regions,workerCount){
  const count=Math.max(1,Math.min(workerCount,regions.length));
  if(count===1)return [regions];
  const scored=regions.map(region=>{
    const b=region.bounds;
    const weight=b
      ? Math.max(1,(b[3]-b[0]+1)*(b[4]-b[1]+1)*(b[5]-b[2]+1))
      : Math.max(1,region.count||1);
    return {region,weight};
  });
  scored.sort((a,b)=>b.weight-a.weight);
  const buckets=Array.from({length:count},()=>({load:0,regions:[]}));
  for(const item of scored){
    let best=buckets[0];
    for(let i=1;i<buckets.length;i++)if(buckets[i].load<best.load)best=buckets[i];
    best.regions.push(item.region);
    best.load+=item.weight;
  }
  return buckets.map(b=>b.regions).filter(list=>list.length>0);
}
function stopWorker(){meshBuildToken++;if(worker){worker.terminate();worker=null;}ready=false;smoothingRequest++;smoothingBusy=false;$('loading').hidden=true;$('smoothing').disabled=Boolean(scene?.surfaceVisible);updateSmoothVoxUI();updateMeshRetentionUI();$('cancelBuild').disabled=false;}
async function buildVolumeMeshes(v,{preserveState=false}={}){
  if(!scene||!v)return;
  stopWorker();
  const buildToken=++meshBuildToken;
  if(preserveState)scene.resetRegionMeshes();
  state.generated=0;state.total=v.regions.length;state.meshCacheHit=false;
  const buildSmoothVox=smoothVox;
  const targetSmoothing=Number($('smoothing').value);
  const targetRetention=Number($('meshRetention').value);
  scene.options.smoothVox=buildSmoothVox;
  const s=t();
  const prefix=buildSmoothVox>0?s.buildingSmoothPrefix(buildSmoothVox):s.buildingMeshes;
  $('loading').hidden=false;$('smoothing').disabled=true;$('meshRetention').disabled=true;if($('smoothVox'))$('smoothVox').disabled=true;$('exportMesh').disabled=true;
  $('progress').value=0;$('loadingText').textContent=`${prefix} 0 / ${v.regions.length}`;
  document.body.dataset.ready='building';

  const sentinel={terminate(){}};
  worker=sentinel;

  const cacheKey=buildMeshCacheKey(v,{smoothVox:buildSmoothVox,smoothingLevel:targetSmoothing,meshRetention:targetRetention});
  if(cacheKey){
    const cachedRegions=await loadCachedAtlasMeshes(cacheKey);
    if(buildToken!==meshBuildToken||volume!==v||smoothVox!==buildSmoothVox)return;
    if(cachedRegions&&cachedRegions.length===v.regions.length){
      worker=null;
      for(const meshPayload of cachedRegions){
        scene.addRegion(meshPayload,colorFor(meshPayload.id));
        if(selectedIds.has(meshPayload.id))$('exportMesh').disabled=false;
      }
      state.generated=cachedRegions.length;
      state.meshCacheHit=true;
      $('progress').value=100;
      const smoothed=await applySmoothingLevel();
      if(buildToken!==meshBuildToken||volume!==v||smoothVox!==buildSmoothVox)return;
      ready=Boolean(smoothed);$('loading').hidden=true;$('cancelBuild').disabled=false;$('smoothing').disabled=Boolean(scene?.surfaceVisible);updateSmoothVoxUI();updateMeshRetentionUI();
      $('exportMesh').disabled=selected===null||!canExportSelection();
      $('meshStatus').textContent=`${t().regionsUnit(v.regions.length)}${ready?'':(uiLanguage==='en'?' · Smoothing incomplete':' · 平滑未完成')}`;
      document.body.dataset.ready=ready?'true':'partial';
      return;
    }
  }
  if(buildToken!==meshBuildToken||volume!==v||smoothVox!==buildSmoothVox)return;

  const preSmooth=buildSmoothVox>0&&targetRetention===1;
  const hwCores=Number(navigator.hardwareConcurrency)||4;
  const poolSize=Math.min(4,Math.max(2,Math.floor(hwCores/2)),v.regions.length);
  const chunks=partitionRegionsForWorkers(v.regions,poolSize);
  const blob=new Blob([__WORKER_SOURCE__],{type:'text/javascript'});
  const url=URL.createObjectURL(blob);
  const pool=chunks.map(()=>new Worker(url));
  URL.revokeObjectURL(url);
  const currentPool={pool,terminate(){for(const w of pool)w.terminate();}};
  worker=currentPool;

  const {dims,data,dataByRegion,affine}=v;
  const spacing=Math.min(...(v.spacing||[1]));
  const totalRegions=v.regions.length;
  let doneRegions=0;
  let finishedWorkers=0;
  let totalTriangles=0;

  const handleWorkerError=(message)=>{
    if(worker!==currentPool)return;
    stopWorker();
    $('meshStatus').textContent=`${uiLanguage==='en'?'Interrupted':'生成中断'} · ${state.generated}/${state.total}`;
    toast(message);
    $('notice').textContent=message+(uiLanguage==='en'?' Completed meshes remain viewable; slices keep the full atlas.':' 已完成的脑区网格仍可查看，切片保留完整图谱。');
    document.body.dataset.ready='partial';
  };

  for(let idx=0;idx<pool.length;idx++){
    const subWorker=pool[idx];
    const chunkRegions=chunks[idx];
    subWorker.onmessage=async({data:m})=>{
      if(worker!==currentPool)return;
      if(m.type==='mesh'){
        totalTriangles+=(m.indices?.length||0)/3;
        if(totalTriangles>6_000_000){
          handleWorkerError('整个图谱的网格超过 600 万个三角形，请先降低图谱分辨率。');
          return;
        }
        scene.addRegion(m,colorFor(m.id));
        if(selectedIds.has(m.id))$('exportMesh').disabled=false;
      }
      if(m.type==='progress'){
        doneRegions+=1;
        const cur=t(),curPrefix=buildSmoothVox>0?cur.buildingSmoothPrefix(buildSmoothVox):cur.buildingMeshes;
        state.generated=doneRegions;
        $('loadingText').textContent=`${curPrefix} ${doneRegions} / ${totalRegions}`;
        $('meshStatus').textContent=`${doneRegions} / ${cur.regionsUnit(totalRegions)}`;
        $('progress').value=(doneRegions/totalRegions)*100;
      }
      if(m.type==='done'){
        finishedWorkers+=1;
        if(finishedWorkers<pool.length)return;
        currentPool.terminate();worker=null;
        $('cancelBuild').disabled=true;
        if(!preSmooth)$('loadingText').textContent=t().smoothingRegions;
        const smoothed=await applySmoothingLevel();
        if(buildToken!==meshBuildToken||volume!==v||smoothVox!==buildSmoothVox)return;
        ready=Boolean(smoothed);$('loading').hidden=true;$('cancelBuild').disabled=false;$('smoothing').disabled=Boolean(scene?.surfaceVisible);updateSmoothVoxUI();updateMeshRetentionUI();
        $('exportMesh').disabled=selected===null||!canExportSelection();
        $('meshStatus').textContent=`${t().regionsUnit(v.regions.length)}${ready?'':(uiLanguage==='en'?' · Smoothing incomplete':' · 平滑未完成')}`;
        document.body.dataset.ready=ready?'true':'partial';
        if(ready&&cacheKey&&scene.options.meshRetention===1){
          const saveKey=buildMeshCacheKey(v,{smoothVox:buildSmoothVox,smoothingLevel:scene.options.smoothing,meshRetention:1});
          if(saveKey){
            const packed=packRegionMeshes(scene.regions.values(),{key:saveKey,smoothVox:buildSmoothVox,smoothingLevel:scene.options.smoothing});
            if(packed)setTimeout(()=>{saveCachedAtlasMeshes(packed);},80);
          }
        }
      }
      if(m.type==='error')handleWorkerError(m.message);
    };
    subWorker.onerror=e=>{
      if(worker!==currentPool)return;
      stopWorker();
      toast(`${uiLanguage==='en'?'Mesh build failed: ':'网格生成失败：'}${e.message}`);
    };
    let chunkDataByRegion=null;
    if(dataByRegion instanceof Map){
      chunkDataByRegion=new Map();
      for(const r of chunkRegions){
        const layerData=dataByRegion.get(r.id);
        if(layerData)chunkDataByRegion.set(r.id,layerData);
      }
    }
    subWorker.postMessage({
      type:'build',
      volume:{dims,data:chunkDataByRegion?.size===chunkRegions.length?null:data,dataByRegion:chunkDataByRegion,affine,regions:chunkRegions},
      smoothVox:buildSmoothVox,
      smoothingLevel:targetSmoothing,
      spacing,
      preSmooth,
    });
  }
}
async function loadVolume(v,newLabels,source='user'){
  clearHoverPreview();
  clearCoordinate();
  customAnalysis?.reset();
  mode='volume';scene?.setNativeVisible(false);
  stopWorker();volume=v;labels=newLabels||new Map();selected=null;selectedIds=new Set();multiSelectMode=false;hasSurface=false;state.source=source;state.generated=0;state.total=v.regions.length;
  const nextStyleKey=v.format==='streamlines'?'white-matter-streamlines':v.tissue==='white-matter'?'white-matter':isAnimalEdition?'animal-gray-matter':'gray-matter';
  if(nextStyleKey!==lastAppliedStyleKey){
    baseColorStyle=tissueColorStyles[nextStyleKey]||'ivory';
    $('colorStyle').value=baseColorStyle;
    if(functionExplorer?.active)functionExplorer.clear();
    scene?.setOptions({colorStyle:baseColorStyle});
    lastAppliedStyleKey=nextStyleKey;
  }
  if((v.tissue==='white-matter'||v.anatomyOnly||isAnimalEdition)&&activeLens==='function')setLens('region',{silent:true});
  updateModeUI();
  // Capture the frozen demo's original keys before users replace its name table.
  v.analysisNames=source==='demo'||source==='atlas'?new Map([...labels].map(([id,label])=>[id,label.name])):null;
  rawPickWorld=null;nearbyCandidates=[];pickerMode='search';
  if(v.format==='streamlines'){
    scene?.setTractDataset(v,labels);
    scene?.setOptions({clip:1,colorStyle:baseColorStyle});
    $('clip').value=100;
    $('search').value='';$('hemisphere').value='all';
    updateLabels();selectRegion(null);setPickerMode('search');
    refreshDatasetInfo();
    ready=true;
    state.generated=v.regions.length;
    $('loading').hidden=true;
    document.body.dataset.ready='true';
    updateSmoothVoxUI();updateMeshRetentionUI();hemisphereControls.refresh();syncExplodeUI();
    gmWmUI?.setOverlayEnabled(false);
    coordTableUI?.refresh();
    exportMenuExtras?.syncState();
    return;
  }
  scene?.clearOverlayTracts({ dispose: false });
  scene?.clearRegions();scene?.setVolume(v);scene?.setOptions({clip:1,colorStyle:baseColorStyle});$('clip').value=100;surfaceMode(false);slices.setVolume(v);syncSliceUnderlayUI({loadIfOpen:Boolean(inspector?.state?.panelOpen)});$('search').value='';$('hemisphere').value='all';
  updateLabels();selectRegion(null);setPickerMode('search');
  refreshDatasetInfo();
  gmWmUI?.refresh();
  coordTableUI?.refresh();
  exportMenuExtras?.syncState();
  if(!scene){toast('三维视图无法启动，体素切片仍可使用。');return;}
  buildVolumeMeshes(v,{preserveState:false});
}

function ensureFunctionalResults(){
  if(!atlasLibrary)return Promise.resolve(null);
  if(mode==='surface'){
    const session=nativeSession;
    if(!session||session.source!=='demo'||!session.dataset)return Promise.resolve(null);
    if(session.dataset.atlasResults?.functional)return Promise.resolve(session.dataset.atlasResults.functional);
    if(session.functionalPromise)return session.functionalPromise;
    session.functionalPending=true;
    const promise=atlasLibrary.getFunctionalResults(SCHAEFER_ATLAS).then(functional=>{
      session.dataset.atlasResults={...(session.dataset.atlasResults||{}),functional};
      session.functionalPending=false;
      if(nativeSession===session&&mode==='surface'){
        functionExplorer.refresh();analysisUI.refresh();
        if(pickerMode==='function')renderList();
        if(hoveredPreviewId!==null)handleHoverPreview(hoveredPreviewId);
        if($('regionDialog')?.open)analysisUI.renderDetails();
      }
      return functional;
    }).catch(error=>{
      session.functionalPending=false;
      session.functionalPromise=null;
      if(nativeSession===session&&mode==='surface'){
        analysisUI.refresh();
        if(pickerMode==='function')renderList();
        toast(`文献功能关联读取失败：${error.message}`);
      }
      return null;
    });
    session.functionalPromise=promise;
    return promise;
  }
  const target=volume;
  const entry=target?.atlasEntry;
  if(!target||!entry?.results?.functional)return Promise.resolve(null);
  if(target.atlasResults?.functional)return Promise.resolve(target.atlasResults.functional);
  if(target.functionalPromise)return target.functionalPromise;
  target.functionalPending=true;
  const promise=atlasLibrary.getFunctionalResults(entry.id).then(functional=>{
    target.atlasResults={...(target.atlasResults||{}),functional};
    target.functionalPending=false;
    if(volume===target&&mode==='volume'){
      functionExplorer.refresh();analysisUI.refresh();
      if(pickerMode==='function')renderList();
      if(hoveredPreviewId!==null)handleHoverPreview(hoveredPreviewId);
      if($('regionDialog')?.open)analysisUI.renderDetails();
    }
    return functional;
  }).catch(error=>{
    target.functionalPending=false;
    target.functionalPromise=null;
    if(volume===target&&mode==='volume'){
      analysisUI.refresh();
      if(pickerMode==='function')renderList();
      toast(`文献功能关联读取失败：${error.message}`);
    }
    return null;
  });
  target.functionalPromise=promise;
  return promise;
}

async function loadCatalogAtlas(id, stillRequested) {
  const token=++loadToken;
  if(!volume){$('loadingText').textContent='正在读取图谱';$('cancelBuild').disabled=true;$('loading').hidden=false;}
  try{
    const resource=await atlasLibrary.getVolume(id);
    if(token!==loadToken)return;
    // Exiting Beta while the native atlas downloads must leave the current atlas intact.
    if (stillRequested && !stillRequested()) {
      $('atlasChoice').value = activeAtlasId();
      atlasPicker?.sync();
      return;
    }
    const v = {
      ...resource.volume,
      atlasEntry: resource.entry,
      originalFiles: resource.originalFiles,
      verifiedAssets: resource.verifiedAssets,
      atlasPending: true,
      functionalPending: false,
      functionalPromise: null,
    };
    await loadVolume(v,resource.labels,id===SCHAEFER_ATLAS?'demo':'atlas');
    try{
      const network=await atlasLibrary.getNetworkResults(id);
      v.atlasResults={...(v.atlasResults||{}),network};
    }
    catch(error){if(volume===v&&mode==='volume')toast(`图谱已显示，网络结果读取失败：${error.message}`);}
    v.atlasPending=false;
    if(volume===v&&mode==='volume'){
      analysisUI.updateHighlightOptions();functionExplorer.refresh();analysisUI.refresh();renderList();emitEmbedState();
      coordTableUI?.refresh();
      exportMenuExtras?.syncState();
      if(selected!==null||activeLens==='function'||pickerMode==='function'||hoveredPreviewId!==null)ensureFunctionalResults();
    }
  }catch(error){
    if(token!==loadToken)return;
    if(!volume)$('loading').hidden=true;
    $('atlasChoice').value=volume?.atlasEntry?.id||'';
    atlasPicker?.sync();
    toast(`图谱读取失败：${error.message}`);
  }
}

async function loadDemo(){
  if(atlasLibrary)return loadCatalogAtlas(SCHAEFER_ATLAS);
  if(__ATLAS_CATALOG__.length){toast('多图谱版请通过本地服务器打开。');return;}
  const token=++loadToken;
  try{
    const demoOriginalBytes = Uint8Array.from(atob(__DEMO_NIFTI__), char => char.charCodeAt(0));
    const v = await parseNifti(demoOriginalBytes, 'Schaefer 2018 · 100 分区 · MNI152 · 2 mm');
    v.demoOriginalBytes = demoOriginalBytes;
    const expectedHash = functionalAssociations?.atlas?.sha256;
    if (expectedHash && globalThis.crypto?.subtle) {
      const sha256 = await sha256Bytes(demoOriginalBytes);
      if (sha256 !== expectedHash) throw Error('内置图谱 SHA-256 校验失败。');
      v.verifiedAssets = [{
        name: SCHAEFER_FILENAME,
        file: `demo/${SCHAEFER_FILENAME}`,
        sha256,
        bytes: demoOriginalBytes.byteLength,
        kind: 'nifti',
      }];
    }
    v.warnings.push('内置演示仅覆盖大脑皮层，不含小脑和皮层下区域。');
    if(token===loadToken)await loadVolume(v,parseLabels(__DEMO_LABELS__),'demo');
  }catch(error){
    toast(`演示数据读取失败：${error.message}`);
    if(token===loadToken){const v=makeSyntheticAtlas();await loadVolume(v,v.labels,'synthetic');}
  }
}

const anchoredPopovers = [
  ['displaySettings', 'settingsButton', false],
  ['exportMenu', 'exportButton', false],
  ['downloadsMenu', 'downloadsButton', false],
  ['supportMenu', 'supportButton', false],
  ['networkFilterPopover', 'networkFilterBtn', true],
];

let mobileMoreOpen=false;
function closeMobileMoreMenu(){
  if(!mobileMoreOpen)return;
  mobileMoreOpen=false;
  const menu=$('mobileMoreMenu'),btn=$('mobileMoreButton');
  if(menu){menu.hidden=true;delete menu.dataset.open;}
  btn?.setAttribute('aria-expanded','false');
}
function renderMobileMoreMenu(){
  const menu=$('mobileMoreMenu');
  if(!menu)return;
  const s=t();
  const isCompactDesktop=innerWidth>760;
  menu.classList.toggle('is-compact-desktop',isCompactDesktop);
  const frag=document.createDocumentFragment();
  const addDivider=()=>{const d=document.createElement('div');d.className='mobile-more-divider';d.setAttribute('role','separator');frag.append(d);};
  const addAction=({id,label,meta,iconSvg,accent,href,onClick})=>{
    const el=document.createElement(href?'a':'button');
    if(!href)el.type='button';
    else el.href=href;
    if(id)el.id=id;
    el.className=accent?'mobile-more-item is-accent':'mobile-more-item';
    el.setAttribute('role','menuitem');
    const main=document.createElement('span');
    main.className='mobile-more-item-main';
    if(iconSvg){
      const iconWrap=document.createElement('span');
      iconWrap.className='mobile-more-item-icon';
      iconWrap.setAttribute('aria-hidden','true');
      iconWrap.innerHTML=iconSvg;
      main.append(iconWrap);
    }
    const lbl=document.createElement('span');lbl.textContent=label;
    main.append(lbl);
    el.append(main);
    if(meta){
      const m=document.createElement('span');m.className='mobile-more-meta';m.textContent=meta;
      el.append(m);
    }
    if(onClick){
      el.addEventListener('click',e=>{e.preventDefault();closeMobileMoreMenu();onClick();});
    }
    frag.append(el);
  };

  const feedbackIcon='<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 4.5h11a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5H9l-3.5 2.5v-2.5H4.5A1.5 1.5 0 0 1 3 13V6a1.5 1.5 0 0 1 1.5-1.5Z"/></svg>';
  const helpIcon='<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="7.2"/><path d="M8.1 7.9a2 2 0 1 1 3.2 1.6c-.7.5-1.3 1-1.3 1.9"/><circle cx="10" cy="14.1" r="0.7" fill="currentColor" stroke="none"/></svg>';

  if(isCompactDesktop){
    if(!embedBridge?.embedded){
      addAction({id:'feedbackButton',label:s.feedbackTitle,iconSvg:feedbackIcon,onClick:openFeedback});
      addAction({id:'helpButton',label:s.helpTitle,iconSvg:helpIcon,onClick:()=>openDialog('helpDialog')});
    }
    menu.replaceChildren(frag);
    return;
  }

  if(!embedBridge?.embedded&&location.protocol!=='file:'&&activeAtlasCatalog.length){
    addAction({
      id:'mobileMoreEdition',
      label:isAnimalEdition?s.moreHumanTitle:s.moreAnimalTitle,
      meta:'↗',
      accent:true,
      href:isAnimalEdition?(editionConfig?.humanUrl||'../'):'./animal/',
    });
    addDivider();
  }
  addAction({id:'mobileMoreReset',label:s.resetViewTitle,onClick:()=>$('resetView')?.click()});
  addAction({id:'mobileMoreSound',label:s.moreSoundLabel,meta:sound.enabled?s.moreSoundOn:s.moreSoundOff,onClick:()=>$('soundToggle')?.click()});
  addAction({id:'mobileMoreLang',label:s.moreLangLabel,meta:s.langSwitchLabel,onClick:()=>$('uiLangToggle')?.click()});
  addDivider();
  addAction({id:'mobileMoreImport',label:mode==='surface'?s.importSurface:s.importVolume,onClick:()=>$('importButton')?.click()});
  addAction({id:'mobileMoreExport',label:s.exportBtn,meta:'▾',onClick:()=>{const p=$('exportMenu');if(p&&!p.matches(':popover-open'))p.showPopover();}});
  if(!isAnimalEdition&&!embedBridge?.embedded){
    addAction({
      id:'mobileMoreBetaLab',
      label:uiLanguage==='en'?'Beta Features (Test)':'测试功能（测试）',
      meta:'▾',
      accent:true,
      onClick:()=>betaLabMenu?.open(),
    });
    addAction({id:'mobileMoreDownloads',label:s.downloadsTitle,meta:'▾',onClick:()=>{const p=$('downloadsMenu');if(p&&!p.matches(':popover-open'))p.showPopover();}});
  }
  addDivider();
  if(!embedBridge?.embedded){
    addAction({id:'mobileMoreFeedback',label:s.feedbackTitle,iconSvg:feedbackIcon,onClick:openFeedback});
    addAction({id:'mobileMoreHelp',label:s.helpTitle,iconSvg:helpIcon,onClick:()=>openDialog('helpDialog')});
    addAction({id:'mobileMoreSupport',label:s.moreSupportLabel,meta:'▾',onClick:()=>{const p=$('supportMenu');if(p&&!p.matches(':popover-open'))p.showPopover();}});
  }
  menu.replaceChildren(frag);
}
function toggleMobileMoreMenu(){
  const menu=$('mobileMoreMenu'),btn=$('mobileMoreButton');
  if(!menu||!btn)return;
  if(mobileMoreOpen){closeMobileMoreMenu();return;}
  clearHoverPreview();
  hidePopovers({keepMore:true});
  renderMobileMoreMenu();
  mobileMoreOpen=true;
  menu.hidden=false;
  menu.dataset.open='true';
  btn.setAttribute('aria-expanded','true');
  const rect=btn.getBoundingClientRect();
  const bounds=menu.getBoundingClientRect();
  const left=Math.max(10,Math.min(rect.right-bounds.width,innerWidth-bounds.width-10));
  const top=Math.max(10,Math.min(rect.bottom+8,innerHeight-bounds.height-12));
  menu.style.left=`${Math.round(left)}px`;
  menu.style.top=`${Math.round(top)}px`;
}
$('mobileMoreButton')?.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();toggleMobileMoreMenu();});
document.addEventListener('pointerdown',e=>{
  if(!mobileMoreOpen)return;
  if($('mobileMoreMenu')?.contains(e.target)||$('mobileMoreButton')?.contains(e.target))return;
  closeMobileMoreMenu();
},true);
window.addEventListener('keydown',e=>{if(e.key==='Escape'&&mobileMoreOpen)closeMobileMoreMenu();});
window.addEventListener('resize',()=>{if(mobileMoreOpen)closeMobileMoreMenu();});

function hidePopovers({keepAtlas=false,keepMore=false,keepNetworkScheme=false}={}) {
  if(!keepAtlas)atlasPicker?.close();
  if(!keepMore)closeMobileMoreMenu();
  if(!keepNetworkScheme)analysisUI?.closeSchemeMenu?.();
  for (const [popoverId] of anchoredPopovers) {
    const popover = $(popoverId);
    if (popover?.matches(':popover-open')) popover.hidePopover();
  }
}
function openDialog(id){clearHoverPreview();hidePopovers();setSidebar(false);if(id==='regionDialog'){ensureFunctionalResults();analysisUI.renderDetails();}for(const dialog of document.querySelectorAll('dialog[open]'))if(dialog.id!==id)dialog.close();$(id).showModal();}
function setSidebar(open){
  if(open){clearHoverPreview();hidePopovers();}
  const wasOpen=$('sidebar').classList.contains('open');$('sidebar').classList.toggle('open',open);$('sidebarBackdrop').hidden=!open;$('mobileList').setAttribute('aria-expanded',String(open));document.body.style.overflow=open?'hidden':'';
  if(open){$('sidebar').setAttribute('role','dialog');$('sidebar').setAttribute('aria-modal','true');$(pickerMode==='search'?'search':pickerMode==='function'?'functionSearch':'positionMode').focus();}else{$('sidebar').removeAttribute('role');$('sidebar').removeAttribute('aria-modal');if(wasOpen)$('mobileList').focus();}
}
function openFunctionPicker(){setPickerMode('function');setSidebar(true);}
function registerAnchoredPopover(id, anchorId, preferAbove = false) {
  if (!anchoredPopovers.some(([existingId]) => existingId === id)) {
    anchoredPopovers.push([id, anchorId, preferAbove]);
  }
  const popover = $(id);
  const anchor = $(anchorId);
  if (!popover || !anchor) return;
  anchor.setAttribute('aria-expanded', 'false');
  const position = () => {
    const rawRect = anchor.getBoundingClientRect();
    const r = rawRect.width > 0 ? rawRect : ($('mobileMoreButton')?.getBoundingClientRect() || rawRect);
    const bounds = popover.getBoundingClientRect();
    popover.style.left = `${Math.max(12, Math.min(r.right - bounds.width, innerWidth - bounds.width - 12))}px`;
    const top = preferAbove ? r.top - bounds.height - 8 : r.bottom + 8;
    popover.style.top = `${Math.max(12, Math.min(top, innerHeight - bounds.height - 12))}px`;
  };
  popover.addEventListener('toggle', (e) => {
    anchor.setAttribute('aria-expanded', String(e.newState === 'open'));
    if (e.newState === 'open') {
      clearHoverPreview();
      position();
    }
  });
  window.addEventListener('resize', () => {
    if (popover.matches(':popover-open')) position();
  });
  // Expanding settings must keep the whole panel inside a short viewport.
  new ResizeObserver(() => {
    if (popover.matches(':popover-open')) position();
  }).observe(popover);
}
for (const [id, anchorId, preferAbove] of [...anchoredPopovers]) {
  registerAnchoredPopover(id, anchorId, preferAbove);
}
function updateSmoothingStatus(){
  const en=uiLanguage==='en';
  const levels=en?['Raw shells','Light smoothing','Medium smoothing','Strong smoothing']:['原始外壳','轻度平滑','中等平滑','较强平滑'];
  $('smoothingStatus').textContent=mode==='surface'?(en?'Standard surface':'标准表面'):scene?.surfaceVisible?(en?'Cortical surface':'皮层表面'):smoothingBusy?(en?'Processing geometry…':'正在处理几何…'):levels[Number($('smoothing').value)];
}
function updateSmoothVoxUI(){
  const input=$('smoothVox'),val=$('smoothVoxValue'),setting=$('smoothVoxSetting'),hint=$('smoothVoxHint');
  if(!input)return;
  const hidden=mode!=='volume'||isStreamlineVolume()||Boolean(scene?.surfaceVisible);
  if(setting)setting.hidden=hidden;
  if(hint)hint.hidden=hidden;
  input.disabled=hidden||smoothingBusy||Boolean(worker);
  input.value=String(smoothVox);
  if(val)val.textContent=smoothVox>0?`${smoothVox} vox`:t().smoothVoxOff;
  tactileSettings?.syncBadges();
}
function updateMeshRetentionUI(){
  const en=uiLanguage==='en',s=t(),loc=localeCode();
  const hidden=mode!=='volume'||isStreamlineVolume()||Boolean(scene?.surfaceVisible);
  $('meshRetentionSetting').hidden=hidden;$('meshRetentionStats').hidden=hidden;
  $('meshRetention').disabled=hidden||smoothingBusy||Boolean(worker);
  if(hidden)return;
  const stats=scene?.meshStats;
  if(smoothingBusy){
    $('meshRetentionStats').textContent=s.meshRetentionBusy;
  }else if(stats&&stats.originalTriangles>0){
    const pct=Math.round(stats.simplifiedTriangles/stats.originalTriangles*100);
    $('meshRetentionStats').textContent=stats.simplifiedTriangles<stats.originalTriangles
      ?(en?`${stats.simplifiedTriangles.toLocaleString(loc)} / ${stats.originalTriangles.toLocaleString(loc)} triangles (${pct}% kept · seamless boundaries; stats exact).`:`当前 ${stats.simplifiedTriangles.toLocaleString(loc)} / ${stats.originalTriangles.toLocaleString(loc)} 个三角面（保留 ${pct}% · 共同边界无缝；体素与统计不变）。`)
      :(en?`Full mesh: ${stats.originalTriangles.toLocaleString(loc)} triangles (seamless QEM simplification; stats exact).`:`完整网格 ${stats.originalTriangles.toLocaleString(loc)} 个三角面（参考 nii2mesh QEM 简化，不改变体素与统计）。`);
  }else{
    $('meshRetentionStats').textContent=s.meshRetentionDefault;
  }
  tactileSettings?.syncSegmented();
  tactileSettings?.syncBadges();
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
      $('exportMesh').disabled=selected===null||!canExportSelection();
    }
  }
}
$('smoothing').onchange=applySmoothingLevel;
$('meshRetention').onchange=applySmoothingLevel;
if($('smoothVox')){
  $('smoothVox').oninput=()=>{
    const preview=normalizeSmoothVox($('smoothVox').value);
    if($('smoothVoxValue'))$('smoothVoxValue').textContent=preview>0?`${preview} vox`:t().smoothVoxOff;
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
function syncRegionLanguageButtons(){
  document.querySelectorAll('[data-language]').forEach(b=>{
    const on=b.dataset.language===language;
    b.classList.toggle('active',on);
    b.setAttribute('aria-pressed',String(on));
  });
}
function populateAtlasChoice(){
  if(!atlasLibrary)return;
  const select=$('atlasChoice');
  const currentValue=select.value||volume?.atlasEntry?.id||'';
  const s=t();
  const placeholder=new Option(s.selectAtlas,'');
  select.replaceChildren(placeholder);
  const grayEntries=atlasLibrary.entries.filter(entry=>entry.tissue!=='white-matter');
  const whiteEntries=atlasLibrary.entries.filter(entry=>entry.tissue==='white-matter');
  if(whiteEntries.length){
    const grayGroup=document.createElement('optgroup');
    grayGroup.label=s.atlasGroupGray;
    for(const entry of grayEntries)grayGroup.append(new Option(atlasTitleForLanguage(entry,uiLanguage),entry.id));
    const whiteGroup=document.createElement('optgroup');
    whiteGroup.label=s.atlasGroupWhite;
    for(const entry of whiteEntries)whiteGroup.append(new Option(atlasTitleForLanguage(entry,uiLanguage),entry.id));
    select.append(grayGroup,whiteGroup);
  }else{
    for(const entry of grayEntries)select.append(new Option(atlasTitleForLanguage(entry,uiLanguage),entry.id));
  }
  if(currentValue)select.value=currentValue;
  atlasPicker?.sync();
}
function withEmbedQuery(href){
  if(!embedBridge?.embedded)return href;
  try{
    const url=new URL(href,location.href);
    const cur=new URLSearchParams(location.search);
    for(const key of ['embed','host','theme','lang'])if(cur.get(key))url.searchParams.set(key,cur.get(key));
    return url.pathname+url.search;
  }catch{return href;}
}
function syncEditionUi(){
  const s=t();
  const prefix = isAnimalEdition ? '../' : './';
  for (const id of ['verifyReportLink', 'helpVerifyLink', 'pipelineLink']) {
    const page = id === 'pipelineLink' ? 'pipeline.html' : 'verify.html';
    $(id).href = prefix + page;
    $(id).hidden = !atlasLibrary;
  }
  const brandTitle=document.querySelector('.brand strong');
  if(brandTitle){
    brandTitle.textContent=isAnimalEdition?(uiLanguage==='en'?'3D_brain Animal':'3D_brain 动物脑'):'3D_brain';
  }
  const editionLink=$('editionSwitch');
  if(editionLink){
    if(isAnimalEdition){
      editionLink.hidden=false;
      editionLink.href=withEmbedQuery(editionConfig?.humanUrl||'../');
      editionLink.textContent=s.humanEditionLink;
      editionLink.title=s.humanEditionTitle;
    }else if(location.protocol!=='file:'&&activeAtlasCatalog.length){
      editionLink.hidden=false;
      editionLink.href=withEmbedQuery('./animal/');
      editionLink.textContent=s.animalEditionLink;
      editionLink.title=s.animalEditionTitle;
    }else{
      editionLink.hidden=true;
    }
  }
  if(isAnimalEdition){
    document.title=s.animalPageTitle;
    if($('globalSearchInput'))$('globalSearchInput').placeholder=s.globalPlaceholderAnimal;
    if($('coordinateHint')&&!$('search')?.value.trim())$('coordinateHint').textContent=s.coordHintAnimal;
    if($('downloadsButton'))$('downloadsButton').hidden=true;
  }
}
function applyUiLanguage(next,{persist=true}={}){
  uiLanguage=next==='en'?'en':'zh';
  language=uiLanguage;
  if(persist){try{safeLocalStorage?.setItem(UI_LANG_STORAGE_KEY,uiLanguage);}catch{/* ignore */}}
  applyStaticI18n(document,uiLanguage);
  syncEditionUi();
  syncRegionLanguageButtons();
  populateAtlasChoice();
  syncSoundToggle();
  updateModeUI();
  refreshDatasetInfo();
  slices?.setLanguage(uiLanguage);
  inspector.setLanguage();
  syncSliceUnderlayUI();
  hemisphereControls.refresh();
  tactileSettings?.syncAll({isRevealed:Boolean(scene?.isDepthRevealed())});
  analysisUI?.languageChanged();
  functionExplorer?.refresh();
  feedbackDialog?.setLanguage();
  subscribePrompt.refresh();
  visitCounter?.setLanguage();
  supportShare?.setLanguage();
  if(mobileMoreOpen)renderMobileMoreMenu();
  pwa?.setLanguage();
  syncZoteroDownloadUi();
  syncShareLinkButton();
  coordTableUI?.refresh();
  gmWmUI?.refresh();
  exportMenuExtras?.setLanguage();
  betaLabMenu?.setLanguage();
  multimodal?.setLanguage();
  renderList();
  if(globalDialog.open)renderGlobalSearch();
  renderCoordinateProfile();
  renderCrossAtlas();
  updateSelectedSwatch();
  syncMultiSelectUI();
  if(selected!==null)selectRegion(selected,mode==='surface'?nativeSession?.point:slices.volume?slices.world:undefined,false,{keepSelection:true});
  if(hoveredPreviewId!==null)handleHoverPreview(hoveredPreviewId);
}
if($('uiLangToggle'))$('uiLangToggle').onclick=()=>applyUiLanguage(uiLanguage==='en'?'zh':'en',{persist:true});
document.querySelectorAll('[data-language]').forEach(button=>button.onclick=()=>{language=button.dataset.language;syncRegionLanguageButtons();renderList();selectRegion(selected,mode==='surface'?nativeSession.point:slices.volume?slices.world:undefined,false,{keepSelection:true});analysisUI.languageChanged();renderCoordinateProfile();renderCrossAtlas();if(hoveredPreviewId!==null)handleHoverPreview(hoveredPreviewId);});
feedbackDialog=initFeedbackDialog({document,window,onToast:toast,getLanguage:()=>uiLanguage,getContext:()=>({
  mode,
  atlasName:activeName()||(mode==='volume'?atlasTitleForLanguage(volume?.atlasEntry,uiLanguage):'—'),
  lens:activeLens,
  selectedRegion:selected!==null?(selectedIds.size>1?`${displayName(selected)} (ID ${selected}, +${selectedIds.size-1})`:`${displayName(selected)} (ID ${selected})`):t().unselected,
  coordinate:coordinateFocus?`${formatPoint(coordinateFocus.point)} mm`:(uiLanguage==='en'?'None':'无'),
  language,
  viewport:`${window.innerWidth} × ${window.innerHeight}`,
  pageUrl:location.protocol==='file:'?(uiLanguage==='en'?'Offline local file':'离线本地文件'):location.href,
})});
const openFeedback=()=>{clearHoverPreview();hidePopovers();setSidebar(false);for(const dialog of document.querySelectorAll('dialog[open]'))if(dialog.id!=='feedbackDialog')dialog.close();feedbackDialog?.open();};
if($('feedbackButton'))$('feedbackButton').onclick=openFeedback;
if($('helpFeedbackButton'))$('helpFeedbackButton').onclick=openFeedback;
visitCounter=initVisitCounter({document,window,getLanguage:()=>uiLanguage});
supportShare=initSupportShare({document,window,getLanguage:()=>uiLanguage,isAnimalEdition,getLiveScreenshot:()=>scene?.screenshot?.()||'',onOpenDialog:openDialog,onToast:toast,onChime:()=>sound.playStarChime()});
if($('copyShareLink'))$('copyShareLink').onclick=copyCurrentShareLink;

function isMiniEmbedMode() {
  return embedBridge?.embedMode === 'mini' ||
    document.documentElement?.dataset?.embedMode === 'mini';
}

function loadGmWmConnectivity() {
  if (gmWmConnectivityData) return Promise.resolve(gmWmConnectivityData);
  if (isAnimalEdition || location.protocol === 'file:') return Promise.resolve(null);
  if (!gmWmConnectivityPromise) {
    const connFetch = fetch('./analysis/gm-wm-connectivity.json')
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null);
    const tractMetaEntry = atlasLibrary?.entries?.find((entry) => entry.id === 'hcp1065-tracts');
    const manifestFetch = !tractLabelsLite && tractMetaEntry?.manifest?.file
      ? fetch(`./${tractMetaEntry.manifest.file}`)
        .then((response) => (response.ok ? response.json() : null))
        .catch(() => null)
      : Promise.resolve(null);
    gmWmConnectivityPromise = Promise.all([connFetch, manifestFetch])
      .then(([json, manifest]) => {
        if (manifest?.labels?.length && !tractLabelsLite) {
          tractLabelsLite = new Map(
            manifest.labels.map((row) => [row.id, {
              name: row.source_name,
              nameZh: row.name_zh,
              nameEn: row.name_en,
              group: row.group,
              color: row.color,
            }]),
          );
        }
        if (json?.version === 1 && json.atlases) {
          gmWmConnectivityData = json;
          gmWmUI?.refresh();
        }
        return gmWmConnectivityData;
      })
      .finally(() => {
        gmWmConnectivityPromise = null;
      });
  }
  return gmWmConnectivityPromise;
}

function loadOverlayTractRecord() {
  if (overlayTractRecord) return Promise.resolve(overlayTractRecord);
  if (isAnimalEdition || !atlasLibrary) return Promise.resolve(null);
  if (!atlasLibrary.entries.some((entry) => entry.id === 'hcp1065-tracts')) {
    return Promise.resolve(null);
  }
  if (!overlayTractPromise) {
    overlayTractPromise = atlasLibrary.getVolume('hcp1065-tracts')
      .then((record) => {
        overlayTractRecord = record;
        return record;
      })
      .catch(() => null)
      .finally(() => {
        overlayTractPromise = null;
      });
  }
  return overlayTractPromise;
}

function sampleAtlasForCoordTable(xyz) {
  if (mode !== 'volume' || !volume || isStreamlineVolume()) return null;
  const located = lookupCoordinate(volume, xyz);
  if (!located) return null;
  if (located.id) {
    const label = labels.get(located.id);
    return {
      regionId: located.id,
      regionName: regionName(label, located.id, 'zh'),
      regionNameEn: regionName(label, located.id, 'en'),
      hemisphere: inferHemisphere(label) || null,
      distanceMm: 0,
      exact: true,
    };
  }
  const nearest = (located.candidates || []).find(
    (candidate) => Number.isFinite(candidate.distanceMM) && candidate.distanceMM <= 4.0,
  );
  if (!nearest) return null;
  const label = labels.get(nearest.id);
  return {
    regionId: nearest.id,
    regionName: regionName(label, nearest.id, 'zh'),
    regionNameEn: regionName(label, nearest.id, 'en'),
    hemisphere: inferHemisphere(label) || null,
    distanceMm: Number(nearest.distanceMM.toFixed(1)),
    exact: false,
  };
}

function sampleNetworkForCoordTable(_xyz, regionId) {
  if (regionId === null || regionId === undefined) return null;
  if (isPureAnatomyVolume() || isAnimalEdition) return null;
  const schemeId = analysisUI?.state?.scheme || 'yeo7';
  const ctx = regionContext(regionId);
  const analysis = getRegionAnalysis(ctx, functionalAssociations, networkOverlap);
  const netDataset = ctx?.customResult?.network || ctx?.atlasResults?.network || networkOverlap;
  const reference = netDataset?.references?.[schemeId] || networkOverlap?.references?.[schemeId];
  const rows = coveredNetworks(analysis?.network, reference, schemeId);
  if (!rows.length) return null;
  const top = rows[0];
  return {
    networkId: String(top.id),
    networkName: top.short_zh || top.name_zh || top.name_en || `网络 ${top.id}`,
    networkNameEn: top.short_en || top.name_en || `Network ${top.id}`,
    color: top.color || '#64748b',
  };
}

function collectFullViewState() {
  const cam = scene?.getViewState?.() || null;
  const bgState = viewerBackground?.state || null;
  const netState = analysisUI?.state || null;
  const fnState = functionExplorer?.state || null;
  const pts = coordTableUI?.points || [];
  return {
    v: 1,
    position: cam?.position || null,
    target: cam?.target || null,
    zoom: cam?.zoom ?? 1,
    background: bgState ? (bgState.preset === 'custom' ? bgState.color : bgState.preset) : null,
    shellStyle: glassBrainStyle,
    explode: scene?.explodeState?.factor || 0,
    linkedTracts: Boolean(gmWmUI?.overlayEnabled),
    networkId: netState?.highlight ? `${netState.scheme}:${netState.highlight}` : null,
    functionId: fnState?.conceptId || null,
    points: pts.length ? pts : null,
  };
}

async function copyFullStateLink() {
  const en = uiLanguage === 'en';
  const atlasId = mode === 'volume'
    ? (volume?.atlasEntry?.id || (state.source === 'demo' ? SCHAEFER_ATLAS : null))
    : null;
  const coordParam = volume?.atlasEntry?.space && volume.atlasEntry.space !== 'MNI152NLin6Asym'
    ? 'coord'
    : 'mni';
  const { url, truncatedPoints, exceededLimit } = buildShareUrlWithMeta({
    locationHref: location.href,
    mode,
    atlasId,
    regionId: selected,
    regionIds: [...selectedIds],
    coordinate: coordinateFocus?.point || null,
    coordParam,
    lens: activeLens,
    lang: uiLanguage,
    state: collectFullViewState(),
  });
  let copied = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
      copied = true;
    }
  } catch { /* fallback below */ }
  if (!copied) {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = url;
      textarea.setAttribute('readonly', '');
      textarea.style.cssText = 'position:fixed;top:-9999px;opacity:0';
      document.body.append(textarea);
      textarea.select();
      copied = document.execCommand('copy');
      textarea.remove();
    } catch { /* ignore */ }
  }
  hidePopovers();
  if (copied) {
    sound.playLensSwitch();
    if (truncatedPoints > 0 || exceededLimit) {
      toast(
        en
          ? `Copied view link (trimmed ${truncatedPoints} peak${truncatedPoints === 1 ? '' : 's'} to keep URL compact).`
          : `已复制完整视图链接（因 URL 长度限制已精简 ${truncatedPoints} 个坐标峰）。`,
      );
    } else {
      toast(
        en
          ? 'Copied full reproducible view link (camera, overlays & coordinates).'
          : '已复制完整视图直达链接（含视角、外壳、白质叠加与坐标表）。',
      );
    }
  } else {
    toast(url);
  }
}

function buildFourViewExportMeta() {
  const en = uiLanguage === 'en';
  const bgState = viewerBackground?.state || { color: '#f0f2f2' };
  const isDark = document.documentElement?.dataset?.canvasTone === 'dark';
  const atlasTitle = mode === 'surface'
    ? (nativeSession?.dataset?.name || 'Surface Atlas')
    : (volume?.atlasEntry ? atlasTitleForLanguage(volume.atlasEntry, uiLanguage) : activeName());
  const hasCoordPoints = Boolean(coordTableUI?.points?.length);
  const hasOverlayTracts = Boolean(gmWmUI?.overlayEnabled);
  const isWholeBrainPreferred = isAnimalEdition ||
    isWhiteMatterVolume() ||
    hasCoordPoints ||
    hasOverlayTracts ||
    Boolean(scene?.explodeState?.factor > 0.01) ||
    Boolean(selectedIds.size > 0 && [...selectedIds].every((id) => volume?.deepRegionIds?.has(id)));
  const supportsCorticalFourView = Boolean(
    mode === 'surface' ||
    (mode === 'volume' && !isWhiteMatterVolume() && !scene?.surfaceVisible &&
      scene?.regionHemispheres?.size > 0),
  );
  const legendItems = [];
  if (hasCoordPoints) {
    const stats = coordTableUI?.stats;
    if (stats?.positiveCount > 0) {
      legendItems.push({ color: '#c84b31', label: en ? 'Positive peak (+t / +Z)' : '正向激活峰 (+t / +Z)' });
    }
    if (stats?.negativeCount > 0) {
      legendItems.push({ color: '#2b6cb0', label: en ? 'Negative peak (-t / -Z)' : '负向激活峰 (-t / -Z)' });
    }
    if (stats?.neutralCount > 0) {
      legendItems.push({ color: '#0f8b8d', label: en ? 'Unsigned coordinate' : '无统计值坐标点' });
    }
  } else if (hasOverlayTracts) {
    legendItems.push({ color: getSelectionColor(), label: en ? 'Selected GM ROI' : '选中灰质脑区' });
    legendItems.push({ color: '#5f8db5', label: en ? 'Linked HCP-1065 WM Tracts' : '关联 HCP-1065 白质纤维' });
  } else if (selectedIds.size > 0) {
    const names = [...selectedIds].slice(0, 3).map((id) => displayName(id));
    legendItems.push({
      color: getSelectionColor(),
      label: names.join(en ? ', ' : '、') + (selectedIds.size > 3 ? ` +${selectedIds.size - 3}` : ''),
    });
  }
  const subtitleParts = [];
  if (mode === 'volume' && volume?.atlasEntry?.space) subtitleParts.push(volume.atlasEntry.space);
  if (hasCoordPoints) {
    subtitleParts.push(en ? `${coordTableUI.points.length} peaks` : `${coordTableUI.points.length} 个坐标峰`);
  } else if (selectedIds.size > 0) {
    subtitleParts.push(
      selectedIds.size === 1
        ? displayName(selected)
        : (en ? `${selectedIds.size} selected ROIs` : `已选 ${selectedIds.size} 个脑区`),
    );
  }
  return {
    backgroundColor: bgState.color || '#f0f2f2',
    isDark,
    title: atlasTitle || '3D_brain',
    subtitle: subtitleParts.join(' · '),
    legendItems,
    supportsCorticalFourView,
    recommendedLayout: isWholeBrainPreferred ? 'wholeBrain' : 'cortical',
  };
}

coordTableUI = createCoordTableUI({
  document,
  getLanguage: () => uiLanguage,
  isSupported: () => !isAnimalEdition && mode === 'volume' && !isWhiteMatterVolume(),
  isMiniEmbed: isMiniEmbedMode,
  isExploded: () => Boolean(scene?.getOverlayExplodeHidden?.().hidden),
  getNetworkSchemeName: () => {
    const schemeId = analysisUI?.state?.scheme || 'yeo7';
    return getNetworkSchemeMeta(schemeId)?.name || schemeId;
  },
  sampleAtlas: sampleAtlasForCoordTable,
  sampleNetwork: sampleNetworkForCoordTable,
  onPointsChange: (mappedPoints, { reveal }) => {
    scene?.setCoordinatePoints(mappedPoints);
    if (mappedPoints.length > 0) {
      syncGlassBrainUI();
      if (mappedPoints[0]) {
        scene?.setSelectedCoordinatePoint(mappedPoints[0].id);
        if (!isStreamlineVolume()) slices?.select?.(selected, mappedPoints[0].xyz, selectedIds);
      }
      inspector.setCoordTableResults(true, { reveal: Boolean(reveal && !isMiniEmbedMode()) });
    } else {
      scene?.setSelectedCoordinatePoint(null);
      inspector.setCoordTableResults(false);
    }
    exportMenuExtras?.syncState();
  },
  onSelectPoint: (point) => {
    if (!point) return;
    scene?.setSelectedCoordinatePoint(point.id);
    if (!isStreamlineVolume()) slices?.select?.(selected, point.xyz, selectedIds);
    sound.playLensSwitch();
  },
  onDownloadCsv: (csv) => {
    download(csv, '3D_brain-coordinate-table.csv', 'text/csv;charset=utf-8');
    toast(uiLanguage === 'en' ? 'Exported mapped coordinate table CSV.' : '已导出坐标映射表 CSV。');
  },
  onNotify: toast,
});

gmWmUI = createGmWmLinkageUI({
  document,
  getLanguage: () => uiLanguage,
  getAtlasId: () => activeAtlasId(),
  getSelectedIds: () => selectedIds,
  getConnectivityData: () => gmWmConnectivityData,
  getTractMetadata: () => overlayTractRecord?.labels || tractLabelsLite || null,
  isSupported: () => !isAnimalEdition && mode === 'volume' && !isWhiteMatterVolume() && Boolean(volume?.atlasEntry),
  isExploded: () => Boolean(scene?.getOverlayExplodeHidden?.().hidden),
  onOverlayChange: async (bundleIds, { enabled }) => {
    const requestId = ++overlayTractRequestId;
    if (!enabled || !bundleIds?.length) {
      scene?.clearOverlayTracts({ dispose: false });
      exportMenuExtras?.syncState();
      return;
    }
    syncGlassBrainUI();
    if (!overlayTractRecord) {
      gmWmUI?.setLoading(true);
    }
    const record = await loadOverlayTractRecord();
    gmWmUI?.setLoading(false);
    if (requestId !== overlayTractRequestId) return;
    if (!record?.volume) {
      toast(uiLanguage === 'en' ? 'Could not load HCP-1065 white-matter streamlines.' : '暂时无法加载 HCP-1065 白质流线数据。');
      return;
    }
    gmWmUI?.refresh();
    scene?.setOverlayTracts(record.volume, record.labels, bundleIds);
    syncGlassBrainUI();
    exportMenuExtras?.syncState();
  },
  onOpenTractAtlas: async (bundleId) => {
    if (!atlasLibrary?.entries.some((entry) => entry.id === 'hcp1065-tracts')) return;
    await loadSearchAtlas('hcp1065-tracts', false);
    if (activeAtlasId() === 'hcp1065-tracts') {
      focusNamedRegion(bundleId);
    }
  },
});

exportMenuExtras = mountExportMenuExtras({
  document,
  getLanguage: () => uiLanguage,
  getScene: () => scene,
  getExportMeta: buildFourViewExportMeta,
  onCopyStateLink: copyFullStateLink,
  onDownloadBlob: (blob, filename) => download(blob, filename, 'image/png'),
  onBeforeExport: hidePopovers,
  onNotify: toast,
});

$('networkScheme')?.addEventListener('change', () => {
  coordTableUI?.refresh();
});

function openGuidePage(path) {
  const url = uiLanguage === 'en' ? path + '?lang=en' : path;
  const opened = window.open(url, '_blank', 'noopener');
  // A successful noopener call also returns null, but consumes transient activation.
  if (!opened && navigator.userActivation?.isActive !== false) {
    location.href = url;
  }
}

betaLabMenu = mountBetaLabMenu({
  onTryGeneLens: () => setLens('gene'),
  onTryReferenceMaps: () => setLens('maps'),
  onOpenBrainPrimer: () => openGuidePage('./brain-primer.html'),
  onOpenInteractiveManual: () => openGuidePage('./manual.html'),
  document,
  getLanguage: () => uiLanguage,
  isAnimalEdition,
  isEmbedded: () => Boolean(embedBridge?.embedded || isEmbedMode(location.search)),
  onAnchorPopover: registerAnchoredPopover,
  onOpenCoordTable: async () => {
    if (isWhiteMatterVolume() && atlasLibrary?.entries.some((entry) => entry.id === 'aal3')) {
      await loadSearchAtlas('aal3', false);
    }
    setLens('probe', { silent: true });
    coordTableUI?.openDialog();
  },
  onTryGmWmLinkage: async () => {
    if ((isWhiteMatterVolume() || mode === 'surface') && atlasLibrary?.entries.some((entry) => entry.id === 'aal3')) {
      await loadSearchAtlas('aal3', false);
    }
    await loadGmWmConnectivity();
    if (!selectedIds.size) {
      const currentId = activeAtlasId();
      const showcaseId = currentId === 'aal3'
        ? 41
        : currentId === 'anatomical-mni152'
          ? 109
          : activeRegions()[0]?.id;
      if (showcaseId !== undefined) {
        focusNamedRegion(showcaseId);
      }
    }
    gmWmUI?.setOverlayEnabled(true, { openSection: true });
  },
  onOpenFourViewExport: () => {
    const exportPopover = $('exportMenu');
    const disclosure = $('fourViewDisclosure');
    if (disclosure) disclosure.open = true;
    if (exportPopover && !exportPopover.matches(':popover-open')) {
      exportPopover.showPopover();
    }
  },
  onTryCuratedAliases: async () => {
    setPickerQuery('PAG');
    await openGlobalSearch();
  },
  onOpenFeedback: openFeedback,
});
async function openLocalFiles(rawFiles){
  const files=[...(rawFiles||[])].filter(Boolean);
  if(!files.length)return;
  const lower=f=>(f.name||'').toLowerCase();
  const zipFile=files.find(f=>lower(f).endsWith('.zip'));
  if(zipFile){
    const token=++loadToken;
    try{
      if(zipFile.size>320*1024*1024)throw Error(uiLanguage==='en'?'Bundle exceeds 320 MiB.':'保存包超过 320 MiB。');
      const bundle=await readAnalysisBundle(new Uint8Array(await zipFile.arrayBuffer()));
      if(token!==loadToken)return;
      await loadVolume(bundle.volume,bundle.labelsCSV.trim()?parseLabels(bundle.labelsCSV):new Map());
      customAnalysis.attach({...bundle,space:'MNI152'});
      toast(uiLanguage==='en'?'Loaded saved analysis bundle directly.':'已载入保存包，功能关联与网络覆盖无需重新计算。');
    }catch(error){toast(error.message);}
    return;
  }
  const surfaceFilesList=files.filter(f=>lower(f).endsWith('.gii')||lower(f).endsWith('.gii.gz')||lower(f).endsWith('.dlabel.nii'));
  if(surfaceFilesList.length){
    try{
      const dt=new DataTransfer();
      surfaceFilesList.slice(0,2).forEach(f=>dt.items.add(f));
      $('nativeLabels').files=dt.files;
      openDialog('nativeImportDialog');
      await previewNativeFiles();
    }catch(error){toast(error.message);}
    return;
  }
  const niiFile=files.find(f=>lower(f).endsWith('.nii')||lower(f).endsWith('.nii.gz'));
  const labelFile=files.find(f=>/\.(csv|tsv|txt)$/i.test(f.name||''));
  if(niiFile){
    const token=++loadToken;
    try{
      if(niiFile.size>256*1024*1024)throw Error(uiLanguage==='en'?'File exceeds 256 MiB.':'文件超过 256 MiB。');
      const newLabels=labelFile?parseLabels(await labelFile.text()):new Map();
      const bytes=new Uint8Array(await niiFile.arrayBuffer());
      const v=await parseNifti(bytes,niiFile.name);
      if(token!==loadToken)return;
      await loadVolume(v,newLabels);
      customAnalysis.attach({volume:v,bytes,name:niiFile.name,space:'unknown'});
      toast(uiLanguage==='en'
        ?`Loaded ${niiFile.name}. If registered to MNI152, click Analyze to run local Yeo & NeuroStore decoding.`
        :`已载入 ${niiFile.name}；如已配准至 MNI152，点「分析」即可在本地运行 Yeo 与 NeuroStore 解码。`);
    }catch(error){toast(error.message);}
    return;
  }
  if(labelFile){
    try{
      const table=parseLabels(await labelFile.text());
      if(mode==='surface'&&nativeSession){
        for(const [id,label] of table)if(labels.has(id))table.set(id,{...label,hemisphere:labels.get(id).hemisphere});
        nativeSession.labels=table;
      }
      labels=table;updateLabels();
      toast(uiLanguage==='en'?'Label table updated.':'名称表已更新。');
    }catch(error){toast(error.message);}
    return;
  }
  toast(uiLanguage==='en'?'Unsupported file type. Drop .nii / .nii.gz, .brainatlas.zip, .label.gii, .dlabel.nii, or .csv.':'暂不支持该文件格式。请拖入 .nii / .nii.gz、.brainatlas.zip、.label.gii / .dlabel.nii 或 .csv 名称表。');
}
const zoteroMeta = typeof __ZOTERO_PLUGIN_META__ !== 'undefined'
  ? __ZOTERO_PLUGIN_META__
  : { version: '1.1.5', minVersion: '7.0', maxVersion: '11.*' };

function syncZoteroDownloadUi() {
  const versions = [zoteroMeta.minVersion, zoteroMeta.maxVersion];
  const range = versions.map(version => version.replace(/(?:\.(?:0|\*))+$/, '')).join('–');
  $('downloadZoteroDesc').textContent = t().downloadZoteroDesc(zoteroMeta.version, range);
  const filename = '3d-brain-zotero.xpi';
  for (const link of [$('downloadZoteroAction'), $('helpZoteroDownload')]) {
    if (location.protocol === 'file:') {
      link.href = `https://3d-brain.pages.dev/downloads/${filename}`;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.removeAttribute('download');
    } else {
      link.href = isAnimalEdition ? `../downloads/${filename}` : `./downloads/${filename}`;
      link.download = filename;
      link.removeAttribute('target');
      link.removeAttribute('rel');
    }
  }
}

const subscribePrompt = initSubscribePrompt({
  bar: $('subscribePromptBar'),
  getLanguage: () => uiLanguage,
  isEmbedded: () => embedBridge?.embedded,
  onToast: toast,
});

const subscribeDwell = createSubscribeDwellController({
  isEligible: () => subscribePrompt.enabled() && subscribePrompt.canAutoOpen(),
  isBusy() {
    if (!$('loading').hidden) return true;
    if (document.activeElement?.matches('input, textarea, select, [contenteditable="true"]')) {
      return true;
    }
    const overlay = document.querySelector(
      'dialog[open], :popover-open, #sidebar.open, #atlasPickerPanel:not([hidden]), ' +
      '#mobileMoreMenu:not([hidden]), #fileDropOverlay:not([hidden])',
    );
    if (overlay) return true;
    const card = document.querySelector('.floating-card:not([hidden])');
    const drawer = document.querySelector('.inspector.floating-drawer:not([hidden])');
    if (window.innerHeight < 420 && (card || drawer)) return true;
    // A fully extended phone sheet can leave less room than a single touch target.
    if (window.innerWidth <= 760 && card) {
      const safeTop = parseFloat(getComputedStyle(document.documentElement)
        .getPropertyValue('--safe-top')) || 0;
      return card.getBoundingClientRect().top < 64 + safeTop + 50;
    }
    return Boolean(card && drawer && window.innerWidth > 760 && window.innerWidth < 968);
  },
  onTrigger: () => subscribePrompt.openAuto('dwell_15s'),
});
subscribeDwell.start();

function offerSubscription(source) {
  subscribeDwell.cancel();
  subscribePrompt.openAuto(source);
}

for (const link of [$('downloadZoteroAction'), $('helpZoteroDownload')]) {
  link.addEventListener('click', () => {
    hidePopovers();
    if (link.id === 'downloadZoteroAction') toast(t().downloadZoteroToast);
    offerSubscription(isAnimalEdition ? 'animal_download' : 'zotero_download');
  });
}

for (const [id, source] of [
  ['downloadsSubscribeBtn', 'downloads_menu'],
  ['helpSubscribeBtn', 'help_dialog'],
]) {
  $(id).hidden = !subscribePrompt.enabled();
  $(id).addEventListener('click', () => {
    subscribeDwell.cancel();
    hidePopovers();
    $('helpDialog').close();
    subscribePrompt.openManual(source);
  });
}

syncZoteroDownloadUi();
function reportDownloadEvent(eventName) {
  if (location.protocol === 'file:' || isGitHubPages(location)) return;
  if (eventName === 'pwa_guide') {
    const day = beijingDayKey();
    const key = '3d-brain-dl-guide-day-v1';
    try {
      const safeSessionStorage = window.sessionStorage;
      if (safeSessionStorage.getItem(key) === day) return;
      safeSessionStorage.setItem(key, day);
    } catch {
      // Restricted storage still permits one report per page.
    }
  }
  const body = JSON.stringify({ event: eventName });
  fetch('/api/downloads', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    keepalive: true,
  }).catch(() => {});
}

const isEmbeddedView = isEmbedMode(location.search);
pwa = initPwa({
  onTrackDownload(eventName) {
    reportDownloadEvent(eventName);
    if (eventName === 'pwa_install') offerSubscription(eventName);
  },
  window,
  document,
  getLanguage: () => uiLanguage,
  onToast: toast,
  onOpenFiles: openLocalFiles,
  onCloseMenu: hidePopovers,
  swUrl: isEmbeddedView ? '' : (isAnimalEdition ? '../sw.js' : './sw.js'),
});
$('importButton').onclick=()=>openDialog(mode==='surface'?'nativeImportDialog':'importDialog');if($('helpButton'))$('helpButton').onclick=()=>openDialog('helpDialog');$('infoButton').onclick=()=>openDialog('infoDialog');if($('moreInfo'))$('moreInfo').onclick=()=>openDialog('infoDialog');$('regionDetails').onclick=()=>openDialog('regionDialog');$('labelsButton').onclick=()=>{setSidebar(false);$('labelOnlyFile').click();};$('mobileList').onclick=()=>{if($('sidebar').classList.contains('open'))setSidebar(false);else{setPickerMode('search');setSidebar(true);}};$('closeList').onclick=$('sidebarBackdrop').onclick=()=>setSidebar(false);
$('searchMode').onclick=()=>{setPickerMode('search');$('search').focus();};$('positionMode').onclick=openPositionCandidates;$('relatedRegions').onclick=openPositionCandidates;$('matchingInfo').onclick=()=>openDialog('matchingDialog');
$('functionMode').onclick=$('changeFunction').onclick=openFunctionPicker;
$('functionSearch').oninput=renderList;
$('exitFunctionHeatmap').onclick=()=>{functionExplorer.clear();$('lensRegion')?.focus();};
$('nameSearchControls').onsubmit=event=>{event.preventDefault();locateFromSearch();};
$('clearCoordinate').onclick=()=>{clearCoordinate();if(pickerMode==='position')setPickerMode('position');};
$('search').oninput=renderList;$('hemisphere').onchange=renderList;$('clearSelection').onclick=clearSelectionAndFocus;$('demoButton').onclick=()=>{$('importDialog').close();loadDemo();};
if($('multiSelectToggle'))$('multiSelectToggle').onclick=()=>{
  multiSelectMode=!multiSelectMode;
  syncMultiSelectUI();
  sound.playLensSwitch();
  if(multiSelectMode)toast(t().multiSelectEnabledToast);
};
if($('addContralateralBtn'))$('addContralateralBtn').onclick=()=>{
  const targetId=Number($('addContralateralBtn').dataset.targetId);
  if(!Number.isFinite(targetId))return;
  playRegionSound(targetId);
  selectRegion(targetId,undefined,true,{additive:true});
};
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
['opacity','clip'].forEach(id=>$(id).oninput=()=>{
  $('opacityValue').textContent=$('opacity').value+'%';
  scene?.setOptions({opacity:$('opacity').value/100,isolate:$('isolate').checked,wireframe:$('wireframe').checked,clip:$('clip').value/100});
  tactileSettings?.syncBadges();
});
['isolate','wireframe'].forEach(id=>$(id).onchange=()=>{
  sound.playLensSwitch();
  scene?.setOptions({opacity:$('opacity').value/100,isolate:$('isolate').checked,wireframe:$('wireframe').checked,clip:$('clip').value/100});
  tactileSettings?.syncBadges();
});
$('depthOpacity').oninput=()=>{const pct=Number($('depthOpacity').value);$('depthOpacityValue').textContent=`${pct}%`;scene?.setOptions({depthOpacity:pct/100});};
if($('explodeFactor'))$('explodeFactor').oninput=()=>applyExplode(Number($('explodeFactor').value)/100,{animate:false});
if($('explodeOpenBtn'))$('explodeOpenBtn').onclick=()=>applyExplode(EXPLODE_PRESET,{animate:true,playSound:true});
if($('explodeCloseBtn'))$('explodeCloseBtn').onclick=()=>applyExplode(0,{animate:true,playSound:true});
if($('explodeToggle'))$('explodeToggle').onclick=()=>applyExplode((scene?.explodeState.factor||0)>0?0:EXPLODE_PRESET,{animate:true,playSound:true});
syncExplodeUI();
$('flipFaces').onchange=()=>{sound.playLensSwitch();scene?.setFaceOrientation($('flipFaces').checked);tactileSettings?.syncBadges();};
$('colorStyle').onchange = () => {
  baseColorStyle = normalizeColorStyle($('colorStyle').value);
  tissueColorStyles[activeStyleKey()] = baseColorStyle;
  if (functionExplorer.active) functionExplorer.clear();
  else scene?.setOptions({ colorStyle: baseColorStyle });
  slices?.render();
  tactileSettings?.syncSegmented();
};
if($('tractRadius')){
  $('tractRadius').oninput=()=>{
    tractRadius=normalizeTractRadius($('tractRadius').value);
    syncTractRadiusUI();
    scene?.setOptions({tractRadius});
  };
}
if($('glassBrainVisible')){
  $('glassBrainVisible').onchange=()=>{
    glassBrainVisible=$('glassBrainVisible').checked;
    sound.playLensSwitch();
    syncGlassBrainUI();
  };
}
if($('glassBrainOpacity')){
  $('glassBrainOpacity').oninput=()=>{
    const pct=Number($('glassBrainOpacity').value);
    glassBrainOpacity=Math.max(0.05,Math.min(0.45,pct/100));
    syncGlassBrainUI();
  };
}
if($('shellStyle')){
  $('shellStyle').onchange=()=>{
    glassBrainStyle=$('shellStyle').value==='xray'?'xray':'frosted';
    saveShellStyle(glassBrainStyle);
    sound.playLensSwitch();
    syncGlassBrainUI();
  };
}
if($('sliceUnderlayToggle')){
  $('sliceUnderlayToggle').onclick=()=>{
    sliceUnderlayMode=sliceUnderlayMode==='t1w'?'atlas':'t1w';
    saveSliceUnderlayMode(sliceUnderlayMode);
    sound.playLensSwitch();
    syncSliceUnderlayUI({loadIfOpen:true});
  };
}
$('depthReveal').onchange=()=>{
  if(scene)scene.suppressDeepReveal=false;
  sound.playLensSwitch();
  scene?.setOptions({depthReveal:$('depthReveal').checked});
  syncRevealButton();
};
$('toggleFocusReveal').onclick=()=>{
  if(!scene)return;
  const enable=!scene.isDepthRevealed();
  scene.suppressDeepReveal=!enable;
  if(!enable)$('depthReveal').checked=false;
  sound.playLensSwitch();
  scene.setOptions({searchFocusReveal:enable,depthReveal:$('depthReveal').checked});
  syncRevealButton();
};
$('resetView').onclick=()=>scene?.resetView();
$('screenshot').onclick = () => {
  if (scene) download(scene.screenshot(), '3D_brain.png');
  hidePopovers();
};

$('exportMesh').onclick = () => {
  const obj = scene?.exportSelected();
  if (obj) {
    const ids = [...selectedIds];
    const name = ids.length > 1 ? `regions_${ids.join('_')}.obj` : `region_${selected}.obj`;
    download(obj, name);
  }
  hidePopovers();
};

$('exportLabels').onclick = () => {
  if (activeRegions().length) download(labelsCSV(), 'brain_labels.csv', 'text/csv;charset=utf-8');
  hidePopovers();
};

function downloadSurfaceLabels() {
  const files = nativeSession.dataset.sourceFiles;
  if (files.length === 1) {
    download(files[0].bytes, files[0].name, 'application/octet-stream');
    return;
  }
  if (files.length) {
    const sources = Object.fromEntries(files.map(file => [file.name, file.bytes]));
    download(zipSync(sources), 'surface_labels.zip', 'application/zip');
  }
}

function downloadAtlasZip(files, name) {
  download(zipSync(files, { level: 0 }), name, 'application/zip');
}

$('downloadAtlas').onclick = () => {
  hidePopovers();
  if (mode === 'surface') return downloadSurfaceLabels();
  if (!volume) return;

  const source = getAtlasExport(volume);
  if (source.bytes) return download(source.bytes, source.name, 'application/gzip');
  if (source.files) return downloadAtlasZip(source.files, source.name);
  download(encodeNifti(volume), source.name, 'application/octet-stream');
};

$('downloadProvenanceZip').onclick = () => {
  hidePopovers();
  if (mode !== 'volume' || !volume?.originalFiles) return;
  downloadAtlasZip(volume.originalFiles, `${volume.atlasEntry.id}-provenance.zip`);
};

$('sampleLabels').onclick = () => {
  const example = [
    '\uFEFFid,name,name_zh,name_en,color,aliases',
    '1,Region_1,左侧脑区,Left region,#749e94,左侧区域|left area',
    '2,Region_2,右侧脑区,Right region,#9b8a78,右侧区域|right area',
    '',
  ].join('\n');
  download(example, 'labels_example.csv', 'text/csv;charset=utf-8');
};
for(const template of surfaceAssets.manifest.templates){const option=document.createElement('option');option.value=template.id;option.textContent=template.name;$('nativeTemplate').append(option);}
{const option=document.createElement('option');option.value='custom';option.textContent='自带表面 · .surf.gii';$('nativeTemplate').append(option);}
$('nativeTemplate').onchange=()=>{$('nativeCustomGeometry').hidden=$('nativeTemplate').value!=='custom';};
$('nativeLabels').onchange=previewNativeFiles;$('loadNativeFiles').onclick=importNativeFiles;$('nativeDemo').onclick=loadNativeDemo;
$('volumeMode').onclick=showVolume;$('nativeMode').onclick=showNative;
$('nativeBoundaries').onchange=()=>{sound.playLensSwitch();scene?.setOptions({boundaries:$('nativeBoundaries').checked});};
tactileSettings?.syncAll({isRevealed:Boolean(scene?.isDepthRevealed())});
$('nativeSamples').onclick=async()=>{
  try{
    const id=$('nativeTemplate').value,template=surfaceAssets.manifest.templates.find(item=>item.id===id)||surfaceAssets.manifest.templates[0],names=Object.values(template.demoLabels||{}).map(item=>item.file);
    if(template.id===surfaceAssets.manifest.demo.templateId)names.push(surfaceAssets.manifest.demo.file);
    const entries=await Promise.all(names.map(async name=>[name,await surfaceAssets.bytes(name)]));
    download(zipSync(Object.fromEntries(entries)),template.id+'_surface_label_examples.zip','application/zip');
  }catch(e){toast(`表面示例下载失败：${e.message}`);}
};
const globalDialog=$('globalSearchDialog'),globalInput=$('globalSearchInput'),globalResults=$('globalSearchResults');
let globalSide='all',globalAtlas=null,globalLoading=false;
function setGlobalSide(side){
  globalSide=side;
  for(const button of $('globalHemispheres').children)button.setAttribute('aria-pressed',String(button.dataset.side===side));
}
function setPickerQuery(query){
  globalInput.value=query;
  globalAtlas=null;
  setGlobalSide(parseNomenclatureQuery(query).side||'all');
}
function renderGlobalSearch(){
  const query=globalInput.value.trim(),parsed=parseCoordinateQuery(query),s=t();
  const fragment=document.createDocumentFragment();
  $('globalSearchStatus').textContent='';
  $('globalAtlasFilters').replaceChildren();
  if(!query){
    fragment.append(nameElement('p',isAnimalEdition?s.globalIntroAnimal:s.globalIntro));
    const examples=nameElement('div','','global-examples');
    const exampleTerms=isAnimalEdition
      ? ['CA1','MOp','BLA','VTA','dlPFC','V1','LIP','海马','-2.7, -2.6, -2.8']
      : ['retrosplenial cortex','VWFA','SLF','钩束','Hippocampus','压后皮层','-42, 18, 24'];
    for(const term of exampleTerms){
      examples.append(actionButton(term,()=>{setPickerQuery(term);renderGlobalSearch();globalInput.focus();}));
    }
    fragment.append(examples);
    if (!isAnimalEdition && embedBridge?.embedMode !== 'mini') {
      const batchBtn = actionButton(
        uiLanguage === 'en'
          ? 'Batch-project paper MNI coordinate table in 3D (Beta) ↗'
          : '粘贴论文 MNI152 坐标表批量 3D 投影（测试） ↗',
        () => {
          globalDialog.close();
          coordTableUI?.openDialog();
        },
      );
      batchBtn.className = 'global-coord-table-btn';
      fragment.append(batchBtn);
    }
  }else if(parsed.kind==='coordinate'){
    fragment.append(actionButton(s.locate+' · '+formatPoint(parsed.point),()=>globalCoordinateAction(()=>locateCoordinatePoint(parsed.point))));
  }else if(parsed.kind==='invalid'){
    fragment.append(nameElement('p',s.coordHintInvalid));
  }else{
    const currentAtlasId=activeAtlasId();
    const result=searchBrainNomenclature(nomenclatureStore.data,query,{currentAtlasId,hemisphere:globalSide,overrideSide:true});
    const known=new Set(result.allAtlasMatches.filter(p=>p.atlasId===currentAtlasId).map(p=>p.id));
    for(const term of parseNomenclatureQuery(query).terms){
      for(const {entry,kind,score,matchedText} of searchRegionCatalog(catalog,term,{hemisphere:globalSide,limit:catalog.length})){
        if(known.has(entry.id))continue;
        known.add(entry.id);
        result.allAtlasMatches.push({...entry,atlasId:currentAtlasId,sourceName:entry.canonicalName,matchKind:kind,score,matchedText});
      }
    }
    renderGlobalMatches(fragment,result);
    if(!fragment.childNodes.length)fragment.append(nameElement('p',s.emptySearch));
  }
  if(!nomenclatureStore.data && parsed.kind==='name')fragment.append(nameElement('p',globalLoading?s.globalLoading:s.globalUnavailable));
  globalResults.replaceChildren(fragment);
}
async function openGlobalSearch(){
  openDialog('globalSearchDialog');
  const additiveWrap=$('globalAdditiveWrap');
  const additiveToggle=$('globalAdditiveToggle');
  if(additiveWrap&&additiveToggle){
    additiveWrap.hidden=selectedIds.size===0;
    additiveToggle.checked=selectedIds.size>0&&multiSelectMode;
  }
  globalInput.focus();
  globalInput.select();
  globalLoading=!nomenclatureStore.data;
  renderGlobalSearch();
  await nomenclatureStore.load();
  globalLoading=false;
  if(globalDialog.open)renderGlobalSearch();
}
$('globalSearchButton').onclick=openGlobalSearch;
$('closeGlobalSearch').onclick=()=>globalDialog.close();
globalInput.oninput=()=>{setPickerQuery(globalInput.value);renderGlobalSearch();};
$('globalHemispheres').onclick=e=>{
  const side=e.target.closest('[data-side]')?.dataset.side;
  if(!side)return;
  setGlobalSide(side);
  renderGlobalSearch();
  globalInput.focus();
};
globalResults.addEventListener('click',e=>{
  if(e.target.closest('button')&&!e.target.closest('.global-examples'))globalDialog.close();
},true);
globalDialog.addEventListener('keydown',e=>{
  if(e.isComposing)return;
  const rows=[...globalResults.querySelectorAll('button:enabled')];
  if(!rows.length)return;
  const index=rows.indexOf(document.activeElement);
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){
    e.preventDefault();
    const next=e.key==='ArrowDown'?index+1:index<0?rows.length-1:index-1;
    rows[(next+rows.length)%rows.length].focus();
  }else if(e.key==='Enter'&&document.activeElement===globalInput){
    e.preventDefault();rows[0].click();
  }
});
document.addEventListener('keydown',e=>{
  if(!e.isComposing && (e.key==='/' || (e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k') &&
    !e.target.closest('input,textarea,select,[contenteditable]:not([contenteditable=false])') && !document.querySelector('dialog[open]')){
    e.preventDefault();openGlobalSearch();return;
  }
  const sidebarOpen=$('sidebar').classList.contains('open');
  if(e.key==='Escape'){
    if(analysisUI?.isSchemeMenuOpen?.()){analysisUI.closeSchemeMenu({restoreFocus:true});return;}
    if(sidebarOpen)setSidebar(false);
    else if(!document.querySelector('dialog[open],:popover-open,[data-open="true"]')){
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
window.brainDebug={get scene(){return scene;},get state(){return {...state,edition:isAnimalEdition?'animal':'human',species:mode==='volume'?(volume?.species||'human'):'human',mode,format:mode==='volume'?(volume?.format||'volume'):'surface',tissue:isWhiteMatterVolume()?'white-matter':'gray-matter',glassBrain:{loaded:Boolean(glassBrainMesh),visible:Boolean(scene?.referenceShell?.visible),contextActive:Boolean(scene?.isGlassContextRevealActive?.()),opacity:glassBrainOpacity,style:glassBrainStyle},tractRadius:scene?.options?.tractRadius??tractRadius,lens:activeLens,sound:sound.enabled,accent:accentTheme?.state,ready,selected,selectedIds:[...selectedIds],multiSelectMode,searchFocusReveal:Boolean(scene?.options?.searchFocusReveal),hoveredPreviewId,background:viewerBackground.state,hemispheres:hemisphereControls.state,explode:scene?.explodeState,visits:{...visitCounter.state},support:{...supportShare.state},pwa:pwa?.state,embedded:Boolean(embedBridge?.embedded),shareUrl:currentShareUrl(),viewState:scene?.getViewState?.()||null,coordTable:{count:coordTableUI?.points?.length||0,selectedId:coordTableUI?.selectedId||null,stats:coordTableUI?.stats||null},gmWm:{loaded:Boolean(gmWmConnectivityData),overlayEnabled:Boolean(gmWmUI?.overlayEnabled),activeBundleIds:gmWmUI?.activeBundleIds||[]},analysis:analysisUI.state,inspector:inspector.state,customAnalysis:customAnalysis.state,functions:functionExplorer.state,coordinate:coordinateFocus?{id:coordinateFocus.id,point:[...coordinateFocus.point],candidateIds:coordinateFocus.candidates.map(row=>row.id)}:null,regions:activeRegions().length,meshes:mode==='surface'?1:isStreamlineVolume()?(scene?.tractLayer?.meshes.size||0):scene?.regions.size,surface:hasSurface,flipFaces:scene?.options.flipFaces,smoothing:scene?.options.smoothing,smoothVox,meshRetention:scene?.options.meshRetention,meshStats:scene?.meshStats,depthOpacity:scene?.options.depthOpacity,smoothingBusy,language,uiLanguage,world:mode==='surface'?[...(nativeSession?.point||[0,0,0])]:isStreamlineVolume()?[...(rawPickWorld||[0,0,0])]:[...slices.world],sliceSelected:mode==='surface'||isStreamlineVolume()?null:slices.selected,sliceUnderlay:{loaded:Boolean(t1wUnderlayVolume),mode:sliceUnderlayMode,active:Boolean(slices?._useUnderlay?.())},pickerMode,catalogSize:catalog.length,candidateIds:[...candidateIds],rawPickWorld:rawPickWorld?[...rawPickWorld]:null,native:nativeSession?{templateId:nativeSession.dataset.template.id,sourceIds:nativeSession.dataset.regions.map(({id,sourceLabelId,hemisphere})=>({id,sourceLabelId,hemisphere}))}:null};}};
let initialBootPromise = Promise.resolve();
let liveQueue = null;
let liveCommandSeq = 0;

function planAutoLocate(query, currentAtlasId, availableAtlasIds) {
  return resolveSmartAutoLocateTarget(nomenclatureStore.data, query, {
    currentAtlasId,
    availableAtlasIds,
    fallbackGrayAtlasId: defaultAtlasId,
    isWhiteMatterAtlas: (id) =>
      atlasLibrary?.entries.find(entry => entry.id === id)?.tissue === 'white-matter',
    allowCrossAtlasPinFallback: !isAnimalEdition,
  });
}

async function resolveEffectiveAutoCommand(link, fallbackAtlasId) {
  const requestedAtlasId = link?.atlasId || fallbackAtlasId || activeAtlasId();
  const unchanged = { atlasId: requestedAtlasId, autoAtlas: false, plan: null, requestedAtlasId };
  const textQuery = link?.regionQuery || link?.query;
  if (
    !atlasLibrary || !link?.hasDeepLink || link.clear || link.mode === 'surface' ||
    link.coordinate || (Array.isArray(link.regionIds) && link.regionIds.length) ||
    link.regionId != null || !textQuery || !(link.auto || embedBridge?.embedMode === 'mini')
  ) return unchanged;

  // Resolve before loading a volume so a cross-atlas query only builds the target atlas.
  await nomenclatureStore.load();
  const availableAtlasIds = atlasLibrary.entries.map(entry => entry.id);
  const plan = planAutoLocate(textQuery, requestedAtlasId, availableAtlasIds);
  if (plan.autoAtlas && plan.targetAtlasId && availableAtlasIds.includes(plan.targetAtlasId)) {
    return { atlasId: plan.targetAtlasId, autoAtlas: true, plan, requestedAtlasId };
  }
  return { ...unchanged, plan };
}

function pinNotice(plan, picker) {
  const { hit, mni } = plan;
  const hemisphere = picker.side;
  const autoSwitchedTo = lastAtlasChangeAuto ? activeAtlasId() : null;
  if (hit.kind === 'cross-atlas-pin') {
    const row = { atlasId: hit.targetAtlasId, id: hit.targetRegionId, hemisphere, mni };
    return {
      concept: {
        zh: hit.targetRegionNameZh,
        en: hit.targetRegionNameEn,
        atlasMatches: [row],
        peaks: [],
      },
      row,
      picker: { ...picker, atlas: hit.targetAtlasId },
      autoSwitchedTo,
    };
  }
  return {
    concept: hit.concept,
    row: { mni, hemisphere, z: hit.peakZ },
    picker,
    autoSwitchedTo,
  };
}

async function applyAutoLocatePlan(plan, picker, seq) {
  const { action, targetAtlasId, hit, mni } = plan;
  const needsSwitch = action === 'switch-region' || action === 'switch-pin';
  if (needsSwitch && activeAtlasId() !== targetAtlasId && atlasLibrary) {
    await loadSearchAtlas(targetAtlasId, true);
    if (seq !== liveCommandSeq) return;
  }

  const targetLoaded = action === 'switch-region' && activeAtlasId() === targetAtlasId;
  if (action === 'current-region' || targetLoaded) {
    if (globalDialog.open) globalDialog.close();
    focusNamedRegion(plan.regionId);
    namedReference = {
      concept: hit?.concept || null,
      row: hit?.concept ? { hemisphere: picker.side } : null,
      picker,
      autoSwitchedTo: plan.autoAtlas ? targetAtlasId : null,
    };
    renderNameNotice();
    return true;
  }

  if (action === 'none' && isAnimalEdition) {
    const hits = searchRegionCatalog(catalog, picker.query);
    const top = hits[0];
    if (!top || !(top.kind === 'exact' || top.kind === 'alias' || hits.length === 1)) return false;
    if (globalDialog.open) globalDialog.close();
    focusNamedRegion(top.entry.id);
    namedReference = { picker };
    renderNameNotice();
    return true;
  }

  if (action === 'none' || (action === 'switch-region' && isAnimalEdition)) return false;
  if (!mni || !locateCoordinatePoint(mni, { silent: true })) return false;
  if (globalDialog.open) globalDialog.close();

  // A cortical atlas can contain the point in its volume but have no label at that depth.
  if (
    !isAnimalEdition && hit?.kind === 'nomenclature-pin' && coordinateFocus?.id === null &&
    activeAtlasId() !== ANATOMICAL_ATLAS &&
    atlasLibrary?.entries.some(entry => entry.id === ANATOMICAL_ATLAS)
  ) {
    await loadSearchAtlas(ANATOMICAL_ATLAS, true);
    if (seq !== liveCommandSeq) return;
    if (!locateCoordinatePoint(mni, { silent: true })) return false;
  }
  namedReference = pinNotice(plan, picker);
  renderNameNotice();
  return true;
}

async function openQueryPicker(
  query,
  seq,
  { autoLocate = false, preResolvedPlan = null, requestedAtlasId = null } = {},
) {
  if (!preResolvedPlan) {
    await nomenclatureStore.load();
    if (seq !== liveCommandSeq) return;
  }
  if (autoLocate) {
    const plan = preResolvedPlan || planAutoLocate(
      query,
      requestedAtlasId || activeAtlasId(),
      atlasLibrary?.entries.map(entry => entry.id) || [],
    );
    const picker = { query, side: plan.result.hemisphere || 'all', atlas: null };
    const located = await applyAutoLocatePlan(plan, picker, seq);
    if (seq !== liveCommandSeq || located) return;
  }
  setPickerQuery(query);
  await openGlobalSearch();
}

async function applyRestoredViewState(viewState, seq) {
  if (!viewState || seq !== liveCommandSeq) return;
  if (viewState.background) {
    if (['light', 'white', 'dark'].includes(viewState.background)) {
      viewerBackground?.setPreset?.(viewState.background, { persist: false });
    } else if (/^#[0-9a-f]{6}$/i.test(viewState.background)) {
      viewerBackground?.setColor?.(viewState.background, { persist: false });
    }
  }
  if (viewState.shellStyle === 'xray' || viewState.shellStyle === 'frosted') {
    glassBrainStyle = viewState.shellStyle;
    if ($('shellStyle')) $('shellStyle').value = glassBrainStyle;
    syncGlassBrainUI();
  }
  if (Number.isFinite(viewState.explode) && viewState.explode > 0) {
    applyExplode(viewState.explode, { animate: false });
  }
  if (viewState.networkId && !isPureAnatomyVolume()) {
    const sepIndex = viewState.networkId.indexOf(':');
    const schemeId = sepIndex > 0 ? viewState.networkId.slice(0, sepIndex) : (analysisUI?.state?.scheme || 'yeo7');
    const netId = sepIndex > 0 ? viewState.networkId.slice(sepIndex + 1) : viewState.networkId;
    if ($('networkScheme') && [...$('networkScheme').options].some((opt) => opt.value === schemeId)) {
      $('networkScheme').value = schemeId;
      $('networkScheme').dispatchEvent(new Event('change'));
    }
    if ($('highlightNetwork') && [...$('highlightNetwork').options].some((opt) => opt.value === netId)) {
      $('highlightNetwork').value = netId;
      $('highlightNetwork').dispatchEvent(new Event('change'));
    }
  }
  if (viewState.functionId && !isPureAnatomyVolume() && !isAnimalEdition) {
    await ensureFunctionalResults();
    if (seq !== liveCommandSeq) return;
    functionExplorer?.selectConceptById?.(viewState.functionId, { reveal: !isMiniEmbedMode() });
  }
  if (Array.isArray(viewState.points) && viewState.points.length && !isAnimalEdition && !isWhiteMatterVolume()) {
    coordTableUI?.setPoints(viewState.points, { reveal: !isMiniEmbedMode(), emit: true });
  }
  if (viewState.linkedTracts && selectedIds.size > 0 && !isAnimalEdition && !isWhiteMatterVolume()) {
    await loadGmWmConnectivity();
    if (seq !== liveCommandSeq) return;
    gmWmUI?.setOverlayEnabled(true, { openSection: true });
  }
  if (viewState.position && viewState.target) {
    scene?.applyViewState({
      position: viewState.position,
      target: viewState.target,
      zoom: viewState.zoom,
    });
  }
}

async function applyInitialDeepLink(link, seq, { preResolvedPlan, requestedAtlasId } = {}) {
  if (seq !== liveCommandSeq || !link?.hasDeepLink) return;
  if (link.clear || link.mode === 'surface') lastAtlasChangeAuto = false;
  if (link.clear) {
    if (globalDialog.open) globalDialog.close();
    clearCoordinate();
    selectRegion(null);
    return;
  }
  const hasExplicitCamera = Boolean(link.state?.position && link.state?.target);
  const requestedIds=Array.isArray(link.regionIds)&&link.regionIds.length
    ? link.regionIds
    : (link.regionId!==null&&link.regionId!==undefined?[link.regionId]:[]);
  if(globalDialog.open && (link.coordinate||requestedIds.length))globalDialog.close();
  if(link.mode==='surface'){
    await loadNativeDemo();
    if(seq===liveCommandSeq&&mode==='surface'&&nativeSession){
      if(requestedIds.length){
        const matched=requestedIds
          .map(rid=>nativeSession.dataset.regions.find(r=>r.id===rid||r.sourceLabelId===rid))
          .filter(Boolean);
        if(matched.length){
          setSearchReveal(true);
          selectNativeRegion(matched[0].id,undefined,true,{ids:matched.map(m=>m.id)});
        }
      }else if(link.regionQuery||link.query){
        await openQueryPicker(link.regionQuery || link.query, seq, {
          autoLocate: Boolean(link.auto || embedBridge?.embedMode === 'mini'),
        });
      }
      if (link.state) await applyRestoredViewState(link.state, seq);
    }
    return;
  }
  if(link.coordinate){
    if(!locateCoordinatePoint(link.coordinate,{silent:true}))toast(t().coordOutOfBounds);
    if (link.state) await applyRestoredViewState(link.state, seq);
    return;
  }
  if (isMultimodalLens(link.lens)) setLens(link.lens, { silent: true });
  if(requestedIds.length){
    clearCoordinate();
    const matched=requestedIds
      .map(rid=>volume?.regions?.find(r=>r.id===rid))
      .filter(Boolean);
    if(matched.length){
      setSearchReveal(true);
      const chosen=selectRegion(matched[0].id,undefined,true,{ids:matched.map(m=>m.id)});
      if(chosen&&matched.length===1&&!hasExplicitCamera)scene?.focusRegion(matched[0].id,chosen);
    }else{
      toast(uiLanguage==='en'?`Region ID ${requestedIds.join(', ')} not found in this atlas.`:`当前图谱中未找到编号 ${requestedIds.join(', ')}。`);
    }
    if (link.state) await applyRestoredViewState(link.state, seq);
    return;
  }
  const textQuery=link.regionQuery||link.query;
  if(textQuery){
    clearCoordinate();
    await openQueryPicker(textQuery, seq, {
      autoLocate: Boolean(link.auto || embedBridge?.embedMode === 'mini'),
      preResolvedPlan,
      requestedAtlasId,
    });
    if (link.state) await applyRestoredViewState(link.state, seq);
    return;
  }
  if (link.lens && link.lens !== 'region' && !isMultimodalLens(link.lens)) {
    setLens(link.lens,{silent:true,openPicker:!link.state?.functionId});
  }
  if (link.state) {
    await applyRestoredViewState(link.state, seq);
  }
}
async function handleLiveBridgeCommand(cmd, seq) {
  if (seq !== liveCommandSeq) return;
  suppressBridgeEmit = true;
  try {
    if (cmd.lang && cmd.lang !== uiLanguage) applyUiLanguage(cmd.lang, { persist: false });
    if (cmd.theme) viewerBackground?.setPreset?.(cmd.theme, { persist: false });
    const resolved = await resolveEffectiveAutoCommand(cmd, activeAtlasId());
    if (seq !== liveCommandSeq) return;
    const effectiveAtlasId = resolved.atlasId;
    lastAtlasChangeAuto = Boolean(resolved.autoAtlas);
    if (
      effectiveAtlasId && cmd.mode !== 'surface' && atlasLibrary &&
      activeAtlasId() !== effectiveAtlasId
    ) {
      if (globalDialog.open && !cmd.query && !cmd.regionQuery) globalDialog.close();
      await loadSearchAtlas(effectiveAtlasId, resolved.autoAtlas);
      if (seq !== liveCommandSeq) return;
    }
    if (cmd.hasDeepLink) {
      await applyInitialDeepLink(cmd, seq, {
        preResolvedPlan: resolved.plan,
        requestedAtlasId: resolved.requestedAtlasId,
      });
    }
    if (seq !== liveCommandSeq) return;
    if (Number.isInteger(cmd.seq) && cmd.seq > lastCompletedBridgeSeq) {
      lastCompletedBridgeSeq = cmd.seq;
    }
  } finally {
    suppressBridgeEmit = false;
    if (seq === liveCommandSeq) emitEmbedState({ immediate: true });
  }
}
embedBridge=initEmbedBridge({
  window,
  document,
  getAvailableAtlasIds:()=>atlasLibrary?atlasLibrary.entries.map(e=>e.id):[],
  onCommand:cmd=>{
    const seq=++liveCommandSeq;
    liveQueue=(liveQueue||initialBootPromise).then(()=>handleLiveBridgeCommand(cmd,seq)).catch(error=>toast(error.message));
  },
});
if(atlasLibrary){
  const availableAtlasIds=atlasLibrary.entries.map(e=>e.id);
  const initialDeepLink=parseStartupCommand(location.search,location.hash,{availableAtlasIds});
  const initialAtlasId=chooseInitialAtlasId({
    deepLinkAtlasId:initialDeepLink.atlasId,
    storage:safeLocalStorage,
    availableAtlasIds,
    fallbackId:defaultAtlasId,
    storageKey:atlasStorageKey,
  });
  populateAtlasChoice();
  $('atlasChoice').onchange = () => {
    const atlasId = $('atlasChoice').value;
    if (atlasId) {
      loadSearchAtlas(atlasId, false);
      return;
    }
    $('atlasChoice').value = volume?.atlasEntry?.id || '';
    atlasPicker?.sync();
  };
  $('atlasControl').hidden=false;
  applyUiLanguage(initialDeepLink.lang||uiLanguage,{persist:false});
  initialBootPromise = (async () => {
    suppressBridgeEmit = true;
    try {
      const resolved = await resolveEffectiveAutoCommand(initialDeepLink, initialAtlasId);
      const effectiveAtlasId = resolved.atlasId;
      lastAtlasChangeAuto = Boolean(resolved.autoAtlas);
      $('atlasChoice').value = effectiveAtlasId;
      atlasPicker?.sync();
      await loadCatalogAtlas(effectiveAtlasId);
      await applyInitialDeepLink(initialDeepLink, 0, {
        preResolvedPlan: resolved.plan,
        requestedAtlasId: resolved.requestedAtlasId,
      });
      if (Number.isInteger(initialDeepLink.seq) && initialDeepLink.seq > lastCompletedBridgeSeq) {
        lastCompletedBridgeSeq = initialDeepLink.seq;
      }
    } finally {
      suppressBridgeEmit = false;
      emitEmbedState({ immediate: true });
    }
  })();
}else if(activeAtlasCatalog.length){
  applyUiLanguage(uiLanguage,{persist:false});
  const requestedLens = parseStartupCommand(location.search, location.hash).lens;
  if (isMultimodalLens(requestedLens)) setLens(requestedLens, { silent: true });
  $('loading').hidden=true;
  const link=document.createElement('a');link.href='index.html';link.textContent=uiLanguage==='en'?'Open offline single-file demo':'打开单文件离线演示';
  $('scene').replaceChildren(uiLanguage==='en'?'Open the multi-atlas version via a local HTTP server. ':'多图谱版请通过本地服务器打开。',link);
}else{
  const initialDeepLink=parseStartupCommand(location.search,location.hash);
  applyUiLanguage(initialDeepLink.lang||uiLanguage,{persist:false});
  initialBootPromise=loadDemo().then(()=>applyInitialDeepLink(initialDeepLink,0));
}
