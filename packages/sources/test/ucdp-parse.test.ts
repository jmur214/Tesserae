/**
 * The traps in UCDP's monthly Candidate file, each from a real event in the
 * captured October 2026 release. The expected values were read separately,
 * with Python's csv module, from the file as downloaded.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { conflictName, deathsText, newestRelease, parseUcdpCsv, releaseOf, sideName, ucdpCandidate } from '../src/catalog/ucdp';

const SAMPLES = resolve(__dirname, '../samples');

describe('UCDP releases', () => {
  it('reads the version from the file name, whatever its case', () => {
    expect(releaseOf('https://ucdp.uu.se/downloads/candidateged/GEDEvent_v26_0_10.csv')).toEqual({ version: '26.0.10', year: 2026, month: 10 });
    expect(releaseOf('gedevent_v26_0_9.CSV')).toEqual({ version: '26.0.9', year: 2026, month: 9 });
    expect(releaseOf('GEDEvent_v26_0_10.xlsx')).toBeNull();
  });

  it('finds the newest monthly file on the download page, not the first listed or the cumulative one', () => {
    // The page lists months out of order, links Excel files beside CSV, and names files in mixed case.
    const page = `
      <a href="https://ucdp.uu.se/downloads/candidateged/GEDEvent_v26_0_9.csv">CSV</a>
      <a href="https://ucdp.uu.se/downloads/candidateged/gedevent_v26_0_10.xlsx">Excel</a>
      <a href="https://ucdp.uu.se/downloads/candidateged/GEDEvent_v26_0_10.csv">CSV</a>
      <a href="https://ucdp.uu.se/downloads/candidateged/GEDEvent_v25_0_12.csv">CSV</a>
      <a href="https://ucdp.uu.se/downloads/candidateged/GEDEvent_v26_01_26_09.csv">Jan to Sep</a>`;
    expect(newestRelease(page)).toBe('https://ucdp.uu.se/downloads/candidateged/GEDEvent_v26_0_10.csv');
    expect(newestRelease('<p>No files today</p>')).toBeNull();
  });
});

describe('UCDP events', () => {
  const { records, rejected } = ucdpCandidate.parse('candidate', readFileSync(resolve(SAMPLES, 'ucdp-candidate/candidate.zip')), { obtainedAt: new Date(), lastModified: null });
  const byId = new Map(records.map((e) => [e.id, e]));

  it('reads every event, with line breaks inside quoted fields', () => {
    // 3,037 lines hold 2,418 events: 219 events have a line break inside a field.
    expect(records).toHaveLength(2418);
    expect(rejected).toEqual([]);
    expect(byId.get('647152')!.placeNote).toBe('Shapola\nKhula area of the district, near the Durand Line. Dand-i-Patan district of southeastern Paktia province');
    expect(records.every((e) => e.release === '26.0.10')).toBe(true);
  });

  it('keeps a total over several incidents as published, even when its estimates do not nest', () => {
    const ukraine = byId.get('648947')!;
    expect([ukraine.wherePrec, ukraine.clarity, ukraine.dateStart, ukraine.dateEnd]).toEqual([6, 2, '2026-10-01', '2026-10-31']);
    expect([ukraine.best, ukraine.low, ukraine.high]).toEqual([5640, 5640, 4157]);
    expect(ukraine.deaths).toEqual({ sideA: 5640, sideB: 0, civilians: 0, unknown: 0 });
    expect(deathsText(ukraine)).toMatch(/^5,640 deaths/);
    expect(records.filter((e) => e.best > e.high || e.low > e.best)).toHaveLength(9);
  });

  it('says an unidentified group in words, not as UCDP’s country code', () => {
    const e = byId.get('649349')!;
    expect([e.conflict, e.sideA, e.sideB, e.countryCode]).toEqual(['XXX771', 'XXX771', 'XXX771', 771]);
    expect(conflictName(e.conflict)).toBe('Unidentified group');
    expect(sideName(e.sideB)).toBe('Unidentified armed group');
    expect(conflictName('Government of Nigeria - XXX475')).toBe('Government of Nigeria - unidentified group');
  });

  it('turns events into dated items with UCDP’s own ID, never a time of day', () => {
    const { events } = ucdpCandidate.normalise!('candidate', [byId.get('648947')!], { obtainedAt: new Date('2026-12-16T00:00:00Z'), dataTime: '2026-10-31T00:00:00.000Z' });
    expect(events.map((e) => [e.id, e.time, e.endTime, e.title])).toEqual([
      ['event:ucdp-candidate:648947', '2026-10-01T00:00:00.000Z', '2026-10-31T00:00:00.000Z', 'State-based conflict in Ukraine (whole country): 5,640 deaths'],
    ]);
    expect(ucdpCandidate.manifest.dataTimeIsDay).toBe(true);
  });

  it('refuses a file whose columns have changed rather than guessing', () => {
    expect(() => parseUcdpCsv('id,year,country\n1,2026,Mali\n', '26.0.10')).toThrow(/lacks columns/);
  });
});
