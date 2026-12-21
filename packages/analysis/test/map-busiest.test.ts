/**
 * Grouping the strongest marks: two within the distance are one group, and
 * so is anything linked through them.
 */
import { describe, expect, it } from 'vitest';
import { GROUP_KM, groupCells } from '../src/map-busiest';

describe('busiest groups', () => {
  it('links marks within 300 km, through one another, and keeps the rest apart', () => {
    // Along a parallel at the equator a degree is 111 km: 2.5° apart links, 3° does not.
    const at = (id: string, lon: number, lat = 0) => ({ id, lat, lon });
    const groups = groupCells([at('a', 0), at('b', 2.5), at('c', 5), at('d', 8.5), at('e', 50, 50)]);
    expect(groups.map((g) => g.map((c) => c.id))).toEqual([['a', 'b', 'c'], ['d'], ['e']]);
    expect(GROUP_KM).toBe(300);
  });

  it('measures across the date line, as on the globe', () => {
    const groups = groupCells([
      { id: 'w', lat: 65, lon: 179.5 },
      { id: 'e', lat: 65, lon: -179.5 },
    ]);
    expect(groups).toHaveLength(1);
  });
});
