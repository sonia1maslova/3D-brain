// Original taste probe/judge functions, with Playwright replacing its timed-out CDP transport.
// No vendor files are changed. Wait for the real brain, rather than an arbitrary load delay.
import {chromium} from 'playwright-core';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {probe,frame,layout,app,colourShare} from '../../references/taste-20261105/scripts/lib/probe.mjs';
import {judge,judgeLayout,judgeApp,APP_SKIP} from '../../references/taste-20261105/scripts/lib/rules.mjs';
const root=resolve(import.meta.dirname,'../..');
const out=resolve(root,'.taste-skill/ui-20261105/inspect-20261110/playwright');
await mkdir(out,{recursive:true});
const report={passed:false,transport:'Playwright; upstream inspect.mjs timed out at Page.enable',upstreamCommit:'12af471f627f866411b4bd785b19646d3672784c',viewports:[],errors:[],findings:[]};
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--no-sandbox','--enable-unsafe-swiftshader']});
try{
 for(const width of [1440,768,390]){
  const context=await browser.newContext({viewport:{width,height:width===768?1024:width===390?844:900},isMobile:width<600,hasTouch:width<600});
  const page=await context.newPage();page.on('pageerror',e=>report.errors.push(e.message));
  await page.route(/^https?:\/\//,r=>{report.errors.push('Unexpected request: '+r.request().url());return r.abort();});
  await page.goto(pathToFileURL(resolve(root,'3D_brain.html')).href);
  await page.waitForFunction(()=>document.body.dataset.ready==='true'&&!brainDebug.state.smoothingBusy,null,{timeout:120000});
  await page.evaluate(()=>document.fonts.ready);
  const screenshot=resolve(out,'screen-'+width+'.png');const png=await page.screenshot({path:screenshot});
  const m=await page.evaluate(probe),lay=await page.evaluate(layout),a=await page.evaluate(app),f=await page.evaluate(frame);
  a.colourShare=await page.evaluate(colourShare,'data:image/png;base64,'+png.toString('base64'));
  // Apply the same app-specific exclusions AFTER the page/layout rules, as upstream does.
  let findings=[...judge(m,{width,allow:[]}),...judgeLayout(lay,{width,allow:[]})].filter(x=>!APP_SKIP.has(x.id)&&x.id!=='no-title'&&x.id!=='small-title');
  findings.push(...judgeApp(a,m,{width,allow:[]}));
  report.findings.push(...findings.map(x=>({...x,width})));
  report.viewports.push({width,ready:true,metrics:m,layout:lay,app:a,frame:f,screenshot});
  await context.close();
 }
 report.passed=report.errors.length===0&&!report.findings.some(x=>x.level==='FAIL');
}finally{await browser.close();await writeFile(resolve(out,'report.json'),JSON.stringify(report,null,2));}
console.log(JSON.stringify({passed:report.passed,errors:report.errors,findings:report.findings},null,2));
if(!report.passed)process.exitCode=1;
