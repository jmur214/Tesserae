/**
 * The map's state in the address: what is chosen, where the view is, which
 * layers are on, and the box a finding's pieces are framed in.
 */
import { describe, expect, it } from 'vitest';
import { evidenceBounds, formatAt, formatSel, geometryBounds, parseAt, parseLayers, parseSel } from '../src/pages/map/address';

describe('map address', () => {
  it('writes and reads what is chosen, the id kept whole', () => {
    const sel = { layer: 'findings', kind: 'point' as const, id: 'finding:gnss-warning:event:nga-warnings:HYDROPAC-627-26' };
    expect(formatSel(sel)).toBe('findings/point/finding:gnss-warning:event:nga-warnings:HYDROPAC-627-26');
    expect(parseSel(formatSel(sel))).toEqual(sel);
    expect(parseSel('gnss/cell/a/b')).toEqual({ layer: 'gnss', kind: 'cell', id: 'a/b' });
    expect(parseSel('ukraine')).toBeNull();
    expect(parseSel('quakes/thing/x')).toBeNull();
    expect(parseSel('Quakes/point/x')).toBeNull();
    expect(parseSel(null)).toBeNull();
  });

  it('writes the view to about a kilometre and reads only a view the map can show', () => {
    expect(formatAt({ lat: 25.61834, lon: 55.84721, k: 16 })).toBe('25.62,55.85,16');
    expect(formatAt({ lat: -3.1, lon: -60, k: 3.7124 })).toBe('-3.10,-60.00,3.7');
    expect(parseAt('25.62,55.85,16', 32)).toEqual({ lat: 25.62, lon: 55.85, k: 16 });
    expect(parseAt('25.62,55.85,40', 32)).toBeNull();
    expect(parseAt('95,0,2', 32)).toBeNull();
    expect(parseAt('0,190,2', 32)).toBeNull();
    expect(parseAt('0,0,0.5', 32)).toBeNull();
    expect(parseAt('1,2', 32)).toBeNull();
    expect(parseAt('a,b,c', 32)).toBeNull();
    expect(parseAt(null, 32)).toBeNull();
  });

  it('reads the layers asked for, none when empty, and the defaults when absent', () => {
    expect(parseLayers('findings,radiation')).toEqual(['findings', 'radiation']);
    expect(parseLayers('')).toEqual([]);
    expect(parseLayers(null)).toBeNull();
    expect(parseLayers('quakes,<script>,ship-stops')).toEqual(['quakes', 'ship-stops']);
  });

  it('frames a finding with all its pieces, a third of their spread round them and at least half a degree', () => {
    const at = { lat: 25.1222, lon: 56.3342 };
    const pieces = [
      { lat: 25.3758, lon: 55.361 },
      { lat: 26.1128, lon: 55.5195 },
    ];
    const [w, s, e, n] = evidenceBounds(at, pieces);
    expect(w).toBeCloseTo(55.361 - 0.5, 6);
    expect(e).toBeCloseTo(56.3342 + 0.5, 6);
    expect(s).toBeCloseTo(25.1222 - 0.5, 6);
    expect(n).toBeCloseTo(26.1128 + 0.5, 6);
    // Far apart: the margin is a third of the larger spread (here 20°) every way, and stays on the world.
    const wide = evidenceBounds({ lat: 80, lon: 170 }, [{ lat: 50, lon: 110 }]);
    expect(wide).toEqual([90, 30, 180, 85]);
  });

  it('frames an area, and one across the date line spans every longitude', () => {
    expect(geometryBounds({ type: 'Polygon', coordinates: [[[10, 50], [12, 50], [12, 52], [10, 52], [10, 50]]] })).toEqual([9, 49, 13, 53]);
    const across = geometryBounds({ type: 'Polygon', coordinates: [[[178, -20], [-178, -20], [-178, -16], [178, -16], [178, -20]]] });
    expect([across[0], across[2]]).toEqual([-180, 180]);
  });
});
