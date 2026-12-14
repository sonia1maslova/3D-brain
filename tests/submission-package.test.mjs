import assert from 'node:assert/strict';
import test from 'node:test';
import { assertSafe, shouldInclude } from '../scripts/package-submission-source.mjs';

test('submission keeps subscriber module source while blocking exported subscriber data files', () => {
  assert.equal(shouldInclude('lib/subscribers.js'), true);
  assert.equal(shouldInclude('tests/subscribers.test.mjs'), true);
  assert.equal(shouldInclude('subscribers.json'), false);
  assert.equal(shouldInclude('subscribers-2026-12-13.csv'), false);
  assert.equal(shouldInclude('data/subscribers-export.tsv'), false);
});

test('submission keeps source files and only the static docs inputs', () => {
  for (const path of [
    'src/main.js', 'public/atlas.json', 'docs/downloads/plugin.xpi', 'docs/verify.html',
    'docs/verify-assets/shot.webp', 'assets/screenshots/main.png', '.github/workflows/test.yml',
    '3D_brain-用户手册.md', 'package-lock.json', 'templates/app.html',
  ]) {
    assert.equal(shouldInclude(path), true, path);
  }
  for (const path of [
    'node_modules/a.js', '.git/config', '.cache/file', 'dist/index.html', 'submission/draft',
    '.env', 'subscribers-2026.csv', 'docs/atlases/file', 'docs/index.html', 'index.html',
    'src/.env.local', 'lib/subscribers.json', 'src\\node_modules\\file', 'src/../file',
    'assets/data.zip', 'tests/run.log', 'public/.DS_Store', 'scripts/__pycache__/a.pyc',
    'public/.git/config', 'src/dist/test.js', 'docs/downloads/test-results/sample',
  ]) {
    assert.equal(shouldInclude(path), false, path);
  }
});

test('privacy guard rejects forbidden paths even when called independently', () => {
  for (const path of [
    '.env', 'src\\.env.production', 'subscribers-2026.csv', 'data/subscribers.json',
    'node_modules/index.js', 'src/.git/config', '.cache/data', 'dist/assets/app.js',
  ]) {
    assert.throws(() => assertSafe(path, ''), /Forbidden/);
  }
});

test('privacy guard checks both filenames and contents without disclosing matches', () => {
  const markers = [
    'ghp' + '_' + 'a'.repeat(36),
    'github_pat' + '_' + 'b'.repeat(30),
    'sk-' + 'A'.repeat(20),
    'AKIA' + '0'.repeat(16),
    '-----BEGIN ' + 'RSA PRIVATE KEY-----',
    ['3D', 'brain', 'ops'].join('-'),
  ];
  for (const marker of markers) {
    assert.throws(() => assertSafe('src/app.js', marker), /Private marker in file src\/app.js$/);
    assert.throws(() => assertSafe('lib/' + marker, ''), /Private marker in package path$/);
  }
  assert.doesNotThrow(() => assertSafe('README.md', '3D_brain atlas documentation'));
});
