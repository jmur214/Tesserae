/**
 * Imagery from the bundled samples: five satellites' newest infrared
 * scans, the mosaic built from them, and the rule that only images are
 * ever served from the raw store.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { type ApiImagery, type ApiMapLayer, bestView, kelvinOfCode, latLonToPixel } from '@tesserae/core';
import { SOURCES, decodePng, readIrImage } from '@tesserae/sources';
import { buildApp } from '../src/app';
import { ingestSamples } from '../src/collector';
import { readConfig } from '../src/config';
import { memoryStores, type Stores } from '../src/db';
import { MOSAIC_GRID, buildMosaic, imageryGap } from '../src/imagery';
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

const IR = ['goes-west-ir', 'goes-east-ir', 'meteosat-0-ir', 'meteosat-iodc-ir', 'himawari-ir'];

async function setup(ids = [...IR, 'sentinel1-rfi']) {
  const stores = memoryStores();
  open.push(stores);
  const repos = reposFor(stores);
  ingestSamples(
    repos,
    SOURCES.filter((s) => ids.includes(s.manifest.id)),
  );
  const app = await buildApp({ config: readConfig({ TESSERAE_OFFLINE: '1', TESSERAE_WEB_DIST: '/nonexistent' }), stores, repos, sources: SOURCES, gateway: null });
  apps.push(app);
  return { app, repos };
}

describe('imagery', () => {
  it('lists each satellite’s newest scan with its time, credit and how it was reduced', async () => {
    const { app } = await setup();
    const body = (await app.inject('/api/imagery')).json<ApiImagery>();
    expect(body.satellites.map((s) => [s.position, s.satellite, s.channelLabel, s.km, s.scanDirection, s.fetchEverySeconds, s.keeps])).toEqual([
      ['GOES-West', 'GOES-18', 'Band 13', 8, 'north to south', 1_800, 12],
      ['GOES-East', 'GOES-19', 'Band 13', 8, 'north to south', 1_800, 12],
      ['Meteosat 0°', 'Meteosat-10', 'Channel 9', 6, 'south to north', 3_600, 12],
      ['Meteosat 45.5° E', 'Meteosat-9', 'Channel 9', 6, 'south to north', 3_600, 12],
      ['Himawari', 'Himawari-9', 'Band 13', 8, 'north to south', 1_800, 12],
    ]);
    expect(body.missing).toEqual([]);
    const east = body.satellites[1]!;
    expect(east.latest).toMatchObject({ scanStart: '2026-12-17T18:10:21.300Z', scanEnd: '2026-12-17T18:19:53.300Z', mode: 'sample' });
    expect(east.basis).toMatchObject({ sourceId: 'goes-east-ir', mode: 'sample', dataTime: '2026-12-17T18:19:53.300Z' });
    expect(east.frames).toHaveLength(1);
    expect(east.credit).toContain('not endorsed by NOAA');
    expect(east.notes.join(' ')).toContain('averaged 2 by 2 to 8 km');
    expect(east.notes.join(' ')).toContain('agree with the file’s own statistics');
    const hima = body.satellites[4]!;
    expect(hima.credit).toContain('Japan Meteorological Agency');
    expect(hima.notes.join(' ')).toContain('look past the Earth’s edge were cleared');
    expect(hima.subsatelliteLat).toBeNull();
    // Meteosat: EUMETSAT's credit with the data's year, and Meteosat-9 off the equator, said plainly.
    const [m0, iodc] = [body.satellites[2]!, body.satellites[3]!];
    expect(m0.credit).toMatch(/^Contains modified EUMETSAT Meteosat data 2026\./);
    expect(m0.latest).toMatchObject({ scanStart: '2026-12-17T22:00:26.234Z', scanEnd: '2026-12-17T22:12:27.348Z', mode: 'sample' });
    expect([m0.subsatelliteLon, m0.subsatelliteLat]).toEqual([0.28, -0.26]);
    expect([iodc.subsatelliteLon, iodc.subsatelliteLat]).toEqual([45.38, 7.49]);
    expect(iodc.nav.sat).toBeDefined();
    expect(iodc.notes.join(' ')).toContain('stood 7.5° north of the equator during this scan');
    expect(iodc.notes.join(' ')).toMatch(/92,028 pixels the satellite saw more than 85° from straight down, from where it stood, were cleared/);
    expect(iodc.earth.minK).toBeGreaterThan(180);
    expect(body.gap).toBe('Beyond about 70° north and south no geostationary satellite sees within 80° of straight down, so the polar regions stay blank.');
    expect(body.notes.join(' ')).toContain('17 km');
  });

  it('serves a held scan as stored, and never another raw body', async () => {
    const { app, repos } = await setup();
    const body = (await app.inject('/api/imagery')).json<ApiImagery>();
    const res = await app.inject(body.satellites[0]!.latest.url);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    const { meta } = readIrImage(res.rawPayload);
    expect(meta.satellite).toBe('GOES-18');
    // The radar interference sample is in the same raw store: its hash is refused.
    const other = repos.intel.state('sentinel1-rfi', 'reports')!.raw_sha256!;
    expect((await app.inject(`/api/imagery/frames/${other}.png`)).statusCode).toBe(404);
    expect((await app.inject('/api/imagery/frames/../../etc.png')).statusCode).toBe(404);
  });

  it('builds the mosaic from the newest scans, choosing as bestView does', async () => {
    const { app, repos } = await setup(IR);
    const body = (await app.inject('/api/imagery')).json<ApiImagery>();
    expect(body.mosaic).toMatchObject({ lon0: -179.95, lat0: 71.95, step: 0.1, width: 3600, height: 1440, maxZenith: 80, from: IR });
    const res = await app.inject(body.mosaic!.url);
    expect(res.statusCode).toBe(200);
    const png = decodePng(res.rawPayload);
    expect([png.width, png.height]).toEqual([3600, 1440]);
    const meta = JSON.parse(png.text['tesserae-mosaic']!);
    expect(meta.from.map((f: { satellite: string }) => f.satellite)).toEqual(['GOES-18', 'GOES-19', 'Meteosat-10', 'Meteosat-9', 'Himawari-9']);
    // About 94% of the Earth's surface is within 80° of one of the five, Meteosat measured from where each stood:
    // a separate estimate (400,000 random points, placed by pyproj) gives 0.939. The rest is the poles.
    expect(meta.coverage).toBeGreaterThan(0.93);
    expect(meta.coverage).toBeLessThan(0.94);

    const images = IR.map((id) => readIrImage(repos.intel.rawBody(repos.intel.state(id, 'latest')!.raw_sha256!)!.body));
    const navs = images.map((i) => i.meta.nav);
    const at = (lat: number, lon: number) => {
      const i = Math.round((lon - MOSAIC_GRID.lon0) / MOSAIC_GRID.step);
      const j = Math.round((MOSAIC_GRID.lat0 - lat) / MOSAIC_GRID.step);
      return png.pixels[j * MOSAIC_GRID.width + i]!;
    };
    // London from Meteosat at 0°, Delhi from Meteosat at 45.5° E; the North Pole from none.
    expect(bestView(navs, 51.45, -0.05).index).toBe(2);
    expect(at(51.45, -0.05)).toBeGreaterThan(0);
    expect(bestView(navs, 28.65, 77.25).index).toBe(3);
    expect(at(28.65, 77.25)).toBeGreaterThan(0);
    expect(bestView(navs, 89.9, 0).index).toBe(-1);
    // Every 997th grid point, against the generic functions.
    let checked = 0;
    for (let p = 0; p < png.pixels.length; p += 997) {
      const lat = MOSAIC_GRID.lat0 - Math.floor(p / MOSAIC_GRID.width) * MOSAIC_GRID.step;
      const lon = MOSAIC_GRID.lon0 + (p % MOSAIC_GRID.width) * MOSAIC_GRID.step;
      const best = bestView(navs, lat, lon);
      if (best.index < 0) {
        expect(png.pixels[p]).toBe(0);
        continue;
      }
      const px = latLonToPixel(navs[best.index]!, lat, lon)!;
      const img = images[best.index]!;
      expect(png.pixels[p]).toBe(img.codes[Math.round(px.row) * img.meta.nav.width + Math.round(px.col)]);
      checked++;
    }
    expect(checked).toBeGreaterThan(3000);
    // A stale address is refused rather than built.
    expect((await app.inject('/api/imagery/mosaic/000000000000000000000000.png')).statusCode).toBe(404);
  });

  it('reads tropical cloud tops colder than the ocean around them', async () => {
    const { repos } = await setup(['himawari-ir']);
    const { meta, codes } = readIrImage(repos.intel.rawBody(repos.intel.state('himawari-ir', 'latest')!.raw_sha256!)!.body);
    const temps = Array.from(codes)
      .filter((c) => c > 0)
      .map((c) => kelvinOfCode(c)!);
    temps.sort((a, b) => a - b);
    // The coldest tops of deep convection near 180 K; open ocean near 300 K.
    expect(temps[0]).toBeLessThan(195);
    expect(temps.at(-1)).toBeGreaterThan(295);
    expect(meta.earth.minK).toBeLessThan(meta.earth.meanK);
  });
});

describe('the cloud map layer', () => {
  it('lays the mosaic on the map with each satellite’s scan time and what blank means', async () => {
    const { app } = await setup();
    const l = (await app.inject('/api/map/layers/clouds')).json<ApiMapLayer>();
    expect(l.state).toBe('shown');
    expect(l.bases.map((b) => [b.sourceId, b.mode])).toEqual([
      ['goes-west-ir', 'sample'],
      ['goes-east-ir', 'sample'],
      ['meteosat-0-ir', 'sample'],
      ['meteosat-iodc-ir', 'sample'],
      ['himawari-ir', 'sample'],
    ]);
    expect(l.summary).toMatch(/^The newest infrared scan from 5 satellites, on one map: 9[34]% of the Earth’s surface seen within 80° of straight down\.$/);
    const img = l.image!;
    expect(img.parts.map((p) => [p.position, p.scanEnd])).toEqual([
      ['GOES-West', '2026-12-17T18:19:54.100Z'],
      ['GOES-East', '2026-12-17T18:19:53.300Z'],
      ['Meteosat 0°', '2026-12-17T22:12:27.348Z'],
      ['Meteosat 45.5° E', '2026-12-17T22:12:18.378Z'],
      ['Himawari', '2026-12-17T18:19:40.652Z'],
    ]);
    expect(img.coverage).toBeGreaterThan(0.93);
    expect(img.gap).toMatch(/polar regions stay blank/);
    // The same picture the imagery API names, and it is served.
    const o = (await app.inject('/api/imagery')).json<ApiImagery>();
    expect(img.url).toBe(o.mosaic!.url);
    expect((await app.inject(img.url)).statusCode).toBe(200);
    expect(l.notes.at(-1)).toBe(o.gap);
  });

  it('says plainly when no image is held', async () => {
    const { app } = await setup(['sentinel1-rfi']);
    const l = (await app.inject('/api/map/layers/clouds')).json<ApiMapLayer>();
    expect([l.state, l.image, l.summary]).toEqual(['not-held', null, 'No infrared image is held.']);
    expect(l.notes).toHaveLength(5);
  });
});

describe('what the map cannot show', () => {
  it('names the regions only Meteosat sees when it is not held', () => {
    expect(imageryGap(['goes-west-ir', 'goes-east-ir', 'himawari-ir'])).toMatch(/^Europe, Africa, the Middle East and Central Asia are seen within 80° of straight down only by Meteosat \(at 0° and at 45\.5° E\), and no scan from it is held\. It needs a free EUMETSAT account/);
    expect(imageryGap(['meteosat-0-ir'])).toMatch(/^The Middle East, Central Asia and the western Indian Ocean are seen .* only by Meteosat \(at 45\.5° E\)/);
    expect(imageryGap(['meteosat-0-ir', 'meteosat-iodc-ir'])).toMatch(/polar regions stay blank\.$/);
  });
});

describe('the mosaic builder', () => {
  it('leaves a grid blank where no image is given', () => {
    const r = buildMosaic([], { lon0: -179.5, lat0: 0, step: 1, width: 360, height: 1 });
    expect(r.coverage).toBe(0);
    expect(r.codes.every((c) => c === 0)).toBe(true);
  });
});

describe('raw store retention', () => {
  it('keeps the bodies of only the newest few runs of an endpoint, and their runs in the ledger', () => {
    const stores = memoryStores();
    open.push(stores);
    const { intel } = reposFor(stores);
    const run = (n: number) => {
      const sha = intel.storeRaw(Uint8Array.of(n), 'image/png', `2026-12-17T18:0${n}:00Z`);
      intel.recordRun({ sourceId: 'goes-east-ir', endpoint: 'latest', mode: 'live', startedAt: `2026-12-17T18:0${n}:00Z`, finishedAt: `2026-12-17T18:0${n}:01Z`, outcome: 'ok', httpStatus: 200, records: 1, rejected: 0, sourceTotal: null, dataTime: null, obtainedAt: `2026-12-17T18:0${n}:00Z`, rawSha256: sha, url: null, checks: [] });
      return sha;
    };
    const shas = [1, 2, 3, 4, 5].map(run);
    // The same bytes stored by another source stay: they are its record too.
    intel.recordRun({ sourceId: 'other', endpoint: 'x', mode: 'live', startedAt: '2026-12-17T18:00:00Z', finishedAt: '2026-12-17T18:00:01Z', outcome: 'ok', httpStatus: 200, records: 1, rejected: 0, sourceTotal: null, dataTime: null, obtainedAt: '2026-12-17T18:00:00Z', rawSha256: shas[0]!, url: null, checks: [] });
    expect(intel.pruneRaw('goes-east-ir', 'latest', 2)).toBe(2);
    expect(shas.map((s) => !!intel.rawBody(s))).toEqual([true, false, false, true, true]);
    expect(intel.runs('goes-east-ir').length).toBe(5);
    expect(intel.heldBodies('goes-east-ir', 'latest', 12).map((r) => r.raw_sha256)).toEqual([shas[4], shas[3], shas[0]]);
  });
});
