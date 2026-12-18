/**
 * Germany's gamma dose-rate network, run by the Federal Office for
 * Radiation Protection (BfS): about 1,700 probes a metre above ground, one
 * per 20 km square and closer round nuclear sites, each giving the dose rate
 * every hour in microsieverts per hour (µSv/h).
 *
 * Two endpoints: the stations with their newest hour, as received; and each
 * UTC day's hourly readings, read as a CSV in one request and kept as
 * Tesserae's reformatting of it (every value as given, with the size and
 * SHA-256 of what was received).
 *
 * Only BfS's own stations are read. The same layer carries EURDEP's European
 * exchange, whose notice forbids any other use without each provider's
 * written agreement, and German state networks that give no licence: the
 * request asks for BfS's rows alone, so nothing else is received.
 */
import { createHash } from 'node:crypto';
import { defineSource } from '../framework/define';
import { csvRows, text } from '../formats';

export const BFS_WFS = 'https://www.imis.bfs.de/ogc/opendata/ows';

/** A BfS station's ID: DEZ and four digits. */
const STATION_ID = /^DEZ\d{4}$/;

/** Natural readings in Germany are 0.05 to 0.25 µSv/h; a probe reads up to about 10 Sv/h. Beyond this a value is not a reading. */
const MAX_READING = 10_000;

/** One station, as the newest-hour layer gives it. */
export interface OdlStation {
  id: string;
  /** BfS's 9-digit station key, used by ODL-Info's station page and the per-station series. */
  kenn: string;
  name: string;
  postcode: string | null;
  /** Rounded by BfS to 0.01° (about 1 km) to protect the owners of the land. */
  lat: number;
  lon: number;
  heightM: number | null;
  /** 1 in operation, 2 defective, 3 in test, as BfS says. */
  status: number;
  statusText: string;
  /** The newest hour, when the station gave one: its end (UTC), the dose rate, and BfS's split of it into cosmic and terrestrial parts. */
  end: string | null;
  value: number | null;
  cosmic: number | null;
  terrestrial: number | null;
}

/** One UTC day of every BfS station's hourly readings. */
export interface OdlDay {
  day: string;
  /** µSv/h by station ID: index 0 is the hour 00:00 to 01:00 UTC, 23 the hour ending at midnight. Null where BfS gave nothing. */
  stations: Record<string, (number | null)[]>;
  counts: {
    /** Rows read, the header aside. */
    rows: number;
    values: number;
    /** Hours of the day with at least one value. */
    hours: number;
    /** Rows left out: another network, an hour outside the day, an unreadable value, or a second value for the same hour. */
    otherNetwork: number;
    outsideDay: number;
    unreadable: number;
    repeated: number;
  };
  /** What was received, so anyone can ask BfS again and compare. */
  file: { url: string; bytes: number; sha256: string };
  /** Set when the day was limited to one place, for a replay: only the stations within `km` are kept, and `stations` and `values` are the whole day's. */
  region?: { lat: number; lon: number; km: number; stations: number; values: number };
}

export type OdlRecord = OdlStation | OdlDay;

function nextDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

function wfs(params: Record<string, string>): string {
  const q = new URLSearchParams({ service: 'WFS', version: '1.1.0', request: 'GetFeature', ...params });
  return `${BFS_WFS}?${q.toString()}`;
}

export const STATIONS_URL = wfs({ typeName: 'opendata:odlinfo_odl_1h_latest', outputFormat: 'application/json' });

/** The CSV of one UTC day: hours ending 01:00 to the next midnight, BfS's stations only. */
export function odlDayUrl(day: string): string {
  const filter =
    '<Filter xmlns="http://www.opengis.net/ogc"><And>' +
    `<PropertyIsBetween><PropertyName>end_measure</PropertyName><LowerBoundary><Literal>${day}T01:00:00Z</Literal></LowerBoundary><UpperBoundary><Literal>${nextDay(day)}T00:00:00Z</Literal></UpperBoundary></PropertyIsBetween>` +
    '<PropertyIsEqualTo><PropertyName>source</PropertyName><Literal>BfS</Literal></PropertyIsEqualTo>' +
    '</And></Filter>';
  return wfs({ typeName: 'opendata:odl_brutto_1h', outputFormat: 'csv', propertyName: 'id,end_measure,value', filter });
}

/** ODL-Info's page for one station, for a person to check a reading. */
export function odlStationPage(kenn: string): string {
  return `https://odlinfo.bfs.de/ODL/EN/topics/location-of-measuring-stations/map/_documents/Messstelle.html?id=${encodeURIComponent(kenn)}`;
}

/**
 * One day's CSV to the hourly readings by station. Times in the CSV carry
 * no "Z" but are UTC, as the filter that asked for them.
 */
export function reduceOdlCsv(day: string, csvText: string, file: OdlDay['file']): OdlDay {
  const rows = csvRows(csvText, ',');
  const head = rows[0] ?? [];
  const col = (name: string) => {
    const i = head.indexOf(name);
    if (i < 0) throw new Error(`BfS's CSV has no column "${name}"`);
    return i;
  };
  const cId = col('id');
  const cEnd = col('end_measure');
  const cValue = col('value');
  const cNet = head.indexOf('network_id');
  const from = Date.parse(`${day}T00:00:00Z`);
  const stations: Record<string, (number | null)[]> = {};
  const counts: OdlDay['counts'] = { rows: 0, values: 0, hours: 0, otherNetwork: 0, outsideDay: 0, unreadable: 0, repeated: 0 };
  const hours = new Set<number>();
  for (let r = 1; r < rows.length; r++) {
    const f = rows[r]!;
    if (f.length === 1 && f[0] === '') continue;
    counts.rows++;
    const id = f[cId] ?? '';
    if (!STATION_ID.test(id) || (cNet >= 0 && f[cNet] !== 'Z')) {
      counts.otherNetwork++;
      continue;
    }
    const endRaw = f[cEnd] ?? '';
    const end = Date.parse(/[zZ]|[+-]\d{2}:?\d{2}$/.test(endRaw) ? endRaw : `${endRaw}Z`);
    const h = (end - from) / 3_600_000 - 1;
    if (!Number.isInteger(h) || h < 0 || h > 23) {
      counts.outsideDay++;
      continue;
    }
    const raw = f[cValue] ?? '';
    const v = raw === '' ? NaN : Number(raw);
    if (!Number.isFinite(v) || v < 0 || v > MAX_READING) {
      counts.unreadable++;
      continue;
    }
    const s = (stations[id] ??= Array.from({ length: 24 }, () => null));
    if (s[h] !== null) {
      counts.repeated++;
      continue;
    }
    s[h] = v;
    counts.values++;
    hours.add(h);
  }
  counts.hours = hours.size;
  const sorted: Record<string, (number | null)[]> = {};
  for (const id of Object.keys(stations).sort()) sorted[id] = stations[id]!;
  return { day, stations: sorted, counts, file };
}

/** A day's reformatting must add up before it is stored or used. */
export function checkOdlDay(d: OdlDay): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.day ?? '')) throw new Error('no day in the readings');
  if (!d.file || !/^[0-9a-f]{64}$/.test(d.file.sha256) || !(d.file.bytes > 0)) throw new Error('the readings do not say what they were made from');
  if (!d.stations || typeof d.stations !== 'object') throw new Error('not a day of readings');
  let values = 0;
  const hours = new Set<number>();
  for (const [id, s] of Object.entries(d.stations)) {
    if (!STATION_ID.test(id)) throw new Error(`not a BfS station: ${id}`);
    if (!Array.isArray(s) || s.length !== 24) throw new Error(`station ${id} does not hold 24 hours`);
    s.forEach((v, h) => {
      if (v === null) return;
      if (typeof v !== 'number' || !(v >= 0) || v > MAX_READING) throw new Error(`station ${id} has an impossible reading: ${String(v)}`);
      values++;
      hours.add(h);
    });
  }
  if (values !== d.counts?.values || hours.size !== d.counts.hours) throw new Error('the counts do not match the readings');
}

const R_EARTH = 6_371.0088;
function kmBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** A day limited to the stations within `km` of a place, for a replay. The whole day's counts of stations and values are kept. */
export function odlDayNear(d: OdlDay, stations: readonly OdlStation[], place: { lat: number; lon: number; km: number }): OdlDay {
  const near = new Set(stations.filter((s) => kmBetween(place, s) <= place.km).map((s) => s.id));
  const kept: Record<string, (number | null)[]> = {};
  let values = 0;
  const hours = new Set<number>();
  for (const [id, s] of Object.entries(d.stations)) {
    if (!near.has(id)) continue;
    kept[id] = s;
    s.forEach((v, h) => {
      if (v === null) return;
      values++;
      hours.add(h);
    });
  }
  return { ...d, stations: kept, counts: { ...d.counts, values, hours: hours.size }, region: { lat: place.lat, lon: place.lon, km: place.km, stations: Object.keys(d.stations).length, values: d.counts.values } };
}

/** The end of the newest hour with any reading, as an ISO time. */
export function newestOdlHour(d: OdlDay): string | null {
  let last = -1;
  for (const s of Object.values(d.stations)) for (let h = 23; h > last; h--) if (s[h] !== null) last = h;
  return last < 0 ? null : new Date(Date.parse(`${d.day}T00:00:00Z`) + (last + 1) * 3_600_000).toISOString();
}

interface StationFeature {
  geometry?: { type?: string; coordinates?: unknown[] } | null;
  properties?: Record<string, unknown> | null;
}

const numOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const strOrNull = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null);

function station(f: StationFeature): OdlStation | string {
  const p = f.properties ?? {};
  const id = String(p.id ?? '');
  if (!STATION_ID.test(id)) return `not a BfS station: ${id}`;
  const c = f.geometry?.coordinates ?? [];
  const lon = Number(c[0]);
  const lat = Number(c[1]);
  // Germany and its borders. Six defective stations were placed at (3007.11, 589.28) in December 2026.
  if (!(lat >= 47 && lat <= 55.2 && lon >= 5.5 && lon <= 15.5)) return `${id} is placed outside Germany (${c.join(', ')})`;
  const kenn = String(p.kenn ?? '');
  if (!/^\d{9}$/.test(kenn)) return `${id} has no station key`;
  const end = strOrNull(p.end_measure);
  const value = numOrNull(p.value);
  if (value !== null && (value < 0 || value > MAX_READING)) return `${id} has an impossible reading: ${value}`;
  if ((end === null) !== (value === null) || (end !== null && Number.isNaN(Date.parse(end)))) return `${id} gives a reading without a time, or a time without a reading`;
  return {
    id,
    kenn,
    name: String(p.name ?? id),
    postcode: strOrNull(p.plz),
    lat,
    lon,
    heightM: numOrNull(p.height_above_sea),
    status: Number(p.site_status),
    statusText: String(p.site_status_text ?? ''),
    end: end === null ? null : new Date(Date.parse(end)).toISOString(),
    value,
    cosmic: numOrNull(p.value_cosmic),
    terrestrial: numOrNull(p.value_terrestrial),
  };
}

/** The UTC days a live fetch reads: today, and yesterday too in the first six hours, so a day's last hours are not missed. */
export function liveOdlDays(now: Date): string[] {
  const today = now.toISOString().slice(0, 10);
  const earlier = new Date(now.getTime() - 6 * 3_600_000).toISOString().slice(0, 10);
  return earlier === today ? [today] : [earlier, today];
}

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

export const bfsOdl = defineSource<OdlRecord>({
  manifest: {
    id: 'bfs-odl',
    name: 'Radiation dose rate in Germany (BfS)',
    provider: 'Bundesamt für Strahlenschutz (BfS), ODL measuring network',
    homepage: 'https://odlinfo.bfs.de/',
    description:
      'The gamma dose rate a metre above ground at about 1,700 stations across Germany, every hour, from the Federal Office for Radiation Protection. Readings are of the air at the station: natural levels are 0.05 to 0.25 µSv/h, and rain or snow raises them for a few hours. Only BfS’s own stations are read.',
    domains: ['geo'],
    evidenceKind: 'signatures',
    milestone: 'M8',
    status: 'live',
    hosts: ['www.imis.bfs.de'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 3_600, fetchEverySeconds: 3_600, staleAfterSeconds: 4 * 3_600 },
    licence: {
      name: 'Datenlizenz Deutschland – Namensnennung – Version 2.0',
      url: 'https://www.govdata.de/dl-de/by-2-0',
      attribution: '© Bundesamt für Strahlenschutz (BfS), dl-de/by-2-0',
      redistribution: 'bundled',
      note: 'BfS’s own stations only. EURDEP’s data, served by the same layer, may not be used for any other purpose without each provider’s written agreement, and is never asked for.',
    },
    storageClass: 'stream',
    defaults: {
      order: 'Stations in no stated order; a day’s rows by station, then by time.',
      pagination: 'None: one request returns every station, or every row of the hours asked for.',
    },
    traps: [
      'The bare address imis.bfs.de, which some BfS pages still give, answers 404 to every request: use www.imis.bfs.de.',
      'The hourly layer (odl_brutto_1h) also serves EURDEP’s European exchange, German state networks and BfS’s stations abroad. Ask with source = BfS: EURDEP’s terms forbid any other use without each provider’s written agreement.',
      'Asked without a time filter, the hourly layer takes minutes and times out. One day with a filter is 3.1 MB of CSV (0.28 MB compressed) in 2 to 3 seconds.',
      'Times in the CSV carry no “Z”; they are UTC.',
      'A reading arrives about 35 minutes after its hour ends, and “validated” is 1 even for that newest hour.',
      'Rain and snow wash radon’s decay products to the ground: a station can read up to about three times its usual level for a few hours. BfS’s own pre-alarm is “usually caused by precipitation”.',
      'Places are rounded to 0.01° (about 1 km) by BfS. In December 2026 six defective stations were placed at an impossible (3007.11, 589.28).',
      'BfS changed how readings are computed on 1 July 2025: levels rose slightly, so a usual level is never taken across that day.',
      'The per-station rain layer (odlinfo_timeseries_precipitation_15min) is served but empty for every station.',
    ],
  },
  hostPolicies: { 'www.imis.bfs.de': { minIntervalMs: 1_000, maxPerHour: 60 } },
  endpoints: [
    {
      name: 'stations',
      description: 'Every station: place, height, status, and its newest hourly reading, as received.',
      url: STATIONS_URL,
      format: 'json',
      sample: 'stations.json',
      mayBeEmpty: false,
      minRecords: 1_200,
      newestWithinSeconds: 4 * 3_600,
    },
    {
      name: 'day',
      description: 'Each station’s hourly readings for the UTC day so far (and the day before, in the first six hours), BfS’s stations only.',
      url: wfs({ typeName: 'opendata:odl_brutto_1h', outputFormat: 'csv' }),
      format: 'json',
      sample: 'day.json',
      mayBeEmpty: false,
      newestWithinSeconds: 4 * 3_600,
      // The 7 days a usual level is taken over, the day judged, and a margin.
      byDay: { keepDays: 10, size: (r) => (r as OdlDay).counts.values },
      async assemble(ctx) {
        const days = ctx.pastDay !== undefined ? [ctx.pastDay] : liveOdlDays(ctx.now);
        const out: OdlDay[] = [];
        for (const day of days) {
          const url = odlDayUrl(day);
          const body = await ctx.fetchBytes(url);
          const d = reduceOdlCsv(day, text(body), { url, bytes: body.length, sha256: sha256(body) });
          checkOdlDay(d);
          if (d.counts.values > 0) out.push(d);
        }
        if (!out.length) throw new Error(`BfS gave no readings for ${days.join(' or ')}`);
        return {
          body: new TextEncoder().encode(JSON.stringify({ days: out })),
          contentType: 'application/json',
          url: out[out.length - 1]!.file.url,
          notes: `Reformatted by Tesserae from BfS’s CSV: ${out.map((d) => `${d.day}, ${d.counts.values.toLocaleString('en-GB')} readings from ${Object.keys(d.stations).length.toLocaleString('en-GB')} stations over ${d.counts.hours} hours (${(d.file.bytes / 1e6).toFixed(1)} MB received)`).join('; ')}. Feature IDs are left out; every value is as given.`,
        };
      },
    },
  ],
  parse(endpoint, body) {
    if (endpoint === 'stations') {
      const doc = JSON.parse(text(body)) as { features?: StationFeature[]; timeStamp?: string };
      if (!Array.isArray(doc.features)) throw new Error('not BfS’s station layer');
      const records: OdlStation[] = [];
      const rejected: { index: number; reason: string }[] = [];
      doc.features.forEach((f, index) => {
        const s = station(f);
        if (typeof s === 'string') rejected.push({ index, reason: s });
        else records.push(s);
      });
      const newest = records.reduce<string | null>((a, s) => (s.end && (!a || s.end > a) ? s.end : a), null);
      return { records, rejected, dataTime: newest, newest, sourceTotal: doc.features.length };
    }
    if (endpoint === 'day') {
      const doc = JSON.parse(text(body)) as { days?: OdlDay[] };
      if (!Array.isArray(doc.days) || !doc.days.length) throw new Error('no days of readings');
      for (const d of doc.days) checkOdlDay(d);
      const newest = doc.days.map(newestOdlHour).reduce<string | null>((a, t) => (t && (!a || t > a) ? t : a), null);
      return { records: doc.days, rejected: [], dataTime: newest, newest };
    }
    throw new Error(`bfs-odl has no endpoint ${endpoint}`);
  },
});
