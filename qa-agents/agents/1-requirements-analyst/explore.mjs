#!/usr/bin/env node
// Explore the running app for the Requirements Analyst: ARIA snapshot per page,
// network calls, console errors, links, and an OpenAPI schema if one is served.
// With explore.discover, it also finds pages by itself: links on the pages it visits and
// /sitemap.xml, at most explore.maxPages (default 15) and 3 per kind of page (/products/*).
//   node agents/1-requirements-analyst/explore.mjs [--run <id>] [--target <name>] [--path /extra] [--flow name] [--max-pages 30]
// Writes <run>/exploration/{report.json, *.aria.yml, openapi.json}.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs, qaConfig, readJson, rel, resolveRunDir, rp } from '../../pipeline/lib/common.mjs';
import { ensureServer } from '../../pipeline/lib/server.mjs';
import { enterStorefrontPassword } from '../../pipeline/lib/storefront-auth.mjs';

const args = parseArgs(process.argv.slice(2));
const runDir = resolveRunDir(args.run);
const state = readJson(rp(runDir, 'state'));
const cfg = qaConfig();
const targetName = args.target || state.target;
const target = cfg.targets[targetName];
const port = process.env.BENCH_PORT || '4400';
const isBench = targetName === 'bench';
const baseURL = process.env.BASE_URL || (isBench ? `http://127.0.0.1:${port}` : target.baseURL);
const password = target.storefrontPassword ? process.env[target.storefrontPassword.env] : null;
const outDir = rp(runDir, 'exploration');
mkdirSync(outDir, { recursive: true });

const server = await ensureServer(target, baseURL, { isBench });
const stopAll = async () => { await browser?.close().catch(() => {}); await server.stop(); };
process.on('uncaughtException', async (e) => { log(`fatal: ${e.message}`); await stopAll(); process.exit(1); });
let browser;
browser = await chromium.launch(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {});
const context = await browser.newContext({ baseURL });
const page = await context.newPage();
page.setDefaultTimeout(10_000);
const problems = [];
const log = (m) => process.stderr.write(`[explore] ${m}\n`);
const network = [];
const consoleMsgs = [];
page.on('response', (r) => {
  const req = r.request();
  if (['document', 'xhr', 'fetch'].includes(req.resourceType())) network.push({ method: req.method(), url: r.url().replace(baseURL, ''), status: r.status(), type: req.resourceType(), postData: req.postData()?.slice(0, 300) || undefined });
});
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) consoleMsgs.push({ type: m.type(), text: m.text().slice(0, 300), url: page.url() }); });

const pages = [];
const slug = (u) => u.replace(/^\//, '').replace(/[^\w]+/g, '-') || 'root';
async function snap(label) {
  await page.waitForLoadState('networkidle').catch(() => {});
  const url = page.url().replace(baseURL, '') || '/';
  const aria = await page.locator('body').ariaSnapshot().catch((e) => `# snapshot failed: ${e.message}`);
  const file = path.join(outDir, `${String(pages.length + 1).padStart(2, '0')}-${slug(label || url)}.aria.yml`);
  writeFileSync(file, `# url: ${url}\n# title: ${await page.title()}\n${aria}\n`);
  const links = await page.locator('a[href]').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
  const forms = await page.locator('input, select, textarea').evaluateAll((els) => els.map((e) => ({ tag: e.tagName.toLowerCase(), type: e.getAttribute('type'), id: e.id, label: e.labels?.[0]?.textContent?.trim() || e.getAttribute('aria-label') || null, required: e.required || undefined, min: e.getAttribute('min') || undefined, max: e.getAttribute('max') || undefined })));
  const sitePath = await saveSiteText(url, label);
  pages.push({ label: label || url, url, title: await page.title(), aria_snapshot_path: rel(file), ...(sitePath ? { site_text_path: sitePath } : {}), links: [...new Set(links)], form_fields: forms });
}

async function settle() {
  let inflight = 0;
  const on = () => inflight++, off = () => inflight--;
  page.on('request', on); page.on('requestfinished', off); page.on('requestfailed', off);
  const t0 = Date.now();
  await page.waitForTimeout(300);
  while (inflight > 0 && Date.now() - t0 < 10_000) await page.waitForTimeout(100);
  page.off('request', on); page.off('requestfinished', off); page.off('requestfailed', off);
  await page.waitForLoadState('load').catch(() => {});
  await page.waitForLoadState('networkidle').catch(() => {});
}

// The text of each page, saved as a "site_content" source: what the site itself publishes
// (policies, FAQ, shipping, product claims). A hint, not a requirement, until a human confirms it.
const siteDir = path.join(rp(runDir, 'sources'), 'site');
const savedText = new Set();
async function saveSiteText(url, label) {
  if (target.explore.siteContent === false || savedText.has(url) || /^signed-out /.test(label || '')) return null;
  try {
    if (!(await page.locator('body').count())) return null;
    const main = page.locator('main, [role="main"]').first();
    const text = ((await main.count()) && savedText.size > 0 ? await main.innerText() : await page.locator('body').innerText()).trim();
    if (text.length < 15) return null;
    mkdirSync(siteDir, { recursive: true });
    const file = path.join(siteDir, `${String(savedText.size + 1).padStart(2, '0')}-${slug(url)}.md`);
    writeFileSync(file, `# ${await page.title()}\n\nURL: ${new URL(url, baseURL).href}\nSaved: ${new Date().toISOString()}\n\n${text.slice(0, 20000)}\n`);
    savedText.add(url);
    return rel(file);
  } catch { return null; }
}

async function runSteps(steps) {
  for (const s of steps) {
    if (s.action === 'goto') await page.goto(s.url);
    if (s.action === 'fill') {
      const loc = s.label ? page.getByLabel(s.label, { exact: true }) : s.placeholder ? page.getByPlaceholder(s.placeholder) : page.locator(s.selector);
      await loc.fill(s.value);
    }
    if (s.action === 'click') {
      const loc = s.role ? page.getByRole(s.role, { name: s.name, exact: true }).first() : page.getByText(s.text, { exact: true }).first();
      await loc.click();
    }
    if (s.action === 'select') await page.getByLabel(s.label).selectOption(s.value);
    if (s.action === 'waitForURL') await page.waitForURL(s.url, { timeout: 15_000 });
    if (s.action === 'waitForText') await page.getByText(s.text).first().waitFor({ timeout: 15_000 });
    // networkidle resolves at once if the page already reached it, so give async
    // handlers (fetch after a click) time to start and finish before moving on
    if (s.action === 'click' || s.action === 'select') await settle();
    else await page.waitForLoadState('networkidle').catch(() => {});
  }
}

// Never crash: a failing step is recorded and exploration continues.
async function attempt(label, fn) {
  log(label);
  try { await fn(); } catch (e) { problems.push({ step: label, error: String(e.message).split('\n')[0] }); log(`  failed: ${String(e.message).split('\n')[0]}`); }
}
// Shopify storefront password page
if (password) await attempt('storefront password', async () => {
  await page.goto('/');
  if (await enterStorefrontPassword(page, password)) log('  storefront password accepted');
});
// signed-out view of every path (redirects are informative)
for (const p of target.explore.paths) await attempt(`signed-out ${p}`, async () => { await page.goto(p); await snap(`signed-out ${p}`); });
if (target.explore.login?.length) await attempt('login', async () => { await runSteps(target.explore.login); await snap('after login'); });
for (const p of [...target.explore.paths, ...[].concat(args.path || [])]) await attempt(p, async () => { await page.goto(p); await snap(p); });
for (const flow of target.explore.flows || []) {
  if (args.flow && args.flow !== flow.name) continue;
  await attempt(`flow ${flow.name}`, async () => { await runSteps(flow.steps); await snap(`flow ${flow.name}`); });
}

// Page discovery: links on visited pages plus /sitemap.xml, same origin only
if (target.explore.discover) {
  const maxPages = Number(args['max-pages'] || target.explore.maxPages || 15);
  const perKind = 3;
  const origin = new URL(baseURL).origin;
  const seen = new Set(pages.map((p) => norm(p.url)));
  const kinds = new Map();
  const queue = [];
  // pages where a site states its rules: visited first and never capped
  const RULE_PAGE = /(polic(y|ies)|terms|conditions|privacy|shipping|delivery|returns?|refund|exchange|warranty|faq|help|support|legal|pricing|about|contact)/i;
  const consider = (href) => {
    const n = norm(href);
    if (!n || seen.has(n)) return;
    if (RULE_PAGE.test(n)) { seen.add(n); queue.unshift(n); return; }
    const kind = n.split('/').slice(0, 2).join('/') + (n.split('/').length > 2 ? '/*' : '');
    if ((kinds.get(kind) || 0) >= perKind) return;
    kinds.set(kind, (kinds.get(kind) || 0) + 1);
    seen.add(n);
    queue.push(n);
  };
  if (target.detected?.kind === 'shopify-theme' || /myshopify\.com/.test(baseURL)) {
    for (const p of ['/policies/shipping-policy', '/policies/refund-policy', '/policies/terms-of-service', '/pages/faq', '/pages/contact']) consider(p);
  }
  function norm(href) {
    try {
      const u = new URL(href, baseURL);
      if (u.origin !== origin) return null;
      const p = u.pathname.replace(/\/+$/, '') || '/';
      // skip files, logouts, cart mutations, checkout and admin endpoints
      if (/\.(png|jpe?g|gif|svg|webp|ico|pdf|zip|css|js|mjs|json|xml|txt|mp4|woff2?)$/i.test(p)) return null;
      if (/\/(logout|sign[-_]?out|cart\/(add|change|clear|update)|checkouts?|admin|wp-admin|cdn|apps\/|services\/|account\/logout)/i.test(p)) return null;
      return p;
    } catch { return null; }
  }
  for (const p of pages) for (const l of p.links || []) consider(l);
  await attempt('sitemap.xml', async () => {
    const locs = async (url) => {
      const r = await context.request.get(url, { timeout: 10_000 });
      if (!r.ok()) return [];
      return [...(await r.text()).matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
    };
    let urls = await locs('/sitemap.xml');
    // a sitemap index (Shopify, WordPress, Next) points at child sitemaps: read a few of them
    const children = urls.filter((u) => /\.xml(\?|$)/.test(u)).slice(0, 6);
    if (children.length) urls = (await Promise.all(children.map((c) => locs(c).catch(() => [])))).flat();
    urls.forEach(consider);
  });
  while (queue.length && pages.length < maxPages + target.explore.paths.length * 2) {
    const p = queue.shift();
    await attempt(`discovered ${p}`, async () => {
      await page.goto(p);
      await snap(p);
      for (const l of pages.at(-1).links || []) consider(l);
    });
  }
}

// OpenAPI
let openapi = { found: false };
for (const c of target.explore.openapiCandidates || []) {
  try {
    const r = await context.request.get(c);
    if (r.ok() && (r.headers()['content-type'] || '').includes('json')) {
      const body = await r.json();
      if (body.openapi || body.swagger) {
        const file = path.join(outDir, 'openapi.json');
        writeFileSync(file, JSON.stringify(body, null, 2));
        openapi = { found: true, url: c, path: rel(file) };
        break;
      }
    }
  } catch { /* try next */ }
}

const uniqueNet = [...new Map(network.map((n) => [`${n.method} ${n.url.split('?')[0]} ${n.status}`, n])).values()];
const report = { target: targetName, base_url: baseURL, explored_at: new Date().toISOString(), pages, network: uniqueNet, console: consoleMsgs, openapi, problems };
writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
await stopAll();
console.log(JSON.stringify({ report: rel(path.join(outDir, 'report.json')), site_content: pages.filter((p) => p.site_text_path).map((p) => ({ url: p.url, path: p.site_text_path })), pages: pages.map((p) => ({ url: p.url, label: p.label, aria: p.aria_snapshot_path })), network_calls: uniqueNet.length, console_errors: consoleMsgs.length, openapi, problems }, null, 2));
