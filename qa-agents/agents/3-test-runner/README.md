# 3. Test Runner

Writes the automated cases as Playwright + TypeScript specs (page objects, role-based
locators, test data, axe accessibility checks), runs them once, and re-runs failures to
tell intermittent failures from consistent ones. Reports facts only, never verdicts.

**Model:** Sonnet, medium effort · **Instructions:** `.claude/agents/test-runner.md`

| File | What it is |
|---|---|
| `results.schema.json` | The contract: what `results.json` must contain |
| `run-tests.mjs` | Runs the suite (JSON + JUnit reports, traces, screenshots and video on failure), re-runs failures with `--repeat-each`, builds `results.json` |
| `build-results.mjs` | Builds `results.json` from the raw reports, so the runner can't edit the outcome |
| `progress-reporter.mjs` | Live test progress for the dashboard |

**Reads:** `runs/<run>/2-design/test-plan.json`, the exploration snapshots, the project's code (for stable locators only)
**Writes:** `tests/` (specs, page objects, data) and `runs/<run>/3-run/` (raw reports, `artifacts/`, `results.json`)
