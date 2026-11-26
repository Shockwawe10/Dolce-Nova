// Playwright reporter that writes live progress for the dashboard to
// <QA_OUTPUT_DIR>/progress-<QA_REPORT_NAME>.json: total, finished, passed, failed,
// tests currently running and the most recent results. Written at most every 500 ms.
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

export default class ProgressReporter {
  constructor() {
    const runDir = path.resolve(process.env.QA_OUTPUT_DIR || 'runs/adhoc');
    this.file = path.join(runDir, `progress-${process.env.QA_REPORT_NAME || 'playwright-report'}.json`);
    mkdirSync(runDir, { recursive: true });
    this.s = { report: process.env.QA_REPORT_NAME || 'playwright-report', started_at: new Date().toISOString(), finished_at: null, total: 0, done: 0, passed: 0, failed: 0, skipped: 0, running: [], recent: [] };
    this.last = 0;
  }
  onBegin(_config, suite) { this.s.total = suite.allTests().length; this.flush(true); }
  onTestBegin(test) { this.s.running.push(title(test)); this.flush(); }
  onTestEnd(test, result) {
    const t = title(test);
    this.s.running = this.s.running.filter((x) => x !== t);
    this.s.done += 1;
    if (result.status === 'passed') this.s.passed += 1;
    else if (result.status === 'skipped') this.s.skipped += 1;
    else this.s.failed += 1;
    this.s.recent.unshift({ title: t, status: result.status, ms: result.duration });
    this.s.recent = this.s.recent.slice(0, 12);
    this.flush();
  }
  onEnd(result) { this.s.finished_at = new Date().toISOString(); this.s.status = result.status; this.s.running = []; this.flush(true); }
  printsToStdio() { return false; }
  flush(force) {
    const now = Date.now();
    if (!force && now - this.last < 500) return;
    this.last = now;
    try { writeFileSync(this.file, JSON.stringify(this.s)); } catch { /* best effort */ }
  }
}

function title(test) {
  return test.titlePath().slice(3).join(' > ') || test.title;
}
