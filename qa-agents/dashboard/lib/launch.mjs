// Start the dashboard in the background if it isn't running, and open it in the browser
// the first time. Called when a run starts or resumes. Never fails the run.
//   QA_DASHBOARD=off        don't start it
//   QA_DASHBOARD_OPEN=0     start it but don't open a browser (also skipped when CI is set)
//   QA_DASHBOARD_PORT=4900  first port to try (each project's kit gets its own; the next free one up to +9)
import { spawn } from 'node:child_process';
import { mkdirSync, openSync } from 'node:fs';
import path from 'node:path';
import { ROOT, RUNS_DIR } from '../../pipeline/lib/common.mjs';

export async function ensureDashboard({ runId } = {}) {
  if (process.env.QA_DASHBOARD === 'off') return { status: 'disabled' };
  const first = Number(process.env.QA_DASHBOARD_PORT || 4900);
  const link = (port) => `http://localhost:${port}${runId ? `/?run=${encodeURIComponent(runId)}` : ''}`;
  // Each project's kit has its own dashboard: reuse ours, skip ports used by another kit.
  let free = null;
  for (let port = first; port < first + 10; port++) {
    const info = await kitOn(port);
    if (info === null) { free ??= port; continue; }
    if (info && samePath(info.kit, ROOT)) return { status: 'already_running', url: link(port) };
  }
  if (free === null) return { status: 'failed', error: `ports ${first}-${first + 9} are all in use` };
  const port = free;
  try {
    mkdirSync(RUNS_DIR, { recursive: true });
    const log = openSync(path.join(RUNS_DIR, 'dashboard.log'), 'a');
    const child = spawn(process.execPath, [path.join(ROOT, 'dashboard', 'server.mjs'), '--port', String(port), '--idle-exit', '120'], {
      cwd: ROOT, detached: true, windowsHide: true, stdio: ['ignore', log, log], env: process.env,
    });
    child.unref();
  } catch (e) {
    return { status: 'failed', error: e.message, url: link(port) };
  }
  const base = `http://localhost:${port}`;
  for (let i = 0; i < 30 && !(await up(base)); i++) await new Promise((r) => setTimeout(r, 200));
  if (!(await up(base))) return { status: 'failed', error: `did not start; see ${path.relative(ROOT, path.join(RUNS_DIR, 'dashboard.log'))}`, url: link(port) };
  return { status: 'started', url: link(port), opened_browser: openBrowser(link(port)) };
}

// null: nothing listening; false: something else is on the port; {kit}: a QA dashboard
async function kitOn(port) {
  try {
    const r = await fetch(`http://localhost:${port}/api/info`, { signal: AbortSignal.timeout(800) });
    if (!r.ok) return false;
    const j = await r.json().catch(() => null);
    return j?.kit ? j : false;
  } catch (e) {
    return /ECONNREFUSED|fetch failed/i.test(String(e?.cause?.code || e?.message)) ? null : false;
  }
}

const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

async function up(base) {
  try { return (await fetch(`${base}/api/runs`, { signal: AbortSignal.timeout(800) })).ok; } catch { return false; }
}

function openBrowser(url) {
  if (process.env.QA_DASHBOARD_OPEN === '0' || process.env.CI) return false;
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    const p = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
    p.on('error', () => {});
    p.unref();
    return true;
  } catch { return false; }
}
