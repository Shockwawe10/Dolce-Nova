#!/usr/bin/env node
// Validate one stage handoff: JSON Schema + cross-artifact semantic checks.
//   node pipeline/validate.mjs <requirements|design|run|analysis|gate> [--run <id|dir>] [--json]
// Exit 0 = valid, 1 = invalid, 2 = usage error.
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  ROOT, STAGE_ARTIFACT, deriveOutcomes, gateBlocking, HINT_SOURCE_KINDS, rp, loadRawReports, norm, parseArgs, qaConfig, readJson,
  readJsonIfExists, rel, resolveArtifactPath, resolveRunDir, riskDepth, sha256File, isMain,
} from './lib/common.mjs';

// each agent's handoff contract lives in its own folder
const SCHEMA = {
  requirements: 'agents/1-requirements-analyst/requirements.schema.json',
  design: 'agents/2-test-designer/test-plan.schema.json',
  run: 'agents/3-test-runner/results.schema.json',
  analysis: 'agents/4-test-analyst/analysis.schema.json',
};

const ROUTES = {
  product_bug: ['human'],
  requirement_gap: ['requirements-analyst'],
  test_bug: ['test-designer', 'test-runner'],
  flaky_test: ['test-runner'],
  environment_problem: ['human', 'orchestrator'],
};

export function validateStage(stage, runDir) {
  const errors = [];
  const warnings = [];
  const err = (m) => errors.push(m);
  const warn = (m) => warnings.push(m);

  if (stage === 'gate') {
    gateCheck(runDir, err);
    return { ok: errors.length === 0, errors, warnings };
  }
  const file = path.join(runDir, STAGE_ARTIFACT[stage]);
  if (!existsSync(file)) return { ok: false, errors: [`${rel(file)} does not exist`], warnings };
  let doc;
  try { doc = readJson(file); } catch (e) { return { ok: false, errors: [`${rel(file)} is not valid JSON: ${e.message}`], warnings }; }

  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  const schema = readJson(path.join(ROOT, SCHEMA[stage]));
  const validate = ajv.compile(schema);
  if (!validate(doc)) {
    for (const e of validate.errors) err(`schema: ${e.instancePath || '/'} ${e.message}${e.params?.additionalProperty ? ` (${e.params.additionalProperty})` : ''}${e.params?.allowedValues ? ` ${JSON.stringify(e.params.allowedValues)}` : ''}`);
    return { ok: false, errors, warnings }; // semantic checks assume schema shape
  }
  const runId = path.basename(runDir);
  if (doc.run_id !== runId) err(`run_id "${doc.run_id}" does not match run directory "${runId}"`);

  if (stage === 'requirements') checkRequirements(doc, runDir, err, warn);
  if (stage === 'design') checkPlan(doc, runDir, err, warn);
  if (stage === 'run') checkResults(doc, runDir, err, warn);
  if (stage === 'analysis') checkAnalysis(doc, runDir, err, warn);
  return { ok: errors.length === 0, errors, warnings };
}

// ---------------------------------------------------------------- requirements
function checkRequirements(doc, runDir, err, warn) {
  const srcIds = new Set(doc.sources.map((s) => s.id));
  dupes(doc.sources.map((s) => s.id), 'source id', err);
  dupes(doc.requirements.map((r) => r.id), 'requirement id', err);
  dupes(doc.requirements.flatMap((r) => r.acceptance_criteria.map((a) => a.id)), 'acceptance criterion id', err);
  dupes(doc.issues.map((i) => i.id), 'issue id', err);
  const reqIds = new Set(doc.requirements.map((r) => r.id));
  const srcKind = new Map(doc.sources.map((s) => [s.id, s.kind]));
  const checkRefs = (refs, where) => refs.forEach((r) => { if (!srcIds.has(r.split('#')[0])) err(`${where}: source_ref ${r} names an unknown source`); });

  if (!doc.sources.some((s) => s.kind === 'app_exploration')) err('sources: no app_exploration source; the running app must be explored');
  if (doc.exploration.pages.length === 0) err('exploration.pages is empty; explore the running app before writing requirements');
  for (const p of doc.exploration.pages) {
    if (!existsSync(resolveArtifactPath(p.aria_snapshot_path, runDir))) err(`exploration: aria snapshot ${p.aria_snapshot_path} not found`);
  }
  if (doc.exploration.report_path && !existsSync(resolveArtifactPath(doc.exploration.report_path, runDir))) err(`exploration.report_path ${doc.exploration.report_path} not found`);
  if (doc.exploration.openapi.found && doc.exploration.openapi.path && !existsSync(resolveArtifactPath(doc.exploration.openapi.path, runDir))) err('exploration.openapi.path not found');

  const rawSources = doc.sources.filter((s) => s.path && existsSync(resolveArtifactPath(s.path, runDir))).map((s) => ({ id: s.id, text: flattenSourceText(resolveArtifactPath(s.path, runDir)) }));

  for (const r of doc.requirements) {
    checkRefs(r.source_refs, r.id);
    if (r.risk.score !== r.risk.impact * r.risk.likelihood) err(`${r.id}: risk.score ${r.risk.score} != impact ${r.risk.impact} x likelihood ${r.risk.likelihood}`);
    if (r.testable && r.acceptance_criteria.length === 0) err(`${r.id}: testable requirement has no acceptance criteria`);
    if (!r.testable && !doc.issues.some((i) => i.type === 'untestable' && i.requirement_ids.includes(r.id))) err(`${r.id}: marked untestable but no "untestable" issue references it`);
    for (const ac of r.acceptance_criteria) {
      if (!ac.id.startsWith(r.id + '-')) err(`${ac.id}: AC id must start with its requirement id ${r.id}`);
      checkRefs(ac.source_refs, ac.id);
      if (ac.resolved_by_issue && !doc.issues.some((i) => i.id === ac.resolved_by_issue)) err(`${ac.id}: resolved_by_issue ${ac.resolved_by_issue} unknown`);
      // Code, the live app and the site's own pages show what the product does or claims, not
      // what it should do. A criterion that rests only on them must go to a human first.
      const kinds = ac.source_refs.map((x) => srcKind.get(x.split('#')[0]));
      if (kinds.length && kinds.every((k) => HINT_SOURCE_KINDS.has(k))) {
        const issue = doc.issues.find((i) => i.id === ac.resolved_by_issue);
        if (!issue) err(`${ac.id}: rests only on ${[...new Set(kinds)].join('/')} sources; add a "confirmation" issue asking the human whether this is intended, and set resolved_by_issue`);
        else if (!gateBlocking(doc).includes(issue)) err(`${ac.id}: rests only on ${[...new Set(kinds)].join('/')} sources, so its issue ${issue.id} must go to the human (type "confirmation", or blocking: true)`);
        else if (!issue.requirement_ids.includes(r.id)) err(`${ac.id}: issue ${issue.id} must list ${r.id} in requirement_ids`);
      }
    }
    // verbatim statement check against locally saved raw sources (warning: statements may merge sources)
    const refSrc = new Set(r.source_refs.map((x) => x.split('#')[0]));
    const candidates = rawSources.filter((s) => refSrc.has(s.id));
    if (candidates.length && !candidates.some((s) => sentencesFound(r.statement, s.text))) warn(`${r.id}: statement not found verbatim in its referenced raw sources`);
  }
  const decision = readJsonIfExists(rp(runDir, 'gateDecision'));
  for (const i of doc.issues) {
    checkRefs(i.source_refs, i.id);
    i.requirement_ids.forEach((id) => { if (!reqIds.has(id)) err(`${i.id}: unknown requirement ${id}`); });
    if (i.type === 'contradiction' && !i.blocking) err(`${i.id}: contradictions between sources always go to a human; set blocking: true`);
    if (i.status === 'resolved') {
      if (!i.resolution) err(`${i.id}: resolved without a resolution`);
      if (gateBlocking(doc).includes(i)) {
        const ans = decision?.answers?.find((a) => a.issue_id === i.id);
        if (!ans) err(`${i.id}: blocking issue marked resolved but gate/decision.json has no human answer for it`);
      }
    }
  }
}

function flattenSourceText(file) {
  const raw = readFileSync(file, 'utf8');
  if (file.endsWith('.json')) {
    try {
      const strings = [];
      const walk = (v) => { if (typeof v === 'string') strings.push(v); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
      walk(JSON.parse(raw));
      return norm(strings.join('\n'));
    } catch { /* fall through */ }
  }
  return norm(raw);
}

function sentencesFound(statement, text) {
  const parts = norm(statement).split(/(?<=[.!?])\s+/).filter((s) => s.length > 12);
  if (!parts.length) return text.includes(norm(statement));
  const hits = parts.filter((s) => text.includes(s)).length;
  return hits / parts.length >= 0.5;
}

// ---------------------------------------------------------------- design
function checkPlan(plan, runDir, err, warn) {
  const reqFile = rp(runDir, 'requirements');
  if (!existsSync(reqFile)) return err('requirements.json missing; cannot check plan against it');
  if (plan.requirements_sha256 !== sha256File(reqFile)) err('requirements_sha256 does not match current requirements.json (plan is stale)');
  const reqs = readJson(reqFile).requirements;
  const byId = new Map(reqs.map((r) => [r.id, r]));
  const acs = new Map(reqs.flatMap((r) => r.acceptance_criteria.map((a) => [a.id, { ...a, req: r }])));
  const strategy = new Map(plan.strategy.map((s) => [s.requirement_id, s]));
  dupes(plan.cases.map((c) => c.id), 'case id', err);
  dupes(plan.strategy.map((s) => s.requirement_id), 'strategy requirement', err);

  for (const r of reqs.filter((x) => x.testable)) {
    const s = strategy.get(r.id);
    if (!s) { err(`strategy: no entry for testable ${r.id}`); continue; }
    if (s.risk_score !== r.risk.score) err(`strategy ${r.id}: risk_score ${s.risk_score} != requirement risk ${r.risk.score}`);
    const want = riskDepth(r.risk.score);
    if (s.depth !== want) err(`strategy ${r.id}: depth "${s.depth}" but risk ${r.risk.score} requires "${want}"`);
  }
  for (const s of plan.strategy) if (!byId.has(s.requirement_id)) err(`strategy: unknown requirement ${s.requirement_id}`);

  for (const c of plan.cases) {
    const r = byId.get(c.requirement_id);
    if (!r) { err(`${c.id}: unknown requirement ${c.requirement_id}`); continue; }
    if (c.id.slice(3, 6) !== r.id.slice(4)) err(`${c.id}: case id number must match ${r.id} (expected TC-${r.id.slice(4)}-NN)`);
    for (const a of c.ac_ids) if (!acs.has(a) || acs.get(a).req.id !== r.id) err(`${c.id}: ac ${a} does not belong to ${r.id}`);
    const s = strategy.get(r.id);
    if (s && !s.techniques.some((t) => t.technique === c.technique)) err(`${c.id}: technique ${c.technique} is not in the strategy for ${r.id}`);
    // oracle: verbatim quote from the requirement
    const src = c.expected.oracle_source;
    const srcText = src.includes('-AC') ? (acs.get(src) ? [acs.get(src).then] : null) : byId.get(src) ? [byId.get(src).statement, ...byId.get(src).acceptance_criteria.map((a) => a.then)] : null;
    if (!srcText) err(`${c.id}: oracle_source ${src} not found`);
    else if (!srcText.some((t) => norm(t).includes(norm(c.expected.oracle_quote)))) err(`${c.id}: oracle_quote "${c.expected.oracle_quote}" is not a verbatim quote from ${src}`);
    if (src.split('-AC')[0] !== r.id) err(`${c.id}: oracle_source ${src} is not part of ${r.id}`);
    if (c.execution === 'exploratory') {
      if (!c.execution_reason) err(`${c.id}: exploratory case needs execution_reason`);
      if (!c.charter) err(`${c.id}: exploratory case needs a charter`);
    }
  }

  // AC coverage
  const waived = new Set(plan.coverage_exceptions.map((e) => e.ac_id));
  for (const [id, ac] of acs) {
    if (!ac.req.testable) continue;
    if (!plan.cases.some((c) => c.ac_ids.includes(id)) && !waived.has(id)) err(`coverage: ${id} has no test case and no coverage_exception`);
  }
  // depth follows risk
  for (const r of reqs.filter((x) => x.testable)) {
    const depth = riskDepth(r.risk.score);
    const cases = plan.cases.filter((c) => c.requirement_id === r.id);
    const kinds = new Set(cases.map((c) => c.kind));
    if (depth === 'high') {
      if (!kinds.has('negative')) err(`${r.id}: high risk (${r.risk.score}) needs at least one negative case`);
      if (!kinds.has('boundary') && !kinds.has('edge')) err(`${r.id}: high risk (${r.risk.score}) needs at least one boundary or edge case`);
    } else if (depth === 'medium' && cases.length && ![...kinds].some((k) => k !== 'positive')) {
      err(`${r.id}: medium risk (${r.risk.score}) needs at least one non-positive case`);
    }
  }
  const auto = plan.cases.filter((c) => c.execution === 'automated').length;
  if (auto / plan.cases.length < 0.7) warn(`only ${auto}/${plan.cases.length} cases automated; automation is the default`);

  const checklist = resolveArtifactPath(plan.checklist_path, runDir);
  if (!existsSync(checklist)) err(`checklist ${plan.checklist_path} not found`);
  else {
    const text = readFileSync(checklist, 'utf8');
    const missing = plan.cases.filter((c) => !text.includes(c.id)).map((c) => c.id);
    if (missing.length) err(`checklist is missing cases: ${missing.join(', ')}`);
  }
}

// ---------------------------------------------------------------- run
function checkResults(res, runDir, err, warn) {
  const planFile = rp(runDir, 'plan');
  if (!existsSync(planFile)) return err('test-plan.json missing');
  if (res.plan_sha256 !== sha256File(planFile)) err('plan_sha256 does not match current test-plan.json');
  const plan = readJson(planFile);
  const planIds = new Set(plan.cases.map((c) => c.id));
  const raw = loadRawReports(runDir);
  if (!raw) return err('playwright-report.json (raw reporter output) missing');
  const check = (r) => {
    const p = resolveArtifactPath(r.json_path, runDir);
    if (!existsSync(p)) return err(`report ${r.json_path} missing`);
    if (sha256File(p) !== r.sha256) err(`report ${r.json_path} sha256 mismatch: results.json was not built from this file`);
  };
  check(res.reports.primary);
  res.reports.reruns.forEach(check);
  if (res.reports.reruns.length !== raw.reruns.length) err(`results.json lists ${res.reports.reruns.length} rerun reports but ${raw.reruns.length} exist on disk`);

  // results.json must match what the raw reports say
  const derived = deriveOutcomes(raw.primary, raw.reruns);
  const byKey = new Map(derived.map((d) => [`${d.file}::${d.title}`, d]));
  if (derived.length !== res.tests.length) err(`results.json has ${res.tests.length} tests but raw report has ${derived.length}`);
  for (const t of res.tests) {
    const d = byKey.get(`${t.spec_file}::${t.title}`);
    if (!d) { err(`results.json test not in raw report: ${t.spec_file} :: ${t.title}`); continue; }
    if (d.first.status !== t.first_run.status) err(`${t.title}: first_run.status ${t.first_run.status} but raw report says ${d.first.status}`);
    if (d.pattern !== t.outcome_pattern) err(`${t.title}: outcome_pattern ${t.outcome_pattern} but raw reports give ${d.pattern}`);
    for (const id of t.case_ids) if (!planIds.has(id)) err(`${t.title}: tagged with ${id}, which is not in the plan`);
    if (['failed', 'timedOut'].includes(t.first_run.status)) {
      if (!t.rerun) err(`${t.title}: failed but was not re-run with --repeat-each`);
      if (!t.artifacts.trace || !existsSync(resolveArtifactPath(t.artifacts.trace, runDir))) err(`${t.title}: failed but trace is missing`);
    }
  }
  const automated = plan.cases.filter((c) => c.execution === 'automated').map((c) => c.id);
  const implemented = new Set(res.tests.flatMap((t) => t.case_ids));
  const notImpl = new Map(res.coverage.not_implemented.map((n) => [n.case_id, n.reason]));
  for (const id of automated) {
    if (!implemented.has(id) && !notImpl.has(id)) err(`automated case ${id} has no spec and no not_implemented reason`);
  }
  for (const [id, reason] of notImpl) if (!reason || reason.length < 10) err(`not_implemented ${id} needs a real reason`);
  if (res.coverage.untagged_tests.length) err(`tests without a case ID tag: ${res.coverage.untagged_tests.join('; ')}`);
}

// ---------------------------------------------------------------- analysis
function checkAnalysis(an, runDir, err, warn) {
  const planFile = rp(runDir, 'plan');
  const reqFile = rp(runDir, 'requirements');
  const raw = loadRawReports(runDir);
  if (!raw || !existsSync(planFile) || !existsSync(reqFile)) return err('analysis needs requirements.json, test-plan.json and raw reports in the run directory');
  const plan = readJson(planFile);
  const reqs = readJson(reqFile).requirements;
  const derived = deriveOutcomes(raw.primary, raw.reruns);

  // read raw inputs, not the runner summary
  const read = new Set(an.raw_inputs_read.map((p) => rel(resolveArtifactPath(p, runDir))));
  if (!read.has(rel(raw.primaryPath))) err('raw_inputs_read must include playwright-report.json');
  for (const r of raw.reruns) if (!read.has(rel(r.path))) err(`raw_inputs_read must include ${rel(r.path)}`);
  for (const p of an.raw_inputs_read) if (/results\.json$/.test(p)) err('raw_inputs_read lists results.json; the analyst must work from raw reporter output');

  // every failing test classified exactly once
  const failing = derived.filter((d) => ['failed_every_run', 'mixed', 'failed_not_rerun'].includes(d.pattern));
  const seen = new Map();
  for (const f of an.failures) {
    const k = `${f.spec_file}::${f.title}`;
    if (seen.has(k)) err(`failure classified twice: ${f.title}`);
    seen.set(k, f);
    const d = derived.find((x) => `${x.file}::${x.title}` === k);
    if (!d) { err(`failures: ${f.title} not found in raw report`); continue; }
    if (!failing.includes(d)) err(`failures: ${f.title} did not fail (raw pattern ${d.pattern})`);
    if (d && f.observed_pattern !== d.pattern) err(`${f.title}: observed_pattern ${f.observed_pattern} but raw reports give ${d.pattern}`);
    if (!an.findings.some((x) => x.id === f.finding_id)) err(`${f.title}: finding ${f.finding_id} not in findings`);
    else if (an.findings.find((x) => x.id === f.finding_id).classification !== f.classification) err(`${f.title}: classification differs from its finding ${f.finding_id}`);
    if (f.classification === 'flaky_test' && d.pattern === 'failed_every_run') warn(`${f.title}: classified flaky but failed on every run`);
    for (const e of f.evidence) if (e.path && !existsSync(resolveArtifactPath(e.path, runDir))) warn(`${f.title}: evidence path ${e.path} not found`);
  }
  for (const d of failing) if (!seen.has(`${d.file}::${d.title}`)) err(`failing test not classified: ${d.file} :: ${d.title}`);

  dupes(an.findings.map((f) => f.id), 'finding id', err);
  for (const f of an.findings) {
    if (!ROUTES[f.classification].includes(f.route_to)) err(`${f.id}: ${f.classification} must route to ${ROUTES[f.classification].join(' or ')}, not ${f.route_to}`);
    if (f.classification === 'product_bug') {
      if (!f.bug_report) { err(`${f.id}: product bug without bug_report`); continue; }
      if (!existsSync(resolveArtifactPath(f.bug_report.path, runDir))) err(`${f.id}: bug report file ${f.bug_report.path} not found`);
      for (const t of f.bug_report.trace_links) if (!existsSync(resolveArtifactPath(t, runDir))) err(`${f.id}: trace link ${t} does not exist`);
    }
  }

  // traceability: recompute and compare
  const status = new Map(); // case id -> list of patterns
  for (const d of derived) for (const id of d.case_ids) status.set(id, [...(status.get(id) || []), d.pattern]);
  const waived = new Set(plan.coverage_exceptions.map((e) => e.ac_id));
  const rows = new Map(an.traceability.map((r) => [r.ac_id, r]));
  const expectedUnexecuted = [];
  for (const r of reqs) {
    for (const ac of r.acceptance_criteria) {
      const row = rows.get(ac.id);
      const cases = plan.cases.filter((c) => c.ac_ids.includes(ac.id));
      const want = expectedVerdict(cases, status, waived.has(ac.id));
      if (['not_executed', 'exploratory_only', 'waived'].includes(want)) expectedUnexecuted.push(ac.id);
      if (!row) { err(`traceability: no row for ${ac.id}`); continue; }
      const wantCases = cases.map((c) => c.id).sort().join(',');
      if ([...row.case_ids].sort().join(',') !== wantCases) err(`traceability ${ac.id}: case_ids [${row.case_ids}] but plan has [${wantCases}]`);
      if (row.verdict !== want) err(`traceability ${ac.id}: verdict ${row.verdict} but raw results give ${want}`);
    }
  }
  const gotUnexec = [...an.unexecuted_acceptance_criteria].sort().join(',');
  if (gotUnexec !== expectedUnexecuted.sort().join(',')) err(`unexecuted_acceptance_criteria [${gotUnexec}] should be [${expectedUnexecuted.join(',')}]`);

  // summary counts
  const executed = derived.filter((d) => d.pattern !== 'skipped');
  const s = an.summary;
  if (s.tests_total !== derived.length) err(`summary.tests_total ${s.tests_total} != ${derived.length}`);
  if (s.passed !== executed.filter((d) => d.pattern === 'passed').length) err('summary.passed does not match raw report');
  if (s.failed !== failing.length) err('summary.failed does not match raw report');
  const byClass = {};
  for (const f of an.failures) byClass[f.classification] = (byClass[f.classification] || 0) + 1;
  for (const k of Object.keys({ ...byClass, ...s.by_classification })) if ((byClass[k] || 0) !== (s.by_classification[k] || 0)) err(`summary.by_classification.${k} does not match failures`);
  if (!existsSync(resolveArtifactPath(an.summary_report_path, runDir))) err(`summary report ${an.summary_report_path} not found`);
}

function expectedVerdict(cases, status, waived) {
  if (!cases.length) return waived ? 'waived' : 'not_executed';
  const auto = cases.filter((c) => c.execution === 'automated');
  if (!auto.length) return 'exploratory_only';
  const pats = auto.flatMap((c) => status.get(c.id) || []).filter((p) => p !== 'skipped');
  if (!pats.length) return 'not_executed';
  if (pats.some((p) => p === 'failed_every_run' || p === 'failed_not_rerun')) return 'failed';
  if (pats.some((p) => p === 'mixed')) return 'mixed';
  return 'passed';
}

// ---------------------------------------------------------------- gate
export function gateCheck(runDir, err) {
  const reqFile = rp(runDir, 'requirements');
  if (!existsSync(reqFile)) return err('requirements.json missing');
  const doc = readJson(reqFile);
  const blocking = gateBlocking(doc);
  const decision = readJsonIfExists(rp(runDir, 'gateDecision'));
  // Answers must trace back to something a human actually typed: the hooks append
  // every user prompt and every AskUserQuestion answer to human-inputs.jsonl,
  // and no agent (or the orchestrator) may write that file.
  const humanLog = existsSync(rp(runDir, 'humanInputs')) ? norm(readFileSync(rp(runDir, 'humanInputs'), 'utf8').replace(/\\n/g, ' ').replace(/\\"/g, '"')).toLowerCase() : '';
  for (const i of blocking) {
    const ans = decision?.answers?.find((a) => a.issue_id === i.id);
    if (!ans) { err(`blocking ${i.id} has no human answer: ${i.question}`); continue; }
    if (decision.decided_by !== 'human') err('gate/decision.json must be decided_by "human"');
    if (!humanLog.includes(norm(ans.answer).toLowerCase())) err(`blocking ${i.id}: answer is not found in human-inputs.jsonl (no human input contains it); ask the human instead of inventing an answer`);
    if (i.status !== 'resolved') err(`blocking ${i.id} answered but requirements.json not updated (status ${i.status})`);
    else if (!norm(i.resolution).toLowerCase().includes(norm(ans.answer).toLowerCase().slice(0, 40))) err(`blocking ${i.id}: resolution does not restate the human answer`);
  }
  if (blocking.length && decision && decision.proceed !== true) err('gate/decision.json has proceed != true');
}

function dupes(list, what, err) {
  const seen = new Set();
  for (const x of list) { if (seen.has(x)) err(`duplicate ${what}: ${x}`); seen.add(x); }
}

// ---------------------------------------------------------------- CLI
if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const stage = args._[0];
  if (stage === 'hash') {
    // node pipeline/validate.mjs hash requirements|design  -> sha256 for *_sha256 fields
    const runDir = resolveRunDir(args.run);
    const f = path.join(runDir, STAGE_ARTIFACT[args._[1]] || args._[1]);
    console.log(sha256File(f));
    process.exit(0);
  }
  if (!['requirements', 'design', 'run', 'analysis', 'gate'].includes(stage)) {
    console.error('usage: node pipeline/validate.mjs <requirements|design|run|analysis|gate> [--run <id|dir>] [--json]');
    process.exit(2);
  }
  const runDir = resolveRunDir(args.run);
  if (!runDir || !existsSync(runDir)) { console.error('No run directory (use --run or set runs/CURRENT)'); process.exit(2); }
  const res = validateStage(stage, runDir);
  if (args.json) console.log(JSON.stringify({ stage, run: path.basename(runDir), ...res }, null, 2));
  else {
    for (const w of res.warnings) console.log(`WARN  ${w}`);
    for (const e of res.errors) console.log(`ERROR ${e}`);
    console.log(res.ok ? `OK    ${stage} handoff is valid (${path.basename(runDir)})` : `FAIL  ${stage}: ${res.errors.length} error(s)`);
  }
  process.exit(res.ok ? 0 : 1);
}
