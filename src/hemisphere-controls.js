/** Display arrangement only; atlas coordinates and analysis identity stay intact. */
export function initHemisphereControls({document,scene,onChange=()=>{},getLanguage=()=>'zh'}){
  const byId=id=>document.getElementById(id),mode=byId('hemisphereDisplay'),gap=byId('hemisphereGap'),value=byId('hemisphereGapValue'),note=byId('hemisphereDisplayNote');
  let preference={mode:'both',gap:0};
  function refresh(){
    const en=getLanguage()==='en';
    let status=scene?.hemisphereState||{supported:false};
    if(preference.mode!=='both'&&status.counts?.[preference.mode]===0){preference={...preference,mode:'both'};scene?.setHemisphereDisplay(preference);status=scene?.hemisphereState||status;}
    const supported=Boolean(scene&&status.supported);
    mode.value=preference.mode;gap.value=String(preference.gap);value.textContent=preference.gap+' mm';
    mode.disabled=!supported;gap.disabled=!supported||preference.mode!=='both';
    const bilateral=byId('bilateralSubgroup');if(bilateral)bilateral.hidden=!supported||preference.mode!=='both';
    byId('separateHemispheres').disabled=!supported;byId('joinHemispheres').disabled=!supported;
    for(const option of mode.options||[])if(option.value!=='both')option.disabled=!supported||status.counts?.[option.value]===0;
    const quick=byId('toggleHemisphereSplit');if(quick){quick.disabled=!supported;quick.textContent=preference.mode==='both'&&preference.gap>0?(en?'Join Hemispheres':'合拢半球'):(en?'Split Hemispheres':'分开半球');}
    note.hidden=supported;
    note.textContent=status.reason==='external-surface'
      ?(en?'External surfaces cannot be split by hemisphere; switch back to ROI shells or standard surfaces.':'外部曲面暂不拆分；请切回脑区外壳或使用标准表面。')
      :(en?'No left/right hemisphere labels detected; kept in original position.':'当前数据没有明确的左右分区，保留原位显示。');
  }
  function apply(next){
    const modes=['both','left','right'],n=Number(next.gap);
    preference={mode:modes.includes(next.mode)?next.mode:'both',gap:Number.isFinite(n)?Math.max(0,Math.min(120,n)):0};
    if(preference.mode!=='both'&&scene?.hemisphereState?.counts?.[preference.mode]===0)preference.mode='both';
    scene?.setHemisphereDisplay(preference);refresh();onChange();
  }
  mode.addEventListener('change',()=>apply({...preference,mode:mode.value}));
  gap.addEventListener('input',()=>apply({...preference,gap:gap.value}));
  byId('separateHemispheres').onclick=()=>apply({mode:'both',gap:60});
  byId('joinHemispheres').onclick=()=>apply({mode:'both',gap:0});
  const quick=byId('toggleHemisphereSplit');if(quick)quick.onclick=()=>apply({mode:'both',gap:preference.mode==='both'&&preference.gap>0?0:60});
  refresh();
  return {refresh,ensureVisible(side){if(preference.mode!=='both'&&side!==preference.mode)apply({...preference,mode:side||'both'});},get state(){return {...preference,...scene?.hemisphereState};}};
}
