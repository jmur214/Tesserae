/**
 * Cloud at a finding's place, stored with the fire replays.
 *
 * For a fire finding: NOAA-20's passes over the place in the 24 hours
 * before its first hotspots (NASA's catalogue of the fire product's
 * granules, kept as received), whether each pass saw hotspots there (the
 * replay's own FIRMS rows), and what Meteosat's infrared showed stood over
 * the place then: the hourly scan nearest the pass, cut to about 300 km
 * around the place. Only hourly scans are fetched, which are Core data
 * under CC BY 4.0; a crop of one is a modified work, credited as EUMETSAT
 * asks.
 *
 * Captured once, by `cli cloud-capture`, through the egress gateway;
 * served from the stored files, with nothing fetched.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { FastifyInstance } from 'fastify';
import { type ApiCloudAtPlace, type ApiCloudPass, type ApiCloudReading, type ApiCloudStored, latLonToPixel, pixelToLatLon, readPlace, viewZenith } from '@tesserae/core';
import { CLOUD_AROUND_KM, CLOUD_HOURS_BEFORE, CLOUD_WITHIN_KM, type Detection, detectionsIn, sayPass, sayReading, summarise } from '@tesserae/analysis';
import {
  SOURCES,
  VIIRS_FIRE_COLLECTIONS,
  cropImage,
  fetchContext,
  hourlyScans,
  meteosatCredit,
  parsePasses,
  passesUrl,
  readIrImage,
  tailoredScan,
  type EgressGateway,
  type SeviriProduct,
  type ViirsPass,
} from '@tesserae/sources';
import { REPLAYS_DIR } from './replays';

/** Pixels kept each side of the place: 101 square, about 300 km at Meteosat's 3 km. */
export const CLOUD_HALF_PX = 50;

const MINUTE = 60_000;
const HOUR = 3_600_000;

/** Meteosat's two positions, and the collections of their full-disk scans. */
const METEOSATS = [
  { sourceId: 'meteosat-0-ir', collection: 'EO:EUM:DAT:MSG:HRSEVIRI', lon0: 0 },
  { sourceId: 'meteosat-iodc-ir', collection: 'EO:EUM:DAT:MSG:HRSEVIRI-IODC', lon0: 45.5 },
] as const;

/** A geostationary satellite at its grid's centre, WGS84: enough to choose which sees a place more directly. */
const nominal = (lon0: number) => ({ lon0, h: 42_164_160, req: 6_378_137, rpol: 6_356_752.31414 });

/** The Meteosat that sees a place most directly, within 80° of straight down; null where neither does. */
export function meteosatFor(lat: number, lon: number): (typeof METEOSATS)[number] | null {
  let best: (typeof METEOSATS)[number] | null = null;
  let zenith = 80;
  for (const m of METEOSATS) {
    const z = viewZenith(nominal(m.lon0), lat, lon);
    if (z !== null && z < zenith) {
      zenith = z;
      best = m;
    }
  }
  return best;
}

/**
 * The hourly slot whose scan saw the place nearest a time. SEVIRI scans
 * from south to north in about 12 minutes, so a place is seen that far
 * into the scan; the estimate is only to choose between two hours.
 */
export function nearestHourlySlot(at: string, lat: number): string {
  const into = ((Math.max(-81, Math.min(81, lat)) + 81) / 162) * 12 * MINUTE;
  const t = Date.parse(at) - into;
  return new Date(Math.round(t / HOUR) * HOUR).toISOString();
}

/** The middle of a pass: where in its six minutes the place was seen is not stated. */
const middle = (p: { from: string; to: string }) => new Date((Date.parse(p.from) + Date.parse(p.to)) / 2).toISOString();

interface StoredScan {
  product: string;
  collection: string;
  slot: string;
  file: string;
  /** The Data Tailor's file, as received: its size and SHA-256. */
  tailoredBytes: number;
  tailoredSha256: string;
  seconds: number;
  sensedAt: string | null;
}

interface StoredPasses {
  satellite: keyof typeof VIIRS_FIRE_COLLECTIONS;
  url: string;
  file: string;
  bytes: number;
  sha256: string;
}

interface CloudIndex {
  replayId: string;
  title: string;
  placeName: string;
  place: { lat: number; lon: number };
  findingTime: string;
  from: string;
  to: string;
  capturedAt: string;
  passes: StoredPasses[];
  scans: StoredScan[];
}

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const STORED_FILE = /^[A-Za-z0-9._-]+\.png$/;

/** The window examined: the day before the first hotspots, and the first hotspots' own pass. */
export function cloudWindow(findingTime: string): { from: string; to: string } {
  const t = Date.parse(findingTime);
  return { from: new Date(t - CLOUD_HOURS_BEFORE * HOUR).toISOString(), to: new Date(t + 10 * MINUTE).toISOString() };
}

/**
 * Capture the passes and the scans for one replay's fire finding. The
 * replays' hotspots are NOAA-20's (FIRMS's yearly files), so its passes are
 * the ones asked about.
 */
export async function captureCloud(
  gateway: EgressGateway,
  x: Pick<CloudIndex, 'replayId' | 'title' | 'placeName' | 'place' | 'findingTime'>,
  dir = REPLAYS_DIR,
  log: (s: string) => void = () => {},
): Promise<void> {
  const folder = join(dir, x.replayId, 'cloud');
  mkdirSync(folder, { recursive: true });
  const now = new Date();
  const { from, to } = cloudWindow(x.findingTime);
  const sat = 'NOAA-20' as const;
  const source = SOURCES.find((s) => s.manifest.id === 'viirs-passes')!;
  const url = passesUrl(VIIRS_FIRE_COLLECTIONS[sat].archive, x.place.lat, x.place.lon, new Date(from), new Date(to));
  const body = (await gateway.fetch(source.manifest.id, url)).body;
  const passes = parsePasses(JSON.parse(new TextDecoder().decode(body)));
  const passFile = `passes-${sat.toLowerCase()}.json.gz`;
  writeFileSync(join(folder, passFile), gzipSync(body));
  log(`  ${sat}: ${passes.length} passes from ${from} to ${to} (${body.length} bytes)`);
  for (const p of passes) log(`    ${p.granule} ${p.from} to ${p.to} ${p.dayNight ?? ''}`);

  const m = meteosatFor(x.place.lat, x.place.lon);
  if (!m) throw new Error(`no Meteosat sees ${x.place.lat}, ${x.place.lon} within 80° of straight down`);
  const meteosat = SOURCES.find((s) => s.manifest.id === m.sourceId)!;
  const ctx = { ...fetchContext(gateway, meteosat, now), forRepository: true };
  const slots = [...new Set(passes.map((p) => nearestHourlySlot(middle(p), x.place.lat)))].sort();
  const scans: StoredScan[] = [];
  for (const slot of slots) {
    const s = Date.parse(slot);
    const found = (await hourlyScans(ctx, m.collection, new Date(s - 5 * MINUTE), new Date(s + 20 * MINUTE))).find((p: SeviriProduct) => p.slot === slot);
    if (!found) {
      log(`  ${slot}: no hourly scan that may be shared is listed`);
      continue;
    }
    const scan = await tailoredScan(ctx, m.collection, found);
    const px = latLonToPixel(readIrImage(scan.body).meta.nav, x.place.lat, x.place.lon);
    const t = px ? scan.grid.lines.rowTimes[Math.round(px.row)] : undefined;
    const sensedAt = t !== undefined && Number.isFinite(t) ? new Date(t).toISOString() : null;
    const crop = cropImage(scan.body, x.place.lat, x.place.lon, CLOUD_HALF_PX, sensedAt);
    if (!crop) throw new Error(`${found.id} does not see the place`);
    const file = `${found.id}.png`;
    writeFileSync(join(folder, file), crop.body);
    scans.push({ product: found.id, collection: m.collection, slot, file, tailoredBytes: scan.bytes, tailoredSha256: scan.sha256, seconds: scan.seconds, sensedAt });
    log(`  ${slot}: ${found.id}, ${(scan.bytes / 1e6).toFixed(1)} MB in ${scan.seconds} s; the place scanned at ${sensedAt ?? 'an unstated time'}; kept ${Math.round(crop.body.length / 1024)} KB`);
  }
  const index: CloudIndex = { ...x, from, to, capturedAt: now.toISOString(), passes: [{ satellite: sat, url, file: passFile, bytes: body.length, sha256: sha256(body) }], scans };
  writeFileSync(join(folder, 'cloud.json'), `${JSON.stringify(index, null, 2)}\n`);
}

/** FIRMS's names for the satellites, as the catalogue's. */
const FIRMS_SATELLITE: Record<string, string> = { N20: 'NOAA-20', N21: 'NOAA-21', N: 'Suomi NPP' };

/** The replay's own hotspot rows (nominal and high confidence, as the reduction keeps), with their acquisition times. */
export function replayDetections(replayDir: string): Detection[] {
  const f = join(replayDir, 'firms-near.csv.gz');
  if (!existsSync(f)) return [];
  const [head, ...rows] = gunzipSync(readFileSync(f)).toString('utf8').trim().split('\n');
  const cols = head!.split(',');
  const at = (name: string) => cols.indexOf(name);
  const [iLat, iLon, iDate, iTime, iSat, iConf] = ['latitude', 'longitude', 'acq_date', 'acq_time', 'satellite', 'confidence'].map(at);
  const out: Detection[] = [];
  for (const r of rows) {
    const c = r.split(',');
    const conf = c[iConf!];
    if (conf !== 'n' && conf !== 'h' && conf !== 'nominal' && conf !== 'high') continue;
    const hhmm = c[iTime!]!.padStart(4, '0');
    out.push({ time: `${c[iDate!]}T${hhmm.slice(0, 2)}:${hhmm.slice(2)}:00.000Z`, lat: Number(c[iLat!]), lon: Number(c[iLon!]), satellite: FIRMS_SATELLITE[c[iSat!]!] ?? c[iSat!]! });
  }
  return out;
}

const RAD = Math.PI / 180;
function km(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const s = Math.sin(((b.lat - a.lat) * RAD) / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(((b.lon - a.lon) * RAD) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(s));
}

/** Read a stored crop at its place: the reading, its words, and the coldest and warmest around it. */
export function readingOf(png: Uint8Array, place: { lat: number; lon: number }, url: string): ApiCloudReading | null {
  const { meta, codes } = readIrImage(png);
  const r = readPlace(meta.nav, codes, place.lat, place.lon);
  if (!r) return null;
  let minK = Infinity;
  let maxK = -Infinity;
  for (let row = 0; row < meta.height; row++) {
    for (let col = 0; col < meta.width; col++) {
      const code = codes[row * meta.width + col]!;
      if (!code) continue;
      const p = pixelToLatLon(meta.nav, col, row);
      if (!p || km(p, place) > CLOUD_AROUND_KM) continue;
      const k = meta.coding.minK + ((code - 1) * (meta.coding.maxK - meta.coding.minK)) / (meta.coding.codes - 1);
      if (k < minK) minK = k;
      if (k > maxK) maxK = k;
    }
  }
  return {
    satellite: meta.satellite,
    position: meta.position,
    scanStart: meta.scanStart,
    scanEnd: meta.scanEnd,
    sensedAt: meta.crop?.sensedAt ?? null,
    file: meta.files[0] ?? '',
    placeK: r.placeK,
    overK: r.overK,
    overKm: r.overKm,
    around: Number.isFinite(minK) ? { minK, maxK, km: CLOUD_AROUND_KM } : null,
    zenith: r.zenith,
    shift10Km: r.shift10Km,
    kind: r.kind,
    says: sayReading(r),
    image: url,
    pixel: r.pixel,
    width: meta.width,
    height: meta.height,
    km: meta.km,
    credit: meteosatCredit(new Date(meta.scanStart).getUTCFullYear()),
  };
}

/** Build what is shown from the stored files: nothing is fetched. */
export function cloudFromStored(dir: string, replayId: string): ApiCloudAtPlace | null {
  if (!/^[a-z0-9-]+$/.test(replayId)) return null;
  const folder = join(dir, replayId, 'cloud');
  const f = join(folder, 'cloud.json');
  if (!existsSync(f)) return null;
  const x = JSON.parse(readFileSync(f, 'utf8')) as CloudIndex;
  // Hotspots within the reading's surroundings: those within CLOUD_WITHIN_KM were seen at the place; the rest are said, so a near miss is not hidden.
  const detections = replayDetections(join(dir, replayId))
    .map((d) => ({ ...d, km: km(d, x.place) }))
    .filter((d) => d.km <= CLOUD_AROUND_KM);
  const scans = x.scans.map((s) => ({ s, reading: STORED_FILE.test(s.file) && existsSync(join(folder, s.file)) ? readingOf(readFileSync(join(folder, s.file)), x.place, `/api/imagery/clouds/${replayId}/${s.file}`) : null }));
  const passes: ApiCloudPass[] = [];
  for (const sp of x.passes) {
    const raw = gunzipSync(readFileSync(join(folder, sp.file)));
    if (sha256(raw) !== sp.sha256) throw new Error(`${replayId}/cloud/${sp.file} no longer matches what was captured`);
    for (const p of parsePasses(JSON.parse(raw.toString('utf8'))) as ViirsPass[]) {
      const all = detectionsIn(p, sp.satellite, detections);
      const seen = all.filter((d) => d.km <= CLOUD_WITHIN_KM);
      const out = all.filter((d) => d.km > CLOUD_WITHIN_KM).sort((a, b) => a.km - b.km);
      const farther = !seen.length && out.length ? { count: out.length, nearestKm: Math.round(out[0]!.km * 10) / 10, time: out[0]!.time } : null;
      const finding = Date.parse(p.from) <= Date.parse(x.findingTime) + MINUTE && Date.parse(p.to) >= Date.parse(x.findingTime) - MINUTE;
      const slot = nearestHourlySlot(middle(p), x.place.lat);
      const scan = scans.find((c) => c.s.slot === slot) ?? null;
      const reading = scan?.reading ?? null;
      const scanMinutes = reading?.sensedAt ? Math.round((Date.parse(reading.sensedAt) - Date.parse(middle(p))) / MINUTE) : null;
      const pass: Omit<ApiCloudPass, 'says'> = { satellite: sp.satellite, granule: p.granule, from: p.from, to: p.to, saw: seen.length ? 'hotspots' : 'none', hotspots: seen.length, finding, farther, reading, scanMinutes };
      passes.push({ ...pass, says: sayPass(pass) });
    }
  }
  passes.sort((a, b) => a.from.localeCompare(b.from));
  const years = [...new Set(scans.flatMap((c) => (c.reading ? [new Date(c.reading.scanStart).getUTCFullYear()] : [])))];
  return {
    replayId,
    title: x.title,
    placeName: x.placeName,
    place: x.place,
    findingTime: x.findingTime,
    from: x.from,
    to: x.to,
    withinKm: CLOUD_WITHIN_KM,
    passes,
    summary: summarise(passes),
    notes: [
      `Passes are the granules of NOAA-20’s VIIRS fire product that NASA’s catalogue lists as holding the place. Hotspots are the replay’s own FIRMS rows of nominal or high confidence: within ${CLOUD_WITHIN_KM} km they count as seen at the place; a pass that saw none there also says what it saw within ${CLOUD_AROUND_KM} km.`,
      'Cloud is read from Meteosat’s hourly infrared scan nearest each pass (10.8 µm): brightness temperature, not air temperature. Colder means a higher cloud top, usually; a cold clear surface reads like cloud, and thin cloud reads warmer than its height.',
      'Cloud over a place is drawn shifted away from the satellite, by its height times the tangent of the view angle, so the coldest pixel along that line, up to a top of 12 km, is read as “over the place”.',
      'Only hourly scans are used: the scan nearest a pass can be up to about half an hour from it, and cloud moves.',
    ],
    credits: years.map((y) => meteosatCredit(y)),
    capturedAt: x.capturedAt,
  };
}

/** Every replay with cloud stored, for the finding panel and the Imagery screen. */
export function storedClouds(dir = REPLAYS_DIR, get = (id: string) => cloudFromStored(dir, id)): ApiCloudStored[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .sort()
    .flatMap((id) => {
      const c = get(id);
      return c ? [{ replayId: id, title: c.title, placeName: c.placeName, findingTime: c.findingTime, summary: c.summary }] : [];
    });
}

export function cloudRoutes(app: FastifyInstance, dir = REPLAYS_DIR): void {
  // Read once: the stored files do not change while the app runs.
  const held = new Map<string, ApiCloudAtPlace | null>();
  const get = (id: string) => {
    if (!held.has(id)) held.set(id, cloudFromStored(dir, id));
    return held.get(id) ?? null;
  };
  app.get('/api/imagery/clouds', async (): Promise<ApiCloudStored[]> => storedClouds(dir, get));
  app.get<{ Params: { id: string } }>('/api/imagery/clouds/:id', async (req, reply) => get(req.params.id) ?? reply.code(404).send({ error: 'not-found', message: 'No cloud readings are stored with that replay.' }));
  app.get<{ Params: { id: string; file: string } }>('/api/imagery/clouds/:id/:file', async (req, reply) => {
    const { id, file } = req.params;
    if (!/^[a-z0-9-]+$/.test(id) || !STORED_FILE.test(file)) return reply.code(404).send({ error: 'not-found' });
    const f = join(dir, id, 'cloud', file);
    if (!existsSync(f)) return reply.code(404).send({ error: 'not-found' });
    return reply.type('image/png').header('cache-control', 'public, max-age=86400').send(readFileSync(f));
  });
}

