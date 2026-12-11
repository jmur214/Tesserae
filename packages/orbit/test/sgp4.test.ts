import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { epochMs, fromElements, fromTle, isoMicro, stateAt, stateAtMinutes } from '../src';

const dir = join(import.meta.dirname, 'vectors');

interface Case {
  satnum: string;
  line1: string;
  line2: string;
  rows: number[][];
  /** The reference file's own comment says this case exists to trigger an SGP4 error code. */
  errorCase: boolean;
}

function cases(): Case[] {
  const lines = readFileSync(join(dir, 'SGP4-VER.TLE'), 'utf8').split('\n');
  const out = readFileSync(join(dir, 'tcppver.out'), 'utf8').split('\n');
  const expected = new Map<string, number[][]>();
  let current: number[][] | null = null;
  for (const line of out) {
    const head = /^\s*(\d+) xx\s*$/.exec(line);
    if (head) {
      current = [];
      expected.set(String(Number(head[1])), current);
    } else if (current && line.trim()) {
      current.push(line.trim().split(/\s+/).slice(0, 7).map(Number));
    }
  }
  const list: Case[] = [];
  let comment = '';
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (l.startsWith('#')) {
      comment = l;
      continue;
    }
    if (!l.startsWith('1 ')) continue;
    const line1 = l.slice(0, 69);
    const line2 = lines[++i]!.slice(0, 69);
    const satnum = String(Number(line1.slice(2, 7).trim()));
    list.push({ satnum, line1, line2, rows: expected.get(satnum) ?? [], errorCase: /error code/.test(comment) });
    comment = '';
  }
  return list;
}

describe('SGP4 against the published verification vectors', () => {
  const all = cases();

  it('reads every case', () => {
    expect(all.length).toBeGreaterThanOrEqual(30);
    expect(all.filter((c) => c.rows.length > 0).length).toBeGreaterThanOrEqual(30);
  });

  it('matches every published state to 1 mm in position and 10 µm/s in velocity', () => {
    let worstR = 0;
    let worstV = 0;
    let rows = 0;
    const refused: string[] = [];
    for (const c of all) {
      const o = fromTle(c.line1, c.line2);
      for (const row of c.rows) {
        const [t, x, y, z, vx, vy, vz] = row as [number, number, number, number, number, number, number];
        const s = stateAtMinutes(o, t);
        if (!s && c.errorCase) {
          refused.push(c.satnum);
          break;
        }
        expect(s, `${c.satnum} at ${t} min`).not.toBeNull();
        worstR = Math.max(worstR, Math.hypot(s!.r[0] - x, s!.r[1] - y, s!.r[2] - z));
        worstV = Math.max(worstV, Math.hypot(s!.v[0] - vx, s!.v[1] - vy, s!.v[2] - vz));
        rows++;
      }
    }
    expect(rows).toBeGreaterThan(500);
    // Only the cases written to trigger an error may be refused, and SGP4 must refuse them.
    expect(refused).toEqual(['33334']);
    // Measured on 2026-12-11: 710 states, worst 0.117 mm and 0.853 µm/s.
    expect(worstR).toBeLessThan(1e-6);
    expect(worstV).toBeLessThan(1e-8);
  });
});

describe('elements', () => {
  it('keeps microseconds in the epoch', () => {
    const t = epochMs('2026-12-11T10:52:33.963168');
    expect(t - Date.UTC(2026, 11, 11, 10, 52, 33)).toBeCloseTo(963.168, 4);
    expect(isoMicro(t)).toBe('2026-12-11T10:52:33.963168Z');
  });

  it('propagates a six-digit catalogue number from OMM', () => {
    const o = fromElements({
      noradId: 101643,
      name: 'TEST OBJECT',
      intlDes: '2026-250A',
      epoch: '2026-12-11T00:00:00.000Z',
      epochText: '2026-12-11T00:00:00.000000',
      meanMotion: 15.2,
      eccentricity: 0.0005,
      inclination: 53,
      raan: 10,
      argPericenter: 90,
      meanAnomaly: 0,
      bstar: 0.0001,
      meanMotionDot: 0,
      meanMotionDdot: 0,
      elementSetNo: 999,
      revAtEpoch: 1,
    });
    expect(o.noradId).toBe(101643);
    expect(o.satrec.satnum).toBe('101643');
    const s = stateAt(o, Date.UTC(2026, 11, 11, 1));
    expect(s).not.toBeNull();
    const height = Math.hypot(...s!.r) - 6378.135;
    expect(height).toBeGreaterThan(300);
    expect(height).toBeLessThan(600);
  });

  it('gives the same orbit from OMM and from the two-line form of one element set', () => {
    // ISS, from the stored stations sample: the OMM record and its two-line twin.
    const line1 = '1 25544U 98067A   26345.45317087  .00007947  00000+0  14786-3 0  9990';
    const line2 = '2 25544  51.6306 142.7775 0007179 117.8172 242.3545 15.49835425599236';
    const t = fromTle(line1, line2);
    const o = fromElements({
      noradId: 25544,
      name: 'ISS (ZARYA)',
      intlDes: '1998-067A',
      epoch: '2026-12-11T10:52:33.963Z',
      epochText: '2026-12-11T10:52:33.963168',
      meanMotion: 15.49835425,
      eccentricity: 0.0007179,
      inclination: 51.6306,
      raan: 142.7775,
      argPericenter: 117.8172,
      meanAnomaly: 242.3545,
      bstar: 0.00014786,
      meanMotionDot: 7.947e-5,
      meanMotionDdot: 0,
      elementSetNo: 999,
      revAtEpoch: 59923,
    });
    const when = Date.UTC(2026, 11, 12, 0, 0, 0);
    const a = stateAt(t, when)!;
    const b = stateAt(o, when)!;
    // The two-line epoch is rounded to 1e-8 day (0.9 ms), so allow a few metres.
    expect(Math.hypot(a.r[0] - b.r[0], a.r[1] - b.r[1], a.r[2] - b.r[2])).toBeLessThan(0.02);
  });
});
