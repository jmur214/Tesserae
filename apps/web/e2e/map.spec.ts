/**
 * The Map screen (M5), offline from the bundled samples: every layer says
 * where its marks come from and how they are placed, the local-only outage
 * data says why it is absent, and nothing leaves the app. Counts are the
 * ones apps/server/test/map.test.ts checks against the sample files.
 */
import { expect, test } from '@playwright/test';
import { screenshotter, watch } from './support';

const shot = screenshotter('m5');

test.describe('map', () => {
  test('layers, marks, the list view and the selected card', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/map');
    const lead = page.getByRole('heading', { level: 1 });
    await expect(lead).toHaveText('Nothing on the map is raised in the brief');
    // The two-second check: the headline and the map are on the first screen.
    const map = page.getByRole('img', { name: /World map/ });
    await expect(map).toBeVisible();
    expect((await lead.boundingBox())!.y).toBeLessThan(page.viewportSize()!.height);

    const layers = page.getByRole('complementary', { name: 'Layers' });
    await expect(layers.getByLabel('Earthquakes')).toBeChecked();
    await expect(layers.getByLabel('News-coded conflict')).toBeChecked();
    await expect(layers.getByLabel('Earlier disaster alerts')).not.toBeChecked();
    await expect(layers).toContainText('121 earthquakes from 16 Nov 2026 to 11 Dec 2026.');
    await expect(layers).toContainText('219 coded events at 90 places, from the newest 15 minutes of news held.');
    // IODA's data may not be shared: the default country layer says so instead of drawing nothing silently.
    await expect(layers.getByLabel('Internet outages')).toBeChecked();
    await expect(layers).toContainText('No outage data is held on this computer.');
    await expect(layers).toContainText('pnpm capture ioda');
    // 121 earthquakes, 4 disaster alerts and 90 places of coded conflict.
    await expect(map.locator('g[data-tip]')).toHaveCount(215);
    await expect(page.getByText('215 marks from 3 layers.')).toBeVisible();
    await shot(page, 'map', info.project.name);

    // Zoom works, and returns to the whole world.
    const reset = page.getByRole('button', { name: 'Show the whole world' });
    await expect(reset).toBeDisabled();
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await expect(reset).toBeEnabled();
    await reset.click();
    await expect(reset).toBeDisabled();

    // The list view carries the same marks as text; choosing one shows its card.
    await page.getByRole('button', { name: 'List', exact: true }).click();
    const quakes = page.getByRole('region', { name: 'Earthquakes' });
    await quakes.getByRole('button', { name: /^Show all 121$/ }).click();
    await quakes.getByRole('button', { name: 'M5.2 earthquake, 8 km NNW of Minto, Alaska' }).click();
    const card = page.getByRole('region', { name: 'Selected: M5.2 earthquake, 8 km NNW of Minto, Alaska' });
    await expect(card).toContainText('M 5.2 (ml) · depth 5 km · PAGER green');
    await expect(card).toContainText('Placed at a point');
    await expect(card.getByText('Sample')).toBeVisible();
    await card.getByRole('button', { name: 'Details' }).click();
    await expect(page.getByRole('dialog')).toContainText('M5.2 earthquake, 8 km NNW of Minto, Alaska');
    await page.keyboard.press('Escape');

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('command-and-control servers by estimated country, addresses defanged and never links out', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/map');
    const layers = page.getByRole('complementary', { name: 'Layers' });
    await layers.getByLabel('Command-and-control servers').check();
    await expect(layers.getByLabel('Internet outages')).not.toBeChecked();
    await expect(layers).toContainText('206 listed addresses placed in 28 countries; most in China 79, Singapore 26 and United States of America 24.');
    await expect(layers.getByRole('button', { name: 'IP to country (server-country)' })).toBeVisible();
    await expect(page.getByText(/with command-and-control servers shading 28 countries/)).toBeVisible();
    await page.getByRole('img', { name: /World map/ }).scrollIntoViewIfNeeded();
    await shot(page, 'map-c2', info.project.name);

    await page.getByRole('button', { name: 'List', exact: true }).click();
    const list = page.getByRole('region', { name: 'Command-and-control servers' });
    await list.getByRole('button', { name: 'China', exact: true }).click();
    const card = page.getByRole('region', { name: 'Selected: China' });
    await expect(card).toContainText('79 command-and-control addresses placed in China');
    await expect(card).toContainText('And 54 more.');
    const first = card.getByRole('link').first();
    await expect(first).toHaveText(/^\d+\[\.\]\d+\[\.\]\d+\[\.\]\d+$/);
    expect(await first.getAttribute('href')).toMatch(/^\/investigate\?q=ip%3A/);
    // Every link on the page stays inside the app or names a source's homepage; none goes to a listed address.
    const hrefs = await page.locator('a[href]').evaluateAll((as) => as.map((a) => a.getAttribute('href') ?? ''));
    for (const h of hrefs) if (!h.startsWith('/')) expect(h).not.toMatch(/^https?:\/\/\d+\.\d+\.\d+\.\d+/);
    await first.click();
    await expect(page).toHaveURL(/\/investigate\?q=ip%3A/);

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });
});
