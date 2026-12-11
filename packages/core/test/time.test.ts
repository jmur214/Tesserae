import { describe, expect, it } from 'vitest';
import { latest, parseUtc } from '../src/time';
import { anchoredClock } from '../src/clock';

describe('parseUtc', () => {
  it('reads zone-less timestamps as UTC, never local time', () => {
    expect(parseUtc('2026-12-11T10:52:33.963168')!.toISOString()).toBe('2026-12-11T10:52:33.963Z');
    expect(parseUtc('2026-12-11 09:48:23.803')!.toISOString()).toBe('2026-12-11T09:48:23.803Z');
  });

  it('reads RFC 2822 zone names, not just numeric offsets', () => {
    expect(parseUtc('Fri, 11 Dec 2026 16:28:00 GMT')!.toISOString()).toBe('2026-12-11T16:28:00.000Z');
    expect(parseUtc('Fri, 11 Dec 2026 01:06:13 -0800')!.toISOString()).toBe('2026-12-11T09:06:13.000Z');
    expect(parseUtc('Thu, 10 Dec 2026 08:00:00')!.toISOString()).toBe('2026-12-10T08:00:00.000Z');
  });

  it('reads a bare date as the start of that day in UTC', () => {
    expect(parseUtc('2026-11-25')!.toISOString()).toBe('2026-11-25T00:00:00.000Z');
  });

  it('respects explicit offsets', () => {
    expect(parseUtc('Fri, 11 Dec 2026 22:11:37 +0530')!.toISOString()).toBe('2026-12-11T16:41:37.000Z');
    expect(parseUtc('2026-12-11T18:20:00Z')!.toISOString()).toBe('2026-12-11T18:20:00.000Z');
  });

  it('rejects nonsense', () => {
    expect(parseUtc('')).toBeNull();
    expect(parseUtc('not a date')).toBeNull();
  });
});

describe('latest', () => {
  it('ignores missing values', () => {
    expect(latest(['2026-12-01T00:00:00Z', null, '2026-12-11T00:00:00Z', undefined])).toBe('2026-12-11T00:00:00.000Z');
    expect(latest([])).toBeNull();
  });
});

describe('anchoredClock', () => {
  it('starts at the anchor and advances', () => {
    const anchor = new Date('2026-12-11T18:00:00Z');
    const c = anchoredClock(anchor);
    expect(Math.abs(c.now().getTime() - anchor.getTime())).toBeLessThan(1000);
    expect(c.mode).toBe('anchored');
  });
});
