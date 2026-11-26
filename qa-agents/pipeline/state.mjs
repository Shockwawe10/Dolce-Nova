#!/usr/bin/env node
// Run state and the pipeline state machine.
//   node pipeline/state.mjs init --target bench [--note "..."]   create a run, set runs/CURRENT
//   node pipeline/state.mjs next [--run id]                       print the next action as JSON
//   node pipeline/state.mjs status [--run id]                     print state + validation summary
//   node pipeline/state.mjs close [--run id] [--reason "..."]     mark the run finished (unlocks repo edits)
//
// The orchestrator follows `next`. The PreToolUse stage guard calls the same
// nextAction() and refuses any Agent launch that does not match it, so stage
// order, the human gate and the retry cap hold even if the orchestrator drifts.
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT,
  RUNS_DIR, STAGES, gateBlocking, rp, rr, STAGE_AGENT, STAGE_ARTIFACT, parseArgs, qaConfig, readJson, readJsonIfExists,
  rel, resolveRunDir, sha256File, writeJson, isMain,
} from './lib/common.mjs';
import { validateStage } from './validate.mjs';
import { setupTarget } from './setup.mjs';
import { ensureDashboard } from '../dashboard/lib/launch.mjs';

export function loadState(runDir) {
  return readJsonIfExists(rp(runDir, 'state'));
}
export function saveState(runDir, state) {
  state.updated_at = new Date().toISOString();
  writeJson(rp(runDir, 'state'), state);
}

export function initRun(target, note) {
  let cfg = qaConfig();
  let detected = null;
  // "auto" (the kit's default until the first run): point the kit at the project it sits in.
  // Afterwards defaultTarget is "app", so later runs reuse it; run setup.mjs to redo it.
  if (!target) target = cfg.defaultTarget;
  if (target === 'auto') {
    const r = setupTarget({});
    if (r.status !== 'ok') {
      const e = new Error(`Could not detect how to test the project in ${r.appDir}: ${r.reasons.join('; ')}. Ask the human for the site's URL, then run: node pipeline/setup.mjs --url <url>`);
      e.detection = r;
      throw e;
    }
    detected = { kind: r.kind, base_url: r.baseURL, start_command: r.webServer?.command || null, requirement_docs: r.sources.docs, code_dir: r.code?.dir || null, link_only: Boolean(r.linkOnly), reasons: r.reasons, warnings: r.warnings };
    cfg = qaConfig();
    target = 'app';
  }
  if (!cfg.targets?.[target]) throw new Error(`Unknown target ${target}. Known: ${Object.keys(cfg.targets || {}).join(', ') || 'none'} (run node pipeline/setup.mjs to detect one)`);
  const ts = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
  const id = `${ts}-${target}`;
  const runDir = path.join(RUNS_DIR, id);
  // one folder per stage, so the run folder reads in order: 1-requirements, gate, 2-design, ...
  for (const d of ['requirementsDir', 'gateDir', 'designDir', 'runDir', 'analysisDir', 'pipelineDir']) mkdirSync(rp(runDir, d), { recursive: true });
  const state = {
    run_id: id, target, note: note || '', status: 'in_progress', created_at: new Date().toISOString(),
    max_retries_per_stage: cfg.maxRetriesPerStage,
    stages: Object.fromEntries(STAGES.map((s) => [s, { attempts: 0, history: [] }])),
    gate: { status: 'not_checked', merges: 0 },
    feedback_rounds: [],
  };
  saveState(runDir, state);
  writeFileSync(path.join(RUNS_DIR, 'CURRENT'), id + '\n');
  // a guide to the run-folder layout, next to the runs
  const guide = path.join(RUNS_DIR, 'README.md');
  if (!existsSync(guide)) copyFileSync(path.join(ROOT, 'pipeline', 'run-folder-README.md'), guide);
  return { id, runDir, state, detected };
}

const mtime = (p) => (existsSync(p) ? statSync(p).mtimeMs : 0);

/** Decide the next step. Pure apart from reading files. */
export function nextAction(runDir) {
  const state = loadState(runDir);
  if (!state) return { action: 'error', reason: 'no state.json; run `node pipeline/state.mjs init --target <name>`' };
  if (state.status !== 'in_progress') return { action: 'done', reason: `run is ${state.status}` };
  const maxAttempts = 1 + state.max_retries_per_stage;
  const f = (s) => path.join(runDir, STAGE_ARTIFACT[s]);
  const launch = (stage, mode, extra = {}) => {
    const st = state.stages[stage];
    if (mode !== 'incorporate-gate-answers' && st.attempts >= maxAttempts) {
      return { action: 'stop', reason: `${STAGE_AGENT[stage]} reached the retry cap (${st.attempts} attempts = 1 + ${state.max_retries_per_stage} retries)`, stage };
    }
    return { action: 'run_agent', stage, agent: STAGE_AGENT[stage], mode, attempt: st.attempts + 1, max_attempts: maxAttempts, artifact: rel(f(stage)), ...extra };
  };
  const validation = (s) => validateStage(s, runDir);
  const pendingFeedback = (stage) => {
    const round = state.feedback_rounds.at(-1);
    return round && !round.consumed?.[stage] && round.targets.includes(stage) ? round : null;
  };

  // 1. requirements
  const fb1 = pendingFeedback('requirements');
  const v1 = validation('requirements');
  if (!existsSync(f('requirements'))) return launch('requirements', 'initial');
  if (fb1) return launch('requirements', 'feedback', { feedback_file: fb1.file });
  if (!v1.ok) return launch('requirements', 'fix-validation', { validation_errors: v1.errors.slice(0, 40) });

  // 2. human gate
  const req = readJson(f('requirements'));
  const blocking = gateBlocking(req);
  const decision = readJsonIfExists(rp(runDir, 'gateDecision'));
  const unanswered = blocking.filter((i) => !decision?.answers?.some((a) => a.issue_id === i.id));
  if (unanswered.length) {
    return {
      action: 'gate_blocked',
      reason: `${unanswered.length} blocking issue(s) need a human answer before test design`,
      questions: unanswered.map((i) => ({ issue_id: i.id, type: i.type, why_blocking: i.blocking ? 'analyst marked it blocking' : i.type === 'contradiction' ? 'sources contradict each other' : 'open question on a high-risk requirement', requirement_ids: i.requirement_ids, question: i.question, proposed_default: i.proposed_default || null })),
      non_blocking: req.issues.filter((i) => !blocking.includes(i) && i.status === 'open').map((i) => ({ issue_id: i.id, question: i.question, proposed_default: i.proposed_default || null })),
      answer_with: `Write ${rr(runDir, 'gateDecision')} from the human answers (see .claude/commands/qa-run.md), then run next again.`,
    };
  }
  const g = validation('gate');
  if (!g.ok) {
    const humanProblem = g.errors.find((e) => /human input|decided_by|proceed/.test(e));
    if (humanProblem) return { action: 'gate_blocked', reason: humanProblem, questions: blocking.map((i) => ({ issue_id: i.id, question: i.question })) };
    if (state.gate.merges >= 2) return { action: 'stop', reason: `requirements still do not reflect the gate answers after 2 merges: ${g.errors.join('; ')}` };
    return launch('requirements', 'incorporate-gate-answers', { validation_errors: g.errors });
  }

  // 3..5 design, run, analysis (each must exist, validate, and be built from the current upstream file)
  const fresh = {
    design: () => readJsonIfExists(f('design'))?.requirements_sha256 === sha256File(f('requirements')),
    run: () => readJsonIfExists(f('run'))?.plan_sha256 === sha256File(f('design')),
    analysis: () => mtime(f('analysis')) >= mtime(f('run')),
  };
  for (const stage of ['design', 'run', 'analysis']) {
    const fb = pendingFeedback(stage);
    if (!existsSync(f(stage))) return launch(stage, fb ? 'feedback' : 'initial', fb ? { feedback_file: fb.file } : {});
    if (fb) return launch(stage, 'feedback', { feedback_file: fb.file });
    if (!fresh[stage]()) return launch(stage, 'upstream-changed');
    const v = validation(stage);
    if (!v.ok) return launch(stage, 'fix-validation', { validation_errors: v.errors.slice(0, 40) });
  }

  // 6. feedback loop from the analysis
  const analysis = readJson(f('analysis'));
  const analysisSha = sha256File(f('analysis'));
  const routed = analysis.findings.filter((x) => ['requirements-analyst', 'test-designer', 'test-runner'].includes(x.route_to));
  const alreadyRouted = state.feedback_rounds.some((r) => r.analysis_sha256 === analysisSha);
  if (routed.length && !alreadyRouted) {
    const order = { 'requirements-analyst': 'requirements', 'test-designer': 'design', 'test-runner': 'run' };
    const targets = [...new Set(routed.map((x) => order[x.route_to]))];
    const capped = targets.filter((s) => state.stages[s].attempts >= maxAttempts);
    if (capped.length === targets.length) {
      return { action: 'done', reason: 'analysis valid; feedback remains but every target stage is at its retry cap', open_feedback: routed.map((x) => x.id) };
    }
    return { action: 'route_feedback', findings: routed.map((x) => ({ id: x.id, route_to: x.route_to, classification: x.classification, action: x.action })), targets: targets.filter((s) => !capped.includes(s)), analysis_sha256: analysisSha };
  }
  return { action: 'done', reason: 'all handoffs valid and no unrouted feedback', open_feedback: alreadyRouted ? routed.map((x) => x.id) : [] };
}

/** Record a feedback round so the routed stages re-run with the findings. */
export function recordFeedback(runDir, action) {
  const state = loadState(runDir);
  const round = state.feedback_rounds.length + 1;
  const file = rel(path.join(rp(runDir, 'feedback'), `round-${round}.json`));
  const analysis = readJson(rp(runDir, 'analysis'));
  writeJson(path.join(rp(runDir, 'feedback'), `round-${round}.json`), {
    round, analysis_sha256: action.analysis_sha256,
    findings: analysis.findings.filter((f) => action.findings.some((x) => x.id === f.id)),
  });
  state.feedback_rounds.push({ round, analysis_sha256: action.analysis_sha256, targets: action.targets, file, consumed: {} });
  saveState(runDir, state);
  return file;
}

/** Called by the stage guard when it allows an Agent launch. */
export function recordLaunch(runDir, act) {
  const state = loadState(runDir);
  const st = state.stages[act.stage];
  if (act.mode === 'incorporate-gate-answers') state.gate.merges += 1;
  else st.attempts += 1;
  st.history.push({ at: new Date().toISOString(), mode: act.mode, attempt: st.attempts });
  const round = state.feedback_rounds.at(-1);
  if (act.mode === 'feedback' && round) {
    round.consumed[act.stage] = true;
    // downstream stages of the earliest target are re-run anyway via staleness
  }
  saveState(runDir, state);
}

// ---------------------------------------------------------------- CLI
if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];
  try {
    if (cmd === 'init') {
      const { id, runDir, state, detected } = initRun(args.target || qaConfig().defaultTarget, args.note);
      const t = qaConfig().targets[state.target];
      const dashboard = await ensureDashboard({ runId: id });
      console.log(JSON.stringify({ run_id: id, run_dir: rel(runDir), target: state.target, base_url: t.baseURL, start_command: t.webServer?.command || null,
        ...(detected ? { detected } : {}), dashboard }, null, 2));
    } else if (cmd === 'next') {
      const runDir = resolveRunDir(args.run);
      const act = nextAction(runDir);
      if (act.action === 'route_feedback') act.feedback_file = recordFeedback(runDir, act);
      console.log(JSON.stringify(act, null, 2));
    } else if (cmd === 'status') {
      const runDir = resolveRunDir(args.run);
      const state = loadState(runDir);
      const checks = Object.fromEntries(STAGES.map((s) => [s, existsSync(path.join(runDir, STAGE_ARTIFACT[s])) ? validateStage(s, runDir).ok : 'missing']));
      console.log(JSON.stringify({ ...state, validation: checks }, null, 2));
    } else if (cmd === 'use') {
      const id = args._[1];
      if (!id || !existsSync(rp(path.join(RUNS_DIR, id), 'state'))) throw new Error(`no run ${id}`);
      writeFileSync(path.join(RUNS_DIR, 'CURRENT'), id + '\n');
      const dashboard = await ensureDashboard({ runId: id });
      console.log(JSON.stringify({ current_run: id, dashboard }, null, 2));
    } else if (cmd === 'reset-stage') {
      // Human override: give a stage fresh attempts after fixing an infrastructure fault.
      // Recorded in the stage history; never used by the orchestrator (the guard blocks
      // nothing here, so the /qa-run command simply doesn't list it).
      const runDir = resolveRunDir(args.run);
      const stage = args._[1];
      if (!args.reason) throw new Error('reset-stage needs --reason "<what was fixed>"');
      const state = loadState(runDir);
      if (!state.stages[stage]) throw new Error(`unknown stage ${stage}`);
      state.stages[stage].history.push({ at: new Date().toISOString(), mode: 'human-reset', previous_attempts: state.stages[stage].attempts, reason: args.reason });
      state.stages[stage].attempts = 0;
      saveState(runDir, state);
      console.log(`${stage} attempts reset (was ${state.stages[stage].history.at(-1).previous_attempts}): ${args.reason}`);
    } else if (cmd === 'close') {
      const runDir = resolveRunDir(args.run);
      const state = loadState(runDir);
      state.status = args.reason?.startsWith('abort') ? 'aborted' : 'finished';
      state.closed_reason = args.reason || '';
      saveState(runDir, state);
      console.log(`run ${state.run_id} ${state.status}`);
    } else {
      console.error('usage: state.mjs init|next|status|close');
      process.exit(2);
    }
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
