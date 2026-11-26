#!/usr/bin/env node
// Live dashboard for QA runs. Read-only: it never writes to runs/.
//   npm run dashboard            -> http://localhost:4900
//   node dashboard/server.mjs --port 4900 --host 127.0.0.1
// Endpoints: /api/runs, /api/runs/:id (snapshot), /api/runs/:id/stream (Server-Sent Events:
// snapshot on every change plus new activity events), /api/runs/:id/file?path=... (run files).
import http from 'node:http';
import { createReadStream, existsSync, readFileSync, statSync, watch } from 'node:fs';
import path from 'node:path';
import { ROOT, RUNS_DIR, parseArgs, rp } from '../pipeline/lib/common.mjs';
import { buildSnapshot, listRuns, readEvents } from './lib/snapshot.mjs';

const args = parseArgs(process.argv.slice(2));
const PORT = Number(args.port || process.env.DASHBOARD_PORT || 4900);
const HOST = args.host || '127.0.0.1';
// --idle-exit <minutes>: stop when nobody has the page open and no run is in progress
// (used when a run starts the dashboard in the background)
const IDLE_MIN = Number(args['idle-exit'] || 0);
let clients = 0;
let lastActive = Date.now();
const UI = path.join(ROOT, 'dashboard', 'ui');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.md': 'text/markdown; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

const safeRun = (id) => /^[\w.-]+$/.test(id) && existsSync(rp(path.join(RUNS_DIR, id), 'state'));
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname;
  try {
    if (p === '/api/info') return json(res, 200, { kit: ROOT, pid: process.pid });
    if (p === '/api/runs') return json(res, 200, listRuns());
    const m = /^\/api\/runs\/([\w.-]+)(\/stream|\/events|\/file)?$/.exec(p);
    if (m) {
      const [, id, sub] = m;
      if (!safeRun(id)) return json(res, 404, { error: `no run ${id}` });
      if (!sub) return json(res, 200, buildSnapshot(id));
      if (sub === '/events') return json(res, 200, readEvents(path.join(RUNS_DIR, id)).events.slice(-Number(url.searchParams.get('limit') || 500)));
      if (sub === '/file') return serveRunFile(res, id, url.searchParams.get('path') || '');
      if (sub === '/stream') return stream(req, res, id);
    }
    // static UI
    const file = path.join(UI, p === '/' ? 'index.html' : path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
    if (!file.startsWith(UI) || !existsSync(file) || statSync(file).isDirectory()) return json(res, 404, { error: 'not found' });
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    createReadStream(file).pipe(res);
  } catch (e) {
    json(res, 500, { error: e.message });
  }
});

function serveRunFile(res, id, rel) {
  // read-only access to files inside runs/ (bug reports, summaries, plans)
  const file = path.resolve(ROOT, rel);
  if (!file.startsWith(RUNS_DIR + path.sep) || !existsSync(file) || statSync(file).isDirectory()) return json(res, 404, { error: 'not found' });
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'text/plain; charset=utf-8' });
  createReadStream(file).pipe(res);
}

function stream(req, res, id) {
  const runDir = path.join(RUNS_DIR, id);
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  let { size } = readEvents(runDir);
  let lastSnap = '';
  const tick = () => {
    try {
      const snap = buildSnapshot(id);
      const key = JSON.stringify({ ...snap, generated_at: 0 });
      if (key !== lastSnap) { lastSnap = key; send('snapshot', snap); }
      const r = readEvents(runDir, size);
      if (r.size > size) { size = r.size; if (r.events.length) send('events', r.events); }
      else if (r.size < size) size = r.size;
    } catch (e) {
      send('problem', { error: e.message });
    }
  };
  tick();
  let pending = null;
  const kick = () => { if (!pending) pending = setTimeout(() => { pending = null; tick(); }, 250); };
  let watcher;
  // the run folder is split into stage folders, so watch it recursively (polling below is the fallback)
  try { watcher = watch(runDir, { recursive: true }, kick); } catch { try { watcher = watch(runDir, kick); } catch { /* polling only */ } }
  const poll = setInterval(tick, 2000);
  const ping = setInterval(() => res.write(': ping\n\n'), 15000);
  clients += 1;
  req.on('close', () => { clients -= 1; lastActive = Date.now(); clearInterval(poll); clearInterval(ping); watcher?.close(); });
}

server.listen(PORT, HOST, () => {
  const runs = listRuns();
  console.log(`QA dashboard on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}  (${runs.length} run${runs.length === 1 ? '' : 's'} in runs/)`);
});
