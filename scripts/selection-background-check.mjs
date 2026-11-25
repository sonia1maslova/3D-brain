import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const root=resolve(import.meta.dirname,'../..'),out=resolve(process.env.BRAIN_CHECK_OUT||resolve(root,'source/test-results/selection-background-20261104'));
await mkdir(out,{recursive:true});
const entry=resolve(root,'3D_brain.html'),url=pathToFileURL(entry).href;
const report={passed:false,html_sha256:createHash('sha256').update(await readFile(entry)).digest('hex'),checks:[],screenshots:[],errors:[],requests:[],scope:'Selected-only information card and background preference using actual builtin volume and surface data; no analysis service.'};
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--no-sandbox','--enable-unsafe-swiftshader']});
const context=await browser.newContext({viewport:{width:1440,height:1000}});let page;
const check=name=>{report.checks.push({name,passed:true});console.log('PASS',name);};
async function newPage(){const p=await context.newPage();p.on('pageerror',e=>report.errors.push(e.message));await p.route(/^https?:\/\//,r=>{report.requests.push(r.request().url());return r.abort();});return p;}
const ready=()=>page.waitForFunction(()=>document.body.dataset.ready==='true'&&!window.brainDebug.state.smoothingBusy,null,{timeout:120000});
async function shot(name){const p=resolve(out,name+'.png');await page.screenshot({path:p,fullPage:true});report.screenshots.push(p);}
async function hit(){return page.evaluate(()=>{const s=window.brainDebug.scene,r=s.renderer.domElement.getBoundingClientRect();for(const [x,y]of [[.5,.5],[.45,.5],[.55,.5],[.5,.4],[.5,.6],[.4,.4]]){const p={x:r.left+r.width*x,y:r.top+r.height*y},h=s._pick({clientX:p.x,clientY:p.y});if(h?.id)return {...p,id:h.id};}return null;});}
async function selectedCard(id){await page.waitForFunction(id=>!document.getElementById('hoverLabel').hidden&&document.getElementById('hoverLabel').dataset.regionId===String(id),id);assert.equal(await page.locator('#sidebar').isVisible(),false);assert.equal(await page.evaluate(()=>window.brainDebug.state.selected),id);}
async function settings(){if(!await page.locator('#displaySettings').evaluate(n=>n.matches(':popover-open')))await page.locator('#settingsButton').click();}
async function preset(value,color){await settings();await page.locator('#backgroundPreset').selectOption(value);assert.equal(await page.evaluate(()=>window.brainDebug.scene.scene.background.getHexString()),color);assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim()),'#'+color);}
try{
  page=await newPage();await page.goto(url);await ready();
  assert.equal(await page.evaluate(()=>window.brainDebug.state.background.color),'#f0f2f2');
  assert.equal(await page.evaluate(()=>window.brainDebug.scene.scene.background.getHexString()),'f0f2f2');
  assert.equal(await page.locator('#hoverLabel').isVisible(),false);await shot('default-light');check('Fresh viewer uses light grey and no unselected information card');
  const first=await hit();assert.ok(first);await page.mouse.move(first.x,first.y);await page.waitForTimeout(220);
  assert.equal(await page.locator('#hoverLabel').isVisible(),false);check('Moving over the actual model does not open a card');
  await page.mouse.click(first.x,first.y);await selectedCard(first.id);
  assert.ok(await page.locator('#hoverLabel .analysis-center').count());
  await page.mouse.move(1,1);assert.equal(await page.locator('#hoverLabel').isVisible(),true);await shot('selected-card');
  check('Model click selects the parcel and shows a persistent card without opening the left drawer');
  await page.locator('#hoverLabel button[aria-label="关闭脑区信息"]').click();
  await page.mouse.move(first.x,first.y);await page.waitForTimeout(220);assert.equal(await page.locator('#hoverLabel').isVisible(),false);
  await page.locator('#networkScheme').selectOption('yeo17');assert.equal(await page.locator('#hoverLabel').isVisible(),false);
  check('Closing the card keeps selection but pointer movement and data refresh cannot reopen it');
  await page.mouse.click(first.x,first.y);await selectedCard(first.id);await page.keyboard.press('Escape');assert.equal(await page.locator('#hoverLabel').isVisible(),false);
  await page.locator('#mobileList').click();await page.locator('#search').fill('视觉');await page.locator('.region-row[data-id="5"]').click();await selectedCard(5);
  assert.ok(await page.locator('#hoverLabel .analysis-functions li').count()>0);
  await page.locator('#hoverLabel button[aria-label="查看此脑区功能与网络详情"]').click();assert.equal(await page.locator('#functionRankingTable tbody tr').count(),41);
  await page.locator('#regionDialog form button').click();check('Name lookup still selects a parcel, shows its card and opens full details');
  await page.locator('#relatedRegions').click();assert.equal(await page.locator('#sidebar').isVisible(),true);assert.equal(await page.evaluate(()=>window.brainDebug.state.pickerMode),'position');
  assert.equal(await page.locator('#hoverLabel').isVisible(),false);await page.keyboard.press('Escape');check('Nearby candidates remain available only through the manual entry');
  const pixel=await page.locator('.slice canvas').first().evaluate(c=>{const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data,r=c.getBoundingClientRect();for(let y=3;y<c.height-3;y+=3)for(let x=3;x<c.width-3;x+=3){const p=(y*c.width+x)*4,a=[d[p],d[p+1],d[p+2]];if(Math.max(...a)-Math.min(...a)>25&&a.reduce((s,v)=>s+v,0)>150)return {x:r.left+(x+.5)/c.width*r.width,y:r.top+(y+.5)/c.height*r.height};}return null;});
  assert.ok(pixel);await page.mouse.click(pixel.x,pixel.y);const sliceID=await page.evaluate(()=>window.brainDebug.state.selected);assert.notEqual(sliceID,null);await selectedCard(sliceID);check('Slice selection also opens only the selected card');
  await page.locator('#hoverLabel button[aria-label="关闭脑区信息"]').click();
  const originalRGB=await page.evaluate(()=>[...window.brainDebug.scene.colors].map(([id,c])=>[id,c.getHexString()]));
  await preset('white','ffffff');await preset('dark','151a1f');await preset('custom','151a1f');
  await page.locator('#backgroundColor').evaluate(n=>{n.value='#dfe7ea';n.dispatchEvent(new Event('input',{bubbles:true}));});
  assert.equal(await page.evaluate(()=>window.brainDebug.state.background.color),'#dfe7ea');
  assert.deepEqual(await page.evaluate(()=>[...window.brainDebug.scene.colors].map(([id,c])=>[id,c.getHexString()])),originalRGB);
  await shot('background-settings');await page.keyboard.press('Escape');check('Presets and custom colour update the real canvas without changing atlas RGB');
  await page.locator('#nativeMode').click();await ready();assert.equal(await page.evaluate(()=>window.brainDebug.scene.nativeLayer.background.getHexString()),'dfe7ea');
  const native=await hit();assert.ok(native);await page.mouse.move(native.x,native.y);assert.equal(await page.locator('#hoverLabel').isVisible(),false);
  await page.mouse.click(native.x,native.y);await selectedCard(native.id);
  await preset('dark','151a1f');assert.equal(await page.evaluate(()=>window.brainDebug.scene.nativeLayer.background.getHexString()),'151a1f');
  await page.keyboard.press('Escape');check('Surface mode inherits the background and uses the same click-only card');
  await page.locator('#volumeMode').click();await ready();assert.equal(await page.evaluate(()=>window.brainDebug.state.background.color),'#151a1f');
  await preset('custom','151a1f');await page.locator('#backgroundColor').evaluate(n=>{n.value='#dfe7ea';n.dispatchEvent(new Event('input',{bubbles:true}));});await page.keyboard.press('Escape');
  for(const viewport of [{width:768,height:1024},{width:390,height:844}]){await page.setViewportSize(viewport);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));const p=await hit();assert.ok(p);await page.mouse.click(p.x,p.y);await selectedCard(p.id);const c=await page.locator('#hoverLabel').boundingBox();assert.ok(c.x>=0&&c.x+c.width<=viewport.width+1);await shot('selected-'+viewport.width);await page.locator('#hoverLabel button[aria-label="关闭脑区信息"]').click();}
  check('Tablet and mobile selected cards stay within the viewport and can be closed');
  await page.close();page=await newPage();await page.goto(url);await ready();assert.equal(await page.evaluate(()=>window.brainDebug.state.background.color),'#dfe7ea');
  assert.equal(await page.locator('#hoverLabel').isVisible(),false);check('Opening the viewer again restores the saved background without inventing a selection');
  await preset('light','f0f2f2');await page.keyboard.press('Escape');await shot('final-default');
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.requests,[]);report.passed=true;
}catch(e){report.failure={message:e.message,stack:e.stack};if(page)try{await shot('failure');}catch{}throw e;}
finally{await writeFile(resolve(out,'browser-validation.json'),JSON.stringify(report,null,2));await browser.close();}
