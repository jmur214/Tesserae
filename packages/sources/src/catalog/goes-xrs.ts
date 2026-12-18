/**
 * The Sun's X-rays as GOES measures them, from NOAA's own instrument files
 * on AWS (EXIS XRS, level 1b): one file every 30 seconds, a reading every
 * second. NOAA's live feed (the swpc source) keeps only the last 7 days, so
 * a replay of an older flare reads these files instead.
 *
 * Each hour is reduced to 1-minute means of the long-wave channel
 * (0.1 to 0.8 nm), the one NOAA's flare classes are measured in, from the
 * detector each reading marks as primary: the sensitive one saturates in
 * large flares. Readings the file flags as invalid or of doubtful quality
 * are left out. Every file's size and SHA-256 are kept, so anyone can fetch
 * the same files and check.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import h5wasm from 'h5wasm/node';
import { defineSource } from '../framework/define';
import { unzip, zip } from '../formats';
import type { AssembleContext } from '../framework/types';

/** The satellites whose files are read, by their buckets. */
export const XRS_BUCKETS: Record<number, string> = { 16: 'noaa-goes16', 18: 'noaa-goes18', 19: 'noaa-goes19' };
export const xrsBucketUrl = (satellite: number) => {
  const b = XRS_BUCKETS[satellite];
  if (!b) throw new Error(`no GOES-${satellite} bucket`);
  return `https://${b}.s3.amazonaws.com`;
};

/** How an hour is reduced; a change makes held hours unreadable rather than wrong. */
export const XRS_REDUCTION = { version: 1, of: 'the mean of each minute’s readings of the long-wave channel (0.1 to 0.8 nm) from the primary detector, leaving out readings flagged invalid or of doubtful quality', minReadings: 30 } as const;

/** Seconds in the files count from 2000-01-01 12:00 UTC, leap seconds left out (as JavaScript's clock does). */
const EPOCH = Date.UTC(2000, 0, 1, 12);

export interface XrsReading {
  /** Centre of the reading, ISO. */
  time: string;
  /** W/m², long-wave channel, primary detector; null where flagged or missing. */
  flux: number | null;
  /** 0 the sensitive detector, 1 the one for large flares. */
  primary: number;
}

export interface XrsFile {
  name: string;
  satellite: number;
  start: string;
  readings: XrsReading[];
  /** Readings left out by the file's own flags. */
  flagged: number;
}

export interface XrsHour {
  satellite: number;
  /** Start of the UTC hour, ISO. */
  hour: string;
  reduction: typeof XRS_REDUCTION;
  /** W/m² for each minute of the hour; null where fewer than 30 good readings. */
  minutes: (number | null)[];
  counts: { files: number; readings: number; flagged: number; minutes: number };
  files: { name: string; bytes: number; sha256: string }[];
}

type H5Value = number | bigint | ArrayLike<number> | string;

/** Reads one EXIS-L1b-SFXR file. */
export async function readXrsFile(bytes: Uint8Array, name: string): Promise<XrsFile> {
  const { satellite, start } = xrsFileName(name);
  await h5wasm.ready;
  // The Node build of h5wasm opens real paths, so the file goes to a private temporary folder for as long as it is read.
  const dir = mkdtempSync(join(tmpdir(), 'tesserae-xrs-'));
  const path = join(dir, 'xrs.nc');
  try {
    writeFileSync(path, bytes);
    const f = new h5wasm.File(path, 'r');
    try {
      const values = (k: string): number[] => {
        const d = f.get(k);
        if (!d || !(d instanceof h5wasm.Dataset)) throw new Error(`xrs: ${name} has no ${k}`);
        return Array.from(d.value as ArrayLike<number>, Number);
      };
      const meaning = String((f.get('primary_xrsb') as { attrs: Record<string, { value: H5Value }> }).attrs.flag_meanings?.value ?? '');
      if (meaning !== 'solar_minimum_channel_1_is_primary solar_maximum_channel_2_is_primary') throw new Error(`xrs: ${name} marks its primary detector another way: ${meaning}`);
      const time = values('time');
      const b1 = values('irradiance_xrsb1');
      const b2 = values('irradiance_xrsb2');
      const primary = values('primary_xrsb');
      const quality = values('quality_flags');
      const invalid = values('invalid_flags');
      if (![b1, b2, primary, quality, invalid].every((a) => a.length === time.length)) throw new Error(`xrs: ${name} has variables of different lengths`);
      let flagged = 0;
      const readings = time.map((t, i) => {
        const p = primary[i]!;
        const v = p === 0 ? b1[i]! : p === 1 ? b2[i]! : NaN;
        const good = quality[i] === 0 && invalid[i] === 0 && Number.isFinite(v) && v > 0 && v < 1;
        if (!good) flagged++;
        return { time: new Date(EPOCH + t * 1_000).toISOString(), flux: good ? v : null, primary: p };
      });
      return { name, satellite, start, readings, flagged };
    } finally {
      f.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** One minute's mean from a list of readings, or null with fewer than 30 good ones. */
export function minuteMeans(hour: string, readings: XrsReading[]): (number | null)[] {
  const t0 = Date.parse(hour);
  const sums = Array<number>(60).fill(0);
  const ns = Array<number>(60).fill(0);
  for (const r of readings) {
    if (r.flux === null) continue;
    const m = Math.floor((Date.parse(r.time) - t0) / 60_000);
    if (m < 0 || m >= 60) continue;
    sums[m]! += r.flux;
    ns[m]!++;
  }
  return sums.map((s, i) => (ns[i]! >= XRS_REDUCTION.minReadings ? s / ns[i]! : null));
}

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** The folder holding an hour's files: EXIS-L1b-SFXR/YYYY/DDD/HH/. */
export function xrsPrefix(hour: Date): string {
  const y = hour.getUTCFullYear();
  const doy = Math.floor((hour.getTime() - Date.UTC(y, 0, 1)) / 86_400_000) + 1;
  return `EXIS-L1b-SFXR/${y}/${pad(doy, 3)}/${pad(hour.getUTCHours())}/`;
}

/** The files of one hour, as listed (with their sizes). A file that starts in the hour before but runs into it is listed there. */
export async function listXrsHour(ctx: Pick<AssembleContext, 'fetchBytes'>, satellite: number, hour: Date): Promise<{ key: string; size: number }[]> {
  const url = `${xrsBucketUrl(satellite)}/?list-type=2&prefix=${xrsPrefix(hour)}`;
  const xml = new TextDecoder().decode(await ctx.fetchBytes(url));
  if (/<IsTruncated>true<\/IsTruncated>/.test(xml)) throw new Error(`xrs: ${xrsPrefix(hour)} lists more than one page`);
  return [...xml.matchAll(/<Key>([^<]+)<\/Key>.*?<Size>(\d+)<\/Size>/g)].map((m) => ({ key: m[1]!, size: Number(m[2]) }));
}

/** Read every file of the hour and the last file of the hour before (it runs into this one), and reduce them. */
export async function readXrsHour(ctx: Pick<AssembleContext, 'fetchBytes'>, satellite: number, hour: Date): Promise<XrsHour> {
  const listed = await listXrsHour(ctx, satellite, hour);
  const before = await listXrsHour(ctx, satellite, new Date(hour.getTime() - 3_600_000));
  const keys = [...before.slice(-1), ...listed];
  const files: XrsHour['files'] = [];
  const readings: XrsReading[] = [];
  for (const k of keys) {
    const bytes = await ctx.fetchBytes(`${xrsBucketUrl(satellite)}/${k.key}`);
    const name = k.key.split('/').at(-1)!;
    if (bytes.length !== k.size) throw new Error(`${name}: ${bytes.length} bytes read, the listing says ${k.size}`);
    const f = await readXrsFile(bytes, name);
    if (f.satellite !== satellite) throw new Error(`${name} is from GOES-${f.satellite}`);
    files.push({ name, bytes: bytes.length, sha256: sha256(bytes) });
    readings.push(...f.readings);
  }
  const iso = hour.toISOString();
  const minutes = minuteMeans(iso, readings);
  const inHour = readings.filter((r) => r.time >= iso && Date.parse(r.time) < hour.getTime() + 3_600_000);
  const h: XrsHour = {
    satellite,
    hour: iso,
    reduction: XRS_REDUCTION,
    minutes,
    counts: { files: files.length, readings: inHour.length, flagged: inHour.filter((r) => r.flux === null).length, minutes: minutes.filter((v) => v !== null).length },
    files,
  };
  checkXrsHour(h);
  return h;
}

export function checkXrsHour(h: XrsHour): void {
  if (!XRS_BUCKETS[h.satellite]) throw new Error(`xrs: GOES-${h.satellite} is not read`);
  if (Number.isNaN(Date.parse(h.hour)) || new Date(h.hour).toISOString().slice(14) !== '00:00.000Z') throw new Error(`xrs: not an hour: ${h.hour}`);
  if (h.reduction?.version !== XRS_REDUCTION.version) throw new Error(`xrs: ${h.hour} was reduced another way`);
  if (!Array.isArray(h.minutes) || h.minutes.length !== 60) throw new Error(`xrs: ${h.hour} does not hold 60 minutes`);
  for (const v of h.minutes) if (v !== null && !(Number.isFinite(v) && v > 0 && v < 1)) throw new Error(`xrs: ${h.hour} holds an impossible flux: ${v}`);
  if (h.counts.minutes !== h.minutes.filter((v) => v !== null).length) throw new Error(`xrs: ${h.hour} counts do not add up`);
}

/** The newest hour surely complete on AWS: files appear within a minute or two. */
const newestHour = (now: Date) => new Date(Math.floor((now.getTime() - 10 * 60_000) / 3_600_000) * 3_600_000 - 3_600_000);

/** The satellite NOAA names primary for X-rays in December 2026. */
const PRIMARY = 18;

/** The raw file held as a sample: what its name says, and its size. */
export interface XrsFileHeld {
  name: string;
  satellite: number;
  start: string;
  bytes: number;
}

/** What an XRS file's name says: the satellite and the start of its 30 seconds. */
export function xrsFileName(name: string): { satellite: number; start: string } {
  const m = /^OR_EXIS-L1b-SFXR_G(\d{2})_s(\d{4})(\d{3})(\d{2})(\d{2})(\d{2})\d*_e\d+_c\d+\.nc$/.exec(name);
  if (!m) throw new Error(`not an XRS file name: ${name}`);
  return { satellite: Number(m[1]), start: new Date(Date.UTC(Number(m[2]), 0, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]))).toISOString() };
}

export const goesXrs = defineSource<XrsHour | XrsFileHeld>({
  manifest: {
    id: 'goes-xrs',
    name: 'X-rays from the Sun, GOES instrument files',
    provider: 'NOAA, on AWS',
    homepage: 'https://registry.opendata.aws/noaa-goes/',
    description: 'The Sun’s X-ray brightness as the GOES satellites measure it, from NOAA’s own instrument files (EXIS XRS, level 1b), a reading every second. Read for a replay of an older flare, reduced to 1-minute means of the channel NOAA’s flare classes use.',
    domains: ['space'],
    evidenceKind: 'signatures',
    milestone: 'M8',
    status: 'live',
    hosts: ['noaa-goes16.s3.amazonaws.com', 'noaa-goes18.s3.amazonaws.com', 'noaa-goes19.s3.amazonaws.com'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 30, fetchEverySeconds: 86_400, staleAfterSeconds: 365 * 86_400 },
    licence: {
      name: 'NOAA open data: no restrictions, attribution requested',
      url: 'https://registry.opendata.aws/noaa-goes/',
      attribution: 'NOAA GOES-R series EXIS XRS data, via the NOAA Open Data Dissemination Program. Averaged by Tesserae to 1 minute: not the original data, and not endorsed by NOAA.',
      redistribution: 'bundled',
    },
    storageClass: 'derived',
    defaults: { order: 'Files by name, which holds the start of their 30 seconds.', pagination: 'S3 listings of up to 1,000 keys; an hour holds 120 files.' },
    traps: [
      'Each file holds two detectors per channel: the sensitive one saturates in large flares (at 6.4 × 10⁻⁴ W/m² on GOES-16, 3 October 2024), so each reading’s own flag says which to use.',
      'Times count seconds from 2000-01-01 12:00 UTC, leaving out leap seconds.',
      'Files start a few seconds after their half minute (…s20242771200087 is 12:00:08.7): the last file of an hour runs into the next.',
      'These are level 1b readings. NOAA’s published flare classes come from its 1-minute averages; on 3 October 2024 the peak minute here gives 9.1 × 10⁻⁴ W/m² and NOAA’s list X9.0.',
      'GOES-16 was the primary for X-rays in 2024; GOES-18 is in December 2026. The files carry boilerplate saying access is restricted; NOAA publishes them openly.',
    ],
  },
  hostPolicies: Object.fromEntries(Object.values(XRS_BUCKETS).map((b) => [`${b}.s3.amazonaws.com`, { minIntervalMs: 100, maxPerHour: 2_000 }])),
  endpoints: [
    {
      name: 'hour',
      description: 'One UTC hour from the primary satellite, reduced to 1-minute means, with every file’s size and SHA-256.',
      url: `${xrsBucketUrl(PRIMARY)}/?list-type=2&prefix=EXIS-L1b-SFXR/`,
      format: 'json',
      sample: 'hour.json',
      captureOnly: true,
      mayBeEmpty: false,
      async assemble(ctx) {
        const h = await readXrsHour(ctx, PRIMARY, newestHour(ctx.now));
        return {
          body: new TextEncoder().encode(JSON.stringify(h)),
          contentType: 'application/json',
          url: `${xrsBucketUrl(PRIMARY)}/?list-type=2&prefix=${xrsPrefix(new Date(h.hour))}`,
          notes: `Reduced by Tesserae (reduction ${XRS_REDUCTION.version}) from ${h.counts.files} files of GOES-${h.satellite}: ${h.counts.minutes} of 60 minutes held, ${h.counts.flagged} of ${h.counts.readings.toLocaleString('en-GB')} readings left out by the files’ flags.`,
        };
      },
    },
    {
      name: 'file',
      description: 'One file exactly as received, kept to test the reader.',
      url: `${xrsBucketUrl(PRIMARY)}/?list-type=2&prefix=EXIS-L1b-SFXR/`,
      format: 'zip',
      sample: 'file.zip',
      captureOnly: true,
      mayBeEmpty: false,
      async assemble(ctx) {
        const listed = await listXrsHour(ctx, PRIMARY, newestHour(ctx.now));
        const k = listed[0];
        if (!k) throw new Error('xrs: the hour lists no files');
        const body = await ctx.fetchBytes(`${xrsBucketUrl(PRIMARY)}/${k.key}`);
        const name = k.key.split('/').at(-1)!;
        await readXrsFile(body, name);
        return { body: zip({ [name]: body }), url: `${xrsBucketUrl(PRIMARY)}/${k.key}`, notes: `${name} as received (${body.length.toLocaleString('en-GB')} bytes), in a zip.` };
      },
    },
  ],
  parse(endpoint, body) {
    if (endpoint === 'hour') {
      const h = JSON.parse(new TextDecoder().decode(body)) as XrsHour;
      checkXrsHour(h);
      const last = h.minutes.findLastIndex((v) => v !== null);
      const newest = last < 0 ? null : new Date(Date.parse(h.hour) + (last + 1) * 60_000).toISOString();
      return { records: [h], rejected: [], dataTime: newest, newest };
    }
    if (endpoint === 'file') {
      const files = Object.entries(unzip(body));
      if (files.length !== 1) throw new Error('the zip should hold one file');
      // The reader needs the HDF5 library started, which is asynchronous: the tests read the file whole.
      const [name, nc] = files[0]!;
      const { satellite, start } = xrsFileName(name);
      if (!XRS_BUCKETS[satellite]) throw new Error(`${name} is from a satellite not read`);
      if (nc.length < 100_000) throw new Error(`${name} is ${nc.length} bytes: an XRS file is about 170,000`);
      const end = new Date(Date.parse(start) + 30_000).toISOString();
      return { records: [{ name, satellite, start, bytes: nc.length }], rejected: [], dataTime: end, newest: end };
    }
    throw new Error(`goes-xrs has no endpoint ${endpoint}`);
  },
});
