/**
 * What's yours (M9), offline from the bundled samples: software is chosen
 * from the spellings the records use, a satellite by catalogue number and a
 * place by position, and the same data then ranks differently, saying why.
 * CISA's list names the Linux kernel on 33 entries (apps/server/test/
 * profile.test.ts reads that from the raw sample file).
 * Each test removes what it added: the server is shared by every test.
 */
import { expect, test, type Page } from '@playwright/test';
import { screenshotter, watch } from './support';

const shot = screenshotter('m9');

async function clearProfile(page: Page) {
  const p = (await (await page.request.get('/api/profile')).json()) as { software: { id: string }[]; interests: { id: string }[] };
  for (const e of p.software) await page.request.delete(`/api/profile/software?${new URLSearchParams({ id: e.id })}`);
  for (const e of p.interests) await page.request.delete(`/api/profile/interests?${new URLSearchParams({ id: e.id })}`);
}

const EMPTY = 'Nothing added yet. Add what you run and what you follow, and items about them come first.';

test.describe('yours', () => {
  test.afterEach(async ({ page }) => clearProfile(page));

  test('choose a spelling the records use; the brief and the Cyber list then put it first and say why', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await clearProfile(page);
    await page.goto('/yours');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(EMPTY);

    const add = page.getByRole('region', { name: 'Add software' });
    await add.getByLabel('Search the spellings the records use').fill('kernel');
    await expect(add.getByText(/spellings? contain “kernel”/)).toBeVisible();
    const kernel = add.getByRole('listitem').filter({ has: page.getByText('Linux Kernel', { exact: true }) });
    await expect(kernel).toContainText('Vendor “Linux”, product “Kernel” · CISA’s exploited list · 33 vulnerabilities');
    await kernel.getByRole('button', { name: 'Add: Linux Kernel' }).click();

    const mine = page.getByRole('region', { name: 'Software you run' });
    await expect(mine.getByText('33 stored vulnerabilities: 33 exploited.')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('33 stored vulnerabilities are in the software you run, 33 of them exploited.');
    await expect(kernel.getByText('Added')).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, 'yours', info.project.name);

    // The brief: the kernel addition leaves the group of 8 and leads the elevated items, saying why.
    await page.goto('/');
    const attention = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Needs attention' }) });
    const item = attention.getByRole('listitem').filter({ hasText: 'CVE-2026-52910' }).first();
    await expect(item).toContainText('In software you run');
    await expect(item).toContainText('Yours: Linux Kernel. CISA’s exploited list names vendor “Linux” and product “Kernel”.');
    await expect(attention.getByText('7 more vulnerabilities added to CISA’s exploited list in 7 days')).toBeVisible();
    await item.scrollIntoViewIfNeeded();
    await shot(page, 'brief-yours', info.project.name);

    // The Cyber list, filtered to yours.
    await page.goto('/cyber?mine=1');
    await expect(page.getByLabel('Your software only')).toBeChecked();
    await expect(page.getByText(/^Showing 25 of 33/)).toBeVisible();
    await expect(page.getByText('Yours: Linux Kernel').first()).toBeVisible();

    // Removing it puts everything back.
    await page.goto('/yours');
    await page.getByRole('button', { name: 'Remove Linux Kernel' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(EMPTY);

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('follow a satellite by catalogue number and a place by position; the brief puts their items first and says why', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await clearProfile(page);
    await page.goto('/yours');
    const following = page.getByRole('region', { name: 'Places, countries and satellites' });

    // The space station, found by its catalogue number and added by it.
    const sat = following.getByRole('group', { name: 'Add a satellite' });
    await sat.getByRole('searchbox').fill('25544');
    await sat.getByRole('button', { name: 'Add: ISS (ZARYA)' }).click();
    const iss = following.getByRole('listitem').filter({ has: page.getByText('ISS (ZARYA)', { exact: true }) }).first();
    await expect(iss).toContainText('Catalogue number 25544');
    await expect(iss.getByRole('list', { name: 'In the brief for ISS (ZARYA)' })).toContainText('International Space Station');

    // A place about 20 km from the GNSS interference finding the samples hold, off Fujairah.
    const place = following.getByRole('form', { name: 'Add a place' });
    await place.getByLabel('Name').fill('Fujairah');
    await place.getByLabel('Latitude, longitude').fill('25.3, 56.35');
    await place.getByLabel('Within').selectOption('50');
    await place.getByRole('button', { name: 'Add place' }).click();
    const fuj = following.getByRole('listitem').filter({ has: page.getByText('Fujairah', { exact: true }) }).first();
    await expect(fuj).toContainText('25.30° N, 56.35° E, within 50 km');
    await expect(fuj.getByRole('list', { name: 'In the brief for Fujairah' })).toContainText('GNSS interference');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('2 items in the brief concern what you follow.');
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, 'yours-following', info.project.name);

    // The brief: both lead the elevated items, each saying why; levels are as before.
    await page.goto('/');
    const attention = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Needs attention' }) });
    const station = attention.getByRole('listitem').filter({ hasText: 'International Space Station' }).first();
    await expect(station).toContainText('A satellite you follow');
    await expect(station).toContainText('Yours: ISS (ZARYA). Its subject is catalogue number 25544.');
    const gnss = attention.getByRole('listitem').filter({ hasText: 'GNSS interference, Arabian Sea' }).first();
    await expect(gnss).toContainText('Near Fujairah');
    await expect(gnss).toContainText(/Yours: Fujairah\. The finding’s position is about \d+ km from Fujairah, within the 50 km you chose\./);
    await station.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await page.evaluate(() => window.scrollBy(0, -160));
    await shot(page, 'brief-following', info.project.name);

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('other spellings on the same records are shown, never joined', async ({ page, baseURL }, info) => {
    test.skip(info.project.name === 'phone', 'The same screen; the first test covers the phone');
    const w = await watch(page, baseURL!);
    await page.request.post('/api/profile/software', { data: { kind: 'product', vendor: 'Microsoft', product: '.NET Framework' } });
    await page.goto('/yours');
    const entry = page.getByRole('region', { name: 'Software you run' }).getByRole('listitem').filter({ hasText: 'Microsoft .NET Framework' }).first();
    await expect(entry).toContainText('4 stored vulnerabilities: 4 exploited.');
    await entry.getByText(/Other spellings on the same records/).click();
    await expect(entry.getByText('Sources spell one product in different ways. These are never joined for you')).toBeVisible();
    await expect(entry.getByText('Microsoft .NET Framework 3.5', { exact: true })).toBeVisible();
    await shot(page, 'yours-spellings', info.project.name);
    expect(w.external).toEqual([]);
  });
});
