/**
 * Ready-made sets of map layers (map audit, item 13). A set only turns
 * layers on and off: it is written into the address as the layers it
 * holds, like any other choice, and the layers panel keeps the full list.
 * Every set keeps the corroborated findings, so what the brief raises
 * stays on the map whichever set is chosen. The last turns on every layer
 * the server lists, so a new layer is in it without being named here.
 */
import type { ApiMapLayerId } from '@tesserae/core';

export interface LayerSet {
  id: string;
  title: string;
  /** What it shows, in a sentence. */
  what: string;
  /** The layers it turns on: those named, the ones on at first, or every one. */
  layers: ApiMapLayerId[] | 'defaults' | 'all';
}

export const LAYER_SETS: LayerSet[] = [
  { id: 'now', title: 'What’s going on', what: 'The layers on at first: findings, earthquakes, disaster alerts, deadly fighting and conflict in the news, GPS interference and false GPS positions, and internet outages by country.', layers: 'defaults' },
  { id: 'interference', title: 'Interference', what: 'GPS interference from aircraft and in the sampled areas, false GPS positions, and radar interference seen from orbit.', layers: ['findings', 'gnss', 'gnss-live', 'spoofing', 'rfi'] },
  { id: 'maritime', title: 'Maritime', what: 'Ships in Finnish waters, ships stopped in Danish waters, and firing, operations and attacks at sea.', layers: ['findings', 'ships', 'ship-stops', 'sea-hazards'] },
  { id: 'conflict', title: 'Conflict', what: 'Deadly fighting as UCDP’s researchers recorded it, and conflict coded by machine from the newest news.', layers: ['findings', 'conflict', 'violence'] },
  { id: 'air', title: 'Air', what: 'Military aircraft by day and now, US airspace restrictions, and GPS interference and false positions reported by aircraft.', layers: ['findings', 'military', 'military-live', 'airspace', 'gnss', 'spoofing'] },
  { id: 'hazards', title: 'Hazards and space', what: 'Earthquakes, disaster alerts this year, thermal hotspots, radiation in Germany, clouds now, and launches with their hazard areas.', layers: ['findings', 'quakes', 'hazards', 'hazards-year', 'hotspots', 'radiation', 'clouds', 'launches', 'launch-hazards'] },
  { id: 'cyber', title: 'Cyber', what: 'Command-and-control servers, counted by the country their address is placed in.', layers: ['findings', 'c2'] },
  { id: 'all', title: 'Everything', what: 'Every layer at once. What the brief raises stays on top, then the wars; the rest are dots where there is no room, and pictures as you zoom in.', layers: 'all' },
];

/** The layers a set turns on, limited to the layers the server lists. */
export function setLayers(set: LayerSet, known: Set<ApiMapLayerId>, defaults: Set<ApiMapLayerId>): Set<ApiMapLayerId> {
  if (set.layers === 'all') return new Set(known);
  return new Set((set.layers === 'defaults' ? [...defaults] : set.layers).filter((id) => known.has(id)));
}

/** The set the layers that are on make up exactly, or null for a choice of one's own. */
export function matchingSet(on: Set<ApiMapLayerId>, known: Set<ApiMapLayerId>, defaults: Set<ApiMapLayerId>): LayerSet | null {
  return (
    LAYER_SETS.find((set) => {
      const want = setLayers(set, known, defaults);
      return want.size === on.size && [...on].every((id) => want.has(id));
    }) ?? null
  );
}
