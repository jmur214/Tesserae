/**
 * adsb.lol's live API, sampled in areas you choose, for recent GNSS
 * interference: the daily archive is a day behind, this is minutes.
 *
 * One request returns the aircraft in a circle at that moment, with the
 * accuracy each last reported. Judging "good, then poor" needs a history,
 * so a sampling run takes a few snapshots of each area, minutes apart, and
 * applies the archive's rule inside the run: an aircraft counts as affected
 * where it reported poor accuracy after reporting good accuracy in an
 * earlier snapshot. One that was poor with no good report before it is
 * counted apart, as not judged: some fleets report poor accuracy all day,
 * and an aircraft already inside a jammed area when the run began looks
 * the same.
 *
 * readsb, the decoder adsb.lol runs, marks an aircraft whose GNSS it saw
 * work and then fail (accuracy NACp 2 or worse within minutes of NACp 4 or
 * better) with `gpsOkBefore`, for 15 minutes. That is readsb's statement,
 * on a coarser test than Tesserae's, and is counted apart too.
 *
 * Aircraft addresses are held only in memory during a run: what is stored
 * is counts per cell and per area, and the places where readsb says GNSS
 * was last good, to 0.1°. Receive-only data from volunteers' receivers.
 */
import { latLngToCell } from 'h3-js';
import { defineSource } from '../framework/define';
import { EgressError } from '../framework/egress';
import type { GnssArea } from '../framework/types';
import { text } from '../formats';
import { INTERFERENCE_RULE } from './adsb-history';

/** Hot spots in the daily archive, used until you choose your own. */
export const DEFAULT_GNSS_AREAS: readonly GnssArea[] = [
  { name: 'Baltic, around Kaliningrad', lat: 55, lon: 20.5, radiusNm: 250 },
  { name: 'Black Sea', lat: 44, lon: 34, radiusNm: 250 },
  { name: 'Eastern Mediterranean', lat: 34, lon: 34, radiusNm: 250 },
  { name: 'The Gulf', lat: 26, lon: 52, radiusNm: 250 },
];

/** Tesserae's rule for a sampling run, versioned so a stored run says which rule made it. */
export const SAMPLING_RULE = {
  version: 1,
  /** As the daily archive's cells, so the two can be compared cell for cell. */
  resolution: INTERFERENCE_RULE.resolution,
  goodFromNacp: INTERFERENCE_RULE.goodFromNacp,
  poorUpToNacp: INTERFERENCE_RULE.poorUpToNacp,
  positionTypes: INTERFERENCE_RULE.positionTypes,
  snapshots: 4,
  intervalSeconds: 120,
  /** A position older than this when the snapshot was taken is not used. */
  maxPositionAgeSeconds: 60,
  maxAreas: 4,
  minRadiusNm: 10,
  maxRadiusNm: 250,
} as const;

/** The API's own daily allowance without a key, as its response headers state it. */
export const ADSB_LIVE_DAILY_REQUESTS = 500;

/**
 * A run every two hours: four areas then cost 192 requests a day, under half
 * the allowance, which every program on the same address shares.
 */
export const RUN_EVERY_SECONDS = 7_200;

/** A dropped request is asked once more after this long, at most this many times a run. */
const RETRY_AFTER_MS = 5_000;
const RETRIES_PER_RUN = 4;

export interface AreaRun {
  name: string;
  lat: number;
  lon: number;
  radiusNm: number;
  /** When each snapshot was taken, by the API's own clock, and how many rows it held. */
  snapshots: { at: string; rows: number }[];
  /** Snapshots asked for and not received: the connection dropped or timed out. */
  missed: number;
  /** Aircraft with an accuracy report used, at any snapshot. */
  aircraft: number;
  /** Reported poor accuracy after a good report in an earlier snapshot. */
  affected: number;
  /** Reported poor accuracy with no good report before it in the run. */
  unjudged: number;
  /** Marked by readsb as having lost GNSS in the last 15 minutes. */
  readsbLost: number;
  /** Where readsb says each of those last had good GNSS, to 0.1°. */
  readsbLastGood: [number, number][];
}

export interface SampledRun {
  rule: typeof SAMPLING_RULE;
  started: string;
  ended: string;
  areas: AreaRun[];
  /** [H3 cell, aircraft, affected, not judged, marked lost by readsb], over all areas, each aircraft once per cell. */
  cells: [string, number, number, number, number][];
  counts: {
    rows: number;
    used: number;
    excluded: { multilateration: number; relayed: number; radar: number; other: number; ground: number; stale: number; noNacp: number };
  };
  /** Requests made, including those that got no answer. */
  requests: number;
}

/** One API response: the fields read. */
export interface LiveSnapshot {
  now: number;
  ac: LiveAircraft[];
}

export interface LiveAircraft {
  hex: string;
  type?: string;
  alt_baro?: number | 'ground';
  lat?: number;
  lon?: number;
  nac_p?: number;
  seen_pos?: number;
  gpsOkBefore?: number;
  gpsOkLat?: number;
  gpsOkLon?: number;
}

const OWN = new Set<string>(SAMPLING_RULE.positionTypes);
const round1 = (v: number) => Math.round(v * 10) / 10;

type Excluded = SampledRun['counts']['excluded'];

/** Why a row is not used, or null when it is. */
function exclusion(a: LiveAircraft): keyof Excluded | null {
  const t = a.type ?? '';
  if (!OWN.has(t)) return t === 'mlat' ? 'multilateration' : t.startsWith('adsr') ? 'relayed' : t.startsWith('tisb') ? 'radar' : 'other';
  if (a.alt_baro === 'ground') return 'ground';
  if (typeof a.lat !== 'number' || typeof a.lon !== 'number' || typeof a.seen_pos !== 'number' || a.seen_pos > SAMPLING_RULE.maxPositionAgeSeconds) return 'stale';
  if (typeof a.nac_p !== 'number') return 'noNacp';
  return null;
}

/**
 * Reduce a run's snapshots, `byArea[i][k]` being area i's k-th snapshot,
 * to counts per cell and per area. Pure: the capture and the tests share it.
 */
export function reduceRun(areas: readonly GnssArea[], byArea: LiveSnapshot[][], missed: readonly number[] = []): SampledRun {
  const excluded: Excluded = { multilateration: 0, relayed: 0, radar: 0, other: 0, ground: 0, stale: 0, noNacp: 0 };
  let rows = 0;
  let used = 0;
  const cells = new Map<string, { aircraft: Set<string>; affected: Set<string>; poor: Set<string>; lost: Set<string> }>();
  const cellOf = (h: string) => {
    let c = cells.get(h);
    if (!c) cells.set(h, (c = { aircraft: new Set(), affected: new Set(), poor: new Set(), lost: new Set() }));
    return c;
  };
  // The time of a report: the snapshot's time less the position's age.
  type Report = { t: number; nacp: number; cell: string };
  const reports = new Map<string, Report[]>();
  const runs: AreaRun[] = [];
  const times: number[] = [];
  areas.forEach((area, i) => {
    const snaps = byArea[i] ?? [];
    const seen = new Map<string, Report[]>();
    const lost = new Map<string, [number, number] | null>();
    for (const s of snaps) {
      times.push(s.now);
      for (const a of s.ac) {
        rows++;
        if (a.gpsOkBefore !== undefined && OWN.has(a.type ?? '')) {
          const at = typeof a.gpsOkLat === 'number' && typeof a.gpsOkLon === 'number' && (a.gpsOkLat || a.gpsOkLon) ? ([round1(a.gpsOkLat), round1(a.gpsOkLon)] as [number, number]) : null;
          if (!lost.has(a.hex) || (at && !lost.get(a.hex))) lost.set(a.hex, at);
          if (typeof a.lat === 'number' && typeof a.lon === 'number') cellOf(latLngToCell(a.lat, a.lon, SAMPLING_RULE.resolution)).lost.add(a.hex);
        }
        const why = exclusion(a);
        if (why) {
          excluded[why]++;
          continue;
        }
        used++;
        const r: Report = { t: s.now - a.seen_pos! * 1000, nacp: a.nac_p!, cell: latLngToCell(a.lat!, a.lon!, SAMPLING_RULE.resolution) };
        for (const m of [seen, reports]) {
          const list = m.get(a.hex) ?? [];
          list.push(r);
          m.set(a.hex, list);
        }
      }
    }
    // Per area, from its own snapshots.
    let affected = 0;
    let unjudged = 0;
    for (const list of seen.values()) {
      list.sort((x, y) => x.t - y.t);
      let good = false;
      let hit = false;
      let open = false;
      for (const r of list) {
        if (r.nacp <= SAMPLING_RULE.poorUpToNacp) {
          if (good) hit = true;
          else open = true;
        }
        if (r.nacp >= SAMPLING_RULE.goodFromNacp) good = true;
      }
      if (hit) affected++;
      else if (open) unjudged++;
    }
    runs.push({
      name: area.name,
      lat: area.lat,
      lon: area.lon,
      radiusNm: area.radiusNm,
      snapshots: snaps.map((s) => ({ at: new Date(s.now).toISOString(), rows: s.ac.length })),
      missed: missed[i] ?? 0,
      aircraft: seen.size,
      affected,
      unjudged,
      readsbLost: lost.size,
      readsbLastGood: [...lost.values()].filter((x): x is [number, number] => !!x).sort((a, b) => a[0] - b[0] || a[1] - b[1]),
    });
  });
  // Per cell, over all areas: an aircraft in two overlapping areas is the same aircraft.
  for (const [hex, list] of reports) {
    const seenAt = new Map<number, Report>();
    for (const r of list) seenAt.set(r.t, r);
    const ordered = [...seenAt.values()].sort((x, y) => x.t - y.t);
    let goodSince: number | null = null;
    for (const r of ordered) {
      const c = cellOf(r.cell);
      c.aircraft.add(hex);
      if (r.nacp <= SAMPLING_RULE.poorUpToNacp) (goodSince !== null && goodSince < r.t ? c.affected : c.poor).add(hex);
      if (r.nacp >= SAMPLING_RULE.goodFromNacp && goodSince === null) goodSince = r.t;
    }
  }
  const out: SampledRun['cells'] = [...cells]
    .filter(([, c]) => c.aircraft.size > 0)
    .map(([h, c]) => [h, c.aircraft.size, c.affected.size, [...c.poor].filter((x) => !c.affected.has(x)).length, c.lost.size] as [string, number, number, number, number])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  times.sort((a, b) => a - b);
  return {
    rule: SAMPLING_RULE,
    started: new Date(times[0] ?? 0).toISOString(),
    ended: new Date(times.at(-1) ?? 0).toISOString(),
    areas: runs,
    cells: out,
    counts: { rows, used, excluded },
    requests: byArea.reduce((n, s) => n + s.length, 0) + missed.reduce((n, m) => n + m, 0),
  };
}

/**
 * Areas as you chose them, checked: a name, a centre, a radius the API
 * accepts, and no more areas than leave most of the daily allowance free.
 * Returns the reason when they cannot be used.
 */
export function checkGnssAreas(input: unknown): GnssArea[] | string {
  if (!Array.isArray(input)) return 'areas must be a list';
  if (input.length > SAMPLING_RULE.maxAreas) return `at most ${SAMPLING_RULE.maxAreas} areas: more would spend too much of the ${ADSB_LIVE_DAILY_REQUESTS} requests a day the API allows`;
  const out: GnssArea[] = [];
  for (const a of input as Record<string, unknown>[]) {
    const name = typeof a?.name === 'string' ? a.name.trim() : '';
    const { lat, lon, radiusNm } = a ?? {};
    if (!name || name.length > 60) return 'each area needs a name of up to 60 characters';
    if (typeof lat !== 'number' || !(Math.abs(lat) <= 85)) return `${name}: latitude must be a number from -85 to 85`;
    if (typeof lon !== 'number' || !(Math.abs(lon) <= 180)) return `${name}: longitude must be a number from -180 to 180`;
    if (typeof radiusNm !== 'number' || !(radiusNm >= SAMPLING_RULE.minRadiusNm && radiusNm <= SAMPLING_RULE.maxRadiusNm)) {
      return `${name}: the radius must be from ${SAMPLING_RULE.minRadiusNm} to ${SAMPLING_RULE.maxRadiusNm} nautical miles`;
    }
    if (out.some((o) => o.name.toLowerCase() === name.toLowerCase())) return `${name}: two areas have this name`;
    const area = { name, lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100, radiusNm: Math.round(radiusNm) };
    // Overlapping circles would fetch the same aircraft twice and count them twice.
    const over = out.find((o) => distanceNm(o, area) < o.radiusNm + area.radiusNm);
    if (over) return `${name} overlaps ${over.name}: move one or make it smaller, so no aircraft is counted twice`;
    out.push(area);
  }
  return out;
}

/** Great-circle distance between two centres, in nautical miles. */
function distanceNm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 2 * 3_440.065 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Requests a day for this many areas, not counting a dropped request asked again. */
export const requestsPerDay = (areas: number) => areas * SAMPLING_RULE.snapshots * Math.round(86_400 / RUN_EVERY_SECONDS);

/** The API's URL for a circle: nautical miles, at most 250. */
export const pointUrl = (a: GnssArea) => `https://api.adsb.lol/v2/point/${a.lat}/${a.lon}/${Math.min(SAMPLING_RULE.maxRadiusNm, a.radiusNm)}`;

function readSnapshot(body: string): LiveSnapshot {
  const j = JSON.parse(body) as { now?: unknown; ac?: unknown; msg?: unknown };
  if (typeof j.now !== 'number' || !Array.isArray(j.ac)) throw new Error(`not an aircraft list: ${String(j.msg ?? body.slice(0, 80))}`);
  return { now: j.now, ac: j.ac as LiveAircraft[] };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const adsbLive = defineSource<SampledRun>({
  manifest: {
    id: 'adsb-live',
    name: 'Aircraft navigation accuracy, sampled areas',
    provider: 'adsb.lol live API, sampled and reduced by Tesserae',
    homepage: 'https://api.adsb.lol/docs',
    description:
      'Recent GNSS interference in areas you choose: a few snapshots of the aircraft in each area, minutes apart, reduced by Tesserae to how many aircraft reported their position accuracy dropping from good to poor, per H3 cell. Minutes old where the daily archive is a day old, and a sample of minutes, not a day.',
    domains: ['geo', 'space'],
    evidenceKind: 'signals',
    milestone: 'M5',
    status: 'live',
    hosts: ['api.adsb.lol'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 60, fetchEverySeconds: RUN_EVERY_SECONDS, staleAfterSeconds: 3 * RUN_EVERY_SECONDS },
    licence: {
      name: 'ODbL 1.0 (adsb.lol’s data; Tesserae’s reduction is shared under the same licence)',
      url: 'https://opendatacommons.org/licenses/odbl/1-0/',
      attribution: 'Contains data from adsb.lol, made available under the Open Database License (ODbL 1.0).',
      redistribution: 'bundled',
    },
    storageClass: 'derived',
    defaults: {
      order: 'Aircraft in no stated order; Tesserae keeps counts per cell, by H3 index.',
      pagination: 'None: one request returns every aircraft in the circle, which is at most 250 nautical miles across its radius.',
    },
    traps: [
      'Without a key the API allows 500 requests a day, stated in its x-ratelimit headers; the allowance is per address, so anything else on the same connection spends it too. Tesserae samples every two hours and caps itself at 20 requests an hour.',
      'Requests are often dropped without an answer (6 of 16 in the first run captured). A dropped request is asked once more after 5 seconds, at most 4 times a run; a snapshot still missing is recorded as missed, and the run is kept.',
      'A burst of requests is refused with HTTP 429 even with most of the day’s allowance left (seen at 465 of 500 remaining, a few requests seconds apart): requests are spaced 5 seconds apart, and a 429 ends the run.',
      'Rows placed by multilateration (type mlat) report accuracy 0 and look exactly like jamming; rows relayed by ground stations (adsr_*) or from radar (tisb_*) carry accuracy that is not the aircraft’s own. All are left out.',
      'A row repeats the last position heard: seen_pos says how old it is, and positions over a minute old are left out.',
      'Altitude can be the string "ground".',
      'gpsOkBefore is marked experimental by readsb and may change. It is shown as readsb’s statement, apart from Tesserae’s count.',
      'A run is minutes long: an aircraft already inside a jammed area when it began has no good report to compare and is counted as not judged, so a run undercounts where jamming is widespread.',
    ],
  },
  // Spaced out: a burst is refused with HTTP 429 even with most of the day's allowance left.
  hostPolicies: { 'api.adsb.lol': { minIntervalMs: 5_000, maxPerHour: 20 } },
  endpoints: [
    {
      name: 'areas',
      description: 'A sampling run over the areas you chose: four snapshots of each, two minutes apart, reduced to counts per cell and per area.',
      url: pointUrl(DEFAULT_GNSS_AREAS[0]!),
      format: 'json',
      sample: 'areas.json',
      mayBeEmpty: true,
      newestWithinSeconds: 3_600,
      runsForSeconds: (SAMPLING_RULE.snapshots - 1) * SAMPLING_RULE.intervalSeconds,
      async assemble(ctx) {
        const areas = (ctx.interest.areas ?? DEFAULT_GNSS_AREAS).slice(0, SAMPLING_RULE.maxAreas);
        const byArea: LiveSnapshot[][] = areas.map(() => []);
        const missed = areas.map(() => 0);
        let lastDrop: Error | null = null;
        let retries = RETRIES_PER_RUN;
        for (let k = 0; k < SAMPLING_RULE.snapshots; k++) {
          const began = Date.now();
          for (let i = 0; i < areas.length; i++) {
            // A dropped connection loses one snapshot, not the run; any other failure stops it.
            for (let attempt = 0; ; attempt++) {
              try {
                byArea[i]!.push(readSnapshot(await ctx.fetchText(pointUrl(areas[i]!))));
                break;
              } catch (e) {
                if (!(e instanceof EgressError && e.code === 'network')) throw e;
                lastDrop = e;
                if (attempt === 0 && retries > 0) {
                  retries--;
                  await wait(RETRY_AFTER_MS);
                  continue;
                }
                missed[i]!++;
                break;
              }
            }
          }
          if (k < SAMPLING_RULE.snapshots - 1) await wait(Math.max(0, SAMPLING_RULE.intervalSeconds * 1000 - (Date.now() - began)));
        }
        if (areas.length && byArea.every((s) => s.length === 0)) throw lastDrop ?? new Error('no snapshot was received');
        const run = reduceRun(areas, byArea, missed);
        const lost = missed.reduce((n, m) => n + m, 0);
        return {
          body: new TextEncoder().encode(JSON.stringify(run)),
          contentType: 'application/json',
          url: 'https://api.adsb.lol/v2/point/',
          notes: `Computed by Tesserae (sampling rule ${SAMPLING_RULE.version}) from ${run.requests} requests over ${areas.length} ${areas.length === 1 ? 'area' : 'areas'}, ${run.started} to ${run.ended}${lost ? `; ${lost} got no answer` : ''}. Aircraft addresses were held in memory only.`,
        };
      },
    },
  ],
  parse(_endpoint, body) {
    const d = JSON.parse(text(body)) as SampledRun;
    if (d.rule?.version !== SAMPLING_RULE.version) throw new Error(`made by sampling rule ${String(d.rule?.version)}, this reader is rule ${SAMPLING_RULE.version}`);
    if (!Array.isArray(d.areas) || !Array.isArray(d.cells) || !d.counts) throw new Error('not a sampling run');
    for (const c of d.cells) {
      const ok = Array.isArray(c) && typeof c[0] === 'string' && c.slice(1).every((v) => Number.isInteger(v) && (v as number) >= 0) && c[1] >= 1 && c[2] + c[3] <= c[1];
      if (!ok) throw new Error(`a cell does not add up: ${JSON.stringify(c)}`);
    }
    for (const a of d.areas) {
      if (a.affected + a.unjudged > a.aircraft || !Array.isArray(a.snapshots) || !Number.isInteger(a.missed)) throw new Error(`an area does not add up: ${a.name}`);
      if (a.snapshots.length + a.missed > SAMPLING_RULE.snapshots) throw new Error(`${a.name}: more snapshots than a run takes`);
    }
    if (!d.areas.length) return { records: [d], rejected: [], dataTime: null, newest: null };
    return { records: [d], rejected: [], dataTime: d.ended, newest: d.ended };
  },
});
