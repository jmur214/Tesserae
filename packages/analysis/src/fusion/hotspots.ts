/**
 * Thermal hotspots held one record per UTC day, read for fusion: clusters of
 * hotspots on a day, and on which earlier days a place had hotspots. Days
 * are held as places of 0.01° (see HOTSPOT_REDUCTION); a day of the whole
 * world is 60,000 places, so each earlier day is kept in memory only as a
 * sorted list of place keys.
 */
import type { HotspotCell, HotspotDay } from '@tesserae/sources';
import type { DayRecord } from '../reader';
import { km, type Place } from './geo';

/** Grid units per degree: places are 0.01°. */
const G = 100;
const LON_SPAN = 36_001;
const keyOf = (lat: number, lon: number) => (lat + 9_000) * LON_SPAN + (lon + 18_000);
/** Kilometres per grid unit of latitude. */
const KM_PER_UNIT = 1.112;

const DAY = 86_400_000;
export const dayOf = (t: string | number) => new Date(typeof t === 'number' ? t : Date.parse(t)).toISOString().slice(0, 10);
export const addDay = (day: string, n: number) => dayOf(Date.parse(`${day}T00:00:00Z`) + n * DAY);
export const cellTime = (day: string, minute: number) => new Date(Date.parse(`${day}T00:00:00Z`) + minute * 60_000).toISOString();
export const cellPlace = (c: HotspotCell): Place => ({ lat: c[0] / G, lon: c[1] / G });

/** Sorted keys per day, kept across reads: a day changes only when a fetch holds more of it. */
const presenceCache = new Map<string, Int32Array>();
const PRESENCE_CACHE = 80;

function presenceOf(cells: HotspotCell[]): Int32Array {
  const keys = new Int32Array(cells.length);
  for (let i = 0; i < cells.length; i++) keys[i] = keyOf(cells[i]![0], cells[i]![1]);
  return keys.sort();
}

function lowerBound(a: Int32Array, v: number): number {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid]! < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export interface Cluster {
  day: string;
  cells: HotspotCell[];
  detections: number;
  /** Fire radiative power summed over the detections, in MW. */
  frpMw: number;
  /** The first and last acquisition, UTC. */
  first: string;
  last: string;
  /** Weighted by detections. */
  centre: Place;
  /** How far the furthest place lies from the centre. */
  spanKm: number;
}

/** Places touching each other (by side or corner) on one day, as clusters. */
export function clustersOf(d: HotspotDay, minDetections: number): Cluster[] {
  const byKey = new Map<number, HotspotCell>();
  for (const c of d.cells) byKey.set(keyOf(c[0], c[1]), c);
  const seen = new Set<number>();
  const out: Cluster[] = [];
  for (const [k0, c0] of byKey) {
    if (seen.has(k0)) continue;
    seen.add(k0);
    const cells: HotspotCell[] = [];
    const stack = [c0];
    while (stack.length) {
      const c = stack.pop()!;
      cells.push(c);
      for (let a = -1; a <= 1; a++) {
        for (let b = -1; b <= 1; b++) {
          const k = keyOf(c[0] + a, c[1] + b);
          const q = byKey.get(k);
          if (q && !seen.has(k)) {
            seen.add(k);
            stack.push(q);
          }
        }
      }
    }
    let detections = 0;
    let frp = 0;
    let lat = 0;
    let lon = 0;
    let first = Infinity;
    let last = -Infinity;
    for (const c of cells) {
      detections += c[2];
      frp += c[3];
      lat += c[0] * c[2];
      lon += c[1] * c[2];
      first = Math.min(first, c[4]);
      last = Math.max(last, c[5]);
    }
    if (detections < minDetections) continue;
    const centre = { lat: Math.round(lat / detections) / G, lon: Math.round(lon / detections) / G };
    cells.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    out.push({
      day: d.day,
      cells,
      detections,
      frpMw: frp / 10,
      first: cellTime(d.day, first),
      last: cellTime(d.day, last),
      centre,
      spanKm: Math.max(...cells.map((c) => km(centre, cellPlace(c)))),
    });
  }
  return out.sort((x, y) => y.detections - x.detections || x.centre.lat - y.centre.lat || x.centre.lon - y.centre.lon);
}

export class HotspotHistory {
  readonly days: string[];
  private readonly byDay: Map<string, DayRecord<HotspotDay>>;

  constructor(
    readonly sourceId: string,
    rows: DayRecord<HotspotDay>[],
  ) {
    this.byDay = new Map(rows.map((r) => [r.day, r]));
    this.days = rows.map((r) => r.day).sort();
  }

  has(day: string): boolean {
    return this.byDay.has(day);
  }

  record(day: string): HotspotDay | null {
    return this.byDay.get(day)?.record() ?? null;
  }

  private presence(day: string): Int32Array | null {
    const row = this.byDay.get(day);
    if (!row) return null;
    const key = `${this.sourceId}/${day}|${row.version}`;
    let p = presenceCache.get(key);
    if (!p) {
      p = presenceOf(row.record().cells);
      presenceCache.set(key, p);
      while (presenceCache.size > PRESENCE_CACHE) presenceCache.delete(presenceCache.keys().next().value!);
    }
    return p;
  }

  /** The days held in [from, to), as UTC days. */
  heldBetween(from: string, to: string): string[] {
    return this.days.filter((d) => d >= from && d < to);
  }

  /**
   * Which of the days held in [from, to) had a hotspot within `withinKm` of
   * any of the places given, measured between place centres.
   */
  daysNear(places: Place[], withinKm: number, from: string, to: string): { held: string[]; hit: string[] } {
    const pts = places.map((p) => ({ lat: Math.round(p.lat * G), lon: Math.round(p.lon * G), p }));
    const latMin = Math.min(...pts.map((p) => p.lat));
    const latMax = Math.max(...pts.map((p) => p.lat));
    const lonMin = Math.min(...pts.map((p) => p.lon));
    const lonMax = Math.max(...pts.map((p) => p.lon));
    const maxAbsLat = Math.min(89, Math.max(Math.abs(latMin), Math.abs(latMax)) / G + withinKm / 111);
    const dLat = Math.ceil(withinKm / KM_PER_UNIT) + 1;
    const dLon = Math.ceil(withinKm / (KM_PER_UNIT * Math.cos((maxAbsLat * Math.PI) / 180))) + 1;
    const held = this.heldBetween(from, to);
    const hit: string[] = [];
    for (const day of held) {
      const keys = this.presence(day)!;
      let found = false;
      for (let r = Math.max(-9_000, latMin - dLat); r <= Math.min(9_000, latMax + dLat) && !found; r++) {
        const hi = keyOf(r, Math.min(18_000, lonMax + dLon));
        for (let i = lowerBound(keys, keyOf(r, Math.max(-18_000, lonMin - dLon))); i < keys.length && keys[i]! <= hi; i++) {
          const lon = keys[i]! - (r + 9_000) * LON_SPAN - 18_000;
          const q = { lat: r / G, lon: lon / G };
          if (pts.some((p) => km(p.p, q) <= withinKm)) {
            found = true;
            break;
          }
        }
      }
      if (found) hit.push(day);
    }
    return { held, hit };
  }

  /** The places with hotspots within `withinKm` of a place, acquired in [from, to], with their days. */
  near(p: Place, withinKm: number, from: string, to: string): { day: string; cell: HotspotCell; time: string; distanceKm: number }[] {
    const out: { day: string; cell: HotspotCell; time: string; distanceKm: number }[] = [];
    for (const day of this.heldBetween(dayOf(from), addDay(dayOf(to), 1))) {
      const rec = this.record(day);
      if (!rec) continue;
      const dLat = withinKm / 111 + 0.01;
      for (const c of rec.cells) {
        if (Math.abs(c[0] / G - p.lat) > dLat) continue;
        const t0 = cellTime(day, c[4]);
        const t1 = cellTime(day, c[5]);
        if (t1 < from || t0 > to) continue;
        const d = km(p, cellPlace(c));
        if (d <= withinKm) out.push({ day, cell: c, time: t0 >= from ? t0 : from, distanceKm: d });
      }
    }
    return out.sort((x, y) => x.time.localeCompare(y.time) || x.distanceKm - y.distanceKm);
  }
}
