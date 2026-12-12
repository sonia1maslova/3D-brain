import { spawnSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

const defaultUrl = 'https://3d-brain.pages.dev/api/subscribe?export=csv';
const date = new Date().toISOString().slice(0, 10);
const token = process.env.SUBSCRIBERS_ADMIN_TOKEN;
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy
  || process.env.HTTP_PROXY || process.env.http_proxy;
const supportsProxy = process.allowedNodeEnvironmentFlags.has('--use-env-proxy');

const csvHeader = 'email,subscribedAt,source,lang,unsubscribeUrl';

function downloadLocalPage(url) {
  // Pin localhost to loopback and avoid global agents, environment proxies and redirects.
  return new Promise((resolvePage, reject) => {
    const localRequest = request({
      hostname: url.hostname === '[::1]' ? '::1' : '127.0.0.1',
      port: url.port || 80,
      path: url.pathname + url.search,
      headers: { Host: url.host, Authorization: `Bearer ${token}` },
      agent: false,
    }, response => {
      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error(`导出请求失败（HTTP ${response.statusCode}）。`));
        return;
      }
      let csv = '';
      response.setEncoding('utf8');
      response.on('data', chunk => {
        csv += chunk;
      });
      response.on('error', reject);
      response.on('end', () => resolvePage({ csv, cursor: response.headers['x-next-cursor'] }));
    });
    localRequest.on('error', reject);
    localRequest.end();
  });
}

async function downloadPage(url) {
  if (url.protocol === 'http:') return downloadLocalPage(url);
  if (proxy && !supportsProxy) {
    // Older Node versions lack proxy-aware fetch. Keep the secret off curl's command line.
    const args = ['-q', '-gifsS', '--suppress-connect-headers', '-H', '@-', url.href];
    const result = spawnSync('curl', args, {
      input: `Authorization: Bearer ${token}\n`,
      env: { ...process.env, https_proxy: proxy },
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    });
    if (result.status !== 0) throw new Error('代理请求失败，请检查 curl 和代理设置。');
    const separator = result.stdout.indexOf('\r\n\r\n');
    const headers = result.stdout.slice(0, separator);
    if (separator < 0 || !/^HTTP\/[\d.]+ 200\b/.test(headers)) {
      throw new Error('导出请求失败，请检查代理响应。');
    }
    const cursor = /^x-next-cursor:[ \t]*(.+)$/im.exec(headers)?.[1].trim();
    return { csv: result.stdout.slice(separator + 4), cursor };
  }
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    redirect: 'error',
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`导出请求失败（HTTP ${response.status}）。`);
  return { csv: await response.text(), cursor: response.headers.get('x-next-cursor') };
}

async function downloadCsv(url) {
  const lines = [csvHeader];
  const seen = new Set(url.searchParams.getAll('cursor'));
  while (true) {
    const { csv, cursor } = await downloadPage(url);
    const [header, ...rows] = csv.trimEnd().split(/\r?\n/);
    if (header !== csvHeader) throw new Error('响应不是订阅列表 CSV。');
    lines.push(...rows);
    if (!cursor) return lines;
    if (seen.has(cursor)) throw new Error('导出请求失败，分页游标重复。');
    seen.add(cursor);
    url.searchParams.set('cursor', cursor);
  }
}

async function main() {
  if (!token || token.length < 24 || /\s/.test(token)) {
    console.error('请先设置 SUBSCRIBERS_ADMIN_TOKEN 环境变量（至少 24 个字符）。');
    console.error('用法：node scripts/export-subscribers.mjs [--url URL] [--out 文件路径]'
      + ' [--allow-insecure-local]');
    process.exitCode = 1;
    return;
  }
  const { values } = parseArgs({
    options: {
      url: { type: 'string', default: defaultUrl },
      'allow-insecure-local': { type: 'boolean', default: false },
      out: { type: 'string', default: `subscribers-${date}.csv` },
    },
  });
  const url = new URL(values.url);
  const local = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?#]|$)/i;
  if (url.protocol !== 'https:') {
    if (!values['allow-insecure-local'] || !local.test(values.url) || url.protocol !== 'http:') {
      throw new Error('导出请求失败，请使用 HTTPS。仅本机 HTTP 可显式启用 --allow-insecure-local。');
    }
  } else if (proxy && supportsProxy && !process.execArgv.includes('--use-env-proxy')) {
    const child = spawnSync(process.execPath, ['--use-env-proxy', ...process.argv.slice(1)], {
      env: { ...process.env, HTTPS_PROXY: proxy },
      stdio: 'inherit',
    });
    process.exitCode = child.status ?? 1;
    return;
  }
  const lines = await downloadCsv(url);
  const csv = lines.join('\r\n') + '\r\n';
  const path = resolve(values.out);
  await writeFile(path, csv, { mode: 0o600, flag: 'wx' });
  console.log(`已导出 ${lines.length - 1} 个有效订阅，文件保存在 ${path}`);
}

main().catch(error => {
  if (error.code === 'EEXIST') console.error('文件已存在，请用 --out 指定新文件。');
  else if (error.message.startsWith('导出请求失败')) console.error(error.message);
  else console.error('导出失败，请检查地址、网络、代理设置和输出路径。');
  process.exitCode = 1;
});
