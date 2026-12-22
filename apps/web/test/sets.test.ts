/**
 * The map's layer sets: each turns on its own layers with the findings,
 * and the panel names the set the layers on make up, if any.
 */
import type { ApiMapLayerId } from '@tesserae/core';
import { describe, expect, it } from 'vitest';
import { LAYER_SETS, matchingSet, setLayers } from '../src/pages/map/sets';

const ALL: ApiMapLayerId[] = ['findings', 'quakes', 'hazards', 'hazards-year', 'violence', 'conflict', 'hotspots', 'gnss', 'gnss-live', 'spoofing', 'military', 'military-live', 'ships', 'ship-stops', 'radiation', 'rfi', 'clouds', 'sea-hazards', 'launches', 'launch-hazards', 'airspace', 'outages', 'c2'];
const known = new Set(ALL);
const defaults = new Set<ApiMapLayerId>(['findings', 'quakes', 'hazards', 'conflict', 'gnss', 'spoofing', 'outages']);
const set = (id: string) => LAYER_SETS.find((x) => x.id === id)!;

describe('map layer sets', () => {
  it('keeps the findings on in every set, and names only layers the map has', () => {
    for (const x of LAYER_SETS) {
      expect(setLayers(x, known, defaults).has('findings'), x.id).toBe(true);
      if (Array.isArray(x.layers)) for (const id of x.layers) expect(known.has(id), `${x.id}: ${id}`).toBe(true);
    }
    expect(new Set(LAYER_SETS.map((x) => x.id)).size).toBe(LAYER_SETS.length);
  });

  it('turns on the defaults for what is going on, and the country counts only where they are named', () => {
    expect(setLayers(set('now'), known, defaults)).toEqual(defaults);
    expect(setLayers(set('cyber'), known, defaults)).toEqual(new Set(['findings', 'c2']));
    expect(setLayers(set('maritime'), known, defaults).has('outages')).toBe(false);
  });

  it('ends with everything: every layer the server lists, one it has only just gained too', () => {
    expect(LAYER_SETS.at(-1)?.id).toBe('all');
    expect(setLayers(set('all'), known, defaults)).toEqual(known);
    const more = new Set([...known, 'brand-new' as ApiMapLayerId]);
    expect(setLayers(set('all'), more, defaults).has('brand-new' as ApiMapLayerId)).toBe(true);
    expect(matchingSet(new Set(known), known, defaults)?.id).toBe('all');
    // One short of everything is a choice of one's own.
    expect(matchingSet(new Set(ALL.filter((id) => id !== 'c2')), known, defaults)).toBeNull();
  });

  it('leaves out a layer the server does not list', () => {
    const fewer = new Set(ALL.filter((id) => id !== 'rfi'));
    expect([...setLayers(set('interference'), fewer, defaults)]).toEqual(['findings', 'gnss', 'gnss-live', 'spoofing']);
  });

  it('names the set the layers on make up, and none for a choice of one’s own', () => {
    expect(matchingSet(new Set(defaults), known, defaults)?.id).toBe('now');
    expect(matchingSet(new Set(['spoofing', 'findings', 'gnss', 'rfi', 'gnss-live']), known, defaults)?.id).toBe('interference');
    // The same layers with a country shading are not the set.
    expect(matchingSet(new Set(['spoofing', 'findings', 'gnss', 'rfi', 'gnss-live', 'outages']), known, defaults)).toBeNull();
    expect(matchingSet(new Set([...defaults, 'ships']), known, defaults)).toBeNull();
  });
});
