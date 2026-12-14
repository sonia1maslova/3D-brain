import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '../dist');
const port = Number(process.env.PORT || 4173);
const types = {
  '.xpi': 'application/x-xpinstall',
  '.html': 'text/html;charset=utf-8',
  '.css': 'text/css;charset=utf-8',
  '.js': 'text/javascript;charset=utf-8',
  '.json': 'application/json;charset=utf-8',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.webmanifest': 'application/manifest+json;charset=utf-8',
  '.xml': 'application/xml;charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain;charset=utf-8',
  '.md': 'text/plain;charset=utf-8',
};

export const server = createServer((req, res) => {
  try {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    const relative = decodeURIComponent(pathname).replace(/^\/+/, '');
    const hasMultiAtlas = existsSync(resolve(root, 'multi-atlas.html'));
    const fallback = hasMultiAtlas ? 'multi-atlas.html' : 'index.html';
    let path = resolve(root, relative || fallback);
    if (!path.startsWith(root + sep)) {
      res.writeHead(403).end();
      return;
    }
    let file = statSync(path);
    if (file.isDirectory()) {
      path = resolve(path, 'index.html');
      file = statSync(path);
    }
    if (!file.isFile()) {
      res.writeHead(404).end('Not found');
      return;
    }
    res.writeHead(200, {
      'content-type': types[extname(path)] || 'application/octet-stream',
      'content-length': file.size,
      'cache-control': 'no-store',
    });
    createReadStream(path).on('error', error => res.destroy(error)).pipe(res);
  } catch {
    res.writeHead(404).end('Not found');
  }
});

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  server.listen(port, '127.0.0.1', () => {
    console.log(`Local: http://127.0.0.1:${server.address().port}`);
  });
}
