/**
 * Cases v0 (M4), offline from the bundled samples: pin from Investigate and
 * from the detail panel, keep notes, and download the STIX and MISP exports.
 * Since M7 a case holds and exports items from every domain, and saves as CSV.
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { screenshotter, watch } from './support';

const shot = screenshotter('m4');
const shot7 = screenshotter('m7');

test.describe('cases', () => {
  test('pin from Investigate and the detail panel, write notes, export STIX and MISP', async ({ page, baseURL, request }, info) => {
    const w = await watch(page, baseURL!);
    const title = `Tencent-hosted C2 (${info.project.name})`;

    // A new case from an investigation, named after what was pinned.
    await page.goto('/investigate?q=1.117.74.144');
    await page.getByRole('combobox', { name: 'Add to case' }).selectOption({ label: 'New case…' });
    const pinned = page.getByRole('status').filter({ hasText: 'Pinned to' });
    await expect(pinned).toContainText('Pinned to 1[.]117[.]74[.]144');
    await pinned.getByRole('link').click();
    await expect(page).toHaveURL(/\/cases\?case=/);
    const id = new URL(page.url()).searchParams.get('case')!;

    await page.getByRole('button', { name: 'Rename' }).click();
    await page.getByLabel('Case name').fill(title);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);

    // From the detail panel, into the existing case.
    await page.goto('/cyber?open=attack%3AG0016');
    const panel = page.getByRole('dialog');
    await panel.getByRole('combobox', { name: 'Add to case' }).selectOption({ label: `${title} (1)` });
    await expect(panel.getByRole('status').filter({ hasText: 'Pinned to' })).toContainText(title);
    for (const subjectId of ['attack:S0154', 'attack:T1190', 'cve:CVE-2019-19781', 'ip:8.8.8.8']) {
      expect((await request.put(`/api/cases/${id}/items`, { data: { subjectId } })).ok()).toBe(true);
    }

    await page.goto(`/cases?case=${id}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    const items = page.getByRole('region', { name: 'Pinned' }).getByRole('listitem').filter({ has: page.getByRole('heading', { level: 3 }) });
    await expect(items).toHaveCount(6);
    const address = items.filter({ hasText: '1[.]117[.]74[.]144' });
    await expect(address).toContainText('C2IntelFeeds lists it as');
    await address.getByText(/^Evidence: 2 sources/).click();
    await expect(address.getByText(/^SHA-256 [0-9a-f]{64}$/).first()).toBeVisible();
    // Defanged here too, and never a link out: the only links carrying it are the app's own Investigate links.
    await expect(page.locator('a[href*="1.117.74.144"]:not([href^="/"])')).toHaveCount(0);
    await expect(page.getByText('Some of this came from stored samples. Every exported note and comment says so.')).toBeVisible();

    await page.getByLabel('Notes on this case').fill('# Working notes\n\nStarted from a C2 list entry.');
    await page.getByRole('button', { name: 'Save notes' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, 'case', info.project.name);

    const [stix] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'STIX 2.1 bundle' }).click()]);
    expect(stix.suggestedFilename()).toBe(`tencent-hosted-c2-${info.project.name}.stix.json`);
    const bundle = JSON.parse(readFileSync((await stix.path())!, 'utf8')) as { type: string; objects: { type: string; pattern?: string; name?: string }[] };
    expect(bundle.type).toBe('bundle');
    expect(bundle.objects.filter((o) => o.type === 'indicator').map((o) => o.pattern)).toEqual(["[ipv4-addr:value = '1.117.74.144']"]);
    expect(bundle.objects.find((o) => o.type === 'grouping')!.name).toBe(title);

    const [misp] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'MISP event' }).click()]);
    const event = JSON.parse(readFileSync((await misp.path())!, 'utf8')) as { Event: { info: string; Tag: { name: string }[] } };
    expect(event.Event.info).toBe(title);
    expect(event.Event.Tag.map((t) => t.name)).toContain('misp-galaxy:mitre-intrusion-set="APT29 - G0016"');

    await page.goto('/cases');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(new RegExp(`The latest is “${title.replace(/[()]/g, '\\$&')}”\\.$`));
    await shot(page, 'cases', info.project.name);

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors, including content-policy violations').toEqual([]);
  });

  test('a case across domains: a satellite, a ship on the EU list, a company and a country, saved as CSV', async ({ page, baseURL, request }, info) => {
    const w = await watch(page, baseURL!);
    const title = `Across domains (${info.project.name})`;
    const c = (await (await request.post('/api/cases', { data: { title } })).json()) as { id: string };
    for (const subjectId of ['sat:25544', 'listing:eu-ships:1', 'company:25340000QGMWTRG3X533', 'country:UA']) {
      expect((await request.put(`/api/cases/${c.id}/items`, { data: { subjectId } })).ok()).toBe(true);
    }
    await page.goto(`/cases?case=${c.id}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    const items = page.getByRole('region', { name: 'Pinned' }).getByRole('listitem').filter({ has: page.getByRole('heading', { level: 3 }) });
    await expect(items).toHaveCount(4);
    await expect(items.filter({ hasText: 'ISS (ZARYA)' })).toContainText('goes to STIX and MISP as a note');
    await expect(items.filter({ hasText: 'Angara' })).toContainText('goes to STIX and MISP as a note');
    await expect(items.filter({ hasText: 'BystroBank' })).not.toContainText('as a note');
    await expect(page.getByText(/^2 items have no object of their kind in STIX or MISP/)).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot7(page, 'case-domains', info.project.name);

    const [csv] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'CSV' }).click()]);
    expect(csv.suggestedFilename()).toBe(`across-domains-${info.project.name}.csv`);
    const lines = readFileSync((await csv.path())!, 'utf8').trimEnd().split('\r\n');
    expect(lines[0]).toBe('kind,id,label,register_id,summary,note,pinned_at,sources,modes,data_times,obtained_at,raw_sha256,stix,misp');
    expect(lines.slice(1).map((l) => l.split(',')[1])).toEqual(['sat:25544', 'listing:eu-ships:1', 'company:25340000QGMWTRG3X533', 'country:UA']);
    const [stix] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'STIX 2.1 bundle' }).click()]);
    const bundle = JSON.parse(readFileSync((await stix.path())!, 'utf8')) as { objects: { type: string }[] };
    expect(bundle.objects.map((o) => o.type).sort()).toEqual(['grouping', 'identity', 'location', 'note', 'note', 'note', 'note']);

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors, including content-policy violations').toEqual([]);
  });
});
