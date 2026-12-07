import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createAtlasLibrary } from '../src/atlas-library.js';
import { buildVersionedAssetUrl } from '../src/verified-fetch.js';

const content = '{"regions":[1]}';
const file = 'atlases/mock/functional.json';
const sha256 = createHash('sha256').update(content).digest('hex');
const location = new URL('https://example.org/brain/');
const expectedUrl = new URL(file, location).href + '?v=' + sha256.slice(0, 12);

function createMockLibrary(fetcher) {
  const results = { functional: { file, sha256 } };
  return createAtlasLibrary([{ id: 'mock', results }], { location, fetcher });
}

test('version HTTP assets by hash while preserving explicit versions and file URLs', () => {
  const hash = '0123456789ABCDEF';
  for (const protocol of ['http:', 'https:']) {
    const base = protocol + '//example.org/';
    assert.equal(buildVersionedAssetUrl('a?x=1', base, hash), base + 'a?x=1&v=0123456789ab');
    assert.equal(buildVersionedAssetUrl('a?v=old', base, hash), base + 'a?v=old');
    assert.equal(buildVersionedAssetUrl('a', base, '123'), base + 'a');
  }
  const localUrl = 'file:///D:/brain/atlas.json';
  assert.equal(buildVersionedAssetUrl(localUrl, undefined, hash), localUrl);
});

test('atlas requests carry the expected version and reload once after stale bytes', async () => {
  const calls = [];
  const library = createMockLibrary(async (url, init) => {
    calls.push({ url, init });
    return new Response(calls.length === 1 ? 'stale' : content);
  });
  const result = await library.getResults('mock');
  assert.deepEqual(result.functional, JSON.parse(content));
  assert.deepEqual(calls, [
    { url: expectedUrl, init: undefined },
    { url: expectedUrl, init: { cache: 'reload' } },
  ]);
});

test('two mismatches reject the atlas request and a later call can recover', async () => {
  const cacheModes = [];
  const library = createMockLibrary(async (url, init) => {
    cacheModes.push(init?.cache);
    return new Response(cacheModes.length <= 2 ? 'tampered' : content);
  });
  await assert.rejects(library.getResults('mock'), { message: '图谱文件校验失败：' + file });
  assert.deepEqual(cacheModes, [undefined, 'reload']);
  const result = await library.getResults('mock');
  assert.deepEqual(result.functional, JSON.parse(content));
  assert.deepEqual(cacheModes, [undefined, 'reload', undefined]);
});
