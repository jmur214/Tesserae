/**
 * Radiation: BfS's day of readings reduced from rows built in its own CSV
 * columns (each row isolating one rule), the DWD rain file decoded and
 * placed, and the captured samples of both sources read through their
 * checks.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { checkOdlDay, liveOdlDays, newestOdlHour, odlDayNear, odlDayUrl, odlStationPage, reduceOdlCsv, type OdlDay, type OdlStation } from '../src/catalog/bfs-odl';
import { RAIN_CAP, RAIN_GRID, RAIN_UNKNOWN, checkRainDay, decodeRw, newestRainHour, radolanXY, rainDayNear, rainSquares, readRwHeader, rwFileName, type RainDay } from '../src/catalog/dwd-rain';

const SAMPLES = resolve(__dirname, '../samples');
const FILE = { url: 'https://example.invalid/odl.csv', bytes: 1, sha256: 'a'.repeat(64) };
const HEAD = 'FID,id,end_measure,value,network_id';
const csv = (rows: string[]) => [HEAD, ...rows].join('\n');

describe('a day of BfS readings', () => {
  it('puts each reading in the hour it ends, in UTC, from the CSV’s times without a zone', () => {
    const d = reduceOdlCsv('2026-12-10', csv(['f.1,DEZ0001,2026-12-10T01:00:00,0.091,Z', 'f.2,DEZ0001,2026-12-11T00:00:00,0.095,Z', 'f.3,DEZ0002,2026-12-10T13:00:00Z,0.120,Z']), FILE);
    checkOdlDay(d);
    expect(d.stations.DEZ0001![0]).toBe(0.091);
    expect(d.stations.DEZ0001![23]).toBe(0.095);
    expect(d.stations.DEZ0002![12]).toBe(0.12);
    expect(d.counts).toEqual({ rows: 3, values: 3, hours: 3, otherNetwork: 0, outsideDay: 0, unreadable: 0, repeated: 0 });
    expect(newestOdlHour(d)).toBe('2026-12-11T00:00:00.000Z');
  });

  it('leaves out other networks, hours outside the day, unreadable values and second values, and counts each', () => {
    const d = reduceOdlCsv(
      '2026-12-10',
      csv([
        'f.1,DEZ0001,2026-12-10T05:00:00,0.091,Z',
        'f.2,ATZ0001,2026-12-10T05:00:00,0.300,Z',
        'f.3,DEZ0003,2026-12-10T05:00:00,0.300,X',
        'f.4,DEZ0001,2026-12-10T00:00:00,0.090,Z',
        'f.5,DEZ0001,2026-12-11T01:00:00,0.090,Z',
        'f.6,DEZ0001,2026-12-10T05:30:00,0.090,Z',
        'f.7,DEZ0001,2026-12-10T06:00:00,,Z',
        'f.8,DEZ0001,2026-12-10T07:00:00,-0.1,Z',
        'f.9,DEZ0001,2026-12-10T08:00:00,99999,Z',
        'f.10,DEZ0001,2026-12-10T05:00:00,0.500,Z',
        '',
      ]),
      FILE,
    );
    checkOdlDay(d);
    expect(Object.keys(d.stations)).toEqual(['DEZ0001']);
    expect(d.stations.DEZ0001![4]).toBe(0.091);
    expect(d.counts).toEqual({ rows: 10, values: 1, hours: 1, otherNetwork: 2, outsideDay: 3, unreadable: 3, repeated: 1 });
  });

  it('refuses a CSV without the columns it needs', () => {
    expect(() => reduceOdlCsv('2026-12-10', 'FID,id,value\nf.1,DEZ0001,0.1', FILE)).toThrow(/end_measure/);
  });

  it('refuses a day whose counts do not add up, or that does not say what it was made from', () => {
    const d = reduceOdlCsv('2026-12-10', csv(['f.1,DEZ0001,2026-12-10T05:00:00,0.091,Z']), FILE);
    expect(() => checkOdlDay({ ...d, counts: { ...d.counts, values: 2 } })).toThrow(/counts/);
    expect(() => checkOdlDay({ ...d, file: { ...d.file, sha256: 'x' } })).toThrow(/made from/);
    expect(() => checkOdlDay({ ...d, stations: { DEZ0001: [0.1] } })).toThrow(/24 hours/);
  });

  it('asks BfS for its own stations only, in the hours of one UTC day', () => {
    const u = new URL(odlDayUrl('2026-12-10'));
    expect(u.host).toBe('www.imis.bfs.de');
    expect(u.searchParams.get('typeName')).toBe('opendata:odl_brutto_1h');
    const filter = u.searchParams.get('filter')!;
    expect(filter).toContain('<Literal>2026-12-10T01:00:00Z</Literal>');
    expect(filter).toContain('<Literal>2026-12-11T00:00:00Z</Literal>');
    expect(filter).toContain('<PropertyName>source</PropertyName><Literal>BfS</Literal>');
    expect(odlStationPage('010541031')).toBe('https://odlinfo.bfs.de/ODL/EN/topics/location-of-measuring-stations/map/_documents/Messstelle.html?id=010541031');
  });

  it('reads yesterday too in the first six hours of a day', () => {
    expect(liveOdlDays(new Date('2026-12-18T03:00:00Z'))).toEqual(['2026-12-17', '2026-12-18']);
    expect(liveOdlDays(new Date('2026-12-18T07:00:00Z'))).toEqual(['2026-12-18']);
  });
});

describe('the bundled BfS samples', () => {
  const live = JSON.parse(readFileSync(resolve(SAMPLES, 'bfs-odl/day.json'), 'utf8')) as { days: OdlDay[] };
  const stations = JSON.parse(gunzipSync(readFileSync(resolve(SAMPLES, 'bfs-odl/stations.json.gz'))).toString('utf8')) as { features: { properties: { id: string; kenn: string } }[] };

  it('hold a real day of every station’s readings that adds up', () => {
    const d = live.days[0]!;
    checkOdlDay(d);
    expect(Object.keys(d.stations).length).toBeGreaterThan(1500);
    expect(d.counts.values).toBe(d.counts.rows);
    // Natural levels in Germany: 0.05 to 0.25 µSv/h.
    const all = Object.values(d.stations).flatMap((s) => s.filter((v): v is number => v !== null));
    const sorted = all.sort((a, b) => a - b);
    expect(sorted[Math.floor(sorted.length * 0.01)]).toBeGreaterThan(0.04);
    expect(sorted[Math.floor(sorted.length * 0.99)]).toBeLessThan(0.25);
  });

  it('hold the stations with their keys', () => {
    expect(stations.features.length).toBeGreaterThan(1600);
    for (const f of stations.features.slice(0, 50)) {
      expect(f.properties.id).toMatch(/^DEZ\d{4}$/);
      expect(f.properties.kenn).toMatch(/^\d{9}$/);
    }
  });

  it('limit a day to one place for a replay, keeping the whole day’s counts', () => {
    const d = live.days[0]!;
    const near = [
      { id: 'DEZ0001', lat: 54.0, lon: 10.0 },
      { id: 'DEZ0005', lat: 48.0, lon: 11.0 },
    ] as OdlStation[];
    const kept = odlDayNear(d, near, { lat: 54.0, lon: 10.1, km: 20 });
    checkOdlDay(kept);
    expect(Object.keys(kept.stations)).toEqual(['DEZ0001']);
    expect(kept.region).toEqual({ lat: 54.0, lon: 10.1, km: 20, stations: Object.keys(d.stations).length, values: d.counts.values });
  });
});

describe('DWD’s hourly rain', () => {
  it('places the composite’s corners on its grid (DWD’s RADOLAN format description)', () => {
    const sw = radolanXY(46.9526, 3.5889);
    const ne = radolanXY(54.7405, 15.7208);
    expect(sw.x).toBeCloseTo(0, 1);
    expect(sw.y).toBeCloseTo(0, 1);
    expect(ne.x).toBeCloseTo(900, 1);
    expect(ne.y).toBeCloseTo(900, 1);
  });

  it('names the file of the hour ending at a time', () => {
    expect(rwFileName(new Date('2026-12-18T15:00:00Z'))).toBe('raa01-rw_10000-2612181500-dwd---bin.gz');
  });

  const zip = unzipSync(new Uint8Array(readFileSync(resolve(SAMPLES, 'dwd-rain/hour.zip'))));
  const [name, gz] = Object.entries(zip)[0]!;
  const raw = new Uint8Array(gunzipSync(gz));

  it('reads a real file’s header and refuses a broken one', () => {
    expect(name).toBe('raa01-rw_10000-2612181500-dwd---bin.gz');
    const h = readRwHeader(raw);
    expect(h).toMatchObject({ end: '2026-12-18T15:00:00.000Z', bytes: raw.length, minutes: 60 });
    expect(raw.length - h.headerBytes).toBe(900 * 900 * 2);
    expect(() => decodeRw(raw.subarray(0, raw.length - 2))).toThrow(/header says/);
    const other = raw.slice();
    other.set(new TextEncoder().encode('INT  15'), new TextDecoder('latin1').decode(raw.subarray(0, h.headerBytes)).indexOf('INT'));
    expect(() => readRwHeader(other)).toThrow(/minutes/);
  });

  it('keeps the most rain in each 5 km square, and a square with any cell of no data as unknown', () => {
    const d = decodeRw(raw);
    expect(d.squares.length).toBe(RAIN_GRID * RAIN_GRID);
    // The composite's corners lie outside the radars' reach: no data there.
    expect(d.squares[0]).toBe(RAIN_UNKNOWN);
    expect(d.squares[RAIN_GRID * RAIN_GRID - 1]).toBe(RAIN_UNKNOWN);
    expect(d.counts.noData).toBeGreaterThan(0);
    expect(d.squares.every((v) => v <= RAIN_CAP || v === RAIN_UNKNOWN)).toBe(true);
    // Germany's middle (Kassel) has data.
    const { x, y } = radolanXY(51.3, 9.5);
    expect(d.squares[Math.floor(y / 5) * RAIN_GRID + Math.floor(x / 5)]).not.toBe(RAIN_UNKNOWN);
  });

  const day = (JSON.parse(readFileSync(resolve(SAMPLES, 'dwd-rain/day.json'), 'utf8')) as { days: RainDay[] }).days[0]!;

  it('holds the same squares in the day as decoding the hour’s file again gives, and says which file it read', () => {
    checkRainDay(day);
    const f = day.files[14]!;
    expect(f.name).toBe(name);
    expect(f.bytes).toBe(gz.length);
    expect(f.sha256).toBe(createHash('sha256').update(gz).digest('hex'));
    expect(rainSquares(day, 14)).toEqual(decodeRw(raw).squares);
    expect(newestRainHour(day)).toBe('2026-12-18T15:00:00.000Z');
  });

  it('refuses a day whose hours and files do not match', () => {
    const files = [...day.files];
    files[0] = null;
    expect(() => checkRainDay({ ...day, files })).toThrow(/without a file|without squares/);
    expect(() => checkRainDay({ ...day, reduction: { ...day.reduction, version: 2 } as never })).toThrow(/version/);
  });

  it('limits a day to one place for a replay: squares beyond are unknown', () => {
    const near = rainDayNear(day, { lat: 51.3, lon: 9.5, km: 30 });
    checkRainDay(near);
    const sq = rainSquares(near, 14)!;
    const all = rainSquares(day, 14)!;
    const { x, y } = radolanXY(51.3, 9.5);
    const at = Math.floor(y / 5) * RAIN_GRID + Math.floor(x / 5);
    expect(sq[at]).toBe(all[at]);
    expect(sq[0]).toBe(RAIN_UNKNOWN);
    const kept = sq.filter((v) => v !== RAIN_UNKNOWN).length;
    // A circle of 30 km on the ground is 31.4 km on the grid at 51° N (true at 60° N): about 124 squares of 5 by 5.
    expect(kept).toBeGreaterThan(115);
    expect(kept).toBeLessThan(135);
  });
});
