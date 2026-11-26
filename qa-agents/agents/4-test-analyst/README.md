# 4. Test Analyst

Decides what each failure means, from the raw reports, traces and logs (not from the
runner's summary): product bug, test bug, flaky test, environment problem or requirement gap.
Writes bug reports with reproduction steps and trace links, builds the traceability matrix
(requirement → case → spec → result), and sends findings back to the agent that should fix
them.

**Model:** Sonnet, medium effort · **Instructions:** `.claude/agents/test-analyst.md`

| File | What it is |
|---|---|
| `analysis.schema.json` | The contract: what `analysis.json` must contain |
| `raw-index.mjs` | Lists every non-passing test from the raw reports, and the traceability rows |
| `trace-extract.mjs` | Turns Playwright traces into readable evidence: actions, network, console |
| `render-summary.mjs` | Writes `summary.md` from `analysis.json` |

**Reads:** `runs/<run>/3-run/` (raw reports and artifacts), the requirements and the plan, the project's code (to point at a likely cause)
**Writes:** `runs/<run>/4-analysis/` (`analysis.json`, `bugs/`) and `runs/<run>/summary.md`
