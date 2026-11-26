#!/usr/bin/env node
// Build results.json from raw Playwright reporter output. Facts only: statuses,
// rerun counts, observed patterns and artifact paths. No classification.
//   node agents/3-test-runner/build-results.mjs [--run <id>]
import { existsSync } from 'node:fs';
import path from 'node:path';
import { deriveOutcomes, loadRawReports, parseArgs, qaConfig, readJson, readJsonIfExists, rel, resolveRunDir, sha256File, writeJson, isMain, rp } from '../../pipeline/lib/common.mjs';

export function buildResults(runDir) {
  const raw = loadRawReports(runDir);
  if (!raw) throw new Error('playwright-report.json not found; run the suite first');
  const plan = readJson(rp(runDir, 'plan'));
  const state = readJson(rp(runDir, 'state'));
  const notes = readJsonIfExists(rp(runDir, 'runnerNotes')) || { not_implemented: [] };
  const derived = deriveOutcomes(raw.primary, raw.reruns);
  const pick = (atts, name, type) => atts.filter((a) => (a.name === name || (type && a.contentType?.startsWith(type))) && existsSync(a.path)).map((a) => rel(a.path));
  const tests = derived.map((d) => {
    const fails = d.attachments.filter((a) => a.status !== 'passed');
    const allFail = [...fails, ...d.rerunAttachments];
    const trace = pick(allFail, 'trace')[0];
    const t = {
      case_ids: d.case_ids.length ? d.case_ids : ['TC-000-00'],
      spec_file: d.file,
      line: d.line,
      title: d.title,
      first_run: { status: d.first.status, duration_ms: Math.round(d.first.duration), ...(d.first.error ? { error_excerpt: d.first.error.slice(0, 600) } : {}) },
      ...(d.rerun ? { rerun: d.rerun } : {}),
      outcome_pattern: d.pattern,
      artifacts: {
        ...(trace ? { trace } : {}),
        screenshots: pick(allFail, 'screenshot', 'image/'),
        ...(pick(allFail, 'video', 'video/')[0] ? { video: pick(allFail, 'video', 'video/')[0] } : {}),
      },
    };
    return t;
  });
  const automated = plan.cases.filter((c) => c.execution === 'automated');
  const implemented = [...new Set(derived.flatMap((d) => d.case_ids))].sort();
  const report = (p, extra = {}) => ({ json_path: rel(p), sha256: sha256File(p), ...(existsSync(p.replace(/\.json$/, '.junit.xml')) ? { junit_path: rel(p.replace(/\.json$/, '.junit.xml')) } : {}), ...extra });
  const results = {
    schema_version: '1.0',
    run_id: path.basename(runDir),
    generated_by: 'agents/3-test-runner/build-results.mjs',
    generated_at: new Date().toISOString(),
    plan_sha256: sha256File(rp(runDir, 'plan')),
    environment: {
      target: state.target,
      base_url: raw.primary.config?.projects?.[0]?.use?.baseURL || qaConfig().targets?.[state.target]?.baseURL || '',
      playwright_version: raw.primary.config?.version || 'unknown',
      ...(process.env.BENCH_DEFECTS ? { variant: process.env.BENCH_DEFECTS } : {}),
    },
    reports: {
      primary: report(raw.primaryPath),
      reruns: raw.reruns.map((r) => report(r.path, { repeat_each: qaConfig().flakeRepeatEach })),
    },
    tests,
    coverage: {
      automated_cases_in_plan: automated.length,
      implemented_case_ids: implemented,
      not_implemented: (notes.not_implemented || []).filter((n) => !implemented.includes(n.case_id)),
      untagged_tests: derived.filter((d) => !d.case_ids.length).map((d) => `${d.file} :: ${d.title}`),
    },
  };
  writeJson(rp(runDir, 'results'), results);
  return results;
}

if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const r = buildResults(resolveRunDir(args.run));
  console.log(`results.json: ${r.tests.length} tests, ${r.tests.filter((t) => t.outcome_pattern !== 'passed').length} not passing`);
}
