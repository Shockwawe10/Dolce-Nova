#!/usr/bin/env node
// Turn a Playwright trace.zip into readable evidence for the Test Analyst:
// the action log (API calls, params, errors), network requests with status,
// console messages and page errors. Output goes to <run>/trace-extracts/.
//   node agents/4-test-analyst/trace-extract.mjs <path/to/trace.zip> [--run <id>]
//   node agents/4-test-analyst/trace-extract.mjs --all [--run <id>]     every trace in the run
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { listFiles, parseArgs, rel, resolveArtifactPath, resolveRunDir, isMain, rp } from '../../pipeline/lib/common.mjs';

function unzip(buf) {
  // minimal ZIP reader: walk the central directory
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('not a zip file');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const files = {};
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(off + 10);
    const csize = buf.readUInt32LE(off + 20);
    const nlen = buf.readUInt16LE(off + 28), elen = buf.readUInt16LE(off + 30), clen = buf.readUInt16LE(off + 32);
    const local = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nlen);
    const lnlen = buf.readUInt16LE(local + 26), lelen = buf.readUInt16LE(local + 28);
    const data = buf.subarray(local + 30 + lnlen + lelen, local + 30 + lnlen + lelen + csize);
    files[name] = () => (method === 0 ? data : inflateRawSync(data));
    off += 46 + nlen + elen + clen;
  }
  return files;
}

const jsonl = (b) => b.toString('utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);

export function extractTrace(zipPath) {
  const files = unzip(readFileSync(zipPath));
  const events = Object.keys(files).filter((n) => n.endsWith('.trace')).flatMap((n) => jsonl(files[n]()));
  const net = Object.keys(files).filter((n) => n.endsWith('.network')).flatMap((n) => jsonl(files[n]()));
  const calls = new Map();
  const consoleMsgs = [];
  const pageErrors = [];
  for (const e of events) {
    if (e.type === 'before') calls.set(e.callId, { callId: e.callId, api: e.apiName || `${e.class}.${e.method}`, params: trimParams(e.params), startTime: e.startTime });
    if (e.type === 'after' && calls.has(e.callId)) {
      const c = calls.get(e.callId);
      c.durationMs = e.endTime && c.startTime ? Math.round(e.endTime - c.startTime) : undefined;
      if (e.error) c.error = String(e.error.message || e.error.error?.message || JSON.stringify(e.error)).replace(/\u001b\[[0-9;]*m/g, '').slice(0, 500);
    }
    if (e.type === 'console') consoleMsgs.push({ type: e.messageType, text: String(e.text).slice(0, 300) });
    if (e.type === 'event' && e.method === 'pageError') pageErrors.push(String(e.params?.error?.error?.message || JSON.stringify(e.params)).slice(0, 300));
  }
  const network = net.filter((n) => n.type === 'resource-snapshot').map((n) => ({
    method: n.snapshot?.request?.method, url: n.snapshot?.request?.url, status: n.snapshot?.response?.status,
    request_body: n.snapshot?.request?.postData?.text?.slice(0, 300),
  })).filter((n) => n.url && !/\.(svg|png|css|woff2?)(\?|$)/.test(n.url));
  return { trace: zipPath, actions: [...calls.values()].filter((c) => !/^(Tracing|BrowserContext\.(addInitScript|route))/.test(c.api)), network, console: consoleMsgs, page_errors: pageErrors };
}

function trimParams(p) {
  if (!p) return undefined;
  const o = {};
  for (const [k, v] of Object.entries(p)) if (['selector', 'url', 'value', 'text', 'expression', 'expectedText', 'name', 'options', 'role'].includes(k) || typeof v !== 'object') o[k] = typeof v === 'string' ? v.slice(0, 200) : v;
  return o;
}

if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const runDir = resolveRunDir(args.run);
  const outDir = rp(runDir, 'traceExtracts');
  mkdirSync(outDir, { recursive: true });
  const zips = args.all ? listFiles(rp(runDir, 'artifacts'), (p) => p.endsWith('trace.zip')) : args._.map((p) => resolveArtifactPath(p, runDir));
  const written = [];
  for (const z of zips) {
    const res = extractTrace(z);
    const name = rel(z).replace(/^runs\/[^/]+\/3-run\/artifacts\//, '').replace(/[\/]/g, '__').replace(/\.zip$/, '.json');
    const out = path.join(outDir, name);
    writeFileSync(out, JSON.stringify(res, null, 2));
    written.push({ trace: rel(z), extract: rel(out), actions: res.actions.length, failed_actions: res.actions.filter((a) => a.error).length, requests: res.network.length });
  }
  console.log(JSON.stringify(written, null, 2));
}
