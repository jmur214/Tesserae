/**
 * Alerts (M7 part 1). From the bundled samples nothing alerts, and the
 * rules and the watched words can be set. Then the screen as a watch on
 * “Mitel” left it when CISA's list of 18 December 2026 was fetched: the
 * server's own output for that change, kept by its test
 * (apps/server/test/alerts.test.ts) as fixtures/alerts-mitel.json.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { screenshotter, watch } from './support';

const shot = screenshotter('m7');
const MITEL = readFileSync(resolve(import.meta.dirname, 'fixtures/alerts-mitel.json'), 'utf8');

test.describe('alerts', () => {
  test('nothing alerts from samples; rules switch and words are kept', async ({ page, baseURL }) => {
    const w = await watch(page, baseURL!);
    await page.goto('/alerts');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('No alerts yet.');
    await expect(page.getByText('Every source is a stored sample now, and samples never alert.')).toBeVisible();

    const rules = page.getByRole('region', { name: 'Rules' });
    await expect(rules.getByRole('switch')).toHaveCount(5);
    await expect(rules.getByText('No word is watched yet.')).toBeVisible();
    const exploited = rules.getByRole('switch', { name: 'Newly exploited' });
    await expect(exploited).toHaveAttribute('aria-checked', 'false');
    await exploited.click();
    await expect(exploited).toHaveAttribute('aria-checked', 'true');
    await exploited.click();
    await expect(exploited).toHaveAttribute('aria-checked', 'false');

    const words = page.getByRole('region', { name: 'Words you watch' });
    await words.getByLabel('A word to watch').fill('  Mitel ');
    await words.getByRole('button', { name: 'Watch word' }).click();
    await expect(words.getByRole('listitem')).toHaveText(['Mitel×']);
    await expect(rules.getByText('No word is watched yet.')).toBeHidden();
    await words.getByRole('button', { name: 'Stop watching “Mitel”' }).click();
    await expect(words.getByText('None yet.')).toBeVisible();

    await page.goto('/methods');
    const methods = page.getByRole('region', { name: 'Alerts' });
    await expect(methods.getByText(/A stored sample never raises an alert/)).toBeVisible();
    await expect(methods.getByRole('heading', { name: /^Space weather warning/ })).toBeVisible();

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors, including content-policy violations').toEqual([]);
  });

  test('CISA’s eight Mitel additions of 18 December 2026 make one alert for a watch on “Mitel”', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.route('**/api/alerts', (route) => route.fulfill({ contentType: 'application/json', body: MITEL }));
    await page.route('**/api/alerts/unread', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ unread: 1 }) }));
    await page.goto('/alerts');

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('1 new alert. The newest: Mitel.');
    if (info.project.name === 'phone') await expect(page.getByRole('button', { name: 'More, 1 unread alert' })).toBeVisible();
    else await expect(page.getByRole('link', { name: 'Alerts 1 unread' })).toBeVisible();

    const alert = page.getByRole('listitem', { name: 'Mitel, new' });
    await expect(alert.getByRole('heading', { level: 3 })).toHaveText('Mitel');
    await expect(alert.getByText('A word you watch · 8 changes')).toBeVisible();
    await expect(alert.getByText('Elevated')).toBeVisible();
    const entries = alert.getByRole('button', { name: /^Added to CISA’s exploited list: Mitel / });
    await expect(entries).toHaveCount(5);
    await expect(alert.getByRole('button', { name: 'Known Exploited Vulnerabilities' }).first()).toBeVisible();
    await shot(page, 'alerts', info.project.name);

    await alert.getByRole('button', { name: 'Show all 8' }).click();
    await expect(entries).toHaveCount(8);

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors, including content-policy violations').toEqual([]);
  });
});
