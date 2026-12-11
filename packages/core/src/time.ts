/**
 * Time helpers. Every timestamp stored or sent is ISO 8601 in UTC.
 * Sources disagree wildly on format, so each conversion is explicit.
 */

/** ISO 8601 in UTC with millisecond precision. */
export function iso(d: Date | number): string {
  return new Date(d).toISOString();
}

/** ISO-like date and time with no zone: `2026-12-11 15:00:00.000`, `2026-12-11T15:00:00`. */
const ISO_NO_ZONE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;
/** RFC 2822 with no zone: `Fri, 11 Dec 2026 16:28:00`. */
const RFC2822_NO_ZONE = /^(\w{3},\s*)?\d{1,2}\s+\w{3}\s+\d{4}\s+\d{2}:\d{2}(:\d{2})?$/;

/**
 * Parse a timestamp, reading one given without a time-zone designator
 * (CelesTrak epochs, NOAA time tags) as UTC. JavaScript would otherwise
 * read it as local time. Zoned forms (ISO with Z or an offset, RFC 2822
 * with GMT or -0800) keep their zone.
 */
export function parseUtc(s: string): Date | null {
  const t = s.trim();
  if (!t) return null;
  let candidate = t;
  if (ISO_NO_ZONE.test(t)) candidate = t.replace(' ', 'T') + 'Z';
  else if (RFC2822_NO_ZONE.test(t)) candidate = t + ' GMT';
  else if (/^\d{4}-\d{2}-\d{2}$/.test(t)) candidate = t + 'T00:00:00Z';
  const d = new Date(candidate);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function fromUnixSeconds(s: number): Date {
  return new Date(s * 1000);
}

/** The latest of a set of ISO timestamps, or null. */
export function latest(values: Iterable<string | null | undefined>): string | null {
  let best: number | null = null;
  for (const v of values) {
    if (!v) continue;
    const t = Date.parse(v);
    if (!Number.isNaN(t) && (best === null || t > best)) best = t;
  }
  return best === null ? null : iso(best);
}

/** Seconds between two instants, b − a. */
export function secondsBetween(a: string | Date, b: string | Date): number {
  return (new Date(b).getTime() - new Date(a).getTime()) / 1000;
}
