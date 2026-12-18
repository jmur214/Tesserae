/**
 * Cloud at a finding's place, from what is stored with the two fire
 * replays: NASA's catalogue answer for NOAA-20's passes, kept as received,
 * the replays' own FIRMS rows, and the pieces of Meteosat's hourly scans
 * cut around each place when captured. Nothing is fetched.
 */
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { type ApiCloudAtPlace, type ApiCloudStored, latLonToPixel } from '@tesserae/core';
import { CLOUD_WITHIN_KM } from '@tesserae/analysis';
import { SOURCES, parsePasses, readIrImage } from '@tesserae/sources';
import { buildApp } from '../src/app';
import { CLOUD_HALF_PX, cloudFromStored, cloudWindow, meteosatFor, nearestHourlySlot, replayDetections } from '../src/cloud';
import { readConfig } from '../src/config';
import { memoryStores, type Stores } from '../src/db';
import { REPLAYS_DIR } from '../src/replays';
import { reposFor } from '../src/repos';

const previousLocal = process.env.TESSERAE_LOCAL_SAMPLES;
beforeAll(() => {
  process.env.TESSERAE_LOCAL_SAMPLES = join(tmpdir(), 'tesserae-no-local-samples');
});
afterAll(() => {
  if (previousLocal === undefined) delete process.env.TESSERAE_LOCAL_SAMPLES;
  else process.env.TESSERAE_LOCAL_SAMPLES = previousLocal;
});

const open: Stores[] = [];
const apps: { close(): Promise<unknown> }[] = [];
afterEach(async () => {
  while (apps.length) await apps.pop()!.close();
  while (open.length) open.pop()!.close();
});

async function setup() {
  const stores = memoryStores();
  open.push(stores);
  const app = await buildApp({ config: readConfig({ TESSERAE_OFFLINE: '1', TESSERAE_WEB_DIST: '/nonexistent' }), stores, repos: reposFor(stores), sources: SOURCES, gateway: null });
  apps.push(app);
  return app;
}

const RAD = Math.PI / 180;
const km = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) =>
  2 * 6371 * Math.asin(Math.sqrt(Math.sin(((b.lat - a.lat) * RAD) / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(((b.lon - a.lon) * RAD) / 2) ** 2));

const stored = (id: string) => cloudFromStored(REPLAYS_DIR, id)!;

describe('choosing the scan', () => {
  it('reads each place from the Meteosat that sees it more directly, and none from beyond 80°', () => {
    expect(meteosatFor(27.12, 56.07)?.sourceId).toBe('meteosat-iodc-ir'); // 34° from straight down, against 68° from 0°
    expect(meteosatFor(56.51, 31.7)?.sourceId).toBe('meteosat-iodc-ir'); // 66°, against 70°
    expect(meteosatFor(38.72, -9.14)?.sourceId).toBe('meteosat-0-ir');
    expect(meteosatFor(35.68, 139.69)).toBeNull();
  });

  it('takes the hourly scan that saw the place nearest the pass, and the stored scans saw it when estimated', () => {
    expect(nearestHourlySlot('2025-04-26T08:51:00.000Z', 27.12)).toBe('2025-04-26T09:00:00.000Z');
    expect(nearestHourlySlot('2024-09-17T09:45:00.000Z', 56.51)).toBe('2024-09-17T10:00:00.000Z');
    expect(nearestHourlySlot('2024-09-17T01:33:00.000Z', 56.51)).toBe('2024-09-17T01:00:00.000Z');
    for (const id of ['bandar-abbas-2025', 'toropets-2024']) {
      const x = JSON.parse(readFileSync(join(REPLAYS_DIR, id, 'cloud', 'cloud.json'), 'utf8')) as { place: { lat: number }; scans: { slot: string; sensedAt: string }[] };
      expect(x.scans.length).toBeGreaterThan(0);
      for (const s of x.scans) {
        const estimate = Date.parse(s.slot) + ((x.place.lat + 81) / 162) * 12 * 60_000;
        expect(Math.abs(Date.parse(s.sensedAt) - estimate)).toBeLessThan(2 * 60_000);
      }
    }
  });

  it('looks over the day before the first hotspots, and their own pass', () => {
    expect(cloudWindow('2025-04-26T22:56:00.000Z')).toEqual({ from: '2025-04-25T22:56:00.000Z', to: '2025-04-26T23:06:00.000Z' });
  });
});

describe('cloud stored with the replays', () => {
  it('Shahid Rajaee: NOAA-20 passed twice in the day before and saw nothing there, one hotspot 5.6 km off; possibly cloud on the second pass', () => {
    const c = stored('bandar-abbas-2025');
    expect(c).toMatchObject({ placeName: 'Shahid Rajaee port, Bandar Abbas, Iran', findingTime: '2025-04-26T22:56:00.000Z', withinKm: CLOUD_WITHIN_KM });
    expect(c.passes.map((p) => [p.from, p.saw, p.hotspots, p.finding, p.reading?.kind, p.scanMinutes])).toEqual([
      ['2025-04-26T08:48:00.000Z', 'none', 0, false, 'warm', 19],
      ['2025-04-26T21:12:00.000Z', 'none', 0, false, 'cool', -6],
      ['2025-04-26T22:54:00.000Z', 'hotspots', 6, true, 'warm', 13],
    ]);
    expect(c.summary).toBe('NOAA-20 passed over the place twice in the 24 hours before the first hotspots and saw none there, but one 5.6 km away at 08:50 UTC. Over the place then: no cold cloud at 08:48 UTC; possibly cloud at 21:12 UTC.');
    // Twenty minutes after the explosion, one hotspot north of the marked place: too few for the fire rule, which needs 3 together.
    expect(c.passes.map((p) => p.farther)).toEqual([{ count: 1, nearestKm: 5.6, time: '2025-04-26T08:50:00.000Z' }, null, null]);
    const [day, night] = c.passes.map((p) => p.reading!);
    expect(day).toMatchObject({ satellite: 'Meteosat-9', position: 'Meteosat 45.5° E', sensedAt: '2025-04-26T09:09:34.473Z', km: 3, width: 101, height: 101 });
    expect(day!.placeK).toBeCloseTo(285.8, 1);
    expect(day!.says).toBe('13 °C over the place: no cold cloud. Clear sky, or low or thin cloud: this channel cannot tell which.');
    expect(day!.zenith).toBeGreaterThan(30);
    expect(day!.zenith).toBeLessThan(40);
    expect(night!.overK).toBeCloseTo(257, 1);
    expect(night!.says).toMatch(/^−16 °C over the place: cloud is likely/);
    expect(c.passes[1]!.says).toBe('NOAA-20 passed from 21:12 to 21:18 UTC and saw no hotspot within 3 km. Cloud may have stood over the place; the scan cannot settle it.');
    expect(c.credits).toEqual(['Contains modified EUMETSAT Meteosat data 2025. Modified by Tesserae (one channel, recoded): not the original data, and not endorsed by EUMETSAT.']);
  });

  it('Toropets: four passes in the day before saw nothing there, with no cold cloud over it any time', () => {
    const c = stored('toropets-2024');
    expect(c.passes.map((p) => [p.from, p.saw, p.hotspots, p.finding, p.reading?.kind, p.scanMinutes])).toEqual([
      ['2024-09-17T01:30:00.000Z', 'none', 0, false, 'warm', -21],
      ['2024-09-17T09:42:00.000Z', 'none', 0, false, 'warm', 27],
      ['2024-09-17T11:24:00.000Z', 'none', 0, false, 'warm', -15],
      ['2024-09-17T23:30:00.000Z', 'none', 0, false, 'warm', -21],
      ['2024-09-18T01:12:00.000Z', 'hotspots', 60, true, 'warm', -3],
    ]);
    expect(c.passes.every((p) => p.farther === null)).toBe(true);
    expect(c.summary).toBe('NOAA-20 passed over the place 4 times in the 24 hours before the first hotspots and saw none there. Over the place then: no cold cloud each time.');
    // Seen from the side: two-thirds of the way to the horizon.
    for (const p of c.passes) expect(p.reading!.zenith).toBeGreaterThan(55);
    expect(c.credits).toEqual([expect.stringMatching(/^Contains modified EUMETSAT Meteosat data 2024\./)]);
  });

  it('agrees with the replays’ own hotspots: each near the place in the window lies in a listed pass', () => {
    for (const id of ['bandar-abbas-2025', 'toropets-2024']) {
      const c = stored(id);
      const raw = gunzipSync(readFileSync(join(REPLAYS_DIR, id, 'cloud', 'passes-noaa-20.json.gz')));
      const passes = parsePasses(JSON.parse(raw.toString('utf8')));
      const near = replayDetections(join(REPLAYS_DIR, id)).filter((d) => d.satellite === 'NOAA-20' && km(d, c.place) <= CLOUD_WITHIN_KM && d.time >= c.from && d.time <= c.to);
      expect(near.length).toBeGreaterThan(0);
      for (const d of near) expect(passes.some((p) => Date.parse(p.from) <= Date.parse(d.time) && Date.parse(d.time) < Date.parse(p.to)), d.time).toBe(true);
      expect(c.passes.filter((p) => p.finding)).toHaveLength(1);
    }
  });

  it('refuses a catalogue answer that no longer matches what was captured', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tesserae-cloud-'));
    cpSync(join(REPLAYS_DIR, 'bandar-abbas-2025'), join(dir, 'bandar-abbas-2025'), { recursive: true });
    const f = join(dir, 'bandar-abbas-2025', 'cloud', 'passes-noaa-20.json.gz');
    const raw = gunzipSync(readFileSync(f)).toString('utf8');
    writeFileSync(f, gzipSync(raw.replace('2025-04-26T08:48', '2025-04-26T08:49')));
    expect(() => cloudFromStored(dir, 'bandar-abbas-2025')).toThrow(/no longer matches what was captured/);
  });
});

describe('the cloud routes', () => {
  it('lists the replays with cloud stored, and serves each piece with the record of where it was cut', async () => {
    const app = await setup();
    const list = (await app.inject('/api/imagery/clouds')).json<ApiCloudStored[]>();
    expect(list.map((x) => [x.replayId, x.placeName])).toEqual([
      ['bandar-abbas-2025', 'Shahid Rajaee port, Bandar Abbas, Iran'],
      ['toropets-2024', 'Toropets, Tver region, Russia'],
    ]);
    const c = (await app.inject('/api/imagery/clouds/toropets-2024')).json<ApiCloudAtPlace>();
    const r = c.passes.at(-1)!.reading!;
    const res = await app.inject(r.image);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    const { meta } = readIrImage(res.rawPayload);
    expect(meta.crop).toMatchObject({ centre: c.place, of: { width: 3712, height: 3712 }, sensedAt: r.sensedAt });
    const at = latLonToPixel(meta.nav, c.place.lat, c.place.lon)!;
    expect(Math.abs(at.col - CLOUD_HALF_PX)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(at.row - CLOUD_HALF_PX)).toBeLessThanOrEqual(0.5);
    expect(r.pixel).toEqual({ col: Math.round(at.col), row: Math.round(at.row) });
  });

  it('serves nothing else from the folders', async () => {
    const app = await setup();
    for (const bad of [
      '/api/imagery/clouds/nowhere',
      '/api/imagery/clouds/beirut-2020',
      '/api/imagery/clouds/control-punjab-2025',
      '/api/imagery/clouds/bandar-abbas-2025/cloud.json',
      '/api/imagery/clouds/bandar-abbas-2025/passes-noaa-20.json.gz',
      '/api/imagery/clouds/bandar-abbas-2025/..%2Freplay.json',
      '/api/imagery/clouds/..%2Fbandar-abbas-2025',
      '/api/imagery/clouds/bandar-abbas-2025/none.png',
    ]) {
      expect((await app.inject(bad)).statusCode, bad).toBe(404);
    }
  });
});
