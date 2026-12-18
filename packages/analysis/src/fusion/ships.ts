/**
 * Ships in Danish waters held per UTC day, read for fusion: the stops of
 * two hours or more by merchant ships kept by IMO number, joined across
 * midnight, and judged against the days before. A stop is unusual only
 * where no ship reported being moored nearby and no ship, itself included,
 * stopped within a few kilometres on any of the days before: anchorages,
 * ports, waiting areas and a ferry's own berth are where ships stop every
 * day.
 *
 * Heard means heard by Denmark's shore stations. A ship out of their range
 * falls silent though it still broadcasts, so a silence says nothing here.
 */
import { SHIP_RULE, TRADE_GROUPS, type DayShip, type ShipDay, type ShipGroup, type ShipStop } from '@tesserae/sources';
import type { DayRecord } from '../reader';
import { km } from './geo';

/** The rule's thresholds, kept with the rule (see correlate.ts, which states them). */
export interface ShipStopRule {
  /** Under a knot for at least this long. */
  minSeconds: number;
  /** The days before the stop's first day that must be held, and that it is judged against. */
  daysBefore: number;
  /** A class A ship's stop of half an hour or more this near on any of the days before, the ship's own included: a usual place to stop. */
  usualKm: number;
  /** The ship's own earlier stop counts only when it ended at least this long before: a shorter break is the same wait, split by a drift or a gap in reception. */
  ownApartSeconds: number;
  /** Navigational statuses that say the ship is working, not waiting: restricted in its ability to manoeuvre. */
  working: number[];
}

export const SHIP_STOP: ShipStopRule = { minSeconds: 7_200, daysBefore: 7, usualKm: 3, ownApartSeconds: 21_600, working: [3] };

/** The rule examines stops that end on this many of the newest days held: a stop runs across midnight. */
export const SHIP_EXAMINE_DAYS = 2;

/** Two stops either side of midnight this near are one stop. */
const JOIN_KM = 3;

/** A stop of a ship kept by identity, joined across midnight: the parts it was joined from, and the UTC day it began on. */
export interface JoinedStop {
  stop: ShipStop & { imo: string };
  day: string;
  parts: (ShipStop & { imo: string })[];
}

/** One stop of a ship kept by identity, joined across midnight. Times are seconds since 1970. */
export interface StopAnchor {
  imo: string;
  ship: Omit<DayShip, 'track' | 'reports' | 'first' | 'last'>;
  group: ShipGroup;
  from: number;
  to: number;
  lat: number;
  lon: number;
  /** The navigational status most often set during it, from its longest part. */
  nav: number | null;
  /** The UTC day it began on, and the days before it was judged against. */
  day: string;
  daysBefore: string[];
  /** It lasts to the end of the newest day held: it may have gone on. */
  open: boolean;
  /** The nearest stop of half an hour or more on the days before, the ship's own included, within 50 km. */
  nearestBefore: { km: number; day: string } | null;
}

export interface StopScan {
  anchors: StopAnchor[];
  /** Stops of two hours or more by cargo ships, tankers and passenger ships kept by IMO number, ending on the days examined. */
  examined: number;
  /** Of those: where a ship reported being moored nearby, where a ship stopped on the days before, saying they were working, and not judged for want of the days before. */
  port: number;
  usual: number;
  working: number;
  unknown: number;
}

const DAY = 86_400;
const dayOf = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
const addDay = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY * 1000).toISOString().slice(0, 10);

/** A day held: the whole day's reduction, or a replay's, limited to one place. */
export type ShipDayRecord = DayRecord<ShipDay>;

interface DayView {
  day: string;
  rec: ShipDay;
  moored: Set<string>;
  ships: Map<string, DayShip>;
}

/** A day's view, kept by the record's version: the same days are read again on each request. */
const viewCache = new Map<string, DayView>();

function viewOf(r: ShipDayRecord): DayView | null {
  const k = `${r.day}:${r.version}`;
  const had = viewCache.get(k);
  if (had) return had;
  const rec = r.record();
  if (!rec || rec.rule?.version !== SHIP_RULE.version) return null;
  const view: DayView = { day: r.day, rec, moored: new Set(rec.moored.map(([i, j]) => `${i},${j}`)), ships: new Map(rec.ships.map((s) => [s.imo, s])) };
  if (viewCache.size > 64) viewCache.clear();
  viewCache.set(k, view);
  return view;
}

export class ShipHistory {
  readonly days: string[];
  private readonly views = new Map<string, DayView>();

  constructor(
    readonly sourceId: string,
    rows: ShipDayRecord[],
  ) {
    for (const r of rows) {
      const v = viewOf(r);
      if (v) this.views.set(r.day, v);
    }
    this.days = [...this.views.keys()].sort();
  }

  record(day: string): ShipDay | null {
    return this.views.get(day)?.rec ?? null;
  }

  /** Where the days were limited to one place, for a replay. */
  get region(): { lat: number; lon: number; km: number } | null {
    const r = this.views.get(this.days.at(-1) ?? '')?.rec.region;
    return r ? { lat: r.lat, lon: r.lon, km: r.km } : null;
  }

  /** Whether some ship reported being moored in the 0.02° cell of a place, or a cell touching it, on a day. */
  private mooredNear(day: string, lat: number, lon: number): boolean {
    const v = this.views.get(day);
    if (!v) return false;
    const D = SHIP_RULE.mooredCellDeg;
    const i = Math.round(lat / D);
    const j = Math.round(lon / D);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (v.moored.has(`${i + a},${j + b}`)) return true;
    return false;
  }

  /** The stops of ships kept by identity on the days held, joined across midnight. */
  joinedStops(): JoinedStop[] {
    const byShip = new Map<string, (ShipStop & { imo: string })[]>();
    for (const d of this.days) {
      for (const s of this.views.get(d)!.rec.stops) {
        if (!s.imo) continue;
        const list = byShip.get(s.imo);
        if (list) list.push(s as ShipStop & { imo: string });
        else byShip.set(s.imo, [s as ShipStop & { imo: string }]);
      }
    }
    const out: JoinedStop[] = [];
    for (const stops of byShip.values()) {
      stops.sort((a, b) => a.from - b.from);
      let cur: (typeof out)[number] | null = null;
      for (const s of stops) {
        const prev = cur?.stop;
        const midnight = Math.ceil((prev?.to ?? 0) / DAY) * DAY;
        if (cur && prev && s.from >= midnight && s.from - prev.to <= SHIP_RULE.stop.maxGapSeconds && km(prev, s) <= JOIN_KM) {
          const a = prev.to - prev.from;
          const b = s.to - s.from;
          const w = a + b || 1;
          cur.stop = { ...prev, to: s.to, lat: (prev.lat * a + s.lat * b) / w, lon: (prev.lon * a + s.lon * b) / w, nav: b > a ? s.nav : prev.nav };
          cur.parts.push(s);
          continue;
        }
        if (cur) out.push(cur);
        cur = { stop: { ...s }, day: dayOf(s.from), parts: [s] };
      }
      if (cur) out.push(cur);
    }
    return out;
  }

  /**
   * Where a stop lies, as the rule judges it, in its order: by a port; said
   * it was working; not judged for want of the days before; at a usual
   * place to stop; or elsewhere, where ships seldom stop.
   */
  verdict(j: JoinedStop, rule: ShipStopRule = SHIP_STOP): { verdict: 'port' | 'working' | 'unknown' | 'usual' | 'elsewhere'; before: string[]; nearest: StopAnchor['nearestBefore'] } {
    const { stop: s, day, parts } = j;
    const before = Array.from({ length: rule.daysBefore }, (_, k) => addDay(day, -rule.daysBefore + k));
    const spanned = [...new Set(parts.map((p) => dayOf(p.from)))];
    if ([day, ...spanned, ...before].some((d) => this.mooredNear(d, s.lat, s.lon))) return { verdict: 'port', before, nearest: null };
    if (s.nav !== null && rule.working.includes(s.nav)) return { verdict: 'working', before, nearest: null };
    if (before.some((d) => !this.views.has(d))) return { verdict: 'unknown', before, nearest: null };
    let nearest: StopAnchor['nearestBefore'] = null;
    for (const d of before) {
      for (const o of this.views.get(d)!.rec.stops) {
        if (o.imo === s.imo && s.from - o.to < rule.ownApartSeconds) continue;
        if (Math.abs(o.lat - s.lat) > 0.5 || Math.abs(o.lon - s.lon) > 1) continue;
        const dist = km(s, o);
        if (dist <= 50 && (!nearest || dist < nearest.km)) nearest = { km: Math.round(dist * 10) / 10, day: d };
      }
    }
    return { verdict: nearest && nearest.km <= rule.usualKm ? 'usual' : 'elsewhere', before, nearest };
  }

  /** Judge the stops that end on the newest days held. */
  stops(rule: ShipStopRule = SHIP_STOP, examineDays = SHIP_EXAMINE_DAYS): StopScan {
    const scan: StopScan = { anchors: [], examined: 0, port: 0, usual: 0, working: 0, unknown: 0 };
    if (!this.days.length) return scan;
    const examined = new Set(this.days.slice(-examineDays));
    const newest = this.days.at(-1)!;
    const newestEnd = Date.parse(`${newest}T00:00:00Z`) / 1000 + DAY;
    const trade = new Set<ShipGroup>(TRADE_GROUPS);
    for (const j of this.joinedStops()) {
      const { stop: s, day } = j;
      if (s.to - s.from < rule.minSeconds || !examined.has(dayOf(s.to)) || !trade.has(s.group)) continue;
      scan.examined++;
      const { verdict, before, nearest } = this.verdict(j, rule);
      if (verdict !== 'elsewhere') {
        scan[verdict]++;
        continue;
      }
      const v = this.views.get(day)!;
      const ship = v.ships.get(s.imo) ?? [...examined].map((d) => this.views.get(d)?.ships.get(s.imo)).find(Boolean);
      if (!ship) continue;
      const { track: _t, reports: _r, first: _f, last: _l, ...meta } = ship;
      scan.anchors.push({
        imo: s.imo,
        ship: meta,
        group: s.group,
        from: s.from,
        to: s.to,
        lat: Math.round(s.lat * 1e4) / 1e4,
        lon: Math.round(s.lon * 1e4) / 1e4,
        nav: s.nav,
        day,
        daysBefore: before,
        open: s.to >= newestEnd - SHIP_RULE.stop.maxGapSeconds,
        nearestBefore: nearest,
      });
    }
    scan.anchors.sort((a, b) => a.from - b.from || a.imo.localeCompare(b.imo));
    return scan;
  }
}
