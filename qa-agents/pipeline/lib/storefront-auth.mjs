// Shopify storefront password support.
// - enterStorefrontPassword(page, password): if the page is the storefront password page,
//   fill it in and submit. Used by exploration.
// - default export: Playwright globalSetup. Enters the password once and saves the cookie
//   to QA_STOREFRONT_STATE, which every test then starts from (playwright.config.ts).
import { chromium } from '@playwright/test';

export async function enterStorefrontPassword(page, password) {
  if (!password) return false;
  const field = page.locator('form[action*="/password"] input[type="password"], input[name="password"][type="password"]').first();
  if (!(await field.count())) return false;
  await field.fill(password);
  await Promise.all([
    page.waitForLoadState('load').catch(() => {}),
    field.press('Enter'),
  ]);
  await page.waitForLoadState('networkidle').catch(() => {});
  return !/\/password(\?|$)/.test(new URL(page.url()).pathname);
}

export default async function globalSetup(config) {
  const out = process.env.QA_STOREFRONT_STATE;
  const use = config.projects[0]?.use || {};
  const password = process.env[process.env.QA_STOREFRONT_PASSWORD_ENV || 'QA_STOREFRONT_PASSWORD'];
  if (!out || !password) return;
  const browser = await chromium.launch(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {});
  const context = await browser.newContext({ baseURL: use.baseURL });
  const page = await context.newPage();
  await page.goto('/password').catch(() => page.goto('/'));
  const ok = await enterStorefrontPassword(page, password);
  await context.storageState({ path: out });
  await browser.close();
  if (!ok) console.warn('[storefront-auth] no storefront password page found, or the password was not accepted; tests run without it.');
}
