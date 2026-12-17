/**
 * NASA FIRMS active fire data: thermal hotspots seen by the VIIRS
 * instruments on NOAA-20 and NOAA-21, reduced by Tesserae to places of about
 * 1 km per UTC day.
 *
 * The keyless global files are 10 MB each and hold two UTC days of passes,
 * so they are read whole and only the reduction is kept, with the size and
 * SHA-256 of each file read, so anyone can fetch the same files and check
 * the result. The reduction keeps, per day, every place with a hotspot: what
 * the fusion rules need to tell a new fire from a place that burns often.
 *
 * Suomi NPP ended on 2 November 2026 and Terra stopped observing on 1
 * December 2026, so there is no morning pass: NOAA-20 and NOAA-21 cross
 * each place in the early afternoon and after midnight, local time. A fire
 * that starts and ends between passes, or under cloud, is not seen.
 */
import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { defineSource } from '../framework/define';
import { text } from '../formats';

/** Tesserae's reduction, versioned so a stored day says which one made it. */
export const HOTSPOT_REDUCTION = {
  version: 1,
  /** Positions rounded to 0.01°: about 1.1 km north to south, near the size of a VIIRS pixel at the edge of a scan. */
  grid: 0.01,
  /** FIRMS's confidence classes kept: nominal and high. Low confidence includes sun glint and other false alarms. */
  confidence: ['nominal', 'high'] as const,
};

/** One file read: what anyone can fetch again to check the reduction. */
export interface HotspotFile {
  url: string;
  bytes: number;
  sha256: string;
  /** The file's Last-Modified header, when given. */
  lastModified: string | null;
  /** Data rows in the file, and the rows kept (nominal or high confidence). */
  rows: number;
  kept: number;
  /** The first and last acquisition time in the file, UTC. */
  from: string | null;
  to: string | null;
}

/**
 * A place with hotspots on one day: [latitude × 100, longitude × 100,
 * detections, fire radiative power summed in tenths of a megawatt, first
 * and last acquisition in minutes after 00:00 UTC].
 */
export type HotspotCell = [number, number, number, number, number, number];

export interface HotspotDay {
  /** YYYY-MM-DD, UTC. */
  day: string;
  reduction: typeof HOTSPOT_REDUCTION;
  files: HotspotFile[];
  detections: number;
  /** Detections by satellite, as FIRMS names them (N20, N21; N for Suomi NPP in the archive). */
  bySatellite: Record<string, number>;
  /** True when every file read also holds a later day's passes, so this day is whole in them. */
  complete: boolean;
  /** Sorted by latitude, then longitude. */
  cells: HotspotCell[];
}

const NRT = 'https://firms.modaps.eosdis.nasa.gov/data/active_fire';
export const FIRMS_FILES = [`${NRT}/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_24h.csv`, `${NRT}/noaa-21-viirs-c2/csv/J2_VIIRS_C2_Global_24h.csv`];

/** The minutes after midnight in FIRMS's HHMM acquisition time. */
const minutesOf = (hhmm: string) => {
  const v = hhmm.padStart(4, '0');
  return Number(v.slice(0, 2)) * 60 + Number(v.slice(2, 4));
};

/** FIRMS writes "nominal" in the live files and "n" in the archive. */
const CONF: Record<string, string> = { n: 'nominal', nominal: 'nominal', h: 'high', high: 'high', l: 'low', low: 'low' };

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

interface Acc {
  detections: number;
  frp: number;
  first: number;
  last: number;
}

/**
 * Builds the day reductions from FIRMS CSV files, live or archive alike
 * (the archive adds instrument and type columns, which are not used: the
 * live files have no type, and the fusion rules judge every place by how
 * often it burned).
 */
export class HotspotReducer {
  private readonly days = new Map<string, { cells: Map<string, Acc>; bySatellite: Record<string, number>; detections: number }>();
  private readonly files: HotspotFile[] = [];
  /** For each file, the UTC days it holds: a day is whole when every file also holds a later one. */
  private readonly daysPerFile: Set<string>[] = [];

  /** Add one file. `meta` is what was fetched; the rows are counted here. Returns the rows kept. */
  add(csvText: string, meta: { url: string; bytes: number; sha256: string; lastModified: string | null }, keep?: (lat: number, lon: number, day: string) => boolean): number {
    const lines = csvText.split('\n');
    const head = (lines[0] ?? '').trim().split(',');
    const col = (name: string) => {
      const i = head.indexOf(name);
      if (i < 0) throw new Error(`${meta.url}: no ${name} column`);
      return i;
    };
    const [iLat, iLon, iDate, iTime, iSat, iConf, iFrp] = ['latitude', 'longitude', 'acq_date', 'acq_time', 'satellite', 'confidence', 'frp'].map(col) as [number, number, number, number, number, number, number];
    let rows = 0;
    let kept = 0;
    let from: string | null = null;
    let to: string | null = null;
    const held = new Set<string>();
    for (let k = 1; k < lines.length; k++) {
      const line = lines[k]!.trim();
      if (!line) continue;
      rows++;
      const f = line.split(',');
      const lat = Number(f[iLat]);
      const lon = Number(f[iLon]);
      const day = f[iDate] ?? '';
      const t = f[iTime] ?? '';
      const conf = CONF[(f[iConf] ?? '').trim()] ?? null;
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{1,4}$/.test(t)) {
        throw new Error(`${meta.url}: row ${k + 1} does not read as a hotspot`);
      }
      const minute = minutesOf(t);
      const at = `${day}T${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}:00.000Z`;
      if (!from || at < from) from = at;
      if (!to || at > to) to = at;
      held.add(day);
      if (!conf || !(HOTSPOT_REDUCTION.confidence as readonly string[]).includes(conf)) continue;
      if (keep && !keep(lat, lon, day)) continue;
      kept++;
      let d = this.days.get(day);
      if (!d) {
        d = { cells: new Map(), bySatellite: {}, detections: 0 };
        this.days.set(day, d);
      }
      const sat = (f[iSat] ?? '').trim() || '?';
      d.bySatellite[sat] = (d.bySatellite[sat] ?? 0) + 1;
      d.detections++;
      const key = `${Math.round(lat * 100)},${Math.round(lon * 100)}`;
      const frp = Number(f[iFrp]);
      const c = d.cells.get(key);
      if (c) {
        c.detections++;
        c.frp += Number.isFinite(frp) ? frp : 0;
        c.first = Math.min(c.first, minute);
        c.last = Math.max(c.last, minute);
      } else d.cells.set(key, { detections: 1, frp: Number.isFinite(frp) ? frp : 0, first: minute, last: minute });
    }
    this.files.push({ ...meta, rows, kept, from, to });
    this.daysPerFile.push(held);
    return kept;
  }

  result(): HotspotDay[] {
    const out: HotspotDay[] = [];
    for (const [day, d] of [...this.days].sort(([a], [b]) => a.localeCompare(b))) {
      const cells = [...d.cells]
        .map(([key, c]): HotspotCell => {
          const [la, lo] = key.split(',').map(Number) as [number, number];
          return [la, lo, c.detections, Math.round(c.frp * 10), c.first, c.last];
        })
        .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      out.push({
        day,
        reduction: HOTSPOT_REDUCTION,
        files: this.files,
        detections: d.detections,
        bySatellite: d.bySatellite,
        complete: this.daysPerFile.every((held) => [...held].some((x) => x > day)),
        cells,
      });
    }
    return out;
  }
}

/** The reduction of one fetch: the files read and the days they hold. */
interface Reduction {
  reduction: typeof HOTSPOT_REDUCTION;
  files: HotspotFile[];
  days: Omit<HotspotDay, 'files' | 'reduction'>[];
}

/** Write days as the stored body: gzip of one JSON object, the files listed once. */
export function hotspotBody(days: HotspotDay[]): Uint8Array {
  const r: Reduction = { reduction: HOTSPOT_REDUCTION, files: days[0]?.files ?? [], days: days.map(({ files: _f, reduction: _r, ...d }) => d) };
  return gzipSync(Buffer.from(JSON.stringify(r)));
}

const isGzip = (b: Uint8Array) => b[0] === 0x1f && b[1] === 0x8b;

/** Read a stored body back into days, checking that every cell adds up. */
export function readHotspotBody(body: Uint8Array): HotspotDay[] {
  const r = JSON.parse(text(isGzip(body) ? gunzipSync(body) : body)) as Reduction;
  if (r.reduction?.version !== HOTSPOT_REDUCTION.version) throw new Error(`made by reduction ${String(r.reduction?.version)}, this reader is reduction ${HOTSPOT_REDUCTION.version}`);
  if (!Array.isArray(r.files) || !r.files.length || !Array.isArray(r.days)) throw new Error('not a reduction of FIRMS files');
  return r.days.map((d) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.day ?? '') || !Array.isArray(d.cells)) throw new Error('a day without a date or places');
    let sum = 0;
    for (const c of d.cells) {
      const fine = Array.isArray(c) && c.length === 6 && c.every(Number.isInteger) && Math.abs(c[0]) <= 9000 && Math.abs(c[1]) <= 18000 && c[2] >= 1 && c[3] >= 0 && c[4] >= 0 && c[4] <= c[5] && c[5] < 1440;
      if (!fine) throw new Error(`a place does not add up: ${JSON.stringify(c)}`);
      sum += c[2];
    }
    if (sum !== d.detections || Object.values(d.bySatellite).reduce((a, b) => a + b, 0) !== d.detections) throw new Error(`${d.day}: the detections do not add up`);
    return { ...d, files: r.files, reduction: r.reduction };
  });
}

export const firms = defineSource<HotspotDay>({
  manifest: {
    id: 'firms',
    name: 'Thermal hotspots',
    provider: 'NASA FIRMS (LANCE)',
    homepage: 'https://firms.modaps.eosdis.nasa.gov/active_fire/',
    description: 'Fires and other heat sources seen from orbit by VIIRS on NOAA-20 and NOAA-21, worldwide, kept as places of about 1 km per UTC day so a new fire can be told from a place that burns often.',
    domains: ['geo'],
    evidenceKind: 'imagery',
    milestone: 'M6',
    status: 'live',
    hosts: ['firms.modaps.eosdis.nasa.gov'],
    auth: { kind: 'none', env: [] },
    // The files change as passes arrive, within about 3 hours of each.
    cadence: { updatesEverySeconds: 3 * 3_600, fetchEverySeconds: 6 * 3_600, staleAfterSeconds: 18 * 3_600 },
    licence: {
      name: 'NASA open data',
      url: 'https://www.earthdata.nasa.gov/engage/open-data-services-software-policies/data-use-guidance',
      attribution: 'We acknowledge the use of data and imagery from LANCE FIRMS operated by NASA’s Earth Science Data and Information System (ESDIS) with funding provided by NASA Headquarters.',
      redistribution: 'bundled',
    },
    storageClass: 'history',
    defaults: { order: 'By acquisition time, oldest first.', pagination: 'None: whole files.' },
    traps: [
      'The files called "24h" hold two UTC days of passes: the 17 December 01:40 UTC files ran from 15 December 00:00 to 16 December 23:59. A day is whole only once a file also holds the next day.',
      'Suomi NPP ended on 2 November 2026 (its file now holds a header only) and Terra stopped observing on 1 December 2026, so there is no morning pass. NOAA-20 and NOAA-21 pass about 50 minutes apart in the early afternoon and after midnight, local time.',
      'Confidence is written "nominal", "high" and "low" in the live files and "n", "h" and "l" in the yearly archive. The archive adds a type column (0 vegetation, 1 volcano, 2 other static land source, 3 offshore) that the live files lack.',
      'A hotspot is a pixel hotter than its surroundings: fires, gas flares, steel works and volcanoes alike. Clouds and smoke hide fires; no hotspot is not no fire.',
    ],
  },
  endpoints: [
    {
      name: 'hotspots',
      description: 'The NOAA-20 and NOAA-21 VIIRS files for the last two UTC days, reduced to places of about 1 km per day. The files themselves are not stored; their sizes and SHA-256 are.',
      url: FIRMS_FILES[0]!,
      format: 'json',
      sample: 'hotspots.json',
      newestWithinSeconds: 2 * 86_400,
      // The 60 days a base rate reads, the day judged, and a margin.
      byDay: { keepDays: 62, size: (r) => (r as HotspotDay).detections },
      async assemble(ctx) {
        const reducer = new HotspotReducer();
        for (const url of FIRMS_FILES) {
          const s = await ctx.streamBytes(url);
          const chunks: Uint8Array[] = [];
          for await (const chunk of s.body) chunks.push(chunk);
          const body = Buffer.concat(chunks);
          if (s.bytes !== null && s.bytes !== body.length) throw new Error(`${url} stopped at ${body.length} of ${s.bytes} bytes`);
          reducer.add(body.toString('utf8'), { url, bytes: body.length, sha256: sha256(body), lastModified: s.lastModified });
        }
        const days = reducer.result();
        if (!days.length) throw new Error('The FIRMS files hold no hotspot of nominal or high confidence');
        const files = days[0]!.files;
        return {
          body: hotspotBody(days),
          contentType: 'application/gzip',
          url: `${NRT}/`,
          notes: `Reduced by Tesserae (reduction ${HOTSPOT_REDUCTION.version}) from ${files.map((f) => `${f.url.split('/').at(-1)} (${f.rows.toLocaleString('en-GB')} rows)`).join(' and ')}: ${days.map((d) => `${d.day}, ${d.detections.toLocaleString('en-GB')} detections in ${d.cells.length.toLocaleString('en-GB')} places${d.complete ? '' : ', not yet whole'}`).join('; ')}. The files themselves are not stored; their SHA-256 are in the reduction.`,
        };
      },
    },
  ],
  parse(_endpoint, body) {
    const days = readHotspotBody(body);
    // A whole day worldwide has tens of thousands of hotspots: a few hundred is a broken or partial file, not a quiet planet.
    for (const d of days) if (d.complete && d.detections < 10_000) throw new Error(`${d.day}: only ${d.detections} detections in a whole day: the files look partial`);
    const newest = days
      .flatMap((d) => d.files.map((f) => f.to))
      .filter((t): t is string => !!t)
      .sort()
      .at(-1) ?? null;
    return { records: days, rejected: [], dataTime: newest, newest };
  },
});
