# 1. Requirements Analyst

Turns raw material into testable requirements: Given/When/Then acceptance criteria with IDs,
a risk score for each requirement, and the questions a human must answer before tests are
designed.

**Model:** Opus 5.5, medium effort · **Instructions:** `.claude/agents/requirements-analyst.md`

| File | What it is |
|---|---|
| `requirements.schema.json` | The contract: what `requirements.json` must contain |
| `fetch-sources.mjs` | Copies the requirement documents (and the baseline) into the run |
| `explore.mjs` | Opens the site in a browser: page structure, forms, network calls, saved page text, page discovery |
| `code-map.mjs` | Maps the project's code: routes, test IDs, limits worth asking about, often-changed files |
| `baseline-requirements.md` | General standards for any website (links, errors, accessibility, forms, mobile, shop prices) |

**Reads:** your documents, the live site, the project's code (as hints only)
**Writes:** `runs/<run>/1-requirements/` (`requirements.json`, `requirements.md`, `sources/`, `exploration/`)
**Then:** the run stops at `gate/` if anything needs your answer
