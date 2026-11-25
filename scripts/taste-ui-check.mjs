// Run only after the memory preflight has passed. Uses one browser/page, sequentially.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
const root=resolve(import.meta.dirname,'../..');
const out=resolve(process.env.BRAIN_CHECK_OUT||resolve(root,'source/test-results/taste-ui-20261105'));
await mkdir(out,{recursive:true});
const report={passed:false,checkedAt:new Date().toISOString(),html_sha256:createHash('sha256').update(await readFile(resolve(root,'3D_brain.html'))).digest('hex'),checks:[],errors:[],screenshots:[]};
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--no-sandbox','--enable-unsafe-swiftshader']});
const page=await browser.newPage({viewport:{width:1440,height:900}});
const pass=name=>report.checks.push({name,passed:true});
async function shot(name){const path=resolve(out,name+'.png');await page.screenshot({path,fullPage:true});report.screenshots.push(path);}
async function settings(){if(!await page.locator('#displaySettings').evaluate(e=>e.matches(':popover-open')))await page.locator('#settingsButton').click();}
async function accessible(ids){
  for(const id of ids){
    const result=await page.locator('#'+id).evaluate(e=>{
      const r=e.getBoundingClientRect(),p=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
      return {width:r.width,height:r.height,inside:r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight,hit:p===e||e.contains(p)};
    });
    assert.ok(result.width>0&&result.height>0&&result.inside&&result.hit,`${id}: ${JSON.stringify(result)}`);
  }
}
try{
  page.on('pageerror',e=>report.errors.push(e.message));
  await page.route(/^https?:\/\//,r=>{report.errors.push('Unexpected request: '+r.request().url());return r.abort();});
  await page.goto(pathToFileURL(resolve(root,'3D_brain.html')).href);
  await page.waitForFunction(()=>document.body.dataset.ready==='true'&&!window.brainDebug.state.smoothingBusy,null,{timeout:120000});
  assert.equal(await page.locator('#hoverLabel').isVisible(),false);
  assert.equal(await page.locator('#sidebar').isVisible(),false);
  for(const width of [1440,920,768,390,320]){
    await page.setViewportSize({width,height:900});await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));await page.evaluate(()=>scrollTo(0,0));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`Overflow at ${width}`);
    await accessible(['mobileList','helpButton','exportButton','importButton','volumeMode','nativeMode','roiTab','surfaceTab','networkScheme','resetView','settingsButton']);
    await shot('volume-'+width);pass(`Controls visible and clickable at ${width}px`);
  }
  await page.setViewportSize({width:1440,height:900});
  const ratios=await page.locator('.slice canvas').evaluateAll(elements=>elements.map(e=>{const r=e.getBoundingClientRect();return Math.abs((r.width/r.height)/(e.width/e.height)-1);}));
  assert.ok(ratios.every(n=>n<.02),'Slice image aspect ratio changed');pass('Physical slice proportions retained');
  await page.locator('#mobileList').click();await page.locator('#search').fill('ID:5');await page.locator('.region-row[data-id="5"]').click();
  assert.equal(await page.locator('#sidebar').isVisible(),false);assert.equal(await page.locator('#hoverLabel').isVisible(),true);
  await page.locator('#clearSelection').click();assert.equal(await page.locator('#hoverLabel').isVisible(),false);pass('Name search and click-only selection card retained');
  await settings();await page.locator('#backgroundPreset').selectOption('dark');assert.equal(await page.evaluate(()=>window.brainDebug.state.background.color),'#151a1f');
  await page.locator('#backgroundPreset').selectOption('light');pass('Background remains configurable');
  await page.setViewportSize({width:390,height:640});
  for(const id of ['hemisphereDisplaySettings','geometrySettings','viewSettings'])await page.locator('#'+id).evaluate(e=>e.open=true);
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const bounds=await page.locator('#displaySettings').boundingBox();assert.ok(bounds.y>=0&&bounds.y+bounds.height<=640);
  await page.locator('#replaceSurface').scrollIntoViewIfNeeded();assert.equal(await page.locator('#replaceSurface').isVisible(),true);await shot('settings-short-screen');pass('Expanded settings stay inside a short screen and scroll to the final action');
  await page.keyboard.press('Escape');await page.setViewportSize({width:1440,height:900});
  await page.locator('#surfaceTab').click();assert.equal(await page.locator('#useBuiltinSurface').isVisible(),true);
  await page.locator('#useBuiltinSurface').click();await page.waitForFunction(()=>window.brainDebug.state.mode==='surface'&&document.body.dataset.ready==='true',null,{timeout:120000});
  assert.equal(await page.locator('#slicesPanel').isVisible(),false);await accessible(['mobileList','networkScheme','toggleHemisphereSplit','resetView','settingsButton']);await shot('native-surface');pass('Builtin surface template and its toolbar retained');
  assert.deepEqual(report.errors,[]);report.passed=true;
}catch(e){report.failure={message:e.message,stack:e.stack};try{await shot('failure');}catch{}throw e;}
finally{await writeFile(resolve(out,'browser-validation.json'),JSON.stringify(report,null,2));await browser.close();}
