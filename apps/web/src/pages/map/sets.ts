/**
 * Ready-made sets of map layers (map audit, item 13). A set only turns
 * layers on and off: it is written into the address as the layers it
 * holds, like any other choice, and the layers panel keeps the full list.
 * Every set keeps the corroborated findings, so what the brief raises
 * stays on the map whichever set is chosen.
 */
import type { ApiMapLayerId } from '@tesserae/core';

export interface LayerSet {
  id: string;
  title: string;
  /** What it shows, in a sentence. */
  what: string;
  /** The point, area, cell and picture layers it turns on; null for the defaults. */
  layers: ApiMapLayerId[] | null;
  /** The one country layer it shades with, if any; undefined for the default. */
  country?: ApiMapLayerId | null;
}

export const LAYER_SETS: LayerSet[] = [
  { id: 'now', title: 'What’s going on', what: 'The layers on at first: findings, earthquakes, disaster alerts, deadly fighting and conflict in the news, GPS interference and false GPS positions, and internet outages by country.', layers: null },
  { id: 'interference', title: 'Interference', what: 'GPS interference from aircraft and in the sampled areas, false GPS positions, and radar interference seen from orbit.', layers: ['findings', 'gnss', 'gnss-live', 'spoofing', 'rfi'], country: null },
  { id: 'maritime', title: 'Maritime', what: 'Ships in Finnish waters, ships stopped in Danish waters, and firing, operations and attacks at sea.', layers: ['findings', 'ships', 'ship-stops', 'sea-hazards'], country: null },
  { id: 'conflict', title: 'Conflict', what: 'Deadly fighting as UCDP’s researchers recorded it, and conflict coded by machine from the newest news.', layers: ['findings', 'conflict', 'violence'], country: null },
  { id: 'air', title: 'Air', what: 'Military aircraft by day and now, US airspace restrictions, and GPS interference and false positions reported by aircraft.', layers: ['findings', 'military', 'military-live', 'airspace', 'gnss', 'spoofing'], country: null },
  { id: 'hazards', title: 'Hazards and space', what: 'Earthquakes, disaster alerts this year, thermal hotspots, radiation in Germany, clouds now, and launches with their hazard areas.', layers: ['findings', 'quakes', 'hazards', 'hazards-year', 'hotspots', 'radiation', 'clouds', 'launches', 'launch-hazards'], country: null },
  { id: 'cyber', title: 'Cyber', what: 'Command-and-control servers, counted by the country their address is placed in.', layers: ['findings'], country: 'c2' },
];

/** The layers a set turns on, limited to the layers the server lists. */
export function setLayers(set: LayerSet, known: Set<ApiMapLayerId>, defaults: Set<ApiMapLayerId>, countryDefault: ApiMapLayerId | null): { points: Set<ApiMapLayerId>; country: ApiMapLayerId | null } {
  const points = new Set((set.layers ?? [...defaults]).filter((id) => known.has(id)));
  const country = set.country === undefined ? countryDefault : set.country && known.has(set.country) ? set.country : null;
  return { points, country };
}

/** The set the layers that are on make up exactly, or null for a choice of one's own. */
export function matchingSet(points: Set<ApiMapLayerId>, country: ApiMapLayerId | null, known: Set<ApiMapLayerId>, defaults: Set<ApiMapLayerId>, countryDefault: ApiMapLayerId | null): LayerSet | null {
  for (const set of LAYER_SETS) {
    const want = setLayers(set, known, defaults, countryDefault);
    if (want.country === country && want.points.size === points.size && [...points].every((id) => want.points.has(id))) return set;
  }
  return null;
}
