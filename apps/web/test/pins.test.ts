/**
 * The numbered pins: where their labels go, and the words that name what
 * the brief raises. Positions are in CSS pixels on a 795 by 389 map, the
 * size the Map screen has on a 1440 by 900 laptop.
 */
import { describe, expect, it } from 'vitest';
import type { ApiMapBusy, ApiMapOverview, ApiMapRaised } from '@tesserae/core';
import { LABEL_W, MAX_LABELS, PIN_R, controlsOn, labelHeight, leader, placeLabels, type Rect } from '../src/pages/map/pins';
import { beforeWindow, busiestShown, headlineOf, moreOf, windowLine, windowOf } from '../src/pages/map/raised';

const box = { w: 795, h: 389 };
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (r: Rect) => r.x >= 4 && r.y >= 4 && r.x + r.w <= box.w - 4 && r.y + r.h <= box.h - 4;
const zoom: Rect = { x: box.w - 52, y: 0, w: 52, h: 120 };

describe('pin labels', () => {
  it('puts each label beside its pin, inside the map, clear of the zoom buttons, the other labels and every pin', () => {
    // The two pins in the stored samples (North Sea, Gulf of Oman), and two more close by.
    const pins = [
      { x: 418, y: 50, what: 'Ship stopped at sea: ANATOLY KOLODKIN' },
      { x: 525, y: 127, what: 'GNSS interference, Arabian Sea and Gulf of Oman: warned of and measured' },
      { x: 430, y: 70, what: 'Strong earthquake' },
      { x: 785, y: 375, what: 'In the corner' },
    ];
    const labels = placeLabels(pins, box);
    expect(labels.every((r) => r !== null)).toBe(true);
    labels.forEach((r, i) => {
      expect(inside(r!), `label ${i + 1}`).toBe(true);
      expect(overlaps(r!, zoom), `label ${i + 1}`).toBe(false);
      expect(r!.w).toBe(LABEL_W);
      expect(r!.h).toBe(labelHeight(pins[i]!.what));
      for (const [j, o] of labels.entries()) if (j !== i) expect(overlaps(r!, o!), `labels ${i + 1} and ${j + 1}`).toBe(false);
      for (const p of pins) expect(overlaps(r!, { x: p.x - PIN_R, y: p.y - PIN_R, w: 2 * PIN_R, h: 2 * PIN_R })).toBe(false);
    });
    // With nothing to avoid, the nearest place wins: the label touches its pin's gap, no further.
    const l = leader(pins[0]!, labels[0]!)!;
    expect(Math.hypot(l.x2 - pins[0]!.x, l.y2 - pins[0]!.y)).toBeLessThanOrEqual(20);
  });

  it('moves a label off what it would hide, a little further from its pin', () => {
    const pin = { x: 400, y: 200, what: 'Ship stopped at sea' };
    const near = placeLabels([pin], box)[0]!;
    // Say everything right of the pin is busy: the label goes left.
    const left = placeLabels([pin], box, (r) => (r.x + r.w > pin.x ? 10 : 0))[0]!;
    expect(left.x + left.w).toBeLessThanOrEqual(pin.x);
    expect(near).not.toEqual(left);
  });

  it('on a phone, keeps labels off the Layers button top left and the zoom buttons bottom right', () => {
    const phone = { w: 358, h: 403 };
    const controls = controlsOn(phone, true);
    // A pin near each corner the buttons hold: left alone, each label's nearest place would cover a button.
    const pins = [
      { x: 90, y: 80, what: 'Ship stopped at sea' },
      { x: 280, y: 330, what: 'GNSS interference' },
    ];
    const free = placeLabels(pins, phone, undefined, []);
    expect(free.every((r) => r !== null && controls.some((c) => overlaps(r, c)))).toBe(true);
    const labels = placeLabels(pins, phone, undefined, controls);
    expect(labels.every((r) => r !== null)).toBe(true);
    for (const r of labels) for (const c of controls) expect(overlaps(r!, c)).toBe(false);
    // The buttons are 44 pixels tall, large enough to tap.
    expect(controls.every((c) => c.h >= 44)).toBe(true);
  });

  it('on a phone, labels a pin near the middle too, above or below it and slid to stay in the map', () => {
    const phone = { w: 356, h: 386 };
    // Too far right for the label to go left of it, too far left for it to go right.
    const pin = { x: 253, y: 250, what: 'GNSS interference, Arabian Sea and Gulf of Oman: warned of and measured' };
    const r = placeLabels([pin], phone, undefined, controlsOn(phone, true))[0];
    expect(r).not.toBeNull();
    expect(r!.x).toBeGreaterThanOrEqual(4);
    expect(r!.x + r!.w).toBeLessThanOrEqual(phone.w - 4);
    expect(r!.y + r!.h <= pin.y - PIN_R || r!.y >= pin.y + PIN_R).toBe(true);
  });

  it('labels six at most, and none on a map too small to hold one', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ x: 60 + i * 85, y: 30 + (i % 3) * 140, what: `Item ${i + 1}` }));
    const labels = placeLabels(many, box);
    expect(labels.slice(MAX_LABELS).every((r) => r === null)).toBe(true);
    expect(placeLabels([{ x: 50, y: 50, what: 'Item' }], { w: 200, h: 100 })).toEqual([null]);
  });

  it('draws the line from the pin’s edge to the nearest point of its label, and none when they touch', () => {
    const l = leader({ x: 100, y: 100 }, { x: 140, y: 80, w: LABEL_W, h: 61 })!;
    expect(l.x2).toBe(140);
    expect(l.y2).toBe(100);
    expect(l.x1).toBe(100 + PIN_R);
    expect(leader({ x: 100, y: 100 }, { x: 110, y: 80, w: LABEL_W, h: 61 })).toBeNull();
  });
});

const raised = (n: number, short: string, extra: Partial<ApiMapRaised> = {}): ApiMapRaised => ({
  n,
  subjectId: `s${n}`,
  severity: 'elevated',
  layer: 'findings',
  mark: { kind: 'point', id: `m${n}` },
  lat: 0,
  lon: 0,
  iso2: null,
  what: short,
  short,
  where: null,
  near: null,
  time: null,
  basis: null,
  headline: short,
  ...extra,
});
const overview = (...r: ApiMapRaised[]) => ({ raised: r, offMap: [], busiest: [], busiestMethod: [] }) as unknown as ApiMapOverview;

describe('the words', () => {
  it('names up to three raised items in the headline, keeps acronyms, and counts more', () => {
    expect(headlineOf(undefined)).toBe('Map');
    expect(headlineOf(overview())).toBe('Nothing the brief raises has a place on the map');
    expect(headlineOf(overview(raised(1, 'Ship stopped at sea')))).toBe('1 raised on the map: ship stopped at sea');
    expect(headlineOf(overview(raised(1, 'Ship stopped at sea'), raised(2, 'GNSS warning measured')))).toBe('2 raised on the map: ship stopped at sea and GNSS warning measured');
    expect(headlineOf(overview(raised(1, 'A'), raised(2, 'B'), raised(3, 'Raised radiation')))).toBe('3 raised on the map: a, b, and raised radiation');
    expect(headlineOf(overview(...[1, 2, 3, 4].map((n) => raised(n, 'X'))))).toBe('4 raised on the map');
  });

  it('says where, the UTC day and the kinds of evidence in a pin’s second line, leaving out what is not known', () => {
    const now = new Date('2026-12-21T12:00:00Z');
    expect(moreOf(raised(1, 'Ship stopped at sea', { where: '56.14° N, 6.39° E', time: '2026-12-15T05:10:07.000Z', basis: 'signals + financial' }), now)).toBe('56.14° N, 6.39° E · 15 Dec UTC · signals + financial');
    expect(moreOf(raised(2, 'GNSS', { time: '2025-12-15T00:00:00.000Z', basis: 'published reporting + signals' }), now)).toBe('15 Dec 2025 UTC · published reporting + signals');
    expect(moreOf(raised(3, 'Outage'), now)).toBe('');
  });

  it('says where in words, from the place names, in the headline and the second line', () => {
    const now = new Date('2026-12-21T12:00:00Z');
    const sea = { words: 'North Sea', short: 'in the North Sea', area: 'North Sea', areaKind: 'sea' as const, town: null };
    const town = { words: 'near Al Fujayrah, United Arab Emirates', short: 'near Al Fujayrah', area: 'United Arab Emirates', areaKind: 'country' as const, town: { name: 'Al Fujayrah', country: 'United Arab Emirates', km: 0 } };
    const ship = raised(1, 'Ship stopped at sea', { near: sea, where: '56.14° N, 6.39° E', time: '2026-12-15T05:10:07.000Z' });
    const gnss = raised(2, 'GNSS warning measured', { near: town });
    expect(headlineOf(overview(ship, gnss))).toBe('2 raised on the map: ship stopped at sea in the North Sea and GNSS warning measured near Al Fujayrah');
    // Three or more are named without places, to keep the headline short.
    expect(headlineOf(overview(ship, gnss, raised(3, 'Raised radiation')))).toBe('3 raised on the map: ship stopped at sea, GNSS warning measured, and raised radiation');
    expect(moreOf(ship, now)).toBe('North Sea · 56.14° N, 6.39° E · 15 Dec UTC');
  });

  it('shows a few spoofing places and fills the rest with the largest interference groups, for the layers that are on', () => {
    const busy = (layer: 'gnss' | 'spoofing', rank: number) => ({ id: `${layer}:${rank}`, layer, rank }) as ApiMapBusy;
    const all = [...[1, 2, 3, 4, 5, 6, 7, 8].map((r) => busy('gnss', r)), ...[1, 2, 3].map((r) => busy('spoofing', r))];
    expect(busiestShown(all, () => true).map((b) => b.id)).toEqual(['gnss:1', 'gnss:2', 'gnss:3', 'gnss:4', 'gnss:5', 'spoofing:1', 'spoofing:2', 'spoofing:3']);
    expect(busiestShown(all, (l) => l === 'gnss')).toHaveLength(8);
    expect(busiestShown(all, (l) => l === 'spoofing').map((b) => b.id)).toEqual(['spoofing:1', 'spoofing:2', 'spoofing:3']);
    expect(busiestShown(all, () => false)).toEqual([]);
  });
});

describe('the window line', () => {
  const now = new Date('2026-12-21T12:00:00Z');
  const w = { id: '7d' as const, label: '7 days', from: '2026-12-11T17:25:00Z', to: '2026-12-18T17:25:00Z', anchored: 'newest-held' as const };

  it('says how far back the map looks and where it ends: the newest data held for samples, now otherwise', () => {
    expect(windowLine(undefined, 'utc', now)).toBe('Map');
    expect(windowLine(w, 'utc', now)).toBe('Map · 7 days to the newest data held, 18 Dec 17:25 UTC');
    expect(windowLine({ ...w, id: '24h', label: '24 hours', anchored: 'now', to: '2026-12-21T12:00:00Z' }, 'utc', now)).toBe('Map · the last 24 hours, to 21 Dec 12:00 UTC');
    expect(windowLine({ ...w, id: 'all', label: 'all held', from: null }, 'utc', now)).toBe('Map · everything held');
  });

  it('reads the window from the address, 7 days when it names none or one not offered', () => {
    expect(windowOf('24h')).toBe('24h');
    expect(windowOf(null)).toBe('7d');
    expect(windowOf('1y')).toBe('7d');
  });

  it('marks a raised item older than the window, which stays pinned', () => {
    expect(beforeWindow(raised(1, 'Ship', { time: '2026-12-10T00:00:00Z' }), w)).toBe(true);
    expect(beforeWindow(raised(1, 'Ship', { time: '2026-12-15T00:00:00Z' }), w)).toBe(false);
    expect(beforeWindow(raised(1, 'Ship', { time: '2026-12-10T00:00:00Z' }), { ...w, from: null })).toBe(false);
  });
});
