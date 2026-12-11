import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';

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
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain;charset=utf-8',
  '.md': 'text/plain;charset=utf-8',
};

createServer((req, res) => {
  try {
    const relative = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, '');
    const fallback = existsSync(resolve(root, 'multi-atlas.html')) ? 'multi-atlas.html' : 'index.html';
    let path = resolve(root, relative || fallback);
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    let file = statSync(path);
    if (file.isDirectory()) {
      path = resolve(path, 'index.html');
      file = statSync(path);
    }
    if (!file.isFile()) { res.writeHead(404).end('Not found'); return; }
    res.writeHead(200, {
      'content-type': types[extname(path)] || 'application/octet-stream',
      'content-length': file.size,
      'cache-control': 'no-store',
    });
    createReadStream(path).on('error', error => res.destroy(error)).pipe(res);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(port, '127.0.0.1', () => console.log(`Local: http://127.0.0.1:${port}`));
