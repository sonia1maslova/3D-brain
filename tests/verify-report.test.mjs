import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { assertSafe } from '../scripts/package-submission-source.mjs';

const root = resolve(import.meta.dirname, '..');
const read = path => readFileSync(resolve(root, path), 'utf8');
const specText = read('scripts/verify-visual-spec.json');
const spec = JSON.parse(specText);
const pagePath = 'docs/verify.html';
const offlinePath = 'docs/downloads/3D_brain-verification-report.html';
const manifestPath = 'docs/downloads/verify-sampling-manifest.json';
const page = read(pagePath);
const offline = read(offlinePath);
const manifest = JSON.parse(read(manifestPath));
const volumes = [
  'anatomical-mni152', 'aal3', 'brainnetome246', 'glasser360', 'brodmann', 'schaefer100',
  'schaefer200', 'desikan-killiany', 'destrieux2009', 'mouse-ccfv3', 'macaque-nmt2',
];
const allAtlases = [...volumes.slice(0, 9), 'hcp1065-tracts', ...volumes.slice(9)];
const repo = 'https://github.com/sonia1maslova/3D-brain/blob/main/';
const expectedAssets = volumes.flatMap(id => [
  id + '-3dbrain.webp', id + '-mricrogl-3d.webp', id + '-mricrogl-slices.webp',
]);

function matches(text, pattern) {
  return [...text.matchAll(pattern)].map(match => match[1]);
}

test('the sampling specification covers both hemispheres in every volume', () => {
  assert.deepEqual(Object.keys(spec.atlases), volumes);
  assert.equal(spec.sampling.seed, '3D_brain-verify-v2-2026');
  assert.deepEqual(spec.palette.map(color => color.hex), ['#3B6CF6', '#E05A47', '#1FA97C']);
  // The per-atlas seeds are unsigned 64-bit integers. Check the original decimal digits.
  const seeds = matches(specText, /"seed":\s*(\d+)/g);
  assert.equal(seeds.length, volumes.length);
  for (const [index, id] of volumes.entries()) {
    const { min_norm_distance, rois } = spec.atlases[id];
    const hash = createHash('sha256').update(spec.sampling.seed + '|' + id).digest();
    assert.equal(BigInt(seeds[index]), hash.readBigUInt64BE(), id);
    assert.ok(Number.isFinite(min_norm_distance) && min_norm_distance > 0, id);
    assert.equal(rois.length, 3, id);
    assert.equal(new Set(rois.map(roi => roi.id)).size, 3, id);
    assert.deepEqual(new Set(rois.map(roi => roi.hemisphere)), new Set(['L', 'R']), id);
    for (const roi of rois) {
      assert.ok(roi.zh && roi.en && roi.voxels > 0, id);
      assert.equal(roi.centroid_mm.length, 3);
      assert.ok(roi.centroid_mm.every(Number.isFinite));
    }
  }
});

test('the two sections link every volume to its panel and exclude tracts from sampling', () => {
  assert.deepEqual(matches(page, /<section\b([^>]*)>/g), [' id="sources"', ' id="compare"']);
  assert.doesNotMatch(page, /id="(?:probes|repeat|limits)"/);
  assert.deepEqual(matches(page, /data-source="([^"]+)"/g), allAtlases);
  assert.deepEqual(matches(page, /href="#compare=([^"]+)"/g), volumes);
  assert.deepEqual(matches(page, /data-panel="([^"]+)"/g), volumes);
  assert.deepEqual(matches(page, /data-atlas="([^"]+)"/g), volumes);
  assert.deepEqual(matches(page, /<option value="([^"]+)"/g), volumes);
  assert.equal(matches(page, /<details(.*?)>/g).length, 1);
  assert.doesNotMatch(page, /<details[^>]*\bopen\b/);
  assert.ok(page.includes('href="./downloads/3D_brain-verification-report.html"'));
  assert.ok(page.includes('href="./downloads/verify-sampling-manifest.json"'));
});

test('published repository links exist with exact filenames and Python function anchors', () => {
  const links = matches(page, /href="([^"]+)"/g).filter(url => url.startsWith(repo));
  const anchors = new Map([
    ['307', 'aal3'], ['482', 'brainnetome246'], ['618', 'schaefer200'],
    ['739', 'desikan_killiany'], ['900', 'destrieux2009'],
  ]);
  const found = new Set();
  assert.ok(links.includes(repo + 'scripts/sample-verify-rois.py'));
  assert.ok(links.includes(repo + 'public/demo/sources.md'));
  for (const url of links) {
    const [path, line] = url.slice(repo.length).split('#L');
    let directory = root;
    for (const part of path.split('/')) {
      assert.ok(readdirSync(directory).includes(part), path);
      directory = resolve(directory, part);
    }
    assert.ok(statSync(directory).isFile(), path);
    if (!line) continue;
    assert.equal(path, 'scripts/prepare-extra-atlases.py');
    const definition = read(path).split(/\r?\n/)[Number(line) - 1];
    assert.ok(definition.startsWith('def build_' + anchors.get(line) + '('), url);
    found.add(line);
  }
  assert.deepEqual(found, new Set(anchors.keys()));
});

test('only the 33 current WebPs are referenced and shipped', () => {
  const files = readdirSync(resolve(root, 'docs/verify-assets'));
  const references = matches(page, /src="\.\/verify-assets\/([^"]+)"/g);
  assert.deepEqual(references, expectedAssets);
  assert.deepEqual(files.sort(), [...expectedAssets].sort());
  for (const name of files) {
    const bytes = readFileSync(resolve(root, 'docs/verify-assets', name));
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
  }
  for (const obsolete of [
    'verification-audit.json', 'verification-summary.csv', 'verify-atlases-standalone.py',
  ]) {
    assert.equal(existsSync(resolve(root, 'docs/downloads', obsolete)), false);
  }
});

test('offline report embeds each WebP and its sampling manifest without a self-download', () => {
  assert.doesNotMatch(offline, /verify-assets\/|下载离线单文件版|3D_brain-verification-report\.html/);
  const images = matches(offline, /src="data:image\/webp;base64,([^"]+)"/g);
  assert.equal(images.length, 33);
  for (const [index, encoded] of images.entries()) {
    const path = resolve(root, 'docs/verify-assets', expectedAssets[index]);
    assert.ok(readFileSync(path).equals(Buffer.from(encoded, 'base64')), path);
  }
  const [json] = matches(offline, /href="data:application\/json;base64,([^"]+)"/g);
  assert.equal(Buffer.from(json, 'base64').toString('utf8'), read(manifestPath));
});

test('published samples and all 14 file digests agree with their original inputs', () => {
  assert.deepEqual(manifest.provenance.map(entry => entry.id), allAtlases);
  assert.deepEqual(Object.keys(manifest.atlases), volumes);
  assert.equal(manifest.sampling.seed, spec.sampling.seed);
  assert.equal(manifest.sampling.method, spec.sampling.method);
  const paths = new Set();
  for (const atlas of manifest.provenance) {
    assert.match(atlas.upstream_url, /^https:\/\//);
    assert.ok(page.includes(atlas.upstream_url));
    assert.ok(atlas.script_urls.length);
    for (const url of atlas.script_urls) {
      assert.ok(url.startsWith(repo) && page.includes(url));
    }
    for (const file of atlas.files) {
      paths.add(file.path);
      assert.ok(file.path.startsWith('public/'));
      assert.equal(file.repo_url, repo + file.path);
      assert.ok(page.includes(file.repo_url));
      const digest = createHash('sha256').update(readFileSync(resolve(root, file.path))).digest();
      assert.equal(file.sha256, digest.toString('hex'));
      assert.ok(page.includes(`<dt>${file.path}</dt><dd>${file.sha256}</dd>`));
    }
  }
  assert.equal(paths.size, 14);
  for (const id of volumes) {
    const sample = manifest.atlases[id];
    const original = spec.atlases[id];
    assert.equal(sample.min_norm_distance, original.min_norm_distance);
    assert.deepEqual(sample.rois, original.rois.map(roi => ({
      id: roi.id,
      zh: roi.zh,
      en: roi.en,
      hemisphere: roi.hemisphere,
      voxels: roi.voxels,
      centroid_mm: roi.centroid_mm,
    })));
  }
});

test('all three public documents exclude local paths and private markers', () => {
  for (const path of [pagePath, offlinePath, manifestPath]) {
    const content = read(path);
    assertSafe(path, content);
    const local = /\b[A-Z]:[\\/]|\.cache[\\/]|\/(?:home|Users)\/|\.ssh[\\/]|file:\/\/|localhost/i;
    assert.equal(local.test(content), false, path);
  }
});
