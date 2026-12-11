/**
 * The Cyber screen (M2) from the bundled samples, offline: vulnerabilities
 * by urgency tier, each with its evidence, the model change in EPSS, space
 * software and the method behind it.
 */
import { expect, test } from '@playwright/test';
import { screenshotter, watch } from './support';

const shot = screenshotter('m2');

test.describe('cyber', () => {
  test('vulnerabilities by tier, each with its reason and source', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/cyber');
    const lead = page.getByRole('heading', { level: 1 });
    await expect(lead).toHaveText(/added to CISA’s exploited list in the past week/);
    // The two-second check: what moved and the tiers are on the first screen.
    const tiers = page.getByRole('radiogroup', { name: 'Urgency tier' });
    await expect(tiers.getByRole('radio')).toHaveCount(6);
    await expect(tiers.getByRole('radio', { name: /Exploited/ })).toHaveAttribute('aria-checked', 'true');
    expect((await tiers.boundingBox())!.y).toBeLessThan(page.viewportSize()!.height);
    const list = page.locator('section').filter({ has: page.getByRole('heading', { name: 'By urgency' }) });
    await expect(list.getByText(/^Showing 25 of [\d,]+/)).toBeVisible();
    await expect(list.getByText('Confirmed').first()).toBeVisible();
    await expect(list.getByRole('button', { name: 'Known Exploited Vulnerabilities' }).first()).toBeVisible();
    await shot(page, 'cyber', info.project.name);

    await tiers.getByRole('radio', { name: /Watch/ }).click();
    await expect(page).toHaveURL(/tier=watch/);
    await expect(list.getByText(/^CVSS 9\.0 or more, reachable over the network/)).toBeVisible();
    await expect(list.getByText('Severity score').first()).toBeVisible();

    await tiers.getByRole('radio', { name: /Not assessed/ }).click();
    await expect(list.getByText(/^Not known: /).first()).toBeVisible();

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('a vulnerability opens with its tier, evidence and EPSS history, model change marked', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/cyber');
    // Picked by its official ID: the title is whatever the CVE record says and can change.
    await page.getByPlaceholder('Filter by ID, title, vendor or product').fill('CVE-2021-44228');
    const row = page.getByRole('listitem').filter({ hasText: 'CVE-2021-44228' });
    await expect(row).toHaveCount(1);
    await row.getByRole('heading', { level: 3 }).getByRole('button').click();
    const panel = page.getByRole('dialog');
    const urgency = panel.getByRole('region', { name: 'Urgency' });
    await expect(urgency.getByText('Exploited', { exact: true })).toBeVisible();
    await expect(urgency.getByText(/since 10 Dec 2021, with known ransomware use/)).toBeVisible();
    await expect(urgency.getByRole('img', { name: /EPSS from .* The model changed on 15 Jun 2026/ })).toBeVisible();
    await expect(urgency.getByText(/no change is computed across it/)).toBeVisible();
    await expect(panel.getByText('What the sources say')).toBeVisible();
    await shot(page, 'vulnerability', info.project.name);
    await urgency.getByText(/^Other evidence/).click();
    await expect(urgency.getByText(/Metasploit has 4 exploit modules/)).toBeVisible();
    expect(w.external).toEqual([]);
    expect(w.problems).toEqual([]);
  });

  test('space software is matched by identifier and opens with what affects it', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/cyber?tier=routine');
    await page.getByLabel('Space software only').check();
    await expect(page).toHaveURL(/space=1/);
    const list = page.locator('section').filter({ has: page.getByRole('heading', { name: 'By urgency' }) });
    await expect(list.getByRole('listitem').first()).toBeVisible();
    const space = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Space software', level: 2 }) });
    await space.scrollIntoViewIfNeeded();
    await shot(page, 'cyber-space', info.project.name);
    await space.getByRole('button', { name: 'Show all', exact: false }).click();
    await space.getByRole('button', { name: 'NASA CryptoLib', exact: true }).click();
    const panel = page.getByRole('dialog');
    await expect(panel.getByText('Space software', { exact: true })).toBeVisible();
    await expect(panel.getByText(/Tesserae’s own watchlist of space software/)).toBeVisible();
    await expect(panel.getByRole('heading', { name: /Vulnerabilities in it/ })).toBeVisible();
    expect(w.external).toEqual([]);
  });

  test('a tier exports as CSV with its reasons, sources and data times', async ({ page, baseURL }, info) => {
    test.skip(info.project.name === 'phone', 'Downloads are the same on every screen size');
    const w = await watch(page, baseURL!);
    await page.goto('/cyber?tier=weaponised');
    const list = page.locator('section').filter({ has: page.getByRole('heading', { name: 'By urgency' }) });
    await list.getByText('Export').click();
    const [download] = await Promise.all([page.waitForEvent('download'), list.getByRole('menuitem', { name: /CSV/ }).click()]);
    expect(download.suggestedFilename()).toMatch(/^tesserae-vulnerabilities-weaponised-.*\.csv$/);
    const text = await (await download.createReadStream()).toArray().then((c) => Buffer.concat(c).toString('utf8'));
    expect(text.split('\r\n')[0]).toContain('cve,tier,title,vendor,product,reasons,grades,sources,modes,data_times,not_known');
    expect(text).toContain('framework');
    expect(w.external).toEqual([]);
  });

  test('the methods page states every tier rule', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/methods');
    const tiers = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Vulnerability urgency' }) });
    for (const t of ['Exploited', 'Weaponised', 'Likely', 'Watch', 'Not assessed', 'Routine']) await expect(tiers.getByText(t, { exact: true })).toBeVisible();
    await expect(tiers.getByText(/A product’s name in the text is never a match on its own/)).toBeVisible();
    await tiers.scrollIntoViewIfNeeded();
    await shot(page, 'methods-tiers', info.project.name);
    expect(w.external).toEqual([]);
  });
});
