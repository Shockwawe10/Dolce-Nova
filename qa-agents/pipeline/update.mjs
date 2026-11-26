#!/usr/bin/env node
// Update this kit from its source repository without touching what belongs to your project.
//   npm run update-kit                       latest from the repository in package.json
//   node pipeline/update.mjs --from <git url or local folder> [--ref main] [--dry-run]
// Replaced: the kit's own files (.claude/, agents/, pipeline/, dashboard/, playwright.config.ts,
//   tsconfig.json, package.json, README.md, tests/support/fixtures.ts).
// Never touched: qa.config.json, requirements/, tests/specs, tests/pages, tests/data, runs/,
//   node_modules/. Run `npm install` afterwards if package.json changed.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, parseArgs } from './lib/common.mjs';

const KIT_OWNED = ['.claude', 'agents', 'pipeline', 'dashboard', 'playwright.config.ts', 'tsconfig.json', 'package.json', 'README.md', '.gitignore', 'tests/support/fixtures.ts'];

const args = parseArgs(process.argv.slice(2));
const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const from = args.from || pkg.repository?.url?.replace(/^git\+/, '');
if (!from) { console.error('No source: pass --from <git url or folder>, or set "repository" in package.json'); process.exit(1); }

let src = from;
let tmp = null;
if (!existsSync(from)) {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'qa-kit-'));
  const r = spawnSync('git', ['clone', '--depth', '1', ...(args.ref ? ['--branch', args.ref] : []), from, tmp], { stdio: 'inherit', windowsHide: true });
  if (r.status !== 0) { rmSync(tmp, { recursive: true, force: true }); console.error(`could not clone ${from}`); process.exit(1); }
  src = tmp;
}
if (!existsSync(path.join(src, 'pipeline', 'state.mjs'))) { console.error(`${from} does not look like the QA agents kit`); process.exit(1); }

const changed = [];
for (const p of KIT_OWNED) {
  if (!existsSync(path.join(src, p))) continue;
  changed.push(p);
  if (args['dry-run']) continue;
  if (p === 'pipeline' || p === 'agents' || p === 'dashboard' || p === '.claude') rmSync(path.join(ROOT, p), { recursive: true, force: true });
  cpSync(path.join(src, p), path.join(ROOT, p), { recursive: true });
}
if (tmp) rmSync(tmp, { recursive: true, force: true });
console.log(JSON.stringify({ from, [args['dry-run'] ? 'would_update' : 'updated']: changed, kept: ['qa.config.json', 'requirements/', 'tests/specs', 'tests/pages', 'tests/data', 'runs/'], next: 'npm install (if package.json changed)' }, null, 2));
