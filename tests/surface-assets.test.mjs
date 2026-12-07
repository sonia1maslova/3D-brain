import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createSurfaceAssetStore } from '../src/surface-assets.js';

const ROOT = resolve(import.meta.dirname, '..');
const SURFACE_DIR = resolve(ROOT, 'public/surface');

test('createSurfaceAssetStore supports embedded Base64 assets for offline single-file builds', async () => {
  const manifest = JSON.parse(await readFile(resolve(SURFACE_DIR, 'manifest.json'), 'utf8'));
  const left = await readFile(resolve(SURFACE_DIR, 'fsaverage5-left.bin.gz'));
  const right = await readFile(resolve(SURFACE_DIR, 'fsaverage5-right.bin.gz'));
  const store = createSurfaceAssetStore({
    manifest,
    files: {
      'fsaverage5-left.bin.gz': left.toString('base64'),
      'fsaverage5-right.bin.gz': right.toString('base64'),
    },
  }, { fetcher: null });

  const tpl = await store.template('fsaverage5');
  assert.equal(tpl.id, 'fsaverage5');
  assert.equal(tpl.hemispheres.left.positions.length / 3, 10242);
  assert.equal(tpl.hemispheres.right.positions.length / 3, 10242);
  assert.equal(await store.template('fsaverage5'), tpl); // cached
});

test('createSurfaceAssetStore lazily fetches, SHA-256 verifies, caches, and rejects tampered assets', async () => {
  const manifest = JSON.parse(await readFile(resolve(SURFACE_DIR, 'manifest.json'), 'utf8'));
  const fetches = [];
  const fetcher = async url => {
    fetches.push(url);
    const filename = new URL(url).pathname.split('/').pop();
    const bytes = await readFile(resolve(SURFACE_DIR, filename));
    return new Response(bytes, { status: 200 });
  };
  const store = createSurfaceAssetStore(
    { manifest, baseUrl: './surface/', files: null },
    { fetcher, location: new URL('https://3d-brain.pages.dev/') }
  );

  // Zero fetches until requested
  assert.equal(fetches.length, 0);

  const tpl = await store.template('fsaverage5');
  assert.equal(tpl.hemispheres.left.positions.length / 3, 10242);
  assert.equal(tpl.hemispheres.right.positions.length / 3, 10242);
  assert.equal(fetches.length, 2);
  for (const url of fetches) assert.match(url, /\?v=[0-9a-f]{12}$/);

  // Cached: second call makes no network requests
  await store.template('fsaverage5');
  assert.equal(fetches.length, 2);

  // Tampered asset must fail SHA-256 verification and not be cached
  const tamperCalls = [];
  const tamperedStore = createSurfaceAssetStore(
    { manifest, baseUrl: './surface/', files: null },
    {
      location: new URL('https://3d-brain.pages.dev/'),
      fetcher: async (url, init) => {
        tamperCalls.push(init?.cache);
        const filename = new URL(url).pathname.split('/').pop();
        const bytes = new Uint8Array(await readFile(resolve(SURFACE_DIR, filename)));
        bytes[bytes.length - 1] ^= 0xff;
        return new Response(bytes, { status: 200 });
      },
    }
  );
  await assert.rejects(() => tamperedStore.bytes('fsaverage5-left.bin.gz'), /校验失败/);
  assert.deepEqual(tamperCalls, [undefined, 'reload']);
});

test('surface assets recover when a reload returns the declared bytes', async () => {
  const manifest = JSON.parse(await readFile(resolve(SURFACE_DIR, 'manifest.json'), 'utf8'));
  const filename = 'fsaverage5-left.bin.gz';
  const bytes = await readFile(resolve(SURFACE_DIR, filename));
  const modes = [];
  const store = createSurfaceAssetStore({ manifest }, {
    location: new URL('https://example.org/'),
    fetcher: async (url, init) => {
      modes.push(init?.cache);
      return new Response(modes.length === 1 ? 'stale' : bytes);
    },
  });
  assert.deepEqual(await store.bytes(filename), new Uint8Array(bytes));
  assert.deepEqual(modes, [undefined, 'reload']);
});
