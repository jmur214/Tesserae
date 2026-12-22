/**
 * New since yesterday on the map (map audit, item 17): first seen by
 * Tesserae in the last 24 hours, from live data. A stored sample never
 * counts as new.
 */
import { describe, expect, it } from 'vitest';
import type { ApiBasis, ApiReason } from '@tesserae/core';
import { newSinceYesterday } from '../src/map-overview';

const now = new Date('2026-12-22T12:00:00Z');
const basis = (mode: ApiBasis['mode']): ApiBasis => ({ sourceId: 'x', sourceName: 'X', mode, dataTime: '2026-12-22T10:00:00Z', obtainedAt: '2026-12-22T10:05:00Z', stale: false });
const reason = (mode: ApiBasis['mode']): ApiReason => ({ text: 'x', basis: basis(mode) });

describe('new since yesterday', () => {
  it('is new when first seen in the last 24 hours from live data', () => {
    expect(newSinceYesterday({ firstSeen: '2026-12-22T11:00:00Z', reasons: [reason('live')] }, now)).toBe(true);
    expect(newSinceYesterday({ firstSeen: '2026-12-21T12:00:01Z', reasons: [reason('live'), reason('cached')] }, now)).toBe(true);
  });

  it('is not new once a day old, nor when it came with the first load', () => {
    expect(newSinceYesterday({ firstSeen: '2026-12-21T12:00:00Z', reasons: [reason('live')] }, now)).toBe(false);
    expect(newSinceYesterday({ firstSeen: null, reasons: [reason('live')] }, now)).toBe(false);
    // A first-seen time after now is a clock fault, not news.
    expect(newSinceYesterday({ firstSeen: '2026-12-22T13:00:00Z', reasons: [reason('live')] }, now)).toBe(false);
  });

  it('never counts a stored sample as new, even beside live data', () => {
    expect(newSinceYesterday({ firstSeen: '2026-12-22T11:00:00Z', reasons: [reason('sample')] }, now)).toBe(false);
    expect(newSinceYesterday({ firstSeen: '2026-12-22T11:00:00Z', reasons: [reason('live'), reason('sample')] }, now)).toBe(false);
    expect(newSinceYesterday({ firstSeen: '2026-12-22T11:00:00Z', reasons: [] }, now)).toBe(false);
  });
});
