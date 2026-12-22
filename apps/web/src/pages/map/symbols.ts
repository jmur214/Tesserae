/**
 * How a mark is drawn, for the page and the picture alike: which picture,
 * in which colour, how large on screen, and which marks have room for their
 * picture at a zoom. The rest are dots at their true places, and become
 * pictures as the map is zoomed in.
 */
import type { ApiMapLayerInfo, ApiMapPoint, ApiMapSymbol } from '@tesserae/core';

/** The colours, one for each kind of subject. None is a severity colour: those are the brief's alone. */
export type Family = 'conflict' | 'news' | 'gps' | 'hazard' | 'fire' | 'sea' | 'air' | 'space' | 'radio' | 'radiation' | 'cyber';

export const FAMILY: Record<ApiMapSymbol, Family> = {
  finding: 'conflict',
  fighting: 'conflict',
  assault: 'conflict',
  arrest: 'conflict',
  force: 'conflict',
  relations: 'conflict',
  'mass-violence': 'conflict',
  explosion: 'conflict',
  missile: 'conflict',
  mine: 'conflict',
  'attack-at-sea': 'conflict',
  gnss: 'gps',
  spoofing: 'gps',
  quake: 'hazard',
  flood: 'hazard',
  storm: 'hazard',
  volcano: 'hazard',
  drought: 'hazard',
  hazard: 'hazard',
  cloud: 'hazard',
  fire: 'fire',
  ship: 'sea',
  anchor: 'sea',
  closed: 'sea',
  aircraft: 'air',
  'no-fly': 'air',
  launch: 'space',
  radar: 'radio',
  radio: 'radio',
  radiation: 'radiation',
  outage: 'cyber',
  server: 'cyber',
};

export const FAMILIES: Family[] = [...new Set<Family>([...Object.values(FAMILY), 'news'])];

/** Each picture in a few words, for the key. */
export const SYMBOL_WORDS: Record<ApiMapSymbol, string> = {
  finding: 'Two or more kinds of evidence',
  fighting: 'Fighting',
  assault: 'Attack on people',
  arrest: 'Arrests and coercion',
  force: 'Show of force',
  relations: 'Relations cut back',
  'mass-violence': 'Mass violence',
  explosion: 'Explosion or gunfire',
  missile: 'Missile firing',
  mine: 'Mine',
  'attack-at-sea': 'Attack at sea',
  gnss: 'GPS interference',
  spoofing: 'False GPS positions',
  quake: 'Earthquake',
  flood: 'Flood',
  storm: 'Storm',
  volcano: 'Volcano',
  drought: 'Drought',
  hazard: 'Hazard',
  cloud: 'Clouds',
  fire: 'Fire or heat',
  ship: 'Ship',
  anchor: 'Ship stopped',
  closed: 'Closed to ships',
  aircraft: 'Military aircraft',
  'no-fly': 'Restricted airspace',
  launch: 'Rocket launch',
  radar: 'Radar interference',
  radio: 'Shortwave fade',
  radiation: 'Raised radiation',
  outage: 'Internet outage',
  server: 'Servers controlling malware',
};

/**
 * dot: only a place. badge: the picture in a disc. craft: a ship or aircraft
 * seen from above, pointing the way it moves. ripple: rings round an
 * earthquake, wider the stronger it is.
 */
export type Form = 'dot' | 'badge' | 'craft' | 'ripple';

export interface Look {
  form: Form;
  symbol: ApiMapSymbol;
  family: Family;
  /** In CSS pixels on screen, whatever the zoom: the whole mark's radius, and the dot's it is without room for more. */
  r: number;
  dot: number;
  heading: number;
}

/** How a point is drawn where there is room. */
export function lookOf(info: Pick<ApiMapLayerInfo, 'id' | 'symbol'>, p: Pick<ApiMapPoint, 'size' | 'symbol' | 'heading'>): Look {
  const symbol = p.symbol ?? info.symbol;
  // Conflict coded by machine from the news is quieter than what researchers recorded.
  const base = { symbol, family: info.id === 'conflict' ? ('news' as const) : FAMILY[symbol], dot: 1.7 + p.size * 1.7, heading: p.heading ?? 0 };
  // Nothing out of the ordinary there: a small grey dot.
  if (p.symbol === null) return { ...base, form: 'dot', family: 'news', r: 1.2, dot: 1.2 };
  if (info.id === 'quakes') return { ...base, form: 'ripple', r: 5 + p.size * 17 };
  if (p.heading !== undefined && (symbol === 'aircraft' || symbol === 'ship')) return { ...base, form: 'craft', r: 8 + p.size * 3 };
  return { ...base, form: 'badge', r: info.id === 'violence' ? 7.5 + p.size * 6 : info.id === 'conflict' ? 7 + p.size * 2.5 : 8.5 + p.size * 3 };
}

/** A mark asking for room: where it sits in the map's units, how large on screen, and how much it matters. */
export interface Wants {
  x: number;
  y: number;
  /** In CSS pixels. */
  r: number;
  weight: number;
  /** Marks of one group stand at least this far apart, in CSS pixels: a few pictures say what a field of cells is. */
  group?: string;
  apart?: number;
}

const GRID = 40;

/**
 * Which marks have room for their picture: the weightiest first, each where
 * it would not lie over one already placed. Worked out in the map's own
 * units at a zoom, so panning changes nothing.
 */
export function roomFor<T extends Wants>(wants: T[], perUnit: number, blocked: { x: number; y: number; r: number }[] = []): Set<T> {
  const grid = new Map<string, Wants[]>();
  const put = (w: Wants) => {
    const key = `${Math.floor((w.x * perUnit) / GRID)},${Math.floor((w.y * perUnit) / GRID)}`;
    const at = grid.get(key);
    if (at) at.push(w);
    else grid.set(key, [w]);
  };
  for (const b of blocked) put({ ...b, weight: Infinity });
  const groups = new Map<string, Wants[]>();
  const out = new Set<T>();
  for (const w of [...wants].sort((a, b) => b.weight - a.weight)) {
    const X = w.x * perUnit;
    const Y = w.y * perUnit;
    const cx = Math.floor(X / GRID);
    const cy = Math.floor(Y / GRID);
    let free = true;
    for (let i = -1; i <= 1 && free; i++)
      for (let j = -1; j <= 1 && free; j++)
        for (const o of grid.get(`${cx + i},${cy + j}`) ?? [])
          if (Math.hypot(o.x * perUnit - X, o.y * perUnit - Y) < (o.r + w.r) * 0.95) {
            free = false;
            break;
          }
    if (!free) continue;
    if (w.group) {
      const mates = groups.get(w.group) ?? [];
      if (mates.some((o) => Math.hypot((o.x - w.x) * perUnit, (o.y - w.y) * perUnit) < (w.apart ?? 0))) continue;
      groups.set(w.group, [...mates, w]);
    }
    put(w);
    out.add(w);
  }
  return out;
}
