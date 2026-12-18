/**
 * Replays: documented past events, and controls, run through the fusion
 * rules from captured data. Each replay keeps the files it was captured
 * from (or, for news, the rows Tesserae would store from each file, near the
 * place) with the URL, size and SHA-256 of every file read, so anyone can
 * fetch the same files and check the result. They are read through the same
 * parsers and the same rules as stored data.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { MemoryReader, correlate, fusionData, km, type GeoLookup, type MemoryEvent, type SourceInfo } from '@tesserae/analysis';
import type { ApiFinding, ApiReplay, ApiReplays, EvidenceKind } from '@tesserae/core';
import { BFS_WFS, BLUESKY_COUNTING, DK_BUCKET, JETSTREAM, checkBlueskyDay, newestBlueskySlot, type BlueskyDay, HotspotReducer, MILITARY_RULE, RAIN_REDUCTION, REPO_ROOT, RW_BASE, S1_BUCKET, SHIP_RULE, SOURCES, checkMilitary, checkOdlDay, checkRainDay, checkShipDay, checkWsprDay, checkXrsHour, fetchContext, readXrsHour, WSPR_COUNTING, WSPR_DB, XRS_REDUCTION, xrsBucketUrl, loadSample, militaryNear, odlDayNear, parseGdeltRows, rainDayNear, readDay, readRfiDay, shipDayNear, unzip, type DefinedSource, type EgressGateway, type GdeltEvent, type HotspotDay, type InterferenceDay, type MilitaryRegionDay, type OdlDay, type OdlStation, type RainDay, type RfiDay, type ShipDay, type WsprDay, type XrsHour } from '@tesserae/sources';

export const REPLAYS_DIR = join(REPO_ROOT, 'packages/sources/replays');

interface FileInput {
  sourceId: string;
  endpoint: string;
  file: string;
  url: string;
  /** What the query covers, in words, for the provenance list. */
  covers: string;
}

/**
 * A file too large to keep (a year of hotspots for a country), reduced to
 * the rows within a distance of the place and a span of days. The whole
 * file's size, SHA-256 and row count are kept, so anyone can fetch it again
 * and check the rows kept.
 */
interface ArchiveInput {
  sourceId: string;
  endpoint: string;
  /** The rows kept, gzip. */
  file: string;
  url: string;
  /** UTC days, inclusive. */
  from: string;
  to: string;
  lat: number;
  lon: number;
  km: number;
  covers: string;
}

/**
 * Sentinel-1's interference reports near the place: for each UTC day, the
 * products that started in the hours Sentinel-1 passes over its longitude
 * and whose footprint comes within the distance, reduced as the store
 * keeps them. The SHA-256 of every file whose content is kept is listed.
 */
interface RadarInput {
  /** The days kept, gzip JSON. */
  file: string;
  /** The files read for the products kept, and each day's counts. */
  index: string;
  /** UTC days, inclusive. */
  from: string;
  to: string;
  lat: number;
  lon: number;
  km: number;
}

/**
 * adsb.lol's daily archive near the place: each UTC day read whole (3 to
 * 4 GB, streamed and never stored), reduced as the store reduces it, then
 * only the military aircraft in cells whose centre lies within the
 * distance kept. The SHA-256 of every part read is kept.
 */
interface AircraftInput {
  /** The days kept, gzip JSON. */
  file: string;
  /** Each day's release, parts and counts. */
  index: string;
  /** UTC days, inclusive. */
  from: string;
  to: string;
  lat: number;
  lon: number;
  km: number;
}

/**
 * The Danish Maritime Authority's AIS archive near the place: each UTC day
 * read whole (about 600 MB zipped, streamed and never stored), reduced as
 * the store reduces it, then only what lies within the distance kept. The
 * size and SHA-256 of each day's file are kept.
 */
interface ShipsInput {
  /** The days kept, gzip JSON. */
  file: string;
  /** Each day's file and counts. */
  index: string;
  /** UTC days, inclusive. */
  from: string;
  to: string;
  lat: number;
  lon: number;
  km: number;
}

/**
 * Germany's radiation readings and the rain round them, near the place: for
 * each UTC day, BfS's readings of the stations within the distance, and the
 * weather service's rain over the squares within the distance and the rule's
 * rain distance beyond it (the rest set to unknown). The stations' places come
 * from BfS's list as it stood at capture. The size and SHA-256 of every file
 * read are kept.
 */
interface RadiationInput {
  /** The stations and days kept, gzip JSON. */
  file: string;
  /** Each day's files and counts. */
  index: string;
  /** UTC days of readings, inclusive; rain is read from the day before. */
  from: string;
  to: string;
  lat: number;
  lon: number;
  /** Stations within this; rain within this and `rainKm` more. */
  km: number;
  rainKm: number;
}

/**
 * A flare and the short-wave reports round it: WSPR's counts for each UTC
 * day (the flare's and the 7 before), and GOES's X-ray instrument files for
 * the hours given, reduced to 1-minute means. Each day's request and each
 * file's size and SHA-256 are kept.
 */
/** Bluesky's counts round a moment, read from the public stream while it still reached back that far (36 hours). */
interface PostsInput {
  /** The days of counts, as the source keeps them, gzip JSON. */
  file: string;
  /** The moment read round: from two hours before to half an hour after. */
  at: string;
}

interface FadeInput {
  /** WSPR's days and GOES's hours, gzip JSON. */
  file: string;
  /** What was read, day by day and hour by hour. */
  index: string;
  /** UTC days of WSPR counts, inclusive. */
  from: string;
  to: string;
  /** The GOES satellite read, and the first and last UTC hour of its files, inclusive. */
  satellite: number;
  hoursFrom: string;
  hoursTo: string;
}

/** The sanctions lists a replay reads: the samples bundled with Tesserae, which keep every ship. */
const SANCTION_SAMPLES = [
  { sourceId: 'ofac-sdn', endpoint: 'sdn' },
  { sourceId: 'uk-sanctions', endpoint: 'list' },
  { sourceId: 'eu-sanctions', endpoint: 'list' },
  { sourceId: 'eu-ships', endpoint: 'list' },
] as const;

interface NewsInput {
  file: string;
  index: string;
  /** First and last 15-minute file, inclusive. */
  from: string;
  to: string;
  lat: number;
  lon: number;
  km: number;
}

export interface ReplaySpec {
  id: string;
  title: string;
  summary: string;
  reference: { label: string; url: string };
  time: string;
  place: string;
  control: boolean;
  expected: EvidenceKind[] | null;
  rule: string;
  /** Kept from the capture for the reader: when each file-based input's data runs to. */
  inputs: FileInput[];
  archives?: ArchiveInput[];
  radar?: RadarInput;
  aircraft?: AircraftInput;
  ships?: ShipsInput;
  radiation?: RadiationInput;
  fade?: FadeInput;
  posts?: PostsInput;
  /** Read the sanctions lists bundled with Tesserae: lists as they stand now, with their own dates. */
  sanctions?: boolean;
  news: NewsInput | null;
}

interface Captured {
  file: string;
  url: string;
  bytes: number;
  sha256: string;
  obtainedAt: string;
  /** For a reduced archive: the whole file read, and how many of its rows were kept. */
  whole?: { bytes: number; sha256: string; lastModified: string | null; rows: number; kept: number };
}

interface NewsFile {
  time: string;
  url: string;
  bytes: number | null;
  sha256: string | null;
  /** Rows in the file; rows Tesserae stores from it (material conflict, with a place); of those, rows kept here near the place. */
  rows: number;
  stored: number;
  kept: number;
  /** Set when the file could not be read: the hours it covers are then missing. */
  missing?: string;
}

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const need = (id: string): DefinedSource => {
  const s = SOURCES.find((x) => x.manifest.id === id);
  if (!s) throw new Error(`unknown source ${id}`);
  return s;
};

export function replayIds(): string[] {
  if (!existsSync(REPLAYS_DIR)) return [];
  return readdirSync(REPLAYS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(REPLAYS_DIR, d.name, 'replay.json')))
    .map((d) => d.name)
    .sort();
}

export function readSpec(id: string): ReplaySpec {
  return JSON.parse(readFileSync(join(REPLAYS_DIR, id, 'replay.json'), 'utf8')) as ReplaySpec;
}

/* ------------------------------------------------------------------ */
/* Capture                                                             */
/* ------------------------------------------------------------------ */

const GDELT_FOLDER = 'https://storage.googleapis.com/data.gdeltproject.org/gdeltv2/';
const GDELT_FILE = (stamp: string) => `https://storage.googleapis.com/data.gdeltproject.org/gdeltv2/${stamp}.export.CSV.zip`;
const stampOf = (ms: number) => new Date(ms).toISOString().replace(/[-:T]/g, '').slice(0, 14);

/** The per-file index, one file to a line: small, and a diff shows which file changed. */
export function newsIndexJson(within: { lat: number; lon: number; km: number }, files: NewsFile[]): string {
  return `{"within":${JSON.stringify(within)},"files":[\n${files.map((f) => JSON.stringify(f)).join(',\n')}\n]}\n`;
}

/** The rows of a GDELT export file that the store keeps: material conflict with a place. */
function storedRows(records: GdeltEvent[]): GdeltEvent[] {
  return records.filter((r) => r.quadClass === 4 && r.geo.lat !== null && r.geo.lon !== null && !(r.geo.lat === 0 && r.geo.lon === 0));
}

/** One GDELT export file: its counts, and the rows near the place, or why it could not be read. */
async function newsFile(gateway: EgressGateway, news: NewsInput, t: number): Promise<{ file: NewsFile; kept: string[] }> {
  const url = GDELT_FILE(stampOf(t));
  const time = new Date(t).toISOString();
  try {
    const res = await gateway.fetch('gdelt-events', url);
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
    const [, tsv] = Object.entries(unzip(res.body))[0] ?? [];
    if (!tsv) throw new Error('empty archive');
    const text = new TextDecoder().decode(tsv);
    const lines = text.split('\n').filter(Boolean);
    const records = parseGdeltRows(text).records.filter((r): r is GdeltEvent => r.kind === 'event');
    const stored = storedRows(records);
    const near = new Set(stored.filter((r) => km({ lat: news.lat, lon: news.lon }, { lat: r.geo.lat!, lon: r.geo.lon! }) <= news.km).map((r) => r.id));
    const mine = lines.filter((l) => near.has(l.slice(0, l.indexOf('\t'))));
    return { file: { time, url, bytes: res.body.length, sha256: sha256(res.body), rows: lines.length, stored: stored.length, kept: mine.length }, kept: mine };
  } catch (e) {
    return { file: { time, url, bytes: null, sha256: null, rows: 0, stored: 0, kept: 0, missing: (e as Error).message }, kept: [] };
  }
}

/** The header and the rows of a CSV archive within the archive input's days and distance. */
export function reduceArchive(whole: Uint8Array, a: Pick<ArchiveInput, 'from' | 'to' | 'lat' | 'lon' | 'km'>): { body: Uint8Array; rows: number; kept: number } {
  const lines = new TextDecoder().decode(whole).split('\n');
  const head = (lines[0] ?? '').trim();
  const cols = head.split(',');
  const [iLat, iLon, iDate] = ['latitude', 'longitude', 'acq_date'].map((c) => cols.indexOf(c)) as [number, number, number];
  if (iLat < 0 || iLon < 0 || iDate < 0) throw new Error('not a FIRMS archive: no latitude, longitude or acq_date column');
  const out = [head];
  let rows = 0;
  for (let k = 1; k < lines.length; k++) {
    const line = lines[k]!.trim();
    if (!line) continue;
    rows++;
    const f = line.split(',');
    const day = f[iDate] ?? '';
    if (day < a.from || day > a.to) continue;
    if (km({ lat: a.lat, lon: a.lon }, { lat: Number(f[iLat]), lon: Number(f[iLon]) }) > a.km) continue;
    out.push(line);
  }
  return { body: gzipSync(Buffer.from(out.join('\n') + '\n')), rows, kept: out.length - 1 };
}

/** Write the kept rows and the per-file index; returns their capture entries. */
function writeNews(dir: string, news: NewsInput, files: NewsFile[], kept: string[]): Captured[] {
  const rows = gzipSync(Buffer.from(kept.join('\n') + '\n'));
  const index = Buffer.from(newsIndexJson({ lat: news.lat, lon: news.lon, km: news.km }, files));
  writeFileSync(join(dir, news.file), rows);
  writeFileSync(join(dir, news.index), index);
  const at = new Date().toISOString();
  return [
    { file: news.file, url: GDELT_FOLDER, bytes: rows.length, sha256: sha256(rows), obtainedAt: at },
    { file: news.index, url: GDELT_FOLDER, bytes: index.length, sha256: sha256(index), obtainedAt: at },
  ];
}

/** Fetch again only the news files a capture could not read, and fold them in. */
export async function refillReplay(id: string, gateway: EgressGateway, log: (s: string) => void = () => {}): Promise<void> {
  const spec = readSpec(id);
  const news = spec.news;
  if (!news) return log('  nothing to refill: this replay reads no news');
  const dir = join(REPLAYS_DIR, id);
  const files = (JSON.parse(readFileSync(join(dir, news.index), 'utf8')) as { files: NewsFile[] }).files;
  const kept = gunzipSync(readFileSync(join(dir, news.file))).toString('utf8').split('\n').filter(Boolean);
  let filled = 0;
  for (const [i, f] of files.entries()) {
    if (!f.missing) continue;
    const again = await newsFile(gateway, news, Date.parse(f.time));
    files[i] = again.file;
    kept.push(...again.kept);
    if (!again.file.missing) filled++;
    log(`  ${again.file.missing ? '✗' : '✓'} ${f.time}: ${again.file.missing ?? `${again.kept.length} rows kept`}`);
  }
  const cap = JSON.parse(readFileSync(join(dir, 'capture.json'), 'utf8')) as { capturedAt: string; files: Captured[] };
  cap.files = [...cap.files.filter((c) => c.file !== news.file && c.file !== news.index), ...writeNews(dir, news, files, kept)];
  writeFileSync(join(dir, 'capture.json'), JSON.stringify(cap, null, 1) + '\n');
  log(`  ✓ ${filled} files filled; ${files.filter((f) => f.missing).length} still missing`);
}

const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** Read the radar input's days near the place, and write them with the index of files read. */
async function captureRadar(dir: string, r: RadarInput, gateway: EgressGateway, log: (s: string) => void): Promise<Captured[]> {
  const days: RfiDay[] = [];
  const files: { url: string; bytes: number; sha256: string }[] = [];
  for (let d = r.from; d <= r.to; d = nextDay(d)) {
    for (let attempt = 1; ; attempt++) {
      const read: typeof files = [];
      const fetchText = async (url: string) => {
        const res = await gateway.fetch('sentinel1-rfi', url);
        read.push({ url, bytes: res.body.length, sha256: sha256(res.body) });
        return new TextDecoder().decode(res.body);
      };
      try {
        const day = await readDay(fetchText, d, new Date(), { lat: r.lat, lon: r.lon, km: r.km });
        const kept = new Set(day.products.map((p) => p.id));
        files.push(...read.filter((f) => kept.has(f.url.split('/').at(-3) ?? '') || kept.has(f.url.split('/').at(-4) ?? '')));
        days.push(day);
        log(`  ✓ ${d}: ${day.products.length} products near, of ${Object.values(day.listed).reduce((a, b) => a + b, 0)} listed`);
        break;
      } catch (e) {
        // A dropped connection is tried again; a day that still fails stops the capture rather than leaving a hole.
        if (attempt >= 3) throw new Error(`${d}: ${(e as Error).message}`, { cause: e });
        log(`  … ${d}: ${(e as Error).message}; trying again`);
      }
    }
  }
  const body = gzipSync(Buffer.from(JSON.stringify(days)));
  const counts = days.map((d) => ({ day: d.day, listed: Object.values(d.listed).reduce((a, b) => a + b, 0), outside: d.region?.outside ?? 0, unread: d.unread.length, products: d.products.length }));
  const index = Buffer.from(`{"within":${JSON.stringify({ lat: r.lat, lon: r.lon, km: r.km, hours: days[0]?.region?.hours ?? [] })},"days":[\n${counts.map((c) => JSON.stringify(c)).join(',\n')}\n],"files":[\n${files.map((f) => JSON.stringify(f)).join(',\n')}\n]}\n`);
  writeFileSync(join(dir, r.file), body);
  writeFileSync(join(dir, r.index), index);
  const at = new Date().toISOString();
  return [
    { file: r.file, url: `${S1_BUCKET}/GRD/`, bytes: body.length, sha256: sha256(body), obtainedAt: at },
    { file: r.index, url: `${S1_BUCKET}/GRD/`, bytes: index.length, sha256: sha256(index), obtainedAt: at },
  ];
}

/** Read the archive's days whole and keep the military aircraft near the place, with the index of parts read. */
async function captureAircraft(dir: string, a: AircraftInput, gateway: EgressGateway, log: (s: string) => void): Promise<Captured[]> {
  const source = need('adsb-history');
  const endpoint = source.endpoints.find((e) => e.name === 'day')!;
  const days: MilitaryRegionDay[] = [];
  const counts: { day: string; release: string; aircraft: number; flagged: number; privacy: number; cells: number; kept: number; parts: InterferenceDay['parts'] }[] = [];
  for (let d = a.from; d <= a.to; d = nextDay(d)) {
    for (let attempt = 1; ; attempt++) {
      try {
        const got = await endpoint.assemble!({ ...fetchContext(gateway, source, new Date()), pastDay: d });
        const whole = source.parse('day', got.body, { obtainedAt: new Date(), lastModified: null }).records[0] as InterferenceDay;
        const near = militaryNear(whole, { lat: a.lat, lon: a.lon, km: a.km });
        days.push(near);
        const m = whole.military!;
        counts.push({ day: d, release: whole.release, aircraft: whole.counts.aircraft, flagged: m.counts.flagged, privacy: m.counts.privacy, cells: near.military.cells.length, kept: near.military.aircraft.length, parts: whole.parts });
        log(`  ✓ ${d}: ${near.military.aircraft.length} of ${m.aircraft.length} military-flagged aircraft heard within ${a.km} km, in ${near.military.cells.length} cells`);
        break;
      } catch (e) {
        if (attempt >= 3) throw new Error(`${d}: ${(e as Error).message}`, { cause: e });
        log(`  … ${d}: ${(e as Error).message}; trying again`);
      }
    }
  }
  const body = gzipSync(Buffer.from(JSON.stringify(days)));
  const index = Buffer.from(`{"within":${JSON.stringify({ lat: a.lat, lon: a.lon, km: a.km })},"days":[\n${counts.map((c) => JSON.stringify(c)).join(',\n')}\n]}\n`);
  writeFileSync(join(dir, a.file), body);
  writeFileSync(join(dir, a.index), index);
  const at = new Date().toISOString();
  const url = days[0]?.parts[0]?.url.replace(/[^/]+$/, '') ?? 'https://github.com/adsblol/';
  return [
    { file: a.file, url, bytes: body.length, sha256: sha256(body), obtainedAt: at },
    { file: a.index, url, bytes: index.length, sha256: sha256(index), obtainedAt: at },
  ];
}

/** Read the archive's days whole and keep what lies near the place, with each day's file and counts. */
async function captureShips(dir: string, a: ShipsInput, gateway: EgressGateway, log: (s: string) => void): Promise<Captured[]> {
  const source = need('ais-denmark');
  const endpoint = source.endpoints.find((e) => e.name === 'day')!;
  const days: ShipDay[] = [];
  const counts: { day: string; url: string; bytes: number; sha256: string; rows: number; shipsA: number; kept: number; stops: number; nearStops: number; nearShips: number }[] = [];
  for (let d = a.from; d <= a.to; d = nextDay(d)) {
    for (let attempt = 1; ; attempt++) {
      try {
        const got = await endpoint.assemble!({ ...fetchContext(gateway, source, new Date()), pastDay: d });
        const whole = source.parse('day', got.body, { obtainedAt: new Date(), lastModified: null }).records[0] as ShipDay;
        const near = shipDayNear(whole, { lat: a.lat, lon: a.lon, km: a.km });
        days.push(near);
        counts.push({ day: d, url: whole.file.url, bytes: whole.file.bytes, sha256: whole.file.sha256, rows: whole.counts.rows, shipsA: whole.counts.shipsA, kept: whole.counts.kept, stops: whole.stops.length, nearStops: near.stops.length, nearShips: near.ships.length });
        log(`  ✓ ${d}: ${near.ships.length} of ${whole.ships.length} ships kept and ${near.stops.length} of ${whole.stops.length} stops within ${a.km} km`);
        break;
      } catch (e) {
        if (attempt >= 3) throw new Error(`${d}: ${(e as Error).message}`, { cause: e });
        log(`  … ${d}: ${(e as Error).message}; trying again`);
      }
    }
  }
  const body = gzipSync(Buffer.from(JSON.stringify(days)));
  const index = Buffer.from(`{"within":${JSON.stringify({ lat: a.lat, lon: a.lon, km: a.km })},"days":[\n${counts.map((c) => JSON.stringify(c)).join(',\n')}\n]}\n`);
  writeFileSync(join(dir, a.file), body);
  writeFileSync(join(dir, a.index), index);
  const at = new Date().toISOString();
  return [
    { file: a.file, url: DK_BUCKET, bytes: body.length, sha256: sha256(body), obtainedAt: at },
    { file: a.index, url: DK_BUCKET, bytes: index.length, sha256: sha256(index), obtainedAt: at },
  ];
}

/** Read BfS's readings and the weather service's rain for the days, and keep what lies near the place, with every file read. */
async function captureRadiation(dir: string, a: RadiationInput, gateway: EgressGateway, log: (s: string) => void): Promise<Captured[]> {
  const odl = need('bfs-odl');
  const rain = need('dwd-rain');
  const place = { lat: a.lat, lon: a.lon, km: a.km };
  const listed = await odl.endpoints.find((e) => e.name === 'stations')!;
  const res = await gateway.fetch('bfs-odl', listed.url as string);
  const all = odl.parse('stations', res.body, { obtainedAt: new Date(), lastModified: null }).records as OdlStation[];
  const stations = all.filter((s) => km(place, s) <= a.km);
  log(`  ✓ stations: ${stations.length} of ${all.length} within ${a.km} km`);
  const days: OdlDay[] = [];
  const rainDays: RainDay[] = [];
  const index: { day: string; readings: { url: string; bytes: number; sha256: string; stations: number; values: number; kept: number } | null; rain: { hours: number; missing: number; files: RainDay['files'] } }[] = [];
  const retry = async <T>(what: string, f: () => Promise<T>): Promise<T> => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await f();
      } catch (e) {
        if (attempt >= 3) throw new Error(`${what}: ${(e as Error).message}`, { cause: e });
        log(`  … ${what}: ${(e as Error).message}; trying again`);
      }
    }
  };
  for (let d = new Date(Date.parse(`${a.from}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10); d <= a.to; d = nextDay(d)) {
    let readings: (typeof index)[number]['readings'] = null;
    if (d >= a.from) {
      const got = await retry(`${d} readings`, () => odl.endpoints.find((e) => e.name === 'day')!.assemble!({ ...fetchContext(gateway, odl, new Date()), pastDay: d }));
      const whole = (odl.parse('day', got.body, { obtainedAt: new Date(), lastModified: null }).records as OdlDay[])[0]!;
      const near = odlDayNear(whole, stations, place);
      checkOdlDay(near);
      days.push(near);
      readings = { url: whole.file.url, bytes: whole.file.bytes, sha256: whole.file.sha256, stations: Object.keys(whole.stations).length, values: whole.counts.values, kept: Object.keys(near.stations).length };
    }
    const got = await retry(`${d} rain`, () => rain.endpoints.find((e) => e.name === 'day')!.assemble!({ ...fetchContext(gateway, rain, new Date()), pastDay: d }));
    const wholeRain = (rain.parse('day', got.body, { obtainedAt: new Date(), lastModified: null }).records as RainDay[])[0]!;
    const nearRain = rainDayNear(wholeRain, { lat: a.lat, lon: a.lon, km: a.km + a.rainKm + 10 });
    checkRainDay(nearRain);
    rainDays.push(nearRain);
    index.push({ day: d, readings, rain: { hours: wholeRain.counts.hours, missing: wholeRain.counts.missing, files: wholeRain.files } });
    log(`  ✓ ${d}: ${readings ? `${readings.kept} of ${readings.stations} stations, ` : ''}${wholeRain.counts.hours} hours of rain`);
  }
  const body = gzipSync(Buffer.from(JSON.stringify({ stations, stationsFrom: { url: listed.url, bytes: res.body.length, sha256: sha256(res.body), obtainedAt: res.obtainedAt, listed: all.length }, days, rain: rainDays })));
  const indexBody = Buffer.from(`{"within":${JSON.stringify({ lat: a.lat, lon: a.lon, km: a.km, rainKm: a.km + a.rainKm + 10 })},"days":[\n${index.map((c) => JSON.stringify(c)).join(',\n')}\n]}\n`);
  writeFileSync(join(dir, a.file), body);
  writeFileSync(join(dir, a.index), indexBody);
  const at = new Date().toISOString();
  return [
    { file: a.file, url: BFS_WFS, bytes: body.length, sha256: sha256(body), obtainedAt: at },
    { file: a.index, url: RW_BASE, bytes: indexBody.length, sha256: sha256(indexBody), obtainedAt: at },
  ];
}

/** Read WSPR's counts for the days and GOES's X-ray files for the hours, with every request and file read. */
async function captureFade(dir: string, a: FadeInput, gateway: EgressGateway, log: (s: string) => void): Promise<Captured[]> {
  const w = need('wspr');
  const x = need('goes-xrs');
  const days: WsprDay[] = [];
  for (let d = a.from; d <= a.to; d = nextDay(d)) {
    const got = await w.endpoints.find((e) => e.name === 'day')!.assemble!({ ...fetchContext(gateway, w, new Date()), pastDay: d });
    const day = (w.parse('day', got.body, { obtainedAt: new Date(), lastModified: null }).records as WsprDay[])[0]!;
    checkWsprDay(day);
    days.push(day);
    log(`  ✓ ${d}: ${day.totals.reports.toLocaleString('en-GB')} reports`);
  }
  const hours: XrsHour[] = [];
  const ctx = fetchContext(gateway, x, new Date()) as unknown as { fetchBytes(url: string): Promise<Uint8Array> };
  for (let t = Date.parse(a.hoursFrom); t <= Date.parse(a.hoursTo); t += 3_600_000) {
    const h = await readXrsHour(ctx, a.satellite, new Date(t));
    hours.push(h);
    log(`  ✓ GOES-${a.satellite} ${h.hour.slice(0, 13)}: ${h.counts.files} files, ${h.counts.minutes} minutes`);
  }
  const body = gzipSync(Buffer.from(JSON.stringify({ wspr: days, xrs: hours })));
  const indexBody = Buffer.from(
    `{"wspr":[\n${days.map((d) => JSON.stringify({ day: d.day, reports: d.totals.reports, bytes: d.file.bytes, sha256: d.file.sha256 })).join(',\n')}\n],"xrs":[\n${hours.map((h) => JSON.stringify({ hour: h.hour, satellite: h.satellite, files: h.counts.files, minutes: h.counts.minutes, flagged: h.counts.flagged })).join(',\n')}\n]}\n`,
  );
  writeFileSync(join(dir, a.file), body);
  writeFileSync(join(dir, a.index), indexBody);
  const at = new Date().toISOString();
  return [
    { file: a.file, url: WSPR_DB, bytes: body.length, sha256: sha256(body), obtainedAt: at },
    { file: a.index, url: xrsBucketUrl(a.satellite), bytes: indexBody.length, sha256: sha256(indexBody), obtainedAt: at },
  ];
}

/** Read Bluesky's stream round the moment, as the collector does round a strong earthquake, and keep the counts. */
async function capturePosts(dir: string, a: PostsInput, title: string, gateway: EgressGateway, log: (s: string) => void): Promise<Captured[]> {
  const b = need('bluesky');
  const ctx = fetchContext(gateway, b, new Date(), { focus: new Set(), moments: [{ time: a.at, label: title }] });
  const got = await b.endpoints.find((e) => e.name === 'counts')!.assemble!(ctx);
  const days = b.parse('counts', got.body, { obtainedAt: new Date(), lastModified: null }).records as BlueskyDay[];
  if (!days.length) throw new Error(`Bluesky’s stream no longer reaches back to ${a.at}: it keeps 36 hours`);
  const body = gzipSync(Buffer.from(JSON.stringify({ days })));
  writeFileSync(join(dir, a.file), body);
  log(`  ✓ ${a.file}: ${got.notes ?? ''}`);
  return [{ file: a.file, url: JETSTREAM, bytes: body.length, sha256: sha256(body), obtainedAt: new Date().toISOString() }];
}

/** Fetch every input of a replay through the egress gateway and write the files beside its spec. */
export async function captureReplay(id: string, gateway: EgressGateway, log: (s: string) => void = () => {}): Promise<void> {
  const spec = readSpec(id);
  const dir = join(REPLAYS_DIR, id);
  mkdirSync(dir, { recursive: true });
  const captured: Captured[] = [];
  for (const input of spec.inputs) {
    const res = await gateway.fetch(input.sourceId, input.url);
    // An FDSN query with no events answers 204 and no body.
    if (res.status !== 200 && res.status !== 204) throw new Error(`${input.url}: HTTP ${res.status}`);
    writeFileSync(join(dir, input.file), res.body);
    captured.push({ file: input.file, url: input.url, bytes: res.body.length, sha256: sha256(res.body), obtainedAt: res.obtainedAt });
    log(`  ✓ ${input.file}: ${res.body.length} bytes`);
  }
  for (const a of spec.archives ?? []) {
    const res = await gateway.fetch(a.sourceId, a.url);
    if (res.status !== 200) throw new Error(`${a.url}: HTTP ${res.status}`);
    const { body, rows, kept } = reduceArchive(res.body, a);
    writeFileSync(join(dir, a.file), body);
    const lm = res.headers['last-modified'];
    captured.push({
      file: a.file,
      url: a.url,
      bytes: body.length,
      sha256: sha256(body),
      obtainedAt: res.obtainedAt,
      whole: { bytes: res.body.length, sha256: sha256(res.body), lastModified: lm ? new Date(lm).toISOString() : null, rows, kept },
    });
    log(`  ✓ ${a.file}: ${kept} of ${rows} rows kept from ${(res.body.length / 1e6).toFixed(1)} MB`);
  }
  if (spec.radar) captured.push(...(await captureRadar(dir, spec.radar, gateway, log)));
  if (spec.aircraft) captured.push(...(await captureAircraft(dir, spec.aircraft, gateway, log)));
  if (spec.ships) captured.push(...(await captureShips(dir, spec.ships, gateway, log)));
  if (spec.radiation) captured.push(...(await captureRadiation(dir, spec.radiation, gateway, log)));
  if (spec.fade) captured.push(...(await captureFade(dir, spec.fade, gateway, log)));
  if (spec.posts) captured.push(...(await capturePosts(dir, spec.posts, spec.title, gateway, log)));
  const news = spec.news;
  if (news) {
    const files: NewsFile[] = [];
    const kept: string[] = [];
    for (let t = Date.parse(news.from); t <= Date.parse(news.to); t += 15 * 60_000) {
      const got = await newsFile(gateway, news, t);
      files.push(got.file);
      kept.push(...got.kept);
      if (files.length % 96 === 0) log(`  … ${files.length} news files read`);
    }
    // A file that failed to arrive is tried once more: missing should mean GDELT lacks it, not a dropped connection.
    for (const [i, f] of files.entries()) {
      if (!f.missing) continue;
      const again = await newsFile(gateway, news, Date.parse(f.time));
      files[i] = again.file;
      kept.push(...again.kept);
    }
    captured.push(...writeNews(dir, news, files, kept));
    log(`  ✓ ${news.file}: ${kept.length} rows kept from ${files.length} files (${files.filter((f) => f.missing).length} missing)`);
  }
  writeFileSync(join(dir, 'capture.json'), JSON.stringify({ capturedAt: new Date().toISOString(), files: captured }, null, 1) + '\n');
}

/* ------------------------------------------------------------------ */
/* Loading and running                                                 */
/* ------------------------------------------------------------------ */

function info(s: DefinedSource, dataTime: string | null, obtainedAt: string | null): SourceInfo {
  const m = s.manifest;
  return { id: m.id, name: m.name, provider: m.provider, domains: m.domains, evidenceKind: m.evidenceKind, licence: m.licence.name, mode: 'sample', dataTime, obtainedAt, stale: false };
}

/** A query's end, from its own URL: what the captured catalogue runs to. */
const endOf = (url: string) => {
  const v = new URL(url).searchParams.get('endtime');
  return v ? new Date(v.endsWith('Z') ? v : `${v}Z`).toISOString() : null;
};

/** A query's start: with its end, the span the catalogue covers, which a base rate needs. */
const startOf = (url: string) => {
  const v = new URL(url).searchParams.get('starttime');
  return v ? new Date(v.endsWith('Z') ? v : `${v}Z`).toISOString() : null;
};

const n = (v: number) => v.toLocaleString('en-GB');

/** A reader over one replay's captured files, and what it was built from. */
export function replayReader(id: string): { reader: MemoryReader; provenance: ApiReplay['provenance'] } {
  const spec = readSpec(id);
  const dir = join(REPLAYS_DIR, id);
  const cap = JSON.parse(readFileSync(join(dir, 'capture.json'), 'utf8')) as { capturedAt: string; files: Captured[] };
  const sources = new Map<string, SourceInfo>();
  const pending: { sourceId: string; endpoint: string; events: MemoryEvent[]; dataTime: string | null; records: unknown[]; covers?: { from: string; to: string } }[] = [];
  const provenance: ApiReplay['provenance'] = [];
  /** A captured file, refused unless capture.json lists it with the same SHA-256. */
  const checked = (file: string) => {
    const body = readFileSync(join(dir, file));
    const got = cap.files.find((f) => f.file === file);
    if (!got) throw new Error(`${id}/${file} is not listed in its capture.json`);
    if (got.sha256 !== sha256(body)) throw new Error(`${id}/${file} does not match its recorded SHA-256`);
    return body;
  };

  for (const input of spec.inputs) {
    const s = need(input.sourceId);
    const body = checked(input.file);
    const got = cap.files.find((f) => f.file === input.file);
    const parsed = s.parse(input.endpoint, body, { obtainedAt: new Date(got?.obtainedAt ?? cap.capturedAt), lastModified: null });
    const dataTime = endOf(input.url) ?? parsed.dataTime;
    const norm = s.normalise?.(input.endpoint, parsed.records, { obtainedAt: new Date(got?.obtainedAt ?? cap.capturedAt), dataTime }) ?? { events: [] };
    sources.set(s.manifest.id, info(s, dataTime, got?.obtainedAt ?? cap.capturedAt));
    const start = startOf(input.url);
    pending.push({ sourceId: s.manifest.id, endpoint: input.endpoint, events: norm.events as MemoryEvent[], dataTime, records: parsed.records, ...(start && dataTime ? { covers: { from: start, to: dataTime } } : {}) });
    provenance.push({ sourceId: s.manifest.id, sourceName: s.manifest.name, text: `${n(parsed.records.length)} ${parsed.records.length === 1 ? 'record' : 'records'}: ${input.covers}`, url: input.url });
  }

  const dayInputs: { sourceId: string; endpoint: string; days: HotspotDay[] }[] = [];
  for (const a of spec.archives ?? []) {
    const s = need(a.sourceId);
    const got = cap.files.find((f) => f.file === a.file);
    const whole = got?.whole;
    if (!whole) throw new Error(`${id}/${a.file} has no record of the whole file it was reduced from`);
    const csvText = gunzipSync(checked(a.file)).toString('utf8');
    const reducer = new HotspotReducer();
    reducer.add(csvText, { url: a.url, bytes: whole.bytes, sha256: whole.sha256, lastModified: whole.lastModified });
    const found = reducer.result();
    if (!found.length) throw new Error(`${id}/${a.file} holds no hotspot of nominal or high confidence`);
    // The reducer counted the rows kept here; the file it records is the whole one.
    for (const f of found[0]!.files) f.rows = whole.rows;
    // The yearly file holds every day of the year: a day with no hotspot near the place is held, and empty.
    const days: HotspotDay[] = [];
    for (let d = a.from; d <= a.to; d = new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) {
      days.push(found.find((x) => x.day === d) ?? { day: d, reduction: found[0]!.reduction, files: found[0]!.files, detections: 0, bySatellite: {}, complete: d < a.to, cells: [] });
    }
    dayInputs.push({ sourceId: s.manifest.id, endpoint: a.endpoint, days });
    const newest = days.flatMap((d) => d.files.map((f) => f.to)).filter((t): t is string => !!t).sort().at(-1) ?? null;
    sources.set(s.manifest.id, info(s, newest, got?.obtainedAt ?? cap.capturedAt));
    const detections = days.reduce((x, d) => x + d.detections, 0);
    provenance.push({
      sourceId: s.manifest.id,
      sourceName: s.manifest.name,
      text: `${n(detections)} hotspots of nominal or high confidence, on ${n(found.length)} of the ${n(days.length)} days: ${a.covers}. Kept here: ${n(whole.kept)} of the file’s ${n(whole.rows)} rows (${(whole.bytes / 1e6).toFixed(1)} MB, SHA-256 ${whole.sha256.slice(0, 12)}…)`,
      url: a.url,
    });
  }

  let radarDays: RfiDay[] = [];
  const rr = spec.radar;
  if (rr) {
    const s = need('sentinel1-rfi');
    const got = cap.files.find((f) => f.file === rr.file);
    radarDays = (JSON.parse(gunzipSync(checked(rr.file)).toString('utf8')) as RfiDay[]).map((d) => readRfiDay(Buffer.from(JSON.stringify(d))));
    const index = JSON.parse(checked(rr.index).toString('utf8')) as { within: { hours: [number, number][] }; files: unknown[] };
    const products = radarDays.reduce((a, d) => a + d.products.length, 0);
    const listed = radarDays.reduce((a, d) => a + Object.values(d.listed).reduce((x, y) => x + y, 0), 0);
    const newest = radarDays.flatMap((d) => d.products.map((p) => p.stop)).sort().at(-1) ?? null;
    sources.set(s.manifest.id, info(s, newest, got?.obtainedAt ?? cap.capturedAt));
    const hours = index.within.hours.map(([a, b]) => `${String(a).padStart(2, '0')}:00 to ${String(b).padStart(2, '0')}:00`).join(' and ');
    provenance.push({
      sourceId: s.manifest.id,
      sourceName: s.manifest.name,
      text: `${n(products)} products on ${n(radarDays.length)} UTC days, ${radarDays[0]!.day} to ${radarDays.at(-1)!.day}, whose footprint comes within ${rr.km} km, of the ${n(listed)} listed; only those that started between ${hours} UTC, when Sentinel-1 passes over this longitude, were looked at. The SHA-256 of each of the ${n(index.files.length)} files kept is listed beside them`,
      url: `${S1_BUCKET}/?list-type=2&delimiter=/&prefix=GRD/`,
    });
  }

  let aircraftDays: MilitaryRegionDay[] = [];
  const ar = spec.aircraft;
  if (ar) {
    const s = need('adsb-history');
    const got = cap.files.find((f) => f.file === ar.file);
    aircraftDays = JSON.parse(gunzipSync(checked(ar.file)).toString('utf8')) as MilitaryRegionDay[];
    for (const d of aircraftDays) {
      if (d.military.rule.version !== MILITARY_RULE.version) throw new Error(`${id}/${ar.file}: ${d.day} was reduced by military aircraft rule ${d.military.rule.version}, this reader is rule ${MILITARY_RULE.version}`);
      if (!d.military.region) throw new Error(`${id}/${ar.file}: ${d.day} does not say what place it was limited to`);
      checkMilitary(d.military);
    }
    const index = JSON.parse(checked(ar.index).toString('utf8')) as { days: { flagged: number; privacy: number; parts: unknown[] }[] };
    sources.set(s.manifest.id, info(s, aircraftDays.length ? `${aircraftDays.at(-1)!.day}T00:00:00.000Z` : null, got?.obtainedAt ?? cap.capturedAt));
    const kept = aircraftDays.reduce((x, d) => x + d.military.aircraft.length, 0);
    const flagged = index.days.reduce((x, d) => x + d.flagged - d.privacy, 0);
    const parts = index.days.reduce((x, d) => x + d.parts.length, 0);
    provenance.push({
      sourceId: s.manifest.id,
      sourceName: s.manifest.name,
      text: `${n(aircraftDays.length)} UTC days, ${aircraftDays[0]!.day} to ${aircraftDays.at(-1)!.day}, each read whole from adsb.lol’s archive and reduced as the store reduces it: ${n(kept)} sightings of military-flagged aircraft in cells within ${ar.km} km are kept, of ${n(flagged)} over the whole days, with every aircraft heard there counted per cell. The SHA-256 of each of the ${n(parts)} archive parts read is listed beside them`,
      url: 'https://github.com/adsblol/globe_history_2025',
    });
  }

  let shipDays: ShipDay[] = [];
  const sh = spec.ships;
  if (sh) {
    const s = need('ais-denmark');
    const got = cap.files.find((f) => f.file === sh.file);
    shipDays = JSON.parse(gunzipSync(checked(sh.file)).toString('utf8')) as ShipDay[];
    for (const d of shipDays) {
      if (d.rule.version !== SHIP_RULE.version) throw new Error(`${id}/${sh.file}: ${d.day} was reduced by ship rule ${d.rule.version}, this reader is rule ${SHIP_RULE.version}`);
      if (!d.region) throw new Error(`${id}/${sh.file}: ${d.day} does not say what place it was limited to`);
      checkShipDay(d);
    }
    const index = JSON.parse(checked(sh.index).toString('utf8')) as { days: { rows: number; bytes: number }[] };
    sources.set(s.manifest.id, info(s, shipDays.length ? `${shipDays.at(-1)!.day}T00:00:00.000Z` : null, got?.obtainedAt ?? cap.capturedAt));
    const rows = index.days.reduce((x, d) => x + d.rows, 0);
    const gb = index.days.reduce((x, d) => x + d.bytes, 0) / 1e9;
    provenance.push({
      sourceId: s.manifest.id,
      sourceName: s.manifest.name,
      text: `${n(shipDays.length)} UTC days, ${shipDays[0]!.day} to ${shipDays.at(-1)!.day}, each read whole from the Danish Maritime Authority’s archive (${n(rows)} reports, ${gb.toFixed(1)} GB zipped) and reduced as the store reduces it: kept here, the stops, moored places and ships kept by IMO number within ${sh.km} km. The size and SHA-256 of each day’s file are listed beside them`,
      url: `${DK_BUCKET}?list-type=2`,
    });
  }

  const rad = spec.radiation;
  let radiation: { stations: OdlStation[]; days: OdlDay[]; rain: RainDay[]; at: string } | null = null;
  if (rad) {
    const got = cap.files.find((f) => f.file === rad.file);
    const kept = JSON.parse(gunzipSync(checked(rad.file)).toString('utf8')) as { stations: OdlStation[]; stationsFrom: { listed: number; obtainedAt: string }; days: OdlDay[]; rain: RainDay[] };
    for (const d of kept.days) {
      if (!d.region) throw new Error(`${id}/${rad.file}: the readings of ${d.day} do not say what place they were limited to`);
      checkOdlDay(d);
    }
    for (const d of kept.rain) {
      if (d.reduction.version !== RAIN_REDUCTION.version) throw new Error(`${id}/${rad.file}: the rain of ${d.day} was reduced by version ${d.reduction.version}, this reader is version ${RAIN_REDUCTION.version}`);
      if (!d.region) throw new Error(`${id}/${rad.file}: the rain of ${d.day} does not say what place it was limited to`);
      checkRainDay(d);
    }
    const index = JSON.parse(checked(rad.index).toString('utf8')) as { days: { readings: { values: number } | null; rain: { hours: number; missing: number } }[] };
    const at = got?.obtainedAt ?? cap.capturedAt;
    radiation = { stations: kept.stations, days: kept.days, rain: kept.rain, at };
    const odl = need('bfs-odl');
    const rain = need('dwd-rain');
    const newest = kept.days.at(-1)!;
    sources.set('bfs-odl', info(odl, `${nextDay(newest.day)}T00:00:00.000Z`, at));
    sources.set('dwd-rain', info(rain, `${nextDay(kept.rain.at(-1)!.day)}T00:00:00.000Z`, at));
    const values = index.days.reduce((x, d) => x + (d.readings?.values ?? 0), 0);
    const keptValues = kept.days.reduce((x, d) => x + d.counts.values, 0);
    provenance.push({
      sourceId: 'bfs-odl',
      sourceName: odl.manifest.name,
      text: `${n(kept.days.length)} UTC days, ${kept.days[0]!.day} to ${newest.day}, each read in one request from BfS’s open data service (BfS’s own stations only): ${n(keptValues)} hourly readings of the ${n(kept.stations.length)} stations within ${rad.km} km are kept, of ${n(values)} over the whole days. The stations’ places are BfS’s list as it stood at capture (${n(kept.stationsFrom.listed)} stations). The size and SHA-256 of each day’s file are listed beside them`,
      url: BFS_WFS,
    });
    const hours = index.days.reduce((x, d) => x + d.rain.hours, 0);
    const missing = index.days.reduce((x, d) => x + d.rain.missing, 0);
    provenance.push({
      sourceId: 'dwd-rain',
      sourceName: rain.manifest.name,
      text: `${n(hours)} hourly rain files from ${kept.rain[0]!.day} to ${kept.rain.at(-1)!.day}${missing ? `, ${n(missing)} missing` : ''}, each read whole and kept as 5 km squares; only the squares within ${rad.km + rad.rainKm + 10} km are kept here, the rest set to unknown. The size and SHA-256 of each file are listed beside them`,
      url: RW_BASE,
    });
  }

  const fd = spec.fade;
  let fadeData: { wspr: WsprDay[]; xrs: XrsHour[]; at: string } | null = null;
  if (fd) {
    const got = cap.files.find((f) => f.file === fd.file);
    const kept = JSON.parse(gunzipSync(checked(fd.file)).toString('utf8')) as { wspr: WsprDay[]; xrs: XrsHour[] };
    for (const d of kept.wspr) {
      if (d.counting.version !== WSPR_COUNTING.version) throw new Error(`${id}/${fd.file}: ${d.day} was counted by version ${d.counting.version}, this reader is version ${WSPR_COUNTING.version}`);
      checkWsprDay(d);
    }
    for (const h of kept.xrs) {
      if (h.reduction.version !== XRS_REDUCTION.version) throw new Error(`${id}/${fd.file}: ${h.hour} was reduced by version ${h.reduction.version}, this reader is version ${XRS_REDUCTION.version}`);
      checkXrsHour(h);
    }
    const at = got?.obtainedAt ?? cap.capturedAt;
    fadeData = { wspr: kept.wspr, xrs: kept.xrs, at };
    const w = need('wspr');
    const x = need('goes-xrs');
    const lastHour = kept.xrs.at(-1)!;
    sources.set('wspr', info(w, `${nextDay(kept.wspr.at(-1)!.day)}T00:00:00.000Z`, at));
    sources.set('goes-xrs', info(x, new Date(Date.parse(lastHour.hour) + 3_600_000).toISOString(), at));
    const reports = kept.wspr.reduce((t, d) => t + d.totals.reports, 0);
    provenance.push({
      sourceId: 'wspr',
      sourceName: w.manifest.name,
      text: `${n(kept.wspr.length)} UTC days, ${kept.wspr[0]!.day} to ${kept.wspr.at(-1)!.day}, each counted by wspr.live in one request (${n(reports)} reports): per 10-minute slot, band and side of the Earth, never a callsign. Each request and the size and SHA-256 of its answer are kept beside them`,
      url: WSPR_DB,
    });
    const files = kept.xrs.reduce((t, h) => t + h.counts.files, 0);
    provenance.push({
      sourceId: 'goes-xrs',
      sourceName: x.manifest.name,
      text: `${n(kept.xrs.length)} hours of GOES-${fd.satellite}’s X-ray instrument files, ${kept.xrs[0]!.hour.slice(0, 13)}:00 to ${new Date(Date.parse(lastHour.hour) + 3_600_000).toISOString().slice(11, 16)} UTC (${n(files)} files, a reading a second), reduced to 1-minute means of the long-wave channel from the detector each reading marks as primary. The size and SHA-256 of each file are kept beside them`,
      url: xrsBucketUrl(fd.satellite),
    });
  }

  const pd = spec.posts;
  let postData: { days: BlueskyDay[]; at: string } | null = null;
  if (pd) {
    const got = cap.files.find((f) => f.file === pd.file);
    const kept = JSON.parse(gunzipSync(checked(pd.file)).toString('utf8')) as { days: BlueskyDay[] };
    for (const d of kept.days) {
      if (d.counting.version !== BLUESKY_COUNTING.version) throw new Error(`${id}/${pd.file}: ${d.day} was counted by version ${d.counting.version}, this reader is version ${BLUESKY_COUNTING.version}`);
      checkBlueskyDay(d);
    }
    const at = got?.obtainedAt ?? cap.capturedAt;
    postData = { days: kept.days, at };
    const b = need('bluesky');
    const newest = kept.days.map(newestBlueskySlot).filter((x): x is string => !!x).sort().at(-1) ?? null;
    sources.set('bluesky', info(b, newest, at));
    const reads = kept.days.flatMap((d) => d.reads);
    const posts = reads.reduce((t, r) => t + r.posts, 0);
    const old = reads.reduce((t, r) => t + r.old, 0);
    const slots = kept.days.reduce((t, d) => t + d.totals.slots, 0);
    provenance.push({
      sourceId: 'bluesky',
      sourceName: b.manifest.name,
      text: `${n(slots)} five-minute slots of Bluesky’s public stream, ${reads[0]!.from.slice(0, 16).replace('T', ' ')} to ${reads.at(-1)!.to.slice(11, 16)} UTC, read ${at.slice(0, 16).replace('T', ' ')} UTC while the stream still reached back that far: ${n(posts)} new posts (${n(old)} old ones imported from elsewhere passed over), counted per slot and declared language, with the accounts using a word for an earthquake counted once per slot. No post, text or account is kept`,
      url: b.manifest.homepage,
    });
  }

  const sanctionStates: { sourceId: string; endpoint: string; records: unknown[]; dataTime: string | null; obtainedAt: string }[] = [];
  if (spec.sanctions) {
    for (const x of SANCTION_SAMPLES) {
      const s = need(x.sourceId);
      const sample = loadSample(x.sourceId, x.endpoint);
      if (!sample) throw new Error(`${id} reads the bundled ${x.sourceId} sample, which is missing`);
      const parsed = s.parse(x.endpoint, sample.body, { obtainedAt: new Date(sample.meta.capturedAt), lastModified: sample.meta.lastModified ? new Date(sample.meta.lastModified) : null });
      const dataTime = sample.meta.dataTime ?? parsed.dataTime;
      sanctionStates.push({ sourceId: x.sourceId, endpoint: x.endpoint, records: parsed.records, dataTime, obtainedAt: sample.meta.capturedAt });
      sources.set(x.sourceId, info(s, dataTime, sample.meta.capturedAt));
      const ships = (parsed.records as { subject?: string }[]).filter((r) => r.subject === 'vessel').length;
      provenance.push({
        sourceId: x.sourceId,
        sourceName: s.manifest.name,
        text: `The list as bundled with Tesserae, ${dataTime ? `dated ${dataTime.slice(0, 10)}` : 'undated'}: ${n(parsed.records.length)} entries, of which ${n(ships)} ships, every ship the list names. A list as it stands now, not as it stood at the time: each listing is counted only if the list dates it before the stop`,
        url: s.manifest.homepage,
      });
    }
  }

  let tally: { time: string; count: number }[] = [];
  const news = spec.news;
  if (news) {
    const s = need('gdelt-events');
    const index = JSON.parse(checked(news.index).toString('utf8')) as { files: NewsFile[] };
    const rows = gunzipSync(checked(news.file));
    const records = parseGdeltRows(rows).records;
    const norm = s.normalise?.('export', records, { obtainedAt: new Date(cap.capturedAt), dataTime: null }) ?? { events: [] };
    const read = index.files.filter((f) => !f.missing);
    tally = read.map((f) => ({ time: f.time, count: f.stored }));
    sources.set('gdelt-events', info(s, read.at(-1)?.time ?? null, cap.capturedAt));
    pending.push({ sourceId: 'gdelt-events', endpoint: 'export', events: norm.events as MemoryEvent[], dataTime: read.at(-1)?.time ?? null, records: [] });
    const missing = index.files.length - read.length;
    provenance.push({
      sourceId: 'gdelt-events',
      sourceName: s.manifest.name,
      text: `${n(read.length)} files of 15 minutes from ${index.files[0]!.time.slice(0, 16).replace('T', ' ')} to ${index.files.at(-1)!.time.slice(0, 16).replace('T', ' ')} UTC${missing ? `, ${n(missing)} missing` : ''}; ${n(read.reduce((x, f) => x + f.stored, 0))} material-conflict events with a place, of which the ${n(records.length)} within ${news.km} km are kept here`,
      url: 'https://www.gdeltproject.org/data.html#rawdatafiles',
    });
  }

  const reader = new MemoryReader([...sources.values()]);
  for (const p of pending) {
    reader.addEvents(p.sourceId, p.events);
    reader.setEndpoint(p.sourceId, p.endpoint, { records: p.records, mode: 'sample', dataTime: p.dataTime, obtainedAt: cap.capturedAt, stale: false, ...(p.covers ? { covers: p.covers } : {}) });
  }
  if (tally.length) reader.setTally('gdelt-events', 'conflict', tally);
  for (const d of dayInputs) reader.setDays(d.sourceId, d.endpoint, d.days, { mode: 'sample', obtainedAt: cap.capturedAt });
  if (radarDays.length) reader.setDays('sentinel1-rfi', 'reports', radarDays, { mode: 'sample', obtainedAt: cap.capturedAt });
  if (aircraftDays.length) reader.setDays('adsb-history', 'day', aircraftDays, { mode: 'sample', obtainedAt: cap.capturedAt });
  if (shipDays.length) reader.setDays('ais-denmark', 'day', shipDays, { mode: 'sample', obtainedAt: cap.capturedAt });
  if (radiation) {
    reader.setEndpoint('bfs-odl', 'stations', { records: radiation.stations, mode: 'sample', dataTime: null, obtainedAt: radiation.at, stale: false });
    reader.setDays('bfs-odl', 'day', radiation.days, { mode: 'sample', obtainedAt: radiation.at });
    reader.setDays('dwd-rain', 'day', radiation.rain, { mode: 'sample', obtainedAt: radiation.at });
  }
  if (fadeData) {
    reader.setDays('wspr', 'day', fadeData.wspr, { mode: 'sample', obtainedAt: fadeData.at });
    const last = fadeData.xrs.at(-1)!;
    reader.setEndpoint('goes-xrs', 'hour', { records: fadeData.xrs, mode: 'sample', dataTime: new Date(Date.parse(last.hour) + 3_600_000).toISOString(), obtainedAt: fadeData.at, stale: false });
  }
  if (postData) reader.setDays('bluesky', 'counts', postData.days, { mode: 'sample', obtainedAt: postData.at });
  for (const x of sanctionStates) reader.setEndpoint(x.sourceId, x.endpoint, { records: x.records, mode: 'sample', dataTime: x.dataTime, obtainedAt: x.obtainedAt, stale: false });
  return { reader, provenance };
}

const sameKinds = (a: EvidenceKind[], b: EvidenceKind[]) => a.length === b.length && a.every((k) => b.includes(k));

/** Run one replay through its rule. */
export function runReplay(id: string, geo: GeoLookup): ApiReplay {
  const spec = readSpec(id);
  const { reader, provenance } = replayReader(id);
  const out = correlate(fusionData(reader, geo), { rules: [spec.rule] });
  const findings: ApiFinding[] = out.findings.map((f) => ({ ...f, id: `replay:${id}:${f.id}`, pieces: f.pieces.map((p) => ({ ...p, subjectId: null })) }));
  const passed = spec.control ? findings.length === 0 : findings.some((f) => sameKinds(f.kinds, spec.expected ?? []));
  return {
    id,
    title: spec.title,
    summary: spec.summary,
    reference: spec.reference,
    time: spec.time,
    place: spec.place,
    control: spec.control,
    expected: spec.expected,
    findings,
    examined: out.examined.map((e) => ({ ...e, without: e.without.map((w) => ({ ...w, subjectId: null })) })),
    passed,
    provenance,
  };
}

let cache: ApiReplays | null = null;

/** Every replay, run once: their files never change while the app runs. */
export function allReplays(geo: GeoLookup): ApiReplays {
  if (cache) return cache;
  const replays: ApiReplay[] = [];
  const notes: string[] = [];
  for (const id of replayIds()) {
    try {
      replays.push(runReplay(id, geo));
    } catch (e) {
      const missing = (e as NodeJS.ErrnoException).code === 'ENOENT';
      notes.push(missing ? `The replay ${id} has no captured data yet: \`pnpm --filter @tesserae/server cli replay-capture ${id}\` captures it.` : `The replay ${id} could not be run: ${(e as Error).message}`);
    }
  }
  replays.sort((a, b) => Number(a.control) - Number(b.control) || a.time.localeCompare(b.time));
  cache = { replays, notes };
  return cache;
}
