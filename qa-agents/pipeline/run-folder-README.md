# Runs

One folder per run, named `<date>-<time>-<target>`. Inside, in the order the run happened:

```
summary.md          start here: verdict, bugs, what's covered
1-requirements/     Requirements Analyst: requirements.json/.md, sources/, exploration/
gate/               the questions you answered (decision.json) and what you typed
2-design/           Test Designer: test-plan.json, test-plan.md (checklist)
3-run/              Test Runner: raw Playwright reports, results.json, artifacts/ (traces, screenshots, videos)
4-analysis/         Test Analyst: analysis.json, bugs/ (one report per product bug)
pipeline/           bookkeeping: state, activity log, orchestrator log, feedback rounds
```

Open a trace with `npx playwright show-trace runs/<run>/3-run/artifacts/<test>/trace.zip`.
This folder is git-ignored; keep what you need (summary.md, bugs/) elsewhere.
