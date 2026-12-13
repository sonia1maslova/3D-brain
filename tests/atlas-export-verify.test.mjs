import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createAtlasLibrary, getAtlasExport } from '../src/atlas-library.js';

const location = new URL('https://example.org/');
const publicRoot = new URL('../public/', import.meta.url);
const readAsset = file => readFile(new URL(file, publicRoot));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

async function pinned(file) {
  return { file, sha256: digest(await readAsset(file)) };
}

async function load(entry, fetcher = fetchLocal) {
  const library = createAtlasLibrary([entry], { location, fetcher });
  const resource = await library.getVolume(entry.id);
  return { ...resource, atlasEntry: entry };
}

async function fetchLocal(url) {
  return new Response(await readAsset(new URL(url).pathname.slice(1)));
}

async function schaeferEntry() {
  return {
    id: 'schaefer100',
    title: 'Schaefer 100',
    grid: await pinned('demo/Schaefer100_2mm.nii.gz'),
    labels: await pinned('demo/Schaefer100_labels.txt'),
  };
}

async function loadManifest(id) {
  const directory = `atlases/${id}/`;
  const { space, version, name } = JSON.parse(await readAsset(directory + 'atlas.json'));
  return load({
    id,
    directory,
    space,
    version,
    title: name,
    manifest: await pinned(directory + 'atlas.json'),
    sources: await pinned(directory + 'SOURCES.md'),
    license: await pinned(directory + 'LICENSE.txt'),
  });
}

async function checkFiles(resource, directory, names, kind = 'nifti') {
  const expected = [];
  for (const name of names) {
    const file = directory + name;
    const original = await readAsset(file);
    assert.deepEqual(resource.originalFiles[name], new Uint8Array(original));
    expected.push({ name, file, sha256: digest(original), bytes: original.byteLength, kind });
  }
  assert.deepEqual(resource.verifiedAssets, expected);
}

test('Schaefer retains the exact gzip, label table, sources and license', async () => {
  const entry = await schaeferEntry();
  entry.sources = await pinned('demo/sources.md');
  entry.license = await pinned('demo/CBIG-LICENSE.txt');
  const resource = await load(entry);
  await checkFiles(resource, 'demo/', ['Schaefer100_2mm.nii.gz']);
  for (const name of ['Schaefer100_labels.txt', 'sources.md', 'CBIG-LICENSE.txt']) {
    const original = await readAsset('demo/' + name);
    assert.deepEqual(resource.originalFiles[name], new Uint8Array(original));
  }
  const source = getAtlasExport(resource);
  assert.equal(source.name, 'Schaefer100_2mm.nii.gz');
  assert.equal(source.bytes, resource.originalFiles[source.name]);
  assert.equal(digest(source.bytes), entry.grid.sha256);
});

test('legacy Schaefer entries compute a digest and do not require optional files', async () => {
  const entry = await schaeferEntry();
  delete entry.grid.sha256;
  const resource = await load(entry);
  await checkFiles(resource, 'demo/', ['Schaefer100_2mm.nii.gz']);
  assert.deepEqual(Object.keys(resource.originalFiles), [
    'Schaefer100_2mm.nii.gz',
    'Schaefer100_labels.txt',
  ]);
});

test('a mismatched provenance file prevents publishing a verified resource', async () => {
  const entry = await schaeferEntry();
  entry.sources = await pinned('demo/sources.md');
  const fetcher = url => url.includes('sources.md') ? new Response('changed') : fetchLocal(url);
  await assert.rejects(load(entry, fetcher), /图谱文件校验失败：demo\/sources.md/);
});

test('AAL3 exports its original compressed layer directly', async () => {
  const resource = await loadManifest('aal3');
  await checkFiles(resource, 'atlases/aal3/', ['aal3.nii.gz']);
  const source = getAtlasExport(resource);
  assert.equal(source.extension, '.nii.gz');
  assert.equal(source.name, 'aal3.nii.gz');
  assert.equal(source.bytes, resource.originalFiles['aal3.nii.gz']);
});

test('Harvard–Oxford preserves all three layers in manifest order and exports a ZIP', async () => {
  const resource = await loadManifest('anatomical-mni152');
  await checkFiles(resource, 'atlases/anatomical-mni152/', [
    'cortex.nii.gz',
    'subcortex.nii.gz',
    'cerebellum.nii.gz',
  ]);
  const source = getAtlasExport(resource);
  assert.equal(source.name, 'anatomical-mni152.zip');
  assert.equal(source.extension, '.zip');
  assert.equal(source.files, resource.originalFiles);
  for (const name of ['atlas.json', 'SOURCES.md', 'LICENSE.txt']) {
    assert.ok(source.files[name].byteLength > 0);
  }
});

test('HCP-1065 retains the streamline binary and exports a ZIP', async () => {
  const resource = await loadManifest('hcp1065-tracts');
  await checkFiles(resource, 'atlases/hcp1065-tracts/', ['tracts.bin.gz'], 'streamlines');
  const source = getAtlasExport(resource);
  assert.equal(source.name, 'hcp1065-tracts.zip');
  assert.equal(source.files, resource.originalFiles);
});

test('offline demo uses its embedded bytes and custom volumes retain the NIfTI fallback', () => {
  const demoOriginalBytes = Uint8Array.of(31, 139);
  const source = getAtlasExport({ demoOriginalBytes });
  assert.equal(source.bytes, demoOriginalBytes);
  assert.equal(source.name, 'Schaefer100_2mm.nii.gz');
  assert.equal(getAtlasExport({}).extension, '.nii');
  const missingBytes = { verifiedAssets: [{ name: 'missing.nii.gz', kind: 'nifti' }] };
  assert.equal(getAtlasExport(missingBytes).extension, '.nii');
});
