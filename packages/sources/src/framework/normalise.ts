/**
 * Helpers for turning parsed records into entities, events and journal notes.
 *
 * Journal notes are what "since you last looked" reads. Each source decides
 * what is worth a note, so a probability moving in its third decimal place
 * never reaches you.
 */
import { createHash } from 'node:crypto';
import type { Severity } from '@tesserae/core';
import type { JournalNote, Normalised } from './types';

export const NOTHING: Normalised = Object.freeze({ entities: [], events: [], links: [] }) as Normalised;

export function eventId(sourceId: string, ownId: string): string {
  return `event:${sourceId}:${ownId}`;
}

/** A short, stable stand-in for an ID that is a URL or otherwise unwieldy. */
export function shortHash(s: string): string {
  return createHash('sha256').update(s).digest('hex').slice(0, 20);
}

export function note(field: string, summary: string, significance: Severity, before?: unknown, after?: unknown): JournalNote {
  return { field, summary, significance, ...(before === undefined ? {} : { before }), ...(after === undefined ? {} : { after }) };
}

/** NOAA R, S and G scale levels to the four-step severity scale. */
export function scaleSeverity(level: number | null | undefined): Severity {
  if (!level) return 'routine';
  if (level >= 4) return 'severe';
  if (level >= 3) return 'high';
  return 'elevated';
}

/** USGS PAGER alert colours to the four-step severity scale. */
export function pagerSeverity(alert: string | null | undefined): Severity {
  switch ((alert ?? '').toLowerCase()) {
    case 'red':
      return 'severe';
    case 'orange':
      return 'high';
    case 'yellow':
      return 'elevated';
    default:
      return 'routine';
  }
}

/** GDACS alert levels to the four-step severity scale. Red is high, not severe: severe is kept for PAGER red. */
export function gdacsSeverity(level: string | null | undefined): Severity {
  switch ((level ?? '').toLowerCase()) {
    case 'red':
      return 'high';
    case 'orange':
      return 'elevated';
    default:
      return 'routine';
  }
}

/** "0.27" → "27%", "0.00043" → "0.043%": two significant figures, never more than the model supports. */
export function formatProbability(p: number): string {
  const pct = p * 100;
  // Never round an estimate up to certainty: 0.99999 is "99.9%", not "100%".
  if (pct >= 99) return `${Math.floor(pct * 10) / 10}%`;
  if (pct >= 10) return `${Math.round(pct)}%`;
  return `${Number(pct.toPrecision(2))}%`;
}

export function within(time: string | null | undefined, ref: Date, seconds: number): boolean {
  if (!time) return false;
  const t = Date.parse(time);
  return Number.isFinite(t) && Math.abs(ref.getTime() - t) <= seconds * 1000;
}

export const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
export const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
