/**
 * Place names on the map: which show at a zoom and where they fit, how a
 * place is framed, and finding a place by name or position.
 */
import { describe, expect, it } from 'vitest';
import type { ApiMapNames, ApiMapTowns } from '@tesserae/core';
import { clampView, findPlaces, fitNames, fitView, fold, homeOf, homeView, nameBox, nameCandidates, parsePosition, zoomLevel } from '../src/pages/map/names';

const names: ApiMapNames = {
  note: '',
  countries: [
    ['Brazil', 'BR', -49.56, -12.1, 1.7, 2],
    ['Russia', 'RU', 44.69, 58.25, 1.7, 2],
    ['Luxembourg', 'LU', 6.07, 49.73, 5.7, 6],
  ],
  seas: [
    ['North Atlantic Ocean', 'ocean', -38.97, 13.7, 1, 0, -81.52, 0.02, 6.56, 68.44],
    ['Baltic Sea', 'sea', 19, 55.89, 4, 2, 12.06, 53.92, 23.48, 59.82],
  ],
};
const towns: ApiMapTowns = {
  note: '',
  towns: [
    ['Moscow', 55.754, 37.614, 0, 1.7, 'Russia', null],
    ['Århus', 56.157, 10.211, 6, 6.1, 'Denmark', 'Arhus|Aarhus'],
    ['Al Fujayrah', 25.123, 56.337, 7, 6.7, 'United Arab Emirates', 'Fujairad'],
  ],
};

describe('place names', () => {
  it('matches the zoom Natural Earth gives its names in: a map 1,024 pixels wide is zoom 2', () => {
    expect(zoomLevel(1024, 1)).toBe(2);
    expect(zoomLevel(1024, 4)).toBe(4);
  });

  it('offers the names for a zoom, most important first, and towns only once zoomed in', () => {
    const world = nameCandidates(names, towns, 2);
    expect(world.map((c) => c.text)).toEqual(['North Atlantic Ocean', 'Brazil', 'Russia']);
    const closer = nameCandidates(names, towns, 4.5);
    expect(closer.map((c) => c.text)).toEqual(['North Atlantic Ocean', 'Brazil', 'Russia', 'Moscow', 'Baltic Sea']);
    // Far in, the oceans go and the small places come.
    expect(nameCandidates(names, towns, 6.5).map((c) => c.text)).toEqual(['Brazil', 'Russia', 'Moscow', 'Baltic Sea', 'Luxembourg', 'Århus', 'Al Fujayrah']);
    expect(nameCandidates(null, null, 3)).toEqual([]);
  });

  it('keeps a name only where it overlaps nothing before it and lies wholly in view', () => {
    const at = (text: string, x: number, y: number) => ({ text, kind: 'country' as const, x, y });
    const kept = fitNames([at('FIRST', 100, 100), at('CLASH', 104, 102), at('EDGE', 2, 50), at('APART', 300, 100), at('UNDER', 500, 100)], [{ x: 480, y: 90, w: 60, h: 30 }], { w: 600, h: 300 });
    expect(kept.map((k) => k.text)).toEqual(['FIRST', 'APART']);
    // A town's name starts just right of its dot; a country's is centred on its point.
    expect(nameBox({ text: 'Moscow', kind: 'town' }, 100, 50).x).toBe(104);
    const b = nameBox({ text: 'RUSSIA', kind: 'country' }, 100, 50);
    expect(b.x + b.w / 2).toBeCloseTo(100);
  });

  it('frames a box of longitude and latitude, filling most of the map, never beyond the zoom limit', () => {
    // A flat projection: 2 units a degree, centred.
    const project = (p: [number, number]): [number, number] => [480 + p[0] * 2, 235 - p[1] * 2];
    const v = fitView(project, [0, 0, 40, 20], { w: 960, h: 470 }, 16);
    expect(v.k).toBeCloseTo(0.8 * Math.min(960 / 80, 470 / 40));
    // The box's middle lands in the middle of the map.
    expect(v.x + (480 + 40) * v.k).toBeCloseTo(480);
    expect(fitView(project, [10, 10, 10.01, 10.01], { w: 960, h: 470 }, 16).k).toBe(16);
    // The whole world, as the map draws it, is the view from which zooming starts.
    const world = (p: [number, number]): [number, number] => [480 + (p[0] * 476) / 180, 235 - (p[1] * 231) / 90];
    expect(fitView(world, [-180, -90, 180, 90], { w: 960, h: 470 }, 16)).toEqual({ k: 1, x: 0, y: 0 });
  });

  it('keeps a view on the world, and on a map taller than the world puts the world in the middle', () => {
    const wide = { w: 960, h: 470 };
    // Never further out than the whole world, never further in than the limit, never past an edge.
    expect(clampView({ k: 0.5, x: 30, y: 30 }, wide, wide, 16)).toEqual({ k: 1, x: 0, y: 0 });
    expect(clampView({ k: 40, x: 0, y: 0 }, wide, wide, 16).k).toBe(16);
    expect(clampView({ k: 2, x: -5000, y: 100 }, wide, wide, 16)).toEqual({ k: 2, x: -960, y: 0 });
    // A phone's map is taller than the world drawn at the whole-world zoom: it sits in the middle, not at the top.
    const tall = { w: 960, h: 1300 };
    expect(clampView({ k: 1, x: 0, y: 0 }, tall, wide, 16)).toEqual({ k: 1, x: 0, y: (1300 - 470) / 2 });
    // Zoomed in far enough, it fills the height and moves as far as its edges again.
    expect(clampView({ k: 4, x: -100, y: 50 }, tall, wide, 16)).toEqual({ k: 4, x: -100, y: 0 });
    expect(clampView({ k: 4, x: -100, y: -2000 }, tall, wide, 16).y).toBe(1300 - 470 * 4);
  });

  it('opens a phone’s map on the pins and the busiest groups, with a margin, and on nothing when there is nothing', () => {
    const pins = [
      { lat: 56.6, lon: 3.1 },
      { lat: 24.8, lon: 57.9 },
      { lat: null, lon: null },
    ];
    homeOf(pins, [{ bounds: [36, 33, 37, 34] }])!.forEach((d, i) => expect(d).toBeCloseTo([0.1, 21.8, 60.9, 59.6][i]!));
    expect(homeOf([], [])).toBeNull();
    // Never past the poles the map draws or the date line.
    expect(homeOf([{ lat: 84, lon: 179 }], [])).toEqual([176, 81, 180, 85]);
  });

  it('on a tall map, zooms in on what is going on until it fills the height, as far as every pin stays in view', () => {
    // A flat projection: 2 units a degree, centred on 0°, 0°.
    const project = (p: [number, number]): [number, number] => [480 + p[0] * 2, 235 - p[1] * 2];
    const tall = { w: 960, h: 1300 };
    const world = { w: 960, h: 470 };
    // From the North Sea to the Bay of Bengal: a wide box, its pins not quite at its ends.
    const pins: [number, number][] = [project([3, 56]), project([100, 20])];
    const box: [number, number, number, number] = [0, 17, 120, 59];
    const v = homeView(project, box, pins, tall, world, 6);
    // Fitting the width alone would leave most of the map empty; the view is zoomed in further than that.
    expect(v.k).toBeGreaterThan((0.92 * 960) / 240);
    expect(v.k).toBeCloseTo((0.84 * 960) / 194);
    // Every pin stays inside the map, clear of its edges.
    for (const [x, y] of pins) {
      const sx = v.x + x * v.k;
      const sy = v.y + y * v.k;
      expect(sx).toBeGreaterThan(0.07 * 960);
      expect(sx).toBeLessThan(0.93 * 960);
      expect(sy).toBeGreaterThan(0);
      expect(sy).toBeLessThan(1300);
    }
    // A box taller than the map has room for is fitted to the height, as fitView would.
    const high = homeView(project, [0, 0, 40, 60], [project([20, 30])], world, world, 16);
    expect(high.k).toBeCloseTo((0.8 * 470) / 120);
    // Never closer than the limit, and a single pin is centred.
    const one = homeView(project, [54.9, 21.8, 60.9, 27.8], [project([57.9, 24.8])], tall, world, 6);
    expect(one.k).toBe(6);
    expect(one.x + project([57.9, 24.8])[0] * 6).toBeCloseTo(480, 0);
  });

  it('reads a position typed in degrees, latitude first, and nothing else', () => {
    expect(parsePosition('25.12, 56.33')).toEqual({ lat: 25.12, lon: 56.33 });
    expect(parsePosition('25.12 56.33')).toEqual({ lat: 25.12, lon: 56.33 });
    expect(parsePosition('25.12° N, 56.33° E')).toEqual({ lat: 25.12, lon: 56.33 });
    expect(parsePosition('33.9S 18.4E')).toEqual({ lat: -33.9, lon: 18.4 });
    expect(parsePosition('-33.9, -70.6')).toEqual({ lat: -33.9, lon: -70.6 });
    expect(parsePosition('95, 10')).toBeNull();
    expect(parsePosition('Moscow')).toBeNull();
  });

  it('finds countries, seas and towns by the start of a name or a word, accents aside, and a position first of all', () => {
    const bounds = () => null;
    expect(findPlaces('mosc', names, towns, bounds).map((h) => [h.name, h.kind])).toEqual([['Moscow', 'Town in Russia']]);
    expect(findPlaces('aarhus', names, towns, bounds).map((h) => h.name)).toEqual(['Århus']);
    expect(findPlaces('arhus', names, towns, bounds).map((h) => h.name)).toEqual(['Århus']);
    expect(findPlaces('baltic', names, towns, bounds)[0]).toEqual({ name: 'Baltic Sea', kind: 'Sea', bounds: [12.06, 53.92, 23.48, 59.82], point: null });
    expect(findPlaces('atlantic', names, towns, bounds).map((h) => h.name)).toEqual(['North Atlantic Ocean']);
    expect(findPlaces('russia', names, towns, () => [27, 41, 180, 82])[0]).toMatchObject({ name: 'Russia', kind: 'Country', bounds: [27, 41, 180, 82] });
    expect(findPlaces('25.12, 56.33', names, towns, bounds)[0]).toMatchObject({ name: '25.12° N, 56.33° E', kind: 'Position', point: { lat: 25.12, lon: 56.33 } });
    expect(findPlaces('m', names, towns, bounds)).toEqual([]);
    expect(fold('Côte d’Ivoire')).toBe('cote d ivoire');
  });
});
