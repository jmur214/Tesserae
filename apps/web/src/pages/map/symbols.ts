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
  news: 'news',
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

export const FAMILIES: Family[] = [...new Set(Object.values(FAMILY))];

/** Each picture in a few words, for the key. */
export const SYMBOL_WORDS: Record<ApiMapSymbol, string> = {
  finding: 'Two or more kinds of evidence',
  fighting: 'Fighting',
  assault: 'Attack on people',
  news: 'Conflict in the news',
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
  const base = { symbol, family: FAMILY[symbol], dot: 1.7 + p.size * 1.7, heading: p.heading ?? 0 };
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
  /** Several places one mark may stand at: only the first with room is used. */
  one?: string;
}

/** How large the one mark that stands for a whole country is, by its count: from a small mark to one larger than the brief's own pins. */
export const countryR = (size: number) => 9.5 + size * 8;

const GRID = 40;
/** Two marks are clear of one another when their centres are this share of their radii apart. */
const CLEAR = 0.95;
/** A mark that must be seen may be partly covered: no nearer than this. */
const TUCKED = 0.65;

/**
 * Which marks have room for their picture: the weightiest first, each where
 * it would not lie over one already placed. Worked out in the map's own
 * units at a zoom, so panning changes nothing. A mark with several places and
 * room at none stands where it is covered least, if enough of it shows.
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
  /** How near the nearest mark is: 1 where the two just touch. */
  const gapOf = (w: Wants) => {
    const X = w.x * perUnit;
    const Y = w.y * perUnit;
    const cx = Math.floor(X / GRID);
    const cy = Math.floor(Y / GRID);
    let gap = Infinity;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const o of grid.get(`${cx + i},${cy + j}`) ?? []) gap = Math.min(gap, Math.hypot(o.x * perUnit - X, o.y * perUnit - Y) / (o.r + w.r));
    return gap;
  };
  const groups = new Map<string, Wants[]>();
  const stood = new Set<string>();
  // The places of each mark that has several, still to be tried.
  const left = new Map<string, number>();
  for (const w of wants) if (w.one) left.set(w.one, (left.get(w.one) ?? 0) + 1);
  const out = new Set<T>();
  for (const w of [...wants].sort((a, b) => b.weight - a.weight)) {
    if (w.one) {
      left.set(w.one, left.get(w.one)! - 1);
      if (stood.has(w.one)) continue;
    }
    if (gapOf(w) < CLEAR) {
      // None of its places is clear: before any lighter mark is placed, it takes the one covered least.
      if (w.one && !left.get(w.one)) {
        const best = wants.filter((o) => o.one === w.one).map((o) => ({ o, gap: gapOf(o) })).sort((a, b) => b.gap - a.gap)[0]!;
        if (best.gap >= TUCKED) {
          stood.add(w.one);
          put(best.o);
          out.add(best.o);
        }
      }
      continue;
    }
    if (w.group) {
      const mates = groups.get(w.group) ?? [];
      if (mates.some((o) => Math.hypot((o.x - w.x) * perUnit, (o.y - w.y) * perUnit) < (w.apart ?? 0))) continue;
      groups.set(w.group, [...mates, w]);
    }
    if (w.one) stood.add(w.one);
    put(w);
    out.add(w);
  }
  return out;
}

/** What is written beside a mark, at its size on screen. */
export interface Tag {
  text: string;
  w: number;
  /** Which side of the mark: right, or left where the map ends or its buttons are. */
  side: 1 | -1;
}
const TAG_H = 13;

/**
 * Which marks have room for the words beside them, the weightiest first:
 * the longer words where they fit, else the shorter, else none. None lies
 * over another mark or another's words, or where `open` says there is no map.
 */
export function tagsFor<T extends Wants>(marks: Iterable<T>, words: (m: T) => string[], width: (t: string) => number, perUnit: number, open: (r: { x: number; y: number; w: number; h: number }) => boolean = () => true): Map<T, Tag> {
  const all = [...marks].map((m) => ({ m, x: m.x * perUnit, y: m.y * perUnit }));
  const out = new Map<T, Tag>();
  const boxes: { x: number; y: number; w: number }[] = [];
  for (const { m, x, y } of [...all].sort((a, b) => b.m.weight - a.m.weight))
    for (const [text, side] of words(m).flatMap((t) => [[t, 1], [t, -1]] as [string, 1 | -1][])) {
      const w = width(text);
      const x0 = side === 1 ? x + m.r + 3 : x - m.r - 3 - w;
      const clear =
        open({ x: x0, y: y - TAG_H / 2, w, h: TAG_H }) &&
        all.every((o) => o.m === m || o.x + o.m.r < x0 || o.x - o.m.r > x0 + w || Math.abs(o.y - y) > o.m.r + TAG_H / 2) && boxes.every((b) => b.x + b.w < x0 || b.x > x0 + w || Math.abs(b.y - y) > TAG_H);
      if (!clear) continue;
      out.set(m, { text, w, side });
      boxes.push({ x: x0, y, w });
      break;
    }
  return out;
}
