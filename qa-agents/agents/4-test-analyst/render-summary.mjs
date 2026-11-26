#!/usr/bin/env node
// Render <run>/summary.md from analysis.json (+ requirements and plan).
// The analyst puts its judgment in analysis.json (verdict, classifications, findings);
// this script turns it into the human-readable report, so the two can never disagree.
//   node agents/4-test-analyst/render-summary.mjs --run <id>
import { writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { parseArgs, readJson, rel, resolveRunDir, rp } from '../../pipeline/lib/common.mjs';

const args = parseArgs(process.argv.slice(2));
const runDir = resolveRunDir(args.run);
const an = readJson(rp(runDir, 'analysis'));
const reqs = readJson(rp(runDir, 'requirements'));
const plan = readJson(rp(runDir, 'plan'));
const reqTitle = new Map(reqs.requirements.map((r) => [r.id, r.title]));
const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const s = an.summary;
const bugs = an.findings.filter((f) => f.classification === 'product_bug');
const sevOrder = { critical: 0, major: 1, minor: 2, trivial: 3 };
bugs.sort((a, b) => (sevOrder[a.bug_report?.severity] ?? 9) - (sevOrder[b.bug_report?.severity] ?? 9));
const routed = an.findings.filter((f) => f.route_to !== 'human');
const automated = plan.cases.filter((c) => c.execution === 'automated').length;

const lines = [
  `# Test summary: ${an.run_id}`,
  '',
  an.verdict ? `**Verdict:** ${an.verdict}` : '**Verdict:** (not provided)',
  '',
  `${s.tests_total} tests run (${automated} automated cases planned), ${s.passed} passed, ${s.failed} failed.`,
  '',
  '| Classification | Failing tests |',
  '|---|---|',
  ...['product_bug', 'test_bug', 'flaky_test', 'environment_problem', 'requirement_gap'].map((k) => `| ${k} | ${s.by_classification[k] || 0} |`),
  '',
  `## Product bugs (${bugs.length})`,
  '',
  ...(bugs.length ? ['| ID | Severity | Bug | Requirement | Report |', '|---|---|---|---|---|',
    ...bugs.map((f) => `| ${f.id} | ${f.bug_report?.severity || ''} | ${esc(f.title)} | ${f.requirement_ids.map((id) => `${id} ${esc(reqTitle.get(id) || '')}`).join('; ')} | ${f.bug_report ? rel(path.resolve(runDir, '..', '..', f.bug_report.path)) : ''} |`)] : ['None.']),
  '',
  `## Findings routed back to agents (${routed.length})`,
  '',
  ...(routed.length ? routed.map((f) => `- **${f.id}** ${f.classification} → ${f.route_to}: ${esc(f.title)}. ${esc(f.action)}`) : ['None.']),
  '',
  '## Traceability',
  '',
  '| Requirement | Criterion | Cases | Verdict |',
  '|---|---|---|---|',
  ...an.traceability.map((r) => `| ${r.requirement_id} | ${r.ac_id} | ${r.case_ids.join(', ') || '-'} | ${r.verdict} |`),
  '',
  `## Acceptance criteria without an executed test (${an.unexecuted_acceptance_criteria.length})`,
  '',
  an.unexecuted_acceptance_criteria.length ? an.unexecuted_acceptance_criteria.join(', ') : 'None.',
  '',
  '## Stability',
  '',
  `${an.failures.filter((f) => f.observed_pattern === 'mixed').length} failing test(s) were intermittent across reruns; ${an.failures.filter((f) => f.observed_pattern === 'failed_every_run').length} failed on every run.`,
  '',
  `Raw inputs: ${an.raw_inputs_read.join(', ')}`,
];
const out = rp(runDir, 'summary');
writeFileSync(out, lines.join('\n') + '\n');
console.log(`wrote ${rel(out)}${existsSync(out) ? '' : ' (failed)'}`);
