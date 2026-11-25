import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';

const root=resolve(import.meta.dirname,'../..');
const out=resolve(root,'source/test-results/browser-acceptance-20261110/captures');
await mkdir(out,{recursive:true});
const entry=resolve(process.env.BRAIN_CAPTURE_ENTRY||resolve(root,'3D_brain.html'));
const report={passed:false,html_sha256:createHash('sha256').update(await readFile(entry)).digest('hex'),entry,checks:[],screenshots:[],errors:[],requests:[],mobileEmulation:{width:390,height:844,isMobile:true,hasTouch:true,deviceScaleFactor:1}};
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--no-sandbox','--enable-unsafe-swiftshader']});
const pass=name=>{report.checks.push({name,passed:true});console.log('PASS',name);};
let page;
async function open(options){
  const context=await browser.newContext(options);page=await context.newPage();
  page.on('pageerror',e=>report.errors.push(e.message));
  await page.route(/^https?:\/\//,r=>{report.requests.push(r.request().url());return r.abort();});
  await page.goto(pathToFileURL(entry).href);
  await page.waitForFunction(()=>document.body.dataset.ready==='true'&&!window.brainDebug.state.smoothingBusy,null,{timeout:120000});
  return context;
}
async function shot(name,fullPage=false){const path=resolve(out,name+'.png');await page.screenshot({path,fullPage});report.screenshots.push(path);}
async function frame(){await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));}
async function hit(){return page.evaluate(()=>{
  const s=brainDebug.scene,r=s.renderer.domElement.getBoundingClientRect();
  for(let y=.25;y<.8;y+=.08)for(let x=.2;x<.85;x+=.08){
    const point={x:r.left+r.width*x,y:r.top+r.height*y};const h=s._pick({clientX:point.x,clientY:point.y});
    if(h?.id)return {...point,id:h.id};
  }return null;
});}
try{
  let context=await open({viewport:{width:1440,height:900}});
  await page.mouse.move(0,0);await shot('desktop');
  const start=await page.evaluate(()=>brainDebug.scene.camera.position.toArray());
  await page.mouse.move(680,400);await page.mouse.down();await page.mouse.move(770,430,{steps:8});await page.mouse.up();await frame();
  assert.notDeepEqual(await page.evaluate(()=>brainDebug.scene.camera.position.toArray()),start);pass('Desktop drag rotates the actual brain');
  await page.locator('#resetView').click();await frame();
  await page.locator('#nativeMode').click();await page.waitForFunction(()=>brainDebug.state.mode==='surface');await frame();
  await page.locator('#toggleHemisphereSplit').click();assert.equal(await page.evaluate(()=>brainDebug.state.hemispheres.gap),60);
  await shot('desktop-surface-separated');pass('Surface hemisphere separation is available from the desktop toolbar');
  await context.close();

  context=await open({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
  await shot('mobile');await shot('mobile-full',true);
  const camera=await page.evaluate(()=>brainDebug.scene.camera.position.toArray());
  const r=await page.locator('#scene').boundingBox(),x=r.x+r.width*.5,y=r.y+r.height*.5;
  const session=await context.newCDPSession(page);
  await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]});
  for(let step=1;step<=6;step++)await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+step*9,y:y+step*2,id:1}]});
  await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await frame();
  assert.notDeepEqual(await page.evaluate(()=>brainDebug.scene.camera.position.toArray()),camera);pass('Mobile touch drag rotates the actual brain');
  await page.locator('#resetView').tap();await frame();
  const target=await hit();assert.ok(target);await page.touchscreen.tap(target.x,target.y);
  assert.equal(await page.evaluate(()=>brainDebug.state.selected),target.id);
  assert.equal(await page.locator('#hoverLabel').isVisible(),true);assert.equal(await page.locator('#sidebar').isVisible(),false);
  const card=await page.locator('#hoverLabel').boundingBox();assert.ok(card.x>=0&&card.x+card.width<=390);
  await shot('mobile-selected');await page.locator('#hoverLabel button[aria-label="关闭脑区信息"]').tap();pass('Mobile tap selects a parcel and its card can be closed');
  await page.locator('#mobileList').tap();await page.locator('#search').fill('ID:5');await page.locator('[data-language="en"]').tap();await page.locator('.region-row[data-id="5"]').tap();
  assert.match(await page.locator('#selectedName').textContent(),/Left/);await page.locator('#clearSelection').tap();pass('Mobile name search and language switching remain usable');
  await page.locator('#nativeMode').tap();await page.waitForFunction(()=>brainDebug.state.mode==='surface');await frame();
  for(const width of [390,320]){
    await page.setViewportSize({width,height:844});await frame();assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    for(const id of ['importButton','settingsButton','resetView','networkScheme'])assert.ok(await page.locator('#'+id).evaluate(e=>{const r=e.getBoundingClientRect(),p=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return r.width>0&&r.left>=0&&r.right<=innerWidth&&(p===e||e.contains(p));}),`${id} at ${width}`);
  }
  await page.setViewportSize({width:390,height:844});await page.locator('#settingsButton').tap();await page.locator('#hemisphereDisplaySettings > summary').tap();
  await page.locator('#separateHemispheres').tap();assert.equal(await page.evaluate(()=>brainDebug.state.hemispheres.gap),60);
  await page.locator('#displaySettings [popovertargetaction="hide"]').tap();await shot('mobile-surface-separated');pass('Mobile surface mode and half-brain settings work at 390px and 320px');
  await context.close();
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.requests,[]);report.passed=true;
}catch(e){report.failure={message:e.message,stack:e.stack};if(page&&!page.isClosed())try{await shot('failure',true);}catch{}throw e;}
finally{await writeFile(resolve(out,'browser-validation.json'),JSON.stringify(report,null,2));await browser.close();}
