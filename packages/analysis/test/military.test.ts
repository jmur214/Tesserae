/**
 * The gathering rule's anchor on made-up days: one cell and block, with
 * flagged aircraft and other aircraft counted on each of eight days, so
 * each threshold (at least 8, three times the most before, other aircraft
 * within 1.5 times their median and 10) is checked exactly.
 */
import { latLngToCell, cellToLatLng } from 'h3-js';
import { describe, expect, it } from 'vitest';
import { MILITARY_RULE, type MilitaryAircraft, type MilitaryDay } from '@tesserae/sources';
import { GATHERING, MilitaryHistory, militaryItems, type DayRecord } from '../src';

const CELL = latLngToCell(51.25, 22.57, 3);
const H = 3_600;

/** A day with `flagged` military aircraft in CELL between 06:00 and 12:00 UTC, among `all` aircraft there then. */
function day(d: string, flagged: number, all = flagged + 40, extra: MilitaryAircraft[] = []): { day: string; military: MilitaryDay } {
  const aircraft: MilitaryAircraft[] = Array.from({ length: flagged }, (_, k) => ({
    hex: (0xae0000 + k).toString(16),
    reg: null,
    type: k % 2 ? 'F16' : 'KC135',
    desc: null,
    visits: [[CELL, 7 * H + k * 60, 8 * H + k * 60]],
  }));
  aircraft.push(...extra);
  return {
    day: d,
    military: {
      rule: MILITARY_RULE,
      counts: { airborne: all + 100, anonymous: 0, flagged: aircraft.length, privacy: 0 },
      cells: [[CELL, 0, all, 0, 0]],
      aircraft,
    },
  };
}

const rows = (days: ReturnType<typeof day>[]): DayRecord<{ day: string; military?: MilitaryDay }>[] =>
  days.map((x, i) => ({ day: x.day, mode: 'sample', obtainedAt: '2026-12-17T00:00:00Z', version: `test:${Math.random()}:${i}`, record: () => x }));
const before = (k: number, flagged = 2) => Array.from({ length: k }, (_, i) => day(`2026-12-0${i + 1}`, flagged));

describe('a gathering of military aircraft', () => {
  it('is at least 8 flagged aircraft and three times the most on any of the 7 days before, in the same cell and hours', () => {
    const h = new MilitaryHistory('adsb-history', rows([...before(7, 3), day('2026-12-08', 9)]));
    const got = militaryItems(h);
    expect(got.items).toHaveLength(1);
    const g = got.items[0]!.group;
    expect([g.day, g.block, g.cells, g.count]).toEqual(['2026-12-08', 1, [CELL], 9]);
    expect(g.perCell[0]).toMatchObject({ count: 9, before: 3, others: 40, othersBefore: 40 });
    expect(g.daysBefore).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07']);
    expect(got.items[0]!.time).toBe('2026-12-08T07:00:00.000Z');
    expect(got.items[0]!.endTime).toBe('2026-12-08T08:08:00.000Z');
    const [lat, lon] = cellToLatLng(CELL);
    expect(got.items[0]!.place).toEqual({ lat: Math.round(lat * 1e4) / 1e4, lon: Math.round(lon * 1e4) / 1e4 });
  });

  it('is not one fewer than 8, nor under three times the most before', () => {
    expect(militaryItems(new MilitaryHistory('a', rows([...before(7, 1), day('2026-12-08', GATHERING.min - 1)]))).items).toHaveLength(0);
    const usual = militaryItems(new MilitaryHistory('a', rows([...before(7, 3), day('2026-12-08', 8)])));
    expect(usual.items).toHaveLength(0);
    expect(usual.usual).toBe(1);
  });

  it('is put down to coverage when other aircraft heard there rose by more than half and more than 10', () => {
    const more = militaryItems(new MilitaryHistory('a', rows([...before(7), day('2026-12-08', 9, 9 + 61)])));
    expect([more.items.length, more.coverage]).toEqual([0, 1]);
    // 60 others against a median of 40: half as many again, exactly, is not more.
    expect(militaryItems(new MilitaryHistory('a', rows([...before(7), day('2026-12-08', 9, 9 + 60)]))).items).toHaveLength(1);
  });

  it('is not judged without all 7 days before', () => {
    const six = militaryItems(new MilitaryHistory('a', rows([...before(7).slice(1), day('2026-12-08', 9)])));
    expect([six.items.length, six.unknown]).toEqual([0, 1]);
  });

  it('counts an aircraft once in a group, from its first to its last second there', () => {
    const twice: MilitaryAircraft = { hex: 'ae9999', reg: null, type: 'E3TF', desc: null, visits: [[CELL, 6 * H + 10, 6 * H + 50], [latLngToCell(53, 20, 3), 7 * H, 7 * H + 60], [CELL, 9 * H, 9 * H + 30]] };
    const h = new MilitaryHistory('a', rows([...before(7), day('2026-12-08', 8, 48, [twice])]));
    const g = militaryItems(h).items[0]!.group;
    expect(g.count).toBe(9);
    expect(g.aircraft.find((a) => a.hex === 'ae9999')).toMatchObject({ from: 6 * H + 10, to: 9 * H + 30 });
  });

  it('gives the busiest cell and block on the days examined, the earliest on a tie', () => {
    const other = latLngToCell(53, 20, 3);
    const late: MilitaryAircraft[] = Array.from({ length: 5 }, (_, k) => ({ hex: (0xbe0000 + k).toString(16), reg: null, type: null, desc: null, visits: [[other, 20 * H, 20 * H + 60]] }));
    const h = new MilitaryHistory('a', rows([...before(6, 9), day('2026-12-07', 4), day('2026-12-08', 1, 41, late)]));
    // 9 on the days before do not count: only the 2 newest days are examined.
    expect(h.busiest('2026-12-07')).toEqual({ day: '2026-12-08', block: 3, cell: other, count: 5 });
    expect(h.busiest('2026-12-08')).toEqual({ day: '2026-12-08', block: 3, cell: other, count: 5 });
    const tie = new MilitaryHistory('a', rows([day('2026-12-07', 5), day('2026-12-08', 0, 40, late)]));
    expect(tie.busiest('2026-12-07')).toEqual({ day: '2026-12-07', block: 1, cell: CELL, count: 5 });
    expect(new MilitaryHistory('a', rows([day('2026-12-08', 0)])).busiest('2026-12-08')).toBeNull();
  });
});
