// Starts the real Worker with an empty, throwaway database and file store.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const KEY = 'test-key-that-is-long-enough';
export async function start(port, vars = {}) {
  const cwd = join(dirname(fileURLToPath(import.meta.url)), '..');
  const dir = mkdtempSync(join(tmpdir(), 'intake-'));
  const bin = join(cwd, 'node_modules/.bin/wrangler');
  const env = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true', CLOUDFLARE_CF_FETCH_ENABLED: 'false' };
  execFileSync(bin, ['d1', 'migrations', 'apply', 'intake', '--local', '--persist-to', dir], { cwd, env, stdio: 'pipe' });
  const child = spawn(bin, ['dev', '--port', port, '--inspector-port', port + 1000, '--persist-to', dir, ...Object.entries({ OWNER_KEY: KEY, ...vars }).flatMap(([k, v]) => ['--var', `${k}:${v}`]), '--show-interactive-dev-session=false'], { cwd, env, detached: true });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  const stop = () => { try { process.kill(-child.pid); } catch {} rmSync(dir, { recursive: true, force: true }); };
  const url = `http://localhost:${port}`;
  for (let i = 0; ; i++) {
    try { await fetch(url); break; } catch {}
    if (i > 120) stop();
    if (i > 120) throw new Error(`The Worker didn't start:\n${log}`);
    await new Promise((r) => setTimeout(r, 250));
  }
  return { url, log: () => log, stop };
}

export function client(url) {
  let cookie = '';
  return async (method, path, data, headers = {}) => {
    const raw = data instanceof Uint8Array;
    const r = await fetch(url + path, {
      method, body: data === undefined ? undefined : raw ? data : JSON.stringify(data),
      headers: { origin: url, ...(cookie && { cookie }), ...headers },
    });
    const set = r.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const type = r.headers.get('content-type') || '';
    return { status: r.status, headers: r.headers, body: type.includes('json') ? await r.json() : new Uint8Array(await r.arrayBuffer()) };
  };
}
