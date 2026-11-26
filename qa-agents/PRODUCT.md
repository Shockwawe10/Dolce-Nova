# Product

<!-- impeccable:product-schema 1 -->

Scope: the QA agents kit (`qa-agents/`, upstream repo Shockwawe10/Agent_System) and its run dashboard. This record is app-specific; it does not describe the project the kit sits in (here, the Dolce Nova coffee site).

## Platform

web

## Users

The developer who started the run, usually alone. The dashboard sits open in a browser beside Claude Code while a `/qa-run` works, and they glance at it to see where the run is. They step in when the human gate blocks on their answers, and read the results when the run finishes. They are technical and know the four agents and the kit's vocabulary (stage, handoff, gate, retry, feedback round).

## Product Purpose

Four Claude Code agents take a site from requirements to a classified, traceable Playwright run: Requirements Analyst, then the human gate (your answers), then Test Designer, Test Runner and Test Analyst. The dashboard (`dashboard/server.mjs`, http://localhost:4900, opened automatically by `/qa-run`) follows one run live over server-sent events and lets the user switch between runs. Success means the user always knows what the run is doing without reading Claude Code's transcript, never misses a blocked gate, and can read the outcome (verdict, failures by cause, findings with bug reports, acceptance-criteria coverage) in one place.

## Positioning

The pipeline is enforced, not just suggested: stages run in order, each handoff must validate against its schema, the gate accepts only answers the human typed, each stage gets at most 2 retries, and hooks block tools an agent may not use. The dashboard is where that enforcement becomes visible: blocked tool calls, failed validations, attempt counts and the gate are first-class information.

## Operating Context

- Runs locally on Windows, macOS and Linux; served by a Node server with no build step (plain `index.html`, `style.css`, `app.js`).
- Data: `/api/runs`, `/api/runs/<id>/events`, `/api/runs/<id>/stream` (SSE `snapshot` and `events`), and `/api/runs/<id>/file` for bug reports.
- Gate answers are typed in Claude Code, never in the dashboard; the dashboard only shows the questions and a copyable `/qa-run --resume` command.
- Stops by itself after two idle hours; `npm run dashboard` starts it by hand.

## Capabilities and Constraints

- Shows: run picker, connection state, run status and target, the five-position pipeline (four stages plus the gate) with per-stage status (waiting, next, running, retrying, feedback, done, invalid, stopped), attempts out of max, mode, current tool activity, validation errors and metrics; live test progress bars; gate questions with the analyst's suggested defaults; results (verdict, counts, classification bar, findings sorted by severity, traceability cells per requirement, feedback rounds); filterable activity feed by agent; orchestrator log; empty state with no runs.
- Agent identity colours are mirrored from each agent's `color` field in `.claude/agents/*.md`.
- `npm run update-kit` replaces `dashboard/` wholesale; durable changes must go upstream to the kit repo.
- Read-only: the dashboard never writes run files or accepts answers.

## Evidence on Hand

Real run data lives under `runs/<run-id>/`. The dashboard has no screenshots, testimonials or marketing copy, and none should be invented.

## Product Principles

1. State first: what is happening now, and whether the user is needed, reads in one glance.
2. Enforcement is visible: blocks, failed checks and retries are shown plainly, never smoothed over.
3. The human's turn is unmistakable, and acting on it is one copy away.
4. Facts from the run, never decoration: every number and label traces to a run file.

## Accessibility & Inclusion

Keyboard-operable controls, visible focus, live regions for connection and run state, reduced-motion support, and status never conveyed by colour alone (the incumbent already does these; keep them).
