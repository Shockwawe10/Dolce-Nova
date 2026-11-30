// Build a dashboard snapshot of one run from the files on disk. Uses the same
// state machine and validator as the pipeline, so the UI shows exactly what the
// orchestrator would decide next.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { RUNS_DIR, RUN_LAYOUT, STAGES, qaConfig, STAGE_AGENT, STAGE_ARTIFACT, gateBlocking, readJsonIfExists, rp } from '../../pipeline/lib/common.mjs';
import { validateStage } from '../../pipeline/validate.mjs';
import { nextAction } from '../../pipeline/state.mjs';

export function listRuns() {
  if (!existsSync(RUNS_DIR)) return [];
  const current = existsSync(path.join(RUNS_DIR, 'CURRENT')) ? readFileSync(path.join(RUNS_DIR, 'CURRENT'), 'utf8').trim() : null;
  return readdirSync(RUNS_DIR)
    .filter((d) => existsSync(rp(path.join(RUNS_DIR, d), 'state')))
    .map((d) => {
      const s = readJsonIfExists(rp(path.join(RUNS_DIR, d), 'state'));
      return { id: d, target: s.target, status: s.status, created_at: s.created_at, updated_at: s.updated_at, current: d === current };
    })
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}

export function readEvents(runDir, since = 0) {
  const f = rp(runDir, 'events');
  if (!existsSync(f)) return { events: [], size: 0 };
  const buf = readFileSync(f);
  const text = buf.subarray(since).toString('utf8');
  const events = text.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  return { events, size: buf.length };
}

const cache = new Map();
/** Fingerprint of the files the snapshot is built from: their sizes and mtimes. */
const WATCHED = ['state', 'requirements', 'gateDecision', 'humanInputs', 'plan', 'results', 'analysis', 'summary', 'events', 'log', 'runnerNotes'];
function fingerprint(runDir) {
  const files = WATCHED.map((k) => rp(runDir, k));
  const stage3 = rp(runDir, 'runDir');
  if (existsSync(stage3)) for (const f of readdirSync(stage3)) if (/^(progress-.*|rerun-\d+|playwright-report)\.json$/.test(f)) files.push(path.join(stage3, f));
  return files.map((f) => { try { const st = statSync(f); return `${f}:${st.mtimeMs}:${st.size}`; } catch { return `${f}:-`; } }).join('|');
}

export function buildSnapshot(runId) {
  const runDir = path.join(RUNS_DIR, runId);
  const fp = fingerprint(runDir);
  const hit = cache.get(runId);
  if (hit && hit.fp === fp) return hit.snap;
  const snap = compute(runDir);
  cache.set(runId, { fp, snap });
  return snap;
}

function compute(runDir) {
  const state = readJsonIfExists(rp(runDir, 'state'));
  const read = (f) => readJsonIfExists(path.join(runDir, f));
  const req = read(RUN_LAYOUT.requirements);
  const plan = read(RUN_LAYOUT.plan);
  const results = read(RUN_LAYOUT.results);
  const analysis = read(RUN_LAYOUT.analysis);
  const decision = read(RUN_LAYOUT.gateDecision);
  let next;
  try { next = nextAction(runDir); } catch (e) { next = { action: 'error', reason: e.message }; }
  const { events } = readEvents(runDir);

  // which agents are running right now (started, not stopped)
  const open = new Map();
  for (const e of events) {
    if (e.event === 'SubagentStart') open.set(e.agent, e);
    if (e.event === 'SubagentStop') open.delete(e.agent);
  }
  const lastActivity = {};
  for (const e of events) if (e.event === 'PreToolUse' || e.event === 'Blocked') lastActivity[e.agent] = e;

  const validation = {};
  for (const s of STAGES) {
    const f = path.join(runDir, STAGE_ARTIFACT[s]);
    validation[s] = existsSync(f) ? validateStage(s, runDir) : null;
  }
  const nextIdx = next.stage ? STAGES.indexOf(next.stage) : next.action === 'gate_blocked' ? 1 : next.action === 'done' ? 4 : -1;

  const log = existsSync(rp(runDir, 'log'))
    ? readFileSync(rp(runDir, 'log'), 'utf8').split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2))
    : [];
  const rounds = (state?.feedback_rounds || []).map((r) => {
    const file = readJsonIfExists(path.join(runDir, 'pipeline', 'feedback', `round-${r.round}.json`));
    return {
      round: r.round, targets: r.targets, consumed: r.consumed,
      findings: (file?.findings || []).map((f) => ({ id: f.id, classification: f.classification, title: f.title, route_to: f.route_to, action: f.action, case_ids: f.case_ids || [] })),
    };
  });
  const attemptsByStage = buildAttempts({ state, events, log, rounds, runDir, read });

  const stages = STAGES.map((s, i) => {
    const agent = STAGE_AGENT[s];
    const st = state?.stages?.[s] || { attempts: 0, history: [] };
    const v = validation[s];
    let status;
    if (open.has(agent)) status = 'running';
    else if (next.action === 'stop' && next.stage === s) status = 'stopped';
    else if (next.action === 'run_agent' && next.stage === s) status = st.attempts ? 'retrying' : 'next';
    else if (v?.ok && (nextIdx > i || next.action === 'done' || state?.status !== 'in_progress')) status = 'done';
    else if (v && !v.ok) status = 'invalid';
    else status = 'waiting';
    if (status === 'next' && next.mode === 'feedback') status = 'feedback';
    return {
      stage: s, agent, status, attempts: st.attempts, max_attempts: 1 + (state?.max_retries_per_stage ?? 2),
      history: st.history, mode: next.stage === s ? next.mode : st.history.at(-1)?.mode,
      validation_errors: v && !v.ok ? v.errors.slice(0, 8) : [],
      started_at: open.get(agent)?.ts || null,
      activity: lastActivity[agent] || null,
      metrics: metrics(s, { req, plan, results, analysis }),
      runs: attemptsByStage[s],
    };
  });

  // gate
  let gate = { status: 'not_reached', questions: [], answered: [] };
  if (req) {
    const blocking = gateBlocking(req);
    const answered = blocking.filter((i) => decision?.answers?.some((a) => a.issue_id === i.id));
    gate = {
      status: next.action === 'gate_blocked' ? 'blocked' : blocking.length ? 'passed' : 'clear',
      questions: next.action === 'gate_blocked' ? next.questions : [],
      reason: next.action === 'gate_blocked' ? next.reason : null,
      answered: answered.map((i) => ({ issue_id: i.id, question: i.question, answer: decision.answers.find((a) => a.issue_id === i.id).answer })),
      open_non_blocking: req.issues.filter((i) => !blocking.includes(i) && i.status === 'open').length,
    };
  }

  // live test progress
  const progress = ['playwright-report', 'rerun-1'].map((n) => read(`${RUN_LAYOUT.runDir}/progress-${n}.json`)).filter(Boolean);

  // results panel
  const findings = analysis ? analysis.findings.map((f) => ({ id: f.id, classification: f.classification, title: f.title, route_to: f.route_to, severity: f.bug_report?.severity || null, cases: f.case_ids.length, report: f.bug_report?.path || null })) : [];
  const trace = analysis ? analysis.traceability.map((r) => ({ requirement_id: r.requirement_id, ac_id: r.ac_id, verdict: r.verdict })) : [];

  return {
    run_id: path.basename(runDir), target: state?.target, base_url: (() => { try { return qaConfig().targets?.[state?.target]?.baseURL || null; } catch { return null; } })(), status: state?.status, created_at: state?.created_at, updated_at: state?.updated_at,
    next, stages, gate, progress, findings, traceability: trace,
    summary: analysis?.summary || null, verdict: analysis?.verdict || null,
    feedback_rounds: rounds,
    log, event_count: events.length, generated_at: new Date().toISOString(),
  };
}

/**
 * One record per launch of each stage: why it ran, what it was asked to fix,
 * what it says it changed, how long it took and the orchestrator's one-line result.
 * History entries, SubagentStart events and the agent's log lines are paired by order.
 */
function buildAttempts({ state, events, log, rounds, read }) {
  const out = {};
  const logBy = {};
  for (const line of log) {
    const p = line.split(' | ');
    if (p.length < 5 || !/^attempt /.test(p[2] || '')) continue;
    (logBy[p[1]] ||= []).push({ outcome: p[4], summary: p.slice(5).join(' | ') || null });
  }
  const notes = { design: read(RUN_LAYOUT.plan)?.feedback_addressed, run: read(RUN_LAYOUT.runnerNotes)?.feedback_addressed };

  // every launch across stages, to say which upstream stage re-ran in between
  const launches = [];
  for (const s of STAGES) for (const h of state?.stages?.[s]?.history || []) if (h.mode !== 'human-reset') launches.push({ stage: s, at: h.at, attempt: h.attempt });

  for (const [i, s] of STAGES.entries()) {
    const agent = STAGE_AGENT[s];
    const hist = state?.stages?.[s]?.history || [];
    const starts = events.filter((e) => e.event === 'SubagentStart' && e.agent === agent);
    const stops = events.filter((e) => e.event === 'SubagentStop' && e.agent === agent);
    const fbRounds = rounds.filter((r) => r.targets.includes(s) && r.consumed?.[s]);
    let launchN = 0, fbN = 0;
    const list = [];
    for (const h of hist) {
      if (h.mode === 'human-reset') { list.push({ mode: h.mode, at: h.at, reason: h.reason || '', previous_attempts: h.previous_attempts }); continue; }
      const start = starts[launchN];
      const nextStart = starts[launchN + 1];
      const stop = start ? stops.find((e) => e.ts >= start.ts && (!nextStart || e.ts <= nextStart.ts)) : null;
      const within = start ? events.filter((e) => e.agent === agent && e.ts >= start.ts && (!stop || e.ts <= stop.ts)) : [];
      const logLine = (logBy[agent] || [])[launchN] || null;
      const prev = list.filter((x) => x.mode !== 'human-reset').at(-1);
      const upstream = prev ? launches.filter((l) => STAGES.indexOf(l.stage) < i && l.at > prev.at && l.at < h.at) : [];
      const rec = {
        mode: h.mode, attempt: h.attempt, at: h.at,
        started_at: start?.ts || null, ended_at: stop?.ts || null,
        tools: within.filter((e) => e.event === 'PreToolUse').length,
        failed_tools: within.filter((e) => e.event === 'PostToolUseFailure' || (e.event === 'PostToolUse' && e.ok === false)).length,
        blocked: within.filter((e) => e.event === 'Blocked').length,
        outcome: logLine?.outcome || null, summary: logLine?.summary || null,
        upstream: upstream.map((l) => ({ stage: l.stage, agent: STAGE_AGENT[l.stage], attempt: l.attempt })),
      };
      if (h.mode === 'feedback') {
        const r = fbRounds[fbN++];
        if (r) {
          rec.round = r.round;
          const isLatest = !hist.slice(hist.indexOf(h) + 1).some((x) => x.mode === 'feedback');
          rec.findings = r.findings.filter((f) => f.route_to === agent).map((f) => ({
            ...f, change: isLatest ? (notes[s] || []).find((n) => n.finding_id === f.id)?.change || null : null,
          }));
        }
      }
      list.push(rec);
      launchN++;
    }
    out[s] = list;
  }
  return out;
}

// Files can be half-written while an agent works, so a stage's figures are best effort.
function metrics(stage, files) {
  try { return stageMetrics(stage, files); } catch { return []; }
}

function stageMetrics(stage, { req, plan, results, analysis }) {
  if (stage === 'requirements' && req) {
    const blocking = gateBlocking(req);
    return [
      ['Requirements', req.requirements.length],
      ['Acceptance criteria', req.requirements.reduce((n, r) => n + r.acceptance_criteria.length, 0)],
      ['Open questions', req.issues.filter((i) => i.status === 'open').length],
      ['Blocking', blocking.filter((i) => i.status === 'open').length],
    ];
  }
  if (stage === 'design' && plan) {
    const auto = plan.cases.filter((c) => c.execution === 'automated').length;
    return [
      ['Test cases', plan.cases.length],
      ['Automated', auto],
      ['High-risk requirements', plan.strategy.filter((s) => s.depth === 'high').length],
      ['Negative or boundary', plan.cases.filter((c) => ['negative', 'boundary', 'edge'].includes(c.kind)).length],
    ];
  }
  if (stage === 'run' && results) {
    const p = (x) => results.tests.filter((t) => t.outcome_pattern === x).length;
    return [['Tests', results.tests.length], ['Passed', p('passed')], ['Failed every run', p('failed_every_run')], ['Intermittent', p('mixed')]];
  }
  if (stage === 'analysis' && analysis) {
    const c = analysis.summary.by_classification;
    return [['Product bugs', c.product_bug || 0], ['Test bugs', c.test_bug || 0], ['Flaky', c.flaky_test || 0], ['Requirement gaps', c.requirement_gap || 0]];
  }
  return [];
}
