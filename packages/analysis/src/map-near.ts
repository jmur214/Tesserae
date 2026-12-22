/**
 * What is held near a spot on the map (map audit, item 19): a click on an
 * empty place lists the marks within 100 km, from every layer, on or off,
 * and from all held time. Built from the same layers the map draws, read
 * once into a small index and kept until the stored data changes. Stored
 * data only: nothing here makes a request out.
 */
import type { ApiMapLayer, ApiMapLayerId, ApiMapNear, ApiMapNearItem, ApiMapNearLayer, ApiPlaceWords, Severity } from '@tesserae/core';
import { km } from './fusion/geo';
import { MAP_LAYER_IDS, mapLayer, mapLayers, type MapContext } from './map';

/** How far round the spot to look. */
export const NEAR_KM = 100;
/** The nearest few of each layer are listed; all are counted. */
export const NEAR_PER_LAYER = 5;
const KM_PER_DEG = 111.2;

type Ring = [number, number][];

interface Entry {
  kind: 'point' | 'cell' | 'area';
  id: string;
  label: string;
  time: string | null;
  severity: Severity | null;
  lat: number;
  lon: number;
  /** A cell's outline, or an area's rings; corners for a track or a few positions. */
  rings: Ring[];
  /** An area's or a track's corners only: no inside. */
  open: boolean;
  /** West, south, east, north: an area's extent, to pass by those far off. */
  box: [number, number, number, number] | null;
  /** Placed only to a country's middle. */
  countryPlaced: boolean;
}

interface LayerIndex {
  id: ApiMapLayerId;
  title: string;
  state: ApiMapLayer['state'];
  sources: string[];
  sample: boolean;
  entries: Entry[];
  countries: Map<string, { label: string; severity: Severity | null }>;
}

export interface NearIndex {
  layers: LayerIndex[];
  readAt: string;
}

function boxOf(rings: Ring[]): [number, number, number, number] | null {
  let w = 180;
  let s = 90;
  let e = -180;
  let n = -90;
  for (const r of rings)
    for (const [x, y] of r) {
      w = Math.min(w, x);
      e = Math.max(e, x);
      s = Math.min(s, y);
      n = Math.max(n, y);
    }
  return w <= e ? [w, s, e, n] : null;
}

/** Inside a ring, in plain longitude and latitude: good enough for the small shapes the layers hold. */
function inside(ring: Ring, lat: number, lon: number): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** Every layer read once, with no time window: everything held. The cloud picture has no marks and is left out. */
export function nearIndex(ctx: MapContext, now: Date): NearIndex {
  const titles = new Map(mapLayers(ctx.r).map((l) => [l.id, l.title]));
  const layers: LayerIndex[] = [];
  for (const id of MAP_LAYER_IDS) {
    if (id === 'clouds') continue;
    const l = mapLayer(ctx, id);
    const entries: Entry[] = [];
    for (const p of l.points)
      entries.push({ kind: 'point', id: p.id, label: p.label, time: p.time, severity: p.severity, lat: p.lat, lon: p.lon, rings: [], open: false, box: null, countryPlaced: p.placed === 'country' });
    for (const c of l.cells) entries.push({ kind: 'cell', id: c.id, label: c.label, time: null, severity: null, lat: c.lat, lon: c.lon, rings: [c.boundary], open: false, box: null, countryPlaced: false });
    for (const a of l.areas) {
      const g = a.geometry;
      const rings: Ring[] = g.type === 'Polygon' ? g.coordinates.slice(0, 1) : g.type === 'MultiPolygon' ? g.coordinates.map((p) => p[0] ?? []) : [g.coordinates];
      const box = boxOf(rings);
      if (!box) continue;
      entries.push({ kind: 'area', id: a.id, label: a.label, time: a.time, severity: a.severity, lat: (box[1] + box[3]) / 2, lon: (box[0] + box[2]) / 2, rings, open: g.type === 'LineString' || g.type === 'MultiPoint', box, countryPlaced: false });
    }
    layers.push({
      id,
      title: titles.get(id) ?? id,
      state: l.state,
      sources: [...new Set(l.bases.map((b) => b.sourceName))],
      sample: l.bases.length > 0 && l.bases.every((b) => b.mode === 'sample'),
      entries,
      // A count of places drawn as marks of their own: they are listed by where they are, not again as the whole country.
      countries: new Map(l.countries.filter((c) => !c.mark).map((c) => [c.iso2, { label: c.label, severity: c.severity }])),
    });
  }
  return { layers, readAt: now.toISOString() };
}

/** How far a mark is from the spot, or null when beyond reach. */
function distance(e: Entry, lat: number, lon: number, reach: number): number | null {
  const dLat = reach / KM_PER_DEG;
  if (e.kind === 'area') {
    const [w, s, east, n] = e.box!;
    if (lat < s - dLat || lat > n + dLat) return null;
    const dLon = dLat / Math.max(0.05, Math.cos((lat * Math.PI) / 180));
    if (east - w < 180 && (lon < w - dLon || lon > east + dLon)) return null;
    if (!e.open && e.rings.some((r) => inside(r, lat, lon))) return 0;
    let best = Infinity;
    for (const r of e.rings) for (const [x, y] of r) best = Math.min(best, km({ lat, lon }, { lat: y, lon: x }));
    return best <= reach ? best : null;
  }
  if (Math.abs(e.lat - lat) > dLat + 1) return null;
  if (e.kind === 'cell' && inside(e.rings[0]!, lat, lon)) return 0;
  const d = km({ lat, lon }, { lat: e.lat, lon: e.lon });
  return d <= reach ? d : null;
}

/** What is held within reach of a spot, from the index: the nearest few of each layer, and how many each holds there. */
export function nearHere(index: NearIndex, spot: { lat: number; lon: number }, iso2: string | null, words: ApiPlaceWords | null, reach = NEAR_KM): ApiMapNear {
  const items: ApiMapNearItem[] = [];
  const layers: ApiMapNearLayer[] = [];
  let countryPlaced = 0;
  for (const l of index.layers) {
    const near: ApiMapNearItem[] = [];
    for (const e of l.entries) {
      const d = distance(e, spot.lat, spot.lon, reach);
      if (d === null) continue;
      if (e.countryPlaced) {
        countryPlaced++;
        continue;
      }
      near.push({ layer: l.id, kind: e.kind, id: e.id, label: e.label, time: e.time, km: Math.round(d), severity: e.severity });
    }
    const c = iso2 ? l.countries.get(iso2) : undefined;
    if (c) near.push({ layer: l.id, kind: 'country', id: iso2!, label: c.label, time: null, km: 0, severity: c.severity });
    if (!near.length) continue;
    // Nearest first; at the same distance, the raised first, then the newest.
    near.sort((a, b) => a.km - b.km || Number(!!b.severity) - Number(!!a.severity) || (b.time ?? '').localeCompare(a.time ?? '') || a.id.localeCompare(b.id));
    items.push(...near.slice(0, NEAR_PER_LAYER));
    layers.push({ layer: l.id, title: l.title, n: near.length, nearestKm: near[0]!.km, sources: l.sources, sample: l.sample });
  }
  layers.sort((a, b) => a.nearestKm - b.nearestKm || b.n - a.n);
  const order = new Map(layers.map((l, i) => [l.layer, i]));
  items.sort((a, b) => order.get(a.layer)! - order.get(b.layer)!);
  return {
    lat: spot.lat,
    lon: spot.lon,
    km: reach,
    near: words,
    items,
    layers,
    countryPlaced,
    notRead: index.layers.flatMap((l) => (l.state === 'not-held' || l.state === 'failed' ? [{ layer: l.id, title: l.title, why: l.state }] : [])),
    readAt: index.readAt,
  };
}
