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
  });

  it('refuses a reduction made by another rule, or one whose cells do not add up', () => {
    const good = JSON.parse(gunzipSync(readFileSync(resolve(SAMPLES, 'adsb-history/day.json.gz'))).toString()) as InterferenceDay;
    const enc = (d: unknown) => new TextEncoder().encode(JSON.stringify(d));
    const ctx = { obtainedAt: new Date(), lastModified: null };
    expect(() => adsbHistory.parse('day', enc({ ...good, rule: { ...good.rule, version: 0 } }), ctx)).toThrow(/rule 0/);
    expect(() => adsbHistory.parse('day', enc({ ...good, cells: [['8408997ffffffff', 2, 3], ...good.cells] }), ctx)).toThrow(/does not add up/);
    expect(() => adsbHistory.parse('day', enc({ ...good, cells: good.cells.slice(0, 100) }), ctx)).toThrow(/looks partial/);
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
