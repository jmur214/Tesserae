/**
 * Time as people read it. Every time shown says which zone it is in, and
 * ages are rounded to what the data can support.
 */
import type { TimeZoneMode } from './prefs';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');

function parts(d: Date, zone: TimeZoneMode) {
  return zone === 'utc'
    ? { y: d.getUTCFullYear(), mo: d.getUTCMonth(), day: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes() }
    : { y: d.getFullYear(), mo: d.getMonth(), day: d.getDate(), h: d.getHours(), mi: d.getMinutes() };
}

function zoneLabel(d: Date, zone: TimeZoneMode): string {
  if (zone === 'utc') return 'UTC';
  const name = new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' }).formatToParts(d).find((p) => p.type === 'timeZoneName');
  return name?.value ?? 'local';
}

/** "11 Dec 18:53 UTC", with the year when it is not the current one. */
export function formatTime(iso: string, zone: TimeZoneMode, now = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'unknown time';
  const p = parts(d, zone);
  const year = p.y !== parts(now, zone).y ? ` ${p.y}` : '';
  return `${p.day} ${MONTHS[p.mo]}${year} ${pad(p.h)}:${pad(p.mi)} ${zoneLabel(d, zone)}`;
}

/** "15 Dec UTC": the UTC day, with the year when it is not the current one. Days from sources are UTC days, so they are never shifted into another zone. */
export function formatUtcDay(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'unknown day';
  const year = d.getUTCFullYear() !== now.getUTCFullYear() ? ` ${d.getUTCFullYear()}` : '';
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${year} UTC`;
}

/** A time of day in a zone: "04:08", "04:08:31" and the zone's name ("UTC"). */
export function clockOf(iso: string, zone: TimeZoneMode): { hm: string; hms: string; zone: string } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { hm: 'unknown time', hms: 'unknown time', zone: '' };
  const p = parts(d, zone);
  const hm = `${pad(p.h)}:${pad(p.mi)}`;
  return { hm, hms: `${hm}:${pad(zone === 'utc' ? d.getUTCSeconds() : d.getSeconds())}`, zone: zoneLabel(d, zone) };
}

/** "04:08:31 UTC": a time of day to the second, for a moment within a few minutes' pass. */
export function formatSeconds(iso: string, zone: TimeZoneMode): string {
  const c = clockOf(iso, zone);
  return `${c.hms} ${c.zone}`;
}

/** "11 December 2026" */
export function formatDate(iso: string, zone: TimeZoneMode): string {
  const d = new Date(iso);
  const p = parts(d, zone);
  const long = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return `${p.day} ${long[p.mo]} ${p.y}`;
}

/** Rounded age: "40 s", "12 min", "5 h", "3 days". */
export function formatAge(seconds: number): string {
  const s = Math.max(0, seconds);
  if (s < 90) return `${Math.round(s)} s`;
  if (s < 5_400) return `${Math.round(s / 60)} min`;
  if (s < 129_600) return `${Math.round(s / 3_600)} h`;
  return `${Math.round(s / 86_400)} days`;
}

export function ageOf(iso: string, now = new Date()): number {
  return (now.getTime() - Date.parse(iso)) / 1000;
}

/** Plain cadence: "every 15 min", "daily". */
export function formatEvery(seconds: number): string {
  if (seconds % 86_400 === 0) return seconds === 86_400 ? 'daily' : `every ${seconds / 86_400} days`;
  if (seconds % 3_600 === 0) return seconds === 3_600 ? 'hourly' : `every ${seconds / 3_600} h`;
  if (seconds >= 60) return `every ${Math.round(seconds / 60)} min`;
  return `every ${seconds} s`;
}

export const formatCount = (n: number) => n.toLocaleString('en-GB');
