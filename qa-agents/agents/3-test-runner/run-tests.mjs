#!/usr/bin/env node
// The only way the Test Runner executes the suite:
//   1. full run with JSON + JUnit reporters (traces/screenshots/video kept on failure)
//   2. every failing test re-run with --repeat-each=<flakeRepeatEach> to separate
//      intermittent failures from consistent ones
//   3. results.json built from the raw reports (agents/3-test-runner/build-results.mjs)
//
// The suite runs as a detached job so it is not killed by a tool-call timeout.
// Calling the script again while the job runs just waits (up to --wait seconds, default 480)
// and reports progress; calling it after the job finished prints the summary again.
// The job starts once per runner attempt; afterwards specs are frozen (see .claude/hooks/guard.mjs).
//   node agents/3-test-runner/run-tests.mjs --run <id> [--wait 480]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, rmSync, writeFileSync, readdirSync, readFileSync, openSync } from 'node:fs';
import path from 'node:path';
import { ROOT, flattenReport, parseArgs, qaConfig, readJson, rel, resolveRunDir, rp } from '../../pipeline/lib/common.mjs';
import { buildResults } from './build-results.mjs';

const args = parseArgs(process.argv.slice(2));
const runDir = resolveRunDir(args.run);
const state = readJson(rp(runDir, 'state'));
const attempt = state.stages.run.attempts;
const stageDir = rp(runDir, 'runDir'); // runs/<id>/3-run
const lock = path.join(stageDir, `.run-lock-${attempt}`);
const done = path.join(stageDir, `.run-done-${attempt}.json`);
const logFile = path.join(stageDir, `run-tests-${attempt}.log`);
const cfg = qaConfig();

if (args.worker) {
  await work();
  process.exit(0);
}

if (!existsSync(lock)) {
  writeFileSync(lock, JSON.stringify({ started_at: new Date().toISOString() }));
  const out = openSync(logFile, 'a');
  const child = spawn(process.execPath, [path.join(ROOT, 'agents/3-test-runner/run-tests.mjs'), '--run', runDir, '--worker'], { cwd: ROOT, detached: true, windowsHide: true, stdio: ['ignore', out, out], env: process.env });
  writeFileSync(lock, JSON.stringify({ started_at: new Date().toISOString(), pid: child.pid }));
  child.unref();
  console.log(`started test job for runner attempt ${attempt} (log: ${rel(logFile)})`);
}

const waitSec = Number(args.wait ?? 480);
const t0 = Date.now();
while (!existsSync(done) && Date.now() - t0 < waitSec * 1000) {
  const info = JSON.parse(readFileSync(lock, 'utf8'));
  if (info.pid && !alive(info.pid) && !existsSync(done)) break;
  await new Promise((r) => setTimeout(r, 3000));
}
if (existsSync(done)) {
  console.log(readFileSync(done, 'utf8'));
  process.exit(0);
}
const info = JSON.parse(readFileSync(lock, 'utf8'));
const tail = existsSync(logFile) ? readFileSync(logFile, 'utf8').trim().split('\n').slice(-3).join('\n') : '';
if (info.pid && !alive(info.pid)) {
  console.error(`the test job for attempt ${attempt} stopped without finishing. Last log lines:\n${tail}`);
  process.exit(1);
}
console.log(`RUNNING: the suite is still executing (attempt ${attempt}). Run the same command again to keep waiting.\n${tail}`);
process.exit(0);

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

async function work() {
  const env = { ...process.env, QA_OUTPUT_DIR: stageDir, QA_TARGET: state.target };
  // raw output always belongs to exactly one attempt
  for (const f of readdirSync(stageDir)) if (/^(playwright-report|rerun-\d+)\.(json|junit\.xml)$|^progress-.*\.json$/.test(f)) rmSync(path.join(stageDir, f));
  rmSync(rp(runDir, 'artifacts'), { recursive: true, force: true });
  // npx is a .cmd shim on Windows, which Node only starts through a shell
  const pw = (extra, reportName) => spawnSync('npx', ['playwright', 'test', ...extra], { cwd: ROOT, env: { ...env, QA_REPORT_NAME: reportName }, stdio: 'inherit', shell: process.platform === 'win32', windowsHide: true });

  console.log(`== primary run (attempt ${attempt})`);
  pw([], 'playwright-report');
  const primaryPath = rp(runDir, 'primaryReport');
  if (!existsSync(primaryPath)) {
    writeFileSync(done, JSON.stringify({ error: 'Playwright produced no JSON report (config or compile error); see ' + rel(logFile) }, null, 2));
    return;
  }
  const failing = flattenReport(readJson(primaryPath)).filter((t) => t.runs.some((r) => ['failed', 'timedOut', 'interrupted'].includes(r.status)));
  if (failing.length) {
    // spec paths in the JSON report are relative to testDir (tests/specs)
    const locations = [...new Set(failing.map((t) => `tests/specs/${t.file}:${t.line}`))];
    console.log(`== re-running ${failing.length} failing test(s) with --repeat-each=${cfg.flakeRepeatEach}`);
    pw([...locations, `--repeat-each=${cfg.flakeRepeatEach}`], 'rerun-1');
  }
  const results = buildResults(runDir);
  const pat = (p) => results.tests.filter((t) => t.outcome_pattern === p).length;
  writeFileSync(done, JSON.stringify({
    results: rel(rp(runDir, 'results')),
    tests: results.tests.length, passed: pat('passed'), failed_every_run: pat('failed_every_run'), mixed: pat('mixed'), skipped: pat('skipped'),
    not_implemented: results.coverage.not_implemented.length, untagged: results.coverage.untagged_tests.length,
  }, null, 2));
}
