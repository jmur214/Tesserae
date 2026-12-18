/**
 * Ships: the zip read as it arrives, the Danish day reduced from rows built
 * in the archive's own columns (each row isolating one rule), the captured
 * samples of both sources read through their parsers, and who is kept by
 * identity.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { aisDenmark, checkShipDay, dayKey, newestListedDay, shipDayNear, ShipDayReducer, type ShipDay } from '../src/catalog/ais-denmark';
import { aisFinland, readShipsNow } from '../src/catalog/ais-finland';
import { SHIP_RULE, groupOfCode, groupOfWords, keptByIdentity, knots } from '../src/catalog/ships';
import { LineSplitter, csvFields, readZipEntry } from '../src/framework/zipstream';

const SAMPLES = resolve(__dirname, '../samples');
const HEADER = '# Timestamp,Type of mobile,MMSI,Latitude,Longitude,Navigational status,ROT,SOG,COG,Heading,IMO,Callsign,Name,Ship type,Cargo type,Width,Length,Type of position fixing device,Draught,Destination,ETA,Data source type,A,B,C,D';
const FILE = { url: 'https://example.invalid/aisdk-2026-12-15.zip', bytes: 1, sha256: 'a'.repeat(64), lastModified: null, entry: 'aisdk-2026-12-15.csv' };

/** One row in the archive's columns, at minutes after midnight on 15 December 2026. */
function row(min: number, o: { mobile?: string; mmsi: string; lat: number; lon: number; nav?: string; sog?: number | ''; imo?: string; name?: string; type?: string; length?: number; dest?: string }): string {
  const t = new Date(Date.UTC(2026, 11, 15, 0, 0, 0) + min * 60_000);
  const p = (v: number) => String(v).padStart(2, '0');
  const ts = `${p(t.getUTCDate())}/${p(t.getUTCMonth() + 1)}/${t.getUTCFullYear()} ${p(t.getUTCHours())}:${p(t.getUTCMinutes())}:${p(t.getUTCSeconds())}`;
  const name = o.name && o.name.includes(',') ? `"${o.name}"` : (o.name ?? '');
  return [ts, o.mobile ?? 'Class A', o.mmsi, o.lat.toFixed(6), o.lon.toFixed(6), o.nav ?? 'Under way using engine', '0.0', o.sog ?? 0, '180.0', '180', o.imo ?? 'Unknown', 'Unknown', name, o.type ?? 'Undefined', '', '', o.length ?? '', 'GPS', '', o.dest ?? 'Unknown', '', 'AIS', '', '', '', ''].join(',');
}

function reduce(lines: string[]): ShipDay {
  const r = new ShipDayReducer('2026-12-15');
  r.add(HEADER);
  for (const l of lines) r.add(l);
  return r.result(FILE);
}

/** A run of rows every `step` minutes from `from` to `to`, all else the same. */
const run = (from: number, to: number, step: number, o: Parameters<typeof row>[1]) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, k) => row(from + k * step, o));

const TANKER = { mmsi: '273000001', imo: '9358010', name: 'TEST TANKER', type: 'Tanker', length: 228 };

describe('reading a zip as it arrives', () => {
  const textBody = Array.from({ length: 5000 }, (_, k) => `line ${k},with,"a, quoted ""field"""`).join('\r\n');
  const archive = zipSync({ 'day.csv': new TextEncoder().encode(textBody) }, { level: 6 });
  async function* pieces(b: Uint8Array, size: number) {
    for (let i = 0; i < b.length; i += size) yield b.subarray(i, i + size);
  }

  it('gives the first entry’s text whole, in any split, and counts every byte', async () => {
    for (const size of [7, 1000, archive.length]) {
      const lines: string[] = [];
      const split = new LineSplitter((l) => lines.push(l));
      let hashed = 0;
      const got = await readZipEntry(
        pieces(archive, size),
        (t) => split.push(t),
        (c) => (hashed += c.length),
      );
      split.finish();
      expect(got).toEqual({ name: 'day.csv', bytes: archive.length });
      expect(hashed).toBe(archive.length);
      expect(lines).toHaveLength(5000);
      expect(lines[4999]).toBe('line 4999,with,"a, quoted ""field"""');
    }
  });

  it('refuses what is not a deflated zip', async () => {
    await expect(readZipEntry(pieces(new TextEncoder().encode('not a zip at all, just some text here'), 8), () => {})).rejects.toThrow(/not a zip/);
    const stored = zipSync({ 'a.csv': new TextEncoder().encode('x'.repeat(100)) }, { level: 0 });
    await expect(readZipEntry(pieces(stored, 50), () => {})).rejects.toThrow(/not deflated/);
  });

  it('splits a line at commas, keeping a quoted field whole', () => {
    expect(csvFields('a,"b, c",,"say ""hi""",d')).toEqual(['a', 'b, c', '', 'say "hi"', 'd']);
    expect(csvFields('a,b,')).toEqual(['a', 'b', '']);
    expect(csvFields('"x"')).toEqual(['x']);
  });
});

describe('a Danish day, reduced', () => {
  it('keeps a merchant ship by IMO number, with a position each hour and the last, and its stop', () => {
    const d = reduce([...run(0, 120, 1, { ...TANKER, lat: 56.0, lon: 11.0, sog: 12 }), ...run(121, 300, 1, { ...TANKER, lat: 56.45, lon: 11.7, sog: 0.2, nav: 'At anchor' })]);
    expect(d.ships).toHaveLength(1);
    const s = d.ships[0]!;
    expect([s.imo, s.mmsi, s.name, s.group, s.lengthM]).toEqual(['9358010', '273000001', 'TEST TANKER', 'tanker', 228]);
    expect(s.track.map((p) => p[0])).toEqual([0, 3600, 7200, 10800, 14400, 18000]);
    expect(s.track[0]).toEqual([0, 56, 11, 12]);
    expect(d.stops).toEqual([{ imo: '9358010', group: 'tanker', from: s.first + 121 * 60, to: s.first + 300 * 60, lat: 56.45, lon: 11.7, nav: 1 }]);
    expect(d.counts).toMatchObject({ rows: 301, classA: 301, shipsA: 1, kept: 1, notKept: 0 });
    checkShipDay(d);
  });

  it('splits a stop at a gap over half an hour, and keeps none shorter than half an hour', () => {
    const d = reduce([...run(0, 40, 1, { ...TANKER, lat: 56, lon: 11, sog: 0 }), ...run(80, 100, 1, { ...TANKER, lat: 56, lon: 11, sog: 0 })]);
    expect(d.stops.map((s) => (s.to - s.from) / 60)).toEqual([40]);
  });

  it('never keeps a fishing vessel, a pleasure craft or a ship with no valid IMO number by identity, and places their stops to 0.01°', () => {
    const d = reduce([
      ...run(0, 60, 1, { mmsi: '219000002', imo: '9000000', name: 'A TRAWLER', type: 'Fishing', lat: 56.123456, lon: 11.987654, sog: 0 }),
      ...run(0, 60, 1, { mmsi: '219000003', imo: '1234568', name: 'BAD NUMBER', type: 'Cargo', lat: 55.5, lon: 10.5, sog: 0 }),
      ...run(0, 60, 1, { mmsi: '219000004', imo: '9224984', name: 'A YACHT', type: 'Pleasure', lat: 55.6, lon: 10.6, sog: 10 }),
    ]);
    expect(d.ships).toEqual([]);
    expect(d.counts).toMatchObject({ kept: 0, notKept: 3 });
    expect(d.stops.map((s) => [s.imo, s.group, s.lat, s.lon])).toEqual([
      [null, 'cargo', 55.5, 10.5],
      [null, 'fishing', 56.12, 11.99],
    ]);
    checkShipDay(d);
    expect(() => checkShipDay({ ...d, stops: [{ ...d.stops[0]!, lat: 56.123 }] })).toThrow(/more finely/);
  });

  it('counts small craft, base stations and rows it cannot place, and keeps none of them', () => {
    const d = reduce([
      row(0, { mobile: 'Class B', mmsi: '219000005', lat: 55.7, lon: 12.6, imo: '9358010', type: 'Cargo' }),
      row(0, { mobile: 'Base Station', mmsi: '2194006', lat: 55.5, lon: 5.0 }),
      row(1, { ...TANKER, lat: 91, lon: 181 }),
    ]);
    expect(d.counts).toMatchObject({ rows: 3, classA: 1, classB: 1, other: 1, unplaced: 1, shipsA: 0, shipsB: 1 });
    expect(d.ships).toEqual([]);
    expect(d.cells).toHaveLength(1);
  });

  it('marks where ships reported being moored, in 0.02° cells', () => {
    const d = reduce(run(0, 10, 1, { ...TANKER, lat: 55.7, lon: 12.6, nav: 'Moored', sog: 0 }));
    expect(d.moored).toEqual([[Math.round(55.7 / SHIP_RULE.mooredCellDeg), Math.round(12.6 / SHIP_RULE.mooredCellDeg)]]);
  });

  it('limits a day to one place for a replay, keeping the whole day’s counts', () => {
    const d = reduce([...run(0, 60, 1, { ...TANKER, lat: 56.45, lon: 11.7, sog: 0 }), ...run(0, 60, 1, { mmsi: '273000009', imo: '9224984', type: 'Cargo', lat: 54.8, lon: 13.2, sog: 0 })]);
    const near = shipDayNear(d, { lat: 56.4, lon: 11.65, km: 20 });
    expect(near.ships.map((s) => s.imo)).toEqual(['9358010']);
    expect(near.stops.map((s) => s.imo)).toEqual(['9358010']);
    expect(near.counts).toEqual(d.counts);
    expect(near.region).toEqual({ lat: 56.4, lon: 11.65, km: 20 });
    checkShipDay(near);
  });

  it('refuses a header without the columns it reads', () => {
    const r = new ShipDayReducer('2026-12-15');
    expect(() => r.add('# Timestamp,MMSI,Latitude')).toThrow(/no column/);
  });

  it('finds a day’s file by its key, and the newest day a listing names', () => {
    expect(dayKey('2024-11-19')).toBe('2024/aisdk-2024-11-19.zip');
    expect(dayKey('2025-02-27')).toBe('aisdk-2025-02-27.zip');
    const xml = (keys: [string, number][]) => `<ListBucketResult>${keys.map(([k, n]) => `<Contents><Key>${k}</Key><Size>${n}</Size></Contents>`).join('')}</ListBucketResult>`;
    expect(newestListedDay([xml([['aisdk-2026-12-14.zip', 600], ['aisdk-2026-12-15.zip', 610]]), xml([['aisdk-2026-11-30.zip', 5]])])).toEqual({ day: '2026-12-15', key: 'aisdk-2026-12-15.zip', bytes: 610 });
    expect(newestListedDay([xml([['aisdk-2026-12-16.zip', 0]])])).toBeNull();
  });
});

describe('the captured samples', () => {
  it('reads the Danish day: millions of reports, merchant ships kept by IMO number, stops judged later', () => {
    const body = gunzipSync(readFileSync(resolve(SAMPLES, 'ais-denmark/day.json.gz')));
    const { records, dataTime } = aisDenmark.parse('day', body, { obtainedAt: new Date(), lastModified: null });
    const d = records[0]!;
    expect(dataTime).toBe(`${d.day}T00:00:00.000Z`);
    expect(d.counts.rows).toBeGreaterThan(10_000_000);
    expect(d.counts.kept + d.counts.notKept).toBe(d.counts.shipsA);
    expect(d.ships).toHaveLength(d.counts.kept);
    for (const s of d.ships) expect(keptByIdentity(s.imo, s.group)).toBe(true);
    expect(d.stops.length).toBeGreaterThan(1000);
    expect(d.file.url).toMatch(/^https:\/\/s3\.eu-central-1\.amazonaws\.com\/aisdata\.ais\.dk\/aisdk-\d{4}-\d{2}-\d{2}\.zip$/);
  });

  it('reads the Finnish list: only ships kept by a valid IMO number are bundled', () => {
    const body = readFileSync(resolve(SAMPLES, 'ais-finland/now.zip'));
    const { records, dataTime } = aisFinland.parse('now', body, { obtainedAt: new Date(), lastModified: null });
    const snap = records[0]!;
    expect(dataTime).toBe(snap.updated);
    expect(snap.ships.length).toBeGreaterThan(300);
    expect(snap.counts.notKept).toBe(0);
    for (const s of snap.ships) expect(keptByIdentity(s.imo, s.group)).toBe(true);
    expect(snap.cells.length).toBeGreaterThan(20);
  });
});

describe('the Finnish list, row by row', () => {
  const feature = (mmsi: number, o: Record<string, unknown> = {}) => ({ mmsi, type: 'Feature', geometry: { type: 'Point', coordinates: [24.9, 60.1] }, properties: { mmsi, sog: 10.5, cog: 90, navStat: 0, heading: 91, timestampExternal: Date.parse('2026-12-18T01:49:00Z'), ...o } });
  const vessel = (mmsi: number, imo: number, shipType: number, name = 'SHIP') => ({ mmsi, imo, shipType, name, destination: 'PRIMORSK', draught: 112, callSign: 'X' });
  const locations = (fs: unknown[]) => JSON.stringify({ type: 'FeatureCollection', dataUpdatedTime: '2026-12-18T01:50:00Z', features: fs });

  it('keeps a tanker by its IMO number; counts a fishing vessel, a bad number and a ship with no details', () => {
    const snap = readShipsNow(
      locations([feature(1), feature(2), feature(3), feature(4), feature(5, { sog: 102.3 })]),
      JSON.stringify([vessel(1, 9332810, 80), vessel(2, 9224984, 30), vessel(3, 1234568, 70), vessel(5, 9147447, 70)]),
    );
    expect(snap.ships.map((s) => [s.imo, s.group, s.knots, s.draughtM])).toEqual([
      ['9147447', 'cargo', null, 11.2],
      ['9332810', 'tanker', 10.5, 11.2],
    ]);
    expect(snap.counts).toEqual({ heard: 5, kept: 2, notKept: 2, noDetails: 1, unplaced: 0 });
  });

  it('reads AIS type numbers, the archive’s words, and the speed that means none', () => {
    expect([groupOfCode(84), groupOfCode(70), groupOfCode(60), groupOfCode(30), groupOfCode(37), groupOfCode(36), groupOfCode(35), groupOfCode(null)]).toEqual(['tanker', 'cargo', 'passenger', 'fishing', 'pleasure', 'sailing', 'military', 'unknown']);
    expect([groupOfWords('Tanker'), groupOfWords('Cargo'), groupOfWords('Fishing'), groupOfWords('Pleasure'), groupOfWords('Undefined')]).toEqual(['tanker', 'cargo', 'fishing', 'pleasure', 'unknown']);
    expect([knots(102.3), knots(102.2), knots(0), knots(14.5), knots(102.1)]).toEqual([null, null, 0, 14.5, 102.1]);
  });
});
