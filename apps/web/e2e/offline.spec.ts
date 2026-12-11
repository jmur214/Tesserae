/**
 * The M0 bar: with networking off, the app starts, looks complete from
 * stored samples, and never tries to reach anything but itself.
 */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const SHOTS = resolve(import.meta.dirname, '../../../docs/screenshots/m0');

interface Watch {
  external: string[];
  problems: string[];
}

/** Block and record every request that is not to the app itself; collect console errors (CSP violations land here). */
async function watch(page: Page, baseURL: string): Promise<Watch> {
  const w: Watch = { external: [], problems: [] };
  const origin = new URL(baseURL).origin;
  await page.context().route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(origin) || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
    w.external.push(url);
    return route.abort('blockedbyclient');
  });
  page.on('console', (m) => {
    if (m.type() === 'error') w.problems.push(m.text());
  });
  page.on('pageerror', (e) => w.problems.push(e.message));
  return w;
}

async function shot(page: Page, name: string, project: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}-${project}.png`, fullPage: false });
}

test.describe('offline', () => {
  test('every screen renders from samples with zero third-party requests', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);

    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Running on stored samples of real data.');
    await expect(page.getByRole('status').filter({ hasText: 'stored samples of real data' })).toBeVisible();
    await expect(page.getByText('16,961').first()).toBeVisible();
    await shot(page, 'brief', info.project.name);

    await page.goto('/sources');
    await expect(page.getByRole('heading', { name: '1 source needs attention' })).toBeVisible();
    await expect(page.getByText('Needs CLOUDFLARE_RADAR_TOKEN before it can be collected')).toBeVisible();
    await shot(page, 'sources', info.project.name);

    for (const path of ['/map', '/orbit', '/cyber', '/geo', '/space', '/cases', '/methods', '/investigate?q=CVE-2026-149694']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    }
    await expect(page.getByText('cve:CVE-2026-149694')).toBeVisible();

    await page.goto('/methods');
    await shot(page, 'methods', info.project.name);

    await page.goto('/sources');
    await page.getByRole('button', { name: 'Switch to dark theme' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await shot(page, 'sources-dark', info.project.name);

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors, including content-policy violations').toEqual([]);
  });

  test('the Sources page lists each M1 source as a dated sample with its licence', async ({ page, baseURL, request }) => {
    const w = await watch(page, baseURL!);
    const api = await (await request.get('/api/sources')).json();
    const m1 = api.sources.filter((s: { milestone: string; mode: string }) => s.milestone === 'M1' && s.mode !== 'none');
    expect(m1.length).toBeGreaterThan(20);

    await page.goto('/sources');
    for (const s of m1) {
      const row = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: s.name, exact: true }) });
      await expect(row.getByText(/^Sample/)).toBeVisible();
      await expect(row.getByText(/captured \d{1,2} [A-Z][a-z]{2}/)).toBeVisible();
      await expect(row.getByText(s.licence.name, { exact: true })).toBeVisible();
    }
    expect(w.external).toEqual([]);
  });

  test('a source opens in the detail panel with its sample record and traps', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/sources');
    await page.getByRole('button', { name: 'Orbital elements', exact: true }).click();
    const panel = page.getByRole('dialog');
    await expect(panel.getByRole('heading', { name: 'Orbital elements' })).toBeVisible();
    await expect(panel.getByText('Known traps')).toBeVisible();
    await expect(panel.getByText(/Five-digit catalogue numbers ran out/)).toBeVisible();
    await expect(panel.getByText(/directly from the source/).first()).toBeVisible();
    await shot(page, 'source-detail', info.project.name);
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    expect(new URL(page.url()).searchParams.get('open')).toBeNull();

    // Deep link straight to a subset sample.
    await page.goto('/sources?open=source:cve-list');
    await expect(page.getByRole('dialog').getByText(/^Subset: \d+ of \d+ record files/)).toBeVisible();
    expect(w.external).toEqual([]);
  });

  test('search recognises identifiers and contacts nothing', async ({ page, baseURL }) => {
    const w = await watch(page, baseURL!);
    await page.goto('/');
    await page.keyboard.press('/');
    await page.keyboard.type('8.8.8.8');
    await expect(page.getByRole('option').first()).toContainText('ip:8.8.8.8');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/investigate\?q=8\.8\.8\.8/);
    await expect(page.getByText('Nothing has been looked up and nothing was contacted.')).toBeVisible();
    expect(w.external).toEqual([]);
  });
});
