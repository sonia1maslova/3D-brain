import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { zipSync } from 'fflate';

const root = resolve(import.meta.dirname, '..');
const trees = new Set([
  'src', 'lib', 'templates', 'functions', 'scripts', 'tests', 'zotero-plugin',
  'public', 'assets', '.github', 'docs/downloads', 'docs/verify-assets',
]);
const files = new Set([
  'package.json', 'package-lock.json', 'README.md', 'README.zh-CN.md',
  'USER_GUIDE.md', 'LICENSE', '.gitignore', '.gitattributes', 'wrangler.jsonc',
  'docs/verify.html', 'docs/pipeline.html', 'docs/og-preview.png',
  'docs/robots.txt', 'docs/sitemap.xml', 'docs/.nojekyll',
]);
const forbidden = new Set([
  'node_modules', '.git', '.cache', 'dist', 'test-results', 'submission',
  '__pycache__', '.ds_store', '.', '..', '',
]);

function blocked(path) {
  return path.split('/').some(part =>
    forbidden.has(part.toLowerCase()) ||
    /^subscribers.*\.(?:csv|json|tsv|txt)$|\.env|\.(pyc|zip|log)$|:/i.test(part)
  );
}

export function shouldInclude(relativePath) {
  const path = relativePath.replaceAll('\\', '/');
  if (blocked(path)) return false;
  if (files.has(path) || /^3D_brain-[^/]+\.(md|html)$/.test(path)) return true;
  const parts = path.split('/');
  const tree = parts[0] === 'docs' ? parts.slice(0, 2).join('/') : parts[0];
  return trees.has(tree) && path.startsWith(tree + '/');
}

const patterns = [
  /ghp[_]|github_pat[_]/,
  /sk-[a-zA-Z0-9]{20,}/,
  /AKIA[0-9A-Z]{16}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /3D-brain[-]ops/i,
];

export function assertSafe(relativePath, content) {
  if (blocked(relativePath.replaceAll('\\', '/'))) throw new Error('Forbidden package path');
  for (const pattern of patterns) {
    if (pattern.test(relativePath)) throw new Error('Private marker in package path');
    if (pattern.test(content)) throw new Error('Private marker in file ' + relativePath);
  }
}

async function collect(directory, entries) {
  const children = await readdir(resolve(root, directory), { withFileTypes: true });
  for (const child of children) {
    const path = directory ? directory + '/' + child.name : child.name;
    if (child.name.includes('\\') || blocked(path)) continue;
    if (child.isDirectory()) {
      if (path === 'docs' || trees.has(path) || shouldInclude(path)) {
        await collect(path, entries);
      }
      continue;
    }
    // Never follow links outside the checkout. Audit the exact bytes passed to zipSync.
    if (!child.isFile() || !shouldInclude(path)) continue;
    if (path in entries) throw new Error('Duplicate archive path ' + path);
    const bytes = await readFile(resolve(root, path));
    assertSafe(path, bytes.toString('utf8'));
    entries[path] = bytes;
  }
}

async function main() {
  const { values } = parseArgs({ options: { out: { type: 'string' } } });
  const output = resolve(values.out ?? resolve(root, 'submission/3D_brain-source-backup.zip'));
  if (!output.toLowerCase().endsWith('.zip')) throw new Error('--out must name a ZIP file');
  const entries = Object.create(null);
  await collect('', entries);
  const contents = Object.values(entries);
  const size = contents.reduce((total, bytes) => total + bytes.length, 0);
  const archive = zipSync(entries, { level: 6, mtime: new Date(2000, 0, 1) });
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, archive);
  console.log('Privacy findings: 0');
  console.log('Files:', contents.length);
  console.log('Source:', size, 'bytes,', (size / 1e6).toFixed(2), 'MB');
  console.log('ZIP:', archive.length, 'bytes,', (archive.length / 1e6).toFixed(2), 'MB');
  console.log('Output:', output);
  console.log('SHA-256:', createHash('sha256').update(archive).digest('hex'));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
