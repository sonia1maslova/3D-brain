import { build, transform } from 'esbuild';
import { existsSync } from 'node:fs';
import { readFile,writeFile,mkdir,cp,readdir,rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { NETWORK_SCHEMES } from '../src/network-schemes.js';
const root=resolve(import.meta.dirname,'..');process.chdir(root);await mkdir('dist',{recursive:true});
const zoteroManifest = JSON.parse(await readFile('zotero-plugin/manifest.json', 'utf8'));
const zoteroPluginMeta = {
  version: String(zoteroManifest.version || '1.0.6'),
  minVersion: String(zoteroManifest.applications?.zotero?.strict_min_version || '7.0'),
  maxVersion: String(zoteroManifest.applications?.zotero?.strict_max_version || '11.*'),
};
const worker=await build({absWorkingDir:root,entryPoints:[resolve(root,'src/mesh-worker.js')],tsconfigRaw:{},bundle:true,write:false,format:'iife',target:'es2020',minify:true});
const analysisWorker=await build({absWorkingDir:root,entryPoints:[resolve(root,'src/analysis-worker.js')],tsconfigRaw:{},bundle:true,write:false,format:'iife',target:'es2020',minify:true});
const demo=await readFile('public/demo/Schaefer100_2mm.nii.gz'),labels=await readFile('public/demo/Schaefer100_labels.txt','utf8');
// Results can only be embedded with the exact atlas they were computed from.
const functionalData=JSON.parse(await readFile('public/analysis/functional-associations.json','utf8'));
const networkData=JSON.parse(await readFile('public/analysis/network-overlap.json','utf8'));
const precomputeManifest=JSON.parse(await readFile('public/analysis/precompute-manifest.json','utf8'));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
for(const [name,expected] of Object.entries(precomputeManifest.input_sha256||{}))if(hash(await readFile('public/'+name))!==expected)throw Error('Frozen analysis input changed: '+name+'; recompute and validate its atlas results.');
if(hash(await readFile('public/analysis/functional-associations.json'))!==precomputeManifest.functional_sha256||hash(await readFile('public/analysis/network-overlap.json'))!==precomputeManifest.network_sha256)throw Error('Precomputed results differ from the verified delivery manifest.');
const demoHash=createHash('sha256').update(demo).digest('hex');
if(functionalData.atlas?.sha256!==demoHash)throw Error('Functional precomputation does not match the embedded atlas SHA-256.');
if(Object.keys(functionalData.regions||{}).length!==100)throw Error('Functional precomputation is incomplete: expected all 100 demo parcels.');
if(networkData.atlases?.volume?.label_file_sha256&&networkData.atlases.volume.label_file_sha256!==demoHash)throw Error('Network precomputation does not match the embedded atlas SHA-256.');
for (const scheme of NETWORK_SCHEMES) {
  if (networkData.references?.[scheme.id]?.networks?.length !== scheme.count) {
    throw Error(`Network reference is missing or incomplete: ${scheme.id} (expected ${scheme.count})`);
  }
}
const surfaceManifest=JSON.parse(await readFile('public/surface/manifest.json','utf8')),surfaceFiles=new Set([surfaceManifest.demo.file]);
for(const template of surfaceManifest.templates){for(const item of Object.values(template.hemispheres))surfaceFiles.add(item.file);for(const item of Object.values(template.demoLabels||{}))surfaceFiles.add(item.file);}
for(const item of Object.values(surfaceManifest.demo.giftiLabels||{}))surfaceFiles.add(item.file);
const surfaceAssetsOffline={manifest:surfaceManifest,files:Object.fromEntries(await Promise.all([...surfaceFiles].map(async name=>[name,(await readFile('public/surface/'+name)).toString('base64')])))};
const surfaceAssetsLazy={manifest:surfaceManifest,baseUrl:'./surface/',files:null};
const rawCss=(await readFile('src/styles.css','utf8'))+'\n'+(await readFile('src/taste-workbench.css','utf8'));
const font=await readFile('public/fonts/plex-sans.ttf');
const css=rawCss.replace("url('./fonts/plex-sans.woff2') format('woff2')",`url('data:font/ttf;base64,${font.toString('base64')}') format('truetype')`);
const webCss=(await transform(rawCss.replace("url('./fonts/plex-sans.woff2') format('woff2')","url('../fonts/plex-sans.ttf') format('truetype')"),{loader:'css',minify:true})).code;
// Windows checkouts can use CRLF, but docs HTML is tracked byte for byte.
let template = (await readFile('templates/app.html', 'utf8')).replaceAll('\r\n', '\n');
// The source template redirects accidental browser opens to the built entry.
// Remove its fallback UI and navigation before embedding the real application.
template=template.replace(/<!--__TEMPLATE_ONLY_START__-->[\s\S]*?<!--__TEMPLATE_ONLY_END__-->/g,'');
if(template.includes('__TEMPLATE_ONLY_'))throw new Error('Unclosed template-only entry guard.');
if(!template.includes('/*__STYLE__*/')||!template.includes('/*__APP__*/'))throw new Error('Template is missing the required style or script insertion point.');
const licenses=[];
for(const path of ['node_modules/three/LICENSE','node_modules/nifti-reader-js/LICENSE','node_modules/fflate/LICENSE','public/demo/CBIG-LICENSE.txt','public/fonts/OFL-LICENSE.txt','public/design/UNSLOP-CREDIT.txt'])licenses.push(path+'\n'+await readFile(path,'utf8'));
for(const path of surfaceManifest.licenses||[])licenses.push('public/surface/'+path+'\n'+await readFile('public/surface/'+path,'utf8'));
if(surfaceManifest.combinedLicense)licenses.push(await readFile('public/surface/'+surfaceManifest.combinedLicense,'utf8'));
for(const path of ['public/analysis/YEO-CBIG-LICENSE.txt','public/analysis/YEO-SOURCES.txt','public/analysis/NCT-LICENSE.txt','public/analysis/NCT-SOURCES.txt'])licenses.push(path+'\n'+await readFile(path,'utf8'));
licenses.push('public/nomenclature/LICENSE.txt\n'+await readFile('public/nomenclature/LICENSE.txt','utf8'));
for(const atlasId of ['anatomical-mni152','aal3','brainnetome246','glasser360','brodmann','schaefer200','desikan-killiany','destrieux2009','hcp1065-tracts','mouse-ccfv3','macaque-nmt2']){
  const licPath=`public/atlases/${atlasId}/LICENSE.txt`;
  const text=await readFile(licPath,'utf8').catch(()=>null);
  if(text)licenses.push(licPath+'\n'+text);
}
const glassBrainPath = 'surface/mni152-glass-brain.bin.gz';
const glassBrainBytes = await readFile('public/' + glassBrainPath);
const glassBrainAsset = {
  file: glassBrainPath,
  sha256: hash(glassBrainBytes),
};
const t1wUnderlayPath = 'underlay/mni152-t1w-1.5mm.nii.gz';
const t1wUnderlayBytes = await readFile('public/' + t1wUnderlayPath);
const t1wUnderlayAsset = {
  file: t1wUnderlayPath,
  sha256: hash(t1wUnderlayBytes),
};
licenses.push(
  'public/surface/mni152-glass-brain.bin.gz\n' +
  'Gyral cortical + cerebellar + brainstem surface derived from TemplateFlow tpl-MNI152NLin2009cAsym_res-01_T1w.nii.gz and brain mask, nonlinearly warped to MNI152NLin6Asym via TemplateFlow tpl-MNI152NLin2009cAsym_from-MNI152NLin6Asym_mode-image_xfm.h5 (CC0 1.0 Public Domain Dedication).\n' +
  'https://www.templateflow.org/'
);
licenses.push(
  'public/underlay/mni152-t1w-1.5mm.nii.gz\n' +
  '1.5 mm isotropic uint8 structural MRI slice underlay derived from TemplateFlow tpl-MNI152NLin6Asym_res-01_T1w.nii.gz (CC0 1.0 Public Domain Dedication).\n' +
  'https://www.templateflow.org/'
);
const multimodalLicense = 'public/multimodal/LICENSES.txt';
if (existsSync(multimodalLicense)) {
  licenses.push(multimodalLicense + '\n' + await readFile(multimodalLicense, 'utf8'));
}
const licenseText=licenses.join('\n\n');

async function bundleApp(catalog = []) {
  const offline=catalog.length===0;
  const define=Object.fromEntries(Object.entries({
    __WORKER_SOURCE__:worker.outputFiles[0].text,
    __ANALYSIS_WORKER_SOURCE__:analysisWorker.outputFiles[0].text,
    __DEMO_NIFTI__:offline?demo.toString('base64'):'',
    __DEMO_LABELS__:offline?labels:'',
    __SURFACE_ASSETS__:offline?surfaceAssetsOffline:surfaceAssetsLazy,
    __GLASS_BRAIN_ASSET__:offline?null:glassBrainAsset,
    __T1W_UNDERLAY_ASSET__:offline?null:t1wUnderlayAsset,
    __BUILTIN_FUNCTIONAL__:offline?functionalData:null,
    __BUILTIN_NETWORKS__:offline?networkData:null,
    __ZOTERO_PLUGIN_META__: zoteroPluginMeta,
    __ATLAS_CATALOG__:catalog,
  }).map(([name,value])=>[name,JSON.stringify(value)]));
  const app=await build({absWorkingDir:root,entryPoints:[resolve(root,'src/main.js')],tsconfigRaw:{},bundle:true,write:false,format:'iife',target:'es2020',minify:true,legalComments:'eof',define});
  return app.outputFiles[0].text;
}

const WEB_HEAD_TAGS = [
  '<meta name="theme-color" content="#041b30">',
  '<meta name="apple-mobile-web-app-capable" content="yes">',
  '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">',
  '<meta name="apple-mobile-web-app-title" content="3D_brain">',
  '<link rel="manifest" href="./manifest.webmanifest">',
  '<link rel="icon" type="image/png" sizes="192x192" href="./icons/icon-192.png?v=2">',
  '<link rel="apple-touch-icon" href="./icons/apple-touch-icon.png?v=2">',
  '<link rel="search" type="application/opensearchdescription+xml" title="3D_brain" href="./opensearch.xml">',
].join('');

async function renderPage(catalog = [], prebuiltAppJs = null) {
  const appJs=prebuiltAppJs ?? await bundleApp(catalog);
  const html=template.replace('<!--__WEB_HEAD__-->','').replace('/*__STYLE__*/',()=>css).replace('/*__APP__*/',()=>appJs.replace(/<\/script/gi,'<\\/script'));
  if(html.includes('/*__STYLE__*/')||html.includes('/*__APP__*/')||html.includes('<!--__WEB_HEAD__-->'))throw Error('Unresolved template markers remain in the runnable page.');
  return html+'\n<!-- Third-party licenses\n'+licenseText.replaceAll('--','—')+'\n-->';
}

function withRelativePrefix(entry, prefix) {
  const prefixAsset = asset => (asset ? { ...asset, file: prefix + asset.file } : asset);
  return {
    ...entry,
    directory: entry.directory ? prefix + entry.directory : entry.directory,
    manifest: prefixAsset(entry.manifest),
    grid: prefixAsset(entry.grid),
    labels: prefixAsset(entry.labels),
    sources: prefixAsset(entry.sources),
    license: prefixAsset(entry.license),
  };
}

function buildAnimalEditionScript(animalCatalog, prefix = '../') {
  const config = {
    id: 'animal',
    defaultAtlasId: animalCatalog[0]?.id || 'mouse-ccfv3',
    storageKey: '3d-brain-animal-last-atlas-v1',
    nomenclatureUrl: `${prefix}nomenclature/animal-nomenclature.json`,
    humanUrl: prefix,
    catalog: animalCatalog.map(entry => withRelativePrefix(entry, prefix)),
  };
  return `<script>window.__BRAIN_EDITION__=${JSON.stringify(config).replace(/<\/script/gi, '<\\/script')};</script>`;
}

const ANIMAL_WEB_HEAD_TAGS = [
  '<meta name="theme-color" content="#041b30">',
  '<meta name="apple-mobile-web-app-capable" content="yes">',
  '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">',
  '<meta name="apple-mobile-web-app-title" content="3D_brain Animal">',
  '<link rel="manifest" href="../manifest.webmanifest">',
  '<link rel="icon" type="image/png" sizes="192x192" href="../icons/icon-192.png?v=2">',
  '<link rel="apple-touch-icon" href="../icons/apple-touch-icon.png?v=2">',
].join('');

async function writeDocsWebBundle(appJs, animalCatalog = []) {
  const cssHash=hash(webCss).slice(0,8);
  const jsHash=hash(appJs).slice(0,8);
  const cssFile=`app.${cssHash}.css`;
  const jsFile=`app.${jsHash}.js`;
  await mkdir('docs/assets',{recursive:true});
  await mkdir('docs/fonts',{recursive:true});
  for(const entry of await readdir('docs/assets')) {
    if(/^app\.[0-9a-f]{8}\.(css|js)$/.test(entry) && entry!==cssFile && entry!==jsFile) {
      await rm(resolve('docs/assets',entry),{force:true});
    }
  }
  await writeFile(resolve('docs/assets',cssFile),webCss);
  await writeFile(resolve('docs/assets',jsFile),appJs);
  await cp('public/fonts/plex-sans.ttf','docs/fonts/plex-sans.ttf');
  await copyReadableTree('public/icons','docs/icons');
  await cp('public/manifest.webmanifest','docs/manifest.webmanifest');
  await cp('public/opensearch.xml','docs/opensearch.xml');
  await cp('public/share-hero-g2b.webp','docs/share-hero-g2b.webp');
  const swSource=(await readFile('public/sw.js','utf8'))
    .replaceAll('__CACHE_VERSION__',`${cssHash}-${jsHash}`)
    .replaceAll('__CSS_FILE__',cssFile)
    .replaceAll('__JS_FILE__',jsFile);
  if(swSource.includes('__CACHE_VERSION__')||swSource.includes('__CSS_FILE__')||swSource.includes('__JS_FILE__'))throw Error('Unresolved Service Worker template markers.');
  await writeFile('docs/sw.js',swSource);
  await mkdir('docs/surface',{recursive:true});
  for(const name of surfaceFiles) await cp('public/surface/'+name,'docs/surface/'+name);
  await cp('public/surface/manifest.json','docs/surface/manifest.json');
  for (const tpl of surfaceManifest.templates || []) {
    for (const shapeGroup of Object.values(tpl.optionalShapes || {})) {
      for (const item of Object.values(shapeGroup || {})) {
        if (item?.file) await cp('public/surface/' + item.file, 'docs/surface/' + item.file);
      }
    }
  }
  await cp('public/' + glassBrainPath, 'docs/' + glassBrainPath);
  await mkdir('docs/underlay', { recursive: true });
  await cp('public/' + t1wUnderlayPath, 'docs/' + t1wUnderlayPath);
  await copyReadableTree('public/analysis/decoder','docs/analysis/decoder');
  if (existsSync('public/multimodal')) {
    await copyReadableTree('public/multimodal', 'docs/multimodal');
  }
  await mkdir('docs/analysis', { recursive: true });
  for (const analysisFile of [
    'network-overlap.json',
    'gm-wm-connectivity.json',
    'precompute-manifest.json',
    'NCT-LICENSE.txt',
    'NCT-SOURCES.txt',
  ]) {
    await cp(`public/analysis/${analysisFile}`, `docs/analysis/${analysisFile}`);
  }
  for (const humanAtlasId of ['anatomical-mni152','aal3','brainnetome246','glasser360','brodmann','schaefer200','desikan-killiany','destrieux2009','hcp1065-tracts']) {
    await copyReadableTree(`public/atlases/${humanAtlasId}`, `docs/atlases/${humanAtlasId}`);
  }
  for (const animalEntry of animalCatalog) {
    await cp(`public/atlases/${animalEntry.id}`, `docs/atlases/${animalEntry.id}`, { recursive: true });
  }
  await cp('public/nomenclature','docs/nomenclature',{recursive:true});
  await writeFile('docs/THIRD_PARTY_LICENSES.txt',licenseText);
  const reportHeaders = [];
  if (existsSync('docs/verify.html')) {
    await cp('docs/verify.html', 'dist/verify.html');
    reportHeaders.push('/verify.html', '  Cache-Control: public, max-age=300', '');
  }
  if (existsSync('docs/verify-assets')) {
    await cp('docs/verify-assets', 'dist/verify-assets', { recursive: true });
    reportHeaders.push('/verify-assets/*', '  Cache-Control: public, max-age=300', '');
  }
  if (existsSync('docs/pipeline.html')) {
    await cp('docs/pipeline.html', 'dist/pipeline.html');
  }
  await writeFile('docs/_headers',[
    ...reportHeaders,
    '/brain-primer.html',
    '  Cache-Control: no-cache',
    '',
    '/manual.html',
    '  Cache-Control: no-cache',
    '',
    '/guide-assets/*',
    '  Cache-Control: public, max-age=0, must-revalidate',
    '',
    '/sw.js',
    '  Cache-Control: no-cache',
    '',
    '/manifest.webmanifest',
    '  Cache-Control: public, max-age=3600',
    '',
    '/opensearch.xml',
    '  Cache-Control: public, max-age=86400',
    '',
    '/icons/*',
    '  Cache-Control: public, max-age=86400, must-revalidate',
    '',
    '/assets/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
    '/fonts/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
    '/surface/*.bin.gz',
    '  Cache-Control: public, max-age=0, must-revalidate',
    '',
    '/surface/*.nii',
    '  Cache-Control: public, max-age=0, must-revalidate',
    '',
    '/surface/*.gii',
    '  Cache-Control: public, max-age=0, must-revalidate',
    '',
    '/atlases/*/*.nii.gz',
    '  Cache-Control: public, max-age=0, must-revalidate',
    '',
    '/analysis/decoder/*.gz',
    '  Cache-Control: public, max-age=0, must-revalidate',
    '',
    '/analysis/decoder/manifest.json',
    '  Cache-Control: public, max-age=300',
    '',
    '/multimodal/*.bin.gz',
    '  Cache-Control: public, max-age=0, must-revalidate',
    '',
    '/multimodal/*.json',
    '  Cache-Control: public, max-age=300',
    '',
    '/nomenclature/*.json',
    '  Cache-Control: public, max-age=300',
    '',
    '/downloads/zotero-updates.json',
    '  Cache-Control: public, max-age=0, must-revalidate',
    '',
    '/downloads/*.xpi',
    '  Cache-Control: public, max-age=0, must-revalidate',
    '',
    '/downloads/*',
    '  Cache-Control: public, max-age=300',
    '',
  ].join('\n'));
  const docsHtml=template
    .replace('<!--__WEB_HEAD__-->',()=>WEB_HEAD_TAGS)
    .replace('<style>/*__STYLE__*/</style>',()=>`<link rel="stylesheet" href="./assets/${cssFile}">`)
    .replace('<script>/*__APP__*/</script>',()=>`<script src="./assets/${jsFile}"></script>`)
    +'\n<!-- Third-party licenses: ./THIRD_PARTY_LICENSES.txt -->\n';
  if(docsHtml.includes('/*__STYLE__*/')||docsHtml.includes('/*__APP__*/')||docsHtml.includes('<!--__WEB_HEAD__-->'))throw Error('Unresolved template markers remain in docs/index.html.');
  if(Buffer.byteLength(docsHtml)>=100*1024)throw Error(`docs/index.html unexpectedly large: ${Buffer.byteLength(docsHtml)} bytes.`);
  await writeFile('docs/index.html',docsHtml);
  console.log(`Built docs/index.html (${(Buffer.byteLength(docsHtml)/1024).toFixed(1)} KiB) + assets/${cssFile} (${(Buffer.byteLength(webCss)/1024).toFixed(1)} KiB) + assets/${jsFile} (${(Buffer.byteLength(appJs)/1024/1024).toFixed(2)} MiB).`);
  if (animalCatalog.length) {
    await mkdir('docs/animal', { recursive: true });
    const animalScript = buildAnimalEditionScript(animalCatalog, '../');
    const animalHtml = template
      .replace(/<title>[\s\S]*?<\/title>/, '<title>3D_brain 动物脑 — 免费在线 3D 小鼠与猕猴脑图谱</title>')
      .replace(/<link rel="canonical" href="[^"]*">/, '<link rel="canonical" href="https://3d-brain.pages.dev/animal/">')
      .replace('<!--__WEB_HEAD__-->', () => ANIMAL_WEB_HEAD_TAGS)
      .replace('<style>/*__STYLE__*/</style>', () => `<link rel="stylesheet" href="../assets/${cssFile}">`)
      .replace('<script>/*__APP__*/</script>', () => `${animalScript}<script src="../assets/${jsFile}"></script>`)
      + '\n<!-- Third-party licenses: ../THIRD_PARTY_LICENSES.txt -->\n';
    if (animalHtml.includes('/*__STYLE__*/') || animalHtml.includes('/*__APP__*/') || animalHtml.includes('<!--__WEB_HEAD__-->')) {
      throw Error('Unresolved template markers remain in docs/animal/index.html.');
    }
    await writeFile('docs/animal/index.html', animalHtml);
    console.log(`Built docs/animal/index.html (${(Buffer.byteLength(animalHtml)/1024).toFixed(1)} KiB), sharing ../assets/${jsFile} + ../assets/${cssFile}.`);
  }
}

async function readPublicOrDist(file) {
  try { return await readFile('public/'+file); }
  catch (error) {
    if (error.code === 'EPERM' || error.code === 'EACCES') return readFile('dist/'+file);
    throw error;
  }
}

async function pinned(file, expected) {
  const sha256=hash(await readPublicOrDist(file));
  if(expected&&sha256!==expected)throw Error('Atlas resource SHA-256 differs from the release manifest: '+file);
  return {file,sha256};
}

async function readAtlasDirectory(id, { allowedSpaces = ['MNI152NLin6Asym'] } = {}) {
  const directory = `atlases/${id}/`;
  const isHash = value => /^[0-9a-f]{64}$/.test(value || '');
  const manifestBytes = await readPublicOrDist(directory + 'atlas.json').catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  if (!manifestBytes) return null;
  const anatomy = JSON.parse(manifestBytes);
  const isStreamlines = anatomy.format === 'streamlines';
  if (
    anatomy.id !== id ||
    !allowedSpaces.includes(anatomy.space) ||
    !anatomy.version ||
    (!isStreamlines && (!Array.isArray(anatomy.layers) || !anatomy.layers.length))
  ) {
    throw Error(`Atlas manifest is invalid: ${id}`);
  }
  if (isStreamlines) {
    if (!/^[a-z0-9-]+\.bin\.gz$/.test(anatomy.streamlines?.file || '') || !isHash(anatomy.streamlines?.sha256)) {
      throw Error(`Streamline atlas binary manifest is invalid: ${id}`);
    }
    await pinned(directory + anatomy.streamlines.file, anatomy.streamlines.sha256);
  } else {
    for (const layer of anatomy.layers) {
      if (!/^[a-z0-9-]+\.nii\.gz$/.test(layer.file) || !isHash(layer.sha256)) throw Error(`Atlas layer manifest is invalid: ${id}/${layer.file}`);
      await pinned(directory + layer.file, layer.sha256);
    }
  }
  const derivedBytes = await readPublicOrDist(directory + 'analysis-manifest.json').catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  let results;
  if (derivedBytes) {
    const derived = JSON.parse(derivedBytes);
    const hasFunctional = derived.functional_sha256 !== null && derived.functional_sha256 !== undefined;
    if (derived.schema_version !== 1 || derived.validation_passed !== true || derived.atlas_id !== anatomy.id || derived.atlas_sha256 !== hash(manifestBytes) ||
        (hasFunctional && !isHash(derived.functional_sha256)) || !isHash(derived.network_sha256)) {
      throw Error(`Analysis manifest does not match the atlas: ${id}`);
    }
    results = {
      functional: hasFunctional ? await pinned(directory + 'functional-associations.json', derived.functional_sha256) : null,
      network: await pinned(directory + 'network-overlap.json', derived.network_sha256),
    };
  }
  const regionCount = Array.isArray(anatomy.labels) ? anatomy.labels.length : null;
  return {
    id: anatomy.id,
    title: anatomy.name,
    nameEn: anatomy.name_en || null,
    regionCount,
    species: anatomy.species || 'human',
    anatomyOnly: Boolean(anatomy.anatomy_only || anatomy.tissue === 'white-matter'),
    spaceLabelZh: anatomy.space_label_zh || null,
    spaceLabelEn: anatomy.space_label_en || null,
    format: anatomy.format || 'volume',
    tissue: anatomy.tissue || 'gray-matter',
    tractFamilies: Array.isArray(anatomy.tract_families) ? anatomy.tract_families : null,
    version: anatomy.version,
    space: anatomy.space,
    directory,
    results,
    manifest: { file: directory + 'atlas.json', sha256: hash(manifestBytes) },
    sources: await pinned(directory + 'SOURCES.md'),
    license: await pinned(directory + 'LICENSE.txt'),
  };
}

async function readAnimalCatalog() {
  const orderedIds = ['mouse-ccfv3', 'macaque-nmt2'];
  const allowedSpaces = ['AllenCCFv3-Bregma', 'NMTv2.1-EBZ'];
  const entries = [];
  for (const id of orderedIds) {
    const entry = await readAtlasDirectory(id, { allowedSpaces });
    if (entry) entries.push(entry);
  }
  return entries;
}

async function readAtlasCatalog() {
  const orderedIds = [
    'anatomical-mni152',
    'aal3',
    'brainnetome246',
    'glasser360',
    'brodmann',
    'schaefer100',
    'schaefer200',
    'desikan-killiany',
    'destrieux2009',
    'hcp1065-tracts',
  ];
  const entries = [];
  for (const id of orderedIds) {
    if (id === 'schaefer100') {
      entries.push({
        id: 'schaefer100',
        title: 'Schaefer 100',
        regionCount: 100,
        tissue: 'gray-matter',
        version: '2018 · 7 网络 · FSL 2 mm',
        space: 'MNI152NLin6Asym',
        grid: await pinned('demo/Schaefer100_2mm.nii.gz', demoHash),
        labels: await pinned('demo/Schaefer100_labels.txt'),
        sources: await pinned('demo/sources.md'),
        license: await pinned('demo/CBIG-LICENSE.txt'),
        results: {
          functional: await pinned('analysis/functional-associations.json', precomputeManifest.functional_sha256),
          network: await pinned('analysis/network-overlap.json', precomputeManifest.network_sha256),
        },
      });
      continue;
    }
    const entry = await readAtlasDirectory(id);
    if (entry) entries.push(entry);
  }
  return entries.length > 1 ? entries : [];
}

const html=await renderPage();
await cp('docs/downloads', 'dist/downloads', { recursive: true });
await writeFile('dist/THIRD_PARTY_LICENSES.txt',licenseText);await cp('README.md','dist/README.md');
await writeFile('dist/index.html',html);await writeFile('index.html',html);await cp('public/demo','dist/demo',{recursive:true});console.log(`Built runnable index.html and dist/index.html (${(Buffer.byteLength(html)/1024/1024).toFixed(2)} MiB each), worker and real atlas embedded.`);
await cp('public/surface','dist/surface',{recursive:true});
await copyReadableTree('public/icons','dist/icons');
await cp('public/manifest.webmanifest', 'dist/manifest.webmanifest');
await cp('public/opensearch.xml', 'dist/opensearch.xml');
await cp('public/share-hero-g2b.webp', 'dist/share-hero-g2b.webp');
await cp('public/analysis','dist/analysis',{recursive:true});
if (existsSync('public/multimodal')) {
  await copyReadableTree('public/multimodal', 'dist/multimodal');
}
await cp('public/nomenclature','dist/nomenclature',{recursive:true});
async function copyReadableTree(src, dst) {
  await mkdir(dst, { recursive: true });
  for (const entry of await readdir(src, { withFileTypes: true })) {
    const from = resolve(src, entry.name), to = resolve(dst, entry.name);
    if (entry.isDirectory()) await copyReadableTree(from, to);
    else {
      try { const bytes = await readFile(from); await writeFile(to, bytes); }
      catch (error) { if (error.code !== 'EPERM' && error.code !== 'EACCES') throw error; }
    }
  }
}

const catalog=await readAtlasCatalog();
const animalCatalog=await readAnimalCatalog();
if(catalog.length){
  const multiAppJs=await bundleApp(catalog);
  const multi=await renderPage(catalog,multiAppJs);
  await copyReadableTree('public/atlases','dist/atlases');
  await writeFile('dist/multi-atlas.html',multi);
  console.log(`Built dist/multi-atlas.html (${(Buffer.byteLength(multi)/1024/1024).toFixed(2)} MiB), with volume atlases loaded on demand.`);
  if (animalCatalog.length) {
    await mkdir('dist/animal', { recursive: true });
    const distAnimalHtml = multi
      .replace(/<title>[\s\S]*?<\/title>/, '<title>3D_brain 动物脑 — 免费在线 3D 小鼠与猕猴脑图谱</title>')
      .replace('<script>', `${buildAnimalEditionScript(animalCatalog, '../')}<script>`);
    await writeFile('dist/animal/index.html', distAnimalHtml);
  }
  await writeDocsWebBundle(multiAppJs, animalCatalog);
}

async function buildStudioEdition() {
  const studioEntry = resolve(root, 'src/studio/studio-main.js');
  const studioCssRaw = await readFile(resolve(root, 'src/studio/studio.css'), 'utf8');
  const studioTemplate = await readFile(resolve(root, 'templates/studio.html'), 'utf8');
  const studioBuild = await build({
    absWorkingDir: root,
    entryPoints: [studioEntry],
    tsconfigRaw: {},
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2020',
    minify: true,
    legalComments: 'eof',
  });
  const studioJs = studioBuild.outputFiles[0].text;
  const studioCssMin = (await transform(studioCssRaw, { loader: 'css', minify: true })).code;
  const cssHash = hash(studioCssMin).slice(0, 8);
  const jsHash = hash(studioJs).slice(0, 8);
  const cssFile = `studio.${cssHash}.css`;
  const jsFile = `studio.${jsHash}.js`;

  for (const outBase of ['docs', 'dist']) {
    await mkdir(resolve(outBase, 'assets'), { recursive: true });
    await mkdir(resolve(outBase, 'studio'), { recursive: true });
    for (const entry of await readdir(resolve(outBase, 'assets'))) {
      if (/^studio\.[0-9a-f]{8}\.(css|js)$/.test(entry) && entry !== cssFile && entry !== jsFile) {
        await rm(resolve(outBase, 'assets', entry), { force: true });
      }
    }
    await writeFile(resolve(outBase, 'assets', cssFile), studioCssMin);
    await writeFile(resolve(outBase, 'assets', jsFile), studioJs);
    const studioHtml = studioTemplate
      .replace('<style>/*__STUDIO_STYLE__*/</style>', () => `<link rel="stylesheet" href="../assets/${cssFile}">`)
      .replace('<script>/*__STUDIO_APP__*/</script>', () => `<script src="../assets/${jsFile}"></script>`);
    if (studioHtml.includes('/*__STUDIO_STYLE__*/') || studioHtml.includes('/*__STUDIO_APP__*/')) {
      throw Error(`Unresolved Studio template markers in ${outBase}/studio/index.html.`);
    }
    await writeFile(resolve(outBase, 'studio/index.html'), studioHtml);
  }
  console.log(
    `Built decoupled Studio: studio/index.html + assets/${cssFile} (${(Buffer.byteLength(studioCssMin) / 1024).toFixed(1)} KiB) + assets/${jsFile} (${(Buffer.byteLength(studioJs) / 1024).toFixed(1)} KiB).`
  );
}

await buildStudioEdition();

async function buildGuidePages() {
  const source = await readFile('src/guide/guide.css', 'utf8');
  const css = (await transform(source, { loader: 'css', minify: true })).code;
  const stylesheet = `guide.${hash(css).slice(0, 8)}.css`;
  const assets = new Map([[stylesheet, css]]);
  const pages = new Map();

  for (const [page, entry] of [['brain-primer', 'primer'], ['manual', 'manual']]) {
    const bundle = await build({
      entryPoints: [`src/guide/${entry}-main.js`],
      bundle: true,
      write: false,
      format: 'iife',
      target: 'es2020',
      minify: true,
      legalComments: 'eof',
    });
    const code = bundle.outputFiles[0].text;
    const script = `${page}.${hash(code).slice(0, 8)}.js`;
    assets.set(script, code);
    const template = await readFile(`templates/${page}.html`, 'utf8');
    pages.set(page, template.replace('__GUIDE_CSS__', stylesheet).replace('__GUIDE_JS__', script));
  }

  for (const base of ['docs', 'dist']) {
    const directory = resolve(base, 'assets');
    await mkdir(directory, { recursive: true });
    for (const file of await readdir(directory)) {
      if (/^(brain-primer|manual|guide)\.[a-f0-9]{8}\.(js|css)$/.test(file) && !assets.has(file)) {
        await rm(resolve(directory, file));
      }
    }
    for (const [file, content] of assets) {
      await writeFile(resolve(directory, file), content);
    }
    for (const [page, html] of pages) {
      await writeFile(resolve(base, page + '.html'), html);
    }
    if (existsSync('public/guide-assets')) {
      await cp('public/guide-assets', resolve(base, 'guide-assets'), { recursive: true });
    }
  }
  await cp('public/fonts/plex-sans.ttf', 'dist/fonts/plex-sans.ttf');
  console.log('Built brain-primer.html and manual.html for docs and dist.');
}

await buildGuidePages();
