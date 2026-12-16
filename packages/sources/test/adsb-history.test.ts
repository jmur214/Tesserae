/**
 * The interference reduction on real trace files from adsb.lol's archive of
 * 15 December 2026 (byte-exact, ODbL; see fixtures/adsb-history/README.md),
 * on the bundled reduction of that day, and on a few constructed traces
 * that isolate one rule each. Expected values for the real files were
 * worked out separately, in Python, from the same bytes.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { latLngToCell } from 'h3-js';
import { describe, expect, it } from 'vitest';
import { DayReducer, INTERFERENCE_RULE, adsbHistory, newestDay, readTrace, type InterferenceDay, type TraceFile } from '../src/catalog/adsb-history';
import { TarReader } from '../src/framework/tar';

const FIXTURES = resolve(__dirname, 'fixtures/adsb-history');
const SAMPLES = resolve(__dirname, '../samples');
const trace = (icao: string) => readTrace(readFileSync(resolve(FIXTURES, `trace_full_${icao}.json`)));

describe('a day of traces reduced to cells', () => {
  it('counts a Finnair A350 as affected where it reported NACp 0 after good accuracy, near Helsinki and over eastern Poland', () => {
    const r = new DayReducer('2026-12-15');
    r.add(trace('461f55'));
    const day = r.result('test', []);
    expect(day.cells).toHaveLength(10);
    expect(day.cells.filter(([, , bad]) => bad > 0).map(([c]) => c)).toEqual(['8408997ffffffff', '84089bbffffffff', '841e2d5ffffffff']);
    expect(day.counts).toMatchObject({ aircraft: 1, aircraftUsed: 1, positions: 1232, accuracyReports: 308, used: 110 });
    expect(day.counts.excluded).toMatchObject({ ground: 96, stale: 3, noNacp: 99, relayed: 0 });
  });

  it('does not count a fleet that routinely reports NACp 7 (Skymark, Japan)', () => {
    const t = trace('868042');
    const nacp = t.trace.filter((p) => p[8] && typeof p[8] === 'object').map((p) => (p[8] as { nac_p?: number }).nac_p);
    // 521 of its 1,271 accuracy reports are NACp 7: a cut-off of 8 would colour every cell it flew through.
    expect([nacp.length, nacp.filter((v) => v === 7).length]).toEqual([1271, 521]);
    const r = new DayReducer('2026-12-15');
    r.add(t);
    const day = r.result('test', []);
    expect(day.cells).toHaveLength(95);
    expect(day.cells.every(([, n, bad]) => n === 1 && bad === 0)).toBe(true);
  });

  // Constructed traces, not real aircraft: each isolates one rule.
  const at = (s: number, nacp: number | null, type = 'adsb_icao', opts: { ground?: boolean; stale?: boolean; lat?: number } = {}) => [
    s,
    opts.lat ?? 59.9,
    24.8,
    opts.ground ? 'ground' : 30000,
    450,
    90,
    opts.stale ? 1 : 0,
    0,
    nacp === null ? null : { nac_p: nacp },
    type,
  ];
  const constructed = (points: unknown[][]): TraceFile => ({ icao: 'aaaaaa', timestamp: Date.parse('2026-12-15T00:00:00Z') / 1000, trace: points });

  it('counts poor accuracy only after a good report the same day', () => {
    const r = new DayReducer('2026-12-15');
    r.add(constructed([at(10, 0), at(20, 0)]));
    r.add(constructed([at(10, 9), at(20, 0)]));
    expect(r.result('test', []).cells).toEqual([[latLngToCell(59.9, 24.8, 4), 2, 1]]);
  });

  it('leaves out relayed, radar, multilateration, ground, stale and out-of-day positions, and counts each', () => {
    const r = new DayReducer('2026-12-15');
    r.add(
      constructed([
        at(10, 9),
        at(20, 0, 'adsr_icao'),
        at(30, 0, 'tisb_trackfile'),
        at(40, 0, 'mlat'),
        at(50, 0, 'adsb_icao', { ground: true }),
        at(60, 0, 'adsb_icao', { stale: true }),
        at(86_400 + 5, 0),
        at(70, null),
      ]),
    );
    const day = r.result('test', []);
    expect(day.cells).toEqual([[latLngToCell(59.9, 24.8, 4), 1, 0]]);
    expect(day.counts.excluded).toEqual({ relayed: 1, radar: 1, multilateration: 1, other: 0, ground: 1, stale: 1, noNacp: 0, outsideDay: 1 });
    // A position with no details object carries no accuracy report at all.
    expect(day.counts.accuracyReports).toBe(7);
  });
});

describe('spoofing, from movement', () => {
  // Constructed traces, not real aircraft: each isolates one part of the rule.
  const fix = (s: number, lat: number, lon: number, alt: number | 'ground' = 35_000, opts: { stale?: boolean; type?: string } = {}) => [s, lat, lon, alt, 450, 90, opts.stale ? 1 : 0, 0, null, opts.type ?? 'adsb_icao'];
  const day0 = Date.parse('2026-12-15T00:00:00Z') / 1000;
  const aircraft = (icao: string, points: unknown[][], start = 3600): TraceFile => ({ icao, timestamp: day0 + start, trace: points });
  /** Every 10 s from `from` to `to` seconds, at one place, or moving east at `speed` m/s along 31.7° N. */
  const still = (from: number, to: number, lat: number, lon: number, alt: number | 'ground' = 35_000, speed = 0) => {
    const out: unknown[][] = [];
    for (let s = from; s <= to; s += 10) out.push(fix(s, lat, lon + (speed * (s - from)) / (111_320 * Math.cos((lat * Math.PI) / 180)), alt));
    return out;
  };
  const cruise = (from: number, to: number, lat: number, lon: number) => still(from, to, lat, lon, 35_000, 230);

  it('finds a place where two aircraft at cruise height stood at one point, with the one that jumped there', () => {
    const r = new DayReducer('2026-12-15');
    // Flies normally over Iraq, then reports a point 700 km away 10 s later and stays there.
    r.add(aircraft('aaaaa1', [...cruise(0, 600, 33.3, 43.0), ...still(610, 1200, 31.717, 35.999)]));
    r.add(aircraft('aaaaa2', still(0, 480, 31.718, 36.0, 30_000)));
    // Alone at another point: a stretch, but no place.
    r.add(aircraft('aaaaa3', still(0, 600, 10, 10)));
    const sp = r.result('test', []).spoofing;
    expect(sp).toMatchObject({ jumps: 1, aircraftJumped: 1, stretches: 3, stretchesInPlaces: 2 });
    expect(sp.places).toHaveLength(1);
    expect(sp.places[0]).toMatchObject({ aircraft: 2, stretches: 2, lowestFt: 30_000, highestFt: 35_000, slowest: 0, fastest: 0, jumpedIn: 1, jumpedOut: 0, from: '2026-12-15T01:00:00.000Z', to: '2026-12-15T01:20:00.000Z' });
    // Between the two points, rounded to 100 m; and the real position before the jump, rounded to 0.1°.
    expect([sp.places[0]!.lat, sp.places[0]!.lon]).toEqual([31.718, 36]);
    expect(sp.places[0]!.cameFrom).toHaveLength(1);
    expect(sp.places[0]!.cameFrom[0]![0]).toBe(33.3);
  });

  it('needs cruise height, a slow position, five minutes and no long gap', () => {
    const r = new DayReducer('2026-12-15');
    // Below 20,000 ft: helicopters and balloons hover there.
    r.add(aircraft('bbbbb1', still(0, 600, 40, 20, 15_000)));
    r.add(aircraft('bbbbb2', still(0, 600, 40, 20, 15_000)));
    // Moving at 50 m/s, as a turboprop into a strong headwind can.
    r.add(aircraft('bbbbb3', still(0, 600, 41, 20, 25_000, 50)));
    r.add(aircraft('bbbbb4', still(0, 600, 41, 20, 25_000, 50)));
    // Four minutes only.
    r.add(aircraft('bbbbb5', still(0, 240, 42, 20)));
    r.add(aircraft('bbbbb6', still(0, 240, 42, 20)));
    // Five minutes, but with a three-minute gap in the middle.
    r.add(aircraft('bbbbb7', [...still(0, 120, 43, 20), ...still(300, 420, 43, 20)]));
    // On the ground, stale, or relayed by a ground station: not the aircraft's own airborne position.
    r.add(aircraft('bbbbb8', still(0, 600, 44, 20, 'ground')));
    r.add(aircraft('bbbbb9', still(0, 600, 44, 20).map((p) => fix(p[0] as number, 44, 20, 35_000, { type: 'adsr_icao' }))));
    expect(r.result('test', []).spoofing).toMatchObject({ stretches: 0, places: [] });
  });

  it('counts a move no aircraft can fly, but not a short one, nor one across a long gap', () => {
    const r = new DayReducer('2026-12-15');
    // 700 km in 10 s.
    r.add(aircraft('ccccc1', [fix(0, 33.3, 43.0), fix(10, 31.7, 36.0)]));
    // 9 km in a second: faster than 650 m/s but under 10 km, within the noise of a bad fix.
    r.add(aircraft('ccccc2', [fix(0, 33.3, 43.0), fix(1, 33.3, 43.097)]));
    // 1,000 km after 40 minutes unheard: possible to cover? No, but too long a gap to call it a jump.
    r.add(aircraft('ccccc3', [fix(0, 33.3, 43.0), fix(2400, 33.3, 53.7)]));
    // 300 km in 25 minutes: 200 m/s, an airliner.
    r.add(aircraft('ccccc4', [fix(0, 33.3, 43.0), fix(1500, 33.3, 46.2)]));
    expect(r.result('test', []).spoofing).toMatchObject({ jumps: 1, aircraftJumped: 1 });
  });

  it('finds Amman from two real airliners that reported standing there at cruise height after a jump from the eastern Mediterranean', () => {
    const r = new DayReducer('2026-12-15');
    r.add(trace('06a2fe'));
    r.add(trace('3c4582'));
    const sp = r.result('test', []).spoofing;
    expect(sp).toMatchObject({ jumps: 5, aircraftJumped: 2, stretches: 3, stretchesInPlaces: 2 });
    expect(sp.places).toEqual([
      {
        lat: 31.717,
        lon: 35.999,
        aircraft: 2,
        stretches: 2,
        from: '2026-12-15T11:40:15.000Z',
        to: '2026-12-15T11:57:22.000Z',
        lowestFt: 32_000,
        highestFt: 39_000,
        slowest: 0,
        fastest: 0.2,
        spreadKm: 0,
        jumpedIn: 2,
        jumpedOut: 0,
        cameFrom: [
          [35.1, 35.9],
          [36.1, 33.7],
        ],
      },
    ]);
  });
});

describe('the archive', () => {
  it('picks the newest day from the preferred list, skipping multilateration-only releases', () => {
    const base = 'https://github.com/adsblol/globe_history_2026/releases/download';
    const list = [
      `${base}/v2026.12.14-planes-readsb-staging-0/v2026.12.14-planes-readsb-staging-0.tar.aa,${base}/v2026.12.14-planes-readsb-staging-0/v2026.12.14-planes-readsb-staging-0.tar.ab`,
      `${base}/v2026.12.16-planes-readsb-mlatonly-0/v2026.12.16-planes-readsb-mlatonly-0.tar`,
      `${base}/v2026.12.15-planes-readsb-prod-0/v2026.12.15-planes-readsb-prod-0.tar.aa,${base}/v2026.12.15-planes-readsb-prod-0/v2026.12.15-planes-readsb-prod-0.tar.ab`,
      // A part from another release is not trusted.
      `${base}/v2026.12.17-planes-readsb-prod-0/v2026.12.17-planes-readsb-prod-0.tar.aa,${base}/v2026.12.16-planes-readsb-prod-0/x.tar.ab`,
    ].join('\n');
    expect(newestDay(list)).toEqual({
      day: '2026-12-15',
      release: 'v2026.12.15-planes-readsb-prod-0',
      parts: [`${base}/v2026.12.15-planes-readsb-prod-0/v2026.12.15-planes-readsb-prod-0.tar.aa`, `${base}/v2026.12.15-planes-readsb-prod-0/v2026.12.15-planes-readsb-prod-0.tar.ab`],
    });
    expect(newestDay('')).toBeNull();
  });

  it('reads the bundled reduction of 15 December 2026, with the hashes of the parts it came from', () => {
    const body = readFileSync(resolve(SAMPLES, 'adsb-history/day.json.gz'));
    const { records } = adsbHistory.parse('day', gunzipSync(body), { obtainedAt: new Date(), lastModified: null });
    const d = records[0]!;
    expect([d.day, d.release, d.cells.length]).toEqual(['2026-12-15', 'v2026.12.15-planes-readsb-prod-0', 31_460]);
    expect(d.parts.map((p) => [p.bytes, p.sha256.slice(0, 12)])).toEqual([
      [2_000_000_000, 'ef0434864e6f'],
      [1_419_738_624, '17a75aeb0725'],
    ]);
    expect(d.counts).toMatchObject({ aircraft: 64_426, aircraftUsed: 50_640, used: 19_587_673 });
    expect(d.cells.reduce((n, c) => n + c[2], 0)).toBe(14_602);
    expect(d.rule).toEqual(INTERFERENCE_RULE);
    // Worked out separately in Python from the same archive.
    expect(d.spoofing).toMatchObject({ jumps: 964, aircraftJumped: 343, stretches: 76, stretchesInPlaces: 53 });
    expect(d.spoofing.places.map((p) => [p.aircraft, p.lat, p.lon, p.jumpedIn])).toEqual([
      [10, 55.974, 37.414, 0],
      [9, 24.777, 51.976, 8],
      [8, 31.717, 35.999, 5],
      [5, 14.633, 97.902, 2],
      [5, 48.986, 24.526, 2],
      [4, 19.886, 95.977, 1],
      [4, 20.952, 95.751, 3],
      [2, 55.276, 34.458, 0],
      [2, 25.133, 52.892, 0],
      [2, 59.885, 30.54, 0],
      [2, 32.516, 74.8, 0],
    ]);
  });

  it('refuses a reduction made by another rule, or one whose cells do not add up', () => {
    const good = JSON.parse(gunzipSync(readFileSync(resolve(SAMPLES, 'adsb-history/day.json.gz'))).toString()) as InterferenceDay;
    const enc = (d: unknown) => new TextEncoder().encode(JSON.stringify(d));
    const ctx = { obtainedAt: new Date(), lastModified: null };
    expect(() => adsbHistory.parse('day', enc({ ...good, rule: { ...good.rule, version: 0 } }), ctx)).toThrow(/rule 0/);
    expect(() => adsbHistory.parse('day', enc({ ...good, cells: [['8408997ffffffff', 2, 3], ...good.cells] }), ctx)).toThrow(/does not add up/);
    expect(() => adsbHistory.parse('day', enc({ ...good, cells: good.cells.slice(0, 100) }), ctx)).toThrow(/looks partial/);
    const [first, ...rest] = good.spoofing.places;
    expect(() => adsbHistory.parse('day', enc({ ...good, spoofing: { ...good.spoofing, places: [{ ...first, aircraft: 1, stretches: 1 }, ...rest] } }), ctx)).toThrow(/spoofing place does not add up/);
    // The Gulf place: eight aircraft jumped in, so eight positions before the jump.
    expect(() => adsbHistory.parse('day', enc({ ...good, spoofing: { ...good.spoofing, places: [first, { ...rest[0], cameFrom: [] }, ...rest.slice(1)] } }), ctx)).toThrow(/spoofing place does not add up/);
    expect(() => adsbHistory.parse('day', enc({ ...good, spoofing: undefined }), ctx)).toThrow(/no spoofing reduction/);
  });
});

describe('the tar reader', () => {
  /** A minimal ustar writer, for tests only. */
  function header(name: string, size: number, type = '0'): Uint8Array {
    const h = new Uint8Array(512);
    const put = (s: string, at: number) => h.set(new TextEncoder().encode(s), at);
    put(name.slice(0, 100), 0);
    put('0000644\0', 100);
    put(size.toString(8).padStart(11, '0') + '\0', 124);
    put('        ', 148);
    put(type, 156);
    put('ustar\0', 257);
    put('00', 263);
    const sum = h.reduce((a, b) => a + b, 0);
    put(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    return h;
  }
  const pad = (n: number) => new Uint8Array((512 - (n % 512)) % 512);
  function tar(files: [string, Uint8Array, string?][]): Uint8Array {
    const parts: Uint8Array[] = [];
    for (const [name, body, type] of files) parts.push(header(name, body.length, type), body, pad(body.length));
    parts.push(new Uint8Array(1024));
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  }
  const bytes = (s: string) => new TextEncoder().encode(s);
  const longName = `./traces/aa/${'x'.repeat(120)}/trace_full_aabbcc.json`;
  const archive = tar([
    ['./heatmap/00.bin.ttf', bytes('h'.repeat(3000))],
    ['./traces/55/trace_full_461f55.json', bytes('{"a":1}')],
    ['././@LongLink', bytes(`${longName}\0`), 'L'],
    ['./traces/aa/trace_full_short', bytes('{"b":2}')],
  ]);

  it('hands over wanted files whole, across arbitrary chunk and part boundaries, and skips the rest', () => {
    for (const size of [1, 7, 511, 512, 513, 4096, archive.length]) {
      const got: [string, string][] = [];
      const t = new TarReader(
        (e) => e.name.includes('/traces/'),
        (e, b) => got.push([e.name, new TextDecoder().decode(b)]),
      );
      for (let i = 0; i < archive.length; i += size) t.push(archive.subarray(i, i + size));
      t.finish();
      expect(t.done, `chunks of ${size}`).toBe(true);
      expect(got).toEqual([
        ['./traces/55/trace_full_461f55.json', '{"a":1}'],
        [longName, '{"b":2}'],
      ]);
      expect(t.entries).toBe(3);
    }
  });

  it('says so when the archive stops mid-file or a header is damaged', () => {
    const cut = new TarReader(() => true, () => {});
    cut.push(archive.subarray(0, 2000));
    expect(() => cut.finish()).toThrow(/ends in the middle/);
    const bad = archive.slice();
    bad[10] = 0x41;
    expect(() => new TarReader(() => true, () => {}).push(bad)).toThrow(/checksum/);
  });
});
