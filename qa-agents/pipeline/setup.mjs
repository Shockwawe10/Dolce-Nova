#!/usr/bin/env node
// Point the kit at the project it sits in. Runs automatically on the first /qa-run
// (target "auto"); run it yourself to redo or override the detection.
//   node pipeline/setup.mjs                      detect from the parent folder
//   node pipeline/setup.mjs --url https://my-store.myshopify.com   test a deployed site
//   node pipeline/setup.mjs --app ../other-dir   detect another folder
//   node pipeline/setup.mjs --port 5174          override the detected port
//   node pipeline/setup.mjs --dry-run            print what would be written
//   node pipeline/setup.mjs --no-code            don't let agents read the project's code
// Writes the target "app" into qa.config.json and makes it the default.
import path from 'node:path';
import { ROOT, parseArgs, qaConfig, writeJson, isMain } from './lib/common.mjs';
import { detectProject } from './lib/detect.mjs';

export function setupTarget({ url, app, port, dryRun, noCode } = {}) {
  const cfg = qaConfig();
  const appDir = path.resolve(ROOT, app || cfg.appDir || '..');
  const d = detectProject({ appDir, kitDir: ROOT, url, port: port ? Number(port) : undefined, noCode });
  if (d.status !== 'ok') return { ...d, written: false };
  const target = {
    description: `Detected ${d.kind} project in ${d.appDir}`,
    detected: { at: new Date().toISOString(), kind: d.kind, reasons: d.reasons },
    baseURL: d.baseURL,
    ...(d.webServer ? { webServer: d.webServer } : {}),
    ...(d.storefrontPassword ? { storefrontPassword: d.storefrontPassword } : {}),
    ...(d.code ? { code: d.code } : {}),
    ...(d.linkOnly ? { linkOnly: true } : {}),
    sources: d.sources,
    explore: d.explore,
  };
  if (!dryRun) {
    cfg.targets = { ...(cfg.targets || {}), app: target };
    cfg.defaultTarget = 'app';
    cfg.appDir = path.relative(ROOT, appDir).split(path.sep).join('/') || '.';
    writeJson(path.join(ROOT, 'qa.config.json'), cfg);
  }
  return { ...d, written: !dryRun, target: 'app' };
}

if (isMain(import.meta.url)) {
  const a = parseArgs(process.argv.slice(2));
  const r = setupTarget({ url: a.url, app: a.app, port: a.port, dryRun: a['dry-run'], noCode: a['no-code'] });
  console.log(JSON.stringify({ status: r.status, kind: r.kind, app_dir: r.appDir, base_url: r.baseURL || null, start_command: r.webServer?.command || null,
    requirement_docs: r.sources?.docs || [], code_dir: r.code?.dir || null, link_only: Boolean(r.linkOnly), reasons: r.reasons, warnings: r.warnings, written: r.written }, null, 2));
  if (r.status !== 'ok') {
    console.error('\nCould not set up a target. Give the site address: node pipeline/setup.mjs --url https://your-site.example');
    process.exit(1);
  }
}
