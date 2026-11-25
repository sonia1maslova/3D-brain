import test from 'node:test';
import assert from 'node:assert/strict';
import { initHemisphereControls } from '../src/hemisphere-controls.js';
function fixture(){
  const ids=['hemisphereDisplay','hemisphereGap','hemisphereGapValue','hemisphereDisplayNote','separateHemispheres','joinHemispheres','toggleHemisphereSplit'];
  const nodes=new Map(ids.map(id=>[id,{value:'',hidden:false,disabled:false,textContent:'',listeners:{},addEventListener(t,fn){this.listeners[t]=fn;}}]));
  nodes.get('hemisphereDisplay').options=['both','left','right'].map(value=>({value,disabled:false}));
  const scene={counts:{left:2,right:2,unknown:0},setting:{mode:'both',gap:0},setHemisphereDisplay(v){this.setting={...v};},get hemisphereState(){return {...this.setting,counts:this.counts,supported:this.counts.left+this.counts.right>0,effectiveMode:this.setting.mode};}};
  let changed=0;const ui=initHemisphereControls({document:{getElementById:id=>nodes.get(id)},scene,onChange:()=>changed++});
  return {nodes,scene,ui,get changed(){return changed;}};
}
test('hemisphere shortcuts and the gap slider share one display preference',()=>{
  const f=fixture();f.nodes.get('toggleHemisphereSplit').onclick();assert.deepEqual(f.scene.setting,{mode:'both',gap:60});
  assert.equal(f.nodes.get('toggleHemisphereSplit').textContent,'合拢半球');
  f.nodes.get('hemisphereGap').value='400';f.nodes.get('hemisphereGap').listeners.input();assert.equal(f.scene.setting.gap,120);
  f.nodes.get('joinHemispheres').onclick();assert.deepEqual(f.scene.setting,{mode:'both',gap:0});
});
test('switching to a one-sided dataset recovers from an absent-side preference',()=>{
  const f=fixture();const mode=f.nodes.get('hemisphereDisplay');mode.value='right';mode.listeners.change();
  f.scene.counts={left:1,right:0,unknown:0};f.ui.refresh();
  assert.equal(f.scene.setting.mode,'both');assert.equal(mode.options.find(x=>x.value==='right').disabled,true);
  assert.equal(mode.options.find(x=>x.value==='left').disabled,false);
  f.scene.counts={left:0,right:0,unknown:2};f.ui.refresh();assert.equal(mode.disabled,true);assert.equal(f.nodes.get('hemisphereDisplayNote').hidden,false);
});
test('name selection from the other hemisphere makes that side visible',()=>{
  const f=fixture();const mode=f.nodes.get('hemisphereDisplay');mode.value='left';mode.listeners.change();
  f.ui.ensureVisible('right');assert.equal(f.scene.setting.mode,'right');
  f.ui.ensureVisible(null);assert.equal(f.scene.setting.mode,'both');assert.ok(f.changed>=3);
});
