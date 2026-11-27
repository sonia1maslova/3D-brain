import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

test('SEO assets (robots.txt, sitemap.xml, og-preview.png, and index.html metadata) are complete and privacy-safe', async () => {
  const robots = await readFile(resolve('docs/robots.txt'), 'utf8');
  assert.match(robots, /Sitemap:\s*https:\/\/3d-brain\.pages\.dev\/sitemap\.xml/);
  assert.match(robots, /Disallow:\s*\/api\//);

  const sitemap = await readFile(resolve('docs/sitemap.xml'), 'utf8');
  assert.match(sitemap, /<loc>https:\/\/3d-brain\.pages\.dev\/<\/loc>/);
  assert.match(sitemap, /<loc>https:\/\/3d-brain\.pages\.dev\/pipeline<\/loc>/);

  const ogPng = await readFile(resolve('docs/og-preview.png'));
  // Valid PNG signature: 89 50 4E 47 0D 0A 1A 0A
  assert.deepEqual([...ogPng.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(ogPng.byteLength > 20 * 1024 && ogPng.byteLength < 1024 * 1024, `Unexpected OG image size: ${ogPng.byteLength}`);

  const html = await readFile(resolve('templates/app.html'), 'utf8');
  const docsHtml = await readFile(resolve('docs/index.html'), 'utf8');
  for (const doc of [html, docsHtml]) {
    assert.match(doc, /<link rel="canonical" href="https:\/\/3d-brain\.pages\.dev\/">/);
    assert.match(doc, /<meta name="google-site-verification" content="1YjjieTt8eOph8xiUC7KrpNqJJqn6VFtnHO7tO_uuPU">/);
    assert.match(doc, /<meta name="msvalidate\.01" content="A5D58734EB758AD2E6EB680F2F91F51D">/);
    assert.match(doc, /property="og:image" content="https:\/\/3d-brain\.pages\.dev\/og-preview\.png"/);
  }
  assert.match(html, /name="twitter:card" content="summary_large_image"/);

  const ldMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(ldMatch, 'Missing JSON-LD structured data');
  const ld = JSON.parse(ldMatch[1]);
  assert.equal(ld['@type'], 'WebApplication');
  assert.equal(ld.url, 'https://3d-brain.pages.dev/');
  assert.equal(ld.isAccessibleForFree, true);
  assert.ok(Array.isArray(ld.featureList) && ld.featureList.length >= 6);

  // Zero private info leaks
  for (const text of [robots, sitemap, html]) {
    assert.doesNotMatch(text, /sonia1maslova|dyhbianjie/i);
  }
});
