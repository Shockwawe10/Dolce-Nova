// Project auto-detection: each test builds a small project with the kit folder inside it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectProject, portFromScript } from '../lib/detect.mjs';

function project(files) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'qa-detect-'));
  const kit = path.join(root, 'qa-agents');
  mkdirSync(kit, { recursive: true });
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    writeFileSync(path.join(root, f), typeof body === 'string' ? body : JSON.stringify(body));
  }
  const d = detectProject({ appDir: root, kitDir: kit });
  rmSync(root, { recursive: true, force: true });
  return d;
}

test('Vite project: npm run dev on 5173, started from the project folder', () => {
  const d = project({ 'package.json': { scripts: { dev: 'vite', build: 'vite build' }, devDependencies: { vite: '^6' } }, 'node_modules/.keep': '' });
  assert.equal(d.status, 'ok');
  assert.equal(d.kind, 'Vite');
  assert.equal(d.baseURL, 'http://localhost:5173');
  assert.equal(d.webServer.command, 'npm run dev');
  assert.equal(d.webServer.cwd, '..');
});

test('Next.js with a custom port in the script and pnpm', () => {
  const d = project({ 'package.json': { scripts: { dev: 'next dev -p 3100' }, dependencies: { next: '15' } }, 'pnpm-lock.yaml': '' });
  assert.equal(d.kind, 'Next.js');
  assert.equal(d.baseURL, 'http://localhost:3100');
  assert.equal(d.webServer.command, 'pnpm run dev');
  assert.ok(d.warnings.some((w) => /node_modules/.test(w)), 'warns that dependencies are not installed');
});

test('Shopify theme with shopify.theme.toml: shopify theme dev against the store', () => {
  const d = project({
    'shopify.theme.toml': '[environments.development]\nstore = "my-shop"\n',
    'layout/theme.liquid': '', 'config/settings_schema.json': '[]',
  });
  assert.equal(d.kind, 'shopify-theme');
  assert.equal(d.baseURL, 'http://127.0.0.1:9292');
  assert.match(d.webServer.command, /shopify theme dev --store my-shop\.myshopify\.com/);
  assert.equal(d.storefrontPassword.env, 'QA_STOREFRONT_PASSWORD');
  assert.deepEqual(d.explore.openapiCandidates, []);
});

test('Shopify theme without a store name asks for the URL', () => {
  const d = project({ 'layout/theme.liquid': '', 'config/settings_schema.json': '[]' });
  assert.equal(d.status, 'needs_input');
});

test('Static site in public/ uses the kit static server', () => {
  const d = project({ 'public/index.html': '<h1>Hi</h1>' });
  assert.equal(d.kind, 'static');
  assert.match(d.webServer.command, /static-server\.mjs --dir "\.\.\/public"/);
  assert.equal(d.webServer.cwd, '.');
});

test('Explicit URL wins over everything', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'qa-detect-'));
  mkdirSync(path.join(root, 'qa-agents'));
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' } }));
  const d = detectProject({ appDir: root, kitDir: path.join(root, 'qa-agents'), url: 'https://staging.example.com/' });
  rmSync(root, { recursive: true, force: true });
  assert.equal(d.baseURL, 'https://staging.example.com');
  assert.equal(d.webServer, undefined);
});

test('Nothing recognisable: needs input', () => {
  const d = project({ 'notes.txt': 'hello' });
  assert.equal(d.status, 'needs_input');
});

test('Requirement docs: kit requirements/ first, then README and docs/, never node_modules or the kit itself', () => {
  const d = project({
    'public/index.html': '',
    'qa-agents/requirements/checkout.md': '# rules',
    'qa-agents/README.md': '# kit readme, not a requirement',
    'README.md': '# site', 'docs/shipping.md': 'free over $50', 'CHANGELOG.md': 'x',
    'node_modules/pkg/README.md': 'no', 'features/cart.feature': 'Feature: cart',
  });
  assert.deepEqual(d.sources.docs, ['requirements/checkout.md', '../README.md', '../docs/shipping.md', '../features/cart.feature']);
});

test('port parsing from scripts', () => {
  assert.equal(portFromScript('vite --port 5180'), 5180);
  assert.equal(portFromScript('PORT=4000 node server.js'), 4000);
  assert.equal(portFromScript('next dev'), null);
});

test('URL with no project around the kit: link-only, no code, documents only from the kit', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'qa-detect-'));
  const kit = path.join(root, 'qa-agents');
  mkdirSync(path.join(kit, 'requirements'), { recursive: true });
  writeFileSync(path.join(kit, 'requirements', 'store.md'), '# rules');
  writeFileSync(path.join(root, 'random-notes.md'), 'personal notes, not requirements');
  const d = detectProject({ appDir: root, kitDir: kit, url: 'https://shop.example.com' });
  rmSync(root, { recursive: true, force: true });
  assert.equal(d.linkOnly, true);
  assert.equal(d.code, undefined);
  assert.deepEqual(d.sources.docs, ['requirements/store.md']);
});

test('URL with a project around the kit: code is available', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'qa-detect-'));
  mkdirSync(path.join(root, 'qa-agents'));
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' } }));
  const d = detectProject({ appDir: root, kitDir: path.join(root, 'qa-agents'), url: 'https://staging.example.com' });
  const off = detectProject({ appDir: root, kitDir: path.join(root, 'qa-agents'), url: 'https://staging.example.com', noCode: true });
  rmSync(root, { recursive: true, force: true });
  assert.equal(d.linkOnly, false);
  assert.deepEqual(d.code, { dir: '..' });
  assert.equal(off.code, undefined);
});

test('code map: routes, test ids, validation hints and git churn; secrets and the kit skipped', async () => {
  const { buildCodeMap } = await import('../../agents/1-requirements-analyst/code-map.mjs');
  const { spawnSync } = await import('node:child_process');
  const root = mkdtempSync(path.join(os.tmpdir(), 'qa-codemap-'));
  const kit = path.join(root, 'qa-agents');
  const files = {
    'app/products/[slug]/page.tsx': 'export default function P() { return <button data-testid="add-to-cart">Add</button>; }',
    'app/(shop)/cart/page.tsx': 'const MAX_QTY = 10;\nexport default function C() { return <input data-test="qty" max="10" />; }',
    'server.js': "app.post('/api/checkout', handler);\nrouter.get('/api/products', list);",
    'templates/product.json': '{}',
    '.env': 'STRIPE_KEY=sk_live_secret',
    'qa-agents/scripts/x.mjs': "app.get('/kit-internal', x)",
  };
  for (const [f, body] of Object.entries(files)) { mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); writeFileSync(path.join(root, f), body); }
  const g = (...a) => spawnSync('git', ['-C', root, ...a], { encoding: 'utf8' });
  g('init', '-q'); g('-c', 'user.email=a@b', '-c', 'user.name=a', 'add', '-A'); g('-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', 'x');
  const m = buildCodeMap(root, { kitDir: kit });
  rmSync(root, { recursive: true, force: true });
  const routes = m.routes.map((r) => r.route);
  for (const r of ['/products/[slug]', '/cart', 'POST /api/checkout', 'GET /api/products', 'template: product']) assert.ok(routes.includes(r), `route ${r} in ${routes}`);
  assert.ok(!routes.some((r) => r.includes('kit-internal')), 'the kit itself is not mapped');
  assert.deepEqual(m.test_ids.map((t) => t.id).sort(), ['add-to-cart', 'qty']);
  assert.ok(m.validation_hints.some((h) => /MAX_QTY = 10/.test(h.text)));
  assert.ok(!m.file_list.includes('.env') && !JSON.stringify(m).includes('sk_live_secret'), 'secrets never appear');
  assert.ok(Array.isArray(m.churn));
});
