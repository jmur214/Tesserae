/**
 * Hourly rain over Germany from the German weather service (DWD): its
 * radar composite, adjusted to rain gauges (RADOLAN RW), on a 1 km grid of
 * 900 by 900 cells. Tesserae reads it to tell rain from anything else when a
 * radiation station reads high: rain and snow wash radon's decay products
 * to the ground and raise readings for a few hours.
 *
 * Each hour's file is read as published and kept as 5 km squares: for each
 * square the most rain in any of its 25 cells, in tenths of a millimetre.
 * The file's size and SHA-256 are kept with it, so anyone can fetch the same
 * file and check the result. One file is also kept exactly as received, to
 * test the decoder against.
 */
import { createHash } from 'node:crypto';
import { deflateSync, gunzipSync, inflateSync } from 'node:zlib';
import { defineSource } from '../framework/define';
import { EgressError } from '../framework/egress';
import { unzip, zip } from '../formats';

export const RW_BASE = 'https://opendata.dwd.de/climate_environment/CDC/grids_germany/hourly/radolan/recent/bin/';

/** The composite's grid: 900 by 900 cells of 1 km. */
export const RW_CELLS = 900;
/** Kept in squares of this many cells a side. */
export const RAIN_SQUARE = 5;
export const RAIN_GRID = RW_CELLS / RAIN_SQUARE;
/** In a kept square: 254 is 25.4 mm or more, 255 is unknown (some cell gave no data). */
export const RAIN_CAP = 254;
export const RAIN_UNKNOWN = 255;

/** How the files are reduced; a change makes held days unreadable rather than wrong. */
export const RAIN_REDUCTION = { version: 1, square: RAIN_SQUARE, of: 'the most rain in any 1 km cell of the 5 km square, in tenths of a millimetre; 255 where any cell gave no data' } as const;

const FLAG_NO_DATA = 0x2000;
const FLAG_CLUTTER = 0x8000;
const VALUE_BITS = 0x0fff;

/**
 * Where a place falls on the composite's grid, in cells from its south-west
 * corner (x east, y north). The grid is polar stereographic on a sphere of
 * 6,370.04 km, true at 60° N and centred on 10° E (DWD's RADOLAN format
 * description). A cell is [floor(x), floor(y)].
 */
export function radolanXY(lat: number, lon: number): { x: number; y: number } {
  const R = 6_370.04;
  const rad = Math.PI / 180;
  const phi = lat * rad;
  const m = (1 + Math.sin(60 * rad)) / (1 + Math.sin(phi));
  const dl = (lon - 10) * rad;
  const x = R * m * Math.cos(phi) * Math.sin(dl);
  const y = -R * m * Math.cos(phi) * Math.cos(dl);
  return { x: x + 523.4622, y: y + 4_658.6447 };
}

/** The file holding the rain of the hour ending at `end` (a whole hour, UTC). */
export function rwFileName(end: Date): string {
  const s = end.toISOString();
  return `raa01-rw_10000-${s.slice(2, 4)}${s.slice(5, 7)}${s.slice(8, 10)}${s.slice(11, 13)}${s.slice(14, 16)}-dwd---bin.gz`;
}

export interface RwHeader {
  /** The end of the hour, UTC. */
  end: string;
  /** Total length of the file in bytes, as the header states it. */
  bytes: number;
  /** Minutes summed. */
  minutes: number;
  /** Header length, up to and including the end-of-text byte. */
  headerBytes: number;
}

/** Reads and checks a RADOLAN RW header (text, ending in byte 0x03). */
export function readRwHeader(raw: Uint8Array): RwHeader {
  const etx = raw.indexOf(3);
  if (etx < 0 || etx > 1_000) throw new Error('not a RADOLAN file: no end of header');
  const h = new TextDecoder('latin1').decode(raw.subarray(0, etx));
  const m = /^RW(\d{2})(\d{2})(\d{2})10000(\d{2})(\d{2})BY\s*(\d+)/.exec(h);
  if (!m) throw new Error(`not an RW header: ${h.slice(0, 40)}`);
  if (!/PR E-01/.test(h)) throw new Error('RW values are not in tenths of a millimetre');
  if (!/GP\s*900x\s*900/.test(h)) throw new Error('RW grid is not 900 by 900');
  const minutes = Number(/INT\s*(\d+)/.exec(h)?.[1]);
  if (minutes !== 60) throw new Error(`RW sums ${minutes} minutes, not 60`);
  const end = new Date(Date.UTC(2000 + Number(m[5]), Number(m[4]) - 1, Number(m[1]), Number(m[2]), Number(m[3]))).toISOString();
  return { end, bytes: Number(m[6]), minutes, headerBytes: etx + 1 };
}

export interface RwDecoded {
  header: RwHeader;
  /** Kept squares, row 0 to the south, RAIN_GRID by RAIN_GRID. */
  squares: Uint8Array;
  counts: { noData: number; clutter: number; wet: number };
}

/** A whole RW file (gunzipped) to 5 km squares. */
export function decodeRw(raw: Uint8Array): RwDecoded {
  const header = readRwHeader(raw);
  if (raw.length !== header.bytes) throw new Error(`RW file is ${raw.length} bytes; its header says ${header.bytes}`);
  if (raw.length - header.headerBytes !== RW_CELLS * RW_CELLS * 2) throw new Error('RW grid is not the size its header states');
  const view = new DataView(raw.buffer, raw.byteOffset + header.headerBytes, RW_CELLS * RW_CELLS * 2);
  const most = new Int16Array(RAIN_GRID * RAIN_GRID);
  const unknown = new Uint8Array(RAIN_GRID * RAIN_GRID);
  const counts = { noData: 0, clutter: 0, wet: 0 };
  for (let row = 0; row < RW_CELLS; row++) {
    const sr = Math.floor(row / RAIN_SQUARE) * RAIN_GRID;
    for (let col = 0; col < RW_CELLS; col++) {
      const c = view.getUint16((row * RW_CELLS + col) * 2, true);
      const s = sr + Math.floor(col / RAIN_SQUARE);
      if (c & FLAG_NO_DATA) {
        counts.noData++;
        unknown[s] = 1;
        continue;
      }
      if (c & FLAG_CLUTTER) counts.clutter++;
      const v = c & VALUE_BITS;
      if (v > 0) counts.wet++;
      if (v > most[s]!) most[s] = v;
    }
  }
  const squares = new Uint8Array(RAIN_GRID * RAIN_GRID);
  for (let i = 0; i < squares.length; i++) squares[i] = unknown[i] ? RAIN_UNKNOWN : Math.min(most[i]!, RAIN_CAP);
  return { header, squares, counts };
}

/** One UTC day of rain in 5 km squares. */
export interface RainDay {
  day: string;
  reduction: typeof RAIN_REDUCTION;
  /** By hour of the day (index 0 is 00:00 to 01:00 UTC): the squares, zlib-deflated and in base64; null where the hour is not held. */
  hours: (string | null)[];
  /** The file each hour was read from, as received. */
  files: ({ name: string; bytes: number; sha256: string } | null)[];
  counts: {
    /** Hours held. */
    hours: number;
    /** Hours whose file was asked for and not found. */
    missing: number;
  };
  /** Set when the day was limited to one place, for a replay: squares whose centre lies beyond `km` are set to unknown (255). */
  region?: { lat: number; lon: number; km: number };
}

/** The squares of one hour, or null when that hour is not held. */
export function rainSquares(d: RainDay, hour: number): Uint8Array | null {
  const b = d.hours[hour];
  if (!b) return null;
  const out = new Uint8Array(inflateSync(Buffer.from(b, 'base64')));
  if (out.length !== RAIN_GRID * RAIN_GRID) throw new Error(`rain for ${d.day} hour ${hour} is not a ${RAIN_GRID} by ${RAIN_GRID} grid`);
  return out;
}

/** A day limited to the squares whose centre lies within `km` of a place, for a replay: the others are set to unknown. */
export function rainDayNear(d: RainDay, place: { lat: number; lon: number; km: number }): RainDay {
  const { x, y } = radolanXY(place.lat, place.lon);
  const rad = Math.PI / 180;
  // The grid's scale at this latitude: true at 60° N.
  const r = place.km * ((1 + Math.sin(60 * rad)) / (1 + Math.sin(place.lat * rad)));
  const keep = new Uint8Array(RAIN_GRID * RAIN_GRID);
  for (let j = 0; j < RAIN_GRID; j++) {
    for (let i = 0; i < RAIN_GRID; i++) {
      const dx = (i + 0.5) * RAIN_SQUARE - x;
      const dy = (j + 0.5) * RAIN_SQUARE - y;
      if (dx * dx + dy * dy <= r * r) keep[j * RAIN_GRID + i] = 1;
    }
  }
  const hours = d.hours.map((_, h) => {
    const sq = rainSquares(d, h);
    if (!sq) return null;
    for (let i = 0; i < sq.length; i++) if (!keep[i]) sq[i] = RAIN_UNKNOWN;
    return packSquares(sq);
  });
  return { ...d, hours, region: { lat: place.lat, lon: place.lon, km: place.km } };
}

export function packSquares(squares: Uint8Array): string {
  return deflateSync(squares, { level: 9 }).toString('base64');
}

export function checkRainDay(d: RainDay): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.day ?? '')) throw new Error('no day in the rain');
  if (d.reduction?.version !== RAIN_REDUCTION.version) throw new Error(`rain reduced by version ${String(d.reduction?.version)}, this reader is version ${RAIN_REDUCTION.version}`);
  if (!Array.isArray(d.hours) || d.hours.length !== 24 || !Array.isArray(d.files) || d.files.length !== 24) throw new Error('rain does not hold 24 hours');
  let held = 0;
  for (let h = 0; h < 24; h++) {
    const f = d.files[h];
    if ((d.hours[h] === null) !== (f === null)) throw new Error(`rain hour ${h} has squares without a file, or a file without squares`);
    if (f) {
      held++;
      const end = new Date(Date.parse(`${d.day}T00:00:00Z`) + (h + 1) * 3_600_000);
      if (f.name !== rwFileName(end) || !/^[0-9a-f]{64}$/.test(f.sha256) || !(f.bytes > 0)) throw new Error(`rain hour ${h} does not say what it was read from`);
    }
  }
  if (held !== d.counts?.hours) throw new Error('the rain counts do not match its hours');
}

/** The end of the newest hour held, as an ISO time. */
export function newestRainHour(d: RainDay): string | null {
  for (let h = 23; h >= 0; h--) if (d.hours[h]) return new Date(Date.parse(`${d.day}T00:00:00Z`) + (h + 1) * 3_600_000).toISOString();
  return null;
}

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

/** A file is published about 25 minutes after its hour ends; it is not asked for before 40. */
const PUBLISHED_AFTER_MS = 40 * 60_000;

/** The UTC days a live fetch reads: today, and yesterday too in the first six hours, so a day's last hours are not missed. */
function liveDays(now: Date): string[] {
  const today = now.toISOString().slice(0, 10);
  const earlier = new Date(now.getTime() - 6 * 3_600_000).toISOString().slice(0, 10);
  return earlier === today ? [today] : [earlier, today];
}

export const dwdRain = defineSource<RainDay | RwDecoded['header']>({
  manifest: {
    id: 'dwd-rain',
    name: 'Hourly rain over Germany (DWD radar)',
    provider: 'Deutscher Wetterdienst (DWD), RADOLAN RW, reduced by Tesserae',
    homepage: 'https://opendata.dwd.de/climate_environment/CDC/grids_germany/hourly/radolan/',
    description:
      'Rain over Germany and its borders each hour, from the German weather service’s radars adjusted to rain gauges, kept by Tesserae as 5 km squares (the most rain in any 1 km cell of each). Read to tell rain from anything else when a radiation station reads high.',
    domains: ['geo'],
    evidenceKind: 'signatures',
    milestone: 'M8',
    status: 'live',
    hosts: ['opendata.dwd.de'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 600, fetchEverySeconds: 3_600, staleAfterSeconds: 4 * 3_600 },
    licence: {
      name: 'Creative Commons BY 4.0 (DWD terms of use)',
      url: 'https://opendata.dwd.de/climate_environment/CDC/Terms_of_use.txt',
      attribution: 'Source: Deutscher Wetterdienst',
      redistribution: 'bundled',
      note: 'Kept reduced to 5 km squares: a modified form of DWD’s data, marked as such.',
    },
    storageClass: 'derived',
    defaults: {
      order: 'One file per time, named by it.',
      pagination: 'None: each file is asked for by name.',
    },
    traps: [
      'A file is named by the end of the hour it sums (raa01-rw_10000-YYMMDDHHMM): the one at 15:00 is the rain from 14:00 to 15:00 UTC. Since 2023 one is published every 10 minutes, each the hour just ended; only the ones on the hour are read.',
      'Files appear about 25 minutes after their hour ends.',
      'The folder listing is 15 MB (every file since 1 January 2025): files are asked for by name, never by listing. Older years are in monthly archives under historical/.',
      'Each file is a text header ending in byte 0x03, then 900 by 900 two-byte little-endian values: 12 bits of tenths of a millimetre, and flags (0x2000 no data, 0x8000 clutter). Row 0 is the south.',
      'The grid is polar stereographic, true at 60° N and centred on 10° E, on a sphere of 6,370.04 km. The south-west corner (46.9526° N, 3.5889° E) and the north-east (54.7405° N, 15.7208° E) fall within 3 m of where the projection puts them.',
      'A dry hour is a file of under 10 KB; a wet one 35 to 40 KB.',
    ],
  },
  // A replay reads ten days whole: 240 files, and a few again when the connection drops.
  hostPolicies: { 'opendata.dwd.de': { minIntervalMs: 500, maxPerHour: 300 } },
  endpoints: [
    {
      name: 'day',
      description: 'Each hour of the UTC day so far (and the day before, in the first six hours), reduced to 5 km squares, with each file’s size and SHA-256.',
      url: RW_BASE,
      format: 'json',
      sample: 'day.json',
      mayBeEmpty: false,
      newestWithinSeconds: 4 * 3_600,
      // The 7 days a usual level is taken over, the 6 hours before it, the day judged, and a margin.
      byDay: { keepDays: 10, size: (r) => (r as RainDay).counts.hours },
      async assemble(ctx) {
        const days = ctx.pastDay !== undefined ? [ctx.pastDay] : liveDays(ctx.now);
        const out: RainDay[] = [];
        for (const day of days) {
          const d: RainDay = { day, reduction: RAIN_REDUCTION, hours: Array(24).fill(null), files: Array(24).fill(null), counts: { hours: 0, missing: 0 } };
          for (let h = 0; h < 24; h++) {
            const end = new Date(Date.parse(`${day}T00:00:00Z`) + (h + 1) * 3_600_000);
            if (end.getTime() + PUBLISHED_AFTER_MS > ctx.now.getTime()) break;
            const name = rwFileName(end);
            let body: Uint8Array;
            try {
              body = await ctx.fetchBytes(RW_BASE + name);
            } catch (e) {
              if (e instanceof EgressError && e.status === 404) {
                d.counts.missing++;
                continue;
              }
              throw e;
            }
            const decoded = decodeRw(new Uint8Array(gunzipSync(body)));
            if (decoded.header.end !== end.toISOString()) throw new Error(`${name} says it ends at ${decoded.header.end}`);
            d.hours[h] = packSquares(decoded.squares);
            d.files[h] = { name, bytes: body.length, sha256: sha256(body) };
            d.counts.hours++;
          }
          checkRainDay(d);
          if (d.counts.hours > 0) out.push(d);
        }
        if (!out.length) throw new Error(`DWD gave no rain files for ${days.join(' or ')}`);
        return {
          body: new TextEncoder().encode(JSON.stringify({ days: out })),
          contentType: 'application/json',
          url: RW_BASE,
          notes: `Reduced by Tesserae (rain reduction ${RAIN_REDUCTION.version}) from DWD’s RADOLAN RW files: ${out.map((d) => `${d.day}, ${d.counts.hours} hours${d.counts.missing ? `, ${d.counts.missing} missing` : ''}`).join('; ')}.`,
        };
      },
    },
    {
      name: 'hour',
      description: 'One hour’s file exactly as received, kept to test the decoder.',
      url: RW_BASE,
      format: 'zip',
      sample: 'hour.zip',
      captureOnly: true,
      mayBeEmpty: false,
      async assemble(ctx) {
        // The newest file on the hour that is surely published.
        const end = new Date(Math.floor((ctx.now.getTime() - PUBLISHED_AFTER_MS) / 3_600_000) * 3_600_000);
        const name = rwFileName(end);
        const body = await ctx.fetchBytes(RW_BASE + name);
        decodeRw(new Uint8Array(gunzipSync(body)));
        return { body: zip({ [name]: body }), url: RW_BASE + name, notes: `${name} as received (${body.length.toLocaleString('en-GB')} bytes), in a zip.` };
      },
    },
  ],
  parse(endpoint, body) {
    if (endpoint === 'day') {
      const doc = JSON.parse(new TextDecoder().decode(body)) as { days?: RainDay[] };
      if (!Array.isArray(doc.days) || !doc.days.length) throw new Error('no days of rain');
      for (const d of doc.days) checkRainDay(d);
      const newest = doc.days.map(newestRainHour).reduce<string | null>((a, t) => (t && (!a || t > a) ? t : a), null);
      return { records: doc.days, rejected: [], dataTime: newest, newest };
    }
    if (endpoint === 'hour') {
      const files = Object.entries(unzip(body));
      if (files.length !== 1) throw new Error('the hour’s zip should hold one file');
      const [name, gz] = files[0]!;
      const d = decodeRw(new Uint8Array(gunzipSync(gz)));
      if (name !== rwFileName(new Date(d.header.end))) throw new Error(`${name} holds the hour ending ${d.header.end}`);
      return { records: [d.header], rejected: [], dataTime: d.header.end, newest: d.header.end };
    }
    throw new Error(`dwd-rain has no endpoint ${endpoint}`);
  },
});
