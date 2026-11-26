---
version: 1
slug: "dashboard-ui-index-html"
primary_target: "dashboard/ui/index.html"
related_targets: ["dashboard/ui/style.css","dashboard/ui/app.js"]
---

# QA run monitor (dashboard/ui)

Mode: Operate. Audience: the developer who started the run, glancing at it beside Claude Code; steps in when the gate blocks, reads results at the end. All four jobs matter equally: where the run is now, the gate needs me, reading the results, the activity trail.
Constraints: plain HTML/CSS/JS, no build step, served by dashboard/server.mjs; read-only; answers are typed in Claude Code only; keep every existing state, filter, live region and reduced-motion behaviour. Build path: code-led (Operate). Upstream: once approved, the same change goes to Shockwawe10/Agent_System (update-kit replaces dashboard/).

## Direction contract

THESIS: The pipeline is a production line on an andon board: each stage a station lit by its state, the human gate the stop cord that halts the line until you clear it. Refuses the category default of neutral cards with small status pills.

OWN-WORLD: Powder-coated steel enclosure (near-black graphite ground, raised steel panels, hairline seams), lamp colours that do real jobs only: green done, amber working, red failed/blocked, blue next, yellow-black striped cord for the gate. Big condensed stencil station numerals; Archivo for UI, Archivo Narrow for numerals and panel labels, JetBrains Mono for tools, paths and ids. Light warm-white face for text.

STORY: At a glance the user sees which station is lit, whether the cord is pulled, and test progress; when the cord is pulled the questions and a one-click resume command take over; at the end the shift report gives verdict, failures by cause, findings and coverage; the line log traces every action and block.

FIRST VIEWPORT: Top bar: title, run select, run status, target, start time, live indicator. Row of five: station tiles 1 to 4 with a lamp strip across each top and a 64px stencil numeral, the cord column between 1 and 2. Below: line log (left, 1.1fr) beside shift report (right). When blocked, a full-width cord panel with the questions sits between the row and the panels.

FORM: andon board, my top-ranked grounded candidate (position 1), chosen as IMPECCABLE’S PICK. seed:ca8978a3501b9dbc. Signature interaction: the lit lamp strip; the working station's lamp breathes, and pulling the cord drops the striped cord knob and floods the gate column amber. Raises kept: state shown by form as well as colour (filled/hollow attempt marks, dashed tile when next, struck when stopped); action colour only on pressable things.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
