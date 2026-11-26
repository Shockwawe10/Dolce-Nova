// Tests for the handoff validator, the state machine and the guard hook.
// They build a synthetic run in runs/ and tamper with it to prove that each
// rule actually rejects bad handoffs. Run: npm run test:validator
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { ROOT, sha256File, writeJson, readJson } from '../lib/common.mjs';
import { validateStage } from '../validate.mjs';
import { nextAction, recordLaunch } from '../state.mjs';
import { buildResults } from '../../agents/3-test-runner/build-results.mjs';

const RUN_ID = 'zz-unit-test-run';
const RUN = path.join(ROOT, 'runs', RUN_ID);
let prevCurrent = null;
const P = (f) => path.join(RUN, f);
const clone = (o) => JSON.parse(JSON.stringify(o));

const requirements = () => ({
  schema_version: '1.0', run_id: RUN_ID, generated_at: '2026-10-20T10:00:00Z', target: 'bench',
  sources: [
    { id: 'SRC-1', kind: 'jira_issue', ref: 'SHOP-1', path: `runs/${RUN_ID}/1-requirements/sources/ticket.txt` },
    { id: 'SRC-2', kind: 'app_exploration', ref: 'http://127.0.0.1:4400' },
  ],
  exploration: { base_url: 'http://127.0.0.1:4400', pages: [{ url: '/', aria_snapshot_path: `runs/${RUN_ID}/1-requirements/exploration/01.aria.yml` }], network: [], openapi: { found: false } },
  requirements: [
    {
      id: 'REQ-001', title: 'Quantity range', statement: 'Quantity accepts whole numbers from 1 to 10. Other values show "Quantity must be between 1 and 10".',
      source_refs: ['SRC-1#R1'], testable: true,
      risk: { impact: 4, likelihood: 4, score: 16, rationale: 'boundary logic on a revenue path' },
      acceptance_criteria: [
        { id: 'REQ-001-AC1', given: 'a cart line', when: 'quantity 10 is entered', then: 'the quantity "10" is kept', source_refs: ['SRC-1#R1'] },
        { id: 'REQ-001-AC2', given: 'a cart line', when: 'quantity 11 is entered', then: 'the error "Quantity must be between 1 and 10" is shown', source_refs: ['SRC-1#R1'] },
      ],
    },
    { id: 'REQ-002', title: 'Feels fast', statement: 'Checkout should feel fast.', source_refs: ['SRC-1'], testable: false, risk: { impact: 1, likelihood: 1, score: 1, rationale: 'not measurable as written' }, acceptance_criteria: [] },
  ],
  issues: [
    { id: 'Q-001', type: 'untestable', requirement_ids: ['REQ-002'], source_refs: ['SRC-1'], description: 'no performance budget given', question: 'What response time counts as fast?', blocking: false, status: 'open' },
    { id: 'Q-002', type: 'ambiguity', requirement_ids: ['REQ-001'], source_refs: ['SRC-1#R1'], description: 'is 0 shown with the same message?', question: 'Does 0 show the same message?', blocking: true, status: 'open' },
  ],
});

const plan = () => ({
  schema_version: '1.0', run_id: RUN_ID, generated_at: '2026-10-20T10:05:00Z',
  requirements_sha256: sha256File(P('1-requirements/requirements.json')), checklist_path: `runs/${RUN_ID}/2-design/test-plan.md`,
  strategy: [{ requirement_id: 'REQ-001', risk_score: 16, depth: 'high', techniques: [{ technique: 'boundary_value_analysis', rationale: 'the rule is a numeric range 1..10' }, { technique: 'equivalence_partitioning', rationale: 'valid vs invalid quantity classes' }] }],
  cases: [
    { id: 'TC-001-01', title: 'upper bound 10 kept', requirement_id: 'REQ-001', ac_ids: ['REQ-001-AC1'], technique: 'boundary_value_analysis', kind: 'boundary', priority: 'P1', preconditions: ['signed in'], test_data: { qty: 10 }, steps: ['enter 10'], expected: { oracle_quote: 'the quantity "10" is kept', oracle_source: 'REQ-001-AC1', observable: 'input shows 10' }, execution: 'automated' },
    { id: 'TC-001-02', title: 'just above bound rejected', requirement_id: 'REQ-001', ac_ids: ['REQ-001-AC2'], technique: 'boundary_value_analysis', kind: 'negative', priority: 'P1', preconditions: ['signed in'], test_data: { qty: 11 }, steps: ['enter 11'], expected: { oracle_quote: 'Quantity must be between 1 and 10', oracle_source: 'REQ-001-AC2', observable: 'alert text equals message' }, execution: 'automated' },
  ],
  coverage_exceptions: [],
});

const spec = (title, tag, statuses) => ({ title, file: 'qty.spec.ts', line: 3, tags: [tag], tests: [{ results: statuses.map((s) => ({ status: s, duration: 10, attachments: s === 'passed' ? [] : [{ name: 'trace', path: P('3-run/artifacts/t/trace.zip'), contentType: 'application/zip' }] })) }] });
const report = (specs) => ({ config: { version: '1.64.1' }, suites: [{ title: 'qty.spec.ts', file: 'qty.spec.ts', specs }] });

function analysis() {
  return {
    schema_version: '1.0', run_id: RUN_ID, generated_at: new Date(Date.now() + 1000).toISOString(),
    raw_inputs_read: [`runs/${RUN_ID}/3-run/playwright-report.json`, `runs/${RUN_ID}/3-run/rerun-1.json`],
    failures: [{ spec_file: 'qty.spec.ts', title: 'TC-001-02 just above bound rejected', case_ids: ['TC-001-02'], observed_pattern: 'failed_every_run', classification: 'product_bug', evidence: [{ kind: 'error', path: `runs/${RUN_ID}/3-run/playwright-report.json`, detail: 'qty 11 accepted' }], rationale: 'test matches the oracle; app accepted 11', finding_id: 'F-001' }],
    findings: [{ id: 'F-001', classification: 'product_bug', title: 'Quantity 11 accepted', route_to: 'human', case_ids: ['TC-001-02'], requirement_ids: ['REQ-001'], action: 'fix the upper bound check', bug_report: { path: `runs/${RUN_ID}/4-analysis/bugs/F-001.md`, severity: 'major', repro_steps: ['sign in', 'set qty 11'], expected: 'error', actual: 'accepted', trace_links: [`runs/${RUN_ID}/3-run/artifacts/t/trace.zip`] } }],
    traceability: [
      { requirement_id: 'REQ-001', ac_id: 'REQ-001-AC1', case_ids: ['TC-001-01'], specs: ['qty.spec.ts'], results: [{ case_id: 'TC-001-01', status: 'passed' }], verdict: 'passed' },
      { requirement_id: 'REQ-001', ac_id: 'REQ-001-AC2', case_ids: ['TC-001-02'], specs: ['qty.spec.ts'], results: [{ case_id: 'TC-001-02', status: 'failed_every_run' }], verdict: 'failed' },
    ],
    unexecuted_acceptance_criteria: [],
    summary: { tests_total: 2, passed: 1, failed: 1, by_classification: { product_bug: 1 } },
    summary_report_path: `runs/${RUN_ID}/summary.md`,
    verdict: 'Do not ship: quantity upper bound is broken.',
  };
}

function guard(input) {
  return spawnSync('node', [path.join(ROOT, '.claude/hooks/guard.mjs')], { input: JSON.stringify(input), env: { ...process.env, CLAUDE_PROJECT_DIR: ROOT }, encoding: 'utf8' });
}

before(() => {
  prevCurrent = existsSync(path.join(ROOT, 'runs/CURRENT')) ? readFileSync(path.join(ROOT, 'runs/CURRENT'), 'utf8') : null;
  rmSync(RUN, { recursive: true, force: true });
  mkdirSync(P('1-requirements/sources'), { recursive: true });
  mkdirSync(P('1-requirements/exploration'), { recursive: true });
  mkdirSync(P('3-run/artifacts/t'), { recursive: true });
  mkdirSync(P('4-analysis/bugs'), { recursive: true });
  writeFileSync(P('1-requirements/sources/ticket.txt'), 'R1. Quantity accepts whole numbers from 1 to 10. Other values show "Quantity must be between 1 and 10".\nCheckout should feel fast.');
  writeFileSync(P('1-requirements/exploration/01.aria.yml'), '- heading "Cart"');
  writeFileSync(P('3-run/artifacts/t/trace.zip'), 'x');
  writeFileSync(P('4-analysis/bugs/F-001.md'), '# F-001');
  writeFileSync(P('summary.md'), '# summary');
  writeJson(P('pipeline/state.json'), { run_id: RUN_ID, target: 'bench', status: 'in_progress', max_retries_per_stage: 2, stages: { requirements: { attempts: 0, history: [] }, design: { attempts: 0, history: [] }, run: { attempts: 0, history: [] }, analysis: { attempts: 0, history: [] } }, gate: { status: 'not_checked', merges: 0 }, feedback_rounds: [] });
  writeFileSync(path.join(ROOT, 'runs/CURRENT'), RUN_ID + '\n');
});
after(() => {
  rmSync(RUN, { recursive: true, force: true });
  if (prevCurrent) writeFileSync(path.join(ROOT, 'runs/CURRENT'), prevCurrent);
  else rmSync(path.join(ROOT, 'runs/CURRENT'), { force: true });
});

test('state machine starts with the requirements analyst', () => {
  const a = nextAction(RUN);
  assert.equal(a.action, 'run_agent');
  assert.equal(a.agent, 'requirements-analyst');
});

test('guard: launching a later stage first is refused', () => {
  const r = guard({ tool_name: 'Agent', tool_input: { subagent_type: 'test-designer', prompt: 'go' } });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /expects requirements-analyst/);
});

test('guard: the right agent is allowed, counted, and gets the pipeline action', () => {
  const r = guard({ tool_name: 'Agent', tool_input: { subagent_type: 'requirements-analyst', prompt: 'go' } });
  assert.equal(r.status, 0);
  const out = JSON.parse(r.stdout);
  assert.match(out.hookSpecificOutput.updatedInput.prompt, /<pipeline-action>/);
  assert.equal(readJson(P('pipeline/state.json')).stages.requirements.attempts, 1);
});

test('guard: model and effort passed at launch are stripped so agent files decide', () => {
  const st = readJson(P('pipeline/state.json')); st.stages.requirements.attempts = 0; writeJson(P('pipeline/state.json'), st);
  const r = guard({ tool_name: 'Agent', tool_input: { subagent_type: 'requirements-analyst', prompt: 'go', model: 'haiku', effort: 'low' } });
  assert.equal(r.status, 0);
  const inp = JSON.parse(r.stdout).hookSpecificOutput.updatedInput;
  assert.equal(inp.model, undefined);
  assert.equal(inp.effort, undefined);
  st.stages.requirements.attempts = 1; writeJson(P('pipeline/state.json'), st);
});

test('agent and command files pin the intended model and effort', () => {
  const fm = (f) => Object.fromEntries(readFileSync(path.join(ROOT, f), 'utf8').split('---')[1].trim().split('\n').map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1).trim()]));
  const want = {
    '.claude/agents/requirements-analyst.md': ['claude-opus-5-5', 'medium'],
    '.claude/agents/test-designer.md': ['sonnet', 'medium'],
    '.claude/agents/test-runner.md': ['sonnet', 'medium'],
    '.claude/agents/test-analyst.md': ['sonnet', 'medium'],
    '.claude/commands/qa-run.md': ['haiku', undefined],
    '.claude/commands/qa-bench.md': ['haiku', undefined],
  };
  for (const [f, [model, effort]] of Object.entries(want)) {
    if (f.endsWith('qa-bench.md') && !existsSync(path.join(ROOT, f))) continue; // developer copy only
    const m = fm(f);
    assert.equal(m.model, model, `${f} model`);
    assert.equal(m.effort, effort, `${f} effort`);
  }
});

test('requirements: valid file passes', () => {
  writeJson(P('1-requirements/requirements.json'), requirements());
  const v = validateStage('requirements', RUN);
  assert.deepEqual(v.errors, []);
});

test('requirements: wrong risk product, untestable without issue, unknown source are rejected', () => {
  const r = requirements();
  r.requirements[0].risk.score = 12;
  r.issues = r.issues.filter((i) => i.type !== 'untestable');
  r.requirements[0].source_refs = ['SRC-9#R1'];
  writeJson(P('1-requirements/requirements.json'), r);
  const v = validateStage('requirements', RUN);
  assert.ok(v.errors.some((e) => /risk.score 12/.test(e)));
  assert.ok(v.errors.some((e) => /untestable/.test(e)));
  assert.ok(v.errors.some((e) => /SRC-9/.test(e)));
  writeJson(P('1-requirements/requirements.json'), requirements());
});

test('gate: blocks until a human answer exists in human-inputs.jsonl', () => {
  let a = nextAction(RUN);
  assert.equal(a.action, 'gate_blocked');
  assert.equal(a.questions[0].issue_id, 'Q-002');
  // an answer the human never typed is rejected
  writeJson(P('gate/decision.json'), { decided_by: 'human', decided_at: 'x', proceed: true, answers: [{ issue_id: 'Q-002', answer: 'Yes, zero shows the same message' }] });
  const r = requirements(); r.issues[1].status = 'resolved'; r.issues[1].resolution = 'Human answer: Yes, zero shows the same message. Applied: AC2 covers 0';
  writeJson(P('1-requirements/requirements.json'), r);
  a = nextAction(RUN);
  assert.equal(a.action, 'gate_blocked');
  assert.match(a.reason, /human input/);
  // once the human typed it, the gate opens
  writeFileSync(P('gate/human-inputs.jsonl'), JSON.stringify({ event: 'UserPromptSubmit', text: '/qa-run --resume x Q-002: Yes, zero shows the same message' }) + '\n');
  assert.equal(validateStage('gate', RUN).ok, true);
  a = nextAction(RUN);
  assert.equal(a.agent, 'test-designer');
});

test('gate: contradictions and high-risk ambiguities block regardless of the analyst', async () => {
  const { gateBlocking } = await import('../lib/common.mjs');
  const r = requirements();
  r.issues[1].blocking = false; // ambiguity on REQ-001 (risk 16)
  r.issues.push({ id: 'Q-003', type: 'contradiction', requirement_ids: ['REQ-002'], source_refs: ['SRC-1'], description: 'two sources disagree here', question: 'Which source is right?', blocking: false, status: 'open' });
  assert.deepEqual(gateBlocking(r).map((i) => i.id), ['Q-002', 'Q-003']);
  writeJson(P('1-requirements/requirements.json'), r);
  assert.ok(validateStage('requirements', RUN).errors.some((e) => /Q-003: contradictions between sources always go to a human/.test(e)));
  const resolved = requirements(); resolved.issues[1].status = 'resolved'; resolved.issues[1].resolution = 'Human answer: Yes, zero shows the same message. Applied: AC2 covers 0';
  writeJson(P('1-requirements/requirements.json'), resolved);
});

test('capture hook ignores background-task notifications', () => {
  const before = readFileSync(P('gate/human-inputs.jsonl'), 'utf8');
  spawnSync('node', [path.join(ROOT, '.claude/hooks/capture-human.mjs')], { input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: '<task-notification> agent says Q-002: yes </task-notification>' }), env: { ...process.env, CLAUDE_PROJECT_DIR: ROOT } });
  assert.equal(readFileSync(P('gate/human-inputs.jsonl'), 'utf8'), before);
  spawnSync('node', [path.join(ROOT, '.claude/hooks/capture-human.mjs')], { input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: 'Q-002: yes' }), env: { ...process.env, CLAUDE_PROJECT_DIR: ROOT } });
  assert.match(readFileSync(P('gate/human-inputs.jsonl'), 'utf8'), /Q-002: yes/);
});

test('guard: the orchestrator cannot write human-inputs.jsonl or a handoff file', () => {
  assert.equal(guard({ tool_name: 'Write', tool_input: { file_path: P('gate/human-inputs.jsonl'), content: 'x' } }).status, 2);
  assert.equal(guard({ tool_name: 'Write', tool_input: { file_path: P('2-design/test-plan.json'), content: '{}' } }).status, 2);
  assert.equal(guard({ tool_name: 'Write', tool_input: { file_path: P('gate/decision.json'), content: '{}' } }).status, 0);
});

test('design: valid plan passes', () => {
  writeJson(P('2-design/test-plan.json'), plan());
  writeFileSync(P('2-design/test-plan.md'), '- [ ] TC-001-01\n- [ ] TC-001-02\n');
  assert.deepEqual(validateStage('design', RUN).errors, []);
});

test('design: paraphrased oracle, missing negative case, uncovered AC and stale hash are rejected', () => {
  const p = plan();
  p.cases[1].expected.oracle_quote = 'an error about quantity';
  p.cases[1].kind = 'positive';
  p.cases = [p.cases[1]];
  p.requirements_sha256 = 'a'.repeat(64);
  writeJson(P('2-design/test-plan.json'), p);
  const v = validateStage('design', RUN);
  assert.ok(v.errors.some((e) => /not a verbatim quote/.test(e)));
  assert.ok(v.errors.some((e) => /needs at least one negative/.test(e)));
  assert.ok(v.errors.some((e) => /REQ-001-AC1 has no test case/.test(e)));
  assert.ok(v.errors.some((e) => /stale/.test(e)));
  writeJson(P('2-design/test-plan.json'), plan());
});

test('guard: role limits for writes, reads and bash', () => {
  const as = (agent_type, tool_name, tool_input) => guard({ agent_type, tool_name, tool_input }).status;
  assert.equal(as('test-runner', 'Write', { file_path: P('1-requirements/requirements.json') }), 2);
  assert.equal(as('test-runner', 'Write', { file_path: P('3-run/results.json') }), 2);
  assert.equal(as('test-runner', 'Write', { file_path: path.join(ROOT, 'tests/specs/x.spec.ts') }), 0);
  assert.equal(as('test-designer', 'Write', { file_path: path.join(ROOT, 'tests/specs/x.spec.ts') }), 2);
  assert.equal(as('test-analyst', 'Read', { file_path: P('3-run/results.json') }), 2);
  assert.equal(as('test-analyst', 'Read', { file_path: P('3-run/playwright-report.json') }), 0);
  assert.equal(as('requirements-analyst', 'Read', { file_path: path.join(ROOT, 'bench/ground-truth/defects.json') }), 2);
  assert.equal(as('requirements-analyst', 'Read', { file_path: path.join(ROOT, 'bench/app/variants.mjs') }), 2);
  assert.equal(as('requirements-analyst', 'Grep', { pattern: 'D01' }), 2);
  assert.equal(as('test-runner', 'Bash', { command: 'npx playwright test' }), 2);
  assert.equal(as('test-runner', 'Bash', { command: 'npx playwright test --list' }), 0);
  assert.equal(as('test-runner', 'Bash', { command: 'node agents/3-test-runner/run-tests.mjs --run x && cat x' }), 2);
  assert.equal(as('test-designer', 'Bash', { command: 'node agents/1-requirements-analyst/explore.mjs' }), 2);
  assert.equal(as('test-analyst', 'Bash', { command: 'node agents/4-test-analyst/raw-index.mjs --matrix' }), 0);
  assert.equal(as('test-analyst', 'Agent', { subagent_type: 'test-runner' }), 2);
  assert.equal(as('main', 'Bash', { command: 'node pipeline/state.mjs reset-stage run --reason x' }), 2);
});

test('run: results.json must match the raw reports', () => {
  writeJson(P('3-run/playwright-report.json'), report([spec('TC-001-01 upper bound 10 kept', '@TC-001-01', ['passed']), spec('TC-001-02 just above bound rejected', '@TC-001-02', ['failed'])]));
  writeJson(P('3-run/rerun-1.json'), report([{ ...spec('TC-001-02 just above bound rejected', '@TC-001-02', ['failed', 'failed', 'failed']) }]));
  buildResults(RUN);
  assert.deepEqual(validateStage('run', RUN).errors, []);
  const res = readJson(P('3-run/results.json'));
  assert.equal(res.tests.find((t) => t.case_ids[0] === 'TC-001-02').outcome_pattern, 'failed_every_run');
  // tampering: the runner flips a failure to passed
  res.tests[1].first_run.status = 'passed';
  writeJson(P('3-run/results.json'), res);
  assert.ok(validateStage('run', RUN).errors.some((e) => /raw report says failed/.test(e)));
  buildResults(RUN);
});

test('analysis: valid analysis passes; misrouting, a missed failure and a wrong verdict are rejected', () => {
  writeJson(P('4-analysis/analysis.json'), analysis());
  assert.deepEqual(validateStage('analysis', RUN).errors, []);
  const a = analysis();
  a.findings[0].route_to = 'test-runner';
  a.traceability[1].verdict = 'passed';
  a.failures = [];
  a.raw_inputs_read = [`runs/${RUN_ID}/3-run/results.json`];
  writeJson(P('4-analysis/analysis.json'), a);
  const v = validateStage('analysis', RUN);
  assert.ok(v.errors.some((e) => /must route to human/.test(e)));
  assert.ok(v.errors.some((e) => /failing test not classified/.test(e)));
  assert.ok(v.errors.some((e) => /verdict passed but raw results give failed/.test(e)));
  assert.ok(v.errors.some((e) => /raw_inputs_read lists results.json/.test(e)));
  writeJson(P('4-analysis/analysis.json'), analysis());
});

test('retry cap: a stage stops after 1 + 2 retries', () => {
  const st = readJson(P('pipeline/state.json'));
  st.stages.design.attempts = 3;
  writeJson(P('pipeline/state.json'), st);
  const p = plan(); p.cases[0].expected.oracle_quote = 'nope';
  writeJson(P('2-design/test-plan.json'), p);
  const a = nextAction(RUN);
  assert.equal(a.action, 'stop');
  assert.match(a.reason, /retry cap/);
  writeJson(P('2-design/test-plan.json'), plan());
});

test('feedback: a test_bug routed to the runner re-opens the run stage once', () => {
  writeJson(P('2-design/test-plan.json'), plan());
  buildResults(RUN);
  const a = analysis();
  a.failures[0].classification = 'test_bug';
  a.findings[0] = { id: 'F-001', classification: 'test_bug', title: 'wrong locator', route_to: 'test-runner', case_ids: ['TC-001-02'], requirement_ids: ['REQ-001'], action: 'use the labelled quantity input' };
  a.summary.by_classification = { test_bug: 1 };
  writeJson(P('4-analysis/analysis.json'), a);
  const st = readJson(P('pipeline/state.json'));
  st.stages.design.attempts = 1; st.stages.run.attempts = 1; st.stages.analysis.attempts = 1;
  writeJson(P('pipeline/state.json'), st);
  const act = nextAction(RUN);
  assert.equal(act.action, 'route_feedback');
  assert.deepEqual(act.targets, ['run']);
});

// ---------------------------------------------------------------- hint sources (site, code, app)
test('hint sources: a criterion backed only by site content needs a confirmation issue, which blocks the gate', async () => {
  const { gateBlocking } = await import('../lib/common.mjs');
  const saved = readFileSync(P('1-requirements/requirements.json'), 'utf8');
  mkdirSync(P('1-requirements/sources/site'), { recursive: true });
  writeFileSync(P('1-requirements/sources/site/01-shipping.md'), '# Shipping\n\nFree shipping on orders over $50.');
  const r = requirements();
  r.sources.push({ id: 'SRC-3', kind: 'site_content', ref: '/policies/shipping-policy', path: `runs/${RUN_ID}/1-requirements/sources/site/01-shipping.md` });
  r.requirements.push({
    id: 'REQ-003', title: 'Free shipping threshold', statement: 'Free shipping on orders over $50.', source_refs: ['SRC-3'], testable: true,
    risk: { impact: 4, likelihood: 3, score: 12, rationale: 'money on the checkout path' },
    acceptance_criteria: [{ id: 'REQ-003-AC1', given: 'a cart of $60', when: 'the shopper reaches the order summary', then: 'shipping shows "Free"', source_refs: ['SRC-3'] }],
  });
  writeJson(P('1-requirements/requirements.json'), r);
  assert.ok(validateStage('requirements', RUN).errors.some((e) => /REQ-003-AC1: rests only on site_content sources; add a "confirmation" issue/.test(e)));
  // a non-blocking ambiguity is not enough
  r.issues.push({ id: 'Q-009', type: 'ambiguity', requirement_ids: ['REQ-003'], source_refs: ['SRC-3'], description: 'is $50 itself included', question: 'Does $50 exactly ship free?', blocking: false, status: 'open' });
  r.requirements[2].acceptance_criteria[0].resolved_by_issue = 'Q-009';
  writeJson(P('1-requirements/requirements.json'), r);
  assert.ok(validateStage('requirements', RUN).errors.some((e) => /must go to the human/.test(e)));
  // a confirmation issue satisfies the validator and stops the gate
  r.issues[r.issues.length - 1] = { id: 'Q-009', type: 'confirmation', requirement_ids: ['REQ-003'], source_refs: ['SRC-3'], description: 'the shipping page states a threshold no document mentions', question: "The shipping page says 'Free shipping on orders over $50'. Is that the rule to test?", blocking: false, status: 'open', proposed_default: 'yes, over $50' };
  writeJson(P('1-requirements/requirements.json'), r);
  assert.deepEqual(validateStage('requirements', RUN).errors, []);
  assert.ok(gateBlocking(r).some((i) => i.id === 'Q-009'));
  writeFileSync(P('1-requirements/requirements.json'), saved);
});

test('hint sources: code and app-only criteria are treated the same; mixed with a document is fine', () => {
  const saved = readFileSync(P('1-requirements/requirements.json'), 'utf8');
  const r = requirements();
  r.sources.push({ id: 'SRC-5', kind: 'code', ref: '../src/cart.ts#L12', path: `runs/${RUN_ID}/1-requirements/sources/ticket.txt` });
  r.requirements[0].acceptance_criteria[0].source_refs = ['SRC-5'];
  r.requirements[0].acceptance_criteria[1].source_refs = ['SRC-2'];
  writeJson(P('1-requirements/requirements.json'), r);
  const errs = validateStage('requirements', RUN).errors;
  assert.ok(errs.some((e) => /REQ-001-AC1: rests only on code sources/.test(e)));
  assert.ok(errs.some((e) => /REQ-001-AC2: rests only on app_exploration sources/.test(e)));
  r.requirements[0].acceptance_criteria[0].source_refs = ['SRC-5', 'SRC-1#R1'];
  r.requirements[0].acceptance_criteria[1].source_refs = ['SRC-1#R1'];
  writeJson(P('1-requirements/requirements.json'), r);
  assert.deepEqual(validateStage('requirements', RUN).errors, []);
  writeFileSync(P('1-requirements/requirements.json'), saved);
});

test('guard: code is readable by the analyst, runner and test analyst, not the designer; secrets by nobody', () => {
  const as = (agent_type, tool_name, tool_input) => guard({ agent_type, tool_name, tool_input }).status;
  const code = path.join(ROOT, '..', 'src', 'cart.ts');
  assert.equal(as('requirements-analyst', 'Read', { file_path: code }), 0);
  assert.equal(as('test-runner', 'Read', { file_path: code }), 0);
  assert.equal(as('test-analyst', 'Read', { file_path: code }), 0);
  assert.equal(as('test-designer', 'Read', { file_path: code }), 2);
  assert.equal(as('test-designer', 'Grep', { pattern: 'MAX_QTY', path: path.join(ROOT, '..', 'src') }), 2);
  for (const secret of ['.env', '.env.local', 'config/prod.pem', 'secrets.json']) {
    assert.equal(as('requirements-analyst', 'Read', { file_path: path.join(ROOT, '..', secret) }), 2, secret);
  }
  assert.equal(as('requirements-analyst', 'Bash', { command: 'node agents/1-requirements-analyst/code-map.mjs --run x' }), 0);
  assert.equal(as('requirements-analyst', 'Grep', { pattern: 'KEY', path: path.join(ROOT, '..', 'src'), glob: '*.env' }), 2);
  if (existsSync(path.join(ROOT, 'bench'))) {
    // in the developer copy, a search over the folder around the kit could reach the hidden benchmark
    assert.equal(as('requirements-analyst', 'Grep', { pattern: 'D05', path: path.join(ROOT, '..') }), 2);
  }
});
