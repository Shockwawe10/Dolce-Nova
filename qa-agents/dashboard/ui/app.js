// QA run monitor: renders a live snapshot of one run and its activity stream.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const AGENTS = {
  'requirements-analyst': { name: 'Requirements Analyst', role: 'Sources and app → requirements.json', n: 1 },
  'test-designer': { name: 'Test Designer', role: 'Requirements → test-plan.json', n: 2 },
  'test-runner': { name: 'Test Runner', role: 'Plan → Playwright specs → results.json', n: 3 },
  'test-analyst': { name: 'Test Analyst', role: 'Raw reports → analysis.json', n: 4 },
  orchestrator: { name: 'Orchestrator' },
  human: { name: 'You' },
};
const STATUS_TEXT = {
  waiting: 'Waiting for earlier stages',
  next: 'Up next',
  running: 'Working',
  retrying: 'Retrying after a failed check',
  feedback: 'Re-running with feedback',
  done: 'Done, handoff valid',
  invalid: 'Handoff failed validation',
  stopped: 'Stopped at the retry cap',
};
const CLASS_COLORS = { product_bug: 'var(--fail)', test_bug: 'var(--a-run)', flaky_test: 'var(--warn)', environment_problem: 'var(--a-orc)', requirement_gap: 'var(--a-req)' };
const CLASS_TEXT = { product_bug: 'Product bug', test_bug: 'Test bug', flaky_test: 'Flaky test', environment_problem: 'Environment', requirement_gap: 'Requirement gap' };

let runId = new URLSearchParams(location.search).get('run');
let snap = null;
let events = [];
let es = null;
// the one agent the page is showing; null shows every agent
let focus = new URLSearchParams(location.search).get('agent');
if (focus && !AGENTS[focus]) focus = null;
const FEED_AGENTS = ['orchestrator', 'requirements-analyst', 'test-designer', 'test-runner', 'test-analyst', 'human'];

// ---------------------------------------------------------------- runs
async function loadRuns() {
  const runs = await (await fetch('/api/runs')).json();
  const pick = $('#run-picker');
  if (!runs.length) { $('#main').hidden = true; $('#no-runs').hidden = false; setTimeout(loadRuns, 3000); return; }
  $('#main').hidden = false; $('#no-runs').hidden = true;
  if (!runId || !runs.some((r) => r.id === runId)) runId = (runs.find((r) => r.current && r.status === 'in_progress') || runs[0]).id;
  pick.innerHTML = runs.map((r) => `<option value="${esc(r.id)}" ${r.id === runId ? 'selected' : ''}>${esc(r.id)}${r.status === 'in_progress' ? ' (running)' : ''}</option>`).join('');
  pick.onchange = () => { runId = pick.value; syncUrl(); connect(); };
  connect();
}

async function connect() {
  es?.close();
  events = await (await fetch(`/api/runs/${runId}/events?limit=800`)).json();
  renderFeed();
  es = new EventSource(`/api/runs/${runId}/stream`);
  setConn('Connecting', '');
  es.addEventListener('snapshot', (e) => { snap = JSON.parse(e.data); render(); setConn(snap.status === 'in_progress' ? 'Live' : 'Up to date', 'live'); });
  es.addEventListener('events', (e) => { events.push(...JSON.parse(e.data)); events = events.slice(-1500); renderFeed(); });
  es.onerror = () => setConn('Reconnecting', 'lost');
}
function syncUrl() {
  const q = new URLSearchParams({ run: runId });
  if (focus) q.set('agent', focus);
  history.replaceState(null, '', `?${q}`);
}

function setFocus(agent, { reveal = false } = {}) {
  focus = !agent || agent === focus ? null : agent;
  syncUrl();
  renderFeed();
  if (snap) { renderRail(); renderStory(); }
  if (reveal) {
    const el = $('#story');
    if (el.getBoundingClientRect().top < 0 || el.getBoundingClientRect().top > innerHeight * 0.6) el.scrollIntoView({ block: 'start' });
  }
}

function chips(withAll) {
  const all = withAll ? `<button type="button" class="chip all" data-agent="" aria-pressed="${!focus}">All agents</button>` : '';
  return all + FEED_AGENTS.map((a) => `<button type="button" class="chip" data-agent="${a}" aria-pressed="${focus === a}"><i></i>${esc(AGENTS[a].name)}</button>`).join('');
}
function setConn(text, cls) { const c = $('#conn'); c.className = `conn ${cls}`; $('.txt', c).textContent = text; }

// ---------------------------------------------------------------- render
function render() {
  renderMeta();
  renderRail();
  renderGate();
  renderStory();
  renderResults();
  renderLog();
}

function ago(iso) {
  if (!iso) return '';
  const s = Math.max(0, Math.round((Date.now() - new Date(iso)) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

function renderMeta() {
  const s = snap;
  const words = { in_progress: 'Running', finished: 'Finished', aborted: 'Aborted' };
  const working = s.stages.find((x) => x.status === 'running');
  const nextText = working ? `Now: ${AGENTS[working.agent].name}` : {
    run_agent: `Next: ${AGENTS[s.next.agent]?.name || s.next.agent} (${s.next.mode})`,
    gate_blocked: 'Waiting for your answers',
    route_feedback: 'Routing feedback',
    stop: 'Stopped',
    done: 'All stages done',
  }[s.next.action] || '';
  const gateDown = s.status === 'in_progress' && s.gate.status === 'blocked';
  $('#runmeta').innerHTML = `<span class="pill ${gateDown ? 'gate' : esc(s.status)}">${gateDown ? 'Stopped at the gate' : esc(words[s.status] || s.status)}</span>
    <span>Testing <b>${esc(s.base_url || s.target)}</b></span>
    <span>Started <b>${new Date(s.created_at).toLocaleString()}</b></span>
    ${s.status === 'in_progress' ? `<span><b>${esc(nextText)}</b></span>` : ''}`;
  document.title = `${s.status === 'in_progress' ? '● ' : ''}QA run ${s.run_id}`;
}

const ICONS = {
  done: '<svg class="ico" viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10.5l4 4 8-9" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  invalid: '<svg class="ico" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
  running: '<svg class="ico" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-dasharray="30 14"><animateTransform attributeName="transform" type="rotate" from="0 10 10" to="360 10 10" dur="1.4s" repeatCount="indefinite"/></circle></svg>',
};
if (matchMedia('(prefers-reduced-motion: reduce)').matches) ICONS.running = ICONS.running.replace(/<animateTransform[^>]*\/>/, '');
ICONS.stopped = ICONS.invalid; ICONS.retrying = ICONS.running; ICONS.feedback = ICONS.running;

function renderRail() {
  const s = snap;
  const gateDown = s.gate.status === 'blocked';
  const n = s.gate.answered.length;
  const [head, sub] = gateDown ? ['Gate closed', 'your answers needed'] : s.gate.status === 'passed' ? ['Gate open', `${n} answer${n === 1 ? '' : 's'} from you`] : s.gate.status === 'clear' ? ['Gate open', 'no blocking questions'] : ['Human gate', 'after requirements'];
  const cls = gateDown ? 'down' : s.gate.status === 'passed' || s.gate.status === 'clear' ? 'passed' : '';
  const cord = `<div class="cord ${cls}" role="img" aria-label="${head}: ${sub}">
      <div class="rope"><div class="knob"></div></div><div class="gate-label"><b>${head}</b>${sub}</div>
    </div>`;
  const tiles = s.stages.map((st) => card(st));
  $('#rail').innerHTML = tiles[0] + cord + tiles.slice(1).join('');
}
$('#rail').addEventListener('click', (ev) => {
  const t = ev.target.closest('.tile');
  if (t && !ev.target.closest('a')) setFocus(t.dataset.agent, { reveal: true });
});

function card(st) {
  const a = AGENTS[st.agent];
  const dots = Array.from({ length: st.max_attempts }, (_, i) => `<i class="${i < st.attempts - (st.status === 'running' ? 1 : 0) ? 'used' : ''} ${st.status === 'running' && i === st.attempts - 1 ? 'cur' : ''}"></i>`).join('');
  const act = st.activity;
  const showAct = act && ['running', 'retrying', 'feedback', 'invalid', 'stopped'].includes(st.status);
  const now = showAct ? `<div class="now ${act.event === 'Blocked' ? 'blocked' : ''}"><span class="tool">${act.event === 'Blocked' ? 'Blocked: ' : ''}${esc(act.tool || '')}</span> <span>${ago(act.ts)} ago</span><code>${esc(act.reason || act.detail || '')}</code></div>` : '';
  const errs = st.validation_errors.length && st.status !== 'running' ? `<ul class="errs">${st.validation_errors.slice(0, 3).map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : '';
  const metrics = st.metrics.length ? `<dl class="metrics">${st.metrics.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : '';
  const progress = st.stage === 'run' ? runProgress() : '';
  const elapsed = st.status === 'running' && st.started_at ? ` for ${ago(st.started_at)}` : '';
  const stateText = st.stage === 'design' && st.status === 'waiting' && snap.gate.status === 'blocked' ? 'Waiting for your answers' : STATUS_TEXT[st.status];
  return `<article class="tile ${focus === st.agent ? 'picked' : ''}" data-agent="${st.agent}" data-status="${st.status}" aria-label="${esc(a.name)}: ${esc(STATUS_TEXT[st.status])}">
    <div class="lamp" aria-hidden="true"></div>
    <div class="head"><span class="num" aria-hidden="true">${a.n}</span><h3><button type="button" class="tile-pick" aria-pressed="${focus === st.agent}" title="Show everything about the ${esc(a.name)}">${esc(a.name)}</button></h3><div class="role">${esc(a.role)}</div></div>
    <div class="state">${ICONS[st.status] || ''}<span>${esc(stateText)}${elapsed}</span></div>
    <div class="attempts" title="Attempts used out of ${st.max_attempts} (1 + 2 retries)">${dots}<span>${st.attempts}/${st.max_attempts} attempts</span></div>
    ${st.mode && !['done', 'waiting'].includes(st.status) ? `<div class="mode">Mode: ${esc(st.mode)}</div>` : ''}
    ${resets(st)}
    ${progress}${now}${errs}${metrics}
  </article>`;
}

function resets(st) {
  const n = (st.history || []).filter((h) => h.mode === 'human-reset').length;
  return n ? `<div class="reset-note" title="${esc(st.history.filter((h) => h.mode === 'human-reset').map((h) => h.reason).join('\n'))}">Attempts reset by you ${n === 1 ? 'once' : `${n} times`}</div>` : '';
}

function runProgress() {
  const ps = snap.progress;
  if (!ps.length) return '';
  const label = { 'playwright-report': 'Full run', 'rerun-1': 'Re-running failures' };
  return `<div class="bars">${ps.map((p) => {
    const tot = Math.max(p.total, 1);
    const live = !p.finished_at;
    return `<div class="bar"><div>${label[p.report] || p.report}${live ? '' : ' (finished)'}: <b>${p.done} of ${p.total}</b>, ${p.passed} passed, ${p.failed} failed</div>
      <div class="meter" role="progressbar" aria-valuemin="0" aria-valuemax="${p.total}" aria-valuenow="${p.done}"><span class="p" style="width:${(p.passed / tot) * 100}%"></span><span class="f" style="width:${(p.failed / tot) * 100}%"></span></div>
      ${live && p.running.length ? `<ul class="running-list">${p.running.slice(0, 3).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}</div>`;
  }).join('')}</div>`;
}

function renderGate() {
  const g = snap.gate;
  const panel = $('#gate-panel');
  if (g.status === 'blocked') {
    panel.hidden = false;
    panel.className = 'gate-panel';
    const cmd = `/qa-run --resume ${snap.run_id} ${g.questions.map((q) => `${q.issue_id}: <answer>`).join('; ')}`;
    panel.innerHTML = `<div class="hazard" aria-hidden="true"></div><h2>Test design is waiting for your answers</h2>
      <p>${esc(g.reason || '')}. Answer in Claude Code; the pipeline only accepts answers you type there.</p>
      <ol>${g.questions.map((q) => `<li><code>${esc(q.issue_id)}</code> <span class="why">${esc(q.why_blocking || '')}, affects ${esc((q.requirement_ids || []).join(', '))}</span><div class="q">${esc(q.question)}</div>${q.proposed_default ? `<div class="def">Analyst's suggestion: ${esc(q.proposed_default)}</div>` : ''}</li>`).join('')}</ol>
      <div class="resume"><code id="resume-cmd">${esc(cmd)}</code><button class="btn" id="copy-cmd" type="button">Copy command</button></div>`;
    $('#copy-cmd').onclick = async () => { try { await navigator.clipboard.writeText(cmd); $('#copy-cmd').textContent = 'Copied'; } catch { $('#copy-cmd').textContent = 'Copy failed'; } };
  } else if (g.answered.length) {
    panel.hidden = false;
    panel.className = 'gate-panel passed';
    panel.innerHTML = `<details><summary><b>Gate passed with ${g.answered.length} answer${g.answered.length === 1 ? '' : 's'} from you</b></summary>
      <ol>${g.answered.map((a) => `<li><code>${esc(a.issue_id)}</code> ${esc(a.question)}<div class="def">You answered: ${esc(a.answer)}</div></li>`).join('')}</ol></details>`;
  } else panel.hidden = true;
}

function renderResults() {
  const s = snap;
  const el = $('#results');
  if (!s.summary) {
    const p = s.progress.at(-1);
    const live = p ? `<div class="counts live-counts"><span><b>${p.done}</b> of ${p.total} run</span><span class="c-pass"><b>${p.passed}</b> passed</span><span class="c-fail"><b>${p.failed}</b> failed</span></div>` : '';
    const note = p ? (p.finished_at ? 'The test run has finished; classification by the Test Analyst is in progress or next.' : 'Live counts from the Test Runner. Failures are classified when the Test Analyst finishes.')
      : `Results appear when the Test Analyst finishes. ${s.stages[2].metrics.length ? 'The test run has finished; classification is in progress or next.' : ''}`;
    el.innerHTML = `${live}<p class="empty">${note}</p>${feedbackHtml()}`;
    return;
  }
  const by = s.summary.by_classification;
  const failed = s.summary.failed || 0;
  const bar = Object.entries(CLASS_COLORS).filter(([k]) => by[k]).map(([k, c]) => `<span style="width:${(by[k] / Math.max(failed, 1)) * 100}%;background:${c}" title="${CLASS_TEXT[k]}: ${by[k]}"></span>`).join('');
  const sevRank = { critical: 0, major: 1, minor: 2, trivial: 3 };
  const findings = [...s.findings].sort((a, b) => (sevRank[a.severity] ?? 9) - (sevRank[b.severity] ?? 9));
  const reqs = [...new Set(s.traceability.map((r) => r.requirement_id))];
  const counts = s.traceability.reduce((m, r) => ((m[r.verdict] = (m[r.verdict] || 0) + 1), m), {});
  el.innerHTML = `
    ${s.verdict ? `<p class="verdict"><b>Verdict.</b> ${esc(s.verdict)}</p>` : ''}
    <div class="counts"><span><b>${s.summary.tests_total}</b> tests</span><span class="c-pass"><b>${s.summary.passed}</b> passed</span><span class="c-fail"><b>${failed}</b> failed</span></div>
    <div class="classbar" role="img" aria-label="Failures by classification">${bar}</div>
    <ul class="legend">${Object.entries(CLASS_TEXT).map(([k, t]) => `<li style="--c:${CLASS_COLORS[k]}"><i></i>${t} ${by[k] || 0}</li>`).join('')}</ul>
    <h3>Findings (${findings.length})</h3>
    <ul class="findings">${findings.map((f) => `<li><code>${esc(f.id)}</code><span class="sev ${esc(f.severity || '')}">${esc(f.severity || CLASS_TEXT[f.classification])}</span>
      <span>${f.report ? `<a href="/api/runs/${encodeURIComponent(s.run_id)}/file?path=${encodeURIComponent(f.report)}" target="_blank" rel="noopener">${esc(f.title)}</a>` : esc(f.title)}
      ${f.route_to !== 'human' ? `<span class="route">→ ${esc(AGENTS[f.route_to]?.name || f.route_to)}</span>` : ''}</span></li>`).join('')}</ul>
    <h3>Acceptance criteria (${s.traceability.length})</h3>
    <ul class="legend">${['passed', 'failed', 'mixed', 'not_executed', 'waived'].map((v) => `<li><i class="cell v-${v}" style="width:12px;height:12px"></i>${v.replace('_', ' ')} ${counts[v] || 0}</li>`).join('')}</ul>
    <div class="grid-wrap">${reqs.map((r) => `<div class="reqrow"><code>${esc(r)}</code><div class="cells">${s.traceability.filter((x) => x.requirement_id === r).map((x) => `<span class="cell v-${x.verdict}" title="${esc(x.ac_id)}: ${esc(x.verdict)}"></span>`).join('')}</div></div>`).join('')}</div>
    ${feedbackHtml()}`;
}

function feedbackHtml() {
  if (!snap.feedback_rounds.length) return '';
  const name = { requirements: 'Requirements Analyst', design: 'Test Designer', run: 'Test Runner' };
  return `<h3>Feedback loops</h3><ul class="feedbacks">${snap.feedback_rounds.map((r) => `<li>Round ${r.round}: findings sent to ${r.targets.map((t) => `${name[t]}${r.consumed?.[t] ? ' (re-ran)' : ' (pending)'}`).join(', ')}</li>`).join('')}</ul>`;
}

function renderLog() {
  const l = snap.log;
  $('#log-count').textContent = l.length ? `${l.length} entries` : '';
  $('#loglist').innerHTML = l.map((x) => `<li>${esc(x)}</li>`).join('');
}

// ---------------------------------------------------------------- feed
function describe(e) {
  if (e.event === 'SubagentStart') return { cls: 'milestone', html: `Started ${esc(AGENTS[e.agent]?.name || e.agent)}` };
  if (e.event === 'SubagentStop') return { cls: 'milestone', html: `Finished ${esc(AGENTS[e.agent]?.name || e.agent)}` };
  if (e.event === 'Blocked') return { cls: 'blocked', html: `<b>Blocked ${esc(e.tool)}</b> ${esc(e.reason || '')}` };
  if (e.event === 'UserPromptSubmit') return { cls: 'human', html: `<b>You</b> <code>${esc(e.detail)}</code>` };
  if (e.event === 'Stop') return { cls: 'milestone', html: 'Orchestrator turn ended' };
  if (e.event === 'PreToolUse') {
    if (e.tool === 'Agent' || e.tool === 'Task') return { cls: 'milestone', html: `Launching <b>${esc(AGENTS[e.detail]?.name || e.detail)}</b>` };
    return { cls: '', html: `<b>${esc(e.tool)}</b> <code>${esc(e.detail || '')}</code>` };
  }
  if (e.event === 'PostToolUse' || e.event === 'PostToolUseFailure') return e.ok === false ? { cls: 'failed', html: `<b>${esc(e.tool)}</b> <code>${esc(e.error || e.detail || '')}</code>` } : null;
  return null;
}

function renderFeed() {
  $('#filters').innerHTML = chips(true);
  $('#filters').onclick = (ev) => { const b = ev.target.closest('.chip'); if (b) setFocus(b.dataset.agent, { reveal: true }); };
  const rows = [];
  for (let i = events.length - 1; i >= 0 && rows.length < 400; i--) {
    const e = events[i];
    if (focus && e.agent !== focus) continue;
    const d = describe(e);
    if (!d) continue;
    const t = new Date(e.ts);
    rows.push(`<li class="${d.cls}" data-agent="${esc(e.agent)}"><time datetime="${esc(e.ts)}">${t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}</time><span class="who"><i></i>${esc(AGENTS[e.agent]?.name || e.agent)}</span><span class="what">${d.html}</span></li>`);
  }
  $('#feed').innerHTML = rows.join('');
  $('#feed-empty').hidden = rows.length > 0;
  $('#feed-empty').textContent = focus ? `No activity from the ${AGENTS[focus].name} in this run yet.` : 'No activity recorded for this run yet. Agent actions appear here as they happen.';
}

// ---------------------------------------------------------------- story
// Every launch of every stage in time order, with the reason it ran, and the
// loop-backs between stages that explain why an earlier agent ran again.
const STAGE_NAME = { requirements: 'Requirements Analyst', design: 'Test Designer', run: 'Test Runner', analysis: 'Test Analyst' };
const OUTPUT = { requirements: 'requirements', design: 'test plan', run: 'test results', analysis: 'analysis' };
const MODE_TEXT = {
  initial: 'First pass',
  feedback: 'Sent back to fix its work',
  'upstream-changed': 'Redone on new input',
  'fix-validation': 'Fixing a rejected handoff',
  'incorporate-gate-answers': 'Merging your answers',
  'human-reset': 'Attempts reset by you',
};
const FIRST_PASS = {
  requirements: 'Read the sources and explored the running site to write testable requirements, and listed the questions it could not answer on its own.',
  design: 'Turned the requirements into a test plan: a risk level per requirement and test cases for each acceptance criterion.',
  run: 'Wrote Playwright specs from the test plan, ran them, and re-ran the failures to tell steady failures from intermittent ones.',
  analysis: 'Read the raw test reports, classified every failure (product bug, test bug, flaky test, environment, requirement gap) and decided who must fix each one.',
};
const CLASS_ONE = { test_bug: 'test bug', flaky_test: 'flaky test', requirement_gap: 'requirement gap', environment_problem: 'environment problem', product_bug: 'product bug' };
const OWNS = {
  'test-runner': 'The Test Runner wrote those specs, so it fixes them.',
  'test-designer': 'The Test Designer wrote those test cases, so it fixes them.',
  'requirements-analyst': 'The Requirements Analyst wrote those requirements, so it fixes them.',
};
const CLASS_WHY = {
  test_bug: 'the test itself checks the wrong thing',
  flaky_test: 'it passes and fails without any change to the site',
  requirement_gap: 'the requirements miss or misstate something',
  environment_problem: 'the test environment, not the site, caused the failure',
  product_bug: 'the site does not do what the requirements say',
};
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const hhmm = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
function span(a, b) {
  if (!a || !b) return '';
  const s = Math.max(0, Math.round((new Date(b) - new Date(a)) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}
const names = (list) => list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;

function whyText(st, r) {
  const up = [...new Map(r.upstream.map((u) => [u.stage, u])).values()];
  const upText = up.map((u) => `${STAGE_NAME[u.stage]} (attempt ${u.attempt})`);
  switch (r.mode) {
    case 'initial': return FIRST_PASS[st.stage];
    case 'feedback': {
      const n = r.findings?.length || 0;
      const also = up.length ? ` It also picked up the new ${names(up.map((u) => OUTPUT[u.stage]))} from ${names(upText)}.` : '';
      return `The Test Analyst traced ${plural(n, 'failure')} back to this agent's own work, not to the site, and sent ${n === 1 ? 'it' : 'them'} back in loop-back round ${r.round ?? '?'}. It ran again to fix ${n === 1 ? 'it' : 'them'}.${also}`;
    }
    case 'upstream-changed':
      return `${up.length ? names(upText) : 'An earlier stage'} re-ran and rewrote the ${names((up.length ? up : [{ stage: 'run' }]).map((u) => OUTPUT[u.stage]))}. The ${OUTPUT[st.stage]} built from the old version was out of date, so it ran again on the new input.`;
    case 'fix-validation': return 'Its previous handoff file failed the pipeline validator, so the next stage could not trust it. It ran again to repair the file.';
    case 'incorporate-gate-answers': {
      const n = snap.gate.answered.length;
      return `You answered ${plural(n, 'blocking question')} at the gate. It ran again to write your answers into the requirements, because test design may only start from requirements with no open blocking questions. This pass does not use up a retry.`;
    }
    case 'human-reset': return `You reset its attempt counter${r.previous_attempts != null ? ` after ${plural(r.previous_attempts, 'attempt')}` : ''}${r.reason ? `: ${r.reason}` : ''}.`;
    default: return '';
  }
}

function attemptItem(st, r, max) {
  const a = AGENTS[st.agent];
  if (r.mode === 'human-reset') {
    return `<li class="ev reset" data-agent="${st.agent}"><div class="when"><time>${hhmm(r.at)}</time></div><div class="body">
      <div class="ttl"><i></i><b>${esc(a.name)}</b><span class="mode">${MODE_TEXT[r.mode]}</span></div><p class="why">${esc(whyText(st, r))}</p></div></li>`;
  }
  const facts = [r.tools ? plural(r.tools, 'tool call') : '', r.failed_tools ? `${r.failed_tools} failed` : '', r.blocked ? `${r.blocked} blocked by a guard` : ''].filter(Boolean).join(' · ');
  const live = !r.ended_at && st.status === 'running' && r === st.runs.at(-1);
  const asks = (r.findings || []).map((f) => `<li><code>${esc(f.id)}</code> <span class="cls" style="--c:${CLASS_COLORS[f.classification] || 'var(--face-3)'}"><i></i>${esc(CLASS_TEXT[f.classification] || f.classification)}</span> ${esc(f.title)}
      <dl><dt>Asked to</dt><dd>${esc(f.action || '')}</dd>${f.change ? `<dt>Changed</dt><dd>${esc(f.change)}</dd>` : ''}</dl></li>`).join('');
  const resCls = r.outcome === 'valid' ? 'ok' : r.outcome ? 'bad' : '';
  const result = r.summary || r.outcome
    ? `<p class="res"><span class="lbl">Result</span>${r.outcome ? `<span class="outcome ${resCls}">${r.outcome === 'valid' ? 'Handoff valid' : esc(r.outcome)}</span>` : ''}${esc(r.summary || '')}</p>`
    : live ? '<p class="res"><span class="lbl">Result</span>Still working</p>' : '';
  return `<li class="ev m-${esc(r.mode)}" data-agent="${st.agent}">
    <div class="when"><time datetime="${esc(r.at)}">${hhmm(r.at)}</time>${r.ended_at ? `<span>${span(r.started_at || r.at, r.ended_at)}</span>` : live ? '<span>working</span>' : ''}</div>
    <div class="body">
      <div class="ttl"><i></i><b>${esc(a.name)}</b><span class="att">${r.mode === 'incorporate-gate-answers' ? 'merge pass' : `attempt ${r.attempt} of ${max}`}</span><span class="mode">${MODE_TEXT[r.mode] || esc(r.mode)}</span></div>
      <p class="why"><span class="lbl">Why</span>${esc(whyText(st, r))}</p>
      ${asks ? `<ul class="asks">${asks}</ul>` : ''}
      ${result}
      ${facts ? `<div class="facts">${facts}</div>` : ''}
    </div></li>`;
}

function loopItem(r, at, analystAttempt) {
  const by = {};
  for (const f of r.findings) (by[f.route_to] ||= []).push(f);
  const groups = Object.entries(by).map(([agent, fs]) => {
    const counts = {};
    for (const f of fs) counts[f.classification] = (counts[f.classification] || 0) + 1;
    const kinds = Object.entries(counts).map(([k, n]) => `${plural(n, CLASS_ONE[k] || k)} (${CLASS_WHY[k] || ''})`);
    return `<li data-agent="${esc(agent)}"><span class="to"><i></i>To the <b>${esc(AGENTS[agent]?.name || agent)}</b>: ${fs.map((f) => esc(f.id)).join(', ')}.</span>
      <span class="because">${esc(names(kinds))}. ${esc(OWNS[agent] || '')}</span></li>`;
  }).join('');
  const pending = r.targets.filter((t) => !r.consumed?.[t]);
  const why = r.round === 1
    ? `The Test Analyst${analystAttempt ? ` (attempt ${analystAttempt})` : ''} found failures caused by the pipeline's own work, not by the site. The orchestrator does not report these as bugs. It sends each one back to the agent that made it, and every later stage runs again on the fixed output. Product bugs are never sent back; they go to you as bug reports.`
    : `The Test Analyst${analystAttempt ? ` (attempt ${analystAttempt})` : ''} still found failures caused by the pipeline's own work, so they go back again, under the same rule as round 1.`;
  return `<li class="ev loop" data-agent="test-analyst">
    <div class="when">${at ? `<time>${hhmm(at)}</time>` : ''}</div>
    <div class="body">
      <div class="ttl"><svg class="ico" viewBox="0 0 20 20" aria-hidden="true"><path d="M16 5v5a3 3 0 0 1-3 3H5m3-4l-4 4 4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square"/></svg><b>Loop back, round ${r.round}</b></div>
      <p class="why">${why}</p>
      <ul class="routes">${groups}</ul>
      ${pending.length ? `<p class="res">Waiting to re-run: ${pending.map((t) => esc(STAGE_NAME[t])).join(', ')}</p>` : ''}
    </div></li>`;
}

function storyItems() {
  const s = snap;
  const items = [];
  const max = s.stages[0].max_attempts;
  for (const st of s.stages) for (const r of st.runs || []) items.push({ at: r.at, agents: [st.agent], html: attemptItem(st, r, max) });
  // the gate sits just before the merge pass that wrote the answers in
  const merge = s.stages[0].runs?.find((r) => r.mode === 'incorporate-gate-answers');
  if (s.gate.answered.length) {
    const at = merge ? new Date(new Date(merge.at) - 1).toISOString() : null;
    items.push({ at: at || s.stages[0].runs?.[0]?.at || s.created_at, agents: ['human', 'requirements-analyst'], html: `<li class="ev gate" data-agent="human"><div class="when">${merge ? `<time>${hhmm(merge.at)}</time>` : ''}</div><div class="body">
      <div class="ttl"><i></i><b>You, at the gate</b><span class="mode">${plural(s.gate.answered.length, 'answer')}</span></div>
      <p class="why">The Requirements Analyst could not settle ${plural(s.gate.answered.length, 'question')} from the sources, and guessing would have made the tests assert things nobody decided. The pipeline stopped until you answered: ${s.gate.answered.map((a) => esc(a.issue_id)).join(', ')}.</p></div></li>` });
  }
  // a loop-back sits just before the first stage that consumed it
  const analysis = s.stages.find((x) => x.stage === 'analysis').runs || [];
  for (const r of s.feedback_rounds) {
    const consumers = s.stages.flatMap((st) => (st.runs || []).filter((x) => x.round === r.round));
    const first = consumers.map((x) => x.at).sort()[0];
    const before = first ? analysis.filter((x) => x.at < first).at(-1) : analysis.at(-1);
    const at = first ? new Date(new Date(first) - 1).toISOString() : (before?.ended_at || before?.at || s.updated_at);
    const agents = ['test-analyst', 'orchestrator', ...r.findings.map((f) => f.route_to)];
    items.push({ at, agents, html: loopItem(r, before?.ended_at, before?.attempt) });
  }
  items.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  // findings that were never fixed because their agent ran out of attempts
  const capped = s.findings.filter((f) => {
    const st = s.stages.find((x) => x.agent === f.route_to);
    return st && st.stage !== 'analysis' && st.attempts >= st.max_attempts;
  });
  if (capped.length && (s.status !== 'in_progress' || s.next.action === 'done')) {
    const who = [...new Set(capped.map((f) => AGENTS[f.route_to].name))];
    items.push({ at: s.updated_at, agents: ['orchestrator', ...capped.map((f) => f.route_to)], html: `<li class="ev stop" data-agent="orchestrator"><div class="when"><time>${hhmm(s.updated_at)}</time></div><div class="body">
      <div class="ttl"><i></i><b>Loop stopped</b><span class="mode">retry cap</span></div>
      <p class="why">${capped.map((f) => esc(f.id)).join(', ')} still point at the pipeline's own work, but the ${esc(names(who))} ${who.length === 1 ? 'has' : 'have'} used all ${max} attempts. The pipeline stops looping here so a bad test cannot loop forever; these are left for you in the results.</p></div></li>` });
  }
  return items;
}

function agentCard() {
  if (!focus) return '';
  const a = AGENTS[focus];
  const st = snap.stages.find((x) => x.agent === focus);
  let body = '';
  if (st) {
    const act = st.activity;
    body = `<div class="ac-state" data-status="${st.status}">${ICONS[st.status] || ''}<span>${esc(STATUS_TEXT[st.status])}</span><span class="dim">${st.attempts} of ${st.max_attempts} attempts used</span>${st.runs?.length ? `<span class="dim">${plural(st.runs.filter((r) => r.mode !== 'human-reset').length, 'launch', 'launches')}</span>` : ''}</div>
      ${act && ['running', 'retrying', 'feedback'].includes(st.status) ? `<div class="now"><span class="tool">${esc(act.tool || '')}</span> <span>${ago(act.ts)} ago</span><code>${esc(act.reason || act.detail || '')}</code></div>` : ''}
      ${st.validation_errors.length ? `<ul class="errs">${st.validation_errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
      ${st.metrics.length ? `<dl class="ac-metrics">${st.metrics.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}`;
  } else if (focus === 'orchestrator') {
    const n = snap.next;
    body = `<p class="ac-text">Runs no tests itself. It launches each agent, checks every handoff file with the validator, stops at the gate for your answers, and routes the Test Analyst's findings back to the agent that caused them. Each stage gets ${snap.stages[0].max_attempts} attempts.</p>
      <p class="ac-text"><b>${snap.status === 'in_progress' ? 'Next step' : 'Final state'}:</b> ${esc(n.reason || n.action)}</p>
      ${snap.log.length ? `<ol class="loglist">${snap.log.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}`;
  } else if (focus === 'human') {
    const typed = events.filter((e) => e.event === 'UserPromptSubmit').length;
    body = `<p class="ac-text">You are the gate between requirements and test design, and the owner of every product bug. ${plural(snap.gate.answered.length, 'answer')} at the gate, ${plural(typed, 'message')} typed during this run.</p>
      ${snap.gate.answered.length ? `<ol class="answers">${snap.gate.answered.map((x) => `<li><code>${esc(x.issue_id)}</code> ${esc(x.question)}<div class="def">You answered: ${esc(x.answer)}</div></li>`).join('')}</ol>` : ''}`;
  }
  return `<div class="agent-card" data-agent="${focus}">
    <div class="ac-head"><i></i><h3>${esc(a.name)}</h3>${a.role ? `<span class="role">${esc(a.role)}</span>` : ''}<button type="button" class="btn ghost" id="ac-close">Show all agents</button></div>
    ${body}</div>`;
}

function renderStory() {
  $('#story-filters').innerHTML = chips(true);
  $('#story-filters').onclick = (ev) => { const b = ev.target.closest('.chip'); if (b) setFocus(b.dataset.agent); };
  $('#story-h').textContent = focus ? `${AGENTS[focus].name}: what it did and why` : 'Run story';
  $('#agent-card').innerHTML = agentCard();
  const close = $('#ac-close');
  if (close) close.onclick = () => setFocus(null);
  const items = storyItems().filter((x) => !focus || focus === 'orchestrator' || x.agents.includes(focus));
  $('#storylist').innerHTML = items.length ? items.map((x) => x.html).join('') : '<li class="empty">Nothing has run yet.</li>';
}

// refresh relative times
setInterval(() => { if (snap && snap.status === 'in_progress') renderRail(); }, 5000);
loadRuns();
