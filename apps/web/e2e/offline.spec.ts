/**
 * With networking off, the app starts, looks complete from stored samples,
 * and never tries to reach anything but itself (M0). The brief answers the
 * main questions from those samples, and a failing panel stays contained (M1).
 */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const SHOTS = resolve(import.meta.dirname, '../../../docs/screenshots/m1');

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
    const lead = page.getByRole('heading', { level: 1 });
    await expect(lead).toHaveText(/overall, driven by|Routine across/);
    // The two-second check: the posture is the first thing on screen, on a phone as on a desktop.
    const box = (await lead.boundingBox())!;
    expect(box.y + box.height).toBeLessThan(page.viewportSize()!.height * 0.5);
    await expect(page.getByRole('status').filter({ hasText: 'stored samples of real data' })).toBeVisible();
    for (const d of ['Cyber', 'Geopolitics', 'Space']) await expect(page.getByRole('article').filter({ has: page.getByRole('heading', { name: d, exact: true }) })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Needs attention' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Since you last looked' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Next 48 hours' })).toBeVisible();
    await expect(page.getByRole('img', { name: /Additions to CISA’s exploited list/ })).toBeVisible();
    await shot(page, 'brief', info.project.name);
    await page.getByRole('heading', { name: 'Needs attention' }).scrollIntoViewIfNeeded();
    await shot(page, 'brief-attention', info.project.name);
    await page.getByRole('heading', { name: 'Trends' }).scrollIntoViewIfNeeded();
    await shot(page, 'brief-trends', info.project.name);

    await page.goto('/sources');
    // A fresh clone: Radar needs a token, and IODA's captures may not be shared.
    await expect(page.getByRole('heading', { name: '2 sources need attention' })).toBeVisible();
    await expect(page.getByText('Needs CLOUDFLARE_RADAR_TOKEN before it can be collected')).toBeVisible();
    await expect(page.getByText(/Its terms do not allow sharing captures.*pnpm capture ioda/)).toBeVisible();
    await shot(page, 'sources', info.project.name);

    for (const path of ['/map', '/orbit', '/cyber', '/geo', '/space', '/cases', '/methods', '/investigate?q=CVE-2026-149694']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    }
    await expect(page.getByText('cve:CVE-2026-149694')).toBeVisible();

    await page.goto('/methods');
    await expect(page.getByRole('heading', { name: 'Internet outages' })).toBeVisible();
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

  test('an item opens from the brief with each source’s statement, and can be watched', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/');
    const first = page.getByRole('heading', { level: 3 }).filter({ has: page.getByRole('button') }).first();
    const title = (await first.textContent())!.trim();
    await first.getByRole('button').click();
    const panel = page.getByRole('dialog');
    await expect(panel.getByText('What the sources say')).toBeVisible();
    await expect(panel.getByText('On the brief')).toBeVisible();
    await expect(panel.getByText(title).first()).toBeVisible();
    await shot(page, 'item', info.project.name);

    await panel.getByRole('button', { name: 'Watch', exact: true }).click();
    await expect(panel.getByRole('button', { name: 'Watching' })).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    const watching = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Watching', exact: true, level: 2 }) });
    await expect(watching.getByRole('button').first()).toBeVisible();

    // Leave the shared server as it was.
    await page.goto(`/?${new URLSearchParams({ open: (await page.request.get('/api/watches').then((r) => r.json())).watches[0].subjectId })}`);
    await page.getByRole('dialog').getByRole('button', { name: 'Watching' }).click();
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Watch', exact: true })).toBeVisible();
    expect((await (await page.request.get('/api/watches')).json()).watches).toEqual([]);
    expect(w.external).toEqual([]);
    expect(w.problems).toEqual([]);
  });

  test('a list exports as CSV with its sources and data times', async ({ page, baseURL }, info) => {
    test.skip(info.project.name === 'phone', 'Downloads are the same on every screen size');
    const w = await watch(page, baseURL!);
    await page.goto('/');
    const attention = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Needs attention' }) });
    await attention.getByText('Export').click();
    const [download] = await Promise.all([page.waitForEvent('download'), attention.getByRole('menuitem', { name: /CSV/ }).click()]);
    expect(download.suggestedFilename()).toMatch(/^tesserae-attention-.*\.csv$/);
    const text = await (await download.createReadStream()).toArray().then((c) => Buffer.concat(c).toString('utf8'));
    expect(text.split('\r\n')[0]).toContain('severity,domain,headline,reasons,sources,modes,data_times');
    expect(text).toContain('sample');
    expect(w.external).toEqual([]);
  });

  test('one failing panel leaves the rest of the brief standing', async ({ page, baseURL }) => {
    const w = await watch(page, baseURL!);
    await page.route('**/api/brief/upcoming', (route) => route.fulfill({ status: 500, body: '{}' }));
    await page.goto('/');
    const upcoming = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Next 48 hours' }) });
    await expect(upcoming.getByText('This panel could not load.')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/overall/);
    await expect(page.getByRole('heading', { name: 'Needs attention' })).toBeVisible();
    await expect(page.getByRole('img', { name: /Planetary K index/ })).toBeVisible();
    expect(w.external).toEqual([]);
  });

  test('search finds what the sources hold and opens it', async ({ page, baseURL }) => {
    const w = await watch(page, baseURL!);
    await page.goto('/sources');
    await page.keyboard.press('/');
    await page.keyboard.type('fortinet');
    await expect(page.getByRole('listbox').getByText('In the sources')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog').getByText('What the sources say')).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/sources');
    expect(w.external).toEqual([]);
    expect(w.problems).toEqual([]);
  });

  test('search recognises identifiers and contacts nothing', async ({ page, baseURL }) => {
    const w = await watch(page, baseURL!);
    await page.goto('/');
    await page.keyboard.press('/');
    await page.keyboard.type('8.8.8.8');
    await expect(page.getByRole('option').first()).toContainText('ip:8.8.8.8');
    await expect(page.getByText('No source has said anything about this yet. Nothing was looked up.')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/investigate\?q=8\.8\.8\.8/);
    await expect(page.getByText('Nothing has been looked up and nothing was contacted.')).toBeVisible();
    expect(w.external).toEqual([]);
  });
});
