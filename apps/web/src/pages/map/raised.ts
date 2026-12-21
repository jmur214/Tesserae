/**
 * The words for what the brief raises on the map: the headline that
 * names them, and each pin's second line (where, when, on what evidence).
 */
import type { ApiMapOverview, ApiMapRaised } from '@tesserae/core';
import { formatUtcDay } from '../../time';

/** Where, when and on what evidence, in a line. */
export const moreOf = (r: ApiMapRaised, now = new Date()) => [r.where, r.time ? formatUtcDay(r.time, now) : null, r.basis].filter(Boolean).join(' · ');

/** "ship stopped at sea", but "GNSS warning measured": a capital starting an acronym stays. */
const lowerFirst = (t: string) => (/^[A-Z]{2}/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1));

/** The headline names what is raised when there are few enough to name. */
export function headlineOf(o: ApiMapOverview | undefined): string {
  if (!o) return 'Map';
  const n = o.raised.length;
  if (!n) return 'Nothing the brief raises has a place on the map';
  if (n > 3) return `${n} raised on the map`;
  const names = o.raised.map((r) => lowerFirst(r.short));
  return `${n} raised on the map: ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')}${names.length > 2 ? ',' : ''} and ${names.at(-1)}`}`;
}
