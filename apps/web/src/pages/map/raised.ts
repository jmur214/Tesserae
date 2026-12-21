/**
 * The words for what the brief raises on the map: the headline that
 * names them, and each pin's second line (where, when, on what evidence).
 */
import type { ApiMapBusy, ApiMapLayerId, ApiMapOverview, ApiMapRaised, ApiMapWindow, ApiMapWindowId } from '@tesserae/core';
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

/** Whether a raised item is older than the window: it is still pinned, and says so. */
export const beforeWindow = (r: ApiMapRaised, w: ApiMapWindow | undefined) => !!(w?.from && r.time && Date.parse(r.time) < Date.parse(w.from));

/** Where, when and on what evidence, in a line. */
export const moreOf = (r: ApiMapRaised, now = new Date()) => [r.near?.words, r.where, r.time ? formatUtcDay(r.time, now) : null, r.basis].filter(Boolean).join(' · ');

/** On the map at once, at most: the spoofing places first, then the interference groups. */
export const BUSIEST_MAX = 8;
const SPOOF_MAX = 3;

/** The busiest groups of the layers that are on: a few spoofing places, and the largest interference groups to fill the rest. */
export function busiestShown(all: ApiMapBusy[], on: (layer: ApiMapLayerId) => boolean): ApiMapBusy[] {
  const spoof = all.filter((b) => b.layer === 'spoofing' && on(b.layer)).slice(0, SPOOF_MAX);
  const rest = all.filter((b) => b.layer !== 'spoofing' && on(b.layer)).slice(0, BUSIEST_MAX - spoof.length);
  return [...rest, ...spoof];
}

/** "ship stopped at sea", but "GNSS warning measured": a capital starting an acronym stays. */
export const lowerFirst = (t: string) => (/^[A-Z]{2}/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1));

/** The headline names what is raised when there are few enough to name. */
export function headlineOf(o: ApiMapOverview | undefined): string {
  if (!o) return 'Map';
  const n = o.raised.length;
  if (!n) return 'Nothing the brief raises has a place on the map';
  if (n > 3) return `${n} raised on the map`;
  // Two or fewer are named with where they are: "ship stopped at sea in the North Sea".
  const names = o.raised.map((r) => (n <= 2 && r.near ? `${lowerFirst(r.short)} ${r.near.short}` : lowerFirst(r.short)));
  return `${n} raised on the map: ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')}${names.length > 2 ? ',' : ''} and ${names.at(-1)}`}`;
}
