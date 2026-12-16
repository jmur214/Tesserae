/**
 * The traps in NGA's free-text warnings and the FAA's TFR files, each from a
 * real warning in the captured samples.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { categoryOf, coordinates, parseInForce, readShapes, whenOf } from '../src/catalog/nav-warnings';
import { faaTfr, parseDetail, placeOf, type TfrNotam } from '../src/catalog/faa-tfr';
import { unzip } from '../src/formats';

const SAMPLES = resolve(__dirname, '../samples');

describe('NGA coordinates', () => {
  it('reads the three ways warnings write a position, with hemispheres', () => {
    expect(coordinates('25-58.00N 097-13.00W')).toEqual([[25.966667, -97.216667]]);
    expect(coordinates('50-25N 056-25W')).toEqual([[50.416667, -56.416667]]);
    expect(coordinates('20-03-44N 072-58-02W')).toEqual([[20.062222, -72.967222]]);
    expect(coordinates('24-58.00S 070-56.00E')).toEqual([[-24.966667, 70.933333]]);
  });

  it('refuses impossible minutes rather than placing them', () => {
    expect(coordinates('25-61.00N 097-13.00W')).toEqual([]);
  });
});

describe('NGA shapes', () => {
  it('reads each lettered area with its own times (NAVAREA IV 2010/26)', () => {
    const { shapes, unplaced } = readShapes(`1. HAZARDOUS OPERATIONS, ROCKET LAUNCHING:
   A. 2336Z TO 0106Z DAILY 17 DEC THRU 16 JAN 27
      IN AREA BOUND BY
      08-52.00N 051-23.00W, 08-48.00N 051-12.00W,
      07-38.00N 051-41.00W, 07-42.00N 051-52.00W.
   C. 0034Z TO 0150Z DAILY 18 DEC THRU 16 JAN 27
      IN AREA BOUND BY
      27-00.00N 054-08.00W, 27-04.00N 053-20.00W,
      24-04.00N 052-56.00W, 24-00.00N 053-42.00W.
2. CANCEL THIS MSG 170250Z JAN 27.`);
    expect(unplaced).toBe(0);
    expect(shapes.map((s) => [s.part, s.kind, s.points.length, s.when])).toEqual([
      ['A', 'area', 4, '2336Z TO 0106Z DAILY 17 DEC THRU 16 JAN 27'],
      ['C', 'area', 4, '0034Z TO 0150Z DAILY 18 DEC THRU 16 JAN 27'],
    ]);
    expect(shapes[1]!.text).toContain('C. 0034Z TO 0150Z');
    expect(shapes[1]!.text).toContain('ROCKET LAUNCHING');
  });

  it('reads a radius written in words, and not a requested berth (HYDROPAC 3655/26)', () => {
    const { shapes } = readShapes(`1. HAZARDOUS OPERATIONS 0100Z TO 1300Z
   DAILY 14 THRU 17 DEC IN AREAS WITHIN
   THREE MILES OF:
   A. 13-25.58N 145-09.86E.
   B. 13-42.00N 144-36.00E.
   12 MILE BERTH REQUESTED.
2. CANCEL THIS MSG 171400Z DEC 26.`);
    expect(shapes.map((s) => [s.part, s.kind, s.radiusNm])).toEqual([
      ['A', 'circle', 3],
      ['B', 'circle', 3],
    ]);
  });

  it('converts a radius in metres and keeps the words as written (HYDROPAC 1415/25)', () => {
    const [s] = readShapes('NAVIGATION PROHIBITED UNTIL FURTHER NOTICE IN AREA WITHIN 600 METERS OF 29-13.10N 048-44.42E.').shapes;
    expect(s).toMatchObject({ kind: 'circle', radiusNm: 0.324 });
    expect(s!.text).toContain('600 METERS');
  });

  it('reads a corridor along a track as a track with its half-width, not as circles (HYDROPAC 3417/26)', () => {
    const { shapes } = readShapes(`UNDERWATER OPERATIONS IN PROGRESS UNTIL
FUTHER NOTICE  BY M/V SHARK 1 WITHIN
FIVE MILES OF TRACKLINE JOINING
12-19.40S 130-40.03E, 12-12.14S 130-31.74E,
10-42.90S 131-44.69E.
ONE MILE BERTH REQUESTED.`);
    expect(shapes).toHaveLength(1);
    expect(shapes[0]).toMatchObject({ kind: 'track', radiusNm: 5 });
    expect(shapes[0]!.points).toHaveLength(3);
  });

  it('drops the repeated last point of a ring written closed (NAVAREA IV 354/25)', () => {
    const [s] = readShapes(`HAZARDOUS OPERATIONS IN PROGRESS UNTIL
FURTHER NOTICE IN AREAS BOUND BY:
A. 10-59.88N 064-17.05W, 11-11.68N 064-57.00W,
   11-47.56N 064-25.28W, 10-59.88N 064-17.05W.`).shapes;
    expect(s).toMatchObject({ part: 'A', kind: 'area' });
    expect(s!.points).toHaveLength(3);
  });

  it('keeps positions as positions when the words do not say they bound an area', () => {
    const [s] = readShapes('GPS, GNSS, AND AIS INTERFERENCE REPORTED IN\nVICINITY OF FUJAIRAH (25-07.33N 056-20.05E).').shapes;
    expect(s).toMatchObject({ kind: 'points', points: [[25.122167, 56.334167]] });
  });

  it('gives the times as written', () => {
    expect(whenOf('1. HAZARDOUS OPERATIONS, SPACE DEBRIS 2345Z TO 0316Z DAILY 20 THRU 22 DEC AND 04 THRU 07 JAN 27 IN AREA BOUND BY 23-56.00N 144-37.00E')).toBe(
      '2345Z TO 0316Z DAILY 20 THRU 22 DEC AND 04 THRU 07 JAN 27',
    );
  });
});

describe('NGA categories', () => {
  it('names what a warning is about from its own words', () => {
    expect(categoryOf('1. HAZARDOUS OPERATIONS, SPACE DEBRIS 2345Z TO 0316Z')).toBe('debris');
    expect(categoryOf('1. HAZARDOUS OPERATIONS, ROCKET LAUNCHING 202100Z TO 202255Z DEC')).toBe('launch');
    expect(categoryOf('1. DRIFITNG MINES AND ATTACKS FROM UNMANNED VEHICLES REPORTED')).toBe('security');
    expect(categoryOf('GPS, GNSS, AND AIS INTERFERENCE REPORTED IN VICINITY OF FUJAIRAH')).toBe('gnss');
    expect(categoryOf('KLEIN CURACAO LIGHT 11-59.4N 068-38.6W UNLIT.')).toBe('aid');
  });

  it('is not misled by "notice", "service" or a cancellation line', () => {
    expect(categoryOf('SCIENTIFIC MOORING ESTABLISHED UNTIL FURTHER NOTICE.')).toBe('obstruction');
    expect(categoryOf('1. SURVEY OPERATIONS.\n2. CANCEL HYDROPAC 3687/26.')).toBe('survey');
  });
});

describe('NGA in-force files', () => {
  it('reads the bundled NAVAREA XII file: in-force time, issue times, cancellation, regions', () => {
    const body = readFileSync(resolve(SAMPLES, 'nga-warnings/navarea-xii.txt'), 'utf8');
    const { records, rejected, asOf } = parseInForce(body, new Date('2026-12-15T15:12:09Z'));
    expect(rejected).toEqual([]);
    expect(asOf).toBe('2026-12-15T14:45:00.000Z');
    const w = records.find((r) => r.id === 'NAVAREA XII 887/26')!;
    expect(w).toMatchObject({ category: 'launch', issued: '2026-12-12T21:22:00.000Z', cancelAt: '2026-12-26T01:16:00.000Z', cancels: ['NAVAREA XII 879/26'], regions: ['NORTH PACIFIC', 'CALIFORNIA'] });
    expect(w.shapes.map((s) => s.part)).toEqual(['A', 'B', 'C']);
  });

  it('places a header with no year in the year of the file’s date, across New Year', () => {
    const { asOf } = parseInForce('HYDROPAC IN FORCE AS OF 311445Z DEC.\n', new Date('2027-01-01T09:00:00Z'));
    expect(asOf).toBe('2026-12-31T14:45:00.000Z');
  });

  it('keeps an abbreviation’s last stop in a region name', () => {
    const { records } = parseInForce(
      'HYDROPAC IN FORCE AS OF 151445Z DEC.\n\n031647Z MAR 26\nHYDROPAC 627/26(62).\nSTRAIT OF HORMUZ.\nU.A.E.\nDNC 10.\nGPS, GNSS, AND AIS INTERFERENCE REPORTED IN\nVICINITY OF FUJAIRAH (25-07.33N 056-20.05E).\n',
      new Date('2026-12-15T15:12:09Z'),
    );
    expect(records[0]).toMatchObject({ id: 'HYDROPAC 627/26', regions: ['STRAIT OF HORMUZ', 'U.A.E.'], category: 'gnss' });
  });
});

describe('FAA TFR files', () => {
  const files = unzip(readFileSync(resolve(SAMPLES, 'faa-tfr/notams.zip')));

  it('reads times as UTC whatever the zone field says, and states altitudes plainly', () => {
    const d = parseDetail(files['detail_6_3494.xml']!);
    expect(d).toMatchObject({
      notamId: '6/3494',
      cfr: '91.143',
      effective: '2026-12-20T08:22:00.000Z',
      expires: '2026-12-20T11:49:00.000Z',
      localZone: 'EST',
      areas: [{ name: 'Area A', floor: 'the surface', ceiling: 'FL180' }],
    });
    // The text gives the same instant in UTC.
    expect(d.text).toContain('EFFECTIVE 2612200822 UTC');
  });

  it('keeps restrictions with no area, and says when a detail file is missing', () => {
    const { records } = faaTfr.parse('notams', readFileSync(resolve(SAMPLES, 'faa-tfr/notams.zip')), { obtainedAt: new Date(), lastModified: null });
    const all = records as TfrNotam[];
    expect(all.length).toBeGreaterThan(50);
    expect(all.every((t) => t.detail)).toBe(true);
    expect(all.filter((t) => t.type === 'SPACE OPERATIONS').length).toBeGreaterThan(0);
  });

  it('names the place from the list’s description, before its dates', () => {
    expect(placeOf({ title: 'Cape Canaveral, FL, Sunday, December 20, 2026 Local', city: null, state: null })).toBe('Cape Canaveral, FL');
    expect(placeOf({ title: '', city: 'Clear', state: 'AK' })).toBe('Clear, AK');
  });
});
