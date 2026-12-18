/**
 * When a thermal satellite passed over a place: the VIIRS active-fire
 * granules NASA's catalogue (CMR) lists as covering it.
 *
 * FIRMS lists hotspots, not passes: a pass that saw no fire leaves no row.
 * So to say that NOAA-20 passed over a place and saw nothing there, the
 * passes come from the catalogue of the fire product itself (VJ114IMG for
 * NOAA-20, VJ214IMG for NOAA-21): one granule per six minutes of scanning,
 * with its start, end and footprint. A granule whose footprint holds the
 * place is a pass over it, near nadir or near the edge of the swath.
 *
 * Only the catalogue is asked, about one place and a window of time: no
 * data file is fetched, and no sign-in is needed.
 */
import { defineSource } from '../framework/define';

export const CMR_HOST = 'cmr.earthdata.nasa.gov';
const CMR_GRANULES = `https://${CMR_HOST}/search/granules.json`;

/** The fire product's collection for each satellite: the archive (standard processing, as FIRMS's yearly files) and the near-real-time one. */
export const VIIRS_FIRE_COLLECTIONS = {
  'NOAA-20': { firms: 'N20', archive: { shortName: 'VJ114IMG', version: '002' }, nrt: { shortName: 'VJ114IMG_NRT', version: '2' } },
  'NOAA-21': { firms: 'N21', archive: { shortName: 'VJ214IMG', version: '002' }, nrt: { shortName: 'VJ214IMG_NRT', version: '2' } },
} as const;

export type ViirsSatellite = keyof typeof VIIRS_FIRE_COLLECTIONS;

/** Granules per page: a day at one place is about ten, so a window of days fits one page. */
const PAGE = 200;

/** The catalogue's search for the granules of one collection that hold a place, between two times. */
export function passesUrl(c: { shortName: string; version: string }, lat: number, lon: number, from: Date, to: Date, page = 1): string {
  const q = new URLSearchParams({
    short_name: c.shortName,
    version: c.version,
    point: `${lon.toFixed(4)},${lat.toFixed(4)}`,
    temporal: `${from.toISOString()},${to.toISOString()}`,
    sort_key: 'start_date',
    page_size: String(PAGE),
    page_num: String(page),
  });
  return `${CMR_GRANULES}?${q.toString()}`;
}

export interface ViirsPass {
  /** The granule's name, as the catalogue gives it. */
  granule: string;
  /** Its six minutes of scanning. */
  from: string;
  to: string;
  /** Its footprint, as listed: [latitude, longitude] corners, where given. */
  footprint: [number, number][] | null;
  /** Day or night, as the catalogue states it, where it does. */
  dayNight: string | null;
}

/** The catalogue's answer (JSON, Atom style): its granules, oldest first. */
export function parsePasses(json: unknown): ViirsPass[] {
  const entries = (json as { feed?: { entry?: unknown } })?.feed?.entry;
  if (!Array.isArray(entries)) throw new Error('the catalogue answered without a list of granules');
  const out: ViirsPass[] = [];
  for (const e of entries as Record<string, unknown>[]) {
    const granule = typeof e.producer_granule_id === 'string' ? e.producer_granule_id : typeof e.title === 'string' ? e.title : null;
    const from = typeof e.time_start === 'string' ? Date.parse(e.time_start) : NaN;
    const to = typeof e.time_end === 'string' ? Date.parse(e.time_end) : NaN;
    if (!granule || !Number.isFinite(from) || !Number.isFinite(to) || to < from) continue;
    let footprint: [number, number][] | null = null;
    const ring = Array.isArray(e.polygons) && Array.isArray(e.polygons[0]) ? (e.polygons[0] as unknown[])[0] : null;
    if (typeof ring === 'string') {
      const n = ring.trim().split(/\s+/).map(Number);
      if (n.length >= 8 && n.length % 2 === 0 && n.every(Number.isFinite)) footprint = Array.from({ length: n.length / 2 }, (_, i) => [n[2 * i]!, n[2 * i + 1]!] as [number, number]);
    }
    out.push({ granule, from: new Date(from).toISOString(), to: new Date(to).toISOString(), footprint, dayNight: typeof e.day_night_flag === 'string' ? e.day_night_flag : null });
  }
  return out.sort((a, b) => a.from.localeCompare(b.from));
}

// The catalogue's own example: NOAA-20's passes over Shahid Rajaee port on 26 April 2025.
const EXAMPLE = passesUrl(VIIRS_FIRE_COLLECTIONS['NOAA-20'].archive, 27.12, 56.07, new Date('2025-04-25T00:00:00Z'), new Date('2025-04-27T00:00:00Z'));

export const viirsPasses = defineSource<ViirsPass>({
  manifest: {
    id: 'viirs-passes',
    name: 'Thermal satellite passes over a place',
    provider: 'NASA, Common Metadata Repository (CMR)',
    homepage: 'https://cmr.earthdata.nasa.gov/search/',
    description:
      'When NOAA-20 and NOAA-21 passed over a place: the VIIRS active-fire granules whose footprint holds it, with their six minutes of scanning. What lets the app say a satellite passed and saw no fire, which FIRMS alone cannot.',
    domains: ['geo'],
    evidenceKind: 'imagery',
    milestone: 'M8',
    status: 'live',
    hosts: [CMR_HOST],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 86_400, fetchEverySeconds: 7 * 86_400, staleAfterSeconds: 30 * 86_400 },
    licence: {
      name: 'NASA open data (catalogue records)',
      url: 'https://www.earthdata.nasa.gov/engage/open-data-services-software-policies/data-use-guidance',
      attribution: 'Granule records from NASA’s Common Metadata Repository; VIIRS active fire products from NASA LANCE and the LAADS DAAC.',
      redistribution: 'bundled',
    },
    storageClass: 'reference',
    defaults: { order: 'By granule start, oldest first (sort_key=start_date).', pagination: `Pages of up to ${PAGE} granules, by page number.` },
    traps: [
      'FIRMS lists hotspots, not passes: a pass that saw no fire leaves no row in it. The passes come from the fire product’s own granules.',
      'A granule is six minutes of scanning, about 3,000 km along the track; the time a place was seen lies within it. FIRMS’s acquisition time is when the hotspot’s pixel was scanned, to the minute, within its granule (0850 in the granule of 08:48 to 08:54).',
      'The yearly FIRMS files hold the standard processing (collection 2, VJ114IMG version 002); the last few days are near-real-time (VJ114IMG_NRT). Each is asked in its own collection.',
      'A footprint near the poles or across the date line is listed as several rings or as a bounding box; only the first ring is kept, for display. Whether the granule holds the place is the catalogue’s own answer.',
    ],
    lookup: {
      learns: 'Which place, to about 10 metres, and which days you ask about, from this computer’s internet address: NASA runs the catalogue. It is never asked about a person, address or network.',
    },
  },
  hostPolicies: { [CMR_HOST]: { minIntervalMs: 1_000, maxPerHour: 300 } },
  endpoints: [
    {
      name: 'passes',
      description: 'NOAA-20’s passes over one place in one window. Captured for tests: Shahid Rajaee port, 25 and 26 April 2025.',
      url: EXAMPLE,
      format: 'json',
      sample: 'passes-shahid-rajaee-20250425.json',
      captureOnly: true,
    },
  ],
  parse(_endpoint, body) {
    const records = parsePasses(JSON.parse(new TextDecoder().decode(body)));
    const newest = records.at(-1)?.to ?? null;
    return { records, rejected: [], dataTime: newest, newest };
  },
});
