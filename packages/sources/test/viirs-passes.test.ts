/**
 * NOAA-20's passes over a place, from NASA's catalogue of the VIIRS fire
 * product: the real answer for Shahid Rajaee port on 25 and 26 April 2025
 * (samples/viirs-passes), checked against the hotspot times FIRMS gives
 * for the same days in the Bandar Abbas replay, an independent record.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { VIIRS_FIRE_COLLECTIONS, parsePasses, passesUrl, viirsPasses } from '../src/catalog/viirs-passes';

const SAMPLE = readFileSync(join(__dirname, '../samples/viirs-passes/passes-shahid-rajaee-20250425.json'), 'utf8');

describe('passes over a place', () => {
  const passes = parsePasses(JSON.parse(SAMPLE));

  it('lists each granule that held the place, oldest first, with its six minutes and footprint', () => {
    expect(passes.map((p) => [p.from, p.to, p.dayNight])).toEqual([
      ['2025-04-25T09:06:00.000Z', '2025-04-25T09:12:00.000Z', 'DAY'],
      ['2025-04-25T21:30:00.000Z', '2025-04-25T21:36:00.000Z', 'NIGHT'],
      ['2025-04-26T08:48:00.000Z', '2025-04-26T08:54:00.000Z', 'DAY'],
      ['2025-04-26T21:12:00.000Z', '2025-04-26T21:18:00.000Z', 'NIGHT'],
      ['2025-04-26T22:54:00.000Z', '2025-04-26T23:00:00.000Z', 'NIGHT'],
    ]);
    expect(passes[2]!.granule).toBe('VJ114IMG.A2025116.0848.002.2025116152323');
    for (const p of passes) {
      expect(p.footprint!.length).toBeGreaterThanOrEqual(4);
      expect(p.footprint!.every(([lat, lon]) => Math.abs(lat) <= 90 && Math.abs(lon) <= 180)).toBe(true);
    }
  });

  it('agrees with FIRMS: every NOAA-20 hotspot near the port on those days was scanned within one of these passes', () => {
    const rows = gunzipSync(readFileSync(join(__dirname, '../replays/bandar-abbas-2025/firms-near.csv.gz'))).toString('utf8').trim().split('\n').slice(1);
    const near = rows
      .map((r) => r.split(','))
      .filter((c) => (c[5] === '2025-04-25' || c[5] === '2025-04-26') && Math.hypot(Number(c[0]) - 27.12, (Number(c[1]) - 56.07) * Math.cos((27.12 * Math.PI) / 180)) < 0.25);
    expect(near.length).toBeGreaterThan(5);
    for (const c of near) {
      const t = Date.parse(`${c[5]}T${c[6]!.slice(0, 2)}:${c[6]!.slice(2)}:00Z`);
      expect(passes.some((p) => t >= Date.parse(p.from) && t <= Date.parse(p.to)), `${c[5]} ${c[6]}`).toBe(true);
    }
  });

  it('asks the catalogue about one point and one window, in the fire product’s own collection', () => {
    const u = new URL(passesUrl(VIIRS_FIRE_COLLECTIONS['NOAA-20'].archive, 27.12, 56.07, new Date('2025-04-25T00:00:00Z'), new Date('2025-04-27T00:00:00Z')));
    expect(u.host).toBe('cmr.earthdata.nasa.gov');
    expect(Object.fromEntries(u.searchParams)).toEqual({
      short_name: 'VJ114IMG',
      version: '002',
      point: '56.0700,27.1200',
      temporal: '2025-04-25T00:00:00.000Z,2025-04-27T00:00:00.000Z',
      sort_key: 'start_date',
      page_size: '200',
      page_num: '1',
    });
    expect(viirsPasses.endpoints[0]!.url).toBe(u.toString());
  });

  it('skips entries it cannot read, and refuses an answer without a list', () => {
    expect(parsePasses({ feed: { entry: [{ title: 'x', time_start: 'not a time', time_end: '2025-04-26T08:54:00Z' }, { title: 'y', time_start: '2025-04-26T08:48:00Z', time_end: '2025-04-26T08:54:00Z' }] } })).toEqual([
      { granule: 'y', from: '2025-04-26T08:48:00.000Z', to: '2025-04-26T08:54:00.000Z', footprint: null, dayNight: null },
    ]);
    expect(() => parsePasses({ errors: ['bad'] })).toThrow(/without a list of granules/);
  });
});
