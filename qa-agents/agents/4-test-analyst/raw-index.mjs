#!/usr/bin/env node
// For the Test Analyst: index the RAW Playwright reports (not results.json).
//   node agents/4-test-analyst/raw-index.mjs [--run <id>]            per-test outcomes from raw reports + artifact paths
//   node agents/4-test-analyst/raw-index.mjs --matrix [--run <id>]   requirement -> AC -> case -> spec -> outcome rows
// Everything printed is derived mechanically from playwright-report.json, rerun-*.json,
// test-plan.json and requirements.json. Classification is the analyst's job.
import path from 'node:path';
import { deriveOutcomes, loadRawReports, parseArgs, readJson, rel, resolveRunDir, rp } from '../../pipeline/lib/common.mjs';

const args = parseArgs(process.argv.slice(2));
const runDir = resolveRunDir(args.run);
const raw = loadRawReports(runDir);
if (!raw) { console.error('no playwright-report.json in run'); process.exit(1); }
const derived = deriveOutcomes(raw.primary, raw.reruns);

if (args.matrix) {
  const plan = readJson(rp(runDir, 'plan'));
  const reqs = readJson(rp(runDir, 'requirements')).requirements;
  const byCase = new Map();
  for (const d of derived) for (const id of d.case_ids) byCase.set(id, [...(byCase.get(id) || []), d]);
  const rows = [];
  for (const r of reqs) for (const ac of r.acceptance_criteria) {
    const cases = plan.cases.filter((c) => c.ac_ids.includes(ac.id));
    rows.push({
      requirement_id: r.id, ac_id: ac.id,
      cases: cases.map((c) => ({ case_id: c.id, execution: c.execution, tests: (byCase.get(c.id) || []).map((d) => ({ spec: d.file, title: d.title, pattern: d.pattern })) })),
      waived: plan.coverage_exceptions.some((e) => e.ac_id === ac.id),
    });
  }
  console.log(JSON.stringify({ raw_inputs: [rel(raw.primaryPath), ...raw.reruns.map((r) => rel(r.path))], rows }, null, 2));
} else {
  const out = derived.map((d) => ({
    spec_file: d.file, title: d.title, line: d.line, case_ids: d.case_ids, pattern: d.pattern,
    first_status: d.first.status, rerun: d.rerun, error: d.first.error?.slice(0, 900),
    artifacts: [...d.attachments, ...d.rerunAttachments].filter((a) => a.status !== 'passed').map((a) => ({ name: a.name, path: rel(a.path) })),
  }));
  const summary = { total: out.length, passed: out.filter((t) => t.pattern === 'passed').length, not_passing: out.filter((t) => !['passed', 'skipped'].includes(t.pattern)).length };
  console.log(JSON.stringify({ raw_inputs: [rel(raw.primaryPath), ...raw.reruns.map((r) => rel(r.path))], summary, tests: args.all ? out : out.filter((t) => t.pattern !== 'passed') }, null, 2));
}
