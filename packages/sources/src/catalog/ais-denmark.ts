/**
 * The Danish Maritime Authority's AIS archive, one UTC day at a time,
 * reduced by Tesserae: where ships were heard, the merchant ships kept by
 * IMO number with an hourly track, and every stop of half an hour or more.
 *
 * A day is one zip of 500 to 650 MB (about 3 GB of text, 14 to 21 million
 * reports), published three days later. It is read as it arrives and only
 * the reduction is kept, with the archive's size and SHA-256, so anyone can
 * fetch the same file and check the result.
 *
 * Coverage is Denmark's shore stations: Danish waters and their approaches,
 * from the North Sea near 3° E to east of Bornholm near 16° E. Receive-only:
 * what ships broadcast, heard by the stations.
 */
import { createHash } from 'node:crypto';
import { cellToLatLng, latLngToCell } from 'h3-js';
import { defineSource } from '../framework/define';
import { LineSplitter, csvFields, readZipEntry } from '../framework/zipstream';
import { text } from '../formats';
import { SHIP_RULE, groupOfWords, keptByIdentity, knots, navOfWords, placed, type ShipGroup } from './ships';

export const DK_BUCKET = 'https://s3.eu-central-1.amazonaws.com/aisdata.ais.dk/';

/** Before this day the archive keeps days in a folder per year; from it, at the top. */
const TOP_FROM = '2025-02-27';

/** The columns the reduction reads, by the archive's own names. */
const COLUMNS = ['# Timestamp', 'Type of mobile', 'MMSI', 'Latitude', 'Longitude', 'Navigational status', 'SOG', 'IMO', 'Name', 'Ship type', 'Length', 'Destination'] as const;

/** A stop: a run of positions at under a knot, kept from half an hour. Times are seconds since 1970. */
export interface ShipStop {
  /** Set only for a ship kept by identity. */
  imo: string | null;
  group: ShipGroup;
  from: number;
  to: number;
  /** The mean of its positions: 5 decimals for a ship kept by identity, 2 (about 1 km) for any other. */
  lat: number;
  lon: number;
  /** The navigational status most often set during it. */
  nav: number | null;
}

/** A ship kept by identity, over the day. */
export interface DayShip {
  imo: string;
  /** As broadcast: labels, not identities. */
  mmsi: string;
  name: string | null;
  destination: string | null;
  group: ShipGroup;
  lengthM: number | null;
  /** Reports placed in the day. */
  reports: number;
  /** Seconds since 1970: first and last heard. */
  first: number;
  last: number;
  /** One position an hour, and the last: [seconds into the day, lat, lon (4 decimals, about 11 m), knots or null]. */
  track: [number, number, number, number | null][];
}

export interface ShipDay {
  day: string;
  rule: typeof SHIP_RULE;
  file: { url: string; bytes: number; sha256: string; lastModified: string | null; entry: string };
  counts: {
    /** Lines read, the header aside. */
    rows: number;
    /** Reports from class A transponders (merchant and larger ships) and class B (small craft). */
    classA: number;
    classB: number;
    /** Other reports: base stations, aids to navigation, search-and-rescue aircraft. */
    other: number;
    /** Reports with no position (91°, 181°) or none readable. */
    unplaced: number;
    /** Reports dated outside the day. */
    outsideDay: number;
    /** Ships heard with a position. */
    shipsA: number;
    shipsB: number;
    /** Class A ships kept by IMO number, and counted only. */
    kept: number;
    notKept: number;
  };
  /** H3 cells (resolution 4) where ships were heard: [cell, class A and B ships, ships kept]. */
  cells: [string, number, number][];
  /** 0.02° cells where some ship reported being moored: [round(lat / 0.02), round(lon / 0.02)]. */
  moored: [number, number][];
  /** Every stop of half an hour or more by a class A ship, in order of start. */
  stops: ShipStop[];
  ships: DayShip[];
  /** Set when the day was limited to one place, for a replay: what is kept lies within `km` of it, and the counts are the whole day's. */
  region?: { lat: number; lon: number; km: number };
}

interface Run {
  from: number;
  to: number;
  n: number;
  lat: number;
  lon: number;
  nav: Map<number, number>;
}

interface ShipState {
  classA: boolean;
  imo: string | null;
  name: string | null;
  destination: string | null;
  typeWords: string | null;
  lengthM: number | null;
  reports: number;
  first: number;
  last: number;
  /** The last minute a position was used: one a minute is enough. */
  minute: number;
  cells: Set<string>;
  run: Run | null;
  stops: Omit<ShipStop, 'imo' | 'group'>[];
  track: [number, number, number, number | null][];
  hour: number;
  lastPoint: [number, number, number, number | null] | null;
}

const round5 = (v: number) => Math.round(v * 1e5) / 1e5;
const round2 = (v: number) => Math.round(v * 100) / 100;
const round4 = (v: number) => Math.round(v * 1e4) / 1e4;

/**
 * Reduces one UTC day, report by report, in the archive's order (by time).
 * Feed it lines, header first; then ask for the result.
 */
export class ShipDayReducer {
  private readonly from: number;
  private readonly to: number;
  private col: Record<(typeof COLUMNS)[number], number> | null = null;
  private readonly ships = new Map<string, ShipState>();
  private readonly moored = new Set<string>();
  private readonly minuteCache = new Map<string, number>();
  readonly counts = { rows: 0, classA: 0, classB: 0, other: 0, unplaced: 0, outsideDay: 0 };

  constructor(readonly day: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error(`not a day: ${day}`);
    this.from = Date.parse(`${day}T00:00:00Z`) / 1000;
    this.to = this.from + 86_400;
  }

  /** "dd/mm/yyyy hh:mm:ss" to seconds since 1970, or null. */
  private time(s: string): number | null {
    const key = s.slice(0, 16);
    let m = this.minuteCache.get(key);
    if (m === undefined) {
      const r = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})$/.exec(key);
      if (!r) return null;
      m = Date.UTC(Number(r[3]), Number(r[2]) - 1, Number(r[1]), Number(r[4]), Number(r[5])) / 1000;
      this.minuteCache.set(key, m);
    }
    const sec = Number(s.slice(17, 19));
    return Number.isInteger(sec) ? m + sec : null;
  }

  add(line: string): void {
    if (!line) return;
    if (!this.col) {
      const head = csvFields(line).map((h) => h.trim());
      const col = {} as Record<(typeof COLUMNS)[number], number>;
      for (const c of COLUMNS) {
        const i = head.indexOf(c);
        if (i < 0) throw new Error(`the archive's header has no column "${c}"`);
        col[c] = i;
      }
      this.col = col;
      return;
    }
    const c = this.col;
    this.counts.rows++;
    const f = csvFields(line);
    const mobile = f[c['Type of mobile']];
    const isA = mobile === 'Class A';
    if (!isA && mobile !== 'Class B') {
      this.counts.other++;
      return;
    }
    if (isA) this.counts.classA++;
    else this.counts.classB++;
    const t = this.time(f[c['# Timestamp']] ?? '');
    if (t === null || t < this.from || t >= this.to) {
      this.counts.outsideDay++;
      return;
    }
    const lat = Number(f[c.Latitude]);
    const lon = Number(f[c.Longitude]);
    if (!placed(lat, lon)) {
      this.counts.unplaced++;
      return;
    }
    const mmsi = f[c.MMSI] ?? '';
    let s = this.ships.get(mmsi);
    if (!s) {
      s = { classA: isA, imo: null, name: null, destination: null, typeWords: null, lengthM: null, reports: 0, first: t, last: t, minute: -1, cells: new Set(), run: null, stops: [], track: [], hour: -1, lastPoint: null };
      this.ships.set(mmsi, s);
    }
    s.reports++;
    s.last = t;
    if (isA) {
      s.classA = true;
      const imo = f[c.IMO];
      if (!s.imo && imo && /^\d{7}$/.test(imo)) s.imo = imo;
      const name = f[c.Name]?.trim();
      if (!s.name && name) s.name = name.replace(/\s+/g, ' ');
      const dest = f[c.Destination]?.trim();
      if (dest && dest !== 'Unknown') s.destination = dest.replace(/\s+/g, ' ');
      const type = f[c['Ship type']]?.trim();
      if (type && type !== 'Undefined' && !s.typeWords) s.typeWords = type;
      const len = Number(f[c.Length]);
      if (s.lengthM === null && Number.isFinite(len) && len > 0) s.lengthM = len;
    }
    const minute = Math.floor(t / 60);
    if (minute === s.minute) return;
    s.minute = minute;
    s.cells.add(latLngToCell(lat, lon, SHIP_RULE.resolution));
    if (!isA) return;
    const sogText = f[c.SOG];
    const kn = sogText ? knots(Number(sogText)) : null;
    const nav = navOfWords(f[c['Navigational status']] ?? '');
    if (nav === 5) this.moored.add(`${Math.round(lat / SHIP_RULE.mooredCellDeg)},${Math.round(lon / SHIP_RULE.mooredCellDeg)}`);
    const point: [number, number, number, number | null] = [t - this.from, round4(lat), round4(lon), kn === null ? null : Math.round(kn * 10) / 10];
    const hour = Math.floor(t / SHIP_RULE.trackEverySeconds);
    if (hour !== s.hour) {
      s.track.push(point);
      s.hour = hour;
    }
    s.lastPoint = point;
    // A stop: under a knot, with no gap over half an hour.
    const slow = kn !== null && kn < SHIP_RULE.stop.maxKnots;
    if (slow && s.run && t - s.run.to <= SHIP_RULE.stop.maxGapSeconds) {
      const r = s.run;
      r.to = t;
      r.n++;
      r.lat += lat;
      r.lon += lon;
      if (nav !== null) r.nav.set(nav, (r.nav.get(nav) ?? 0) + 1);
    } else {
      this.flush(s);
      if (slow) s.run = { from: t, to: t, n: 1, lat, lon, nav: new Map(nav === null ? [] : [[nav, 1]]) };
    }
  }

  private flush(s: ShipState): void {
    const r = s.run;
    s.run = null;
    if (!r || r.n < 2 || r.to - r.from < SHIP_RULE.stopKeptFromSeconds) return;
    let nav: number | null = null;
    let most = 0;
    for (const [k, n] of r.nav) if (n > most || (n === most && nav !== null && k < nav)) [nav, most] = [k, n];
    s.stops.push({ from: r.from, to: r.to, lat: round5(r.lat / r.n), lon: round5(r.lon / r.n), nav });
  }

  result(file: ShipDay['file']): ShipDay {
    if (!this.col) throw new Error('the archive held no header');
    const cells = new Map<string, [number, number]>();
    const stops: ShipStop[] = [];
    const ships: DayShip[] = [];
    let shipsA = 0;
    let shipsB = 0;
    let kept = 0;
    let notKept = 0;
    for (const [mmsi, s] of this.ships) {
      this.flush(s);
      if (s.classA) shipsA++;
      else shipsB++;
      const group = s.classA ? groupOfWords(s.typeWords ?? '') : 'unknown';
      const keep = s.classA && keptByIdentity(s.imo, group);
      if (s.classA) {
        if (keep) kept++;
        else notKept++;
      }
      for (const cell of s.cells) {
        const n = cells.get(cell) ?? [0, 0];
        n[0]++;
        if (keep) n[1]++;
        cells.set(cell, n);
      }
      if (!s.classA) continue;
      // A ship not kept by identity keeps its stops only as a rough place: enough to tell where ships stop, not to follow one.
      for (const st of s.stops) stops.push(keep ? { imo: s.imo, group, ...st } : { imo: null, group, ...st, lat: round2(st.lat), lon: round2(st.lon) });
      if (!keep) continue;
      const track = [...s.track];
      if (s.lastPoint && track.at(-1)?.[0] !== s.lastPoint[0]) track.push(s.lastPoint);
      ships.push({ imo: s.imo!, mmsi, name: s.name, destination: s.destination, group, lengthM: s.lengthM, reports: s.reports, first: s.first, last: s.last, track });
    }
    stops.sort((a, b) => a.from - b.from || a.lat - b.lat || a.lon - b.lon);
    ships.sort((a, b) => (a.imo < b.imo ? -1 : a.imo > b.imo ? 1 : a.mmsi < b.mmsi ? -1 : 1));
    return {
      day: this.day,
      rule: SHIP_RULE,
      file,
      counts: { ...this.counts, shipsA, shipsB, kept, notKept },
      cells: [...cells.entries()].map(([k, [a, b]]): [string, number, number] => [k, a, b]).sort(([a], [b]) => (a < b ? -1 : 1)),
      moored: [...this.moored].map((k) => k.split(',').map(Number) as [number, number]).sort((a, b) => a[0] - b[0] || a[1] - b[1]),
      stops,
      ships,
    };
  }
}

/** A day's reduction must add up before it is stored or used. */
export function checkShipDay(d: ShipDay): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.day ?? '')) throw new Error('no day in the reduction');
  if (d.rule?.version !== SHIP_RULE.version) throw new Error(`made by ship rule ${String(d.rule?.version)}, this reader is rule ${SHIP_RULE.version}`);
  if (!d.file || !/^[0-9a-f]{64}$/.test(d.file.sha256) || !(d.file.bytes > 0)) throw new Error('the reduction does not say what it was made from');
  const from = Date.parse(`${d.day}T00:00:00Z`) / 1000;
  const inDay = (t: number) => Number.isInteger(t) && t >= from && t < from + 86_400;
  const intoDay = (t: number) => Number.isInteger(t) && t >= 0 && t < 86_400;
  if (!Array.isArray(d.cells) || !Array.isArray(d.stops) || !Array.isArray(d.ships) || !Array.isArray(d.moored)) throw new Error('not a reduction of the archive');
  if (d.region !== undefined && !(d.region.km > 0 && Math.abs(d.region.lat) <= 90 && Math.abs(d.region.lon) <= 180)) throw new Error('the reduction’s place does not add up');
  for (const c of d.cells) if (!Array.isArray(c) || typeof c[0] !== 'string' || !(c[1] >= 1) || !(c[2] >= 0) || c[2] > c[1]) throw new Error(`a cell does not add up: ${JSON.stringify(c)}`);
  const imos = new Set(d.ships.map((s) => s.imo));
  for (const s of d.stops) {
    if (!inDay(s.from) || !inDay(s.to) || s.to - s.from < SHIP_RULE.stopKeptFromSeconds || !placed(s.lat, s.lon)) throw new Error(`a stop does not add up: ${JSON.stringify(s)}`);
    if (s.imo !== null && !imos.has(s.imo)) throw new Error(`a stop names IMO ${s.imo}, which the day does not keep`);
    if (s.imo === null && (Math.round(s.lat * 100) / 100 !== s.lat || Math.round(s.lon * 100) / 100 !== s.lon)) throw new Error('a stop of a ship not kept by identity is placed more finely than 0.01°');
  }
  for (const s of d.ships) {
    if (!keptByIdentity(s.imo, s.group)) throw new Error(`a ship kept that should not be: IMO ${s.imo}, ${s.group}`);
    if (!inDay(s.first) || !inDay(s.last) || s.first > s.last || !s.track.length) throw new Error(`a ship's day does not add up: IMO ${s.imo}`);
    for (let i = 0; i < s.track.length; i++) {
      const p = s.track[i]!;
      if (!intoDay(p[0]) || !placed(p[1], p[2]) || (i > 0 && p[0] <= s.track[i - 1]![0])) throw new Error(`a track does not add up: IMO ${s.imo}`);
    }
  }
}

const R_EARTH = 6_371.0088;
function kmBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * A day limited to one place, for a replay: the cells whose centre lies
 * within `km`, the moored cells and stops within it, and the ships kept
 * that were heard or stopped within it, each with its whole hourly track.
 * The counts stay the whole day's.
 */
export function shipDayNear(d: ShipDay, place: { lat: number; lon: number; km: number }): ShipDay {
  const near = (lat: number, lon: number) => kmBetween(place, { lat, lon }) <= place.km;
  const D = SHIP_RULE.mooredCellDeg;
  const stops = d.stops.filter((s) => near(s.lat, s.lon));
  const stopped = new Set(stops.map((s) => s.imo).filter((x): x is string => !!x));
  return {
    ...d,
    cells: d.cells.filter(([c]) => {
      const [lat, lon] = cellToLatLng(c);
      return near(lat, lon);
    }),
    moored: d.moored.filter(([i, j]) => near(i * D, j * D)),
    stops,
    ships: d.ships.filter((s) => stopped.has(s.imo) || s.track.some((p) => near(p[1], p[2]))),
    region: { lat: place.lat, lon: place.lon, km: place.km },
  };
}

/** The key of a day's file: at the top of the bucket from 27 February 2025, in a folder per year before. */
export function dayKey(day: string): string {
  return day < TOP_FROM ? `${day.slice(0, 4)}/aisdk-${day}.zip` : `aisdk-${day}.zip`;
}

/** The newest day the bucket's listing names, from one or more listings (XML). */
export function newestListedDay(listings: string[]): { day: string; key: string; bytes: number } | null {
  let best: { day: string; key: string; bytes: number } | null = null;
  for (const xml of listings) {
    for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const key = /<Key>([^<]+)<\/Key>/.exec(m[1]!)?.[1] ?? '';
      const day = /^(?:\d{4}\/)?aisdk-(\d{4}-\d{2}-\d{2})\.zip$/.exec(key)?.[1];
      const bytes = Number(/<Size>(\d+)<\/Size>/.exec(m[1]!)?.[1]);
      if (day && bytes > 0 && (!best || day > best.day)) best = { day, key, bytes };
    }
  }
  return best;
}

const listing = (prefix: string) => `${DK_BUCKET}?list-type=2&prefix=${encodeURIComponent(prefix)}`;

export const aisDenmark = defineSource<ShipDay>({
  manifest: {
    id: 'ais-denmark',
    name: 'Ships in Danish waters, by day',
    provider: 'Danish Maritime Authority, AIS archive (aisdata.ais.dk), reduced by Tesserae',
    homepage: 'https://www.dma.dk/safety-at-sea/navigational-information/ais-data',
    description:
      'A whole UTC day of AIS reports from Denmark’s shore stations, reduced by Tesserae: where ships were heard, the merchant and state ships kept by IMO number with a position each hour, and every stop of half an hour or more. Coverage is Danish waters and their approaches, from the North Sea to east of Bornholm. Fishing vessels, pleasure craft, sailing vessels, small craft and ships with no valid IMO number are counted only.',
    domains: ['geo'],
    evidenceKind: 'signals',
    milestone: 'M8',
    status: 'live',
    hosts: ['s3.eu-central-1.amazonaws.com'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 86_400, fetchEverySeconds: 86_400, staleAfterSeconds: 5 * 86_400 },
    licence: {
      name: 'Danish Maritime Authority terms for AIS data (Danish re-use of public sector information act)',
      url: 'https://www.dma.dk/safety-at-sea/navigational-information/ais-data',
      attribution: 'Contains AIS data from the Danish Maritime Authority.',
      redistribution: 'bundled',
      note: 'The terms forbid combining the data with other data to identify people without the Danish Data Protection Agency’s permission, and give no guarantee of correctness. Tesserae keeps no ship by identity that is often privately owned.',
    },
    storageClass: 'derived',
    dataTimeIsDay: true,
    defaults: {
      order: 'Reports in order of time.',
      pagination: 'One zip per UTC day. Days before 27 February 2025 are in a folder per year; from then, at the top of the bucket.',
    },
    traps: [
      'A day is 500 to 650 MB zipped and about 3 GB of text (498 MB on 2 January 2025, 623 MB on 8 December 2026): it is read as it arrives and only the reduction is kept.',
      'A day is published about three days later (day D at about 00:17 UTC on D+3).',
      'Times are written dd/mm/yyyy hh:mm:ss, in UTC.',
      'A field that holds a comma (a name, a destination) is in double quotes; about one line in 300.',
      'Rows hold every kind of AIS station: base stations, aids to navigation and search-and-rescue aircraft are counted and left out.',
      'The type and IMO number are what the ship broadcasts: a ship can send a false IMO number, so a match on a sanctions list holds only as far as the broadcast does.',
      'Coverage ends about 16° E: a ship leaving eastwards past Bornholm, or into the North Sea, falls silent though it still broadcasts. A silence is the edge of coverage far more often than a ship switching off.',
      'The terms forbid combining the data to identify people: fishing vessels, pleasure craft, sailing vessels and class B transponders are never kept by identity.',
    ],
  },
  hostPolicies: { 's3.eu-central-1.amazonaws.com': { minIntervalMs: 1_000, maxPerHour: 60 } },
  endpoints: [
    {
      name: 'day',
      description: 'The newest day in the archive, reduced to where ships were heard, the merchant ships kept by IMO number, and every stop.',
      url: listing('aisdk-'),
      format: 'json',
      sample: 'day.json',
      mayBeEmpty: false,
      newestWithinSeconds: 5 * 86_400,
      runsForSeconds: 180,
      // The 7 days a stop is judged against, the day judged, and a margin.
      byDay: { keepDays: 15, size: (r) => (r as ShipDay).counts.rows },
      async assemble(ctx) {
        let pick: { day: string; key: string; bytes: number } | null;
        if (ctx.pastDay !== undefined) {
          const key = dayKey(ctx.pastDay);
          pick = newestListedDay([await ctx.fetchText(listing(key))]);
          if (!pick || pick.day !== ctx.pastDay) throw new Error(`The archive lists no file for ${ctx.pastDay}`);
        } else {
          const now = ctx.now;
          const months = [0, 1].map((back) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7));
          pick = newestListedDay(await Promise.all(months.map((m) => ctx.fetchText(listing(`aisdk-${m}`)))));
          if (!pick) throw new Error('The archive lists no day this month or last');
        }
        const url = `${DK_BUCKET}${pick.key}`;
        const s = await ctx.streamBytes(url);
        const hash = createHash('sha256');
        const reducer = new ShipDayReducer(pick.day);
        const lines = new LineSplitter((l) => reducer.add(l));
        const read = await readZipEntry(
          s.body,
          (piece) => lines.push(piece),
          (chunk) => hash.update(chunk),
        );
        lines.finish();
        if (read.bytes !== pick.bytes) throw new Error(`${url} gave ${read.bytes} bytes; the listing says ${pick.bytes}`);
        const day = reducer.result({ url, bytes: read.bytes, sha256: hash.digest('hex'), lastModified: s.lastModified, entry: read.name });
        checkShipDay(day);
        return {
          body: new TextEncoder().encode(JSON.stringify(day)),
          contentType: 'application/json',
          url,
          notes: `Computed by Tesserae (ship rule ${SHIP_RULE.version}) from ${pick.key}: ${(read.bytes / 1e6).toFixed(0)} MB, ${day.counts.rows.toLocaleString('en-GB')} reports, ${day.counts.kept.toLocaleString('en-GB')} ships kept by IMO number, ${day.stops.length.toLocaleString('en-GB')} stops.`,
        };
      },
    },
  ],
  parse(_endpoint, body) {
    const d = JSON.parse(text(body)) as ShipDay;
    checkShipDay(d);
    // A day of a few thousand reports is a broken or partial file, not a quiet sea.
    if (d.counts.rows < 1_000_000) throw new Error(`only ${d.counts.rows} reports: the file looks partial`);
    const t = `${d.day}T00:00:00.000Z`;
    return { records: [d], rejected: [], dataTime: t, newest: t };
  },
});
