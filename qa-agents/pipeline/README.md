# Pipeline

What ties the four agents together and keeps them honest. You don't need to touch it to use
the kit.

| File | What it is |
|---|---|
| `state.mjs` | The state machine: which agent goes next, the human gate, retries (at most 2 per stage), feedback loops. Also starts a run (`init`) and the dashboard |
| `validate.mjs` | Checks each handoff against its contract (the schema in the agent's folder) and against the other files: verbatim expected results, depth following risk, results matching the raw reports, and more |
| `setup.mjs` | Points the kit at a project: detects how to start it and its address, or takes `--url` |
| `static-server.mjs` | Serves plain HTML projects |
| `update.mjs` | `npm run update-kit`: updates the kit's own files from its repository, keeps your config, requirements, tests and runs |
| `lib/` | Shared helpers: the run-folder layout (`common.mjs`), project detection, starting the app, the Shopify storefront password |
| `tests/` | Tests for all of the above: `npm run test:validator` |

The hooks in `.claude/hooks/` call into this folder on every agent action: the guard
(`guard.mjs`) uses `state.mjs` to refuse out-of-order launches, and the stop check
(`stop-validate.mjs`) uses `validate.mjs`.
