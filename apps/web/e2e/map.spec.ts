/**
 * The Map screen (M5), offline from the bundled samples: every layer says
 * where its marks come from and how they are placed, the local-only outage
 * data says why it is absent, and nothing leaves the app. Counts are the
 * ones apps/server/test/map.test.ts checks against the sample files.
 */
import { expect, test } from '@playwright/test';
import { screenshotter, watch, layersPanel, openKey } from './support';

const shot = screenshotter('m5');
const shot6 = screenshotter('m6');
const shot8 = screenshotter('m8');

test.describe('map', () => {
  test('layers, marks, the list view and the selected card', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    const asked: string[] = [];
    page.on('request', (r) => {
      const m = /\/api\/map\/layers\/([a-z0-9-]+)|\/api\/basemap\/(towns)/.exec(r.url());
      if (m) asked.push(m[1] ?? m[2]!);
    });
    await page.goto('/map');
    // The headline says what is raised and where, in the brief's order.
    const lead = page.getByRole('heading', { level: 1 });
    await expect(lead).toHaveText('Ship stopped at sea in the North Sea and GPS interference near Al Fujayrah', { timeout: 20_000 });
    // The two-second check: the headline and the whole map are on the first screen; on a laptop the map takes the width of the page.
    const map = page.getByRole('application', { name: 'World map' });
    await expect(map).toBeVisible();
    expect((await lead.boundingBox())!.y).toBeLessThan(page.viewportSize()!.height);
    const opened = (await map.boundingBox())!;
    if (info.project.name === 'phone') {
      expect(opened.y + opened.height, 'the whole map on the first screen').toBeLessThan(page.viewportSize()!.height - 60);
      expect(opened.height, 'about half the screen').toBeGreaterThan(page.viewportSize()!.height * 0.4);
    } else {
      expect(opened.y + opened.height, 'the whole map on the first screen').toBeLessThanOrEqual(page.viewportSize()!.height);
      expect(opened.width, 'as wide as the page').toBeGreaterThan((await page.locator('main').boundingBox())!.width - 60);
      expect(opened.height, 'more than half the screen').toBeGreaterThan(page.viewportSize()!.height * 0.55);
    }
    // Each is a pin over everything else, with an icon for what it is, in the brief's level colour, and listed under the map with the same pin.
    const ship = map.locator('g[class*="pin_"][data-tip="Ship stopped at sea: ANATOLY KOLODKIN"]:has([data-symbol])');
    const gnssPin = map.locator('g[class*="pin_"][data-tip="GNSS interference, Arabian Sea and Gulf of Oman: warned of and measured"]:has([data-symbol])');
    await expect(ship).toBeVisible();
    await expect(gnssPin).toBeVisible();
    await expect(ship).toHaveAttribute('data-tip-text', 'North Sea · 56.14° N, 6.39° E · 15 Dec UTC · signals + financial');
    expect(await ship.getAttribute('class')).toMatch(/pin_elevated/);
    await expect(ship.locator('[data-symbol="ship"]')).toHaveCount(1);
    await expect(gnssPin.locator('[data-symbol="gnss"]')).toHaveCount(1);
    const raised = page.getByRole('region', { name: 'Raised by the brief' });
    await expect(raised.getByRole('listitem')).toHaveText([
      'Ship stopped at sea: ANATOLY KOLODKINNorth Sea · 56.14° N, 6.39° E · 15 Dec UTC · signals + financial',
      'GNSS interference, Arabian Sea and Gulf of Oman: warned of and measurednear Al Fujayrah, United Arab Emirates · 15 Dec UTC · published reporting + signals',
    ]);
    // Each pin carries its words beside it, what it is and where: on a laptop over the whole world, on a phone over what is going on.
    const shipLabel = page.getByRole('button', { name: /^Ship stopped at sea, North Sea · 15 Dec\. Ship stopped at sea: ANATOLY KOLODKIN/ });
    await expect(shipLabel).toHaveText('Ship stopped at seaNorth Sea · 15 Dec');
    await expect(page.getByRole('button', { name: /^GPS interference, near Al Fujayrah · 15 Dec\. / })).toHaveText('GPS interferencenear Al Fujayrah · 15 Dec');
    const pinBox = (await ship.boundingBox())!;
    const labelBox = (await shipLabel.boundingBox())!;
    const gap = Math.hypot(Math.max(labelBox.x - (pinBox.x + pinBox.width), pinBox.x - (labelBox.x + labelBox.width), 0), Math.max(labelBox.y - (pinBox.y + pinBox.height), pinBox.y - (labelBox.y + labelBox.height), 0));
    expect(gap, 'label near its pin').toBeLessThan(90);
    // A finger's width to tap a pin.
    expect((await ship.locator('circle').first().boundingBox())!.width).toBeGreaterThanOrEqual(43);
    // What the map cannot show is said under it, with where to find it.
    const off = page.getByRole('region', { name: 'Not on this map' });
    await expect(off).toContainText('5 more raised in the brief are not drawn here: 4 cyber, 1 space.');
    await expect(off.getByRole('link', { name: 'On the Brief' })).toHaveAttribute('href', '/');
    await expect(off).toContainText('Internet outages: no data held on this computer, so nothing is drawn.');

    const layers = await layersPanel(page, info.project.name);
    await expect(layers.getByLabel('Earthquakes')).toBeChecked();
    await expect(layers.getByLabel('News-coded conflict')).toBeChecked();
    await expect(layers.getByLabel('Earlier disaster alerts')).not.toBeChecked();
    await expect(layers).toContainText('121 earthquakes from 16 Nov 2026 to 11 Dec 2026.');
    await expect(layers).toContainText('219 coded events at 90 places, from the newest 15 minutes of news held.');
    // IODA's data may not be shared: the default country layer says so instead of drawing nothing silently.
    await expect(layers.getByLabel('Internet outages')).toBeChecked();
    await expect(layers).toContainText('No outage data is held on this computer.');
    await expect(layers).toContainText('pnpm capture ioda');
    // The last 7 days to the newest data held (18 Dec 17:25 UTC): 2 pins for the 2 findings, 1 earthquake of 121, 2 disaster alerts of 4,
    // UCDP's newest month of deadly fighting at 1,447 places, 90 places of coded conflict, 11 spoofing places, and 1,082 interference cells.
    await expect(page.getByText('Map · 7 days to the newest data held, 18 Dec 17:25 UTC')).toBeVisible();
    await expect(page.getByRole('group', { name: 'Time window' }).getByRole('button', { name: '7 days' })).toHaveAttribute('aria-pressed', 'true');
    await expect(layers).toContainText('In the last 7 days: 1 of the 121 held; 120 are older and not drawn.');
    await expect(layers).toContainText('In the last 7 days: 2 of the 4 held; 2 are older and not drawn.');
    // Launch hazards are the largest shapes and none is raised: off at first.
    await expect(layers.getByLabel('Launch and re-entry hazard areas')).not.toBeChecked();
    await expect(layers.getByLabel('GNSS interference, from aircraft')).toBeChecked();
    // The cells and the marks the brief does not raise are drawn into one picture under the pins, which says what it drew; only the pins stay as shapes.
    const picture = map.locator('canvas[data-drawn]');
    await expect(picture).toHaveAttribute('data-drawn', 'gnss:1082 quakes:1 hazards:2 violence:1447 conflict:90 spoofing:11');
    // Where there is room each is a picture of what it is, not a shape that needs a key: fighting and interference show at once.
    // Fighting has one mark for each country with 100 or more killed in the month, 15 of them, and its land is shaded; the places are dots under them.
    if (info.project.name === 'phone') await expect(picture).toHaveAttribute('data-pictured', /(^| )fighting:\d/);
    else {
      await expect(picture).toHaveAttribute('data-pictured', /(^| )fighting:15( |$)/);
      await expect(map.locator('path[data-tip="Ukraine"]')).toHaveAttribute('data-tip-text', /^6,194 deaths in 256 events of organised violence in October 2026/);
      await expect(map.locator('path[data-tip="Palestine"]')).toHaveAttribute('data-tip-text', /^Israel and Palestine: 147 deaths/);
    }
    // News read by a machine is never a picture of fighting, nor any picture at this view.
    await expect(picture).not.toHaveAttribute('data-pictured', /news/);
    await expect(picture).toHaveAttribute('data-pictured', /(^| )gnss:\d/);
    await expect(picture).toHaveAttribute('data-pictured', /(^| )spoofing:\d/);
    // UCDP publishes some weeks behind: what is drawn of it carries its date, on the map's own page.
    await expect(page.getByText(/^Newest held · Deadly fighting: to 31 Oct/)).toBeVisible();
    await expect(map.locator('g[data-tip]')).toHaveCount(2);
    // The one-line key names each layer drawn, and says that blank is no data, not nothing there.
    await expect(page.getByRole('group', { name: 'Key' })).toContainText('GPS interference (not measured everywhere)');
    await expect(page.getByRole('group', { name: 'Key' })).toContainText('Deadly fighting100 or more killed1,000 or more killed');
    await openKey(page);
    await expect(page.getByText('Under them, not raised: 1,551 marks and 1,082 shaded cells from 7 layers.')).toBeVisible();
    // Only the layers that are on are fetched; the towns not at all at the whole-world view.
    expect([...new Set(asked)].sort()).toEqual(['conflict', 'findings', 'gnss', 'hazards', 'outages', 'quakes', 'spoofing', 'violence']);
    expect(asked.length, 'each asked once').toBe(8);
    // The first screen, as it opens.
    if (info.project.name !== 'phone') await layers.getByRole('button', { name: 'Close' }).click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, 'map', info.project.name);

    // A pin opens its finding's card: under the map on a phone; on a laptop over the side of the map away from the pin, never over the pin or its pieces.
    // The map moves to fit the finding's pieces, joined to it, with the rest faded; the card names only the finding's own sources.
    const reset = page.getByRole('button', { name: 'Show the whole world' });
    await gnssPin.click();
    const picked = page.getByRole('region', { name: 'Selected: GNSS interference, Arabian Sea and Gulf of Oman: warned of and measured' });
    await expect(picked).toContainText('Corroborated');
    // The many other marks under a pin at the whole-world view wait in a fold, and the hover box has gone.
    if (info.project.name !== 'phone') {
      await expect(picked.getByText(/^\d+ more marks are at this place$/)).toBeAttached();
      await expect(page.locator('[data-tooltip]')).toHaveCount(0);
    }
    await expect(picked).toContainText('Its pieces with a place are drawn on the map, joined to it, up to 137 km from where it started.');
    await expect(map.locator('g[data-tip^="Signals: "][data-tip$="aircraft reported position accuracy dropping from good to poor"]')).toHaveCount(3);
    await expect(picked).toContainText('Navigational warnings');
    await expect(picked).toContainText('Aircraft archive, by day');
    await expect(picked).not.toContainText('Bluesky');
    await expect(page).toHaveURL(/sel=findings%2Fpoint%2Ffinding%3Agnss-warning/);
    await expect(page).toHaveURL(/at=25\.\d+%2C5\d\.\d+%2C32/);
    const [cardBox, mapBox] = [(await picked.boundingBox())!, (await map.boundingBox())!];
    if (info.project.name === 'phone') expect(cardBox.y, 'the card is under the map').toBeGreaterThanOrEqual(mapBox.y + mapBox.height);
    else {
      expect(cardBox.width, 'the card leaves most of the map').toBeLessThan(mapBox.width * 0.45);
      const over = page.locator('[data-aside]');
      const aside = (await over.boundingBox())!;
      expect(aside.y + aside.height, 'the card stays inside the map').toBeLessThanOrEqual(mapBox.y + mapBox.height + 1);
      for (const mark of [gnssPin, ...(await map.locator('g[data-tip^="Signals: "][data-tip$="aircraft reported position accuracy dropping from good to poor"]').all())]) {
        const b = (await mark.boundingBox())!;
        expect(b.x + b.width / 2 < aside.x || b.x + b.width / 2 > aside.x + aside.width, 'a piece is not under the card').toBe(true);
      }
    }
    await shot(page, 'map-evidence', info.project.name);
    await picked.getByRole('button', { name: 'Close' }).click();
    await expect(map.locator('g[data-tip^="Signals: "][data-tip$="aircraft reported position accuracy dropping from good to poor"]')).toHaveCount(0);
    await reset.click();
    await expect(reset).toBeDisabled();
    // The pins can be put away to see the marks under them.
    await page.getByLabel('Show them').uncheck();
    await expect(ship).toHaveCount(0);
    await expect(page.getByText('Drawn: 1,553 marks and 1,082 shaded cells from 7 layers.')).toBeVisible();
    await page.getByLabel('Show them').check();

    // 24 hours: what has nothing that recent says so, with its newest time, and the pins stay, marked as older.
    await page.getByRole('group', { name: 'Time window' }).getByRole('button', { name: '24 hours' }).click();
    await expect(page).toHaveURL(/window=24h/);
    await expect(page.getByText('Map · 24 hours to the newest data held, 18 Dec 17:25 UTC')).toBeVisible();
    await expect(off).toContainText(
      'Nothing from the last 24 hours, so not drawn: Earthquakes (newest 11 Dec UTC), researched conflict events (newest 31 Oct UTC), news-coded conflict (newest 11 Dec UTC), GNSS interference, from aircraft (newest 15 Dec UTC), GNSS spoofing, from aircraft (newest 15 Dec UTC).',
    );
    await expect(raised.getByRole('listitem').first()).toContainText('before this window, still raised');
    await expect(ship).toBeVisible();
    await expect(picture).toHaveAttribute('data-drawn', 'hazards:2');
    // Everything held: as before the window.
    await off.getByRole('button', { name: 'Show the last 7 days' }).click();
    await expect(page).not.toHaveURL(/window=/);
    await page.getByRole('group', { name: 'Time window' }).getByRole('button', { name: 'All held' }).click();
    await expect(page.getByText('Map · everything held')).toBeVisible();
    await expect(picture).toHaveAttribute('data-drawn', 'gnss:1082 quakes:121 hazards:4 violence:1447 conflict:90 spoofing:11');
    await expect(page).toHaveURL(/window=all/);

    // Zoom works, and returns to the whole world.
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

  test('where: country and sea names, the busiest activity named and counted, and going to a place', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    const towns: string[] = [];
    page.on('request', (r) => r.url().includes('/api/basemap/towns') && towns.push(r.url()));
    await page.goto('/map');
    const map = page.getByRole('application', { name: 'World map' });
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Ship stopped at sea', { timeout: 20_000 });
    // Quiet names of countries and seas where they fit, from Natural Earth: on a laptop over the whole world; a phone opens on what is going on, Europe to the Gulf.
    const phone = info.project.name === 'phone';
    await expect(map.locator('text', { hasText: /^BRAZIL$/ })).toHaveCount(phone ? 0 : 1);
    await expect(map.locator('text', { hasText: /^SOUTH ATLANTIC OCEAN$/ })).toHaveCount(phone ? 0 : 1);
    if (phone) {
      // Named where it opens: countries round the pins, besides those named with their count.
      await expect(map.locator('text', { hasText: /^(TUNISIA|NEPAL|UGANDA|SRI LANKA|IRAN|EGYPT)$/ }).first()).toBeVisible();
      await expect(page.getByRole('button', { name: 'Show the whole world' })).toBeEnabled();
    }
    // What else is going on: the deadliest fighting by country, then interference grouped and counted, then the spoofing places with most aircraft.
    const busiest = page.getByRole('region', { name: 'Also going on' });
    // A phone lists the first four, the rest a tap away.
    if (phone) {
      await expect(busiest.getByRole('listitem')).toHaveCount(4);
      await busiest.getByRole('button', { name: 'Show 7 more' }).click();
    }
    await expect(busiest.getByRole('listitem')).toHaveCount(11);
    await expect(busiest.getByRole('button')).toHaveText([
      'Ukraine: 6,194 deaths',
      'Yemen: 1,573 deaths',
      'Nigeria: 969 deaths',
      'Sudan: 730 deaths',
      'Pakistan: 545 deaths',
      'Ethiopia: 388 deaths',
      'Baltic Sea: 104 cells',
      'Black Sea: 98 cells',
      'Myanmar: 49 cells',
      'near Moscow, Russia: 10 aircraft',
      'Persian Gulf: 9 aircraft',
    ]);
    // Each group's name and what is going on there is on the map too, where there is room; on a phone, a finger's height to tap.
    // On a phone the pins' labels come first, and the busiest are labelled where room is left.
    const balticLabel = page.getByRole('button', { name: 'Baltic Sea: GPS interference, 104 cells' });
    const ukraineLabel = page.getByRole('button', { name: 'Ukraine: ~6,200 killed, Oct, 6,194 deaths' });
    if (phone) {
      const onMap = map.locator('..').getByRole('button', { name: /, [\d,]+ (cells|aircraft|deaths)$/ });
      await expect.poll(() => onMap.count()).toBeGreaterThanOrEqual(3);
      // Measured in one go: labels move as the last of the marks come in.
      for (const h of await onMap.evaluateAll((all) => all.map((l) => l.getBoundingClientRect().height))) expect(h).toBeGreaterThanOrEqual(44);
    } else await expect(balticLabel).toBeVisible();
    // Always with its month: October's deaths must not read as this week's.
    await expect(ukraineLabel).toHaveText('Ukraine~6,200 killed, Oct');
    expect(towns, 'towns are not fetched at the whole-world view').toEqual([]);
    // A layer that is off is not fetched, and does not claim to be loading.
    const panel = await layersPanel(page, info.project.name);
    await expect(panel).not.toContainText('Loading…');
    await panel.getByRole('button', { name: phone ? 'Back to the map' : 'Close' }).click();
    if (phone) await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, 'map-where', info.project.name);
    if (!phone) {
      // The wheel scrolls the page past the map, and says how to zoom it instead.
      const at = (await balticLabel.boundingBox())!;
      await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
      await page.mouse.wheel(0, 200);
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
      await expect(page.getByRole('status').filter({ hasText: 'To zoom, hold Ctrl as you scroll, or click the map first' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Show the whole world' })).toBeDisabled();
      // With Ctrl held, as a trackpad's pinch does, the wheel over a label zooms the map, as over the map itself, and leaves the page where it is.
      await page.evaluate(() => window.scrollTo(0, 0));
      const again = (await balticLabel.boundingBox())!;
      await page.mouse.move(again.x + again.width / 2, again.y + again.height / 2);
      await page.keyboard.down('Control');
      await page.mouse.wheel(0, -380);
      await page.keyboard.up('Control');
      await expect(page.getByRole('button', { name: 'Show the whole world' })).toBeEnabled();
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      await page.getByRole('button', { name: 'Show the whole world' }).click();
      // After a click on the map the wheel zooms it with nothing held, until the pointer leaves the map.
      const box = (await map.boundingBox())!;
      await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.9);
      await page.mouse.wheel(0, -380);
      await expect(page.getByRole('button', { name: 'Show the whole world' })).toBeEnabled();
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      await page.getByRole('button', { name: 'Show the whole world' }).click();
    }
    await expect(busiest.getByRole('listitem').first()).toContainText('deaths in 256 events of organised violence in October 2026, by UCDP’s best estimates · 31 Oct UTC');
    await expect(busiest.getByRole('listitem').filter({ hasText: 'Baltic Sea' })).toContainText('cells where over 10% of aircraft reported their position accuracy dropping · also: Finland 21, Lithuania 14, Poland 11 and 8 more · 15 Dec UTC');
    await busiest.getByText('How these are found').click();
    await expect(busiest).toContainText('grouped where each lies within 300 km of another');

    // Going to a town by name: it is framed and named, whatever else is drawn there, and on a laptop so are its neighbours.
    const goTo = page.getByRole('searchbox', { name: /Go to place/ });
    await goTo.fill('Moscow');
    await expect(page.getByRole('list', { name: 'Places found' }).getByRole('button').first()).toHaveText('Moscow Town in Russia');
    await goTo.press('Enter');
    await expect(page.getByText('Showing Moscow, Russia.')).toBeVisible();
    expect(towns.length, 'towns fetched once wanted').toBe(1);
    await expect(map.locator('text', { hasText: /^Moscow, Russia$/ })).toBeVisible();
    if (!phone) await expect(map.locator('text', { hasText: /^(Tula|Ryazan|Vladimir|Yaroslavl)$/ }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show the whole world' })).toBeEnabled();
    await shot(page, 'map-goto-moscow', info.project.name);
    // A position in degrees.
    await goTo.fill('25.12, 56.33');
    await goTo.press('Enter');
    await expect(page.getByText('Showing 25.12° N, 56.33° E.')).toBeVisible();
    // Back to the whole world.
    await page.getByRole('button', { name: 'Whole world', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Show the whole world' })).toBeDisabled();

    // Choosing a country frames it and opens its own card: its count, then its deadliest events. Zoomed in, its places have marks of their own.
    await busiest.getByRole('button', { name: 'Ukraine: 6,194 deaths' }).click();
    const ukraine = page.getByRole('region', { name: 'Selected: Ukraine' });
    await expect(ukraine).toContainText('6,194 deaths in 256 events of organised violence in October 2026, by UCDP’s best estimates');
    await expect(ukraine.getByRole('button', { name: 'Kramatorsk town: Russia - Ukraine' })).toBeVisible();
    await expect(page).toHaveURL(/sel=violence%2Fcountry%2FUA/);
    await expect(map.locator('canvas[data-drawn]')).toHaveAttribute('data-pictured', /(^| )fighting:\d{3}/);
    await page.evaluate(() => window.scrollTo(0, 0));
    // A snapshot in the moment of the scroll catches the picture of the marks half painted.
    await page.waitForTimeout(1000);
    await shot(page, 'map-country', info.project.name);

    // A click on a country's shaded land opens the country's card, not that of a place in it.
    if (!phone) {
      await page.getByRole('button', { name: 'Show the whole world' }).click();
      await ukraine.getByRole('button', { name: 'Close' }).click();
      await expect(page.getByRole('region', { name: /^Selected: / })).toHaveCount(0);
      await page.evaluate(() => window.scrollTo(0, 0));
      const congo = (await map.locator('path[data-tip="Dem. Rep. Congo"]').boundingBox())!;
      await page.mouse.click(congo.x + congo.width * 0.62, congo.y + congo.height * 0.62);
      const picked = page.getByRole('region', { name: /^Selected: Dem(\.|ocratic) Rep/ });
      await expect(picked).toContainText(/\d+ deaths in \d+ events of organised violence in October 2026/);
      await picked.getByRole('button', { name: 'Close' }).click();
    }

    // Choosing a group frames it and opens its strongest cell.
    await busiest.getByRole('button', { name: 'Baltic Sea: 104 cells' }).click();
    await expect(page.getByText('Showing Baltic Sea, 104 cells.')).toBeVisible();
    await expect(page.getByRole('region', { name: /^Selected: .*% of aircraft/ })).toBeVisible();

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('the map comes first and the layers wait behind a button; an item picked from the list is shown on the map', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/map');
    if (info.project.name === 'phone') {
      // The view a phone opens on does not depend on which answer comes first: with the list of layers held back until the brief's items have come, it is the same.
      const drawn = page.getByRole('application', { name: 'World map' }).locator('g[transform^="translate"]').first();
      const opened = async () => {
        await expect(page.getByRole('button', { name: /^Ukraine: ~6,200 killed/ })).toBeVisible({ timeout: 20_000 });
        await page.waitForTimeout(300);
        return drawn.getAttribute('transform');
      };
      const first = await opened();
      expect(first).not.toBe('translate(0,0) scale(1)');
      const overviewCame = page.waitForResponse((r) => r.url().includes('/api/map/overview'));
      await page.route(/\/api\/map\/layers$/, async (route) => {
        await overviewCame;
        await route.continue();
      });
      await page.reload();
      expect(await opened()).toBe(first);
    }
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Ship stopped at sea', { timeout: 20_000 });
    const map = page.getByRole('application', { name: 'World map' });
    const panel = page.getByRole('complementary', { name: 'Layers' });
    if (info.project.name === 'phone') {
      // Which layers are on, in a line; the 23 rows only when asked for, from the button on the map.
      await expect(panel.getByRole('checkbox')).toHaveCount(0);
      await expect(panel).toContainText('8 of 23 on: Corroborated findings, Earthquakes, Disaster alerts, Researched conflict events, News-coded conflict, GNSS interference, from aircraft, GNSS spoofing, from aircraft, Internet outages.');
      const button = page.getByRole('button', { name: 'Layers · 8 on' });
      await expect(button).toHaveAttribute('aria-expanded', 'false');
      await button.click();
      await expect(button).toHaveAttribute('aria-expanded', 'true');
      await expect(panel.getByLabel('Earthquakes')).toBeChecked();
      await expect(panel.getByRole('heading', { name: 'Layers', exact: true })).toBeInViewport();
      await panel.getByRole('button', { name: 'Back to the map' }).click();
      await expect(panel.getByRole('checkbox')).toHaveCount(0);
      await expect(map).toBeInViewport({ ratio: 0.9 });
      // One finger leaves the map where it is, so the page still scrolls; a sideways drag says how to move the map.
      const drawn = map.locator('g[transform^="translate"]').first();
      const before = await drawn.getAttribute('transform');
      await map.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const at = (type: string, x: number) => el.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true, clientX: x, clientY: r.top + r.height / 2 }));
        at('pointerdown', r.left + 200);
        for (let x = 190; x >= 100; x -= 10) at('pointermove', r.left + x);
        at('pointerup', r.left + 100);
      });
      await expect(page.getByRole('status').filter({ hasText: 'Use two fingers to move the map' })).toBeVisible();
      expect(await drawn.getAttribute('transform')).toBe(before);
      await expect(page.getByRole('status').filter({ hasText: 'Use two fingers to move the map' })).toHaveCount(0, { timeout: 5000 });
    } else {
      // On a laptop they open beside the map, which stays in view, and closing them gives the map its width back.
      await expect(panel).toHaveCount(0);
      const wide = (await map.boundingBox())!.width;
      const button = page.getByRole('button', { name: 'Layers · 8 on' });
      await expect(button).toHaveAttribute('aria-expanded', 'false');
      await button.click();
      await expect(button).toHaveAttribute('aria-expanded', 'true');
      await expect(panel.getByLabel('Earthquakes')).toBeChecked();
      const beside = (await map.boundingBox())!;
      expect(beside.width).toBeLessThan(wide - 300);
      expect((await panel.boundingBox())!.x).toBeGreaterThanOrEqual(beside.x + beside.width);
      await panel.getByLabel('US airspace restrictions').scrollIntoViewIfNeeded();
      await expect(map).toBeInViewport({ ratio: 0.9 });
      await panel.getByRole('button', { name: 'Close' }).click();
      await expect(panel).toHaveCount(0);
      await expect.poll(async () => (await map.boundingBox())!.width).toBe(wide);
    }
    // Picked from the list under the map: the map moves to it and its card opens; on a phone the map comes back into view, with the card under it.
    await page.getByRole('region', { name: 'Raised by the brief' }).getByRole('button', { name: /^GNSS interference, Arabian Sea/ }).click();
    const card = page.getByRole('region', { name: 'Selected: GNSS interference, Arabian Sea and Gulf of Oman: warned of and measured' });
    await expect(card).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show the whole world' })).toBeEnabled();
    // The pin is on the map, and the map on the screen.
    // Measured once the map is in view and the page has stopped gliding to it: two boxes taken as it moves do not agree.
    await expect(map).toBeInViewport({ ratio: 0.9 });
    let y = NaN;
    await expect.poll(async () => { const was = y; y = await page.evaluate(() => window.scrollY); return y === was; }, { intervals: [150] }).toBe(true);
    const pin = (await map.locator('g[data-tip^="GNSS interference"] circle').first().boundingBox())!;
    const box = (await map.boundingBox())!;
    expect(pin.x).toBeGreaterThan(box.x);
    expect(pin.x + pin.width).toBeLessThan(box.x + box.width);
    expect(pin.y).toBeGreaterThan(box.y);
    expect(pin.y + pin.height).toBeLessThan(box.y + box.height);
    await page.waitForTimeout(400);
    await shot(page, 'map-picked', info.project.name);

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('the address keeps the layers, the view and what is chosen, and the Brief, Fusion, cases and country pages link to the map', async ({ page, baseURL, request }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/map');
    const map = page.getByRole('application', { name: 'World map' });
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Ship stopped at sea', { timeout: 20_000 });
    await expect(page).not.toHaveURL(/[?&](layers|at|sel)=/);

    // A layer turned on is written into the address.
    let layers = await layersPanel(page, info.project.name);
    await layers.getByLabel('Radiation now, Germany').check();
    await expect(page).toHaveURL(/layers=[^&]*radiation/);

    // Picked from the list: chosen, and the map moves to it. Its card names only the sources it came from: the ship report and the lists that name it.
    await page.getByRole('region', { name: 'Raised by the brief' }).getByRole('button', { name: /^Ship stopped at sea: ANATOLY KOLODKIN/ }).click();
    const card = page.getByRole('region', { name: 'Selected: Ship stopped at sea: ANATOLY KOLODKIN' });
    await expect(card).toBeVisible();
    for (const name of ['Ships in Danish waters, by day', 'OFAC SDN list', 'UK Sanctions List', 'EU list of banned ships (Annex XLII)']) await expect(card).toContainText(name);
    for (const name of ['EU financial sanctions list', 'Navigational warnings', 'Bluesky', 'Earthquakes']) await expect(card).not.toContainText(name);
    await expect(page).toHaveURL(/sel=findings%2Fpoint%2Ffinding%3Aship-stop/);
    // The middle of the view and its zoom: near the top of the world the view cannot be centred on the ship, so its middle is south of it.
    await expect(page).toHaveURL(/at=\d+\.\d+%2C\d+\.\d+%2C[\d.]+(&|$)/);
    const viewOf = async () => {
      const m = /translate\((-?[\d.]+),(-?[\d.]+)\) scale\(([\d.]+)\)/.exec((await map.locator('g[transform]').first().getAttribute('transform')) ?? '');
      return m ? m.slice(1).map(Number) : [];
    };
    const before = await viewOf();
    expect(before[2]).toBeGreaterThan(1);

    // A reload keeps all three: the layer, what is chosen, and where the map looks (to about a kilometre).
    await page.reload();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect.poll(async () => (await viewOf())[2]).toBeCloseTo(before[2]!, 1);
    const after = await viewOf();
    expect(Math.abs(after[0]! - before[0]!)).toBeLessThan(before[2]! * 0.05);
    // The map is wider now, with the layers closed, and its height in its own units is a whole number: up to one more unit apart.
    expect(Math.abs(after[1]! - before[1]!)).toBeLessThan(before[2]! * 0.05 + 1);
    layers = await layersPanel(page, info.project.name);
    await expect(layers.getByLabel('Radiation now, Germany')).toBeChecked();
    // Closing the card takes it out of the address. On a laptop the whole world, where the map opens, takes the view out;
    // a phone opens on what is going on, so the whole world is kept there as a view of its own.
    await card.getByRole('button', { name: 'Close' }).click();
    await expect(page).not.toHaveURL(/sel=/);
    await page.getByRole('button', { name: 'Show the whole world' }).click();
    if (info.project.name === 'phone') await expect(page).toHaveURL(/at=0\.00%2C0\.00%2C1(&|$)/);
    else await expect(page).not.toHaveURL(/at=/);

    // The Brief links each item the map places, and only those; following one moves the map to it and chooses it.
    await page.goto('/');
    const gnssItem = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: /^GNSS interference, Arabian Sea/ }) });
    await expect(gnssItem.getByRole('link', { name: 'Show on map' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('link', { name: 'Show on map' })).toHaveCount(2);
    await gnssItem.getByRole('link', { name: 'Show on map' }).click();
    const gnss = page.getByRole('region', { name: 'Selected: GNSS interference, Arabian Sea and Gulf of Oman: warned of and measured' });
    await expect(gnss).toBeVisible({ timeout: 20_000 });
    await expect(page).toHaveURL(/sel=findings%2Fpoint%2Ffinding%3Agnss-warning/);
    await expect(page).not.toHaveURL(/item=/);
    await expect(map.locator('g[data-tip^="Signals: "]')).toHaveCount(3);

    // An item the map cannot place says so.
    await page.goto(`/map?item=${encodeURIComponent('cve:CVE-2026-136858')}`);
    await expect(page.getByRole('status').filter({ hasText: 'not on the map' })).toContainText('JetBrains TeamCity: CVE-2026-136858 added to CISA’s exploited list on 10 Dec, critical and automatable: not on the map, as its source gives no place to put it.');

    // Fusion links its findings the same way.
    await page.goto('/fusion');
    const finding = page.getByRole('article').filter({ hasText: 'GNSS interference, Arabian Sea' });
    await expect(finding.getByRole('link', { name: 'Show on map' })).toHaveAttribute('href', `/map?item=${encodeURIComponent('finding:gnss-warning:event:nga-warnings:HYDROPAC-627-26')}`);

    // A case links what it holds that the map places: the finding, not the vulnerability.
    const made = await request.post('/api/cases', { data: { title: `Map links (${info.project.name})` } });
    const caseId = ((await made.json()) as { id: string }).id;
    for (const subjectId of ['finding:gnss-warning:event:nga-warnings:HYDROPAC-627-26', 'cve:CVE-2026-136858']) {
      expect((await request.put(`/api/cases/${caseId}/items`, { data: { subjectId } })).ok()).toBe(true);
    }
    await page.goto(`/cases?case=${caseId}`);
    const pinned = page.getByRole('region', { name: 'Pinned' }).getByRole('listitem').filter({ has: page.getByRole('heading', { level: 3 }) });
    await expect(pinned).toHaveCount(2);
    await expect(pinned.filter({ hasText: 'GNSS interference' }).getByRole('link', { name: 'Show on map' })).toBeVisible({ timeout: 20_000 });
    await expect(pinned.filter({ hasText: 'CVE-2026-136858' }).getByRole('link', { name: 'Show on map' })).toHaveCount(0);

    // A country page opens the map framed on the country, with its layer on.
    await page.goto('/geo?country=UA');
    await page.getByRole('link', { name: 'On the map' }).first().click();
    await expect(page).toHaveURL(/on=violence/);
    await expect(page).not.toHaveURL(/country=/, { timeout: 20_000 });
    await expect(page).toHaveURL(/at=4\d\.\d+%2C3\d\.\d+%2C/);

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('the keyboard reaches the map: past the navigation, arrows and plus and minus, Tab to what is raised, and the choice said aloud', async ({ page, baseURL }, info) => {
    test.skip(info.project.name === 'phone', 'a keyboard, on a laptop');
    const w = await watch(page, baseURL!);
    await page.goto('/map');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Ship stopped at sea', { timeout: 20_000 });
    // The first stop skips the navigation's links.
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to the page' });
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();
    await page.keyboard.press('Enter');
    await expect(page.locator('main')).toBeFocused();

    // With the map in focus, plus and minus zoom, arrows move it, and 0 shows the whole world.
    const map = page.getByRole('application', { name: 'World map' });
    await expect(map).toHaveAccessibleDescription(/Arrow keys move the map, plus and minus zoom/);
    await map.focus();
    const viewOf = async () => {
      const m = /translate\((-?[\d.]+),(-?[\d.]+)\) scale\(([\d.]+)\)/.exec((await map.locator('g[transform]').first().getAttribute('transform')) ?? '');
      return m ? m.slice(1).map(Number) : [];
    };
    await page.keyboard.press('+');
    await expect.poll(async () => (await viewOf())[2]).toBeCloseTo(1.5, 2);
    const zoomed = await viewOf();
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await viewOf())[0]).toBeLessThan(zoomed[0]!);
    await page.keyboard.press('ArrowDown');
    await expect.poll(async () => (await viewOf())[1]).toBeLessThan(zoomed[1]!);
    await page.keyboard.press('-');
    await expect.poll(async () => (await viewOf())[2]).toBeCloseTo(1, 2);
    await page.keyboard.press('+');
    await page.keyboard.press('0');
    await expect(page.getByRole('button', { name: 'Show the whole world' })).toBeDisabled();

    // Tab steps from the map to what the brief raises: each pin once, by the label beside it, not twice.
    await expect(map.locator('[data-sel][tabindex="0"]')).toHaveCount(0);
    await page.keyboard.press('Tab');
    const shipLabel = page.getByRole('button', { name: /^Ship stopped at sea, North Sea/ });
    await expect(shipLabel).toBeFocused();
    await page.keyboard.press('Enter');
    // The choice is said aloud, with where its card is; Escape closes it.
    await expect(page.getByRole('status').filter({ hasText: 'Chosen: Ship stopped at sea: ANATOLY KOLODKIN. Its card is over the map’s side.' })).toBeAttached();
    const card = page.getByRole('region', { name: 'Selected: Ship stopped at sea: ANATOLY KOLODKIN' });
    await expect(card).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(card).toHaveCount(0);
    await expect(page).not.toHaveURL(/sel=/);

    // A mark the brief raises, not stood for by a pin, can be reached by Tab and chosen with Enter.
    await openKey(page);
    await page.getByLabel('Show them').uncheck();
    const finding = map.locator('[data-sel^="findings/point/"][tabindex="0"]');
    await expect(finding).toHaveCount(2);
    await finding.first().focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('region', { name: /^Selected: / })).toBeVisible();
    await expect(page).toHaveURL(/sel=findings%2Fpoint%2F/);

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('layer sets turn on ready-made groups of layers, the full list stays under them, and a set is written as its layers', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    const phone = info.project.name === 'phone';
    await page.goto('/map');
    const panel = page.getByRole('complementary', { name: 'Layers' });
    const sets = page.getByRole('group', { name: 'Layer sets' });
    // The sets show while the list waits behind its button: above the map on a laptop, under it on a phone.
    await expect(sets.getByRole('button')).toHaveText(['What’s going on', 'Interference', 'Maritime', 'Conflict', 'Air', 'Hazards and space', 'Cyber', 'Everything']);
    await expect(sets.getByRole('button', { name: 'What’s going on' })).toHaveAttribute('aria-pressed', 'true');
    if (phone) for (const b of await sets.getByRole('button').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);

    await sets.getByRole('button', { name: 'Interference' }).click();
    await expect(page).toHaveURL(/layers=findings%2Cgnss%2Cgnss-live%2Cspoofing%2Crfi(&|$)/);
    await expect(sets.getByRole('button', { name: 'Interference' })).toHaveAttribute('aria-pressed', 'true');
    const map = page.getByRole('application', { name: 'World map' });
    await expect(map.locator('canvas[data-drawn]')).toHaveAttribute('data-drawn', /^gnss:\d+ rfi:\d+ spoofing:\d+$/, { timeout: 20_000 });
    await shot(page, 'map-set-interference', info.project.name);

    // The full list is still there: one layer changed makes the choice one's own.
    const layers = await layersPanel(page, info.project.name);
    await expect(panel).toContainText('GPS interference from aircraft and in the sampled areas, false GPS positions, and radar interference seen from orbit.');
    await expect(layers.getByRole('heading', { name: 'All layers' })).toBeVisible();
    await expect(layers.getByLabel('Internet outages')).not.toBeChecked();
    await layers.getByLabel('Radar interference, from Sentinel-1').uncheck();
    await expect(sets.getByRole('button', { pressed: true })).toHaveCount(0);
    await expect(panel).toContainText('Your own choice of layers.');

    // Cyber shades countries; the findings stay on in every set.
    await sets.getByRole('button', { name: 'Cyber' }).click();
    await expect(layers.getByLabel('Command-and-control servers')).toBeChecked();
    await expect(layers.getByLabel('Corroborated findings')).toBeChecked();
    await expect(layers.getByLabel('GNSS interference, from aircraft')).not.toBeChecked();
    await openKey(page);
    await expect(page.getByText(/with command-and-control servers shading 28 countries/)).toBeVisible();
    // The findings' twenty sources wait behind one line.
    await expect(layers.getByText('Sources (20)')).toBeVisible();
    await expect(layers.getByRole('button', { name: 'Aircraft archive, by day' })).toBeHidden();

    // Back to what is going on: the defaults, so the address names no layers.
    await sets.getByRole('button', { name: 'What’s going on' }).click();
    await expect(page).not.toHaveURL(/layers=/);
    await expect(layers.getByLabel('Internet outages')).toBeChecked();

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('the last set turns on every layer: what the brief raises and the wars stay on top, and nothing is left out', async ({ page, baseURL }, info) => {
    test.slow();
    const w = await watch(page, baseURL!);
    const phone = info.project.name === 'phone';
    await page.goto('/map');
    const sets = page.getByRole('group', { name: 'Layer sets' });
    const pins = page.locator('g[class*="pin_"][data-sel]');
    await expect(pins.first()).toBeVisible();
    const raised = await pins.count();
    await sets.getByRole('button').last().click();
    const everything = sets.getByRole('button', { name: 'Everything' });
    await expect(everything).toHaveAttribute('aria-pressed', 'true');
    // Every layer the server lists is on, and in the address.
    const listed = ((await (await page.request.get('/api/map/layers')).json()) as { layers: { id: string }[] }).layers.map((l) => l.id);
    expect(new URL(page.url()).searchParams.get('layers')?.split(',')).toEqual(listed);
    await expect(page.getByRole('button', { name: `Layers · ${listed.length} on` })).toBeVisible();
    if (phone) await expect(page.getByText(`All ${listed.length} layers are on.`)).toBeVisible();
    // Said while it loads, then drawn: marks of the dense layers, and pictures of each kind there is room for.
    const canvas = page.getByRole('application', { name: 'World map' }).locator('canvas[data-drawn]');
    for (const id of ['hotspots', 'gnss', 'military', 'rfi', 'violence', 'ships', 'radiation', 'launches']) await expect(canvas).toHaveAttribute('data-drawn', new RegExp(`\\b${id}:\\d`), { timeout: 30_000 });
    await expect(page.getByText(/^Loading \d+ more layers?…$/)).toHaveCount(0);
    await expect(canvas).toHaveAttribute('data-pictured', /fighting/);
    await expect(canvas).toHaveAttribute('data-pictured', /server/);
    await expect(pins).toHaveCount(raised);
    // The land keeps the wars' shade under the clouds, whose times are in the key.
    await openKey(page);
    await expect(page.getByText(/, and command-and-control servers marked in 28\./)).toBeVisible();
    await expect(page.getByRole('group', { name: 'Key', exact: true })).toContainText(/Clouds now \(infrared\), scanned \d+ Dec.*colder is stronger/);
    await page.getByText('What the marks mean, and how to use the map').click();
    await page.getByRole('application', { name: 'World map' }).scrollIntoViewIfNeeded();
    await shot(page, 'map-set-everything', info.project.name);

    // A reload keeps it, and what is going on is one step back.
    await page.reload();
    await expect(everything).toHaveAttribute('aria-pressed', 'true');
    await sets.getByRole('button', { name: 'What’s going on' }).click();
    await expect(page).not.toHaveURL(/layers=/);

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('the map can be centred on the Pacific, with the cloud picture turned with it, and back', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    const phone = info.project.name === 'phone';
    await page.goto('/map?layers=findings%2Cgnss%2Cclouds');
    const map = page.getByRole('application', { name: 'World map' });
    await expect(map.locator('canvas[data-drawn]')).toHaveAttribute('data-drawn', /gnss:1082/, { timeout: 20_000 });
    const m = (await map.boundingBox())!;
    const pinX = async () => {
      const b = (await page.locator('g[role="button"][aria-label^="GNSS interference"]').boundingBox())!;
      return b.x + b.width / 2 - m.x;
    };
    await openKey(page);
    await expect(page.getByText('Centred on 0°: the map’s edge runs down the Pacific, at 180°.')).toBeVisible();
    // The GNSS finding off Al Fujayrah, at 56° E, is east of the middle; centred on 150° E it is west of it.
    if (!phone) expect(await pinX()).toBeGreaterThan(m.width / 2);
    await page.getByRole('button', { name: 'Centre on the Pacific' }).click();
    await expect(page).toHaveURL(/centre=pacific/);
    await expect(page.getByText('Centred on the Pacific, at 150° E: the map’s edge runs down the Atlantic, at 30° W.')).toBeVisible();
    await expect(map.locator('canvas[data-drawn]')).toHaveAttribute('data-drawn', /gnss:1082/);
    if (!phone) {
      await expect.poll(pinX).toBeLessThan(m.width / 2);
      // The cloud picture turns with the map: its middle is 150° E, seen by Himawari.
      await expect(map.locator('image')).not.toHaveCount(0, { timeout: 20_000 });
      // The switch is under the map: the page scrolled to it.
      await page.evaluate(() => window.scrollTo(0, 0));
      const c = (await map.boundingBox())!;
      await page.mouse.move(c.x + c.width / 2 - 20, c.y + c.height / 2);
      await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2, { steps: 2 });
      await expect(page.locator('[data-tooltip]')).toContainText(/0\.\d° [NS], 150\.0° E\. Himawari/);
      await shot(page, 'map-pacific', info.project.name);
    }
    // A reload keeps it; the button turns it back.
    await page.reload();
    await expect(page.getByRole('button', { name: 'Centre on Europe and Africa' })).toBeVisible();
    await page.getByRole('button', { name: 'Centre on Europe and Africa' }).click();
    await expect(page).not.toHaveURL(/centre=/);
    await expect(map.locator('canvas[data-drawn]')).toHaveAttribute('data-drawn', /gnss:1082/);
    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('a click on an empty spot lists what is held near it, from every layer and all held time; choosing one shows it', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    const phone = info.project.name === 'phone';
    const tapAt = async (x: number, y: number) => (phone ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
    // Berlin, zoomed in: no mark is drawn at the middle with the layers on at first.
    await page.goto('/map?at=52.50,13.40,16');
    const map = page.getByRole('application', { name: 'World map' });
    await expect(map.locator('canvas[data-drawn]')).toHaveAttribute('data-drawn', /gnss:/, { timeout: 20_000 });
    const m = (await map.boundingBox())!;
    await tapAt(m.x + m.width / 2, m.y + m.height / 2);
    const card = page.getByRole('region', { name: 'Held near here' });
    await expect(card.getByRole('heading', { level: 2 })).toHaveText('Near here: near Berlin, Germany', { timeout: 20_000 });
    await expect(card).toContainText(/Held within 100 km · 52\.\d\d° N, 13\.\d\d° E/);
    await expect(map.locator('[data-near]')).toHaveCount(1);
    // Layers that are off are looked in too: radiation, command-and-control servers, military aircraft.
    const groups = card.getByRole('heading', { level: 3 });
    await expect(groups.filter({ hasText: 'Radiation now, Germany' })).toHaveCount(1);
    await expect(groups.filter({ hasText: 'Military aircraft, by day' })).toHaveCount(1);
    await expect(card).toContainText('From Radiation dose rate in Germany (BfS), Hourly rain over Germany (DWD radar), a stored sample.');
    await expect(card).toContainText('Not looked in, as nothing is held: internet outages.');
    if (!phone) await shot(page, 'map-near', info.project.name);
    // Choosing Germany from the command-and-control layer turns that layer on and opens Germany's card; nothing near is written into the address.
    expect(page.url()).not.toContain('near');
    const c2 = card.locator('div').filter({ has: page.getByRole('heading', { level: 3, name: /Command-and-control servers/ }) });
    await expect(c2).toContainText('Here, inside it');
    await c2.getByRole('button').first().click();
    await expect(page.getByRole('region', { name: /^Selected: Germany/ })).toBeVisible();
    await expect(page).toHaveURL(/layers=[^&]*c2/);
    await expect(page).toHaveURL(/sel=c2%2Fcountry%2FDE/);
    await expect(card).toHaveCount(0);
    await expect(map.locator('[data-near]')).toHaveCount(0);

    // Mid-Pacific: nothing held, said plainly. A second click on an empty spot closes the card.
    await page.goto('/map?at=0.00,-140.00,16');
    await expect(map.locator('canvas[data-drawn]')).toHaveAttribute('data-drawn', /gnss:/, { timeout: 20_000 });
    const p = (await map.boundingBox())!;
    await tapAt(p.x + p.width / 2, p.y + p.height / 2);
    await expect(card).toContainText('Nothing held within 100 km, in any layer or time. That is what this computer holds, not proof that nothing happened there');
    // On a phone the page glides down to show the card under the map: tapped again once it has stopped, where the map now is.
    let y = NaN;
    await expect.poll(async () => { const was = y; y = (await map.boundingBox())!.y; return y === was; }, { intervals: [200] }).toBe(true);
    await tapAt(p.x + p.width / 2 + 30, y + p.height / 2 + 30);
    await expect(card).toHaveCount(0);
    if (!phone) {
      // Escape closes it too.
      await tapAt(p.x + p.width / 2, p.y + p.height / 2);
      await expect(card).toContainText('Nothing held within 100 km');
      await page.keyboard.press('Escape');
      await expect(card).toHaveCount(0);
    }

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('a raised item new since yesterday is ringed and says so; stored samples never are', async ({ page, baseURL }) => {
    const w = await watch(page, baseURL!);
    // The real answer: every source here is a stored sample, so nothing is new.
    const real = (await (await page.request.get('/api/map/overview')).json()) as { raised: { n: number; isNew: boolean }[] };
    expect(real.raised.map((r) => r.isNew)).toEqual([false, false]);
    // As live data would give it: the first raised item first seen an hour ago. Only the drawing is checked here; the rule is checked in the analysis tests.
    await page.route('**/api/map/overview*', async (route) => {
      const res = await route.fetch();
      const body = (await res.json()) as { raised: { isNew: boolean }[] };
      body.raised[0]!.isNew = true;
      await route.fulfill({ response: res, json: body });
    });
    await page.goto('/map');
    const map = page.getByRole('application', { name: 'World map' });
    await expect(map.locator('[data-new]')).toHaveCount(1);
    await expect(map.locator('[data-new]')).toHaveAttribute('data-tip', 'New: Ship stopped at sea: ANATOLY KOLODKIN');
    await openKey(page);
    await expect(page.getByText('Ringed: new since yesterday, first seen in the last 24 hours. A stored sample is never new.')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Raised by the brief' }).getByRole('listitem').first().getByRole('button')).toHaveText('New: Ship stopped at sea: ANATOLY KOLODKIN');
    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('your places are quiet rings, come first in Go to place, and a raised item in one says so; none of it goes into the address', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    const clear = async () => {
      const p = (await (await page.request.get('/api/profile')).json()) as { interests: { id: string }[] };
      for (const e of p.interests) await page.request.delete(`/api/profile/interests?${new URLSearchParams({ id: e.id })}`);
    };
    await clear();
    expect((await page.request.post('/api/profile/places', { data: { label: 'North Sea watch', lat: 56.1, lon: 6.4, radiusKm: 50 } })).ok()).toBe(true);
    expect((await page.request.post('/api/profile/countries', { data: { iso2: 'DE' } })).ok()).toBe(true);
    try {
      await page.goto('/map');
      const map = page.getByRole('application', { name: 'World map' });
      await expect(map.locator('path[data-tip="Yours: North Sea watch"]')).toHaveCount(1);
      await openKey(page);
      await expect(page.getByText('Your places (1), from Yours: a dashed ring each, drawn in this browser only.')).toBeVisible();
      // The tanker stopped inside the place: its pin and its line in the list say so first.
      const raisedList = page.getByRole('region', { name: 'Raised by the brief' });
      await expect(raisedList.getByRole('listitem').first()).toContainText('Yours: near North Sea watch · North Sea');

      // Before anything is typed, Go to place offers yours; going there writes no view into the address.
      const box = page.getByRole('search', { name: 'Go to place' }).getByRole('searchbox');
      await box.focus();
      const yours = page.getByRole('list', { name: 'Your places and countries' });
      await expect(yours.getByRole('button')).toHaveText(['North Sea watch Your place, 50 km round', 'Germany Your country']);
      await yours.getByRole('button', { name: /North Sea watch/ }).click();
      await expect(page.getByText('Showing North Sea watch.')).toBeVisible();
      await page.waitForTimeout(1200);
      expect(page.url()).not.toContain('at=');
      await shot(page, 'map-yours', info.project.name);
      // Typed, yours come before the bundled names.
      await box.fill('Germ');
      await expect(page.getByRole('list', { name: 'Places found' }).getByRole('button').first()).toHaveText('Germany Your country');
      await box.press('Escape');

      // The rings can be hidden.
      await page.getByRole('checkbox', { name: 'Show them' }).nth(1).uncheck();
      await expect(map.locator('path[data-tip="Yours: North Sea watch"]')).toHaveCount(0);
    } finally {
      await clear();
    }

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('warning areas carry the words they were read from, and their own source', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/map?window=all');
    const layers = await layersPanel(page, info.project.name);
    await layers.getByLabel('Launch and re-entry hazard areas').check();
    await layers.getByLabel('Firing, operations and attacks at sea').check();
    await expect(layers).toContainText('108 areas or positions from 77 warnings');
    await expect(layers).toContainText('325 routine notices');
    await page.getByRole('button', { name: 'List', exact: true }).click();
    const launch = page.getByRole('region', { name: 'Launch and re-entry hazard areas' });
    await launch.getByRole('button', { name: /^Show all 36$/ }).click();

    // NGA publishes text only: the shape is Tesserae's reading, shown beside the words it was read from.
    await launch.getByRole('button', { name: 'NAVAREA XII 887/26 · Rocket launch, part B' }).click();
    const card = page.getByRole('region', { name: 'Selected: NAVAREA XII 887/26 · Rocket launch, part B' });
    await expect(card).toContainText('When, as written: 191635Z TO 192059Z DEC, ALTERNATE');
    await expect(card).toContainText('read by Tesserae from the warning’s coordinates');
    await expect(card.locator('pre')).toContainText('30-46.00N 118-15.00W');
    await expect(card.getByRole('button', { name: 'Navigational warnings' })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Temporary flight restrictions' })).toHaveCount(0);
    await card.scrollIntoViewIfNeeded();
    await shot(page, 'map-warning', info.project.name);
    await card.getByRole('button', { name: 'Details' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Navigational warning');
    await expect(dialog).toContainText('NAVAREA XII 887/26: rocket launch, North Pacific, California');
    await expect(dialog.locator('pre')).toContainText('1. HAZARDOUS OPERATIONS, ROCKET LAUNCHING:');
    await page.keyboard.press('Escape');

    // The FAA publishes its own shapes and exact times.
    await launch.getByRole('button', { name: 'TFR 6/3494 · Space operations' }).click();
    const tfr = page.getByRole('region', { name: 'Selected: TFR 6/3494 · Space operations' });
    await expect(tfr).toContainText('14 CFR 91.143');
    await expect(tfr).toContainText('the surface to FL180');
    await expect(tfr).toContainText('Shape from the source’s own map service');
    expect(await tfr.getByRole('link', { name: /At the source/ }).getAttribute('href')).toBe('https://tfr.faa.gov/tfr3/?page=detail_6_3494');

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('thermal hotspots are off at first, count the newest whole day, and say what a hotspot is not', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/map?window=all');
    const layers = await layersPanel(page, info.project.name);
    const toggle = layers.getByLabel('Thermal hotspots');
    await expect(toggle).not.toBeChecked();
    await toggle.check();
    await expect(layers).toContainText('15 Dec 2026, UTC day: 109,320 thermal hotspots in 60,358 places of about 1 km, in 2,906 cells; 450 with 50 or more.');
    await expect(layers).toContainText('1 to 49 hotspots');
    await openKey(page);
    await expect(page.getByText('1,673 marks and 3,988 shaded cells from 8 layers.')).toBeVisible();
    await shot6(page, 'map-hotspots', info.project.name);

    await page.getByRole('button', { name: 'List', exact: true }).click();
    const list = page.getByRole('region', { name: 'Thermal hotspots' });
    const first = list.getByRole('button').first();
    const name = (await first.textContent())!;
    await first.click();
    const card = page.getByRole('region', { name: /^Selected: / });
    await expect(card).toContainText('Fire radiative power');
    await expect(card).toContainText('of nominal or high confidence');
    expect(name).toMatch(/^[\d,]+ thermal hotspots, centre (in|over)/);

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('radar interference is off at first, counts passes over 30 days, and never says what transmitted', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/map?window=all');
    const layers = await layersPanel(page, info.project.name);
    const toggle = layers.getByLabel('Radar interference, from Sentinel-1');
    await expect(toggle).not.toBeChecked();
    await toggle.check();
    await expect(layers).toContainText(
      '16 Nov 2026 to 15 Dec 2026, 30 UTC days: Sentinel-1 heard interference in 5,871 cells on 2 or more passes, 1,115 of them on half or more of 4 or more, of 116,173 cells measured.',
    );
    await expect(layers).toContainText('Heard on 2 or more passes');
    await expect(layers).toContainText('Half or more, of 4+ passes');
    await openKey(page);
    await expect(page.getByText('Turn deadly fighting off to see where there is data').first()).toBeVisible();
    await expect(page.getByText('1,673 marks and 6,953 shaded cells from 8 layers.')).toBeVisible();
    await layers.getByLabel('Researched conflict events').uncheck();
    await expect(page.getByText('Tint: measured, heard on fewer than 2 passes. Blank: not measured')).toBeVisible();
    await shot8(page, 'map-rfi', info.project.name);

    await page.getByRole('button', { name: 'List', exact: true }).click();
    const list = page.getByRole('region', { name: 'Radar interference, from Sentinel-1' });
    await list.getByRole('button', { name: 'Heard on 15 of 15 passes, centre in Ukraine' }).click();
    const card = page.getByRole('region', { name: 'Selected: Heard on 15 of 15 passes, centre in Ukraine' });
    await expect(card).toContainText('15 of the 15 passes over the cell heard interference: 100%');
    await expect(card).toContainText('15 Dec 2026, 03:39 UTC, by Sentinel-1D');
    await expect(card).toContainText('48.21° N, 37.95° E, in Ukraine');
    await expect(card).not.toContainText(/patriot|missile|military|air defen/i);
    await card.scrollIntoViewIfNeeded();
    await shot8(page, 'map-rfi-card', info.project.name);

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('military aircraft are off at first, counted by address in grey, and the live list names each by its address block', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/map?window=all');
    const layers = await layersPanel(page, info.project.name);
    const day = layers.getByLabel('Military aircraft, by day');
    const now = layers.getByLabel('Military aircraft now');
    await expect(day).not.toBeChecked();
    await expect(now).not.toBeChecked();
    await day.check();
    await expect(layers).toContainText('15 Dec 2026, UTC day: 2,716 military-flagged aircraft heard in 2,137 cells; 131 with 20 or more. The busiest: 133 flagged aircraft, over United States of America.');
    await expect(layers).toContainText('1 to 4 aircraft');
    await expect(layers).toContainText('20 or more');
    await openKey(page);
    // While deadly fighting shades the land, where aircraft were heard is not shaded too: the key says so, and turning it off brings the shade back.
    await expect(page.getByText('Turn deadly fighting off to see where there is data').first()).toBeVisible();
    await expect(page.getByText('1,673 marks and 3,219 shaded cells from 8 layers.')).toBeVisible();
    // GNSS interference is on at first, with a grey tint of its own: off, so the grey counts read alone.
    await layers.getByLabel('GNSS interference, from aircraft').uncheck();
    await expect(page.getByText('1,673 marks and 2,137 shaded cells from 7 layers.')).toBeVisible();
    await layers.getByLabel('Researched conflict events').uncheck();
    await expect(page.getByText('Tint: aircraft heard, none flagged. Blank: none heard')).toBeVisible();
    await shot8(page, 'map-military', info.project.name);

    await page.getByRole('button', { name: 'List', exact: true }).click();
    const list = page.getByRole('region', { name: 'Military aircraft, by day' });
    await list.getByRole('button', { name: '133 flagged aircraft, over United States of America' }).click();
    const card = page.getByRole('region', { name: 'Selected: 133 flagged aircraft, over United States of America' });
    await expect(card).toContainText('12 · 0 · 70 · 109');
    await expect(card).toContainText('155, 120, 161, 161, 55, 18, 85');
    await expect(card).toContainText('TEX2 71, A119 30, C30J 6, 13 more');
    await expect(card).toContainText('30.99° N, 86.97° W, over United States of America');
    await expect(card).not.toContainText(/callsign/i);
    await card.scrollIntoViewIfNeeded();
    await shot8(page, 'map-military-card', info.project.name);

    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await day.uncheck();
    await now.check();
    await expect(layers).toContainText('List of 15:39 UTC, 17 Dec 2026: 330 military-flagged aircraft with a recent position, most often TEX2 (54), T38 (41) and EC45 (25).');
    await page.getByRole('button', { name: 'List', exact: true }).click();
    const live = page.getByRole('region', { name: 'Military aircraft now' });
    await live.getByRole('button', { name: 'Show all 330' }).click();
    await live.getByRole('button', { name: 'C17 · A7-MAA' }).click();
    const plane = page.getByRole('region', { name: 'Selected: C17 · A7-MAA' });
    await expect(plane).toContainText('06A248');
    await expect(plane).toContainText('Qatar');
    await expect(plane).toContainText('LHOB247');
    await expect(plane).toContainText('43.803° N, 11.439° E, over Italy');
    await plane.scrollIntoViewIfNeeded();
    await shot8(page, 'map-military-live', info.project.name);

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('ships are off at first, named only by the IMO number they broadcast, and each stop says how the rule judged it', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/map?window=all');
    const layers = await layersPanel(page, info.project.name);
    const now = layers.getByLabel('Ships now, Finnish waters');
    const stops = layers.getByLabel('Ships stopped, Danish waters');
    await expect(now).not.toBeChecked();
    await expect(stops).not.toBeChecked();

    await now.check();
    await expect(layers).toContainText('List of 02:51 UTC, 18 Dec 2026: 480 ships heard in the last hour, kept by IMO number; 22 named on a sanctions list held, most of them tankers.');
    await openKey(page);
    await expect(page.getByText('Tint: cells of about 40 km where ships were heard. Blank: no coverage')).toBeVisible();
    await shot8(page, 'map-ships', info.project.name);
    await page.getByRole('button', { name: 'List', exact: true }).click();
    const heard = page.getByRole('region', { name: 'Ships now, Finnish waters' });
    await heard.getByRole('button', { name: 'Show all 480' }).click();
    await heard.getByRole('button', { name: 'DORRY · Tanker' }).click();
    const ship = page.getByRole('region', { name: 'Selected: DORRY · Tanker' });
    await expect(ship).toContainText('9298595, as broadcast: the ship’s identity, if the broadcast is true');
    await expect(ship).toContainText('GIBRALTAR FOR ORDERS, as the crew set it');
    await expect(ship).toContainText('Named on UK Sanctions List (listed 17 Jun 2025) and EU list of banned ships (listed 24 Apr 2026)');
    await expect(ship.getByRole('link', { name: /IMO 9298595/ })).toHaveAttribute('href', '/investigate?q=vessel%3Aimo%3A9298595');

    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await now.uncheck();
    await stops.check();
    await expect(layers).toContainText('15 Dec 2026, UTC day: 95 stops of 2 hours or more outside ports by ships kept by IMO number; 4 where ships seldom stop; 1 by a ship on a sanctions list held.');
    await shot8(page, 'map-ship-stops', info.project.name);
    await page.getByRole('button', { name: 'List', exact: true }).click();
    const stopped = page.getByRole('region', { name: 'Ships stopped, Danish waters' });
    await stopped.getByRole('button', { name: 'Show all 95' }).click();
    await stopped.getByRole('button', { name: 'ANATOLY KOLODKIN · Tanker, 2.2 h' }).click();
    const card = page.getByRole('region', { name: 'Selected: ANATOLY KOLODKIN · Tanker, 2.2 h' });
    await expect(card).toContainText('Under 1 knot from 05:10 to 07:24 UTC (2.2 hours)');
    await expect(card).toContainText('Where ships seldom stop: no stop within 50 km on the 7 days before, its own earlier visits included');
    await expect(card).toContainText('Named on OFAC SDN list (OFAC gives no listing date), UK Sanctions List (listed 25 Nov 2024) and EU list of banned ships (listed 25 Feb 2025)');
    await card.scrollIntoViewIfNeeded();
    await shot8(page, 'map-ship-stops-card', info.project.name);
    // A ship that is often privately owned is never named: no fishing vessel or pleasure craft is in the list.
    await expect(stopped).not.toContainText(/Fishing|Pleasure craft|Sailing vessel/);

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('radiation is off at first, and each station is judged against its own usual level with the rain round it', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/map?window=all');
    const layers = await layersPanel(page, info.project.name);
    const toggle = layers.getByLabel('Radiation now, Germany');
    await expect(toggle).not.toBeChecked();
    await toggle.check();
    await expect(layers).toContainText('Hour ending 15:00 UTC, 18 Dec 2026: 1,556 stations; none at 1.3 times their usual level or more; none raised as the rule judges it.');
    if (info.project.name === 'desktop') {
      // Zoomed to Germany, so each station can be seen.
      const map = page.getByRole('application', { name: 'World map' });
      const germany = map.locator('path[data-land][data-tip="Germany"]');
      const m = (await map.boundingBox())!;
      // The wheel zooms the map with Ctrl held; without it, it scrolls the page.
      await page.keyboard.down('Control');
      for (let i = 0; i < 10 && (await germany.boundingBox())!.height < m.height * 0.75; i++) {
        const b = (await germany.boundingBox())!;
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
        await page.mouse.wheel(0, -380);
        await page.waitForTimeout(250);
      }
      await page.keyboard.up('Control');
      // Dragged to the middle of the map.
      const b = (await germany.boundingBox())!;
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await page.mouse.down();
      await page.mouse.move(m.x + m.width / 2, m.y + m.height / 2, { steps: 8 });
      await page.mouse.up();
      await page.mouse.move(5, 5);
    }
    await shot8(page, 'map-radiation', info.project.name);
    if (info.project.name === 'desktop') await page.getByRole('button', { name: 'Show the whole world' }).click();
    await page.getByRole('button', { name: 'List', exact: true }).click();
    const list = page.getByRole('region', { name: 'Radiation now, Germany' });
    await list.getByRole('button', { name: 'Pellworm · 0.105 µSv/h' }).click();
    const card = page.getByRole('region', { name: 'Selected: Pellworm · 0.105 µSv/h' });
    await expect(card).toContainText('0.091 µSv/h: the median of 56 hours with no rain near, 11 Dec 2026 to 17 Dec 2026');
    await expect(card).toContainText('Rain within 30 km in the hour or the 6 before: rain raises readings for a few hours');
    await expect(card).toContainText('Within its usual range');
    await card.scrollIntoViewIfNeeded();
    await shot8(page, 'map-radiation-card', info.project.name);
    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('researched conflict events are on at first, dated in days and estimated as UCDP published them', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/map?window=all');
    const layers = await layersPanel(page, info.project.name);
    const toggle = layers.getByLabel('Researched conflict events');
    await expect(toggle).toBeChecked();
    await expect(layers).toContainText('2,418 events at 1,447 places in 48 countries, from UCDP’s October 2026 release');
    await openKey(page);
    await expect(page.getByText('1,673 marks and 1,082 shaded cells from 7 layers.')).toBeVisible();
    // A monthly release dated by its events' days: shown as a date, never as midnight UTC.
    await expect(layers).toContainText('data 31 October 2026');

    await page.getByRole('button', { name: 'List', exact: true }).click();
    const list = page.getByRole('region', { name: 'Researched conflict events' });
    // Each country with 100 or more killed first, then each place.
    await expect(list.getByRole('list', { name: 'Researched conflict events, by country' }).getByRole('listitem')).toHaveCount(15);
    await list.getByRole('button', { name: 'Ukraine (country only)' }).click();
    const card = page.getByRole('region', { name: 'Selected: Ukraine (country only)' });
    await expect(card).toContainText('1 to 31 Oct 2026 · 5,640 deaths (UCDP’s low 5,640, high 4,157, as published)');
    await expect(card).toContainText('Placed only at the country’s centre: not a location');
    await card.scrollIntoViewIfNeeded();
    await shot(page, 'map-ucdp', info.project.name);
    await card.getByRole('button', { name: 'Details' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Conflict event (UCDP)');
    await expect(dialog).toContainText('1 to 31 Oct 2026');
    await expect(dialog).toContainText('49.00, 32.00, a point standing for the whole country');
    await expect(dialog).toContainText('These do not nest as UCDP defines them; shown as published.');
    await expect(dialog).not.toContainText('00:00');
    await page.keyboard.press('Escape');

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('GNSS interference cells say what was counted, where aircraft were seen at all, and link to GPSJam without fetching it', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/map?window=all');
    const layers = await layersPanel(page, info.project.name);
    await expect(layers.getByLabel('GNSS interference, from aircraft')).toBeChecked();
    await expect(layers).toContainText(
      '15 Dec 2026, UTC day: 347 cells where over 10% of aircraft reported their position accuracy dropping from good to poor, and 735 where 2 to 10% did, of 31,460 cells with aircraft.',
    );
    // A day, not a moment.
    await expect(layers).toContainText('data 15 December 2026');
    await openKey(page);
    await layers.getByLabel('Researched conflict events').uncheck();
    const legend = page.getByText('Tint: aircraft seen, under 2%. Blank: none heard');
    await expect(legend).toBeVisible();

    {
      // Opened from an address on a cell in the Black Sea, zoomed so the cells are distinct. The cells are in the picture under the map:
      // hovering one says what it is, its layer and its source, and a click or a tap opens its card.
      // On a phone, closer in: at 16 times a cell there is about 6 pixels wide.
      await page.goto(`/map?window=all&at=42.56,32.28,${info.project.name === 'phone' ? 32 : 16}`);
      const map = page.getByRole('application', { name: 'World map' });
      await expect(map.locator('canvas[data-drawn]')).toHaveAttribute('data-drawn', /gnss:1082/, { timeout: 20_000 });
      const m = (await map.boundingBox())!;
      const [cx, cy] = [m.x + m.width / 2, m.y + m.height / 2];
      if (info.project.name === 'desktop') {
        await page.mouse.move(cx - 40, cy - 40);
        await page.mouse.move(cx, cy, { steps: 4 });
        const tip = page.locator('[data-tooltip]').filter({ hasText: '88% of aircraft, centre over water' });
        await expect(tip).toContainText('8 of 8 aircraft reported accuracy dropping from good to poor; the share leaves one out · few aircraft');
        await expect(tip).toContainText('GNSS interference, from aircraft · from Aircraft archive, by day');
        await shot(page, 'map-gnss-zoomed', info.project.name);
        await page.mouse.click(cx, cy);
      } else await page.touchscreen.tap(cx, cy);
      await expect(page.getByRole('region', { name: 'Selected: 88% of aircraft, centre over water' })).toContainText('H3 842d231ffffffff');
      await expect(page).toHaveURL(/sel=gnss%2Fcell%2F842d231ffffffff/);
      await page.getByRole('button', { name: 'Show the whole world' }).click();
    }

    await page.getByRole('button', { name: 'List', exact: true }).click();
    const list = page.getByRole('region', { name: 'GNSS interference, from aircraft' });
    await list.getByRole('button', { name: '85% of aircraft, centre in Russia' }).click();
    const card = page.getByRole('region', { name: 'Selected: 85% of aircraft, centre in Russia' });
    await expect(card).toContainText('12 of 13 aircraft reported accuracy dropping from good to poor');
    await expect(card).toContainText('85%: 11 of 13, one left out as GPSJam does');
    await expect(card).toContainText('59.63° N, 29.13° E, in Russia');
    await expect(card).toContainText('H3 8411317ffffffff, resolution 4');
    await expect(card.getByRole('button', { name: 'Aircraft archive, by day' })).toBeVisible();
    const gpsjam = card.getByRole('link', { name: /Same day at GPSJam/ });
    expect(await gpsjam.getAttribute('href')).toBe('https://gpsjam.org/?lat=59.63&lon=29.13&z=6&date=2026-12-15');
    expect(await gpsjam.getAttribute('rel')).toContain('noreferrer');
    await card.scrollIntoViewIfNeeded();
    await shot(page, 'map-gnss', info.project.name);

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('sampled areas say what their run found, and choosing areas fetches nothing', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/map?on=gnss-live&window=all');
    const layers = await layersPanel(page, info.project.name);
    await expect(layers.getByLabel('GNSS interference, sampled areas')).toBeChecked();
    await expect(layers).toContainText(
      '4 areas sampled from 23:30 to 23:36 UTC on 16 Dec 2026: 2 aircraft of 139 reported their position accuracy dropping from good to poor, too few in any one cell to shade it.',
    );
    const areas = layers.getByRole('region', { name: 'Areas sampled' });
    await expect(areas).toContainText('Built-in hot spots');
    await expect(areas.getByRole('listitem')).toHaveCount(4);
    await expect(areas).toContainText('4 areas, 4 snapshots each, every 2 hours: 192 requests a day of adsb.lol’s 500, which every program on this network address shares.');
    await expect(areas).toContainText('This server runs offline, so nothing is sampled');
    const map = page.getByRole('application', { name: 'World map' });
    await expect(map.locator('g[data-tip="The Gulf"]')).toHaveCount(1);
    await areas.scrollIntoViewIfNeeded();
    await shot(page, 'map-gnss-live', info.project.name);

    // Each circle opens with what its run found, and says it was chosen, not published.
    await page.getByRole('button', { name: 'List', exact: true }).click();
    const list = page.getByRole('region', { name: 'GNSS interference, sampled areas' });
    await list.getByRole('button', { name: 'The Gulf' }).click();
    const card = page.getByRole('region', { name: 'Selected: The Gulf' });
    await expect(card).toContainText('16 reported poor accuracy with no good report before it, so are not judged. 1 of 4 snapshots got no answer.');
    await expect(card).toContainText('last good at 25.6° N, 55.4° E (2 aircraft); 25.9° N, 52.5° E; 25.9° N, 53.0° E');
    await expect(card).toContainText('An area chosen for sampling, not one the source names.');
    await expect(card.getByRole('link')).toHaveCount(0);
    await card.scrollIntoViewIfNeeded();
    await shot(page, 'map-gnss-live-area', info.project.name);
    await card.getByRole('button', { name: 'Close' }).click();

    // Change the areas: the server checks them and states the cost; nothing is fetched now.
    await areas.getByRole('button', { name: 'Stop sampling Black Sea' }).click();
    await expect(areas.getByRole('listitem')).toHaveCount(3);
    await expect(areas).toContainText('Your choice');
    await expect(areas).toContainText('3 areas, 4 snapshots each, every 2 hours: 144 requests a day');
    await areas.getByRole('button', { name: 'Add an area' }).click();
    const form = areas.getByRole('form', { name: 'Add an area' });
    await form.getByLabel('Name').fill('Eastern Baltic');
    await form.getByLabel('Latitude').fill('57.5');
    await form.getByLabel('Longitude').fill('24');
    await form.getByLabel('Radius, nautical miles').fill('150');
    await form.getByRole('button', { name: 'Add area' }).click();
    await expect(areas.getByRole('alert')).toHaveText('Not changed: Eastern Baltic overlaps Baltic, around Kaliningrad: move one or make it smaller, so no aircraft is counted twice.');
    await form.getByLabel('Name').fill('Northern Red Sea');
    await form.getByLabel('Latitude').fill('27.5');
    await form.getByLabel('Longitude').fill('34.5');
    await form.getByLabel('Radius, nautical miles').fill('100');
    await form.getByRole('button', { name: 'Add area' }).click();
    await expect(areas.getByRole('listitem')).toHaveCount(4);
    await expect(areas).toContainText('100 nautical miles around 27.50° N, 34.50° E');
    await expect(areas.getByRole('alert')).toHaveCount(0);
    await areas.getByRole('button', { name: 'Use the built-in hot spots' }).click();
    await expect(areas).toContainText('Built-in hot spots');
    await expect(areas.getByRole('listitem')).toHaveCount(4);
    await expect(areas).toContainText('Black Sea');

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    // The one refusal: the overlapping area.
    expect(w.problems, 'console errors').toEqual(['Failed to load resource: the server responded with a status of 400 (Bad Request)']);
  });

  test('spoofing places say how many aircraft stood at cruise height and how many jumped there, and name none', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/map?window=all');
    const layers = await layersPanel(page, info.project.name);
    await expect(layers.getByLabel('GNSS spoofing, from aircraft')).toBeChecked();
    await expect(layers).toContainText(
      '15 Dec 2026, UTC day: 11 places where two or more aircraft at cruise height reported barely moving, a sign of GNSS spoofing. The largest: 10 aircraft, in Russia.',
    );
    const map = page.getByRole('application', { name: 'World map' });
    await expect(map.locator('canvas[data-drawn]')).toHaveAttribute('data-drawn', /spoofing:11/);

    if (info.project.name === 'desktop') {
      // Zoomed to Amman: the mark sits over an interference cell. Hovering says when and how high, and that the cell is there too;
      // choosing it opens its card, which offers the cell under it.
      await page.goto('/map?window=all&at=31.72,36.00,16');
      await expect(map.locator('canvas[data-drawn]')).toHaveAttribute('data-drawn', /spoofing:11/, { timeout: 20_000 });
      const m = (await map.boundingBox())!;
      await page.mouse.move(m.x + m.width / 2 - 40, m.y + m.height / 2 - 40);
      await page.mouse.move(m.x + m.width / 2, m.y + m.height / 2, { steps: 4 });
      const tip = page.locator('[data-tooltip]').filter({ hasText: '8 aircraft at cruise height reported barely moving here' });
      await expect(tip).toContainText('11:40 to 11:57 UTC, at 20,000 to 39,000 ft · 5 jumped here faster than any aircraft can fly');
      await expect(tip).toContainText('GNSS spoofing, from aircraft · 15 Dec 11:40 UTC · from Aircraft archive, by day');
      await expect(tip).toContainText(/1 more here: \d+% of aircraft/);
      await shot(page, 'map-spoofing-zoomed', info.project.name);
      await page.mouse.click(m.x + m.width / 2, m.y + m.height / 2);
      const chosen = page.getByRole('region', { name: 'Selected: 8 aircraft at cruise height reported barely moving here' });
      await expect(chosen).toContainText('One more mark is at this place:');
      await chosen.getByRole('button', { name: /% of aircraft/ }).click();
      await expect(page.getByRole('region', { name: /^Selected: \d+% of aircraft/ })).toContainText('One more mark is at this place:');
      await page.getByRole('button', { name: 'Show the whole world' }).click();
    }

    await page.getByRole('button', { name: 'List', exact: true }).click();
    const list = page.getByRole('region', { name: 'GNSS spoofing, from aircraft' });
    await list.getByRole('button', { name: '8 aircraft at cruise height reported barely moving here' }).click();
    const card = page.getByRole('region', { name: 'Selected: 8 aircraft at cruise height reported barely moving here' });
    await expect(card).toContainText('20,000 to 39,000 ft, barometric: not from GNSS');
    await expect(card).toContainText('5 of 8, moving more than 650 m/s between two positions');
    await expect(card).toContainText('Over water 5: where each was reported just before, to 0.1°');
    await expect(card).toContainText('31.72° N, 36.00° E, in Jordan');
    await expect(card.getByRole('button', { name: 'Aircraft archive, by day' })).toBeVisible();
    // Counts only: no aircraft is named, and nothing links out.
    await expect(card.getByRole('link')).toHaveCount(0);
    await card.scrollIntoViewIfNeeded();
    await shot(page, 'map-spoofing', info.project.name);

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('command-and-control servers by estimated country, addresses defanged and never links out', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/map?window=all');
    const layers = await layersPanel(page, info.project.name);
    // Beside the fighting, which shades the land, each country with servers has a mark; no other layer is turned off for it.
    await layers.getByLabel('Command-and-control servers').check();
    await expect(layers.getByLabel('Internet outages')).toBeChecked();
    await openKey(page);
    await expect(page.getByText(/, and command-and-control servers marked in 28\./)).toBeVisible();
    // With nothing else shading, the count shades the countries itself.
    await page.getByRole('group', { name: 'Layer sets' }).getByRole('button', { name: 'Cyber' }).click();
    await expect(layers).toContainText('206 listed addresses placed in 28 countries; most in China 79, Singapore 26 and United States of America 24.');
    await expect(layers.getByRole('button', { name: 'IP to country (server-country)' })).toBeVisible();
    await expect(page.getByText(/with command-and-control servers shading 28 countries/)).toBeVisible();
    await page.getByRole('application', { name: 'World map' }).scrollIntoViewIfNeeded();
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
