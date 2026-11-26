// Start the target's app (dev server, `shopify theme dev`, static server) for scripts that
// need it running, unless it is already up. Works on Windows, macOS and Linux.
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { ROOT } from './common.mjs';

export async function ensureServer(target, baseURL, { isBench = false } = {}) {
  const ws = target.webServer;
  const readyUrl = isBench ? new URL('/healthz', baseURL).href : ws?.readyUrl || baseURL;
  if (await up(readyUrl)) return { started: false, stop: async () => {} };
  if (!ws) throw new Error(`${baseURL} is not reachable and the target has no start command (webServer) in qa.config.json`);
  const env = { ...process.env, ...(ws.env || {}) };
  if (isBench) env.BENCH_PORT = new URL(baseURL).port;
  const child = spawn(ws.command, {
    cwd: path.resolve(ROOT, ws.cwd || '.'), shell: true, windowsHide: true,
    detached: process.platform !== 'win32', stdio: ['ignore', 'ignore', 'pipe'], env,
  });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
  let exited = null;
  child.on('exit', (code) => { exited = code; });
  const deadline = Date.now() + (ws.timeoutMs || 120000);
  while (Date.now() < deadline) {
    if (await up(readyUrl)) return { started: true, stop: async () => killTree(child) };
    if (exited !== null) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  killTree(child);
  throw new Error(`"${ws.command}" (in ${ws.cwd || '.'}) did not serve ${readyUrl}${exited !== null ? ` (exited with code ${exited})` : ' in time'}.${stderr ? `\nLast output:\n${stderr.trim()}` : ''}`);
}

export function killTree(child) {
  if (!child?.pid) return;
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else process.kill(-child.pid, 'SIGTERM');
  } catch { /* already gone */ }
}

async function up(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(2000), redirect: 'manual' });
    return r.status < 500;
  } catch { return false; }
}
