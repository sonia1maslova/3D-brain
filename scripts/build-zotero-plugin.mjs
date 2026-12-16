import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { zipSync } from 'fflate';

const root = resolve(import.meta.dirname, '..');
const pluginDir = resolve(root, 'zotero-plugin');
const outPath = resolve(root, 'dist/3d-brain-zotero.xpi');
const docsOutPath = resolve(root, 'docs/downloads/3d-brain-zotero.xpi');
const feedPath = resolve(root, 'docs/downloads/zotero-updates.json');

const manifestText = await readFile(resolve(pluginDir, 'manifest.json'), 'utf8');
const manifest = JSON.parse(manifestText);
const zot = manifest.applications?.zotero;
if (!zot?.id || !zot?.strict_min_version || !zot?.strict_max_version) {
  throw new Error('zotero-plugin/manifest.json must declare applications.zotero.{id,strict_min_version,strict_max_version}.');
}
if (typeof zot.update_url !== 'string' || !zot.update_url.startsWith('https://') || !URL.canParse(zot.update_url)) {
  throw new Error('applications.zotero.update_url must be a valid HTTPS URL.');
}

// Reuse crisp generated 192px icon as 48/96 icon assets cleanly inside XPI (browsers/Gecko scale PNG crisply).
const pngIcon = await readFile(resolve(root, 'public/icons/icon-192.png'));
const svgIcon = await readFile(resolve(pluginDir, 'icons/icon.svg'));

const fileList = [
  'manifest.json',
  'chrome.manifest',
  'bootstrap.js',
  'defaults/preferences/prefs.js',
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

const licenseBytes = await readFile(resolve(root, 'LICENSE'));
archive['LICENSE'] = new Uint8Array(licenseBytes);
archive['icons/icon.svg'] = new Uint8Array(svgIcon);
archive['icons/icon-48.png'] = new Uint8Array(pngIcon);
archive['icons/icon-96.png'] = new Uint8Array(pngIcon);

await mkdir(resolve(root, 'dist'), { recursive: true });
await mkdir(resolve(root, 'docs/downloads'), { recursive: true });
// Keep the update hash stable across rebuilds with identical input.
const xpiBytes = zipSync(archive, { level: 9, mtime: new Date(2000, 0, 1) });
const updateLinkUrl = new URL('3d-brain-zotero.xpi', zot.update_url);
updateLinkUrl.searchParams.set('v', manifest.version);
const update = {
  version: manifest.version,
  update_link: updateLinkUrl.href,
  update_hash: 'sha256:' + createHash('sha256').update(xpiBytes).digest('hex'),
  applications: {
    zotero: { strict_min_version: zot.strict_min_version, strict_max_version: zot.strict_max_version },
  },
};
await writeFile(outPath, xpiBytes);
await writeFile(docsOutPath, xpiBytes);
const feed = { addons: { [zot.id]: { updates: [update] } } };
await writeFile(feedPath, JSON.stringify(feed, null, 2) + '\n');

console.log(`Built ${outPath} & ${docsOutPath} (${(xpiBytes.byteLength / 1024).toFixed(1)} KiB) for Zotero ${zot.strict_min_version}–${zot.strict_max_version}.`);
