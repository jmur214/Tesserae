/**
 * The pins: where their labels go, and the words that name what the brief
 * raises. Positions are in CSS pixels on a 1158 by 485 map, the size the
 * Map screen has in a browser window on a 1440 by 900 laptop.
 */
import { describe, expect, it } from 'vitest';
import type { ApiMapBusy, ApiMapOverview, ApiMapRaised } from '@tesserae/core';
import { LABEL_H, LABEL_H1, MAX_LABELS, PIN_R, controlsOn, crosses, leader, meet, placeLabels, sameSpot, type Labelled, type Rect } from '../src/pages/map/pins';
import { beforeWindow, busiestShown, headlineOf, labelOf, moreOf, windowLine, windowOf } from '../src/pages/map/raised';

const box = { w: 1158, h: 485 };
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (r: Rect) => r.x >= 4 && r.y >= 4 && r.x + r.w <= box.w - 4 && r.y + r.h <= box.h - 4;
const zoom: Rect = { x: box.w - 52, y: 0, w: 52, h: 120 };
/** A pin whose full label is `w` wide, with a shorter one to fall back on. */
const pin = (x: number, y: number, w = 150): Labelled => ({ x, y, sizes: [{ w, h: LABEL_H }, { w: 70, h: LABEL_H1 }] });

describe('pin labels', () => {
  it('puts each label beside its pin, inside the map, clear of the zoom buttons, the other labels and every pin', () => {
    const pins = [pin(595, 50), pin(750, 160, 190), pin(607, 78), pin(1146, 470)];
    const labels = placeLabels(pins, box);
    expect(labels.every((r) => r !== null)).toBe(true);
    labels.forEach((r, i) => {
      expect(inside(r!), `label ${i + 1}`).toBe(true);
      expect(overlaps(r!, zoom), `label ${i + 1}`).toBe(false);
      expect({ w: r!.w, h: r!.h }).toEqual(pins[i]!.sizes[r!.size]);
      for (const [j, o] of labels.entries()) if (j !== i) expect(overlaps(r!, o!), `labels ${i + 1} and ${j + 1}`).toBe(false);
      for (const p of pins) expect(overlaps(r!, { x: p.x - PIN_R, y: p.y - PIN_R, w: 2 * PIN_R, h: 2 * PIN_R })).toBe(false);
    });
    // With nothing to avoid, the nearest place wins, with the full label: it stands beside its pin and needs no line.
    expect(labels[0]!.size).toBe(0);
    expect(leader(pins[0]!, labels[0]!)).toBeNull();
  });

  it('draws no line across a label already placed, and knows when two lines cross', () => {
    const p = pin(600, 240);
    const name: Rect = { x: 620, y: 190, w: 200, h: 100 };
    const r = placeLabels([p], box, (c) => (c.x + c.w > 600 && c.y > 150 && c.y < 300 ? 0 : 5), [name])[0]!;
    expect(overlaps(r, name)).toBe(false);
    const l = leader(p, r);
    expect(!l || !crosses(l, name)).toBe(true);
    const a = { x1: 0, y1: 0, x2: 10, y2: 10 };
    expect(meet(a, { x1: 0, y1: 10, x2: 10, y2: 0 })).toBe(true);
    expect(meet(a, { x1: 0, y1: 5, x2: 3, y2: 10 })).toBe(false);
  });

  it('moves a label off what it would hide, a little further from its pin', () => {
    const p = pin(600, 240);
    const near = placeLabels([p], box)[0]!;
    // Say everything right of the pin is busy: the label goes left.
    const left = placeLabels([p], box, (r) => (r.x + r.w > p.x ? 10 : 0))[0]!;
    expect(left.x + left.w).toBeLessThanOrEqual(p.x);
    expect(near).not.toEqual(left);
  });

  it('gives a pin with no room for its full label its place alone, and none when that does not fit either', () => {
    // Walls round the pin leave a gap 90 wide on its right.
    const p = pin(600, 240);
    const walls: Rect[] = [
      { x: 0, y: 0, w: 580, h: 485 },
      { x: 710, y: 0, w: 448, h: 485 },
      { x: 580, y: 0, w: 130, h: 215 },
      { x: 580, y: 265, w: 130, h: 220 },
    ];
    expect(placeLabels([p], box, undefined, walls)[0]).toMatchObject({ size: 1, w: 70, h: LABEL_H1 });
    expect(placeLabels([p], box, undefined, [...walls, { x: 640, y: 215, w: 70, h: 50 }])).toEqual([null]);
  });

  it('never draws a label’s line across another label or pin', () => {
    // A tight cluster, as round the eastern Mediterranean.
    const pins = [pin(600, 200), pin(640, 215), pin(620, 245), pin(665, 250), pin(585, 240), pin(650, 180)];
    const labels = placeLabels(pins, box);
    expect(labels.filter(Boolean).length).toBeGreaterThanOrEqual(5);
    labels.forEach((r, i) => {
      const l = r && leader(pins[i]!, r);
      if (!l) return;
      for (let t = 0.02; t < 0.99; t += 0.02) {
        const at = { x: l.x1 + (l.x2 - l.x1) * t, y: l.y1 + (l.y2 - l.y1) * t };
        for (const [j, o] of labels.entries()) if (o && j !== i) expect(at.x > o.x && at.x < o.x + o.w && at.y > o.y && at.y < o.y + o.h, `line ${i + 1}, label ${j + 1}`).toBe(false);
        for (const [j, p] of pins.entries()) if (j !== i) expect(Math.hypot(at.x - p.x, at.y - p.y), `line ${i + 1}, pin ${j + 1}`).toBeGreaterThan(PIN_R);
      }
    });
  });

  it('leaves a pin under a card unlabelled: a label would point at nothing seen', () => {
    const card: Rect = { x: 760, y: 0, w: 360, h: 485 };
    const labels = placeLabels([pin(700, 200), pin(900, 200)], box, undefined, [card]);
    expect(labels[0]).not.toBeNull();
    expect(overlaps(labels[0]!, card)).toBe(false);
    expect(labels[1]).toBeNull();
  });

  it('on a phone, keeps labels off the Layers button top left and the zoom buttons bottom right', () => {
    const phone = { w: 358, h: 403 };
    const controls = controlsOn(phone, true);
    // Beside each corner the buttons hold: left alone, each label's nearest place would cover a button.
    const pins = [pin(135, 30), pin(200, 370)].map((p, i) => ({ ...p, sizes: [{ w: i ? 140 : 110, h: LABEL_H }] }));
    const labels = placeLabels(pins, phone, undefined, controls);
    expect(labels.every((r) => r !== null)).toBe(true);
    for (const r of labels) for (const c of controls) expect(overlaps(r!, c)).toBe(false);
    // The buttons are 44 pixels tall, large enough to tap.
    expect(controls.every((c) => c.h >= 44)).toBe(true);
  });

  it('on a phone, labels a pin near the middle too, above or below it and slid to stay in the map', () => {
    const phone = { w: 356, h: 386 };
    // Too far right for the label to go right of it, too far left for it to go left.
    const p = { x: 180, y: 250, sizes: [{ w: 180, h: LABEL_H }] };
    const r = placeLabels([p], phone, undefined, controlsOn(phone, true))[0];
    expect(r).not.toBeNull();
    expect(r!.x).toBeGreaterThanOrEqual(4);
    expect(r!.x + r!.w).toBeLessThanOrEqual(phone.w - 4);
    expect(r!.y + r!.h <= p.y - PIN_R || r!.y >= p.y + PIN_R).toBe(true);
  });

  it('labels every pin that has room, up to a limit, and none on a map too small to hold one', () => {
    const many = Array.from({ length: 20 }, (_, i) => pin(60 + (i % 5) * 200, 40 + Math.floor(i / 5) * 110, 120));
    const labels = placeLabels(many, box, undefined, []);
    expect(labels.slice(0, MAX_LABELS).every((r) => r !== null)).toBe(true);
    expect(labels.slice(MAX_LABELS).every((r) => r === null)).toBe(true);
    expect(placeLabels([pin(30, 20)], { w: 60, h: 40 }, undefined, [])).toEqual([null]);
  });

  it('knows the pins at one spot on screen, which share the first one’s label', () => {
    expect(sameSpot([{ x: 100, y: 100 }, { x: 300, y: 100 }, { x: 106, y: 104 }, { x: 100, y: 130 }, { x: 301, y: 99 }])).toEqual([0, 1, 0, 3, 1]);
  });

  it('draws the line from the pin’s edge to the nearest point of its label, and none when they touch', () => {
    const l = leader({ x: 100, y: 100 }, { x: 140, y: 80, w: 150, h: LABEL_H })!;
    expect(l.x2).toBe(140);
    expect(l.y2).toBe(100);
    expect(l.x1).toBe(100 + PIN_R);
    expect(leader({ x: 100, y: 100 }, { x: 117, y: 80, w: 150, h: LABEL_H })).toBeNull();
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
  kind: 'finding',
  tag: short,
  at: null,
  region: null,
  lasted: null,
  ...extra,
});
const overview = (...r: ApiMapRaised[]) => ({ raised: r, offMap: [], busiest: [], busiestMethod: [] }) as unknown as ApiMapOverview;

describe('the words', () => {
  it('says in the headline what is raised and where, by kind, in the brief’s order', () => {
    const out = (n: number, region: string) => raised(n, 'Internet outage', { kind: 'outage', region });
    const quake = (n: number, region: string | null, near: ApiMapRaised['near'] = null) => raised(n, 'M5.8 earthquake', { kind: 'quake', region, near });
    expect(headlineOf(undefined)).toBe('Map');
    expect(headlineOf(overview())).toBe('Nothing the brief raises has a place on the map');
    expect(headlineOf(overview(raised(1, 'Ship stopped at sea', { kind: 'ship' })))).toBe('Ship stopped at sea');
    expect(headlineOf(overview(out(1, 'Tunisia')))).toBe('Internet outage in Tunisia');
    expect(headlineOf(overview(out(1, 'Tunisia'), out(2, 'Brazil')))).toBe('Internet outages in Tunisia and Brazil');
    // Seven outages and two earthquakes, as on 22 December 2026: named however many there are.
    const seven = ['Tunisia', 'Brazil', 'Nigeria', 'Tanzania', 'Botswana', 'Venezuela', 'French Polynesia'].map((r, i) => out(i + 1, r));
    expect(headlineOf(overview(...seven, quake(8, 'Turkey'), quake(9, 'Japan')))).toBe('Internet outages in 7 countries and earthquakes (Turkey, Japan)');
  });

  it('does not tell what is older than the window as if it were from it, but an outage under way is current', () => {
    const window = { id: '24h' as const, label: '24 hours', from: '2026-12-21T18:00:00Z', to: '2026-12-22T18:00:00Z', anchored: 'now' as const };
    const within = (...r: ApiMapRaised[]) => ({ ...overview(...r), window }) as ApiMapOverview;
    // It began on 8 December and goes on: dated by its start, it is still from this day.
    const out = raised(1, 'Internet outage', { kind: 'outage', region: 'Tunisia', lasted: '13 days', time: '2026-12-08T23:20:00Z' });
    const ship = raised(2, 'Ship stopped at sea', { kind: 'ship', time: '2026-12-15T05:10:00Z' });
    expect(headlineOf(within(out))).toBe('Internet outage in Tunisia');
    expect(headlineOf(within(out, ship))).toBe('Internet outage in Tunisia. Still raised: ship stopped at sea');
    expect(headlineOf(within(ship))).toBe('Still raised from before: ship stopped at sea');
  });

  it('never counts two items in one place as two events: they may be one, told by two sources', () => {
    const near = { words: 'near Erciş, Turkey', short: 'near Erciş', area: 'Turkey', areaKind: 'country' as const, town: null };
    const two = [1, 2].map((n) => raised(n, 'M5.8 earthquake', { kind: 'quake', region: 'Turkey', near }));
    expect(headlineOf(overview(...two))).toBe('M5.8 earthquake near Erciş (2 items)');
  });

  it('names four kinds when there are more than five, and counts the rest', () => {
    const kinds = ['quake', 'flood', 'fire', 'ship', 'gnss', 'radio', 'radiation'] as const;
    const items = kinds.map((kind, i) => raised(i + 1, `Kind ${i + 1}`, { kind }));
    expect(headlineOf(overview(...items.slice(0, 5)))).toBe('Kind 1, kind 2, kind 3, kind 4 and kind 5');
    expect(headlineOf(overview(...items))).toBe('Kind 1, kind 2, kind 3, kind 4 and 3 more');
  });

  it('labels a pin with what it is, where, and how long it has lasted or its day', () => {
    const now = new Date('2026-12-21T12:00:00Z');
    expect(labelOf(raised(1, 'Internet outage', { at: 'Tunisia', region: 'Tunisia', lasted: '13 days', time: '2026-12-08T23:20:00Z' }), now)).toEqual({ tag: 'Internet outage', line: 'Tunisia · 13 days', brief: 'Internet outage' });
    expect(labelOf(raised(1, 'M5.8 earthquake', { at: '34 km ESE of Erciş, Turkey', region: 'Turkey', time: '2026-12-19T01:00:00Z' }), now)).toMatchObject({ line: 'near Erciş, Turkey · 19 Dec', brief: 'M5.8 earthquake' });
    // Further than 50 km is not near: said as the source says it.
    expect(labelOf(raised(1, 'M5.8 earthquake', { at: '120 km E of Kushiro, Japan', time: '2026-12-19T01:00:00Z' }), now).line).toBe('120 km E of Kushiro, Japan · 19 Dec');
    expect(labelOf(raised(1, 'Raised radiation'), now)).toEqual({ tag: 'Raised radiation', line: '', brief: 'Raised radiation' });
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
    expect(headlineOf(overview(ship, gnss))).toBe('Ship stopped at sea in the North Sea and GNSS warning measured near Al Fujayrah');
    expect(moreOf(ship, now)).toBe('North Sea · 56.14° N, 6.39° E · 15 Dec UTC');
  });

  it('names the deadliest fighting first, then the largest interference groups and a few spoofing places, for the layers that are on', () => {
    const busy = (layer: 'violence' | 'gnss' | 'spoofing', rank: number) => ({ id: `${layer}:${rank}`, layer, rank }) as ApiMapBusy;
    const all = [...[1, 2, 3, 4, 5, 6, 7, 8].map((r) => busy('violence', r)), ...[1, 2, 3, 4, 5, 6, 7, 8].map((r) => busy('gnss', r)), ...[1, 2, 3].map((r) => busy('spoofing', r))];
    expect(busiestShown(all, () => true).map((b) => b.id)).toEqual(['violence:1', 'violence:2', 'violence:3', 'violence:4', 'violence:5', 'violence:6', 'gnss:1', 'gnss:2', 'gnss:3', 'spoofing:1', 'spoofing:2']);
    expect(busiestShown(all, (l) => l === 'gnss')).toHaveLength(8);
    // With no interference to name, fighting has its room.
    expect(busiestShown(all, (l) => l === 'violence')).toHaveLength(8);
    expect(busiestShown(all, (l) => l === 'spoofing').map((b) => b.id)).toEqual(['spoofing:1', 'spoofing:2']);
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
