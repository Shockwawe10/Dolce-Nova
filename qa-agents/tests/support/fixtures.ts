// Shared fixtures every generated spec imports instead of @playwright/test.
//   import { test, expect } from '../support/fixtures';
//   test('shows error for empty username', { tag: ['@TC-001-02'] }, async ({ page, a11y }) => { ... });
// - every test MUST carry at least one @TC-NNN-NN tag (its case ID from test-plan.json)
// - `a11y.check()` runs axe and fails on serious/critical violations, attaching the full axe result
// - `data` loads test data from tests/data/*.json (written by the runner from the plan)
import { test as base, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

type A11y = {
  /** Run axe on the current page state. Fails on impacts in `failOn` (default serious + critical). */
  check: (opts?: { include?: string; failOn?: Array<'minor' | 'moderate' | 'serious' | 'critical'>; label?: string }) => Promise<void>;
};

type Fixtures = {
  a11y: A11y;
  data: <T = unknown>(name: string) => T;
};

export const test = base.extend<Fixtures>({
  a11y: async ({ page }, use, testInfo) => {
    await use({
      check: async ({ include, failOn = ['serious', 'critical'], label = 'axe' } = {}) => {
        let builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']);
        if (include) builder = builder.include(include);
        const result = await builder.analyze();
        await testInfo.attach(`${label}-results.json`, { body: JSON.stringify(result.violations, null, 2), contentType: 'application/json' });
        const bad = result.violations.filter((v) => failOn.includes(v.impact as never));
        expect(
          bad.map((v) => ({ id: v.id, impact: v.impact, help: v.help, targets: v.nodes.map((n) => n.target.join(' ')) })),
          `axe violations (${failOn.join('/')}) on ${page.url()}`,
        ).toEqual([]);
      },
    });
  },
  data: async ({}, use) => {
    await use(<T,>(name: string): T => {
      const p = path.join(process.cwd(), 'tests', 'data', `${name}.json`);
      if (!existsSync(p)) throw new Error(`missing test data file tests/data/${name}.json`);
      return JSON.parse(readFileSync(p, 'utf8')) as T;
    });
  },
});

export { expect };
export type { Page };
