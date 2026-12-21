/**
 * Place names on the map: which show at a zoom and where they fit, how a
 * place is framed, and finding a place by name or position.
 */
import { describe, expect, it } from 'vitest';
import type { ApiMapNames, ApiMapTowns } from '@tesserae/core';
import { findPlaces, fitNames, fitView, fold, nameBox, nameCandidates, parsePosition, zoomLevel } from '../src/pages/map/names';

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
