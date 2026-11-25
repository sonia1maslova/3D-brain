import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright-core';
import { unzipSync } from 'fflate';
import { parseSurfaceLabelFile } from '../src/surface-formats.js';

// Extra browser checks exercise actual file inputs and export buttons. The
// local download link is captured before the Windows native save dialog opens.
const sourceRoot=resolve(import.meta.dirname,'..');
const assetRoot=resolve(sourceRoot,'public/surface');
const outputRoot=resolve(sourceRoot,'test-results/native-surface-20261102');
const fixtureRoot=resolve(outputRoot,'extra-fixtures');
const entry=resolve(sourceRoot,'../3D_brain.html');
await mkdir(fixtureRoot,{recursive:true});
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const hash=values=>{let h=2166136261;for(const value of values){h^=value;h=Math.imul(h,16777619);}return(h>>>0).toString(16).padStart(8,'0');};
const report={schema:'3d-brain-native-surface-extra-browser-check-v1',started_at_utc:new Date().toISOString(),entry,html_sha256:sha256(await readFile(entry)),
  network_policy:'All HTTP and HTTPS requests blocked; local file URL, user file inputs and blob exports only',
  checks:[],page_errors:[],blocked_requests:[],screenshots:[],
  scope:'Browser/UI integration with real standard files and a small deterministic multi-map fixture; not independent anatomical validation.'};

const meta=values=>`<MetaData>${Object.entries(values).map(([key,value])=>`<MD><Name>${key}</Name><Value>${value}</Value></MD>`).join('')}</MetaData>`;
const array=(intent,type,dimensions,data,name)=>`<DataArray Intent="NIFTI_INTENT_${intent}" DataType="NIFTI_TYPE_${type}" ArrayIndexingOrder="RowMajorOrder" Dimensionality="${dimensions.length}" ${dimensions.map((n,i)=>`Dim${i}="${n}"`).join(' ')} Encoding="ASCII" Endian="LittleEndian">${meta({Name:name})}<Data>${data.join(' ')}</Data></DataArray>`;
const tinyLabelPath=resolve(fixtureRoot,'two-maps-left.label.gii');
const tinyGeometryPath=resolve(fixtureRoot,'tetra-left.surf.gii');
const tinyMetadata=meta({AnatomicalStructurePrimary:'CortexLeft',SurfaceSpace:'QA_TETRA4'});
await writeFile(tinyLabelPath,`<?xml version="1.0"?><GIFTI Version="1.0" NumberOfDataArrays="2">${tinyMetadata}<LabelTable><Label Key="0" Red="0.2" Green="0.4" Blue="0.8" Alpha="1">Genuine source zero</Label><Label Key="11" Red="0.7" Green="0.4" Blue="0.2" Alpha="1">Map A parcel</Label><Label Key="22" Red="0.3" Green="0.8" Blue="0.4" Alpha="1">Map B parcel</Label></LabelTable>${array('LABEL','INT32',[4],[0,11,11,0],'Layer A')}${array('LABEL','INT32',[4],[22,22,0,0],'Layer B')}</GIFTI>`);
await writeFile(tinyGeometryPath,`<?xml version="1.0"?><GIFTI Version="1.0" NumberOfDataArrays="2">${tinyMetadata}${array('POINTSET','FLOAT32',[4,3],[-30,0,0,-20,0,0,-25,10,0,-25,0,10],'Tiny vertices')}${array('TRIANGLE','INT32',[4,3],[0,2,1,0,1,3,1,2,3,2,0,3],'Tiny triangles')}</GIFTI>`);

const csvRow=line=>{
  const fields=[];let value='',quoted=false;
  for(let i=0;i<line.length;i++){const ch=line[i];if(ch==='"'){if(quoted&&line[i+1]==='"'){value+='"';i++;}else quoted=!quoted;}else if(ch===','&&!quoted){fields.push(value);value='';}else value+=ch;}
  assert.equal(quoted,false,'CSV row closes quoted fields');fields.push(value);return fields;
};
const readCSV=buffer=>{const lines=buffer.toString('utf8').replace(/^\uFEFF/,'').trim().split(/\r?\n/);const header=csvRow(lines.shift());return{header,rows:lines.map(line=>Object.fromEntries(csvRow(line).map((value,i)=>[header[i],value])))};};
const writeCSV=({header,rows})=>'\uFEFF'+header.join(',')+'\n'+rows.map(row=>header.map(key=>'"'+String(row[key]??'').replaceAll('"','""')+'"').join(',')).join('\n')+'\n';

const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--no-sandbox','--enable-unsafe-swiftshader']});
const page=await browser.newPage({viewport:{width:1440,height:960},deviceScaleFactor:1});
page.setDefaultTimeout(30000);report.browser_version=browser.version();
page.on('pageerror',error=>report.page_errors.push(error.message));
await page.route(/^https?:\/\//,route=>{report.blocked_requests.push(route.request().url());return route.abort();});
await page.addInitScript(()=>{
  window.__extraExports=[];
  document.addEventListener('click',event=>{
    const anchor=event.target.closest?.('a[download]');if(!anchor)return;event.preventDefault();
    fetch(anchor.href).then(response=>response.blob()).then(blob=>new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=reject;reader.readAsDataURL(blob);})).then(base64=>window.__extraExports.push({name:anchor.download,base64}));
  },true);
});
const state=()=>page.evaluate(()=>window.brainDebug.state);
const nativeSnapshot=()=>page.evaluate(()=>{
  const layer=window.brainDebug.scene.nativeLayer,state=window.brainDebug.state,sourceByID=new Map(state.native.sourceIds.map(item=>[item.id,item.sourceLabelId]));
  const hash=values=>{let h=2166136261;for(const value of values){h^=value;h=Math.imul(h,16777619);}return(h>>>0).toString(16).padStart(8,'0');};
  return{state,regions:layer.regions.length,selected:layer.selected,labels:[...layer.labels].map(([id,label])=>({id,name:label.name,color:label.color,hemisphere:label.hemisphere})),
    parts:layer.parts.map(part=>({side:part.hemisphere,vertices:part.vertexLabels.length,sourceHash:hash(Array.from(part.vertexLabels,id=>sourceByID.get(id)??0)),internalHash:hash(part.vertexLabels)}))};
});
const closePicker=async()=>{if(await page.locator('#sidebar').isVisible())await page.keyboard.press('Escape');};
const picker=async()=>{if(!await page.locator('#sidebar').isVisible())await page.locator('#mobileList').click();};
const capture=async name=>{await closePicker();await page.mouse.move(1,1);const file=resolve(outputRoot,name+'.png');await page.screenshot({path:file,fullPage:true});report.screenshots.push(file);};
const openImport=async(files,templateId,{leftMesh,rightMesh,mapIndex=0}={})=>{
  await closePicker();await page.locator('#importButton').click();await page.locator('#nativeTemplate').selectOption(templateId);
  await page.locator('#nativeLabels').setInputFiles(files);
  await page.waitForFunction(()=>!document.getElementById('nativeMap').disabled||!document.getElementById('nativeImportError').hidden,{}, {timeout:30000});
  assert.equal(await page.locator('#nativeImportError').isVisible(),false,'label parsing succeeds');
  await page.locator('#nativeMap').selectOption(String(mapIndex));
  if(templateId==='custom'){
    await page.locator('#nativeLeftMesh').setInputFiles(leftMesh||[]);await page.locator('#nativeRightMesh').setInputFiles(rightMesh||[]);
  }
  for(const assignment of await page.locator('#nativeFileAssignments select').all())await assignment.selectOption(Number(await assignment.getAttribute('data-file-index'))===0?'left':'right');
};
const commitImport=async()=>{
  await page.locator('#loadNativeFiles').click();
  await page.waitForFunction(()=>!document.getElementById('nativeImportDialog').open||!document.getElementById('nativeImportError').hidden,{}, {timeout:120000});
  assert.equal(await page.locator('#nativeImportError').isVisible(),false,await page.locator('#nativeImportError').textContent());
  await page.waitForFunction(()=>window.brainDebug.state.mode==='surface'&&window.brainDebug.state.ready,{}, {timeout:120000});
};
const exported=async(id,filename)=>{
  await closePicker();const count=await page.evaluate(()=>window.__extraExports.length);
  if(!await page.locator('#exportMenu').evaluate(el=>el.matches(':popover-open')))await page.locator('#exportButton').click();
  await page.locator('#'+id).click();await page.waitForFunction(count=>window.__extraExports.length===count+1,count);
  const result=await page.evaluate(()=>window.__extraExports.at(-1)),bytes=Buffer.from(result.base64,'base64');
  if(filename)await writeFile(resolve(outputRoot,filename),bytes);return{name:result.name,bytes};
};
const check=async(name,fn)=>{
  const started=Date.now();try{const details=await fn();report.checks.push({...details,name,passed:true,duration_ms:Date.now()-started});console.log('PASS',name);}
  catch(error){report.checks.push({name,passed:false,duration_ms:Date.now()-started,failure:{message:error.message,stack:error.stack}});console.log('FAIL',name,error.message);try{await page.screenshot({path:resolve(outputRoot,'extra-failure-'+report.checks.length+'.png'),fullPage:true});await page.evaluate(()=>{for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close();});}catch{}}
};

try{
  await page.goto(pathToFileURL(entry).href);await page.waitForFunction(()=>document.body.dataset.ready==='true',{}, {timeout:120000});
  await page.locator('#nativeMode').click();await page.waitForFunction(()=>window.brainDebug.state.mode==='surface'&&window.brainDebug.scene.nativeVisible,{}, {timeout:120000});
  const originalCifti=await exported('downloadAtlas','extra-original-Schaefer100_fsLR32k.dlabel.nii');
  assert.deepEqual(originalCifti.bytes,await readFile(resolve(assetRoot,'Schaefer100_fsLR32k.dlabel.nii')));
  const ciftiExportEvidence={name:originalCifti.name,bytes:originalCifti.bytes.length,sha256:sha256(originalCifti.bytes),byte_identical:true};

  const fsaveragePaths=['left','right'].map(side=>resolve(assetRoot,`Schaefer100_fsaverage5-${side}.label.gii`));
  let pairExportEvidence=null;
  await check('real fsaverage5 paired GIfTI import displays 100 source-consistent regions',async()=>{
    await openImport(fsaveragePaths,'fsaverage5');await commitImport();const actual=await nativeSnapshot();
    assert.equal(actual.regions,100);assert.equal(actual.state.native.templateId,'fsaverage5');
    for(const [index,side]of ['left','right'].entries()){
      const parsed=await parseSurfaceLabelFile(await readFile(fsaveragePaths[index]));const part=actual.parts.find(part=>part.side===side);
      assert.equal(part.vertices,10242);assert.equal(part.sourceHash,hash(parsed.maps[0].hemispheres[side]));
      assert.equal(actual.labels.filter(label=>label.hemisphere===side).length,50);
    }
    const zipped=await exported('downloadAtlas','extra-fsaverage5-original-labels.zip'),files=unzipSync(zipped.bytes);
    for(const file of fsaveragePaths)assert.deepEqual(Buffer.from(files[basename(file)]),await readFile(file));
    pairExportEvidence={name:zipped.name,files:Object.entries(files).map(([name,bytes])=>({name,bytes:bytes.length,sha256:sha256(bytes)})),byte_identical:true};
    await capture('extra-fsaverage5-import');return{regions:actual.regions,parts:actual.parts,source_ids:actual.state.native.sourceIds};
  });

  await check('real custom GIfTI geometry loads matching labels and blocks the wrong hemisphere',async()=>{
    const labels=['left','right'].map(side=>resolve(assetRoot,`Schaefer100_fsLR32k-${side}.label.gii`));
    const left=resolve(assetRoot,'source-files/fsaverage.L.midthickness_orig.32k_fs_LR.surf.gii');
    const right=resolve(assetRoot,'source-files/fsaverage.R.midthickness_orig.32k_fs_LR.surf.gii');
    await openImport(labels,'custom',{leftMesh:left,rightMesh:right});await commitImport();const before=await nativeSnapshot();
    assert.equal(before.regions,100);assert.equal(before.state.native.templateId,'custom');
    for(const [index,side]of ['left','right'].entries())assert.equal(before.parts.find(part=>part.side===side).sourceHash,hash((await parseSurfaceLabelFile(await readFile(labels[index]))).maps[0].hemispheres[side]));
    await capture('extra-custom-real-import');
    await openImport(labels,'custom',{leftMesh:right,rightMesh:left});await page.locator('#loadNativeFiles').click();
    await page.waitForFunction(()=>!document.getElementById('nativeImportError').hidden);
    const message=await page.locator('#nativeImportError').textContent();assert.match(message,/半球|另一侧/);
    const after=await nativeSnapshot();assert.deepEqual(after.parts,before.parts);assert.equal(after.regions,100);
    await page.locator('#nativeImportDialog button[aria-label="关闭表面标签导入"]').click();return{regions:before.regions,parts:before.parts,wrong_hemisphere_error:message,current_data_preserved:true};
  });

  await check('multi-map GIfTI layer selection preserves source IDs and the matching names, including legal source zero',async()=>{
    await openImport([tinyLabelPath],'custom',{leftMesh:tinyGeometryPath,mapIndex:0});
    assert.deepEqual(await page.locator('#nativeMap option').allTextContents(),['Layer A','Layer B']);await commitImport();
    const first=await nativeSnapshot();assert.deepEqual(first.state.native.sourceIds.map(item=>item.sourceLabelId),[0,11]);assert.deepEqual(first.labels.map(label=>label.name),['Genuine source zero','Map A parcel']);
    await openImport([tinyLabelPath],'custom',{leftMesh:tinyGeometryPath,mapIndex:1});await commitImport();
    const second=await nativeSnapshot();assert.deepEqual(second.state.native.sourceIds.map(item=>item.sourceLabelId),[0,22]);assert.deepEqual(second.labels.map(label=>label.name),['Genuine source zero','Map B parcel']);
    assert.equal(second.parts[0].sourceHash,hash([22,22,0,0]));return{fixture:tinyLabelPath,first_layer:first.labels,second_layer:second.labels,source_ids:second.state.native.sourceIds};
  });

  await check('surface CSV export and edited names, colors and aliases reimport keep source identity and drive search/highlight',async()=>{
    const before=await nativeSnapshot(),csv=await exported('exportLabels','extra-surface-labels-before.csv'),table=readCSV(csv.bytes);
    for(const key of ['id','name','color','name_zh','name_en','aliases','source_label_id','hemisphere'])assert.ok(table.header.includes(key));
    const target=table.rows.find(row=>Number(row.source_label_id)===22);assert.ok(target,'selected fixture layer is exported');
    const id=Number(target.id);Object.assign(target,{name:'QA renamed parcel',name_zh:'验证改名区',name_en:'QA renamed parcel',color:'#d2418c',aliases:'QA unique alias|别名验证区'});
    const editedPath=resolve(fixtureRoot,'edited-names.csv');await writeFile(editedPath,writeCSV(table));
    await picker();const chooserPromise=page.waitForEvent('filechooser');await page.locator('#labelsButton').click();const chooser=await chooserPromise;await chooser.setFiles(editedPath);
    await page.waitForFunction(()=>document.getElementById('toast').textContent==='名称表已更新。');
    const beforeSelect=await page.evaluate(id=>{const layer=window.brainDebug.scene.nativeLayer,colors=layer.mesh.geometry.getAttribute('color').array;const face=layer.data.faceLabels.findIndex(value=>value===id),other=layer.data.faceLabels.findIndex(value=>value!==id);return{target:Array.from(colors.slice(face*9,face*9+3)),other:Array.from(colors.slice(other*9,other*9+3))};},id);
    await picker();await page.locator('#search').fill('QA unique alias');assert.equal(await page.locator('.region-row').count(),1);await page.locator(`.region-row[data-id="${id}"]`).click();
    assert.equal((await state()).selected,id);assert.equal(await page.locator('#selectedName').textContent(),'验证改名区');
    const rendered=await page.evaluate(id=>{const layer=window.brainDebug.scene.nativeLayer;const face=layer.data.faceLabels.findIndex(value=>value===id),other=layer.data.faceLabels.findIndex(value=>value!==id),colors=layer.mesh.geometry.getAttribute('color').array;return{selected:layer.selected,baseColor:layer.colors.get(id).getHexString(),displayColor:Array.from(colors.slice(face*9,face*9+3)),otherColor:Array.from(colors.slice(other*9,other*9+3)),rawSourceIds:window.brainDebug.state.native.sourceIds};},id);
    assert.equal(rendered.selected,id);assert.equal(rendered.baseColor,'d2418c');assert.ok(rendered.displayColor.every(Number.isFinite));
    assert.notDeepEqual(rendered.displayColor,beforeSelect.target,'selected faces have updated highlight colors');assert.notDeepEqual(rendered.otherColor,beforeSelect.other,'other faces have updated dimmed colors');
    assert.deepEqual(rendered.rawSourceIds,before.state.native.sourceIds);
    await page.locator('#regionDetails').click();assert.match(await page.locator('#selectionHint').textContent(),/源标签 22/);await page.locator('#regionDialog button[aria-label="关闭脑区详情"]').click();
    const reexport=await exported('exportLabels','extra-surface-labels-after.csv'),updated=readCSV(reexport.bytes).rows.find(row=>Number(row.id)===id);
    assert.equal(updated.name,'QA renamed parcel');assert.equal(updated.color,'#d2418c');assert.equal(updated.source_label_id,'22');assert.equal(updated.hemisphere,'left');assert.match(updated.aliases,/QA unique alias/);
    await capture('extra-multimap-selected');return{application_id:id,source_label_id:22,source_identity_unchanged:true,edited_csv:editedPath,rendered_color:rendered};
  });

  await check('original paired and single-file surface label exports are byte-identical to the input',async()=>{
    assert.ok(pairExportEvidence,'paired real GIfTI zip has already been checked');const original=await exported('downloadAtlas','extra-original-two-maps.label.gii');
    assert.equal(original.name,basename(tinyLabelPath));assert.deepEqual(original.bytes,await readFile(tinyLabelPath));return{cifti:ciftiExportEvidence,pair:pairExportEvidence,single:{name:original.name,bytes:original.bytes.length,sha256:sha256(original.bytes),byte_identical:true}};
  });

  await check('selected surface patch OBJ export contains finite template coordinates and valid faces',async()=>{
    const current=await state();assert.notEqual(current.selected,null);const selected=current.selected;
    const expected=await page.evaluate(id=>{const layer=window.brainDebug.scene.nativeLayer,coordinates=[];for(let face=0;face<layer.data.faceLabels.length;face++)if(layer.data.faceLabels[face]===id)coordinates.push(...layer.data.positions.slice(face*9,face*9+9));return{coordinates,faces:coordinates.length/9};},selected);
    const output=await exported('exportMesh','extra-selected-surface-patch.obj'),text=output.bytes.toString('utf8'),lines=text.split(/\r?\n/),vertices=lines.filter(line=>line.startsWith('v ')).map(line=>line.slice(2).trim().split(/\s+/).map(Number)),faces=lines.filter(line=>line.startsWith('f ')).map(line=>line.slice(2).trim().split(/\s+/).map(Number));
    assert.match(text,/Surface patch only/);assert.ok(vertices.length>0&&faces.length>0);assert.equal(faces.length,expected.faces);assert.deepEqual(vertices.flat(),expected.coordinates);
    assert.ok(vertices.every(row=>row.length===3&&row.every(Number.isFinite)));assert.ok(faces.every(row=>row.length===3&&row.every(value=>Number.isInteger(value)&&value>=1&&value<=vertices.length)));
    return{file_name:output.name,bytes:output.bytes.length,vertices:vertices.length,triangles:faces.length,coordinates_equal_rendered_patch:true,sha256:sha256(output.bytes)};
  });

  report.passed=report.checks.every(check=>check.passed)&&report.page_errors.length===0;
  report.html_sha256_after=sha256(await readFile(entry));report.entry_unchanged_during_run=report.html_sha256===report.html_sha256_after;
}catch(error){report.passed=false;report.startup_failure={message:error.message,stack:error.stack};throw error;}
finally{report.finished_at_utc=new Date().toISOString();await writeFile(resolve(outputRoot,'extra-browser-report.json'),JSON.stringify(report,null,2)+'\n');await browser.close();}
if(!report.passed)process.exitCode=1;
