import { describe, expect, it } from 'vitest';
import { parseTle, tleChecksum, tleEpoch, validateTleLine } from '../src/catalog/celestrak';

// ISS (ZARYA) from the CelesTrak stations capture of 2026-12-11.
const L1 = '1 25544U 98067A   26345.45317087  .00007947  00000+0  14786-3 0  9990';
const L2 = '2 25544  51.6306 142.7775 0007179 117.8172 242.3545 15.49835425599236';

describe('two-line elements', () => {
  it('computes the modulo-10 checksum (minus signs count as 1)', () => {
    expect(tleChecksum(L1)).toBe(Number(L1[68]));
    expect(tleChecksum(L2)).toBe(Number(L2[68]));
  });

  it('rejects lines of the wrong length, the wrong line number, or a bad checksum', () => {
    expect(validateTleLine(L1, '1')).toBeNull();
    expect(validateTleLine(L2, '2')).toBeNull();
    expect(validateTleLine(L1.slice(0, 68), '1')).toMatch(/69/);
    expect(validateTleLine(L1, '2')).toMatch(/line/i);
    expect(validateTleLine(L1.slice(0, 68) + '1', '1')).toMatch(/checksum/i);
  });

  it('reads the epoch as UTC', () => {
    // Day 345.45317087 of 2026 is 11 December, 10:52:33.963 UTC.
    expect(tleEpoch(L1)).toBe('2026-12-11T10:52:33.963Z');
  });

  it('keeps columns exactly: only line endings are normalised', () => {
    const { records, rejected } = parseTle(`ISS (ZARYA)             \r\n${L1}\r\n${L2}\r\n`);
    expect(rejected).toEqual([]);
    expect(records[0]).toMatchObject({ noradId: 25544, name: 'ISS (ZARYA)', line1: L1, line2: L2 });
  });
});
