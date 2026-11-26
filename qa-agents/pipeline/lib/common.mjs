// Shared helpers for the QA pipeline scripts and hooks. No dependencies beyond Node.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const RUNS_DIR = path.join(ROOT, 'runs');

/**
 * The layout of one run folder, runs/<run-id>/. Every script, hook and the dashboard use this
 * map, so the layout is defined in one place.
 */
export const RUN_LAYOUT = {
  summary: 'summary.md',                                  // start here: the human-readable result
  // stage 1: Requirements Analyst
  requirementsDir: '1-requirements',
  requirements: '1-requirements/requirements.json',
  requirementsMd: '1-requirements/requirements.md',
  sources: '1-requirements/sources',                      // raw sources, saved site pages, code map
  exploration: '1-requirements/exploration',              // ARIA snapshots, network calls, OpenAPI
  // the human gate
  gateDir: 'gate',
  gateDecision: 'gate/decision.json',                     // your answers, written by the orchestrator
  humanInputs: 'gate/human-inputs.jsonl',                 // what you typed, recorded by a hook
  // stage 2: Test Designer
  designDir: '2-design',
  plan: '2-design/test-plan.json',
  planMd: '2-design/test-plan.md',
  // stage 3: Test Runner
  runDir: '3-run',
  primaryReport: '3-run/playwright-report.json',
  results: '3-run/results.json',
  runnerNotes: '3-run/runner-notes.json',
  artifacts: '3-run/artifacts',                           // traces, screenshots, videos
  // stage 4: Test Analyst
  analysisDir: '4-analysis',
  analysis: '4-analysis/analysis.json',
  bugs: '4-analysis/bugs',
  traceExtracts: '4-analysis/trace-extracts',
  // bookkeeping
  pipelineDir: 'pipeline',
  state: 'pipeline/state.json',
  events: 'pipeline/events.jsonl',                        // every agent action, for the dashboard
  log: 'pipeline/orchestrator-log.md',
  feedback: 'pipeline/feedback',
};
/** Absolute path of a run file: rp(runDir, 'plan') */
export const rp = (runDir, key) => path.join(runDir, RUN_LAYOUT[key]);
/** Repo-relative path of a run file, for messages and agent-facing output. */
export const rr = (runDir, key) => rel(rp(runDir, key));
export const STAGES = ['requirements', 'design', 'run', 'analysis'];
export const STAGE_AGENT = {
  requirements: 'requirements-analyst',
  design: 'test-designer',
  run: 'test-runner',
  analysis: 'test-analyst',
};
export const AGENT_STAGE = Object.fromEntries(Object.entries(STAGE_AGENT).map(([s, a]) => [a, s]));
export const STAGE_ARTIFACT = {
  requirements: RUN_LAYOUT.requirements,
  design: RUN_LAYOUT.plan,
  run: RUN_LAYOUT.results,
  analysis: RUN_LAYOUT.analysis,
};

export function qaConfig() {
  return JSON.parse(readFileSync(path.join(ROOT, 'qa.config.json'), 'utf8'));
}

export function readJson(p) {
  return JSON.parse(readFileSync(p, 'utf8'));
}

export function readJsonIfExists(p) {
  return existsSync(p) ? readJson(p) : null;
}

export function writeJson(p, obj) {
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(obj, null, 2) + '\n');
}

export function sha256File(p) {
  return createHash('sha256').update(readFileSync(p)).digest('hex');
}

/** Resolve the run directory from --run, QA_RUN_DIR, or runs/CURRENT. */
export function resolveRunDir(explicit) {
  const pick = explicit || process.env.QA_RUN_DIR || currentRunId();
  if (!pick) return null;
  const abs = path.isAbsolute(pick) ? pick : pick.includes('/') ? path.join(ROOT, pick) : path.join(RUNS_DIR, pick);
  return abs;
}

export function currentRunId() {
  const p = path.join(RUNS_DIR, 'CURRENT');
  return existsSync(p) ? readFileSync(p, 'utf8').trim() : null;
}

export function rel(p) {
  return path.relative(ROOT, p).split(path.sep).join('/');
}

/** Resolve a path written by an agent: absolute, repo-relative, or run-dir-relative. */
export function resolveArtifactPath(p, runDir) {
  if (!p) return null;
  let s = String(p).replace(/^file:\/\//, '').replace(/#.*$/, '');
  if (path.isAbsolute(s)) return s;
  const fromRoot = path.join(ROOT, s);
  if (existsSync(fromRoot)) return fromRoot;
  if (runDir) {
    const fromRun = path.join(runDir, s);
    if (existsSync(fromRun)) return fromRun;
  }
  return fromRoot;
}

/** Text normalisation used for verbatim-quote checks. */
export function norm(s) {
  return String(s ?? '')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');
      if (v !== undefined) out[k] = v;
      else if (argv[i + 1] && !argv[i + 1].startsWith('--')) out[k] = argv[++i];
      else out[k] = true;
    } else out._.push(a);
  }
  return out;
}

export function riskDepth(score, thresholds = qaConfig().riskThresholds) {
  if (score >= thresholds.high) return 'high';
  if (score >= thresholds.medium) return 'medium';
  return 'low';
}

// ---------- raw Playwright JSON report parsing ----------

const CASE_RE = /TC-\d{3}-\d{2}/g;

export function caseIdsFrom(tags = [], title = '') {
  const ids = new Set();
  for (const t of tags) for (const m of String(t).matchAll(CASE_RE)) ids.add(m[0]);
  for (const m of String(title).matchAll(CASE_RE)) ids.add(m[0]);
  return [...ids].sort();
}

/** Flatten a raw Playwright JSON report into one record per spec (test definition). */
export function flattenReport(report) {
  const out = [];
  const walk = (suite, parents) => {
    const titles = suite.title && !suite.title.endsWith('.ts') && !suite.title.endsWith('.js') ? [...parents, suite.title] : parents;
    for (const spec of suite.specs || []) {
      const file = (spec.file || suite.file || '').split(path.sep).join('/');
      const title = [...titles, spec.title].join(' > ');
      const runs = [];
      const attachments = [];
      for (const t of spec.tests || []) {
        for (const r of t.results || []) {
          runs.push({ status: r.status, duration: r.duration ?? 0, error: firstError(r) });
          for (const a of r.attachments || []) if (a.path) attachments.push({ name: a.name, path: a.path, contentType: a.contentType, status: r.status });
        }
        if (!(t.results || []).length && t.status === 'skipped') runs.push({ status: 'skipped', duration: 0, error: null });
      }
      out.push({ key: `${file}::${title}`, file, title, line: spec.line, tags: spec.tags || [], case_ids: caseIdsFrom(spec.tags, spec.title), runs, attachments });
    }
    for (const s of suite.suites || []) walk(s, titles);
  };
  for (const s of report.suites || []) walk(s, []);
  return out;
}

function firstError(r) {
  const e = r.error || (r.errors && r.errors[0]);
  if (!e) return null;
  return stripAnsi(e.message || e.value || String(e)).slice(0, 1200);
}

export function stripAnsi(s) {
  return String(s).replace(/\u001b\[[0-9;]*m/g, '');
}

const FAIL = new Set(['failed', 'timedOut', 'interrupted']);

/**
 * Derive per-test facts from the primary report plus rerun reports.
 * This is the single source of truth used by build-results (runner side),
 * the validator, and raw-index (analyst side).
 */
export function deriveOutcomes(primary, reruns = []) {
  const base = flattenReport(primary);
  const rerunMap = new Map();
  for (const rr of reruns) {
    for (const t of flattenReport(rr.report)) {
      const cur = rerunMap.get(t.key) || { repeat_each: 0, passed: 0, failed: 0, attachments: [] };
      for (const run of t.runs) {
        if (run.status === 'skipped') continue;
        cur.repeat_each += 1;
        if (run.status === 'passed') cur.passed += 1;
        else if (FAIL.has(run.status)) cur.failed += 1;
      }
      cur.attachments.push(...t.attachments);
      rerunMap.set(t.key, cur);
    }
  }
  return base.map((t) => {
    const first = t.runs[0] || { status: 'skipped', duration: 0, error: null };
    const rerun = rerunMap.get(t.key);
    let pattern;
    if (first.status === 'skipped') pattern = 'skipped';
    else if (first.status === 'passed') pattern = 'passed';
    else if (!rerun || rerun.repeat_each === 0) pattern = 'failed_not_rerun';
    else if (rerun.passed === 0) pattern = 'failed_every_run';
    else pattern = 'mixed';
    return { ...t, first, rerun: rerun ? { repeat_each: rerun.repeat_each, passed: rerun.passed, failed: rerun.failed } : undefined, rerunAttachments: rerun?.attachments || [], pattern };
  });
}

export function loadRawReports(runDir) {
  const primaryPath = rp(runDir, 'primaryReport');
  if (!existsSync(primaryPath)) return null;
  const stage = rp(runDir, 'runDir');
  const reruns = readdirSync(stage).filter((f) => /^rerun-\d+\.json$/.test(f)).sort().map((f) => ({ path: path.join(stage, f), report: readJson(path.join(stage, f)) }));
  return { primaryPath, primary: readJson(primaryPath), reruns };
}

export function listFiles(dir, pred = () => true) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir)) {
    const p = path.join(dir, e);
    if (statSync(p).isDirectory()) out.push(...listFiles(p, pred));
    else if (pred(p)) out.push(p);
  }
  return out;
}

/**
 * Which issues must stop the pipeline for a human. Not left to the analyst's judgment:
 * an issue blocks when the analyst says so, when it is a contradiction between sources,
 * or when it is an ambiguity / missing information on a high-risk requirement.
 */
export function gateBlocking(reqDoc, thresholds = qaConfig().riskThresholds) {
  const risk = new Map(reqDoc.requirements.map((r) => [r.id, r.risk.score]));
  return reqDoc.issues.filter((i) => i.blocking || i.type === 'contradiction' || i.type === 'confirmation'
    || (['ambiguity', 'missing_information'].includes(i.type) && i.requirement_ids.some((id) => (risk.get(id) || 0) >= thresholds.high)));
}

/** True when the calling module was run directly (`node scripts/x.mjs`). Works on Windows too. */
export function isMain(moduleUrl) {
  if (!process.argv[1]) return false;
  try { return path.resolve(fileURLToPath(moduleUrl)).toLowerCase() === path.resolve(process.argv[1]).toLowerCase(); } catch { return false; }
}

/**
 * Hint sources show what the product does or claims, not what it should do: the running app,
 * the site's own published pages, and code. A criterion backed only by them is a guess until a
 * human confirms it.
 */
export const HINT_SOURCE_KINDS = new Set(['app_exploration', 'site_content', 'code']);
