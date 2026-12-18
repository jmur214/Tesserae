/**
 * What's yours (M9 part 1), offline from the bundled samples: software is
 * chosen from the spellings the records use, and the same data then ranks
 * differently, saying why. CISA's list names the Linux kernel on 33 entries
 * (apps/server/test/profile.test.ts reads that from the raw sample file).
 * Each test removes what it added: the server is shared by every test.
 */
import { expect, test, type Page } from '@playwright/test';
import { screenshotter, watch } from './support';

const shot = screenshotter('m9');

async function clearProfile(page: Page) {
  const p = (await (await page.request.get('/api/profile')).json()) as { software: { id: string }[] };
  for (const e of p.software) await page.request.delete(`/api/profile/software?${new URLSearchParams({ id: e.id })}`);
}

test.describe('yours', () => {
  test.afterEach(async ({ page }) => clearProfile(page));

  test('choose a spelling the records use; the brief and the Cyber list then put it first and say why', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await clearProfile(page);
    await page.goto('/yours');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('No software added yet. Add what you run, and vulnerabilities in it come first.');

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
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('No software added yet. Add what you run, and vulnerabilities in it come first.');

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
