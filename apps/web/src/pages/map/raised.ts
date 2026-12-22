/**
 * The words for what the brief raises on the map: the headline that
 * names them, and each pin's second line (where, when, on what evidence).
 */
import type { ApiMapBusy, ApiMapLayerId, ApiMapOverview, ApiMapRaised, ApiMapRaisedKind, ApiMapWindow, ApiMapWindowId } from '@tesserae/core';
import type { TimeZoneMode } from '../../prefs';
import { formatTime, formatUtcDay } from '../../time';

/** The windows offered, 7 days first chosen. */
export const WINDOWS: { id: ApiMapWindowId; label: string }[] = [
  { id: '24h', label: '24 hours' },
  { id: '7d', label: '7 days' },
  { id: '30d', label: '30 days' },
  { id: 'all', label: 'All held' },
];
export const DEFAULT_WINDOW: ApiMapWindowId = '7d';
export const windowOf = (x: string | null): ApiMapWindowId => WINDOWS.find((w) => w.id === x)?.id ?? DEFAULT_WINDOW;

/** The line above the headline: the window, and where it ends. */
export function windowLine(w: ApiMapWindow | undefined, zone: TimeZoneMode, now = new Date()): string {
  if (!w) return 'Map';
  if (w.from === null) return 'Map · everything held';
  const to = formatTime(w.to, zone, now);
  return w.anchored === 'newest-held' ? `Map · ${w.label} to the newest data held, ${to}` : `Map · the last ${w.label}, to ${to}`;
}

/** Whether a raised item is older than the window: it is still pinned, and says so. What lasts, as an outage does, is dated by its start, so its date does not make it old. */
export const beforeWindow = (r: ApiMapRaised, w: ApiMapWindow | undefined) => !!(w?.from && r.time && !r.lasted && Date.parse(r.time) < Date.parse(w.from));

/** Where, when and on what evidence, in a line. */
export const moreOf = (r: ApiMapRaised, now = new Date()) => [r.near?.words, r.where, r.time ? formatUtcDay(r.time, now) : null, r.basis].filter(Boolean).join(' · ');

/** On the map at once, at most. */
export const BUSIEST_MAX = 11;
const FIGHTING_MAX = 6;
const SPOOF_MAX = 2;

/** The busiest groups of the layers that are on, in the order they get their labels: the deadliest fighting, the largest interference groups, a few spoofing places. */
export function busiestShown(all: ApiMapBusy[], on: (layer: ApiMapLayerId) => boolean): ApiMapBusy[] {
  const of = (layer: ApiMapLayerId) => (on(layer) ? all.filter((b) => b.layer === layer) : []);
  const spoof = of('spoofing').slice(0, SPOOF_MAX);
  const gnss = of('gnss');
  const fighting = of('violence').slice(0, FIGHTING_MAX + Math.max(0, 3 - gnss.length));
  return [...fighting, ...gnss.slice(0, BUSIEST_MAX - spoof.length - fighting.length), ...spoof];
}

/** "ship stopped at sea", but "GNSS warning measured": a capital starting an acronym stays. */
export const lowerFirst = (t: string) => (/^[A-Z]{2}/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1));

/** What several raised items of one kind are called together. A kind not listed is called by its own label. */
const MANY: Partial<Record<ApiMapRaisedKind, string>> = {
  outage: 'internet outages',
  quake: 'earthquakes',
  flood: 'flood alerts',
  storm: 'storm alerts',
  volcano: 'volcano alerts',
  drought: 'drought alerts',
  fire: 'fires',
  ship: 'ships stopped at sea',
  gnss: 'GPS interference',
  radar: 'radar interference',
  aircraft: 'military aircraft gathering',
  radiation: 'raised radiation',
  radio: 'shortwave fades',
  explosion: 'explosions',
};
/** Kinds named in the headline; the rest are counted. */
const KINDS_NAMED = 4;

const listed = (names: string[]) => (names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/** One kind of thing, and where: "internet outages in 7 countries", "earthquakes (Turkey, Japan)". */
function kindWords(items: ApiMapRaised[]): string {
  const first = items[0]!;
  const regions = [...new Set(items.map((r) => r.region).filter((x): x is string => !!x))];
  const one = `${lowerFirst(first.tag)}${first.near ? ` ${first.near.short}` : first.region ? ` in ${first.region}` : ''}`;
  if (items.length === 1) return one;
  const many = MANY[first.kind] ?? lowerFirst(first.tag);
  // Two items in one place may be one event told by two sources: never counted as two.
  if (regions.length === 1) return `${one} (${items.length} items)`;
  if (!regions.length) return many;
  if (first.kind === 'outage') return `${many} in ${regions.length > 3 ? `${regions.length} countries` : listed(regions)}`;
  return regions.length > 3 ? `${many} in ${regions.length} places` : `${many} (${regions.join(', ')})`;
}

/** What these are and where, by kind, in their order. */
function wordsFor(raised: ApiMapRaised[]): string {
  const kinds = new Map<string, ApiMapRaised[]>();
  for (const r of raised) {
    // Rules with no kind of their own are kept apart by what they are called.
    const key = r.kind === 'finding' || r.kind === 'hazard' ? `${r.kind}:${r.tag}` : r.kind;
    kinds.set(key, [...(kinds.get(key) ?? []), r]);
  }
  const groups = [...kinds.values()];
  const named = groups.slice(0, groups.length > KINDS_NAMED + 1 ? KINDS_NAMED : groups.length);
  const rest = groups.slice(named.length).reduce((n, g) => n + g.length, 0);
  return listed([...named.map(kindWords), ...(rest ? [`${rest} more`] : [])]);
}

const upperFirst = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** The headline says what is raised and where, by kind, in the brief's order, however many there are. What is older than the window is not told as if it were from it. */
export function headlineOf(o: ApiMapOverview | undefined): string {
  if (!o) return 'Map';
  if (!o.raised.length) return 'Nothing the brief raises has a place on the map';
  const within = o.raised.filter((r) => !beforeWindow(r, o.window));
  const older = o.raised.filter((r) => beforeWindow(r, o.window));
  if (!older.length) return upperFirst(wordsFor(within));
  return within.length ? `${upperFirst(wordsFor(within))}. Still raised: ${wordsFor(older)}` : `Still raised from before: ${wordsFor(older)}`;
}

/** A source's "34 km ESE of Erciş, Turkey" as "near Erciş, Turkey", where that is no further than a label may round. The card has it in full. */
const nearer = (at: string) => {
  const m = /^(\d+) km [NSEW]{1,3} of (.+)$/.exec(at);
  return m && Number(m[1]) <= 50 ? `near ${m[2]}` : at;
};

/** A pin's label: what it is, then where, and how long or when. Where only one line fits it says what: the map shows where. */
export const labelOf = (r: ApiMapRaised, now = new Date()): { tag: string; line: string; brief: string } => ({
  tag: r.tag,
  line: [r.at && nearer(r.at), r.lasted ?? (r.time ? formatUtcDay(r.time, now).replace(/ UTC$/, '') : null)].filter(Boolean).join(' · '),
  brief: r.tag,
});
