import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';
await mkdir('test-results',{recursive:true});
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--no-sandbox','--enable-unsafe-swiftshader']});
try{
  const page=await browser.newPage({viewport:{width:1440,height:960}});
  page.on('pageerror',e=>console.log('ERROR',e.message));
  await page.goto('http://127.0.0.1:4173');await page.waitForFunction(()=>document.body.dataset.ready==='true',{},{timeout:120000});
  await page.mouse.move(0,0);await page.screenshot({path:'test-results/clean-desktop.png',fullPage:true});
  await page.locator('#mobileList').click();await page.screenshot({path:'test-results/clean-picker.png',fullPage:true});await page.keyboard.press('Escape');
  await page.locator('#settingsButton').click();await page.screenshot({path:'test-results/clean-settings.png',fullPage:true});
  for(const [level,name]of [[0,'original'],[2,'medium'],[3,'strong']]){
    if(!await page.locator('#displaySettings').evaluate(e=>e.matches(':popover-open')))await page.locator('#settingsButton').click();
    await page.locator('#smoothing').selectOption(String(level));await page.waitForFunction(()=>!window.brainDebug.state.smoothingBusy,{},{timeout:120000});await page.keyboard.press('Escape');await page.locator('#scene').screenshot({path:`test-results/mesh-${name}.png`});
  }
  await page.locator('#settingsButton').click();await page.locator('#smoothing').selectOption('2');await page.waitForFunction(()=>!window.brainDebug.state.smoothingBusy,{},{timeout:120000});await page.locator('#flipFaces').check();await page.keyboard.press('Escape');await page.locator('#scene').screenshot({path:'test-results/mesh-flipped.png'});await page.locator('#settingsButton').click();await page.locator('#flipFaces').uncheck();await page.keyboard.press('Escape');
  for(const width of [768,390]){await page.setViewportSize({width,height:width===390?844:1024});await page.screenshot({path:`test-results/clean-${width}.png`,fullPage:true});}
  await page.locator('#mobileList').click();await page.screenshot({path:'test-results/clean-mobile-picker.png',fullPage:true});
  console.log('Final screenshots saved.',await page.evaluate(()=>window.brainDebug.state));
}finally{await browser.close();}
