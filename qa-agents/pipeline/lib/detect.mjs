// Detect what the host project is and how to test it. The kit lives in a folder inside
// the project (e.g. my-site/qa-agents/), so by default the app is the parent folder.
// Read-only: nothing in the project is changed.
//
// Returns { status: 'ok' | 'needs_input', kind, appDir, baseURL, webServer?, sources, explore,
//           storefrontPassword?, reasons: [...], warnings: [...] }
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const SKIP_DIRS = new Set(['node_modules', '.git', '.hg', 'dist', 'build', 'out', '.next', '.nuxt', '.svelte-kit', '.astro', '.cache',
  'coverage', 'vendor', '.venv', 'venv', '__pycache__', '.shopify', 'assets', 'runs', 'test-results', 'playwright-report', '.turbo', '.vercel']);

const FRAMEWORK_PORTS = [
  // [dependency, port, name]  first match wins, order matters
  ['next', 3000, 'Next.js'],
  ['nuxt', 3000, 'Nuxt'],
  ['@remix-run/dev', 5173, 'Remix'],
  ['astro', 4321, 'Astro'],
  ['@sveltejs/kit', 5173, 'SvelteKit'],
  ['@angular/cli', 4200, 'Angular'],
  ['gatsby', 8000, 'Gatsby'],
  ['react-scripts', 3000, 'Create React App'],
  ['@vue/cli-service', 8080, 'Vue CLI'],
  ['vite', 5173, 'Vite'],
  ['webpack-dev-server', 8080, 'webpack dev server'],
  ['parcel', 1234, 'Parcel'],
  ['@11ty/eleventy', 8080, 'Eleventy'],
  ['express', 3000, 'Express'],
];

const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return null; } };
const json = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };

export function detectProject({ appDir, kitDir, url, port: forcedPort, noCode = false } = {}) {
  const reasons = [];
  const warnings = [];
  const rel = (p) => path.relative(kitDir, p).split(path.sep).join('/') || '.';
  const result = { status: 'ok', kind: 'unknown', appDir: rel(appDir), reasons, warnings };

  const shopify = detectShopify(appDir, reasons, warnings);
  const pkg = json(path.join(appDir, 'package.json'));

  if (url) {
    result.kind = shopify ? 'shopify-theme' : 'remote';
    result.baseURL = url.replace(/\/$/, '');
    reasons.push(`base URL given explicitly: ${result.baseURL}`);
  } else if (shopify) {
    result.kind = 'shopify-theme';
    if (shopify.store) {
      // `shopify theme dev` serves the theme files in this folder against the store
      result.baseURL = 'http://127.0.0.1:9292';
      result.webServer = { command: `shopify theme dev --store ${shopify.store} --port 9292`, cwd: rel(appDir), readyUrl: 'http://127.0.0.1:9292', timeoutMs: 180000, reuseExisting: true };
      reasons.push(`Shopify theme for store ${shopify.store}; tests run against \`shopify theme dev\` (your local theme files) on port 9292`);
      warnings.push('`shopify theme dev` needs the Shopify CLI installed and logged in. To test the published theme instead, run: node pipeline/setup.mjs --url https://' + shopify.store);
    } else {
      result.status = 'needs_input';
      reasons.push('Shopify theme found, but no store name (no shopify.theme.toml with a store)');
    }
  } else if (pkg && devScript(pkg)) {
    const { name, script } = devScript(pkg);
    const pm = packageManager(appDir);
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    const fw = FRAMEWORK_PORTS.find(([d]) => deps[d]);
    const port = forcedPort || portFromScript(script) || portFromEnvFile(appDir) || fw?.[1] || 3000;
    result.kind = fw ? fw[2] : 'node';
    result.baseURL = `http://localhost:${port}`;
    result.webServer = { command: `${pm} run ${name}`, cwd: rel(appDir), readyUrl: result.baseURL, timeoutMs: 120000, reuseExisting: true };
    reasons.push(`package.json script "${name}" (${script})${fw ? `, ${fw[2]} project` : ''}; expected on port ${port}`);
    const hasDeps = Object.keys(pkg.dependencies || {}).length + Object.keys(pkg.devDependencies || {}).length > 0;
    if (hasDeps && !existsSync(path.join(appDir, 'node_modules'))) warnings.push(`the project has no node_modules yet; run \`${pm} install\` in ${rel(appDir)} first`);
  } else if (existsSync(path.join(appDir, 'manage.py'))) {
    const port = forcedPort || 8000;
    result.kind = 'Django';
    result.baseURL = `http://localhost:${port}`;
    result.webServer = { command: `python manage.py runserver ${port}`, cwd: rel(appDir), readyUrl: result.baseURL, timeoutMs: 90000, reuseExisting: true };
    reasons.push('manage.py found: Django project');
  } else {
    const staticDir = ['.', 'public', 'site', 'docs', 'www'].map((d) => path.join(appDir, d)).find((d) => existsSync(path.join(d, 'index.html')));
    if (staticDir) {
      const port = forcedPort || 4410;
      result.kind = 'static';
      result.baseURL = `http://localhost:${port}`;
      result.webServer = { command: `node pipeline/static-server.mjs --dir "${rel(staticDir)}" --port ${port}`, cwd: '.', readyUrl: result.baseURL, timeoutMs: 20000, reuseExisting: true };
      reasons.push(`static site: ${rel(path.join(staticDir, 'index.html'))}, served by the kit's own static server`);
    } else {
      result.status = 'needs_input';
      reasons.push('could not tell how to start this project (no dev script, Shopify theme, manage.py or index.html)');
    }
  }

  if (shopify || result.kind === 'shopify-theme') {
    result.storefrontPassword = { env: 'QA_STOREFRONT_PASSWORD' };
    warnings.push('If the store has a storefront password, set QA_STOREFRONT_PASSWORD before running; tests and exploration enter it on the password page.');
    warnings.push('Use test payments only (Bogus Gateway or Shopify Payments test mode) before any checkout testing.');
  }

  // Link-only: a URL was given and there is no project around the kit. Then nothing outside the
  // kit is read: no code, and requirement documents only from the kit's own requirements/ folder.
  const project = url ? looksLikeProject(appDir) : result.status === 'ok';
  result.linkOnly = Boolean(url) && !project;
  if (project && !noCode) result.code = { dir: rel(appDir) };
  if (result.linkOnly) reasons.push('link-only: no project folder around the kit, so no code is read and only qa-agents/requirements/ is used for documents');
  result.sources = findRequirementDocs(result.linkOnly ? null : appDir, kitDir, rel);
  if (!result.sources.docs.length && !result.sources.text.length) {
    warnings.push('no requirement documents found. Put what the site should do in qa-agents/requirements/*.md (or docs/*.md in your project); without them the analyst can only ask questions.');
  }
  result.explore = { paths: ['/'], discover: true, maxPages: 20, siteContent: true, login: [], openapiCandidates: ['/openapi.json', '/swagger.json', '/v3/api-docs', '/api-docs'] };
  if (result.kind === 'shopify-theme') result.explore.openapiCandidates = [];
  return result;
}

function looksLikeProject(dir) {
  return ['package.json', 'manage.py', 'shopify.theme.toml', 'composer.json', 'Gemfile', 'requirements.txt', 'pyproject.toml', 'index.html', '.git', 'layout/theme.liquid', 'public/index.html', 'src']
    .some((m) => existsSync(path.join(dir, m)));
}

function detectShopify(appDir, reasons) {
  const toml = read(path.join(appDir, 'shopify.theme.toml'));
  const isTheme = toml !== null || (existsSync(path.join(appDir, 'layout', 'theme.liquid')) && existsSync(path.join(appDir, 'config', 'settings_schema.json')));
  if (!isTheme) return null;
  let store = null;
  if (toml) {
    const m = /^\s*store\s*=\s*"([^"]+)"/m.exec(toml);
    if (m) store = m[1].replace(/^https?:\/\//, '').replace(/\/$/, '');
  }
  if (!store) {
    // .shopify/project.json is written by the Shopify CLI after the first `theme dev`
    const pj = json(path.join(appDir, '.shopify', 'project.json'));
    store = pj?.store || pj?.[Object.keys(pj || {})[0]]?.store || null;
  }
  if (store && !store.includes('.')) store = `${store}.myshopify.com`;
  reasons.push(`Shopify theme files found (${toml !== null ? 'shopify.theme.toml' : 'layout/theme.liquid + config/settings_schema.json'})`);
  return { store };
}

function devScript(pkg) {
  const s = pkg.scripts || {};
  for (const name of ['dev', 'start', 'serve', 'preview']) {
    if (s[name] && !/\b(build|test|lint)\b\s*$/.test(s[name])) return { name, script: s[name] };
  }
  return null;
}

function packageManager(appDir) {
  if (existsSync(path.join(appDir, 'pnpm-lock.yaml'))) return 'pnpm';
  if (existsSync(path.join(appDir, 'yarn.lock'))) return 'yarn';
  if (existsSync(path.join(appDir, 'bun.lockb')) || existsSync(path.join(appDir, 'bun.lock'))) return 'bun';
  return 'npm';
}

export function portFromScript(script) {
  const m = /(?:--port[ =]|-p\s+|PORT=)(\d{2,5})\b/.exec(script || '');
  return m ? Number(m[1]) : null;
}

function portFromEnvFile(appDir) {
  for (const f of ['.env.local', '.env.development', '.env']) {
    const m = /^\s*PORT\s*=\s*(\d{2,5})\s*$/m.exec(read(path.join(appDir, f)) || '');
    if (m) return Number(m[1]);
  }
  return null;
}

/** Requirement-like documents: the kit's own requirements/ folder, then the project's docs. */
export function findRequirementDocs(appDir, kitDir, rel) {
  const docs = [];
  const add = (p) => { if (docs.length < 25 && statSync(p).size < 400_000 && !docs.includes(rel(p))) docs.push(rel(p)); };
  const walk = (dir, depth, pred) => {
    let entries = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name) || e.name.startsWith('.') || path.resolve(p) === path.resolve(kitDir)) continue;
        if (depth > 0) walk(p, depth - 1, pred);
      } else if (pred(p, e.name)) add(p);
    }
  };
  const isDoc = (_p, n) => /\.(md|markdown|txt|feature|rst|adoc)$/i.test(n) && !/^(CHANGELOG|LICENSE|CODE_OF_CONDUCT|CONTRIBUTING|SECURITY)\b/i.test(n);
  // 1. the kit's requirements/ folder (where you drop tickets, specs, exported Jira/Figma text)
  walk(path.join(kitDir, 'requirements'), 3, isDoc);
  if (!appDir) return { jira: null, figma: null, docs, text: [] };
  // 2. the project's README and docs-like folders
  for (const n of ['README.md', 'README.markdown', 'README.txt', 'REQUIREMENTS.md', 'PRD.md', 'SPEC.md']) if (existsSync(path.join(appDir, n))) add(path.join(appDir, n));
  for (const d of ['docs', 'doc', 'requirements', 'specs', 'spec', 'features', 'prd']) walk(path.join(appDir, d), 3, isDoc);
  // 3. anything else named like a requirement or a Gherkin feature, anywhere in the project
  walk(appDir, 4, (_p, n) => /(requirement|acceptance|user[-_ ]?stor|prd|spec)[^/]*\.(md|txt)$/i.test(n) || /\.feature$/i.test(n));
  return { jira: null, figma: null, docs, text: [] };
}
