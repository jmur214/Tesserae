/**
 * The picture of the map's dense marks: each says what it is where there is
 * room and is a dot where there is not, and what is under the pointer is
 * found from the list it is drawn from, the top mark first, so hovering,
 * clicking and tapping work as on the marks that stay on the page.
 */
import type { ApiMapCell, ApiMapCountry, ApiMapLayerInfo, ApiMapPoint, ApiMapSymbol } from '@tesserae/core';
import { describe, expect, it } from 'vitest';
import { hexPath, pictureHits, picturedWords, type PictureBadge, type PictureCell, type PictureItems, type PicturePoint } from '../src/pages/map/MarkPicture';
import { SYMBOL_PATHS } from '../src/pages/map/symbol-paths';
import { FAMILIES, FAMILY, countryR, lookOf, roomFor, SYMBOL_WORDS, tagsFor } from '../src/pages/map/symbols';
import { spansTheWorld, tintsOf } from '../src/pages/map/WorldMap';

const layer = (id: string, symbol: ApiMapSymbol = 'quake') => ({ id, title: id, glyph: 'symbol', symbol }) as unknown as ApiMapLayerInfo;
const point = (layerId: string, id: string, x: number, y: number, r = 5, weight = 1): PicturePoint => ({
  kind: 'point',
  layer: layer(layerId),
  p: { id, label: id } as ApiMapPoint,
  x,
  y,
  r,
  weight,
  look: { form: 'badge', symbol: 'quake', family: 'hazard', r, dot: 2, heading: 0 },
});
const cell = (id: string, x0: number, y0: number, x1: number, y1: number): PictureCell => ({
  kind: 'cell',
  layer: layer('gnss', 'gnss'),
  c: { id, label: id } as ApiMapCell,
  ring: new Float64Array([x0, y0, x1, y0, x1, y1, x0, y1]),
  box: [x0, y0, x1, y1],
  style: 'cell',
});
const badge = (id: string, x: number, y: number, r = 5, weight = 1, apart?: number): PictureBadge => ({
  kind: 'badge',
  layer: layer('gnss', 'gnss'),
  of: 'cell',
  id,
  title: id,
  text: null,
  x,
  y,
  r,
  weight,
  look: { form: 'badge', symbol: 'gnss', family: 'gps', r, dot: 0, heading: 0 },
  ...(apart ? { group: 'gnss', apart } : {}),
});
const items = (points: PicturePoint[], cells: PictureCell[], badges: PictureBadge[] = []): PictureItems => ({ points, cells, badges, groups: [], drawn: '' });
/** Every mark drawn as its picture. */
const all = (i: PictureItems) => new Set([...i.points, ...i.badges]);
const ids = (hits: ReturnType<typeof pictureHits>) => hits.map((h) => (h.kind === 'point' ? h.p.id : h.kind === 'badge' ? h.id : h.c.id));

describe('the map picture', () => {
  it('finds every mark at a place, the last drawn first, points over cells', () => {
    const i = items([point('quakes', 'a', 100, 50), point('spoofing', 'b', 101, 50), point('quakes', 'far', 300, 50)], [cell('under', 95, 45, 105, 55), cell('beside', 120, 45, 130, 55)]);
    expect(ids(pictureHits(i, all(i), 100, 50, 1, 1))).toEqual(['b', 'a', 'under']);
    // A few pixels of slack round a point, none round a cell the pointer is outside.
    expect(ids(pictureHits(i, all(i), 108, 50, 1, 1))).toEqual(['b', 'a']);
    expect(ids(pictureHits(i, all(i), 116, 50, 1, 1))).toEqual([]);
    expect(ids(pictureHits(i, all(i), 125, 50, 1, 1))).toEqual(['beside']);
  });

  it('finds a dot only where the dot is, under the pictures, and a cell by the picture standing on it', () => {
    const [shown, dot] = [point('violence', 'shown', 100, 50, 12), point('violence', 'dot', 104, 50, 12)];
    const b = badge('on-cell', 200, 50, 9);
    const i = items([shown, dot], [], [b]);
    const whole = new Set([shown, b]);
    expect(ids(pictureHits(i, whole, 104, 50, 1, 1))).toEqual(['shown', 'dot']);
    // Within the picture it would have had, but not on its dot.
    expect(ids(pictureHits(i, whole, 114, 50, 1, 1))).toEqual(['shown']);
    expect(ids(pictureHits(i, whole, 206, 50, 1, 1))).toEqual(['on-cell']);
    // A picture with no room for it is not there to be found.
    expect(ids(pictureHits(i, new Set([shown]), 206, 50, 1, 1))).toEqual([]);
  });

  it('keeps a mark its size on screen as the map zooms, so it is found only where it is drawn', () => {
    const i = items([point('quakes', 'a', 100, 50, 5)], []);
    // Zoomed in, the mark covers less of the map: at a scale of 4, its radius and slack are a quarter.
    expect(ids(pictureHits(i, all(i), 104, 50, 4, 0.25))).toEqual([]);
    expect(ids(pictureHits(i, all(i), 101.8, 50, 4, 0.25))).toEqual(['a']);
  });

  it('gives a finger more room than a mouse pointer', () => {
    const i = items([point('quakes', 'a', 100, 50, 5)], []);
    expect(ids(pictureHits(i, all(i), 115, 50, 1, 1))).toEqual([]);
    expect(ids(pictureHits(i, all(i), 115, 50, 1, 1, true))).toEqual(['a']);
  });

  it('still finds a cell a pixel wide at the whole-world view', () => {
    const i = items([], [cell('tiny', 100, 50, 100.4, 50.4)]);
    expect(ids(pictureHits(i, all(i), 101.5, 50.2, 1, 1))).toEqual(['tiny']);
    // Zoomed in, the cell is wide enough to be found only inside it.
    expect(ids(pictureHits(i, all(i), 101.5, 50.2, 1, 1 / 32))).toEqual([]);
  });

  it('draws a cell in the key as a hexagon', () => {
    expect(hexPath(0, 0, 1).match(/[ML]/g)).toHaveLength(6);
  });
});

describe('room for the pictures', () => {
  it('gives the weightiest its picture first, and leaves no two lying over one another', () => {
    const [small, large, beside] = [point('violence', 'small', 100, 50, 10, 1), point('violence', 'large', 105, 50, 10, 2), point('violence', 'beside', 130, 50, 10, 1)];
    expect(roomFor([small, large, beside], 1)).toEqual(new Set([large, beside]));
    // Zoomed in, they stand apart and both have room.
    expect(roomFor([small, large, beside], 5)).toEqual(new Set([small, large, beside]));
  });

  it('leaves the brief’s pins their room', () => {
    const a = point('quakes', 'a', 100, 50, 10, 9);
    expect(roomFor([a], 1, [{ x: 110, y: 50, r: 13 }]).size).toBe(0);
  });

  it('spaces the pictures on a layer’s cells, so a few say what the shading is', () => {
    const many = Array.from({ length: 40 }, (_, n) => badge(`c${n}`, n * 25, 50, 9, 1, 120));
    const shown = roomFor(many, 1);
    expect(shown.size).toBe(8);
    expect(picturedWords(shown)).toBe('gnss:8');
  });
});

describe('one mark for a country', () => {
  const at = (id: string, x: number, weight: number, r = 10): PictureBadge => ({ ...badge(`${id}@${x}`, x, 50, r, weight), stands: true, one: id });

  it('stands at the first of its places with room, and only there', () => {
    // Its largest place is under a pin: the next is used, and the third is not.
    const places = [at('NG', 100, 5.5), at('NG', 160, 5.4999), at('NG', 220, 5.4998)];
    expect([...roomFor(places, 1, [{ x: 100, y: 50, r: 13 }])].map((m) => m.id)).toEqual(['NG@160']);
    expect([...roomFor(places, 1)].map((m) => m.id)).toEqual(['NG@100']);
  });

  it('is partly covered rather than missing where no place has room, but never when little of it would show', () => {
    const pin = [{ x: 100, y: 50, r: 13 }];
    expect([...roomFor([at('NG', 100, 5.5), at('NG', 118, 5.4999)], 1, pin)].map((m) => m.id)).toEqual(['NG@118']);
    expect(roomFor([at('NG', 100, 5.5), at('NG', 105, 5.4999)], 1, pin).size).toBe(0);
  });

  it('grows with the count, the largest larger than any pin', () => {
    expect(countryR(0)).toBeLessThan(countryR(0.5));
    expect(countryR(1)).toBeGreaterThan(13);
  });

  it('shades its country and those counted with it, unless another layer already shades countries by a count', () => {
    const c = { iso2: 'IL', with: ['PS'], step: 1 } as unknown as ApiMapCountry;
    const l = { info: layer('violence', 'fighting'), countries: [c] };
    expect([...tintsOf([l], []).keys()]).toEqual(['IL', 'PS']);
    // What the brief raises colours its own country and leaves the rest shaded.
    expect(tintsOf([l], [{ step: null }]).size).toBe(2);
    expect(tintsOf([l], [{ step: 3 }]).size).toBe(0);
  });
});

describe('where a layer has data', () => {
  it('gives way to shaded countries only where it covers much of the world', () => {
    const box = (w: number, e: number): [number, number][][] => [[[w, 0], [e, 0], [e, 10], [w, 10], [w, 0]]];
    expect(spansTheWorld({ type: 'MultiPolygon', coordinates: [box(-120, -80), box(60, 140)] })).toBe(true);
    // Ships heard off Finland: a stretch of sea, drawn beside shaded land.
    expect(spansTheWorld({ type: 'MultiPolygon', coordinates: [box(17, 20), box(22, 31)] })).toBe(false);
    expect(spansTheWorld(null)).toBe(false);
  });
});

describe('a country’s one mark', () => {
  it('opens the country, and the places it stands for are not found under it', () => {
    const own = { ...badge('ET', 100, 50, 10), stands: true, layer: layer('violence', 'fighting') } as PictureBadge;
    const place = { ...point('violence', 'place', 102, 50, 5), look: { form: 'dot', symbol: 'fighting', family: 'conflict', r: 2, dot: 2, heading: 0 } } as PicturePoint;
    const other = { ...point('conflict', 'news', 102, 50, 5), look: { form: 'dot', symbol: 'news', family: 'news', r: 2, dot: 2, heading: 0 } } as PicturePoint;
    const i = { points: [place, other], badges: [own], cells: [], cover: [] } as unknown as PictureItems;
    expect(ids(pictureHits(i, new Set([own]), 102, 50, 1, 1))).toEqual(['ET', 'news']);
    // Zoomed in, the country has no mark: its places are found again.
    expect(ids(pictureHits(i, new Set(), 102, 50, 1, 1))).toEqual(['news', 'place']);
  });

  it('partly covered, is not drawn over by a lighter mark placed after it', () => {
    const pin = { x: 100, y: 50, r: 10 };
    const country = { ...badge('ET', 114, 50, 10, 5), one: 'ET' } as PictureBadge;
    const lighter = point('quakes', 'near', 118, 50, 10, 1);
    const shown = roomFor<PicturePoint | PictureBadge>([lighter, country], 1, [pin]);
    expect(shown.has(country)).toBe(true);
    expect(shown.has(lighter)).toBe(false);
  });
});

describe('the words beside a mark', () => {
  const width = (t: string) => t.length * 6;
  const words = () => ['M5.7 · 19 Dec', 'M5.7'];

  it('are the longer where there is room, else the shorter, else none', () => {
    const [a, b] = [point('quakes', 'a', 100, 50, 10, 2), point('quakes', 'b', 300, 50, 10, 1)];
    expect(tagsFor([a, b], words, width, 1).get(a)).toMatchObject({ text: 'M5.7 · 19 Dec', side: 1 });
    // A neighbour on each side leaves room for the magnitude alone, or for nothing.
    const row = (gap: number) => [point('quakes', 'l', 100 - gap, 50, 10, 1), point('quakes', 'm', 100, 50, 10, 2), point('quakes', 'r', 100 + gap, 50, 10, 1)];
    const [near, tight] = [row(60), row(30)];
    expect(tagsFor(near, words, width, 1).get(near[1]!)?.text).toBe('M5.7');
    expect(tagsFor(tight, words, width, 1).get(tight[1]!)).toBeUndefined();
  });

  it('go to the left where the map ends or a button is', () => {
    const a = point('quakes', 'a', 380, 50, 10);
    expect(tagsFor([a], words, width, 1, (r) => r.x + r.w <= 400).get(a)).toMatchObject({ text: 'M5.7 · 19 Dec', side: -1 });
  });
});

describe('the pictures', () => {
  it('has a drawing, a word and a colour for every kind of mark', () => {
    for (const symbol of Object.keys(SYMBOL_WORDS) as ApiMapSymbol[]) {
      expect(SYMBOL_PATHS[symbol], symbol).toMatch(/^m/i);
      expect(FAMILIES, symbol).toContain(FAMILY[symbol]);
    }
    expect(SYMBOL_PATHS.hull).toMatch(/^m/i);
  });

  it('shows a ship or aircraft from above along its track only where a track is given, and an earthquake as rings by its strength', () => {
    const p = { size: 0.5 } as ApiMapPoint;
    expect(lookOf(layer('ships', 'ship') as ApiMapLayerInfo, { ...p, heading: 270 })).toMatchObject({ form: 'craft', heading: 270 });
    expect(lookOf(layer('ships', 'ship') as ApiMapLayerInfo, p)).toMatchObject({ form: 'badge', symbol: 'ship' });
    const [weak, strong] = [lookOf(layer('quakes'), { size: 0 }), lookOf(layer('quakes'), { size: 1 })];
    expect([weak.form, strong.form]).toEqual(['ripple', 'ripple']);
    expect(strong.r).toBeGreaterThan(weak.r * 3);
    // A station reading as usual is a dot, not a radiation sign.
    expect(lookOf(layer('radiation', 'radiation'), { size: 0.1, symbol: null }).form).toBe('dot');
    // Conflict coded by machine from the news is a newspaper, quieter than what researchers recorded.
    expect(lookOf(layer('conflict', 'news'), p)).toMatchObject({ symbol: 'news', family: 'news' });
    expect(lookOf(layer('violence', 'fighting'), p).family).toBe('conflict');
  });
});
