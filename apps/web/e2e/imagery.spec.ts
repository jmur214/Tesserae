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
import { type ApiImagery, kelvinOfCode, pixelToLatLon, wrapLon } from '@tesserae/core';
import { geoEqualEarth } from 'd3-geo';
import { decodePng } from '../../../packages/sources/src/formats/png';
import { codeAt } from '../src/imagery/raster';
import { screenshotter, watch } from './support';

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
    await expect(page.getByText('From three weather satellites. Newest scans ended 17 Dec 18:19 UTC: a stored sample of real scans, at half the resolution collecting gives.')).toBeVisible();
    const tabs = page.getByRole('tablist', { name: 'Satellite' }).getByRole('tab');
    await expect(tabs).toHaveText([/^GOES-West/, /^GOES-East/, /^Himawari/]);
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
    await expect(side).toContainText('One scan held, so there is no loop yet.');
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

    // Himawari: its own satellite, credit and limits.
    await tabs.nth(2).click();
    await expect(page).toHaveURL(/sat=himawari-ir/);
    await expect(page.getByRole('img', { name: /Himawari infrared image/ })).toBeVisible();
    await expect(side).toContainText('Himawari-9, over 140.7° E');
    await expect(side).toContainText('Japan Meteorological Agency');
    await side.getByText(/^How to read it/).click();
    await expect(side).toContainText('Brightness temperature is what the satellite measures near 10.4 µm, not the air temperature.');
    await expect(side).toContainText('pixels that look past the Earth’s edge were cleared');
    await expect(page.getByRole('region', { name: 'Where none of these satellites see' })).toContainText('Europe, Africa, the Middle East and Central Asia');

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });

  test('the map’s cloud picture: each satellite’s part, its time, and where none sees', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    const phone = info.project.name === 'phone';
    await page.goto('/imagery');
    await page.getByRole('link', { name: 'All three on one map: the layer Clouds now (infrared)' }).click();
    await expect(page).toHaveURL(/\/map\?on=clouds/);
    const layers = page.getByRole('complementary', { name: 'Layers' });
    await expect(layers.getByLabel('Clouds now (infrared)')).toBeChecked();
    await expect(layers).toContainText('The newest infrared scan from 3 satellites, on one map: 72% of the Earth’s surface seen within 80° of straight down.');
    await expect(layers).toContainText('72% of the Earth');
    const map = page.getByRole('img', { name: /World map/ });
    await expect(map.locator('image')).toHaveCount(1);
    for (const name of ['GOES-West', 'GOES-East', 'Himawari', 'No infrared image here']) await expect(map.getByText(name, { exact: true })).toBeVisible();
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
      const pointAt = async (lat: number, lon: number) => {
        const [x, y] = projection([lon, lat])!;
        await page.mouse.move(box.x + x * scale, box.y + (box.height - 470 * scale) / 2 + y * scale);
      };
      // Open Pacific, seen by GOES-West; empty of marks.
      const lat = -8.35;
      const lon = -128.35;
      const code = codeAt(grid, lat, lon);
      expect(code).toBeGreaterThan(0);
      await pointAt(lat, lon);
      const k = kelvinOfCode(code)!;
      const c = Math.round(k - 273.15);
      const tip = page.getByRole('presentation').filter({ hasText: /^Infrared/ });
      await expect(tip).toContainText(`Infrared ${Math.round(k)} K (${c < 0 ? '−' : ''}${Math.abs(c)} °C)`);
      await expect(tip).toContainText('GOES-West, scan ended 17 Dec 18:19 UTC.');
      // Central Africa: none of these satellites sees it.
      await pointAt(2, 22);
      await expect(page.getByRole('presentation').filter({ hasText: 'No infrared image here' })).toContainText('none of the satellites held sees this place within 80° of straight down');
    }

    // The list view says the picture is on the map only.
    await page.getByRole('button', { name: 'List', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Clouds now (infrared)' })).toContainText('A picture, so it is on the map only');

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors').toEqual([]);
  });
});
