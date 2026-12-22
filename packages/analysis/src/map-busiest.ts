/**
 * The busiest activity the brief did not raise: where the map's strongest
 * marks gather, named and counted. Deadly fighting is counted by country;
 * GNSS interference cells over 10% are grouped where they lie within 300 km
 * of one another; spoofing places are taken by how many aircraft stood
 * there. Each is shown in its layer's colour, never as a warning.
 * Stored data only.
 */
import type { ApiMapBusy, ApiMapCell, ApiMapWindow, ApiPlaceWords } from '@tesserae/core';
import type { InterferenceDay } from '@tesserae/sources';
import { mapLayer, mapLayers, type MapContext } from './map';
import { GW_TO_ISO2 } from './gazetteer/gleditsch-ward';
import { violenceCountries } from './map-violence';
import { windowLayer } from './map-window';
import { plural } from './text';

/** Strong cells this close are one group. */
export const GROUP_KM = 300;
/** A group needs this many strong cells to be named. */
export const GROUP_MIN_CELLS = 3;
/** A group on land no wider than this from its middle is named by a major town near the middle. */
const AROUND_KM = 400;
/** How near the middle, and how major (Natural Earth's scalerank, 0 the most): a capital or large city. */
const AROUND_TOWN_KM = 100;
const AROUND_TOWN_RANK = 4;
/** At most this many groups and places per layer. */
export const BUSIEST_GNSS = 8;
export const BUSIEST_SPOOF = 3;
export const BUSIEST_FIGHTING = 8;
/** A country needs this many deaths in the month to be named. */
export const FIGHTING_MIN_DEATHS = 100;
/** A spoofing place needs this many aircraft to be named. */
export const SPOOF_MIN_AIRCRAFT = 3;

export const BUSIEST_METHOD = [
  `Deadly fighting: the ${BUSIEST_FIGHTING} countries with most deaths, of ${FIGHTING_MIN_DEATHS} or more, in the month of UCDP’s newest release, by its best estimates and its own country codes. It codes Gaza and the West Bank to Israel. The label is rounded to two figures and stands at the deadliest place UCDP could place; the card gives the count.`,
  `GNSS interference: cells where over 10% of aircraft reported their position accuracy dropping, grouped where each lies within ${GROUP_KM} km of another. A group needs ${GROUP_MIN_CELLS} such cells; the ${BUSIEST_GNSS} largest are named, with how many cells each holds.`,
  `GNSS spoofing: the ${BUSIEST_SPOOF} places with most aircraft at cruise height reporting barely moving, of ${SPOOF_MIN_AIRCRAFT} aircraft or more.`,
  `Names are Natural Earth’s. A group is named by the country or sea holding most of its cells; a group mostly on land and no wider than ${AROUND_KM} km from its middle, by the most important town within ${AROUND_TOWN_KM} km of that middle (by Natural Earth’s own rank), where there is one. A place is named by the most important town within 50 km, else its country or sea. Sea outlines are drawn for labels and are approximate.`,
  'Only layers with data in the time window are grouped. This shows where most is recorded: what is out of the ordinary, the brief raises.',
];

const R = Math.PI / 180;
function km(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const h = Math.sin(((b.lat - a.lat) * R) / 2) ** 2 + Math.cos(a.lat * R) * Math.cos(b.lat * R) * Math.sin(((b.lon - a.lon) * R) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Groups by single linkage: two cells within the distance are in one group, and so is anything linked through them. In the cells' own order. */
export function groupCells<T extends { lat: number; lon: number }>(cells: T[], within = GROUP_KM): T[][] {
  const parent = cells.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  for (let i = 0; i < cells.length; i++)
    for (let j = i + 1; j < cells.length; j++) {
      // A degree of latitude is 111 km: most pairs are ruled out without the trigonometry.
      if (Math.abs(cells[i]!.lat - cells[j]!.lat) * 111 > within) continue;
      if (km(cells[i]!, cells[j]!) <= within) parent[find(i)] = find(j);
    }
  const groups = new Map<number, T[]>();
  cells.forEach((c, i) => {
    const g = groups.get(find(i));
    if (g) g.push(c);
    else groups.set(find(i), [c]);
  });
  return [...groups.values()];
}

/** The most frequent value, the earliest seen winning a tie. */
function mostOf(values: (string | null)[]): { value: string | null; count: number; counts: Map<string | null, number> } {
  const counts = new Map<string | null, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: { value: string | null; count: number } = { value: null, count: 0 };
  for (const [value, count] of counts) if (count > best.count) best = { value, count };
  return { ...best, counts };
}

/** "Finland 21, Lithuania 14, Poland 11 and 6 more". */
function alsoWords(counts: Map<string | null, number>, except: string | null | undefined): string | null {
  const rest = [...counts].filter(([k]) => k !== except).sort((a, b) => b[1] - a[1]);
  if (!rest.length) return null;
  const shown = rest.slice(0, 3).map(([k, n]) => `${k ?? 'open water'} ${n}`);
  return rest.length > 3 ? `${shown.join(', ')} and ${rest.length - 3} more` : shown.join(', ');
}

function boundsOf(points: [number, number][]): [number, number, number, number] {
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) [w, s, e, n] = [Math.min(w, x), Math.min(s, y), Math.max(e, x), Math.max(n, y)];
  return [w, s, e, n];
}

const round = (v: number) => Math.round(v * 100) / 100;

function gnssGroups(ctx: MapContext, window: ApiMapWindow, placeAt: (lat: number, lon: number) => ApiPlaceWords, townNear: MapContext['townNear']): ApiMapBusy[] {
  const timing = mapLayers(ctx.r).find((l) => l.id === 'gnss')!.timing;
  const layer = windowLayer(mapLayer(ctx, 'gnss'), timing, window);
  if (layer.state !== 'shown') return [];
  const time = layer.bases[0]?.dataTime ?? null;
  // The layer lists its cells highest share first: a group's first cell is its strongest.
  const strong = layer.cells.filter((c) => c.step === 2);
  const groups = groupCells(strong)
    .filter((g) => g.length >= GROUP_MIN_CELLS)
    .sort((a, b) => b.length - a.length || strong.indexOf(a[0]!) - strong.indexOf(b[0]!))
    .slice(0, BUSIEST_GNSS);
  return groups.map((cells: ApiMapCell[], i): ApiMapBusy => {
    const places = cells.map((c) => placeAt(c.lat, c.lon));
    const area = mostOf(places.map((p) => p.area));
    // Across the antimeridian a mean means nothing: the strongest cell then carries the label.
    const lons = cells.map((c) => c.lon);
    const across = Math.max(...lons) - Math.min(...lons) > 180;
    const mid = across ? { lat: cells[0]!.lat, lon: cells[0]!.lon } : { lat: cells.reduce((s, c) => s + c.lat, 0) / cells.length, lon: lons.reduce((s, v) => s + v, 0) / cells.length };
    const wide = cells.some((c) => km(c, mid) > AROUND_KM);
    const country = places.find((p) => p.area === area.value)?.areaKind === 'country';
    const town = country && !wide ? (townNear?.(mid.lat, mid.lon, AROUND_TOWN_KM, AROUND_TOWN_RANK) ?? null) : null;
    const areaName = area.value ?? 'Open water';
    return {
      id: `gnss:${cells[0]!.id}`,
      layer: 'gnss',
      rank: i + 1,
      name: town ? `around ${town.name}` : areaName,
      place: town ? `around ${town.name}, ${town.country}` : areaName,
      count: cells.length,
      amount: plural(cells.length, 'cell'),
      symbol: 'gnss',
      says: 'GPS interference',
      what: 'cells where over 10% of aircraft reported their position accuracy dropping',
      also: alsoWords(area.counts, town ? undefined : area.value),
      lat: round(mid.lat),
      lon: round(mid.lon),
      bounds: boundsOf(cells.flatMap((c) => c.boundary)),
      time,
      mark: { kind: 'cell', id: cells[0]!.id },
    };
  });
}

function spoofPlaces(ctx: MapContext, window: ApiMapWindow, placeAt: (lat: number, lon: number) => ApiPlaceWords): ApiMapBusy[] {
  const timing = mapLayers(ctx.r).find((l) => l.id === 'spoofing')!.timing;
  const layer = windowLayer(mapLayer(ctx, 'spoofing'), timing, window);
  if (layer.state !== 'shown') return [];
  const day = ctx.r.endpoint<InterferenceDay>('adsb-history', 'day')?.records[0];
  if (!day) return [];
  const drawn = new Set(layer.points.map((p) => p.id));
  return day.spoofing.places
    .filter((p) => p.aircraft >= SPOOF_MIN_AIRCRAFT && drawn.has(`spoof-${p.lat}-${p.lon}`))
    .sort((a, b) => b.aircraft - a.aircraft || a.lat - b.lat || a.lon - b.lon)
    .slice(0, BUSIEST_SPOOF)
    .map((p, i): ApiMapBusy => {
      const at = placeAt(p.lat, p.lon);
      // Its aircraft stood within this distance of the point; at least a few kilometres either way, to show where it is.
      const d = Math.max(p.spreadKm, 5) / 111;
      const dLon = d / Math.max(0.05, Math.cos(p.lat * R));
      return {
        id: `spoofing:spoof-${p.lat}-${p.lon}`,
        layer: 'spoofing',
        rank: i + 1,
        name: at.town ? `near ${at.town.name}` : (at.area ?? 'At sea'),
        place: at.words,
        count: p.aircraft,
        amount: plural(p.aircraft, 'aircraft', 'aircraft'),
        symbol: 'spoofing',
        says: 'False GPS positions',
        what: 'aircraft at cruise height reporting barely moving, a sign of GNSS spoofing',
        also: null,
        lat: p.lat,
        lon: p.lon,
        bounds: [round(p.lon - dLon), round(p.lat - d), round(p.lon + dLon), round(p.lat + d)],
        time: p.from,
        mark: { kind: 'point', id: `spoof-${p.lat}-${p.lon}` },
      };
    });
}

/** "6,195" as "6,200", "736" as "740": UCDP's own low and high lie further apart than this rounds. */
const twoFigures = (v: number) => {
  const unit = 10 ** Math.max(0, Math.floor(Math.log10(v)) - 1);
  return (Math.round(v / unit) * unit).toLocaleString('en-GB');
};

function fightingCountries(ctx: MapContext, window: ApiMapWindow): ApiMapBusy[] {
  const timing = mapLayers(ctx.r).find((l) => l.id === 'violence')!.timing;
  const layer = windowLayer(mapLayer(ctx, 'violence'), timing, window);
  if (layer.state !== 'shown') return [];
  return violenceCountries(ctx.r)
    .filter((c) => c.deaths >= FIGHTING_MIN_DEATHS)
    .slice(0, BUSIEST_FIGHTING)
    .map((c, i): ApiMapBusy => {
      const iso = GW_TO_ISO2[c.code];
      // UCDP codes events in Gaza and the West Bank to Israel: the name says both.
      const name = iso === 'IL' ? 'Israel and Palestine' : ((iso && ctx.countryName(iso)) ?? c.country);
      return {
        id: `fighting:${c.code}`,
        layer: 'violence',
        rank: i + 1,
        name,
        place: name,
        count: c.deaths,
        amount: plural(c.deaths, 'death'),
        symbol: 'fighting',
        says: `~${twoFigures(c.deaths)} killed, ${c.month.slice(0, 3)}`,
        what: `deaths in ${plural(c.events, 'event')} of organised violence in ${c.month}, by UCDP’s best estimates`,
        also: null,
        lat: round(c.strongest.lat),
        lon: round(c.strongest.lon),
        bounds: boundsOf(c.places),
        time: `${c.end}T00:00:00.000Z`,
        mark: { kind: 'point', id: c.strongest.id },
      };
    });
}

/** The busiest activity in the window, for the layers that have any: deadly fighting by country, GNSS interference groups, then spoofing places. Empty where no place names are loaded. */
export function busiest(ctx: MapContext, window: ApiMapWindow): ApiMapBusy[] {
  const placeAt = ctx.placeAt;
  if (!placeAt) return [];
  const at = (lat: number, lon: number) => placeAt.call(ctx, lat, lon);
  const near: MapContext['townNear'] = ctx.townNear && ((lat, lon, within, rank) => ctx.townNear!(lat, lon, within, rank));
  return [...fightingCountries(ctx, window), ...gnssGroups(ctx, window, at, near), ...spoofPlaces(ctx, window, at)];
}
