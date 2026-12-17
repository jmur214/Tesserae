/**
 * Military-flagged aircraft: the live list read from the captured sample and
 * from constructed rows that isolate one rule each, the state of registry
 * read from an address's ICAO block, and the archive day's military
 * reduction on constructed traces.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { latLngToCell } from 'h3-js';
import { describe, expect, it } from 'vitest';
import { DayReducer, MILITARY_RULE, checkMilitary, militaryNear, type MilitaryDay, type TraceFile } from '../src/catalog/adsb-history';
import { MIL_EVERY_SECONDS, adsbMil, readMilList } from '../src/catalog/adsb-mil';
import { ICAO_BLOCKS, stateOfAddress } from '../src/catalog/icao-blocks';

const SAMPLES = resolve(__dirname, '../samples');
const list = (ac: Record<string, unknown>[]) => JSON.stringify({ now: Date.parse('2026-12-17T15:00:00Z'), msg: 'No error', total: ac.length, ac });
const row = (hex: string, extra: Record<string, unknown> = {}) => ({ hex, dbFlags: 1, type: 'adsb_icao', lat: 50, lon: 8, seen_pos: 1.5, alt_baro: 24_000, gs: 300, track: 90, ...extra });

describe('the live list', () => {
  it('reads the captured list: every row flagged military, about a quarter without a position heard in the last minute', () => {
    const body = readFileSync(resolve(SAMPLES, 'adsb-mil/now.json'));
    const { records, dataTime } = adsbMil.parse('now', body, { obtainedAt: new Date(), lastModified: null });
    const snap = records[0]!;
    expect(dataTime).toBe(snap.now);
    expect(snap.counts.listed).toBe(snap.aircraft.length + snap.counts.privacy);
    expect(snap.counts.listed).toBeGreaterThanOrEqual(20);
    expect(snap.aircraft.map((a) => a.hex)).toEqual([...snap.aircraft.map((a) => a.hex)].sort());
    const placed = snap.aircraft.filter((a) => a.lat !== null);
    expect(placed.length + snap.counts.unplaced).toBe(snap.aircraft.length);
    for (const a of placed) expect(a.positionAge).toBeLessThanOrEqual(MIL_EVERY_SECONDS);
    // The callsign is kept as broadcast, trimmed; the address is what identifies.
    for (const a of snap.aircraft) expect(a.callsign === null || a.callsign === a.callsign.trim()).toBe(true);
  });

  it('leaves out an aircraft whose owner asked not to be tracked, even when flagged military, and counts it', () => {
    const snap = readMilList(list([row('ae0001'), row('ae0002', { dbFlags: 1 | 8 }), row('ae0003', { dbFlags: 1 | 4 })]));
    expect(snap.aircraft.map((a) => a.hex)).toEqual(['ae0001']);
    expect(snap.counts).toEqual({ listed: 3, privacy: 2, unplaced: 0 });
  });

  it('refuses a row not flagged military, or with no ICAO address', () => {
    expect(() => readMilList(list([row('ae0001'), row('a00001', { dbFlags: 0 })]))).toThrow(/not a flagged aircraft/);
    expect(() => readMilList(list([row('~2a0001')]))).toThrow(/not a flagged aircraft/);
    expect(() => readMilList(JSON.stringify({ msg: 'rate limited' }))).toThrow(/rate limited/);
  });

  it('places an older position from lastPosition with its age while under half an hour old, and counts the rest as unplaced', () => {
    const snap = readMilList(
      list([
        row('ae0001', { lat: undefined, lon: undefined, seen_pos: undefined, lastPosition: { lat: 31.17, lon: -85.74, seen_pos: 620 } }),
        row('ae0002', { lat: undefined, lon: undefined, seen_pos: undefined, lastPosition: { lat: 31.17, lon: -85.74, seen_pos: 2_000 } }),
        row('ae0003', { lat: undefined, lon: undefined, seen_pos: undefined, type: 'mode_s' }),
        row('ae0004', { lat: 95, lon: 8 }),
      ]),
    );
    expect(snap.aircraft.map((a) => [a.hex, a.lat, a.lon, a.positionAge])).toEqual([
      ['ae0001', 31.17, -85.74, 620],
      ['ae0002', null, null, null],
      ['ae0003', null, null, null],
      ['ae0004', null, null, null],
    ]);
    expect(snap.counts.unplaced).toBe(3);
  });

  it('keeps the database registration and type, the broadcast callsign trimmed, and ground as ground', () => {
    const [a] = readMilList(list([row('AE0001', { r: '17-5245', t: 'C30J', flight: 'RCH123  ', alt_baro: 'ground', squawk: '7700' })])).aircraft;
    expect(a).toMatchObject({ hex: 'ae0001', reg: '17-5245', type: 'C30J', callsign: 'RCH123', alt: 'ground', squawk: '7700', source: 'adsb_icao' });
  });
});

describe('the state of registry, from the address block', () => {
  it('reads the block an address falls in, preferring the smaller block inside a larger one', () => {
    expect(stateOfAddress('ae2673')).toBe('US');
    expect(stateOfAddress('43c6f2')).toBe('GB');
    expect(stateOfAddress('3c4582')).toBe('DE');
    // Cayman Islands and Hong Kong hold blocks inside the United Kingdom's and China's.
    expect(stateOfAddress('4001c0')).toBe('KY');
    expect(stateOfAddress('789000')).toBe('HK');
    expect(stateOfAddress('780000')).toBe('CN');
  });

  it('says nothing for an address outside every block or not an address', () => {
    expect(stateOfAddress('000000')).toBeNull();
    expect(stateOfAddress('~2a0001')).toBeNull();
    expect(stateOfAddress('zzzzzz')).toBeNull();
  });

  it('has blocks that are well formed: start below end, a two-letter code', () => {
    expect(ICAO_BLOCKS.length).toBeGreaterThan(150);
    for (const [start, end, iso] of ICAO_BLOCKS) {
      expect(start).toBeLessThanOrEqual(end);
      expect(iso).toMatch(/^[A-Z]{2}$/);
    }
  });
});

describe('military aircraft in an archive day', () => {
  // Constructed traces, not real aircraft.
  const day0 = Date.parse('2026-12-15T00:00:00Z') / 1000;
  const fix = (s: number, lat: number, lon: number, opts: { ground?: boolean; stale?: boolean; type?: string } = {}) => [s, lat, lon, opts.ground ? 'ground' : 20_000, 300, 90, opts.stale ? 1 : 0, 0, null, opts.type ?? 'adsb_icao'];
  const trace = (icao: string, dbFlags: number, points: unknown[][], extra: Partial<TraceFile> = {}): TraceFile => ({ icao, timestamp: day0, dbFlags, trace: points, ...extra });
  const cellA = latLngToCell(50, 8, MILITARY_RULE.resolution);
  const cellB = latLngToCell(52, 13, MILITARY_RULE.resolution);

  it('keeps a military aircraft by address with its visits, counts every aircraft in cells by six-hour block, and drops privacy-flagged ones', () => {
    const r = new DayReducer('2026-12-15');
    r.add(trace('ae0001', 1, [fix(100, 50, 8), fix(130, 50, 8.01), fix(200, 50, 8.02), fix(7 * 3600, 52, 13), fix(7 * 3600 + 60, 52, 13)], { r: '17-5245', t: 'C30J', desc: 'LOCKHEED-MARTIN C-130J Hercules' }));
    r.add(trace('ae0002', 1 | 8, [fix(100, 50, 8)]));
    r.add(trace('3c4582', 0, [fix(100, 50, 8), fix(19 * 3600, 50, 8)]));
    r.add(trace('~2a0001', 0, [fix(100, 52, 13, { type: 'tisb_trackfile' })]));
    // On the ground or stale all day: not airborne, so in no count.
    r.add(trace('ae0003', 1, [fix(100, 50, 8, { ground: true }), fix(200, 50, 8, { stale: true })]));
    const m = r.result('test', []).military!;
    expect(m.counts).toEqual({ airborne: 3, anonymous: 1, flagged: 2, privacy: 1 });
    expect(m.cells).toEqual(
      [
        [cellA, 3, 0, 0, 1],
        [cellB, 1, 1, 0, 0],
      ].sort((a, b) => ((a[0] as string) < (b[0] as string) ? -1 : 1)),
    );
    expect(m.aircraft).toEqual([
      {
        hex: 'ae0001',
        reg: '17-5245',
        type: 'C30J',
        desc: 'LOCKHEED-MARTIN C-130J Hercules',
        // The position 30 s after the first is not placed, but stretches the visit.
        visits: [
          [cellA, 100, 200],
          [cellB, 7 * 3600, 7 * 3600 + 60],
        ],
      },
    ]);
    expect(() => checkMilitary(m)).not.toThrow();
  });

  it('keeps visits inside the day: a position half a second before midnight ends at 86,399', () => {
    const r = new DayReducer('2026-12-15');
    r.add(trace('ae0001', 1, [fix(86_399.6, 50, 8), fix(86_400.5, 50, 8)]));
    const m = r.result('test', []).military!;
    expect(m.aircraft[0]!.visits).toEqual([[cellA, 86_399, 86_399]]);
    expect(() => checkMilitary(m)).not.toThrow();
  });

  it('ends a visit on landing or after ten minutes unheard, so an aircraft counts only in the hours it was heard airborne', () => {
    const r = new DayReducer('2026-12-15');
    // Heard every five minutes from `from` to `to`.
    const flight = (from: number, to: number) => Array.from({ length: (to - from) / 300 + 1 }, (_, i) => fix(from + i * 300, 50, 8));
    r.add(
      trace('ae0001', 1, [
        // A sortie from 01:00 to 02:00, landing in the same cell.
        ...flight(3_600, 7_200),
        fix(7_300, 50, 8, { ground: true }),
        // Off again at 13:00, still in the cell: a second visit, not one from 01:00 to 13:20.
        ...flight(13 * 3_600, 13 * 3_600 + 1_200),
        // Unheard for 11 minutes, airborne all the while: a third.
        fix(13 * 3_600 + 1_200 + 660, 50, 8),
        // Within a minute after landing again: placed, as a fourth.
        fix(13 * 3_600 + 2_000, 50, 8, { ground: true }),
        fix(13 * 3_600 + 2_030, 50, 8),
      ]),
    );
    const m = r.result('test', []).military!;
    expect(m.aircraft[0]!.visits).toEqual([
      [cellA, 3_600, 7_200],
      [cellA, 13 * 3_600, 13 * 3_600 + 1_200],
      [cellA, 13 * 3_600 + 1_860, 13 * 3_600 + 1_860],
      [cellA, 13 * 3_600 + 2_030, 13 * 3_600 + 2_030],
    ]);
    // Heard airborne in the first and third blocks only, as the count of all aircraft says too.
    expect(m.cells).toEqual([[cellA, 1, 0, 1, 0]]);
    expect(() => checkMilitary(m)).not.toThrow();
  });

  it('never shortens a visit for a position out of order', () => {
    const r = new DayReducer('2026-12-15');
    r.add(trace('ae0001', 1, [fix(100, 50, 8), fix(150, 50, 8), fix(120, 50, 8), fix(90, 50, 8)]));
    const m = r.result('test', []).military!;
    expect(m.aircraft[0]!.visits).toEqual([[cellA, 100, 150]]);
    expect(() => checkMilitary(m)).not.toThrow();
  });

  it('cuts a day to one place for a replay: the cells whose centre lies within the distance, and only the visits to them', () => {
    const r = new DayReducer('2026-12-15');
    r.add(trace('ae0001', 1, [fix(100, 50, 8), fix(7 * 3600, 52, 13)]));
    r.add(trace('ae0002', 1, [fix(100, 52, 13)]));
    r.add(trace('3c4582', 0, [fix(100, 50, 8)]));
    const day = r.result('test', []);
    // Frankfurt to Berlin is about 420 km: 150 km round the first cell's centre keeps it alone.
    const near = militaryNear(day, { lat: 50, lon: 8, km: 150 });
    expect(near.day).toBe('2026-12-15');
    expect(near.military.cells.map((c) => c[0])).toEqual([cellA]);
    expect(near.military.aircraft).toEqual([{ hex: 'ae0001', reg: null, type: null, desc: null, visits: [[cellA, 100, 100]] }]);
    expect(near.military.region).toEqual({ lat: 50, lon: 8, km: 150 });
    // The day's counts stay whole: a region keeps fewer aircraft than were flagged, and still adds up.
    expect(near.military.counts).toEqual(day.military!.counts);
    expect(() => checkMilitary(near.military)).not.toThrow();
    expect(() => militaryNear({ ...day, military: undefined }, { lat: 50, lon: 8, km: 150 })).toThrow(/holds no military aircraft/);
  });

  it('refuses a reduction that does not add up', () => {
    const r = new DayReducer('2026-12-15');
    r.add(trace('ae0001', 1, [fix(100, 50, 8)]));
    const good = r.result('test', []).military!;
    const bad = (m: Partial<MilitaryDay>) => () => checkMilitary({ ...good, ...m });
    expect(bad({ rule: { ...good.rule, version: 0 } as unknown as MilitaryDay['rule'] })).toThrow(/rule 0/);
    expect(bad({ counts: { ...good.counts, flagged: 2 } })).toThrow(/do not add up/);
    expect(bad({ cells: [] })).toThrow(/visit does not add up/);
    expect(bad({ aircraft: [{ ...good.aircraft[0]!, visits: [[cellA, 200, 100]] }] })).toThrow(/visit does not add up/);
    expect(bad({ cells: [[cellA, 1, -1, 0, 0]] })).toThrow(/cell does not add up/);
  });
});
