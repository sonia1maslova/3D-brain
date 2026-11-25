import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { readFile,writeFile,mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
const root=resolve(import.meta.dirname,'../..'),out=resolve(process.env.BRAIN_CHECK_OUT||resolve(root,'source/test-results/hemisphere-display-20261104'));await mkdir(out,{recursive:true});
const entry=resolve(root,'3D_brain.html'),report={passed:false,html_sha256:createHash('sha256').update(await readFile(entry)).digest('hex'),checks:[],errors:[],requests:[],screenshots:[],scope:'Actual builtin hemisphere display, original-coordinate picking/export and template discovery; no analysis service.'};
const manifest=JSON.parse(await readFile(resolve(root,'source/public/surface/manifest.json'),'utf8'));
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--no-sandbox','--enable-unsafe-swiftshader']});let page;
const check=name=>{report.checks.push({name,passed:true});console.log('PASS',name);};
const ready=()=>page.waitForFunction(()=>document.body.dataset.ready==='true'&&!window.brainDebug.state.smoothingBusy,null,{timeout:120000});
async function shot(name){const p=resolve(out,name+'.png');await page.screenshot({path:p,fullPage:true});report.screenshots.push(p);}
async function settings(){if(!await page.locator('#displaySettings').evaluate(e=>e.matches(':popover-open')))await page.locator('#settingsButton').click();if(!await page.locator('#geometrySettings').evaluate(e=>e.open))await page.locator('#geometrySettings summary').click();if(!await page.locator('#hemisphereDisplay').isVisible())await page.locator('#hemisphereDisplaySettings summary').click();}
async function select(id){await page.locator('#mobileList').click();await page.locator('#search').fill('ID:'+id);await page.locator(`.region-row[data-id="${id}"]`).click();}
async function hit(){return page.evaluate(()=>{const s=window.brainDebug.scene,r=s.renderer.domElement.getBoundingClientRect();for(let y=.24;y<.82;y+=.10)for(let x=.15;x<.88;x+=.075){const p={x:r.left+r.width*x,y:r.top+r.height*y},h=s._pick({clientX:p.x,clientY:p.y});if(h?.id)return {...p,id:h.id,source:h.point.toArray(),shown:(h.displayPoint||h.point).toArray()};}return null;});}
try{
  page=await browser.newPage({viewport:{width:1440,height:1000}});page.on('pageerror',e=>report.errors.push(e.message));await page.route(/^https?:\/\//,r=>{report.requests.push(r.request().url());return r.abort();});
  await page.goto(pathToFileURL(entry).href);await ready();
  assert.deepEqual(await page.evaluate(()=>window.brainDebug.state.hemispheres.counts),{left:50,right:50,unknown:0});
  await select(5);const originalOBJ=await page.evaluate(()=>window.brainDebug.scene.exportSelected());await page.locator('#regionDetails').click();const facts=await page.locator('#regionAnalysis').textContent();await page.locator('#regionDialog form button').click();
  await page.locator('#toggleHemisphereSplit').click();
  assert.equal(await page.evaluate(()=>window.brainDebug.state.hemispheres.gap),60);
  const offsets=await page.evaluate(()=>{const s=window.brainDebug.scene;return [...new Set([...s.regions.values()].map(m=>m.position.x))].sort((a,b)=>a-b);});assert.deepEqual(offsets,[-30,30]);
  assert.equal(await page.evaluate(()=>window.brainDebug.scene.exportSelected()),originalOBJ);
  await page.locator('#regionDetails').click();assert.equal(await page.locator('#regionAnalysis').textContent(),facts);await page.locator('#regionDialog form button').click();
  await page.locator('#clearSelection').click();await shot('volume-separated');check('Volume hemispheres separate without changing the selected OBJ or scientific facts');
  const volumeHit=await hit();assert.ok(volumeHit);assert.ok(Math.abs(Math.abs(volumeHit.shown[0]-volumeHit.source[0])-30)<1e-4);
  await page.mouse.click(volumeHit.x,volumeHit.y);assert.equal(await page.evaluate(()=>window.brainDebug.state.selected),volumeHit.id);assert.equal(await page.locator('#sidebar').isVisible(),false);
  assert.equal(await page.locator('#hoverLabel').isVisible(),true);check('Separated volume picking returns original coordinates and keeps click-only information');
  await select(55);await settings();await page.locator('#isolate').check();await page.locator('#hemisphereDisplay').selectOption('left');
  assert.equal(await page.evaluate(()=>window.brainDebug.state.selected),null);assert.equal(await page.evaluate(()=>[...window.brainDebug.scene.regions.values()].filter(m=>m.visible).length),50);
  await page.keyboard.press('Escape');await select(55);assert.equal(await page.evaluate(()=>window.brainDebug.state.hemispheres.effectiveMode),'right');
  await settings();await page.locator('#isolate').uncheck();await page.locator('#joinHemispheres').click();await page.keyboard.press('Escape');await page.locator('#clearSelection').click();
  check('Single-side display clears a hidden isolated selection and search can reveal the other side');
  await page.locator('#surfaceTab').click();assert.ok(await page.locator('#useBuiltinSurface').isVisible());
  await page.locator('#externalSurfaceImport > summary').click();assert.ok(await page.locator('#surfaceFile').isVisible());
  await page.locator('#useBuiltinSurface').click();await ready();assert.equal(await page.evaluate(()=>window.brainDebug.state.mode),'surface');assert.equal(await page.evaluate(()=>window.brainDebug.state.source),'demo');
  check('The former upload dialog now offers a real builtin standard template without requiring a file');
  const beforeNative=await page.evaluate(()=>window.brainDebug.scene.nativeLayer.data.positions.slice(0,18).join(','));
  await page.locator('#toggleHemisphereSplit').click();assert.equal(await page.evaluate(()=>window.brainDebug.state.hemispheres.gap),60);
  const nativeHit=await hit();assert.ok(nativeHit);assert.ok(Math.abs(Math.abs(nativeHit.shown[0]-nativeHit.source[0])-30)<1e-3);
  await page.mouse.click(nativeHit.x,nativeHit.y);assert.equal(await page.evaluate(()=>window.brainDebug.state.selected),nativeHit.id);
  const sourceOBJ=await page.evaluate(()=>window.brainDebug.scene.exportSelected());
  await settings();await page.locator('#hemisphereGap').fill('100');await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>window.brainDebug.scene.exportSelected()),sourceOBJ);
  assert.equal(await page.evaluate(()=>window.brainDebug.scene.nativeLayer.data.positions.slice(0,18).join(',')),beforeNative);
  await page.locator('#clearSelection').click();await shot('surface-separated');check('Native surfaces, boundaries and picking separate while original template geometry and exports stay fixed');
  await settings();await page.locator('#hemisphereDisplay').selectOption('left');await page.keyboard.press('Escape');
  const counts=await page.evaluate(()=>window.brainDebug.scene.nativeLayer._hemispherePieces.filter(p=>p.mesh.visible).map(p=>p.hemisphere||p.side));
  assert.equal(counts.length,1);await shot('left-hemisphere');check('The builtin surface supports a single hemisphere');
  await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await settings();assert.ok(await page.locator('#hemisphereDisplay').isVisible());await page.locator('#separateHemispheres').click();await page.keyboard.press('Escape');await shot('mobile-separated');
  check('Mobile exposes the same hemisphere controls without horizontal overflow');
  await page.setViewportSize({width:1440,height:1000});await settings();await page.locator('#hemisphereDisplay').selectOption('right');await page.keyboard.press('Escape');
  await page.locator('#importButton').click();await page.locator('#nativeTemplate').selectOption('fsLR32k');const template=manifest.templates.find(t=>t.id==='fsLR32k');
  await page.locator('#nativeLabels').setInputFiles(resolve(root,'source/public/surface',template.demoLabels.left.file));await page.locator('#loadNativeFiles').click();
  await page.waitForFunction(()=>!document.getElementById('nativeImportDialog').open&&window.brainDebug.state.source==='user',null,{timeout:120000});
  assert.equal(await page.evaluate(()=>window.brainDebug.state.hemispheres.effectiveMode),'both');
  await settings();
  report.oneSidedImport=await page.evaluate(()=>({state:brainDebug.state.hemispheres,rightOptionDisabled:document.querySelector('#hemisphereDisplay option[value="right"]').disabled}));
  assert.equal(report.oneSidedImport.state.counts.right,0);
  assert.equal(report.oneSidedImport.rightOptionDisabled,true);await page.keyboard.press('Escape');
  assert.ok(await page.evaluate(()=>!window.brainDebug.scene.nativeLayer.displayBounds.isEmpty()));check('Importing one hemisphere safely recovers an incompatible saved side preference');
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.requests,[]);report.passed=true;
}catch(e){report.failure={message:e.message,stack:e.stack};if(page)try{await shot('failure');}catch{}throw e;}
finally{await writeFile(resolve(out,'browser-validation.json'),JSON.stringify(report,null,2));await browser.close();}
