import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { parseNifti } from '../src/volume.js';
import { sampleCoordinateLabels } from '../src/coordinate-search.js';
import { resolveAtlasId } from '../src/deep-link.js';

const root = 'public/atlases/glasser360/';
const dbFile = 'public/nomenclature/brain-nomenclature.json';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const read = async file => JSON.parse(await readFile(file));
const counts = {'anatomical-mni152':139,aal3:166,brainnetome246:246,glasser360:360,
  brodmann:78,schaefer100:100,schaefer200:200,'desikan-killiany':83,destrieux2009:148,
  'hcp1065-tracts':46};

test('Glasser atlas, geometry and derived data refer to the same 360 cortical parcels',async () => {
  const atlasBytes = await readFile(root+'atlas.json');
  const atlas = JSON.parse(atlasBytes);
  const manifest = await read(root+'analysis-manifest.json');
  assert.equal(manifest.atlas_sha256,sha(atlasBytes));
  assert.equal(manifest.roi_count,360);
  assert.equal(manifest.validation_passed,true);
  const layer = atlas.layers[0];
  const bytes = await readFile(root+layer.file);
  assert.equal(sha(bytes),layer.sha256);
  const volume = await parseNifti(bytes);
  assert.deepEqual(volume.dims,[91,109,91]);
  assert.deepEqual(Array.from(volume.affine).slice(0,12),[-2,0,0,90,0,2,0,-126,0,0,2,-72]);
  assert.deepEqual(layer.label_ids,Array.from({length:360},(_,i)=>i+1));
  assert.deepEqual([...new Set(volume.data)].sort((a,b)=>a-b),[0,...layer.label_ids]);
  assert.deepEqual(atlas.labels.map(x=>x.id),layer.label_ids);
  const network = await read(root+'network-overlap.json');
  const func = await read(root+'functional-associations.json');
  for (const [field, file] of [['network_sha256','network-overlap.json'],['functional_sha256','functional-associations.json']]) {
    const asset = await readFile(root+file);
    assert.equal(sha(asset),manifest[field]);
    assert.ok(asset.length < 25*1024**2);
  }
  for (const result of [network,func]) assert.equal(result.atlas.sha256,manifest.atlas_sha256);
  for (const row of atlas.labels) {
    const left = row.id<=180;
    assert.equal(row.hemisphere,left?'left':'right');
    assert.equal(row.group,'cortex');
    assert.match(row.name_zh,/[\u4e00-\u9fff]/u);
    assert.match(row.color,/^#[a-f\d]{6}$/i);
    assert.equal(atlas.labels[(row.id+179)%360].source_name.slice(2),row.source_name.slice(2));
    const key = 'label:'+row.id;
    const reg = network.atlases.volume.regions[key];
    assert.ok(left ? reg.center[0]<0 : reg.center[0]>0);
    assert.ok(reg.voxel_count>0);
    assert.equal(func.regions[key].voxel_count,reg.voxel_count);
    for (const d of Object.values(reg.networks)) {
      assert.ok(Math.abs(d.overlaps.reduce((sum,x)=>sum+x.fraction,d.uncovered_fraction)-1)<1e-12);
    }
  }
  for (const code of ['L_RSC','R_RSC','L_MT','L_FEF','L_44','L_45']) assert.ok(atlas.labels.some(x=>x.source_name===code));
  for (const alias of ['glasser','glasser360','hcp-mmp1','hcp-mmp1.0','mmp','mmp1','hcpmmp1']) {
    assert.equal(resolveAtlasId(alias,Object.keys(counts)),'glasser360');
  }
  for (const alias of ['ba','brodmann','brodmann78','brodmann-pijn']) {
    assert.equal(resolveAtlasId(alias,Object.keys(counts)),'brodmann');
  }
});

test('all atlas coordinates and NeuroQuery peak memberships agree with the original label layers',async () => {
  const bytes = await readFile(dbFile);
  assert.ok(bytes.length < 1.5*1024**2);
  assert.doesNotMatch(bytes.toString(),/(?:[a-z]:[\\/]|\/(?:Users|home)\/|Antigravity_projects)/i);
  const db = JSON.parse(bytes);
  assert.deepEqual(Object.keys(db.atlases).sort(),Object.keys(counts).sort());
  for (const [atlas,count] of Object.entries(counts)) {
    const demo = atlas==='schaefer100';
    const dir = demo?'public/demo/':'public/atlases/'+atlas+'/';
    const manifest = demo?null:(await read(dir+'atlas.json'));
    const rows = db.atlases[atlas];
    assert.equal(rows.length,count);
    assert.equal(new Set(rows.map(r=>r.id)).size,count);
    if (manifest?.format === 'streamlines') {
      for (const r of rows) {
        assert.equal(r.mni.length, 3);
        assert.ok(r.mni.every(Number.isFinite));
      }
      continue;
    }
    const layers = demo?[{file:'Schaefer100_2mm.nii.gz'}]:manifest.layers;
    const volumes = await Promise.all(layers.map(async l=>parseNifti(await readFile(dir+l.file))));
    const sample = point => volumes.flatMap(v=>sampleCoordinateLabels(v,point)?.id || []);
    for (const r of rows) assert.ok(sample(r.mni).includes(r.id),atlas+'/'+r.id+' centroid');
    for (const q of db.neuroquery) for (const p of q.peaks||[]) {
      assert.ok(p.z>=3);
      assert.ok(p.hemisphere==='left'?p.mni[0]<=-2:p.hemisphere==='right'?p.mni[0]>=2:Math.abs(p.mni[0])<4);
      assert.deepEqual(sample(p.mni),p.atlases[atlas]||[],q.en+'/'+atlas);
    }
  }
  const terms = new Map(db.uberon.map(r=>[r.uberon_id,r]));
  for (const r of db.uberon) if (r.parent_fallback) assert.ok(terms.get(r.parent_fallback)?.matches);
  const search = text => db.neuroquery.find(r=>[r.en,r.zh,...(r.aliases||[])].some(x=>x?.toLowerCase()===text.toLowerCase()));
  for (const query of ['retrosplenial cortex','RSC','FFA','PPA','VWFA','TPJ','dlPFC','vmPFC','dACC','Broca','BA44','BA29','locus coeruleus','entorhinal cortex','压后皮层']) {
    const row = search(query);
    assert.ok(row && (row.peaks?.length || Object.keys(row.matches).length),query);
  }
  assert.deepEqual(search('BA29').matches.glasser360,[14,194]);
  assert.deepEqual(search('locus coeruleus').matches.aal3,[167,168]);
  assert.deepEqual(search('VWFA').peaks[0].mni,[-46,-54,-20]);
});


test('compound queries, side prefixes and plural names resolve to grouped candidates', async () => {
  const { searchBrainNomenclature, groupNomenclatureMatches } = await import('../src/nomenclature-search.js');
  const db = await read(dbFile);
  db.atlases.future = db.atlases.glasser360.filter(p => [14,194].includes(p.id));
  const hits = searchBrainNomenclature(db,'retrosplenial cortex (RSC)');
  const groups = groupNomenclatureMatches(hits,{currentAtlasId:'future',atlasOrder:Object.keys(db.atlases)});
  assert.equal(groups[0].atlasId,'future');
  for (const atlas of ['glasser360','future']) {
    const pair = groups.find(g => g.atlasId === atlas).rows.find(r => r.left?.id === 14);
    assert.equal(pair.right.id,194);
  }
  for (const q of ['bilateral hippocampus','双侧 hippocampi']) {
    const sides = searchBrainNomenclature(db,q).allAtlasMatches.map(p => p.hemisphere);
    assert.ok(sides.includes('left') && sides.includes('right'));
  }
  const result = searchBrainNomenclature(db,'l-dlPFC');
  assert.equal(result.hemisphere,'left');
  assert.ok(result.conceptMatches.length);
  for (const code of ['BA44','BA17']) {
    const baHits = searchBrainNomenclature(db,code).allAtlasMatches.filter(r => r.atlasId === 'brodmann');
    assert.equal(baHits.length,2,code + ' should match L/R Brodmann parcels');
  }
});
