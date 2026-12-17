/**
 * Radio interference heard by the Sentinel-1 radar satellites, from the
 * reports ESA's processor writes into every Level-1 product.
 *
 * Sentinel-1 listens at 5.405 GHz between its own pulses to measure the
 * receiver's noise. When something on the ground transmits near that
 * frequency (a military or coastal radar, a weather radar, a radio link),
 * ESA's processor flags the noise measurement as interference. Each product
 * on the open AWS bucket is stored unpacked, so the report (14 to 42 KB)
 * and the footprint (1 KB) are read without the image (about 1 GB).
 *
 * Kept per UTC day: every product's footprint corners and its noise
 * measurements (sub-swath, time, ESA's flag per polarisation). Where a
 * measurement lies on the ground is worked out in the analysis package, so
 * the method can change without fetching again. Nothing here says what
 * transmitted: ESA's flag says only that something did.
 */
import { gunzipSync, gzipSync } from 'node:zlib';
import { XMLParser } from 'fast-xml-parser';
import { defineSource } from '../framework/define';
import { EgressError } from '../framework/egress';
import { text } from '../formats';

export const S1_BUCKET = 'https://sentinel-s1-l1c.s3.eu-central-1.amazonaws.com';

/** Tesserae's reduction, versioned so a stored day says which one made it. */
export const RFI_REDUCTION = {
  version: 1,
  /**
   * Interferometric Wide swath products, every polarisation pair: the mode
   * Sentinel-1 uses over land and coasts. Extra Wide (polar seas), Strip Map
   * and Wave mode (open ocean) are not read.
   */
  modes: ['IW/DV', 'IW/DH', 'IW/SV', 'IW/SH'] as const,
};

/** The polarisations each product kind carries, in the order of the flag bits. */
const POLS: Record<string, string[]> = { DV: ['vv', 'vh'], DH: ['hh', 'hv'], SV: ['vv'], SH: ['hh'] };

/**
 * One noise measurement: [sub-swath (1 to 3), milliseconds after the
 * product's start (it can fall after the stop: the next product of the same
 * pass reports it too), ESA's flag per polarisation as bits (bit 0 the first
 * polarisation, bit 1 the second), the larger maxRfiPsd, in ESA's units].
 */
export type RfiMeasurement = [number, number, number, number];

export interface RfiProduct {
  /** The product's name. */
  id: string;
  /** Mission and datatake: one continuous acquisition, cut into products. */
  pass: string;
  start: string;
  stop: string;
  /**
   * Footprint corners as [longitude, latitude]: first line near range, first
   * line far range, last line far range, last line near range.
   */
  corners: [number, number][];
  pols: string[];
  /** ESA's rfiMitigationApplied per polarisation: None, Time, Frequency or TimeFrequency. */
  mitigation: string[];
  noise: RfiMeasurement[];
}

/**
 * For a replay, a day keeps only the products near one place: those that
 * started in the UTC hours when Sentinel-1 passes over its longitude and
 * whose footprint comes within a distance of it.
 */
export interface RfiRegion {
  lat: number;
  lon: number;
  km: number;
  /** The UTC hours [from, to) whose products were looked at. A window can run past midnight: [22, 2]. */
  hours: [number, number][];
  /** Products listed but not kept: started outside those hours, or with a footprint further away. */
  outside: number;
}

export interface RfiDay {
  /** YYYY-MM-DD, UTC: the day of the products' folder in the bucket. */
  day: string;
  reduction: typeof RFI_REDUCTION;
  /** Products listed under the day, per mode. */
  listed: Record<string, number>;
  /** Set when only the products near one place were kept. */
  region?: RfiRegion;
  /** Products not read, and why: no interference report (processed before 2022) or no footprint. */
  unread: { id: string; why: string }[];
  products: RfiProduct[];
  /** Noise measurements, and those ESA flagged in either polarisation. */
  measurements: number;
  heard: number;
  /** When the day was read: products arrive within hours, a few days later. */
  readAt: string;
}

const xml = new XMLParser({ ignoreAttributes: true, parseTagValue: false, trimValues: true, isArray: (name) => name === 'rfiDetectionFromNoiseReport' });

/** "2026-12-10T00:30:25.830616" (UTC, no zone, microseconds) to milliseconds. */
function msOf(t: string): number {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?$/.test(t)) throw new Error(`not an ESA time: ${t}`);
  return Date.parse(`${t.slice(0, 23)}Z`);
}

/** Three significant figures: ESA's power values are not comparable beyond that. */
const sig3 = (x: number) => (x > 0 ? Number(x.toPrecision(3)) : 0);

/** The pass a product belongs to, from its name: mission and datatake ID. */
export function passOf(id: string): string {
  const m = /^(S1[A-D])_[A-Z0-9]{2}_[A-Z0-9_]+?_\d{8}T\d{6}_\d{8}T\d{6}_\d{6}_([0-9A-F]{6})_[0-9A-F]{4}$/.exec(id);
  if (!m) throw new Error(`not a Sentinel-1 product name: ${id}`);
  return `${m[1]}:${m[2]}`;
}

/**
 * The map overlay's LatLonQuad lists the quick-look's corners from lower
 * left, anticlockwise. The quick-look's top is the first line and its left
 * is near range, on ascending and descending passes alike (checked against
 * ESA's geolocation grid on one of each, within 2 km).
 */
export function cornersOf(kml: string): [number, number][] {
  const m = /<coordinates>([^<]+)<\/coordinates>/.exec(kml);
  const pts = (m?.[1] ?? '')
    .trim()
    .split(/\s+/)
    .map((p) => p.split(',').slice(0, 2).map(Number) as [number, number]);
  // A footprint across the antimeridian is written with longitudes past 180 (seen: 181.27).
  if (pts.length !== 4 || pts.some(([lon, lat]) => !Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90 || Math.abs(lon) > 360)) {
    throw new Error('the footprint is not four corners');
  }
  const wrapped = pts.map(([lon, lat]) => [lon > 180 ? lon - 360 : lon < -180 ? lon + 360 : lon, lat]);
  const [lowerLeft, lowerRight, upperRight, upperLeft] = wrapped as [[number, number], [number, number], [number, number], [number, number]];
  return [upperLeft, upperRight, lowerRight, lowerLeft];
}

interface NoiseReport {
  swath: number;
  ms: number;
  heard: boolean;
  psd: number;
}

/** One polarisation's report: its times, mitigation and noise measurements. */
export function readRfiReport(body: string): { start: number; stop: number; mitigation: string; noise: NoiseReport[] } {
  const doc = xml.parse(body) as { rfi?: Record<string, unknown> };
  const r = doc.rfi as
    | {
        adsHeader?: { startTime?: string; stopTime?: string };
        rfiMitigationApplied?: string;
        rfiDetectionFromNoiseReportList?: { rfiDetectionFromNoiseReport?: { swath?: string; noiseSensingTime?: string; rfiDetected?: string; maxRfiPsd?: string }[] } | string;
      }
    | undefined;
  if (!r?.adsHeader?.startTime || !r.adsHeader.stopTime) throw new Error('not an interference report');
  const list = typeof r.rfiDetectionFromNoiseReportList === 'object' ? (r.rfiDetectionFromNoiseReportList.rfiDetectionFromNoiseReport ?? []) : [];
  const noise = list.map((n) => {
    const swath = /^IW([123])$/.exec(n.swath ?? '');
    if (!swath || !n.noiseSensingTime || (n.rfiDetected !== 'true' && n.rfiDetected !== 'false')) throw new Error(`a noise measurement does not read: ${JSON.stringify(n)}`);
    return { swath: Number(swath[1]), ms: msOf(n.noiseSensingTime), heard: n.rfiDetected === 'true', psd: Number(n.maxRfiPsd ?? 0) || 0 };
  });
  return { start: msOf(r.adsHeader.startTime), stop: msOf(r.adsHeader.stopTime), mitigation: r.rfiMitigationApplied ?? 'unknown', noise };
}

/** A product from its footprint and its reports, the polarisations merged per measurement. */
export function productOf(id: string, kml: string, reports: { pol: string; body: string }[]): RfiProduct {
  const read = reports.map((r) => ({ pol: r.pol, ...readRfiReport(r.body) }));
  const start = Math.min(...read.map((r) => r.start));
  const stop = Math.max(...read.map((r) => r.stop));
  const rows = new Map<string, RfiMeasurement>();
  read.forEach((r, bit) => {
    for (const n of r.noise) {
      // The polarisations are measured at the same instants: within 10 ms is one measurement.
      const key = `${n.swath}:${Math.round((n.ms - start) / 10)}`;
      const row = rows.get(key) ?? [n.swath, n.ms - start, 0, 0];
      if (n.heard) row[2] |= 1 << bit;
      row[3] = Math.max(row[3], sig3(n.psd));
      rows.set(key, row);
    }
  });
  return {
    id,
    pass: passOf(id),
    start: new Date(start).toISOString(),
    stop: new Date(stop).toISOString(),
    corners: cornersOf(kml),
    pols: read.map((r) => r.pol),
    mitigation: read.map((r) => r.mitigation),
    noise: [...rows.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]),
  };
}

/** The product folders under one day and mode, through every page of the listing. */
export async function listProducts(fetchText: (url: string) => Promise<string>, day: string, mode: string): Promise<string[]> {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  // The bucket's folders use unpadded months and days: GRD/2026/1/5/.
  const prefix = `GRD/${y}/${m}/${d}/${mode}/`;
  const out: string[] = [];
  let token: string | null = null;
  for (let page = 0; page < 50; page++) {
    const q = new URLSearchParams({ 'list-type': '2', delimiter: '/', prefix });
    if (token) q.set('continuation-token', token);
    const body = await fetchText(`${S1_BUCKET}/?${q.toString()}`);
    if (!body.includes('<ListBucketResult')) throw new Error(`the bucket's listing of ${prefix} does not read`);
    for (const p of body.matchAll(/<Prefix>([^<]+)<\/Prefix>/g)) if (p[1] !== prefix) out.push(p[1]!);
    const next = /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(body);
    if (!next) return out;
    token = next[1]!.replace(/&amp;/g, '&');
  }
  throw new Error(`the listing of ${prefix} runs past 50 pages`);
}

const notFound = (e: unknown) => e instanceof EgressError && e.status === 404;

/** Run `work` on each item with at most `width` at a time. The gateway still spaces the requests. */
async function eachAtMost<T>(items: readonly T[], width: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const lane = async () => {
    while (next < items.length) await work(items[next++]!);
  };
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, lane));
}

/** Products read at the same time. */
const READ_WIDTH = 6;

/**
 * When Sentinel-1 passes over a longitude: its orbit crosses the equator
 * northward at 18:00 local solar time, so it passes about 06:00 (going
 * south) and 18:00 (going north). Measured on every product of 16 November
 * to 15 December 2026, the local solar time at a product's centre lies
 * within 1.3 hours of those up to 60° of latitude. Two hours either side
 * leaves a margin for a footprint whose centre lies a few hundred
 * kilometres from the place, up to 55° of latitude.
 */
export const PASS_HOURS = { eitherSide: 2, maxLat: 55 };

/** The UTC hours [from, to) in which Sentinel-1 passes over a longitude. */
export function passHours(lon: number): [number, number][] {
  return [6, 18].map((local) => {
    const centre = local - lon / 15;
    const from = Math.floor(centre - PASS_HOURS.eitherSide);
    const to = Math.ceil(centre + PASS_HOURS.eitherSide);
    return [((from % 24) + 24) % 24, ((to % 24) + 24) % 24] as [number, number];
  });
}

const inHours = (hour: number, windows: [number, number][]) => windows.some(([a, b]) => (a < b ? hour >= a && hour < b : hour >= a || hour < b));

/** The UTC hour a product started, from its name. */
export function startHourOf(id: string): number {
  const m = /_\d{8}T(\d\d)\d{4}_/.exec(id);
  if (!m) throw new Error(`not a Sentinel-1 product name: ${id}`);
  return Number(m[1]);
}

/** Whether a footprint comes within a distance of a place, in a flat frame round the place (a footprint is about 250 km across). */
export function footprintNear(corners: [number, number][], p: { lat: number; lon: number }, km: number): boolean {
  const cos = Math.cos((p.lat * Math.PI) / 180);
  // Unwrap the corners from the first, so a footprint across the antimeridian,
  // or one half a world away, stays one shape in the flat frame.
  const wrap = (d: number) => d - 360 * Math.round(d / 360);
  let dlon = wrap(corners[0]![0] - p.lon);
  const xy = corners.map(([lon, lat], i) => {
    if (i > 0) dlon += wrap(lon - corners[i - 1]![0]);
    return [dlon * 111.32 * cos, (lat - p.lat) * 110.57] as const;
  });
  let inside = false;
  for (let i = 0, j = xy.length - 1; i < xy.length; j = i++) {
    const [xi, yi] = xy[i]!;
    const [xj, yj] = xy[j]!;
    if (yi > 0 !== yj > 0 && 0 < ((xj - xi) * -yi) / (yj - yi) + xi) inside = !inside;
  }
  if (inside) return true;
  return xy.some(([ax, ay], i) => {
    const [bx, by] = xy[(i + 1) % xy.length]!;
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(ax + t * dx, ay + t * dy) <= km;
  });
}

/**
 * Read one UTC day of products: footprint and reports for each, skipping
 * those without them. With `near`, only the products that started in the
 * hours Sentinel-1 passes over the place and whose footprint comes within
 * its distance are kept: for a replay of one place.
 */
export async function readDay(fetchText: (url: string) => Promise<string>, day: string, now: Date, near?: { lat: number; lon: number; km: number }): Promise<RfiDay> {
  const listed: Record<string, number> = {};
  const unread: RfiDay['unread'] = [];
  const products: RfiProduct[] = [];
  const hours = near ? passHours(near.lon) : [];
  if (near && Math.abs(near.lat) > PASS_HOURS.maxLat) throw new Error(`a place nearer the poles than ${PASS_HOURS.maxLat}° is passed at other hours: read whole days`);
  let outside = 0;
  for (const mode of RFI_REDUCTION.modes) {
    const all = await listProducts(fetchText, day, mode);
    listed[mode] = all.length;
    const folders = near ? all.filter((f) => inHours(startHourOf(f.replace(/\/$/, '').split('/').at(-1)!), hours)) : all;
    outside += all.length - folders.length;
    const pols = POLS[mode.split('/')[1]!]!;
    await eachAtMost(folders, READ_WIDTH, async (folder) => {
      const id = folder.replace(/\/$/, '').split('/').at(-1)!;
      try {
        const kml = await fetchText(`${S1_BUCKET}/${folder}preview/map-overlay.kml`);
        if (near && !footprintNear(cornersOf(kml), near, near.km)) {
          outside++;
          return;
        }
        const reports: { pol: string; body: string }[] = [];
        for (const pol of pols) {
          try {
            reports.push({ pol, body: await fetchText(`${S1_BUCKET}/${folder}annotation/rfi/rfi-iw-${pol}.xml`) });
          } catch (e) {
            if (!notFound(e)) throw e;
          }
        }
        if (!reports.length) {
          unread.push({ id, why: 'no interference report' });
          return;
        }
        products.push(productOf(id, kml, reports));
      } catch (e) {
        if (notFound(e)) unread.push({ id, why: 'no footprint' });
        else throw e;
      }
    });
  }
  products.sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
  unread.sort((a, b) => a.id.localeCompare(b.id));
  const all = products.flatMap((p) => p.noise);
  return {
    day,
    reduction: RFI_REDUCTION,
    listed,
    ...(near ? { region: { lat: near.lat, lon: near.lon, km: near.km, hours, outside } } : {}),
    unread,
    products,
    measurements: all.length,
    heard: all.filter((n) => n[2] > 0).length,
    readAt: now.toISOString(),
  };
}

const isGzip = (b: Uint8Array) => b[0] === 0x1f && b[1] === 0x8b;

/** Read a stored day back, checking that it adds up. */
export function readRfiDay(body: Uint8Array): RfiDay {
  const d = JSON.parse(text(isGzip(body) ? gunzipSync(body) : body)) as RfiDay;
  if (d.reduction?.version !== RFI_REDUCTION.version) throw new Error(`made by reduction ${String(d.reduction?.version)}, this reader is reduction ${RFI_REDUCTION.version}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.day ?? '') || !Array.isArray(d.products) || !Array.isArray(d.unread)) throw new Error('not a day of interference reports');
  let measurements = 0;
  let heard = 0;
  for (const p of d.products) {
    passOf(p.id);
    const fine =
      p.pass === passOf(p.id) &&
      Array.isArray(p.corners) &&
      p.corners.length === 4 &&
      p.corners.every((c) => Array.isArray(c) && c.length === 2 && Math.abs(c[0]) <= 180 && Math.abs(c[1]) <= 90) &&
      Date.parse(p.start) < Date.parse(p.stop) &&
      p.pols.length >= 1 &&
      p.pols.length === p.mitigation.length &&
      Array.isArray(p.noise);
    if (!fine) throw new Error(`a product does not add up: ${p.id}`);
    for (const n of p.noise) {
      if (!(Array.isArray(n) && n.length === 4 && [1, 2, 3].includes(n[0]) && Number.isInteger(n[1]) && Number.isInteger(n[2]) && n[2] >= 0 && n[2] < 1 << p.pols.length && n[3] >= 0)) {
        throw new Error(`a measurement of ${p.id} does not add up: ${JSON.stringify(n)}`);
      }
      measurements++;
      if (n[2]) heard++;
    }
  }
  if (measurements !== d.measurements || heard !== d.heard) throw new Error(`${d.day}: the measurements do not add up`);
  const listed = Object.values(d.listed ?? {}).reduce((a, b) => a + b, 0);
  const accounted = d.products.length + d.unread.length + (d.region?.outside ?? 0);
  if (listed !== accounted) throw new Error(`${d.day}: ${listed} products listed, ${accounted} accounted for`);
  return d;
}

/** The day read: the one that ended 12 to 36 hours ago, so nearly all its products have arrived. */
/** Interference reports began about here: products of September 2021 carry none. */
export const FIRST_REPORTED_DAY = '2022-01-01';

export const dayToRead = (now: Date) => new Date(now.getTime() - 36 * 3_600_000).toISOString().slice(0, 10);

export const sentinel1Rfi = defineSource<RfiDay>({
  manifest: {
    id: 'sentinel1-rfi',
    name: 'Radar interference heard by Sentinel-1',
    provider: 'ESA Copernicus Sentinel-1, on AWS (Sinergise)',
    homepage: 'https://registry.opendata.aws/sentinel-1/',
    description:
      'The interference reports in every Sentinel-1 radar product: where and when ESA’s processor heard something on the ground transmitting near 5.405 GHz, such as a radar or a radio link, while measuring its receiver’s noise. Kept per UTC day with each product’s footprint. It says that something transmitted, never what.',
    domains: ['geo', 'space'],
    evidenceKind: 'signals',
    milestone: 'M8',
    status: 'live',
    hosts: ['sentinel-s1-l1c.s3.eu-central-1.amazonaws.com'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 3_600, fetchEverySeconds: 86_400, staleAfterSeconds: 4 * 86_400 },
    licence: {
      name: 'Copernicus Sentinel data terms: free, full and open',
      url: 'https://sentinels.copernicus.eu/documents/247904/690755/Sentinel_Data_Legal_Notice',
      attribution: 'Contains modified Copernicus Sentinel data, processed by ESA.',
      redistribution: 'bundled',
    },
    storageClass: 'history',
    defaults: {
      order: 'Product folders by name, which starts with the mission and the start time.',
      pagination: 'S3 listings of up to 1,000 folders, continued by a token.',
    },
    traps: [
      'Interference reports exist only in products processed from about January 2022: none in September 2021, present from January 2022.',
      'Folders use unpadded months and days (GRD/2026/1/5/), and the files inside are renamed from ESA’s long names; productInfo.json maps them.',
      'The footprint corners in preview/map-overlay.kml run anticlockwise from the quick-look’s lower left, whose top is the first line and whose left is near range.',
      'Noise measurements can be timed after a product’s stop: the next product of the same pass reports them again, so a pass, not a product, is the unit.',
      'Only ESA’s flag (rfiDetected) is used. Its power values (maxRfiPsd and others) are in ESA’s own units, with no stated scale for comparing products.',
      'A measurement is heard if something transmitted in the beam, or a strong transmitter reached it through the antenna’s side lobes from outside.',
      'Products arrive in the bucket within hours of sensing, a few days later: a day is read 12 to 36 hours after it ends and can miss late ones.',
    ],
  },
  // About 2,600 small files a day. Amazon S3 serves thousands of requests a
  // second per prefix; this stays at no more than 40.
  hostPolicies: { 'sentinel-s1-l1c.s3.eu-central-1.amazonaws.com': { minIntervalMs: 25, maxPerHour: 40_000 } },
  endpoints: [
    {
      name: 'reports',
      description: 'One UTC day of Interferometric Wide swath products: each one’s footprint and the noise measurements ESA flagged or not. The day read is the one that ended 12 to 36 hours before.',
      url: `${S1_BUCKET}/?list-type=2&delimiter=/&prefix=GRD/`,
      format: 'json',
      sample: 'reports.json',
      newestWithinSeconds: 3 * 86_400,
      // About 900 products a day, three small files each, spaced 0.1 s apart.
      runsForSeconds: 15 * 60,
      // The 30 days a base rate reads, the days judged, and a margin.
      byDay: { keepDays: 62, size: (r) => (r as RfiDay).products.length },
      async assemble(ctx) {
        const usual = dayToRead(ctx.now);
        if (ctx.pastDay !== undefined && !(ctx.pastDay >= FIRST_REPORTED_DAY && ctx.pastDay <= usual)) {
          throw new Error(`--day must be from ${FIRST_REPORTED_DAY} (interference reports began about then) to ${usual} (later days are still arriving)`);
        }
        const day = await readDay(ctx.fetchText, ctx.pastDay ?? usual, ctx.now);
        return {
          body: gzipSync(Buffer.from(JSON.stringify(day))),
          contentType: 'application/gzip',
          url: `${S1_BUCKET}/GRD/${day.day.split('-').map(Number).join('/')}/`,
          notes: `Reduced by Tesserae (reduction ${RFI_REDUCTION.version}): ${day.products.length.toLocaleString('en-GB')} products of ${day.day} read, ${day.unread.length} without a report or footprint; ${day.measurements.toLocaleString('en-GB')} noise measurements, ${day.heard.toLocaleString('en-GB')} flagged by ESA. The images are not read.${ctx.pastDay ? ` Read on a later date, for history: the day as the bucket held it then.` : ''}`,
        };
      },
    },
  ],
  parse(_endpoint, body) {
    const day = readRfiDay(body);
    // A whole day has several hundred products: a few dozen is a partial listing, not a quiet planet.
    if (day.products.length < 300) throw new Error(`${day.day}: only ${day.products.length} products: the listing looks partial`);
    const newest = day.products.map((p) => p.stop).sort().at(-1) ?? null;
    return { records: [day], rejected: [], dataTime: newest, newest };
  },
});
