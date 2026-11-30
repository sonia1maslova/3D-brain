import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { zipSync } from 'fflate';

const root = resolve(import.meta.dirname, '..');
const pluginDir = resolve(root, 'zotero-plugin');
const outPath = resolve(root, 'dist/3d-brain-zotero.xpi');
const docsOutPath = resolve(root, 'docs/downloads/3d-brain-zotero.xpi');

const manifestText = await readFile(resolve(pluginDir, 'manifest.json'), 'utf8');
const manifest = JSON.parse(manifestText);
const zot = manifest.applications?.zotero;
if (!zot?.id || !zot?.strict_min_version || !zot?.strict_max_version) {
  throw new Error('zotero-plugin/manifest.json must declare applications.zotero.{id,strict_min_version,strict_max_version}.');
}

// Reuse crisp generated 192px icon as 48/96 icon assets cleanly inside XPI (browsers/Gecko scale PNG crisply).
const pngIcon = await readFile(resolve(root, 'public/icons/icon-192.png'));
const svgIcon = await readFile(resolve(pluginDir, 'icons/icon.svg'));

const fileList = [
  'manifest.json',
  'chrome.manifest',
  'bootstrap.js',
  'lib/brain-query.js',
  'content/companion.xhtml',
  'locale/en-US/3d-brain.ftl',
  'locale/zh-CN/3d-brain.ftl',
];

const archive = {};
for (const rel of fileList) {
  const bytes = await readFile(resolve(pluginDir, rel));
  const text = bytes.toString('utf8');
  if (/[A-Z]:\\\\|\/Users\/|\/home\//i.test(text)) {
    throw new Error(`Local machine path found in zotero-plugin/${rel}`);
  }
  archive[rel] = new Uint8Array(bytes);
}

archive['icons/icon.svg'] = new Uint8Array(svgIcon);
archive['icons/icon-48.png'] = new Uint8Array(pngIcon);
archive['icons/icon-96.png'] = new Uint8Array(pngIcon);

await mkdir(resolve(root, 'dist'), { recursive: true });
await mkdir(resolve(root, 'docs/downloads'), { recursive: true });
const xpiBytes = zipSync(archive, { level: 9 });
await writeFile(outPath, xpiBytes);
await writeFile(docsOutPath, xpiBytes);

console.log(`Built ${outPath} & ${docsOutPath} (${(xpiBytes.byteLength / 1024).toFixed(1)} KiB) for Zotero ${zot.strict_min_version}–${zot.strict_max_version}.`);
