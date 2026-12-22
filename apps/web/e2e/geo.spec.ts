/**
 * The Geo screen and country pages (M5), offline from the bundled samples:
 * each kind of signal is ranked on its own, never against another; each
 * country page counts records by the source's own country coding and says
 * where the source's positions disagree; and nothing leaves the app. Figures
 * are the ones apps/server/test/geo.test.ts checks against the sample files.
 */
import { expect, test } from '@playwright/test';
import { screenshotter, watch, layersPanel } from './support';

const shot = screenshotter('m5');

test.describe('geo', () => {
  test('the overview leads with where each kind counts most, lists every country with a signal, and opens any country', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/geo');
    const lead = page.getByRole('heading', { level: 1 });
    await expect(lead).toHaveText(
      'UCDP’s researched conflict counts the most deaths in Ukraine, Yemen and Nigeria; aircraft reported the most GNSS interference over Myanmar, Russia and Romania.',
    );
    expect((await lead.boundingBox())!.y).toBeLessThan(page.viewportSize()!.height);

    const kinds = page.getByRole('region', { name: 'Where each signal counts most' });
    await expect(kinds).toContainText('they are never added up or ranked against each other');
    const ucdp = kinds.getByRole('article', { name: 'Researched conflict' });
    await expect(ucdp).toContainText('UCDP release 26.0.10: events from 19 Apr 2026 to 6 Nov 2026');
    await expect(ucdp.getByRole('listitem').first()).toContainText(/Ukraine\s*6,195 deaths in 257 events/);
    await expect(ucdp.getByText('Sample')).toBeVisible();
    // IODA's terms keep its data off the bundle: the kind says so rather than ranking nothing.
    await expect(kinds.getByRole('article', { name: 'Internet outages' })).toContainText('No IODA data is held');
    await shot(page, 'geo', info.project.name);

    const list = page.getByRole('region', { name: 'Countries with a signal' });
    await expect(list).toContainText('96 countries, by name.');
    await list.getByRole('button', { name: 'Show all 96' }).click();
    await list.getByLabel('Filter countries').fill('myan');
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(list.getByRole('listitem')).toContainText('GNSS interference 32 cells over 10%, 14 at 2 to 10%');
    await expect(list.getByRole('listitem')).toContainText('Researched conflict 132 deaths in 48 events');
    await list.getByLabel('Filter countries').fill('albania');
    await expect(list.getByRole('listitem')).toContainText('GNSS interference 1 cell at 2 to 10%');

    const sanctions = page.getByRole('complementary', { name: 'Sanctions lists' });
    await expect(sanctions).toContainText('OFAC’s list carries no listing dates');
    const russia = sanctions.getByRole('listitem').filter({ has: page.getByRole('link', { name: 'Russia', exact: true }) });
    await expect(russia).toContainText(/OFAC SDN\s*373 named · 243 ships/);
    await expect(russia).toContainText(/EU\s*845 named/);

    // Any country on the basemap opens by name or code, signal or not.
    const finder = page.getByRole('search').filter({ hasText: 'Open a country' });
    await finder.getByLabel('Open a country').fill('Atlantis');
    await finder.getByRole('button', { name: 'Open' }).click();
    await expect(finder).toContainText('No country on the basemap matches “Atlantis”.');
    await finder.getByLabel('Open a country').fill('ukr');
    await finder.getByRole('button', { name: 'Open' }).click();
    await expect(page).toHaveURL(/\/geo\?country=UA$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ukraine');

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('the country list exports as CSV, one row per country and signal, with each signal’s period and sources', async ({ page, baseURL }, info) => {
    test.skip(info.project.name === 'phone', 'Downloads are the same on every screen size');
    const w = await watch(page, baseURL!);
    await page.goto('/geo');
    const list = page.getByRole('region', { name: 'Countries with a signal' });
    await list.getByLabel('Filter countries').fill('ukraine');
    await list.getByText('Export').click();
    const [download] = await Promise.all([page.waitForEvent('download'), list.getByRole('menuitem', { name: /CSV/ }).click()]);
    expect(download.suggestedFilename()).toMatch(/^tesserae-countries-.*\.csv$/);
    const text = await (await download.createReadStream()).toArray().then((c) => Buffer.concat(c).toString('utf8'));
    const lines = text.trim().split('\r\n');
    expect(lines[0]).toBe('iso2,country,signal,value,text,unit,period,sources,modes,data_times');
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines.slice(1)) expect(l).toMatch(/^UA,Ukraine,/);
    expect(text).toContain('sample');
    expect(w.external).toEqual([]);
  });

  test('a country page counts by the source’s own coding, says where positions disagree, and opens the map on its layer', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/geo?country=UA');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ukraine');
    await expect(page.getByText('Country · UA · UKR')).toBeVisible();
    await expect(page.getByText(/^UCDP counts 6,195 deaths in 257 events from 30 Sep 2026 to 31 Oct 2026; GDELT coded 21 conflict events/)).toBeVisible();

    const geo = page.getByRole('region', { name: 'Geopolitics' });
    const ucdp = geo.getByRole('article', { name: 'Researched conflict events' });
    await expect(ucdp).toContainText('6,118 and 6,164, summed as UCDP gives them');
    await expect(ucdp).toContainText('1 of these 257 events is placed, by the position UCDP gives, in Russia on the basemap’s borders.');
    await expect(ucdp).toContainText('In 1 event UCDP’s low, best and high estimates do not nest');
    // A monthly release is dated by its days, never as midnight UTC.
    await expect(ucdp).toContainText('data 31 October 2026');
    await expect(geo.getByRole('article', { name: 'News-coded conflict' })).toContainText('Reported, not verified.');
    await expect(page.getByRole('region', { name: 'Cyber' }).getByRole('article', { name: 'Threat actors said to operate from it' })).toContainText('MISP’s galaxy says 8 threat actors operate from Ukraine.');
    await expect(page.getByRole('region', { name: 'Space' }).getByRole('article', { name: 'Objects in orbit registered to it' })).toContainText('7 objects in orbit registered to Ukraine.');
    // Held sources with nothing here, and the one not held, are together and out of the way.
    const quiet = geo.getByText(/^Nothing to show from \d sources/);
    await quiet.click();
    await expect(geo).toContainText('Not held.');
    await expect(page.getByText('Crimea', { exact: true })).toBeVisible();
    await page.getByRole('heading', { level: 1 }).scrollIntoViewIfNeeded();
    await shot(page, 'country-ua', info.project.name);

    // The card's link opens the map with UCDP's layer on and everything held.
    await ucdp.getByRole('link', { name: 'On the map' }).click();
    await expect(page).toHaveURL(/\/map\?on=violence&window=all/);
    await expect((await layersPanel(page, info.project.name)).getByLabel('Researched conflict events')).toBeChecked();

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('Palestine shows events its sources code to Israel, and Investigate links to the page', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/investigate?q=country:ps');
    await page.getByRole('link', { name: /^Country page/ }).click();
    await expect(page).toHaveURL(/\/geo\?country=PS$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Palestine');
    await expect(page.getByText(/^UCDP places 107 events here but codes them to Israel;/)).toBeVisible();
    const geo = page.getByRole('region', { name: 'Geopolitics' });
    // Nothing is counted here, but what UCDP places here is shown, not tucked away.
    const ucdp = geo.getByRole('article', { name: 'Researched conflict events' });
    await expect(ucdp).toContainText('UCDP codes no event to Palestine');
    await expect(ucdp).toContainText('UCDP places 107 more events in Palestine but codes them to Israel, so they are counted there.');
    await expect(geo.getByRole('article', { name: 'News-coded conflict' })).toContainText('GDELT places 13 more events in Palestine but codes them to Israel');
    await shot(page, 'country-ps', info.project.name);

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('an unknown code says so and offers the finder', async ({ page, baseURL }) => {
    const w = await watch(page, baseURL!);
    await page.goto('/geo?country=ZZ');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('No such country');
    await expect(page.getByText('“ZZ” is not a country on the basemap.')).toBeVisible();
    await page.getByLabel('Open a country').fill('PS');
    await page.getByRole('button', { name: 'Open' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Palestine');
    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    // The API answers 404 for a code it does not know, and the browser logs that; nothing else.
    expect(w.problems).toEqual(['Failed to load resource: the server responded with a status of 404 (Not Found)']);
  });
});
