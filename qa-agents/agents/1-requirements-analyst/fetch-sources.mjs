#!/usr/bin/env node
// Copy file-based raw sources for the target into <run>/sources/ and print an index.
// MCP-based sources (Jira via Atlassian, Figma) are listed with instructions: the
// Requirements Analyst fetches them with the MCP tools and saves the raw output
// into <run>/sources/ itself.
//   node agents/1-requirements-analyst/fetch-sources.mjs [--run <id>]
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { ROOT, parseArgs, qaConfig, readJson, rel, resolveRunDir, rp } from '../../pipeline/lib/common.mjs';

const args = parseArgs(process.argv.slice(2));
const runDir = resolveRunDir(args.run);
const state = readJson(rp(runDir, 'state'));
const target = qaConfig().targets[state.target];
const out = rp(runDir, 'sources');
mkdirSync(out, { recursive: true });
const index = [];

const copy = (kind, p) => {
  const src = path.join(ROOT, p);
  if (!existsSync(src)) { index.push({ kind, path: p, error: 'not found' }); return; }
  // keep the folder in the name so docs/README.md and README.md don't overwrite each other
  const flat = p.replace(/^(\.\.\/)+/, '').replace(/[\\/]+/g, '__');
  const dest = path.join(out, flat);
  copyFileSync(src, dest);
  index.push({ kind, original: p, path: rel(dest) });
};

const s = target.sources;
if (s.jira?.mode === 'file') copy('jira_issue', s.jira.path);
if (s.jira?.mode === 'mcp') index.push({ kind: 'jira_issue', via: 'mcp', server: s.jira.server, issueKey: s.jira.issueKey, todo: `Fetch ${s.jira.issueKey} with comments, linked issues and attachments through the ${s.jira.server} MCP tools; save the raw JSON to ${rel(out)}/${s.jira.issueKey}.json` });
if (s.figma?.mode === 'file') copy('figma_frame', s.figma.path);
if (s.figma?.mode === 'mcp') index.push({ kind: 'figma_frame', via: 'mcp', server: s.figma.server, fileKey: s.figma.fileKey, nodeIds: s.figma.nodeIds, todo: `Use the Figma MCP (get_metadata / get_screenshot / get_design_context) for each node; save raw output to ${rel(out)}/figma-<node>.json` });
for (const d of s.docs || []) copy('doc', d);
for (const t of s.text || []) copy('pasted_text', t);
for (const extra of [].concat(args.add || [])) copy('pasted_text', extra);

// general standards every site should meet (agents/1-requirements-analyst/baseline-requirements.md)
const cfg = qaConfig();
if (cfg.baselineRequirements !== false) copy('baseline_standard', 'agents/1-requirements-analyst/baseline-requirements.md');

// hint sources: what the product does or claims. They help find what to test and what to ask,
// but a criterion backed only by them needs a "confirmation" issue answered by a human.
const hints = [];
hints.push({ kind: 'site_content', how: 'node agents/1-requirements-analyst/explore.mjs saves the text of every page it visits (policies, FAQ and help pages first) to ' + rel(path.join(out, 'site')) });
if (target.code?.dir) hints.push({ kind: 'code', dir: target.code.dir, how: 'node agents/1-requirements-analyst/code-map.mjs, then Read the files it points to' });
else hints.push({ kind: 'code', available: false, note: 'no project code next to the kit (link-only target)' });

console.log(JSON.stringify({ sources_dir: rel(out), sources: index, hint_sources: hints }, null, 2));
