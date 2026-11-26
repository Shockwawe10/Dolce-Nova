import { defineConfig, devices } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * One config for every target. Driven by environment variables so the
 * orchestrator, the runner agent and the benchmark scorer all execute the
 * same suite the same way:
 *   QA_TARGET      target name from qa.config.json (default: defaultTarget)
 *   QA_OUTPUT_DIR  where reports and artifacts go: a run's 3-run/ folder (default: runs/adhoc)
 *   QA_REPORT_NAME basename of the JSON/JUnit report (default: playwright-report)
 *   BASE_URL       override the target's baseURL
 *   BENCH_DEFECTS  bench only: "all", "none" or a comma list like "D01,D04"
 *   BENCH_PORT     bench only: port for the local app (default 4400)
 *   PW_CHROMIUM_PATH  optional custom Chromium binary
 */
const qa = JSON.parse(readFileSync(new URL('./qa.config.json', import.meta.url), 'utf8'));
const targetName: string = process.env.QA_TARGET || qa.defaultTarget;
const target = qa.targets[targetName];
if (!target) {
  throw new Error(targetName === 'auto'
    ? 'This kit is not pointed at a project yet. Run /qa-run in Claude Code, or: node pipeline/setup.mjs'
    : `Unknown QA_TARGET "${targetName}" (known: ${Object.keys(qa.targets || {}).join(', ')})`);
}

const runDir = path.resolve(process.env.QA_OUTPUT_DIR || 'runs/adhoc');
const reportName = process.env.QA_REPORT_NAME || 'playwright-report';
const isBench = targetName === 'bench'; // the toolkit's own seeded benchmark (developer copy only)
const benchPort = process.env.BENCH_PORT || '4400';
const baseURL = process.env.BASE_URL || (isBench ? `http://127.0.0.1:${benchPort}` : target.baseURL);
const kitDir = path.dirname(fileURLToPath(import.meta.url));
const ws = target.webServer;

// Starts the app (dev server, `shopify theme dev`, static server) unless it is already running.
const webServer = ws
  ? {
      command: ws.command,
      cwd: path.resolve(kitDir, ws.cwd || '.'),
      url: isBench ? `${baseURL}/healthz` : ws.readyUrl || baseURL,
      reuseExistingServer: isBench ? false : ws.reuseExisting !== false,
      timeout: ws.timeoutMs || 120_000,
      stdout: 'ignore' as const,
      stderr: 'pipe' as const,
      env: {
        ...(Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined)) as Record<string, string>),
        ...(ws.env || {}),
        ...(isBench
          ? {
              ...(process.env.BENCH_DEFECTS !== undefined ? { BENCH_DEFECTS: process.env.BENCH_DEFECTS } : {}),
              ...(process.env.BENCH_JITTER !== undefined ? { BENCH_JITTER: process.env.BENCH_JITTER } : {}),
              BENCH_PORT: benchPort,
            }
          : {}),
      },
    }
  : undefined;

// Shopify storefront password: entered once before the tests, then reused by every test.
const passwordEnv = target.storefrontPassword?.env;
const storefrontAuth = passwordEnv && process.env[passwordEnv] ? path.join(runDir, '.storefront-auth.json') : undefined;
if (storefrontAuth) {
  process.env.QA_STOREFRONT_STATE = storefrontAuth;
  process.env.QA_STOREFRONT_PASSWORD_ENV = passwordEnv;
}

export default defineConfig({
  testDir: process.env.QA_TEST_DIR || './tests/specs',
  outputDir: path.join(runDir, 'artifacts', reportName),
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: 0, // flake separation is done explicitly with --repeat-each by the runner
  forbidOnly: true,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  reporter: [
    ['list'],
    ['json', { outputFile: path.join(runDir, `${reportName}.json`) }],
    ['junit', { outputFile: path.join(runDir, `${reportName}.junit.xml`) }],
    ['./agents/3-test-runner/progress-reporter.mjs'], // live progress for the dashboard
  ],
  use: {
    baseURL,
    // QA_LIGHT=1 (benchmark scoring runs) skips artifacts to keep repeated runs fast
    trace: process.env.QA_LIGHT ? 'off' : 'retain-on-failure',
    screenshot: process.env.QA_LIGHT ? 'off' : 'only-on-failure',
    video: process.env.QA_LIGHT || process.env.QA_NO_VIDEO ? 'off' : 'retain-on-failure',
    testIdAttribute: 'data-test',
    ...(storefrontAuth ? { storageState: storefrontAuth } : {}),
    launchOptions: process.env.PW_CHROMIUM_PATH
      ? { executablePath: process.env.PW_CHROMIUM_PATH }
      : {},
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer,
  ...(storefrontAuth ? { globalSetup: './pipeline/lib/storefront-auth.mjs' } : {}),
});
