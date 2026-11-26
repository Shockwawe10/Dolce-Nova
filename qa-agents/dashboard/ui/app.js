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
const hidden = new Set();

// ---------------------------------------------------------------- runs
async function loadRuns() {
  const runs = await (await fetch('/api/runs')).json();
  const pick = $('#run-picker');
  if (!runs.length) { $('#main').hidden = true; $('#no-runs').hidden = false; setTimeout(loadRuns, 3000); return; }
  $('#main').hidden = false; $('#no-runs').hidden = true;
  if (!runId || !runs.some((r) => r.id === runId)) runId = (runs.find((r) => r.current && r.status === 'in_progress') || runs[0]).id;
  pick.innerHTML = runs.map((r) => `<option value="${esc(r.id)}" ${r.id === runId ? 'selected' : ''}>${esc(r.id)}${r.status === 'in_progress' ? ' (running)' : ''}</option>`).join('');
  pick.onchange = () => { runId = pick.value; history.replaceState(null, '', `?run=${encodeURIComponent(runId)}`); connect(); };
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
function setConn(text, cls) { const c = $('#conn'); c.className = `conn ${cls}`; $('.txt', c).textContent = text; }

// ---------------------------------------------------------------- render
function render() {
  renderMeta();
  renderRail();
  renderGate();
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
  return `<article class="tile" data-agent="${st.agent}" data-status="${st.status}" aria-label="${esc(a.name)}: ${esc(STATUS_TEXT[st.status])}">
    <div class="lamp" aria-hidden="true"></div>
    <div class="head"><span class="num" aria-hidden="true">${a.n}</span><h3>${esc(a.name)}</h3><div class="role">${esc(a.role)}</div></div>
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
  const agents = ['orchestrator', 'requirements-analyst', 'test-designer', 'test-runner', 'test-analyst', 'human'];
  $('#filters').innerHTML = agents.map((a) => `<button type="button" class="chip" data-agent="${a}" aria-pressed="${!hidden.has(a)}"><i></i>${esc(AGENTS[a].name)}</button>`).join('');
  $('#filters').onclick = (ev) => { const b = ev.target.closest('.chip'); if (!b) return; const a = b.dataset.agent; hidden.has(a) ? hidden.delete(a) : hidden.add(a); renderFeed(); };
  const rows = [];
  for (let i = events.length - 1; i >= 0 && rows.length < 400; i--) {
    const e = events[i];
    if (hidden.has(e.agent)) continue;
    const d = describe(e);
    if (!d) continue;
    const t = new Date(e.ts);
    rows.push(`<li class="${d.cls}" data-agent="${esc(e.agent)}"><time datetime="${esc(e.ts)}">${t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}</time><span class="who"><i></i>${esc(AGENTS[e.agent]?.name || e.agent)}</span><span class="what">${d.html}</span></li>`);
  }
  $('#feed').innerHTML = rows.join('');
  $('#feed-empty').hidden = rows.length > 0;
}

// refresh relative times
setInterval(() => { if (snap && snap.status === 'in_progress') renderRail(); }, 5000);
loadRuns();
