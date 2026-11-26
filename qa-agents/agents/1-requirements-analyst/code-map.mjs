#!/usr/bin/env node
// A map of the project's code for the Requirements Analyst. Code is a hint, never an oracle:
// it shows what exists to test (routes, templates, endpoints, roles), the test IDs already in
// the markup, validation-like constants worth asking a human about, and which files change
// most often (risk). Secret files and dependency folders are skipped.
//   node agents/1-requirements-analyst/code-map.mjs [--run <id>]
// Writes <run>/sources/code-map.json and prints a summary.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, isMain, parseArgs, qaConfig, readJson, rel, resolveRunDir, rp } from '../../pipeline/lib/common.mjs';

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt', '.svelte-kit', '.astro', '.cache', 'coverage',
  'vendor', '.venv', 'venv', '__pycache__', '.shopify', 'runs', 'test-results', 'playwright-report', '.turbo', '.vercel', '.idea', '.vscode']);
const CODE_EXT = /\.(m?[jt]sx?|vue|svelte|astro|liquid|html?|py|rb|php|erb|twig|hbs|ejs|json)$/i;
export const SECRET_FILE = /(^|[\\/])(\.env(\..*)?|.*\.pem|.*\.key|id_[rd]sa.*|\.npmrc|\.pypirc|credentials.*|secrets?\.(json|ya?ml|toml))$/i;

export function buildCodeMap(codeDir, { kitDir = ROOT } = {}) {
  const files = [];
  const walk = (dir, depth) => {
    let entries = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name) || path.resolve(p) === path.resolve(kitDir) || depth > 8) continue;
        walk(p, depth + 1);
      } else if (CODE_EXT.test(e.name) && !SECRET_FILE.test(e.name) && !/(\.min\.|package-lock|yarn\.lock|pnpm-lock)/.test(e.name)) {
        const size = statSync(p).size;
        if (size < 300_000) files.push({ abs: p, rel: path.relative(codeDir, p).split(path.sep).join('/'), size });
      }
    }
  };
  walk(codeDir, 0);

  const routes = new Map();
  const addRoute = (route, from, how) => { if (!routes.has(route)) routes.set(route, { route, from, how }); };
  const testIds = new Map();
  const hints = [];
  const RX = {
    server: /\b(?:app|router|server|fastify)\.(get|post|put|patch|delete|all)\(\s*['"`]([^'"`]+)['"`]/g,
    reactRouter: /<Route[^>]*\bpath=["'{`]+([^"'`}]+)/g,
    routeObject: /\bpath:\s*['"`](\/[^'"`]*)['"`]/g,
    django: /\b(?:re_)?path\(\s*r?['"]([^'"]*)['"]/g,
    pathCheck: /\b(?:pathname|path|url)\s*===?\s*['"`](\/[^'"`\s]*)['"`]/g,
    testId: /data-(testid|test-id|test|cy|qa)=["'{`]+([^"'`}]+)/g,
    hint: /\b(maxLength|minLength|maxlength|minlength|min|max|pattern|required|step|limit|threshold|MAX_[A-Z_]+|MIN_[A-Z_]+|[A-Z_]*(LIMIT|THRESHOLD|RATE|FEE|PRICE|TAX|DISCOUNT)[A-Z_]*)\b\s*[:=]\s*["'{]?\s*[\d/^]/g,
  };
  for (const f of files) {
    const r = f.rel;
    // file-system routes
    let m;
    if ((m = /^(?:src\/)?app\/(.*?)\/?page\.(?:[jt]sx?|mdx)$/.exec(r))) addRoute('/' + m[1].replace(/\([^)]*\)\/?/g, '').replace(/\/$/, ''), r, 'Next.js app router');
    else if ((m = /^(?:src\/)?pages\/(.*?)\.(?:[jt]sx?|vue|astro|md)$/.exec(r)) && !/^(_app|_document|_error|api\/)/.test(m[1])) addRoute('/' + m[1].replace(/(^|\/)index$/, '').replace(/\[([^\]]+)\]/g, ':$1'), r, 'file-based page');
    else if ((m = /^templates\/(?:customers\/)?(.+?)\.(json|liquid)$/.exec(r))) addRoute(`template: ${m[1]}`, r, 'Shopify template');
    else if (/\.html?$/.test(r) && !/^(node_modules|assets)\//.test(r)) addRoute('/' + r.replace(/(^|\/)index\.html?$/, '$1').replace(/\/$/, ''), r, 'static page');
    if (!/\.(m?[jt]sx?|vue|svelte|astro|liquid|html?|py|rb|php|erb|twig|hbs|ejs)$/i.test(r)) continue;
    const text = readFileSync(f.abs, 'utf8');
    for (const x of text.matchAll(RX.server)) addRoute(`${x[1].toUpperCase()} ${x[2]}`, r, 'server route');
    for (const x of text.matchAll(RX.reactRouter)) addRoute(x[1], r, 'client route');
    if (/router|routes/i.test(r)) for (const x of text.matchAll(RX.routeObject)) addRoute(x[1], r, 'client route');
    if (/urls\.py$/.test(r)) for (const x of text.matchAll(RX.django)) addRoute('/' + x[1], r, 'Django URL');
    for (const x of text.matchAll(RX.pathCheck)) addRoute(x[1], r, 'path check in code');
    for (const x of text.matchAll(RX.testId)) if (!testIds.has(x[2]) && testIds.size < 300) testIds.set(x[2], { id: x[2], attribute: `data-${x[1]}`, file: r });
    if (hints.length < 120) {
      const lines = text.split('\n');
      lines.forEach((line, i) => {
        if (hints.length >= 120 || line.length > 300) return;
        RX.hint.lastIndex = 0;
        if (RX.hint.test(line)) hints.push({ file: r, line: i + 1, text: line.trim().slice(0, 200) });
      });
    }
  }

  // change frequency from git: files changed often are riskier
  let churn = null;
  const git = spawnSync('git', ['-C', codeDir, 'log', '--since=180.days', '--name-only', '--pretty=format:'], { encoding: 'utf8', windowsHide: true });
  if (git.status === 0) {
    const counts = new Map();
    for (const f of git.stdout.split('\n').map((s) => s.trim()).filter(Boolean)) counts.set(f, (counts.get(f) || 0) + 1);
    churn = [...counts].filter(([f]) => !SECRET_FILE.test(f)).sort((a, b) => b[1] - a[1]).slice(0, 30).map(([file, commits]) => ({ file, commits_last_180_days: commits }));
  }

  return {
    code_dir: path.relative(kitDir, codeDir).split(path.sep).join('/') || '.',
    note: 'Code is a hint: it shows what exists and what the developers did, not what is correct. A criterion based only on code needs a "confirmation" issue for the human.',
    files: files.length,
    routes: [...routes.values()].slice(0, 300),
    test_ids: [...testIds.values()],
    validation_hints: hints,
    churn,
    file_list: files.slice(0, 500).map((f) => f.rel),
  };
}

if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const runDir = resolveRunDir(args.run);
  const state = readJson(rp(runDir, 'state'));
  const target = qaConfig().targets[state.target];
  if (!target.code?.dir) {
    console.log(JSON.stringify({ available: false, note: 'no project code next to the kit for this target (link-only). Work from documents, the baseline and the live site.' }, null, 2));
    process.exit(0);
  }
  const codeDir = path.resolve(ROOT, target.code.dir);
  if (!existsSync(codeDir)) { console.error(`code dir ${target.code.dir} not found`); process.exit(1); }
  const map = buildCodeMap(codeDir);
  const out = path.join(rp(runDir, 'sources'), 'code-map.json');
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(map, null, 2));
  console.log(JSON.stringify({ written: rel(out), code_dir: map.code_dir, files: map.files, routes: map.routes.length, test_ids: map.test_ids.length,
    validation_hints: map.validation_hints.length, churn: map.churn ? map.churn.slice(0, 10) : 'no git history', routes_sample: map.routes.slice(0, 25) }, null, 2));
}
