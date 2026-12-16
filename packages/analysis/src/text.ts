/** Small helpers for the sentences the brief is written in. */
import type { Domain, Severity } from '@tesserae/core';

export const DOMAIN_LABEL: Record<Domain, string> = { cyber: 'Cyber', geo: 'Geopolitics', space: 'Space' };
export const SEVERITY_LABEL: Record<Severity, string> = { routine: 'Routine', elevated: 'Elevated', high: 'High', severe: 'Severe' };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "9 Dec", in UTC. Only for date-only facts: times are sent as ISO strings and formatted by the app. */
export function day(iso: string): string {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** "9 Dec 2026", in UTC: for dates that may fall in another year. */
export function date(iso: string): string {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** "A", "A and B", "A, B and C" */
export function list(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;
}

/** Whole hours or days, for durations stated in sentences. Rounded down: never overstated. */
export function duration(seconds: number): string {
  const h = Math.floor(seconds / 3_600);
  if (h < 1) return `${Math.max(1, Math.floor(seconds / 60))} min`;
  if (h < 48) return `${h} h`;
  return `${Math.floor(h / 24)} days`;
}

export function ageSeconds(time: string | null | undefined, ref: string | Date): number {
  if (!time) return Number.POSITIVE_INFINITY;
  return (new Date(ref).getTime() - Date.parse(time)) / 1000;
}

export const HOUR = 3_600;
export const DAY = 86_400;
