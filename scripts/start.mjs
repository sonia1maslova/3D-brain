import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const cwd = resolve(import.meta.dirname, '..');
const options = { cwd, stdio: 'inherit' };

// Source archives omit generated pages read by the SEO and animal atlas tests.
const preparingTests = process.argv.includes('--prepare-tests');
const entry = preparingTests ? 'docs/index.html' : 'dist/multi-atlas.html';
if (process.argv.includes('--rebuild') || !existsSync(resolve(cwd, entry))) {
  const build = spawnSync(process.execPath, ['scripts/build.mjs'], options);
  if (build.error) throw build.error;
  if (build.status !== 0) process.exit(build.status ?? 1);
}
if (preparingTests) process.exit(0);

const child = spawn(process.execPath, ['scripts/serve.mjs'], options);
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => child.kill(signal));
}
child.once('exit', (code, signal) => {
  process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 143);
});
