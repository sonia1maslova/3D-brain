import { chromium } from 'playwright-core';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const paths=process.argv.slice(2);
if(!paths.length)throw new Error('Supply the HTML entry paths to verify.');
const output=resolve(process.env.BRAIN_DELIVERY_OUT||'test-results');
await mkdir(output,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--no-sandbox','--enable-unsafe-swiftshader']});
const results=[];
try{
  for(const [i,entry] of paths.entries()){
    const file=resolve(entry),html=await readFile(file,'utf8');
    const isTemplate=file===resolve('templates/app.html');
    if(!isTemplate)assert.ok(!html.includes('/*__STYLE__*/')&&!html.includes('/*__APP__*/')&&!html.includes('__TEMPLATE_ONLY_'),'Runnable entry must contain compiled code without the template redirect.');
    const page=await browser.newPage({viewport:{width:1440,height:960}}),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route(/^https?:\/\//,r=>r.abort());
    await page.goto(pathToFileURL(file).href);
    await page.waitForFunction(()=>document.body.dataset.ready==='true',{},{timeout:120000});
    const expectedURL=pathToFileURL(isTemplate?resolve(dirname(file),'../index.html'):file).href;
    assert.equal(page.url(),expectedURL,'Template must open the built entry; runnable HTML must stay on its own URL.');
    assert.equal(await page.locator('#templateNotice').count(),0,'Template fallback must not appear inside the running application.');
    assert.equal(await page.locator('.sheet').evaluate(el=>getComputedStyle(el).borderRadius),'16px','Styles must be applied.');
    assert.equal(await page.locator('#scene canvas').count(),1,'3D canvas must exist.');
    assert.equal(await page.locator('.region-row').count(),100,'Demo atlas must load.');
    assert.equal(await page.evaluate(()=>window.brainDebug.state.smoothing),2,'Default geometry must use medium smoothing.');
    assert.equal(await page.locator('.original').count(),0,'Rows must show one language at a time.');
    assert.equal(await page.locator('#mobileList').isVisible(),true,'Name selector must be discoverable on desktop.');
    assert.equal(await page.locator('#sidebar').isVisible(),false);
    await page.locator('#mobileList').click();
    await page.locator('.region-row[data-id="15"]').click();
    assert.equal(await page.evaluate(()=>window.brainDebug.state.selected),15,'Selection must work.');
    await page.locator('#mobileList').click();
    await page.locator('[data-language="en"]').click();
    assert.match(await page.locator('#selectedName').textContent(),/Left/,'English naming must work offline.');
    await page.locator('[data-language="zh"]').click();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.slice canvas').count(),3,'All voxel slices must exist.');
    await page.locator('#clearSelection').click();
    assert.deepEqual(errors,[]);
    if(i===paths.length-1)await page.screenshot({path:resolve(output,'delivery-fixed.png'),fullPage:true});
    results.push({file,openedURL:page.url(),templateRedirect:isTemplate,styles:true,meshes:await page.evaluate(()=>window.brainDebug.state.meshes),selection:true,offline:true,checkedAt:new Date().toISOString()});
    console.log('PASS',file);await page.close();
    if(isTemplate){
      const fallback=await browser.newPage({javaScriptEnabled:false});
      await fallback.goto(pathToFileURL(file).href);
      assert.equal(await fallback.locator('#templateNotice').isVisible(),true,'A readable fallback must remain if scripting is disabled.');
      assert.equal(await fallback.locator('#templateNotice a').evaluate(a=>a.href),expectedURL,'Fallback link must point to the built entry.');
      assert.equal(await fallback.locator('.app-layout').isVisible(),false,'Do not show a nonfunctional application when the template is opened directly.');
      await fallback.close();
    }
  }
}finally{await browser.close();}
await writeFile(resolve(output,'delivery-check.json'),JSON.stringify(results,null,2));
