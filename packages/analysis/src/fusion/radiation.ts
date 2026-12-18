/**
 * Germany's radiation readings, read for fusion: each BfS station's hourly
 * dose rate against its usual level, with rain looked for round it.
 *
 * Rain and snow wash radon's decay products to the ground and raise a
 * station's reading for a few hours, up to about three times. On a real
 * week (10 to 18 December 2026) every hour read 1.3 times a station's usual
 * level or more had rain within 30 km in the six hours before. So a reading
 * counts as raised only with no rain near in those hours, or when it is
 * three times usual or more, beyond what rain does.
 */
import { RAIN_GRID, RAIN_SQUARE, RAIN_UNKNOWN, radolanXY, rainSquares, type OdlDay, type OdlStation, type RainDay } from '@tesserae/sources';
import type { DayRecord } from '../reader';
import { km } from './geo';

/** The rule's thresholds, kept with the rule (see correlate.ts, which states them). */
export interface RadiationRule {
  /** The usual level is the median of the readings over this many UTC days before the day judged. */
  usualDays: number;
  /** With fewer hours free of rain in those days, the station is not judged. */
  minUsualHours: number;
  /** Rain this near, in any of the hours looked at, makes an hour wet. */
  rainKm: number;
  /** The hour of the reading and this many before it. */
  rainHoursBefore: number;
  /** Rain of at least this much in an hour, in tenths of a millimetre. */
  rainTenths: number;
  /** Raised: at least this many times usual, and at least `aboveUsv` above it. */
  factor: number;
  aboveUsv: number;
  /** For this many hours running. */
  hoursRunning: number;
  /** At least this many times usual counts whatever the weather. */
  beyondRain: number;
  /** Raised stations this near each other, in hours that overlap, are one. */
  groupKm: number;
  /** BfS changed how readings are computed on this day: a usual level never spans it. */
  methodFrom: string;
}

export const RADIATION: RadiationRule = { usualDays: 7, minUsualHours: 48, rainKm: 30, rainHoursBefore: 6, rainTenths: 1, factor: 1.3, aboveUsv: 0.02, hoursRunning: 2, beyondRain: 3, groupKm: 30, methodFrom: '2025-07-01' };

/** The rule examines the readings of this many of the newest days held: a raised run can cross midnight. */
export const RADIATION_EXAMINE_DAYS = 2;

const HOUR = 3_600_000;
const DAY = 86_400_000;
const addDay = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const hourOf = (day: string, h: number) => Date.parse(`${day}T00:00:00Z`) / HOUR + h;
export const hourIso = (H: number) => new Date(H * HOUR).toISOString();

/** Rain round a station over the hours looked at. */
export type RainNear = 'dry' | 'wet' | 'unknown';

/** A station's usual level for a day: the median of its readings in hours with no rain near. */
export interface Usual {
  value: number;
  /** Hours it was taken over. */
  hours: number;
  /** The highest of those readings, against the median. */
  highest: number;
  /** The days it was taken over. */
  from: string;
  to: string;
}

/** How one hour of one station was judged. */
export type HourVerdict = 'no-usual' | 'normal' | 'raised' | 'raised-rain' | 'raised-unknown' | 'beyond-rain';

export interface RaisedStation {
  id: string;
  kenn: string;
  name: string;
  lat: number;
  lon: number;
  /** The first raised hour's start and the last one's end, UTC. */
  from: string;
  to: string;
  hours: number;
  /** Every reading of the run, µSv/h, in order. */
  values: number[];
  peak: number;
  usual: Usual;
  /** The peak against usual. */
  ratio: number;
  /** Some hour of the run was at least `beyondRain` times usual. */
  beyondRain: boolean;
}

/** Raised stations near each other in overlapping hours: one anchor, placed at the highest. */
export interface RaisedGroup {
  stations: RaisedStation[];
  from: string;
  to: string;
  lat: number;
  lon: number;
  /** The examined days held end before the run did: it may have gone on. */
  open: boolean;
}

export interface RadiationScan {
  groups: RaisedGroup[];
  /** The days examined. */
  days: string[];
  /** Stations with a reading on the days examined; of those, with a place; with a usual level on the newest day. */
  stations: number;
  placed: number;
  usual: number;
  /** Station-hours read on the days examined, and judged free of rain near. */
  stationHours: number;
  dryHours: number;
  /** Station-hours read at least `factor` times usual (and `aboveUsv` above): with rain near, with rain unknown, free of rain; and at `beyondRain` times or more. */
  raisedRain: number;
  raisedUnknown: number;
  raisedDry: number;
  beyond: number;
  /** The highest reading against usual in an hour free of rain near, for the record. */
  highestDry: { id: string; name: string; ratio: number; at: string } | null;
}

/** A station's place on the rain grid: the squares within the distance. */
interface StationRain {
  squares: Int32Array;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** The rain squares whose centre lies within `km` of a place (true distance on the ground). */
export function squaresNear(lat: number, lon: number, withinKm: number): Int32Array {
  const { x, y } = radolanXY(lat, lon);
  const rad = Math.PI / 180;
  // The grid's scale at this latitude: true at 60° N.
  const scale = (1 + Math.sin(60 * rad)) / (1 + Math.sin(lat * rad));
  const r = withinKm * scale;
  const out: number[] = [];
  const i0 = Math.max(0, Math.floor((x - r) / RAIN_SQUARE));
  const i1 = Math.min(RAIN_GRID - 1, Math.floor((x + r) / RAIN_SQUARE));
  const j0 = Math.max(0, Math.floor((y - r) / RAIN_SQUARE));
  const j1 = Math.min(RAIN_GRID - 1, Math.floor((y + r) / RAIN_SQUARE));
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const dx = (i + 0.5) * RAIN_SQUARE - x;
      const dy = (j + 0.5) * RAIN_SQUARE - y;
      if (dx * dx + dy * dy <= r * r) out.push(j * RAIN_GRID + i);
    }
  }
  return Int32Array.from(out);
}

export type OdlDayRecord = DayRecord<OdlDay>;
export type RainDayRecord = DayRecord<RainDay>;

/** Inflated rain, kept by the record's version: the same days are read again on each request. */
const rainCache = new Map<string, (Uint8Array | null)[]>();

function rainHours(r: RainDayRecord): (Uint8Array | null)[] | null {
  const k = `${r.day}:${r.version}`;
  const had = rainCache.get(k);
  if (had) return had;
  const rec = r.record();
  if (!rec) return null;
  const hours = Array.from({ length: 24 }, (_, h) => rainSquares(rec, h));
  if (rainCache.size > 48) rainCache.clear();
  rainCache.set(k, hours);
  return hours;
}

export class RadiationHistory {
  /** Days of readings held, oldest first. */
  readonly days: string[];
  readonly rainDays: string[];
  private readonly readings = new Map<string, OdlDay>();
  private readonly rain = new Map<number, Uint8Array | null>();
  private readonly stations = new Map<string, OdlStation>();
  private readonly rainOf = new Map<string, StationRain>();
  /** Rain round a station in one hour: 0 dry, 1 wet, 2 unknown, 3 not held. */
  private readonly hourRain = new Map<number, Map<string, number>>();
  private readonly usualCache = new Map<string, Usual | null>();

  constructor(
    stations: readonly OdlStation[],
    readings: readonly OdlDayRecord[],
    rain: readonly RainDayRecord[],
    readonly rule: RadiationRule = RADIATION,
  ) {
    for (const s of stations) this.stations.set(s.id, s);
    for (const r of readings) {
      const rec = r.record();
      if (rec) this.readings.set(r.day, rec);
    }
    this.days = [...this.readings.keys()].sort();
    const rainDays: string[] = [];
    for (const r of rain) {
      const hours = rainHours(r);
      if (!hours) continue;
      rainDays.push(r.day);
      hours.forEach((sq, h) => this.rain.set(hourOf(r.day, h), sq));
    }
    this.rainDays = rainDays.sort();
  }

  station(id: string): OdlStation | null {
    return this.stations.get(id) ?? null;
  }

  /** The readings of one day, by station. */
  record(day: string): OdlDay | null {
    return this.readings.get(day) ?? null;
  }

  private rainSquaresOf(id: string): StationRain | null {
    const had = this.rainOf.get(id);
    if (had) return had;
    const s = this.stations.get(id);
    if (!s) return null;
    const out = { squares: squaresNear(s.lat, s.lon, this.rule.rainKm) };
    this.rainOf.set(id, out);
    return out;
  }

  /** Rain round a station in the one hour starting at H. */
  private rainInHour(id: string, H: number): number {
    let byStation = this.hourRain.get(H);
    if (!byStation) {
      byStation = new Map();
      this.hourRain.set(H, byStation);
    }
    const had = byStation.get(id);
    if (had !== undefined) return had;
    const grid = this.rain.get(H);
    const sq = this.rainSquaresOf(id);
    let state = 3;
    if (grid && sq) {
      state = 0;
      for (const i of sq.squares) {
        const v = grid[i]!;
        if (v === RAIN_UNKNOWN) state = 2;
        else if (v >= this.rule.rainTenths) {
          state = 1;
          break;
        }
      }
    }
    byStation.set(id, state);
    return state;
  }

  /** Rain round a station in the hour starting at H and the hours before it that the rule looks at. */
  rainNear(id: string, H: number): RainNear {
    let unknown = false;
    for (let k = 0; k <= this.rule.rainHoursBefore; k++) {
      const s = this.rainInHour(id, H - k);
      if (s === 1) return 'wet';
      if (s >= 2) unknown = true;
    }
    return unknown ? 'unknown' : 'dry';
  }

  /** A station's usual level for a day: the median of its readings over the days before, in hours with no rain near. */
  usual(id: string, day: string): Usual | null {
    const key = `${id}:${day}`;
    if (this.usualCache.has(key)) return this.usualCache.get(key)!;
    const values: number[] = [];
    let from: string | null = null;
    const to = addDay(day, -1);
    for (let k = this.rule.usualDays; k >= 1; k--) {
      const d = addDay(day, -k);
      if (day >= this.rule.methodFrom && d < this.rule.methodFrom) continue;
      const rec = this.readings.get(d);
      const s = rec?.stations[id];
      if (!s) continue;
      from ??= d;
      s.forEach((v, h) => {
        if (v !== null && this.rainNear(id, hourOf(d, h)) === 'dry') values.push(v);
      });
    }
    let out: Usual | null = null;
    if (values.length >= this.rule.minUsualHours && from) {
      const value = median(values);
      if (value > 0) out = { value, hours: values.length, highest: Math.max(...values), from, to };
    }
    this.usualCache.set(key, out);
    return out;
  }

  /** How one reading is judged against the station's usual level and the rain round it. */
  judge(id: string, day: string, h: number, v: number): { verdict: HourVerdict; usual: Usual | null; rain: RainNear | null } {
    const u = this.usual(id, day);
    if (!u) return { verdict: 'no-usual', usual: null, rain: null };
    if (v >= this.rule.beyondRain * u.value) return { verdict: 'beyond-rain', usual: u, rain: this.rainNear(id, hourOf(day, h)) };
    if (v >= this.rule.factor * u.value && v - u.value >= this.rule.aboveUsv) {
      const rain = this.rainNear(id, hourOf(day, h));
      return { verdict: rain === 'dry' ? 'raised' : rain === 'wet' ? 'raised-rain' : 'raised-unknown', usual: u, rain };
    }
    return { verdict: 'normal', usual: u, rain: null };
  }

  /** The newest reading of each station on the newest day held. */
  latest(): { station: OdlStation | null; id: string; day: string; h: number; value: number }[] {
    const day = this.days.at(-1);
    if (!day) return [];
    const out: { station: OdlStation | null; id: string; day: string; h: number; value: number }[] = [];
    const rec = this.readings.get(day)!;
    const before = this.readings.get(addDay(day, -1));
    for (const [id, s] of Object.entries(rec.stations)) {
      let h = 23;
      while (h >= 0 && s[h] === null) h--;
      if (h >= 0) out.push({ station: this.stations.get(id) ?? null, id, day, h, value: s[h]! });
      else if (before?.stations[id]) {
        const b = before.stations[id]!;
        let k = 23;
        while (k >= 0 && b[k] === null) k--;
        if (k >= 0) out.push({ station: this.stations.get(id) ?? null, id, day: addDay(day, -1), h: k, value: b[k]! });
      }
    }
    return out;
  }

  /** Judge every reading on the newest days held, and group the raised runs. */
  scan(examineDays = RADIATION_EXAMINE_DAYS): RadiationScan {
    const days = this.days.slice(-examineDays);
    const scan: RadiationScan = { groups: [], days, stations: 0, placed: 0, usual: 0, stationHours: 0, dryHours: 0, raisedRain: 0, raisedUnknown: 0, raisedDry: 0, beyond: 0, highestDry: null };
    if (!days.length) return scan;
    const newest = days.at(-1)!;
    const ids = new Set(days.flatMap((d) => Object.keys(this.readings.get(d)!.stations)));
    const runs: RaisedStation[] = [];
    let lastHeld = -Infinity;
    for (const d of days) {
      const rec = this.readings.get(d)!;
      for (const s of Object.values(rec.stations)) for (let h = 23; h >= 0; h--) if (s[h] !== null) lastHeld = Math.max(lastHeld, hourOf(d, h));
    }
    for (const id of [...ids].sort()) {
      scan.stations++;
      const st = this.stations.get(id);
      if (!st) continue;
      scan.placed++;
      if (this.usual(id, newest)) scan.usual++;
      let run: { first: number; values: number[]; usual: Usual; peak: number; ratio: number; beyond: boolean } | null = null;
      const close = () => {
        if (run && run.values.length >= this.rule.hoursRunning) {
          runs.push({
            id,
            kenn: st.kenn,
            name: st.name,
            lat: st.lat,
            lon: st.lon,
            from: hourIso(run.first),
            to: hourIso(run.first + run.values.length),
            hours: run.values.length,
            values: run.values,
            peak: run.peak,
            usual: run.usual,
            ratio: run.ratio,
            beyondRain: run.beyond,
          });
        }
        run = null;
      };
      for (const d of days) {
        const s = this.readings.get(d)!.stations[id];
        for (let h = 0; h < 24; h++) {
          const v = s?.[h] ?? null;
          if (v === null) {
            close();
            continue;
          }
          scan.stationHours++;
          const j = this.judge(id, d, h, v);
          if (j.verdict === 'no-usual') {
            close();
            continue;
          }
          const u = j.usual!;
          const rain = j.rain ?? this.rainNear(id, hourOf(d, h));
          if (rain === 'dry') {
            scan.dryHours++;
            const ratio = v / u.value;
            if (!scan.highestDry || ratio > scan.highestDry.ratio) scan.highestDry = { id, name: st.name, ratio, at: hourIso(hourOf(d, h)) };
          }
          if (j.verdict === 'raised-rain') scan.raisedRain++;
          if (j.verdict === 'raised-unknown') scan.raisedUnknown++;
          if (j.verdict === 'raised') scan.raisedDry++;
          if (j.verdict === 'beyond-rain') scan.beyond++;
          if (j.verdict !== 'raised' && j.verdict !== 'beyond-rain') {
            close();
            continue;
          }
          const H = hourOf(d, h);
          const ratio = v / u.value;
          if (run && run.first + run.values.length === H) {
            run.values.push(v);
            if (v > run.peak) {
              run.peak = v;
              run.ratio = ratio;
            }
            run.beyond ||= j.verdict === 'beyond-rain';
          } else {
            close();
            run = { first: H, values: [v], usual: u, peak: v, ratio, beyond: j.verdict === 'beyond-rain' };
          }
        }
      }
      close();
    }
    scan.groups = groupRuns(runs, this.rule.groupKm, lastHeld);
    return scan;
  }
}

/** Runs from stations near each other in overlapping hours become one group, placed at the highest. */
function groupRuns(runs: RaisedStation[], groupKm: number, lastHeld: number): RaisedGroup[] {
  const parent = runs.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  for (let i = 0; i < runs.length; i++) {
    for (let j = i + 1; j < runs.length; j++) {
      const a = runs[i]!;
      const b = runs[j]!;
      if (a.from < b.to && b.from < a.to && km(a, b) <= groupKm) parent[find(i)] = find(j);
    }
  }
  const groups = new Map<number, RaisedStation[]>();
  runs.forEach((r, i) => {
    const k = find(i);
    const g = groups.get(k);
    if (g) g.push(r);
    else groups.set(k, [r]);
  });
  return [...groups.values()]
    .map((stations) => {
      stations.sort((a, b) => b.ratio - a.ratio || a.id.localeCompare(b.id));
      const top = stations[0]!;
      const to = stations.map((s) => s.to).sort().at(-1)!;
      return { stations, from: stations.map((s) => s.from).sort()[0]!, to, lat: top.lat, lon: top.lon, open: Date.parse(to) / HOUR > lastHeld };
    })
    .sort((a, b) => a.from.localeCompare(b.from) || a.stations[0]!.id.localeCompare(b.stations[0]!.id));
}
