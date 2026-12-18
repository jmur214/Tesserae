/**
 * The Space and Orbit screens (M3) from the bundled samples, offline: the
 * lead and NOAA's scales with their stated effects, the pass planner over a
 * receiver that never leaves the browser, the globe's deep links and the
 * orbit section of an object's detail panel.
 */
import { expect, test, type Page } from '@playwright/test';
import { screenshotter, watch } from './support';

const shot = screenshotter('m3');

/** Every request the page makes to the app itself, so a test can show what was (and was not) sent. */
function sent(page: Page): string[] {
  const out: string[] = [];
  page.on('request', (r) => out.push(`${r.method()} ${r.url()} ${r.postData() ?? ''}`));
  return out;
}

test.describe('space', () => {
  test('the lead, then NOAA’s scales with the forecasters’ reasons and the conditions behind them', async ({ page, baseURL }, info) => {
    test.setTimeout(90_000);
    const w = await watch(page, baseURL!);
    await page.goto('/space');
    const lead = page.getByRole('heading', { level: 1 });
    // The approach is picked by catalogue number on the server; the headline carries both names.
    await expect(lead).toHaveText(/^International Space Station: SL-3 R\/B \(12465\) predicted to pass 0\.3 km away/);
    const box = (await lead.boundingBox())!;
    expect(box.y + box.height).toBeLessThan(page.viewportSize()!.height * 0.5);
    await expect(page.getByRole('link', { name: 'Replay on the globe' }).first()).toHaveAttribute('href', '/orbit?replay=25544-12465');

    const weather = page.locator('#weather');
    await expect(weather.getByText('No NOAA storm or blackout level is in force.')).toBeVisible();
    await expect(weather.getByText(/No G1 \(Minor\) or greater geomagnetic storms are expected/)).toBeVisible();
    await expect(weather.getByRole('heading', { name: 'Next three days' })).toBeVisible();
    await expect(weather.getByText('437 km/s')).toBeVisible();
    await expect(weather.getByText(/an estimate/).first()).toBeVisible();
    await shot(page, 'space', info.project.name);
    await weather.getByRole('heading', { name: 'Next three days' }).scrollIntoViewIfNeeded();
    await shot(page, 'space-weather', info.project.name);

    // NOAA's own words for each level, kept beside the reading.
    await weather.getByText('What NOAA says each level does').click();
    await expect(weather.getByText(/Widespread voltage control problems/)).toBeVisible();

    for (const id of ['#approaches', '#launches', '#behaviour', '#reentries']) await expect(page.locator(id).getByRole('heading', { level: 2 })).toBeVisible();
    await expect(page.locator('#launches').getByText('NET', { exact: true }).first()).toBeVisible();
    // Staying together comes from the server's own screening, which takes a few seconds after start.
    // Picked by catalogue number: the catalogue's name for it is whatever the catalogue says.
    const together = page.locator('#behaviour').getByRole('listitem').filter({ hasText: '(101457)' });
    await expect(together).toContainText('but the catalogue does not record it as docked', { timeout: 45_000 });
    await page.locator('#approaches').scrollIntoViewIfNeeded();
    await shot(page, 'space-approaches', info.project.name);

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('launches and close approaches export as CSV with their source and data time', async ({ page, baseURL }, info) => {
    test.skip(info.project.name === 'phone', 'Downloads are the same on every screen size');
    const w = await watch(page, baseURL!);
    await page.goto('/space');
    const read = async (panel: string, name: string) => {
      const box = page.locator(panel);
      await box.getByText('Export').click();
      const [download] = await Promise.all([page.waitForEvent('download'), box.getByRole('menuitem', { name: /CSV/ }).click()]);
      expect(download.suggestedFilename()).toMatch(new RegExp(`^tesserae-${name}-.*\\.csv$`));
      return (await download.createReadStream()).toArray().then((c) => Buffer.concat(c).toString('utf8').trim().split('\r\n'));
    };
    const launches = await read('#launches', 'launches');
    expect(launches[0]).toBe('list,name,net,net_precision,status,provider,rocket,mission_type,orbit,pad,location,country,launch_library_id,last_updated,source,mode,data_time,obtained_at');
    expect(launches.slice(1).some((l) => l.startsWith('next,'))).toBe(true);
    expect(launches.slice(1).some((l) => l.startsWith('recent,'))).toBe(true);
    const approaches = await read('#approaches', 'close-approaches');
    expect(approaches[0]).toMatch(/^why,object_a,norad_a,elements_epoch_a,object_b,norad_b,type_b,elements_epoch_b,celestrak_tca,celestrak_range_km,speed_km_s,/);
    expect(approaches.length).toBeGreaterThan(1);
    expect(approaches.slice(1).every((l) => l.includes('sample'))).toBe(true);
    expect(w.external).toEqual([]);
  });

  test('the pass planner works from an example or this device’s location, which is never sent anywhere', async ({ page, baseURL, context }, info) => {
    const w = await watch(page, baseURL!);
    const requests = sent(page);
    await page.goto('/space#passes');
    const passes = page.locator('#passes');
    await expect(passes.getByText(/never sent to the Tesserae server or anywhere else/)).toBeVisible();

    await passes.getByRole('button', { name: 'Show an example for Greenwich, London' }).click();
    await expect(passes.getByText('Example: Royal Observatory, Greenwich')).toBeVisible();
    await expect(passes.getByText(/Not your location/)).toBeVisible();
    // Sample mode: the clock sits at the sample's time, and the planner says so.
    await expect(passes.getByText(/passes for the day the sample was captured, not today/)).toBeVisible();
    const rows = passes.locator('ol > li');
    await expect(rows.first()).toBeVisible();
    expect(await rows.count()).toBeLessThanOrEqual(8);
    await expect(passes.getByRole('button', { name: /^Show \d+ more of \d+ passes$/ })).toBeVisible();
    await expect(passes.getByRole('heading', { name: 'Fixed pointing' })).toBeVisible();

    await rows.first().getByRole('button', { name: 'Sky plot, tuning and evidence' }).click();
    await expect(rows.first().getByRole('button', { name: 'Hide' })).toHaveAttribute('aria-expanded', 'true');
    await expect(rows.first().getByRole('img', { name: /pass: rises .*, peaks \d+ degrees/ })).toBeVisible();
    await expect(rows.first().getByText(/Tesserae’s suggestion, not the operator’s/)).toBeVisible();
    await passes.scrollIntoViewIfNeeded();
    await shot(page, 'passes', info.project.name);

    await passes.getByRole('radiogroup', { name: 'Lowest peak' }).getByRole('radio', { name: /30°/ }).click();
    await expect(rows.first()).toBeVisible();

    // This device's location, granted for the test: a spot in Manchester.
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 53.4794, longitude: -2.2453 });
    await passes.getByRole('button', { name: 'Set my own' }).click();
    await passes.getByRole('button', { name: 'Use this device’s location' }).click();
    await expect(passes.getByText(/from this device/)).toBeVisible();
    await expect(passes.getByText('Your receiver', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('tesserae.receiver'))).toContain('53.479');
    await page.reload();
    await expect(page.locator('#passes').getByText(/from this device/)).toBeVisible();

    const leaked = requests.filter((r) => /53\.47|51\.47|-2\.24|-0\.000/.test(r));
    expect(leaked, 'requests carrying the receiver’s position').toEqual([]);
    expect(w.external).toEqual([]);
    expect(w.problems).toEqual([]);
  });

  test('the lead opens with its orbit, radio and approaches in the detail panel', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/space');
    await page.getByRole('button', { name: 'Details', exact: true }).click();
    const panel = page.getByRole('dialog');
    const orbit = panel.getByRole('region', { name: 'Orbit' });
    await expect(orbit.getByRole('heading', { name: 'Orbit' })).toBeVisible();
    await expect(orbit.getByRole('button', { name: 'Copy two-line set' })).toBeVisible();
    await expect(orbit.getByRole('heading', { name: 'Radio' })).toBeVisible();
    await expect(orbit.getByText('437.825 MHz').first()).toBeVisible();
    await expect(orbit.getByRole('heading', { name: 'Close approaches' })).toBeVisible();
    await expect(orbit.getByRole('link', { name: 'Show on the globe' })).toHaveAttribute('href', '/orbit?sat=25544');
    await orbit.getByRole('heading', { name: 'Radio' }).scrollIntoViewIfNeeded();
    await shot(page, 'detail-orbit', info.project.name);
    expect(w.external).toEqual([]);
    expect(w.problems).toEqual([]);
  });
});

test.describe('orbit', () => {
  test('the globe places the catalogue and follows links to an object and a replay', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/orbit?sat=25544');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^[\d,]+ objects, placed for the clock time$/);
    const selected = page.getByRole('region', { name: 'Selected object' });
    await expect(selected.getByRole('heading', { name: /ISS/ })).toBeVisible();
    await expect(page).not.toHaveURL(/sat=/);
    await expect(page.getByTestId('globe-stats')).toHaveText(/drawn/);
    await shot(page, 'orbit', info.project.name);

    await page.getByPlaceholder('Find by catalogue number or name').fill('44909');
    await page.getByRole('button', { name: /^44909 / }).click();
    await expect(selected.getByRole('heading', { name: /RS-44/ })).toBeVisible();

    await page.goto('/orbit?replay=25544-12465');
    const replay = page.getByRole('region', { name: 'Close-approach replay' });
    await expect(replay).toBeVisible();
    await expect(replay.getByText(/SL-3 R\/B/).first()).toBeVisible();
    await expect(page).not.toHaveURL(/replay=/);
    await shot(page, 'orbit-replay', info.project.name);

    expect(w.external).toEqual([]);
    expect(w.problems).toEqual([]);
  });
});
