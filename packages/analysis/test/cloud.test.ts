/**
 * Cloud at a finding's place, in words: what a reading says, what a pass
 * says, and the one line for the finding's panel. The readings are shaped
 * as the server makes them; the times are Bandar Abbas's, 26 April 2025.
 */
import { describe, expect, it } from 'vitest';
import type { ApiCloudPass, ApiCloudReading } from '@tesserae/core';
import { detectionsIn, hidden, sayPass, sayReading, summarise } from '../src/cloud';

const reading = (overK: number, kind: ApiCloudReading['kind']): ApiCloudReading =>
  ({ overK, placeK: overK, kind, says: sayReading({ overK, kind }), sensedAt: '2025-04-26T09:09:34.000Z' }) as ApiCloudReading;

const pass = (o: Partial<ApiCloudPass>): ApiCloudPass => {
  const p = { satellite: 'NOAA-20', granule: 'VJ114IMG.A2025116.0848.002', from: '2025-04-26T08:48:00.000Z', to: '2025-04-26T08:54:00.000Z', saw: 'none', hotspots: 0, finding: false, farther: null, reading: null, scanMinutes: null, ...o } as Omit<ApiCloudPass, 'says'>;
  return { ...p, says: sayPass(p) };
};

describe('a reading in words', () => {
  it('says what stood over the place, with what this channel cannot tell', () => {
    expect(sayReading({ overK: 220, kind: 'very-cold' })).toBe('Cloud tops at −53 °C stood over the place: thick high cloud, or the top of a dense, high plume. A thermal satellite sees no fire through that.');
    expect(sayReading({ overK: 245, kind: 'cold' })).toMatch(/^Cloud at −28 °C stood over the place\. Thick cloud hides a fire/);
    expect(sayReading({ overK: 265, kind: 'cool' })).toMatch(/^−8 °C over the place: cloud is likely, or the ground was this cold\./);
    expect(sayReading({ overK: 285.8, kind: 'warm' })).toBe('13 °C over the place: no cold cloud. Clear sky, or low or thin cloud: this channel cannot tell which.');
    expect(sayReading({ overK: null, kind: 'no-data' })).toBe('The scan holds no reading at the place.');
  });
});

describe('a pass in words', () => {
  it('says the finding’s own pass saw its first hotspots', () => {
    expect(pass({ finding: true, saw: 'hotspots', hotspots: 6, from: '2025-04-26T22:54:00.000Z', to: '2025-04-26T23:00:00.000Z' }).says).toBe('NOAA-20 passed from 22:54 to 23:00 UTC and saw the finding’s first hotspots: 6 within 3 km.');
  });

  it('says a pass that saw nothing is not evidence where cold cloud stood over the place', () => {
    expect(pass({ reading: reading(240, 'cold') }).says).toBe('NOAA-20 passed from 08:48 to 08:54 UTC and saw no hotspot within 3 km. Cold cloud stood over the place, so that is not evidence that nothing burned.');
    expect(pass({ reading: reading(285.8, 'warm') }).says).toMatch(/saw no hotspot within 3 km\. The scan shows no cold cloud over the place; low cloud or thick smoke cannot be ruled out\.$/);
    expect(pass({ reading: reading(265, 'cool') }).says).toMatch(/Cloud may have stood over the place; the scan cannot settle it\.$/);
    expect(pass({}).says).toMatch(/No geostationary scan of that time is held, so whether cloud hid the place is not known\.$/);
    expect(pass({ saw: 'between' }).says).toMatch(/whether this pass saw them is not kept\.$/);
  });

  it('says what a pass that saw nothing at the place saw farther out', () => {
    expect(pass({ farther: { count: 1, nearestKm: 5.62, time: '2025-04-26T08:50:00.000Z' }, reading: reading(285.8, 'warm') }).says).toBe(
      'NOAA-20 passed from 08:48 to 08:54 UTC and saw no hotspot within 3 km, but one 5.6 km away at 08:50 UTC. The scan shows no cold cloud over the place; low cloud or thick smoke cannot be ruled out.',
    );
    expect(pass({ farther: { count: 4, nearestKm: 12.4, time: '2025-04-26T08:51:00.000Z' } }).says).toMatch(/saw no hotspot within 3 km, but 4 within 25 km, the nearest 12 km away at 08:51 UTC\. No geostationary/);
  });

  it('counts only cold and very cold readings as hiding the place', () => {
    expect([reading(220, 'very-cold'), reading(245, 'cold'), reading(265, 'cool'), reading(290, 'warm'), null].map(hidden)).toEqual([true, true, false, false, false]);
  });
});

describe('the line for the finding’s panel', () => {
  const first = pass({ finding: true, saw: 'hotspots', hotspots: 6, from: '2025-04-26T22:54:00.000Z', to: '2025-04-26T23:00:00.000Z' });

  it('counts the passes before the first hotspots, and says what stood over the place at each that saw nothing', () => {
    expect(summarise([pass({ reading: reading(285.8, 'warm') }), pass({ from: '2025-04-26T21:12:00.000Z', to: '2025-04-26T21:18:00.000Z', reading: reading(257, 'cool') }), first])).toBe(
      'NOAA-20 passed over the place twice in the 24 hours before the first hotspots and saw none there. Over the place then: no cold cloud at 08:48 UTC; possibly cloud at 21:12 UTC.',
    );
    expect(summarise([pass({ reading: reading(240, 'cold') }), first])).toBe('NOAA-20 passed over the place once in the 24 hours before the first hotspots and saw none there. Over the place then: cold cloud at 08:48 UTC.');
    expect(summarise([pass({ saw: 'hotspots', hotspots: 2 }), pass({ from: '2025-04-26T21:12:00.000Z', reading: reading(220, 'very-cold') }), first])).toMatch(/twice .* and saw none there once\. Over the place then: cold cloud at 21:12 UTC\.$/);
    expect(summarise([pass({}), first])).toMatch(/Over the place then: no scan held at 08:48 UTC\.$/);
    expect(summarise([pass({ farther: { count: 1, nearestKm: 5.6, time: '2025-04-26T08:50:00.000Z' }, reading: reading(285.8, 'warm') }), first])).toBe(
      'NOAA-20 passed over the place once in the 24 hours before the first hotspots and saw none there, but one 5.6 km away at 08:50 UTC. Over the place then: no cold cloud at 08:48 UTC.',
    );
    const at = (hhmm: string, r: ApiCloudReading | null) => pass({ from: `2024-09-17T${hhmm}:00.000Z`, reading: r });
    expect(summarise([at('01:30', reading(281, 'warm')), at('09:42', reading(294, 'warm')), at('11:24', reading(293, 'warm')), first])).toBe('NOAA-20 passed over the place 3 times in the 24 hours before the first hotspots and saw none there. Over the place then: no cold cloud each time.');
    expect(summarise([at('01:30', reading(281, 'warm')), at('09:42', reading(240, 'cold')), at('11:24', reading(293, 'warm')), first])).toMatch(/Over the place then: no cold cloud at 01:30 and 11:24 UTC; cold cloud at 09:42 UTC\.$/);
    expect(summarise([pass({ saw: 'hotspots', hotspots: 1 }), first])).toMatch(/and saw hotspots within 3 km each time\.$/);
    expect(summarise([first])).toBe('NOAA-20 made no other pass over the place in the 24 hours before the first hotspots.');
  });

});

describe('the hotspots a pass made', () => {
  it('takes the same satellite’s detections acquired within the pass, FIRMS’s minutes cut', () => {
    const ds = [
      { time: '2025-04-26T08:48:00.000Z', lat: 27.12, lon: 56.07, satellite: 'NOAA-20' },
      { time: '2025-04-26T08:47:00.000Z', lat: 27.12, lon: 56.07, satellite: 'NOAA-20' },
      { time: '2025-04-26T08:50:00.000Z', lat: 27.12, lon: 56.07, satellite: 'NOAA-21' },
      { time: '2025-04-26T08:55:00.000Z', lat: 27.12, lon: 56.07, satellite: 'NOAA-20' },
    ];
    expect(detectionsIn({ from: '2025-04-26T08:48:12.000Z', to: '2025-04-26T08:54:00.000Z' }, 'NOAA-20', ds).map((d) => d.time)).toEqual(['2025-04-26T08:48:00.000Z']);
  });
});
