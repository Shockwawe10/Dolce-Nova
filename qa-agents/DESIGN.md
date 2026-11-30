---
name: QA run monitor
description: The QA agents pipeline as an andon board; steel enclosure, one lit lamp per station, the human gate as the stop cord.
colors:
  steel: "#1b1e21"
  panel: "#24282c"
  panel-raised: "#2c3136"
  seam: "#3b4147"
  seam-strong: "#4b525a"
  face: "#eceae3"
  face-muted: "#b0b5ba"
  face-faint: "#8d949a"
  lamp-off: "#3a4046"
  lamp-done: "#3fbf6c"
  lamp-done-dim: "#2f7a4a"
  lamp-work: "#f2b134"
  lamp-next: "#5c97ec"
  lamp-fail: "#ec5444"
  fail-text: "#ff9c90"
  cord: "#f2c230"
  cord-ink: "#17191b"
  agent-requirements: "#6c9cf0"
  agent-designer: "#46c08a"
  agent-runner: "#f09a45"
  agent-analyst: "#ad84ea"
  agent-orchestrator: "#9aa7c0"
  agent-human: "#e2b33c"
typography:
  display:
    fontFamily: "Big Shoulders Stencil Display, Archivo Narrow, sans-serif"
    fontSize: "64px"
    fontWeight: 800
    lineHeight: 0.82
  display-count:
    fontFamily: "Big Shoulders Stencil Display, Archivo Narrow, sans-serif"
    fontSize: "40px"
    fontWeight: 700
    lineHeight: 1
  headline:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 700
    lineHeight: 1.2
  title:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 700
    lineHeight: 1.2
  panel-label:
    fontFamily: "Archivo Narrow, Archivo, ui-sans-serif, sans-serif"
    fontSize: "17px"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "0.06em"
  body:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "tnum"
  body-small:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Archivo Narrow, Archivo, ui-sans-serif, sans-serif"
    fontSize: "13px"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "0.06em"
  mono:
    fontFamily: "JetBrains Mono, ui-monospace, SFMono-Regular, Consolas, monospace"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  none: "0px"
  lamp: "2px"
  knob: "9px"
spacing:
  hair: "4px"
  tight: "8px"
  gap: "12px"
  panel: "18px"
  page: "32px"
  page-mobile: "16px"
components:
  button-plate:
    backgroundColor: "{colors.face}"
    textColor: "{colors.steel}"
    rounded: "{rounded.none}"
    padding: "8px 16px"
  button-plate-hover:
    backgroundColor: "#ffffff"
    textColor: "{colors.steel}"
  chip-filter:
    backgroundColor: "transparent"
    textColor: "{colors.face}"
    rounded: "{rounded.none}"
    padding: "3px 10px 3px 8px"
  chip-filter-off:
    backgroundColor: "transparent"
    textColor: "{colors.face-faint}"
  select-run:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.face}"
    typography: "{typography.mono}"
    rounded: "{rounded.none}"
    padding: "6px 30px 6px 10px"
  station-tile:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.face}"
    rounded: "{rounded.none}"
    padding: "14px 16px 16px"
  station-tile-working:
    backgroundColor: "{colors.panel-raised}"
  station-lamp:
    backgroundColor: "{colors.lamp-off}"
    rounded: "{rounded.lamp}"
    height: "12px"
  panel:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.face}"
    rounded: "{rounded.none}"
    padding: "16px 18px 18px"
  gate-panel:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.face}"
    rounded: "{rounded.none}"
    padding: "0 22px 20px"
  cord-pulled:
    backgroundColor: "{colors.cord}"
    textColor: "{colors.cord-ink}"
---

# Design System: QA run monitor

## Overview

**Creative North Star: "The Andon Board"**

The run monitor is a factory-floor andon board for a four-agent QA pipeline. The page is a powder-coated steel enclosure: a near-black graphite ground, flat steel panels joined by hairline seams, and a row of stations, each with a lamp strip across its top and a big stencil numeral. The human gate is the stop cord hung between station 1 and station 2; pulling it drops a striped knob and floods the column in cord yellow, and a hazard-banded panel with the questions and a copyable resume command takes over the space below.

Density is operational, not editorial: everything is sized to be read at a glance from beside a Claude Code window, with tabular numerals, compact 12-13px secondary text, and no decoration that does not report a fact. Colour is a signal system. Lamp hues mean state and nothing else; agent identity is a separate, quieter set that only ever appears as small squares; the one action colour is the warm-white plate on pressable things.

The world is dark only (`color-scheme: dark`); there is no light theme and none should be added by default.

**Key Characteristics:**
- Graphite steel enclosure, flat panels, 1px seams, square corners.
- One lamp strip per station; lamp colour is the station's state.
- Only the working station lifts off the board; everything else sits flush.
- Stencil numerals for station numbers and result counts; Archivo for UI; Archivo Narrow uppercase for panel labels; JetBrains Mono for tools, paths and ids.
- Hazard stripes only where the world earns them: the cord, the gate band, the stopped lamp, the next lamp's dashes.
- State is always shown by form as well as colour.

## Colors

A graphite-and-steel neutral ground carrying a small set of saturated lamp hues that are reserved for state.

### Primary
- **Warm-White Face Plate** (face): body text and headings, and the fill of the only pressable plate (the button). Warm, slightly off-white so it reads as a painted plate rather than screen white.

### Secondary
- **Cord Yellow** (cord) with **Cord Ink** (cord-ink): the stop cord and everything about the human gate: the knob stripes, the pulled-cord column flood, the gate panel border and hazard band, the gate pill, gate answer ids, the focus ring and text selection. Cord Ink is the near-black stripe partner and the text colour on a cord-yellow ground.

### Tertiary: Lamps (state only)
- **Lamp Off** (lamp-off): unlit lamp and the numeral of a waiting station.
- **Lamp Done** (lamp-done): done state text, pass counts and pass meter fill, the live connection dot.
- **Lamp Done Dimmed** (lamp-done-dim): the lamp strip and numeral of a done station. Deliberately dimmer than the working lamp so the finished part of the line recedes and the working station stays the brightest thing on the board. The done station's state text stays full Lamp Done.
- **Lamp Work Amber** (lamp-work): the working (running, retrying, feedback) lamp, numeral, state text and current attempt mark; also the "major" severity and "mixed" verdict.
- **Lamp Next Blue** (lamp-next): the next station: dashed border, dashed lamp, numeral and state text.
- **Lamp Fail Red** (lamp-fail): invalid and stopped stations, fail counts, fail meter fill, blocked tool calls, the lost connection dot, "critical" severity.
- **Fail Text Salmon** (fail-text): the readable light red for failure prose on steel panels (validation errors, blocked and failed feed rows), where Lamp Fail Red is too dark for small text.

### Agent identity
- **Requirements Blue** (agent-requirements), **Designer Green** (agent-designer), **Runner Orange** (agent-runner), **Analyst Violet** (agent-analyst), **Orchestrator Slate** (agent-orchestrator), **Human Gold** (agent-human): mirrored from each agent's `color` in `.claude/agents`. They appear only as 8-10px squares (feed rows, filter chips, classification legend). Human Gold also colours the "attempts reset by you" note.

### Neutral
- **Graphite Steel** (steel): page ground, top bar, inset wells (current-activity box, gate question rows, meters, the command field), the idle cord column.
- **Steel Panel** (panel): station tiles, panels, the gate panel, the run select.
- **Raised Panel** (panel-raised): the working station's face, milestone and human rows in the feed.
- **Seam** (seam): the 1px hairline on every panel, tile, row divider and meter.
- **Strong Seam** (seam-strong): the working tile's border, the idle cord's dashed border and rail, the select border, scrollbar thumb.
- **Muted Face** (face-muted): secondary text: roles, metadata, labels, legends.
- **Faint Face** (face-faint): timestamps, counts, hollow attempt marks, the slack rope, chip borders.

### Named Rules
**The Lamp Hue Rule.** Green, amber, blue and red mean done, working, next and failed. They are never used for decoration, branding or agent identity.

**The Identity Square Rule.** Agent colours appear only as small squares beside a name. They never fill a surface, tint text or colour a border.

**The One Plate Rule.** The warm-white filled plate marks something you can press. Nothing that is not pressable is drawn as a filled face plate.

**The Bright Line Rule.** The working lamp is the brightest lamp on the board; done lamps are dimmed (lamp-done-dim) so attention goes to where the run is now.

## Typography

**Display Font:** Big Shoulders Stencil Display (with Archivo Narrow, sans-serif)
**Body Font:** Archivo (with ui-sans-serif, system-ui, sans-serif)
**Label Font:** Archivo Narrow (with Archivo)
**Mono Font:** JetBrains Mono (with ui-monospace, SFMono-Regular, Consolas)

**Character:** A painted-stencil numeral on a factory sign beside a plain, sturdy grotesque. All faces are self-hosted woff2; body text sets tabular numerals throughout.

### Hierarchy
- **Display** (800, 64px, 0.82; 48px under 900px): station numerals only, coloured by the station's lamp.
- **Display Count** (700, 40px, 1): result counts (passed, failed, totals) in the results panel.
- **Headline** (700, 20px, 1.2): the gate panel's heading; the empty state heading runs 24px. The page title is 18px at 800.
- **Title** (700, 16px, 1.2): station names.
- **Panel Label** (Archivo Narrow 700, 17px, 0.06em, uppercase): panel headings (Activity, Results, Orchestrator log). Results sub-heads use the same treatment at 14px in Muted Face.
- **Body** (400, 15px, 1.5): verdict prose (max 72ch), gate prose (max 75ch), empty-state text.
- **Body Small** (400, 12-13.5px): station roles, state lines (14px, 600), metrics, feed rows, findings, legends.
- **Label** (Archivo Narrow 700, 13px, 0.04-0.06em, uppercase): the run status pill and finding severity.
- **Mono** (400, 11.5-13px): tool names and paths, run ids, timestamps, the run select, the resume command.

### Named Rules
**The Stencil Is For Numbers Rule.** The stencil face sets station numerals and counts only, never words or headings.

## Layout

A single full-width board. The top bar (14px 32px padding, a seam below) holds the title, run select, run status pill and metadata, and the connection indicator. Main content pads 20px 32px 40px.

The line is one grid of five: station 1, a 148px cord column, stations 2-4 (`minmax(0, 1fr)` each), 12px gap, min-width 980px with horizontal scroll inside its wrapper. Tiles are a column flex with 10px gaps and a 268px minimum height; metrics sit at the bottom behind a seam. When the gate blocks, the full-width gate panel sits between the line and the panels. Below: the activity panel (1.1fr) beside the results panel (1fr), then the collapsible orchestrator log. The shared 12px gap is the board's rhythm; panel separation is 18px.

Under 900px: page padding drops to 16px, the line becomes one column with no lift on the working tile and 48px numerals, the cord turns into a horizontal row with a small striped knob (dim until pulled), panels stack, and feed and finding rows wrap their text to a full-width second line.

## Elevation & Depth

The board is flat. Depth comes from tone: graphite ground, steel panels one step lighter, inset wells dropped back to the ground colour, all edged with 1px seams. Exactly one thing is lifted: the working station.

### Shadow Vocabulary
- **Working lift** (`transform: translateY(-6px); box-shadow: 0 14px 28px -10px #000c`): the running, retrying or feedback station only, with the raised panel tone and strong seam. It is the station's state signal, eased in over 0.5s. Removed under 900px.

### Named Rules
**The One Lift Rule.** Panels sit flush. Only the working station rises, and the lift means "this is where the run is now". Do not raise panels for hierarchy or hover.

## Shapes

Square corners everywhere (0px): tiles, panels, buttons, chips, the select, meters, cells, attempt marks and identity squares. Three exceptions, all physical parts: lamp strips (2px, with a dark hairline), the cord knob (9px, a rounded pull handle) and the connection dot (round).

Form carries state alongside colour: hollow vs filled attempt marks, a dashed border and dashed lamp for the next station, a hatched lamp when stopped, a struck-through chip when filtered out, diagonal and split overlays on failed and mixed coverage cells, a dashed outline for not-executed cells.

Hazard stripes (`repeating-linear-gradient(-45deg, ...)`) are a world material with four earned uses: the cord knob, the gate panel's 10px hazard band and the gate pill, the stopped lamp's red hatch, and the next lamp's blue dashes (90deg). The empty state's board miniature repeats the cord stripe.

## Components

### Buttons
Tactile and plain: a painted plate.
- **Shape:** square (0px).
- **Plate:** Warm-White Face fill and 1px border, Graphite Steel text, 700 at 14px, 8px 16px padding. Used for "Copy command" in the gate panel.
- **Hover / Active:** fill brightens to pure white over 0.2s; presses down 1px on active.
- **Focus:** the global 2px Cord Yellow outline, 2px offset.

### Chips
- **Style:** the agent pickers in the Run story and Activity headings: an "All agents" chip, then one per agent. Transparent, 1px Faint Face border, 12.5px Face text, an 8px identity square before the name.
- **State:** single-select. The picked chip (`aria-pressed="true"`) is a Warm-White Face plate with Graphite Steel text; picking it again, or "All agents", shows every agent. Picking an agent (from a chip or by clicking its station tile, which then gets a Face border) filters the feed and the Run story to that agent and opens its agent card. The choice is kept in the URL as `?agent=`. Hover brightens the border to Face.

### Run story
A full-width panel under the rail listing every launch of every stage in time order. Each entry shows the time and duration, the agent, "attempt n of 3", a mode tag (dashed when the attempt is a re-run), a **Why** line built from the attempt's mode, the findings it was asked to fix (inset rows with **Asked to** and a green **Changed**), the orchestrator's **Result** line, and tool-call facts in mono. Loop-back rounds sit between stages as Panel-2 rows with a dashed left rule and a return arrow, and say which findings went to which agent and why. The gate and the retry-cap stop appear as their own rows.

### Cards / Containers
- **Station tile:** Steel Panel, 1px seam, 14px 16px 16px padding, a 12px lamp strip on top, then the numeral and name, state line with an inline SVG status icon, attempt marks, optional mode, current activity well, errors, metrics. States per `data-status`: waiting (lamp at 60%), next (dashed blue), working (raised and lifted, amber lamp breathing on a 2.4s cycle), done (dimmed green), invalid (red), stopped (hatched red lamp, red attempt marks, red-tinted border).
- **Panel:** Steel Panel, 1px seam, 16px 18px 18px padding, a heading row closed by a seam.
- **Inset well:** Graphite Steel with a 1px seam: current activity, gate question rows, meters, the command field. A blocked tool call turns the well's border and tool name Lamp Fail Red.

### Inputs / Fields
- **Run select:** Steel Panel, 1px Strong Seam, JetBrains Mono 13px, a drawn chevron in Muted Face, 6px 30px 6px 10px padding. Hover lightens the border to Faint Face; focus uses the cord ring. Full width under 900px.

### Navigation
- **Top bar:** title, run select, status pill, metadata in Muted Face with bold Face values, and the connection indicator (round dot: faint while connecting, green live, red blinking when lost).

### The Cord (signature)
The human gate column between stations 1 and 2. Idle: graphite with a dashed strong-seam border, a 6px rail across the top, a 40px faint rope ending in a striped yellow-and-ink knob, and a Narrow uppercase label at the bottom. Pulled (gate blocked): the column floods Cord Yellow, the rope drops to 150px over 0.9s and turns ink, the knob's stripes invert to ink, and all text becomes Cord Ink. Passed: the rope turns green.

### Gate panel (signature)
Full-width Steel Panel with a 1px Cord Yellow border and a 10px hazard band flush across the top. Holds the heading, the analyst's questions as inset rows (ids in Cord Yellow), suggested defaults, and the resume command field beside the Copy plate. Once passed it collapses into a seam-bordered disclosure.

### Status pill
Narrow 700, 13px uppercase, preceded by a 10px square in the run's state lamp colour; when the gate is blocked the square widens to a 22px hazard stripe and the text turns Cord Yellow.

### Results
Verdict prose, stencil counts, a 14px classification bar, an identity-square legend, findings rows (severity in Narrow uppercase coloured by severity), and a traceability grid of 16px square cells per requirement, coloured and patterned by verdict.

## Do's and Don'ts

### Do:
- **Do** keep lamp green, amber, blue and red for done, working, next and failed only.
- **Do** show every state by form as well as colour (dashed, hatched, hollow, struck, patterned).
- **Do** lift only the working station (translateY(-6px) and the neutral 0 14px 28px -10px #000c shadow); keep every other surface flush.
- **Do** dim done lamps to lamp-done-dim so the working lamp stays the brightest.
- **Do** keep corners square; round only the lamp (2px), the cord knob (9px) and the connection dot.
- **Do** use Fail Text Salmon, not Lamp Fail Red, for failure prose at small sizes.
- **Do** use JetBrains Mono for tool names, paths, ids, timestamps and commands.
- **Do** stop all CSS animation and transition under `prefers-reduced-motion: reduce`.

### Don't:
- **Don't** use agent identity colours for anything larger than a small square.
- **Don't** draw non-pressable things as a filled warm-white plate.
- **Don't** use hazard stripes outside the cord, the gate, the stopped lamp and the next lamp.
- **Don't** set words in the stencil face.
- **Don't** raise panels with shadows for hierarchy or hover.
- **Don't** add a light theme; the board is dark only.
