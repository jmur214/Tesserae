/**
 * Decoding helpers shared by the source modules.
 */
import { gunzipSync } from 'node:zlib';
import { Unzip, UnzipInflate, unzipSync, zipSync } from 'fflate';
import { XMLParser } from 'fast-xml-parser';
import Papa from 'papaparse';
import { iso, parseUtc } from '@tesserae/core';
import type { Rejected } from '../framework/types';

const decoder = new TextDecoder('utf-8');

export function text(body: Uint8Array): string {
  // Strip a UTF-8 byte-order mark if present.
  const s = decoder.decode(body);
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

export function json<T = unknown>(body: Uint8Array): T {
  return JSON.parse(text(body)) as T;
}

/** One JSON value per line. Blank lines are skipped. */
export function ndjson<T = unknown>(body: Uint8Array): { values: T[]; rejected: Rejected[] } {
  const values: T[] = [];
  const rejected: Rejected[] = [];
  text(body)
    .split('\n')
    .forEach((line, index) => {
      const t = line.trim();
      if (!t) return;
      try {
        values.push(JSON.parse(t) as T);
      } catch {
        rejected.push({ index, reason: 'not valid JSON' });
      }
    });
  return { values, rejected };
}

export interface CsvOptions {
  delimiter?: string;
  header?: boolean;
  /** Lines starting with this are comments (EPSS puts its model version there). */
  comments?: string | false;
}

export function csv(body: Uint8Array, opts: CsvOptions = {}): { rows: Record<string, string>[]; fields: string[] } {
  const res = Papa.parse<Record<string, string>>(text(body), {
    header: opts.header ?? true,
    delimiter: opts.delimiter ?? '',
    comments: opts.comments ?? false,
    skipEmptyLines: true,
  });
  return { rows: res.data, fields: res.meta.fields ?? [] };
}

/** Rows without a header line (GDELT event files). */
export function csvRows(body: Uint8Array | string, delimiter: string): string[][] {
  const res = Papa.parse<string[]>(typeof body === 'string' ? body : text(body), {
    header: false,
    delimiter,
    skipEmptyLines: true,
    quoteChar: delimiter === '\t' ? '\u0000' : '"',
  });
  return res.data;
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  parseTagValue: false,
  trimValues: true,
  isArray: (name) => ['item', 'entry', 'link', 'category'].includes(name),
});

export function xml<T = unknown>(body: Uint8Array): T {
  return xmlParser.parse(text(body)) as T;
}

export function unzip(body: Uint8Array): Record<string, Uint8Array> {
  return unzipSync(body);
}

/**
 * Visit each member of a large archive in turn, without expanding the whole
 * archive in memory. The visitor decides what to keep.
 */
export function unzipEach(body: Uint8Array, visit: (name: string, data: Uint8Array) => void): void {
  const uz = new Unzip();
  uz.register(UnzipInflate);
  uz.onfile = (file) => {
    const chunks: Uint8Array[] = [];
    file.ondata = (err, chunk, final) => {
      if (err) throw err;
      chunks.push(chunk);
      if (!final) return;
      const size = chunks.reduce((n, c) => n + c.byteLength, 0);
      const data = new Uint8Array(size);
      let at = 0;
      for (const c of chunks) {
        data.set(c, at);
        at += c.byteLength;
      }
      visit(file.name, data);
    };
    file.start();
  };
  uz.push(body, true);
}

/**
 * Build a zip from files kept byte-exact. Used for recorded subsets: the
 * member files are the source's own bytes; only the container is new.
 * A fixed timestamp keeps the output identical across runs.
 */
export function zip(files: Record<string, Uint8Array>): Uint8Array {
  const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)));
  return zipSync(sorted, { level: 9, mtime: new Date('2000-01-01T00:00:00Z') });
}

/** Decompress if the bytes start with the gzip magic number; otherwise return as-is. */
export function maybeGunzip(body: Uint8Array): Uint8Array {
  return body[0] === 0x1f && body[1] === 0x8b ? new Uint8Array(gunzipSync(body)) : body;
}

/* ------------------------------------------------------------------ */
/* Value helpers                                                       */
/* ------------------------------------------------------------------ */

/** Timestamp to ISO, reading zone-less values as UTC. Null if unreadable. */
export function toIso(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return iso(v);
  const d = parseUtc(String(v));
  return d ? iso(d) : null;
}

/**
 * A zone-less local time ("2026-12-16 17:15:16.598779") read in a named time
 * zone, to ISO UTC. Daylight saving is followed. Null if unreadable.
 */
export function zonedToIso(local: string, timeZone: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?$/.exec(local.trim());
  if (!m) return null;
  const ms = m[7] ? Math.round(Number(m[7]) * 1000) : 0;
  const asUtc = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +(m[6] ?? 0), ms);
  if (Number.isNaN(asUtc)) return null;
  const fmt = new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  /** The zone's offset from UTC at an instant, in ms. */
  const offset = (t: number) => {
    const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!) - Math.floor(t / 1000) * 1000;
  };
  // Two passes settle the offset either side of a daylight-saving change.
  let t = asUtc - offset(asUtc);
  t = asUtc - offset(t);
  return new Date(t).toISOString();
}

export function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).trim());
  return Number.isFinite(n) ? n : null;
}

export function str(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
}

/** Collect results, sending anything that throws to the rejected list instead of dropping it. */
export function collect<I, R>(items: I[], fn: (item: I, index: number) => R | null): { records: R[]; rejected: Rejected[] } {
  const records: R[] = [];
  const rejected: Rejected[] = [];
  items.forEach((item, index) => {
    try {
      const r = fn(item, index);
      if (r === null) rejected.push({ index, reason: 'missing required fields' });
      else records.push(r);
    } catch (err) {
      rejected.push({ index, reason: (err as Error).message });
    }
  });
  return { records, rejected };
}
