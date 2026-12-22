/**
 * The picture of the map's dense marks: what is under the pointer is found
 * from the list it is drawn from, the top mark first, so hovering, clicking
 * and tapping work as on the marks that stay on the page.
 */
import type { ApiMapCell, ApiMapLayerInfo, ApiMapPoint } from '@tesserae/core';
import { describe, expect, it } from 'vitest';
import { glyphPath, pictureHits, type PictureCell, type PictureItems, type PicturePoint } from '../src/pages/map/MarkPicture';

const layer = (id: string, glyph: ApiMapLayerInfo['glyph'] = 'circle') => ({ id, title: id, glyph }) as unknown as ApiMapLayerInfo;
const point = (layerId: string, id: string, x: number, y: number, r = 5): PicturePoint => ({ kind: 'point', layer: layer(layerId), p: { id, label: id } as ApiMapPoint, x, y, r, style: 'mark' });
const cell = (id: string, x0: number, y0: number, x1: number, y1: number): PictureCell => ({
  kind: 'cell',
  layer: layer('gnss', 'hex'),
  c: { id, label: id } as ApiMapCell,
  ring: new Float64Array([x0, y0, x1, y0, x1, y1, x0, y1]),
  box: [x0, y0, x1, y1],
  style: 'cell',
});
const items = (points: PicturePoint[], cells: PictureCell[]): PictureItems => ({ points, cells, groups: [], drawn: '' });
const ids = (hits: ReturnType<typeof pictureHits>) => hits.map((h) => (h.kind === 'point' ? h.p.id : h.c.id));

describe('the map picture', () => {
  it('finds every mark at a place, the last drawn first, points over cells', () => {
    const all = items([point('quakes', 'a', 100, 50), point('spoofing', 'b', 101, 50), point('quakes', 'far', 300, 50)], [cell('under', 95, 45, 105, 55), cell('beside', 120, 45, 130, 55)]);
    expect(ids(pictureHits(all, 100, 50, 1, 1))).toEqual(['b', 'a', 'under']);
    // A few pixels of slack round a point, none round a cell the pointer is outside.
    expect(ids(pictureHits(all, 109, 50, 1, 1))).toEqual(['b', 'a']);
    expect(ids(pictureHits(all, 117, 50, 1, 1))).toEqual([]);
    expect(ids(pictureHits(all, 125, 50, 1, 1))).toEqual(['beside']);
  });

  it('keeps a mark its size on screen as the map zooms, so it is found only where it is drawn', () => {
    const all = items([point('quakes', 'a', 100, 50, 5)], []);
    // Zoomed in, the mark covers less of the map: at a scale of 4, its radius and slack are a quarter.
    expect(ids(pictureHits(all, 104, 50, 4, 0.25))).toEqual([]);
    expect(ids(pictureHits(all, 102, 50, 4, 0.25))).toEqual(['a']);
  });

  it('gives a finger more room than a mouse pointer', () => {
    const all = items([point('quakes', 'a', 100, 50, 5)], []);
    expect(ids(pictureHits(all, 115, 50, 1, 1))).toEqual([]);
    expect(ids(pictureHits(all, 115, 50, 1, 1, true))).toEqual(['a']);
  });

  it('still finds a cell a pixel wide at the whole-world view', () => {
    const all = items([], [cell('tiny', 100, 50, 100.4, 50.4)]);
    expect(ids(pictureHits(all, 101.5, 50.2, 1, 1))).toEqual(['tiny']);
    // Zoomed in, the cell is wide enough to be found only inside it.
    expect(ids(pictureHits(all, 101.5, 50.2, 1, 1 / 32))).toEqual([]);
  });

  it('draws each glyph as path data, open rings filled even-odd', () => {
    expect(glyphPath('square', 0, 0, 1)).toEqual({ d: 'M-0.9,-0.9h1.8v1.8h-1.8Z', evenodd: false });
    expect(glyphPath('ring', 0, 0, 1).evenodd).toBe(true);
    expect(glyphPath('target', 0, 0, 1).d.match(/M/g)).toHaveLength(3);
    expect(glyphPath('circle', 10, 10, 2).d).toBe('M8,10a2,2 0 1,0 4,0a2,2 0 1,0 -4,0Z');
  });
});
