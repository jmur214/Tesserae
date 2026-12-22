/**
 * Imagery (M8), offline from the bundled scans: the Imagery screen reads
 * the temperature under the pointer from the stored codes, and the map's
 * cloud picture says what it holds where. Each reading is checked against
 * the same stored image decoded here in Node, so the browser's own image
 * decoding is checked too.
 */
import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { type ApiImagery, type ApiLook, type ApiReceiverPass, fromUtm, kelvinOfCode, pixelToLatLon, utmOfEpsg, wrapLon } from '@tesserae/core';
import { geoEqualEarth } from 'd3-geo';
import { decodePng } from '../../../packages/sources/src/formats/png';
import { cellPlace, decodeLines, lineAt, timeOfLine } from '../src/imagery/pass';
import { codeAt } from '../src/imagery/raster';
import { screenshotter, watch, layersPanel, openKey } from './support';

const shot8 = screenshotter('m8');
const SAMPLES = resolve(import.meta.dirname, '../../../packages/sources/samples');

const temperature = (code: number) => {
  const k = kelvinOfCode(code)!;
  const c = Math.round(k - 273.15);
  return `${Math.round(k)} K · ${c < 0 ? '−' : ''}${Math.abs(c)} °C`;
};
const place = (lat: number, lon: number) => {
  const w = wrapLon(lon);
  return `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(w).toFixed(2)}° ${w >= 0 ? 'E' : 'W'}`;
};

/** Point at (or tap) one pixel of the disc. */
async function readPixel(page: Page, phone: boolean, col: number, row: number, size: number) {
  const disc = page.getByRole('img', { name: /infrared image/ });
  const box = (await disc.boundingBox())!;
  const position = { x: ((col + 0.5) * box.width) / size, y: ((row + 0.5) * box.height) / size };
  if (phone) await disc.tap({ position });
  else await page.mouse.move(box.x + position.x, box.y + position.y);
}

test.describe('imagery', () => {
  test('the Earth in infrared, read point by point from the stored scan', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    const phone = info.project.name === 'phone';
    const api = (await (await page.request.get('/api/imagery')).json()) as ApiImagery;
    await page.goto('/imagery');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('The Earth in infrared');
    await expect(page.getByText('From five weather satellites. Newest scans ended between 17 Dec 18:19 UTC and 17 Dec 22:12 UTC: a stored sample of real scans, at half the resolution collecting gives.')).toBeVisible();
    const tabs = page.getByRole('tablist', { name: 'Satellite' }).getByRole('tab');
    await expect(tabs).toHaveText([/^GOES-West/, /^GOES-East/, /^Meteosat 0°/, /^Meteosat 45.5° E/, /^Himawari/]);
    await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
    // The two-second check: the image is on the first screen.
    const disc = page.getByRole('img', { name: /GOES-West infrared image/ });
    await expect(disc).toBeVisible();
    expect((await disc.boundingBox())!.y).toBeLessThan(page.viewportSize()!.height - 100);
    await expect(page.getByText('Drawing the image…')).toBeHidden();

    // A pixel over the Pacific, read in the browser, against the same scan decoded here.
    const west = api.satellites[0]!;
    const png = decodePng(gunzipSync(readFileSync(`${SAMPLES}/goes-west-ir/latest.png.gz`)));
    expect([png.width, png.height]).toEqual([west.nav.width, west.nav.height]);
    const [col, row] = [610, 640];
    const code = png.pixels[row * png.width + col]!;
    expect(code).toBeGreaterThan(0);
    const at = pixelToLatLon(west.nav, col, row)!;
    await readPixel(page, phone, col, row, west.nav.width);
    const reading = page.getByLabel('At the pointer');
    await expect(reading).toContainText(temperature(code));
    await expect(reading).toContainText(place(at.lat, at.lon));
    await expect(reading).toContainText(/Seen \d+° from straight down\. A cloud top 10 km up appears about \d+ km further from the satellite than it is\./);
    // Off the disc, towards a corner: space, said plainly.
    expect(pixelToLatLon(west.nav, 150, 150)).toBeNull();
    await readPixel(page, phone, 150, 150, west.nav.width);
    await expect(page.getByText('Off the Earth’s edge')).toBeVisible();
    await readPixel(page, phone, col, row, west.nav.width);
    await expect(reading).toContainText(temperature(code));

    const side = page.getByRole('complementary', { name: 'About this image' });
    await expect(side).toContainText('GOES-18, over 137.0° W');
    await expect(side).toContainText('Band 13, 10.3 µm infrared');
    await expect(side).toContainText('One scan held, so there is no loop yet. Scans are fetched every 30 minutes while collecting, and the newest 12 are kept: six hours.');
    await expect(side).toContainText('not the original data, and not endorsed by NOAA');
    await expect(side.getByText('Sample').first()).toBeVisible();
    await shot8(page, 'imagery', info.project.name);

    // Zoom in and back.
    const reset = page.getByRole('button', { name: 'Show the whole disc' });
    await expect(reset).toBeDisabled();
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await expect(reset).toBeEnabled();
    await reset.click();
    await expect(reset).toBeDisabled();

    // Meteosat over the Indian Ocean: its own channel, scan direction, tilted orbit and credit.
    await tabs.nth(3).click();
    await expect(page).toHaveURL(/sat=meteosat-iodc-ir/);
    await expect(page.getByRole('img', { name: /Meteosat 45.5° E infrared image/ })).toBeVisible();
    await expect(side).toContainText('Meteosat-9, over 45.4° E, 7.5° N (an inclined orbit)');
    await expect(side).toContainText('Channel 9, 10.8 µm infrared');
    await expect(side).toContainText('south to north');
    await expect(side).toContainText('Contains modified EUMETSAT Meteosat data 2026.');
    await expect(side).toContainText('not endorsed by EUMETSAT');
    await expect(side).toContainText('Scans are fetched every hour while collecting, and the newest 12 are kept: twelve hours.');
    await shot8(page, 'imagery-meteosat', info.project.name);

    // Himawari: its own satellite, credit and limits.
    await tabs.nth(4).click();
    await expect(page).toHaveURL(/sat=himawari-ir/);
    await expect(page.getByRole('img', { name: /Himawari infrared image/ })).toBeVisible();
    await expect(side).toContainText('Himawari-9, over 140.7° E');
    await expect(side).toContainText('Japan Meteorological Agency');
    await side.getByText(/^How to read it/).click();
    await expect(side).toContainText('Brightness temperature is what the satellite measures near 10.4 µm (10.8 µm for Meteosat), not the air temperature.');
    await expect(side).toContainText('pixels that look past the Earth’s edge were cleared');
    await expect(page.getByRole('region', { name: 'Where none of these satellites see' })).toContainText('the polar regions stay blank');

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('the map’s cloud picture: each satellite’s part, its time, and where none sees', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    const phone = info.project.name === 'phone';
    await page.goto('/imagery');
    await page.getByRole('link', { name: 'All five on one map: the layer Clouds now (infrared)' }).click();
    await expect(page).toHaveURL(/\/map\?on=clouds/);
    const layers = await layersPanel(page, info.project.name);
    await expect(layers.getByLabel('Clouds now (infrared)')).toBeChecked();
    await expect(layers).toContainText(/The newest infrared scan from 5 satellites, on one map: 9[34]% of the Earth’s surface seen within 80° of straight down\./);
    const map = page.getByRole('application', { name: 'World map' });
    // The whole picture; a phone opens zoomed in on what is going on, where a sharper picture of the part in view is drawn over it.
    await expect(map.locator('image')).toHaveCount(phone ? 2 : 1);
    for (const name of ['GOES-West', 'GOES-East', 'Meteosat 0°', 'Meteosat 45.5° E', 'Himawari']) await expect(map.getByText(name, { exact: true })).toBeVisible();
    // Each with its day: a stored scan must not read as this evening's.
    await expect(map.getByText(phone ? /^17 Dec( 2026)?$/ : /^17 Dec( 2026)? \d\d:\d\d UTC$/)).toHaveCount(5);
    // With all five held there is no wide gap at mid-latitudes to label; only the poles stay blank.
    await expect(map.getByText('No infrared image here', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Key' })).toContainText('Clouds now (infrared), colder is stronger (stippled: no satellite held sees)');
    await openKey(page);
    await expect(page.getByText(/Colder is stronger: none at 285 K \(12 °C\), full at 205 K \(−68 °C\)/)).toBeVisible();
    await expect(page.getByText('None of the satellites held sees here')).toBeVisible();
    await shot8(page, 'map-clouds', info.project.name);

    if (!phone) {
      // The reading under the pointer, against the mosaic decoded here.
      const layer = await (await page.request.get('/api/map/layers/clouds')).json();
      const img = layer.image;
      const mosaic = decodePng(new Uint8Array(await (await page.request.get(img.url)).body()));
      const grid = { lon0: img.lon0, lat0: img.lat0, step: img.step, width: img.width, height: img.height, codes: mosaic.pixels };
      const projection = geoEqualEarth().fitExtent([[4, 4], [956, 466]], { type: 'Sphere' });
      const box = (await map.boundingBox())!;
      const scale = box.width / 960;
      // Where the world's top edge is: a map a little short of the world's height cuts some of the far north and south.
      const [, down] = /translate\(0,(-?[\d.]+)\) scale\(1\)/.exec((await map.locator('g[transform^="translate"]').first().getAttribute('transform'))!)!;
      const top = box.y + Number(down) * scale;
      // The pointer stands on whole pixels, and one covers several cells: aim at the nearest, and give back the place it stands for.
      const pointAt = async (lat: number, lon: number) => {
        const [x, y] = projection([lon, lat])!;
        const at = { x: Math.round(box.x + x * scale), y: Math.round(top + y * scale) };
        await page.mouse.move(at.x, at.y);
        const [lo, la] = projection.invert!([(at.x - box.x) / scale, (at.y - top) / scale])!;
        return { lat: la, lon: lo };
      };
      // Open Pacific, seen by GOES-West; empty of marks.
      const spot = await pointAt(-8.35, -128.35);
      const code = codeAt(grid, spot.lat, spot.lon);
      expect(code).toBeGreaterThan(0);
      const k = kelvinOfCode(code)!;
      const c = Math.round(k - 273.15);
      const tip = page.getByRole('presentation').filter({ hasText: /^Infrared/ });
      await expect(tip).toContainText(`Infrared ${Math.round(k)} K (${c < 0 ? '−' : ''}${Math.abs(c)} °C)`);
      await expect(tip).toContainText('GOES-West, scan ended 17 Dec 18:19 UTC.');
      // The sea west of southern Africa, seen by Meteosat 0°, clear of the marks and their labels.
      expect(codeAt(grid, -30, 5)).toBeGreaterThan(0);
      await pointAt(-30, 5);
      await expect(tip).toContainText('Meteosat 0°, scan ended 17 Dec 22:12 UTC.');
      // Inland Antarctica: no geostationary satellite sees it within 80° of straight down.
      expect(codeAt(grid, -80, 30)).toBe(0);
      await pointAt(-80, 30);
      await expect(page.getByRole('presentation').filter({ hasText: 'No infrared image here' })).toContainText('none of the satellites held sees this place within 80° of straight down');
    }

    // The list view says the picture is on the map only.
    await page.getByRole('button', { name: 'List', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Clouds now (infrared)' })).toContainText('A picture, so it is on the map only');

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('Sentinel-2 up close: Shahid Rajaee before and after, as stored with the replay', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    const phone = info.project.name === 'phone';
    const look = (await (await page.request.get('/api/imagery/looks/bandar-abbas-2025')).json()) as ApiLook;
    await page.goto('/imagery');
    const close = page.getByRole('region', { name: 'Up close, from Sentinel-2' });
    await expect(close).toContainText('The app is offline, so only the looks stored with the replays can be opened.');
    await expect(close.getByRole('link')).toHaveText([/^Shahid Rajaee port/, /^Toropets/, /^Beirut/, 'Look at a place']);
    await close.getByRole('link', { name: /^Shahid Rajaee port/ }).click();
    await expect(page).toHaveURL(/\/imagery\/place\?replay=bandar-abbas-2025$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Shahid Rajaee port, Bandar Abbas, Iran');
    await expect(page.getByText('Shahid Rajaee port explosion and fire: before and after the finding, 26 Apr 2025 22:56 UTC.')).toBeVisible();
    await expect(page.getByText(/^Sample/).first()).toBeVisible();

    const figures = page.getByRole('figure');
    await expect(figures).toHaveCount(3);
    await expect(figures.locator('span').filter({ hasText: /^(Before|First pass after|First clear pass after)$/ })).toHaveText(['Before', 'First pass after', 'First clear pass after']);
    const pictures = page.getByRole('img', { name: /^Sentinel-2 true colour, 5 km across/ });
    await expect(pictures).toHaveCount(3);
    for (const img of await pictures.all()) await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBe(512);
    // The two-second check: the pictures are on the first screen.
    if (!phone) expect((await pictures.first().boundingBox())!.y).toBeLessThan(page.viewportSize()!.height - 200);
    await expect(figures.nth(1)).toContainText('ESA’s classification calls >99.9% of the view cloud or shadow. It often calls smoke, dust and haze cloud: look at the picture.');
    await expect(figures.nth(0)).toContainText('Clear by ESA’s classification');

    // A point on the first picture, read on every picture at once, against the same grid worked out here.
    const v = look.picks[0]!.view!;
    const [px, py] = [120, 380];
    const ll = fromUtm({ ...utmOfEpsg(v.epsg)!, easting: v.originX + px * v.pixelM, northing: v.originY - py * v.pixelM });
    const fine = (lat: number, lon: number) => `${Math.abs(lat).toFixed(4)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(4)}° ${lon >= 0 ? 'E' : 'W'}`;
    const frame = (await pictures.first().boundingBox())!;
    const position = { x: (px / 512) * frame.width, y: (py / 512) * frame.height };
    if (phone) await pictures.first().tap({ position });
    else await page.mouse.move(frame.x + position.x, frame.y + position.y);
    await expect(page.getByText(fine(ll.lat, ll.lon))).toBeVisible();
    await expect(page.getByText(/km from the marked place/)).toBeVisible();
    for (const f of await figures.all()) await expect(f.locator('svg line')).toHaveCount(2);

    // Brighten changes only how the pictures are shown.
    await page.getByLabel(/Brighten/).check();
    expect(await pictures.first().evaluate((el) => getComputedStyle(el).filter)).toContain('brightness');
    await page.getByLabel(/Brighten/).uncheck();

    const passes = page.getByRole('region', { name: 'Passes read' });
    await expect(passes.getByRole('listitem')).toHaveCount(4);
    await expect(passes.getByRole('listitem').nth(1)).toContainText('The finding');
    await expect(passes).toContainText('Pictures of other passes can be made only when the archive can be asked.');
    const about = page.getByRole('complementary', { name: 'About these pictures' });
    await expect(about).toContainText('40RDR, on UTM zone 40N (EPSG 32640)');
    await expect(about).toContainText('5 km across, 512 by 512 pixels of 10 m');
    await expect(about).toContainText('25 requests, 18 MB, when captured');
    await expect(about).toContainText('Contains modified Copernicus Sentinel data 2025, processed by ESA');
    await about.getByText(/^How to read them/).click();
    await expect(about).toContainText('It often calls smoke, dust, haze and bright ground cloud');
    if (phone) await pictures.first().scrollIntoViewIfNeeded();
    else {
      await page.evaluate(() => window.scrollTo(0, 0));
      const box = (await pictures.first().boundingBox())!;
      await page.mouse.move(box.x + position.x, box.y + position.y);
      await expect(page.getByText(fine(ll.lat, ll.lon))).toBeVisible();
    }
    await shot8(page, 'look', info.project.name);

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('a pass from a receiver: placed, checked against the coastlines, and read point by point', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    const phone = info.project.name === 'phone';
    await page.goto('/imagery');
    const section = page.getByRole('region', { name: 'From a receiver' });
    await expect(section).toContainText('No receiver folder is set, so the sample pass is shown.');
    const card = section.getByRole('link', { name: /^Meteor-M N2-3/ });
    await expect(card).toContainText('16 November 2023, 04:06 to 04:11 UTC');
    await expect(card).toContainText('Sample');
    await card.click();
    await expect(page).toHaveURL(/\/imagery\/receiver\?pass=sample%3A2023-11-16_04-04_meteor_m2-x_lrpt_137Mhz$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Meteor-M N2-3');
    await expect(page.getByText('16 November 2023, 04:06 to 04:11 UTC. Someone else’s real pass, received in Bengaluru, India: a sample, not from your receiver.')).toBeVisible();

    // The two-second check: the placed picture is on the first screen.
    const picture = page.getByRole('img', { name: /Natural-looking \(2-2-1\), placed, north up/ });
    await expect(picture).toBeVisible();
    expect((await picture.boundingBox())!.y).toBeLessThan(page.viewportSize()!.height - 150);
    await expect(page.getByText('Drawing the pass…')).toBeHidden();
    const side = page.getByRole('complementary', { name: 'About this pass' });
    await expect(side.getByRole('region', { name: 'How it was placed' })).toContainText('Placed, and checked against the coastlines');
    await expect(side).toContainText('141 of 254 blocks of 8 lines (56%)');
    await expect(side).toContainText('carbform');

    // A point over Gujarat, read in the browser, against the same pass and picture worked out here.
    const id = 'sample:2023-11-16_04-04_meteor_m2-x_lrpt_137Mhz';
    const pass = (await (await page.request.get(`/api/imagery/receiver/pass?id=${encodeURIComponent(id)}`)).json()) as ApiReceiverPass;
    const v = pass.view!;
    const png = decodePng(new Uint8Array(await (await page.request.get(`/api/imagery/receiver/picture?id=${encodeURIComponent(id)}&kind=view&show=221`)).body()));
    expect([png.width, png.height]).toEqual([v.width, v.height]);
    const [cx, cy] = [Math.round(v.width * 0.35) + 0.5, Math.round(v.height * 0.3) + 0.5];
    expect(png.pixels[(Math.floor(cy) * v.width + Math.floor(cx)) * 4 + 3]).toBe(255);
    const at = cellPlace(v, cx, cy);
    const seen = timeOfLine(pass, lineAt(v, decodeLines(v), cx, cy)!)!;
    const frame = (await picture.boundingBox())!;
    const position = { x: (cx / v.width) * frame.width, y: (cy / v.height) * frame.height };
    if (phone) await picture.tap({ position });
    else await page.mouse.move(frame.x + position.x, frame.y + position.y);
    const reading = page.getByLabel('At the pointer');
    await expect(reading).toContainText('Seen at');
    const text = await reading.innerText();
    const [, lat, lon] = /(\d+\.\d\d)° N, (\d+\.\d\d)° E/.exec(text)!;
    // Within a cell of where it was aimed (a screen pixel covers several cells).
    expect(Math.abs(Number(lat) - at.lat)).toBeLessThan(0.05);
    expect(Math.abs(Number(lon) - at.lon)).toBeLessThan(0.05);
    const [, hh, mm, ss] = /Seen at (\d\d):(\d\d):(\d\d) UTC/.exec(text)!;
    const t = Date.parse(`2023-11-16T${hh}:${mm}:${ss}Z`);
    expect(Math.abs(t - Date.parse(seen))).toBeLessThan(3000);
    await expect(reading).toContainText('Within a few km: placed, then checked against the coastlines.');
    await shot8(page, 'receiver', info.project.name);

    // Another picture of the same pass, and the pass as received.
    await page.getByRole('button', { name: 'False colour (3-2-1)' }).click();
    await expect(page.getByRole('img', { name: /False colour \(3-2-1\), placed/ })).toBeVisible();
    await page.getByRole('button', { name: 'As received' }).click();
    const raw = page.getByRole('img', { name: /False colour \(3-2-1\), as received/ });
    await expect(raw).toBeVisible();
    const rb = (await raw.boundingBox())!;
    if (phone) await raw.tap({ position: { x: rb.width / 2, y: rb.height / 2 } });
    else await page.mouse.move(rb.x + rb.width / 2, rb.y + rb.height / 2);
    await expect(reading).toContainText(/Line [\d,]+ of 1,128/);
    await expect(reading).toContainText(/Scanned at 04:\d\d:\d\d UTC/);

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('cloud at a finding’s place: what stood over Shahid Rajaee each time NOAA-20 passed', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    const phone = info.project.name === 'phone';
    await page.goto('/imagery');
    const cloud = page.getByRole('region', { name: 'Cloud at a finding’s place' });
    await expect(cloud.getByRole('link')).toHaveText(['Shahid Rajaee port, Bandar Abbas, Iran', 'Toropets, Tver region, Russia']);
    await cloud.getByRole('link', { name: 'Shahid Rajaee port, Bandar Abbas, Iran' }).click();
    await expect(page).toHaveURL(/\/imagery\/cloud\?replay=bandar-abbas-2025$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Shahid Rajaee port, Bandar Abbas, Iran');
    await expect(page.getByText(/^Sample/).first()).toBeVisible();
    // The two-second check: the answer is the first thing under the heading.
    const short = page.getByRole('region', { name: 'In short' });
    await expect(short).toHaveText('NOAA-20 passed over the place twice in the 24 hours before the first hotspots and saw none there, but one 5.6 km away at 08:50 UTC. Over the place then: no cold cloud at 08:48 UTC; possibly cloud at 21:12 UTC.');
    if (!phone) expect((await short.boundingBox())!.y).toBeLessThan(400);

    const passes = page.getByRole('region', { name: 'Each pass, and what stood over the place' }).getByRole('listitem');
    await expect(passes).toHaveCount(3);
    await expect(passes.getByRole('heading', { level: 3 })).toHaveText(['26 April 2025, 08:48 to 08:54 UTC', '26 April 2025, 21:12 to 21:18 UTC', '26 April 2025, 22:54 to 23:00 UTC']);
    await expect(passes.nth(0)).toContainText('No hotspot here');
    await expect(passes.nth(0)).toContainText('saw no hotspot within 3 km, but one 5.6 km away at 08:50 UTC.');
    await expect(passes.nth(0)).toContainText('13 °C over the place: no cold cloud.');
    await expect(passes.nth(0)).toContainText('Meteosat-9 saw the place at 09:09:34 UTC, 19 min after the pass.');
    await expect(passes.nth(1)).toContainText('−16 °C over the place: cloud is likely');
    await expect(passes.nth(1)).toContainText('6 min before the pass');
    await expect(passes.nth(2)).toContainText('First hotspots');
    await expect(passes.nth(2)).toContainText('saw the finding’s first hotspots: 6 within 3 km');
    const pictures = page.getByRole('img', { name: /^Infrared from Meteosat-9, the place ringed: / });
    await expect(pictures).toHaveCount(3);
    for (const img of await pictures.all()) await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBe(101);
    await expect(passes.nth(0).locator('svg circle')).toHaveCount(2);
    await expect(page.getByRole('region', { name: 'How this is read' })).toContainText('Contains modified EUMETSAT Meteosat data 2025');
    await shot8(page, 'cloud-bandar-abbas', info.project.name);

    await page.goto('/imagery/cloud?replay=beirut-2020');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('No cloud readings are stored for that');

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems.filter((x) => !/404/.test(x)), 'console errors').toEqual([]);
  });

  test('from a replayed finding to its pictures; a live look is not asked offline', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/fusion');
    const replays = page.getByRole('region', { name: 'Replays and controls' });
    const toropets = replays.getByRole('article').filter({ has: page.getByRole('heading', { name: /Toropets/ }) });
    await toropets.getByRole('button', { name: /Well corroborated \(3 kinds\)/ }).click();
    const panel = page.getByRole('dialog');
    await expect(panel.getByRole('heading', { name: 'From orbit' })).toBeVisible();
    await expect(panel.getByRole('link', { name: 'Cloud when the satellites passed' })).toBeVisible();
    await expect(panel).toContainText('NOAA-20 passed over the place 4 times in the 24 hours before the first hotspots and saw none there. Over the place then: no cold cloud each time.');
    await panel.getByRole('link', { name: 'Sentinel-2 before and after' }).click();
    await expect(page).toHaveURL(/\/imagery\/place\?replay=toropets-2024$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Toropets, Tver region, Russia');
    await expect(page.getByRole('img', { name: /^Sentinel-2 true colour, 10 km across/ })).toHaveCount(2);
    const passes = page.getByRole('region', { name: 'Passes read' });
    // The pass that missed 11% of the view, where ESA marked pixels defective, is not shown.
    await expect(passes.getByRole('listitem').filter({ hasText: '16 September 2024' })).toContainText('saw 89% of the view');
    await expect(passes.getByRole('listitem').filter({ hasText: '18 September 2024' })).toContainText('missed the view');
    await shot8(page, 'look-toropets', info.project.name);

    await page.goto('/imagery/place?lat=27.12&lon=56.07&km=5');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('A place, up close');
    const form = page.getByRole('form', { name: 'Look at a place' });
    await expect(form.getByLabel('Latitude')).toHaveValue('27.12');
    await expect(form.getByRole('button', { name: 'Look' })).toBeDisabled();
    await expect(form).toContainText('The app is running offline, so the archive cannot be asked.');
    await expect(page.getByRole('region', { name: 'Stored looks, from the replays' }).getByRole('link')).toHaveCount(3);

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });
});
